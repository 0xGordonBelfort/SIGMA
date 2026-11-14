// Creator-subscription USDC checkout — two-phase, split-at-source.
//
//   GET (init) → the transfer params for ONE transaction with TWO SPL
//   legs: the creator's net (93%) straight to their wallet's USDC ATA,
//   the platform fee (7%, CREATOR_SUB_PLATFORM_FEE_BPS — never
//   hardcoded) to the treasury. The platform never custodies the
//   creator's share.
//     {
//       creator: { username, displayName },
//       mint, amountUsd, amountAtomic,          // gross
//       legs: [ { destination, amountAtomic, purpose } × 2 ],
//       renewal: { currentPeriodEnd } | null,   // live sub → EXTENDS
//       priceUsd,                               // grandfathered if live
//     }
//   POST { signature, walletAddress, referral? } → verify BOTH legs
//   atomically (verifyUsdcTransfers + payer binding) → create/extend
//   the CreatorSubscription + CreatorSubPayment ledger row.
//
// IDEMPOTENCY (one signature buys exactly one month, end to end):
//   • fast path — a signature already in the ledger returns
//     alreadyApplied without re-doing anything;
//   • the real guarantee — the period move and the ledger row are ONE
//     `prisma.$transaction` (applyCreatorSubPayment), so
//     CreatorSubPayment.txSignature's @unique index gates the
//     ENTITLEMENT, not just the ledger. A crash between the two, a
//     replay, or two concurrent confirms of one signature can no longer
//     grant a second month: the loser aborts and its extension rolls
//     back. A failed apply FAILS THE REQUEST (503) — it is never
//     confirmed as ok, because a retry is the correct recovery.
//
// Price authority: a LIVE sub renews at its grandfathered price; a new
// or fully-lapsed sub pays the creator's current price.
//
// QUOTE BINDING: the GET also returns a signed `quote` token (HMAC over
// the subscriber, creator, price, both leg destinations and an expiry —
// QUOTE_TTL_MS). The confirm POST echoes it back and, when it verifies,
// checks the payment against THAT quote rather than re-deriving price /
// payout wallet / live-or-lapsed from current settings. Re-deriving at
// confirm time meant a creator raising the price while the subscriber was
// signing, the hourly cron flipping their GRACE row to PAST_DUE mid-
// checkout, a payout-wallet change, or the creator disabling subs or
// losing their badge, each left a subscriber whose USDC had ALREADY moved
// to the creator with a permanent 402 and no recovery. The quote was
// honest when issued and the money moved against it, so it is honoured.
// No quote (older client) or an expired/invalid one → the old live
// recompute, unchanged.
//
// Entitlement: a NEW quote requires the creator to hold a live badge
// (canEnableCreatorSubs — Matrix or ACTIVE-org owner). The settings PUT
// already enforced that for toggling on; nothing stopped a lapsed
// creator's existing enabled flag from selling on. 409 NOT_ENTITLED.
//
// Errors follow the house codes: 401 / 400 SELF_SUB / 404 NOT_FOUND /
// 409 NOT_ENABLED / 409 NOT_ENTITLED / 409 CREATOR_WALLET_MISSING / 402
// PAYMENT_NOT_VERIFIED / 503 NOT_MIGRATED / 500 config.
import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { verifyUsdcTransfers } from "@/lib/solana";
import { resolveReferrer } from "@/lib/referral";
import { payoutWallet } from "@/lib/referralCore";
import { creatorSubSplit } from "@/lib/pricing";
import {
  creatorSubsMigrated,
  creatorSubPaymentExists,
  applyCreatorSubPayment,
  canEnableCreatorSubs,
  getCreatorSub,
  getCreatorSubSettings,
} from "@/lib/creatorSubs";
import {
  usdcSignatureAlreadyUsed,
  claimUsdcSignature,
  releaseUsdcSignature,
} from "@/lib/usdcReplay";

const ConfirmSchema = z.object({
  signature: z.string().min(20),
  walletAddress: z.string().min(32),
  // Purchase-time referral (P1 consistency). RECORDED on the sub row
  // only — creator-sub referral payouts are NOT specced (flagged).
  referral: z.string().max(40).nullable().optional(),
  // The signed quote the GET issued (see QUOTE BINDING above). Optional so
  // an older client still confirms through the live recompute.
  quote: z.string().max(1000).optional(),
});

/* ── Signed quotes ─────────────────────────────────────────────────── */

/** How long a GET quote stays payable. Generous on purpose: it only
 *  matters AFTER the money has moved (a confirm retried later). */
const QUOTE_TTL_MS = 6 * 60 * 60 * 1000;

interface QuotePayload {
  v: 1;
  /** subscriber */ u: string;
  /** creator */ c: string;
  /** gross price, cents */ p: number;
  /** creator leg destination */ w: string;
  /** treasury leg destination */ t: string;
  /** expiry, ms epoch */ x: number;
}

/** Derived MAC key — a purpose-bound subkey of a server secret that every
 *  deployment already has (Privy auth cannot run without it). Null → no
 *  quote is issued and confirm uses the live recompute. */
function quoteKey(): Buffer | null {
  const secret = process.env.PRIVY_APP_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("sigma:creator-sub-quote:v1").digest();
}

function signQuote(q: QuotePayload): string | null {
  const key = quoteKey();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify(q)).toString("base64url");
  const mac = createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function readQuote(token: string | undefined, userId: string, creatorId: string): QuotePayload | null {
  if (!token) return null;
  const key = quoteKey();
  if (!key) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = createHmac("sha256", key).update(body).digest();
  let got: Buffer;
  try {
    got = Buffer.from(mac, "base64url");
  } catch {
    return null;
  }
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let q: QuotePayload;
  try {
    q = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as QuotePayload;
  } catch {
    return null;
  }
  if (
    q?.v !== 1 ||
    q.u !== userId ||
    q.c !== creatorId ||
    !Number.isInteger(q.p) ||
    q.p <= 0 ||
    typeof q.w !== "string" ||
    typeof q.t !== "string" ||
    !(q.x > Date.now())
  ) {
    return null;
  }
  return q;
}

/** Resolve the checkout target + amounts shared by GET and POST. */
async function resolveCheckout(username: string, viewerId: string) {
  const creator = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: {
      id: true,
      username: true,
      displayName: true,
      embeddedWalletAddress: true,
      walletAddress: true,
    },
  });
  if (!creator) return { error: "NOT_FOUND" as const, status: 404 as const };
  if (creator.id === viewerId) {
    return { error: "SELF_SUB" as const, status: 400 as const };
  }
  if (!(await creatorSubsMigrated())) {
    return { error: "NOT_MIGRATED" as const, status: 503 as const };
  }
  const settings = await getCreatorSubSettings(creator.id);
  if (!settings?.enabled) {
    return { error: "NOT_ENABLED" as const, status: 409 as const };
  }
  // Monetization requires a LIVE badge (locked rule) — checked at sale
  // time too, not only when the creator toggles subs on.
  if (!(await canEnableCreatorSubs(creator.id))) {
    return { error: "NOT_ENTITLED" as const, status: 409 as const };
  }
  // Creator receives their 93% directly — embedded Sigma Wallet first,
  // legacy external fallback (payoutWallet, the house rule).
  const creatorWallet = payoutWallet({
    id: creator.id,
    embeddedWalletAddress: creator.embeddedWalletAddress,
    walletAddress: creator.walletAddress,
  });
  if (!creatorWallet) {
    return { error: "CREATOR_WALLET_MISSING" as const, status: 409 as const };
  }
  // Grandfathered price for a live sub; current price otherwise.
  const existing = await getCreatorSub(viewerId, creator.id);
  const live =
    existing &&
    (existing.status === "ACTIVE" || existing.status === "GRACE_PERIOD");
  const priceUsdCents = live ? existing.priceUsdCents : settings.priceUsdCents;
  return { creator, creatorWallet, existing, live, priceUsdCents };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { username } = await params;
  const resolved = await resolveCheckout(username, user.id);
  if ("error" in resolved) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.status }
    );
  }

  const treasury = process.env.SOLANA_TREASURY_ADDRESS;
  const mint = process.env.NEXT_PUBLIC_USDC_MINT;
  if (!treasury || !mint) {
    return NextResponse.json(
      {
        error:
          "SOLANA_TREASURY_ADDRESS and NEXT_PUBLIC_USDC_MINT must be configured.",
      },
      { status: 500 }
    );
  }

  const { priceUsdCents, creator, creatorWallet, existing, live } = resolved;
  const { platformFeeCents, creatorNetCents } = creatorSubSplit(priceUsdCents);
  const quote = signQuote({
    v: 1,
    u: user.id,
    c: creator.id,
    p: priceUsdCents,
    w: creatorWallet,
    t: treasury,
    x: Date.now() + QUOTE_TTL_MS,
  });

  return NextResponse.json({
    quote,
    creator: { username: creator.username, displayName: creator.displayName },
    mint,
    amountUsd: priceUsdCents / 100,
    // cents → USDC atomic (6 decimals) = ×10^4.
    amountAtomic: priceUsdCents * 10_000,
    legs: [
      {
        destination: creatorWallet,
        amountAtomic: creatorNetCents * 10_000,
        purpose: "creator",
      },
      {
        destination: treasury,
        amountAtomic: platformFeeCents * 10_000,
        purpose: "platform_fee",
      },
    ],
    renewal:
      live && existing
        ? { currentPeriodEnd: existing.currentPeriodEnd.toISOString() }
        : null,
    priceUsd: priceUsdCents / 100,
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { username } = await params;

  let body: z.infer<typeof ConfirmSchema>;
  try {
    body = ConfirmSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Replay/idempotency — same-surface retries stay honest no-ops…
  if (await creatorSubPaymentExists(body.signature)) {
    return NextResponse.json({ ok: true, alreadyApplied: true });
  }
  // …and a signature ANOTHER surface already redeemed (matrix/org
  // Payment ledger, super chats) is a replay — one on-chain payment
  // buys exactly one thing (see usdcReplay.ts).
  if (await usdcSignatureAlreadyUsed(body.signature)) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // A verified quote fixes the terms the subscriber paid against. Only the
  // creator's identity and the migration gate are re-read; price, payout
  // wallet, enabled and entitlement are the quote's (see QUOTE BINDING).
  const creatorRow = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true, username: true },
  });
  const quoted = creatorRow ? readQuote(body.quote, user.id, creatorRow.id) : null;

  let priceUsdCents: number;
  let creator: { id: string; username: string };
  let creatorWallet: string;
  let treasuryWallet: string;
  if (quoted && creatorRow) {
    if (!(await creatorSubsMigrated())) {
      return NextResponse.json({ error: "NOT_MIGRATED" }, { status: 503 });
    }
    priceUsdCents = quoted.p;
    creator = creatorRow;
    creatorWallet = quoted.w;
    treasuryWallet = quoted.t;
  } else {
    const resolved = await resolveCheckout(username, user.id);
    if ("error" in resolved) {
      return NextResponse.json(
        { error: resolved.error },
        { status: resolved.status }
      );
    }
    priceUsdCents = resolved.priceUsdCents;
    creator = resolved.creator;
    creatorWallet = resolved.creatorWallet;
    treasuryWallet = process.env.SOLANA_TREASURY_ADDRESS ?? "";
  }
  const { platformFeeCents, creatorNetCents } = creatorSubSplit(priceUsdCents);

  // PAYER BINDING (P4 security fix): the claimed wallet must be one of
  // the AUTHENTICATED user's registered wallets — otherwise a chain
  // watcher could front-run someone else's split payment and claim the
  // subscription for their own account.
  const registeredWallets = [
    user.embeddedWalletAddress,
    user.walletAddress,
  ].filter((w): w is string => !!w);
  if (!registeredWallets.includes(body.walletAddress)) {
    return NextResponse.json(
      { error: "WALLET_NOT_REGISTERED" },
      { status: 403 }
    );
  }

  // BOTH legs verified atomically against the same signature, payer
  // bound to the claimant's wallet — fail closed on RPC trouble.
  let verified: boolean;
  try {
    verified = await verifyUsdcTransfers(
      body.signature,
      [
        { ownerAddress: creatorWallet, minUsdc: creatorNetCents / 100 },
        {
          ownerAddress: treasuryWallet,
          minUsdc: platformFeeCents / 100,
        },
      ],
      body.walletAddress
    );
  } catch {
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }
  if (!verified) {
    return NextResponse.json(
      { error: "PAYMENT_NOT_VERIFIED" },
      { status: 402 }
    );
  }

  /* ── CROSS-SURFACE CLAIM ─────────────────────────────────────────────────
     This flow is the one that made the bug concrete: a creator sub routes a
     platform FEE LEG to the treasury, and that leg alone can satisfy the
     Matrix-sub minimum — so replaying this signature at
     /api/subscriptions/solana/create minted a free Matrix month on top of the
     sub. The probe could not stop it, because both requests read "unused"
     before either wrote.
     After verification, before the subscription is created or extended. */
  if (!(await claimUsdcSignature(body.signature, "creator_sub", user.id))) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // Referral — resolved AFTER the money is verified; invalid input
  // degrades to null (never fails a claim whose USDC already moved).
  // RECORDED ONLY: no payout accrual is specced for creator subs.
  const referrer = body.referral?.trim()
    ? await resolveReferrer(body.referral, user.id)
    : null;

  // ONE atomic apply: the period move and the CreatorSubPayment ledger
  // row commit together or not at all (applyCreatorSubPayment). The
  // extension is NOT written first with a fire-and-forget ledger insert
  // behind it — that ordering let a ledger failure leave a granted month
  // with no guard row, so the next retry of the SAME signature granted a
  // second one. Now the @unique txSignature index gates the entitlement:
  // a loser of that race commits nothing.
  const applied = await applyCreatorSubPayment({
    subscriberId: user.id,
    creatorId: creator.id,
    priceUsdCents,
    referrerId: referrer?.id ?? null,
    platformFeeCents,
    creatorNetCents,
    txSignature: body.signature,
  });
  // The signature was claimed by a concurrent confirm (or a replay that
  // slipped past the fast-path guard above). Same answer that guard
  // gives — the payment is applied exactly once, by whoever won.
  if (applied.status === "ALREADY_APPLIED") {
    return NextResponse.json({ ok: true, alreadyApplied: true });
  }
  // Nothing was written — the transaction rolled back. Fail the request
  // (the ledger's return value is no longer discarded): the client's
  // "Retry verification" re-POSTs the same signature and applies it
  // once. Answering ok here would confirm a subscription that does not
  // exist. Contract unchanged: this is the same 503 NOT_MIGRATED the
  // write path has always returned when it could not land.
  if (applied.status === "WRITE_FAILED") {
    // ── HAND THE SIGNATURE BACK BEFORE FAILING ──
    // WRITE_FAILED means the transaction rolled back and NOTHING owns this
    // signature — but claimUsdcSignature already committed a RedeemedSignature
    // row for it. Without this release the burn is permanent: the user's USDC
    // has irreversibly moved on chain, and the "Retry verification" this
    // handler tells them to use re-POSTs the same signature straight into the
    // replay guard, which refuses it forever. They have paid and can never be
    // credited.
    //
    // usdcReplay.ts states the required ordering verbatim — "3.
    // claimUsdcSignature() 4. credit the user / and release() if step 4
    // throws" — and releaseUsdcSignature's own docblock describes exactly this
    // failure. super-chats/[scid]/confirm honours it; this route, the Matrix
    // rail and the org rail did not.
    //
    // release is best-effort and scoped by surface, so it can never free a
    // signature another flow legitimately owns.
    await releaseUsdcSignature(body.signature, "creator_sub");
    return NextResponse.json({ error: "NOT_MIGRATED" }, { status: 503 });
  }
  const sub = applied.subscription;

  return NextResponse.json({
    ok: true,
    subscription: {
      id: sub.id,
      creatorUsername: creator.username,
      currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
      priceUsd: priceUsdCents / 100,
    },
  });
}
