// /api/alerts/[id] — mute, re-arm, toggle repeat, delete.
//
// Ownership is enforced on every verb with a userId-scoped updateMany /
// deleteMany rather than a find-then-write: the scoped write cannot race
// into touching someone else's row between the check and the update.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const b = body as { status?: unknown; repeat?: unknown };

  const data: {
    status?: "ARMED" | "DISABLED";
    repeat?: boolean;
    triggeredAt?: null;
    triggeredValue?: null;
  } = {};

  if (b.status !== undefined) {
    // TRIGGERED is a RESULT, never something a client may assert — only
    // the sweep writes it.
    if (b.status !== "ARMED" && b.status !== "DISABLED") {
      return NextResponse.json({ error: "INVALID_STATUS" }, { status: 400 });
    }
    data.status = b.status;
    // Re-arming clears the previous trip so the row stops reading as
    // "fired at 14:02" while it is once again merely watching.
    if (b.status === "ARMED") {
      data.triggeredAt = null;
      data.triggeredValue = null;
    }
  }
  if (b.repeat !== undefined) {
    if (typeof b.repeat !== "boolean") {
      return NextResponse.json({ error: "INVALID_REPEAT" }, { status: 400 });
    }
    data.repeat = b.repeat;
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "NOTHING_TO_UPDATE" }, { status: 400 });
  }

  const res = await prisma.alert.updateMany({
    where: { id, userId: me.id },
    data,
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const res = await prisma.alert.deleteMany({ where: { id, userId: me.id } });
  if (res.count === 0) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
