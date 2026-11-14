"use client";

// TokenPickerPanel — the dock-hosted picker behind a Frat's + → Link a
// Token (founder 2026-08-18). Search the demo market table, click a row,
// done — the frat pins the token and its chart/leaderboard load in the
// dock. No blackout modal (founder rule).
//
// Rows: real Sigma launches (GET /api/frats/tokens — Solana and Robinhood)
// for everyone. A viewer whose demo switch is on (plus plain `next dev`
// without the beta flag) ALSO sees the demo market table; those fixture
// mints are refused by the link route for server frats, so they never land
// in a real frat row.

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { formatUsdCompact } from "@/lib/communities/format";
import {
  DEMO_MARKET_ROWS,
  demoMintForTicker,
} from "@/lib/launchpad/demoLaunches";

export interface PickedToken {
  mint: string;
  ticker: string;
  name: string;
  glyph: string;
  /** null = not known (withheld on a quote-paired market) — never 0. */
  marketCapUsd: number | null;
}

interface RealToken {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  marketCapUsd: number | null;
  chain: string;
}

export function TokenPickerPanel({
  onPick,
  onClose,
}: {
  onPick: (t: PickedToken) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const demo = useDemoMode();
  const offer =
    demo || (!DEMO_MODE && process.env.NODE_ENV === "development")
      ? DEMO_MARKET_ROWS
      : [];
  const norm = q.trim().toLowerCase();

  // Real launches, debounced on the query.
  const [real, setReal] = useState<RealToken[]>([]);
  const [realState, setRealState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    let cancelled = false;
    setRealState("loading");
    const t = setTimeout(() => {
      fetch(`/api/frats/tokens?q=${encodeURIComponent(q.trim())}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: { tokens?: RealToken[] }) => {
          if (cancelled) return;
          setReal(d.tokens ?? []);
          setRealState("ready");
        })
        .catch(() => {
          if (!cancelled) setRealState("error");
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const rows = useMemo(
    () =>
      offer
        .filter(
          (r) =>
            !norm ||
            r.ticker.toLowerCase().includes(norm) ||
            r.name.toLowerCase().includes(norm)
        )
        .slice(0, 40),
    [offer, norm]
  );

  return (
    <section
      aria-label="Link a Token"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/85 backdrop-blur-md"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-ink-800 px-3.5 py-3">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-bold uppercase tracking-wide text-white">
          Link a Token
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close token picker"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
        >
          <X size={15} />
        </button>
      </div>
      <div className="shrink-0 px-3.5 pt-3">
        <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
          <Search size={15} className="shrink-0 text-ink-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by ticker or name…"
            aria-label="Search tokens"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- opening
            // the picker IS the request to search (create-flow precedent).
            autoFocus
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3.5 py-3">
        {real.map((r) => (
          <button
            key={r.mint}
            type="button"
            onClick={() =>
              onPick({
                mint: r.mint,
                ticker: r.ticker,
                name: r.name,
                glyph: "◆",
                marketCapUsd: r.marketCapUsd,
              })
            }
            className="flex w-full items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] px-2.5 py-2 text-left transition-colors hover:border-ink-700 hover:bg-white/[0.05]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[6px] bg-ink-800 text-[15px] text-ink-300 ring-1 ring-inset ring-ink-700">
              {r.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- launch art is user-hosted
                <img src={r.imageUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                "◆"
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-bold text-white">
                ${r.ticker}
              </span>
              <span className="block truncate text-[12px] text-ink-400">
                {r.name}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[12.5px] font-bold tabular-nums text-white">
                {formatUsdCompact(r.marketCapUsd)}
              </span>
              <span className="block text-[10px] font-semibold text-ink-500">
                MC
              </span>
            </span>
          </button>
        ))}
        {rows.map((r) => (
          <button
            key={r.ticker}
            type="button"
            onClick={() =>
              onPick({
                mint: demoMintForTicker(r.ticker),
                ticker: r.ticker,
                name: r.name,
                glyph: r.emoji,
                marketCapUsd: r.marketCapUsd,
              })
            }
            className="flex w-full items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] px-2.5 py-2 text-left transition-colors hover:border-ink-700 hover:bg-white/[0.05]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[6px] bg-ink-800 text-[17px] ring-1 ring-inset ring-ink-700">
              {r.emoji}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-bold text-white">
                ${r.ticker}
              </span>
              <span className="block truncate text-[12px] text-ink-400">
                {r.name}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[12.5px] font-bold tabular-nums text-white">
                {formatUsdCompact(r.marketCapUsd)}
              </span>
              <span className="block text-[10px] font-semibold text-ink-500">
                MC
              </span>
            </span>
          </button>
        ))}
        {rows.length === 0 && real.length === 0 && (
          <p className="px-2.5 py-8 text-center text-[12.5px] text-ink-500">
            {realState === "loading"
              ? "Searching…"
              : realState === "error"
                ? "Token search is unavailable right now."
                : norm
                  ? `No token matches “${q.trim()}”.`
                  : "No live Sigma launches to link yet."}
          </p>
        )}
      </div>
    </section>
  );
}
