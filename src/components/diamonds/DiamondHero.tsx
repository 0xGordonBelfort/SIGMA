"use client";

// DiamondHero — the featured banner atop the Diamond Marketplace, in the same
// vocabulary as the Live page's LiveHero. The backdrop shows CLEARLY-VISIBLE
// blurred diamond shapes (lightly blurred, prominent) behind the featured
// diamond — the marketplace's answer to LiveHero's blurred stream image. The
// featured diamond on the right sits in the SAME premium green-black card
// surface (DIAMOND_CARD_BG) as the regular grid cards, with a breathing diamond
// and no frame around it. Left column carries the headline + market stats.
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";
import { formatSol, formatSolEach } from "@/lib/diamonds/format";
import { DIAMOND_CARD_BG } from "@/lib/diamonds/style";
import type { DiamondMarketStats } from "@/lib/diamonds/types";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
        {label}
      </span>
      <span className="text-base font-extrabold tabular-nums text-white lg:text-lg">
        {value}
      </span>
    </div>
  );
}

export function DiamondHero({ stats }: { stats: DiamondMarketStats }) {
  return (
    <section className="relative overflow-hidden rounded-3xl border border-ink-800 bg-black">
      {/* ── Clearly-visible blurred diamonds backdrop (light blur, prominent) ── */}
      <div aria-hidden className="absolute inset-0 overflow-hidden">
        <span className="absolute right-[19%] top-1/2 -translate-y-1/2 text-green-400/55 blur-[6px]">
          <DiamondGlyph size={300} glow={false} />
        </span>
        <span className="absolute right-[2%] top-[6%] text-green-400/40 blur-[8px]">
          <DiamondGlyph size={170} glow={false} />
        </span>
        <span className="absolute right-[42%] bottom-[-8%] text-green-500/35 blur-md">
          <DiamondGlyph size={210} glow={false} />
        </span>
        <span className="absolute left-[-2%] top-[-12%] text-green-500/25 blur-lg">
          <DiamondGlyph size={230} glow={false} />
        </span>
      </div>
      {/* radial green lift + left-darkening scrim for legibility */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(70% 120% at 84% 50%, rgba(74,222,128,0.16), transparent 62%)",
        }}
      />
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-r from-black/88 via-black/45 to-transparent"
      />

      <div className="relative z-10 grid h-[260px] grid-cols-1 items-center gap-8 px-8 py-6 sm:h-[300px] lg:h-[340px] lg:grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)] lg:gap-12 lg:px-14">
        {/* LEFT — headline + stats */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-green-400/30 bg-green-500/10 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-green-300 backdrop-blur-md">
              <span className="text-green-300">
                <DiamondGlyph size={12} glow={false} />
              </span>
              Secondary market
            </span>
            <h1 className="text-3xl font-extrabold leading-[1.03] text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.7)] lg:text-5xl">
              Diamond Marketplace
            </h1>
            <p className="max-w-md text-sm font-medium text-ink-300">
              List the diamonds you earn through engagement and buy them from
              others — fixed prices, settled in SOL.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <Stat label="Floor" value={`${formatSolEach(stats.floorPerDiamond)} SOL`} />
            <Stat label="24h volume" value={`${formatSol(stats.volume24hSol)} SOL`} />
            <Stat label="Listings" value={formatCount(stats.listings)} />
          </div>
        </div>

        {/* RIGHT — featured diamond in the SAME green-black card surface as the
            grid cards, breathing, with no frame around it. */}
        <div className="hidden lg:flex lg:items-center lg:justify-center">
          <div
            className="grid aspect-square w-full max-w-[208px] place-items-center rounded-3xl border border-ink-700"
            style={{ background: DIAMOND_CARD_BG }}
          >
            <span className="animate-diamond-breathe text-green-300">
              <DiamondGlyph size={108} glow={false} />
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
