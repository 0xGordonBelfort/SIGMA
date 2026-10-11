// Instant fallback for /feed. Next.js renders this synchronously as the
// Suspense fallback while the server component (page.tsx) runs, so the router
// has something to commit on a sidebar click instead of leaving the PREVIOUS
// screen frozen.
//
// ⚠️ THIS FILE MUST TRACK FeedTabs, AND IT HAS BEEN WRONG BEFORE.
// It is a hand-copy of another component's chrome, which nothing enforces —
// so every drift between the two shows up as a visible flash of the old
// design on every /feed load. Two corrections are recorded here:
//   • 2026-10-06  the third tab stopped being "Clips" and the strip stopped
//                 being an underline strip; a ghost still drawing the old
//                 strip flashed the previous design.
//   • 2026-10-09  the strip went from THREE tabs to TWO. This file was still
//                 drawing "For you · Following · Creators" — labels FeedTabs
//                 had already stopped using — in a grid-cols-3, and beneath
//                 them a column of PostCard silhouettes for a post feed the
//                 page no longer opens on.
//
// WHAT FeedTabs ACTUALLY RENDERS NOW: three tiles — Trenches (active — it is the
// default tab), Feed — the Global/Following dropdown tile, restored
// 2026-10-11 — and Thesis Markets, in a grid-cols-3; then the trending
// carousel; then the centre docking station. The ghost below mirrors the
// workspace PANEL rather than a post column, because Trenches is what the
// page commits to.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.
import { Coins, Globe } from "lucide-react";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";

/** Static (non-interactive) stand-in for FeedTabs' TabButton — the same
 *  profile-tile geometry (rounded-xl border + glyph + label, active =
 *  green border / ink-800 fill / green glyph / green underline pill inside
 *  the tile) so the strip is pixel-identical across the swap. Keep the
 *  class strings in sync with FeedTabs' TabButton; hover/focus/active-press
 *  states are omitted on purpose — this ghost is never interactive. */
function TabGhost({
  active,
  label,
  icon,
  dense = false,
}: {
  active?: boolean;
  label: string;
  icon: React.ReactNode;
  dense?: boolean;
}) {
  return (
    <div
      className={[
        "relative inline-flex items-center justify-center gap-1.5 rounded-xl border text-center",
        dense ? "h-full px-1" : "h-11 px-2",
        active
          ? "-translate-y-px border-green-400/70 bg-ink-800 shadow-[0_0_14px_-3px_rgba(74,222,128,0.55)]"
          : "border-ink-700/70 bg-ink-950",
      ].join(" ")}
    >
      <span
        aria-hidden
        className={active ? "shrink-0 text-green-400" : "shrink-0 text-ink-500"}
      >
        {icon}
      </span>
      <span
        className={[
          "truncate",
          dense ? "text-[11px]" : "text-[13px]",
          active ? "font-extrabold text-white" : "font-bold text-ink-400",
        ].join(" ")}
      >
        {label}
      </span>
      {active && (
        <span
          aria-hidden
          className={[
            "absolute left-1/2 h-[3px] w-8 -translate-x-1/2 rounded-full bg-green-400",
            dense ? "bottom-[3px]" : "bottom-1",
          ].join(" ")}
        />
      )}
    </div>
  );
}

/** One row of the board ghost — mirrors TokenRow's geometry (36px art at
 *  rounded-[7px], identity over two lines on the left, two right-aligned
 *  figures) so the list doesn't reflow when the real rows land. */
function BoardRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-2 py-2">
      <div className="h-[42.5px] w-[42.5px] shrink-0 rounded-xl bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3 w-20 rounded-sm bg-ink-800" />
        <div className="h-2.5 w-32 rounded-sm bg-ink-800/70" />
      </div>
      <div className="shrink-0 space-y-1.5 text-right">
        <div className="ml-auto h-3 w-16 rounded-sm bg-ink-800" />
        <div className="ml-auto h-2.5 w-11 rounded-sm bg-ink-800/70" />
      </div>
    </div>
  );
}

export default function FeedLoading() {
  return (
    <div>
      {/* ── Mobile fixed header: logo slot + the two tabs, copied from
          FeedTabs so the bar doesn't jump when the client takes over. ── */}
      <div className="lg:hidden fixed top-0 inset-x-0 z-30 bg-black/80 backdrop-blur border-b border-ink-600 h-14 flex items-stretch">
        <div className="ml-2 inline-flex h-10 w-10 shrink-0 items-center justify-center self-center rounded-2xl">
          <div className="h-[26px] w-[26px] rounded-md bg-ink-800" />
        </div>
        <div className="flex-1 grid grid-cols-3 gap-1.5 px-2 py-1.5">
          <TabGhost active dense label="Trenches" icon={<Coins size={13} />} />
          <TabGhost dense label="Feed" icon={<Globe size={13} />} />
          <TabGhost dense label="Thesis" icon={<ThesisMarketGlyph size={13} />} />
        </div>
      </div>

      {/* ── Desktop tab strip — same profile-tile treatment. ── */}
      <div className="hidden lg:grid grid-cols-3 gap-2 px-4 py-2 border-b border-ink-600 -mx-4">
        <TabGhost active label="Trenches" icon={<Coins size={14} />} />
        <TabGhost label="Feed" icon={<Globe size={14} />} />
        <TabGhost label="Thesis Markets" icon={<ThesisMarketGlyph size={14} />} />
      </div>

      {/* ── The centre docking station's one panel, ghosted: the panel shell
          (ink-900/85 + ink-700/70 hairline, rounded-2xl), the 40px charcoal
          header plate carrying its tab row, the chip rail under it, then
          rows. Same vessel WorkspacePanel paints, so the swap is a fill
          rather than a reflow. ── */}
      <div className="pt-14 lg:pt-0">
        <div className="mt-2 flex min-h-[60svh] flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/85 animate-pulse">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-ink-700/70 bg-ink-800 pl-3 pr-2">
            <div className="h-3 w-12 rounded-sm bg-ink-700" />
            <div className="h-3 w-12 rounded-sm bg-ink-700/60" />
            <div className="h-3 w-10 rounded-sm bg-ink-700/60" />
          </div>
          <div className="flex shrink-0 items-center gap-1.5 px-3 pb-2 pt-1.5">
            <div className="h-7 w-20 rounded-lg bg-ink-700" />
            <div className="h-7 w-20 rounded-lg bg-ink-800" />
            <div className="h-7 w-24 rounded-lg bg-ink-800" />
          </div>
          <div className="flex flex-col px-1.5 pb-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <BoardRowSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>

      <span className="sr-only">Loading the trenches…</span>
    </div>
  );
}
