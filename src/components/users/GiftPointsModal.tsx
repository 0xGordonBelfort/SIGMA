"use client";

// GiftPointsModal — fast, native-feeling gift sheet that opens from
// any surface where an admin (canGiftPoints = true) might want to
// award engagement points to another user. First wired in: the
// UserProfileSheet that opens when tapping a chat author / PFP
// inside a live room, where the host can hand out points without
// breaking out of the live experience.
//
// Design beats:
//   • Same premium chrome as the Fund Wallet modal — rounded-3xl,
//     soft emerald glow, generous padding — so it feels like the
//     same family of "Sigma actions".
//   • Title surfaces the recipient's @handle so the host can
//     double-check at a glance.
//   • Big diamond + the live amount in extra-bold tabular nums
//     dominates the body, so dragging the slider feels weighty.
//   • Slider 25–1000 with snap-to-25 stepping (matches the Hearts
//     milestone bucket size used elsewhere in the engagement
//     scoreboard so values feel familiar).
//   • Single full-width green "Send Gift" CTA — primary action,
//     no second button to compete.
//
// Any failure shows an inline red message; the host can re-tap or
// close. Success closes the sheet and triggers the parent's
// onSent callback so the live UI can flash a quick confirmation.

import { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";

// Slider step matches the 25-heart milestone bucket size used by
// the points engine elsewhere — keeps the value feel familiar to
// hosts who think in "25 hearts = 2 points" terms.
const STEP = 25;
// MIN must sit ON the step grid: a range input's valid values are
// min + k·step, so the old min=1 produced 1/26/51/…/976 — the
// advertised 1,000 max was unreachable and every quick-pick chip
// (25/100/500/1000) fell off-grid, so one nudge after tapping a chip
// jumped the amount to 76/101/… and broke the chip highlight.
// 25 = one bucket, and the API still accepts 1..1000.
const MIN_AMOUNT = STEP;
const MAX_AMOUNT = 1000;
const DEFAULT_AMOUNT = 100;

/** /api/points/gift error codes → viewer copy. */
const GIFT_ERROR_COPY: Record<string, string> = {
  UNAUTHORIZED: "Your session expired — sign in again to gift points.",
  FORBIDDEN: "Your account isn't enabled to gift points.",
  CANNOT_GIFT_SELF: "You can't gift points to yourself.",
  RECIPIENT_NOT_FOUND: "That account no longer exists.",
  RECIPIENT_FROZEN: "This account is frozen — gifts are paused for it.",
  RATE_LIMITED: "Too many gifts in a short time — try again in a bit.",
};

export function GiftPointsModal({
  recipient,
  onClose,
  onSent,
}: {
  /** The user being gifted to. Just username + display name +
   *  recipient id — keep the surface small so the modal can be
   *  opened from many parents. */
  recipient: {
    id: string;
    username: string;
    displayName?: string | null;
  };
  /** Closes the modal. Always called on backdrop / X / Escape +
   *  after a successful send. */
  onClose: () => void;
  /** Optional callback fired AFTER a successful POST. Lets the
   *  parent flash a confetti / toast confirmation in the live room. */
  onSent?: (amount: number) => void;
}) {
  const [amount, setAmount] = useState<number>(DEFAULT_AMOUNT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Esc closes — modal-standard.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  // Body scroll lock while the modal is open so the live room
  // underneath doesn't ghost-scroll.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  async function send() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/points/gift", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recipientId: recipient.id,
          amount,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Viewer copy per server code — never a raw code like RECIPIENT_FROZEN.
        const code = typeof data.error === "string" ? data.error : "";
        throw new Error(
          GIFT_ERROR_COPY[code] ??
            (res.status === 429
              ? GIFT_ERROR_COPY.RATE_LIMITED
              : /\s/.test(code)
                ? code // a validation message (already a sentence)
                : "The gift didn't go through — try again.")
        );
      }
      onSent?.(amount);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-md flex items-center justify-center px-4 py-6"
      onClick={(e) => {
        if (busy) return;
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[420px] rounded-3xl border border-emerald-500/30 bg-ink-800 ring-1 ring-emerald-500/15 shadow-[0_24px_70px_-20px_rgba(16,185,129,0.5),0_0_0_1px_rgba(16,185,129,0.08)] overflow-hidden">
        {/* ── Header ──────────────────────────────────────────── */}
        <div className="relative bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent px-6 pt-6 pb-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300 disabled:opacity-50"
          >
            <X size={18} />
          </button>
          <h3 className="text-[17px] font-extrabold tracking-tight text-white pr-12">
            Gift Points to{" "}
            <span className="text-emerald-300">@{recipient.username}</span>
          </h3>
          <p className="text-[12px] text-ink-400 leading-snug mt-1">
            Award {recipient.displayName ?? `@${recipient.username}`} engagement
            points instantly. Lands on their leaderboard score the next time it
            recomputes.
          </p>
        </div>

        {/* ── Body ────────────────────────────────────────────── */}
        <div className="px-6 pb-6 pt-3 space-y-5">
          {/* Big amount display — the visual anchor. Diamond +
              extra-bold tabular nums so dragging the slider feels
              weighty. Pulses very subtly on change via the green
              text-shadow. */}
          <div className="flex items-center justify-center gap-3 py-3">
            <DiamondGlyph size={36} />
            <span
              className="text-5xl font-extrabold text-white tabular-nums tracking-tight"
              style={{
                textShadow: "0 0 18px rgba(74, 222, 128, 0.4)",
              }}
            >
              {amount.toLocaleString()}
            </span>
          </div>

          {/* Slider — 25 to 1000, step 25. Min/max labels sit beneath
              the track so the host can eyeball the range without
              hunting. The native input gets a dark green accent so
              it picks up Sigma's brand color in browsers that
              respect `accent-color`. */}
          <div className="space-y-2">
            <input
              type="range"
              min={MIN_AMOUNT}
              max={MAX_AMOUNT}
              step={STEP}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              disabled={busy}
              className="w-full accent-emerald-400 cursor-pointer disabled:opacity-50"
            />
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.16em] font-bold text-ink-400">
              <span>{MIN_AMOUNT}</span>
              <span>{MAX_AMOUNT.toLocaleString()}</span>
            </div>
          </div>

          {/* Quick-pick chips — let the host slam common amounts
              without dragging. 25 / 100 / 500 / 1000 covers the
              range from "small kudos" to "major recognition". */}
          <div className="flex items-center justify-center gap-2">
            {[25, 100, 500, 1000].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setAmount(v)}
                disabled={busy}
                className={
                  "h-8 px-3 rounded-full text-[11px] font-extrabold uppercase tracking-wider transition disabled:opacity-50 " +
                  (amount === v
                    ? "bg-emerald-500/30 text-emerald-200 border border-emerald-400/50"
                    : "bg-ink-800 text-ink-300 border border-ink-700 hover:border-ink-500 hover:text-white")
                }
              >
                {v >= 1000 ? "1K" : v}
              </button>
            ))}
          </div>

          {error && (
            <p className="text-[12px] text-red-300 leading-relaxed text-center">
              {error}
            </p>
          )}

          {/* Send Gift CTA — full-width emerald button. Disabled
              while in flight so the host can't double-fire. */}
          <button
            type="button"
            onClick={send}
            disabled={busy}
            className="w-full h-12 rounded-2xl bg-emerald-400 text-black text-[14px] font-extrabold hover:bg-emerald-300 transition shadow-[0_8px_24px_-8px_rgba(74,222,128,0.5)] disabled:opacity-60 inline-flex items-center justify-center gap-2"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {busy ? "Sending…" : "Send Gift"}
          </button>
        </div>
      </div>
    </div>
  );
}
