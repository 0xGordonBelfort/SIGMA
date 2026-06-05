"use client";

// SuggestMarketDrawer — bottom sheet that lets any signed-in user
// propose a new PredictionMarket. Submission flow:
//
//   1. Optional image — uploaded first to /api/upload/prediction-
//      market, which returns a public S3 URL. If the upload fails
//      we surface the error and bail before hitting the suggest
//      endpoint so we don't leak orphan PredictionMarket rows.
//   2. Suggestion payload — POSTed to /api/prediction-markets/
//      suggest, which creates the market in status=SUGGESTED with
//      two binary outcomes seeded at 0.5.
//
// Modeled after MaxStageChatDrawer (portal → document.body, fixed
// inset-x-0 bottom-0, sliding translateY, ESC + backdrop dismiss,
// body scroll lock). No drag-to-dismiss yet — the form is too easy
// to half-fill and lose on a stray downward swipe; we can add it
// once the form ergonomics are confirmed.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ImageIcon, Loader2, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  { value: "POLITICS", label: "Politics" },
  { value: "CRYPTO", label: "Crypto" },
  { value: "SPORTS", label: "Sports" },
  { value: "ENTERTAINMENT", label: "Entertainment" },
  { value: "TECH", label: "Tech" },
  { value: "CULTURE", label: "Culture" },
  { value: "GENERAL", label: "General" },
] as const;

type Category = (typeof CATEGORIES)[number]["value"];

const QUESTION_MIN = 15;
const QUESTION_MAX = 200;
const DESCRIPTION_MAX = 2000;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

// Multi-outcome markets are bounded so the on-curve outcome shares
// stay readable in the UI (a 12-outcome ladder is a usability cliff)
// and so the bonding curve still has meaningful price separation
// between outcomes at low liquidity. Two is the floor because at
// that point you're effectively in binary mode.
const OUTCOME_MIN = 2;
const OUTCOME_MAX = 6;
const OUTCOME_LABEL_MAX = 40;

type MarketMode = "binary" | "multi";

export interface SuggestMarketDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Called after a successful submission, BEFORE the auto-close
   *  timer fires. Lets the parent kick a router.refresh() or
   *  similar if it wants to revalidate any caches. */
  onSuccess?: (result: { marketId: string; slug: string }) => void;
}

export function SuggestMarketDrawer({
  open,
  onClose,
  onSuccess,
}: SuggestMarketDrawerProps) {
  // SSR-safe portal gate.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ── Form state ───────────────────────────────────────────────
  const [question, setQuestion] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Category>("GENERAL");
  const [closesAt, setClosesAt] = useState("");
  const [resolvesAt, setResolvesAt] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  // Outcome shape: "binary" seeds the curve with YES / NO and the
  // creator picks one at resolution; "multi" lets the creator
  // define 2–6 named outcomes (e.g. "Chiefs", "Eagles", "49ers") so
  // sports-style markets don't have to be force-fit into a yes/no
  // question. The outcomes array is only sent in the payload when
  // mode === "multi"; binary markets stay backward-compatible.
  const [mode, setMode] = useState<MarketMode>("binary");
  const [outcomes, setOutcomes] = useState<string[]>(["", ""]);

  // ── Submission state ─────────────────────────────────────────
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Auto-close timer ref — cleared if the drawer is dismissed
  // manually before the success countdown finishes.
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset every field whenever the drawer is opened. Closing leaves
  // state alone so a transient close→reopen during typing won't
  // wipe the user's progress; explicit open events are the reset
  // signal.
  useEffect(() => {
    if (!open) return;
    setQuestion("");
    setDescription("");
    setCategory("GENERAL");
    setClosesAt("");
    setResolvesAt("");
    setImageFile(null);
    setImagePreview(null);
    setMode("binary");
    setOutcomes(["", ""]);
    setError(null);
    setSuccess(false);
    setSubmitting(false);
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, [open]);

  // ESC to close, body scroll lock — same hygiene as
  // MaxStageChatDrawer.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  // Image preview — generate an object URL from the selected File
  // and revoke it on change/cleanup so we don't leak.
  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  // Cleanup auto-close timer on unmount.
  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = ""; // allow re-selecting the same file later
    if (!f) return;
    if (!f.type.startsWith("image/")) {
      setError("Image files only.");
      return;
    }
    if (f.size > IMAGE_MAX_BYTES) {
      setError("Image must be under 8MB.");
      return;
    }
    setError(null);
    setImageFile(f);
  }

  async function uploadImage(): Promise<string | null> {
    if (!imageFile) return null;
    const form = new FormData();
    form.append("file", imageFile);
    const res = await fetch("/api/upload/prediction-market", {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg =
        (errBody && (errBody.message || errBody.error)) ||
        `Image upload failed (${res.status})`;
      throw new Error(msg);
    }
    const data = (await res.json()) as { publicUrl?: string };
    if (!data.publicUrl) throw new Error("Image upload returned no URL.");
    return data.publicUrl;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || success) return;
    setError(null);

    // Client-side validation. The server re-validates everything,
    // so this is purely for fast feedback.
    if (!imageFile) {
      setError("An image is required.");
      return;
    }
    const q = question.trim();
    if (q.length < QUESTION_MIN) {
      setError(`Question must be at least ${QUESTION_MIN} characters.`);
      return;
    }
    if (q.length > QUESTION_MAX) {
      setError(`Question must be at most ${QUESTION_MAX} characters.`);
      return;
    }
    if (description.length > DESCRIPTION_MAX) {
      setError(`Description must be at most ${DESCRIPTION_MAX} characters.`);
      return;
    }
    if (!closesAt || !resolvesAt) {
      setError("Closes At and Resolves At are required.");
      return;
    }
    const closes = new Date(closesAt);
    const resolves = new Date(resolvesAt);
    if (Number.isNaN(closes.getTime()) || Number.isNaN(resolves.getTime())) {
      setError("Pick valid Closes At and Resolves At dates.");
      return;
    }
    if (closes.getTime() <= Date.now()) {
      setError("Closes At must be in the future.");
      return;
    }
    if (resolves.getTime() < closes.getTime()) {
      setError("Resolves At must be at or after Closes At.");
      return;
    }

    // Multi-outcome validation. Binary markets skip this whole
    // block — they always resolve to YES / NO so there's nothing
    // to enforce client-side. For multi we need at least 2 unique
    // non-empty labels and no more than 6.
    let cleanedOutcomes: string[] = [];
    if (mode === "multi") {
      cleanedOutcomes = outcomes
        .map((o) => o.trim())
        .filter((o) => o.length > 0);
      if (cleanedOutcomes.length < OUTCOME_MIN) {
        setError(
          `Multi-outcome markets need at least ${OUTCOME_MIN} outcomes.`
        );
        return;
      }
      if (cleanedOutcomes.length > OUTCOME_MAX) {
        setError(`At most ${OUTCOME_MAX} outcomes.`);
        return;
      }
      const lower = cleanedOutcomes.map((o) => o.toLowerCase());
      if (new Set(lower).size !== lower.length) {
        setError("Outcomes must be unique.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const imageUrl = await uploadImage();
      const res = await fetch("/api/prediction-markets/suggest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: q,
          description: description.trim() || undefined,
          category,
          closesAt: closes.toISOString(),
          resolvesAt: resolves.toISOString(),
          imageUrl,
          mode,
          outcomes: mode === "multi" ? cleanedOutcomes : undefined,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const msg =
          (errBody && (errBody.message || errBody.error)) ||
          `Submission failed (${res.status})`;
        throw new Error(msg);
      }
      const data = (await res.json()) as {
        ok?: boolean;
        marketId?: string;
        slug?: string;
      };
      if (!data.ok || !data.marketId || !data.slug) {
        throw new Error("Server returned an unexpected response.");
      }
      setSuccess(true);
      onSuccess?.({ marketId: data.marketId, slug: data.slug });
      closeTimerRef.current = setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <>
      {/* Backdrop — z-300 / z-310 matches the other portal drawers
          in the app (MaxStageChatDrawer, MaxAILoreModal). Backdrop
          blur lifts the drawer off the underlying page for a
          modal-sheet feel rather than a flat scrim. */}
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/60 backdrop-blur-md transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => {
          if (!submitting) onClose();
        }}
        aria-hidden
      />

      {/* Drawer panel — softer top radius + a single-pixel
          inner highlight on the top edge so the sheet feels lifted
          off the page (a hairline of white at 10% opacity reads
          like ambient light catching the lip). The outer glow is
          composed of three layers: a deep ambient drop, a tight
          contact shadow, and a faint green halo that ties the
          drawer to the brand without dominating. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create prediction market"
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] rounded-t-[28px] bg-ink-800",
          "flex flex-col max-h-[90dvh] mx-auto max-w-[520px]",
          "transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow: [
            "0 -24px 64px -12px rgba(0, 0, 0, 0.75)",
            "0 -1px 0 0 rgba(255, 255, 255, 0.08) inset",
            "0 0 32px -8px rgba(74, 222, 128, 0.18)",
          ].join(", "),
        }}
      >
        {/* Drag-handle pill — slightly wider + thinner so it reads
            as a refined affordance rather than a chunky grip. */}
        <div className="flex items-center justify-center pt-2.5 pb-1.5 shrink-0">
          <div className="h-[5px] w-12 rounded-full bg-ink-600/80" />
        </div>

        {/* Header — restructured for visual weight: a hero title
            at display size, a subtitle line where the "$2,500 USDC"
            collateral commitment is rendered as an inline green
            highlight so the dollar amount is the visual anchor of
            the entire drawer without introducing a separate card.
            The hard `border-b` divider is replaced with a faint
            gradient hairline so the header reads as part of the
            same surface as the form below. */}
        <div className="shrink-0 relative px-5 pt-1 pb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 pt-0.5">
              <h2 className="text-[22px] font-extrabold text-white leading-[1.15] tracking-tight">
                Create prediction market
              </h2>
              <p className="text-[13px] text-ink-300 leading-snug mt-1.5">
                Lock{" "}
                <span
                  className="font-bold text-green-300 tabular-nums"
                  style={{
                    textShadow:
                      "0 0 8px rgba(74, 222, 128, 0.45), 0 0 16px rgba(74, 222, 128, 0.18)",
                  }}
                >
                  $2,500 USDC
                </span>{" "}
                to launch this market.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!submitting) onClose();
              }}
              aria-label="Close"
              className="h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white bg-ink-900/60 hover:bg-ink-800 border border-ink-700/60 hover:border-ink-600 transition shrink-0"
            >
              <X size={15} />
            </button>
          </div>
          {/* Hairline divider — gradient fades to transparent at
              both edges so the header doesn't feel boxed-in. */}
          <div
            aria-hidden
            className="absolute left-5 right-5 bottom-0 h-px"
            style={{
              background:
                "linear-gradient(90deg, transparent, rgba(255,255,255,0.08) 20%, rgba(255,255,255,0.08) 80%, transparent)",
            }}
          />
        </div>

        {/* Form — single <form> wraps both the scrollable field
            area and the sticky submit footer so the submit button
            is associated with the form by default (no `form="id"`
            attribute juggling). */}
        <form
          onSubmit={onSubmit}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5">
            {/* Image — moved to the very top of the form and
                promoted from optional to required. Images are
                what make markets readable in cards and feeds, so
                a market without one wastes its biggest visual
                asset; we now block submission until one's
                attached. Preview shows the chosen image with an
                X chip to clear it. */}
            <Field label="Image" required>
              {imagePreview ? (
                <div className="relative rounded-2xl overflow-hidden border border-ink-700/70 bg-ink-900">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={imagePreview}
                    alt=""
                    className="w-full aspect-[16/10] object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setImageFile(null)}
                    disabled={submitting || success}
                    className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/70 backdrop-blur-md border border-white/15 inline-flex items-center justify-center text-white hover:bg-black/90 hover:border-white/25 transition disabled:opacity-50"
                    aria-label="Remove image"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <label
                  className={cn(
                    "relative flex flex-col items-center justify-center gap-1 px-3 py-4 rounded-2xl border border-ink-700/70 bg-ink-900/40 transition group",
                    submitting || success
                      ? "cursor-not-allowed opacity-60"
                      : "cursor-pointer hover:bg-ink-900/70 hover:border-ink-600"
                  )}
                >
                  <span className="inline-flex items-center justify-center h-8 w-8 rounded-full bg-ink-800/80 border border-ink-700/80 text-ink-300 transition group-hover:text-white group-hover:border-ink-600">
                    <ImageIcon size={14} />
                  </span>
                  <span className="text-[12.5px] font-semibold text-ink-200">
                    Tap to upload image
                  </span>
                  <span className="text-[10.5px] text-ink-500">
                    PNG, JPG, or GIF · up to 8MB
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={onFileChange}
                    disabled={submitting || success}
                    className="absolute inset-0 opacity-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                </label>
              )}
            </Field>

            {/* Question */}
            <Field
              label="Question"
              required
              hint={`${question.length}/${QUESTION_MAX} — min ${QUESTION_MIN}`}
            >
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Will $DOGE2 hit $1B FDV by Friday?"
                maxLength={QUESTION_MAX}
                rows={2}
                disabled={submitting || success}
                className={textareaCls}
                required
              />
            </Field>

            {/* Category + Market Type — combined into a single row
                to save vertical space. Market Type is now a real
                <select> dropdown (replaced the two-pill segmented
                selector with sub-labels) so two compact fields
                fit cleanly side by side. Switching modes doesn't
                wipe the outcomes array — the user can flip back
                and forth while drafting without losing typed-in
                labels. */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as Category)}
                  disabled={submitting || success}
                  className={selectCls}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Market type" required>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as MarketMode)}
                  disabled={submitting || success}
                  className={selectCls}
                >
                  <option value="binary">Binary · Yes / No</option>
                  <option value="multi">
                    Multi-outcome · 2–{OUTCOME_MAX} choices
                  </option>
                </select>
              </Field>
            </div>

            {/* Outcomes editor — only renders in multi mode. Each
                row is the same input chrome as the other fields
                with a leading position number and a trailing X
                remove control. The X is disabled (not hidden) once
                only OUTCOME_MIN remain so the affordance stays
                visually consistent. The + Add outcome button is
                rendered as a full-width subtle CTA below the list
                and disappears once OUTCOME_MAX is reached. */}
            {mode === "multi" && (
              <Field
                label="Outcomes"
                required
                hint={`${outcomes.filter((o) => o.trim().length > 0).length}/${OUTCOME_MAX} — at least ${OUTCOME_MIN} required, each up to ${OUTCOME_LABEL_MAX} chars`}
              >
                <div className="space-y-2">
                  {outcomes.map((value, i) => {
                    const canRemove = outcomes.length > OUTCOME_MIN;
                    return (
                      <div key={i} className="flex items-center gap-2">
                        <span
                          className="shrink-0 inline-flex items-center justify-center h-9 w-7 text-[11px] font-extrabold text-ink-400 tabular-nums"
                          aria-hidden
                        >
                          {i + 1}
                        </span>
                        <input
                          type="text"
                          value={value}
                          onChange={(e) =>
                            setOutcomes((prev) => {
                              const next = [...prev];
                              next[i] = e.target.value;
                              return next;
                            })
                          }
                          placeholder={
                            i === 0
                              ? "e.g. Chiefs"
                              : i === 1
                              ? "e.g. Eagles"
                              : `Outcome ${i + 1}`
                          }
                          maxLength={OUTCOME_LABEL_MAX}
                          disabled={submitting || success}
                          className={cn(inputCls, "flex-1")}
                          required
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setOutcomes((prev) =>
                              prev.filter((_, idx) => idx !== i)
                            )
                          }
                          disabled={!canRemove || submitting || success}
                          aria-label={`Remove outcome ${i + 1}`}
                          className={cn(
                            "shrink-0 h-9 w-9 rounded-full inline-flex items-center justify-center border transition",
                            canRemove && !submitting && !success
                              ? "text-ink-400 hover:text-rose-300 bg-ink-900/40 hover:bg-rose-500/10 border-ink-700/70 hover:border-rose-500/40"
                              : "text-ink-600 bg-ink-900/30 border-ink-700/40 cursor-not-allowed"
                          )}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    );
                  })}
                  {outcomes.length < OUTCOME_MAX && (
                    <button
                      type="button"
                      onClick={() =>
                        setOutcomes((prev) =>
                          prev.length >= OUTCOME_MAX ? prev : [...prev, ""]
                        )
                      }
                      disabled={submitting || success}
                      className="w-full py-2.5 rounded-[12px] border border-ink-700/70 bg-ink-900/30 text-[13px] font-semibold text-ink-300 hover:text-white hover:border-ink-600 hover:bg-ink-900/60 transition inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus size={14} />
                      Add outcome
                    </button>
                  )}
                </div>
              </Field>
            )}

            {/* Resolution criteria — the hint now reflects the
                chosen outcome mode so the creator knows exactly
                which decision they'll be asked to make later
                (declare YES/NO for binary; pick one of the named
                outcomes for multi). */}
            <Field
              label="Resolution criteria"
              required
              hint={
                mode === "multi"
                  ? "After the event ends, you'll pick the winning outcome from your list above."
                  : "After the event ends, you'll declare YES or NO."
              }
            >
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  mode === "multi"
                    ? "How will this resolve? Cite the exact source we'll check (e.g. official league box score, on-chain event)."
                    : "Resolution criteria, sources, context…"
                }
                maxLength={DESCRIPTION_MAX}
                rows={2}
                disabled={submitting || success}
                className={textareaCls}
                required
              />
            </Field>

            {/* Closes / Resolves — side-by-side on wider drawers,
                stacked on narrow ones (the drawer caps at 520px so
                grid-cols-2 fits comfortably). */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Closes at" required>
                <input
                  type="datetime-local"
                  value={closesAt}
                  onChange={(e) => setClosesAt(e.target.value)}
                  disabled={submitting || success}
                  className={inputCls}
                  required
                />
              </Field>
              <Field label="Resolves at" required>
                <input
                  type="datetime-local"
                  value={resolvesAt}
                  onChange={(e) => setResolvesAt(e.target.value)}
                  disabled={submitting || success}
                  className={inputCls}
                  required
                />
              </Field>
            </div>

            {/* Success / Error banners — both render inline so the
                user doesn't have to hunt for feedback. Polished
                chrome: 2xl radius, slightly heavier border, the
                success banner gets a soft green glow shadow so it
                feels celebratory without being loud. */}
            {success && (
              <div
                className="rounded-2xl border border-green-500/40 bg-green-500/10 px-3.5 py-3 text-[13px] font-semibold text-green-200 inline-flex items-center gap-2 w-full"
                style={{
                  boxShadow:
                    "0 0 24px -6px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.05)",
                }}
              >
                <Check size={14} />
                Submitted. An admin will review and approve it.
              </div>
            )}
            {error && !success && (
              <div className="rounded-2xl border border-red-500/40 bg-red-500/10 px-3.5 py-3 text-[13px] font-semibold text-red-200">
                {error}
              </div>
            )}
          </div>

          {/* Sticky footer — submit button. The hard `border-t`
              divider is replaced with the same fading gradient
              hairline used in the header so the footer reads as
              part of the same continuous surface. The button uses
              a solid green-on-black treatment with a tight upward
              glow shadow, giving it a tactile "lift" that signals
              this is the primary commit action. */}
          <div className="shrink-0 relative px-5 pt-2.5 pb-4">
            <div
              aria-hidden
              className="absolute left-5 right-5 top-0 h-px"
              style={{
                background:
                  "linear-gradient(90deg, transparent, rgba(255,255,255,0.08) 20%, rgba(255,255,255,0.08) 80%, transparent)",
              }}
            />
            <button
              type="submit"
              disabled={submitting || success}
              className={cn(
                "w-full rounded-2xl py-3.5 text-[14px] font-extrabold tracking-tight transition-all duration-200 inline-flex items-center justify-center gap-2 will-change-transform",
                submitting || success
                  ? "bg-green-500/15 border border-green-500/30 text-green-300/80 cursor-not-allowed"
                  : "bg-gradient-to-b from-green-400 to-green-500 text-black border border-green-300/60 hover:from-green-300 hover:to-green-400 active:scale-[0.985]"
              )}
              style={
                submitting || success
                  ? undefined
                  : {
                      boxShadow: [
                        "0 10px 28px -8px rgba(74, 222, 128, 0.55)",
                        "0 2px 0 0 rgba(0, 0, 0, 0.25) inset",
                        "0 1px 0 0 rgba(255, 255, 255, 0.25) inset",
                      ].join(", "),
                    }
              }
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Submitting…
                </>
              ) : success ? (
                <>
                  <Check size={14} />
                  Submitted
                </>
              ) : (
                "Create market"
              )}
            </button>
          </div>
        </form>
      </div>
    </>,
    document.body
  );
}

/* ── Tiny presentational helpers (kept local — these are too
 *    coupled to the drawer's spacing/colors to live anywhere
 *    shared without bikeshedding the styles). */

function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      {/* Wider tracking + brighter ink-200 gives the labels real
          editorial weight without making them shout. The required
          asterisk shifts to a softer rose so it reads as an
          accent, not an error. */}
      <label
        className="block text-[10.5px] uppercase font-bold text-ink-200 mb-2"
        style={{ letterSpacing: "0.14em" }}
      >
        {label}
        {required && (
          <span className="text-rose-400/90 ml-1 font-extrabold">*</span>
        )}
      </label>
      {children}
      {hint && (
        <div className="text-[10.5px] text-ink-400 mt-1.5 leading-snug">
          {hint}
        </div>
      )}
    </div>
  );
}

// Refined field chrome:
//   · slightly inset 12px radius matches the drawer's outer 28px
//     in proportion (~half the shell radius), so the inputs feel
//     like they belong on the same surface
//   · ink-900/60 (over the black drawer) reads as a soft inset
//     well rather than a hard slab
//   · ink-700/70 border + hover lift to ink-600/80 gives the
//     fields a sense of tactile response
//   · focus state pairs a brighter green border with a faint
//     green ring — the ring is what makes it feel "Apple," the
//     border carries the brand color
//   · placeholder-ink-500 stays readable but recedes
const inputCls =
  "w-full rounded-[12px] bg-ink-900/60 border border-ink-700/70 px-3.5 py-2.5 text-[14px] text-white placeholder-ink-500 transition-colors duration-150 hover:border-ink-600/80 focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 focus:bg-ink-900/80 disabled:opacity-50 disabled:cursor-not-allowed";
const textareaCls = inputCls + " resize-y leading-relaxed";
const selectCls = inputCls + " appearance-none cursor-pointer";
