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
// • Given a real `progress`, the bar is CONTROLLED and rests at the
//   token's true position on the curve. Each time it crosses a milestone
//   the creator is rewarded with an escalating diamond payout —
//   celebrated with a burst of neon diamonds rising off the bar + a
//   "+N 💎" chip. The 69K graduation is a GRAND finale.
// • WITHOUT `progress` the bar has no measurement to show, so it falls
//   back to a seeded climb driven by simulated buys — fixture content,
//   gated on the viewer's demo switch like every other mock injection in
//   the app.
//
// Drop-in for the inline bubble that used to live in PinnedTokenDrawer:
// same outer chrome (h-10, rounded-full, ink-900/80 + border) so the
// surrounding header layout is unchanged.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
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

/** A single sparkler particle — a green spark, or (rarely) a diamond
 *  that flies out. Emitted continuously from the fill's leading edge. */
interface SparkParticle {
  id: number;
  dx: number;
  dy: number;
  size: number;
  dur: number;
  rot: number;
  diamond: boolean;
}

// Static bright-green sparks that continuously stream L→R across the fill
// (staggered), underneath the leading-edge burst emitter.
const SPARK_RUNS = [
  { top: 26, delay: 0, dur: 1050 },
  { top: 48, delay: 300, dur: 1250 },
  { top: 70, delay: 620, dur: 980 },
  { top: 38, delay: 900, dur: 1150 },
  { top: 60, delay: 1200, dur: 1080 },
  { top: 32, delay: 1500, dur: 1220 },
] as const;

export function BondingCurveBar({
  seed,
  metrics,
  paused = false,
  onMilestone,
  barClassName,
  showPercent = false,
  fillStyle,
  compactBurst = false,
  sparkler = false,
  milestoneBursts = true,
  loop = false,
  driftTopRight = false,
  portalBursts = false,
  percentClassName,
  progress,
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
  /** Extra classes for the progress-bar container — e.g. tighten the
   *  corners from the default rounded-full pill to a rounded rectangle. */
  barClassName?: string;
  /** Show the live climb % as the marker OUTSIDE the bar on the right
   *  (replaces the 69K target). */
  showPercent?: boolean;
  /** Override the progress-fill background — e.g. a vivid green gradient
   *  instead of the default low-opacity fill. */
  fillStyle?: CSSProperties;
  /** Scale down the milestone burst (fewer, closer diamonds + a smaller
   *  reward chip) so it doesn't fly off-screen on a thin/narrow bar. */
  compactBurst?: boolean;
  /** Add bright green sparks running across the fill toward the leading
   *  edge (on top of the shimmer sweep) for a sparkler look. */
  sparkler?: boolean;
  /** Fire the milestone celebrations (the "+N 💎" chips and their rising
   *  diamonds) when the value crosses a milestone. ON by default, so every
   *  existing caller is untouched.
   *
   *  Set false for a bar that is NOT a bonding climb. The live room's ATH bar
   *  is the case that needed it: it reuses this component purely for the
   *  sparkler + fill, and the controlled reveal ramps 0 → the real %, which
   *  "fires each milestone it genuinely passes on the way". On a bonding bar
   *  that is the point; on an ATH bar it popped "+50" / "+100" reward chips
   *  for crossing ATH thresholds that pay nothing. Silencing the burst is the
   *  honest option — the alternative was minting a reward nobody asked for. */
  milestoneBursts?: boolean;
  /** Restart the climb after graduation so the sparkler + milestone
   *  diamonds keep firing (for demos / previews). */
  loop?: boolean;
  /** Make the milestone diamonds fly UP-AND-RIGHT (toward a diamond counter
   *  in the top-right) instead of fanning up radially. */
  driftTopRight?: boolean;
  /** Render the milestone explosion through a <body> portal (fixed to the
   *  bar's viewport rect, top z-index) so it's never clipped by an ancestor's
   *  overflow-hidden. Off by default — only surfaces that need it (the
   *  full-page trade view, whose header clips) opt in. */
  portalBursts?: boolean;
  /** Extra classes for the right-side % readout — e.g. a fixed width so the
   *  bar length doesn't shift when the readout content changes. */
  percentClassName?: string;
  /** REAL bonding progress as a 0..100 percentage. When supplied the bar is
   *  CONTROLLED: it renders the token's actual position on the curve and the
   *  simulated auto-climb is disabled (milestone bursts still fire when real
   *  progress crosses one). Omit and the bar has nothing true to render — it
   *  falls back to the seeded demo climb, which only runs with the viewer's
   *  demo switch on. */
  progress?: number | null;
}) {
  const demo = useDemoMode();
  const controlled = progress != null && Number.isFinite(progress);
  // The seeded climb is fixture content, not a measurement: it invents a
  // starting point and then adds 500-1400 units of curve progress every 2s,
  // firing milestone payouts the token never earned. Live surfaces still mount
  // this bar uncontrolled (LaunchDetailModal's pinned bubble, the live room's
  // LiveTopBar, TokenTradingView — where the fill visibly contradicts the real
  // bondingPct printed beside it), so the simulation hangs off the app-wide
  // demo kill-switch rather than off each caller remembering to opt out.
  //
  // With the viewer's demo switch off an uncontrolled bar therefore rests at
  // 0 and pays nothing. The fix for those callers is to pass real `progress`
  // — the way ExpandedMarketModal and BondingBar already do — NOT to un-gate
  // this.
  const simulated = !controlled && demo;
  /** The token's TRUE position on the curve, in TARGET units. */
  const target = useMemo(() => {
    if (controlled)
      return (Math.max(0, Math.min(100, progress!)) / 100) * TARGET;
    // Deterministic per-seed start so a given subject always opens at the same
    // point — seeded a few K below a milestone so the first reward fires
    // within ~5-12s of viewing.
    return simulated ? seedStart(seed) : 0;
  }, [seed, controlled, progress, simulated]);
  // Controlled bars REVEAL: they animate up from 0 to the real value on mount
  // (and up to any new real value on refresh) rather than snapping. This is a
  // presentation animation over a true resting value — the same thing any
  // progress bar does — and it is what makes the milestone diamond bursts fire,
  // since those trigger on the curve crossing a threshold. Snapping straight to
  // the value skipped every milestone and left the bar inert.
  const start = controlled ? 0 : target;
  const [value, setValue] = useState(start);
  const [bursts, setBursts] = useState<ActiveBurst[]>([]);
  // Bar's viewport rect at the moment a burst fires — used to position the
  // <body>-portaled explosion (portalBursts) so it overlays the bar exactly.
  const [burstRect, setBurstRect] = useState<DOMRect | null>(null);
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

  // Controlled reveal — ease up to the real value, firing each milestone it
  // genuinely passes on the way. Runs once per target change, then rests.
  useEffect(() => {
    if (!controlled || paused) return;
    let raf = 0;
    let cancelled = false;
    const from = 0;
    const DUR = 1400;
    let t0: number | null = null;
    const step = (ts: number) => {
      if (cancelled) return;
      if (t0 === null) t0 = ts;
      const p = Math.min(1, (ts - t0) / DUR);
      // easeOutCubic — quick out of the gate, settles onto the true value
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(from + (target - from) * eased);
      if (p < 1) raf = window.requestAnimationFrame(step);
      else setValue(target);
    };
    raf = window.requestAnimationFrame(step);
    // Safety net: requestAnimationFrame is SUSPENDED in a background/hidden
    // tab, so a page loaded out of focus would otherwise leave the bar pinned
    // at 0% showing a progress the token doesn't have. This guarantees it
    // settles on the true value either way (and the milestone effect, which
    // keys on `value`, still fires when it lands).
    const settle = window.setTimeout(() => {
      if (!cancelled) setValue(target);
    }, DUR + 400);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settle);
    };
  }, [controlled, target, paused]);

  // Auto-climb — simulated buys nudge the curve up every 2s until it
  // graduates at the 69K target, then stops. Held entirely while
  // `paused` (the room title is being edited) so no milestone can fire
  // over the title input; resumes when editing ends.
  useEffect(() => {
    if (paused) return;
    // Controlled mode: the value IS the token's real curve position — never
    // simulate buys on top of it. With the demo switch off nothing is
    // simulated at all.
    if (!simulated) return;
    const tick = window.setInterval(() => {
      setValue((v) => {
        if (v >= TARGET) {
          if (loop) {
            // Restart partway up so the sparkler + milestone diamonds keep
            // firing (preview/demo). Reset the milestone tracker so every
            // line above the restart re-triggers on the next climb.
            const restart = Math.round(TARGET * 0.4);
            lastMilestoneIdxRef.current = milestoneIndexAt(restart);
            return restart;
          }
          window.clearInterval(tick);
          return TARGET;
        }
        return Math.min(TARGET, v + 500 + Math.random() * 900);
      });
    }, 2000);
    return () => window.clearInterval(tick);
  }, [start, paused, loop, simulated]);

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
    // Snapshot the bar's viewport rect so a <body>-portaled burst (portalBursts)
    // lands exactly over the bar.
    setBurstRect(barRef.current?.getBoundingClientRect() ?? null);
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
  // Live pct for the sparkler emitter — read via a ref so its spawn
  // interval doesn't restart on every climb tick.
  const pctRef = useRef(pct);
  pctRef.current = pct;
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
        {/* Non-clipping wrapper so the sparkler can emit ABOVE the bar
            (the bar itself still clips its fill to the pill shape). */}
        <div className="relative flex-1 min-w-0">
          <div
            ref={barRef}
            className={cn(
              "relative w-full h-10 rounded-full bg-ink-900/80 backdrop-blur border border-ink-700 overflow-hidden",
              barClassName
            )}
          >
            {/* Progress fill — grows L→R, with a shimmer sweep and a
                glowing leading edge. */}
            <div
              className="absolute inset-y-0 left-0 z-0 overflow-hidden rounded-l-full"
              style={{ width: `${pct}%`, transition: "width 700ms ease-out" }}
            >
              <div
                className="absolute inset-0"
                style={
                  fillStyle ?? {
                    background:
                      "linear-gradient(90deg, rgba(34,197,94,0.08), rgba(34,197,94,0.22))",
                  }
                }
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
              {/* Running sparks — bright dots streaming L→R across the fill
                  (clipped to the filled portion). */}
              {sparkler &&
                SPARK_RUNS.map((s, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className="sigma-bond-spark-run"
                    style={{
                      top: `${s.top}%`,
                      animationDelay: `${s.delay}ms`,
                      animationDuration: `${s.dur}ms`,
                    }}
                  />
                ))}
            </div>

            {/* Readout — provided by the caller, sits on top of the fill. */}
            <div className="relative z-10 h-full w-full flex items-center justify-between gap-3 px-4">
              {metrics}
            </div>
          </div>

          {/* Sparkler emitter — pinned to the leading edge (left: pct%),
              throwing sparks + occasional diamonds up + out, unclipped.
              Its intensity builds as the fill grows. */}
          {sparkler && (
            <div
              aria-hidden
              className="pointer-events-none absolute top-1/2 z-20"
              style={{ left: `${pct}%`, transition: "left 700ms ease-out" }}
            >
              <Sparkler pctRef={pctRef} paused={paused} />
            </div>
          )}
        </div>

        {/* Right-side marker — the live climb % when `showPercent`
            (matches the reference: value sits OUTSIDE the bar, to the
            right), otherwise the pulsing 69K graduation target. */}
        {showPercent ? (
          <span
            className={cn(
              "shrink-0 text-[13px] font-black tabular-nums text-white leading-none",
              percentClassName
            )}
          >
            {Math.round(pct)}%
          </span>
        ) : (
          <span
            className="shrink-0 text-[11px] font-extrabold tracking-wider tabular-nums text-green-300"
            style={{
              animation: `sigma-bond-target-pulse ${pulseDur}ms ease-in-out infinite`,
            }}
          >
            69K
          </span>
        )}
      </div>

      {/* Milestone celebrations — rise off the bar, centered on it.
          Outside the clipped bubble so the diamonds aren't cut off.
          Suppressed while paused (title editing) so nothing floats over
          the title. CHANGE #1b: when `portalBursts`, render the layer through a
          <body> portal (position: fixed at the bar's viewport rect, z-[400]) so
          it sits at the TOP layer and no ancestor overflow-hidden can clip the
          rising diamonds. Otherwise keep the in-place z-30 layer (unchanged for
          the live room / other consumers). */}
      {!paused &&
        milestoneBursts &&
        bursts.length > 0 &&
        (portalBursts && burstRect
          ? createPortal(
              <div
                className="pointer-events-none fixed z-[400]"
                style={{
                  left: burstRect.left,
                  top: burstRect.top,
                  width: burstRect.width,
                  height: burstRect.height,
                }}
              >
                {bursts.map((b) => (
                  <MilestoneBurst
                    key={b.id}
                    diamonds={b.diamonds}
                    grand={b.grand}
                    compact={compactBurst}
                    driftTopRight={driftTopRight}
                  />
                ))}
              </div>,
              document.body
            )
          : (
              <div className="pointer-events-none absolute inset-0 z-30">
                {bursts.map((b) => (
                  <MilestoneBurst
                    key={b.id}
                    diamonds={b.diamonds}
                    grand={b.grand}
                    compact={compactBurst}
                    driftTopRight={driftTopRight}
                  />
                ))}
              </div>
            ))}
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
  compact = false,
  driftTopRight = false,
}: {
  diamonds: number;
  grand?: boolean;
  compact?: boolean;
  driftTopRight?: boolean;
}) {
  const particles = useMemo(
    () => buildParticles(grand, compact, driftTopRight),
    [grand, compact, driftTopRight]
  );
  return (
    <>
      {/* Grand-finale radial flash — only on the 69K graduation. */}
      {grand && (
        <div
          aria-hidden
          className="absolute left-1/2 top-1/2 sigma-bond-grand-glow"
          style={{
            width: compact ? 130 : 260,
            height: compact ? 130 : 260,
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
          grand ? (compact ? "-top-5" : "-top-7") : "-top-3"
        )}
      >
        <span
          className={cn(
            "inline-flex items-center gap-1 whitespace-nowrap rounded-full font-extrabold tabular-nums text-green-200 border border-green-400/45 bg-black/70 backdrop-blur",
            grand
              ? compact
                ? "px-2.5 py-1 text-[11px]"
                : "px-3.5 py-1.5 text-[15px]"
              : "px-2.5 py-1 text-[12px]"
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
          <DiamondGlyph size={grand ? (compact ? 13 : 16) : 13} />
        </span>
      </div>
    </>
  );
}

/* ── Sparkler — live particle emitter at the fill's leading edge. Spark
   count + diamond chance scale with the fill % so it "heats up" toward
   the end; DiamondGlyphs occasionally fly out among the sparks. ────── */

function Sparkler({
  pctRef,
  paused,
}: {
  pctRef: { current: number };
  paused: boolean;
}) {
  const [parts, setParts] = useState<SparkParticle[]>([]);
  const idRef = useRef(0);

  useEffect(() => {
    if (paused) return;
    const iv = window.setInterval(() => {
      const p = Math.max(0, Math.min(100, pctRef.current));
      const intensity = p / 100; // 0..1
      // More sparks as the bar fills (1 when low → ~7 near the end).
      const count = 1 + Math.round(intensity * 6);
      const fresh: SparkParticle[] = [];
      for (let i = 0; i < count; i++) {
        // Rare diamond, a touch more likely (still rare) toward the end.
        const diamond = Math.random() < 0.025 + intensity * 0.07; // ~2.5%–9.5%
        // Fire in a RANDOM direction (up / down / sideways) like a real
        // sparkler; distance grows with intensity.
        const angle = Math.random() * Math.PI * 2;
        const dist = (diamond ? 14 : 8) + Math.random() * (10 + intensity * 20);
        fresh.push({
          id: ++idRef.current,
          dx: Math.round(Math.cos(angle) * dist),
          dy: Math.round(Math.sin(angle) * dist),
          size: diamond
            ? 10 + Math.round(Math.random() * 4)
            : 2 + Math.round(Math.random() * 2),
          dur: (diamond ? 850 : 460) + Math.round(Math.random() * 320),
          rot: Math.round((Math.random() - 0.5) * 180),
          diamond,
        });
      }
      // Cap the list; finished particles (opacity 0, fill-mode forwards)
      // linger invisibly until sliced out — cheaper than per-spark timers.
      setParts((prev) => {
        const next = prev.concat(fresh);
        return next.length > 70 ? next.slice(next.length - 70) : next;
      });
    }, 110);
    return () => window.clearInterval(iv);
  }, [pctRef, paused]);

  return (
    <>
      {parts.map((s) => (
        <span
          key={s.id}
          aria-hidden
          className={s.diamond ? "sigma-spark-fly-d" : "sigma-spark-fly"}
          style={{
            ["--dx" as string]: `${s.dx}px`,
            ["--dy" as string]: `${s.dy}px`,
            ["--rot" as string]: `${s.rot}deg`,
            animationDuration: `${s.dur}ms`,
            ...(s.diamond
              ? {}
              : { width: `${s.size}px`, height: `${s.size}px` }),
          }}
        >
          {s.diamond ? <DiamondGlyph size={s.size} /> : null}
        </span>
      ))}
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
function buildParticles(
  grand: boolean,
  compact = false,
  driftTopRight = false
): Particle[] {
  // Compact mode (thin live-room bar): fewer diamonds, much less spread +
  // rise, and smaller glyphs, so the burst stays over the bar instead of
  // flying off the phone frame.
  const n = compact ? (grand ? 20 : 12) : grand ? 28 : 12;
  const spreadW = compact ? (grand ? 96 : 58) : grand ? 150 : 78;
  const riseMin = compact ? (grand ? 22 : 15) : grand ? 30 : 18;
  const riseSpan = compact ? (grand ? 64 : 44) : grand ? 96 : 52;
  const sizeMin = compact ? (grand ? 14 : 11) : grand ? 16 : 12;
  const sizeSpan = compact ? (grand ? 10 : 7) : grand ? 14 : 8;
  const durMin = grand ? 2000 : 1700;
  const durSpan = grand ? 900 : 500;
  const jitter = compact ? 18 : 26;
  const out: Particle[] = [];
  for (let i = 0; i < n; i++) {
    const spreadX = (i / (n - 1) - 0.5) * 2; // -1 → 1
    let tx: number;
    let ty: number;
    if (driftTopRight) {
      // Fan UP-AND-RIGHT toward the diamond counter in the top-right: all
      // targets are +x (rightward) and -y (upward); t sweeps the fan from
      // more-upward (t≈0) to more-rightward (t≈1). Grand bursts reach further.
      const g = grand ? 1.4 : 1;
      const reachX = (compact ? 120 : 190) * g;
      const reachY = (compact ? 78 : 120) * g;
      const t = i / Math.max(1, n - 1); // 0 → 1
      tx = Math.round(reachX * (0.4 + 0.7 * t) + (Math.random() - 0.5) * jitter);
      ty = -Math.round(
        reachY * (0.6 + 0.55 * (1 - t)) + Math.random() * (riseSpan * 0.3)
      );
    } else {
      tx = Math.round(spreadX * spreadW + (Math.random() - 0.5) * jitter);
      ty = -Math.round(riseMin + Math.random() * riseSpan); // upward
    }
    out.push({
      tx,
      ty,
      rot: Math.round((Math.random() - 0.5) * (grand ? 300 : 220)),
      scale: (compact ? 0.65 : 0.7) + Math.random() * (grand ? 0.9 : 0.7),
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
