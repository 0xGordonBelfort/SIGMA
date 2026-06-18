"use client";

// DiamondWinModal — the result sheet shown after the Wheel settles. Premium +
// collectible: a framed, breathing prize gem over a tinted blurred-gem backdrop,
// the headline result, and a path back into the loop (list a won collectible on the
// Market, or spin again). Outcome drives the colour + copy; `null` = closed. The big
// celebratory burst is fired separately by the parent (DiamondExplosion).
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Gem, X } from "lucide-react";
import { TIERS, type DiamondTier } from "@/lib/diamonds/tiers";
import { GREEN_REWARD, type WheelOutcome } from "@/lib/diamonds/wheel";

const GREEN_RGB = "74,222,128";
const MUTED_RGB = "100,116,139";

function isTier(o: WheelOutcome): o is DiamondTier {
  return o === "gold" || o === "silver" || o === "bronze";
}

export function DiamondWinModal({
  outcome,
  onClose,
  onSell,
}: {
  outcome: WheelOutcome | null;
  onClose: () => void;
  /** "List on Market" for a won collectible (switches to the Sell tab). */
  onSell: () => void;
}) {
  useEffect(() => {
    if (!outcome) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [outcome, onClose]);

  if (!outcome) return null;

  const won = isTier(outcome) || outcome === "green2x";
  const rgb = isTier(outcome)
    ? TIERS[outcome].rgb
    : outcome === "green2x"
      ? GREEN_RGB
      : MUTED_RGB;
  const ac = (a: number) => `rgba(${rgb},${a})`;

  const eyebrow = isTier(outcome)
    ? "Rare collectible won"
    : outcome === "green2x"
      ? "Bonus"
      : "No win";
  const title = isTier(outcome)
    ? TIERS[outcome].label + "!"
    : outcome === "green2x"
      ? `+${GREEN_REWARD.toLocaleString()} Green`
      : "So close!";
  const sub = isTier(outcome)
    ? "Added to your collection — list it on the Market whenever you like."
    : outcome === "green2x"
      ? "Double your stake back in Green Diamonds."
      : "That spin didn't land a prize. Give the wheel another go.";

  return createPortal(
    <div
      className="fixed inset-0 z-[320] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Wheel result"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-fade-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />

      <div className="animate-sigma-pop-in relative w-full max-w-[416px] overflow-hidden rounded-3xl border border-ink-700 bg-ink-900 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.85)]">
        {/* tinted ambient lift */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-48"
          style={{ background: `radial-gradient(72% 100% at 50% 0%, ${ac(0.22)}, transparent 70%)` }}
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3.5 top-3.5 z-10 grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
        >
          <X size={18} />
        </button>

        <div className="relative px-6 pb-6 pt-8">
          {/* framed, breathing prize gem over a blurred-gem backdrop */}
          <div className="relative mx-auto grid h-[140px] w-[140px] place-items-center">
            <div aria-hidden className="absolute inset-0 overflow-hidden">
              <span className="absolute -left-2 top-5 blur-md" style={{ color: ac(0.34) }}>
                <Gem size={58} fill="currentColor" />
              </span>
              <span className="absolute -right-1 bottom-3 blur-md" style={{ color: ac(0.28) }}>
                <Gem size={50} fill="currentColor" />
              </span>
              <span className="absolute right-7 -top-1 blur-[4px]" style={{ color: ac(0.22) }}>
                <Gem size={34} fill="currentColor" />
              </span>
            </div>
            <div
              className="grid h-[116px] w-[116px] place-items-center rounded-2xl bg-white/[0.03]"
              style={{ border: `1px solid ${ac(0.3)}`, boxShadow: `inset 0 0 30px ${ac(0.16)}` }}
            >
              <span className="animate-diamond-breathe" style={{ color: ac(won ? 1 : 0.7) }}>
                <Gem size={76} fill={won ? "currentColor" : "none"} />
              </span>
            </div>
          </div>

          <div className="mt-5 text-center">
            <div
              className="text-[11px] font-extrabold uppercase tracking-[0.18em]"
              style={{ color: ac(0.95) }}
            >
              {eyebrow}
            </div>
            <h2 className="mt-1.5 text-[28px] font-extrabold leading-tight text-white">
              {title}
            </h2>
            <p className="mx-auto mt-2 max-w-[300px] text-[13px] font-medium text-ink-400">
              {sub}
            </p>
          </div>

          <div className="mt-6 flex gap-3">
            {isTier(outcome) ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 flex-1 rounded-xl bg-ink-800 text-[14px] font-semibold text-ink-200 ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
                >
                  Spin again
                </button>
                <button
                  type="button"
                  onClick={onSell}
                  className="h-11 flex-[1.3] rounded-xl text-[14px] font-bold text-black transition active:scale-[0.98]"
                  style={{ background: `rgb(${rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.6)}` }}
                >
                  List on Market
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="h-11 w-full rounded-xl text-[14px] font-bold text-black transition active:scale-[0.98]"
                style={{
                  background: won ? `rgb(${rgb})` : "rgb(226,232,240)",
                  boxShadow: won ? `0 8px 24px -6px ${ac(0.6)}` : "none",
                }}
              >
                Spin again
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
