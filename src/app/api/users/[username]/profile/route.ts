// User profile lookup — returns the fields the live-room
// UserProfileSheet needs to render a real mini-profile preview
// (banner, avatar, name, bio, follower/following counts, plus
// post / stream / referral counts and the engagement points
// number that drives the glowing green pill on the sheet). The
// full /profile/[username] page is still the source of truth for
// the heavier surface (timeline, pinned posts, etc.); this
// endpoint is just the slice the bottom sheet renders on tap.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { computePointsForUser } from "@/lib/points";
import { getCurrentUser } from "@/lib/auth";
import { resolvePostGates } from "@/lib/creatorSubs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  const user = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bannerUrl: true,
      bio: true,
      isPrivate: true,
      _count: {
        select: {
          followers: true,
          following: true,
          referrals: true,
          ownedStreams: true,
        },
      },
    },
  });
  if (!user) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  // Posts count — non-reply only, mirroring the metric shown on
  // the full profile page (replies are filtered out of the headline
  // count there too).
  const postCount = await prisma.post.count({
    where: { authorId: user.id, parentPostId: null },
  });

  // Engagement points — same source the full profile uses for the
  // glowing green badge. Failures fall through to 0 so the sheet
  // still renders rather than 500ing on a broken points pipeline.
  let points = 0;
  try {
    points = await computePointsForUser(user.id);
  } catch {
    points = 0;
  }

  const viewer = await getCurrentUser();

  // Privacy gate — `isPrivate` is a CONTENT toggle, not merely the
  // follow-request switch the follow API reads. Only the owner and
  // existing followers get the post preview; everyone else gets an
  // empty list plus the flag so the sheet can render a locked state.
  // Header + counts stay visible on purpose (the protected-account
  // convention) — that is the reason this gate covers `posts` only,
  // not the whole payload.
  const canSeePosts =
    !user.isPrivate ||
    viewer?.id === user.id ||
    (!!viewer &&
      !!(await prisma.follow.findUnique({
        where: {
          followerId_followingId: {
            followerId: viewer.id,
            followingId: user.id,
          },
        },
        select: { followerId: true },
      })));

  // Recent posts — top-of-timeline preview the bottom sheet renders
  // as scrollable content below the stat row. Limited to 20 so the
  // payload stays small; the full profile page is still the source
  // of truth for the complete timeline. Replies are excluded so the
  // preview matches the headline post count above.
  const posts: {
    id: string;
    body: string | null;
    createdAt: Date;
    _count: { likes: number; replies: number; reposts: number };
  }[] = canSeePosts
    ? await prisma.post.findMany({
        where: { authorId: user.id, parentPostId: null },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          body: true,
          createdAt: true,
          _count: { select: { likes: true, replies: true, reposts: true } },
        },
      })
    : [];

  // Subscriber-only redaction — the mini-profile preview must not leak
  // locked bodies either (bespoke serializer, same fetch-layer rule).
  const { locked } = await resolvePostGates({
    viewerId: viewer?.id ?? null,
    posts: posts.map((p) => ({ id: p.id, authorId: user.id })),
  });

  return NextResponse.json({
    profile: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      bannerUrl: user.bannerUrl,
      bio: user.bio,
      isPrivate: user.isPrivate,
      postsHidden: !canSeePosts,
      followersCount: user._count.followers,
      followingCount: user._count.following,
      referralCount: user._count.referrals,
      streamCount: user._count.ownedStreams,
      postCount,
      points,
      posts: posts.map((p) => ({
        id: p.id,
        body: locked.has(p.id) ? null : p.body,
        gated: locked.has(p.id),
        createdAtIso: p.createdAt.toISOString(),
        likeCount: p._count.likes,
        replyCount: p._count.replies,
        repostCount: p._count.reposts,
      })),
    },
  });
}
