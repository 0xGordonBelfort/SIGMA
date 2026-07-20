"use client";

// DockCueBands — round 30 (item 1): the locked DEX-drawer band grammar for
// the dock's cue-card modules. Cards are chunked into 2-up bands; with TWO
// OR MORE modules docked, each module shows exactly ONE band (2 cards) and
// y-snap-scrolls to the next pair (snap-y snap-mandatory + snap-start
// snap-always — the DecksDrawer recipe verbatim); a lone module shows its
// full set (max 2 bands = the 4-card cap). Band height is measured (cards
// differ per module) so "one band visible" is exact.
//
// DockDensityContext carries the docked-module count from DockStation —
// module components are content-only (no props by contract), so the count
// arrives via context.

import {
  Children,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export const DockDensityContext = createContext<{ moduleCount: number }>({
  moduleCount: 1,
});

function chunk2<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2));
  return out;
}

export function DockCueBands({ children }: { children: ReactNode }) {
  const { moduleCount } = useContext(DockDensityContext);
  const paired = moduleCount >= 2;
  const bands = chunk2(Children.toArray(children));

  // Measure the first band so the snap viewport shows exactly one pair.
  const firstBandRef = useRef<HTMLDivElement>(null);
  const [bandH, setBandH] = useState<number | null>(null);
  useEffect(() => {
    const el = firstBandRef.current;
    if (!el || !paired) return;
    const compute = () => setBandH(el.offsetHeight);
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paired, bands.length]);

  return (
    <div
      data-testid="dock-cue-bands"
      data-paired={paired ? "true" : "false"}
      className={
        paired
          ? "snap-y snap-mandatory overflow-y-auto overscroll-contain"
          : undefined
      }
      style={paired && bandH ? { height: bandH } : undefined}
    >
      {bands.map((pair, i) => (
        <div
          key={i}
          ref={i === 0 ? firstBandRef : undefined}
          className="grid snap-start snap-always grid-cols-2 gap-3 pb-3 last:pb-0"
        >
          {pair}
        </div>
      ))}
    </div>
  );
}
