// Server-side data assembler for the redesigned /streams (Live) page.
//
// Produces the LivePageData view model: a featured live (for the hero) + titled
// carousels (Most viewers / Token lives / Just went live) + replays. It ports
// the existing /streams page's RESILIENT data loading (Promise.allSettled +
// per-stream LiveKit count + bridge-room skip) and ADDS a read-only token join
// (StreamToken -> TokenLaunch) so cards can show a "Token Live" badge + ticker +
// market cap. This reads launchpad METADATA only — it touches no DEX / swap /
// money code.
import "server-only";

import { prisma } from "@/lib/prisma";
import { listParticipantsCached } from "./liveParticipantsCache";
import { DEMO_MODE } from "@/lib/demoMode";
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import { FAKE_ENDED_SPACES } from "@/lib/fake-ended-spaces";
import { MOCK_CLIPS, tunedInFor } from "@/lib/mock-content";
import { getBadgesForUsers } from "@/lib/badges";
import type { StreamTokenRole } from "@prisma/client";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type {
  ClipCardVM,
  LivePageData,
  LiveSection,
  LiveStreamCardVM,
  LiveStreamToken,
  ReplayCardVM,
} from "./liveTypes";

/** Deterministic count from a seed string (DEMO-only engagement totals). */
function demoSeed(seed: string, min: number, max: number): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 0xffffffff;
  return Math.round(min + u * (max - min));
}

// Reliable public sample clip so DEMO video cards play live video (poster falls
// back to the cover). Prod needs real HLS/LiveKit infra.
const DEMO_SAMPLE_VIDEO =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";

/** DEMO-only: deterministically give some demo hosts a verification badge so the
 *  preview shows the founder gold check + org-tile variety. Prod badges come from
 *  getBadgesForUsers (real founder/org data), never this. */
function demoBadges(seed: string): UserBadge[] {
  if (!DEMO_MODE) return [];
  const r = demoSeed(`badge:${seed}`, 0, 99);
  if (r < 34)
    return [
      { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
    ];
  if (r < 56)
    return [
      { kind: "ORG", orgSlug: "sigma-labs", orgName: "Sigma Labs", badgeUrl: null },
    ];
  return [];
}

/** Strongest surfacing role wins when a stream surfaces several tokens
 *  (mirrors the StreamToken doc: trade > overlay > pinned). */
const ROLE_RANK: Record<StreamTokenRole, number> = {
  TRADE: 3,
  OVERLAY: 2,
  PINNED: 1,
};

const LISTENER_SAMPLE_CAP = 5;

type LiveRow = Awaited<ReturnType<typeof fetchLive>>[number];

function fetchLive() {
  return prisma.stream.findMany({
    where: { status: "LIVE" },
    include: {
      creator: true,
      hosts: { include: { user: true } },
      // Denormalized (stream, mint, role) index — lets us pick the primary
      // surfaced token without scanning pinnedState JSON.
      streamTokens: true,
    },
    orderBy: { startedAt: "desc" },
  });
}

function fetchRecordings() {
  return prisma.stream.findMany({
    where: {
      status: "ENDED",
      OR: [{ recordingEnabled: true }, { recordingUrl: { not: null } }],
    },
    include: { creator: true, hosts: { include: { user: true } } },
    orderBy: { endedAt: "desc" },
    take: 30,
  });
}

/** Real clips for the "Trending clips" row — most-viewed first. Clip CREATION is
 *  gated on the video pipeline, so this returns [] until clips are seeded/recorded. */
function fetchClips() {
  return prisma.clip.findMany({
    include: { author: true },
    orderBy: [{ views: "desc" }, { createdAt: "desc" }],
    take: 8,
  });
}

type ClipRow = Awaited<ReturnType<typeof fetchClips>>[number];

function toClipCard(c: ClipRow): ClipCardVM {
  return {
    id: c.id,
    title: c.title,
    thumbnailUrl: c.thumbnailUrl,
    videoUrl: c.videoUrl,
    views: c.views,
    author: {
      username: c.author.username,
      displayName: c.author.displayName ?? null,
      avatarUrl: c.author.avatarUrl ?? null,
    },
  };
}

/** Passive peak-listener capture: bump any live stream whose CURRENT audience exceeds
 *  its stored peak. The write uses an atomic GREATEST so the peak NEVER regresses under
 *  concurrent /streams renders (the app-level guard just skips no-op writes); awaited so
 *  the update isn't orphaned when the serverless response flushes. A precise periodic
 *  cron sampler is a deferred follow-up (needs a scheduler). */
async function capturePeaks(
  live: LiveRow[],
  listeners: Map<string, ListenerInfo>
): Promise<void> {
  const bumps = live.filter(
    (s) => (listeners.get(s.id)?.count ?? 0) > (s.peakListenerCount ?? 0)
  );
  if (!bumps.length) return;
  await Promise.all(
    bumps.map((s) => {
      const current = listeners.get(s.id)?.count ?? 0;
      return prisma
        .$executeRaw`UPDATE "Stream" SET "peakListenerCount" = GREATEST(COALESCE("peakListenerCount", 0), ${current}) WHERE "id" = ${s.id}`
        .catch((err) => console.error("[livePageData] peak update failed", s.id, err));
    })
  );
}

interface ListenerInfo {
  count: number;
  sample: { id: string; username: string; avatarUrl: string | null }[];
}

/** Resolve per-stream live audience counts + a small avatar sample from
 *  LiveKit, degrading to 0/[] for any room that errors or is a bridge room.
 *  Ported verbatim (behaviour-wise) from the original /streams page. */
async function resolveListenerData(
  live: LiveRow[]
): Promise<Map<string, ListenerInfo>> {
  const out = new Map<string, ListenerInfo>();
  if (!live.length) return out;
  try {
    const perStream = await Promise.all(
      live.map(async (s) => {
        try {
          // Synthesized bridge rooms ("sigma-live-*") have no real LiveKit
          // room — skip the lookup to avoid a 404/hang on every page visit.
          const isBridge = s.roomName.startsWith("sigma-live-");
          const participants = isBridge
            ? []
            : await listParticipantsCached(s.roomName);
          const hostIds = new Set(s.hosts.map((h) => h.userId));
          const listeners = participants.filter(
            (p) => !p.isCreator && p.userId && !hostIds.has(p.userId)
          );
          const sampleIds = listeners
            .slice(0, LISTENER_SAMPLE_CAP)
            .map((p) => p.userId!)
            .filter(Boolean);
          return { streamId: s.id, count: listeners.length, sampleIds };
        } catch (err) {
          console.error(
            `[livePageData] listener fetch failed for room ${s.roomName}:`,
            err
          );
          return { streamId: s.id, count: 0, sampleIds: [] as string[] };
        }
      })
    );

    // One round-trip to resolve all sampled userIds to avatars.
    const allSampleIds = Array.from(
      new Set(perStream.flatMap((r) => r.sampleIds))
    );
    const userById = new Map<
      string,
      { id: string; username: string; avatarUrl: string | null }
    >();
    if (allSampleIds.length) {
      try {
        const users = await prisma.user.findMany({
          where: { id: { in: allSampleIds } },
          select: { id: true, username: true, avatarUrl: true },
        });
        for (const u of users) userById.set(u.id, u);
      } catch (err) {
        console.error("[livePageData] audience avatar fetch failed:", err);
      }
    }
    for (const r of perStream) {
      out.set(r.streamId, {
        count: r.count,
        sample: r.sampleIds
          .map((id) => userById.get(id))
          .filter(
            (u): u is { id: string; username: string; avatarUrl: string | null } =>
              !!u
          ),
      });
    }
  } catch (err) {
    console.error("[livePageData] listener resolution stage failed:", err);
  }
  return out;
}

/** Join each live stream's strongest-role surfaced mint to its launchpad
 *  TokenLaunch (ticker + market cap). Read-only launchpad metadata; degrades
 *  to an empty map on any failure (cards then render as content streams). */
async function resolveTokens(
  live: LiveRow[]
): Promise<{ mintByStream: Map<string, string>; tokenByMint: Map<string, LiveStreamToken> }> {
  const mintByStream = new Map<string, string>();
  for (const s of live) {
    if (!s.streamTokens.length) continue;
    const best = s.streamTokens.reduce((a, b) =>
      ROLE_RANK[b.role] > ROLE_RANK[a.role] ? b : a
    );
    mintByStream.set(s.id, best.mint);
  }
  const tokenByMint = new Map<string, LiveStreamToken>();
  const mints = Array.from(new Set(mintByStream.values()));
  if (mints.length) {
    try {
      const launches = await prisma.tokenLaunch.findMany({
        where: { mint: { in: mints } },
        select: {
          mint: true,
          ticker: true,
          name: true,
          imageUrl: true,
          marketCapUsd: true,
        },
      });
      for (const l of launches) {
        tokenByMint.set(l.mint, {
          mint: l.mint,
          ticker: l.ticker,
          name: l.name,
          imageUrl: l.imageUrl,
          marketCapUsd: l.marketCapUsd != null ? Number(l.marketCapUsd) : null,
        });
      }
    } catch (err) {
      console.error("[livePageData] token join failed:", err);
    }
  }
  return { mintByStream, tokenByMint };
}

/** Real engagement totals per stream: summed StreamHeart + StreamDiamond counts,
 *  batch-loaded with graceful degradation (0 on failure). Mirrors the other
 *  resolve* helpers. */
async function resolveEngagement(
  streamIds: string[]
): Promise<Map<string, { hearts: number; diamonds: number }>> {
  const out = new Map<string, { hearts: number; diamonds: number }>();
  if (!streamIds.length) return out;
  for (const id of streamIds) out.set(id, { hearts: 0, diamonds: 0 });
  try {
    const [hearts, diamonds] = await Promise.all([
      prisma.streamHeart.groupBy({
        by: ["streamId"],
        where: { streamId: { in: streamIds } },
        _sum: { count: true },
      }),
      prisma.streamDiamond.groupBy({
        by: ["streamId"],
        where: { streamId: { in: streamIds } },
        _sum: { count: true },
      }),
    ]);
    for (const h of hearts) {
      const e = out.get(h.streamId);
      if (e) e.hearts = h._sum.count ?? 0;
    }
    for (const d of diamonds) {
      const e = out.get(d.streamId);
      if (e) e.diamonds = d._sum.count ?? 0;
    }
  } catch (err) {
    console.error("[livePageData] engagement count resolution failed:", err);
  }
  return out;
}

/** Real follower counts per host (Follow rows where followingId = the host),
 *  batch-loaded with graceful degradation (0 on failure). Ranks the "Top Content
 *  Creators" row by real audience size. */
async function resolveFollowerCounts(
  hostIds: string[]
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!hostIds.length) return out;
  try {
    const grouped = await prisma.follow.groupBy({
      by: ["followingId"],
      where: { followingId: { in: hostIds } },
      _count: { followerId: true },
    });
    for (const g of grouped) out.set(g.followingId, g._count.followerId);
  } catch (err) {
    console.error("[livePageData] follower count resolution failed:", err);
  }
  return out;
}

function toLiveCard(
  s: LiveRow,
  listeners: Map<string, ListenerInfo>,
  mintByStream: Map<string, string>,
  tokenByMint: Map<string, LiveStreamToken>,
  badgeMap: Map<string, UserBadge[]>,
  engagement: Map<string, { hearts: number; diamonds: number }>
): LiveStreamCardVM {
  const host = s.hosts[0]?.user ?? s.creator;
  const mint = mintByStream.get(s.id);
  const token = mint ? tokenByMint.get(mint) ?? null : null;
  const info = listeners.get(s.id);
  return {
    id: s.id,
    title: s.title,
    backgroundUrl: s.backgroundUrl ?? null,
    mode: s.mode,
    host: {
      id: host.id,
      username: host.username,
      displayName: host.displayName ?? null,
      avatarUrl: host.avatarUrl ?? null,
      badges: badgeMap.get(host.id),
    },
    viewerCount: info?.count ?? 0,
    audienceSample: info?.sample ?? [],
    startedAt: s.startedAt ? s.startedAt.toISOString() : null,
    spaceType: s.spaceType,
    // Token-live = it surfaces a token OR the host is a verified token creator.
    isTokenLive: token != null || s.spaceType === "CREATOR",
    token,
    // Read defensively: the column is db-pushed but the generated client may not
    // carry it yet (prisma generate runs after db push). Defaults false.
    showTradingViewDefault:
      (s as { showTradingViewDefault?: boolean }).showTradingViewDefault ?? false,
    isBridge: s.roomName.startsWith("sigma-live-"),
    // DEMO seeds for the preview; prod uses real StreamHeart/StreamDiamond totals.
    heartCount: DEMO_MODE ? demoSeed(`h${s.id}`, 200, 6000) : engagement.get(s.id)?.hearts ?? 0,
    diamondCount: DEMO_MODE ? demoSeed(`d${s.id}`, 500, 11000) : engagement.get(s.id)?.diamonds ?? 0,
    // Per-card HLS preview (prod): the LiveKit egress webhook fills Stream.hlsUrl;
    // undefined until egress is configured, so the card just shows its cover.
    videoUrl: s.hlsUrl ?? undefined,
    // Still video frame for VIDEO cards (else the cover graphic).
    thumbnailUrl: s.thumbnailUrl ?? null,
  };
}

/** A VIDEO card with no playable source — a ghost / not-yet-published live row
 *  that would render only its cover with no player. AUDIO cards are never
 *  "broken" (showing a cover is correct for them). */
function isBrokenVideoCard(c: LiveStreamCardVM): boolean {
  return c.mode === "VIDEO" && !c.videoUrl;
}

/** Rank two same-host live cards for the one-per-host pick: a card that can play
 *  its medium beats a broken-video card; otherwise more viewers wins. (A tie
 *  keeps the first card seen, and rawLiveCards is newest-first.) */
function isBetterLiveCard(a: LiveStreamCardVM, b: LiveStreamCardVM): boolean {
  const aBroken = isBrokenVideoCard(a);
  const bBroken = isBrokenVideoCard(b);
  if (aBroken !== bBroken) return !aBroken;
  return a.viewerCount > b.viewerCount;
}

/** DEMO_MODE-only token-live examples (so the page shows token cards: market-cap
 *  chips, green sparklines, video). No real source — remove before shipping. */
function demoTokenLives(): LiveStreamCardVM[] {
  const t = (
    n: number,
    p: {
      title: string;
      host: string;
      viewers: number;
      ticker: string;
      mcap: number;
      mode?: "AUDIO" | "VIDEO";
    }
  ): LiveStreamCardVM => {
    const id = `__demo_token_${n}__`;
    const mode = p.mode ?? "VIDEO";
    const cap = p.host.charAt(0).toUpperCase() + p.host.slice(1);
    return {
      id,
      title: p.title,
      backgroundUrl: `https://picsum.photos/seed/${p.host}-live/1280/720`,
      mode,
      host: {
        id: `__demo_host_${p.host}__`,
        username: p.host,
        displayName: cap,
        avatarUrl: `https://picsum.photos/seed/${p.host}-pfp/200/200`,
        badges: demoBadges(p.host),
      },
      viewerCount: p.viewers,
      audienceSample: [],
      startedAt: new Date(Date.now() - n * 60_000).toISOString(),
      spaceType: "CREATOR",
      isTokenLive: true,
      token: {
        mint: `Demo${p.ticker}1111111111111111111111111111111111`,
        ticker: p.ticker,
        name: cap,
        imageUrl: `https://picsum.photos/seed/token-${p.ticker}/100/100`,
        marketCapUsd: p.mcap,
      },
      // Demo a mix: odd-numbered token lives open in Trading View by default,
      // even ones run as a normal video/audio content stream (token present but
      // the creator opted out of Trading-View-by-default).
      showTradingViewDefault: n % 2 === 1,
      isBridge: false,
      heartCount: demoSeed(`h${id}`, 200, 6000),
      diamondCount: demoSeed(`d${id}`, 500, 11000),
      videoUrl: mode === "VIDEO" ? DEMO_SAMPLE_VIDEO : undefined,
    };
  };
  return [
    t(1, { title: "Unstable Solana — devnet speedrun", host: "usol", viewers: 14200, ticker: "USOL", mcap: 14_200_000 }),
    t(2, { title: "Vortexia — on-chain MMO build", host: "vortexia", viewers: 12400, ticker: "VORTX", mcap: 1_990_000 }),
    t(3, { title: "Claude Buddy — pair-programming live", host: "cbuddy", viewers: 9190, ticker: "CBUDDY", mcap: 9_190_000 }),
    t(4, { title: "Bloxen presale party — 316M cap", host: "bloxen", viewers: 31, ticker: "BLX", mcap: 316_000_000 }),
    t(5, { title: "$GLITCH community AMA", host: "glitchdev", viewers: 770, ticker: "GLITCH", mcap: 51_900, mode: "AUDIO" }),
    t(6, { title: "Nebula Finance — yield workshop", host: "nebula", viewers: 2300, ticker: "NEB", mcap: 41_000_000 }),
  ];
}

/** DEMO_MODE-only placeholder live cards: token-live examples + the content
 *  fakes. Mirrors the fakes the original /streams page prepended. Remove with
 *  fake-live-spaces.ts. */
function demoLiveCards(): LiveStreamCardVM[] {
  if (!DEMO_MODE) return [];
  const content = FAKE_LIVE_SPACES.map((f): LiveStreamCardVM => ({
    id: f.id,
    title: f.title,
    backgroundUrl: f.backgroundUrl ?? null,
    mode: "AUDIO",
    host: {
      id: f.creator.id,
      username: f.creator.username,
      displayName: f.creator.displayName ?? null,
      avatarUrl: f.creator.avatarUrl ?? null,
      badges: demoBadges(f.creator.username),
    },
    viewerCount: f.listenerCount ?? 0,
    audienceSample: f.audienceSample ?? [],
    startedAt: f.startedAt ?? null,
    spaceType: "COMMUNITY",
    isTokenLive: false,
    token: null,
    showTradingViewDefault: false,
    isBridge: false,
    heartCount: demoSeed(`h${f.id}`, 200, 6000),
    diamondCount: demoSeed(`d${f.id}`, 500, 11000),
  }));
  return [...demoTokenLives(), ...content];
}

function demoReplayCards(): ReplayCardVM[] {
  if (!DEMO_MODE) return [];
  return FAKE_ENDED_SPACES.map((s): ReplayCardVM => ({
    id: s.id,
    title: s.title,
    backgroundUrl: s.backgroundUrl ?? null,
    host: {
      id: "__demo_host_0xfounder__",
      username: "0xfounder",
      displayName: "Founder",
      avatarUrl: "https://picsum.photos/seed/founder-avatar/200/200",
      // The demo replays are all the "Founder" host → gold check.
      badges: [
        { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
      ],
    },
    recordingUrl: s.recordingUrl ?? null,
    tunedInTotal: tunedInFor(s.id),
    heartCount: demoSeed(`h${s.id}`, 200, 6000),
    diamondCount: demoSeed(`d${s.id}`, 500, 11000),
  }));
}

export async function getLivePageData(): Promise<LivePageData> {
  const [liveResult, recordingsResult] = await Promise.allSettled([
    fetchLive(),
    fetchRecordings(),
  ]);
  const liveRows: LiveRow[] =
    liveResult.status === "fulfilled" ? liveResult.value : [];
  const recordingRows =
    recordingsResult.status === "fulfilled" ? recordingsResult.value : [];
  const failed =
    liveResult.status === "rejected" || recordingsResult.status === "rejected";
  if (liveResult.status === "rejected")
    console.error("[livePageData] live fetch failed:", liveResult.reason);
  if (recordingsResult.status === "rejected")
    console.error(
      "[livePageData] recordings fetch failed:",
      recordingsResult.reason
    );

  // Verification/org badges for every real host (live + recordings) in one batch.
  // Demo cards seed their own badges (demoBadges); demo host ids aren't in the DB.
  // Host ids are known from the initial fetch, so the badge query runs alongside
  // the listener/token resolution instead of being stacked behind it.
  const realHostIds = Array.from(
    new Set([
      ...liveRows.map((s) => (s.hosts[0]?.user ?? s.creator).id),
      ...recordingRows.map((s) => (s.hosts[0]?.user ?? s.creator).id),
    ])
  );

  const [listeners, tokens, badgeMap, engagement, followerCounts] =
    await Promise.all([
      resolveListenerData(liveRows),
      resolveTokens(liveRows),
      realHostIds.length
        ? getBadgesForUsers(realHostIds)
        : Promise.resolve(new Map<string, UserBadge[]>()),
      resolveEngagement([
        ...liveRows.map((s) => s.id),
        ...recordingRows.map((s) => s.id),
      ]),
      resolveFollowerCounts(realHostIds),
    ]);

  // Passive peak-listener capture (atomic GREATEST; awaited so it isn't orphaned —
  // the guard means ~0 writes once peaks stabilize).
  await capturePeaks(liveRows, listeners);

  const rawLiveCards: LiveStreamCardVM[] = [
    ...demoLiveCards(),
    ...liveRows.map((s) =>
      toLiveCard(s, listeners, tokens.mintByStream, tokens.tokenByMint, badgeMap, engagement)
    ),
  ];

  // CRITICAL: one active live space per account. Pick the BEST live card per host,
  // then sort by viewers. "Best" prefers a card that can actually render its
  // medium — i.e. NOT a VIDEO row missing its hlsUrl (a ghost / just-went-live row
  // whose egress hasn't published yet) — then higher viewers, then newest
  // (rawLiveCards is startedAt-desc). Going live now supersedes a host's other
  // LIVE rows at write time (endOtherLiveStreamsForHost), but this keeps the read
  // path correct if a stale row slips through, so the hero/card never gets stuck
  // on a video stream that has nothing to play.
  const bestByHost = new Map<string, LiveStreamCardVM>();
  for (const c of rawLiveCards) {
    const cur = bestByHost.get(c.host.id);
    if (!cur || isBetterLiveCard(c, cur)) bestByHost.set(c.host.id, c);
  }
  const liveCards = [...bestByHost.values()].sort(
    (a, b) => b.viewerCount - a.viewerCount
  );

  const replays: ReplayCardVM[] = [
    ...demoReplayCards(),
    ...recordingRows.map((s): ReplayCardVM => {
      const host = s.hosts[0]?.user ?? s.creator;
      return {
        id: s.id,
        title: s.title,
        backgroundUrl: s.backgroundUrl ?? null,
        host: {
          id: host.id,
          username: host.username,
          displayName: host.displayName ?? null,
          avatarUrl: host.avatarUrl ?? null,
          badges: badgeMap.get(host.id),
        },
        recordingUrl: s.recordingUrl ?? null,
        thumbnailUrl: s.thumbnailUrl ?? null,
        mode: s.mode,
        // Recording length for the clip editor's scrub bar (endedAt − startedAt).
        durationSec:
          s.startedAt && s.endedAt
            ? Math.max(0, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 1000))
            : undefined,
        endedAt: s.endedAt ? s.endedAt.toISOString() : null,
        // Real peak concurrent listeners (Stream.peakListenerCount) in prod; demo seed otherwise.
        tunedInTotal: DEMO_MODE ? tunedInFor(s.id) : (s.peakListenerCount ?? null),
        heartCount: DEMO_MODE ? demoSeed(`h${s.id}`, 200, 6000) : engagement.get(s.id)?.hearts ?? 0,
        diamondCount: DEMO_MODE ? demoSeed(`d${s.id}`, 500, 11000) : engagement.get(s.id)?.diamonds ?? 0,
      };
    }),
  ];

  // Ended VIDEO streams as cards, newest first (isLive:false → REPLAY badge).
  // videoUrl = the recording when there is one, else undefined → the card/hero
  // falls back to the uploaded graphic. The recorded subset (videoUrl set) drives
  // "Most Viewed"; the full set lets the hero default to the operator's MOST
  // RECENT stream even if that one never produced a recording (graphic only).
  const endedVideoCards: LiveStreamCardVM[] = recordingRows
    .filter((s) => s.mode === "VIDEO")
    .map((s) => {
      const host = s.hosts[0]?.user ?? s.creator;
      return {
        id: s.id,
        title: s.title,
        backgroundUrl: s.backgroundUrl ?? null,
        mode: "VIDEO" as const,
        host: {
          id: host.id,
          username: host.username,
          displayName: host.displayName ?? null,
          avatarUrl: host.avatarUrl ?? null,
          badges: badgeMap.get(host.id),
        },
        viewerCount: s.peakListenerCount ?? 0,
        audienceSample: [],
        startedAt: s.startedAt ? s.startedAt.toISOString() : null,
        spaceType: s.spaceType,
        isTokenLive: false,
        token: null,
        showTradingViewDefault: false,
        isBridge: false,
        videoUrl: s.recordingUrl ?? undefined,
        thumbnailUrl: s.thumbnailUrl ?? null,
        isLive: false,
      };
    })
    .sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  const recordedVideoCards = endedVideoCards.filter((c) => !!c.videoUrl);

  // ── "Most Viewed" — the single ranking that drives the hero + the thumbnail
  // strip AND the Most Viewed row: live (deduped per host) + recorded video, by
  // current viewers; ties prefer a playable-video card so the hero shows real
  // video, not a no-hlsUrl live stream's graphic. ──
  const playableRank = (c: LiveStreamCardVM) =>
    c.mode === "VIDEO" && !!c.videoUrl ? 1 : 0;
  const byViewers = [...liveCards, ...recordedVideoCards].sort(
    (a, b) => b.viewerCount - a.viewerCount || playableRank(b) - playableRank(a)
  );
  const tokenLives = byViewers
    .filter((c) => c.isTokenLive && c.token?.marketCapUsd != null)
    .sort((a, b) => b.token!.marketCapUsd! - a.token!.marketCapUsd!);

  const sections: LiveSection[] = [];
  if (byViewers.length)
    sections.push({ key: "most-viewers", title: "Most viewers", items: byViewers });
  if (tokenLives.length)
    sections.push({
      key: "token-lives",
      title: "Trending tokens",
      items: tokenLives,
    });

  // "Top Content Creators": live content (non-token) streams ranked by the host's
  // REAL follower count (Follow rows). Works with real data now — not demo-gated.
  const following = byViewers
    .filter((c) => !c.isTokenLive)
    .sort(
      (a, b) =>
        (followerCounts.get(b.host.id) ?? 0) - (followerCounts.get(a.host.id) ?? 0)
    );

  // "Trending clips": DEMO mock; prod reads real Clip rows (empty until clips are
  // seeded or recorded — clip creation is gated on the video pipeline).
  const clips: ClipCardVM[] = DEMO_MODE
    ? MOCK_CLIPS.slice(0, 8).map((c) => ({
        id: c.id,
        title: c.title,
        // MOCK_CLIPS thumbnails are portrait (600x900); the card is 16:9, so use a
        // landscape demo still to avoid an awkward center-crop in the preview.
        thumbnailUrl: `https://picsum.photos/seed/clip-${c.id}/640/360`,
        // DEMO only — gives every clip a preview so hover-to-play is demonstrable
        // (no real Clip/video source exists yet).
        videoUrl: DEMO_SAMPLE_VIDEO,
        views: c.views,
        heartCount: demoSeed(`h${c.id}`, 200, 6000),
        diamondCount: demoSeed(`d${c.id}`, 500, 11000),
        author: {
          username: c.authorUsername,
          displayName: c.authorDisplayName,
          avatarUrl: c.authorAvatarUrl,
          badges: demoBadges(c.authorUsername),
        },
      }))
    : (await fetchClips()).map(toClipCard);

  // Featured = the hero (item 0) + the thumbnail strip. With demo on, the hero
  // defaults to the operator's MOST RECENT stream — even if that one only has its
  // uploaded graphic (no recording) — followed by their recorded videos, then demo
  // cards fill the rest of the strip. endedVideoCards is newest-first, so [0] is
  // the latest stream; recorded ones (which hover-play) come next.
  let featured: LiveStreamCardVM[];
  if (DEMO_MODE && endedVideoCards.length) {
    const front: LiveStreamCardVM[] = [];
    const seen = new Set<string>();
    for (const c of [endedVideoCards[0], ...recordedVideoCards]) {
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        front.push(c);
      }
    }
    featured = [
      ...front,
      ...byViewers.filter((c) => !seen.has(c.id)),
    ].slice(0, 6);
  } else {
    featured = byViewers.slice(0, 6);
  }

  return {
    failed,
    featured,
    sections,
    following,
    clips,
    replays,
  };
}
