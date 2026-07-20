"use client";

// Preview-only stand-in for the left-nav PTS counter: registers with the
// rewards bus so flown diamonds land here, and adds the session bonus like
// the real footer does. Shared by the :3030 and :3040 preview sandboxes.

import { useEffect, useRef } from "react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";

export function PreviewPtsCounter() {
  const rewards = useDiamondRewards();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!ref.current || !rewards) return;
    return rewards.registerCounter(ref.current);
  }, [rewards]);
  const total = 12_480 + (rewards?.bonus ?? 0);
  return (
    <div className="fixed bottom-5 left-5 z-50 flex items-center gap-2 rounded-2xl border border-ink-700 bg-ink-900/95 px-4 py-2.5 shadow-2xl backdrop-blur-sm">
      <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-500">PTS</span>
      <span
        ref={ref}
        className="inline-flex items-center gap-1.5 font-mono text-[15px] font-extrabold tabular-nums text-green-300"
        style={{ textShadow: "0 0 10px rgba(74,222,128,0.45)" }}
      >
        <DiamondGlyph size={15} className="shrink-0" />
        <span key={total} className="sigma-count-pop inline-block">{total.toLocaleString()}</span>
      </span>
      <span className="text-[9.5px] font-semibold text-ink-500">stand-in nav counter</span>
    </div>
  );
}
