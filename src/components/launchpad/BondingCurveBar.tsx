"use client";

// BondingCurveBar — the live Trading View's title-area metric bubble,
// upgraded into a bonding-curve progress bar. It keeps the existing
// MC / Holders / 24h readout fully readable on top, and turns the
// bubble's background into a low-opacity green fill that grows left→
// right toward the 69K graduation target.
//
// • The fill carries a soft shimmer sweep + a glowing leading edge so
//   it reads as "live / filling".
// • A small "69K" target marker sits at the right edge.
// • Progress auto-climbs over the session (simulated buys). Each time
//   it crosses a milestone, the creator is rewarded with an escalating
//   diamond payout — celebrated with a burst of neon diamonds rising
//   off the bar + a "+N 💎" chip. The 69K graduation is a GRAND finale.
//
// Drop-in for the inline bubble that used to live in PinnedTokenDrawer:
// same outer chrome (h-10, rounded-full, ink-900/80 + border) so the
// surrounding header layout is unchanged.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

const TARGET = 69_000;

// Ordered bonding-curve milestones → escalating diamond rewards. The
// final one is graduation at the 69K target: a GRAND finale with a much
// bigger payout + a larger, more dramatic burst than the rest.
interface Milestone {
  at: number;
  diamonds: number;
  grand?: boolean;
}
const MILESTONES: readonly Milestone[] = [
  { at: 10_000, diamonds: 50 },
  { at: 20_000, diamonds: 100 },
  { at: 30_000, diamonds: 200 },
  { at: 40_000, diamonds: 400 },
  { at: 50_000, diamonds: 800 },
  { at: 60_000, diamonds: 1_500 },
  { at: 69_000, diamonds: 6_900, grand: true },
];

/** Index of the highest milestone already reached at value `v` (so a
 *  seeded start doesn't re-fire milestones it opens beyond). -1 = none. */
function milestoneIndexAt(v: number): number {
  let idx = -1;
  for (let i = 0; i < MILESTONES.length; i++) {
    if (v >= MILESTONES[i].at) idx = i;
    else break;
  }
  return idx;
}

interface ActiveBurst {
  id: number;
  diamonds: number;
  /** The 69K graduation milestone — a bigger, more dramatic burst. */
  grand: boolean;
}

export function BondingCurveBar({
  seed,
  metrics,
  paused = false,
  onMilestone,
}: {
  /** Deterministic seed (token mint or prediction-market id) for the
   *  curve's starting climb point — so a given subject always opens at
   *  the same place. */
  seed: string;
  /** The readout overlaid on the fill — token MC/Holders/24h
   *  (TokenBondingMetrics), or a prediction market's volume/Yes/No. */
  metrics: ReactNode;
  /** Hold the curve (no climb, no milestone bursts) — set while the
   *  room title directly above is being edited, so the rising diamonds
   *  never drift over the title input. */
  paused?: boolean;
  /** Fired when the curve crosses a new milestone, with the milestone
   *  value, the diamond payout, and the bar's on-screen rect (origin for
   *  the diamonds-fly-to-counter animation). */
  onMilestone?: (
    milestone: number,
    diamonds: number,
    originRect: DOMRect | null
  ) => void;
}) {
  // Deterministic per-seed start so a given subject always opens at the
  // same point — seeded a few K below a milestone so the first reward
  // fires within ~5-12s of viewing.
  const start = useMemo(() => seedStart(seed), [seed]);
  const [value, setValue] = useState(start);
  const [bursts, setBursts] = useState<ActiveBurst[]>([]);
  // Index of the highest milestone already rewarded — initialised to
  // whatever the seed start already sits past so we never burst for
  // milestones the token "opened" beyond.
  const lastMilestoneIdxRef = useRef(milestoneIndexAt(start));
  const burstIdRef = useRef(0);
  // The bubble element — its rect is the origin point for the
  // diamonds-fly-to-counter animation the modal runs on each reward.
  const barRef = useRef<HTMLDivElement>(null);
  const onMilestoneRef = useRef(onMilestone);
  useEffect(() => {
    onMilestoneRef.current = onMilestone;
  }, [onMilestone]);

  // Re-seed when the modal swaps to a different token.
  useEffect(() => {
    setValue(start);
    setBursts([]);
    lastMilestoneIdxRef.current = milestoneIndexAt(start);
  }, [start]);

  // Auto-climb — simulated buys nudge the curve up every 2s until it
  // graduates at the 69K target, then stops. Held entirely while
  // `paused` (the room title is being edited) so no milestone can fire
  // over the title input; resumes when editing ends.
  useEffect(() => {
    if (paused) return;
    const tick = window.setInterval(() => {
      setValue((v) => {
        if (v >= TARGET) {
          window.clearInterval(tick);
          return TARGET;
        }
        return Math.min(TARGET, v + 500 + Math.random() * 900);
      });
    }, 2000);
    return () => window.clearInterval(tick);
  }, [start, paused]);

  // Milestone detection — runs whenever the value advances. Walks the
  // ordered milestone list in case a single tick vaults more than one.
  useEffect(() => {
    let idx = lastMilestoneIdxRef.current;
    const fresh: ActiveBurst[] = [];
    while (idx + 1 < MILESTONES.length && value >= MILESTONES[idx + 1].at) {
      idx++;
      const m = MILESTONES[idx];
      fresh.push({
        id: ++burstIdRef.current,
        diamonds: m.diamonds,
        grand: !!m.grand,
      });
      onMilestoneRef.current?.(
        m.at,
        m.diamonds,
        barRef.current?.getBoundingClientRect() ?? null
      );
    }
    if (idx === lastMilestoneIdxRef.current) return;
    lastMilestoneIdxRef.current = idx;
    setBursts((prev) => [...prev, ...fresh]);
    // Clear each burst after its animation window so the DOM stays lean.
    // The grand finale runs longer, so it lingers a touch more.
    fresh.forEach((b) => {
      window.setTimeout(() => {
        setBursts((prev) => prev.filter((x) => x.id !== b.id));
      }, b.grand ? 3600 : 2600);
    });
  }, [value]);

  const pct = Math.min(100, Math.max(0, (value / TARGET) * 100));
  // Pulse cadence for the "69K" marker — 2200ms at the start, tightening
  // to 500ms as the curve approaches the target so it visibly quickens.
  const pulseDur = Math.round(2200 - 1700 * (pct / 100));

  return (
    // Outer wrapper has NO overflow clip so milestone diamonds can rise
    // above the bar; the bubble itself clips the fill to its radius.
    <div className="relative w-full">
      <div className="flex items-center gap-2.5">
        {/* Progress bubble — holds the `metrics` readout and fills the
            row up to (but not past) the 69K marker. flex-1 keeps the
            metrics in their spread positions; the green fill grows L→R. */}
        <div
          ref={barRef}
          className="relative flex-1 min-w-0 h-10 rounded-full bg-ink-900/80 backdrop-blur border border-ink-700 overflow-hidden"
        >
          {/* Progress fill — low-opacity green, grows L→R, with a shimmer
              sweep and a glowing leading edge. */}
          <div
            className="absolute inset-y-0 left-0 z-0 overflow-hidden rounded-l-full"
            style={{ width: `${pct}%`, transition: "width 700ms ease-out" }}
          >
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(90deg, rgba(34,197,94,0.08), rgba(34,197,94,0.22))",
              }}
            />
            <div
              aria-hidden
              className="absolute inset-0 sigma-bond-shimmer"
              style={{
                background:
                  "linear-gradient(90deg, transparent, rgba(134,239,172,0.30), transparent)",
              }}
            />
            {/* Leading edge cap + glow */}
            <div
              aria-hidden
              className="absolute inset-y-0 right-0 w-[2px]"
              style={{
                background: "rgba(134,239,172,0.9)",
                boxShadow: "0 0 10px 2px rgba(74,222,128,0.55)",
              }}
            />
          </div>

          {/* Readout — provided by the caller, sits on top of the fill. */}
          <div className="relative z-10 h-full w-full flex items-center justify-between gap-3 px-4">
            {metrics}
          </div>
        </div>

        {/* 69K target — OUTSIDE the bubble, to the right of the 24h%.
            Pulses green; the pulse quickens as the curve nears 69K. */}
        <span
          className="shrink-0 text-[11px] font-extrabold tracking-wider tabular-nums text-green-300"
          style={{
            animation: `sigma-bond-target-pulse ${pulseDur}ms ease-in-out infinite`,
          }}
        >
          69K
        </span>
      </div>

      {/* Milestone celebrations — rise off the bar, centered on it.
          Outside the clipped bubble so the diamonds aren't cut off.
          Suppressed while paused (title editing) so nothing floats over
          the title. */}
      {!paused && (
        <div className="pointer-events-none absolute inset-0 z-30">
          {bursts.map((b) => (
            <MilestoneBurst key={b.id} diamonds={b.diamonds} grand={b.grand} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Token readout for the bonding bar — MC / Holders / 24h. Passed to
 *  BondingCurveBar's `metrics` slot by the live Trading View modal so
 *  the token bar renders exactly as before. */
export function TokenBondingMetrics({ launch }: { launch: FakeSigmaLaunch }) {
  const up = launch.change24h >= 0;
  return (
    <>
      <span className="whitespace-nowrap leading-none">
        <span className="text-[10px] text-ink-500 uppercase tracking-wider mr-1.5">
          MC
        </span>
        <span className="text-[14px] font-extrabold tabular-nums text-white">
          ${formatCompact(launch.marketCapUsd)}
        </span>
      </span>
      <span className="whitespace-nowrap leading-none">
        <span className="text-[10px] text-ink-500 uppercase tracking-wider mr-1.5">
          Holders
        </span>
        <span className="text-[14px] font-extrabold tabular-nums text-white">
          {formatCompact(launch.holders)}
        </span>
      </span>
      <span className="whitespace-nowrap leading-none">
        <span className="text-[10px] text-ink-500 uppercase tracking-wider mr-1.5">
          24h
        </span>
        <span
          className={cn(
            "text-[14px] font-extrabold tabular-nums",
            up ? "text-green-300" : "text-rose-300"
          )}
        >
          {up ? "+" : ""}
          {launch.change24h.toFixed(1)}%
        </span>
      </span>
    </>
  );
}

/* ── Milestone burst — neon diamonds + a "+N 💎" reward chip ─────── */

function MilestoneBurst({
  diamonds,
  grand = false,
}: {
  diamonds: number;
  grand?: boolean;
}) {
  const particles = useMemo(() => buildParticles(grand), [grand]);
  return (
    <>
      {/* Grand-finale radial flash — only on the 69K graduation. */}
      {grand && (
        <div
          aria-hidden
          className="absolute left-1/2 top-1/2 sigma-bond-grand-glow"
          style={{
            width: 260,
            height: 260,
            background:
              "radial-gradient(circle, rgba(74,222,128,0.5) 0%, rgba(34,197,94,0.22) 38%, transparent 68%)",
          }}
        />
      )}
      {particles.map((p, i) => (
        <span
          key={i}
          className="absolute sigma-celebrate-diamond select-none"
          style={{
            left: "50%",
            top: "50%",
            ["--tx" as string]: `${p.tx}px`,
            ["--ty" as string]: `${p.ty}px`,
            ["--rot" as string]: `${p.rot}deg`,
            ["--scale" as string]: `${p.scale}`,
            animationDelay: `${p.delay}ms`,
            animationDuration: `${p.duration}ms`,
          }}
          aria-hidden
        >
          <DiamondGlyph size={p.size} />
        </span>
      ))}
      {/* Reward chip — pops up off the bar, holds, floats up + fades.
          The grand finale gets a bigger, louder chip + a "GRADUATED" tag. */}
      <div
        className={cn(
          "absolute left-1/2 -translate-x-1/2 sigma-bond-reward",
          grand ? "-top-7" : "-top-3"
        )}
      >
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full font-extrabold tabular-nums text-green-200 border border-green-400/45 bg-black/70 backdrop-blur",
            grand ? "px-3.5 py-1.5 text-[15px]" : "px-2.5 py-1 text-[12px]"
          )}
          style={{
            boxShadow: grand
              ? "0 0 26px rgba(74,222,128,0.85), inset 0 0 12px rgba(74,222,128,0.28)"
              : "0 0 14px rgba(74,222,128,0.55), inset 0 0 8px rgba(74,222,128,0.18)",
            textShadow: "0 0 8px rgba(74,222,128,0.7)",
          }}
        >
          {grand && (
            <span className="uppercase tracking-wider text-green-300 mr-0.5">
              Graduated
            </span>
          )}
          +{diamonds.toLocaleString()}
          <DiamondGlyph size={grand ? 16 : 13} />
        </span>
      </div>
    </>
  );
}

/** Small neon diamond glyph — green cut-gem look (not the 💎 emoji) so
 *  it matches the live room's celebration aesthetic. Shared with the
 *  modal's engagement counters + fly-to-counter animation. */
export function DiamondGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.8))" }}
    >
      <path
        d="M12 2 L22 9.2 L12 22 L2 9.2 Z"
        fill="rgba(74,222,128,0.28)"
        stroke="rgb(134,239,172)"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M2 9.2 H22 M12 2 L12 22 M7 9.2 L12 22 M17 9.2 L12 22"
        stroke="rgba(187,247,208,0.85)"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface Particle {
  tx: number;
  ty: number;
  rot: number;
  scale: number;
  size: number;
  delay: number;
  duration: number;
}

// Diamonds fan out + UP from the bar center (mostly upward so they rise
// off the bar rather than fall behind the metrics below). The grand 69K
// graduation finale throws a much larger, wider, longer-lived field.
function buildParticles(grand: boolean): Particle[] {
  const n = grand ? 28 : 12;
  const spreadW = grand ? 150 : 78;
  const riseMin = grand ? 30 : 18;
  const riseSpan = grand ? 96 : 52;
  const sizeMin = grand ? 16 : 12;
  const sizeSpan = grand ? 14 : 8;
  const durMin = grand ? 2000 : 1700;
  const durSpan = grand ? 900 : 500;
  const out: Particle[] = [];
  for (let i = 0; i < n; i++) {
    const spreadX = (i / (n - 1) - 0.5) * 2; // -1 → 1
    out.push({
      tx: Math.round(spreadX * spreadW + (Math.random() - 0.5) * 26),
      ty: -Math.round(riseMin + Math.random() * riseSpan), // upward
      rot: Math.round((Math.random() - 0.5) * (grand ? 300 : 220)),
      scale: 0.7 + Math.random() * (grand ? 0.9 : 0.7),
      size: sizeMin + Math.round(Math.random() * sizeSpan),
      delay: Math.round(Math.random() * (grand ? 240 : 160)),
      duration: durMin + Math.round(Math.random() * durSpan),
    });
  }
  return out;
}

/** Deterministic seed-start for a mint: a value 3-7K below one of the
 *  early milestone lines (10K…50K, all under the 69K target) so the bar
 *  opens partway and the first reward fires soon after the modal is
 *  viewed, leaving room to climb to the 69K graduation. */
function seedStart(mint: string): number {
  let h = 2166136261;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 0xffffffff;
  const line = (1 + Math.floor(u * 5)) * 10_000; // 10K..50K
  const below = 3000 + Math.floor(((h >>> 7) % 1000) / 1000 * 4000); // 3-7K below
  return Math.max(2000, line - below);
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
