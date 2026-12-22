"use client";

// The finish card (boards Complete and Web-Complete): the diamond reward modal
// over Home, in the Punch card treatment. The four-block mark pops with its
// cyan glow while small green diamonds burst out; "You've seen how Sigma
// works"; the app's DiamondGlyph beside "+1,000" as it counts up; DIAMONDS; all
// thirteen dots (TOUR_SLIDE_COUNT; twelve before Connected Apps joined on
// 2026-12-21); "1,000 more diamonds are in your account."; and Done.
//
// D10, "the diamond counter moves only on recorded points": the counter waits
// at +0 until the tour grant is recorded (TourEntry's POST), and only then
// counts up, bursts and throws confetti. If the grant cannot be recorded the
// card says so instead of claiming the diamonds, and offers Try again.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn } from "@/lib/utils";
import s from "./tour.module.css";
import { CloseIcon, TourDots } from "./TourBits";
import { TOUR_GRANT_AMOUNT, TOUR_GRANT_LABEL, TOUR_SLIDE_COUNT, type ClaimState } from "./tour-shared";
import { DotRipple, type RippleSpec } from "@/components/rewards/DotRipple";

// The canvas draws the mark 78px tall; SigmaMark draws it at 0.84 × 296/290 of
// its box (HEIGHT_RATIO in src/components/ui/SigmaMark.tsx).
const MARK_SIZE = 78 / ((0.84 * 296) / 290);

/** The dots around the mark: centred on it (the hero's middle, 89px below
 *  the card's top edge; tour.module.css .finishRippleAt), gone before the
 *  title. */
const FINISH_RIPPLE: RippleSpec = {
  w: 420, h: 230, cx: 210, cy: 110, R: 110, lam: 58, squash: 1.18, edge: 60,
  fadeTop: [0, 18], fadeBottom: [138, 196],
};

const SUCCESS_LINE = `${TOUR_GRANT_LABEL} more diamonds are in your account.`;

// gen.py diamond_particles(18, 104, seed 5), resolved: each diamond's resting
// offset from the mark's centre, in px.
const PARTICLES: ReadonlyArray<readonly [number, number]> = [
  [107, 3], [107, 48], [84, 80], [56, 76], [7, 103], [-21, 75], [-42, 73], [-77, 63], [-74, 37],
  [-116, 6], [-74, -32], [-57, -55], [-37, -69], [-33, -109], [9, -82], [68, -91], [86, -80], [99, -35],
];

export function TourFinish({
  claim,
  reducedMotion,
  onDone,
  onRetry,
}: {
  claim: ClaimState;
  reducedMotion: boolean;
  /** Done, the ×, or Esc: back to Home. */
  onDone: () => void;
  /** Try again, after the grant could not be recorded. */
  onRetry: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const ctaRef = useRef<HTMLButtonElement>(null);
  const done = claim === "done";
  const failed = claim === "failed";
  const ineligible = claim === "ineligible";
  const amount = useCountUp(TOUR_GRANT_AMOUNT, done, reducedMotion);

  // Focus the card's button when it opens (Done), and again if it turns into
  // Try again.
  useEffect(() => {
    ctaRef.current?.focus({ preventScroll: true });
  }, [failed]);

  const message = done
    ? SUCCESS_LINE
    : failed
      ? `Your ${TOUR_GRANT_LABEL} diamonds didn\u2019t go through.`
      : ineligible
        ? "Tour diamonds are for new accounts."
        : "Adding your diamonds\u2026";

  return (
    <>
      <div className={s.finishWrap}>
        <div
          className={s.finishCard}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={bodyId}
        >
          <button type="button" className={s.finishClose} aria-label="Close" onClick={onDone}>
            <CloseIcon />
          </button>
          {/* The green gradient dots behind the mark (founder, 2026-12-20),
              clipped to the card and painted under everything in it. */}
          <span className={s.finishRipple} aria-hidden="true">
            <span className={s.finishRippleAt}>
              <DotRipple spec={FINISH_RIPPLE} tint="green" />
            </span>
          </span>
          <div className={s.hero}>
            <span className={s.halo} aria-hidden="true" />
            {done ? (
              <span className={s.particles} aria-hidden="true">
                {PARTICLES.map(([dx, dy], k) => (
                  <span key={k} className={s.pt} style={{ transform: `translate(${dx}px, ${dy}px) scale(1)` }}>
                    <DiamondGlyph size={16} glow={false} />
                  </span>
                ))}
              </span>
            ) : null}
            <span className={s.gem} role="img" aria-label="Sigma">
              <SigmaMark size={MARK_SIZE} title="" />
            </span>
          </div>
          <h2 id={titleId} className={s.doneTitle}>
            {"You\u2019ve seen how Sigma works"}
          </h2>
          {failed || ineligible ? null : (
            <>
              {/* The status line below says what happened; the counter is
                  the picture of it, so screen readers skip it. */}
              <div className={cn(s.amtRow, done ? s.amtPop : s.amtWaiting)} aria-hidden="true">
                <span className={s.amtGlyph}>
                  <DiamondGlyph size={28} glow={false} />
                </span>
                <span>{`+${amount.toLocaleString("en-US")}`}</span>
              </div>
              <div className={s.dmLabel} aria-hidden="true">
                DIAMONDS
              </div>
            </>
          )}
          <div className={s.finishDots}>
            <TourDots index={TOUR_SLIDE_COUNT - 1} label={`All ${TOUR_SLIDE_COUNT} steps done`} />
          </div>
          <p id={bodyId} className={s.finishBody} role="status">
            <span className={s.finishGhost} aria-hidden="true">
              {SUCCESS_LINE}
            </span>
            <span>{message}</span>
          </p>
          <button
            ref={ctaRef}
            type="button"
            className={cn(s.primary, s.finishCta)}
            onClick={failed ? onRetry : onDone}
          >
            {failed ? "Try again" : "Done"}
          </button>
        </div>
      </div>
      {done && !reducedMotion ? <Confetti /> : null}
    </>
  );
}

/** REWARD_SCRIPT's counter: 0 → target over 1.5 s on an ease-out cubic, once
 *  `run` turns on; at once under reduced motion, or if it switches on mid-run. */
function useCountUp(target: number, run: boolean, reducedMotion: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!run) {
      setN(0);
      return;
    }
    if (reducedMotion) {
      setN(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 1500);
      setN(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, reducedMotion, target]);
  return n;
}

const CONFETTI_COLOURS = ["#ffffff", "#ffffff", "#e4e4e7", "#a1a1aa", "#fbbf24", "#fcd34d", "#ffffff"];
const CONFETTI_KINDS = ["sq", "bar", "dia", "dot"] as const;

/** mulberry32: a small seeded PRNG, so the confetti falls the same way each
 *  time (the canvas's Python seeds cannot be reproduced in JS). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Piece {
  left: string;
  top: string;
  dur: string;
  delay: string;
  w: number;
  h: number;
  radius: number;
  colour: string;
  rot: number;
}

/** gen.py confetti(w, h, n, seed): 60 pieces on the 390-wide board, 110 on the
 *  1280-wide one, scaled in between; placed in the top 78% of the screen. */
function makeConfetti(): Piece[] {
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const t = Math.min(1, Math.max(0, (vw - 390) / (1280 - 390)));
  const count = Math.round(60 + 50 * t);
  const rnd = seeded(vw >= 1061 ? 17 : 13);
  const u = (a: number, b: number) => a + (b - a) * rnd();
  const pieces: Piece[] = [];
  for (let k = 0; k < count; k++) {
    const x = u(4, vw - 12);
    const y = u(0, vh * 0.78);
    const kind = CONFETTI_KINDS[Math.floor(rnd() * CONFETTI_KINDS.length)];
    const colour = CONFETTI_COLOURS[Math.floor(rnd() * CONFETTI_COLOURS.length)];
    const sz = u(5, 9);
    const [w, h, radius] =
      kind === "sq" ? [sz, sz, 1.5] : kind === "bar" ? [sz * 0.55, sz * 1.6, 1] : kind === "dia" ? [sz, sz, 1] : [sz * 0.8, sz * 0.8, sz];
    const rot = u(0, 360) + (kind === "dia" ? 45 : 0);
    pieces.push({
      left: `${((x / vw) * 100).toFixed(2)}%`,
      top: `${((y / vh) * 100).toFixed(2)}%`,
      dur: `${u(2.1, 3.4).toFixed(2)}s`,
      delay: `${u(0, 0.7).toFixed(2)}s`,
      w: Math.round(w * 10) / 10,
      h: Math.round(h * 10) / 10,
      radius: Math.round(radius * 10) / 10,
      colour,
      rot: Math.round(rot),
    });
  }
  return pieces;
}

function Confetti() {
  const pieces = useMemo(makeConfetti, []);
  return (
    <div className={s.confetti} aria-hidden="true">
      {pieces.map((p, k) => (
        <span key={k} className={s.cf} style={{ left: p.left, top: p.top, animationDuration: p.dur, animationDelay: p.delay }}>
          <i
            style={
              {
                "--r": `${p.rot}deg`,
                width: p.w,
                height: p.h,
                borderRadius: p.radius,
                background: p.colour,
                transform: `rotate(${p.rot}deg)`,
                animationDuration: p.dur,
                animationDelay: p.delay,
              } as CSSProperties
            }
          />
        </span>
      ))}
    </div>
  );
}
