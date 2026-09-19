// Admin-only management of the handle blacklist.
// GET   → list all blacklisted handles
// POST  → add a handle to the blacklist
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const entries = await prisma.blacklistedHandle.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      addedBy: { select: { username: true, displayName: true } },
    },
  });
  return NextResponse.json({ entries });
}

const AddSchema = z.object({
  handle: z.string().min(1).max(40),
  reason: z.string().max(200).optional(),
});

/** A blacklist row is only ever enforced as an EXACT match against a handle
 *  someone is trying to claim (validateHandleFull → findUnique on this
 *  string), and a claimable handle must satisfy /^[a-z0-9_]{3,20}$/
 *  (describeHandleProblem in src/lib/reserved-handles.ts). So anything
 *  outside that shape reserves NOTHING — the row is created, the founder
 *  gets a success response, and the brand they meant to protect stays wide
 *  open. That made this a dead control on a security feature.
 *
 *  Reject those inputs with a reason instead of silently stripping the
 *  offending characters: stripping `nike*` to `nike` would reserve a
 *  DIFFERENT handle than the founder typed and hide the fact that prefix
 *  protection does not exist. */
function describeBlacklistProblem(handle: string): string | null {
  if (!/^[a-z0-9_]+$/.test(handle))
    return "Handles can only contain lowercase letters, numbers and underscores, so a reservation with any other character could never match one. Wildcards and prefixes (nike*) are not supported — reserve each exact handle. For a name with a hyphen or dot, reserve the handle form (coca-cola → coca_cola or cocacola).";
  if (handle.length < 3)
    return "Handles are at least 3 characters, so a 1–2 character entry can never be claimed by anyone — there is nothing to reserve.";
  if (handle.length > 20)
    return "Handles are at most 20 characters, so a longer entry can never be claimed by anyone — there is nothing to reserve.";
  return null;
}

export async function POST(req: Request) {
  let me;
  try {
    me = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof AddSchema>;
  try {
    parsed = AddSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { handle, reason } = parsed;
  const normalized = handle.trim().toLowerCase().replace(/^@/, "");

  if (!normalized)
    return NextResponse.json({ error: "Handle required" }, { status: 400 });

  // Reject anything that could never be claimed in the first place — see
  // describeBlacklistProblem. The old check allowed `*`, `-`, `.`, 1–2
  // chars and up to 40, every one of which created a row that matches
  // nothing while telling the founder a brand was protected.
  const formatProblem = describeBlacklistProblem(normalized);
  if (formatProblem) {
    return NextResponse.json({ error: formatProblem }, { status: 400 });
  }

  // Check if a real user already has this handle — flag (still allow blacklisting,
  // but warn the admin in the response so they can take a follow-up action)
  const existingUser = await prisma.user.findUnique({
    where: { username: normalized },
    select: { id: true, username: true },
  });

  try {
    const entry = await prisma.blacklistedHandle.create({
      data: {
        handle: normalized,
        reason: reason ?? null,
        addedById: me.id,
      },
      include: {
        addedBy: { select: { username: true, displayName: true } },
      },
    });
    return NextResponse.json({
      entry,
      warning: existingUser
        ? `A user (@${existingUser.username}) currently holds this handle. They will keep it but no one else can take it.`
        : null,
    });
  } catch (e) {
    // ONLY a unique-constraint violation means "already reserved". The bare
    // catch this replaces reported that for ANY failure — a dropped
    // connection, an FK violation on addedById, a missing table — so a write
    // that never landed told the founder the handle was already protected
    // when no row existed at all. On a real failure, say so: nothing was
    // reserved and they need to retry.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json(
        { error: "That handle is already on the blacklist." },
        { status: 409 }
      );
    }
    console.error("[admin/blacklist] create failed", e);
    return NextResponse.json(
      {
        error:
          "Couldn’t save that reservation — the write failed. Nothing was reserved; please try again.",
      },
      { status: 500 }
    );
  }
}
