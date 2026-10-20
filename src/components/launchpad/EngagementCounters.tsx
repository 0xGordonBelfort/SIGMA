"use client";

// EngagementCounters + EngagementFxLayer — the live Trading View modal's
// top-right hearts/diamonds counters and the particle layer that animates
// them.
//
//   • EngagementCounters — two side-by-side chips (Hearts left, Diamonds
//     right) that sit to the left of the modal's layout dropdown. The
//     heart chip is tappable (adds a heart). Both numbers roll up when
//     their value changes; the diamond number also pops.
//   • EngagementFxLayer — a frame-filling, click-through overlay that
//     renders hearts floating up from a tap point and diamonds streaming
//     from a source (the bonding bar, or a heart milestone) toward the
//     diamond counter.
//
// The modal owns the state + spawn logic (hearts/diamonds totals, the
// 25-hearts→2-diamonds rule, bonding-curve milestone payouts); this file
// is the presentation + animation.

import { useEffect, useRef, useState, type RefObject } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "./BondingCurveBar";

/** A heart flying from the tap point toward the heart counter
 *  (all coords frame-local; dx/dy is the delta to the counter). */
export interface FlyingHeart {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  size: number;
  delay: number;
  duration: number;
}

/** A diamond travelling from a source toward the diamond counter
 *  (all coords frame-local; dx/dy is the delta to the counter). */
export interface FlyingDiamond {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  size: number;
  delay: number;
  duration: number;
}

/** A "+N 💎 You" chip that pops at the tap point — the sender's own
 *  reward for crossing a 25-heart milestone (the creator's matching
 *  reward streams up to the diamond counter separately). */
export interface FloatingReward {
  id: number;
  x: number;
  y: number;
  amount: number;
}

/* ── Counters ──────────────────────────────────────────────────── */

export function EngagementCounters({
  hearts,
  diamonds,
  onTapHeart,
  heartRef,
  diamondRef,
}: {
  hearts: number;
  diamonds: number;
  /** Tap the heart chip → add a heart (flies to this chip). */
  onTapHeart: (clientX: number, clientY: number) => void;
  /** Ref on the heart chip so the modal can fly hearts to it. */
  heartRef: RefObject<HTMLButtonElement | null>;
  /** Ref on the diamond chip so the modal can fly diamonds to it. */
  diamondRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="flex items-center gap-1.5">
      {/* Hearts — tappable; the count pops + rolls on every tap. */}
      <button
        ref={heartRef}
        type="button"
        onClick={(e) => onTapHeart(e.clientX, e.clientY)}
        aria-label="Add a heart"
        title="Tap to send a heart"
        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full bg-black/65 backdrop-blur border border-white/15 text-pink-300 hover:border-pink-400/50 hover:text-pink-200 active:scale-90 transition"
        style={{ textShadow: "0 0 6px rgba(244,114,182,0.45)" }}
      >
        <Heart size={13} fill="currentColor" />
        <AnimatedCount value={hearts} pop className="text-[12px] font-extrabold" />
      </button>
      {/* Diamonds — display only; lands the milestone + heart payouts. */}
      <div
        ref={diamondRef}
        aria-label={`${diamonds.toLocaleString()} diamonds`}
        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full bg-black/65 backdrop-blur border border-white/15 text-green-300"
        style={{ textShadow: "0 0 6px rgba(74,222,128,0.5)" }}
      >
        <DiamondGlyph size={13} />
        <AnimatedCount
          value={diamonds}
          pop
          className="text-[12px] font-extrabold"
        />
      </div>
    </div>
  );
}

/** A number that tweens (rolls) from its previous value to the new one
 *  whenever `value` changes, with an optional scale pop on each change. */
function AnimatedCount({
  value,
  className,
  pop = false,
}: {
  value: number;
  className?: string;
  pop?: boolean;
}) {
  const [display, setDisplay] = useState(value);
  // Mirror the live display in a ref so a new tween (e.g. a rapid burst
  // of heart taps) resumes from where the number currently is rather
  // than snapping back to a stale start.
  const displayRef = useRef(value);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    const from = displayRef.current;
    const to = value;
    if (from === to) return;
    setBump((b) => b + 1);
    const dur = 650;
    const startedAt = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = Math.round(from + (to - from) * eased);
      displayRef.current = v;
      setDisplay(v);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        displayRef.current = to;
        setDisplay(to);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <span
      // Re-keyed on each change so the pop animation replays.
      key={pop ? bump : undefined}
      className={cn("inline-block tabular-nums", className, pop && bump > 0 && "sigma-count-pop")}
    >
      {formatCount(display)}
    </span>
  );
}

/* ── FX layer ──────────────────────────────────────────────────── */

export function EngagementFxLayer({
  hearts,
  diamonds,
  rewards,
}: {
  hearts: FlyingHeart[];
  diamonds: FlyingDiamond[];
  rewards: FloatingReward[];
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[150] overflow-hidden">
      {hearts.map((h) => (
        <FlyingHeartFx key={h.id} h={h} />
      ))}
      {diamonds.map((d) => (
        <FlyingDiamondFx key={d.id} d={d} />
      ))}
      {rewards.map((r) => (
        <SenderRewardFx key={r.id} r={r} />
      ))}
    </div>
  );
}

function SenderRewardFx({ r }: { r: FloatingReward }) {
  // Outer node positions/centres at the tap point; the inner span runs
  // the pop-up-and-fade so the centring transform isn't clobbered.
  return (
    <div
      className="absolute"
      style={{ left: r.x, top: r.y, transform: "translate(-50%, -50%)" }}
      aria-hidden
    >
      <span
        className="sigma-bond-reward inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-green-200 border border-green-400/45 bg-black/75 backdrop-blur whitespace-nowrap"
        style={{
          boxShadow:
            "0 0 12px rgba(74,222,128,0.5), inset 0 0 6px rgba(74,222,128,0.15)",
          textShadow: "0 0 8px rgba(74,222,128,0.7)",
        }}
      >
        +{r.amount}
        <DiamondGlyph size={11} />
        <span className="text-green-300/80 uppercase tracking-wider text-[9px]">
          You
        </span>
      </span>
    </div>
  );
}

function FlyingHeartFx({ h }: { h: FlyingHeart }) {
  // Same fly-to-counter mechanic as the diamonds: start at the tap
  // point, then transition toward the heart counter (top-right).
  const [go, setGo] = useState(false);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);
  return (
    <span
      className="absolute text-pink-400"
      style={{
        left: h.x,
        top: h.y,
        transform: go
          ? `translate(-50%, -50%) translate(${h.dx}px, ${h.dy}px) scale(0.6)`
          : "translate(-50%, -50%) scale(1)",
        opacity: go ? 0.2 : 1,
        transition: `transform ${h.duration}ms cubic-bezier(0.4, 0, 0.2, 1) ${h.delay}ms, opacity ${h.duration}ms ease-in ${h.delay}ms`,
        filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.5))",
        willChange: "transform, opacity",
      }}
      aria-hidden
    >
      <Heart size={h.size} fill="currentColor" />
    </span>
  );
}

function FlyingDiamondFx({ d }: { d: FlyingDiamond }) {
  // Toggle to the target transform on the frame after mount so the CSS
  // transition runs (double rAF guarantees the initial state painted).
  const [go, setGo] = useState(false);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);
  return (
    <span
      className="absolute"
      style={{
        left: d.x,
        top: d.y,
        transform: go
          ? `translate(${d.dx}px, ${d.dy}px) scale(0.5)`
          : "translate(0, 0) scale(1)",
        opacity: go ? 0.12 : 1,
        transition: `transform ${d.duration}ms cubic-bezier(0.45, 0, 0.2, 1) ${d.delay}ms, opacity ${d.duration}ms ease-in ${d.delay}ms`,
        willChange: "transform, opacity",
      }}
      aria-hidden
    >
      <DiamondGlyph size={d.size} />
    </span>
  );
}

/* ── Helpers ───────────────────────────────────────────────────── */

function formatCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
}

/** Deterministic seed for a token's heart total — rounded to a clean
 *  multiple of 25 so the first 25-heart → diamond reward lands on a
 *  whole batch of taps. `demo` is the viewer's demo switch (useDemoMode()
 *  on the client), REQUIRED so a caller cannot forget it. */
export function seedHearts(mint: string, demo: boolean): number {
  // Fabricated social proof — only with the viewer's demo switch on. A real
  // beta must not show invented engagement next to real buy buttons; start
  // at 0.
  if (!demo) return 0;
  const h = hash(mint, 0x9e3779b1);
  const base = 400 + (h % 4200); // ~400 – 4.6K
  return Math.round(base / 25) * 25;
}

/** Deterministic seed for a creator's diamond balance (0 unless `demo`). */
export function seedDiamonds(mint: string, demo: boolean): number {
  if (!demo) return 0;
  const h = hash(mint, 0x85ebca6b);
  return 1_000 + (h % 9_000); // ~1K – 10K
}

/** Deterministic seed for a pool's repost/share total (0 unless `demo`). */
export function seedShares(mint: string, demo: boolean): number {
  if (!demo) return 0;
  const h = hash(mint, 0xc2b2ae35);
  return 50 + (h % 950); // ~50 – 1K
}

function hash(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
