// Get a single post, edit (within 10 minutes), or delete (author only).
// PATCH also handles the menu surface: pin / unpin, highlight on/off, reply
// audience, content disclosure, promotional label.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { resolvePostGates } from "@/lib/creatorSubs";
import { viewerMayOpenPost } from "@/lib/posts";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

// Edit window for the body — server-side guard. The 3-dot menu also hides the
// option past this window, but never trust the client.
const EDIT_WINDOW_MS = 10 * 60 * 1000;

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const post = await prisma.post.findUnique({
    where: { id },
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
    },
  });
  if (!post) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  // Subscriber-only redaction — this raw-row endpoint must not leak a
  // locked post's body/media urls either (same fetch-layer rule as
  // shapePosts, applied to the bespoke serialization).
  const viewer = await getCurrentUser();

  // Protected-account gate — `isPrivate` is a CONTENT toggle, and this
  // endpoint is the same content addressed by id. Answering 404 rather
  // than an empty post keeps the refusal indistinguishable from a
  // deleted row and needs no new client branch: the only GET consumer,
  // drafts/DraftsList.tsx:48-53, already treats !res.ok by leaving the
  // quote unresolved. The author and existing followers are unaffected.
  // Blocks too (either direction): the same 404 as a deleted post.
  if (!(await viewerMayOpenPost(post.authorId, viewer?.id ?? null))) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const { gatedIds, locked } = await resolvePostGates({
    viewerId: viewer?.id ?? null,
    posts: [{ id: post.id, authorId: post.authorId }],
  });
  const gate = locked.get(post.id);
  return NextResponse.json({
    post: {
      ...post,
      body: gate ? null : post.body,
      media: gate
        ? post.media.map((m) => ({
            ...m,
            url: "",
            thumbnailUrl: null,
            placeholder: true,
          }))
        : post.media,
      audience: gatedIds.has(post.id) ? "SUBSCRIBERS" : "PUBLIC",
      gated: !!gate,
      gate: gate
        ? {
            priceUsd:
              gate.priceUsdCents != null ? gate.priceUsdCents / 100 : null,
          }
        : null,
    },
  });
}

const PatchSchema = z.object({
  action: z.enum([
    "edit",
    "pin",
    "unpin",
    "highlight",
    "unhighlight",
    "replyAudience",
    "contentDisclosure",
    "promotionalLabel",
  ]),
  // edit
  body: z.string().max(500).optional(),
  // setters
  replyAudience: z.enum(["PUBLIC", "FOLLOWERS", "MENTIONED"]).optional(),
  contentDisclosure: z
    .enum(["NONE", "SENSITIVE", "AI_GENERATED", "GRAPHIC"])
    .optional(),
  promotionalLabel: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const post = await prisma.post.findUnique({ where: { id } });
  if (!post) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (post.authorId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof PatchSchema>;
  try {
    body = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  switch (body.action) {
    case "edit": {
      // Rate limit durable body edits — replayable spam vector, direct
      // analog to postCreate. Distinct `post:edit:` prefix so it never
      // collides with the create bucket. Menu-toggle actions below
      // (pin/highlight/etc.) are idempotent state flips, not covered.
      const gate = await rateLimit(`post:edit:${user.id}`, SOCIAL_LIMITS.postEdit);
      if (!gate.ok) return rateLimited(gate.retryAfterMs);

      const age = Date.now() - post.createdAt.getTime();
      if (age > EDIT_WINDOW_MS) {
        return NextResponse.json(
          { error: "EDIT_WINDOW_CLOSED" },
          { status: 409 }
        );
      }
      if (typeof body.body !== "string") {
        return NextResponse.json(
          { error: "BODY_REQUIRED" },
          { status: 400 }
        );
      }
      const updated = await prisma.post.update({
        where: { id },
        data: { body: body.body, editedAt: new Date() },
      });
      return NextResponse.json({ post: updated });
    }
    case "pin": {
      // Only TOP-LEVEL posts pin to a profile: the profile's pinned lookup
      // reads `parentPostId: null`, so pinning a reply used to clear the real
      // pin below and then never show the reply either — the author silently
      // lost their pinned post.
      if (post.parentPostId) {
        return NextResponse.json({ error: "CANNOT_PIN_REPLY" }, { status: 409 });
      }
      // Only one pinned post per profile. These two writes must be ATOMIC:
      // done separately, a failure on the second (deleted post, dropped
      // connection) left the profile with the old pin already cleared and no
      // new one set — the user silently lost their pin and had to re-pin.
      const [, updated] = await prisma.$transaction([
        prisma.post.updateMany({
          where: { authorId: user.id, pinnedAt: { not: null } },
          data: { pinnedAt: null },
        }),
        prisma.post.update({
          where: { id },
          data: { pinnedAt: new Date() },
        }),
      ]);
      return NextResponse.json({ post: updated });
    }
    case "unpin": {
      const updated = await prisma.post.update({
        where: { id },
        data: { pinnedAt: null },
      });
      return NextResponse.json({ post: updated });
    }
    case "highlight": {
      // Highlights are a strip of TOP-LEVEL posts on the profile's Posts tab
      // (the same rule as pinning): a highlighted reply would show nowhere.
      if (post.parentPostId) {
        return NextResponse.json(
          { error: "CANNOT_HIGHLIGHT_REPLY" },
          { status: 409 }
        );
      }
      const updated = await prisma.post.update({
        where: { id },
        data: { highlightedAt: new Date() },
      });
      return NextResponse.json({ post: updated });
    }
    case "unhighlight": {
      const updated = await prisma.post.update({
        where: { id },
        data: { highlightedAt: null },
      });
      return NextResponse.json({ post: updated });
    }
    case "replyAudience": {
      if (!body.replyAudience) {
        return NextResponse.json({ error: "VALUE_REQUIRED" }, { status: 400 });
      }
      const updated = await prisma.post.update({
        where: { id },
        data: { replyAudience: body.replyAudience },
      });
      return NextResponse.json({ post: updated });
    }
    case "contentDisclosure": {
      if (!body.contentDisclosure) {
        return NextResponse.json({ error: "VALUE_REQUIRED" }, { status: 400 });
      }
      const updated = await prisma.post.update({
        where: { id },
        data: { contentDisclosure: body.contentDisclosure },
      });
      return NextResponse.json({ post: updated });
    }
    case "promotionalLabel": {
      if (typeof body.promotionalLabel !== "boolean") {
        return NextResponse.json({ error: "VALUE_REQUIRED" }, { status: 400 });
      }
      const updated = await prisma.post.update({
        where: { id },
        data: { promotionalLabel: body.promotionalLabel },
      });
      return NextResponse.json({ post: updated });
    }
  }
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const post = await prisma.post.findUnique({ where: { id } });
  if (!post) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (post.authorId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  try {
    await prisma.post.delete({ where: { id } });
  } catch (e: any) {
    // Classify instead of echoing the driver's message: a Prisma error names
    // the table, column and constraint it tripped on, and this body goes
    // straight to the client. The full error stays in the server log, which is
    // where the debugging detail belongs. Common cause of a failure here: a
    // related row whose foreign key isn't ON DELETE CASCADE.
    console.error("[posts/delete] failed", e);
    return NextResponse.json(
      {
        error:
          e?.code === "P2003"
            ? "DELETE_BLOCKED_BY_RELATION"
            : "DELETE_FAILED",
      },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true });
}
