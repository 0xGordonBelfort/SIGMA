// Cheap GET → bell badge polls this every 30s.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { cachedFixtureCalloutIds } from "@/lib/callouts/fixtureSubject";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ count: 0, authenticated: false });

  let count = await prisma.notification.count({
    where: { recipientId: me.id, read: false },
  });
  // The badge never counts a row /notifications hides: with the viewer's
  // demo switch off, CALLOUT rows about a FIXTURE subject
  // (src/lib/callouts/fixtureSubject.ts) are left out, by the page's own
  // filter. Only paid when something is unread, so the common 0 stays one
  // query; a failed fixture read keeps the plain count.
  if (count > 0 && !(await getDemoMode())) {
    const fixtureIds = await cachedFixtureCalloutIds().catch(() => [] as string[]);
    if (fixtureIds.length > 0) {
      count = await prisma.notification.count({
        where: {
          recipientId: me.id,
          read: false,
          OR: [{ calloutId: null }, { calloutId: { notIn: fixtureIds } }],
        },
      });
    }
  }
  return NextResponse.json({ count, authenticated: true });
}
