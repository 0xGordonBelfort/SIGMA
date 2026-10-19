"use client";

// What a /streams/<id> link shows when the space is not live.
//
// Neither room ever handled status: the old standalone room minted a LiveKit
// token and connected for a SCHEDULED or ENDED row just the same (recreating
// a LiveKit room for a finished space), and the v2 room always paints a LIVE
// pill. So the resolver (page.tsx) only opens a room for a LIVE row and sends
// everything else here:
//
//   scheduled  title, host, the start time in the VIEWER's zone and the same
//              Set Reminder toggle the feed's scheduled cards use. (The
//              creator never sees this; the resolver sends them to edit.)
//   replay     the in-app recording player (ReplayModal), only when the
//              resolver found a recording this viewer may receive.
//   ended      an honest "this space has ended", with the way back.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Calendar, Play } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { ReminderToggleButton } from "@/components/post/PostCard";
import { ReplayModal } from "@/components/streams/ReplayModal";
import { cssUrl } from "@/lib/streams/format";

interface SpaceHost {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

interface Common {
  title: string;
  host: SpaceHost;
  backgroundUrl: string | null;
}

export type SpaceStatusCardProps =
  | (Common & {
      kind: "scheduled";
      streamId: string;
      /** ISO; null when the creator scheduled without a time. */
      scheduledFor: string | null;
      initialReminded: boolean;
    })
  | (Common & { kind: "replay"; recordingUrl: string })
  | (Common & { kind: "ended" });

const PILL: Record<SpaceStatusCardProps["kind"], string> = {
  scheduled: "Upcoming",
  replay: "Replay",
  ended: "Ended",
};

/** "Sat, Oct 25, 7:00 PM EDT". Viewer-local, so it is only ever computed in
 *  the browser: on the server it would be the server's zone, and the text
 *  would then disagree with the hydrating client. */
function formatLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== new Date().getFullYear()
      ? { year: "numeric" as const }
      : {}),
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function SpaceStatusCard(props: SpaceStatusCardProps) {
  const { title, host, backgroundUrl } = props;
  const router = useRouter();
  const hostLabel = host.displayName ?? `@${host.username}`;

  // ReplayModal portals to document.body, which does not exist during the
  // server render, so the player mounts after hydration.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [replayOpen, setReplayOpen] = useState(true);

  const scheduledFor = props.kind === "scheduled" ? props.scheduledFor : null;
  const [when, setWhen] = useState<string | null>(null);
  useEffect(() => {
    setWhen(scheduledFor ? formatLocal(scheduledFor) || null : null);
  }, [scheduledFor]);

  return (
    <div className="flex min-h-[60vh] w-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-ink-700 bg-ink-900">
        {/* Cover graphic: the space's own background, else the gradient
            every space card falls back to. */}
        <div className="relative h-[132px] w-full overflow-hidden bg-black">
          {backgroundUrl ? (
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: cssUrl(backgroundUrl) }}
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900" />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/20" />
          <span className="absolute left-3 top-3 inline-flex items-center rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white backdrop-blur-md">
            {PILL[props.kind]}
          </span>
        </div>

        <div className="flex flex-col gap-3 p-5">
          <h1 className="line-clamp-2 text-lg font-bold leading-snug text-white">
            {title}
          </h1>

          <Link
            href={`/profile/${host.username}`}
            className="flex min-w-0 items-center gap-2.5 self-start"
          >
            <Avatar src={host.avatarUrl} alt={host.username} size={32} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-white">
                {hostLabel}
              </span>
              {host.displayName && (
                <span className="block truncate text-xs text-ink-400">
                  @{host.username}
                </span>
              )}
            </span>
          </Link>

          {props.kind === "scheduled" && (
            <>
              <div className="inline-flex items-center gap-1.5 text-sm text-white/90">
                <Calendar size={14} className="shrink-0" />
                {scheduledFor ? (
                  <time dateTime={scheduledFor} className="font-semibold">
                    {when ?? "Scheduled"}
                  </time>
                ) : (
                  <span className="font-semibold">Time to be announced</span>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <ReminderToggleButton
                  streamId={props.streamId}
                  initialReminded={props.initialReminded}
                  primary
                />
                <BackToLive />
              </div>
            </>
          )}

          {props.kind === "replay" && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => setReplayOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-4 text-xs font-bold text-black transition hover:bg-ink-200"
              >
                <Play size={13} />
                Watch replay
              </button>
              <BackToLive />
            </div>
          )}

          {props.kind === "ended" && (
            <>
              <p className="text-sm text-ink-300">This space has ended.</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Link
                  href={`/profile/${host.username}/streams`}
                  className="inline-flex h-9 items-center rounded-xl bg-white px-4 text-xs font-bold text-black transition hover:bg-ink-200"
                >
                  More from @{host.username}
                </Link>
                <BackToLive />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Closing the player leaves the permalink for the Live directory, the
          same place a closed live room lands. */}
      {props.kind === "replay" && mounted && replayOpen && (
        <ReplayModal
          title={title}
          recordingUrl={props.recordingUrl}
          poster={backgroundUrl}
          onClose={() => {
            setReplayOpen(false);
            router.replace("/streams");
          }}
        />
      )}
    </div>
  );
}

function BackToLive() {
  return (
    <Link
      href="/streams"
      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-ink-600 px-3.5 text-xs font-bold text-white transition hover:border-white/40 hover:bg-white/5"
    >
      <ArrowLeft size={13} />
      Back to Live
    </Link>
  );
}
