// POST /api/launchpad/[mint]/pre-launch/curated/record — record the founder's
// own publish of its curated slices (founder, 2026-10-17; docs/pre-launch-
// marketing-2026-10-17.md §3.4, §3.5).
//
//   body  { signature?: string }   — publish_curated_snapshot's signature (a HINT)
//   200   { ok: true, version, root, recorded, publishedTx }
//   409   NOT_CURATED · NO_ALLOCATION · NOT_PUBLISHED · CURATED_ROOT_MISMATCH · SNAPSHOT_VERSION_TAKEN
//
// The composer calls this right after the founder signs the publish (and the
// pipeline treats any 2xx as recorded); the dashboard's "Publish slices"
// does the same. THE BODY IS NOT THE SOURCE: the route reads the allocation
// and writes the MarketingSnapshot + leaves only when the chain's root IS the
// tree of the APPROVED slices staged for this campaign — so the proof route
// can never serve a leaf the chain does not pay. The signature is stored as
// `publishedTx` only after it is checked on chain (a successful
// publish_curated_snapshot touching this allocation); otherwise the chain's
// own history is searched, and nothing is invented. Idempotent: a second
// call answers `recorded: false`. GET /api/launchpad/[mint]/pre-launch runs
// the same reconcile, so a founder who closed the tab loses nothing.
// Creator-only; 60 writes / min.

import { NextResponse } from "next/server";
import {
  chainUnreadable,
  preLaunchAuth,
  readChainState,
  reconcileCurated,
  refuse,
  type ChainState,
} from "@/lib/marketing/preLaunchServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { mint } = await ctx.params;
  const auth = await preLaunchAuth(mint, { write: true, requireCampaign: true });
  if (!auth.ok) return auth.res;
  const campaign = auth.campaign!;
  if (campaign.mode !== "CURATED") {
    return refuse(409, "NOT_CURATED", "This campaign is not founder-curated — its snapshot comes from the leaderboard.");
  }
  let signature: string | null = null;
  try {
    const b = (await req.json().catch(() => null)) as { signature?: unknown } | null;
    signature = typeof b?.signature === "string" && b.signature.trim() ? b.signature.trim() : null;
  } catch {
    signature = null;
  }

  let chain: ChainState;
  try {
    chain = await readChainState(mint);
  } catch (e) {
    return chainUnreadable(e);
  }
  try {
    const r = await reconcileCurated(campaign, chain.allocation, signature);
    if (!r.ok) return refuse(409, r.code, r.message);
    return NextResponse.json({ ok: true, version: r.version, root: r.root, recorded: r.recorded, publishedTx: r.publishedTx });
  } catch (e) {
    console.error("[pre-launch/curated/record] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
