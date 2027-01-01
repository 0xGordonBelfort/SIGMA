// Instant fallback for /leaderboard (Diamond Leaderboard). Next.js
// renders this synchronously as the Suspense fallback while page.tsx
// computes the full ranked leaderboard (several Prisma aggregations
// behind unstable_cache).
//
// Why it exists: the page is force-dynamic, so without a loading.tsx a
// sidebar click leaves the previous screen frozen until the leaderboard
// math resolves.
//
// It MIRRORS THE PAGE'S SHELL, not a generic skeleton: one charcoal panel
// with the same header strip and the same section rules, so nothing
// reflows or restyles when the real content swaps in. When the page's
// layout changes, this changes with it — it was previously a 1:1 copy of
// the OLD text-3xl header, which meant every load flashed a design the
// page no longer had.
//
// THE HEADER TILES ARE THE PART THAT DRIFTS. They are diamond / camera /
// parachute here because they are diamond / camera / parachute in
// page.tsx — same glyphs, same order, same 15px, same tile class. Change
// one, change both, or every load flashes a header the page no longer has.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Camera } from "lucide-react";
import { BoardWaiting } from "@/components/leaderboard/phone/BoardWaiting";
// House glyphs. DiamondGlyph runs glow={false} to match the page (its
// halo is for the sidebar/profile surfaces, not a 15px tile); lucide
// 0.451.0 ships no parachute at all, so this file, the page and the dock
// panel all draw the shared ParachuteGlyph.
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { ParachuteGlyph } from "@/components/ui/ParachuteGlyph";
import { BoardTabs } from "./BoardTabs";
import { PreLaunchWaiting } from "./PreLaunchFrame";

export default function LeaderboardLoading() {
  return (
    <BoardWaiting>
      <div inert>
        <BoardTabs diamonds={<DesktopWaiting />} preLaunch={<PreLaunchWaiting />} />
      </div>
    </BoardWaiting>
  );
}

function DesktopWaiting() {
  return (
    <div className="pb-10 mx-auto w-full max-w-2xl">
      <section className="overflow-hidden rounded-3xl border border-ink-700 bg-ink-950">
        {/* Header strip — real, not a pulsing block: it costs nothing to
            render and holding it steady is the whole point of this file. */}
        <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
          <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
            {[
              {
                key: "points",
                node: <DiamondGlyph size={15} glow={false} />,
                label: "Diamond points",
              },
              { key: "hosting", node: <Camera size={15} />, label: "Hosting" },
              {
                key: "airdrop",
                node: <ParachuteGlyph size={15} />,
                label: "Halving airdrop",
              },
            ].map((i) => (
              <span
                key={i.key}
                title={i.label}
                aria-label={i.label}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400"
              >
                {i.node}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">
              Diamond Leaderboard
            </h1>
            <p className="mt-1 text-[11px] leading-snug text-ink-500">
              Build, post, host, refer — every point counts.
            </p>
          </div>
        </div>

        <div className="animate-pulse">
          {/* Countdown zone — four green-rimmed cells, matching the page's
              variant="outline" clock (it is no longer one outer frame). */}
          <div className="px-5 py-5">
            <div className="mx-auto grid w-full max-w-lg grid-cols-4 gap-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[92px] rounded-2xl border border-green-500/60"
                />
              ))}
            </div>
          </div>

          {/* Section rule + ranked rows. */}
          <div className="border-y border-white/10 bg-white/[0.02] px-5 py-2.5">
            <div className="h-2.5 w-20 rounded-full bg-ink-800" />
          </div>
          <div className="px-4 py-4">
            <div className="divide-y divide-ink-700 overflow-hidden rounded-2xl border border-ink-700 bg-ink-800">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="h-[34px] w-[34px] shrink-0 rounded-lg bg-ink-700" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="h-3 w-3/4 rounded-full bg-ink-700" />
                    <div className="h-2.5 w-1/2 rounded-full bg-ink-700" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <span className="sr-only">Loading Diamond Leaderboard…</span>
    </div>
  );
}
