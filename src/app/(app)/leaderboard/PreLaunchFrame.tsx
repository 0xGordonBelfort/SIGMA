// The Pre-Launch panel of the desktop's leaderboard without its rows: what loading.tsx shows
// until PreLaunchBoard.tsx is there to fill it. By itself, so that the board's own code is
// not part of what is loaded first.

import type { ReactNode } from "react";
import { ScoringInfoBubble } from "@/components/marketing/ScoringInfoBubble";
import { XLogo } from "@/components/marketing/XLogo";
import { cn } from "@/lib/utils";
import { CARD } from "./boardParts";

/** The panel and its heading. No overflow-hidden: the note beside the heading hangs over what
 *  is below it. */
export function PreLaunchFrame({ children }: { children: ReactNode }) {
  return (
    <div className="pb-10 mx-auto w-full max-w-2xl">
      <section className="rounded-3xl border border-ink-700 bg-ink-950" style={{ boxShadow: "0 24px 60px rgba(0, 0, 0, 0.45)" }}>
        <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
            <XLogo size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">Pre-Launch Leaderboard</h1>
              <ScoringInfoBubble align="right" fit />
            </div>
            <p className="mt-1 text-[11px] leading-snug text-ink-500">Post on X with a coin&apos;s hashtag and share in its pool.</p>
          </div>
        </div>
        {children}
      </section>
    </div>
  );
}

export function WaitingRows() {
  return (
    <div className={cn(CARD, "animate-pulse divide-y divide-ink-700 overflow-hidden")} role="status" aria-label="Loading">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-3.5 py-2.5">
          <div className="ml-11 h-[34px] w-[34px] shrink-0 rounded-lg bg-ink-700" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-3 w-1/3 rounded-full bg-ink-700" />
            <div className="h-2.5 w-1/2 rounded-full bg-ink-700" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The tab while the page is on its way (loading.tsx). */
export function PreLaunchWaiting() {
  return (
    <PreLaunchFrame>
      <div className="px-4 py-4">
        <WaitingRows />
      </div>
    </PreLaunchFrame>
  );
}
