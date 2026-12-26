// People with an ACTIVE creator subscription to this account.
//
// WHY THIS FILE EXISTS: the profile header's Subscribers stat tile has always
// linked to /profile/[username]/subscribers, and that route did not exist —
// the other four tiles (Following, Followers, Streams, Referrals) each had a
// page and this one 404'd on click. It reads the SAME rows the tile counts
// (CreatorSubscription where creatorId = user, status = ACTIVE), so the
// number on the tile and the length of this list come from one query shape.
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Lock } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { getBadgesForUsers } from "@/lib/badges";
// Demo switch only: [] with the viewer's switch off, so the empty state below
// is exactly what a real creator with no subscribers sees. See
// src/lib/profile-demo.ts.
import { demoFollowRows, demoPersonaProfile } from "@/lib/profile-demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { EmptyMark } from "@/components/ui/EmptyList";

export const dynamic = "force-dynamic";

export default async function ProfileSubscribersPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username: rawUsername } = await params;
  // Usernames are stored lowercase — normalize the route param so
  // capitalized links resolve instead of 404ing.
  const username = rawUsername.toLowerCase();
  const [user, demo] = await Promise.all([
    prisma.user.findUnique({
      where: { username },
      select: { id: true },
    }),
    getDemoMode(),
  ]);

  // Demo switch only: the demo cohort has no User rows but their profiles
  // render with it on (see the persona branch in ../page.tsx), so their tiles
  // have to land somewhere. Null unless the viewer's switch is on AND the
  // handle is in the cohort — an unknown handle still 404s.
  const persona = user ? null : demoPersonaProfile(username, demo);
  if (!user && !persona) notFound();

  const subs = user
    ? await prisma.creatorSubscription.findMany({
        where: { creatorId: user.id, status: "ACTIVE" },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { subscriberId: true },
      })
    : [];

  const people = subs.length
    ? await prisma.user.findMany({
        where: { id: { in: subs.map((s) => s.subscriberId) } },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          bio: true,
        },
      })
    : [];

  const badgeMap = await getBadgesForUsers(people.map((p) => p.id));
  const realRows = people.map((p) => ({
    ...p,
    badges: badgeMap.get(p.id) ?? [],
  }));

  // Real subscribers win outright; the fixture only fills a genuinely empty
  // list, and only with the viewer's demo switch on (demoFollowRows returns
  // [] otherwise).
  const rows =
    realRows.length > 0
      ? realRows
      : demoFollowRows(username, "followers", demo).slice(0, 24);

  return (
    <div className="-mx-4">
      <header className="px-3 h-14 border-b border-ink-600 flex items-center gap-3 sticky top-0 bg-black/90 backdrop-blur z-10">
        <Link
          href={`/profile/${username}`}
          className="h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="font-bold leading-tight">Subscribers</h1>
          <div className="text-xs text-ink-400">@{username}</div>
        </div>
      </header>

      {rows.length === 0 ? (
        <div className="px-6 py-16 text-center text-ink-400">
          <EmptyMark className="mb-6 lg:hidden" />
          <Lock size={26} className="mx-auto mb-3 max-lg:hidden" />
          <p className="font-semibold text-white mb-1">No subscribers yet</p>
          <p className="text-sm">
            Nobody is paying for @{username}&apos;s gated content right now.
          </p>
        </div>
      ) : (
        <div>
          {rows.map((u) => (
            <div
              key={u.id}
              className="flex items-center gap-3 px-4 py-3 border-b border-ink-600 hover:bg-ink-800/50 transition"
            >
              <Link href={`/profile/${u.username}`} className="shrink-0">
                <Avatar src={u.avatarUrl} alt={u.username} size={44} />
              </Link>
              <div className="flex-1 min-w-0">
                <Link
                  href={`/profile/${u.username}`}
                  className="block hover:underline"
                >
                  <div className="font-bold truncate flex items-center gap-1">
                    <span>{u.displayName ?? u.username}</span>
                    <BadgeRow badges={u.badges} size={14} />
                  </div>
                  <div className="text-sm text-ink-400 truncate">
                    @{u.username}
                  </div>
                </Link>
                {u.bio && (
                  <p className="text-sm text-ink-300 mt-0.5 line-clamp-1">
                    {u.bio}
                  </p>
                )}
              </div>
              <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-green-400/40 bg-green-400/10 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-green-300">
                <Lock size={11} strokeWidth={2.5} />
                Active
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
