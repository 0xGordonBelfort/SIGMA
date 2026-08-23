"use client";

// Pump.Max — first-visit risk disclaimer modal.
//
// Renders nothing on the server / first client paint. After mount, checks
// localStorage for an acknowledgement key and pops the modal if the user
// hasn't accepted yet. Once they tap "I Understand", the timestamp is
// written and the modal never returns (unless the storage key is bumped).
//
// The key is versioned (`-v1`) so we can re-prompt every user if the
// terms ever change — bump to `-v2` and everyone sees the new text.
//
// Notes:
//   - localStorage access is wrapped in try/catch because Safari private
//     mode + some embedded WebViews throw on access. If storage is
//     unavailable we fail OPEN (show the modal every time) — better to
//     over-warn than under-warn on a high-risk product.
//   - Body scroll is locked while open so the form behind the modal
//     can't be scrolled past it.
//   - Modal has no escape hatch (no X, no backdrop-tap-to-close). The
//     user must press "I Understand" — that's the whole point.

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";

const STORAGE_KEY = "pump-max-disclaimer-ack-v1";

export function PumpMaxDisclaimer() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      const ack = window.localStorage.getItem(STORAGE_KEY);
      if (!ack) setOpen(true);
    } catch {
      // Storage blocked — fail open so the user still sees the warning.
      setOpen(true);
    }
  }, []);

  // Lock body scroll while the modal is up — the form behind it would
  // otherwise be scrollable, which feels broken under a forced ack.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  function acknowledge() {
    try {
      window.localStorage.setItem(STORAGE_KEY, new Date().toISOString());
    } catch {
      // ignore storage failures — the modal still closes for this session
    }
    setOpen(false);
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md"
      // Backdrop intentionally NOT closeable — user must acknowledge.
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pump-max-disclaimer-title"
        aria-describedby="pump-max-disclaimer-body"
        className="
          relative w-full max-w-md rounded-3xl
          border border-red-500/30 bg-ink-800
          p-6 lg:p-7 space-y-5
        "
        style={{
          boxShadow:
            "0 40px 80px -20px rgba(0, 0, 0, 0.85), 0 0 28px rgba(239, 68, 68, 0.2)",
        }}
      >
        {/* ─── Glyph + headline ───────────────────────────────────
            Centered ShieldAlert in a red-tinted square sets the
            "this is serious, stop and read" tone before the eye
            even reaches the body copy. */}
        <div className="flex flex-col items-center text-center">
          <div className="h-14 w-14 rounded-2xl border border-red-500/40 bg-red-500/10 inline-flex items-center justify-center mb-3">
            <ShieldAlert size={26} className="text-red-300" />
          </div>
          <h2
            id="pump-max-disclaimer-title"
            className="text-2xl lg:text-[26px] font-extrabold tracking-tight leading-tight"
          >
            Never Down More than 10%.
          </h2>
        </div>

        {/* ─── Body copy ────────────────────────────────────────── */}
        <div
          id="pump-max-disclaimer-body"
          className="text-sm leading-relaxed text-ink-200 space-y-3"
        >
          <p>
            You are contributing to a Pump.Max that buys on{" "}
            <a
              href="https://pump.fun"
              target="_blank"
              rel="noopener noreferrer"
              className="text-white font-semibold underline underline-offset-2 decoration-ink-500 hover:decoration-white transition"
            >
              Pump.fun
            </a>{" "}
            in one batch when the raise target is met.
          </p>
          <p>
            Because of the one-to-one liquidity ratio before the bonding
            curve is filled, total fees are capped at 10%. Even if the
            token dumps immediately after launch, your maximum loss is
            the 10% fee.
          </p>
          <p className="text-white font-semibold">
            A per-wallet cap applies. This is a high-risk DeFi product.
          </p>
        </div>

        {/* ─── Acknowledge ──────────────────────────────────────── */}
        <button
          type="button"
          onClick={acknowledge}
          autoFocus
          className="
            w-full h-12 rounded-2xl
            bg-white text-black
            font-extrabold tracking-wide text-base
            transition
            hover:bg-ink-100 active:scale-[0.99]
            focus:outline-none focus:ring-2 focus:ring-white/60 focus:ring-offset-2 focus:ring-offset-ink-900
          "
        >
          I Understand
        </button>
      </div>
    </div>
  );
}
