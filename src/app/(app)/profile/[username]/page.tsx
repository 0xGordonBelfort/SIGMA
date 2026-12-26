import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { THESIS_SUBJECT_PREFIXES } from "@/lib/thesis/types";
import { getAuthUser, getCurrentUser } from "@/lib/auth";
import { onboardedAtFromMeta } from "@/app/onboarding/onboarding-state";
import { getBadgesForUser, getBadgesForUsers } from "@/lib/badges";
import Link from "next/link";
import Image from "next/image";
import {
  blockedAuthorIdsFor,
  feedPostInclude,
  shapePosts,
  visibleAuthorWhere,
  type ShapedPost,
} from "@/lib/posts";
import { resolvePostGates } from "@/lib/creatorSubs";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { computePointsForUser } from "@/lib/points";
import { ProfileHeader } from "./ProfileHeader";
import { ProfileTabs } from "./ProfileTabs";
// VALUES come from the neutral module, never from the "use client" one:
// across that boundary a production build hands back a client reference
// instead of the string, and `.toLowerCase()` on it 500'd every profile on
// beta. See the note at the top of ./profile-tabs.
import { DEFAULT_PROFILE_TAB, type ProfileTab } from "./profile-tabs";
import { ProfileCalloutsList } from "@/components/profile/ProfileCalloutsList";
import {
  ProfileHoldings,
  type ProfileDiamondRow,
  type ProfileHoldingRow,
  type ProfileNftRow,
} from "@/components/profile/ProfileHoldings";
import { getMarketHoldings } from "@/lib/marketplace/holdings";
import {
  diamondRowsFrom,
  nftRowsFrom,
  tokenRowsFrom,
} from "@/lib/profile/holdingsRows";
import {
  ProfileLaunches,
  type ProfileLaunchRow,
} from "@/components/profile/ProfileLaunches";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { FullMainBleed } from "@/components/feed/FeedTabs";
import {
  PostCard,
  type LinkedStream,
  type PostCardData,
} from "@/components/post/PostCard";
// The viewer's demo switch (beta header toggle), read per request. Every
// fixture on this page follows it — the persona profile, the zero-fill stats,
// the Posts / Positions / Call Outs / Launches rows, the ended-space posts.
import { getDemoMode } from "@/lib/demoModeServer";
import { fixtureCalloutIds } from "@/lib/callouts/fixtureSubject";
import {
  DEMO_ROOM_ID_PREFIXES,
  TEST_AUDIO_SPACE_ID,
} from "@/lib/streams/demoRoomIds";
// DEMO_MODE-ONLY: shared placeholder data for ENDED + recorded spaces.
// See src/lib/fake-ended-spaces.ts — remove the import + the
// `mockEndedPosts` block in the render before shipping.
import { buildFakeEndedPosts } from "@/lib/fake-ended-spaces";
// Profile fixtures for the frozen database, behind the viewer's demo switch.
// Every export below returns null/[] with `demo` false, so each `??` and
// `.length` guard resolves to the real value. See src/lib/profile-demo.ts.
import {
  demoPersonaProfile,
  demoProfileCallouts,
  demoProfileCommunities,
  demoProfilePosts,
  demoProfileHoldings,
  demoProfileClosedPositions,
  demoProfileLaunches,
  demoProfilePortfolio,
  demoProfileTrading,
  demoMutualFollowers,
  demoStatsForRealUser,
} from "@/lib/profile-demo";
import { DemoPersonaProfile, personaPerson } from "@/components/profile/DemoPersonaProfile";
import { PhoneProfile } from "@/components/profile/phone/PhoneProfile";
import { phoneStart } from "@/components/profile/phone/start";
import type { ProfilePerson } from "@/components/profile/phone/types";
import { inTopHundred } from "@/components/profile/phone/worthMath";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { likelyPhone } from "@/lib/likelyPhone";
import { getRankedLeaderboard } from "@/lib/points-leaderboard";
import type { ProfileCommunity } from "@/components/profile/ProfileCommunities";
import {
  isPinTableMissing,
  readPinnedCommunities,
} from "@/lib/profile/pinnedCommunities";

// ShapedPost types stream.status as plain string (Prisma serialization);
// PostCard's LinkedStream needs the literal union. Narrow at the boundary
// — recursing into quotedPost, which carries the same shape.
function toPostCardData(p: ShapedPost): PostCardData {
  return {
    ...p,
    stream: p.stream
      ? { ...p.stream, status: p.stream.status as LinkedStream["status"] }
      : null,
    quotedPost: p.quotedPost ? toPostCardData(p.quotedPost) : null,
  };
}

/** The profile owner's pinned communities as chips, creator badges included
 *  (one batched badge read for at most two creators). A database without the
 *  pin table reads as none pinned rather than failing the profile. */
async function readProfileCommunities(
  userId: string
): Promise<ProfileCommunity[]> {
  let pins;
  try {
    pins = await readPinnedCommunities(userId);
  } catch (err) {
    if (isPinTableMissing(err)) return [];
    throw err;
  }
  const badges = await getBadgesForUsers(
    pins.flatMap((p) => (p.creatorId ? [p.creatorId] : []))
  );
  return pins.map(({ creatorId, ...c }) => ({
    ...c,
    creatorBadges: creatorId ? (badges.get(creatorId) ?? []) : [],
  }));
}

export const dynamic = "force-dynamic";

// Founder 2026-10-06: Positions · Call Outs · Posts · Holdings · Launches.
// Replies and Media are retired; Positions leads and is the default (see
// ProfileTabs for why each one is in the row).
const VALID_TABS: ProfileTab[] = [
  "positions",
  "callouts",
  "posts",
  "holdings",
  "launches",
];

const POSTS_PAGE_SIZE = 30;

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ tab?: string; before?: string }>;
}) {
  const { username: rawUsername } = await params;
  // Usernames are stored lowercase (signup + handle changes normalize),
  // so normalize the route param too — /profile/JohnDoe must resolve to
  // @johndoe instead of 404ing.
  const username = rawUsername.toLowerCase();
  const sp = await searchParams;
  // `?tab=` is `string | string[] | undefined` — a repeated param ("?tab=a&
  // tab=b") makes it an ARRAY, and .toLowerCase() on that throws the same way
  // the client-reference did. Take the first entry and fall back to the
  // default, so this line cannot crash the page whatever the URL carries.
  const rawTabParam = Array.isArray(sp?.tab) ? sp?.tab[0] : sp?.tab;
  const rawTab = (
    typeof rawTabParam === "string" ? rawTabParam : DEFAULT_PROFILE_TAB
  ).toLowerCase() as ProfileTab;
  // An unrecognised ?tab= lands on the DEFAULT, not on Posts — the two
  // were the same value before Positions took the lead and this one was
  // left behind.
  const tab: ProfileTab = VALID_TABS.includes(rawTab)
    ? rawTab
    : DEFAULT_PROFILE_TAB;
  // Posts-tab cursor: `?before=<ISO>` is the feed time of the last entry on
  // the previous page (a post's createdAt, or a repost's). An unparseable
  // value is ignored (page one) rather than throwing inside the Prisma filter.
  const rawBefore = Array.isArray(sp?.before) ? sp?.before[0] : sp?.before;
  const beforeDate =
    typeof rawBefore === "string" && rawBefore ? new Date(rawBefore) : null;
  const before =
    beforeDate && !Number.isNaN(beforeDate.getTime()) ? beforeDate : null;

  const [me, user, demo] = await Promise.all([
    getCurrentUser(),
    prisma.user.findUnique({
      where: { username },
      include: {
        // Relation counts only — the old `ownedStreams: { take: 5 }`
        // include silently capped the Streams stat at 5.
        // The Streams tile counts what the Streams page lists: bridge rows the
        // old room upserted (viewer as creator) and the audio harness row are
        // never real spaces, and that page leaves them out.
        _count: {
          select: {
            ownedStreams: {
              where: {
                NOT: [
                  ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
                  { id: TEST_AUDIO_SPACE_ID },
                ],
              },
            },
            referrals: true,
          },
        },
        // Linked X account for the header's X tile. `revokedAt` comes along
        // because a disconnected row keeps its handle — showing it would
        // claim a link the user removed.
        xAccount: { select: { handle: true, revokedAt: true } },
      },
    }),
    getDemoMode(),
  ]);
  if (!user) {
    // Demo switch only: the eight canonical personas are the cast of every
    // populated surface in the app (leaderboard, callout board, feed, clips,
    // live rail) but they have no User row — this database is frozen. Rather
    // than 404 when someone clicks @tobimakes on the leaderboard, render the
    // fixture profile. `demoPersonaProfile` returns null unless the viewer's
    // switch is on AND the handle is in the cohort, so with it off this whole
    // branch collapses back to the bare notFound() it replaced.
    const persona = demoPersonaProfile(username, demo);
    if (persona) {
      return (
        <TwoLayouts
          likelyPhone={await likelyPhone()}
          desktop={
            <DemoPersonaProfile
              identity={persona}
              tab={tab}
              viewerUserId={me?.id ?? null}
              demo={demo}
            />
          }
          phone={
            <PhoneProfile
              person={personaPerson(persona, demo)}
              isOwner={false}
              viewerUserId={me?.id ?? null}
              viewerCashUsd={me ? (demoProfilePortfolio(me.username, demo)?.cashUsd ?? null) : null}
              closed={null}
              startOn={phoneStart(rawTab)}
              demo={demo}
              topHundred
            />
          }
        />
      );
    }
    notFound();
  }

  const isOwner = me?.id === user.id;
  // Edit Profile's bio and banner locks apply only to an owner without the
  // finished-steps mark (EditProfileModal explains).
  const ownerOnboardedByFlag =
    isOwner && onboardedAtFromMeta((await getAuthUser())?.app_metadata) !== null;

  // Build the tab-specific Prisma where clause. The "posts" tab pins the
  // author's pinned post to the top — fetched in the Promise.all below and
  // dropped from the chronological list in JS to avoid duplication (the
  // list query over-fetches by one row to keep the page size identical).
  // The Posts tab's own rows, cursor-paged by `before`. ONLY on that tab:
  // shaping posts can wait on LiveKit (a go-live share post) and the rows are
  // never rendered on Positions / Call Outs / Holdings / Launches, so those
  // tabs no longer pay for a query they throw away.
  const onPostsTab = tab === "posts";
  const where = {
    authorId: user.id,
    parentPostId: null,
    ...(before ? { createdAt: { lt: before } } : {}),
  };
  const postInclude = feedPostInclude(me?.id ?? null);
  const onPhone = await likelyPhone();

  // Run the parallel queries we need for the page — every lookup that
  // only depends on `user`/`me`/`tab` (pinned post, mutual count,
  // points, post count) rides the same Promise.all instead of awaiting
  // sequentially.
  const [
    followersCount,
    followingCount,
    viewerFollow,
    postsRows,
    ownerBadges,
    mutualFollowers,
    pinnedRow,
    mutualCount,
    points,
    postCount,
    subscriberCount,
    promotedCommunities,
    topHundred,
  ] = await Promise.all([
    prisma.follow.count({ where: { followingId: user.id } }),
    prisma.follow.count({ where: { followerId: user.id } }),
    me && !isOwner
      ? prisma.follow.findUnique({
          where: {
            followerId_followingId: { followerId: me.id, followingId: user.id },
          },
        })
      : Promise.resolve(null),
    onPostsTab
      ? prisma.post.findMany({
          where,
          orderBy: { createdAt: "desc" },
          // +2 rows of headroom: one so the pinned post (rendered separately
          // on the Posts tab) can be dropped in JS without shrinking the
          // page, one to know whether an older page exists.
          take: POSTS_PAGE_SIZE + 2,
          include: postInclude,
        })
      : Promise.resolve([]),
    getBadgesForUser(user.id),
    // Mutual followers — users who follow target AND viewer also follows
    me && !isOwner
      ? prisma.user.findMany({
          where: {
            // Following the profile owner
            following: { some: { followingId: user.id } },
            // Followed by the viewer
            followers: { some: { followerId: me.id } },
          },
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
          take: 10,
        })
      : Promise.resolve([]),
    // Pinned post lookup — only on the Posts tab's FIRST page.
    onPostsTab && !before
      ? prisma.post.findFirst({
          where: {
            authorId: user.id,
            parentPostId: null,
            pinnedAt: { not: null },
          },
          orderBy: { pinnedAt: "desc" },
          include: {
            author: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
            media: { orderBy: { position: "asc" } },
            bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
            likes: me ? { where: { userId: me.id }, take: 1 } : false,
            reposts: me ? { where: { userId: me.id }, take: 1 } : false,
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
      : Promise.resolve(null),
    // Mutual followers count (separate to avoid re-fetching)
    me && !isOwner
      ? prisma.user.count({
          where: {
            following: { some: { followingId: user.id } },
            followers: { some: { followerId: me.id } },
          },
        })
      : Promise.resolve(0),
    // Engagement points — driving the small glowing green badge over Referrals.
    computePointsForUser(user.id),
    // Counts shown in the metric row reflect total non-reply posts.
    prisma.post.count({
      where: { authorId: user.id, parentPostId: null },
    }),
    // Subscribers tile — ACTIVE creator subscriptions only, so a lapsed
    // subscriber stops being counted. Rides the @@index([creatorId, status]).
    prisma.creatorSubscription.count({
      where: { creatorId: user.id, status: "ACTIVE" },
    }),
    // Pinned communities under the bio (x.com style): the owner's REAL pins
    // — written by the ＋ picker and the community room's Pin to Profile,
    // read through the picker's own membership + Robinhood-network filter
    // (src/lib/profile/pinnedCommunities.ts). Only with none pinned does the
    // demo-switch fixture stand in (real FAKE_SIGMA_LAUNCHES tokens, see
    // demoProfileCommunities); with the switch off that is [] and the strip
    // hides itself.
    readProfileCommunities(user.id).then((real) =>
      real.length > 0 ? real : demoProfileCommunities(username, demo)
    ),
    // The phone's "Top 100": the board /leaderboard shows, from the read this
    // page's layout makes anyway.
    onPhone
      ? getRankedLeaderboard().then(
          (board) => inTopHundred(board, user.id),
          () => false
        )
      : false,
    // The hearts counter that used to close this list — one like-row count
    // per profile render — is GONE with the display it fed (founder
    // 2026-10-06). Nothing else on this page reads a lifetime reaction
    // total, so the query goes with it rather than being computed and
    // thrown away.
  ]);

  // Blocks hide a profile's posts in BOTH directions, exactly as every by-id
  // surface does (viewerMayOpenPost in @/lib/posts — founder 2026-10-20: "If
  // you've blocked someone, seeing their post on their page defeats the
  // block"). One indexed read, only for a signed-in non-owner. FAILS CLOSED:
  // a Block read that throws hides the posts, the same rule as that helper.
  const blockRow =
    me && !isOwner
      ? await prisma.block
          .findFirst({
            where: {
              OR: [
                { blockerId: me.id, blockedId: user.id },
                { blockerId: user.id, blockedId: me.id },
              ],
            },
            select: { blockerId: true },
          })
          .catch(() => ({ blockerId: "" }))
      : null;
  const blockedEitherWay = !!blockRow;
  const viewerBlockedOwner = !!me && blockRow?.blockerId === me.id;

  // Round 37 (item 3): the Call Outs tab reads the user's REAL callout
  // record (the Callout model the 📣 flow writes), newest first. With the
  // viewer's demo switch off, calls on FIXTURE subjects
  // (src/lib/callouts/fixtureSubject.ts — the rows GET /api/callouts and the
  // callout board drop) stay out: that token or market does not exist for
  // this viewer, and its multiple came off the seeded curve. With it on, the
  // read is unchanged.
  const calloutRows =
    tab === "callouts"
      ? await (demo ? Promise.resolve<string[]>([]) : fixtureCalloutIds()).then(
          (fixtureIds) =>
            prisma.callout.findMany({
              where: {
                userId: user.id,
                ...(fixtureIds.length > 0 ? { id: { notIn: fixtureIds } } : {}),
                // Theses from Create Thesis are posts (the Posts tab draws
                // them), stored under a class prefix ("perp:BTC"). Only
                // those prefixes are left out: a call on an external token
                // is keyed "chain:address" and stays listed.
                NOT: { OR: THESIS_SUBJECT_PREFIXES.map((p) => ({ subjectId: { startsWith: p } })) },
              },
              orderBy: { createdAt: "desc" },
              take: 30,
              // Explicit: the tab reads these columns only, so it never
              // depends on the thesis columns (prisma/sql/2026-12-07-thesis-posts.sql).
              select: {
                id: true,
                subjectId: true,
                subjectName: true,
                subjectKind: true,
                calledAtMarketCapUsd: true,
                lastMultipleAwarded: true,
                status: true,
                createdAt: true,
              },
            })
        )
      : [];

  // Privacy gate — `isPrivate` is a CONTENT toggle, not merely the
  // follow-request switch the follow API reads. GET
  // /api/users/[username]/profile already hides a private account's
  // posts from non-followers (that route's own comment says so and its
  // code does it); this page is the SAME content on a bigger surface —
  // 30 posts plus the pinned one plus the Replies and Media tabs — so
  // leaving it open made the mini-profile gate decorative. Header and
  // counts stay visible on purpose: that is the protected-account
  // convention the mini-profile route chose, and this gate covers the
  // post-backed tabs only for the same reason.
  //
  // `viewerFollow` is the row already fetched in the Promise.all above
  // (followerId = me, followingId = this profile), so this costs no
  // extra query. Same rule as viewerMaySeePostsOf() in @/lib/posts,
  // resolved from data we are already holding.
  const canSeePosts =
    (!user.isPrivate || isOwner || !!viewerFollow) && !blockedEitherWay;
  const postsClosedWords = viewerBlockedOwner
    ? `You blocked @${user.username}. Unblock them in Settings to see their posts.`
    : blockedEitherWay
      ? `You can't see @${user.username}'s posts.`
      : `This account is private. Only people already following @${user.username} can see their posts.`;
  const visibleRows: typeof postsRows = canSeePosts ? postsRows : [];
  const visiblePinnedRow = canSeePosts ? pinnedRow : null;

  // Reposts BY this account surface on its own timeline as attributed
  // entries ("@handle reposted"), merged by the repost's time — the X
  // convention the repost route promises ("sharing it … on your timeline").
  // The ORIGINAL post answers to the viewer's gates: protected authors (the
  // strict form — public authors plus the viewer's own) and blocks either way.
  const repostRows =
    onPostsTab && canSeePosts
      ? await (me ? blockedAuthorIdsFor(me.id) : Promise.resolve<string[]>([]))
          .then((blockedIds) =>
            prisma.repost.findMany({
              where: {
                userId: user.id,
                ...(before ? { createdAt: { lt: before } } : {}),
                post: {
                  parentPostId: null,
                  ...visibleAuthorWhere(me?.id ?? null),
                  // A repost of the owner's OWN post is left out: that post
                  // already has its own-post entry, and with the cursor
                  // paging by entry time the two entries could land on
                  // different pages and show the post twice.
                  authorId: { notIn: [user.id, ...blockedIds] },
                },
              },
              orderBy: { createdAt: "desc" },
              take: POSTS_PAGE_SIZE + 1,
              include: { post: { include: postInclude } },
            })
          )
          .catch(() => [])
      : [];

  // One merged, newest-first timeline: the account's own posts (by
  // createdAt) and its reposts (by the repost's createdAt). A post appears
  // once — via its newest entry — and the pinned post is dropped (it renders
  // separately at the top of page one).
  type TimelineEntry = {
    at: Date;
    row: (typeof postsRows)[number];
    reposted: boolean;
  };
  const merged: TimelineEntry[] = [
    ...visibleRows.map((row) => ({ at: row.createdAt, row, reposted: false })),
    ...repostRows.map((r) => ({ at: r.createdAt, row: r.post, reposted: true })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const seenPostIds = new Set<string>(visiblePinnedRow ? [visiblePinnedRow.id] : []);
  const timeline = merged.filter((e) =>
    seenPostIds.has(e.row.id) ? false : (seenPostIds.add(e.row.id), true)
  );
  const pageEntries = timeline.slice(0, POSTS_PAGE_SIZE);
  // An older page exists when either source returned more than one page's
  // worth; its cursor is the feed time of the last entry served here.
  const hasOlderPosts =
    timeline.length > POSTS_PAGE_SIZE ||
    visibleRows.length > POSTS_PAGE_SIZE + 1 ||
    repostRows.length > POSTS_PAGE_SIZE;
  const olderPostsCursor =
    hasOlderPosts && pageEntries.length > 0
      ? pageEntries[pageEntries.length - 1].at.toISOString()
      : null;

  // One shapePosts pass covers the pinned post + the timeline, so the
  // batched stream/badge/reaction lookups inside run once, not twice.
  const shapedAll = await shapePosts(
    visiblePinnedRow
      ? [visiblePinnedRow, ...pageEntries.map((e) => e.row)]
      : pageEntries.map((e) => e.row),
    me,
    demo
  );
  const shapedPinned = visiblePinnedRow ? shapedAll[0] ?? null : null;
  const shapedTimeline = visiblePinnedRow ? shapedAll.slice(1) : shapedAll;
  const repostedBy = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
  };
  const posts = shapedTimeline.map((p, i) =>
    pageEntries[i]?.reposted ? { ...p, repostedBy } : p
  );

  // Highlights — the posts the owner starred with "Add to highlights" in the
  // ⋮ menu (Post.highlightedAt; schema: "non-null = appears in Highlights").
  // A strip at the top of the Posts tab's first page, newest highlight first.
  const highlightRows =
    onPostsTab && canSeePosts && !before
      ? await prisma.post
          .findMany({
            where: {
              authorId: user.id,
              parentPostId: null,
              highlightedAt: { not: null },
            },
            orderBy: { highlightedAt: "desc" },
            take: 8,
            select: {
              id: true,
              authorId: true,
              body: true,
              createdAt: true,
              contentDisclosure: true,
              media: {
                orderBy: { position: "asc" },
                take: 1,
                select: { url: true, thumbnailUrl: true, kind: true },
              },
            },
          })
          .catch(() => [])
      : [];
  // These rows are shaped OUTSIDE shapePosts, so they take the same two
  // gates PostCard's data does, or the strip would undo them:
  //  - SUBSCRIBERS audience: a viewer who may not read the post gets no body
  //    and no media, only a "Subscribers only" tile. If gate resolution
  //    throws, every highlight is treated as locked (fail closed).
  //  - SENSITIVE / GRAPHIC disclosure: PostCard never mounts that media until
  //    the reader taps Show, so the tile carries no thumbnail, only a label.
  const highlightLocked: Set<string> = await resolvePostGates({
    viewerId: me?.id ?? null,
    posts: highlightRows.map((h) => ({ id: h.id, authorId: h.authorId })),
  })
    .then(({ locked }) => new Set(locked.keys()))
    .catch(() => new Set(highlightRows.map((h) => h.id)));
  const highlights = highlightRows.map((h) => {
    const isLocked = highlightLocked.has(h.id);
    const covered =
      h.contentDisclosure === "SENSITIVE" || h.contentDisclosure === "GRAPHIC";
    const m = isLocked ? undefined : h.media[0];
    const thumb =
      !m || covered ? null : m.kind === "video" ? m.thumbnailUrl : m.url;
    const label = isLocked
      ? "Subscribers only"
      : h.body?.trim() ||
        (m ? (m.kind === "video" ? "Video" : "Photo") : "Post");
    return {
      id: h.id,
      thumb,
      label,
      coverLabel: isLocked
        ? null
        : h.contentDisclosure === "GRAPHIC"
          ? "Graphic content"
          : h.contentDisclosure === "SENSITIVE"
            ? "Sensitive content"
            : null,
      muted: isLocked,
    };
  });

  /* ── Demo-switch fixture overlay for an EMPTY real account ────────────
   *
   * This database has two User rows and neither has a single Post, Follow,
   * Callout or CreatorSubscription, so a real profile renders a bare header
   * over "No posts yet." with all five stat tiles reading 0.
   *
   * Every line below is (a) null/[] with the viewer's switch off — the
   * helpers return nothing — and (b) applied ONLY where the real column is 0
   * or the real list is empty. A real follower, a real post or a real callout
   * therefore always wins, and with the switch off these are all no-ops:
   * `demoStats` is null, `?? real` keeps the real value, and every
   * `demo*.length === 0` guard leaves the real (empty) list untouched.
   */
  const demoStats = demoStatsForRealUser(user.username, demo);
  const zeroFill = (real: number, fixture: number | undefined) =>
    real > 0 || fixture == null ? real : fixture;

  const shownFollowers = zeroFill(followersCount, demoStats?.followersCount);
  const shownFollowing = zeroFill(followingCount, demoStats?.followingCount);
  const shownPostCount = zeroFill(postCount, demoStats?.postCount);
  const shownSubscribers = zeroFill(subscriberCount, demoStats?.subscriberCount);
  // `demoStats` is null with the viewer's switch off, like the Streams page's
  // fallback list, so the tile never reads a count over "No streams yet".
  const shownStreams = zeroFill(user._count.ownedStreams, demoStats?.streamCount);
  const shownReferrals = zeroFill(user._count.referrals, demoStats?.referralCount);
  const shownPoints = zeroFill(points, demoStats?.points);

  // "Followed by …" needs a viewer AND a non-owner view, same as the real
  // mutual query above.
  const demoMutuals =
    me && !isOwner && mutualCount === 0
      ? demoMutualFollowers(user.username, demo)
      : null;
  // demoMutualFollowers returns a SHAPE ({ [], 0 }) rather than null with the
  // switch off, and an object is truthy — so test the rows, not the object.
  const hasDemoMutuals = !!demoMutuals && demoMutuals.mutualFollowers.length > 0;

  // Callouts: the user's REAL Callout rows win; the fixture record only
  // fills a genuinely empty tab.
  const demoCallouts =
    tab === "callouts" && calloutRows.length === 0
      ? demoProfileCallouts(user.username, demo)
      : [];

  // Positions has no real feed yet. [] with the viewer's switch off → pass
  // undefined, which ProfileHoldings reads as "no positions feed" and says so
  // (never a sample list, never a zero). POSITIONS ONLY — see realHoldings
  // below.
  const demoHoldings = demoProfileHoldings(user.username, demo);
  const holdingRows = demoHoldings.length > 0 ? demoHoldings : undefined;

  /* ── THE HOLDINGS TAB'S REAL BOOK ──────────────────────────────────────
     Founder 2026-10-09: a profile's Holdings tab is the PUBLIC holdings
     surface — token, NFT and diamond positions, visible to anyone, because
     everything on-chain is public. It is what lets the Portfolio page stay
     personal. Served by the same loader as the marketplace's σ drawer, so the
     two cannot describe one account differently.

     ⚠️ ONLY ON THAT TAB. getMarketHoldings fans out to Solana RPC (SPL token
     accounts per wallet) and DAS, so computing it for a profile nobody asked
     to see holdings for would put chain latency on every Positions, Posts and
     Launches render. `tab` is already resolved above.

     ⚠️ UNCACHED HERE, unlike GET /api/marketplace/holdings/[handle], which
     wraps the same loader in a 30s bounded cache with inflight coalescing.
     A server component cannot call its own route, and lifting that cache into
     the loader is the right fix — reported rather than done, because it
     changes a module the marketplace also reads.

     A failure degrades to an honest "couldn't read" state (`readFailed`)
     rather than blanking the tab or throwing the page. */
  let realTokenRows: ProfileHoldingRow[] | undefined;
  let realNftRows: ProfileNftRow[] | undefined;
  let realDiamondRows: ProfileDiamondRow[] | undefined;
  /** The read failed, as distinct from the account holding nothing. Passed
   *  through so the tab can say so instead of falling back to the sample list
   *  (five invented positions on a stranger's profile) or asserting a zero. */
  let holdingsReadFailed = false;
  // Positions reads the same real book (its open token rows): the default
  // tab used to have no real source at all and could only say "no positions
  // feed yet" while the account's real holdings sat one tab over.
  if (tab === "holdings" || tab === "positions") {
    const book = await getMarketHoldings(user.username, { nftsFirst: false, demo }).catch(
      () => null
    );
    if (book) {
      realTokenRows = tokenRowsFrom(book.tokens);
      realNftRows = nftRowsFrom(book.nfts);
      realDiamondRows = diamondRowsFrom(book.diamonds);
    } else {
      // Empty arrays rather than `undefined`: undefined is the component's
      // "no feed" signal, and a DB/RPC failure is not that either.
      holdingsReadFailed = true;
      realTokenRows = [];
      realNftRows = [];
      realDiamondRows = [];
    }
  }

  // The header's portfolio box and its two trading figures. No wallet-read or
  // trade-history layer exists yet, so both are null with the switch off and
  // the header renders neither — never a $0.00 book or a "0 trades" account.
  const portfolio = demoProfilePortfolio(user.username, demo);
  const trading = demoProfileTrading(user.username, demo);
  // The archive's closed half, and the launchpad rows this account created.
  // Both are [] with the switch off: the Closed section then explains that no
  // trade-history layer records a close yet (see `closedUnavailable`), and
  // Launches reads its empty line.
  const closedPositions = demoProfileClosedPositions(user.username, demo);
  // Launches: the TokenLaunch rows this account created (createdById —
  // "Lets /profile show launches by @creator"), Robinhood rows on the active
  // network only, FAILED launches left out. Mapped through serializeForCard,
  // the adapter /launchpad and /dex use. The fixture list stands in only when
  // the real read is empty and the viewer's demo switch is on.
  const realLaunches: ProfileLaunchRow[] =
    tab === "launches"
      ? await prisma.tokenLaunch
          .findMany({
            where: {
              createdById: user.id,
              status: { not: "FAILED" },
              OR: [...ROBINHOOD_NETWORK_FILTER.OR],
            },
            orderBy: { createdAt: "desc" },
            take: 50,
          })
          .then((rows) =>
            rows.map((row) => {
              const c = serializeForCard(row);
              return {
                mint: c.mint,
                ticker: c.ticker,
                name: c.name,
                emoji: c.emoji,
                phase: c.phase,
                priceUsd: c.priceUsd,
                marketCapUsd: c.marketCapUsd,
                change24h: c.change24h,
                holders: c.holders,
                href: `/trade-view-v2/${encodeURIComponent(c.mint)}`,
              };
            })
          )
          .catch(() => [])
      : [];
  const launches =
    realLaunches.length > 0
      ? realLaunches
      : demoProfileLaunches(user.username, demo);

  // Posts / Replies / Media: authored BY this account so the cards read as
  // their own timeline, not a stranger's. Only when the real query came back
  // empty for that tab.
  const demoPosts =
    canSeePosts &&
    posts.length === 0 &&
    !shapedPinned &&
    !before &&
    tab === "posts"
      ? demoProfilePosts(
          {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            avatarUrl: user.avatarUrl,
            badges: ownerBadges,
          },
          "posts",
          demo
        )
      : [];

  // The person, once, for both layouts.
  const person: ProfilePerson = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    bio: user.bio,
    websiteUrl: user.websiteUrl,
    avatarUrl: user.avatarUrl,
    bannerUrl: user.bannerUrl,
    walletAddress: user.walletAddress,
    bitcoinAddress: user.bitcoinAddress,
    ethereumAddress: user.ethereumAddress,
    dogecoinAddress: user.dogecoinAddress,
    createdAt: user.createdAt.toISOString(),
    // Every `shown*` below is the REAL column unless it is 0 AND
    // the viewer's demo switch is on — see the zeroFill block above.
    // Switch off ⇒ each one is the real value.
    referralCount: shownReferrals,
    streamCount: shownStreams,
    postCount: shownPostCount,
    subscriberCount: shownSubscribers,
    badges: ownerBadges,
    followersCount: shownFollowers,
    followingCount: shownFollowing,
    viewerFollows: !!viewerFollow,
    notifyOn: viewerFollow?.notifyOn ?? "NONE",
    mutualFollowers: hasDemoMutuals
      ? demoMutuals!.mutualFollowers
      : mutualFollowers,
    mutualCount: hasDemoMutuals ? demoMutuals!.mutualCount : mutualCount,
    points: shownPoints,
    communities: promotedCommunities,
    xHandle:
      user.xAccount && !user.xAccount.revokedAt ? user.xAccount.handle : null,
    portfolio,
    trading,
  };

  const desktop = (
    // Round 33 (item 1): FIXED PANES — this root joins AppShell's
    // desktop height chain; the carousel below pins directly under the
    // fixed shell bar and everything after it (banner, identity, tabs,
    // posts) scrolls in its own internal region. Mobile keeps the
    // flowing page (all lg:-scoped).
    <div className="-mx-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      {/* Round 32 (items 3-4, amended): the Trending ⇄ Dex Boost carousel
          LEADS the page — directly under the fixed shell header, exactly
          like For You — wrapped in FullMainBleed so it runs flush to the
          main column's edges. Round 33: hoisted out of ProfileHeader's
          railSlot so it stays PINNED while the header scrolls. */}
      <div className="lg:shrink-0">
        <FullMainBleed>
          <PageRailAlternator />
        </FullMainBleed>
      </div>

      <div
        data-testid="profile-scroll-region"
        className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto no-scrollbar"
        style={{ scrollbarWidth: "none" }}
      >
      <ProfileHeader
        ownerOnboardedByFlag={ownerOnboardedByFlag}
        user={person}
        isOwner={isOwner}
      />

      <div
        id="posts"
        // `overflow-x-hidden` clips any descendant that tries to grow
        // past the column on narrow mobile viewports (e.g. embedded
        // LiveSpaceCardOverlay's `aspect-[16/9] + min-h-[240px]`
        // combo computing an intrinsic width from its height in some
        // browsers). The header above adds back its own padding, so
        // it doesn't need this guard.
        className="border-t border-ink-600 mt-4 scroll-mt-16 overflow-x-hidden"
      >
        <ProfileTabs username={user.username} active={tab} />
        {/* Round 37 (item 3): non-post tab bodies — the user's REAL
            callout record, and the (demo-labeled, portfolio-parity)
            holdings list. */}
        {tab === "callouts" && (
          <ProfileCalloutsList
            rows={
              // Real rows win outright. `demoCallouts` is [] unless the real
              // record came back empty AND the viewer's switch is on, so with
              // it off this is exactly `calloutRows.map(...)` — including the
              // empty case, which still renders the honest empty state.
              calloutRows.length > 0
                ? calloutRows.map((c) => ({
                    id: c.id,
                    subjectName: c.subjectName ?? c.subjectId.slice(0, 10),
                    subjectKind: c.subjectKind as "TOKEN" | "MARKET",
                    calledAtMarketCapUsd: c.calledAtMarketCapUsd,
                    lastMultipleAwarded: c.lastMultipleAwarded,
                    status: c.status,
                    createdAt: c.createdAt.toISOString(),
                    // Deep link to the called subject — subjectId is the
                    // mint for tokens, the market id for markets (the
                    // ?market= param is the market page's deep-link IN).
                    href:
                      c.subjectKind === "TOKEN"
                        ? `/trade-view-v2/${encodeURIComponent(c.subjectId)}`
                        : `/prediction-markets?market=${encodeURIComponent(c.subjectId)}`,
                  }))
                : demoCallouts
            }
          />
        )}
        {/* Positions — the live book, open rows only. Canonical tokens (the
            same rows the cue cards price) with the viewer's demo switch on;
            `undefined` with it off, which ProfileHoldings renders as "no
            positions feed yet" (there is no live positions read). */}
        {tab === "positions" && (
          <ProfileHoldings
            rows={
              // The account's REAL open token rows win. The fixture list
              // only fills a genuinely empty book with the viewer's demo
              // switch on (holdingRows is undefined with it off).
              realTokenRows && realTokenRows.length > 0
                ? realTokenRows
                : (holdingRows ?? realTokenRows)
            }
            readFailed={holdingsReadFailed}
          />
        )}
        {/* Holdings — THE PUBLIC HOLDINGS SURFACE. Real token, NFT and
            diamond positions from getMarketHoldings, plus the trade archive
            underneath. Passing `closedRows` at all is what puts the body in
            archive mode, which is also what gates the NFT and diamond
            sections to this tab and keeps Positions a pure trading view.
            On this tab `realTokenRows` is ALWAYS an array — real rows, or []
            with `readFailed` set — so the `?? holdingRows` fallback can never
            fire here. The fallback remains only because `tab` could change. */}
        {tab === "holdings" && (
          <ProfileHoldings
            rows={realTokenRows ?? holdingRows}
            closedRows={closedPositions}
            nfts={realNftRows}
            diamonds={realDiamondRows}
            /* The archive is empty because nothing RECORDS a closed position
               yet, not because this account never closed one. With the
               viewer's demo switch off there is no trade-history layer at all,
               so the empty state says so instead of asserting a trading fact. */
            closedUnavailable={!demo && closedPositions.length === 0}
            readFailed={holdingsReadFailed}
          />
        )}
        {/* Launches — attributed by creator, so most profiles show the
            empty line rather than someone else's token. */}
        {tab === "launches" && (
          <ProfileLaunches rows={launches} username={user.username} />
        )}
        {/* Highlights — the owner's starred posts, first page only. */}
        {tab === "posts" && highlights.length > 0 && (
          <section
            aria-label="Highlights"
            className="border-b border-ink-600 px-4 py-3"
          >
            <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-400">
              Highlights
            </h2>
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {highlights.map((h) => (
                <Link
                  key={h.id}
                  href={`/posts/${h.id}`}
                  className="group w-40 shrink-0 overflow-hidden rounded-xl border border-ink-700/70 bg-ink-950 transition hover:-translate-y-px hover:border-green-500/40 hover:bg-ink-800"
                >
                  {h.coverLabel ? (
                    <div className="flex aspect-video w-full items-center justify-center bg-ink-800 px-2 text-center text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                      {h.coverLabel}
                    </div>
                  ) : h.thumb ? (
                    <div className="relative aspect-video w-full bg-ink-800">
                      <Image
                        src={h.thumb}
                        alt=""
                        fill
                        sizes="160px"
                        className="object-cover"
                      />
                    </div>
                  ) : null}
                  <p
                    className={`line-clamp-3 px-2.5 py-2 text-[12px] ${h.muted ? "italic text-ink-400" : "text-ink-100"}`}
                  >
                    {h.label}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}
        {/* Pinned post — only on the Posts tab, only when one exists. */}
        {tab === "posts" && shapedPinned && (
          <PostCard
            key={`pinned-${shapedPinned.id}`}
            post={toPostCardData(shapedPinned)}
            viewerUserId={me?.id}
            pinnedHeader
          />
        )}
        {(() => {
          // DEMO_MODE-ONLY: prepend mock ENDED + recorded space posts
          // on the profile's main "posts" tab so design review can
          // exercise the green "Clip" button on ended cards.
          // Removed in production once real recordings populate
          // the DB. See src/lib/fake-ended-spaces.ts.
          // Gated on the VIEWER's switch (`demo`), not the build flag: each
          // of these posts is nothing but a `__fake_ended_*` space embed,
          // which PostCard drops with the switch off — so the build-flag
          // gate left three blank post shells atop every real profile.
          const mockEndedPosts =
            canSeePosts && tab === "posts" && demo
              ? buildFakeEndedPosts({
                  id: user.id,
                  username: user.username,
                  displayName: user.displayName,
                  avatarUrl: user.avatarUrl,
                })
              : [];
          // Every other tab renders its own body above — the post list
          // serves the Posts tab alone.
          if (tab !== "posts") return null;
          // Demo switch only: `demoPosts` is [] unless the real query for THIS
          // tab came back completely empty and the switch is on (see the
          // overlay block above), so a single real post suppresses all of
          // it. Fixture posts are days old and the ended-space cards are
          // months old, so this order stays newest-first.
          const renderable = [
            ...demoPosts,
            ...mockEndedPosts,
            ...posts.map(toPostCardData),
          ];
          if (renderable.length === 0 && !shapedPinned) {
            return (
              <div className="px-6 py-16 text-center text-ink-400">
                {!canSeePosts ? (
                  postsClosedWords
                ) : before ? (
                  "No older posts."
                ) : (
"No posts yet."
                )}
              </div>
            );
          }
          return (
            <>
              {renderable.map((p) => (
                <PostCard
                  key={`${"repostedBy" in p && p.repostedBy ? "rp-" : ""}${p.id}`}
                  post={p}
                  viewerUserId={me?.id}
                />
              ))}
              {olderPostsCursor && (
                <div className="px-6 py-6 text-center">
                  <Link
                    href={`/profile/${encodeURIComponent(user.username)}?tab=posts&before=${encodeURIComponent(olderPostsCursor)}#posts`}
                    className="inline-flex items-center rounded-full border border-ink-600 px-4 py-1.5 text-[13px] font-semibold text-white transition hover:bg-ink-800"
                  >
                    Older posts
                  </Link>
                </div>
              )}
            </>
          );
        })()}
      </div>
      </div>
    </div>
  );

  return (
    <TwoLayouts
      likelyPhone={onPhone}
      desktop={desktop}
      phone={
        <PhoneProfile
          person={person}
          isOwner={isOwner}
          viewerUserId={me?.id ?? null}
          viewerCashUsd={me && !isOwner ? (demoProfilePortfolio(me.username, demo)?.cashUsd ?? null) : null}
          closed={canSeePosts ? null : postsClosedWords}
          startOn={phoneStart(rawTab)}
          demo={demo}
          topHundred={topHundred}
          onboardedByFlag={ownerOnboardedByFlag}
        />
      }
    />
  );
}
