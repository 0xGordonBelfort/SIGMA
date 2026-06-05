// /api/launchpad/whitelist/check — buy-gate for Whitelist-Only Bonding
// Curve launches. The swap UI calls this BEFORE signing a buy so it can
// refuse (and show why) when the connected wallet isn't on the coin's
// allowlist.
//
//   GET ?mint=<base58>&wallet=<base58>
//     → { allowed, gated, reason, username }
//
// Resolution: wallet → User (embeddedWalletAddress or legacy
// walletAddress) → username → membership in LaunchWhitelistEntry for the
// mint (matched by username OR resolved userId).
//
// ⚠️ This is a PRODUCT-layer gate, not on-chain enforcement. A buy tx
// sent directly to the program bypasses it. See src/lib/launchpad/
// whitelist.ts for the enforcement-boundary note. Public + read-only —
// no auth, no rate-limit beyond the platform default.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decideWhitelistGate } from "@/lib/launchpad/whitelist";

const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(req: Request) {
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
    select: { whitelistBondingCurve: true },
  });

  // Unknown mint or non-gated launch → not gated, always allowed. This
  // keeps the gate a no-op for every normal launch.
  if (!launch || !launch.whitelistBondingCurve) {
    return NextResponse.json({
      ...decideWhitelistGate({ gated: false, buyerUsername: null, onList: false }),
      username: null,
    });
  }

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
    return NextResponse.json({
      ...decideWhitelistGate({ gated: true, buyerUsername: null, onList: false }),
      username: null,
    });
  }

  const buyerUsername = user.username.toLowerCase();
  const entry = await prisma.launchWhitelistEntry.findFirst({
    where: {
      mint,
      OR: [{ username: buyerUsername }, { userId: user.id }],
    },
    select: { id: true },
  });

  return NextResponse.json({
    ...decideWhitelistGate({
      gated: true,
      buyerUsername,
      onList: !!entry,
    }),
    username: buyerUsername,
  });
}
