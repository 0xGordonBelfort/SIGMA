"use client";

// Vertical-rail Repost button with a small popover that offers two
// outcomes:
//   • "Repost"    — toggles the reposted state without a caption.
//                   The clip lands on the user's Timeline as a
//                   bare repost (production: POST /api/posts with
//                   `repostedClipId`).
//   • "Quote"     — closes the menu and signals the caller to open
//                   a quote composer where the user can write a
//                   caption before reposting.
//   • "React"     — (optional) closes the menu and signals the
//                   caller to open the Clip Studio in reaction mode
//                   over this clip.
//
// Visual matches the other engagement-rail buttons
// (`<ActionButton>` style: 40px circular icon cell on top, count
// label beneath). Colour goes green when reposted, mirroring the
// timeline `<RepostMenu>` colour for the same state.
//
// The popover positions ABOVE the icon, anchored to the right edge
// of the rail (the rail sits flush with the modal's right edge,
// so a centered popover would clip out of frame). Outside-tap and
// Escape both close it.
//
// `disabled` — a real clip with no backing Post has nothing to repost or
// quote: the button renders greyed with no count and never opens the
// menu (React stays reachable from the rail's own React button).

import { useEffect, useRef, useState } from "react";
import { PictureInPicture2, Quote, Repeat2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  reposted: boolean;
  count: number;
  onRepost: () => void;
  onQuote: () => void;
  onReact?: () => void;
  /** Read-only: greyed, no count, the menu never opens.
   *  `disabledReason` is the tooltip / accessible name explaining why. */
  disabled?: boolean;
  disabledReason?: string;
}

export function ClipRepostMenu({
  reposted,
  count,
  onRepost,
  onQuote,
  onReact,
  disabled = false,
  disabledReason,
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative flex flex-col items-center gap-0.5"
    >
      <button
        type="button"
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (disabled) return;
          setOpen((v) => !v);
        }}
        aria-haspopup={disabled ? undefined : "menu"}
        aria-expanded={disabled ? undefined : open}
        aria-label={disabled ? (disabledReason ?? "Repost unavailable") : "Repost"}
        aria-pressed={disabled ? undefined : reposted}
        className={cn(
          "h-10 w-10 rounded-full bg-black/55 backdrop-blur border border-white/25 inline-flex items-center justify-center transition active:scale-95",
          reposted ? "text-green-400" : "text-white",
          disabled && "opacity-50 cursor-not-allowed active:scale-100"
        )}
      >
        <Repeat2 size={22} />
      </button>
      <span
        className={cn(
          "text-[10px] font-extrabold tabular-nums drop-shadow",
          reposted ? "text-green-400" : "text-white",
          disabled && "opacity-50"
        )}
        style={{ textShadow: "0 1px 3px rgba(0,0,0,0.7)" }}
      >
        {/* No backing row, no number — a 0 would read as a real count. */}
        {disabled ? "—" : formatViewerCount(count)}
      </span>

      {open && !disabled && (
        <div
          role="menu"
          aria-label="Repost options"
          className={cn(
            "absolute z-40 right-0 w-44 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-pop-in",
            onReact ? "-top-[124px]" : "-top-[88px]"
          )}
        >
          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onRepost();
            }}
            className="w-full text-left px-3 py-2 text-sm text-white hover:bg-white/[0.06] inline-flex items-center gap-2"
          >
            <Repeat2 size={14} />
            {reposted ? "Undo repost" : "Repost"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onQuote();
            }}
            className="w-full text-left px-3 py-2 text-sm text-white hover:bg-white/[0.06] inline-flex items-center gap-2"
          >
            <Quote size={14} />
            Quote clip
          </button>
          {onReact && (
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onReact();
              }}
              className="w-full text-left px-3 py-2 text-sm text-white hover:bg-white/[0.06] inline-flex items-center gap-2"
            >
              <PictureInPicture2 size={14} />
              React
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function formatViewerCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
