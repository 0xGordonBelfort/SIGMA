// /api/launchpad/whitelist/check — buy-gate for Whitelist-Only Bonding
// Curve launches. The swap UI calls this BEFORE signing a buy so it can
// refuse (and show why) when the connected wallet isn't on the coin's
// allowlist.
//
//   GET ?mint=<base58>&wallet=<base58>
//     → { allowed, gated, reason }   (NO username — see below)
//
// Also enforces the creator-set launch timer: while launchOpensAt is in
// the future the route answers { allowed:false, code:"LAUNCH_NOT_OPEN",
// opensAt } for ANY launch (whitelisted or not), before the whitelist
// resolution below.
//
// Resolution: wallet → User (embeddedWalletAddress or legacy
// walletAddress) → username → membership in LaunchWhitelistEntry for the
// mint (matched by username OR resolved userId).
//
// ⚠️ This is a PRODUCT-layer gate, not on-chain enforcement. A buy tx
// sent directly to the program bypasses it. See src/lib/launchpad/
// whitelist.ts for the enforcement-boundary note. Public + read-only,
// with the two enumeration bounds described at the top of GET below.

import { NextResponse } from "next/server";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { prisma } from "@/lib/prisma";
import { decideWhitelistGate } from "@/lib/launchpad/whitelist";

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
  const gate = rateLimit(`whitelist:check:${ip}`, {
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

  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { whitelistBondingCurve: true, launchOpensAt: true },
  });

  // ── Launch-timer gate ──
  // A future launchOpensAt refuses the buy regardless of whitelist state
  // (same app-layer boundary: direct on-chain buys aren't blocked). Checked
  // BEFORE the not-gated early return so plain launches with a timer are
  // covered too, and before the per-mint sweep bucket — no membership bit
  // leaks here (the wallet isn't even consulted). Additive fields: `reason`
  // stays the human string every swap surface renders verbatim; `code` +
  // `opensAt` are the machine discriminator for surfaces that want a
  // countdown instead.
  if (launch?.launchOpensAt && launch.launchOpensAt.getTime() > Date.now()) {
    return NextResponse.json({
      allowed: false,
      gated: launch.whitelistBondingCurve,
      reason: `Trading opens in ${opensInLabel(
        launch.launchOpensAt
      )} — the creator set a launch timer.`,
      code: "LAUNCH_NOT_OPEN",
      opensAt: launch.launchOpensAt.toISOString(),
      username: null,
    });
  }

  // Unknown mint or non-gated launch → not gated, always allowed. This
  // keeps the gate a no-op for every normal launch.
  if (!launch || !launch.whitelistBondingCurve) {
    return NextResponse.json({
      ...decideWhitelistGate({ gated: false, buyerUsername: null, onList: false }),
      username: null,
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
  const sweep = rateLimit(`whitelist:check:mint:${mint}`, MINT_SWEEP_LIMIT);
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
      OR: [{ username: buyerUsername }, { userId: user.id }],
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
