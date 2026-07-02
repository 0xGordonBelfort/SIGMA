// POST → mark notifications as read.
//   - { all: true }      → mark every unread notification for this viewer
//   - { ids: [...] }     → mark a specific subset
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

const Schema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(z.string()).min(1).max(200) }),
]);

export async function POST(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  if ("all" in body) {
    const result = await prisma.notification.updateMany({
      where: { recipientId: me.id, read: false },
      data: { read: true },
    });
    return NextResponse.json({ ok: true, updated: result.count });
  }

  const result = await prisma.notification.updateMany({
    where: { recipientId: me.id, id: { in: body.ids } },
    data: { read: true },
  });
  return NextResponse.json({ ok: true, updated: result.count });
}
