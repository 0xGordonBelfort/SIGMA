// Instant fallback for /portfolio (the wallet command centre). Next.js
// renders this synchronously as the Suspense fallback while the server
// shell (page.tsx → getCurrentUser + view-model assembly) resolves —
// force-dynamic, so a sidebar click otherwise freezes the previous screen.
//
// Mirrors PortfolioView's silhouette top-to-bottom: header row (icon disc
// + title copied 1:1, wallet-chip + refresh ghosts), the Holdings ⇄ Creator
// mode switch, the net-worth hero (big value + allocation bar + quick
// actions), the 5-tile KPI grid, the section-tab pill strip, then a panel
// placeholder — all in the page's real max-w-[1600px] column so nothing
// shifts on swap.
//
// ⚠️ HAND-MIRRORED, SO IT GOES STALE SILENTLY. Nothing ties this file to
// PortfolioView; it just has to look the same. Three things here are copied
// 1:1 and must be changed TOGETHER with the real view: the <h1> text, the
// icon, and the mode-switch row below it. The title said "Portfolio" for a
// moment after the view said "Dashboard", which is a visible flicker of the
// OLD name on every single load of the page — the worst kind, because it is
// correct markup showing a wrong word.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.
import { Wallet } from "lucide-react";

/** One KPI-tile placeholder — same shell as PortfolioView's KpiTile
 *  (rounded-2xl bg-ink-900/60 p-3.5, label / value / sub stack). */
function KpiTileSkeleton() {
  return (
    <div className="rounded-xl border border-[#232723] bg-[#151815] p-3">
      <div className="h-2.5 w-20 rounded-full bg-ink-800" />
      <div className="mt-2 h-5 w-24 rounded-lg bg-ink-800" />
      <div className="mt-1.5 h-2.5 w-14 rounded-full bg-ink-800" />
    </div>
  );
}

export default function PortfolioLoading() {
  return (
    // 1280 mirrors PortfolioView — see the note there. Change both or the
    // page jumps width on every load.
    // Ground mirrors the real view (#0e100e, the left nav's colour). Change
    // both together or the page changes colour on swap.
    <div className="-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4">
      <div className="mx-auto max-w-[1280px]">
      {/* ── Header row: wordmark copied 1:1, wallet chip + refresh ghosts. ── */}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="avatar-square grid h-9 w-9 place-items-center bg-green-400/15 text-green-300">
            <Wallet size={20} />
          </span>
          <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
            Dashboard
          </h1>
        </div>
        <div className="ml-auto flex items-center gap-2.5 animate-pulse">
          <div className="h-9 w-36 rounded-xl border border-[#232723] bg-[#151815]" />
          <div className="h-9 w-9 rounded-xl border border-[#232723] bg-[#151815]" />
        </div>
      </div>

      {/* ── Holdings ⇄ Creator mode switch — two pills, Holdings active,
          matching DashboardModeSwitch's shell exactly (same track, same
          h-9 pills). Widths account for the icon + label in each. ── */}
      <div className="mb-6">
        <div className="inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#151815] p-1 animate-pulse">
          <div className="h-9 w-28 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-24 rounded-xl border border-[#232723] bg-[#151815]" />
        </div>
      </div>

      {/* ── Net-worth hero — same bordered shell + two-cluster layout. ── */}
      <div className="mb-2.5 overflow-hidden rounded-2xl border border-[#232723] bg-[#151815] animate-pulse">
        {/* Hand-mirrored against PortfolioView's hero. It is a GRID with a
            reserved ⋯ lane now, not a flex-wrap row — this file was already
            stale against that change, so every load shifted the hero on
            swap. Keep the two in step. */}
        <div className="grid gap-2.5 p-3.5 sm:grid-cols-2 sm:pr-[72px]">
          <div className="min-w-0">
            <div className="h-3 w-24 rounded-full bg-ink-700" />
            <div className="mt-2.5 flex items-baseline gap-3">
              <div className="h-9 w-48 rounded-lg bg-ink-700" />
              <div className="h-6 w-24 rounded-full bg-ink-700" />
            </div>
          </div>
          {/* Allocation bar + legend + quick actions. */}
          <div className="min-w-0">
            <div className="h-3 w-16 rounded-full bg-ink-700" />
            <div className="mt-2 h-2.5 rounded-full bg-ink-900" />
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-2.5 w-16 rounded-full bg-ink-700" />
              ))}
            </div>
            <div className="mt-3.5 flex gap-2">
              {Array.from({ length: 3 }).map((_, i) => (
                /* Green + 29px, matching the repainted HeroAction — a grey
                   rounded-xl ghost here flashed grey-then-green on every
                   load of /portfolio. */
                <div key={i} className="h-[29px] flex-1 rounded-lg bg-green-500/25" />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── KPI tiles — same 2/3/5 responsive grid. ── */}
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 animate-pulse">
        {Array.from({ length: 5 }).map((_, i) => (
          <KpiTileSkeleton key={i} />
        ))}
      </div>

      {/* ── Section tabs — same pill-strip shell as PortfolioTabs. ── */}
      <div className="mb-6">
        <div className="inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#151815] p-1 animate-pulse">
          <div className="h-9 w-24 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-20 rounded-xl border border-[#232723] bg-[#151815]" />
          <div className="h-9 w-24 rounded-xl border border-[#232723] bg-[#151815]" />
          <div className="h-9 w-28 rounded-xl border border-[#232723] bg-[#151815]" />
          <div className="h-9 w-24 rounded-xl border border-[#232723] bg-[#151815]" />
          <div className="h-9 w-20 rounded-xl border border-[#232723] bg-[#151815]" />
        </div>
      </div>

      {/* ── Active-panel placeholder — heading + list rows. ── */}
      <div className="space-y-3 animate-pulse">
        <div className="h-6 w-40 rounded-full bg-ink-800" />
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-16 rounded-2xl bg-ink-900/60" />
        ))}
      </div>

      {/* role="status" so a screen reader is actually TOLD the page is
          loading. A bare sr-only span is silent — it is in the accessibility
          tree but nothing announces it, so this said nothing to the people it
          was written for. */}
      <span role="status" className="sr-only">
        Loading your dashboard…
      </span>
      </div>
    </div>
  );
}
