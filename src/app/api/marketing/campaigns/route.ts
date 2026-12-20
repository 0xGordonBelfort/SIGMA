// GET /api/marketing/campaigns — the registered tickers, for the board's
// campaign select, the threshold line and the claim affordance.
//
//   { campaigns: [{ ticker, name, imageUrl, chain, mint, allocationBps,
//                   participants, threshold, status, claimEnd, taxEnd,
//                   onchain: {...} | null, ... }] }
//
// Public and unauthenticated (the select has to populate for a signed-out
// visitor). Two modes:
//   • LIST (no query) — every campaign, from the database only, in a 60 s
//     unstable_cache: the communities page mounts this on every view and a
//     ticker list is the same for everyone. `onchain` is what the poll
//     discovered (address, clocks, last published version); null until the
//     poll's first read of the allocation the launchpad minted at creation.
//     `participants` (wallets with points > 0) is LIVE and layered on after
//     the cache — it is the number a founder watches climb to `threshold`,
//     and a minute-stale count there reads as the threshold moving back.
//   • DETAIL (?ticker= or ?hashtag=) — one campaign, plus a LIVE read of the Solana
//     Allocation PDA under `onchain.live`, cached 30 s per ticker. That read
//     is what tells the panel whether the threshold is met, how much has been
//     claimed and which root the chain pays against; when the RPC fails the
//     response still carries the database view with `onchain.live: null` (or
//     `onchain: null` when the poll has not discovered the allocation) and a
//     TOP-LEVEL `campaign.liveError: true`, rather than failing the whole
//     request or inventing a value. The flag lives on `campaign`, not inside
//     `onchain`, precisely so an undiscovered campaign during an RPC outage
//     does not read as "no allocation" — it has no `onchain` object to carry
//     it. `onchain.matchesRegistration` says whether the live allocation is
//     the registered one (bps equal, founder among the creator's wallets —
//     the poll's own adoption rule); the claim affordance must not render
//     against a foreign bucket, for which no root is ever published anyway.
//     A robinhood campaign never gets a live read: the EVM twin is deferred.
//
// bigint fields cross as decimal strings and clocks as ISO — JSON has no u64.
//
// PRE-LAUNCH MARKETING (2026-10-17, docs/pre-launch-marketing-2026-10-17.md
// §3.5): every campaign carries `hashtag` (its key for Open / Whitelist; null
// for a curated campaign or a legacy ticker row) and `mode` (the founder's
// INTENT — the enforced mode is the allocation's gate on chain). `?hashtag=`
// addresses a campaign beside `?ticker=`, additively. DEPLOY ORDER: until
// prisma/sql/2026-10-17-pre-launch-marketing.sql is applied those columns do
// not exist, so the select leaves them out and every row reads hashtag null,
// mode OPEN — which is what every row then is — instead of a 500 on the
// communities page.

import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { normalizeTicker, preLaunchSchemaReady, resolveAllWalletsForUser } from "@/lib/marketing/campaigns";
import { normalizeHashtag } from "@/lib/marketing/hashtag";
import type { MarketingMode } from "@/lib/solana/launchSplit";
import { countCampaignParticipants, fetchCampaignParticipation } from "@/lib/marketing/leaderboard";
import { allocationMatchesRegistration } from "@/lib/marketing/poll";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* ── Shapes ──────────────────────────────────────────────────────────── */

interface OnchainKnown {
  /** The Allocation PDA. */
  address: string;
  discoveredAt: string | null;
  launchAt: string | null;
  claimEnd: string | null;
  taxEnd: string | null;
  /** Mirrors Allocation.snapshot_version as of the last poll. */
  snapshotVersion: number;
}

/** The v2 Allocation (spec §2.2.2), JSON-safe. */
interface OnchainLive {
  /** From the read itself, so a campaign the poll has not discovered yet
   *  still reports where its allocation lives. */
  address: string;
  founder: string;
  allocationBps: number;
  reserved: string;
  launchAt: string;
  claimEnd: string;
  taxEnd: string;
  walletCapBps: number;
  thresholdWallets: number;
  thresholdMet: boolean;
  /** 64 hex chars, all zeros before the first publish. */
  snapshotRoot: string;
  totalPoints: string;
  participantCount: number;
  snapshotVersion: number;
  snapshotAt: string | null;
  totalClaimed: string;
  claimantCount: number;
  swept: boolean;
  /** Founder-curated (threshold 0, cap 10 000) — the founder publishes. */
  curated: boolean;
  /** The remainder was burned (settle_marketing); `swept` is its old name. */
  settled: boolean;
}

interface CampaignJson {
  ticker: string;
  /** The campaign's key for Open / Whitelist; null for curated / legacy. */
  hashtag: string | null;
  /** The founder's intent (§3.5); the chain's gate is the enforced mode. */
  mode: MarketingMode;
  name: string | null;
  imageUrl: string | null;
  chain: string;
  mint: string | null;
  allocationBps: number;
  claimWindowSecs: number;
  walletCapBps: number;
  thresholdWallets: number;
  /** = thresholdWallets, under the name the board and spec §6 use. */
  threshold: number;
  status: string;
  createdById: string | null;
  registeredAt: string;
  launchAt: string | null;
  claimEnd: string | null;
  taxEnd: string | null;
  onchain: OnchainKnown | null;
}

const CAMPAIGN_SELECT = {
  ticker: true,
  chain: true,
  mint: true,
  allocationBps: true,
  claimWindowSecs: true,
  walletCapBps: true,
  thresholdWallets: true,
  status: true,
  createdById: true,
  registeredAt: true,
  onchainAddress: true,
  onchainDiscoveredAt: true,
  launchAt: true,
  claimEnd: true,
  taxEnd: true,
  lastSnapshotVersion: true,
  launch: { select: { name: true, imageUrl: true } },
} as const;

type CampaignRow = Awaited<ReturnType<typeof loadCampaignRows>>[number];

/** Every campaign, with `hashtag` / `mode` once the 2026-10-17 SQL is in
 *  (see the header) and the pre-SQL truth (null / OPEN) before. */
async function loadCampaignRows() {
  if (!(await preLaunchSchemaReady())) {
    const rows = await prisma.marketingCampaign.findMany({ select: CAMPAIGN_SELECT, orderBy: { registeredAt: "asc" } });
    return rows.map((r) => ({ ...r, hashtag: null as string | null, mode: "OPEN" as MarketingMode }));
  }
  return prisma.marketingCampaign.findMany({
    select: { ...CAMPAIGN_SELECT, hashtag: true, mode: true },
    orderBy: { registeredAt: "asc" },
  });
}

/** One campaign by ticker or hashtag, the same pre-SQL care. */
async function loadCampaignRow(key: { ticker: string } | { hashtag: string }): Promise<CampaignRow | null> {
  const ready = await preLaunchSchemaReady();
  if ("hashtag" in key) {
    if (!ready) return null; // no column, so no campaign has a hashtag yet
    return prisma.marketingCampaign.findUnique({
      where: { hashtag: key.hashtag },
      select: { ...CAMPAIGN_SELECT, hashtag: true, mode: true },
    });
  }
  if (!ready) {
    const r = await prisma.marketingCampaign.findUnique({ where: { ticker: key.ticker }, select: CAMPAIGN_SELECT });
    return r ? { ...r, hashtag: null, mode: "OPEN" } : null;
  }
  return prisma.marketingCampaign.findUnique({
    where: { ticker: key.ticker },
    select: { ...CAMPAIGN_SELECT, hashtag: true, mode: true },
  });
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
const secsToIso = (secs: bigint): string => new Date(Number(secs) * 1000).toISOString();

function toJson(c: CampaignRow): CampaignJson {
  return {
    ticker: c.ticker,
    hashtag: c.hashtag,
    mode: c.mode,
    name: c.launch?.name ?? null,
    imageUrl: c.launch?.imageUrl ?? null,
    chain: c.chain,
    mint: c.mint,
    allocationBps: c.allocationBps,
    claimWindowSecs: c.claimWindowSecs,
    walletCapBps: c.walletCapBps,
    thresholdWallets: c.thresholdWallets,
    threshold: c.thresholdWallets,
    status: c.status,
    createdById: c.createdById,
    registeredAt: c.registeredAt.toISOString(),
    launchAt: iso(c.launchAt),
    claimEnd: iso(c.claimEnd),
    taxEnd: iso(c.taxEnd),
    onchain: c.onchainAddress
      ? {
          address: c.onchainAddress,
          discoveredAt: iso(c.onchainDiscoveredAt),
          launchAt: iso(c.launchAt),
          claimEnd: iso(c.claimEnd),
          taxEnd: iso(c.taxEnd),
          snapshotVersion: c.lastSnapshotVersion,
        }
      : null,
  };
}

/* ── Cached reads ────────────────────────────────────────────────────── */

const getCampaignList = unstable_cache(
  async (): Promise<CampaignJson[]> => (await loadCampaignRows()).map(toJson),
  ["marketing-campaign-list-v2"],
  { revalidate: 60 }
);

const getCampaign = unstable_cache(
  async (cacheKey: string): Promise<CampaignJson | null> => {
    const c = await loadCampaignRow(
      cacheKey.startsWith("h:") ? { hashtag: cacheKey.slice(2) } : { ticker: cacheKey.slice(2) }
    );
    return c ? toJson(c) : null;
  },
  ["marketing-campaign-detail-v2"],
  { revalidate: 60 }
);

/**
 * Live allocation read for one Solana campaign. Null when the chain has no
 * allocation for the mint or this deployment has no program configured;
 * THROWS on an RPC failure so the caller can say "could not read" instead of
 * "no allocation" (the same distinction the poll keeps).
 */
const getLiveAllocation = unstable_cache(
  async (mint: string): Promise<OnchainLive | null> => {
    const { readAllocation } = await import("@/lib/marketing/onchain/solana");
    const r = await readAllocation(mint);
    if (!r) return null;
    const a = r.allocation;
    return {
      address: r.address,
      founder: a.founder,
      allocationBps: a.allocationBps,
      reserved: a.reserved.toString(),
      launchAt: secsToIso(a.launchAt),
      claimEnd: secsToIso(a.claimEnd),
      taxEnd: secsToIso(a.taxEnd),
      walletCapBps: a.walletCapBps,
      thresholdWallets: a.thresholdWallets,
      thresholdMet: a.thresholdMet,
      snapshotRoot: a.snapshotRoot,
      totalPoints: a.totalPoints.toString(),
      participantCount: a.participantCount,
      snapshotVersion: a.snapshotVersion,
      snapshotAt: a.snapshotAt > 0n ? secsToIso(a.snapshotAt) : null,
      totalClaimed: a.totalClaimed.toString(),
      claimantCount: a.claimantCount,
      swept: a.swept,
      curated: a.curated,
      settled: a.settled,
    };
  },
  ["marketing-campaign-live-v2"],
  { revalidate: 30 }
);

/* ── Handler ─────────────────────────────────────────────────────────── */

export async function GET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`marketing:campaigns:ip:${ip}`, { max: 120, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const params = new URL(req.url).searchParams;
  const rawTicker = params.get("ticker")?.trim() ?? "";
  const rawHashtag = params.get("hashtag")?.trim() ?? "";

  try {
    if (!rawTicker && !rawHashtag) {
      // The cached list plus the live counts, joined by ticker. A campaign
      // absent from the participation map (a race with a registration the
      // cache has not seen) shows 0, which is what its board shows too.
      const [list, participation] = await Promise.all([getCampaignList(), fetchCampaignParticipation()]);
      const counts = new Map(participation.map((p) => [p.ticker, p.participants]));
      return NextResponse.json({
        campaigns: list.map((c) => ({ ...c, participants: counts.get(c.ticker) ?? 0 })),
      });
    }

    // ?hashtag= wins when both are given (it is the campaign's key now).
    let key: { ticker: string } | { hashtag: string };
    if (rawHashtag) {
      const tag = normalizeHashtag(rawHashtag);
      if (!tag) return NextResponse.json({ error: "BAD_HASHTAG" }, { status: 400 });
      key = { hashtag: tag };
    } else {
      const ticker = normalizeTicker(rawTicker);
      if (!ticker) return NextResponse.json({ error: "BAD_TICKER" }, { status: 400 });
      key = { ticker };
    }
    const cacheKey = "hashtag" in key ? `h:${key.hashtag}` : `t:${key.ticker}`;
    const [campaign, participants] = await Promise.all([getCampaign(cacheKey), countCampaignParticipants(key)]);
    if (!campaign) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const ticker = campaign.ticker;

    let live: OnchainLive | null = null;
    let liveError = false;
    if (campaign.mint && campaign.chain === "solana") {
      try {
        live = await getLiveAllocation(campaign.mint);
      } catch (err) {
        liveError = true;
        console.error(
          `[marketing/campaigns] live read failed for ${ticker}:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    // Is the live allocation the registered one? Same rule as the poll
    // (allocationMatchesRegistration): a campaign with no creator may only
    // have been launched by the publish authority. Null when there is no live
    // read to judge.
    let matchesRegistration: boolean | null = null;
    if (live) {
      const candidates = campaign.createdById
        ? await resolveAllWalletsForUser(campaign.createdById, "solana")
        : [(await import("@/lib/marketing/onchain/solana")).authorityAddress()].filter((w): w is string => !!w);
      matchesRegistration = allocationMatchesRegistration(
        { allocationBps: campaign.allocationBps, mode: campaign.mode },
        live,
        candidates,
        "solana"
      ).ok;
    }

    // Known (poll-discovered) fields first, then the live read layered on.
    // An allocation the poll has not seen yet still gets an `address` from
    // the read; a mint with none stays null exactly as in list mode. The
    // RPC-failure flag is top-level (see header) so it survives `onchain: null`.
    const known: OnchainKnown | null =
      campaign.onchain ??
      (live
        ? {
            address: live.address,
            discoveredAt: null,
            launchAt: live.launchAt,
            claimEnd: live.claimEnd,
            taxEnd: live.taxEnd,
            snapshotVersion: 0,
          }
        : null);
    return NextResponse.json({
      campaign: {
        ...campaign,
        participants,
        onchain: known ? { ...known, live, matchesRegistration } : null,
        liveError,
      },
    });
  } catch (err) {
    console.error("[marketing/campaigns] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
