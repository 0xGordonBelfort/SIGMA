"use client";

// DexTokenList — the Sigma DEX surface shown on the Stage Chat drawer's
// "DEX" tab. A compact, functional mini-DEX:
//   • Fixed header: a search bar + a segmented control toggling
//     "Trending Sigma Creators" (creators live on Sigma now) vs
//     "All Tokens" (the full DEX list).
//   • A single scrollable column of Holders/Trending-style rounded
//     boxes (rank · graphic · $ticker + name · market cap · 24h %),
//     ranked by 24h volume, with the same hover treatment.
//   • Clicking a row expands it inline to a mini price chart + the
//     Sigma swap, so a user can chart-and-trade without leaving the
//     list. One row open at a time.

import { useMemo, useState } from "react";
import { ChevronDown, Search as SearchIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { LaunchMiniChart } from "./LaunchMiniChart";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";

type DexScope = "creators" | "all";

export function DexTokenList() {
  const [scope, setScope] = useState<DexScope>("creators");
  const [query, setQuery] = useState("");
  const [openMint, setOpenMint] = useState<string | null>(null);

  const tokens = useMemo(() => {
    const base = [...FAKE_SIGMA_LAUNCHES].sort(
      (a, b) => b.volumeUsd24h - a.volumeUsd24h
    );
    // "Trending Sigma Creators" = creators broadcasting live on Sigma
    // right now. "All Tokens" = the full DEX list.
    const scoped =
      scope === "creators" ? base.filter((t) => t.isLive) : base;
    const q = query.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter(
      (t) =>
        t.ticker.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.mint.toLowerCase().includes(q)
    );
  }, [scope, query]);

  return (
    <div className="h-full flex flex-col">
      {/* Fixed header — search + a very small scope toggle, one line. */}
      <div className="shrink-0 px-3 pt-3 pb-2 border-b border-ink-800/70">
        <div className="flex items-center gap-2">
          {/* Search — fills the row. */}
          <div className="relative flex-1 min-w-0">
            <SearchIcon
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500 pointer-events-none"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tokens"
              aria-label="Search tokens"
              className="h-8 w-full rounded-full bg-ink-900 border border-ink-700 pl-8 pr-7 text-[12px] text-white placeholder:text-ink-500 focus:outline-none focus:border-ink-500 transition"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-white transition"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {/* Scope toggle — Sigma / All, very small, same line. */}
          <div
            role="tablist"
            aria-label="DEX scope"
            className="shrink-0 flex p-0.5 rounded-full bg-ink-950 border border-ink-700"
          >
            <ScopeTab
              active={scope === "creators"}
              onClick={() => setScope("creators")}
              label="Sigma"
            />
            <ScopeTab
              active={scope === "all"}
              onClick={() => setScope("all")}
              label="All"
            />
          </div>
        </div>
      </div>

      {/* Single scroll area. */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="flex flex-col gap-1.5 px-3 py-3">
          {tokens.length === 0 ? (
            <div className="text-center text-[12px] text-ink-500 py-10">
              {query
                ? `No tokens match “${query}”.`
                : "No live Sigma creators right now."}
            </div>
          ) : (
            tokens.map((t, i) => {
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

                  {/* Expanded — mini chart + buy/sell, cleanly stacked.
                      Natural-height (the swap renders its full form) so
                      nothing is cut off; the list scrolls to reveal it. */}
                  {open && (
                    <div className="border-t border-ink-800 bg-black/20 p-3 space-y-3">
                      <LaunchMiniChart
                        mint={t.mint}
                        height={120}
                        showTimeframeTabs
                      />
                      <SimpleSwapPanel launch={t} compact />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
        {tokens.length > 0 && (
          <div className="px-3 pb-3 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
            {scope === "creators" ? "Live Sigma creators" : "Sigma DEX"} ·{" "}
            {tokens.length} tokens
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Scope toggle tab ───────────────────────────────────────── */

function ScopeTab({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "shrink-0 h-6 px-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition inline-flex items-center justify-center",
        active ? "bg-green-500 text-black" : "text-ink-300 hover:text-white"
      )}
      style={
        active
          ? { boxShadow: "0 6px 18px -8px rgba(74, 222, 128, 0.65)" }
          : undefined
      }
    >
      {label}
    </button>
  );
}

function formatMcap(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
