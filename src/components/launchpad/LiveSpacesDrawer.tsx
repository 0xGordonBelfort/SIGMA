"use client";

// LiveSpacesDrawer — a dropdown that slides DOWN from the "Live Spaces"
// button, listing every live room talking about a token: the creator's
// room (green) pinned at the top, community rooms below. Each row is a
// LiveSpaceBubble (see below) — the SHARED bubble the Docking Station's
// LiveSpacesModule renders too, so the two surfaces cannot drift.
//
// It is NOT a bottom sheet: it's anchored just under the button via a
// portal (so the token view's `overflow-hidden` can't clip it) and
// fixed-positioned at the button's rect, sliding down on open. No backdrop
// blur — a light outside-click catch closes it, like a menu.
//
// ── Round 38 (item 13): the bubble redesign ──────────────────────────
// One grammar for both surfaces, in the app palette (ink-950 wells,
// white/10 hairlines, green-400 accent — the blue "community" tint is
// gone; a room is either the creator's, which carries the green accent,
// or neutral):
//
//   [ square-rounded host avatar ][ title            ] [ ● Live ] [ JOIN ]
//   [   + audio/video corner tag ][ @handle · badges ] [ 🎧 1.2K]
//
// It reads at a glance: WHO is hosting (Avatar — the app-standard
// square-rounded tile, never a circle), the room TITLE, that it is LIVE
// (the canonical LivePill), and HOW MANY are in it (formatCount).

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Headphones, Mic, Plus, Search, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { LivePill } from "@/components/streams/LivePill";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { formatCount } from "@/lib/streams/format";
import type { LiveSpaces, LiveSpaceRoom } from "./liveSpaces";

/* ────────────────────────────────────────────────────────────────────
 *  The shared bubble
 * ──────────────────────────────────────────────────────────────────── */

/** The ONE shape a live-space bubble renders from. Both surfaces adapt
 *  their own payload into this (see `roomToBubble` here and
 *  `liveSpaceCardToBubble` in the dock module) so the drawer's
 *  LiveSpaceRoom and the dock's LiveSpaceCardData can never produce two
 *  different-looking rows. */
export interface LiveSpaceBubbleData {
  /** Join target — the stream id where one exists. Callers decide what to
   *  do with it (openRoom on the dock surface, the drawer's onJoin). */
  id: string;
  /** Room title. Empty/absent → the bubble prints the honest media label
   *  ("Live audio" / "Live video") rather than inventing one. */
  title?: string | null;
  /** Host @handle without the leading @. */
  hostHandle: string;
  /** Host display name, when known — used for the avatar's alt/initial. */
  hostName?: string | null;
  hostUserId?: string;
  avatarUrl?: string | null;
  /** Host badges, when the surface has them. Rendered through the
   *  canonical BadgeRow; an empty array renders nothing. */
  badges?: UserBadge[];
  listeners: number;
  media: "audio" | "video";
  /** The token creator's own room — carries the green accent + tag. */
  featured?: boolean;
  /** Token the room is about, when known ("$SIGMA" chip). */
  ticker?: string | null;
}

/** Adapt a drawer room into the shared bubble shape. Scoped (per-token)
 *  rooms carry no ticker of their own and get no ticker chip — the
 *  drawer header already names the token. */
export function roomToBubble(room: LiveSpaceRoom): LiveSpaceBubbleData {
  return {
    id: room.streamId ?? `space-${room.handle}`,
    title: room.title ?? null,
    hostHandle: room.handle,
    hostName: room.displayName ?? null,
    avatarUrl: room.avatarUrl ?? null,
    listeners: room.listeners,
    media: room.media,
    featured: room.isCreator,
    ticker: room.ticker ?? null,
  };
}

/** A small chip in the meta line — token ticker / creator tag. */
function MetaChip({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "green";
}) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wide ring-1 ring-inset",
        tone === "green"
          ? "bg-green-400/12 text-green-300 ring-green-400/40"
          : "bg-white/[0.06] text-ink-200 ring-white/15"
      )}
    >
      {children}
    </span>
  );
}

export function LiveSpaceBubble({
  data,
  density = "drawer",
  onJoin,
  className,
}: {
  data: LiveSpaceBubbleData;
  /** "drawer" — the 400px top-bar dropdown. "dock" — the 520px Docking
   *  Station column, where everything steps up one notch. */
  density?: "drawer" | "dock";
  onJoin?: (data: LiveSpaceBubbleData) => void;
  className?: string;
}) {
  const dock = density === "dock";
  const MediaIcon = data.media === "video" ? Video : Headphones;
  const mediaLabel = data.media === "video" ? "Live video" : "Live audio";
  const title = data.title?.trim() || mediaLabel;
  const listeners = formatCount(data.listeners);

  return (
    // A single <button> — the whole bubble joins. The JOIN pill is a
    // <span>, never a nested button (the house guard against the
    // nested-button hydration warning).
    <button
      type="button"
      onClick={() => onJoin?.(data)}
      aria-label={`Join ${title} — live ${data.media} room hosted by @${data.hostHandle}, ${listeners} listening`}
      className={cn(
        "group flex w-full items-center rounded-xl border text-left transition",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
        data.featured
          ? "border-green-400/35 bg-green-400/[0.07] hover:border-green-400/60 hover:bg-green-400/[0.12]"
          : "border-white/10 bg-ink-950/70 hover:border-white/20 hover:bg-white/[0.06]",
        dock ? "gap-3 px-3 py-2.5" : "gap-2.5 px-2.5 py-2",
        className
      )}
    >
      {/* ── WHO — square-rounded avatar + the medium tag. ── */}
      <span className="relative shrink-0">
        <Avatar
          src={data.avatarUrl ?? null}
          alt={data.hostName || data.hostHandle}
          size={dock ? 44 : 38}
          className={cn(
            "ring-1",
            data.featured ? "ring-green-400/55" : "ring-white/10"
          )}
        />
        <span
          aria-hidden
          title={mediaLabel}
          className={cn(
            "absolute -bottom-1 -right-1 inline-flex items-center justify-center rounded-md bg-ink-950 ring-1 ring-white/15",
            dock ? "h-[18px] w-[18px]" : "h-4 w-4"
          )}
        >
          <MediaIcon size={dock ? 10 : 9} className="text-green-400" />
        </span>
      </span>

      {/* ── WHAT — title, then the host meta line. ── */}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate font-bold leading-tight text-white",
            dock ? "text-[13.5px]" : "text-[12.5px]"
          )}
          title={title}
        >
          {title}
        </span>
        <span
          className={cn(
            "mt-1 flex items-center gap-1.5 leading-none",
            dock ? "text-[11.5px]" : "text-[11px]"
          )}
        >
          <span className="truncate font-semibold text-ink-400">
            @{data.hostHandle}
          </span>
          {data.badges && data.badges.length > 0 && (
            <BadgeRow badges={data.badges} size={dock ? 12 : 11} max={2} />
          )}
          {data.ticker && <MetaChip>${data.ticker}</MetaChip>}
          {data.featured && <MetaChip tone="green">Creator</MetaChip>}
        </span>
      </span>

      {/* ── STATUS — live indicator over the audience count. ── */}
      <span className="flex shrink-0 flex-col items-end gap-1.5">
        <LivePill size="sm" />
        <span
          className={cn(
            "inline-flex items-center gap-1 font-bold tabular-nums text-white",
            dock ? "text-[12px]" : "text-[11.5px]"
          )}
          title={`${data.listeners.toLocaleString()} ${
            data.media === "video" ? "watching" : "listening"
          }`}
        >
          <MediaIcon size={dock ? 12 : 11} className="text-ink-400" />
          {listeners}
        </span>
      </span>

      {/* ── JOIN — the affordance. Always visible in the dock column
          (where there is room for it), hover/focus-lit in both. ── */}
      <span
        className={cn(
          "shrink-0 rounded-lg border font-extrabold uppercase tracking-wide transition",
          "border-white/12 bg-white/[0.04] text-ink-300",
          "group-hover:border-green-400/60 group-hover:bg-green-400/15 group-hover:text-green-300",
          dock ? "px-2.5 py-1.5 text-[11px]" : "px-2 py-1 text-[10px]"
        )}
      >
        Join
      </span>
    </button>
  );
}

/* ────────────────────────────────────────────────────────────────────
 *  The drawer
 * ──────────────────────────────────────────────────────────────────── */

export interface LiveSpacesDrawerProps {
  open: boolean;
  onClose: () => void;
  ticker: string;
  spaces: LiveSpaces;
  /** Round 36 (item 4): GLOBAL mode — the drawer lists ALL live spaces
   *  (a flat, ticker-tagged list) instead of one token's creator/
   *  community split. Provided by the header-global open; the expanded
   *  trading views omit it and keep the scoped `spaces` listing. */
  globalRooms?: LiveSpaceRoom[] | null;
  /** The button the dropdown anchors under + slides down from. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Join/open a room. Wired to the live-room controller by the caller
   *  (see TopBarContext's onJoin — the canonical openRoom call). */
  onJoin?: (room: LiveSpaceRoom) => void;
  /** Start a new space for this token — opens the Create Live Space form
   *  pre-filled (the "+" button in the header). */
  onCreate?: () => void;
}

/** Panel width. 400 (was 340): the redesigned bubble carries a title
 *  line, the host meta line, the live pill, the count AND the join
 *  affordance on one row — at 340 the title truncated after ~15
 *  characters. Applied as an inline width (not a class) so the
 *  edge-clamp in `measure` below can never drift from the real width. */
const PANEL_WIDTH = 400;

/** Section label above a run of bubbles. Green for the creator's own
 *  room, neutral for everything else. */
function SectionLabel({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "green";
}) {
  return (
    <div
      className={cn(
        "px-1 text-[10px] font-extrabold uppercase tracking-[0.14em]",
        tone === "green" ? "text-green-300/80" : "text-ink-400"
      )}
    >
      {children}
    </div>
  );
}

export function LiveSpacesDrawer({
  open,
  onClose,
  ticker,
  spaces,
  globalRooms,
  anchorRef,
  onJoin,
  onCreate,
}: LiveSpacesDrawerProps) {
  const [mounted, setMounted] = useState(false);
  const [entered, setEntered] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Round 36: free-text search over the listed rooms (title/host/token).
  const [query, setQuery] = useState("");

  useEffect(() => setMounted(true), []);

  // Anchor the dropdown just under the button, centered on it — then
  // CLAMP so the panel stays fully on screen. The top bar's Live Spaces
  // button sits ~200px from the right edge, which is exactly half the
  // 400px panel: without this, the widened drawer hangs off the viewport
  // at the 1440px breakpoint.
  const measure = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const half = PANEL_WIDTH / 2;
    const min = half + 8;
    const max = Math.max(min, window.innerWidth - half - 8);
    const center = r.left + r.width / 2;
    setPos({
      top: r.bottom + 8,
      left: Math.min(Math.max(center, min), max),
    });
  }, [anchorRef]);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      setQuery("");
      return;
    }
    measure();
    // setTimeout (not rAF) so the enter transition still fires when the tab
    // isn't focused/visible (rAF is paused for hidden documents).
    const t = window.setTimeout(() => setEntered(true), 20);
    const onMove = () => measure();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, measure, onClose]);

  // Outside-click closes it — no blocking backdrop, just like a menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (anchorRef.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, onClose, anchorRef]);

  if (!mounted || !open || !pos) return null;

  // Round 36: global vs scoped listing + the shared search filter.
  const isGlobal = globalRooms != null;
  const q = query.trim().toLowerCase();
  const matches = (r: LiveSpaceRoom) =>
    !q ||
    r.handle.toLowerCase().includes(q) ||
    (r.displayName ?? "").toLowerCase().includes(q) ||
    (r.title ?? "").toLowerCase().includes(q) ||
    // Scoped rooms carry no ticker — the drawer's token stands in.
    (r.ticker ?? ticker).toLowerCase().includes(q);

  const { creator, community } = spaces;
  const filteredGlobal = isGlobal ? globalRooms.filter(matches) : [];
  const filteredCreator = !isGlobal && creator && matches(creator) ? creator : null;
  const filteredCommunity = !isGlobal ? community.filter(matches) : [];
  const totalListeners = isGlobal
    ? globalRooms.reduce((sum, r) => sum + r.listeners, 0)
    : spaces.totalListeners;
  const roomCount = isGlobal
    ? globalRooms.length
    : (creator ? 1 : 0) + community.length;

  // No ticker fallback here on purpose: in SCOPED mode every room is about
  // the token the header already names, so a $TICKER chip on each row is
  // pure repetition. Global rooms carry their own ticker and keep the chip.
  const bubble = (r: LiveSpaceRoom) => roomToBubble(r);

  const emptyState = (
    <div className="rounded-xl border border-white/10 bg-ink-950/60 px-4 py-8 text-center">
      <p className="text-[13px] text-ink-300">
        {q ? `No spaces match "${query.trim()}".` : "No live rooms yet."}
      </p>
      {!q && (
        <p className="mt-1 text-[12px] text-ink-500">
          {isGlobal
            ? "Be the first to start one."
            : `Be the first to start one for $${ticker}.`}
        </p>
      )}
    </div>
  );

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={isGlobal ? "Live Spaces — all rooms" : `Live Spaces for ${ticker}`}
      style={{
        top: pos.top,
        left: pos.left,
        width: PANEL_WIDTH,
        maxHeight: "min(62vh, 540px)",
        boxShadow: [
          "0 24px 64px -12px rgba(0, 0, 0, 0.8)",
          "0 0 0 1px rgba(255, 255, 255, 0.04)",
          "0 0 32px -8px rgba(74, 222, 128, 0.18)",
        ].join(", "),
      }}
      className={cn(
        "fixed z-[320] flex origin-top -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-800",
        "transition duration-200 ease-out",
        entered ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"
      )}
    >
      {/* Header — X on the left, title centered, "+" (start a space) on the right. */}
      <div className="shrink-0 border-b border-ink-700/70 px-3 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink-700/60 bg-ink-900/60 text-ink-300 transition hover:border-ink-600 hover:bg-ink-700 hover:text-white"
          >
            <X size={15} />
          </button>
          <h2 className="flex flex-1 items-center justify-center gap-1.5 text-[15px] font-extrabold tracking-tight text-white">
            <Mic size={15} className="text-green-300" />
            Live Spaces
          </h2>
          <button
            type="button"
            onClick={() => onCreate?.()}
            aria-label={
              isGlobal ? "Start a Live Space" : "Start a Live Space for this token"
            }
            title={
              isGlobal ? "Start a Live Space" : "Start a Live Space for this token"
            }
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink-700/60 bg-ink-900/60 text-white transition hover:border-ink-600 hover:bg-ink-700"
          >
            <Plus size={16} />
          </button>
        </div>
        <p className="mt-2 text-center text-[12px] leading-snug text-ink-300">
          <span className="font-bold tabular-nums text-white">
            {formatCount(totalListeners)}
          </span>{" "}
          listening · {roomCount} live {roomCount === 1 ? "room" : "rooms"} ·{" "}
          <span className="font-bold text-white">
            {isGlobal ? "all tokens" : `$${ticker}`}
          </span>
        </p>
        {/* Round 36: search — filters by space title, host and token. */}
        <div className="mt-2.5 flex h-9 items-center gap-2 rounded-xl border border-ink-700 bg-ink-900/70 px-2.5 transition focus-within:border-green-400/45">
          <Search size={13} className="shrink-0 text-ink-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isGlobal ? "Search spaces, hosts, tokens…" : "Search spaces + hosts…"
            }
            aria-label="Search live spaces"
            data-testid="spaces-search"
            className="w-full bg-transparent text-[12.5px] font-medium text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Rooms */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {isGlobal ? (
          filteredGlobal.length > 0 ? (
            <div className="space-y-1.5" data-testid="spaces-global-list">
              <SectionLabel tone="green">
                All live spaces · {filteredGlobal.length}
              </SectionLabel>
              <div className="space-y-1.5">
                {filteredGlobal.map((r, i) => (
                  <LiveSpaceBubble
                    key={`${r.handle}-${r.ticker}-${i}`}
                    data={bubble(r)}
                    onJoin={() => onJoin?.(r)}
                  />
                ))}
              </div>
            </div>
          ) : (
            emptyState
          )
        ) : (
          <>
            {filteredCreator && (
              <div className="space-y-1.5">
                <SectionLabel tone="green">Creator</SectionLabel>
                <LiveSpaceBubble
                  data={bubble(filteredCreator)}
                  onJoin={() => onJoin?.(filteredCreator)}
                />
              </div>
            )}

            {filteredCommunity.length > 0 && (
              <div className="space-y-1.5">
                <SectionLabel>
                  Community · {filteredCommunity.length}
                </SectionLabel>
                <div className="space-y-1.5">
                  {filteredCommunity.map((r, i) => (
                    <LiveSpaceBubble
                      key={`${r.handle}-${i}`}
                      data={bubble(r)}
                      onJoin={() => onJoin?.(r)}
                    />
                  ))}
                </div>
              </div>
            )}

            {!filteredCreator && filteredCommunity.length === 0 && emptyState}
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
