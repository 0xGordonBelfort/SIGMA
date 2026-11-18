"use client";

// Bag Work — arcade hero. Signature CRT "BAGWORK" title (scanlines, glow,
// blinking cursor) + tagline on the left; Pump.fun-style stat boxes
// (value-first: LIVE · UNCLAIMED POOL · IN PROGRESS · PAID OUT) ride the
// bottom-right edge of the banner.

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

const GREEN = "74,222,128";

export interface HeroStat {
  label: string;
  value: string;
  /** Money values render green with a phosphor glow. */
  money?: boolean;
}

function StatBox({ stat }: { stat: HeroStat }) {
  return (
    <div className="flex min-w-[104px] flex-col gap-1 rounded-xl border border-ink-700/80 [border-width:var(--hair,1px)] bg-black/45 px-4 py-2.5 backdrop-blur-sm transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 hover:border-white/20">
      <span
        className={cn(
          "font-mono text-[17px] font-extrabold leading-none tabular-nums",
          stat.money ? "text-green-300" : "text-white"
        )}
        style={stat.money ? { textShadow: `0 0 10px rgba(${GREEN},0.45)` } : undefined}
      >
        {stat.value}
      </span>
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-ink-500">{stat.label}</span>
    </div>
  );
}

/** ONE scale factor for the stat row (app-wide responsive rule: the same
 *  design, smaller — never a re-flow). The row's design width is its own
 *  natural one-row width (w-max; offsetWidth ignores the zoom, so it reads
 *  the design size even while scaled). When the hero is narrower the row
 *  zooms by k = available / design, so the four tiles stay one row with
 *  their type, padding, radii and height in proportion instead of wrapping
 *  into a ragged 2+2. The inner box is observed too, so a value that
 *  changes length re-derives k. `--hair` keeps the tile borders at 1px. Floor 0.45:
 *  the four tiles need ~0.48 on a 320px phone. If long live values push the
 *  needed k under the floor, `clipped` turns the measuring box into a
 *  sideways scroller so the last tile is reachable — the section's
 *  overflow-hidden would otherwise cut it off with no way to reveal it. */
function useStatRowZoom() {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ k: 1, clipped: false });
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      const avail = outer.clientWidth;
      const design = inner.offsetWidth;
      const k =
        avail > 0 && design > avail ? Math.max(0.45, avail / design) : 1;
      const clipped = k < 1 && design * k > avail + 0.5;
      setFit((prev) =>
        Math.abs(prev.k - k) > 0.001 || prev.clipped !== clipped
          ? { k, clipped }
          : prev
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);
  const { k, clipped } = fit;
  const style: CSSProperties | undefined =
    k < 1 ? ({ zoom: k, "--hair": `${1 / k}px` } as CSSProperties) : undefined;
  return { outerRef, innerRef, style, clipped };
}

export function BagWorkHero({ stats }: { stats: HeroStat[] }) {
  const fit = useStatRowZoom();
  return (
    <section className="relative overflow-hidden rounded-3xl border border-ink-800 bg-black">
      <style>{`@keyframes bwBlink{50%{opacity:0}}.bw-blink{animation:bwBlink 1.05s steps(1) infinite}@media (prefers-reduced-motion:reduce){.bw-blink{animation:none}}`}</style>

      {/* Green radial lift + scanlines + left-darkening scrim for legibility */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ background: `radial-gradient(72% 130% at 82% 45%, rgba(${GREEN},0.16), transparent 60%)` }}
      />
      <div
        aria-hidden
        className="absolute inset-0 opacity-40"
        style={{ backgroundImage: "repeating-linear-gradient(rgba(0,0,0,0) 0 2px, rgba(0,0,0,0.28) 2px 3px)" }}
      />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-transparent" />

      <div className="relative z-10 flex flex-col gap-6 px-6 py-7 sm:px-8 lg:flex-row lg:items-end lg:justify-between lg:px-10 lg:py-8">
        <div className="flex min-w-0 flex-col gap-3.5">
          <span
            className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.26em] backdrop-blur-md"
            style={{
              color: `rgb(${GREEN})`,
              background: `rgba(${GREEN},0.1)`,
              boxShadow: `inset 0 0 0 1px rgba(${GREEN},0.3)`,
            }}
          >
            Sigma · Bounty board
          </span>

          <h1
            className="font-mono text-4xl font-extrabold uppercase leading-[0.9] tracking-[0.05em] lg:text-6xl"
            style={{
              color: "#c7f9d8",
              textShadow: `0 0 7px rgba(${GREEN},0.72), 0 0 22px rgba(${GREEN},0.4), 3px 3px 0 #0a3d21`,
            }}
          >
            BAGWORK
            <span className="bw-blink" style={{ color: `rgb(${GREEN})` }}>
              _
            </span>
          </h1>

          <p className="max-w-xl text-sm font-medium leading-relaxed text-ink-300">
            Decentralized networking. <span className="font-semibold text-white">Ship it. Claim it. Get paid.</span>
          </p>
        </div>

        {/* Pump.fun-style stat boxes */}
        {/* Measuring box (unzoomed) around the one-row stat strip. lg:flex-1
            (basis 0) so in the desktop row its width is the space left
            beside the title, never the zoomed strip's own width — sizing to
            the content would let a once-shrunk k measure itself and stick. */}
        <div
          ref={fit.outerRef}
          className={cn(
            "flex min-w-0 lg:flex-1 lg:justify-end",
            fit.clipped && "overflow-x-auto"
          )}
        >
          <div
            ref={fit.innerRef}
            style={fit.style}
            className="flex w-max shrink-0 items-stretch gap-2"
          >
            {stats.map((s) => (
              <StatBox key={s.label} stat={s} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
