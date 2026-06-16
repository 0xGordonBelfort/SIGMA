"use client";

// LiveTokensModule — dock module: compact list of the most active
// fair-launch tokens. Row layout cloned from DexPageRightRail's
// "Other live launches" rail (artwork + ticker/name + price/MC +
// 24h delta), sized for the dock's 520px column.
//
// Data: /api/launchpad/live?kind=fair (volume-desc, createdAt-desc —
// same ordering /dex renders). Polled on a 45s interval through a
// module-level shared cache (the useSolUsd pattern): N mounted
// consumers produce at most ONE fetch per window, and one interval
// runs while ANY consumer is mounted.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEMO_MODE } from "@/lib/demoMode";
import { terminalLinks } from "@/lib/terminal/source";
import { TokenGraphic } from "@/components/launchpad/TokenGraphic";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";

const REFRESH_MS = 45_000;
const MAX_ROWS = 8;

/* ── shared module cache (one fetch per window across all mounts) ── */

interface CacheState {
  launches: LaunchCardData[] | null;
  /** True only when a load failed AND we have no previous good list —
   *  a failed refresh keeps serving the stale list instead. */
  failed: boolean;
}

let cache: CacheState = { launches: null, failed: false };
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(s: CacheState) => void>();

async function fetchLaunches(): Promise<LaunchCardData[] | null> {
  try {
    const res = await fetch("/api/launchpad/live?kind=fair", {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { launches?: LaunchCardData[] };
    return Array.isArray(body.launches) ? body.launches : null;
  } catch {
    return null;
  }
}

function refresh(): Promise<void> {
  if (!inflight) {
    inflight = fetchLaunches()
      .then((launches) => {
        if (launches !== null) {
          cache = { launches, failed: false };
          fetchedAt = Date.now();
        } else {
          cache = { launches: cache.launches, failed: cache.launches === null };
        }
        for (const notify of listeners) notify(cache);
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

function useLiveLaunches(): CacheState & { retry: () => void } {
  const [state, setState] = useState<CacheState>(cache);

  useEffect(() => {
    listeners.add(setState);
    setState(cache);
    if (timer === null) {
      timer = setInterval(() => void refresh(), REFRESH_MS);
    }
    if (cache.launches === null || Date.now() - fetchedAt >= REFRESH_MS) {
      void refresh();
    }
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0 && timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);

  return { ...state, retry: () => void refresh() };
}

/* ── rows ─────────────────────────────────────────────────────── */

interface TokenRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  logoUrl: string | null;
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
}

// DEMO_MODE-ONLY: same fixture set /dex falls back to when the
// TokenLaunch table is empty (fakeLaunches.liveFairLaunches).
function fixtureRows(): TokenRow[] {
  return liveFairLaunches()
    .slice(0, MAX_ROWS)
    .map((l) => ({
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      emoji: l.emoji,
      // Token's own artwork only — never the creator's face
      // (fixture `imageUrl` is the host photo).
      logoUrl: l.logoUrl ?? null,
      priceUsd: l.priceUsd,
      change24h: l.change24h,
      marketCapUsd: l.marketCapUsd,
    }));
}

export function LiveTokensModule() {
  const { launches, failed, retry } = useLiveLaunches();

  const rows = useMemo<TokenRow[] | null>(() => {
    if (launches === null) return null;
    if (launches.length === 0) return DEMO_MODE ? fixtureRows() : [];
    return launches.slice(0, MAX_ROWS).map((l) => ({
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      emoji: l.emoji,
      logoUrl: l.imageUrl,
      priceUsd: l.priceUsd,
      change24h: l.change24h,
      marketCapUsd: l.marketCapUsd,
    }));
  }, [launches]);

  if (rows === null && failed) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          Couldn&apos;t load live tokens.
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  if (rows === null) {
    return (
      <ul className="px-1.5 py-1.5 space-y-0.5 animate-pulse" aria-hidden>
        {Array.from({ length: 5 }).map((_, i) => (
          <li key={i} className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="h-8 w-8 rounded-md bg-ink-800 shrink-0" />
            <div className="flex-1 space-y-1.5">
              <div className="h-2.5 w-16 rounded-full bg-ink-800" />
              <div className="h-2 w-24 rounded-full bg-ink-800" />
            </div>
            <div className="h-2.5 w-12 rounded-full bg-ink-800" />
          </li>
        ))}
      </ul>
    );
  }

  if (rows.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-[11px] text-ink-400">
        Nothing live right now.
      </p>
    );
  }

  return (
    <ul className="px-1.5 py-1.5 space-y-0.5">
      {rows.map((t) => {
        const up = t.change24h >= 0;
        return (
          <li key={t.mint}>
            <Link
              href={terminalLinks.community(t.mint)}
              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/5 transition"
            >
              <TokenGraphic
                logoUrl={t.logoUrl}
                emoji={t.emoji}
                size={32}
                rounded="rounded-md"
                className="ring-1 ring-white/10"
              />
              <span className="flex-1 min-w-0">
                <span className="block text-[12px] font-bold text-white truncate leading-tight">
                  ${t.ticker}
                </span>
                <span className="block text-[10px] text-ink-400 truncate leading-tight">
                  {t.name}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-[12px] font-bold tabular-nums text-white leading-tight">
                  {formatPrice(t.priceUsd)}
                </span>
                <span className="block text-[9px] text-ink-400 tabular-nums leading-tight">
                  ${formatCompact(t.marketCapUsd)} MC
                </span>
              </span>
              <span
                className={cn(
                  "shrink-0 w-[52px] text-right text-[11px] font-extrabold tabular-nums",
                  up ? "text-green-300" : "text-rose-300"
                )}
              >
                {up ? "+" : ""}
                {t.change24h.toFixed(1)}%
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/* ── helpers (same formatting rules as DexPageRightRail) ──────── */

function formatPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n < 0.0001) return `$${n.toExponential(2)}`;
  if (n < 0.01) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${formatCompact(n)}`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
