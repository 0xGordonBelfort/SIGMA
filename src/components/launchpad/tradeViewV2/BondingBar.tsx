"use client";

// BondingBar — the bonding-curve section above the chart.
// CHANGE #1: no card/bubble, no black background, no blinking dot — the label,
// bar and metrics now match the bottom-right "Bonding curve progress" card
// (bold-white label + %, muted 12px metrics).
// CHANGE #2: mode="ath" turns the fill YELLOW (sparkler kept), flips the label to
// "ATH", and shows the all-time-high value on the right instead of the %.
//
// It keeps TokenTradingView's flyMilestoneToBalance, so each milestone flies a
// burst of diamonds from the bar to the header Diamond counter and credits it
// (via the tv2:diamond-credit event the HeaderActionRow listens for).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BondingCurveBar,
  DiamondGlyph as BondDiamondGlyph,
} from "@/components/launchpad/BondingCurveBar";

interface FlyD {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  size: number;
  delay: number;
  duration: number;
}

// Matches DiamondRewards' FLY_DURATION so every diamond travel reads the same.
const FLY_MS = 1500;

// The single flier — copied verbatim from TokenTradingView (double-rAF inline
// transition toggle, neon gem glyph).
function FlyDiamondFx({ d }: { d: FlyD }) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []);
  return (
    <span
      className="absolute text-green-300"
      style={{
        left: d.x,
        top: d.y,
        transform: go
          ? `translate(calc(-50% + ${d.dx}px), calc(-50% + ${d.dy}px)) scale(0.5) rotate(220deg)`
          : "translate(-50%, -50%) scale(1) rotate(0deg)",
        opacity: go ? 0.12 : 1,
        transition: `transform ${d.duration}ms cubic-bezier(0.45, 0, 0.2, 1) ${d.delay}ms, opacity ${d.duration}ms ease-in ${d.delay}ms`,
        willChange: "transform, opacity",
        filter: "drop-shadow(0 0 8px rgba(74,222,128,0.9))",
      }}
      aria-hidden
    >
      <BondDiamondGlyph size={d.size} />
    </span>
  );
}

export function BondingBar({
  seed,
  mode = "bonding",
  athValue,
  raised,
  remaining,
  progress,
  fliers = true,
}: {
  seed: string;
  /** "bonding" (curve climbing) or "ath" (graduated — shows the all-time high). */
  mode?: "bonding" | "ath";
  /** All-time-high value shown on the right in ATH mode (replaces the %).
   *  Undefined when no ATH aggregate exists — the readout is then hidden
   *  rather than showing a fabricated high. */
  athValue?: string;
  /** The raise and the distance left to graduation, ALREADY IN DOLLARS.
   *
   *  ⚠️ THIS BAR DOES NOT CONVERT, AND MUST NOT LEARN HOW. It took
   *  `raisedSol`/`graduationSol` and multiplied by `useSolUsd()`, which is
   *  correct exactly as long as every launch is on Solana. Robinhood's raise
   *  lives in the same column in WEI, so a 4.2 ETH raise reached this component
   *  as 4,200,000,000 "SOL" and rendered as "$840,000,000,000 in bonding
   *  curve". The component could not have caught that: it never knew the chain.
   *
   *  So the conversion happens at the call site, which does know, and the three
   *  states are distinguished explicitly rather than by which null it is:
   *    • omitted / null  — this launch reports no raise. "Curve progress
   *                        unavailable"; nothing is implied about the number.
   *    • { usd: null }   — the raise is known, the RATE is not (oracle down).
   *                        Withheld as "—", per the USD-first rule.
   *    • { usd: n }      — stated. */
  raised?: { usd: number | null } | null;
  remaining?: { usd: number | null } | null;
  /** REAL curve progress 0..100. Passing it makes the bar controlled; omitting
   *  it keeps the seeded demo climb. */
  progress?: number | null;
  /** Milestone diamond fliers + the tv2:diamond-credit dispatch — both aim at
   *  the TradeViewV2 header (body portal at z-[300]). Hosts outside that
   *  header (the live room's metrics panel) pass false. */
  fliers?: boolean;
}) {
  // USD-first: the caller states these in dollars at ITS OWN chain's live rate
  // and withholds them ("—") while that oracle is down. No rate hook here —
  // this component cannot know which chain the launch is on, and a rate hook
  // it could reach for would only ever be the wrong one half the time.
  const [flyDiamonds, setFlyDiamonds] = useState<FlyD[]>([]);
  const flyIdRef = useRef(0);

  // flyMilestoneToBalance — verbatim from TokenTradingView, except crediting the
  // header counter is done through a custom event (the counter's state lives in
  // HeaderActionRow) instead of a local setDiamondCount.
  const flyMilestoneToBalance = (amount: number, originRect: DOMRect | null) => {
    if (!originRect) return;
    const counter = document
      .querySelector('button[aria-label="Diamond rewards"]')
      ?.getBoundingClientRect();
    const ox = originRect.left + originRect.width / 2;
    const oy = originRect.top + originRect.height / 2;
    const tx = counter ? counter.left + counter.width / 2 : ox + 220;
    const ty = counter ? counter.top + counter.height / 2 : oy - 40;
    const count = amount >= 1000 ? 16 : amount >= 300 ? 12 : amount >= 50 ? 8 : 6;
    const items: FlyD[] = [];
    for (let i = 0; i < count; i++) {
      const x = ox + (Math.random() - 0.5) * 40;
      const y = oy + (Math.random() - 0.5) * 22;
      items.push({
        id: ++flyIdRef.current,
        x,
        y,
        dx: tx - x,
        dy: ty - y,
        size: 12 + Math.round(Math.random() * 8),
        delay: Math.round(Math.random() * 200),
        duration: FLY_MS + Math.round(Math.random() * 260),
      });
    }
    setFlyDiamonds((prev) => [...prev, ...items]);
    const ids = new Set(items.map((it) => it.id));
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("tv2:diamond-credit", { detail: amount })
      );
    }, FLY_MS + 200);
    window.setTimeout(
      () => setFlyDiamonds((prev) => prev.filter((d) => !ids.has(d.id))),
      FLY_MS + 600
    );
  };

  const isAth = mode === "ath";
  // A graduated token has finished the curve, so the ATH-style bar sits full.
  // While bonding it tracks the token's real position.
  const barProgress = isAth ? 100 : progress;

  return (
    <div>
      {/* label — matches the bottom-right "Bonding curve progress" card */}
      <div className="text-[14px] font-bold text-white">
        {isAth ? "ATH" : "Bonding curve progress"}
      </div>

      {/* bar + right-side metric — live % in bonding mode, ATH value in ATH mode.
          ATH mode fills the bar yellow (sparkler kept running). */}
      <div className="mt-2 flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <BondingCurveBar
            seed={seed}
            metrics={null}
            progress={barProgress}
            showPercent
            sparkler
            // Only the seeded demo climb loops; a controlled bar sits at the
            // token's real position.
            loop={barProgress == null}
            portalBursts={fliers}
            onMilestone={(_milestone, diamonds, originRect) =>
              fliers && flyMilestoneToBalance(diamonds, originRect)
            }
            percentClassName={
              isAth
                ? "hidden"
                : "w-12 shrink-0 text-right text-[14px] font-bold tabular-nums text-white"
            }
            barClassName="rounded-full h-[11px] border-transparent bg-[#242824]"
            fillStyle={
              isAth
                ? {
                    background:
                      "linear-gradient(90deg, #a16207 0%, #eab308 55%, #fde047 100%)",
                  }
                : {
                    background:
                      "linear-gradient(90deg, #255a3b 0%, #46c179 60%, #86efac 100%)",
                  }
            }
          />
        </div>
        {/* No ATH aggregate is indexed, so the slot shows the value only when a
            caller actually has one — never a fabricated high. */}
        {isAth && athValue && (
          <span className="shrink-0 text-[14px] font-bold tabular-nums text-white">
            {athValue}
          </span>
        )}
      </div>

      {/* metrics — match the bottom-right card */}
      <div className="mt-1.5 flex items-center justify-between text-[12px] text-[#8b938b]">
        <span>
          {isAth
            ? "Bonded — trading on the DEX"
            : raised
              ? `${
                  raised.usd != null
                    ? `$${Math.round(raised.usd).toLocaleString()}`
                    : "—"
                } in bonding curve`
              : "Curve progress unavailable"}
        </span>
        {!isAth && raised && remaining && (
          <span>
            {remaining.usd != null
              ? `$${Math.round(Math.max(0, remaining.usd)).toLocaleString()}`
              : "—"}{" "}
            to graduate
          </span>
        )}
      </div>

      {flyDiamonds.length > 0 &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-[300]">
            {flyDiamonds.map((d) => (
              <FlyDiamondFx key={d.id} d={d} />
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
