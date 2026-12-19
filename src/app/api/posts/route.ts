// List + create posts
// GET /api/posts?page=0&limit=20             -> ranked For You feed
//     (page-index pagination over the ranked window — the trending
//     route precedent — returning a typed `items` union of organic
//     posts, attributed reposts, and injected discovery cards)
// POST /api/posts                            -> create
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireUser } from "@/lib/auth";
import {
  blockedAuthorIdsFor,
  feedPostInclude,
  shapePosts,
  viewerMaySeePostsOf,
  visibleAuthorWhere,
} from "@/lib/posts";
import { buildForYouPage } from "@/lib/feed/scoring";
import { getDemoMode } from "@/lib/demoModeServer";
import {
  createNotification,
  fanoutMentions,
  fanoutNewPost,
} from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { getCreatorSubSettings, setPostAudience } from "@/lib/creatorSubs";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read as "from the end",
  // which silently serves the wrong page. Same idiom as the comments route.
  const rawLimit = Number(url.searchParams.get("limit") ?? 20);
  const limit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 20)
  );
  const me = await getCurrentUser();
  // The viewer's demo switch, read once for whichever branch serves this
  // request (fixture Q-card fallbacks in shapePosts, fixture spaces in For You).
  const demo = await getDemoMode();

  // ── Posts about a token (beta item 8, founder 2026-10-23): the token
  // profile's Posts tab, "first as marketing surface". Every top-level post
  // that quotes the launch (quotedLaunchMint), newest first, with the same
  // block and protected-account rules as the other discovery reads (blocks
  // either way, protected authors in the strict form). Cursor-paged.
  const launchMint = url.searchParams.get("launchMint")?.trim();
  if (launchMint) {
    if (launchMint.length > 64) {
      return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
    }
    const cursor = url.searchParams.get("cursor");
    const cursorAt = cursor ? new Date(cursor) : null;
    if (cursorAt && Number.isNaN(cursorAt.getTime())) {
      return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
    }
    const blockedAuthorIds = me ? await blockedAuthorIdsFor(me.id) : [];
    const posts = await prisma.post.findMany({
      where: {
        parentPostId: null,
        quotedLaunchMint: launchMint,
        ...(cursorAt ? { createdAt: { lt: cursorAt } } : {}),
        ...(blockedAuthorIds.length
          ? { authorId: { notIn: blockedAuthorIds } }
          : {}),
        ...visibleAuthorWhere(me?.id ?? null),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: feedPostInclude(me?.id ?? null),
    });
    const shaped = await shapePosts(posts, me, demo);
    return NextResponse.json({
      posts: shaped,
      nextCursor:
        posts.length === limit
          ? posts[posts.length - 1].createdAt.toISOString()
          : null,
    });
  }

  // ── For You: materialized scores + per-viewer boosts + discovery ──
  // Anonymous viewers get the base ranking (no boosts, no reposts).
  const page = Math.max(
    0,
    Math.floor(Number(url.searchParams.get("page") ?? 0)) || 0
  );
  const { items, nextCursor } = await buildForYouPage({
    viewer: me,
    page,
    limit,
    // Same per-viewer switch the SSR first page used, so page 2+ never
    // brings fixture spaces back for a viewer whose demo content is off.
    demo,
  });
  return NextResponse.json({ items, nextCursor });
}

const CreateSchema = z.object({
  body: z.string().max(500).nullable().optional(),
  // Creator subscriptions (phase 3): who may READ the content.
  // "SUBSCRIBERS" requires the author's creator subs to be enabled and
  // is top-level-only (locked replies inside public threads would be
  // unreadable noise). Distinct from the composer's destination
  // `audience` field (EVERYONE/CLIPS/COMMUNITIES), which this schema
  // deliberately ignores.
  contentAudience: z.enum(["PUBLIC", "SUBSCRIBERS"]).optional(),
  quotedPostId: z.string().nullable().optional(),
  // Mint of a launch this post quotes — renders as a token Q-card on
  // the timeline (resolved against FakeSigmaLaunch in the shaper).
  quotedLaunchMint: z.string().nullable().optional(),
  // When set, the post is a "live space share" — feed renders it as a card
  // with the live-space metadata. Author can pair quote text with the share.
  streamId: z.string().nullable().optional(),
  media: z
    .array(
      z.object({
        url: z.string().url(),
        kind: z.enum(["image", "video"]),
        thumbnailUrl: z.string().url().optional(),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        durationSec: z.number().int().nonnegative().optional(),
      })
    )
    .max(4)
    .default([]),
});

/**
 * Hosts post media may live on — our own upload bucket, the same env-derived
 * exact list next.config's image remotePatterns uses. Post media reaches the
 * client as a raw `<video src/poster>` for every feed reader (signed out
 * included), so a URL on any other host made every viewer's browser fetch an
 * attacker's file (IP + User-Agent leak, content that skipped the upload
 * route's type checks), and a foreign image persisted as a broken card.
 * Exact hostnames only, https only; no env → only the interim production
 * bucket, i.e. fail closed.
 */
function ownMediaHosts(): Set<string> {
  const hosts = new Set<string>(["sigmastudios.s3.us-east-2.amazonaws.com"]);
  for (const base of [
    process.env.NEXT_PUBLIC_S3_PUBLIC_URL,
    process.env.EGRESS_HLS_PUBLIC_BASE,
  ]) {
    if (!base) continue;
    try {
      hosts.add(new URL(base).hostname);
    } catch {
      /* malformed base contributes nothing */
    }
  }
  const bucket = process.env.AWS_S3_BUCKET?.trim();
  const region = process.env.AWS_REGION?.trim();
  if (bucket) {
    if (region) hosts.add(`${bucket}.s3.${region}.amazonaws.com`);
    hosts.add(`${bucket}.s3.amazonaws.com`);
  }
  return hosts;
}

function isOwnMediaUrl(raw: string, hosts: Set<string>): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && hosts.has(u.hostname);
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // Media must come from our own upload bucket (see ownMediaHosts).
  if (body.media.length > 0) {
    const hosts = ownMediaHosts();
    const foreign = body.media.some(
      (m) =>
        !isOwnMediaUrl(m.url, hosts) ||
        (m.thumbnailUrl !== undefined && !isOwnMediaUrl(m.thumbnailUrl, hosts))
    );
    if (foreign) {
      return NextResponse.json({ error: "MEDIA_HOST_NOT_ALLOWED" }, { status: 400 });
    }
  }
  // Quote posts may have empty body + no media (the quoted post itself is
  // content). Stream-share posts are similarly content-bearing on their own.
  const isQuote = !!body.quotedPostId || !!body.quotedLaunchMint;
  const isStreamShare = !!body.streamId;
  if (!isQuote && !isStreamShare && !body.body && body.media.length === 0) {
    return NextResponse.json(
      { error: "Post must have text or media." },
      { status: 400 }
    );
  }

  // Subscriber-only content requires the author's creator subs to be
  // ENABLED (and the tables migrated — getCreatorSubSettings reads
  // empty pre-migration, so this 403s honestly then too).
  if (body.contentAudience === "SUBSCRIBERS") {
    const settings = await getCreatorSubSettings(user.id);
    if (!settings?.enabled) {
      return NextResponse.json(
        { error: "CREATOR_SUBS_NOT_ENABLED" },
        { status: 403 }
      );
    }
  }

  // Rate limit AFTER auth (we need the userId for the key) + AFTER
  // cheap validation (malformed requests don't burn quota), BEFORE
  // the DB write. Bounds durable-post spam.
  const gate = await rateLimit(`post:create:${user.id}`, SOCIAL_LIMITS.postCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Post.quotedPostId is a real FK. Writing it blind meant a post deleted
  // between page-load and submit raised P2003 and 500'd — the same failure
  // the repost route was patched for. Check first — the author id it
  // yields is the one the QUOTE notification below needs anyway.
  let quotedAuthorId: string | null = null;
  if (body.quotedPostId) {
    const quoted = await prisma.post.findUnique({
      where: { id: body.quotedPostId },
      select: { authorId: true },
    });
    if (!quoted) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    // ── AND THE CALLER MUST BE ALLOWED TO READ IT ──
    // Existence was the only check, so anyone holding a post id could quote a
    // PROTECTED account's post — the same id GET /api/posts/[id] refuses them
    // with a 404 — and then read the body back out of their own embed. Same
    // answer as that route, for the same reason: never confirm that a post
    // they may not see exists.
    if (!(await viewerMaySeePostsOf(quoted.authorId, user.id))) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    if (quoted.authorId !== user.id) {
      // Blocks refuse quotes in BOTH directions, same as reposts / likes /
      // replies: a quote republishes the author's post inside the quoter's.
      // Same code and status as the like route.
      const blocked = await prisma.block.findFirst({
        where: {
          OR: [
            { blockerId: quoted.authorId, blockedId: user.id },
            { blockerId: user.id, blockedId: quoted.authorId },
          ],
        },
        select: { id: true },
      });
      if (blocked) {
        return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
      }
    }
    quotedAuthorId = quoted.authorId;
  }

  // ── NEVER PERSIST A SHARE OF DEMO CONTENT ──
  // A post is stored and shown to other users, whose demo switch is off and
  // for whom a fixture does not exist: a ⇄ repost of a fixture token or a
  // share of a demo room would reach their timelines as an empty shell. Only
  // an admin with the switch on can see one to share it. Same answer as a
  // missing quoted post.
  if (body.streamId && isDemoRoomId(body.streamId)) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  // ── A TOKEN Q-CARD NEEDS A LAUNCH BEHIND IT — ANY MINT, NOT JUST FIXTURES ──
  // This used to check fixture-catalog mints only, so any OTHER string (an
  // external pair's mint, a typo, a demo mint outside the catalog) persisted
  // as quotedLaunchMint — and the shaper (src/lib/posts.ts) resolves Q-cards
  // from TokenLaunch rows alone, so the timeline got a post with no card, and
  // for an empty-body ⇄ repost no content at all. Same lookup the shaper
  // runs, network filter included, so a mint is accepted here exactly when
  // it will render there. A fixture-catalog mint that HAS a TokenLaunch row
  // is real, as before (a real row always wins).
  //
  // Its OWN code, not the quoted post's NOT_FOUND: the composer maps that one
  // to "That post is no longer available.", which is wrong for a token, and a
  // ⇄ repost toasted "try again" for a subject that can never succeed (an
  // external DEX pair has no TokenLaunch row and never will). The callers now
  // hide Repost / Quote Post on aggregated subjects; this is the second line
  // of defence, and LAUNCH_NOT_FOUND lets them say what is actually true.
  if (body.quotedLaunchMint) {
    const launched = await prisma.tokenLaunch.findFirst({
      where: {
        mint: body.quotedLaunchMint,
        OR: [...ROBINHOOD_NETWORK_FILTER.OR],
      },
      select: { mint: true },
    });
    if (!launched) {
      return NextResponse.json(
        { error: "LAUNCH_NOT_FOUND" },
        { status: 404 }
      );
    }
  }

  const hasVideo = body.media.some((m) => m.kind === "video");
  const hasImage = body.media.some((m) => m.kind === "image");
  let type: "TEXT" | "PHOTO" | "VIDEO" | "MIXED" = "TEXT";
  if (hasVideo && hasImage) type = "MIXED";
  else if (hasVideo) type = "VIDEO";
  else if (hasImage) type = "PHOTO";

  const post = await prisma.post.create({
    data: {
      authorId: user.id,
      body: body.body ?? null,
      type,
      quotedPostId: body.quotedPostId ?? null,
      quotedLaunchMint: body.quotedLaunchMint ?? null,
      streamId: body.streamId ?? null,
      media: {
        create: body.media.map((m, i) => ({
          url: m.url,
          kind: m.kind,
          thumbnailUrl: m.thumbnailUrl ?? null,
          width: m.width ?? null,
          height: m.height ?? null,
          durationSec: m.durationSec ?? null,
          position: i,
        })),
      },
    },
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
    },
  });

  // Subscriber-only marker — written through the raw-SQL bridge (the
  // stale client doesn't know Post.audience). If the column hasn't
  // been migrated the write refuses and the post stays PUBLIC —
  // consistent with the composer never offering the option then
  // (settings read disabled pre-migration).
  if (body.contentAudience === "SUBSCRIBERS") {
    const marked = await setPostAudience(post.id, "SUBSCRIBERS");
    if (!marked) {
      console.warn(
        `[posts] audience column not migrated — post ${post.id} created PUBLIC`
      );
    }
  }

  // ── NOTIFICATIONS MUST OUTLIVE THE RESPONSE ──
  // These used to be fire-and-forget. On a serverless runtime the function
  // can be frozen the moment the response is sent, so the QUOTE / MENTION
  // bells and the follower fan-out could silently never land (follow/route.ts
  // documents the same bug and fixed it by awaiting). The single-recipient
  // QUOTE bell is awaited; the mention + follower fan-outs (which page
  // through followers) run in `after()`, which keeps the invocation alive
  // until they finish without holding the author's response. A failure in
  // any of them never fails the post.
  if (quotedAuthorId) {
    await createNotification({
      recipientId: quotedAuthorId,
      actorId: user.id,
      type: "QUOTE",
      postId: post.id,
    }).catch(() => {});
  }

  // Captured as consts: `user` is a `let`, which a closure cannot see
  // narrowed.
  const postBody = post.body;
  const authorId = user.id;
  const newPostId = post.id;
  const quotedId = quotedAuthorId;
  after(async () => {
    // @-mention fanout — everyone named in the body gets a MENTION bell
    // (pref-gated inside createNotification). The quoted author is
    // excluded: they were just rung with the richer QUOTE above.
    await fanoutMentions({
      actorId: authorId,
      postId: newPostId,
      body: postBody,
      excludeIds: quotedId ? [quotedId] : [],
    }).catch(() => {});

    // Reminder fanout — for top-level (non-reply) posts, notify followers
    // who have notifyOn != NONE on this author.
    await fanoutNewPost({
      authorId,
      postId: newPostId,
      isReply: false,
    }).catch(() => {});
  });

  return NextResponse.json({ post });
}
