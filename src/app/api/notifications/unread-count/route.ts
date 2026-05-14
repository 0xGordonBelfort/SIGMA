// Cheap GET → bell badge polls this every 30s.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ count: 0, authenticated: false });

  const count = await prisma.notification.count({
    where: { recipientId: me.id, read: false },
  });
  return NextResponse.json({ count, authenticated: true });
}
