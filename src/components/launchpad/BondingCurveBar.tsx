"use client";

// BondingCurveBar — the live Trading View's title-area metric bubble,
// upgraded into a bonding-curve progress bar. It keeps the existing
// MC / Holders / 24h readout fully readable on top, and turns the
// bubble's background into a low-opacity green fill that grows left→
// right toward the 100K graduation target.
//
// • The fill carries a soft shimmer sweep + a glowing leading edge so
//   it reads as "live / filling".
// • A small "100K" target marker sits at the right edge.
// • Progress auto-climbs over the session (simulated buys). Each time
//   it crosses a 10K milestone, the creator is rewarded with an
//   escalating diamond payout — celebrated with a burst of neon
//   diamonds rising off the bar + a "+N 💎" chip.
//
// Drop-in for the inline bubble that used to live in PinnedTokenDrawer:
// same outer chrome (h-10, rounded-full, ink-900/80 + border) so the
// surrounding header layout is unchanged.

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

const TARGET = 100_000;
const MILESTONE_STEP = 10_000;

// Escalating diamond reward per 10K milestone (keyed by the milestone
// value). 10K→50 … 100K→3,000.
const MILESTONE_DIAMONDS: Record<number, number> = {
  10_000: 50,
  20_000: 100,
  30_000: 200,
  40_000: 300,
  50_000: 500,
  60_000: 750,
  70_000: 1_000,
  80_000: 1_500,
  90_000: 2_000,
  100_000: 3_000,
};

interface ActiveBurst {
  id: number;
  diamonds: number;
  /** The 100K graduation milestone — a bigger, more dramatic burst. */
  grand: boolean;
}

export function BondingCurveBar({
  launch,
  paused = false,
  onMilestone,
}: {
  launch: FakeSigmaLaunch;
  /** Hold the curve (no climb, no milestone bursts) — set while the
   *  room title directly above is being edited, so the rising diamonds
   *  never drift over the title input. */
  paused?: boolean;
  /** Fired when the curve crosses a new 10K milestone, with the
   *  milestone value and the diamond payout. Wire this up when the
   *  creator's diamond balance lands in the header (future work);
   *  unset today, the reward is purely the on-bar celebration. */
  onMilestone?: (milestone: number, diamonds: number) => void;
}) {
  // Deterministic per-mint start so a given token always opens at the
  // same point — seeded a few K below a 10K line so the first reward
  // fires within ~5-12s of viewing.
  const start = useMemo(() => seedStart(launch.mint), [launch.mint]);
  const [value, setValue] = useState(start);
  const [bursts, setBursts] = useState<ActiveBurst[]>([]);
  // Highest milestone already rewarded — initialised to whatever the
  // seed start already sits past so we never burst for milestones the
  // token "opened" beyond.
  const lastMilestoneRef = useRef(Math.floor(start / MILESTONE_STEP));
  const burstIdRef = useRef(0);
  const onMilestoneRef = useRef(onMilestone);
  useEffect(() => {
    onMilestoneRef.current = onMilestone;
  }, [onMilestone]);

  // Re-seed when the modal swaps to a different token.
  useEffect(() => {
    setValue(start);
    setBursts([]);
    lastMilestoneRef.current = Math.floor(start / MILESTONE_STEP);
  }, [start]);

  // Auto-climb — simulated buys nudge the curve up every 2s until it
  // graduates at 100K, then stops. Held entirely while `paused` (the
  // room title is being edited) so no milestone can fire over the
  // title input; resumes when editing ends.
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

  // Milestone detection — runs whenever the value advances. Loops in
  // case a single tick vaults more than one 10K line.
  useEffect(() => {
    const reached = Math.floor(value / MILESTONE_STEP);
    if (reached <= lastMilestoneRef.current) return;
    const fresh: ActiveBurst[] = [];
    for (let m = lastMilestoneRef.current + 1; m <= reached; m++) {
      const milestone = m * MILESTONE_STEP;
      const diamonds = MILESTONE_DIAMONDS[milestone];
      if (!diamonds) continue;
      fresh.push({
        id: ++burstIdRef.current,
        diamonds,
        grand: milestone >= TARGET,
      });
      onMilestoneRef.current?.(milestone, diamonds);
    }
    lastMilestoneRef.current = reached;
    if (fresh.length === 0) return;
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
  const up = launch.change24h >= 0;
  // Pulse cadence for the "100K" marker — 2200ms at the start, tightening
  // to 500ms as the curve approaches the target so it visibly quickens.
  const pulseDur = Math.round(2200 - 1700 * (pct / 100));

  return (
    // Outer wrapper has NO overflow clip so milestone diamonds can rise
    // above the bar; the bubble itself clips the fill to its radius.
    <div className="relative w-full">
      <div className="flex items-center gap-2.5">
        {/* Progress bubble — covers MC + Holders + 24h and fills the row
            up to (but not past) the 100K marker, so the bar ends right
            after the 24h%. flex-1 keeps the metrics in their spread
            positions; the green fill grows L→R within it. */}
        <div className="relative flex-1 min-w-0 h-10 rounded-full bg-ink-900/80 backdrop-blur border border-ink-700 overflow-hidden">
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

          {/* Existing readout — unchanged positions, on top of the fill. */}
          <div className="relative z-10 h-full w-full flex items-center justify-between gap-3 px-4">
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
          </div>
        </div>

        {/* 100K target — OUTSIDE the bubble, to the right of the 24h%.
            Pulses green; the pulse quickens as the curve nears 100K. */}
        <span
          className="shrink-0 text-[11px] font-extrabold tracking-wider tabular-nums text-green-300"
          style={{
            animation: `sigma-bond-target-pulse ${pulseDur}ms ease-in-out infinite`,
          }}
        >
          100K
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
      {/* Grand-finale radial flash — only on the 100K graduation. */}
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
 *  it matches the live room's celebration aesthetic. */
function DiamondGlyph({ size = 14 }: { size?: number }) {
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
// off the bar rather than fall behind the metrics below). The grand 100K
// finale throws a much larger, wider, longer-lived field.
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

/** Deterministic seed-start for a mint: a value 3-7K below a 10K
 *  milestone line (between 10K and 80K) so the bar opens partway and
 *  the first reward fires soon after the modal is viewed. */
function seedStart(mint: string): number {
  let h = 2166136261;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 0xffffffff;
  const milestone = 1 + Math.floor(u * 7); // 1..7  → 10K..70K target
  const below = 3000 + Math.floor(((h >>> 7) % 1000) / 1000 * 4000); // 3-7K below
  return Math.max(2000, milestone * MILESTONE_STEP - below);
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
