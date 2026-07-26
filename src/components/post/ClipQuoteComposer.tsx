"use client";

// Quote-clip composer.
//
// Opens above the clip viewer when the user picks "Quote clip"
// from the repost menu. Layout matches the other compact desktop
// modals (centered ink-950 sheet, X close, single-line caption
// input, big primary CTA). The caller's async `onSubmit` performs
// the REAL publish (POST /api/posts with `quotedPostId` + `body:
// caption`); the composer shows the real pending state, closes on
// resolve, and stays open with an inline error on reject so the
// caption is never lost (same contract MarketQuoteComposer runs).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Quote, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";
import { cssUrl } from "@/lib/streams/format";

interface ClipQuoteSource {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl: string;
  authorBadges?: UserBadge[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Clip metadata used to render the inline preview pill so the
   *  user sees what they're quoting. */
  clip: ClipQuoteSource;
  /** Called with the trimmed caption when the user posts — the
   *  caller owns the real POST /api/posts roundtrip (and any
   *  optimistic UI bumps on success, e.g. flipping `reposted` to
   *  true). The composer closes on resolve and stays open with an
   *  inline error on reject (the caption is preserved). */
  onSubmit: (caption: string) => Promise<void>;
}

const CAPTION_MAX = 280;

export function ClipQuoteComposer({
  open,
  onClose,
  clip,
  onSubmit,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [caption, setCaption] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setMounted(true), []);

  // Reset state every time the modal opens — no stale draft from
  // a previous quote attempt.
  useEffect(() => {
    if (!open) return;
    setCaption("");
    setPosting(false);
    setError(null);
    // Focus the textarea on the next tick so the user can start
    // typing immediately. Safe here (unlike in the comments
    // sheet) because the modal is conditionally mounted on
    // `open`, so focus only fires when it's actually visible.
    requestAnimationFrame(() => captionRef.current?.focus());
  }, [open]);

  // Esc-to-close + body scroll lock while open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    // This shell is lg-gated — below the breakpoint the whole modal
    // (close button included) is hidden while this lock keeps the page
    // unscrollable. Close on the breakpoint change so a resize/rotate
    // can't strand the user behind invisible UI (same guard as the clip
    // reel + viewer modals).
    const mq = window.matchMedia("(min-width: 1024px)");
    const onBreakpoint = () => {
      if (!mq.matches) onClose();
    };
    mq.addEventListener("change", onBreakpoint);
    onBreakpoint();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      mq.removeEventListener("change", onBreakpoint);
    };
  }, [open, onClose]);

  function handlePost() {
    if (posting) return;
    setPosting(true);
    setError(null);
    const trimmed = caption.trim();
    // Real async submit (the caller POSTs /api/posts): close only on
    // success; a rejection keeps the composer open with the caption
    // intact so nothing is lost. (Grammar: MarketQuoteComposer.)
    onSubmit(trimmed)
      .then(() => {
        setPosting(false);
        onClose();
      })
      .catch((e) => {
        setPosting(false);
        setError(
          e instanceof Error && e.message
            ? e.message
            : "Couldn't submit — try again."
        );
      });
  }

  if (!mounted || !open) return null;

  return createPortal(
    // Rendered at EVERY viewport — /clips (this composer's reel host) is
    // the designated sub-lg surface and its repost menu offers "Quote
    // clip" there too. An lg-only `hidden` here opened an invisible
    // modal below 1024px: the open-effect still locked body scroll and
    // focused the unseeable textarea, with no touch path to dismiss.
    // The compact max-w-md sheet already fits narrow viewports (px-4
    // gutter), and the backdrop + X give touch users a close path.
    <div
      className="fixed inset-0 z-[160] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Quote clip"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/85 backdrop-blur-sm cursor-default"
      />

      <div
        className="relative w-full max-w-md rounded-2xl border border-ink-700 bg-ink-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-ink-800">
          <div className="inline-flex items-center gap-2">
            <Quote size={14} className="text-green-300" />
            <h2 className="text-sm font-extrabold text-white tracking-tight">
              Quote clip
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-7 w-7 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-200 transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3">
          <textarea
            ref={captionRef}
            value={caption}
            onChange={(e) =>
              setCaption(e.target.value.slice(0, CAPTION_MAX))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handlePost();
              }
            }}
            placeholder="Add a comment…"
            rows={3}
            maxLength={CAPTION_MAX}
            aria-label="Quote caption"
            className="w-full resize-none rounded-xl bg-ink-900 border border-ink-700 px-3 py-2 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
          />

          {/* Inline preview of the clip being quoted — mirrors
              what the timeline post will render once published. */}
          <div className="flex items-center gap-2.5 rounded-xl border border-ink-700 bg-ink-900/60 p-2.5">
            <div
              className="h-12 w-12 rounded-lg shrink-0 bg-cover bg-center bg-ink-800"
              style={
                clip.thumbnailUrl
                  ? { backgroundImage: cssUrl(clip.thumbnailUrl) }
                  : undefined
              }
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <Avatar
                  src={clip.authorAvatarUrl}
                  alt={clip.authorUsername}
                  size={16}
                  className="shrink-0 ring-1 ring-black"
                />
                <span className="text-[12px] font-extrabold text-white truncate">
                  {clip.authorDisplayName}
                </span>
                {clip.authorBadges && clip.authorBadges.length > 0 && (
                  <BadgeRow
                    badges={clip.authorBadges}
                    size={11}
                    max={1}
                  />
                )}
              </div>
              <p className="text-[12px] text-ink-200 leading-snug line-clamp-2 mt-0.5">
                {clip.title}
              </p>
            </div>
          </div>
        </div>

        {/* Inline submit error — same grammar as MarketQuoteComposer. */}
        {error && (
          <p className="px-4 pb-1 text-[11px] font-bold text-rose-300">
            {error}
          </p>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-ink-800">
          <span
            className={cn(
              "text-[11px] tabular-nums font-semibold",
              caption.length >= CAPTION_MAX - 20
                ? "text-orange-300"
                : "text-ink-500"
            )}
          >
            {caption.length}/{CAPTION_MAX}
          </span>
          <button
            type="button"
            onClick={handlePost}
            disabled={posting}
            className={cn(
              "inline-flex items-center gap-1.5 px-4 h-9 rounded-full text-sm font-extrabold tracking-wide transition",
              "bg-green-500 text-white hover:bg-green-400 disabled:opacity-60 disabled:cursor-not-allowed"
            )}
          >
            {posting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                Posting…
              </>
            ) : (
              <>Quote &amp; Post</>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
