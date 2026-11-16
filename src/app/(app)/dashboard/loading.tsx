// Instant fallback for /dashboard (the Creator Dashboard). Next.js renders
// this synchronously as the Suspense fallback while the server shell
// (page.tsx → getCurrentUser + the creator's TokenLaunch query) resolves —
// force-dynamic, so a sidebar click otherwise freezes the previous screen.
//
// Mirrors DashboardView's silhouette: header row (icon disc + title +
// the real "Create token" link, copied 1:1 like streams' Go Live so it's
// pinned AND clickable during the load), the 4-tile KPI grid, the
// section-tab pill strip, then a launches-panel placeholder — all in the
// page's real max-w-[1280px] column so nothing shifts on swap.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.
import Link from "next/link";
import { LayoutDashboard, Plus } from "lucide-react";

/** One KPI-tile placeholder — same shell as DashboardView's KpiTile
 *  (rounded-2xl bg-ink-900/60 p-3.5, label / value / sub stack). */
function KpiTileSkeleton() {
  return (
    <div className="rounded-xl border border-[#232723] bg-[#151815] p-3">
      <div className="h-2.5 w-24 rounded-full bg-[#1e221e]" />
      <div className="mt-2 h-5 w-20 rounded-lg bg-[#1e221e]" />
      <div className="mt-1.5 h-2.5 w-28 rounded-full bg-[#1e221e]" />
    </div>
  );
}

/** One launch-row placeholder — avatar disc + name/metric lines + a
 *  trailing action ghost, matching the overview panel's launch cards. */
function LaunchRowSkeleton() {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-[#232723] bg-[#151815] p-3">
      <div className="avatar-square h-10 w-10 shrink-0 bg-[#1e221e]" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3 w-32 rounded-full bg-[#1e221e]" />
        <div className="h-2.5 w-48 rounded-full bg-[#1e221e]" />
      </div>
      <div className="h-8 w-20 shrink-0 rounded-xl bg-[#1e221e]" />
    </div>
  );
}

export default function DashboardLoading() {
  return (
    // Ground mirrors the real view (#0e100e, the left nav's colour). Change
    // both together or the page changes colour on swap.
    <div className="-mx-4 min-h-[calc(100dvh-60px)] bg-[#0e100e] px-4 py-4">
      <div className="mx-auto max-w-[1280px]">
      {/* ── Header row: copied 1:1 from DashboardView (icon disc + title +
          Create token link) so it stays pinned when the real page lands. ── */}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="avatar-square grid h-9 w-9 place-items-center bg-green-400/15 text-green-300">
            <LayoutDashboard size={20} />
          </span>
          <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
            Creator Dashboard
          </h1>
        </div>
        <Link
          href="/launchpad"
          className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-2xl bg-green-400 px-4 text-[13px] font-bold text-green-950 transition-transform duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97]"
        >
          <Plus size={16} /> Create token
        </Link>
      </div>

      {/* ── KPI tiles — same 2/4 responsive grid. ── */}
      <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4 animate-pulse">
        {Array.from({ length: 4 }).map((_, i) => (
          <KpiTileSkeleton key={i} />
        ))}
      </div>

      {/* ── Section tabs — same pill-strip shell as DashboardTabs.
          ELEVEN pills, in DashboardTabs' real order and labelled widths:
          Overview · My launches · Membership · Pools · Big Red ·
          Golden Hour · Fee sharing · Earnings · Engagement · Contracts ·
          Tools.
          ⚠️ This had SIX for a long time (round 31 added Membership,
          Golden Hour and Engagement — the strip visibly grew on every swap.
          Hand-mirrored, so it only stays right if changed WITH
          DashboardTabs; the 2026-10-09 merge renamed two labels
          (Tokens → My launches, Liquidity → Pools) and the widths here
          follow them. ── */}
      <div className="mb-3">
        <div className="inline-flex items-center gap-1 overflow-x-auto rounded-xl border border-[#232723] bg-[#151815] p-1 animate-pulse">
          <div className="h-9 w-24 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-28 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-28 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-20 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-24 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-28 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-28 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-24 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-28 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-24 shrink-0 rounded-xl bg-[#1e221e]" />
          <div className="h-9 w-16 shrink-0 rounded-xl bg-[#1e221e]" />
        </div>
      </div>

      {/* ── Active-panel placeholder — launches list silhouette. ── */}
      <div className="space-y-3 animate-pulse">
        <div className="h-6 w-40 rounded-full bg-[#1e221e]" />
        {Array.from({ length: 4 }).map((_, i) => (
          <LaunchRowSkeleton key={i} />
        ))}
      </div>

      {/* role="status" — a bare sr-only span is in the accessibility tree but
          nothing announces it, so this told the people it was written for
          nothing at all. */}
      <span role="status" className="sr-only">
        Loading your creator dashboard…
      </span>
      </div>
    </div>
  );
}
