"use client";

// DiamondHero — the featured banner atop the Diamond Marketplace, in the same
// vocabulary as the Live page's LiveHero. The backdrop shows CLEARLY-VISIBLE blurred
// gems in the four prize colours (gold / silver / bronze / green) behind a featured
// GOLD gem — the marketplace's answer to LiveHero's blurred stream image. The featured
// gem on the right sits in a premium gold-toned card surface, breathing. Left column
// carries the headline + market stats.
import { Gem } from "lucide-react";
import { formatCount } from "@/lib/streams/format";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS } from "@/lib/diamonds/tiers";
import type { DiamondMarketStats } from "@/lib/diamonds/types";

const GOLD = TIERS.gold.rgb;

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
      {/* ── Blurred prize-tier gems backdrop (gold / silver / bronze / green) ── */}
      <div aria-hidden className="absolute inset-0 overflow-hidden">
        <span className="absolute right-[19%] top-1/2 -translate-y-1/2 blur-[6px]" style={{ color: `rgba(${TIERS.gold.rgb},0.5)` }}>
          <Gem size={300} fill="currentColor" />
        </span>
        <span className="absolute right-[2%] top-[6%] blur-[8px]" style={{ color: `rgba(${TIERS.silver.rgb},0.4)` }}>
          <Gem size={170} fill="currentColor" />
        </span>
        <span className="absolute right-[42%] bottom-[-8%] blur-md" style={{ color: `rgba(${TIERS.bronze.rgb},0.38)` }}>
          <Gem size={210} fill="currentColor" />
        </span>
        <span className="absolute left-[-2%] top-[-12%] blur-lg" style={{ color: "rgba(74,222,128,0.28)" }}>
          <Gem size={230} fill="currentColor" />
        </span>
      </div>
      {/* radial gold lift + left-darkening scrim for legibility */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background: `radial-gradient(70% 120% at 84% 50%, rgba(${GOLD},0.16), transparent 62%)`,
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
            <span
              className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide backdrop-blur-md"
              style={{ color: `rgb(${GOLD})`, background: `rgba(${GOLD},0.1)`, boxShadow: `inset 0 0 0 1px rgba(${GOLD},0.3)` }}
            >
              <Gem size={12} fill="currentColor" />
              Rare collectibles
            </span>
            <h1 className="text-3xl font-extrabold leading-[1.03] text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.7)] lg:text-5xl">
              Diamond Marketplace
            </h1>
            <p className="max-w-md text-sm font-medium text-ink-300">
              Win rare Gold, Silver &amp; Bronze diamonds on the Wheel — then trade
              them here, settled in SOL.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <Stat label="Floor" value={`${formatSol(stats.floorSol)} SOL`} />
            <Stat label="24h volume" value={`${formatSol(stats.volume24hSol)} SOL`} />
            <Stat label="Listings" value={formatCount(stats.listings)} />
          </div>
        </div>

        {/* RIGHT — featured GOLD gem in a gold-toned card surface, breathing. */}
        <div className="hidden lg:flex lg:items-center lg:justify-center">
          <div
            className="grid aspect-square w-full max-w-[208px] place-items-center rounded-3xl"
            style={{ background: TIERS.gold.cardBg, border: `1px solid rgba(${GOLD},0.3)` }}
          >
            <span className="animate-diamond-breathe" style={{ color: `rgb(${GOLD})` }}>
              <Gem size={108} />
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
