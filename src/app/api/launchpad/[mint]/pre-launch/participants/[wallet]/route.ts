// /api/launchpad/[mint]/pre-launch/participants/[wallet] — remove, undo, or
// re-slice one wallet (founder, 2026-10-17; docs/pre-launch-marketing-
// 2026-10-17.md §3.5).
//
//   DELETE                       → REMOVED (never a row DELETE)
//   PATCH { status: "CLEARED" }  → the Open-mode undo of a removal
//   PATCH { sliceBps }           → a curated slice's new size
//
// DELETE, Open / Whitelist: REMOVED for THIS wallet only (review [9],
// 2026-10-17). It used to expand to every Solana wallet of whoever owns it
// and answer with the list — so a DELETE of any address named that
// account's whole wallet set, a wallet-clustering oracle about people who
// never took part. One wallet is enough for the prune: the poll excludes a
// user ANY of whose wallets is REMOVED on chain (planModeLeaves), so the
// wallet the board shows catches the user, primary changes included. In
// OPEN the wallet must already be a participant — the wallet a scorer is
// shown at on this campaign's board, a staged row, or a member on chain —
// else 409 NOT_A_PARTICIPANT: the only wallets Open can prune are the ones the
// founder can see. A wallet that is only there because the founder added it,
// that has earned nothing and that the chain has never heard of, is not pruned
// but un-added (CLEARED): nothing to sign, and it is as free to earn as anybody
// again. Any other is staged here as REMOVED; the
// founder signs set_marketing_member(REMOVED) from the dashboard, and from
// that signature the program refuses the wallet's claim
// (MarketingMemberRemoved) — immediate, on chain. A share already published
// stays in the floored denominator and burns at settle; nothing is
// redistributed and nothing already claimed is taken back.
// DELETE, Founder-curated: the slice leaves the draft (REMOVED) — refused for
// a wallet that has claimed (SLICE_BELOW_CLAIMED): a claim is never clawed
// back, so its slice can never fall below it.
//
// PATCH { status }: only CLEARED, never APPROVED — so an Open undo can never
// become a whitelist add at the next flip; an approval is a POST. Undoes THIS
// wallet's removal
// (staged or on chain) — the same one wallet a DELETE removed.
// Founder-curated has no list (MODE_LOCKED).
//
// Responses are counts (`removed: 1`, `cleared: 1`, `written: 1`), never a
// wallet the caller did not send. A row a write creates records a user only
// when the board already names the wallet's scorer (preLaunchServer.ts
// header): an existing row keeps its own.
// PATCH { sliceBps }: Founder-curated only (NOT_CURATED), the row must hold a
// slice (NOT_A_PARTICIPANT), floor = claimed, Σ max(slice, claimed) ≤ the
// allocation.
//
// The founder's own wallet is never written (FOUNDER_CANNOT_PARTICIPATE — the
// program refuses set_marketing_member on allocation.founder). 409
// WINDOW_CLOSED from claim_end; creator-only; 60 writes / min.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isValidAddressFor } from "@/lib/wallets/chains";
import {
  WINDOW_CLOSED_RESPONSE,
  chainUnreadable,
  curatedSliceRefusal,
  loadScorerWallets,
  preLaunchAuth,
  readChainState,
  refuse,
  windowClosed,
  type ChainState,
  type PreLaunchCampaign,
} from "@/lib/marketing/preLaunchServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string; wallet: string }> };

type Ready =
  | { ok: true; userId: string; campaign: PreLaunchCampaign; chain: ChainState; wallet: string }
  | { ok: false; res: Response };

async function prepare(ctx: Ctx): Promise<Ready> {
  const { mint, wallet: rawWallet } = await ctx.params;
  const auth = await preLaunchAuth(mint, { write: true, requireCampaign: true });
  if (!auth.ok) return auth;
  const wallet = decodeURIComponent(rawWallet ?? "").trim();
  if (!isValidAddressFor("solana", wallet)) {
    return { ok: false, res: refuse(400, "BAD_WALLET", "That is not a Solana wallet address.") };
  }
  let chain: ChainState;
  try {
    chain = await readChainState(mint);
  } catch (e) {
    return { ok: false, res: chainUnreadable(e) };
  }
  if (!chain.allocation) {
    return { ok: false, res: refuse(409, "NO_ALLOCATION", "No pre-launch marketing allocation exists on chain for this mint.") };
  }
  if (windowClosed(auth.campaign!, chain.allocation)) return { ok: false, res: WINDOW_CLOSED_RESPONSE() };
  if (wallet === chain.allocation.founder) {
    return {
      ok: false,
      res: refuse(409, "FOUNDER_CANNOT_PARTICIPATE", "The founder's own wallet is never on the list — the founder never claims."),
    };
  }
  return { ok: true, userId: auth.userId, campaign: auth.campaign!, chain, wallet };
}

/** What this campaign already knows about `wallet`: its staged row, its
 *  member account on chain, and — farmed modes — the scorer the board shows
 *  at it. Nothing here asks who OWNS the wallet (header). */
async function participantFacts(
  campaign: PreLaunchCampaign,
  chain: ChainState,
  wallet: string
): Promise<{ staged: { status: string; userId: string | null } | null; onchain: string | null; scorer: string | null }> {
  const staged = await prisma.marketingParticipant.findUnique({
    where: { campaignId_wallet: { campaignId: campaign.id, wallet } },
    select: { status: true, userId: true },
  });
  const onchain = chain.members.find((m) => m.wallet === wallet)?.status ?? null;
  const scorer = (await loadScorerWallets(campaign, chain.members)).get(wallet)?.userId ?? null;
  return { staged, onchain, scorer };
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const r = await prepare(ctx);
  if (!r.ok) return r.res;
  const { campaign, chain, wallet } = r;

  if (campaign.mode === "CURATED") {
    if ((chain.claims.get(wallet) ?? 0n) > 0n) {
      return refuse(
        409,
        "SLICE_BELOW_CLAIMED",
        "This wallet has already claimed from its slice — a claim is never taken back, so the slice can't be removed."
      );
    }
    const row = await prisma.marketingParticipant.findUnique({
      where: { campaignId_wallet: { campaignId: campaign.id, wallet } },
      select: { id: true },
    });
    if (!row) return refuse(404, "NOT_A_PARTICIPANT", "That wallet holds no slice here.");
    await prisma.marketingParticipant.update({ where: { id: row.id }, data: { status: "REMOVED" } });
    return NextResponse.json({ ok: true, removed: 1 });
  }

  const facts = await participantFacts(campaign, chain, wallet);
  if (campaign.mode === "OPEN" && !facts.staged && !facts.onchain && !facts.scorer) {
    return refuse(
      409,
      "NOT_A_PARTICIPANT",
      "That wallet isn't on this campaign's board or list, so there is nothing to remove."
    );
  }
  // Only the founder's add put it here: taking that back bans nobody (header).
  const onlyAdded = facts.staged?.status === "APPROVED" && (facts.onchain ?? "CLEARED") === "CLEARED" && !facts.scorer;
  await prisma.marketingParticipant.upsert({
    where: { campaignId_wallet: { campaignId: campaign.id, wallet } },
    // A new row names the board's scorer, or no one; never the wallet's owner.
    create: { campaignId: campaign.id, wallet, userId: facts.scorer, status: "REMOVED", addedById: r.userId },
    update: { status: onlyAdded ? "CLEARED" : "REMOVED" },
  });
  return NextResponse.json({ ok: true, removed: 1 });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const r = await prepare(ctx);
  if (!r.ok) return r.res;
  const { campaign, chain, wallet } = r;
  let body: { status?: unknown; sliceBps?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return refuse(400, "BAD_BODY", 'Body must be JSON: { status: "CLEARED" } or { sliceBps }.');
  }

  if (body.status !== undefined) {
    if (body.status !== "CLEARED") {
      return refuse(
        400,
        "BAD_STATUS",
        'Only "CLEARED" (undo a removal) is accepted here — approving a wallet is an add.'
      );
    }
    if (campaign.mode === "CURATED") {
      return refuse(409, "MODE_LOCKED", "A founder-curated allocation has no list — change its slices instead.");
    }
    // Undo exactly this wallet's removal: staged REMOVED, or REMOVED on
    // chain (a removal signed from elsewhere).
    const facts = await participantFacts(campaign, chain, wallet);
    if (facts.staged?.status !== "REMOVED" && facts.onchain !== "REMOVED") {
      return refuse(409, "NOT_REMOVED", "That wallet is not removed — there is nothing to undo.");
    }
    await prisma.marketingParticipant.upsert({
      where: { campaignId_wallet: { campaignId: campaign.id, wallet } },
      create: { campaignId: campaign.id, wallet, userId: facts.scorer, status: "CLEARED", addedById: r.userId },
      update: { status: "CLEARED" },
    });
    return NextResponse.json({ ok: true, cleared: 1 });
  }

  if (body.sliceBps !== undefined) {
    if (campaign.mode !== "CURATED") {
      return refuse(409, "NOT_CURATED", "Only a founder-curated allocation has slices.");
    }
    const allocation = chain.allocation!;
    const sliceBps = body.sliceBps;
    if (typeof sliceBps !== "number" || !Number.isInteger(sliceBps) || sliceBps < 1 || sliceBps > allocation.allocationBps) {
      return refuse(
        400,
        "SLICE_REQUIRED",
        `A curated slice is a whole number of basis points of supply, 1–${allocation.allocationBps}.`
      );
    }
    const rows = await prisma.marketingParticipant.findMany({
      where: { campaignId: campaign.id, status: "APPROVED" },
      select: { id: true, wallet: true, sliceBps: true },
    });
    const mine = rows.find((x) => x.wallet === wallet && (x.sliceBps ?? 0) > 0);
    if (!mine) return refuse(404, "NOT_A_PARTICIPANT", "That wallet holds no slice here — add it first.");
    const slices = new Map(rows.filter((x) => (x.sliceBps ?? 0) > 0).map((x) => [x.wallet, x.sliceBps as number] as const));
    slices.set(wallet, sliceBps);
    const refusal = curatedSliceRefusal({
      slices,
      claims: chain.claims,
      allocationBps: allocation.allocationBps,
      reserved: allocation.reserved,
    });
    if (refusal) return refuse(409, refusal.code, refusal.message);
    await prisma.marketingParticipant.update({ where: { id: mine.id }, data: { sliceBps } });
    return NextResponse.json({ ok: true, written: 1 });
  }

  return refuse(400, "BAD_BODY", 'Send { status: "CLEARED" } or { sliceBps }.');
}
