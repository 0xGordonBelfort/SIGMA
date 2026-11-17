// /api/launchpad/[mint] — single-launch lookup by mint. Exists for
// cold deep-links (?token=<mint> arriving from feed Q-cards, shared
// links, live-room pins) where the client holds nothing but the mint:
// the list feed (/api/launchpad/live) caps at the top-100 rows by
// volume, so resolving a specific mint through it would silently
// "not found" any quieter launch. This route reads the exact row.
//
// Response:
//   • 200 { launch: LaunchCardData }  — same serializeForCard shape
//     every launch surface (/dex, /launchpad, live rooms) consumes.
//   • 404 { error: "NOT_FOUND" }      — no TokenLaunch row for the
//     mint (deleted or never existed); callers render an honest
//     not-found state, never a fixture fallback.

import { NextResponse } from "next/server";
import { isValidMintParam, normalizeMintParam } from "@/lib/launchpad/mintParam";
import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { getDemoMode } from "@/lib/demoModeServer";
import {
  FAKE_SIGMA_LAUNCHES,
  liveFairLaunches,
  activePresales,
} from "@/components/launchpad/fakeLaunches";
import { demoFairLaunches, demoPresales } from "@/lib/launchpad/demoLaunches";

/** Demo-seam fixture resolver — the same pools (and the same gating) the
 *  /trade-view-v2/[mint] page ships. Server-safe: these arrays are plain
 *  data (terminalData is the client-tainted one — keep it out of here).
 *  Pure content (it answers a GET for a fixture mint and grants nothing),
 *  so it follows the viewer's demo switch; LAUNCHPAD_FALLBACK_FAKE is ANDed
 *  with that switch, which already implies DEMO_MODE, so `demo` is the
 *  whole seam. */
function resolveFixtureLaunch(mint: string, demo: boolean) {
  if (!demo) return null;
  return (
    [
      ...FAKE_SIGMA_LAUNCHES,
      ...liveFairLaunches(demo),
      ...activePresales(demo),
      ...demoFairLaunches(demo),
      ...demoPresales(demo),
    ].find((l) => l.mint === mint) ?? null
  );
}

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ mint: string }> }
) {
  // A checksummed 0x address (what explorers and the creator's success pane
  // show) is lowercased — Robinhood rows are stored that way (evm/record).
  const { mint: rawMint } = await ctx.params;
  const mint = rawMint ? normalizeMintParam(rawMint) : rawMint;
  // Same base58 guard the sibling chart route uses — with the same fixture
  // escape: …sigma fixture mints fail base58 by design but are the exact
  // cold-deep-link inputs this route exists for on a demo build (feed
  // Q-cards, dock tickets, ?v2= resolvers). Behind the seam they answer
  // the fixture row; a REAL mint is never contaminated (the pools only
  // hold branded fixture mints, and with the viewer's switch off this
  // resolves nothing). A fixture mint the switch does not resolve answers
  // the same 404 as a DB miss (the caller's honest "Token not found"), not a
  // 400 the deep-link resolver would show as a transient load error.
  if (!mint || !isValidMintParam(mint)) {
    if (mint && isFixtureMint(mint)) {
      const fixture = resolveFixtureLaunch(mint, await getDemoMode());
      // `fixture: true` marks a demo row, so a caller that PERSISTS what it
      // resolves (the Go Live token picker) can refuse it.
      if (fixture) return NextResponse.json({ launch: fixture, fixture: true });
      return NextResponse.json(
        { error: "NOT_FOUND", message: "No launch for this mint." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
      { status: 400 }
    );
  }
  try {
    const row = await prisma.tokenLaunch.findUnique({
      where: { mint },
      // The relation's PRESENCE is `features.marketing`. This route feeds the
      // cold ?token= deep link (terminalEntryFromLaunch → TokenTradingView), so
      // a bare row dropped the Marketing tile that the same token shows when
      // opened from the board — two answers for one token, the exact drift
      // spec §6.1 exists to prevent.
      //
      // And the community's chatEnabled: this is the read behind every
      // communities ticket and the cold deep link, so the trading view knows
      // when the creator launched without a chat (serialize.ts, 2026-10-17).
      include: {
        marketingCampaign: { select: { id: true } },
        community: { select: { chatEnabled: true } },
        // The creator's account (serializeForCard → creatorUsername /
        // creatorAvatarUrl): without it a ticket opened from this payload
        // could only show the creator WALLET, never their @handle.
        createdBy: { select: { username: true, avatarUrl: true } },
      },
    });
    if (!row) {
      // DB miss → the same fixture pools the /trade-view-v2 page resolves
      // against, so a fixture mint that happens to fit base58's length
      // (wif3…sigma is 43 chars) answers data here instead of a 404 the
      // caller renders as "Token not found".
      const fixture = resolveFixtureLaunch(mint, await getDemoMode());
      // `fixture: true` marks a demo row, so a caller that PERSISTS what it
      // resolves (the Go Live token picker) can refuse it.
      if (fixture) return NextResponse.json({ launch: fixture, fixture: true });
      return NextResponse.json(
        { error: "NOT_FOUND", message: "No launch for this mint." },
        { status: 404 }
      );
    }
    return NextResponse.json({ launch: serializeForCard(row) });
  } catch (e) {
    console.error("[launchpad/[mint]] query failed:", e);
    return NextResponse.json(
      // Generic text only — the raw Prisma message is internal detail an
      // anonymous caller has no business reading (it is logged above).
      { error: "QUERY_FAILED", message: "Could not load this launch." },
      { status: 500 }
    );
  }
}
