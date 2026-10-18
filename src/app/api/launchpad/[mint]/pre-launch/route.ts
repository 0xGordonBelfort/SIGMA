// /api/launchpad/[mint]/pre-launch — the dashboard's Pre-launch tab, one
// campaign (founder, 2026-10-17; docs/pre-launch-marketing-2026-10-17.md
// §3.5, §3.6).
//
//   GET    → { campaign: { id, mode (intent), hashtag, ticker, allocationBps,
//              thresholdWallets, windowSeconds, launchAt, claimEnd, status,
//              founderWallet, gate, drift, thresholdMet, settled,
//              wouldBeLeaves, wouldBeCut, curated }, rows, pendingMemberWrites }
//   PATCH  { mode: "OPEN" | "WHITELIST" } → the founder's INTENT
//
// THE CHAIN IS THE AUTHORITY (revision 2): `gate` and every row's `onchain`
// are read from the allocation's MarketingGate / MarketingMember accounts on
// each GET; `mode` and `desired` are the founder's intent and staging. The
// dashboard signs set_marketing_member for `pendingMemberWrites` and
// set_marketing_mode(gate.version, …) itself — this route never signs and
// never claims a write it did not see on chain. `drift` names the case the
// poll will not publish through (GATE_NOT_ON_CHAIN / GATE_MODE_DRIFT).
//
// GET also runs the curated record's reconcile (POST …/curated/record), so a
// founder who published slices and closed the tab before the record POST
// still has them recorded — "a closed tab never loses a publish".
//
// PATCH. Open → Whitelist on a running campaign SEEDS the current Open
// leaves as APPROVED rows for the founder to review (the list is how a
// private campaign is built — "in private mode, adding wallets is how the
// list gets built"). AN EMPTY SEED IS ALLOWED (review [12], 2026-10-17):
// "Open and private are switchable from the dashboard at any time", and a
// campaign nobody has earned on yet — X credits at zero, a quiet first day —
// was otherwise locked in Open, since Open cannot add. The intent flips with
// `seeded: 0` and `drift: "GATE_NOT_ON_CHAIN"`; the founder builds the list
// with the Whitelist add, and the CHAIN switch stays gated where it always
// was — set_marketing_mode refuses a whitelist with no approved member
// (MarketingWhitelistEmpty, 6099) and the dashboard does not offer it until
// `gate.approvedCount > 0`. Until then the poll defers by name and nothing
// is published that the founder did not mean (intent vs enforced, §3.5).
// Whitelist → Open writes the intent only; the APPROVED rows stay (rows are
// never deleted) for a flip back. Founder-curated is fixed at creation in
// both directions (MODE_LOCKED) — it is a chain shape, not a switch. Every
// write 409 WINDOW_CLOSED from claim_end.
//
// The refusal vocabulary is preLaunchServer.ts's (the gold-hour template).

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  WINDOW_CLOSED_RESPONSE,
  buildPreLaunchView,
  chainUnreadable,
  loadCampaignScores,
  preLaunchAuth,
  readChainState,
  reconcileCurated,
  refuse,
  windowClosed,
  type ChainState,
} from "@/lib/marketing/preLaunchServer";
import { gateDrift, planModeLeaves } from "@/lib/marketing/poll";
import { founderWalletSet, resolveWalletListsForUsers } from "@/lib/marketing/campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { mint } = await ctx.params;
  const auth = await preLaunchAuth(mint, { write: false, requireCampaign: true });
  if (!auth.ok) return auth.res;
  const campaign = auth.campaign!;

  let chain: ChainState;
  try {
    chain = await readChainState(mint);
  } catch (e) {
    return chainUnreadable(e);
  }
  if (campaign.mode === "CURATED" && chain.allocation?.curated) {
    // Best effort: a mismatch or an RPC blip is the view's `unpublished`, not
    // a failed page.
    await reconcileCurated(campaign, chain.allocation, null).catch((e) =>
      console.error("[pre-launch] curated reconcile failed:", e instanceof Error ? e.message : e)
    );
  }
  try {
    return NextResponse.json(await buildPreLaunchView(campaign, chain), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[pre-launch] view failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { mint } = await ctx.params;
  const auth = await preLaunchAuth(mint, { write: true, requireCampaign: true });
  if (!auth.ok) return auth.res;
  const campaign = auth.campaign!;

  let mode: unknown;
  try {
    mode = ((await req.json()) as { mode?: unknown } | null)?.mode;
  } catch {
    mode = undefined;
  }
  if (mode === "CURATED" || campaign.mode === "CURATED") {
    return refuse(
      409,
      "MODE_LOCKED",
      "Founder-curated is a direct allocation fixed at creation — it has no open/whitelist switch, and no campaign can become one."
    );
  }
  if (mode !== "OPEN" && mode !== "WHITELIST") {
    return refuse(400, "BAD_MODE", 'mode must be "OPEN" or "WHITELIST".');
  }

  let chain: ChainState;
  try {
    chain = await readChainState(mint);
  } catch (e) {
    return chainUnreadable(e);
  }
  if (windowClosed(campaign, chain.allocation)) return WINDOW_CLOSED_RESPONSE();
  if (mode === campaign.mode) {
    return NextResponse.json({ ok: true, mode, seeded: 0, changed: false, drift: gateDrift(mode, chain.gate) });
  }

  const now = new Date();
  if (mode === "OPEN") {
    await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { mode, modeChangedAt: now }, select: { id: true } });
    return NextResponse.json({ ok: true, mode, seeded: 0, changed: true, drift: gateDrift(mode, chain.gate) });
  }

  // Open → Whitelist: seed the wallets the Open snapshot would pay right now
  // (the poll's own planner over the chain's member list — removals and the
  // founder set already out), unless the founder already staged them; a row
  // the founder REMOVED stays removed.
  const scores = await loadCampaignScores(campaign);
  const [wallets, founderWallets] = await Promise.all([
    resolveWalletListsForUsers([...new Set(scores.map((s) => s.userId))], "solana"),
    founderWalletSet(campaign.createdById, chain.allocation?.founder ?? null, "solana"),
  ]);
  const plan = planModeLeaves({ mode: "OPEN", scores, wallets, members: chain.members, founderWallets, chain: "solana" });
  const existing = await prisma.marketingParticipant.findMany({
    where: { campaignId: campaign.id },
    select: { wallet: true, status: true },
  });
  const staged = new Map(existing.map((r) => [r.wallet, r.status] as const));
  const seeds = plan.leaves.filter((l) => {
    const st = staged.get(l.wallet);
    return st === undefined || st === "CLEARED";
  });
  // No WHITELIST_EMPTY here any more (header): an empty seed flips the intent
  // and leaves the list for the founder to build.
  await prisma.$transaction([
    ...seeds.map((l) =>
      prisma.marketingParticipant.upsert({
        where: { campaignId_wallet: { campaignId: campaign.id, wallet: l.wallet } },
        // A seed is a scorer on this board, so its row names the scorer
        // (review [9]); a shared wallet's leaf names no one.
        create: { campaignId: campaign.id, wallet: l.wallet, userId: l.userId, status: "APPROVED", addedById: auth.userId },
        update: { status: "APPROVED" },
      })
    ),
    prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { mode, modeChangedAt: now }, select: { id: true } }),
  ]);
  return NextResponse.json({ ok: true, mode, seeded: seeds.length, changed: true, drift: gateDrift(mode, chain.gate) });
}
