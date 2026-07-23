"use client";

// LiquidityRepostCard — the timeline card created when a user reposts a pool
// from the Liquidity Pools page. Visually mirrors the Liquidity P&L share card
// (dark surface + blue radial glow + 3 stat bubbles + Sigma mark) but swaps the
// footer for an "Add Liquidity" CTA that deep-links straight to the pool's add
// modal (/launchpad?liquidityPool=<id>).

import { useRouter } from "next/navigation";
import { Droplets, X } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { CreatorRow } from "@/components/cuecards/CreatorRow";
import {
  removeLiquidityRepost,
  type LiquidityRepost,
} from "@/lib/liquidityReposts";

function fmtUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n).toLocaleString()}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-green-400/15 bg-green-500/[0.06] px-3 py-2">
      <div className="text-[9px] font-bold uppercase tracking-wide text-green-300/80">
        {label}
      </div>
      <div className="mt-0.5 text-[15px] font-extrabold tabular-nums text-white">
        {value}
      </div>
    </div>
  );
}

export function LiquidityRepostCard({ repost }: { repost: LiquidityRepost }) {
  const router = useRouter();
  return (
    <div className="border-b border-ink-800 px-4 py-3">
      {repost.creator && (
        <CreatorRow
          creator={repost.creator}
          onDemoProfile={() => {}}
          className="mb-2"
        />
      )}
      {repost.kind === "quote" && repost.note ? (
        <div className="mb-2 text-[14px] leading-snug text-white">
          {repost.note}
        </div>
      ) : (
        <div className="mb-2 text-[12px] font-semibold text-ink-400">
          Reposted a liquidity pool
        </div>
      )}

      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-ink-950 p-3.5">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(120% 95% at 82% 8%, rgba(74,222,128,0.22), rgba(74,222,128,0.05) 45%, transparent 65%)",
          }}
        />
        <div className="relative">
          {/* Header: pool avatar + name + dismiss */}
          <div className="flex items-start gap-3">
            <div className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl bg-ink-900 text-[26px] ring-1 ring-inset ring-white/10">
              {repost.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={repost.imageUrl}
                  alt=""
                  className="h-full w-full rounded-xl object-cover"
                />
              ) : (
                <span aria-hidden>{repost.emoji}</span>
              )}
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="truncate text-[16px] font-black text-white">
                {repost.ticker}
                <span className="text-ink-500">-</span>
                {repost.quote}
              </div>
              <div className="mt-0.5 text-[11px] font-semibold text-ink-400">
                {(repost.feeBps / 100).toFixed(2)}% fee tier · Liquidity Pool
              </div>
            </div>
            <button
              type="button"
              onClick={() => removeLiquidityRepost(repost.id)}
              aria-label="Remove repost"
              className="shrink-0 rounded-lg p-1 text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <X size={15} />
            </button>
          </div>

          {/* Stat bubbles */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Stat label="TVL" value={fmtUsd(repost.tvlUsd)} />
            <Stat label="24h Volume" value={fmtUsd(repost.volume24hUsd)} />
            <Stat label="APR" value={`${repost.apr.toFixed(2)}%`} />
          </div>

          {/* Footer: Sigma mark + Add Liquidity CTA */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SigmaMark size={20} stroke="#4ade80" glyphFill="#4ade80" />
              <span className="text-[11px] font-bold uppercase tracking-wide text-green-300/80">
                Sigma Liquidity
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                router.push(`/launchpad?liquidityPool=${repost.poolId}`)
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-green-500 px-4 text-[13px] font-extrabold text-white transition hover:bg-green-400 active:scale-95"
            >
              <Droplets size={15} /> Add Liquidity
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
