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
import { Check, ImageIcon, Loader2, X } from "lucide-react";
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
          in the app (MaxStageChatDrawer, MaxAILoreModal). */}
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/55 transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => {
          if (!submitting) onClose();
        }}
        aria-hidden
      />

      {/* Drawer panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Suggest a new prediction market"
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] rounded-t-3xl border-t border-ink-600 bg-black shadow-2xl",
          "flex flex-col max-h-[90dvh] mx-auto max-w-[520px]",
          "transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow:
            "0 -12px 32px rgba(0, 0, 0, 0.55), 0 0 18px rgba(74, 222, 128, 0.12)",
        }}
      >
        {/* Drag-handle pill — purely decorative; matches the
            MaxStageChatDrawer chrome so the bottom sheet reads as
            a peer. */}
        <div className="flex items-center justify-center pt-[5px] pb-[3px] shrink-0">
          <div className="h-1 w-10 rounded-full bg-ink-600" />
        </div>

        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-4 pt-1 pb-2 border-b border-ink-700">
          <div className="min-w-0">
            <h2 className="text-[15px] font-extrabold text-white leading-tight">
              Suggest a market
            </h2>
            <p className="text-[11px] text-ink-400 leading-tight mt-0.5">
              An admin will review before it appears in the feed.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!submitting) onClose();
            }}
            aria-label="Close"
            className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Form — single <form> wraps both the scrollable field
            area and the sticky submit footer so the submit button
            is associated with the form by default (no `form="id"`
            attribute juggling). */}
        <form
          onSubmit={onSubmit}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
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

            {/* Description */}
            <Field label="Description (optional)">
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Resolution criteria, sources, context…"
                maxLength={DESCRIPTION_MAX}
                rows={3}
                disabled={submitting || success}
                className={textareaCls}
              />
            </Field>

            {/* Category */}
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

            {/* Image */}
            <Field label="Image (optional, max 8MB)">
              {imagePreview ? (
                <div className="relative rounded-xl overflow-hidden border border-ink-700 bg-ink-900">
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
                    className="absolute top-2 right-2 h-7 w-7 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 disabled:opacity-50"
                    aria-label="Remove image"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <label
                  className={cn(
                    "relative flex items-center justify-center gap-2 px-3 py-6 rounded-xl border border-dashed border-ink-600 bg-ink-900/50 transition",
                    submitting || success
                      ? "cursor-not-allowed opacity-60"
                      : "cursor-pointer hover:bg-ink-900"
                  )}
                >
                  <ImageIcon size={18} className="text-ink-400" />
                  <span className="text-sm text-ink-300">
                    Tap to upload image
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

            {/* Success / Error banners — both render inline so the
                user doesn't have to hunt for feedback. */}
            {success && (
              <div className="rounded-xl border border-green-500/40 bg-green-500/10 px-3 py-2.5 text-sm text-green-200 inline-flex items-center gap-2">
                <Check size={14} />
                Submitted. An admin will review and approve it.
              </div>
            )}
            {error && !success && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-200">
                {error}
              </div>
            )}
          </div>

          {/* Sticky footer — submit button. Stays inside the form so
              `type="submit"` wires up to onSubmit without form-id
              gymnastics. */}
          <div className="shrink-0 px-4 py-3 border-t border-ink-700">
            <button
              type="submit"
              disabled={submitting || success}
              className={cn(
                "w-full rounded-xl py-2.5 text-sm font-extrabold transition inline-flex items-center justify-center gap-2",
                submitting || success
                  ? "bg-green-500/15 border border-green-500/40 text-green-300/80 cursor-not-allowed"
                  : "bg-green-500/30 border border-green-400 text-green-100 hover:bg-green-500/40"
              )}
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
                "Submit for review"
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
      <label className="block text-[11px] uppercase tracking-wider font-bold text-ink-300 mb-1.5">
        {label}
        {required && <span className="text-red-400 ml-0.5">*</span>}
      </label>
      {children}
      {hint && (
        <div className="text-[10px] text-ink-400 mt-1">{hint}</div>
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl bg-ink-900 border border-ink-700 px-3 py-2 text-sm text-white placeholder-ink-500 focus:outline-none focus:border-green-400/60 disabled:opacity-50";
const textareaCls = inputCls + " resize-y";
const selectCls = inputCls + " appearance-none";
