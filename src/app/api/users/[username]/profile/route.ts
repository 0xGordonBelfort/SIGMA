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
import { viewerMayOpenPost } from "@/lib/posts";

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
      // The wallet its profile page shows, for sending to somebody by name.
      walletAddress: true,
      _count: {
        select: {
          followers: true,
          following: true,
          referrals: true,
          ownedStreams: true,
        },
      },
      // Linked X account — same read as the full profile page so the sheet
      // and the header never disagree about whether a handle is shown.
      xAccount: { select: { handle: true, revokedAt: true } },
    },
  });
  if (!user) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  // ── ONE ROUND TRIP INSTEAD OF THREE ──
  // postCount, points and the viewer lookup depend only on the user resolved
  // above and on nothing from each other, so they run together. Everything
  // below still runs in order because it genuinely IS ordered: the privacy gate
  // needs `viewer`, the posts read needs the gate, and the gate resolution
  // needs the posts. This route backs a tap-to-open sheet, where the serial
  // stack was felt directly.
  //
  //  • postCount — non-reply only, mirroring the metric shown on the full
  //    profile page (replies are filtered out of the headline count there too).
  //  • points — same source the full profile uses for the glowing green badge.
  //    The .catch(() => 0) IS the try/catch it replaces: computePointsForUser is
  //    an `async` function, so a throw inside it arrives here as a rejection,
  //    and a broken points pipeline must not 500 the sheet.
  const [postCount, points, viewer] = await Promise.all([
    prisma.post.count({
      where: { authorId: user.id, parentPostId: null },
    }),
    computePointsForUser(user.id).catch(() => 0),
    getCurrentUser(),
  ]);

  // Privacy gate — `isPrivate` is a CONTENT toggle, not merely the
  // follow-request switch the follow API reads. Only the owner and
  // existing followers get the post preview; everyone else gets an
  // empty list plus the flag so the sheet can render a locked state.
  // Header + counts stay visible on purpose (the protected-account
  // convention) — that is the reason this gate covers `posts` only,
  // not the whole payload.
  //
  // Blocks hide the preview too, in both directions — the same rule every
  // by-id surface applies (viewerMayOpenPost: the protected-account gate
  // above plus a two-way Block read, failing closed). The profile page uses
  // the same rule, so the live-room sheet cannot show what the page hides.
  const canSeePosts = await viewerMayOpenPost(user.id, viewer?.id ?? null);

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
      walletAddress: user.walletAddress,
      isPrivate: user.isPrivate,
      postsHidden: !canSeePosts,
      followersCount: user._count.followers,
      followingCount: user._count.following,
      referralCount: user._count.referrals,
      streamCount: user._count.ownedStreams,
      postCount,
      points,
      // A revoked link keeps its row (and handle) for audit; only a live one
      // is a handle the sheet may show.
      xHandle:
        user.xAccount && !user.xAccount.revokedAt ? user.xAccount.handle : null,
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
