// /api/launchpad/whitelist/check — buy-gate for Whitelist-Only Bonding
// Curve launches. The swap UI calls this BEFORE signing a buy so it can
// refuse (and show why) when the connected wallet isn't on the coin's
// allowlist.
//
//   GET ?mint=<base58>&wallet=<base58>
//     → { allowed, gated, reason }   (NO username — see below)
//
// Also reports the creator-set launch timer: while the market's open is in
// the future the route answers { allowed:false, code:"LAUNCH_NOT_OPEN",
// opensAt } for ANY launch (whitelisted or not), before the whitelist
// resolution below.
//
// Resolution: wallet → User (embeddedWalletAddress or legacy
// walletAddress) → username → membership in LaunchWhitelistEntry for the
// mint (matched by username OR resolved userId).
//
// ⚠️ THIS HEADER USED TO SAY "a PRODUCT-layer gate, not on-chain enforcement.
// A buy tx sent directly to the program bypasses it." That is no longer true
// of EITHER dimension, and saying it sends the next reader looking for a hole
// that has been closed twice:
//
//   · the allowlist is enforced on chain — `buy` verifies a merkle proof
//     against Market.whitelist_root for PresaleWhitelist launches;
//   · the timer is enforced on chain — every swap path refuses before
//     Market.trading_starts_at.
//
// So this route no longer GATES anything. It REPORTS what the program will
// do, which is why the timer half now reads the chain instead of a database
// column nothing enforced (see readOpenFromChain). Public + read-only, with
// the two enumeration bounds described at the top of GET below.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { prisma } from "@/lib/prisma";
import { decideWhitelistGate } from "@/lib/launchpad/whitelist";
import { getConnection } from "@/lib/solanaConfig";
import { deriveSigmaMarket } from "@/lib/solana/programs";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";

/** The market's open, READ FROM THE CHAIN.
 *
 *  ⚠️ THIS USED TO READ `TokenLaunch.launchOpensAt`, AND THAT COLUMN HAD NO
 *  AUTHORITY BEHIND IT. /api/launchpad/metadata stamped it as
 *  `Date.now() + launchTimerHours * 3_600_000` from a number in the request
 *  body, and `create_launch` took no delay at all — so the creator's launch
 *  timer existed nowhere but this database, enforced by nothing but this route,
 *  whose only callers are UI components. A buy sent straight to the program
 *  ignored it completely. The module it delegates to says as much in its own
 *  words: src/lib/launchpad/whitelist.ts calls this check "advisory".
 *
 *  `Market.trading_starts_at` is now on chain and every swap path — buy, sell,
 *  buy_v2, sell_v2 — refuses before it. So this answer has an authority, and
 *  the route's job is to MIRROR it, exactly as evm/record/route.ts mirrors
 *  `tradingStartsAt` on the Robinhood side. Same hole, different costume.
 *
 *  THREE OUTCOMES, NOT TWO. Open, not-open, and could-not-tell — an RPC
 *  failure or an undecodable account is its own answer and is never folded
 *  into either of the other two.
 *
 *  ⚠️ COULD-NOT-TELL PASSES, AND ONLY BECAUSE THE CHAIN NOW ENFORCES THIS.
 *  Failing closed here would disable the buy button across every launch on the
 *  product for the duration of any RPC blip, since this gate runs for gated and
 *  plain launches alike. Passing costs a user at most one signature fee and a
 *  `TradingNotOpen` from the program, which is the arbiter either way. Before
 *  S3 that polarity would have been a real hole — there was nothing behind the
 *  route. It is affordable now precisely because there is.
 *
 *  Cost: one extra `getAccountInfo` per call, unconditionally. Reading the
 *  database first as a cheap negative filter is what created the hole — a row
 *  that disagrees with the chain is exactly the case this must catch. */
async function readOpenFromChain(
  mint: string
): Promise<{ opensAt: Date | null; verified: boolean }> {
  try {
    const [marketPda] = deriveSigmaMarket(new PublicKey(mint));
    const account = await getConnection().getAccountInfo(marketPda, "confirmed");
    if (!account) return { opensAt: null, verified: false };
    const market = decodeMarketAccount(account.data);
    if (!market) return { opensAt: null, verified: false };
    const opensMs = Number(market.tradingStartsAt) * 1000;
    return {
      // Past or equal → open, and NULL rather than a timestamp in the past:
      // every "is it open yet" comparison downstream reads a past date as a
      // scheduled launch that already opened, which is true for the wrong
      // reason and renders a spurious countdown.
      opensAt: opensMs > Date.now() ? new Date(opensMs) : null,
      verified: true,
    };
  } catch {
    return { opensAt: null, verified: false };
  }
}

const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Header-independent sweep bound for GATED launches — see the note at its
// use site. Sized far above honest traffic: every caller (SimpleSwapPanel,
// ModalRightColumn, TradeViewV2, MobileLiveLayout) checks once per buy
// click, and an allowlist is by definition a small, fixed membership.
const MINT_SWEEP_LIMIT = { max: 600, windowMs: 60_000 };

export async function GET(req: Request) {
  // Public + unauthenticated by design (the gate must answer for a wallet
  // that has not signed in yet), so bound enumeration: without this, the
  // route could be swept across address space to probe whitelist membership.
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`whitelist:check:${ip}`, {
    max: 60,
    windowMs: 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint");
  const wallet = searchParams.get("wallet");

  if (!mint || !BASE58_REGEX.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Pass ?mint=<base58>" },
      { status: 400 }
    );
  }

  // `launchOpensAt` is DELIBERATELY NOT SELECTED. It is a mirror of the chain
  // now (see readOpenFromChain), and selecting it here is how it would quietly
  // become the answer again the next time someone reaches for the cheaper read.
  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { whitelistBondingCurve: true },
  });

  // ── Launch-timer gate, AGAINST THE CHAIN ──
  // Checked BEFORE the not-gated early return so plain launches with a timer
  // are covered too, and before the per-mint sweep bucket — no membership bit
  // leaks here (the wallet is not even consulted). `reason` stays the human
  // string every swap surface renders verbatim; `code` + `opensAt` are the
  // machine discriminator for surfaces that want a countdown instead.
  const open = await readOpenFromChain(mint);
  if (open.opensAt) {
    return NextResponse.json({
      allowed: false,
      gated: launch?.whitelistBondingCurve ?? false,
      reason: `Trading opens in ${opensInLabel(
        open.opensAt
      )} — the creator set a launch timer.`,
      code: "LAUNCH_NOT_OPEN",
      opensAt: open.opensAt.toISOString(),
      username: null,
    });
  }

  // Unknown mint or non-gated launch → not gated, always allowed. This
  // keeps the gate a no-op for every normal launch.
  //
  // `openUnverified` rides along on every allowed answer: the timer check
  // above passed, but a surface should be able to tell "the chain says it is
  // open" from "the chain could not be reached". A silent pass that cannot be
  // distinguished from a checked one is the thing that made the old column
  // believable for as long as it was.
  if (!launch || !launch.whitelistBondingCurve) {
    return NextResponse.json({
      ...decideWhitelistGate({ gated: false, buyerUsername: null, onList: false }),
      username: null,
      openUnverified: !open.verified,
    });
  }

  // From here on the response carries a membership bit, so pay into a
  // SECOND bucket keyed by the mint. The per-IP bucket above is keyed on
  // x-forwarded-for, which any client can forge unless a trusted proxy
  // overwrites it — rotate the header and you get a fresh 60/min bucket
  // per fabricated IP, which is no bound at all. The mint is the one thing
  // an attacker cannot vary while sweeping wallets against one allowlist,
  // so it is what actually bounds the sweep. Deliberately AFTER the
  // whitelistBondingCurve check: normal launches answer allowed:true
  // without consuming a slot, so the gate stays a true no-op for them.
  const sweep = await rateLimit(`whitelist:check:mint:${mint}`, MINT_SWEEP_LIMIT);
  if (!sweep.ok) return rateLimited(sweep.retryAfterMs);

  // Gated launch but no wallet supplied (e.g. disconnected) → blocked.
  if (!wallet || !BASE58_REGEX.test(wallet)) {
    return NextResponse.json({
      ...decideWhitelistGate({ gated: true, buyerUsername: null, onList: false }),
      username: null,
    });
  }

  // Resolve the connected wallet → user. A wallet can sit on either the
  // Privy embedded address (primary) or the legacy external address.
  const user = await prisma.user.findFirst({
    where: {
      OR: [{ embeddedWalletAddress: wallet }, { walletAddress: wallet }],
    },
    select: { id: true, username: true },
  });

  if (!user) {
    // `username` is deliberately NOT echoed — see the note on the success
    // response below.
    return NextResponse.json(
      decideWhitelistGate({ gated: true, buyerUsername: null, onList: false })
    );
  }

  const buyerUsername = user.username.toLowerCase();
  const entry = await prisma.launchWhitelistEntry.findFirst({
    where: {
      mint,
      // userId is authoritative when the entry has one. The handle match is
      // ONLY for entries added by @handle before an account resolved
      // (userId null): username is a stale denormalized copy, so after a
      // rename, whoever claimed the freed handle used to inherit the pass.
      OR: [{ userId: user.id }, { userId: null, username: buyerUsername }],
    },
    select: { id: true },
  });

  // The @handle is NOT returned. This route is public and unauthenticated,
  // so echoing it turned any wallet address into a Sigma identity lookup:
  // an attacker creates one whitelist-gated launch, then iterates arbitrary
  // Solana addresses against it to bulk-map every user's trading wallet to
  // their public handle. Every caller (SimpleSwapPanel, ModalRightColumn,
  // MobileLiveLayout) reads only `allowed` / `reason`, so nothing needs it.
  return NextResponse.json(
    decideWhitelistGate({ gated: true, buyerUsername, onList: !!entry })
  );
}

/** "2h 5m" / "45m" until the launch timer ends — the human half of the
 *  LAUNCH_NOT_OPEN refusal (machine half: `code` + `opensAt`). */
function opensInLabel(opensAt: Date): string {
  const totalMin = Math.max(
    1,
    Math.ceil((opensAt.getTime() - Date.now()) / 60_000)
  );
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
