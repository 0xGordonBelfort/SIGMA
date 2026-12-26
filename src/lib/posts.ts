// Single source of truth for shaping Post rows into the JSON shape that
// PostCard expects. Used by /api/posts, /api/posts/trending, /api/bookmarks,
// and any server page that renders posts directly.
import { prisma } from "@/lib/prisma";
import { thesesForPosts } from "@/lib/thesis/shape";
import type { ShapedThesis } from "@/lib/thesis/types";
import type { Prisma } from "@prisma/client";
import { getBadgesForUsers } from "@/lib/badges";
// LiveKit participant lookups share the Live page's module-level TTL cache
// (12 s, in-flight promise dedupe) instead of keeping a second copy here, and
// every lookup is raced against a time budget: shapePosts sits on the SSR path
// of /feed, /profile, /bookmarks and /posts/[id], so a LiveKit stall must cost
// a listener count, never the page. Same 1.5 s budget the For You discovery
// path uses (src/lib/feed/scoring.ts).
import { listParticipantsCached } from "@/lib/streams/liveParticipantsCache";

const LIVEKIT_BUDGET_MS = 1_500;
type LiveParticipants = Awaited<ReturnType<typeof listParticipantsCached>>;
async function listParticipantsWithinBudget(
  roomName: string
): Promise<LiveParticipants> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      listParticipantsCached(roomName).catch(() => [] as LiveParticipants),
      new Promise<LiveParticipants>((resolve) => {
        t = setTimeout(() => resolve([] as LiveParticipants), LIVEKIT_BUDGET_MS);
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { resolvePostGates } from "@/lib/creatorSubs";
import { isGatedRoom, resolveEntitledReplays } from "@/lib/streams/replayAccess";

/** Attribution for a feed entry that surfaced via someone's repost —
 *  drives the "X reposted" line above the card. */
export interface RepostedBy {
  id: string;
  username: string;
  displayName: string | null;
}

/** A shaped post as served by the feed endpoints — the base shape plus
 *  optional repost attribution (For You / Following repost entries). */
export type ShapedFeedPost = ShapedPost & {
  repostedBy?: RepostedBy | null;
};

/** The canonical `include` block every feed query must pass so the rows
 *  satisfy the shapePosts() contract (author, ordered media, viewer-
 *  filtered engagement rows, counts). */
export function feedPostInclude(viewerId: string | null | undefined) {
  return {
    author: {
      select: { id: true, username: true, displayName: true, avatarUrl: true },
    },
    media: { orderBy: { position: "asc" as const } },
    bookmarks: viewerId
      ? { where: { userId: viewerId }, take: 1 }
      : (false as const),
    likes: viewerId
      ? { where: { userId: viewerId }, take: 1 }
      : (false as const),
    reposts: viewerId
      ? { where: { userId: viewerId }, take: 1 }
      : (false as const),
    _count: {
      select: { likes: true, bookmarks: true, reposts: true, replies: true },
    },
  };
}

/** Block filter — authors hidden from `viewerId`'s feeds: anyone the
 *  viewer blocked OR who blocked the viewer. One indexed OR-select. */
export async function blockedAuthorIdsFor(viewerId: string): Promise<string[]> {
  const blocks = await prisma.block.findMany({
    where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
    select: { blockerId: true, blockedId: true },
  });
  return blocks.map((b) =>
    b.blockerId === viewerId ? b.blockedId : b.blockerId
  );
}

/**
 * Protected-account filter for FEED reads — the query-shaped twin of
 * `viewerMaySeePostsOf` below, which only covers the by-id surfaces.
 *
 * Without it the gate was decorative: /api/posts (For You + the clips tab),
 * the SSR /feed page and /api/posts/trending all serve the same rows, to
 * anonymous callers included, and none of them looked at `isPrivate`. A
 * protected account's post reached strangers the moment it ranked.
 *
 * Same rule as the helper below — public authors always, plus the viewer's
 * own posts and any author passed in `alsoVisibleAuthorIds` (the accounts the
 * viewer already follows; flipping the toggle is non-destructive, so historic
 * follows keep their access). Callers that have no follow list handy pass
 * none, which is the strict reading: protected posts stay out of that surface
 * entirely. Over-hiding costs a card; under-hiding cannot be taken back.
 *
 * Always returns a single `OR` key so it can be spread into a `where` that
 * already carries other clauses (they AND together). Do not spread it into a
 * `where` that declares its own `OR`.
 */
export function visibleAuthorWhere(
  viewerId: string | null,
  alsoVisibleAuthorIds: string[] = []
): Prisma.PostWhereInput {
  const allowed = viewerId ? [viewerId, ...alsoVisibleAuthorIds] : [];
  return {
    OR: allowed.length
      ? [{ author: { isPrivate: false } }, { authorId: { in: allowed } }]
      : [{ author: { isPrivate: false } }],
  };
}

/**
 * The where-clause for a viewer's OWN saved lists (bookmarks): the protected-
 * account rule with the viewer's follow list passed in — the same reading
 * POST /api/bookmarks applies through viewerMaySeePostsOf, so a follower's
 * saved post of a protected account does not vanish from /bookmarks — plus
 * the two-way Block filter, so an account blocked after the save stops being
 * served there.
 */
export async function savedPostsWhere(
  viewerId: string
): Promise<Prisma.PostWhereInput> {
  const [follows, blocked] = await Promise.all([
    prisma.follow.findMany({
      where: { followerId: viewerId },
      select: { followingId: true },
    }),
    blockedAuthorIdsFor(viewerId),
  ]);
  return {
    ...visibleAuthorWhere(
      viewerId,
      follows.map((f) => f.followingId)
    ),
    ...(blocked.length ? { authorId: { notIn: blocked } } : {}),
  };
}

/**
 * Protected-account read gate. `User.isPrivate` is a CONTENT toggle, not
 * merely the follow-request switch `POST /api/users/[username]/follow`
 * reads: GET /api/users/[username]/profile has hidden a private
 * account's posts from non-followers since the last audit round, and
 * this helper is that same rule for the surfaces that serve the post by
 * id. The FEEDS enforce it too, as a query filter rather than a per-post
 * check — see `visibleAuthorWhere` above; that scoping line used to be the
 * whole story, and the feeds serving the same rows unfiltered is what made
 * this gate bypassable. Readable by the author and by EXISTING followers
 * (flipping the
 * toggle is non-destructive, so historical follow rows keep their
 * access); everyone else, signed in or not, is refused.
 *
 * Takes an authorId rather than a pre-selected row on purpose: callers
 * keep their `author` select — and therefore their response shape —
 * exactly as it is, at the cost of one indexed primary-key lookup.
 *
 * FAILS CLOSED in both directions. If the isPrivate read throws we
 * cannot prove the account is public, and if the follow read throws we
 * cannot prove the viewer is a follower. Over-hiding costs a reload and
 * is visible to the reader; under-hiding publishes a protected
 * account's post to a stranger and cannot be taken back.
 */
export async function viewerMaySeePostsOf(
  authorId: string,
  viewerId: string | null
): Promise<boolean> {
  if (viewerId && viewerId === authorId) return true;

  let isPrivate: boolean;
  try {
    const author = await prisma.user.findUnique({
      where: { id: authorId },
      select: { isPrivate: true },
    });
    // A missing author row means the caller's post row is orphaned; the
    // caller's own not-found path handles it. Treat it as public here so
    // this helper never invents a 404 of its own.
    isPrivate = author?.isPrivate ?? false;
  } catch {
    isPrivate = true;
  }
  if (!isPrivate) return true;
  if (!viewerId) return false;

  try {
    const follow = await prisma.follow.findUnique({
      where: {
        followerId_followingId: { followerId: viewerId, followingId: authorId },
      },
      select: { followerId: true },
    });
    return !!follow;
  } catch {
    return false;
  }
}

/**
 * May this viewer OPEN this one post (its permalink, its JSON read, its
 * comment thread)? The protected-account rule above, plus blocks: a signed-in
 * viewer in a Block relation with the author — either direction — gets the
 * same not-found a deleted post gives (founder 2026-10-20: "If you've blocked
 * someone, seeing their post on their page defeats the block"). The author
 * always opens their own post. Signed-out viewers have no blocks.
 *
 * FAILS CLOSED like viewerMaySeePostsOf: a Block read that throws hides the
 * post (a reload fixes over-hiding; under-hiding defeats a block).
 */
export async function viewerMayOpenPost(
  authorId: string,
  viewerId: string | null
): Promise<boolean> {
  if (viewerId && viewerId === authorId) return true;
  if (!(await viewerMaySeePostsOf(authorId, viewerId))) return false;
  if (!viewerId) return true;
  try {
    const block = await prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: viewerId, blockedId: authorId },
          { blockerId: authorId, blockedId: viewerId },
        ],
      },
      select: { id: true },
    });
    return !block;
  } catch {
    return false;
  }
}

export interface ShapedPost {
  id: string;
  body: string | null;
  type: "TEXT" | "PHOTO" | "VIDEO" | "MIXED";
  createdAt: string;
  author: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges: { orgSlug: string; orgName: string; badgeUrl: string | null }[];
  };
  media: {
    id: string;
    url: string;
    thumbnailUrl: string | null;
    kind: string;
    width: number | null;
    height: number | null;
  }[];
  counts: {
    likes: number;
    comments: number;
    bookmarks: number;
    reposts: number;
  };
  /** Per-emoji breakdown of the post's reactions — drives the small
   *  Facebook-style chip row beneath the engagement bar. Sorted by
   *  count desc, capped at the 9 supported emojis. */
  reactions: { emoji: string; count: number }[];
  viewer: {
    liked: boolean;
    bookmarked: boolean;
    reposted: boolean;
    /** Which emoji the viewer reacted with, or null if they haven't.
     *  Used to highlight the matching chip + drive the like button's
     *  active state on the post. */
    reactionEmoji: string | null;
  };
  pinnedAt: string | null;
  highlightedAt: string | null;
  replyAudience: "PUBLIC" | "FOLLOWERS" | "MENTIONED";
  contentDisclosure: "NONE" | "SENSITIVE" | "AI_GENERATED" | "GRAPHIC";
  promotionalLabel: boolean;
  editedAt: string | null;
  /** Set on a reply (the parent's id). Drives the ⋮ menu's "no pinning a
   *  reply" rule; null on top-level posts. */
  parentPostId?: string | null;
  stream: {
    id: string;
    title: string;
    backgroundUrl: string | null;
    status: "SCHEDULED" | "LIVE" | "ENDED";
    recordingUrl: string | null;
    recordingEnabled: boolean;
    hosts: { id: string; username: string; displayName: string | null; avatarUrl: string | null }[];
    /** UTC ISO — null for streams without a scheduled time. */
    scheduledFor: string | null;
    /** Audience size — LIVE streams only. Excludes hosts. */
    listenerCount: number;
    /** Up to three audience profile pics for the stacked avatar group. */
    audience: { id: string; username: string; avatarUrl: string | null }[];
    /** Whether the current viewer already has a reminder set for this space. */
    viewerHasReminder: boolean;
    /** Whether at least one host currently has their camera on. Used to
        swap the static graphic for a live camera preview on the card. */
    hostCameraOn: boolean;
    /** LiveKit identity of the host whose camera feed should be subscribed
        to when rendering the live preview. Null when no host camera is on. */
    cameraHostIdentity: string | null;
    /** LiveKit room name — needed by the camera-preview component to mint
        a viewer token and subscribe to the right room. */
    roomName: string;
    /** UTC ISO, when it went live, and the most who listened at once
        (Stream.peakListenerCount): the phone's card of an ended room. */
    startedAt: string | null;
    peakListeners: number | null;
  } | null;
  /** Creator subscriptions (phase 3): the post's content audience.
   *  "SUBSCRIBERS" renders the small pill even for viewers who can
   *  read it (author / live subscribers). */
  audience: "PUBLIC" | "SUBSCRIBERS";
  /** True when THIS viewer may not read the content — body is null,
   *  media entries are stripped placeholders (kind/size only), counts
   *  stay intact. PostCard renders the locked card. */
  gated: boolean;
  /** Lock-card info for gated posts. */
  gate: { priceUsd: number | null } | null;
  quotedPost: ShapedPost | null;
  /** Token Q-card — resolved from `quotedLaunchMint` against REAL
   *  TokenLaunch rows (batched findMany → serializeForCard, the same
   *  adapter /launchpad + /dex use), so quoting a real launch renders
   *  a populated card. The viewer's demo switch additionally falls back
   *  to the FAKE_SIGMA_LAUNCHES fixtures for fixture mints. PostCard
   *  renders it as a LaunchCueCard "Q-card". */
  quotedLaunch: FakeSigmaLaunch | null;
  /** The thesis this post carries (Create Thesis): its asset, stance,
   *  entry, target and the author's live position. Null on every other
   *  post, on a post locked for this viewer, and whenever the thesis read
   *  failed (src/lib/thesis/shape.ts never throws). */
  thesis: ShapedThesis | null;
}

/**
 * Decorate a list of Post rows with counts, viewer-state booleans, badges,
 * linked streams, and (one level deep) quoted-post embeds.
 *
 * The input rows MUST be queried with these `include`s:
 *   - author (id/username/displayName/avatarUrl)
 *   - media (orderBy position)
 *   - bookmarks: viewer-only filter (or false)
 *   - likes:     viewer-only filter (or false)
 *   - reposts:   viewer-only filter (or false)
 *   - _count: { likes, bookmarks, reposts, replies }
 *
 * `demo` is the viewer's demo switch (getDemoMode(), read per request by
 * the caller). REQUIRED so a caller cannot forget it.
 */
export async function shapePosts(
  rows: any[],
  me: { id: string } | null,
  demo: boolean,
  /** theses: false skips the thesis lookup (the quoted-post recursion: an
   *  embedded quote never draws its thesis). */
  opts: { theses?: boolean } = {}
): Promise<ShapedPost[]> {
  if (rows.length === 0) return [];

  // The thesis under each post (Create Thesis): one batched read, started
  // now so it runs beside the reads below. Never throws; a failure leaves
  // every post without one.
  const thesisLookup =
    opts.theses === false
      ? Promise.resolve(new Map<string, ShapedThesis>())
      : thesesForPosts(rows.map((p) => p.id));

  // Resolve linked streams
  const streamIds = rows
    .map((p) => p.streamId)
    .filter((s: any): s is string => !!s);
  const streams = streamIds.length
    ? await prisma.stream.findMany({
        where: { id: { in: streamIds } },
        include: {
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
      })
    : [];
  const streamById = new Map(streams.map((s) => [s.id, s]));

  // Which gated rooms' replays THIS viewer is actually entitled to. Two
  // batched queries for the whole page, none at all when no linked room is
  // gated. See src/lib/streams/replayAccess.ts for what it can and cannot
  // answer — token gates are not resolvable at list scale and stay withheld.
  const entitledReplays = await resolveEntitledReplays(me?.id ?? null, streams);

  // For each LIVE stream, ask LiveKit who's currently in the room so we can
  // render the listener count + a stacked avatar group on the timeline card.
  // Calls run in parallel, are time-boxed, and tolerate failure (we just
  // show 0 listeners).
  const liveStreams = streams.filter((s) => s.status === "LIVE");
  const listenerMap = new Map<
    string,
    {
      count: number;
      audience: { id: string; username: string; avatarUrl: string | null }[];
      /** Identity of the host whose camera is live, if any. The card's
          camera-preview component subscribes to this identity. */
      cameraHostIdentity: string | null;
      /** True when at least one host has an active CAMERA track. */
      hostCameraOn: boolean;
    }
  >();
  if (liveStreams.length) {
    // Resolve audience userIds via Prisma so we get reliable usernames + avatars
    // even if room metadata is malformed.
    const results = await Promise.all(
      liveStreams.map(async (s) => {
        const participants = await listParticipantsWithinBudget(s.roomName);
        const hostUserIds = new Set(s.hosts.map((h: any) => h.userId));
        const listeners = participants.filter(
          (p) => !p.isCreator && p.userId && !hostUserIds.has(p.userId)
        );
        // Detect a host whose camera is live. Prefer the creator if they
        // have one on; otherwise fall back to any co-host with a camera
        // track. The card video preview targets exactly one identity at
        // a time so we don't multiplex tracks at the card level.
        const hostParticipants = participants.filter(
          (p) => p.userId && hostUserIds.has(p.userId)
        );
        const cameraHost =
          hostParticipants.find((p) => p.isCreator && p.hasCameraOn) ??
          hostParticipants.find((p) => p.hasCameraOn) ??
          null;
        // Sample up to 5 listener userIds so the timeline + profile
        // live cards can render the same right-to-left audience stack
        // the /streams page uses. Cap matches the spec ("at least
        // three to five listener avatars").
        const sampleUserIds = listeners
          .slice(0, 5)
          .map((p) => p.userId!)
          .filter(Boolean);
        // The audience rows are deliberately NOT read here: one user.findMany
        // per LIVE stream is an N+1 on the hottest shaping path in the app.
        // The sampled ids travel out and every stream's sample is resolved in
        // ONE query below.
        return {
          streamId: s.id,
          count: listeners.length,
          sampleUserIds,
          cameraHostIdentity: cameraHost?.identity ?? null,
          hostCameraOn: !!cameraHost,
        };
      })
    );
    // One query for every sampled listener across every LIVE stream on the
    // page (<=5 primary-key ids per stream), replacing one findMany per stream.
    // Regrouped in sample order — at least as stable as the unordered
    // per-stream findMany it replaces — and a sampled id with no User row is
    // dropped, exactly as the `in` filter dropped it before.
    const sampledIds = [...new Set(results.flatMap((r) => r.sampleUserIds))];
    const sampledUsers = sampledIds.length
      ? await prisma.user.findMany({
          where: { id: { in: sampledIds } },
          select: { id: true, username: true, avatarUrl: true },
        })
      : [];
    const sampledById = new Map(sampledUsers.map((u) => [u.id, u]));
    for (const r of results) {
      listenerMap.set(r.streamId, {
        count: r.count,
        audience: r.sampleUserIds.flatMap((id) => {
          const u = sampledById.get(id);
          return u ? [u] : [];
        }),
        cameraHostIdentity: r.cameraHostIdentity,
        hostCameraOn: r.hostCameraOn,
      });
    }
  }

  // Per-viewer reminder lookup — one query covers every embedded stream.
  // Anonymous viewers can't have reminders so we skip the round-trip.
  // Defensive against the Prisma client missing the new StreamReminder
  // model (i.e. before `prisma generate` is rerun) so feeds keep working.
  const reminderSet = new Set<string>();
  if (me && streamIds.length) {
    try {
      const reminderModel = (prisma as any).streamReminder;
      if (reminderModel?.findMany) {
        const reminders = await reminderModel.findMany({
          where: { userId: me.id, streamId: { in: streamIds } },
          select: { streamId: true },
        });
        for (const r of reminders) reminderSet.add(r.streamId);
      }
    } catch {
      /* best-effort — leave the set empty */
    }
  }

  // Resolve quoted posts (one level deep, no nested-quote embedding)
  const quotedIds = rows
    .map((p) => p.quotedPostId)
    .filter((s: any): s is string => !!s);
  // ── AN EMBED IS A REPUBLICATION, SO IT ANSWERS TO THE SAME GATE ──
  // This fetched quoted rows by id with NO author predicate, so a protected
  // account's body and media rode into every enforced surface on someone
  // else's public post: For You, the Following feed, the quoter's profile and
  // /posts/[id]. (Not /api/posts/trending — that route builds its own response
  // shape and never serializes an embed.)
  // It also handed out a bypass — GET /api/posts/[id] refuses a stranger with
  // a 404 via viewerMaySeePostsOf, but that stranger could quote the same id
  // and have the app render the content back to them.
  //
  // Deliberately the STRICT form (public authors, plus the viewer's own): the
  // shaper has no follow list in hand, and this helper's own rule is that
  // over-hiding costs a reload while under-hiding cannot be taken back. A
  // dropped row simply shapes `quotedPost` to null, which PostCard already
  // renders as a plain post with no embed. The repost twin of this hole is
  // closed in feed/scoring.ts and in the Following feed.
  const quotedRows = quotedIds.length
    ? await prisma.post.findMany({
        where: { id: { in: quotedIds }, ...visibleAuthorWhere(me?.id ?? null) },
        include: {
          author: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
          media: { orderBy: { position: "asc" } },
          _count: {
            select: {
              likes: true,
              bookmarks: true,
              reposts: true,
              replies: true,
            },
          },
        },
      })
    : [];
  // Recursively shape quoted posts (no further nesting — pass null for stream/quote)
  const shapedQuoted = await shapePosts(
    quotedRows.map((q) => ({
      ...q,
      bookmarks: [],
      likes: [],
      reposts: [],
      // Don't recurse infinitely on quote chains
      quotedPostId: null,
      streamId: null,
      // Q-cards are suppressed in embedded quote renders (PostCard's
      // `isQcard = !embedded && …`), so don't burn a tokenLaunch
      // batch resolving launches the UI will never show.
      quotedLaunchMint: null,
    })),
    me,
    demo,
    { theses: false }
  );
  const quotedById = new Map(shapedQuoted.map((q) => [q.id, q]));

  // Resolve quoted token launches (Q-cards) — BATCHED: collect every
  // quotedLaunchMint in the page, one tokenLaunch.findMany, then map
  // rows through serializeForCard (the same TokenLaunch →
  // FakeSigmaLaunch-shape adapter /launchpad + /dex use) so the feed
  // never does a per-post lookup and real launches render populated
  // cards. Mints with no TokenLaunch row shape to null (honest empty —
  // PostCard simply renders no card); with the viewer's demo switch on,
  // unresolved mints additionally fall back to the fixture catalog so
  // the seeded demo Q-cards keep rendering.
  const quotedLaunchMints = [
    ...new Set(
      rows
        .map((p) => p.quotedLaunchMint)
        .filter((m: any): m is string => !!m)
    ),
  ];
  const launchByMint = new Map<string, FakeSigmaLaunch>();
  if (quotedLaunchMints.length) {
    const launchRows = await prisma.tokenLaunch.findMany({
      where: { mint: { in: quotedLaunchMints }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
    });
    for (const row of launchRows) {
      launchByMint.set(row.mint, serializeForCard(row));
    }
    if (demo) {
      for (const mint of quotedLaunchMints) {
        if (launchByMint.has(mint)) continue; // real row always wins
        const fixture = FAKE_SIGMA_LAUNCHES.find((l) => l.mint === mint);
        if (fixture) launchByMint.set(mint, fixture);
      }
    }
  }

  // Badge lookups (authors of top-level posts only — quoted authors get badges in their own shape)
  const badgeMap = await getBadgesForUsers(rows.map((p) => p.author.id));

  // ── SUBSCRIBER-ONLY REDACTION (creator subs, phase 3) ─────────────
  // THE fetch-layer gate: every read path that flows through
  // shapePosts (For You, Following, Clips, post detail + thread,
  // profile pages, reminder refresh, quoted-post embeds via the
  // recursion above) resolves gates HERE, so a locked post's body and
  // media urls never reach a non-subscriber's client. Batched +
  // probe-gated: pre-migration the sets are empty and nothing changes.
  const { gatedIds: subOnlyIds, locked: lockedGates } = await resolvePostGates({
    viewerId: me?.id ?? null,
    posts: rows.map((p) => ({
      id: p.id,
      authorId: p.authorId ?? p.author.id,
    })),
  });

  // Per-post reaction breakdown — one groupBy across every visible
  // post in this batch so the chip row beneath each post can render
  // without N-per-post round trips. Defensive against the Prisma
  // client missing the new `emoji` column (pre-`prisma generate`).
  const postIds = rows.map((p) => p.id);
  const reactionMap = new Map<string, { emoji: string; count: number }[]>();
  if (postIds.length) {
    try {
      const grouped = (await (prisma as any).like.groupBy?.({
        by: ["postId", "emoji"],
        where: { postId: { in: postIds } },
        _count: { _all: true },
      })) as
        | { postId: string; emoji: string; _count: { _all: number } }[]
        | undefined;
      if (Array.isArray(grouped)) {
        for (const g of grouped) {
          const arr = reactionMap.get(g.postId) ?? [];
          arr.push({ emoji: g.emoji, count: g._count._all });
          reactionMap.set(g.postId, arr);
        }
        // Sort each post's chip row most-popular-first.
        for (const [k, v] of reactionMap) {
          reactionMap.set(
            k,
            [...v].sort((a, b) => b.count - a.count)
          );
        }
      }
    } catch {
      /* schema not generated yet — no chips rendered */
    }
  }

  const thesisByPost = await thesisLookup;

  return rows.map((p) => {
    const linkedStream = p.streamId ? streamById.get(p.streamId) : null;
    const gate = lockedGates.get(p.id);
    const locked = gate !== undefined;
    return {
      id: p.id,
      // Locked posts leak NOTHING content-wise: body nulled, media urls
      // stripped to sized placeholders (the card still reserves a blur
      // area), counts left intact per the spec.
      body: locked ? null : p.body,
      type: p.type,
      createdAt: p.createdAt.toISOString(),
      author: { ...p.author, badges: badgeMap.get(p.author.id) ?? [] },
      media: (p.media ?? []).map((m: any) =>
        locked
          ? {
              id: m.id,
              url: "",
              thumbnailUrl: null,
              kind: m.kind,
              width: m.width,
              height: m.height,
              durationSec: null,
              placeholder: true,
            }
          : {
              id: m.id,
              url: m.url,
              thumbnailUrl: m.thumbnailUrl,
              kind: m.kind,
              width: m.width,
              height: m.height,
              // Video length (persisted at create) — drives the Clip
              // Studio's trim window when reacting to a video post.
              durationSec: m.durationSec ?? null,
            }
      ),
      audience: subOnlyIds.has(p.id) ? ("SUBSCRIBERS" as const) : ("PUBLIC" as const),
      gated: locked,
      gate: locked ? { priceUsd: gate.priceUsdCents != null ? gate.priceUsdCents / 100 : null } : null,
      counts: {
        likes: p._count?.likes ?? 0,
        comments: p._count?.replies ?? 0,
        bookmarks: p._count?.bookmarks ?? 0,
        reposts: p._count?.reposts ?? 0,
      },
      reactions: reactionMap.get(p.id) ?? [],
      viewer: {
        liked: Array.isArray(p.likes) && p.likes.length > 0,
        bookmarked: Array.isArray(p.bookmarks) && p.bookmarks.length > 0,
        reposted: Array.isArray(p.reposts) && p.reposts.length > 0,
        reactionEmoji:
          Array.isArray(p.likes) && p.likes.length > 0
            ? (p.likes[0] as any)?.emoji ?? "❤️"
            : null,
      },
      pinnedAt: p.pinnedAt ? p.pinnedAt.toISOString() : null,
      highlightedAt: p.highlightedAt ? p.highlightedAt.toISOString() : null,
      replyAudience: p.replyAudience ?? "PUBLIC",
      contentDisclosure: p.contentDisclosure ?? "NONE",
      promotionalLabel: !!p.promotionalLabel,
      editedAt: p.editedAt ? p.editedAt.toISOString() : null,
      parentPostId: p.parentPostId ?? null,
      stream: linkedStream
        ? {
            id: linkedStream.id,
            title: linkedStream.title,
            backgroundUrl: linkedStream.backgroundUrl,
            status: linkedStream.status,
            // ── A GATED ROOM'S REPLAY IS THE SAME PAID CONTENT AS ITS STREAM ──
            // Going live auto-creates a PUBLIC timeline post for the space, so
            // this serializer reaches every feed reader — and it was handing
            // out the finished recording's unsigned CDN URL for
            // subscriber-gated, token-gated and request-access rooms. That
            // defeated the gate on /streams and on both stream APIs, and did it
            // perversely: the entitled audience lost the replay on the
            // directory while everyone else kept it here.
            //
            // ⚠️ THE FIRST VERSION OF THIS GATE WAS FLAGS-ONLY, AND THE
            // COMMENT HERE CLAIMED "an entitled viewer watches the replay from
            // the room itself". THAT SURFACE DOES NOT EXIST — no component
            // under src/components/stream renders a VOD player and
            // loadStreamRoomData never reads recordingUrl — so the gate went
            // from leaking the replay to everyone straight to withholding it
            // from everyone, the paying subscribers included, and the Σ Clip
            // button with it.
            //
            // So the entitlement is resolved for real, page-batched, above.
            // Still withheld from genuine holders of a TOKEN-gated room: that
            // one needs a wallet RPC per row, which does not belong in a feed
            // render. Stated as a gap, not papered over — see replayAccess.ts.
            recordingUrl:
              isGatedRoom(linkedStream) && !entitledReplays.has(linkedStream.id)
                ? null
                : linkedStream.recordingUrl,
            recordingEnabled: linkedStream.recordingEnabled,
            hosts: linkedStream.hosts.map((h: any) => h.user),
            scheduledFor: linkedStream.scheduledFor
              ? linkedStream.scheduledFor.toISOString()
              : null,
            listenerCount:
              listenerMap.get(linkedStream.id)?.count ?? 0,
            audience:
              listenerMap.get(linkedStream.id)?.audience ?? [],
            viewerHasReminder: reminderSet.has(linkedStream.id),
            hostCameraOn:
              listenerMap.get(linkedStream.id)?.hostCameraOn ?? false,
            cameraHostIdentity:
              listenerMap.get(linkedStream.id)?.cameraHostIdentity ?? null,
            roomName: linkedStream.roomName,
            startedAt: linkedStream.startedAt
              ? linkedStream.startedAt.toISOString()
              : null,
            peakListeners: linkedStream.peakListenerCount ?? null,
          }
        : null,
      quotedPost: p.quotedPostId ? quotedById.get(p.quotedPostId) ?? null : null,
      quotedLaunch: p.quotedLaunchMint
        ? launchByMint.get(p.quotedLaunchMint) ?? null
        : null,
      thesis: locked ? null : thesisByPost.get(p.id) ?? null,
    };
  });
}
