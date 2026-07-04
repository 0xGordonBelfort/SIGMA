// Idempotent Stripe price verifier/creator for the three badge tiers
// (the confirmed revenue model — see src/lib/badges.ts):
//
//   • sigma_matrix_18    → $18/mo  Matrix Green Checkmark (personal)
//   • sigma_org_base_99  → $99/mo  Gold Checkmark (organization base)
//   • sigma_org_seat_9   → $9/mo   Delta Badge (per org team seat)
//
// For each tier: look the price up by lookup_key; create product+price
// (usd, recurring monthly) ONLY if missing — reruns are no-ops. Then
// cross-check the price ids currently in .env (STRIPE_PRICE_ID_MONTHLY,
// STRIPE_PRICE_ID_MATRIX, STRIPE_PRICE_ID_ORG_BASE, STRIPE_PRICE_ID_ORG_SEAT)
// against Stripe and print a verdict table + the exact .env lines to set.
//
// This script NEVER edits .env and NEVER touches customers/subscriptions —
// catalog objects only, so it is safe in live mode too (no money moves).
//
// Run: npx tsx --env-file=.env scripts/stripe-setup-badges.ts
import Stripe from "stripe";

const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.error("✗ STRIPE_SECRET_KEY is not set — aborting.");
  process.exit(1);
}
const stripe = new Stripe(key, {
  apiVersion: "2025-02-24.acacia",
  typescript: true,
});

const MODE = key.startsWith("sk_live") ? "LIVE" : "TEST";

interface Tier {
  label: string;
  lookupKey: string;
  productName: string;
  amount: number; // usd cents
  envVar: string; // the env var the checkout routes read for this tier
}

const TIERS: Tier[] = [
  {
    label: "Matrix Green Checkmark ($18/mo personal)",
    lookupKey: "sigma_matrix_18",
    productName: "Sigma Matrix Green Checkmark",
    amount: 1800,
    envVar: "STRIPE_PRICE_ID_MATRIX",
  },
  {
    label: "Gold Checkmark ($99/mo org base)",
    lookupKey: "sigma_org_base_99",
    productName: "Sigma Organization Gold Checkmark",
    amount: 9900,
    envVar: "STRIPE_PRICE_ID_ORG_BASE",
  },
  {
    label: "Delta Badge ($9/mo per org seat)",
    lookupKey: "sigma_org_seat_9",
    productName: "Sigma Organization Delta Seat",
    amount: 900,
    envVar: "STRIPE_PRICE_ID_ORG_SEAT",
  },
];

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Find the active recurring price carrying a lookup_key, or null. */
async function findByLookupKey(lookupKey: string): Promise<Stripe.Price | null> {
  const res = await stripe.prices.list({
    lookup_keys: [lookupKey],
    active: true,
    limit: 1,
  });
  return res.data[0] ?? null;
}

/** Create product + monthly usd price for a tier (only called when missing). */
async function createTier(t: Tier): Promise<Stripe.Price> {
  return stripe.prices.create({
    currency: "usd",
    unit_amount: t.amount,
    recurring: { interval: "month" },
    lookup_key: t.lookupKey,
    product_data: { name: t.productName },
    metadata: { sigmaTier: t.lookupKey },
  });
}

/** Describe a price id from .env: fetch it and judge amount/interval. */
async function judgeEnvId(
  envVar: string,
  id: string | undefined,
  wantAmount: number
): Promise<{ envVar: string; id: string; found: string; verdict: string }> {
  if (!id) return { envVar, id: "(not set)", found: "—", verdict: "MISSING" };
  if (id.includes("xxx"))
    return { envVar, id, found: "—", verdict: "PLACEHOLDER" };
  try {
    const p = await stripe.prices.retrieve(id);
    const found = `${usd(p.unit_amount ?? 0)}/${p.recurring?.interval ?? "one-time"} ${p.currency}`;
    const ok =
      p.unit_amount === wantAmount &&
      p.recurring?.interval === "month" &&
      p.currency === "usd" &&
      p.active;
    return {
      envVar,
      id,
      found: p.active ? found : `${found} (INACTIVE)`,
      verdict: ok ? "OK" : "WRONG",
    };
  } catch (err) {
    return {
      envVar,
      id,
      found: "—",
      verdict: `INVALID (${(err as Stripe.errors.StripeError).code ?? "lookup failed"})`,
    };
  }
}

async function main() {
  console.log(`\n[stripe-setup-badges] MODE: ${MODE}`);
  if (MODE === "LIVE") {
    console.log(
      "  ⚠ LIVE Stripe key detected — catalog objects created here appear in the LIVE dashboard."
    );
  }

  // ── 1) Ensure the three tier prices exist (idempotent by lookup_key) ──
  console.log("\n── Tier prices (by lookup_key) ──");
  const tierPrice = new Map<string, Stripe.Price>();
  for (const t of TIERS) {
    let price = await findByLookupKey(t.lookupKey);
    let action = "exists";
    if (!price) {
      price = await createTier(t);
      action = "CREATED";
    }
    tierPrice.set(t.lookupKey, price);
    const detail = `${usd(price.unit_amount ?? 0)}/${price.recurring?.interval} ${price.currency}`;
    const good =
      price.unit_amount === t.amount && price.recurring?.interval === "month";
    console.log(
      `  ${good ? "✓" : "✗"} ${t.lookupKey.padEnd(18)} ${action.padEnd(8)} ${price.id}  ${detail}  — ${t.label}`
    );
  }

  // ── 2) Cross-check what .env currently points at ──
  console.log("\n── .env cross-check ──");
  const checks = await Promise.all([
    judgeEnvId("STRIPE_PRICE_ID_MONTHLY", process.env.STRIPE_PRICE_ID_MONTHLY, 1800),
    judgeEnvId("STRIPE_PRICE_ID_MATRIX", process.env.STRIPE_PRICE_ID_MATRIX, 1800),
    judgeEnvId("STRIPE_PRICE_ID_ORG_BASE", process.env.STRIPE_PRICE_ID_ORG_BASE, 9900),
    judgeEnvId("STRIPE_PRICE_ID_ORG_SEAT", process.env.STRIPE_PRICE_ID_ORG_SEAT, 900),
  ]);
  const w = Math.max(...checks.map((c) => c.envVar.length)) + 2;
  for (const c of checks) {
    console.log(
      `  ${c.envVar.padEnd(w)} ${c.id.padEnd(34)} ${c.found.padEnd(24)} ${c.verdict}`
    );
  }

  // ── 3) The exact lines .env should carry (never written automatically) ──
  console.log("\n── Correct .env lines (copy/paste — this script never edits .env) ──");
  const matrix = tierPrice.get("sigma_matrix_18")!;
  const base = tierPrice.get("sigma_org_base_99")!;
  const seat = tierPrice.get("sigma_org_seat_9")!;
  console.log(`STRIPE_PRICE_ID_MATRIX=${matrix.id}`);
  console.log(`STRIPE_PRICE_ID_ORG_BASE=${base.id}`);
  console.log(`STRIPE_PRICE_ID_ORG_SEAT=${seat.id}`);
  console.log(
    "\n(Checkout precedence: matrix route uses STRIPE_PRICE_ID_MATRIX, falling back to STRIPE_PRICE_ID_MONTHLY — src/lib/stripe.ts matrixPriceId().)\n"
  );
}

main().catch((err) => {
  console.error(`✗ ${(err as Error).message}`);
  process.exit(1);
});
