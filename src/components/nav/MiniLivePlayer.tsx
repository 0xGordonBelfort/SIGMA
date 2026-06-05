"use client";

// Compact "mini" live-room player rendered inside the desktop right
// sidebar. Mirrors the mobile live-room layout's identity at a glance
// — LIVE pill, host info, audience grid, last few chat lines, action
// row — but at a fraction of the surface area so the user can keep
// listening while they browse the rest of the app.
//
// Data: all mock for design review (uses MOCK_LIVE_SPACES + the rest
// of the persona fixtures). Production wiring: swap the inline
// fixtures for a real Stream + LiveKit subscription using `spaceId`.

import Link from "next/link";
import {
  ChevronUp,
  Headphones,
  Heart,
  MessageCircle,
  Mic,
  MicOff,
  X,
} from "lucide-react";
import {
  MOCK_LIVE_SPACES,
  PERSONAS,
  truncateLiveTitle,
  type MockPersona,
} from "@/lib/mock-content";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { useMiniLive } from "./MiniLiveContext";

interface MiniLivePlayerProps {
  spaceId: string;
  /** When true, render a small × in the top-right that closes the
   *  player (clears the active space). Defaults to true. */
  closable?: boolean;
}

export function MiniLivePlayer({
  spaceId,
  closable = true,
}: MiniLivePlayerProps) {
  const { setActiveSpaceId } = useMiniLive();
  const space = MOCK_LIVE_SPACES.find((s) => s.id === spaceId);
  if (!space) return null;

  // Audience tile pool — 8 personas reused across the room. Skip
  // anyone already on stage so the audience grid feels like a real
  // overflow of listeners rather than a duplicate row.
  const stageHandles = new Set(space.hosts.map((h) => h.username));
  const audience: MockPersona[] = PERSONAS.filter(
    (p) => !stageHandles.has(p.username)
  ).slice(0, 6);

  // Mock chat — 4 short lines so the player feels alive without
  // taking up the whole rail.
  const chatLines: { author: MockPersona; body: string }[] = [
    { author: PERSONAS[1], body: "What's the deal flow looking like this month?" },
    { author: PERSONAS[2], body: "First mover advantage isn't real anymore — distribution is" },
    { author: PERSONAS[5], body: "+1, the moat shifted in 2023" },
    { author: PERSONAS[7], body: "🚀🚀🚀" },
  ];

  return (
    <section
      className="rounded-2xl border border-green-500/40 bg-ink-800 overflow-hidden flex flex-col"
      style={{
        boxShadow:
          "0 0 8px rgba(74, 222, 128, 0.18), 0 8px 24px rgba(0, 0, 0, 0.45)",
      }}
      aria-label="Mini live player"
    >
      {/* ── Header ───────────────────────────────────────────────── */}
      <div className="relative">
        {space.backgroundUrl && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={space.backgroundUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 w-full h-full object-cover opacity-60"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/55 to-black/85" />
        <div className="relative px-3 pt-3 pb-2.5">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ink-800/85 backdrop-blur border border-white/30 text-white text-[10px] font-extrabold tracking-widest"
              style={{
                boxShadow:
                  "0 0 6px rgba(74, 222, 128, 0.55), 0 0 12px rgba(74, 222, 128, 0.3)",
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
                style={{
                  boxShadow:
                    "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
                }}
              />
              LIVE
            </span>
            <span className="text-[10px] uppercase tracking-wider text-ink-200 font-bold">
              {space.mode === "AUDIO" ? "Audio space" : "Video room"}
            </span>
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-white tabular-nums font-bold">
              <Headphones size={11} />
              {space.listenerEstimate.toLocaleString()}
            </span>
            {closable && (
              <button
                type="button"
                onClick={() => setActiveSpaceId(null)}
                aria-label="Close mini player"
                className="ml-1 h-6 w-6 inline-flex items-center justify-center rounded-full text-ink-300 hover:text-white hover:bg-ink-800/70 transition"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <h3
            className="mt-1.5 text-[14px] font-extrabold text-white leading-snug whitespace-nowrap overflow-hidden text-ellipsis drop-shadow"
            title={space.title}
          >
            {truncateLiveTitle(space.title)}
          </h3>
        </div>
      </div>

      {/* ── Stage hosts ─────────────────────────────────────────── */}
      <div className="px-3 pt-3 pb-2 border-b border-ink-700/60">
        <div className="text-[10px] uppercase tracking-widest text-ink-400 font-extrabold mb-2">
          On stage
        </div>
        <div className="grid grid-cols-3 gap-2">
          {space.hosts.slice(0, 3).map((h) => (
            <StageTile
              key={h.id}
              avatarUrl={h.avatarUrl}
              username={h.username}
              displayName={h.displayName ?? h.username}
              isHost={h.username === space.creator.username}
              micOn
            />
          ))}
        </div>
      </div>

      {/* ── Audience ─────────────────────────────────────────────── */}
      <div className="px-3 pt-3 pb-2 border-b border-ink-700/60">
        <div className="text-[10px] uppercase tracking-widest text-ink-400 font-extrabold mb-2">
          Audience · {space.listenerEstimate.toLocaleString()}
        </div>
        <div className="grid grid-cols-4 gap-2">
          {audience.map((p) => (
            <AudienceTile key={p.id} persona={p} />
          ))}
        </div>
      </div>

      {/* ── Chat preview ────────────────────────────────────────── */}
      <div className="px-3 pt-2.5 pb-3 border-b border-ink-700/60">
        <div className="text-[10px] uppercase tracking-widest text-ink-400 font-extrabold mb-2 inline-flex items-center gap-1.5">
          <MessageCircle size={10} />
          Live chat
        </div>
        <ul className="space-y-1.5 max-h-32 overflow-hidden">
          {chatLines.map((c, i) => (
            <li key={i} className="text-[12px] leading-tight">
              <span className="font-extrabold text-white">
                @{c.author.username}
              </span>
              <span className="ml-1.5 text-ink-200">{c.body}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* ── Action row ──────────────────────────────────────────── */}
      <div className="px-3 py-2.5 flex items-center gap-2">
        <button
          type="button"
          aria-label="Mute / unmute"
          className="h-9 w-9 rounded-full border border-ink-600 hover:border-white inline-flex items-center justify-center text-white bg-ink-800/60 hover:bg-ink-700 transition"
        >
          <Mic size={14} />
        </button>
        <button
          type="button"
          aria-label="Send a heart"
          className="h-9 w-9 rounded-full border border-ink-600 hover:border-pink-400 inline-flex items-center justify-center text-pink-300 bg-ink-800/60 hover:bg-ink-700 transition"
        >
          <Heart size={14} fill="currentColor" />
        </button>
        <Link
          href={`/streams/${space.id}`}
          className="ml-auto inline-flex items-center gap-1 px-3 h-9 rounded-full bg-white text-black text-[12px] font-extrabold hover:bg-ink-200 transition"
          aria-label="Open the full live room"
        >
          <ChevronUp size={14} />
          Open
        </Link>
      </div>
    </section>
  );
}

/* ─── Tile primitives ────────────────────────────────────────────── */

function StageTile({
  avatarUrl,
  username,
  displayName,
  isHost,
  micOn,
}: {
  avatarUrl: string | null;
  username: string;
  displayName: string;
  isHost: boolean;
  micOn?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className="relative w-full aspect-square rounded-xl overflow-hidden bg-ink-800 ring-2 ring-green-500/70"
        style={{
          boxShadow:
            "0 0 6px rgba(74, 222, 128, 0.45), 0 0 14px rgba(74, 222, 128, 0.22)",
        }}
      >
        {avatarUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={avatarUrl}
            alt={displayName}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 inline-flex items-center justify-center text-white font-extrabold text-base bg-ink-700">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
        )}
        {micOn === false && (
          <span className="absolute bottom-1 right-1 h-4 w-4 rounded-full bg-black/80 inline-flex items-center justify-center">
            <MicOff size={9} className="text-red-400" />
          </span>
        )}
      </div>
      <div className="text-[10px] font-extrabold text-white truncate w-full text-center leading-tight">
        @{truncate(username)}
      </div>
      <div className="text-[8px] uppercase tracking-widest font-extrabold text-white -mt-0.5 leading-none">
        {isHost ? "Host" : "Co-host"}
      </div>
    </div>
  );
}

function AudienceTile({ persona }: { persona: MockPersona }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative w-full aspect-square rounded-lg overflow-hidden bg-ink-800 ring-1 ring-white/15">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={persona.avatarUrl}
          alt={persona.displayName}
          className="w-full h-full object-cover"
        />
      </div>
      <div className="text-[9px] font-bold text-white truncate w-full text-center leading-tight">
        @{truncate(persona.username)}
      </div>
      {persona.badges.length > 0 && (
        <BadgeRow badges={persona.badges} size={9} max={1} />
      )}
    </div>
  );
}

/** @handle truncator for the mini-live-player host pill — same rule
 *  as `truncateHandle` in MobileLiveLayout: keep ≤5 chars in full,
 *  ellipsise anything longer. Bumped from 4 → 5 in lockstep with
 *  the speaker-tile change so a 5-letter handle that fits in the
 *  full-screen room ALSO fits in the mini player without an
 *  ellipsis — the two surfaces of the same room read consistently. */
function truncate(handle: string): string {
  return handle.length > 5 ? `${handle.slice(0, 5)}…` : handle;
}
