// POST /api/launchpad/[mint]/pre-launch/register — the recovery path for an
// on-chain allocation with no campaign (founder, 2026-10-17;
// docs/pre-launch-marketing-2026-10-17.md §3.5; review:server #8).
//
//   body  { hashtag }    (Open; ignored for a founder-curated allocation)
//   200   { ok: true, campaign: { id, mode, hashtag } }
//   409   ALREADY_REGISTERED · NO_ALLOCATION · FOUNDER_MISMATCH · WINDOW_CLOSED ·
//         HASHTAG_TAKEN · TICKER_TAKEN        400 INVALID_HASHTAG
//
// The pre-signature check (GET /api/marketing/hashtag/check) runs before the
// creator signs, and registration runs after the metadata write — between
// the two another launch can take the hashtag, or the write can fail. The
// allocation is on chain either way, and one that no campaign farms burns at
// claim_end (O11). This lets the creator register it, under a hashtag that
// is free, until the window closes. Everything the campaign records is the
// CHAIN's: the bps, the window and the shape (a founder-curated allocation
// registers as CURATED with no hashtag — its slices are added from the
// dashboard). The allocation must be the creator's (its founder one of the
// creator's wallets, the poll's adoption rule) — a stranger's vault is not
// this creator's to register. The ticker index still applies (§4): a ticker
// that ever had a campaign cannot register again, and the route says so.
// Creator-only; 60 writes / min.

import { NextResponse } from "next/server";
import {
  chainUnreadable,
  preLaunchAuth,
  readChainState,
  refuse,
  windowClosed,
  WINDOW_CLOSED_RESPONSE,
  type ChainState,
} from "@/lib/marketing/preLaunchServer";
import {
  checkCampaignKeyAvailability,
  registerMarketingCampaign,
  resolveAllWalletsForUser,
} from "@/lib/marketing/campaigns";
import { inspectHashtag } from "@/lib/marketing/hashtag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string }> };

const REASON_STATUS: Record<string, number> = {
  TICKER_TAKEN: 409,
  HASHTAG_TAKEN: 409,
  INVALID_HASHTAG: 400,
  INVALID_SLICES: 400,
  INVALID_MODE: 400,
  INVALID_BPS: 409,
  INVALID_WINDOW: 409,
  INVALID_TICKER: 409,
  SOLANA_ONLY: 409,
  NOT_MIGRATED: 503,
  WRITE_FAILED: 500,
};

export async function POST(req: Request, ctx: Ctx) {
  const { mint } = await ctx.params;
  const auth = await preLaunchAuth(mint, { write: true, requireCampaign: false });
  if (!auth.ok) return auth.res;
  if (auth.campaign) {
    return refuse(409, "ALREADY_REGISTERED", "This launch already has a pre-launch marketing campaign.");
  }
  const rawHashtag = ((await req.json().catch(() => null)) as { hashtag?: unknown } | null)?.hashtag;

  let chain: ChainState;
  try {
    chain = await readChainState(mint);
  } catch (e) {
    return chainUnreadable(e);
  }
  const allocation = chain.allocation;
  if (!allocation) {
    return refuse(409, "NO_ALLOCATION", "No pre-launch marketing allocation exists on chain for this mint — there is nothing to register.");
  }
  if (windowClosed({ claimEnd: null }, allocation)) return WINDOW_CLOSED_RESPONSE();
  const creatorWallets = await resolveAllWalletsForUser(auth.userId, "solana");
  if (!creatorWallets.includes(allocation.founder)) {
    return refuse(
      409,
      "FOUNDER_MISMATCH",
      "This allocation was created by a wallet that is not one of yours on Sigma — link that wallet, then register."
    );
  }

  const curated = allocation.curated;
  let hashtag: string | null = null;
  if (!curated) {
    const v = inspectHashtag(typeof rawHashtag === "string" ? rawHashtag : null);
    if (!v.ok) return refuse(400, "INVALID_HASHTAG", v.reason);
    hashtag = v.tag;
  }
  const free = await checkCampaignKeyAvailability({ ticker: auth.launch.ticker, tag: hashtag });
  if (!free.available) {
    const code = free.code === "TAKEN" ? "HASHTAG_TAKEN" : free.code === "TICKER_TAKEN" ? "TICKER_TAKEN" : "INVALID_HASHTAG";
    return refuse(code === "INVALID_HASHTAG" ? 400 : 409, code, free.reason);
  }

  const r = await registerMarketingCampaign({
    launchId: auth.launch.id,
    ticker: auth.launch.ticker,
    chain: "solana",
    mint,
    allocationBps: allocation.allocationBps,
    windowSeconds: allocation.windowSeconds,
    createdById: auth.userId,
    mode: curated ? "CURATED" : "OPEN",
    hashtag,
    slices: curated ? [] : null,
    requireSlices: false,
    // The allocation is on chain and the creator's: as verified as a launch
    // gets, so the pull's registry row is written now.
    chainVerified: true,
    launchCreatedAt: auth.launch.createdAt,
    founderWallet: allocation.founder,
  });
  if (!r.registered) {
    return refuse(REASON_STATUS[r.reason] ?? 500, r.reason, `The campaign could not be registered (${r.reason}).`);
  }
  return NextResponse.json({
    ok: true,
    campaign: { id: r.campaign.id, mode: r.campaign.mode, hashtag: r.campaign.hashtag },
  });
}
