// Locked page chrome for the cue-card token pages: Σ SIGMA TERMINAL mono
// eyebrow + h1 + subtitle over the page background (no card container),
// exactly the V15 mockup's topbar. Server-safe presentational component.

import type { ReactNode } from "react";

export function CueCardPageChrome({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
          <span
            className="text-green-400"
            style={{ textShadow: "0 0 10px rgba(74,222,128,0.55)" }}
          >
            Σ
          </span>
          SIGMA TERMINAL
        </div>
        <h1 className="mt-2 text-[26px] font-extrabold leading-[1.1] tracking-tight text-white">
          {title}
        </h1>
        <p className="mt-1.5 text-[13.5px] text-ink-400">{subtitle}</p>
      </div>
      {children}
    </header>
  );
}

/** The locked responsive card grid: repeat(auto-fill, minmax(200px, 1fr)),
 *  26px row / 16px column gaps. */
export const CUE_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-4 gap-y-[26px]";
