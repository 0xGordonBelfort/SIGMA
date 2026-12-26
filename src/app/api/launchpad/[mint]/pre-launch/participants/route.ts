// POST /api/launchpad/[mint]/pre-launch/participants — stage a wallet on the
// campaign's list (founder, 2026-10-17; docs/pre-launch-marketing-
// 2026-10-17.md §3.5).
//
//   body  { userId?: string, wallet?: string, sliceBps?: number }   (exactly one of userId / wallet)
//   200   { ok: true, written: <count> }
//
// By the founder's intent:
//   • OPEN → APPROVED too (founder, 2026-12-25: "whitelist and open should
//     have a search bar to search for users to adds"; until then an Open list
//     could only be pruned). Anybody may earn while a list is Open, so there
//     is nothing to sign for it: the wallet is on the founder's list, and is
//     approved with the rest if the list ever turns to Whitelist. The one add
//     that does wait for a signature is a wallet REMOVED on chain, which stays
//     refused until the founder's own write lifts it (buildPreLaunchView).
//   • WHITELIST → APPROVED for the user's PAYOUT wallet (the
//     resolveWalletForUser rule), or the one pasted wallet. Only that one
//     (review [9], 2026-10-17): approving every linked wallet published the
//     account's whole wallet set to the founder, and it buys nothing — the
//     snapshot pays a user at ANY of their wallets that is approved on chain
//     (planModeLeaves). Staged only — the founder signs set_marketing_member
//     for it from the dashboard (pendingMemberWrites on the GET); nothing is
//     paid until then.
//   • CURATED → `sliceBps` (whole bps of SUPPLY, ≥ 1) required
//     (SLICE_REQUIRED), at the wallet the user would be paid (the
//     resolveWalletForUser rule — the wallet shown is the wallet paid); the
//     slice may not go below what the wallet already claimed
//     (SLICE_BELOW_CLAIMED) and Σ max(slice, claimed) may not exceed the
//     allocation (SLICES_EXCEED) — claimed amounts are sunk. The founder then
//     publishes the slices from the dashboard.
// Every mode: the FOUNDER SET is refused (FOUNDER_CANNOT_PARTICIPATE) —
// allocation.founder and every wallet of the creator; a user with no Solana
// wallet is NO_WALLET_ON_CHAIN. 409 WINDOW_CLOSED from claim_end, 409
// NO_ALLOCATION when the chain holds none. Creator-only, 60 writes / min.
//
// WHO A ROW NAMES (review [9]): an add BY USER records the user — the
// founder named them, so the dashboard shows their @username. A PASTED
// wallet records no one: whoever owns it is looked up only to keep the
// founder's own wallets off the list, and is never stored or answered. The
// response is a count — the wallet a by-user add approved is on the GET,
// beside the name the founder chose, exactly as /api/marketing/resolve
// showed it before the add.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isValidAddressFor } from "@/lib/wallets/chains";
import {
  WINDOW_CLOSED_RESPONSE,
  chainUnreadable,
  curatedSliceRefusal,
  ownerOfWallet,
  preLaunchAuth,
  readChainState,
  refuse,
  windowClosed,
  type ChainState,
} from "@/lib/marketing/preLaunchServer";
import { founderWalletSet, resolveWalletForUser } from "@/lib/marketing/campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mint: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { mint } = await ctx.params;
  const auth = await preLaunchAuth(mint, { write: true, requireCampaign: true });
  if (!auth.ok) return auth.res;
  const campaign = auth.campaign!;

  let body: { userId?: unknown; wallet?: unknown; sliceBps?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return refuse(400, "BAD_BODY", "Body must be JSON: { userId } or { wallet }, with sliceBps for a curated slice.");
  }
  const byUser = typeof body.userId === "string" && body.userId.trim() !== "" ? body.userId.trim() : null;
  const byWallet = typeof body.wallet === "string" && body.wallet.trim() !== "" ? body.wallet.trim() : null;
  if ((byUser === null) === (byWallet === null)) {
    return refuse(400, "BAD_BODY", "Name exactly one of userId or wallet.");
  }
  if (byWallet && !isValidAddressFor("solana", byWallet)) {
    return refuse(400, "BAD_WALLET", "That is not a Solana wallet address.");
  }

  let chain: ChainState;
  try {
    chain = await readChainState(mint);
  } catch (e) {
    return chainUnreadable(e);
  }
  const allocation = chain.allocation;
  if (!allocation) {
    return refuse(409, "NO_ALLOCATION", "No pre-launch marketing allocation exists on chain for this mint.");
  }
  if (windowClosed(campaign, allocation)) return WINDOW_CLOSED_RESPONSE();
  const curated = campaign.mode === "CURATED";

  // The ONE wallet the add names: the user's payout wallet, or the pasted
  // one. `userId` is what the row records — the named user, or no one.
  const userId: string | null = byUser;
  let wallet: string;
  if (byUser) {
    const exists = await prisma.user.findUnique({ where: { id: byUser }, select: { id: true } });
    if (!exists) return refuse(404, "USER_NOT_FOUND", "No Sigma account has that id.");
    const paid = await resolveWalletForUser(byUser, "solana");
    if (!paid) {
      return refuse(409, "NO_WALLET_ON_CHAIN", "That account has no Solana wallet on Sigma yet, so there is nothing to approve.");
    }
    wallet = paid;
  } else {
    wallet = byWallet as string;
  }

  // The founder set, every mode. A pasted wallet's owner is read for this
  // test only — never stored, never answered (header).
  const owner = byUser ?? (await ownerOfWallet(wallet));
  const founders = new Set(await founderWalletSet(campaign.createdById, allocation.founder, "solana"));
  if ((owner && owner === campaign.createdById) || founders.has(wallet)) {
    return refuse(
      409,
      "FOUNDER_CANNOT_PARTICIPATE",
      "The founder's own wallets can't be on the list — the founder never claims from its own allocation."
    );
  }

  if (!curated) {
    await prisma.marketingParticipant.upsert({
      where: { campaignId_wallet: { campaignId: campaign.id, wallet } },
      create: { campaignId: campaign.id, wallet, userId, status: "APPROVED", addedById: auth.userId },
      // A by-user add names the row; a pasted re-add leaves its name as it was.
      update: { status: "APPROVED", ...(userId ? { userId } : {}) },
    });
    return NextResponse.json({ ok: true, written: 1 });
  }

  // Founder-curated: one slice, at the paid wallet.
  const sliceBps = body.sliceBps;
  if (typeof sliceBps !== "number" || !Number.isInteger(sliceBps) || sliceBps < 1 || sliceBps > allocation.allocationBps) {
    return refuse(
      400,
      "SLICE_REQUIRED",
      `A curated slice is a whole number of basis points of supply, 1–${allocation.allocationBps} (0.01% up to the allocation).`
    );
  }
  const rows = await prisma.marketingParticipant.findMany({
    where: { campaignId: campaign.id, status: "APPROVED" },
    select: { wallet: true, sliceBps: true },
  });
  const slices = new Map(rows.filter((r) => (r.sliceBps ?? 0) > 0).map((r) => [r.wallet, r.sliceBps as number] as const));
  slices.set(wallet, sliceBps);
  const refusal = curatedSliceRefusal({
    slices,
    claims: chain.claims,
    allocationBps: allocation.allocationBps,
    reserved: allocation.reserved,
  });
  if (refusal) return refuse(409, refusal.code, refusal.message);
  await prisma.marketingParticipant.upsert({
    where: { campaignId_wallet: { campaignId: campaign.id, wallet } },
    create: { campaignId: campaign.id, wallet, userId, status: "APPROVED", sliceBps, addedById: auth.userId },
    update: { status: "APPROVED", sliceBps, ...(userId ? { userId } : {}) },
  });
  return NextResponse.json({ ok: true, written: 1 });
}
