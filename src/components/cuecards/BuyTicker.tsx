"use client";

// BuyTicker — the fading "+$N" buy-volume ticker at the art's top-left
// (locked V15 grammar). Mono "+$" prefix + bright 7-seg LCD digits
// (#86efac, no ghost segments), fading in for ~2.3s on a randomized
// 3.8-9.4s cycle exactly like the mockup's scheduleBuys(). Purely
// decorative: hidden from AT, disabled under prefers-reduced-motion.
//
// TODO: drive the amounts from the real trade feed (indexer buy events)
// when a per-mint stream exists — the cadence/geometry stays as locked.

import { useEffect, useState } from "react";
import { SevenSegLCD } from "./SevenSegLCD";
import { useDemoMode } from "@/components/beta/DemoModeContext";

export function BuyTicker({
  maxAmount = 4600,
  height = 12,
}: {
  /** Upper bound of the random demo amount (mockup: grid 4600). */
  maxAmount?: number;
  /** LCD digit height in px (mockup: grid 12, timeline 10). */
  height?: number;
}) {
  const demo = useDemoMode();
  const [amount, setAmount] = useState<number | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    // Random amounts are a DEMO seam — with the viewer's demo switch off the
    // ticker stays silent until the real trade feed drives it (see header
    // TODO): flashing invented "+$N" buys on real tokens fabricates volume.
    if (!demo) return;
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const cycle = () => {
      if (!alive) return;
      setAmount(40 + Math.floor(Math.random() * maxAmount));
      setShow(true);
      timers.push(setTimeout(() => alive && setShow(false), 2300));
      timers.push(setTimeout(cycle, 3800 + Math.random() * 5600));
    };
    timers.push(setTimeout(cycle, 500 + Math.random() * 4200));
    return () => {
      alive = false;
      timers.forEach(clearTimeout);
    };
  }, [maxAmount, demo]);

  return (
    <span
      aria-hidden
      data-testid="buy-ticker"
      className="pointer-events-none absolute left-[10px] top-[10px] flex items-center gap-[3px] transition-opacity duration-[350ms] ease-out"
      style={{
        opacity: show ? 1 : 0,
        filter:
          "drop-shadow(0 0 5px rgba(134,239,172,0.55)) drop-shadow(0 1px 2px rgba(0,0,0,0.9))",
      }}
    >
      <span
        className="font-mono font-light leading-none text-green-300"
        style={{ fontSize: 12.5, letterSpacing: "0.04em", color: "#86efac" }}
      >
        +$
      </span>
      {amount != null && (
        <SevenSegLCD
          value={amount.toLocaleString("en-US")}
          height={height}
          color="#86efac"
          ghost={false}
        />
      )}
    </span>
  );
}
