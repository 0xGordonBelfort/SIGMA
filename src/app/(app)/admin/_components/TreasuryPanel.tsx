"use client";

// Admin — platform earnings across both chains, read from
// GET /api/treasury/summary (admin-only). The endpoint already renders
// every figure as a DOLLAR STRING; `null` means "could not be priced" and
// renders as an em-dash, never $0.00 (the report fails closed). Fetched on
// mount — the card is collapsed by default, so the scan only runs when
// the founder opens it.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface Leg {
  chain: string;
  unclaimed: string | null;
  held: string | null;
  heldMarketsScanned: number;
  heldTruncated: boolean;
  poolsScanned: number;
  poolsUnaccounted: number;
  poolsTruncated: boolean;
  reason: string | null;
}

interface Summary {
  booked: string | null;
  collected: string | null;
  total: string | null;
  degraded: boolean;
  legs: Leg[];
}

const DASH = "—";

function Stat({ label, value, hint }: { label: string; value: string | null; hint?: string }) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/40 px-3.5 py-3">
      <div className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-ink-400">{label}</div>
      <div className="mt-1 font-mono text-[18px] font-extrabold tabular-nums text-white">{value ?? DASH}</div>
      {hint ? <div className="mt-0.5 text-[11px] text-ink-500">{hint}</div> : null}
    </div>
  );
}

export function TreasuryPanel() {
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/treasury/summary", { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 404 ? "Admin access required." : "Couldn't load the treasury report.");
      setData((await res.json()) as Summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the treasury report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11.5px] text-ink-400">
          {data?.degraded
            ? "Some legs couldn't be fully read — totals below are withheld or partial."
            : "Booked and collected fees plus on-chain unclaimed and held balances, priced in USD."}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 px-2.5 text-[11.5px] font-bold text-ink-300 transition hover:border-ink-500 hover:text-white disabled:opacity-50"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          Refresh
        </button>
      </div>

      {error ? (
        <p className="text-[12px] font-semibold text-rose-300">{error}</p>
      ) : !data ? (
        <div className="flex items-center gap-2 py-6 text-[12px] text-ink-400">
          <Loader2 size={14} className="animate-spin" /> Scanning treasuries…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Total earned" value={data.total} hint={data.total === null ? "Withheld — a leg couldn't be priced" : undefined} />
            <Stat label="Booked" value={data.booked} />
            <Stat label="Collected" value={data.collected} />
          </div>
          <div className="overflow-hidden rounded-xl border border-ink-700">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-ink-900/60 text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
                <tr>
                  <th className="px-3 py-2 font-bold">Chain</th>
                  <th className="px-3 py-2 font-bold">Unclaimed</th>
                  <th className="px-3 py-2 font-bold">Held (bonding)</th>
                  <th className="px-3 py-2 font-bold">Pools</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-700/60">
                {data.legs.map((l) => {
                  const poolIssue = l.poolsUnaccounted > 0 || l.poolsTruncated;
                  return (
                    <tr key={l.chain} className="text-ink-200">
                      <td className="px-3 py-2 font-bold capitalize text-white">{l.chain}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{l.unclaimed ?? DASH}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">
                        {l.held === null ? DASH : l.heldTruncated ? `≥ ${l.held}` : l.held}
                        <span className="ml-1 font-sans text-[10.5px] text-ink-500">
                          {l.heldMarketsScanned} mkts
                        </span>
                      </td>
                      <td className={cn("px-3 py-2", poolIssue ? "text-amber-300" : "text-ink-400")}>
                        {l.poolsScanned} scanned
                        {l.poolsUnaccounted > 0 ? ` · ${l.poolsUnaccounted} unreadable` : ""}
                        {l.poolsTruncated ? " · truncated" : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.legs.some((l) => l.reason) ? (
            <ul className="space-y-1">
              {data.legs
                .filter((l) => l.reason)
                .map((l) => (
                  <li key={l.chain} className="flex items-start gap-1.5 text-[11.5px] text-amber-200">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span>
                      <span className="font-bold capitalize">{l.chain}:</span> {l.reason}
                    </span>
                  </li>
                ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
