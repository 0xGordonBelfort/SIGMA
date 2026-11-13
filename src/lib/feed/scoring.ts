// For You feed scoring + assembly.
//
// Two layers:
//   1. MATERIALIZED BASE SCORE — a global engagement-weighted recency
//      score per post, recomputed every few minutes into Post.feedScore
//      by /api/feed/cron/score. The formula here (computeFeedScore) is
//      the JS mirror of the SQL the cron runs:
//        score = log1p(likes + 2·reposts + 1.5·replies + bookmarks)
//                · exp(-ageHours / 24)
//      There is NO promoted boost: `promotionalLabel` is a free,
//      author-set disclosure toggle (PATCH /api/posts/[id]), not a paid
//      placement record, so a flat +0.5 outside the age decay let anyone
//      pin any post near the top of For You for the whole 7-day window.
//      A paid-promotion boost needs a real paid-placement record first.
//      The materialized column exists so the candidate fetch can be a
//      single indexed ORDER BY feedScore read.
//   2. PER-VIEWER BOOSTS — applied at query time in buildForYouPage on
//      a candidate window (top-N by feedScore + a recency tail so
//      brand-new posts surface): follow-graph boosts, lighter boosts
//      for posts the viewer's follows engaged with, and token affinity
//      for posts quoting a mint the viewer holds/traded. Anonymous
//      viewers get the base ranking.
//
// TWO READS, ON PURPOSE. The candidate window is fetched with a LIGHT
// select (feedScoringSelect — the four counts plus the five scalars the
// ranking pass reads); the full feedPostInclude shape is fetched only for
// the rows that survive to the requested page. This cannot move a row
// between pages: page composition is decided entirely by `ranked`, which
// is computed from the light fields alone, and the page is re-assembled by
// walking `pageEntries`, not the shaping query's result order.
//
// The builder also merges reposts-by-followed-accounts as attributed
// feed entries and injects discovery cards (token / prediction-market /
// live-space) every few organic items. It serves page-index pagination
// over the ranked window (same precedent as /api/posts/trending).

import { prisma } from "@/lib/prisma";
import {
  DEMO_ROOM_ID_PREFIXES,
  TEST_AUDIO_SPACE_ID,
  isListableStreamId,
} from "@/lib/streams/demoRoomIds";
import {
  blockedAuthorIdsFor,
  feedPostInclude,
  shapePosts,
  visibleAuthorWhere,
  type RepostedBy,
  type ShapedFeedPost,
} from "@/lib/posts";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import { listParticipantsCached } from "@/lib/streams/liveParticipantsCache";
// Demo-switch-only: one identity per @handle across every live surface.
import { canonicalDemoHost } from "@/lib/streams/demoHosts";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { resolveThesisTokens } from "@/lib/thesisMarkets/list";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";

// ── Score formula constants (shared with the cron's SQL) ─────────────
export const FEED_SCORE_TAU_HOURS = 24;
export const FEED_SCORE_WINDOW_DAYS = 7;
export const FEED_WEIGHTS = {
  like: 1,
  repost: 2,
  reply: 1.5,
  bookmark: 1,
} as const;

// ── Viewer-boost + assembly tuning ───────────────────────────────────
const FOLLOWED_AUTHOR_BOOST = 2;
const FOLLOWED_ENGAGEMENT_BOOST = 1.3;
const TOKEN_AFFINITY_BOOST = 1.5;
/** Small recency floor so zero-engagement brand-new posts rank above
 *  older zero-engagement posts (log1p(0) = 0 would tie them all). */
const RECENCY_FLOOR = 0.05;
const RECENCY_FLOOR_TAU_HOURS = 6;
const CANDIDATE_WINDOW = 100;
const RECENCY_TAIL = 30;
const FOLLOWED_REPOSTS_WINDOW = 40;
/** One discovery card after every N organic items. */
const DISCOVERY_EVERY = 7;

export function computeFeedScore(input: {
  likes: number;
  reposts: number;
  replies: number;
  bookmarks: number;
  createdAt: Date | string;
  now?: number;
}): number {
  const now = input.now ?? Date.now();
  const created =
    typeof input.createdAt === "string"
      ? new Date(input.createdAt).getTime()
      : input.createdAt.getTime();
  const ageHours = Math.max(0, (now - created) / 3_600_000);
  const engagement =
    input.likes * FEED_WEIGHTS.like +
    input.reposts * FEED_WEIGHTS.repost +
    input.replies * FEED_WEIGHTS.reply +
    input.bookmarks * FEED_WEIGHTS.bookmark;
  return Math.log1p(engagement) * Math.exp(-ageHours / FEED_SCORE_TAU_HOURS);
}

// ── Response item union ──────────────────────────────────────────────
export type ForYouFeedItem =
  | { kind: "post"; post: ShapedFeedPost }
  | { kind: "token"; id: string; launch: FakeSigmaLaunch }
  | { kind: "market"; id: string; market: LivePredictionCardData }
  | { kind: "space"; id: string; space: LiveSpaceCardData };

export interface ForYouPage {
  items: ForYouFeedItem[];
  /** Page-index cursor for the next page; null = window exhausted. */
  nextCursor: number | null;
}

type PostRow = {
  id: string;
  authorId: string;
  createdAt: Date;
  promotionalLabel: boolean;
  quotedLaunchMint: string | null;
  _count?: {
    likes?: number;
    reposts?: number;
    replies?: number;
    bookmarks?: number;
  };
  // The ranking pass reads ONLY the fields above, and the rows held here
  // now carry only those (feedScoringSelect). The author / media / viewer
  // rows shapePosts needs are NOT on them — they are read separately, for
  // the surviving page only (see the shaping read in buildForYouPage).
  // The index signature is what keeps the cast sites below cheap.
  [key: string]: unknown;
};

/** The only columns the ranking pass reads: the five scalars PostRow names
 *  plus the four counts computeFeedScore weighs.
 *
 *  Deliberately NOT feedPostInclude. The candidate window is
 *  CANDIDATE_WINDOW + RECENCY_TAIL + FOLLOWED_REPOSTS_WINDOW rows and all
 *  but `limit` of them are discarded before anything is shaped, so pulling
 *  the author join, the ordered media rows and three viewer-filtered
 *  relation loads for every one of them is work thrown away.
 *
 *  Keep in sync with PostRow / rankScoreOf: anything added to the ranking
 *  must be added here, or it silently reads as undefined. */
const feedScoringSelect = {
  id: true,
  authorId: true,
  createdAt: true,
  promotionalLabel: true,
  quotedLaunchMint: true,
  _count: {
    select: { likes: true, bookmarks: true, reposts: true, replies: true },
  },
} as const;

export async function buildForYouPage({
  viewer,
  page,
  limit,
  demo,
}: {
  viewer: { id: string } | null;
  page: number;
  limit: number;
  /** The viewer's demo switch (getDemoMode(), read per request by the
   *  caller). The token, market and live-space discovery fallbacks and the
   *  fixture Q-card fallback in shapePosts all follow it. REQUIRED so a
   *  caller cannot forget it. */
  demo: boolean;
}): Promise<ForYouPage> {
  const now = Date.now();
  const since = new Date(now - FEED_SCORE_WINDOW_DAYS * 86_400_000);
  const blockedIds = viewer ? await blockedAuthorIdsFor(viewer.id) : [];

  // ── PROTECTED ACCOUNTS ARE FILTERED HERE, NOT ONLY BY ID ──
  // `viewerMaySeePostsOf` gates the by-id surfaces and its docblock scopes
  // itself to them — but this builder serves the SAME rows on the home page
  // and to anonymous callers, so before this filter a private account's post
  // reached strangers the moment it ranked. Same rule, as a query clause.
  //
  // The follow read moves OUT of the Promise.all because the filter needs it:
  // an author the viewer already follows stays visible, so the candidate
  // queries cannot start until the follow rows are in hand. One indexed
  // select on the viewer's own rows ahead of two heavier ones.
  const followingIds = viewer
    ? (
        await prisma.follow.findMany({
          where: { followerId: viewer.id },
          select: { followingId: true },
        })
      ).map((f) => f.followingId)
    : [];
  const followingSet = new Set(followingIds);
  const baseWhere = {
    parentPostId: null,
    createdAt: { gte: since },
    ...(blockedIds.length ? { authorId: { notIn: blockedIds } } : {}),
    ...visibleAuthorWhere(viewer?.id ?? null, followingIds),
  };
  const include = feedPostInclude(viewer?.id ?? null);

  const [topByScore, recencyTail] = await Promise.all([
    prisma.post.findMany({
      where: baseWhere,
      orderBy: [{ feedScore: "desc" }, { createdAt: "desc" }],
      take: CANDIDATE_WINDOW,
      select: feedScoringSelect,
    }),
    prisma.post.findMany({
      where: baseWhere,
      orderBy: { createdAt: "desc" },
      take: RECENCY_TAIL,
      select: feedScoringSelect,
    }),
  ]);

  const candidates = new Map<string, PostRow>();
  for (const p of [...topByScore, ...recencyTail]) {
    candidates.set(p.id, p as unknown as PostRow);
  }

  // BACKFILL. The ranked window is the last FEED_SCORE_WINDOW_DAYS only, so
  // on a quiet week For You read "Quiet on Sigma" while profiles and
  // bookmarks showed real posts. When the window comes up short, top the
  // candidate set up with the newest posts from BEFORE it — same filters
  // (blocks, protected accounts, top-level only). Their age decay ranks them
  // under every in-window post, newest first among themselves.
  if (candidates.size < CANDIDATE_WINDOW) {
    const { createdAt: _window, ...outsideWhere } = baseWhere;
    void _window;
    const older = await prisma.post.findMany({
      where: { ...outsideWhere, createdAt: { lt: since } },
      orderBy: { createdAt: "desc" },
      take: CANDIDATE_WINDOW - candidates.size,
      select: feedScoringSelect,
    });
    for (const p of older) {
      if (!candidates.has(p.id)) candidates.set(p.id, p as unknown as PostRow);
    }
  }

  // Reposts BY followed accounts — merged into the ranking as
  // attributed entries surfacing the ORIGINAL post.
  const followedReposts = followingIds.length
    ? await prisma.repost.findMany({
        where: {
          userId: { in: followingIds },
          createdAt: { gte: since },
          post: {
            parentPostId: null,
            ...(blockedIds.length
              ? { authorId: { notIn: blockedIds } }
              : {}),
            // Mirrors `baseWhere`. A followed account reposting a PROTECTED
            // account's post is the obvious way back around the filter above:
            // the repost passes, and without this the original rides in on it.
            ...visibleAuthorWhere(viewer?.id ?? null, followingIds),
          },
        },
        orderBy: { createdAt: "desc" },
        take: FOLLOWED_REPOSTS_WINDOW,
        include: {
          user: { select: { id: true, username: true, displayName: true } },
          post: { select: feedScoringSelect },
        },
      })
    : [];

  const candidateIds = [
    ...new Set([
      ...candidates.keys(),
      ...followedReposts.map((r) => r.postId),
    ]),
  ];

  // Follow-graph engagement boost — one indexed pass over the candidate
  // ids per signal (likes / reposts by accounts the viewer follows).
  let likedByFollowed = new Set<string>();
  let repostedByFollowed = new Set<string>();
  if (followingIds.length && candidateIds.length) {
    const [likes, reposts] = await Promise.all([
      prisma.like.findMany({
        where: { postId: { in: candidateIds }, userId: { in: followingIds } },
        select: { postId: true },
      }),
      prisma.repost.findMany({
        where: { postId: { in: candidateIds }, userId: { in: followingIds } },
        select: { postId: true },
      }),
    ]);
    likedByFollowed = new Set(likes.map((l) => l.postId));
    repostedByFollowed = new Set(reposts.map((r) => r.postId));
  }

  // Token affinity — mints the viewer has traded, resolved once per
  // request and matched only against the candidate mints (keeps the
  // TokenTrade read on its (mint, createdAt) index).
  let viewerMints = new Set<string>();
  const candidateMints = [
    ...new Set(
      [
        ...candidates.values(),
        ...followedReposts.map((r) => r.post as unknown as PostRow),
      ]
        .map((p) => p.quotedLaunchMint)
        .filter((m): m is string => !!m)
    ),
  ];
  if (viewer && candidateMints.length) {
    const u = await prisma.user.findUnique({
      where: { id: viewer.id },
      select: { embeddedWalletAddress: true, walletAddress: true },
    });
    const wallets = [u?.embeddedWalletAddress, u?.walletAddress].filter(
      (w): w is string => !!w
    );
    if (wallets.length) {
      const trades = await prisma.tokenTrade.findMany({
        where: { mint: { in: candidateMints }, traderAddress: { in: wallets } },
        select: { mint: true },
        distinct: ["mint"],
      });
      viewerMints = new Set(trades.map((t) => t.mint));
    }
  }

  const baseScoreOf = (p: PostRow) =>
    computeFeedScore({
      likes: p._count?.likes ?? 0,
      reposts: p._count?.reposts ?? 0,
      replies: p._count?.replies ?? 0,
      bookmarks: p._count?.bookmarks ?? 0,
      createdAt: p.createdAt,
      now,
    });
  const rankScoreOf = (p: PostRow) => {
    const ageHours = Math.max(0, (now - p.createdAt.getTime()) / 3_600_000);
    let score =
      baseScoreOf(p) +
      RECENCY_FLOOR * Math.exp(-ageHours / RECENCY_FLOOR_TAU_HOURS);
    if (followingSet.has(p.authorId)) {
      score *= FOLLOWED_AUTHOR_BOOST;
    } else if (likedByFollowed.has(p.id) || repostedByFollowed.has(p.id)) {
      score *= FOLLOWED_ENGAGEMENT_BOOST;
    }
    if (p.quotedLaunchMint && viewerMints.has(p.quotedLaunchMint)) {
      score *= TOKEN_AFFINITY_BOOST;
    }
    return score;
  };

  type RankedEntry = {
    post: PostRow;
    score: number;
    repostedBy: RepostedBy | null;
  };
  const entries: RankedEntry[] = [...candidates.values()].map((p) => ({
    post: p,
    score: rankScoreOf(p),
    repostedBy: null,
  }));
  for (const r of followedReposts) {
    const repostAgeHours = Math.max(
      0,
      (now - r.createdAt.getTime()) / 3_600_000
    );
    entries.push({
      post: r.post as unknown as PostRow,
      // Repost entries rank on the ORIGINAL post's score plus the
      // recency of the repost itself.
      score:
        baseScoreOf(r.post as unknown as PostRow) +
        Math.exp(-repostAgeHours / FEED_SCORE_TAU_HOURS),
      repostedBy: r.user,
    });
  }
  entries.sort((a, b) => b.score - a.score);

  // Dedupe — never the same post twice in the window (original +
  // repost, or two reposts). First by rank wins.
  const ranked: RankedEntry[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.post.id)) continue;
    seen.add(e.post.id);
    ranked.push(e);
  }

  const start = page * limit;
  const pageEntries = ranked.slice(start, start + limit);

  // ── SHAPING READ ──────────────────────────────────────────────────
  // Ranking above ran on feedScoringSelect rows, which do not carry the
  // author / media / viewer relations shapePosts requires. Re-read exactly
  // the entries that survived to this page with the full feedPostInclude.
  //
  // This cannot change the page: its composition and order were already
  // fixed by `ranked` and `pageEntries`, and the loop below walks
  // `pageEntries` and looks each id up in `shapedById`, so the order this
  // query returns rows in is never read. `pageEntries` is deduped by post
  // id, so `pageIds` holds no duplicates. Filtering by id alone is
  // sufficient — every id here already passed the same top-level and author
  // filters in the query that produced it: `baseWhere` for the scored and
  // recency candidates, the mirrored `post:` filter for repost-derived ids.
  //
  // ONE CLAUSE IS NOT SHARED, and re-imposing it here would be a bug:
  // `baseWhere`'s `createdAt: { gte: since }` window. `followedReposts`
  // applies that window to the REPOST row, not to the post it surfaces, so a
  // repost made this week of a month-old post is in `pageEntries` by design —
  // the repost is the event being ranked. This read must stay id-only.
  //
  // FAILURE DIRECTION: a post deleted between the two reads misses
  // `shapedById` and drops out of this page, where before it would have
  // rendered from the already-fetched stale row. That costs one card, not
  // money or access, and nextCursor is derived from pageEntries.length and
  // ranked.length, so pagination is identical either way.
  const pageIds = pageEntries.map((e) => e.post.id);
  const fullRows = pageIds.length
    ? await prisma.post.findMany({ where: { id: { in: pageIds } }, include })
    : [];
  const shaped = await shapePosts(fullRows, viewer, demo);
  const shapedById = new Map(shaped.map((p) => [p.id, p]));
  const organic: ForYouFeedItem[] = [];
  for (const e of pageEntries) {
    const s = shapedById.get(e.post.id);
    if (s) organic.push({ kind: "post", post: { ...s, repostedBy: e.repostedBy } });
  }

  const items = await injectDiscovery(organic, start, demo);
  const nextCursor =
    pageEntries.length === limit && start + limit < ranked.length
      ? page + 1
      : null;
  return { items, nextCursor };
}

// ── Discovery injection ──────────────────────────────────────────────
// After every DISCOVERY_EVERY-th organic item (counted globally across
// pages so the cadence survives pagination) one discovery card is
// injected, rotating token → market → live-space. Real rows only; with
// nothing real to show a slot is skipped (demo fixtures only under the
// viewer's demo switch).
async function injectDiscovery(
  organic: ForYouFeedItem[],
  startIndex: number,
  demo: boolean
): Promise<ForYouFeedItem[]> {
  const plan: { afterIndex: number; slot: number }[] = [];
  for (let i = 0; i < organic.length; i++) {
    const globalIdx = startIndex + i;
    if ((globalIdx + 1) % DISCOVERY_EVERY === 0) {
      plan.push({ afterIndex: i, slot: (globalIdx + 1) / DISCOVERY_EVERY - 1 });
    }
  }
  if (!plan.length) return organic;

  const cards = await buildDiscoveryCards(plan.map((p) => p.slot), demo);
  if (!cards.size) return organic;

  const out: ForYouFeedItem[] = [];
  let planIdx = 0;
  for (let i = 0; i < organic.length; i++) {
    out.push(organic[i]);
    while (planIdx < plan.length && plan[planIdx].afterIndex === i) {
      const card = cards.get(plan[planIdx].slot);
      if (card) out.push(card);
      planIdx++;
    }
  }
  return out;
}

async function buildDiscoveryCards(
  slots: number[],
  demo: boolean
): Promise<Map<number, ForYouFeedItem>> {
  const types = new Set(slots.map((s) => s % 3));
  const [tokens, markets, spaces] = await Promise.all([
    types.has(0) ? fetchDiscoveryTokens(demo) : Promise.resolve([]),
    types.has(1) ? fetchDiscoveryMarkets(demo) : Promise.resolve([]),
    types.has(2) ? fetchDiscoverySpaces(demo) : Promise.resolve([]),
  ]);

  const out = new Map<number, ForYouFeedItem>();
  for (const slot of slots) {
    const cycle = Math.floor(slot / 3);
    switch (slot % 3) {
      case 0: {
        const launch = tokens[cycle % tokens.length];
        if (launch) {
          out.set(slot, {
            kind: "token",
            id: `discovery-token-${launch.mint}-s${slot}`,
            launch,
          });
        }
        break;
      }
      case 1: {
        const market = markets[cycle % markets.length];
        if (market) {
          out.set(slot, {
            kind: "market",
            id: `discovery-market-${market.id}-s${slot}`,
            market,
          });
        }
        break;
      }
      default: {
        const space = spaces[cycle % spaces.length];
        if (space) {
          out.set(slot, {
            kind: "space",
            id: `discovery-space-${space.id}-s${slot}`,
            space,
          });
        }
      }
    }
  }
  return out;
}

/** Top launches by recent volume, serialized into the same shape the
 *  launch Q-cards already consume. */
async function fetchDiscoveryTokens(demo: boolean): Promise<FakeSigmaLaunch[]> {
  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: { status: { in: ["LIVE", "GRADUATED"] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
      orderBy: [
        { volume24hUsd: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 6,
    });
    if (rows.length) return rows.map(serializeForCard);
  } catch {
    /* table empty / query failed — fall through */
  }
  return demo ? FAKE_SIGMA_LAUNCHES.slice(0, 6) : [];
}

/** Top OPEN prediction markets by volume in the LivePredictionCardData
 *  shape the feed market cards consume. Light variant of
 *  getOpenPredictionMarkets — skips the bundled bet/snapshot strips
 *  (cards fall back to their procedural sparkline). */
async function fetchDiscoveryMarkets(
  demo: boolean
): Promise<LivePredictionCardData[]> {
  try {
    // THE TIMELINE IS WHERE A NEW THESIS MARKET AUTO-SHARES (founder
    // correction 2026-10-23: "new thesis markets auto-share to the timeline
    // … reuse that same card and flow"). The newest thesis markets take the
    // discovery slots first, the usual by-volume markets fill the rest; the
    // site-wide prediction feed itself still carries no thesis rows.
    const include = { outcomes: { orderBy: { order: "asc" as const } } };
    const thesisRows = await prisma.predictionMarket.findMany({
      where: { status: "OPEN", engine: "AMM", escrowAddress: null, tokenMint: { not: null } },
      orderBy: [{ createdAt: "desc" }],
      take: 3,
      include,
    });
    const rows = [
      ...thesisRows,
      ...(thesisRows.length < 3
        ? await prisma.predictionMarket.findMany({
            where: { status: "OPEN", tokenMint: null },
            orderBy: [{ volumeUsdc: "desc" }, { betCount: "desc" }],
            take: 3 - thesisRows.length,
            include,
          })
        : []),
    ];
    const tokens = await resolveThesisTokens(
      rows.map((m) => m.tokenMint).filter((m): m is string => !!m)
    );
    if (rows.length) {
      return rows.map((m) => ({
        thesis: m.tokenMint
          ? { tokenMint: m.tokenMint, ticker: tokens.get(m.tokenMint)?.ticker ?? null, sigma: tokens.get(m.tokenMint)?.sigma ?? false }
          : null,
        id: m.id,
        slug: m.slug,
        question: m.question,
        imageUrl: m.imageUrl,
        category: m.category,
        marketType: m.marketType,
        closesAt: m.closesAt.toISOString(),
        volumeUsdc: m.volumeUsdc.toString(),
        liquidityUsdc: m.liquidityUsdc ? m.liquidityUsdc.toString() : null,
        heartCount: m.heartCount,
        replyCount: m.replyCount,
        repostCount: m.repostCount,
        bookmarkCount: m.bookmarkCount,
        shareCount: m.shareCount,
        displayNumber:
          m.marketNumber != null
            ? String(m.marketNumber).padStart(4, "0")
            : null,
        // No bet path pays the admin's diamond reward yet, so it is not
        // advertised (same rule as /api/prediction-markets/open).
        diamondReward: null,
        outcomes: m.outcomes.map((o) => ({
          id: o.id,
          label: o.label,
          currentPrice: o.currentPrice.toString(),
          sportsTeamName: o.sportsTeamName,
          sportsTeamLogoUrl: o.sportsTeamLogoUrl,
          sportsTeamColorHex: o.sportsTeamColorHex,
        })),
        topTraders: [],
        recentActivity: [],
        chartSeries: [],
        engine: m.engine === "PARIMUTUEL" ? "PARIMUTUEL" : "AMM",
        currency: m.currency ?? null,
        escrowAddress: m.escrowAddress ?? null,
        poolYesRaw: m.poolYesRaw != null ? m.poolYesRaw.toString() : null,
        poolNoRaw: m.poolNoRaw != null ? m.poolNoRaw.toString() : null,
        platformFeeBps: m.platformFeeBps,
        creatorFeeBps: m.creatorFeeBps,
        winningSide: m.winningSide ?? null,
        voided: m.voided,
      }));
    }
  } catch {
    /* fall through */
  }
  return demo ? [DEMO_DISCOVERY_MARKET] : [];
}

/** Currently-LIVE spaces in the LiveSpaceCardData shape the feed's
 *  live-space cards already render. */
async function fetchDiscoverySpaces(demo: boolean): Promise<LiveSpaceCardData[]> {
  try {
    // The `sigma-live-*` bridge rows and the admin harness's
    // `test-audio-space` are LIVE rows but not real spaces, and the query
    // itself leaves them out (the same NOT clause the c/[mint] creator-live
    // pin uses). Filtering after a `take` was not enough: neither kind ever
    // sets startedAt, and Postgres sorts NULLs FIRST under DESC, so a handful
    // of them filled every fetched slot and hid each real space. `nulls:
    // "last"` keeps any other row without a start time behind the real ones.
    const found = await prisma.stream.findMany({
      where: {
        status: "LIVE",
        NOT: [
          ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
          { id: TEST_AUDIO_SPACE_ID },
        ],
      },
      orderBy: { startedAt: { sort: "desc", nulls: "last" } },
      take: 3,
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        hosts: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    });
    // Second check, cheap: the same contract in code, so a prefix added to
    // demoRoomIds can never reach this rail even if the query drifts.
    const rows = found.filter((s) => isListableStreamId(s.id));
    if (rows.length) {
      // The listener chip shows a READ, never a fixed number: the same
      // LiveKit count (12 s cache) and the same participant filter as
      // /api/streams/live, so this card agrees with the Live page and dock.
      return await Promise.all(
        rows.map(async (s) => {
          const hostIds = new Set(s.hosts.map((h) => h.userId));
          const counted = listParticipantsCached(s.roomName)
            .then(
              (participants) =>
                participants.filter(
                  (p) => !p.isCreator && p.userId && !hostIds.has(p.userId)
                ).length
            )
            .catch(() => 0);
          // The For You request must not wait on a LiveKit stall: the same
          // 1.5 s budget /api/streams/live gives a room, after which it
          // counts 0 (the cached read keeps running for the next request).
          let t: ReturnType<typeof setTimeout> | undefined;
          const listenerEstimate = await Promise.race([
            counted,
            new Promise<number>((resolve) => {
              t = setTimeout(() => resolve(0), 1500);
            }),
          ]).finally(() => clearTimeout(t));
          return {
            id: s.id,
            title: s.title,
            mode: s.mode,
            backgroundUrl: s.backgroundUrl,
            startedAt: s.startedAt?.toISOString() ?? null,
            creator: s.creator,
            hosts: s.hosts.map((h) => h.user),
            listenerEstimate,
          };
        })
      );
    }
  } catch {
    /* fall through */
  }
  // The fixture fallback follows the viewer's demo switch, not the build
  // flag: no cookie means real spaces only.
  if (!demo) return [];
  return FAKE_LIVE_SPACES.slice(0, 3).map((f) => ({
    id: f.id,
    title: f.title,
    mode: f.mode,
    backgroundUrl: f.backgroundUrl,
    startedAt: f.startedAt,
    // Same identity resolution the live endpoint and the /streams assembler
    // apply: the fixture's canonical @handles get the cohort's face, name and
    // id, so this rail agrees with the Live page and the dock module.
    creator: canonicalDemoHost(f.creator.username, {
      id: f.creator.id,
      displayName: f.creator.displayName,
      avatarUrl: f.creator.avatarUrl,
    }),
    hosts: f.hosts.map((h) =>
      canonicalDemoHost(h.username, {
        id: h.id,
        displayName: h.displayName,
        avatarUrl: h.avatarUrl,
      })
    ),
    listenerEstimate: f.listenerCount,
  }));
}

// Demo-switch-only market fixture — static timestamps so server render
// and client hydration agree (same rationale as phase2DemoQCards).
const DEMO_DISCOVERY_MARKET: LivePredictionCardData = {
  id: "demo-discovery-market-1",
  slug: "demo-btc-150k-before-2027",
  question: "Will BTC hit $150K before 2027?",
  imageUrl: null,
  category: "CRYPTO",
  displayNumber: "#1042",
  diamondReward: 250,
  heartCount: 1280,
  replyCount: 0,
  repostCount: 0,
  bookmarkCount: 0,
  shareCount: 0,
  marketType: "BINARY",
  closesAt: "2026-12-31T12:00:00.000Z",
  volumeUsdc: "284500",
  liquidityUsdc: "50000",
  outcomes: [
    { id: "yes", label: "Yes", currentPrice: "0.62" },
    { id: "no", label: "No", currentPrice: "0.38" },
  ],
  topTraders: [],
  recentActivity: [],
  chartSeries: [],
};
