// The pre-launch dashboard's server half — what /api/launchpad/[mint]/
// pre-launch/** read and write (founder, 2026-10-17; docs/pre-launch-
// marketing-2026-10-17.md §3.5 and §3.6).
//
// SERVER-ONLY (Prisma, RPC). The routes are thin; the rules live here so the
// GET, the writes and the curated record cannot disagree.
//
// THE CHAIN IS THE AUTHORITY (revision 2). The allocation's MarketingGate is
// the enforced mode and its MarketingMember accounts are the list; the
// MarketingParticipant rows are the founder's STAGING — what the dashboard
// shows and what the founder is about to sign — plus the handle ↔ wallet
// record. So there is no commit/confirm protocol to lose: the GET compares
// the desired rows with the chain and hands back `pendingMemberWrites`, and
// the dashboard signs set_marketing_member for exactly those wallets.
// Founder-curated: the founder's browser builds the slice tree from the rows
// it shows and signs publish_curated_snapshot; the record (POST …/curated/
// record, and every GET) writes the snapshot rows only when the chain's root
// IS the tree of the APPROVED slices — the request body is a hint, never the
// source.
//
// Creator-only, the gold-hour template (src/app/api/launchpad/[mint]/
// gold-hour/route.ts): 401 UNAUTHORIZED · 400 BAD_MINT · 404 NOT_FOUND ·
// 403 NOT_CREATOR · 409 NO_CAMPAIGN; Solana only (409 SOLANA_ONLY); 503
// NOT_MIGRATED until prisma/sql/2026-10-17-pre-launch-marketing.sql is
// applied; 503 CHAIN_UNREADABLE when the RPC read fails. Writes: 60 / min /
// user, and 409 WINDOW_CLOSED from claim_end — the program freezes the list
// with the snapshot (set_marketing_mode / _member refuse from claim_end), so
// a staged write after it could never be signed. Rows are never deleted.
//
// NO WALLET-CLUSTERING ORACLE (review [9], 2026-10-17). These routes once
// answered a removal of ANY wallet with every Solana wallet its owner had
// linked, and the GET named the owner of any wallet on the list — so any
// creator with an Open campaign could map a stranger's address to an
// @handle and every other wallet behind it. Now: a write acts on the wallet
// it names and nothing else, a response carries counts — never a wallet the
// caller did not send — and a row's `userId` (so its @username and avatar)
// is set ONLY where the account is already part of this campaign by the
// founder's own act or the board's: a founder add BY USER, a curated slice
// created from an @handle, or a scorer on this campaign's board. A pasted
// wallet is never attributed, whoever owns it.

import "server-only";
import { NextResponse } from "next/server";
import { PublicKey, type Connection } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { getConnection } from "@/lib/solanaConfig";
import { allocationPda, isMarketingProgramConfigured, marketingProgramId } from "@/lib/marketing/pda";
import { readAllocation, readMarketingGate, readMarketingMembers } from "@/lib/marketing/onchain/solana";
import { claimedSliceBps, readAllocationClaims } from "@/lib/marketing/client/curated";
import { MAX_SNAPSHOT_LEAVES } from "@/lib/marketing/constants";
import { buildSnapshot, gateDrift, planModeLeaves, type ScoreRow } from "@/lib/marketing/poll";
import { founderWalletSet, preLaunchSchemaReady, resolveWalletListsForUsers } from "@/lib/marketing/campaigns";
import type {
  AllocationAccount,
  MarketingGateAccount,
  MarketingMemberAccount,
  MarketingMemberStatus,
} from "@/lib/marketing/types";
import type { MarketingMode } from "@/lib/solana/launchSplit";

/* ── Auth and lookup ─────────────────────────────────────────────────── */

export const PRE_LAUNCH_CAMPAIGN_SELECT = {
  id: true,
  ticker: true,
  chain: true,
  mint: true,
  allocationBps: true,
  thresholdWallets: true,
  claimWindowSecs: true,
  walletCapBps: true,
  createdById: true,
  launchAt: true,
  claimEnd: true,
  status: true,
  mode: true,
  hashtag: true,
  modeChangedAt: true,
  lastSnapshotVersion: true,
  onchainAddress: true,
} as const;

export type PreLaunchCampaign = NonNullable<
  Awaited<ReturnType<typeof loadCampaignByLaunch>>
>;

function loadCampaignByLaunch(launchId: string) {
  return prisma.marketingCampaign.findUnique({ where: { launchId }, select: PRE_LAUNCH_CAMPAIGN_SELECT });
}

export interface PreLaunchLaunch {
  id: string;
  mint: string;
  ticker: string;
  createdById: string | null;
  createdAt: Date;
  chain: string;
}

export type PreLaunchAuth =
  | { ok: true; userId: string; launch: PreLaunchLaunch; campaign: PreLaunchCampaign | null }
  | { ok: false; res: Response };

const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) => ({
  ok: false as const,
  res: NextResponse.json({ error, message, ...extra }, { status }),
});

/** Every pre-launch route's front door, in the template's order. `write`
 *  adds the 60/min/user limit; `requireCampaign` the 409 NO_CAMPAIGN. */
export async function preLaunchAuth(
  mint: string | undefined,
  opts: { write: boolean; requireCampaign: boolean }
): Promise<PreLaunchAuth> {
  const user = await getCurrentUser();
  if (!user) return fail(401, "UNAUTHORIZED", "Sign in to manage pre-launch marketing.");
  if (opts.write) {
    const gate = await rateLimit(`prelaunch:write:${user.id}`, { max: 60, windowMs: 60_000 });
    if (!gate.ok) return { ok: false, res: rateLimited(gate.retryAfterMs) };
  }
  if (!mint || !isValidMintParam(mint) || isEvmMintParam(mint)) {
    return fail(400, "BAD_MINT", "Path param must be a base58 Solana mint — pre-launch marketing is Solana-only for now.");
  }
  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { id: true, mint: true, ticker: true, createdById: true, createdAt: true, chain: true },
  });
  if (!launch) return fail(404, "NOT_FOUND", "No launch for this mint.");
  if (launch.createdById !== user.id) {
    return fail(403, "NOT_CREATOR", "Only the launch's creator can manage its pre-launch marketing.");
  }
  if (launch.chain !== "solana") {
    return fail(409, "SOLANA_ONLY", "Pre-launch marketing is Solana-only for now.");
  }
  if (!(await preLaunchSchemaReady())) {
    return fail(503, "NOT_MIGRATED", "Pre-launch marketing's tables are not in this database yet.");
  }
  const campaign = await loadCampaignByLaunch(launch.id);
  if (opts.requireCampaign && !campaign) {
    return fail(409, "NO_CAMPAIGN", "This launch has no pre-launch marketing campaign registered.");
  }
  return { ok: true, userId: user.id, launch, campaign };
}

/* ── The chain's view ────────────────────────────────────────────────── */

export interface ChainState {
  /** Null when no allocation exists for the mint (or no program is
   *  configured on this cluster). */
  allocation: AllocationAccount | null;
  gate: MarketingGateAccount | null;
  members: MarketingMemberAccount[];
  /** wallet → base units claimed, every claimant of the allocation. */
  claims: Map<string, bigint>;
}

/** One read of everything the dashboard decides from. THROWS on an RPC
 *  failure (the routes answer 503 CHAIN_UNREADABLE) — "could not read" is
 *  never "no gate", "nobody removed" or "nothing claimed". */
export async function readChainState(mint: string, connection: Connection = getConnection()): Promise<ChainState> {
  const r = await readAllocation(mint, connection);
  if (!r) return { allocation: null, gate: null, members: [], claims: new Map() };
  const mintPk = new PublicKey(mint);
  const [gate, members, claims] = await Promise.all([
    r.allocation.curated ? Promise.resolve(null) : readMarketingGate(connection, mintPk),
    r.allocation.curated ? Promise.resolve([] as MarketingMemberAccount[]) : readMarketingMembers(connection, mintPk),
    readAllocationClaims(connection, mintPk),
  ]);
  return { allocation: r.allocation, gate: gate?.gate ?? null, members, claims };
}

export function chainUnreadable(e: unknown): Response {
  return NextResponse.json(
    { error: "CHAIN_UNREADABLE", message: `Could not read the allocation on chain: ${e instanceof Error ? e.message : String(e)}` },
    { status: 503 }
  );
}

/** From claim_end on, nothing on the list can be signed any more — the
 *  program freezes the gate and the members with the final snapshot. The
 *  chain's clock when it was read, else the poll's discovered copy. */
export function windowClosed(
  campaign: Pick<PreLaunchCampaign, "claimEnd">,
  allocation: AllocationAccount | null,
  now: Date = new Date()
): boolean {
  const nowSecs = BigInt(Math.floor(now.getTime() / 1000));
  if (allocation) return allocation.settled || nowSecs >= allocation.claimEnd;
  return campaign.claimEnd ? now.getTime() >= campaign.claimEnd.getTime() : false;
}

export const WINDOW_CLOSED_RESPONSE = () =>
  NextResponse.json(
    {
      error: "WINDOW_CLOSED",
      message: "The airdrop window has closed — the list and the slices are frozen with the final snapshot.",
    },
    { status: 409 }
  );

/* ── Scores (the farmed modes) ───────────────────────────────────────── */

/** The campaign's score rows, from whichever scorer it has: GrindScore by
 *  hashtag (attributed authors only), XEngagementScore for a legacy ticker
 *  row. Points as exact decimal strings (the planner's input). */
export async function loadCampaignScores(campaign: Pick<PreLaunchCampaign, "id" | "hashtag">): Promise<ScoreRow[]> {
  if (campaign.hashtag) {
    const rows = await prisma.grindScore.findMany({
      where: { tag: campaign.hashtag, userId: { not: null } },
      select: { userId: true, score: true },
    });
    return rows.map((r) => ({ userId: r.userId as string, points: r.score.toFixed() }));
  }
  const rows = await prisma.xEngagementScore.findMany({
    where: { campaignId: campaign.id },
    select: { userId: true, points: true },
  });
  return rows.map((r) => ({ userId: r.userId, points: r.points.toString() }));
}

/**
 * The wallet each scorer is SHOWN at on the dashboard — and paid at: in
 * Whitelist the user's wallet that is APPROVED on chain (primary preferred),
 * else the payout wallet (resolveWalletForUser's rule, the first of the
 * payout-ordered list). wallet → { userId, points }. One rule for the GET's
 * scorer rows and for the writes' "is this wallet on the board" test, so a
 * write can never learn more about a wallet than the board already shows.
 */
export function scorerWallets(
  mode: MarketingMode,
  scores: ReadonlyArray<ScoreRow>,
  lists: ReadonlyMap<string, readonly string[]>,
  members: ReadonlyArray<{ wallet: string; status: MarketingMemberStatus }>
): Map<string, { userId: string; points: number }> {
  const approved = new Set(members.filter((m) => m.status === "APPROVED").map((m) => m.wallet));
  const out = new Map<string, { userId: string; points: number }>();
  for (const s of scores) {
    const list = lists.get(s.userId);
    if (!list || list.length === 0) continue;
    const wallet = mode === "WHITELIST" ? list.find((w) => approved.has(w)) ?? list[0]! : list[0]!;
    const prev = out.get(wallet);
    out.set(wallet, { userId: prev?.userId ?? s.userId, points: (prev?.points ?? 0) + Number(s.points) });
  }
  return out;
}

/** The scorer rows of a farmed campaign as the dashboard shows them (scores
 *  → payout lists → scorerWallets). Empty for a founder-curated one. */
export async function loadScorerWallets(
  campaign: Pick<PreLaunchCampaign, "id" | "hashtag" | "mode">,
  members: ReadonlyArray<{ wallet: string; status: MarketingMemberStatus }>
): Promise<Map<string, { userId: string; points: number }>> {
  if (campaign.mode === "CURATED") return new Map();
  const scores = await loadCampaignScores(campaign);
  const lists = await resolveWalletListsForUsers([...new Set(scores.map((s) => s.userId))], "solana");
  return scorerWallets(campaign.mode, scores, lists, members);
}

/* ── Founder-curated: the draft tree and the record ──────────────────── */

const ZERO_ROOT = "0".repeat(64);

/** The tree of the APPROVED slices as the dashboard stages them — the leaf
 *  is the snapshot leaf over (wallet, slice in bps of supply), byte-identical
 *  to the browser's snapshotTree.ts (verify-marketing §6d pins the vector). */
export function curatedDraft(rows: ReadonlyArray<{ wallet: string; userId: string | null; status: string; sliceBps: number | null }>) {
  const slices = rows.filter((r) => r.status === "APPROVED" && (r.sliceBps ?? 0) > 0);
  if (slices.length === 0) return null;
  return buildSnapshot(
    slices.map((r) => ({ wallet: r.wallet, userId: r.userId, points: BigInt(r.sliceBps as number) })),
    "solana"
  );
}

/** How far back the curated lookup reads the allocation's history — the
 *  farmed lookup's own bound (onchain/solana.ts PUBLISH_LOOKUP_SIGNATURES). */
const CURATED_LOOKUP_SIGNATURES = 25;

function isCuratedPublishLog(logs: readonly string[] | null | undefined): boolean {
  return !!logs?.some((l) => l.includes("Instruction: PublishCuratedSnapshot"));
}

/**
 * The newest successful publish_curated_snapshot touching the mint's
 * allocation, or null. The farmed lookup (findPublishSnapshotSignature)
 * matches "Instruction: PublishMarketingSnapshot", which a curated publish
 * never logs, so the founder's own publish needs its own match. Never
 * invents a signature; an RPC failure throws.
 */
export async function findCuratedPublishSignature(
  mint: string,
  connection: Connection = getConnection()
): Promise<string | null> {
  if (!isMarketingProgramConfigured()) return null;
  const address = allocationPda(new PublicKey(mint));
  const sigs = await connection.getSignaturesForAddress(address, { limit: CURATED_LOOKUP_SIGNATURES }, "confirmed");
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await connection.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (isCuratedPublishLog(tx?.meta?.logMessages)) return s.signature;
  }
  return null;
}

/** Is `signature` a successful publish_curated_snapshot of THIS mint's
 *  allocation, signed by the launchpad? The record body's hint, checked
 *  before it is stored as `publishedTx`. */
async function verifyCuratedPublishSignature(mint: string, signature: string, connection: Connection): Promise<boolean> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) return false;
  const tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx || tx.meta?.err || !isCuratedPublishLog(tx.meta?.logMessages)) return false;
  const allocation = allocationPda(new PublicKey(mint)).toBase58();
  const program = marketingProgramId().toBase58();
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).staticAccountKeys;
  const all = [
    ...keys.map((k) => k.toBase58()),
    ...(tx.meta?.loadedAddresses?.writable ?? []).map((k) => k.toBase58()),
    ...(tx.meta?.loadedAddresses?.readonly ?? []).map((k) => k.toBase58()),
  ];
  return all.includes(allocation) && all.includes(program);
}

export type CuratedReconcile =
  | { ok: true; version: number; root: string; recorded: boolean; publishedTx: string | null }
  | { ok: false; code: "NOT_CURATED" | "NO_ALLOCATION" | "NOT_PUBLISHED" | "CURATED_ROOT_MISMATCH" | "SNAPSHOT_VERSION_TAKEN"; message: string };

/**
 * The curated record (§3.5): read the allocation; if its root is the tree of
 * the APPROVED slices, write the MarketingSnapshot + leaves for that version
 * — idempotent (a second call answers recorded: false), and a known version
 * whose publishedTx was never filled gets it now. Anything else is a refusal
 * by name and writes nothing. The proof route then serves these leaves
 * exactly as it serves a farmed snapshot: `points` is the slice in bps of
 * supply and `totalPoints` the allocation's own total_points (= its bps), so
 * entitlement = reserved × slice / allocation_bps — that slice of the
 * billion.
 */
export async function reconcileCurated(
  campaign: Pick<PreLaunchCampaign, "id" | "mint" | "lastSnapshotVersion">,
  // The fields the record reads — a full AllocationAccount, or the poll's
  // AllocationView (the poll reconciles every adopted curated allocation
  // each run, review [6]).
  allocation: Pick<AllocationAccount, "curated" | "snapshotVersion" | "snapshotRoot" | "totalPoints"> | null,
  signatureHint: string | null,
  connection: Connection = getConnection()
): Promise<CuratedReconcile> {
  if (!allocation) return { ok: false, code: "NO_ALLOCATION", message: "No allocation exists on chain for this mint." };
  if (!allocation.curated) {
    return { ok: false, code: "NOT_CURATED", message: "This allocation is not founder-curated — its snapshot comes from the leaderboard." };
  }
  if (allocation.snapshotVersion === 0 || allocation.snapshotRoot === ZERO_ROOT) {
    return { ok: false, code: "NOT_PUBLISHED", message: "No slices have been published on chain yet." };
  }
  const rows = await prisma.marketingParticipant.findMany({
    where: { campaignId: campaign.id },
    select: { wallet: true, userId: true, status: true, sliceBps: true },
  });
  const draft = curatedDraft(rows);
  if (!draft || draft.rootHex !== allocation.snapshotRoot) {
    return {
      ok: false,
      code: "CURATED_ROOT_MISMATCH",
      message: "The slices published on chain are not the slices saved here — publish the slices shown on your dashboard.",
    };
  }
  const version = allocation.snapshotVersion;
  const existing = await prisma.marketingSnapshot.findUnique({
    where: { campaignId_version: { campaignId: campaign.id, version } },
    select: { id: true, root: true, publishedTx: true },
  });
  if (existing && existing.root !== draft.rootHex) {
    return { ok: false, code: "SNAPSHOT_VERSION_TAKEN", message: `Snapshot v${version} is already recorded with a different root.` };
  }
  if (existing?.publishedTx) {
    return { ok: true, version, root: draft.rootHex, recorded: false, publishedTx: existing.publishedTx };
  }
  // The signature: the pipeline's hint when it checks out, else the chain's
  // own history. Never invented — null is honest, and the poll's reconcile
  // fills it later the same way.
  let tx: string | null = null;
  if (signatureHint && (await verifyCuratedPublishSignature(campaign.mint as string, signatureHint, connection).catch(() => false))) {
    tx = signatureHint;
  } else {
    tx = await findCuratedPublishSignature(campaign.mint as string, connection).catch(() => null);
  }
  const now = new Date();
  if (existing) {
    if (tx) await prisma.marketingSnapshot.update({ where: { id: existing.id }, data: { publishedTx: tx, publishedAt: now } });
    return { ok: true, version, root: draft.rootHex, recorded: false, publishedTx: tx };
  }
  await prisma.$transaction([
    prisma.marketingSnapshot.create({
      data: {
        campaignId: campaign.id,
        version,
        root: draft.rootHex,
        // The ON-CHAIN denominator (publish_curated_snapshot fixes it at the
        // allocation's bps), never Σ slices: the claim divides by this.
        totalPoints: allocation.totalPoints,
        participantCount: draft.participantCount,
        publishedTx: tx,
        publishedAt: tx ? now : null,
        leaves: {
          createMany: {
            data: draft.leaves.map((l) => ({ wallet: l.wallet, userId: l.userId, points: l.points, index: l.index })),
          },
        },
      },
    }),
    prisma.marketingCampaign.update({
      where: { id: campaign.id },
      data: { lastSnapshotVersion: Math.max(campaign.lastSnapshotVersion, version) },
      select: { id: true },
    }),
  ]);
  return { ok: true, version, root: draft.rootHex, recorded: true, publishedTx: tx };
}

/* ── The GET view ────────────────────────────────────────────────────── */

export interface PreLaunchRow {
  wallet: string;
  userId: string | null;
  username: string | null;
  avatarUrl: string | null;
  /** The user's score on the campaign's board (farmed modes); null when the
   *  wallet's owner has none. */
  points: number | null;
  /** The dashboard's staged status (MarketingParticipant), null when none. */
  desired: MarketingMemberStatus | null;
  /** The chain's member status, null when no member account exists
   *  (absent ⇔ cleared). */
  onchain: MarketingMemberStatus | null;
  /** Founder-curated: the slice in bps of supply. */
  sliceBps: number | null;
  /** Base units this wallet has claimed, as a decimal string. */
  claimedRaw: string;
  /** Why the row is here: on the board, on the staged list, only on chain,
   *  a curated slice, or a claimant with no slice. */
  source: "scorer" | "list" | "chain" | "slice" | "claimant";
}

export interface PreLaunchView {
  campaign: {
    id: string;
    mode: MarketingMode;
    hashtag: string | null;
    ticker: string;
    allocationBps: number;
    thresholdWallets: number;
    windowSeconds: number;
    launchAt: string | null;
    claimEnd: string | null;
    status: string;
    founderWallet: string | null;
    gate: { mode: "OPEN" | "WHITELIST"; approvedCount: number; version: number } | null;
    drift: null | "GATE_NOT_ON_CHAIN" | "GATE_MODE_DRIFT";
    thresholdMet: boolean;
    settled: boolean;
    wouldBeLeaves: number;
    /** Payable wallets the 2,048-leaf cap would leave out (farmed). */
    wouldBeCut: number;
    curated: { publishedVersion: number; publishedRoot: string | null; draftRoot: string | null; unpublished: boolean } | null;
  };
  rows: PreLaunchRow[];
  pendingMemberWrites: Array<{ wallet: string; status: MarketingMemberStatus }>;
}

const secsIso = (s: bigint) => new Date(Number(s) * 1000).toISOString();

/** Assemble the dashboard's view from the campaign row, its staged list, its
 *  scorer and the chain. Pure of side effects (the curated reconcile runs
 *  before this, in the route). */
export async function buildPreLaunchView(campaign: PreLaunchCampaign, chain: ChainState): Promise<PreLaunchView> {
  const allocation = chain.allocation;
  const curated = campaign.mode === "CURATED";
  const dbRows = await prisma.marketingParticipant.findMany({
    where: { campaignId: campaign.id },
    select: { wallet: true, userId: true, status: true, sliceBps: true },
    orderBy: { addedAt: "asc" },
  });
  const scores = curated ? [] : await loadCampaignScores(campaign);
  const lists = await resolveWalletListsForUsers(
    [...new Set(scores.map((s) => s.userId))],
    "solana"
  );
  const founderWallets = await founderWalletSet(campaign.createdById, allocation?.founder ?? null, "solana");
  const memberStatus = new Map(chain.members.map((m) => [m.wallet, m.status] as const));

  const rows = new Map<string, PreLaunchRow>();
  const rowFor = (wallet: string, source: PreLaunchRow["source"]): PreLaunchRow => {
    let r = rows.get(wallet);
    if (!r) {
      r = {
        wallet,
        userId: null,
        username: null,
        avatarUrl: null,
        points: null,
        desired: null,
        onchain: memberStatus.get(wallet) ?? null,
        sliceBps: null,
        claimedRaw: (chain.claims.get(wallet) ?? 0n).toString(),
        source,
      };
      rows.set(wallet, r);
    }
    return r;
  };
  for (const d of dbRows) {
    const r = rowFor(d.wallet, curated ? "slice" : "list");
    r.userId = d.userId;
    r.desired = d.status;
    r.sliceBps = d.sliceBps;
  }
  for (const m of chain.members) rowFor(m.wallet, "chain");
  let wouldBeLeaves = 0;
  let wouldBeCut = 0;
  if (!curated) {
    const plan = planModeLeaves({
      mode: campaign.mode === "WHITELIST" ? "WHITELIST" : "OPEN",
      scores,
      wallets: lists,
      members: chain.members,
      founderWallets,
      chain: "solana",
    });
    wouldBeLeaves = plan.leaves.length;
    wouldBeCut = plan.cut;
    // The wallet each scorer would be paid at (scorerWallets): a scorer is
    // part of this campaign by the board itself, so its row is named.
    for (const [wallet, sc] of scorerWallets(campaign.mode, scores, lists, chain.members)) {
      const r = rowFor(wallet, "scorer");
      r.userId ??= sc.userId;
      r.points = (r.points ?? 0) + sc.points;
    }
  } else {
    wouldBeLeaves = dbRows.filter((d) => d.status === "APPROVED" && (d.sliceBps ?? 0) > 0).length;
    for (const [wallet] of chain.claims) rowFor(wallet, "claimant");
  }
  // Names and avatars ONLY from a row's own userId (review [9], header): set
  // by a founder add by user, a curated slice made from an @handle, or the
  // board. Never "whoever owns the wallet" — that lookup was the oracle: a
  // pasted wallet, a chain-only member and a claimant stay unnamed.
  const userIds = [...new Set([...rows.values()].map((r) => r.userId).filter((u): u is string => !!u))];
  if (userIds.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, username: true, avatarUrl: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    for (const r of rows.values()) {
      const u = r.userId ? byId.get(r.userId) : undefined;
      if (u) {
        r.username = u.username;
        r.avatarUrl = u.avatarUrl;
      }
    }
  }

  // Desired vs chain — what the founder still has to sign (farmed only; a
  // curated allocation has no list, set_marketing_member refuses it). In
  // Open a staged APPROVED waits for nothing, since everybody may earn there —
  // unless the chain holds the wallet REMOVED, which only the founder's write
  // lifts. The founder's own wallet is never written (the program refuses).
  const pendingMemberWrites: PreLaunchView["pendingMemberWrites"] = [];
  if (!curated) {
    for (const d of dbRows) {
      if (allocation && d.wallet === allocation.founder) continue;
      const on = memberStatus.get(d.wallet) ?? "CLEARED";
      if (d.status === "APPROVED" && on !== "APPROVED" && (campaign.mode === "WHITELIST" || on === "REMOVED")) {
        pendingMemberWrites.push({ wallet: d.wallet, status: "APPROVED" });
      } else if (d.status === "REMOVED" && on !== "REMOVED") {
        pendingMemberWrites.push({ wallet: d.wallet, status: "REMOVED" });
      } else if (d.status === "CLEARED" && on !== "CLEARED") {
        pendingMemberWrites.push({ wallet: d.wallet, status: "CLEARED" });
      }
    }
  }

  let curatedBlock: PreLaunchView["campaign"]["curated"] = null;
  if (curated) {
    const draft = curatedDraft(dbRows);
    const publishedRoot = allocation && allocation.snapshotVersion > 0 && allocation.snapshotRoot !== ZERO_ROOT ? allocation.snapshotRoot : null;
    const draftRoot = draft?.rootHex ?? null;
    curatedBlock = {
      publishedVersion: allocation?.snapshotVersion ?? 0,
      publishedRoot,
      draftRoot,
      unpublished: draftRoot !== publishedRoot,
    };
  }

  return {
    campaign: {
      id: campaign.id,
      mode: campaign.mode,
      hashtag: campaign.hashtag,
      ticker: campaign.ticker,
      allocationBps: campaign.allocationBps,
      thresholdWallets: allocation ? allocation.thresholdWallets : campaign.thresholdWallets,
      windowSeconds: allocation ? allocation.windowSeconds : campaign.claimWindowSecs,
      launchAt: allocation ? secsIso(allocation.launchAt) : campaign.launchAt?.toISOString() ?? null,
      claimEnd: allocation ? secsIso(allocation.claimEnd) : campaign.claimEnd?.toISOString() ?? null,
      status: campaign.status,
      founderWallet: allocation?.founder ?? null,
      gate: chain.gate ? { mode: chain.gate.mode, approvedCount: chain.gate.approvedCount, version: chain.gate.version } : null,
      drift: curated ? null : gateDrift(campaign.mode, chain.gate),
      thresholdMet: allocation?.thresholdMet ?? false,
      settled: allocation?.settled ?? false,
      wouldBeLeaves,
      wouldBeCut,
      curated: curatedBlock,
    },
    // Added and taken off again, with nothing earned and nothing on chain, is
    // nobody's row (the staged row itself is never deleted).
    rows: [...rows.values()].filter((r) => curated || r.desired !== "CLEARED" || r.points !== null || (r.onchain ?? "CLEARED") !== "CLEARED"),
    pendingMemberWrites,
  };
}

/* ── Write helpers ───────────────────────────────────────────────────── */

/** The Sigma user who owns `wallet` on Solana (a Wallet row, or the legacy
 *  embedded column). INTERNAL ONLY (review [9]): the founder-set test of a
 *  pasted wallet uses it; it is never stored on a row and never answered. */
export async function ownerOfWallet(wallet: string): Promise<string | null> {
  const row = await prisma.wallet.findFirst({ where: { address: wallet }, select: { userId: true } });
  if (row) return row.userId;
  const legacy = await prisma.user.findFirst({ where: { embeddedWalletAddress: wallet }, select: { id: true } });
  return legacy?.id ?? null;
}

/**
 * The curated slice rule against what is ALREADY CLAIMED (§3.3 "Curated
 * encoding"): a claim pays `entitlement − claimed` and there is no
 * clawback, so no slice may go below its wallet's claimed bps
 * (SLICE_BELOW_CLAIMED), and Σ max(slice, claimed) over every wallet that
 * holds a slice or has claimed may not exceed the allocation (SLICES_EXCEED)
 * — the same arithmetic as the publish plan (client/curated.ts), so the
 * dashboard cannot stage a set its own publish would refuse.
 */
export function curatedSliceRefusal(a: {
  slices: ReadonlyMap<string, number>;
  claims: ReadonlyMap<string, bigint>;
  allocationBps: number;
  reserved: bigint;
}): null | { code: "SLICE_BELOW_CLAIMED" | "SLICES_EXCEED" | "TOO_MANY_SLICES"; message: string } {
  if (a.slices.size > MAX_SNAPSHOT_LEAVES) {
    return {
      code: "TOO_MANY_SLICES",
      message: `At most ${MAX_SNAPSHOT_LEAVES.toLocaleString("en-US")} wallets can hold a slice — a larger tree could not be claimed.`,
    };
  }
  let sunk = 0;
  const wallets = new Set<string>([...a.slices.keys(), ...a.claims.keys()]);
  for (const w of wallets) {
    const floor = claimedSliceBps(a.claims.get(w) ?? 0n, a.allocationBps, a.reserved);
    const slice = a.slices.get(w);
    if (slice !== undefined && slice < floor) {
      return {
        code: "SLICE_BELOW_CLAIMED",
        message: `${w.slice(0, 4)}…${w.slice(-4)} has already claimed ${(floor / 100).toFixed(2)}% of supply — its slice cannot go below that.`,
      };
    }
    sunk += Math.max(slice ?? 0, floor);
  }
  if (sunk > a.allocationBps) {
    return {
      code: "SLICES_EXCEED",
      message: `With what is already claimed (claims are never taken back), these slices need ${(sunk / 100).toFixed(2)}% of supply — more than the ${(a.allocationBps / 100).toFixed(0)}% allocation.`,
    };
  }
  return null;
}

/** JSON for a refusal, the route vocabulary's shape. */
export function refuse(status: number, error: string, message: string): Response {
  return NextResponse.json({ error, message }, { status });
}
