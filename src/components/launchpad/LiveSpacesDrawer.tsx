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
// ── Round 39: the bubble refinement (the app-wide pattern) ───────────
// One grammar for every surface, in the charcoal ink palette (ink-950
// wells on the ink-800 surface, ink-700 structural borders, white/10
// hairlines, green-400 accent):
//
//   [ ◉ host avatar ][ title            ] [ 👥 1.2K ] [ ● LIVE ]
//   [  green ring   ][ @handle · badges ]             (the join control)
//
// Three deliberate changes from round 38:
//
//  1. NO AUDIO-vs-VIDEO SPLIT. There is no Headphones/Video icon branch,
//     no per-medium room label and no per-medium count word. A room is a
//     LIVE SPACE and the people in it are LISTENERS — one word, everywhere,
//     on the bubbles AND on every button that opens this drawer (SigmaTopBar,
//     CommunitiesTopBar, TokenTradingView, DiamondsLandingPreview).
//     (`media` survives on the types below only because callers outside
//     this file still write it; nothing reads it.)
//  2. THE JOIN BUTTON IS GONE — the LIVE bubble IS the join control. It
//     is a real <button> (own accessible name, own focus ring), a DOM
//     SIBLING of the row-level join target rather than nested inside it,
//     which is the house resolution for "clickable row + control on the
//     row" (never a <button> inside a <button>/<a>).
//  3. EVERY HOST AVATAR CARRIES A GREEN RING + the shared
//     `.sigma-live-pulse-green` halo (globals.css). The ring reads as
//     LIVE, not as decoration — the halo is what tells them apart.
//
// It reads at a glance: WHO is hosting (Avatar — the app-standard
// square-rounded tile, never a circle), the room TITLE, HOW MANY are in
// it (formatCount), and that it is LIVE + joinable (LivePill).

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic, Plus, Search, Users, X } from "lucide-react";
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
  /** Room title. Empty/absent → the bubble prints the neutral "Live Space"
   *  rather than inventing one. */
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
  /** Everyone in the room. ONE word app-wide — "listeners" — regardless of
   *  whether the host is on a mic or a camera. */
  listeners: number;
  /**
   * @deprecated Round 39 removed the audio-vs-video split from every Live
   * Spaces surface; NOTHING renders this any more. It stays on the type
   * (optional) only because callers outside these files still write it —
   * deleting it would be a compile break for them, not a design win.
   */
  media?: "audio" | "video";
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
    // Absent on rooms whose source has no badge data (the real live-rooms
    // endpoint) — BadgeRow then renders nothing and the row stays honest.
    badges: room.badges,
    listeners: room.listeners,
    featured: room.isCreator,
    ticker: room.ticker ?? null,
  };
}

/** A small chip in the meta line — token ticker / creator tag.
 *
 *  NOT a control. It renders inside the row's `pointer-events-none` text
 *  column, so it is unclickable by construction — a STATUS chip, in the
 *  same class as the listener count. BORDERLESS (founder 2026-08-24: the
 *  bubbles carried too many borders) — a plain tinted wash, no ring;
 *  still deliberately NOT a button costume. */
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
        "shrink-0 rounded-full px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wide",
        tone === "green"
          ? "bg-green-400/15 text-green-300"
          : "bg-white/[0.08] text-ink-200"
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
  // No media fork: an untitled room is just a "Live Space" — never a
  // per-medium name.
  const title = data.title?.trim() || "Live Space";
  const listeners = formatCount(data.listeners);
  const joinLabel = `Join ${title} — live space hosted by @${
    data.hostHandle
  }, ${data.listeners.toLocaleString()} listeners`;
  const join = () => onJoin?.(data);

  return (
    // A relative CONTAINER, not a button. The whole-row join target and the
    // LIVE bubble are DOM siblings inside it, so the bubble is never a
    // <button> nested in a <button>/<a> (invalid HTML + the known hydration
    // trap in this repo). Both fire the same onJoin.
    <div
      className={cn(
        "group relative flex w-full items-center rounded-xl text-left transition",
        // Founder 2026-08-24: BORDERLESS two-tone — the audit tiles' exact
        // black→charcoal gradient (the drawer's ink-800 shows through the
        // lighter end) with the hairline inset highlight standing in for
        // the deleted border. Hover lifts the gradient a step; featured
        // rows are told apart by the green halo + Creator chip alone, not
        // a border tint.
        // Founder 2026-08-24 (follow-up): LIGHTER charcoal, not dark
        // black — the two-tone gradient now runs ink-900 → ink-800 so
        // the bubbles read a step lighter while the drawer background
        // behind them stays untouched.
        "bg-gradient-to-b from-ink-900/95 to-ink-800/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]",
        "hover:from-ink-800/95 hover:to-ink-700/60",
        dock ? "gap-3 px-3 py-2.5" : "gap-2.5 px-2.5 py-2",
        className
      )}
      data-testid="live-space-bubble"
    >
      {/* Row-level join target — an absolutely-positioned SIBLING that fills
          the row. Everything else sits above it at z-10; the static content
          is pointer-events-none so a click anywhere on the row lands here.

          It also carries the FULL room title as its `title`, which is how the
          truncated title below stays readable. The obvious fix — putting
          `title` back on the truncating span — does nothing: that span is
          pointer-events-none, and the browser resolves a native tooltip from
          the HIT-TEST target, so a title on a hit-transparent element is
          never consulted. Hovering the title text hit-tests straight through
          to THIS button, so the tooltip belongs here. No new interactive is
          introduced and the row's hit-testing is untouched. */}
      <button
        type="button"
        onClick={join}
        aria-label={joinLabel}
        title={title}
        className="absolute inset-0 z-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70"
      />

      {/* ── WHO — square-rounded avatar, green LIVE ring + shared halo. ──
          Every room in this list is live, so every host gets the ring; the
          `.sigma-live-pulse-green` halo (globals.css) is what makes it read
          as a live signal rather than a decorative outline.

          The halo sits on the WRAPPER and the ring on the Avatar itself,
          deliberately: Tailwind's `ring-*` compiles to box-shadow and the
          pulse ANIMATES box-shadow, so on one element the keyframes win the
          cascade and the ring disappears for the whole cycle. Two elements,
          two box-shadows, both visible. */}
      <span className="pointer-events-none relative z-10 inline-flex shrink-0 rounded-lg sigma-live-pulse-green">
        <Avatar
          src={data.avatarUrl ?? null}
          alt={data.hostName || data.hostHandle}
          size={dock ? 44 : 38}
          className="ring-2 ring-green-400/80"
        />
      </span>

      {/* ── WHAT — title, then the host meta line. ── */}
      <span className="pointer-events-none relative z-10 min-w-0 flex-1">
        <span
          className={cn(
            "block truncate font-bold leading-tight text-white",
            dock ? "text-[13.5px]" : "text-[12.5px]"
          )}
        >
          {title}
        </span>
        <span
          className={cn(
            "mt-1 flex items-center gap-1.5 leading-none",
            dock ? "text-[11.5px]" : "text-[11px]"
          )}
        >
          {/* Founder 2026-08-24: NEVER truncated — the handle owns its
              width (the Creator chip moved to the row's top-right, which
              freed the room). */}
          <span className="shrink-0 whitespace-nowrap font-semibold text-ink-400">
            @{data.hostHandle}
          </span>
          {data.badges && data.badges.length > 0 && (
            <BadgeRow badges={data.badges} size={dock ? 12 : 11} max={2} />
          )}
          {data.ticker && <MetaChip>${data.ticker}</MetaChip>}
        </span>
      </span>

      {/* ── RIGHT COLUMN (founder 2026-08-24): Creator badge TOP-right,
          listeners + LIVE as one bottom-right cluster on a single
          centerline. The column stretches the row's height so the two
          levels pin to its corners. ── */}
      <span
        className={cn(
          "relative z-10 flex shrink-0 flex-col items-end self-stretch",
          data.featured ? "justify-between" : "justify-end"
        )}
      >
        {data.featured && <MetaChip tone="green">Creator</MetaChip>}
        <span
          className={cn(
            "flex shrink-0 items-center",
            dock ? "gap-2.5" : "gap-2"
          )}
        >
        {/* HOW MANY — listeners. One word, no media split. Founder
            2026-08-24: nudged 4px down — optically centers the count
            against the LIVE pill's box. */}
        <span
          className={cn(
            "pointer-events-none inline-flex translate-y-[4px] items-center gap-1 font-bold leading-none tabular-nums text-white",
            dock ? "text-[12px]" : "text-[11.5px]"
          )}
        >
          <Users size={dock ? 12 : 11} className="text-ink-400" />
          {listeners}
          <span className="sr-only"> listeners</span>
        </span>

        {/* THE LIVE BUBBLE — this REPLACED the Join button, so it carries
            the join: real <button>, own accessible name, own focus ring,
            keyboard-operable. Not a decorative badge. */}
        <button
          type="button"
          onClick={join}
          aria-label={`Live now — join ${title}, hosted by @${data.hostHandle}`}
          title={`Join @${data.hostHandle}'s live space`}
          className={cn(
            // rounded-md, not rounded-full: it has to trace LivePill's own
            // corners or the focus ring floats off the control.
            "shrink-0 rounded-md transition",
            "hover:scale-[1.06] active:scale-95",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
          )}
          data-testid="live-space-join"
        >
          {/* LivePill, NOT LiveBadge. LivePill is the app's LIVE indicator —
              black semi-translucent + backdrop-blur, pulsing green dot,
              "Live" — and its own header calls it the single source of truth
              so the hero, cards and thumbnail strip all match (7 call sites).
              LiveBadge is the older hollow green-bordered glowing variant;
              using it here made this dropdown the odd one out. */}
          <LivePill size={dock ? "md" : "sm"} />
          </button>
        </span>
      </span>
    </div>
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
 *  line, the host meta line, the listener count AND the LIVE join bubble
 *  on one row — at 340 the title truncated after ~15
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
    // Below ~416px the panel is WIDER than the viewport, so the clamp below
    // degenerates (min > max) and pins the panel's centre at half a 400px
    // panel — it spanned 8 → 408px at 375 and cut the "+" Start-a-Space
    // button off the right edge. Clamp against the width the panel will
    // ACTUALLY render at (same min() as the inline width below).
    const w = Math.min(PANEL_WIDTH, window.innerWidth - 16);
    const half = w / 2;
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
    <div className="rounded-xl border border-white/10 bg-ink-950 px-4 py-8 text-center">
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
        // Identical to the flat PANEL_WIDTH at >=416px; below that the panel
        // no longer overhangs the viewport (see `measure`).
        width: `min(${PANEL_WIDTH}px, calc(100vw - 16px))`,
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
      {/* Header — X on the left, title centered, "+" (start a space) on the right.
          Both are ACTIONABLE controls, so both wear the app-standard green
          rectangle: bg-green-500 → green-400 on hover, BLACK glyph (green fill
          needs dark ink), rounded-lg corners rather than a pill, and NO glow —
          no shadow-*, no ring at rest. Only the focus-visible ring is a
          box-shadow, and that appears on keyboard focus alone. */}
      <div className="shrink-0 border-b border-ink-700/70 px-3 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-500 text-black transition hover:bg-green-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-800"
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
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-500 text-black transition hover:bg-green-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-800"
          >
            <Plus size={16} />
          </button>
        </div>
        <p className="mt-2 text-center text-[12px] leading-snug text-ink-300">
          <span className="font-bold tabular-nums text-white">
            {formatCount(totalListeners)}
          </span>{" "}
          listeners · {roomCount} live {roomCount === 1 ? "room" : "rooms"} ·{" "}
          <span className="font-bold text-white">
            {isGlobal ? "all tokens" : `$${ticker}`}
          </span>
        </p>
        {/* Round 36: search — filters by space title, host and token. */}
        <div className="mt-2.5 flex h-9 items-center gap-2 rounded-xl border border-ink-700 bg-ink-950 px-2.5 transition focus-within:border-green-400/45">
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
