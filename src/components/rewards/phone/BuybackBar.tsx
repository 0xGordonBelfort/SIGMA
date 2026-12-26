"use client";

// Big Red's bar: how much of a fire buys the token back, and how much goes into
// its pool. The dashboard's drawer slides a live launch's (BigRed.tsx), and the
// create page sets a new one's.

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { BIG_RED_BUYBACK_BPS_MAX, BIG_RED_BUYBACK_BPS_MIN } from "@/lib/solana/programs";
import { cn } from "@/lib/utils";
import c from "./controls.module.css";

const LEAST = BIG_RED_BUYBACK_BPS_MIN / 100;
const MOST = BIG_RED_BUYBACK_BPS_MAX / 100;

/** What a fire does with the money: this much buys the coin back, and the rest
 *  goes into its pool. Slid along, where it can still be moved. */
export function BuybackBar({ buyback, onPick }: { buyback: number; onPick: ((pct: number) => void) | null }) {
  const bar = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const go = (pct: number) => {
    const next = Math.max(LEAST, Math.min(MOST, Math.round(pct)));
    if (onPick && next !== buyback) onPick(next);
  };
  const under = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect();
    if (box && box.width > 0) go(((clientX - box.left) / box.width) * 100);
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    setHeld(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: it still follows while the finger stays on it.
    }
    under(e.clientX);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key];
    const to = step !== undefined ? buyback + step : e.key === "Home" ? LEAST : e.key === "End" ? MOST : null;
    if (to === null) return;
    e.preventDefault();
    go(to);
  };
  const line = (
    <div className={c.partsLine}>
      <i className={c.partBuy} style={{ flex: buyback }} />
      {buyback < 100 ? <i className={c.partPool} style={{ flex: 100 - buyback }} /> : null}
    </div>
  );
  return (
    <div>
      <div className={c.partNames}>
        <span>
          <i className={c.partBuy} aria-hidden="true" />
          Buyback <b>{buyback}%</b>
        </span>
        <span>
          <i className={c.partPool} aria-hidden="true" />
          Liquidity <b>{100 - buyback}%</b>
        </span>
      </div>
      {onPick ? (
        <div
          ref={bar}
          role="slider"
          tabIndex={0}
          aria-label="Buyback share"
          aria-valuemin={LEAST}
          aria-valuemax={MOST}
          aria-valuenow={buyback}
          aria-valuetext={`${buyback}% buyback, ${100 - buyback}% liquidity`}
          className={c.parts}
          onPointerDown={down}
          onPointerMove={(e) => held && under(e.clientX)}
          onPointerUp={() => setHeld(false)}
          onPointerCancel={() => setHeld(false)}
          onKeyDown={key}
        >
          {line}
          {/* The grip stays on the bar at either end of it. */}
          <span className={c.partsGrip} style={{ left: `clamp(4px, ${buyback}%, 100% - 4px)` }} aria-hidden="true" />
        </div>
      ) : (
        <div className={cn(c.parts, c.partsStill)} aria-hidden="true">
          {line}
        </div>
      )}
    </div>
  );
}
