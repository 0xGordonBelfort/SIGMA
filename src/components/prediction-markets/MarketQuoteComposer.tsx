"use client";

// MarketQuoteComposer — quote-post composer for prediction markets.
//
// Modeled after src/components/post/ClipQuoteComposer.tsx so the
// quote-flow UX is consistent across timeline clips and prediction
// markets. Opens above the ExpandedMarketModal when the user picks
// "Quote post" from the repost dropdown. Single-line caption input
// with the standard 280-character timeline limit, inline preview
// pill showing the market being quoted, and a "Quote & Post" CTA.
//
// Submit is REAL: sync `onSubmit` callers (the quote flows) delegate
// the network call to the composer, which POSTs the caption + market
// share line to /api/posts — the same pattern Bag Work's
// BountyQuoteModal uses. Async `onSubmit` callers (the 📣 Call flow)
// own their own roundtrip; the composer just awaits it.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Quote, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LivePredictionCardData } from "./LivePredictionCard";
import { formatCategory, formatUsdc, pricePct } from "./PredictionPageRightRail";

interface Props {
  open: boolean;
  onClose: () => void;
  market: LivePredictionCardData;
  /** Called with the trimmed caption when the user posts. Caller
   *  can run any optimistic UI bumps here (e.g. flip the parent
   *  modal's reposted flag). May return a Promise: the composer then
   *  shows the real pending state, closes on resolve, and stays open
   *  with an inline error on reject (the caption is preserved). */
  onSubmit: (caption: string) => void | Promise<void>;
  /* ── Variant copy overrides (default-preserving — the quote flow
     renders pixel-identical when these are unset). The 📣 call-first
     flow reuses this exact modal with its own labels. ── */
  title?: string;
  ctaLabel?: string;
  ctaBusyLabel?: string;
  placeholder?: string;
  dialogLabel?: string;
  icon?: React.ReactNode;
}

const CAPTION_MAX = 280;

export function MarketQuoteComposer({
  open,
  onClose,
  market,
  onSubmit,
  title,
  ctaLabel,
  ctaBusyLabel,
  placeholder,
  dialogLabel,
  icon,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [caption, setCaption] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setMounted(true), []);

  // Reset state every time the modal opens so a stale draft from
  // a previous quote attempt doesn't carry over.
  useEffect(() => {
    if (!open) return;
    setCaption("");
    setPosting(false);
    setError(null);
    requestAnimationFrame(() => captionRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  function handlePost() {
    if (posting) return;
    setPosting(true);
    setError(null);
    const trimmed = caption.trim();
    const ret = onSubmit(trimmed);
    if (ret && typeof (ret as Promise<void>).then === "function") {
      // Real async submit: close only on success; a rejection keeps the
      // composer open with the caption intact so nothing is lost.
      (ret as Promise<void>)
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
    } else {
      // Sync path (quote flows): the caller only ran its optimistic UI
      // bumps — the composer makes the REAL timeline post. Same grammar
      // as Bag Work's BountyQuoteModal: POST /api/posts with the comment
      // budgeted around the appended share line + URL (the route caps
      // body at 500 chars). Closes only on success; a failure keeps the
      // composer open with the caption intact.
      const shareUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/prediction-markets#${market.slug}`
          : `/prediction-markets#${market.slug}`;
      const tail = `Trading "${market.question}" on Sigma\n${shareUrl}`;
      const comment = trimmed.slice(0, Math.max(0, 500 - tail.length - 2));
      const text = `${comment ? `${comment}\n\n` : ""}${tail}`;
      fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      })
        .then((res) => {
          if (!res.ok) throw new Error("post failed");
          setPosting(false);
          onClose();
        })
        .catch(() => {
          setPosting(false);
          setError("Couldn't post that. Please try again.");
        });
    }
  }

  if (!mounted || !open) return null;

  const [yes, no] = market.outcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);
  const yesLeading = yesPct >= noPct;

  return createPortal(
    // z-[160] — same layer ClipQuoteComposer uses. Sits ABOVE the
    // ExpandedMarketModal frame (z-[120]) and its action cluster
    // (z-[140]) so the composer captures all input while open.
    // No viewport gate (matches Bag Work's BountyQuoteModal): this row
    // mounts on sub-lg surfaces too (MarketViewV2, timeline embeds) —
    // a `hidden lg:` gate here would scroll-lock the page behind an
    // invisible modal with no touch-reachable dismiss.
    <div
      className="fixed inset-0 z-[160] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label={dialogLabel ?? "Quote post market"}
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
            {icon ?? <Quote size={14} className="text-blue-300" />}
            <h2 className="text-sm font-extrabold text-white tracking-tight">
              {title ?? "Quote market"}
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
            onChange={(e) => setCaption(e.target.value.slice(0, CAPTION_MAX))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handlePost();
              }
            }}
            placeholder={placeholder ?? "Add a comment…"}
            rows={3}
            maxLength={CAPTION_MAX}
            aria-label="Quote caption"
            className="w-full resize-none rounded-xl bg-ink-900 border border-ink-700 px-3 py-2 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
          />

          {/* Inline preview of the market being quoted — mirrors
              what the timeline post will render once published. */}
          <div className="rounded-xl border border-ink-700 bg-ink-800 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="inline-block text-[9px] uppercase font-bold tracking-widest text-ink-300">
                {formatCategory(market.category)}
              </span>
              <span className="text-ink-600 text-[10px]">·</span>
              <span className="text-[10px] text-ink-400 tabular-nums">
                {formatUsdc(market.volumeUsdc)} volume
              </span>
            </div>
            <p className="text-[13px] font-extrabold text-white leading-snug line-clamp-2">
              {market.question}
            </p>
            <div className="flex items-center gap-3 text-[11px] tabular-nums">
              <span
                className={cn(
                  "font-extrabold",
                  yesLeading ? "text-blue-300" : "text-ink-300"
                )}
              >
                YES {yesPct}%
              </span>
              <span
                className={cn(
                  "font-extrabold",
                  !yesLeading ? "text-orange-300" : "text-ink-300"
                )}
              >
                NO {noPct}%
              </span>
            </div>
          </div>
        </div>

        {/* Inline submit error — both the composer's own /api/posts
            call and async caller-owned submits surface here. */}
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
              "bg-blue-500 text-white hover:bg-blue-400 disabled:opacity-60 disabled:cursor-not-allowed"
            )}
          >
            {posting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                {ctaBusyLabel ?? "Posting…"}
              </>
            ) : (
              <>{ctaLabel ?? "Quote & Post"}</>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
