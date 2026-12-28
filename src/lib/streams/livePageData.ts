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
import { isDemoRoomId, isListableStreamId } from "./demoRoomIds";
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import { EXTRA_AUDIENCE, tunedInFor } from "@/lib/mock-content";
import { canonicalDemoHost } from "./demoHosts";
import { demoReelClips } from "@/lib/clips/demoClips";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { buildDexRows } from "@/components/launchpad/dexScreenerData";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import {
  demoRoomListeners,
  demoRoomTitle,
} from "@/components/launchpad/liveSpaces";
import { getBadgesForUsers } from "@/lib/badges";
import {
  isGatedRoom,
  resolveEntitledReplays,
  type ReplayGateRoom,
} from "@/lib/streams/replayAccess";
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
function demoBadges(seed: string, demo: boolean): UserBadge[] {
  if (!demo) return [];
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

/**
 * "Is this room gated, and if so may THIS viewer play it?"
 *
 * ⚠️ THE FLAGS ALONE ARE NOT THE ANSWER, THOUGH THIS MODULE ONCE SAID THEY
 * WERE. The removed comment here justified a flags-only check by claiming "an
 * entitled viewer gets the playback URL from GET /api/streams/[id], which runs
 * the real gate". That route does run the real gate and does return the URL —
 * and no client in the app plays it (`contentGated` has no consumer, and no
 * component under src/components/stream renders a VOD player). So the paying
 * audience of a gated room lost the stream AND the replay on the one surface
 * that shows them, while the leak the flag check closed was real.
 *
 * The gate therefore stays, and entitlement is resolved for real — batched for
 * the whole page, no per-room RPC. See src/lib/streams/replayAccess.ts, which
 * also states the one case it cannot answer at this scale (token gates).
 */
const playable = (s: ReplayGateRoom, entitled: Set<string>): boolean =>
  !isGatedRoom(s) || entitled.has(s.id);

function fetchLive() {
  return prisma.stream.findMany({
    where: { status: "LIVE" },
    include: {
      creator: true,
      // slot asc: the creator's StreamHost row is written at slot 0 and
      // co-hosts take the next free slot, so hosts[0] — the card's displayed
      // host — is the creator in every normal flow. Without an orderBy
      // Postgres returns the rows in physical order, which a deleted-and-
      // reused StreamHost slot can flip. The card's HOST IDENTITY for the
      // room does not rely on this (see creatorId in toLiveCard).
      hosts: { include: { user: true }, orderBy: { slot: "asc" } },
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
    // Same protected-account rule as GET /api/clips and the /clips page — the
    // third reader of this model, and the one that publishes into a discovery
    // row on /streams.
    where: { author: { isPrivate: false } },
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
        where: { mint: { in: mints }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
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
  engagement: Map<string, { hearts: number; diamonds: number }>,
  entitled: Set<string>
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
    // The stream's CREATOR, straight from Stream.creatorId — the identity
    // the room's host chrome keys on (End Space, Requests, moderation).
    // `host` above is hosts[0] for display, and hosts[0] can be a co-host
    // (the creator's row removed through removeHost, or a reordered slot),
    // which handed a co-host End and left the creator as audience.
    creatorId: s.creatorId,
    creatorUsername: s.creator.username,
    creatorDisplayName: s.creator.displayName ?? null,
    creatorAvatarUrl: s.creator.avatarUrl ?? null,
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
    // REAL StreamHeart/StreamDiamond totals, always. This is a real row: a
    // seeded count here dressed a real space in a fabricated audience with
    // demo content on, and the room itself shows the real totals on open.
    heartCount: engagement.get(s.id)?.hearts ?? 0,
    diamondCount: engagement.get(s.id)?.diamonds ?? 0,
    // Per-card HLS preview (prod): the LiveKit egress webhook fills Stream.hlsUrl;
    // undefined until egress is configured, so the card just shows its cover.
    //
    // ── AND NEVER FOR A GATED ROOM ──
    // This is the surface users actually load. /api/streams/[id] withholds this
    // URL from callers outside a room's gate, and /api/streams does the same for
    // its list — but BOTH of those fixes missed the page: getLivePageData reads
    // the rows directly, and LiveHero autoplays this URL while LiveCard
    // hover-plays it. So a subscriber-only space — a product the creator
    // charges USDC for, and which /api/streams/[id]/token refuses with
    // SUBSCRIBER_ONLY — was playing for free in the directory, and the .m3u8 is
    // an unsigned public CDN path readable straight out of the payload.
    //
    // Entitlement is resolved for real (page-batched) rather than assumed away
    // — see `playable`. Holders of a TOKEN-gated room are the one case still
    // withheld here, because that answer costs a wallet RPC per room.
    videoUrl: playable(s, entitled) ? s.hlsUrl ?? undefined : undefined,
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

/* ── DEMO COHORT ───────────────────────────────────────────────────────
 *
 * Everything below is demo-only (the viewer's switch, passed in as `demo`)
 * and draws its people from the ONE canonical cohort in
 * src/lib/mock-content.ts (the eight hero PERSONAS + the EXTRA_AUDIENCE
 * extras) and its tokens from FAKE_SIGMA_LAUNCHES —
 * the same rows the cue cards, the callout ledger and the Live Spaces
 * drawer render.
 *
 * It used to invent a parallel cast: six token lives hosted by @usol,
 * @vortexia, @cbuddy, @bloxen, @glitchdev and @nebula, surfacing tokens
 * ($USOL, $VORTX, $CBUDDY, $BLX, $GLITCH, $NEB) that exist on no other
 * surface of the app, plus a replay row where all three cards were hosted
 * by the same @0xfounder. A demo dies faster on "@alphahunter here,
 * @tobimakes there" than on emptiness, so none of those names survive.
 */

/** Canonical identity for a demo host @handle (lib/streams/demoHosts.ts:
 *  hero persona → audience extra → the handle as given), with this page's
 *  own deterministic badge seed as the last resort so a non-cohort host
 *  still shows the founder check / org tile variety the design expects. */
function demoHostIdentity(
  username: string,
  demo: boolean,
  fallback?: {
    displayName?: string | null;
    avatarUrl?: string | null;
    badges?: UserBadge[] | null;
  }
): LiveStreamCardVM["host"] {
  const h = canonicalDemoHost(username, {
    ...fallback,
    // A launch that seeded its own mockHost badges keeps them (that is the
    // badge row the token's trade view already prints for this creator);
    // everyone else falls back to the deterministic demo seed.
    badges: fallback?.badges ?? demoBadges(username, demo),
  });
  return {
    id: h.id,
    username: h.username,
    displayName: h.displayName,
    avatarUrl: h.avatarUrl,
    badges: h.badges,
  };
}

/**
 * Demo-only token lives — one room per canonical launch.
 *
 * THE SAME ROOMS THE LIVE SPACES DRAWER LISTS. Title and listener count both
 * come from the shared demo seam in components/launchpad/liveSpaces.ts
 * (demoRoomTitle / demoRoomListeners), which is what the header drawer and
 * each token page's scoped drawer read. Open $WIF from the drawer and from
 * this grid and it is the same host, the same title and the same number —
 * before this they were @chartwizard/151 in one place and a made-up $USOL
 * room in the other.
 */
function demoTokenLives(
  contentRoomHosts: ReadonlySet<string>,
  demo: boolean
): LiveStreamCardVM[] {
  if (!demo) return [];
  // The canonical ten first, then the DEX cohort (the 50 synthesized rows the
  // Terminal's screener table renders) for every OTHER ticker, biggest cap
  // first. Two reasons for the second pass: the Live page's "Creator Tokens"
  // shelf holds six cards and StreamsView de-dupes across shelves, so six
  // canonical token rooms all land in "Most Viewed" and leave that shelf with
  // one card; and the header's Live Spaces drawer already lists rooms for
  // these same DEX tickers, so surfacing them here is what makes the two
  // agree instead of introducing anything new.
  const canonicalTickers = new Set(FAKE_SIGMA_LAUNCHES.map((l) => l.ticker));
  const seenHost = new Set<string>();
  const pool = [
    ...FAKE_SIGMA_LAUNCHES,
    ...buildDexRows(demo)
      .map((r) => r.launch)
      .filter((l) => !canonicalTickers.has(l.ticker))
      .sort((a, b) => b.marketCapUsd - a.marketCapUsd)
      .slice(0, 16),
    // ONE LIVE ROOM PER ACCOUNT — the same rule the host dedupe below
    // enforces and the drawer applies. Two ways it gets violated here:
    // dexScreenerData hands the same creator handle to several tickers, and
    // the canonical launch registry (lib/launchpad/demoLaunches.ts) makes
    // several of the hero PERSONAS token creators — @junodelta launched
    // $AI16Z, @kirawave launched $ZEREBRO — while those same people are
    // already hosting a CONTENT room in the shared live fixture (which is
    // what the dock's Live Spaces module and the /feed Live tab render). The
    // content room wins: it is the one the rest of the demo already shows.
  ].filter((l) => {
    if (contentRoomHosts.has(l.creator)) return false;
    if (seenHost.has(l.creator)) return false;
    seenHost.add(l.creator);
    return true;
  });
  return pool.map((l, i): LiveStreamCardVM => {
    const id = `__demo_token_${l.ticker}__`;
    // Presales have no market cap to print (marketCapUsd 0 in the fixture);
    // liveTypes documents null as "unknown / not yet trading", and the
    // market-cap-ranked carousel drops those rather than showing "$0".
    const isPresale = l.phase === "presale";
    // A LIVE audio room stays audio (BONK is tagged liveMode "audio" on the
    // cue card, so it must not appear here as a video room); the rest run
    // video except every 4th, which keeps a believable audio/video mix.
    const mode: "AUDIO" | "VIDEO" =
      l.liveMode === "audio" || i % 4 === 3 ? "AUDIO" : "VIDEO";
    return {
      id,
      title: demoRoomTitle(l.ticker, l.mint, "creator", 0, demo),
      backgroundUrl: `https://picsum.photos/seed/sigma-room-${l.ticker}/1280/720`,
      mode,
      host: demoHostIdentity(l.creator, demo, {
        displayName: l.mockHost?.displayName ?? null,
        // Same precedence the drawer's demo creator room uses, so a token
        // creator wears one face on both surfaces.
        avatarUrl: l.imageUrl ?? l.mockHost?.avatarUrl ?? null,
        badges: l.mockHost?.badges ?? null,
      }),
      viewerCount: demoRoomListeners(l.mint, l.marketCapUsd, demo),
      audienceSample: [],
      startedAt: new Date(Date.now() - (11 + i * 17) * 60_000).toISOString(),
      spaceType: "CREATOR",
      isTokenLive: true,
      token: {
        mint: l.mint,
        ticker: l.ticker,
        name: l.name,
        imageUrl: l.logoUrl ?? l.imageUrl ?? null,
        ...(l.logoUrl ? {} : { emoji: l.emoji }),
        marketCapUsd: isPresale ? null : l.marketCapUsd,
      },
      // A mix: some token lives open in Trading View by default, others run
      // as a normal room (token present, creator opted out).
      showTradingViewDefault: i % 2 === 0,
      isBridge: false,
      heartCount: demoSeed(`h${id}`, 200, 6000),
      diamondCount: demoSeed(`d${id}`, 500, 11000),
      videoUrl: mode === "VIDEO" ? DEMO_SAMPLE_VIDEO : undefined,
    };
  });
}

/**
 * Demo-only content rooms for the three hero personas that the shared
 * FAKE_LIVE_SPACES fixture never gave a room: Tobi, Ronan and Leo. Without
 * them the live grid shows five of the eight people the rest of the demo
 * talks about.
 *
 * Tobi's and Ronan's rooms are NOT new inventions: id, title, listener count
 * and cover art are copied from MOCK_LIVE_SPACES, which is what the For You
 * timeline's embedded live card renders (p_fy_4 embeds ls_ronan_longevity at
 * 487 listeners). Scrolling For You and then opening Live shows one room,
 * one host, one number.
 */
const DEMO_CONTENT_ROOMS: {
  id: string;
  host: string;
  title: string;
  mode: "AUDIO" | "VIDEO";
  listeners: number;
  minutesAgo: number;
  coverSeed: string;
}[] = [
  {
    id: "ls_tobi_design",
    host: "tobimakes",
    title: "Design crit Friday — bring your worst shot",
    mode: "VIDEO",
    listeners: 4_872,
    minutesAgo: 28,
    coverSeed: "sigma-live-tobi",
  },
  {
    id: "ls_ronan_longevity",
    host: "ronanmint",
    title: "Cold plunges, sauna stacks, and 5am routines",
    mode: "AUDIO",
    listeners: 487,
    minutesAgo: 95,
    coverSeed: "sigma-live-ronan",
  },
  {
    id: "ls_leo_tooling",
    host: "leofounder",
    title: "Sigma-native tooling — builder office hours",
    mode: "VIDEO",
    listeners: 1_206,
    minutesAgo: 41,
    coverSeed: "sigma-live-leo",
  },
];

/** Demo-only placeholder live cards: token lives + the shared content
 *  fakes (hosts re-identified onto the canonical cohort) + the three hero
 *  personas the shared fixture leaves out. */
function demoLiveCards(demo: boolean): LiveStreamCardVM[] {
  if (!demo) return [];
  // Everyone hosting a content room. A token room is never built for one of
  // these handles (see demoTokenLives) — one live space per account.
  const contentRoomHosts = new Set<string>([
    ...FAKE_LIVE_SPACES.map((f) => f.creator.username),
    ...DEMO_CONTENT_ROOMS.map((r) => r.host),
  ]);
  const content = FAKE_LIVE_SPACES.map((f): LiveStreamCardVM => ({
    id: f.id,
    title: f.title,
    backgroundUrl: f.backgroundUrl ?? null,
    mode: "AUDIO",
    // The fixture writes canonical handles (@shippingdaily, @junodelta,
    // @ariascout, @kirawave, @ashbuilds, @nightcap) but its OWN ids and
    // avatar seeds, so Maya wore one face here and a different one on the
    // feed. Re-identify against the cohort: same handle ⇒ same person.
    host: demoHostIdentity(f.creator.username, demo, {
      displayName: f.creator.displayName,
      avatarUrl: f.creator.avatarUrl,
    }),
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
    videoUrl: undefined,
  }));
  const heroes = DEMO_CONTENT_ROOMS.map((r): LiveStreamCardVM => ({
    id: r.id,
    title: r.title,
    backgroundUrl: `https://picsum.photos/seed/${r.coverSeed}/1280/720`,
    mode: r.mode,
    host: demoHostIdentity(r.host, demo),
    viewerCount: r.listeners,
    audienceSample: EXTRA_AUDIENCE.slice(0, 5).map((a) => ({
      id: a.id,
      username: a.username,
      avatarUrl: a.avatarUrl,
    })),
    startedAt: new Date(Date.now() - r.minutesAgo * 60_000).toISOString(),
    spaceType: "COMMUNITY",
    isTokenLive: false,
    token: null,
    showTradingViewDefault: false,
    isBridge: false,
    heartCount: demoSeed(`h${r.id}`, 200, 6000),
    diamondCount: demoSeed(`d${r.id}`, 500, 11000),
    videoUrl: r.mode === "VIDEO" ? DEMO_SAMPLE_VIDEO : undefined,
  }));
  return [...demoTokenLives(contentRoomHosts, demo), ...content, ...heroes];
}

/* ── Replays ──────────────────────────────────────────────────────────
 *
 * Was three cards, all hosted by @0xfounder — a shelf that read as one
 * person's archive rather than a platform's. Twelve now, every one of them
 * hosted by a member of the canonical cohort and every one of them carrying
 * a real recording URL so the REPLAY cards actually play (the Clip button
 * only appears on ENDED + recorded streams).
 *
 * The first three keep FAKE_ENDED_SPACES' titles + cover art verbatim and
 * just re-attribute the host to the person whose bio the topic belongs to
 * (Ronan is the cold-plunge one — mock-content gives him "cold plunges ·
 * 5am club").
 */
const SAMPLE_RECORDINGS = [
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
];

const DEMO_REPLAYS: {
  id: string;
  host: string;
  title: string;
  mode: "AUDIO" | "VIDEO";
  hoursAgo: number;
  durationSec: number;
  coverSeed: string;
}[] = [
  { id: "__fake_ended_1__", host: "shippingdaily", title: "How to ship in 7 days — playbook from last week's hackathon", mode: "VIDEO", hoursAgo: 14, durationSec: 4_920, coverSeed: "ended-space-hackathon" },
  { id: "__fake_ended_2__", host: "ronanmint", title: "Cold-plunge Tuesdays · Wallets and willpower", mode: "AUDIO", hoursAgo: 38, durationSec: 3_540, coverSeed: "ended-space-coldplunge" },
  { id: "__fake_ended_3__", host: "leofounder", title: "$SIGMA tokenomics walkthrough — investor AMA replay", mode: "VIDEO", hoursAgo: 61, durationSec: 5_760, coverSeed: "ended-space-sigma-ama" },
  { id: "__demo_replay_tobi__", host: "tobimakes", title: "Design crit #14 — 40 portfolios in 90 minutes", mode: "VIDEO", hoursAgo: 20, durationSec: 5_340, coverSeed: "replay-design-crit" },
  { id: "__demo_replay_kira__", host: "kirawave", title: "The night $BONK ran — full tape review", mode: "VIDEO", hoursAgo: 27, durationSec: 4_260, coverSeed: "replay-bonk-tape" },
  { id: "__demo_replay_aria__", host: "ariascout", title: "Office hours: 9 pitches, 2 term sheets", mode: "AUDIO", hoursAgo: 45, durationSec: 6_120, coverSeed: "replay-office-hours" },
  { id: "__demo_replay_juno__", host: "junodelta", title: "Delta Labs Q3 portfolio call", mode: "VIDEO", hoursAgo: 52, durationSec: 3_180, coverSeed: "replay-delta-q3" },
  { id: "__demo_replay_ash__", host: "ashbuilds", title: "Ship-along — a Solana app in one sitting", mode: "VIDEO", hoursAgo: 70, durationSec: 7_380, coverSeed: "replay-ship-along" },
  { id: "__demo_replay_echo__", host: "echofm", title: "Lo-fi + liquidity — the three-hour focus set", mode: "AUDIO", hoursAgo: 88, durationSec: 10_800, coverSeed: "replay-lofi-set" },
  { id: "__demo_replay_mira__", host: "miradev", title: "Devnet → mainnet checklist, line by line", mode: "VIDEO", hoursAgo: 96, durationSec: 4_560, coverSeed: "replay-devnet-checklist" },
  { id: "__demo_replay_kyo__", host: "kyokineticx", title: "$WIF room replay — from 43M to 1.8B", mode: "AUDIO", hoursAgo: 112, durationSec: 3_900, coverSeed: "replay-wif-room" },
  { id: "__demo_replay_zara__", host: "zaramints", title: "Mint night — what actually sold out, and why", mode: "VIDEO", hoursAgo: 134, durationSec: 4_080, coverSeed: "replay-mint-night" },
];

function demoReplayCards(demo: boolean): ReplayCardVM[] {
  if (!demo) return [];
  return DEMO_REPLAYS.map((s, i): ReplayCardVM => {
    const host = demoHostIdentity(s.host, demo);
    return {
      id: s.id,
      title: s.title,
      backgroundUrl: `https://picsum.photos/seed/${s.coverSeed}/1200/675`,
      host,
      recordingUrl: SAMPLE_RECORDINGS[i % SAMPLE_RECORDINGS.length],
      mode: s.mode,
      durationSec: s.durationSec,
      endedAt: new Date(Date.now() - s.hoursAgo * 3_600_000).toISOString(),
      tunedInTotal: tunedInFor(s.id),
      heartCount: demoSeed(`h${s.id}`, 200, 6000),
      diamondCount: demoSeed(`d${s.id}`, 500, 11000),
    };
  });
}

/** Real rows before demo cards: the PRIMARY key of every ordering on the
 *  page. Demo counts run into the thousands while a real space has its
 *  actual handful of LiveKit listeners, so ranking by viewers alone buried
 *  every real space under the fixtures with demo content on. A stable 0/1
 *  key, so each group keeps its own secondary order. */
const realFirst = (a: { id: string }, b: { id: string }) =>
  Number(isDemoRoomId(a.id)) - Number(isDemoRoomId(b.id));

export async function getLivePageData(
  /** Who is looking. Null = signed out, which is entitled to nothing gated. */
  viewerId: string | null,
  /** The viewer's demo switch, read per request by the caller
   *  (getDemoMode()). REQUIRED so no caller can forget it and fall back to
   *  showing fixtures. */
  { demo }: { demo: boolean }
): Promise<LivePageData> {
  const [liveResult, recordingsResult] = await Promise.allSettled([
    fetchLive(),
    fetchRecordings(),
  ]);
  // isListableStreamId: the `sigma-live-*` bridge rows the old room upserted
  // (LIVE, the viewer as creator, never ended) and the admin harness's
  // `test-audio-space` are real rows but not real spaces. Dropped here,
  // before anything resolves listeners, tokens or badges for them.
  const liveRows: LiveRow[] = (
    liveResult.status === "fulfilled" ? liveResult.value : []
  ).filter((s) => isListableStreamId(s.id));
  const recordingRows = (
    recordingsResult.status === "fulfilled" ? recordingsResult.value : []
  ).filter((s) => isListableStreamId(s.id));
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

  // Which gated rooms on this page THIS viewer may actually play. At most two
  // batched queries, and none when the page has no gated room.
  const entitled = await resolveEntitledReplays(viewerId, [
    ...liveRows,
    ...recordingRows,
  ]);

  const rawLiveCards: LiveStreamCardVM[] = [
    ...demoLiveCards(demo),
    ...liveRows.map((s) =>
      toLiveCard(
        s,
        listeners,
        tokens.mintByStream,
        tokens.tokenByMint,
        badgeMap,
        engagement,
        entitled
      )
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
    (a, b) => realFirst(a, b) || b.viewerCount - a.viewerCount
  );

  // Real replays first: the demo shelf is twelve cards and the row shows six,
  // so with the fixtures in front a real replay could never be seen.
  const replays: ReplayCardVM[] = [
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
        // A gated room's replay is the same paid content as its live stream, so
        // it is withheld from everyone the gate excludes — and served to the
        // subscribers, approved viewers and hosts it does not. See `playable`.
        recordingUrl: playable(s, entitled) ? s.recordingUrl ?? null : null,
        thumbnailUrl: s.thumbnailUrl ?? null,
        mode: s.mode,
        // Recording length for the clip editor's scrub bar (endedAt − startedAt).
        durationSec:
          s.startedAt && s.endedAt
            ? Math.max(0, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 1000))
            : undefined,
        endedAt: s.endedAt ? s.endedAt.toISOString() : null,
        // Real peak concurrent listeners (Stream.peakListenerCount) and real
        // engagement totals, always — a real replay is never dressed in seeds.
        tunedInTotal: s.peakListenerCount ?? null,
        heartCount: engagement.get(s.id)?.hearts ?? 0,
        diamondCount: engagement.get(s.id)?.diamonds ?? 0,
      };
    }),
    ...demoReplayCards(demo),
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
        videoUrl: playable(s, entitled) ? s.recordingUrl ?? undefined : undefined,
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
    (a, b) =>
      realFirst(a, b) ||
      b.viewerCount - a.viewerCount ||
      playableRank(b) - playableRank(a)
  );
  const tokenLives = byViewers
    .filter((c) => c.isTokenLive && c.token?.marketCapUsd != null)
    .sort(
      (a, b) =>
        realFirst(a, b) || b.token!.marketCapUsd! - a.token!.marketCapUsd!
    );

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
        realFirst(a, b) ||
        (followerCounts.get(b.host.id) ?? 0) - (followerCounts.get(a.host.id) ?? 0)
    );

  // "Trending clips": DEMO mock; prod reads real Clip rows (empty until clips are
  // seeded or recorded — clip creation is gated on the video pipeline).
  const clips: ClipCardVM[] = demo
    ? demoReelClips(demo).slice(0, 10).map((c) => ({
        id: c.id,
        title: c.title,
        // Reel thumbnails are portrait (600x900); the card is 16:9, so use a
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
          badges: demoBadges(c.authorUsername, demo),
        },
      }))
    : (await fetchClips()).map(toClipCard);

  // Featured = the hero (item 0) + the thumbnail strip. With demo on, REAL
  // live spaces lead (they were never in the hero before: the operator's ended
  // video took slot 0 and demo counts outranked them for the rest), then the
  // operator's MOST RECENT stream — even if that one only has its uploaded
  // graphic (no recording) — then their recorded videos, then demo cards fill
  // the rest of the strip. endedVideoCards is newest-first, so [0] is the
  // latest stream; recorded ones (which hover-play) come next. With demo off
  // the page holds real cards only and byViewers is the whole answer.
  let featured: LiveStreamCardVM[];
  if (demo) {
    const seen = new Set<string>();
    featured = [];
    for (const c of [
      ...liveCards.filter((c) => !isDemoRoomId(c.id)),
      endedVideoCards[0],
      ...recordedVideoCards,
      ...byViewers,
    ]) {
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        featured.push(c);
      }
    }
    featured = featured.slice(0, 6);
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
