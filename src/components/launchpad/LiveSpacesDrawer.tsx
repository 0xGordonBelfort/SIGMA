"use client";

// LiveSpacesDrawer — a dropdown that slides DOWN from the "Live Spaces"
// button, listing every live room talking about a token: the creator's
// room (green) pinned at the top, community rooms (blue) below. Each room
// is a bubble with a host avatar, listener count, and a colored badge
// (green = Creator, blue = Community).
//
// It is NOT a bottom sheet: it's anchored just under the button via a
// portal (so the token view's `overflow-hidden` can't clip it) and
// fixed-positioned at the button's rect, sliding down on open. No backdrop
// blur — a light outside-click catch closes it, like a menu.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Headphones, Mic, Plus, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import type { LiveSpaces, LiveSpaceRoom } from "./liveSpaces";

export interface LiveSpacesDrawerProps {
  open: boolean;
  onClose: () => void;
  ticker: string;
  spaces: LiveSpaces;
  /** The button the dropdown anchors under + slides down from. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Join/open a room. Wired to the live modal for now. */
  onJoin?: (room: LiveSpaceRoom) => void;
  /** Start a new space for this token — opens the Create Live Space form
   *  pre-filled (the "+" button in the header). */
  onCreate?: () => void;
}

function RoomBubble({
  room,
  onJoin,
}: {
  room: LiveSpaceRoom;
  onJoin?: (room: LiveSpaceRoom) => void;
}) {
  const creator = room.isCreator;
  // Correct medium icon + label per bubble: headphones for audio, camera for video.
  const MediaIcon = room.media === "video" ? Video : Headphones;
  const mediaLabel = room.media === "video" ? "Live Video" : "Live Audio";
  return (
    <button
      type="button"
      onClick={() => onJoin?.(room)}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition",
        creator
          ? "border-green-400/40 bg-green-500/10 hover:border-green-400/60 hover:bg-green-500/[0.16]"
          : "border-ink-700 bg-white/[0.03] hover:border-ink-600 hover:bg-white/[0.06]"
      )}
    >
      <span className="relative shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={room.avatarUrl || pravatarFor(room.handle, 96)}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className={cn(
            "h-10 w-10 rounded-lg object-cover bg-ink-900 ring-2",
            creator ? "ring-green-400/70" : "ring-blue-400/50"
          )}
        />
        {/* Live presence dot — color-coded to the room type. */}
        <span className="absolute -bottom-1 -right-1 flex h-3 w-3">
          <span
            className={cn(
              "absolute inline-flex h-full w-full animate-ping rounded-full opacity-70",
              creator ? "bg-green-400" : "bg-blue-400"
            )}
          />
          <span
            className={cn(
              "relative inline-flex h-3 w-3 rounded-full ring-2 ring-ink-800",
              creator ? "bg-green-400" : "bg-blue-400"
            )}
          />
        </span>
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-extrabold text-white">
            @{room.handle}
          </span>
          {/* Badge — green for the creator, blue for community. */}
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide ring-1 ring-inset",
              creator
                ? "bg-green-500/15 text-green-300 ring-green-400/40"
                : "bg-blue-500/15 text-blue-300 ring-blue-400/40"
            )}
          >
            {creator ? "Creator" : "Community"}
          </span>
        </div>
        {/* "Live Audio" / "Live Video" label. */}
        <div className="mt-0.5 truncate text-[11px] font-semibold text-ink-400">
          {mediaLabel}
        </div>
      </div>

      {/* Listener / viewer count — medium icon + number, no black circle. */}
      <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-bold tabular-nums text-white">
        <MediaIcon size={13} className="text-ink-300" />
        {room.listeners.toLocaleString()}
      </span>
    </button>
  );
}

export function LiveSpacesDrawer({
  open,
  onClose,
  ticker,
  spaces,
  anchorRef,
  onJoin,
  onCreate,
}: LiveSpacesDrawerProps) {
  const [mounted, setMounted] = useState(false);
  const [entered, setEntered] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  // Anchor the dropdown just under the button, centered on it.
  const measure = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ top: r.bottom + 8, left: r.left + r.width / 2 });
  }, [anchorRef]);

  useEffect(() => {
    if (!open) {
      setEntered(false);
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

  const { creator, community, totalListeners } = spaces;
  const roomCount = (creator ? 1 : 0) + community.length;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={`Live Spaces for ${ticker}`}
      style={{
        top: pos.top,
        left: pos.left,
        maxHeight: "min(62vh, 540px)",
        boxShadow: [
          "0 24px 64px -12px rgba(0, 0, 0, 0.8)",
          "0 0 0 1px rgba(255, 255, 255, 0.04)",
          "0 0 32px -8px rgba(74, 222, 128, 0.18)",
        ].join(", "),
      }}
      className={cn(
        "fixed z-[320] flex w-[340px] origin-top -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-800",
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
            aria-label="Start a Live Space for this token"
            title="Start a Live Space for this token"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink-700/60 bg-ink-900/60 text-white transition hover:border-ink-600 hover:bg-ink-700"
          >
            <Plus size={16} />
          </button>
        </div>
        <p className="mt-2 text-center text-[12px] leading-snug text-ink-300">
          <span className="font-bold tabular-nums text-white">
            {totalListeners.toLocaleString()}
          </span>{" "}
          listening · {roomCount} live {roomCount === 1 ? "room" : "rooms"} ·{" "}
          <span className="font-bold text-white">${ticker}</span>
        </p>
      </div>

      {/* Rooms */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {creator && (
          <div className="space-y-1.5">
            <div className="px-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-green-300/80">
              Creator
            </div>
            <RoomBubble room={creator} onJoin={onJoin} />
          </div>
        )}

        {community.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-blue-300/80">
              Community · {community.length}
            </div>
            <div className="space-y-1.5">
              {community.map((r, i) => (
                <RoomBubble key={`${r.handle}-${i}`} room={r} onJoin={onJoin} />
              ))}
            </div>
          </div>
        )}

        {!creator && community.length === 0 && (
          <div className="rounded-xl border border-ink-700 bg-white/[0.02] px-4 py-8 text-center">
            <p className="text-[13px] text-ink-300">No live rooms yet.</p>
            <p className="mt-1 text-[12px] text-ink-500">
              Be the first to start one for ${ticker}.
            </p>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
