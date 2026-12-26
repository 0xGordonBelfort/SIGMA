"use client";

// The bubble that slides across the top of the screen when a limit order
// fills. Founder, 2026-12-24: "Since they won't be executing that buy until the
// correct window of price hits, when the[i]r order fills they should get a
// toast confirmation bubble that slides across the top of the screen and shows
// a successful order fill text with some small explosion animation of confetti
// and the sigma blue logo displayed on the left side".
//
// It comes in from the left edge and leaves by the right one. The confetti goes
// off behind the mark as it lands. A tap sends it on early. The mark is bare
// with the cyan glow it has on the after-trade screen (TradeDone), and the
// confetti has that screen's colours. Reduced motion: it fades in and out where
// it stands, with no confetti.
//
// It is told what filled and knows nothing else, so whatever learns of a fill
// can show it: a perps order that the venue has filled (PhonePerpPage) and, on a
// token's page, a practice run or a sample token (nothing fills a real order
// there yet: orderMath.ts).

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";
import s from "./phoneTrade.module.css";

/** How long it stays, and how long it takes to leave. */
const STAY_MS = 5_200;
const LEAVE_MS = 380;

/** The after-trade screen's confetti colours (rewards/SignupAward). */
const COLOURS = ["#ffffff", "#fbbf24", "#e4e4e7", "#fcd34d", "#ffffff", "#a1a1aa", "#ffffff"];
/** A square, a bar and a dot: width, height, corner. */
const SHAPES = [
  [7, 7, 1.5],
  [4, 11, 1],
  [6, 6, 6],
] as const;
/** Where each piece flies from behind the mark: fanned from up and to the
 *  right round to down and to the left, the ways there is screen to cross. */
const BURST = Array.from({ length: 26 }, (_, i) => {
  const angle = ((-78 + i * 9.6) * Math.PI) / 180;
  const reach = 58 + ((i * 47) % 91);
  const [w, h, radius] = SHAPES[i % SHAPES.length];
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, w, h, radius, colour: COLOURS[i % COLOURS.length], turn: (i * 67) % 360, delay: (i % 5) * 18 };
});

export function OrderFilled({
  words,
  onGone,
}: {
  /** What was bought or sold, and at what: "Bought $100.00 of GOAT at $0.666". */
  words: ReactNode;
  /** It has left the screen. */
  onGone: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(leaving ? onGone : () => setLeaving(true), leaving ? LEAVE_MS : STAY_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, onGone]);

  return (
    <div className={s.filled} role="status">
      <button type="button" className={cn(s.filledBubble, leaving && s.filledLeaving)} onClick={() => setLeaving(true)}>
        <span className={s.filledMark} aria-hidden="true">
          {BURST.map((p, i) => (
            <i
              key={i}
              className={s.filledPiece}
              style={
                {
                  "--x": `${p.x.toFixed(1)}px`,
                  "--y": `${p.y.toFixed(1)}px`,
                  "--turn": `${p.turn}deg`,
                  width: p.w,
                  height: p.h,
                  borderRadius: p.radius,
                  background: p.colour,
                  animationDelay: `${430 + p.delay}ms`,
                } as CSSProperties
              }
            />
          ))}
          <SigmaMark size={42} title="" className={s.filledLogo} />
        </span>
        <span className={s.filledWords}>
          <strong>Limit order filled</strong>
          <span>{words}</span>
        </span>
      </button>
    </div>
  );
}
