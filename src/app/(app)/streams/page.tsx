import Link from "next/link";
import { Disc, Headphones, Mic } from "lucide-react";
// Radio import removed — was only used by the now-deleted "Join Live"
// pill on each live card.
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { listLiveKitParticipants } from "@/lib/livekit";
import { DEMO_MODE } from "@/lib/demoMode";
// DEMO_MODE-ONLY: shared placeholder data — see src/lib/fake-live-spaces.ts.
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
// DEMO_MODE-ONLY: 3 ended + recorded fake spaces so the Replays section
// has cards to render (and the green Clip button is exercisable)
// before real recordings exist in the DB. See src/lib/fake-ended-spaces.ts.
import { FAKE_ENDED_SPACES } from "@/lib/fake-ended-spaces";
import { tunedInFor } from "@/lib/mock-content";
import { ClipButton } from "@/components/post/ClipButton";
import { LiveStreamCardLarge } from "@/components/feed/LiveStreamCardLarge";

export const dynamic = "force-dynamic";

export default async function StreamsPage() {
  // Resilient data fetch — the previous Promise.all would reject the
  // ENTIRE page render if either prisma query threw (DB cold-start,
  // schema drift, network blip), which is the most likely source of
  // the "XML error page" symptom users were seeing: an upstream error
  // bubbling up through the host as a raw XML 5xx response instead of
  // a Next.js error UI. We isolate each query so one failing doesn't
  // take the page down with it. When a query fails, we log + fall
  // back to an empty list and surface a subtle banner below.
  type LiveStream = Awaited<ReturnType<typeof fetchLive>>[number];
  type RecordingStream = Awaited<ReturnType<typeof fetchRecordings>>[number];
  async function fetchLive() {
    return prisma.stream.findMany({
      where: { status: "LIVE" },
      include: { creator: true, hosts: { include: { user: true } } },
      orderBy: { startedAt: "desc" },
    });
  }
  async function fetchRecordings() {
    return prisma.stream.findMany({
      where: {
        status: "ENDED",
        OR: [
          { recordingEnabled: true },
          { recordingUrl: { not: null } },
        ],
      },
      include: { creator: true, hosts: { include: { user: true } } },
      orderBy: { endedAt: "desc" },
      take: 30,
    });
  }
  const [liveResult, recordingsResult] = await Promise.allSettled([
    fetchLive(),
    fetchRecordings(),
  ]);
  const live: LiveStream[] =
    liveResult.status === "fulfilled" ? liveResult.value : [];
  const recordings: RecordingStream[] =
    recordingsResult.status === "fulfilled" ? recordingsResult.value : [];
  const dbFetchFailed =
    liveResult.status === "rejected" ||
    recordingsResult.status === "rejected";
  if (liveResult.status === "rejected") {
    console.error("[/streams] live fetch failed:", liveResult.reason);
  }
  if (recordingsResult.status === "rejected") {
    console.error(
      "[/streams] recordings fetch failed:",
      recordingsResult.reason
    );
  }

  // Per-stream listener data pulled from LiveKit. We collect both the count
  // and a sample of audience userIds so we can render a stacked avatar group
  // alongside the headphones pill. Up to 5 sample listeners — that's the cap
  // from the spec ("at least three to five listener avatars"). Avatar data is
  // resolved via Prisma so we get reliable usernames + photos even if a
  // participant's LiveKit metadata is malformed.
  const listenerData = new Map<
    string,
    {
      count: number;
      sample: { id: string; username: string; avatarUrl: string | null }[];
    }
  >();
  if (live.length) {
    // Each per-stream LiveKit + user lookup runs in its own try/catch
    // so a single bad room name or transient LiveKit failure can't
    // sink the page render. `listLiveKitParticipants` already swallows
    // errors internally and returns []; we belt-and-brace with another
    // catch here so anything else throwing inside the map (e.g. a
    // malformed metadata blob) degrades to "no listener data" for
    // that stream rather than 500-ing the whole page.
    try {
      const liveResults = await Promise.all(
        live.map(async (s) => {
          try {
            // Skip LiveKit lookups for synthesized bridge rooms
            // ("sigma-live-*"). These rows are created by
            // ensureSigmaLaunchStream when a viewer enters via
            // the LaunchDetailModal bridge — they have no actual
            // LiveKit room behind them, so listParticipants would
            // either 404 or hang. Returning empty avoids the
            // network roundtrip on every /streams index visit.
            const isBridgeRoom = s.roomName.startsWith("sigma-live-");
            const participants = isBridgeRoom
              ? []
              : await listLiveKitParticipants(s.roomName);
            const hostIds = new Set(s.hosts.map((h) => h.userId));
            const listeners = participants.filter(
              (p) => !p.isCreator && p.userId && !hostIds.has(p.userId)
            );
            const sampleIds = listeners
              .slice(0, 5)
              .map((p) => p.userId!)
              .filter(Boolean);
            return { streamId: s.id, count: listeners.length, sampleIds };
          } catch (err) {
            console.error(
              `[/streams] listener fetch failed for room ${s.roomName}:`,
              err
            );
            return { streamId: s.id, count: 0, sampleIds: [] as string[] };
          }
        })
      );
      // One Prisma round-trip across all sampled userIds — cheaper
      // than a query per stream when several rooms are live. Wrapped
      // again so a DB hiccup here doesn't kill the page after we
      // already have valid listener counts above.
      const allSampleIds = Array.from(
        new Set(liveResults.flatMap((r) => r.sampleIds))
      );
      const userById = new Map<
        string,
        { id: string; username: string; avatarUrl: string | null }
      >();
      if (allSampleIds.length) {
        try {
          const users = await prisma.user.findMany({
            where: { id: { in: allSampleIds } },
            select: { id: true, username: true, avatarUrl: true },
          });
          for (const u of users) userById.set(u.id, u);
        } catch (err) {
          console.error("[/streams] avatar fetch failed:", err);
        }
      }
      for (const r of liveResults) {
        listenerData.set(r.streamId, {
          count: r.count,
          sample: r.sampleIds
            .map((id) => userById.get(id))
            .filter(
              (u): u is { id: string; username: string; avatarUrl: string | null } =>
                !!u
            ),
        });
      }
    } catch (err) {
      // Whole listener-resolution stage failed — proceed without
      // listener counts/avatars (the cards will just show 0).
      console.error("[/streams] listener resolution stage failed:", err);
    }
  }

  // DEMO_MODE-ONLY: prepend shared placeholder spaces so this page
  // matches /api/streams/live (and therefore the /feed Live tab).
  // Source is src/lib/fake-live-spaces.ts — remove that file + this
  // block + the import + the picsum.photos entry in next.config.ts
  // before ship.
  if (DEMO_MODE) {
    const fakesAsStreams = FAKE_LIVE_SPACES.map((f) => ({
      id: f.id,
      title: f.title,
      backgroundUrl: f.backgroundUrl,
      creator: f.creator,
      hosts: [],
    })) as unknown as typeof live;
    live.unshift(...fakesAsStreams);
    for (const f of FAKE_LIVE_SPACES) {
      listenerData.set(f.id, {
        count: f.listenerCount,
        sample: f.audienceSample,
      });
    }
  }

  // DEMO_MODE-ONLY: prepend mock ENDED + recorded spaces into the
  // Replays section so design review can exercise the green
  // "Clip" button before real recordings exist in the DB. The
  // shape mirrors what the Prisma `recordings` query returns
  // (id/title/backgroundUrl/recordingUrl/hosts/creator), with
  // `hosts: []` since we render the mock host via `creator`
  // anyway. Remove this block + the import before shipping.
  if (DEMO_MODE) {
    const fakeRecordings = FAKE_ENDED_SPACES.map((s) => ({
      id: s.id,
      title: s.title,
      backgroundUrl: s.backgroundUrl,
      recordingUrl: s.recordingUrl,
      creator: {
        id: "__fake_user_founder__",
        username: "0xfounder",
        displayName: "Founder",
        avatarUrl: "https://picsum.photos/seed/founder-avatar/200/200",
      },
      hosts: [],
    })) as unknown as typeof recordings;
    recordings.unshift(...fakeRecordings);
  }

  return (
    <div className="space-y-10">
      {/* ─── Top bar — same on mobile and desktop ──────────────────
          Sentence-case "Live streams" heading + "Go Live" CTA with
          the microphone glyph. Single rendering path so the page
          looks identical whether the user lands here from the
          LeftSidebar's "Live" entry on desktop or the mobile drawer.
          The Mic icon (vs the radio waveform we previously used on
          desktop) is the universal "go on air" affordance and
          matches the icon now used in both sidebars' Live nav row,
          so the journey reads as one consistent thread end-to-end. */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Live streams</h1>
        <Link
          href="/streams/new"
          className="border border-white text-white px-5 h-11 inline-flex items-center gap-2 rounded-xl font-bold text-sm hover:bg-white hover:text-black transition"
        >
          <Mic size={15} />
          Go Live
        </Link>
      </div>

      {/* DB-fetch failure banner. Only renders when one or both of
          the live/recordings queries above came back rejected; lets
          users know the data is incomplete instead of silently
          showing an empty page (which would otherwise look the same
          as "no one's live right now"). Page still renders the rest
          of the chrome + any dev fakes so the surface isn't blank. */}
      {dbFetchFailed && (
        <Card className="p-4 text-sm text-amber-300 bg-amber-400/5 border-amber-400/40">
          We&apos;re having trouble loading live rooms right now.
          Some sections may be empty — try refreshing in a moment.
        </Card>
      )}

      {/* ─── Live spaces ─────────────────────────────────────────────
          Premium full-bleed cards modeled on the Pump.Max Max Feed
          aesthetic — pure black surface, glassy backdrop-blurred chips,
          oversized title typography, and a smooth scale-on-hover lift.
          Single column on medium screens, two on large+. */}
      <section>
        {live.length === 0 ? (
          <Card className="p-10 text-center text-ink-400">
            No one is live right now.
          </Card>
        ) : (
          // Single-column stack on every breakpoint so each LIVE
          // card gets the full middle-column width — same layout
          // as the profile page's space cards. The previous
          // `lg:grid-cols-2` halved the cards on desktop, which
          // made them feel small + inconsistent with /profile.
          // Card itself is the client `LiveStreamCardLarge` so a
          // tap opens the centered desktop modal (auto-listening)
          // instead of navigating to /streams/[id].
          <div className="flex flex-col gap-6">
            {live.map((s) => {
              const primaryHost = s.hosts[0]?.user ?? s.creator;
              const listeners = listenerData.get(s.id);
              const listenerCount = listeners?.count ?? 0;
              const audienceSample = listeners?.sample ?? [];
              return (
                <LiveStreamCardLarge
                  key={s.id}
                  spaceId={s.id}
                  title={s.title}
                  backgroundUrl={s.backgroundUrl}
                  primaryHost={{
                    username: primaryHost.username,
                    avatarUrl: primaryHost.avatarUrl,
                  }}
                  listenerCount={listenerCount}
                  audienceSample={audienceSample}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Replays — same big card layout as the LIVE section so past
          spaces visually belong to the same family. The only deltas
          vs LIVE: a quieter "Ended" pill replaces the glowing LIVE
          pill (top-left), the listener chip on the right reads
          "Tuned In · {totalCount}" instead of the live count, and
          there's no audience avatar stack since those listeners
          are no longer present. The whole card is the Link, same
          as LIVE — recording URL when available, falling back to
          the room page when it's still processing. */}
      <section>
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mb-3 flex items-center gap-2">
          <Disc size={14} />
          Replays
        </h2>
        {recordings.length === 0 ? (
          <Card className="p-6 text-sm text-ink-400 text-center">
            No replays yet. Recordings appear here after a Live and Record space ends.
          </Card>
        ) : (
          // Single-column stack — same shape as the LIVE section
          // above so ENDED cards read as part of the same family
          // and the green Clip button has room to sit comfortably.
          <div className="flex flex-col gap-6">
            {recordings.map((s) => {
              const hasFile = !!s.recordingUrl;
              const primaryHost = s.hosts[0]?.user ?? s.creator;
              // Stable per-stream-id total — no peak-listener field
              // in the schema yet, so in demo mode we derive a
              // deterministic count so each ENDED card has the same
              // number on every render. Outside demo mode there's no
              // real value to show, so the chip is omitted.
              const tunedInTotal = DEMO_MODE ? tunedInFor(s.id) : null;
              return (
                <Link
                  key={s.id}
                  href={hasFile ? s.recordingUrl! : `/streams/${s.id}`}
                  target={hasFile ? "_blank" : undefined}
                  className="group block min-w-0"
                >
                  <article
                    // 2px transparent border that flips to white on
                    // hover — same cue-card hover state shipped on
                    // the LiveStreamCardLarge above + the profile +
                    // sidebar surfaces.
                    className="
                      relative w-full aspect-[16/9] min-h-[280px]
                      rounded-2xl overflow-hidden bg-black
                      border-2 border-transparent
                      transition-all duration-300 ease-out
                      group-hover:border-white
                      group-hover:scale-[1.01]
                      group-hover:shadow-[0_0_60px_rgba(255,255,255,0.08),0_20px_50px_-15px_rgba(0,0,0,0.7)]
                    "
                    style={
                      s.backgroundUrl
                        ? {
                            backgroundImage: `url(${s.backgroundUrl})`,
                            backgroundSize: "cover",
                            backgroundPosition: "center",
                          }
                        : undefined
                    }
                  >
                    {/* Same gradient as LIVE so ENDED cards read as
                        the same visual family. */}
                    <div
                      className={
                        s.backgroundUrl
                          ? "absolute inset-0 bg-gradient-to-b from-black/40 via-black/30 to-black/90 pointer-events-none"
                          : "absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900 pointer-events-none"
                      }
                    />

                    {/* TOP ROW — "Ended" pill (L) + Tuned In count
                        pill (R). Same shape as the LIVE row so the
                        cards align visually when they sit next to
                        each other on the page. */}
                    <div className="relative z-10 flex items-start justify-between gap-3 p-5 lg:p-6">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ink-700/85 backdrop-blur-md border border-ink-500 text-ink-200 text-[11px] font-extrabold tracking-widest">
                        <span
                          aria-hidden
                          className="h-1.5 w-1.5 rounded-full bg-ink-400"
                        />
                        ENDED
                      </span>
                      {tunedInTotal !== null && (
                        <span
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-xs font-bold tabular-nums"
                          title={`${tunedInTotal.toLocaleString()} total tuned in`}
                        >
                          <Headphones size={13} />
                          <span className="text-[10px] uppercase tracking-wider text-ink-200 font-extrabold">
                            Tuned&nbsp;In
                          </span>
                          {tunedInTotal.toLocaleString()}
                        </span>
                      )}
                    </div>

                    {/* BOTTOM BLOCK — title + host row + Clip
                        button. The whole card is a Link to the
                        recording, but the Clip button stops
                        propagation so it opens the editor instead
                        of navigating. */}
                    <div className="absolute inset-x-0 bottom-0 z-10 p-5 lg:p-6 space-y-4">
                      <h3 className="text-2xl lg:text-3xl font-extrabold text-white leading-tight line-clamp-2 drop-shadow">
                        {s.title}
                      </h3>

                      <div className="flex items-center justify-between gap-3 min-w-0">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <Avatar
                            src={primaryHost.avatarUrl}
                            alt={primaryHost.username}
                            size={44}
                            className="ring-2 ring-black shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate drop-shadow">
                              @{primaryHost.username}
                            </div>
                            <div className="text-[10px] uppercase tracking-widest font-extrabold text-ink-300">
                              Host
                              {!hasFile && (
                                <>
                                  <span className="mx-1.5 text-ink-500">·</span>
                                  <span className="text-ink-400">Processing replay</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        {/* Clip button — visible to everyone, not
                            host-gated. Recordings still processing
                            don't get the button since there's no
                            source video yet. */}
                        {hasFile && (
                          <ClipButton
                            space={{
                              id: s.id,
                              title: s.title,
                              backgroundUrl: s.backgroundUrl,
                              mode: "AUDIO",
                              host: {
                                username: primaryHost.username,
                                displayName: primaryHost.displayName ?? null,
                                avatarUrl: primaryHost.avatarUrl,
                              },
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </article>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
