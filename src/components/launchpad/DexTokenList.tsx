"use client";

// DexTokenList — the Sigma DEX surface shown on the Stage Chat drawer's
// "DEX" tab. Modeled after the Holders / Trending panels: a scrollable
// column of compact rounded boxes (one token per row: rank · graphic ·
// $ticker + name · market cap · 24h %), with the same hover treatment.
//
// Clicking a row expands it inline to a mini price chart + the Sigma
// swap (SimpleSwapPanel), so a user can chart-and-trade any token
// without leaving the list. One row open at a time.

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { LaunchMiniChart } from "./LaunchMiniChart";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";

export function DexTokenList() {
  // Ranked by 24h volume, same as the platform-wide Trending list.
  const tokens = useMemo(
    () =>
      [...FAKE_SIGMA_LAUNCHES].sort(
        (a, b) => b.volumeUsd24h - a.volumeUsd24h
      ),
    []
  );
  const [openMint, setOpenMint] = useState<string | null>(null);

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex flex-col gap-1.5 px-3 py-3">
        {tokens.map((t, i) => {
          const up = t.change24h >= 0;
          const open = openMint === t.mint;
          return (
            <div
              key={t.mint}
              className={cn(
                "rounded-xl border bg-white/[0.02] overflow-hidden transition-colors",
                open ? "border-ink-700" : "border-ink-800/70"
              )}
            >
              {/* Row — same look + hover as the Holders/Trending boxes. */}
              <button
                type="button"
                onClick={() => setOpenMint(open ? null : t.mint)}
                aria-expanded={open}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left hover:bg-white/[0.05] transition-colors"
              >
                <span className="text-[10px] font-extrabold tabular-nums text-ink-500 w-5 text-right shrink-0">
                  {i + 1}
                </span>
                {t.imageUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={t.imageUrl}
                    alt=""
                    aria-hidden
                    className="shrink-0 rounded-md object-cover bg-ink-900"
                    style={{ width: 40, height: 40 }}
                  />
                ) : (
                  <div
                    className="shrink-0 grid place-items-center rounded-md bg-ink-900 text-[20px]"
                    style={{ width: 40, height: 40 }}
                    aria-hidden
                  >
                    {t.emoji}
                  </div>
                )}
                <div className="min-w-0 flex-1 flex flex-col leading-tight">
                  <span className="text-[13px] font-extrabold text-white truncate">
                    ${t.ticker}
                  </span>
                  <span className="text-[11px] text-ink-400 truncate mt-0.5">
                    {t.name}
                  </span>
                </div>
                <div className="shrink-0 text-right leading-tight">
                  <div className="text-[13px] font-extrabold tabular-nums text-white">
                    ${formatMcap(t.marketCapUsd)}
                  </div>
                  <div
                    className={cn(
                      "text-[11px] font-extrabold tabular-nums mt-0.5",
                      up ? "text-green-300" : "text-rose-300"
                    )}
                    style={{
                      textShadow: up
                        ? "0 0 5px rgba(74,222,128,0.45)"
                        : "0 0 5px rgba(251,113,133,0.45)",
                    }}
                  >
                    {up ? "+" : ""}
                    {t.change24h.toFixed(1)}%
                  </div>
                </div>
                <ChevronDown
                  size={16}
                  className={cn(
                    "shrink-0 text-ink-400 transition-transform",
                    open && "rotate-180"
                  )}
                />
              </button>

              {/* Expanded — mini chart + buy/sell, the same chart-and-trade
                  surface used elsewhere in the modal. */}
              {open && (
                <div className="border-t border-ink-800 bg-black/30 px-3 pt-3 pb-1">
                  <LaunchMiniChart mint={t.mint} height={130} showTimeframeTabs />
                  <SimpleSwapPanel launch={t} compact />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="px-3 py-2 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
        Sigma DEX · {tokens.length} tokens
      </div>
    </div>
  );
}

function formatMcap(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
