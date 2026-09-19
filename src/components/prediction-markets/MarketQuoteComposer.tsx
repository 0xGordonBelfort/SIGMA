"use client";

// MarketQuoteComposer — quote-post composer for prediction markets, and THE
// quote-first screen the 📣 Call flow opens BEFORE a call is recorded.
//
// Modeled after src/components/post/ClipQuoteComposer.tsx so the
// quote-flow UX is consistent across timeline clips and prediction
// markets. Opens above the ExpandedMarketModal when the user picks
// "Quote post" from the repost dropdown. Single-line caption input
// with the standard 280-character timeline limit, inline preview
// pill showing the subject being quoted, and a "Quote & Post" CTA.
//
// Submit is REAL: sync `onSubmit` callers (the quote flows) delegate
// the network call to the composer, which POSTs the caption + market
// share line to /api/posts — the same pattern Bag Work's
// BountyQuoteModal uses. Async `onSubmit` callers (the 📣 Call flow)
// own their own roundtrip; the composer just awaits it.
//
// ── THE SUBJECT PREVIEW (fixed 2026-08-01) ───────────────────────────────
// This block used to render `YES {pricePct(outcomes[0])}% / NO
// {pricePct(outcomes[1])}%` UNCONDITIONALLY. `pricePct(undefined)` returns 0
// and a creator token adapts into this shape with `outcomes: []` (see
// launchToPredictionShape), so calling — or quote-posting — a token opened a
// composer reading "YES 0% NO 0%": an invented prediction-market price
// printed over a token. That is why the previous round pulled 📣 Call off the
// For You creator-token tab rather than ship it.
//
// The outcome row is now gated on `market.outcomes.length >= 2` — i.e. on the
// subject GENUINELY having outcomes — and a token subject renders its own
// block instead: art, ticker, and the market cap the call is being made at,
// read from `market.tokenSubject` (the launch the surface is already
// rendering). A real market renders pixel-identically to before.
//
// ── COOLDOWN (call mode) ─────────────────────────────────────────────────
// The callout cooldown is 6h GLOBAL per user across every subject. In
// `calloutMode` the composer subscribes to the shared countdown and says so
// BEFORE the user writes a thesis — a cooldown that only surfaces as a 429
// after they hit post is a wasted draft. The hook is mounted by
// CalloutComposerBody, which only exists while a call composer is OPEN, so a
// feed full of engagement rows doesn't spawn a 1s interval per closed modal.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Megaphone, Quote, X } from "lucide-react";
import { cn } from "@/lib/utils";
// formatUsdCompact — the SAME market-cap formatter the cue cards and the
// callout timeline header use. Deliberately NOT portfolio/format's
// near-namesake: the two round differently below $10M, so a token at
// $1.75M read "$1.8M MC" on the card and "Calling at $1.75M market cap"
// in the composer opened FROM that card. Two figures for one market cap
// on a single click reads as a bug — and on a call this number is the
// baseline the multiple is scored against later, so it must match the
// one the caller saw.
import { formatUsdCompact } from "@/lib/communities/format";
import { formatCalloutCooldown } from "@/lib/launchpad/callouts";
import { useCalloutCooldownRemaining } from "@/lib/launchpad/useCalloutCooldown";
import type { MarketOrTokenSubject } from "@/lib/launchpad/launchToPredictionShape";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { formatCategory, formatUsdc, pricePct } from "./PredictionPageRightRail";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The subject being quoted/called. A creator token arrives here through
   *  launchToPredictionShape and carries `tokenSubject`; a real prediction
   *  market does not. */
  market: MarketOrTokenSubject;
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
  /** Call mode: this composer is the quote-first step of a 📣 callout, not a
   *  timeline quote post. Surfaces the shared 6h cooldown (and blocks submit
   *  while it runs) and names the cost of the call up front. */
  calloutMode?: boolean;
}

const CAPTION_MAX = 280;

export function MarketQuoteComposer(props: Props) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // The body mounts per OPEN, not per host. Two consequences, both wanted:
  // state is fresh every time without a reset effect, and the cooldown
  // subscription below exists only while a call composer is actually on
  // screen.
  if (!mounted || !props.open) return null;

  return createPortal(
    props.calloutMode ? (
      <CalloutComposerBody {...props} />
    ) : (
      <ComposerBody {...props} cooldownRemainingMs={0} />
    ),
    document.body
  );
}

/** Call mode only — subscribes to the shared 6h countdown. Separate component
 *  so the hook (and its 1s interval) never mounts for plain quote posts. */
function CalloutComposerBody(props: Props) {
  const cooldownRemainingMs = useCalloutCooldownRemaining();
  return <ComposerBody {...props} cooldownRemainingMs={cooldownRemainingMs} />;
}

function ComposerBody({
  onClose,
  market,
  onSubmit,
  title,
  ctaLabel,
  ctaBusyLabel,
  placeholder,
  dialogLabel,
  icon,
  calloutMode = false,
  cooldownRemainingMs,
}: Props & { cooldownRemainingMs: number }) {
  const [caption, setCaption] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guarded close — see attemptClose below.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const captionRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => captionRef.current?.focus());
  }, []);

  // ── GUARDED CLOSE ──────────────────────────────────────────────────────
  // The caption lives ONLY in this component's state and the body unmounts
  // per close (see the note on MarketQuoteComposer above), so a stray
  // backdrop click, an Escape, or the X used to destroy a written thesis
  // with no confirmation and nothing to reopen. Every close gesture now
  // routes through attemptClose(), which is a straight onClose() for an
  // empty composer and a discard-or-keep sheet once something is typed —
  // the same contract CreatePostModal.attemptClose runs (CreatePostModal
  // .tsx:301-309). There is no draft store behind a quote caption, so the
  // sheet offers keep-editing rather than save-to-drafts.
  const isDirty = caption.trim().length > 0;

  function attemptClose() {
    if (!isDirty) {
      onClose();
      return;
    }
    setConfirmOpen(true);
  }

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      // Escape backs out of the sheet first, then guards the composer.
      if (confirmOpen) {
        setConfirmOpen(false);
        return;
      }
      if (isDirty) {
        setConfirmOpen(true);
        return;
      }
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, confirmOpen, isDirty]);

  // A call can't be posted while the shared countdown is running. The server
  // enforces this too (429) — this is so the user learns it before typing.
  const onCooldown = calloutMode && cooldownRemainingMs > 0;
  const blocked = posting || onCooldown;

  function handlePost() {
    if (blocked) return;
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
      // A TOKEN subject must not be linked into /prediction-markets — there
      // is no market behind a `t-` slug, so that anchor resolved to nothing
      // and the published post carried a dead link. Tokens get the canonical
      // token destination (tokenHref, the same helper every cue card uses).
      const token = market.tokenSubject;
      const path = token
        ? tokenHref(token.mint)
        : `/prediction-markets#${market.slug}`;
      const shareUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}${path}`
          : path;
      const tail = token
        ? `${token.name} (${token.ticker}) on Sigma\n${shareUrl}`
        : `Trading "${market.question}" on Sigma\n${shareUrl}`;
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

  // ── Subject preview ────────────────────────────────────────────────────
  // A YES/NO readout is rendered ONLY when the subject genuinely has two
  // outcomes. Tokens (outcomes: []) get their own identity + market-cap block.
  const hasOutcomes = market.outcomes.length >= 2;
  const token = market.tokenSubject;
  const [yes, no] = market.outcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);
  const yesLeading = yesPct >= noPct;
  // 0 is "nothing on record", not a measurement — serializeForCard writes 0
  // for a real TokenLaunch with no indexed cap, and POST /api/callouts stamps
  // the same 0 on the row. Say so rather than print "$0".
  const knownMarketCap =
    token && Number.isFinite(token.marketCapUsd) && token.marketCapUsd > 0
      ? token.marketCapUsd
      : null;

  return (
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
        onClick={attemptClose}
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
            onClick={attemptClose}
            aria-label="Close"
            className="h-7 w-7 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-200 transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3">
          {/* Cooldown FIRST — above the thesis field, so it is read before a
              word is typed rather than discovered by a 429 afterwards. */}
          {onCooldown && (
            <div
              role="status"
              className="rounded-xl border border-orange-400/40 bg-orange-500/10 px-3 py-2.5"
            >
              <p className="text-[12.5px] font-extrabold text-orange-200">
                On cooldown — you can call again in{" "}
                {formatCalloutCooldown(cooldownRemainingMs)}.
              </p>
              <p className="mt-0.5 text-[11px] text-orange-200/70">
                One call every 6 hours, across every token and market.
              </p>
            </div>
          )}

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
            aria-label={calloutMode ? "Call thesis" : "Quote caption"}
            className="w-full resize-none rounded-xl bg-ink-900 border border-ink-700 px-3 py-2 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
          />

          {/* Inline preview of the subject being quoted/called. */}
          <div className="rounded-xl border border-ink-700 bg-ink-800 p-3 space-y-2">
            {token ? (
              /* ── TOKEN SUBJECT — what is being called, and at what cap.
                   No YES/NO: a token has no outcomes to price. ── */
              <>
                <div className="flex items-center gap-2.5">
                  <span className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-ink-900 inline-flex items-center justify-center">
                    {token.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={token.imageUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="text-[11px] font-extrabold text-ink-400"
                      >
                        {token.ticker.replace(/^\$/, "").slice(0, 3)}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-extrabold leading-snug text-white">
                      {token.name}
                    </span>
                    <span className="block text-[11px] font-bold text-ink-400">
                      {token.ticker}
                    </span>
                  </span>
                </div>
                <div className="border-t border-ink-700 pt-2">
                  {knownMarketCap != null ? (
                    <p className="text-[11px] text-ink-400">
                      {calloutMode ? "Calling at " : ""}
                      <span className="font-extrabold tabular-nums text-white">
                        {formatUsdCompact(knownMarketCap)}
                      </span>{" "}
                      market cap
                    </p>
                  ) : (
                    <p className="text-[11px] text-ink-400">
                      No market cap on record for this token
                      {calloutMode ? " — the call records without a baseline." : "."}
                    </p>
                  )}
                </div>
              </>
            ) : (
              /* ── MARKET SUBJECT — unchanged. ── */
              <>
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
                {/* Only a subject that GENUINELY has outcomes gets a
                    YES/NO row — see the header note. */}
                {hasOutcomes && (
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
                )}
              </>
            )}
          </div>

          {/* The cost of the call, named before it is spent. */}
          {calloutMode && !onCooldown && (
            <p className="inline-flex items-center gap-1.5 text-[11px] text-ink-400">
              <Megaphone size={11} className="shrink-0 text-ink-500" />
              This uses your call for the next 6 hours.
            </p>
          )}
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
            disabled={blocked}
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
            ) : onCooldown ? (
              <>On cooldown · {formatCalloutCooldown(cooldownRemainingMs)}</>
            ) : (
              <>{ctaLabel ?? "Quote & Post"}</>
            )}
          </button>
        </div>

        {/* Discard-or-keep sheet — the guard on every close gesture once
            something has been typed. Same grammar as CreatePostModal's
            confirmation sheet, minus the drafts leg (a quote caption has
            no draft store behind it). Tapping its own scrim, Cancel, or
            Escape returns to the composer with the caption intact. */}
        {confirmOpen && (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-black/85 backdrop-blur-sm p-4"
            onClick={(e) =>
              e.target === e.currentTarget && setConfirmOpen(false)
            }
          >
            <div
              role="alertdialog"
              aria-label={calloutMode ? "Discard this call?" : "Discard this quote?"}
              className="w-full max-w-sm overflow-hidden rounded-2xl border border-ink-600 bg-ink-900 shadow-2xl"
            >
              <div className="px-5 pt-5 pb-3">
                <div className="text-base font-extrabold tracking-tight text-white">
                  {calloutMode ? "Discard this call?" : "Discard this quote?"}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
                  What you&apos;ve written isn&apos;t saved anywhere — close now
                  and it&apos;s gone.
                </p>
              </div>
              <div className="border-t border-ink-700">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmOpen(false);
                    onClose();
                  }}
                  className="w-full border-b border-ink-700 px-5 py-3 text-left text-sm font-bold text-rose-300 transition hover:bg-rose-500/10"
                >
                  Discard
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmOpen(false)}
                  className="w-full px-5 py-3 text-left text-sm font-semibold text-ink-300 transition hover:bg-white/[0.05]"
                >
                  Keep editing
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
