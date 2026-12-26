// All streams hosted by this user — chronological with status badges.
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Radio } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { formatRelative } from "@/lib/utils";
import { cn } from "@/lib/utils";
// Demo switch only. Both are null/[] with the viewer's switch off, so the
// notFound() and the empty state below are the real ones.
import { demoPersonaProfile } from "@/lib/profile-demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { FAKE_ENDED_SPACES } from "@/lib/fake-ended-spaces";
import { DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID } from "@/lib/streams/demoRoomIds";
import { EmptyMark } from "@/components/ui/EmptyList";

export const dynamic = "force-dynamic";

export default async function ProfileStreamsPage({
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
      include: {
        // Bridge rows and the audio harness are Stream rows this user may own
        // but never real spaces (isListableStreamId): under DEMO_MODE the old
        // room upserted a LIVE, never-ended `sigma-live-<mint>` row with the
        // VISITING viewer as creator, and the admin harness upserts a LIVE
        // `test-audio-space`. Listed, they showed as glowing LIVE cards the
        // user never hosted, linking to /streams/sigma-live-*, which the room
        // resolver now redirects to /streams. The query leaves them out (the
        // c/[mint] creator-live pin's NOT clause), so the fixture fallback's
        // length check, the empty state and the list all see listable rows
        // only. Read-side only: the rows themselves are left in place.
        ownedStreams: {
          where: {
            NOT: [
              ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
              { id: TEST_AUDIO_SPACE_ID },
            ],
          },
          orderBy: { createdAt: "desc" },
          include: {
            hosts: {
              include: {
                user: {
                  select: { id: true, username: true, avatarUrl: true },
                },
              },
            },
          },
        },
      },
    }),
    getDemoMode(),
  ]);
  // Demo switch only: with it on, the eight canonical personas render a
  // profile (see ../page.tsx) and their Streams tile links here, so this
  // route has to answer for them instead of 404ing. `demoPersonaProfile` is
  // null unless the viewer's switch is on AND the handle is in the demo
  // cohort — an unknown handle still 404s, and so does every handle without a
  // User row with the switch off.
  const persona = user ? null : demoPersonaProfile(username, demo);
  if (!user && !persona) notFound();

  // Demo-switch-only recorded spaces, from the shared ENDED-space fixture.
  // Shown for a persona (no Stream rows exist for them at all) AND for a real
  // account whose stream list is genuinely empty — the profile's Streams tile
  // carries a demo count in that case, and a tile reading 25 over a page
  // reading "No streams yet" is the contradiction this avoids.
  //
  // Rendered as NON-LINK cards on purpose: there is no Stream row behind them,
  // so a <Link href={`/streams/${id}`}> would be a dead end on stage.
  //
  // Both branches follow the viewer's demo switch (no cookie = OFF): a REAL
  // account's fallback is fake spaces credited to a real person, and a persona
  // only exists with the switch on (see `persona` above).
  const fallbackHost = persona
    ? {
        id: persona.id,
        username: persona.username,
        avatarUrl: persona.avatarUrl,
      }
    : user && user.ownedStreams.length === 0 && demo
      ? { id: user.id, username: user.username, avatarUrl: user.avatarUrl }
      : null;

  const demoStreams = fallbackHost
    ? FAKE_ENDED_SPACES.map((s) => ({
        id: s.id,
        title: s.title,
        endedAt: s.endedAt,
        host: fallbackHost,
      }))
    : [];

  if (demoStreams.length > 0) {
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
            <h1 className="font-bold leading-tight">Streams</h1>
            <div className="text-xs text-ink-400">@{username}</div>
          </div>
        </header>
        <div className="space-y-2 p-4">
          {demoStreams.map((s) => (
            <Card key={s.id} className="p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] uppercase font-bold border bg-ink-800 text-ink-300 border-ink-600">
                  ENDED
                </span>
                <span className="text-[11px] uppercase text-ink-400 font-semibold">
                  audio
                </span>
                <span className="ml-auto text-xs text-ink-400">
                  {formatRelative(s.endedAt)}
                </span>
              </div>
              <h3 className="font-semibold mb-2">{s.title}</h3>
              <div className="flex -space-x-2">
                <Avatar
                  src={s.host.avatarUrl}
                  alt={s.host.username}
                  size={24}
                  className="ring-2 ring-black"
                />
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // Unreachable — the guard above already 404'd a missing user, and the
  // persona branch returned. Present so TS narrows `user` for the real
  // render below.
  if (!user) notFound();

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
          <h1 className="font-bold leading-tight">Streams</h1>
          <div className="text-xs text-ink-400">@{username}</div>
        </div>
      </header>

      {user.ownedStreams.length === 0 ? (
        <div className="px-6 py-16 text-center text-ink-400">
          <EmptyMark className="mb-6 lg:hidden" />
          <Radio size={28} className="mx-auto mb-3 max-lg:hidden" />
          <p className="font-semibold text-white mb-1">No streams yet</p>
          <p className="text-sm">@{username} hasn't gone live.</p>
        </div>
      ) : (
        <div className="space-y-2 p-4">
          {user.ownedStreams.map((s) => (
            <Link key={s.id} href={`/streams/${s.id}`}>
              <Card className="p-4 hover:bg-ink-700/40 transition">
                <div className="flex items-center gap-2 mb-2">
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full text-[10px] uppercase font-bold border",
                      s.status === "LIVE" &&
                        "border-green-400 text-green-400 bg-transparent",
                      s.status === "SCHEDULED" &&
                        "bg-ink-700 text-white border-ink-400",
                      s.status === "ENDED" &&
                        "bg-ink-800 text-ink-300 border-ink-600"
                    )}
                    style={
                      s.status === "LIVE"
                        ? {
                            textShadow: "0 0 6px rgba(74, 222, 128, 0.8)",
                            boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
                          }
                        : undefined
                    }
                  >
                    {s.status}
                  </span>
                  <span className="text-[11px] uppercase text-ink-400 font-semibold">
                    {s.mode.toLowerCase()}
                  </span>
                  <span className="ml-auto text-xs text-ink-400">
                    {s.startedAt
                      ? formatRelative(s.startedAt)
                      : s.scheduledFor
                        ? new Date(s.scheduledFor).toLocaleString()
                        : "—"}
                  </span>
                </div>
                <h3 className="font-semibold mb-2">{s.title}</h3>
                <div className="flex -space-x-2">
                  {s.hosts.slice(0, 4).map((h) => (
                    <Avatar
                      key={h.id}
                      src={h.user.avatarUrl}
                      alt={h.user.username}
                      size={24}
                      className="ring-2 ring-black"
                    />
                  ))}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
