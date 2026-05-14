// Returns the badges visible next to a user's @handle:
//   • Founder gold-check + custom founder badge (only the FOUNDER_EMAIL user)
//   • Active org affiliations (Delta etc.)
//
// Same source of truth as the rest of the app — wraps the existing
// `getBadgesForUser` helper in `lib/badges.ts`. Used by the live-room
// HostInfoPanel modal to "pull" the host's badges client-side so they
// render even when the page didn't pass them in via props.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBadgesForUser } from "@/lib/badges";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  const target = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!target) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }
  const badges = await getBadgesForUser(target.id);
  return NextResponse.json({ badges });
}
