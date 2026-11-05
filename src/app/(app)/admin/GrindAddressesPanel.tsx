"use client";

// Grind Addresses — the GrindedMint pool, live. Founder Dashboard → Tools.
// Only rendered for the blockchainrebels@gmail.com account (ToolsDrawer gets
// the flag from the server page); the real boundary is the 403 in
// /api/admin/grind-pool.
//
// "Live" = polled every 15 s while the drawer section is open and the tab is
// visible. Every launch claims one address from this pool; at 0 available,
// /api/mint/grinded answers 503 POOL_EMPTY and launches fail at step 1.
import { useCallback, useEffect, useState } from "react";
import { Loader2, Pickaxe, RefreshCw } from "lucide-react";
import { formatRelative } from "@/lib/utils";
import { cn } from "@/lib/utils";

const POLL_MS = 15_000;

interface PoolData {
  generatedAt: string;
  pool: { available: number; claimed: number; total: number };
  activity: { added1h: number; added24h: number; claimed24h: number };
  oldestAvailableAt: string | null;
  addedPerDay: { day: string; count: number }[];
  recent: { publicKey: string; createdAt: string; claimedAt: string | null; used: boolean }[];
  attempts: null;
}

function shortKey(k: string) {
  return `${k.slice(0, 6)}…${k.slice(-8)}`;
}

export function GrindAddressesPanel() {
  const [data, setData] = useState<PoolData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Failures are shown, never painted as an empty pool: "0 available" from a
  // failed fetch would read as "launches are about to break".
  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/grind-pool", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(
          res.status === 403
            ? "Only the founder account can see the grind pool."
            : `Couldn't load the grind pool (HTTP ${res.status}).`
        );
      }
      setData((await res.json()) as PoolData);
      setError(null);
    } catch (e) {
      setError((e as Error).message || "Couldn't load the grind pool.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  if (loading && !data) {
    return (
      <div className="flex items-center gap-2 text-[12px] text-ink-300 py-3">
        <Loader2 size={13} className="animate-spin" /> Loading the pool…
      </div>
    );
  }

  const maxDay = Math.max(1, ...(data?.addedPerDay.map((d) => d.count) ?? [0]));
  const available = data?.pool.available ?? 0;

  return (
    <div className="space-y-3 pt-2">
      {error ? (
        <p className="text-[12px] font-semibold text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
          {error}
          {data ? " Showing the last good read." : ""}
        </p>
      ) : null}

      {data ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Stat
              label="Unclaimed"
              value={available}
              tone={available === 0 ? "bad" : available < 5 ? "warn" : "good"}
              hint={available === 0 ? "Launches will fail" : "Ready for launches"}
            />
            <Stat label="Added · 24 h" value={data.activity.added24h} hint={`${data.activity.added1h} in the last hour`} />
            <Stat label="Claimed · 24 h" value={data.activity.claimed24h} hint={`${data.pool.claimed} claimed all-time`} />
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-ink-400 mb-1.5">
              Added per day (Eastern)
            </div>
            <div className="flex items-end gap-1.5 h-16">
              {data.addedPerDay.map((d) => (
                <div key={d.day} className="flex-1 flex flex-col items-center gap-1" title={`${d.day}: ${d.count}`}>
                  <span className="text-[10px] tabular-nums text-ink-300">{d.count}</span>
                  <div
                    className="w-full rounded-sm bg-green-500/70"
                    style={{ height: `${Math.max(2, (d.count / maxDay) * 40)}px` }}
                  />
                  <span className="text-[9px] text-ink-500 tabular-nums">{d.day.slice(5)}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-ink-400 mb-1.5">
              Recent addresses
            </div>
            {data.recent.length === 0 ? (
              <p className="text-[12px] text-ink-300">No addresses have been ground yet.</p>
            ) : (
              <ul className="divide-y divide-ink-800/70 rounded-lg border border-ink-800/70">
                {data.recent.map((r) => (
                  <li key={r.publicKey} className="flex items-center gap-2 px-3 py-1.5 text-[12px]">
                    <Pickaxe size={11} className="text-ink-500 shrink-0" />
                    <span className="font-mono text-ink-100" title={r.publicKey}>
                      {shortKey(r.publicKey)}
                    </span>
                    <span className="flex-1 text-ink-400 text-[11px]">added {formatRelative(r.createdAt)}</span>
                    <span
                      className={cn(
                        "text-[10px] font-bold rounded-full px-2 py-0.5",
                        r.claimedAt ? "bg-ink-700 text-ink-200" : "bg-green-500/15 text-green-300"
                      )}
                    >
                      {r.claimedAt ? (r.used ? "launched" : "claimed") : "available"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-[11px] text-ink-400 leading-snug">
            Attempt counts aren&apos;t stored in the database. Each address costs about 41M attempts on
            average; the per-address counts are in the grinder&apos;s log on the machine that grinds.
            {data.oldestAvailableAt ? ` Oldest unclaimed address: ${formatRelative(data.oldestAvailableAt)}.` : ""}
          </p>

          <div className="flex items-center justify-between text-[10px] text-ink-500">
            <span>Updated {formatRelative(data.generatedAt)} · refreshes every 15 s</span>
            <button
              type="button"
              onClick={refresh}
              className="inline-flex items-center gap-1 text-ink-300 hover:text-white transition"
            >
              <RefreshCw size={10} /> Refresh
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: number;
  hint?: string;
  tone?: "good" | "warn" | "bad" | "neutral";
}) {
  return (
    <div className="rounded-xl border border-ink-700/70 bg-ink-900/50 px-3 py-2">
      <div className="text-[10px] font-bold uppercase tracking-wide text-ink-400">{label}</div>
      <div
        className={cn(
          "text-[20px] font-extrabold tabular-nums leading-tight",
          tone === "good" && "text-green-300",
          tone === "warn" && "text-amber-300",
          tone === "bad" && "text-red-300",
          tone === "neutral" && "text-white"
        )}
      >
        {value.toLocaleString()}
      </div>
      {hint ? <div className="text-[10px] text-ink-400">{hint}</div> : null}
    </div>
  );
}
