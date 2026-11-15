#!/usr/bin/env tsx
// preflight-multichain — is the multi-chain stack actually configured?
//
//   npm run preflight:multichain
//
// Every blocker in this stack fails at RUNTIME. `tsc` is clean and CI is green
// whether or not any of it is set up, so "it builds" tells you nothing. This
// checks the things that actually decide whether a user can trade, and where
// possible it PROVES them with a live call rather than checking that a string
// is non-empty.
//
// Exit code is the number of hard blockers, so it works in a CI gate.

import { PrismaClient } from "@prisma/client";
import { CHAINS, EVM_CHAINS } from "../src/lib/wallets/chains";
import { assetFor } from "../src/lib/ledger/assets";
import { DeBridgeProvider, assertChainIds } from "../src/lib/execution/debridge";
import { EVM_LAUNCHPAD_CHAIN_ID, launchpadAddress } from "../src/lib/evm/launchpadConfig";
import { PublicKey } from "@solana/web3.js";

type Level = "BLOCKER" | "DEGRADED" | "OK" | "UNKNOWN";
const results: Array<{ level: Level; name: string; detail: string }> = [];
const add = (level: Level, name: string, detail = "") =>
  results.push({ level, name, detail });

/* ── 1. Privy server credentials ────────────────────────────────────────── */

async function checkPrivy() {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  const secret = process.env.PRIVY_APP_SECRET;

  // Identity tokens are reported UNCONDITIONALLY. An earlier version returned
  // early when the secret was missing, which hid this row entirely — so the
  // checklist looked one item shorter than it is, and the second half of the
  // Privy setup could be forgotten precisely when the first half was too.
  add(
    "UNKNOWN",
    "Identity tokens enabled",
    "not probeable server-side — confirm useIdentityToken() returns a value in the browser"
  );

  if (!appId) return add("BLOCKER", "NEXT_PUBLIC_PRIVY_APP_ID", "unset");
  if (!secret) {
    return add(
      "BLOCKER",
      "PRIVY_APP_SECRET",
      "unset — /api/wallets/link 401s for EVERY user, so no Wallet row is ever written"
    );
  }

  // PROVE it, don't just check the string is present. A wrong or rotated
  // secret is indistinguishable from a correct one until a real request fails,
  // and that failure would surface as "users have no wallets" — a symptom
  // several steps removed from the cause.
  try {
    const res = await fetch("https://auth.privy.io/api/v1/apps/" + appId, {
      headers: {
        Authorization:
          "Basic " + Buffer.from(`${appId}:${secret}`).toString("base64"),
        "privy-app-id": appId,
      },
    });
    if (res.ok) {
      add("OK", "PRIVY_APP_SECRET", "authenticated against Privy");
    } else if (res.status === 401 || res.status === 403) {
      add(
        "BLOCKER",
        "PRIVY_APP_SECRET",
        `set but REJECTED by Privy (${res.status}) — wrong app, or rotated`
      );
    } else {
      add("UNKNOWN", "PRIVY_APP_SECRET", `Privy returned ${res.status}`);
    }
  } catch (e) {
    add("UNKNOWN", "PRIVY_APP_SECRET", `could not reach Privy: ${String(e).slice(0, 60)}`);
  }

}

/* ── 2. Gas abstraction ─────────────────────────────────────────────────── */

function checkGas() {
  if (process.env.NEXT_PUBLIC_SOLANA_SPONSOR === "1") {
    add("OK", "Solana sponsorship", "attempted (confirm the sponsor is FUNDED)");
  } else {
    add(
      "DEGRADED",
      "Solana sponsorship",
      "unset — users pay their own SOL; a 0-SOL account CANNOT trade"
    );
  }

  const policy = process.env.NEXT_PUBLIC_PAYMASTER_POLICY_ID;
  if (policy) {
    add("OK", "EVM paymaster policy", process.env.NEXT_PUBLIC_PAYMASTER_PROVIDER ?? "pimlico shape");
  } else {
    add(
      "DEGRADED",
      "EVM paymaster policy",
      "unset — no sponsorship policy sent with UserOperations"
    );
  }

  // Per-chain bundler/paymaster URLs live in the Privy dashboard and are not
  // visible from here at all. Never report these as OK.
  for (const chain of EVM_CHAINS) {
    add(
      "UNKNOWN",
      `Paymaster: ${chain} (${CHAINS[chain].evmChainId})`,
      chain === "robinhood"
        ? "chain 4663 is new — confirm coverage with Pimlico/Alchemy explicitly"
        : "confirm a bundler + paymaster URL is set for this chain"
    );
  }
}

/* ── 3. Database + migrations ───────────────────────────────────────────── */

async function checkDb() {
  const prisma = new PrismaClient();
  try {
    await prisma.$queryRaw`SELECT 1;`;
  } catch (e) {
    add("BLOCKER", "Database reachable", String(e).slice(0, 70));
    await prisma.$disconnect();
    return;
  }

  const need = [
    ["Wallet table", `SELECT to_regclass('public."Wallet"') IS NOT NULL AS ok`],
    ["Ledger tables", `SELECT to_regclass('public."LedgerTransfer"') IS NOT NULL AS ok`],
    ["Intent table", `SELECT to_regclass('public."CrossChainIntent"') IS NOT NULL AS ok`],
    [
      "001 partial unique index",
      `SELECT count(*)>0 AS ok FROM pg_indexes WHERE indexname='Wallet_one_primary_per_user_chain'`,
    ],
    [
      "003 balance trigger",
      `SELECT count(*)>0 AS ok FROM pg_trigger WHERE tgname='LedgerEntry_balanced'`,
    ],
    [
      "003 append-only trigger",
      `SELECT count(*)>0 AS ok FROM pg_trigger WHERE tgname='LedgerEntry_no_update'`,
    ],
    // ── The operator VIEWS and CHECKs, and they are BLOCKERs, not niceties ──
    // reconcile.ts reads all three views with $queryRawUnsafe. Nothing in
    // /api/withdrawals (POST, the solvencyBlock call) or /api/intents/quote
    // catches a missing relation, so without them BOTH money exits throw on
    // every request. This list checked the two triggers and neither view; the
    // only thing that did was the try/catch further down, which reported the
    // missing-view case as UNKNOWN — and process.exit(blockers) counts only
    // BLOCKERs, so an entirely unprovisioned ledger exited 0.
    [
      "003 view LedgerTrialBalance",
      `SELECT to_regclass('public."LedgerTrialBalance"') IS NOT NULL AS ok`,
    ],
    [
      "003 view LedgerBalanceDrift",
      `SELECT to_regclass('public."LedgerBalanceDrift"') IS NOT NULL AS ok`,
    ],
    [
      "003 view LedgerChainCustody",
      `SELECT to_regclass('public."LedgerChainCustody"') IS NOT NULL AS ok`,
    ],
    [
      "003 entry-amount CHECK",
      `SELECT count(*)>0 AS ok FROM pg_constraint WHERE conname='LedgerEntry_amount_positive_ck'`,
    ],
    [
      "003 account-floor CHECK",
      `SELECT count(*)>0 AS ok FROM pg_constraint WHERE conname='LedgerAccount_floor_ck'`,
    ],
  ] as const;

  for (const [name, sql] of need) {
    try {
      const [row] = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(sql);
      // NOT "run the migration" — none of these objects is in
      // prisma/migrations. They live only in prisma/sql/*.sql and are applied
      // with `prisma db execute`. Naming the wrong command here pointed
      // readers at `migrate deploy`, which this database must never run.
      add(
        row?.ok ? "OK" : "BLOCKER",
        name,
        row?.ok
          ? ""
          : "MISSING — apply prisma/sql/001..006 with `npx prisma db execute` " +
            "(see prisma/migrations/README.md)"
      );
    } catch {
      add("BLOCKER", name, "check failed");
    }
  }

  // ── Wallet provisioning coverage ──
  // `prisma db execute` runs SQL but never PRINTS a SELECT, so the obvious
  // "did the backfill work" one-liner silently returns nothing useful. This is
  // the place that can actually report numbers, so it lives here.
  try {
    const [w] = await prisma.$queryRaw<
      Array<{ users: bigint; rows: bigint; missed: bigint }>
    >`
      SELECT
        (SELECT count(*) FROM "User")   AS users,
        (SELECT count(*) FROM "Wallet") AS rows,
        (SELECT count(*) FROM (
           SELECT u."id" FROM "User" u
            WHERE COALESCE(NULLIF(u."embeddedWalletAddress",''),
                           NULLIF(u."walletAddress",'')) IS NOT NULL
           EXCEPT
           SELECT x."userId" FROM "Wallet" x) y) AS missed;`;

    if (w.missed > 0n) {
      add(
        "BLOCKER",
        "Wallet backfill",
        `${w.missed} user(s) have a legacy address with NO Wallet row — they will ` +
          `drop out of every wallet-keyed lookup (diamonds, payouts, referrals)`
      );
    } else if (w.rows === 0n) {
      // Zero missed is only meaningful if there was something TO miss.
      add(
        "UNKNOWN",
        "Wallet backfill",
        `${w.users} user(s), 0 wallet rows — nothing to backfill, so this proves ` +
          `nothing yet. Provisioning is untested until a login creates rows.`
      );
    } else {
      add("OK", "Wallet backfill", `${w.rows} row(s) across ${w.users} user(s), 0 missed`);
    }

    // Per-chain coverage — the direct answer to "did BOTH chains provision?"
    const perChain = await prisma.$queryRaw<Array<{ caip2: string; n: bigint }>>`
      SELECT "caip2", count(*) AS n FROM "Wallet" GROUP BY "caip2" ORDER BY "caip2";`;
    if (perChain.length > 0) {
      add(
        perChain.length >= 4 ? "OK" : "DEGRADED",
        "Wallet chains covered",
        perChain.map((r) => `${r.caip2}=${r.n}`).join("  ") +
          (perChain.length < 4 ? "  <- expected 4 chains per user" : "")
      );
    }
  } catch {
    add("UNKNOWN", "Wallet backfill", "Wallet table not present yet");
  }

  // Invariants, if the ledger exists and has data.
  try {
    const [tb] = await prisma.$queryRaw<Array<{ net_micro_usd: bigint }>>`
      SELECT * FROM "LedgerTrialBalance";`;
    add(
      tb.net_micro_usd === 0n ? "OK" : "BLOCKER",
      "Trial balance",
      tb.net_micro_usd === 0n ? "0" : `${tb.net_micro_usd} — LEDGER IS OUT OF BALANCE`
    );
    const drift = await prisma.$queryRaw<unknown[]>`SELECT * FROM "LedgerBalanceDrift";`;
    add(
      drift.length === 0 ? "OK" : "BLOCKER",
      "Cached-balance drift",
      drift.length === 0 ? "none" : `${drift.length} account(s) disagree with the journal`
    );
  } catch (e) {
    // "views not present yet" was reported as UNKNOWN, and
    // process.exit(blockers) does not count UNKNOWN — so the one state this
    // check exists to catch exited 0. A MISSING relation is a blocker. Any
    // other failure stays UNKNOWN, because an unreachable database is not
    // evidence that the ledger is unprovisioned.
    const msg = String(e);
    const missing = msg.includes("42P01") || /does not exist/i.test(msg);
    add(
      missing ? "BLOCKER" : "UNKNOWN",
      "Ledger invariants",
      missing
        ? "views MISSING — apply prisma/sql/003-ledger.sql with `npx prisma " +
          "db execute`; until then /api/withdrawals and /api/intents/quote " +
          "refuse every request"
        : `could not read: ${msg.slice(0, 70)}`
    );
  }

  await prisma.$disconnect();
}

/* ── 4. The rail ────────────────────────────────────────────────────────── */

async function checkRail() {
  try {
    await assertChainIds();
    add("OK", "deBridge chain ids", "all four present in supported-chains-info");
  } catch (e) {
    add("BLOCKER", "deBridge chain ids", String(e).slice(0, 70));
    return;
  }

  // A live quote for an ARBITRARY token proves the thing that actually matters:
  // that a real cross-chain buy can be priced, not just that stables can.
  const a = assetFor("solana");
  const p = new DeBridgeProvider();
  try {
    const q = await p.quote({
      userId: "preflight",
      sell: { chain: "solana", token: a.address, decimals: a.decimals, amountRaw: 10_000_000n },
      buy: { chain: "base", token: "0x4200000000000000000000000000000000000006", decimals: 18 },
      slippageBps: 50,
      recipient: "0x742d35Cc6634C0532925a3b844Bc454e4438f44e",
      sender: "3NPxXHw3SDxMQseZXkjJ5wLpYnDSuTJMZ5Ju4CoUcbgF",
    });
    add(
      q ? "OK" : "BLOCKER",
      "Live quote (arbitrary token)",
      q ? `Solana USDC 10 -> WETH on Base, cost ${q.costBps}bps` : "NO QUOTE"
    );
  } catch (e) {
    add("BLOCKER", "Live quote (arbitrary token)", String(e).slice(0, 70));
  }
}

/* ── 5. Mainnet program ids + the EVM launchpad ─────────────────────────── */

// On mainnet every program is configured ONLY by its explicit _MAINNET
// variable (src/lib/solana/programIds.ts: no fallback to the devnet id, by
// design). That makes a forgotten _MAINNET line fail SOFT at runtime — the
// consumer just sees "unconfigured" and greys the feature out — which is
// exactly why it has to fail LOUD here, before a mainnet deploy, instead.
//
// Names are written out literally (not derived from a base + "_MAINNET") so a
// grep for the variable lands here, the same reason programIds.ts takes values.
//
// BLOCKER vs DEGRADED: BLOCKER = the core launch/trade path is off (the
// launchpad, the DEX it graduates into, and the three hook programs the fee
// split and marketing kinds route through). DEGRADED = one product surface is
// off and says so. Predictions, the prediction + Bag Work escrows, Diamonds
// settlement, Zero Capital, NFT royalty and the shared ALT (unset ⇒ legacy tx
// when it fits) are DEGRADED. That split is a PRODUCT call — it is the founder's to confirm,
// not this script's to decide.
const MAINNET_SOLANA_IDS: Array<{ env: string; value: string | undefined; level: Level; what: string }> = [
  { env: "NEXT_PUBLIC_SIGMA_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID_MAINNET, level: "BLOCKER", what: "launchpad" },
  { env: "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET, level: "BLOCKER", what: "DEX (graduated pools)" },
  { env: "NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID_MAINNET, level: "BLOCKER", what: "Gold hook" },
  { env: "NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID_MAINNET, level: "BLOCKER", what: "pre-launch marketing" },
  { env: "NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID_MAINNET, level: "BLOCKER", what: "paper-hands hook" },
  { env: "NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID_MAINNET, level: "DEGRADED", what: "predictions" },
  { env: "NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID_MAINNET, level: "DEGRADED", what: "prediction escrow" },
  { env: "NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID_MAINNET, level: "DEGRADED", what: "Bag Work escrow" },
  { env: "NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID_MAINNET, level: "DEGRADED", what: "Diamonds settlement" },
  { env: "NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID_MAINNET, level: "DEGRADED", what: "Zero Capital" },
  { env: "NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_NFT_ROYALTY_PROGRAM_ID_MAINNET, level: "DEGRADED", what: "NFT royalty (collections + paid mint)" },
  { env: "NEXT_PUBLIC_SIGMA_SHARED_ALT_MAINNET", value: process.env.NEXT_PUBLIC_SIGMA_SHARED_ALT_MAINNET, level: "DEGRADED", what: "shared ALT (atomic launch)" },
];

function checkMainnetConfig() {
  // Same parse as src/lib/solanaConfig.ts SOLANA_NETWORK (unset ⇒ devnet).
  const network = process.env.NEXT_PUBLIC_SOLANA_NETWORK || "devnet";
  if (network !== "mainnet-beta") {
    add("OK", "Mainnet program ids", `skipped — Solana network is ${network}`);
    return;
  }

  for (const { env, value, level, what } of MAINNET_SOLANA_IDS) {
    const raw = value?.trim();
    if (!raw) {
      add(level, env, `unset — ${what} is OFF on mainnet (no devnet fallback)`);
      continue;
    }
    try {
      new PublicKey(raw);
      add("OK", env, what);
    } catch {
      // A malformed id resolves to "unconfigured" in the app just like an
      // unset one, so it carries the same level.
      add(level, env, `not a valid pubkey — ${what} is OFF on mainnet`);
    }
  }

  // launchpadAddress() is the app's own resolver: null for unset, malformed
  // or the zero address — so "OK" here means the create flow will accept it.
  if (launchpadAddress()) {
    add("OK", "NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM", `chain ${EVM_LAUNCHPAD_CHAIN_ID}`);
  } else {
    add(
      "BLOCKER",
      "NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM",
      process.env.NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM?.trim()
        ? "malformed or zero address — Robinhood launches are OFF"
        : "unset — Robinhood launches are OFF"
    );
  }
}

/* ── report ─────────────────────────────────────────────────────────────── */

async function main() {
  // First: it is offline, so it reports even when the network checks hang.
  checkMainnetConfig();
  await checkPrivy();
  checkGas();
  await checkDb();
  await checkRail();

  const icon: Record<Level, string> = {
    OK: "  ok  ",
    DEGRADED: " warn ",
    BLOCKER: "BLOCK ",
    UNKNOWN: "  ??  ",
  };
  console.log("\n  multi-chain preflight\n  " + "─".repeat(74));
  for (const r of results) {
    console.log(`  [${icon[r.level]}] ${r.name.padEnd(34)} ${r.detail}`);
  }

  const blockers = results.filter((r) => r.level === "BLOCKER").length;
  const unknown = results.filter((r) => r.level === "UNKNOWN").length;
  console.log("  " + "─".repeat(74));
  console.log(
    `  ${blockers} blocker(s), ${results.filter((r) => r.level === "DEGRADED").length} degraded, ${unknown} unverifiable from here\n`
  );
  if (unknown) {
    console.log(
      "  ?? means NOT CHECKED, which is not the same as working. Those live in the\n" +
        "  Privy dashboard or in a browser session and must be confirmed by hand.\n"
    );
  }
  process.exit(blockers);
}

main().catch((e) => {
  console.error("preflight failed:", e);
  process.exit(1);
});
