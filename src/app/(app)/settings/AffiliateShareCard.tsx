"use client";

// Settings → Affiliate program section.
// - Renders the user's referral code with a copy-to-clipboard icon.
// - Shows lifetime affiliate earnings.
// - "Share to Timeline" opens a composer modal with prefilled text +
//   referral link + an optional earnings line. The user can fully edit
//   the post before sending it through to the regular /api/posts endpoint.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Loader2, Lock, Send, X } from "lucide-react";
import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_SUB_PCT_FOUNDER,
  REFERRAL_UNLOCK_LABEL,
  REFERRAL_DURATION_LABEL,
  REFERRAL_TRADE_COINS,
  REFERRAL_TRADE_LABEL,
  referralSubCutAtListLabel,
} from "@/lib/referralProgram";

interface AffiliateShareCardProps {
  /** Plain referral code, e.g. "ABCD12". Null when the program is locked. */
  referralCode: string | null;
  /** Full signup URL with ?ref=… already baked in. Null when locked. */
  referralUrl: string | null;
  /** Lifetime earnings in cents. Used for the optional earnings line. */
  lifetimeEarningsCents: number;
  /** Server-resolved: does this user hold Matrix or a Delta seat? When
   *  false the code + share CTA are withheld — the server would refuse to
   *  pay on this code, so the UI must not offer it. */
  programAccess: boolean;
}

export function AffiliateShareCard({
  referralCode,
  referralUrl,
  lifetimeEarningsCents,
  programAccess,
}: AffiliateShareCardProps) {
  const [copied, setCopied] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  // Default share copy — users tend to keep what they're given but everyone
  // gets to edit it before sending. We keep it short and pro-Sigma.
  const defaultBody = useMemo(
    () =>
      `Sigma is the 24/7 town square for builders in startups, crypto, and tech. ` +
      `Use my referral link to join and we both win. ${referralUrl}`,
    [referralUrl]
  );

  const earningsLine = useMemo(
    () =>
      `\n\n💸 Lifetime affiliate earnings: $${(
        lifetimeEarningsCents / 100
      ).toFixed(2)}`,
    [lifetimeEarningsCents]
  );

  async function copyCode() {
    if (!referralCode) return;
    try {
      await navigator.clipboard.writeText(referralCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — silently no-op */
    }
  }

  return (
    <div>
      {/* No "lifetime": how long the program runs is not promised. The clause
          after the rates is REFERRAL_DURATION_LABEL (one exported string,
          shared with /settings, /subscribe and /referrals), which since
          2026-12-23 says the referrer needs no subscription of their own. */}
      <p className="text-sm text-ink-300 mb-2">
        Share your referral code. You earn{" "}
        <strong className="text-white">{REFERRAL_SUB_PCT_MATRIX}%</strong> on
        every Sigma Membership and{" "}
        <strong className="text-white">{REFERRAL_SUB_PCT_FOUNDER}%</strong> on
        every Organization subscription you bring in, and{" "}
        <strong className="text-white">{REFERRAL_TRADE_LABEL}</strong> when they
        trade {REFERRAL_TRADE_COINS}, {REFERRAL_DURATION_LABEL}.
      </p>
      {/* Concrete dollar amounts, DERIVED from the percentages rather than
          typed — the old copy quoted a flat "$7/mo" and "$20/mo" from the
          superseded flat-fee model. Source of truth for both the rates and
          these figures: src/lib/referralProgram.ts. */}
      <p className="text-[12px] text-ink-400 mb-3 leading-relaxed">
        Referrers earn{" "}
        <span className="font-bold text-white">
          {referralSubCutAtListLabel("MATRIX")}/mo
        </span>{" "}
        from Sigma Membership and{" "}
        <span className="font-bold text-white">
          {referralSubCutAtListLabel("FOUNDER")}/mo
        </span>{" "}
        from Organization subscriptions.
      </p>

      {programAccess && referralCode && referralUrl ? (
        <>
          {/* Referral code + copy icon */}
          <div className="flex items-center gap-2 flex-wrap">
            <code className="bg-ink-800 border border-ink-600 px-3 h-10 inline-flex items-center rounded-xl text-sm font-mono">
              {referralCode}
            </code>
            <button
              type="button"
              onClick={copyCode}
              aria-label="Copy referral code"
              title={copied ? "Copied!" : "Copy referral code"}
              className="h-10 w-10 inline-flex items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-200 hover:border-white hover:text-white transition"
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
            <span className="text-xs text-ink-400 truncate">{referralUrl}</span>
          </div>
        </>
      ) : (
        /* Locked — the server withholds the code, so there is no control to
           press. An explanation, not a disabled button. */
        <div className="flex items-start gap-2.5 rounded-xl border border-ink-600 bg-ink-800/60 px-3 py-2.5">
          <Lock size={14} className="mt-0.5 shrink-0 text-ink-400" />
          <p className="text-[12px] text-ink-300 leading-relaxed">
            Your referral code is locked. {REFERRAL_UNLOCK_LABEL}. Anything
            you have already earned stays yours and is still claimable.
          </p>
        </div>
      )}

      <div className="mt-4 text-sm text-ink-300">
        Lifetime earnings:{" "}
        <strong className="text-white">
          ${(lifetimeEarningsCents / 100).toFixed(2)}
        </strong>
      </div>

      {/* Share to Timeline CTA — only when there is a link worth sharing. */}
      {programAccess && referralUrl && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-white text-white text-sm font-bold hover:bg-white hover:text-black transition"
          >
            <Send size={14} />
            Share to Timeline
          </button>
        </div>
      )}

      {composerOpen && (
        <ShareComposer
          defaultBody={defaultBody}
          earningsLine={earningsLine}
          onClose={() => setComposerOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * Modal composer that pre-fills referral copy and lets the user edit it
 * before posting to their timeline. The "Include earnings" toggle simply
 * appends the earnings line at submit time so users can keep their default
 * body clean while still flipping the brag on/off without retyping.
 */
function ShareComposer({
  defaultBody,
  earningsLine,
  onClose,
}: {
  defaultBody: string;
  earningsLine: string;
  onClose: () => void;
}) {
  const [body, setBody] = useState(defaultBody);
  const [includeEarnings, setIncludeEarnings] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Autofocus the textarea + put the cursor at the end so users can keep
  // typing without first deleting anything.
  useEffect(() => {
    const t = textareaRef.current;
    if (!t) return;
    t.focus();
    t.selectionStart = t.value.length;
    t.selectionEnd = t.value.length;
  }, []);

  // Lock body scroll while the modal is open so the page below can't
  // ghost-scroll under the dialog.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Esc to close — modal-standard.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Final post body = user-edited body + (optional) earnings line.
  const previewBody = includeEarnings ? body + earningsLine : body;
  const remaining = 480 - previewBody.length; // soft cap
  const overLimit = remaining < 0;

  async function submit() {
    if (submitting) return;
    if (!previewBody.trim()) {
      setError("Post can't be empty.");
      return;
    }
    if (overLimit) {
      setError("Post is too long.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: previewBody, media: [] }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Post failed (${res.status})`);
      }
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    // z-[200]: below the z-[100] mobile BottomMobileNav this dialog was
    // painted over — and the nav stayed tappable — at 375px.
    <div className="fixed inset-0 z-[200] flex items-center justify-center px-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      {/* Height-capped flex column (house modal recipe): the live preview
          grows one line per newline and the textarea is user-resizable, so
          without a cap the footer buttons walk off short viewports. */}
      <div className="relative w-full max-w-xl rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl flex flex-col max-h-[min(85vh,calc(100dvh-2rem))] overflow-hidden">
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-ink-700">
          <h3 className="text-base font-bold">Share to Timeline</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 inline-flex items-center justify-center rounded-full hover:bg-ink-700 transition"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
          <textarea
            ref={textareaRef}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            placeholder="Write something to go alongside your referral link…"
            className="w-full rounded-xl bg-ink-900 border border-ink-600 px-3 py-2 text-sm text-white placeholder:text-ink-500 outline-none focus:border-white resize-y"
          />

          {/* Earnings toggle */}
          <label className="flex items-start gap-3 cursor-pointer rounded-xl border border-ink-600 bg-ink-900/40 px-3 py-2.5 hover:border-ink-500 transition">
            <input
              type="checkbox"
              checked={includeEarnings}
              onChange={(e) => setIncludeEarnings(e.target.checked)}
              className="mt-0.5 accent-white"
            />
            <span className="text-sm">
              <span className="font-bold text-white">
                Include lifetime affiliate earnings
              </span>
              <span className="block text-[12px] text-ink-400 mt-0.5">
                Appends a line showing your total earnings to date — flex
                the bag, or leave it off for a softer pitch.
              </span>
            </span>
          </label>

          {/* Live preview — shows what will actually post, including the
              earnings line if the toggle is on. Helps users see the exact
              shape before sending. */}
          <div className="rounded-xl border border-ink-700 bg-ink-900/60 px-3 py-2 text-[12px] text-ink-300 whitespace-pre-wrap break-words">
            <div className="text-[10px] uppercase font-bold tracking-wider text-ink-400 mb-1">
              Preview
            </div>
            {previewBody}
          </div>

        </div>

        {/* Pinned footer — OUTSIDE the scroll body, so Cancel/Post never
            leave the screen no matter how tall the preview grows. The error
            lives HERE too: the button that produces it is always visible,
            so its feedback must be. */}
        <div className="shrink-0 border-t border-ink-700 px-5 py-3">
          {error && (
            <div className="mb-2 text-xs text-red-400">{error}</div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span
              className={
                "text-[11px] tabular-nums " +
                (overLimit ? "text-red-400" : "text-ink-400")
              }
            >
              {remaining} characters left
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 h-9 rounded-xl border border-ink-600 text-ink-200 text-sm font-semibold hover:border-white hover:text-white transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={submitting || overLimit || !previewBody.trim()}
                className="px-4 h-9 rounded-xl bg-white text-black text-sm font-bold inline-flex items-center gap-2 hover:bg-ink-200 transition disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Send size={14} />
                )}
                {submitting ? "Posting…" : "Post"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
