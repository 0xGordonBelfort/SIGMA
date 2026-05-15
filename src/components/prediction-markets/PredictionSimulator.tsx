"use client";

// PredictionSimulator — small admin-only floating control mounted
// at the bottom of /prediction-markets. Lets a founder spin up
// realistic-looking bet activity on demand so the chart, activity
// stream, leaderboard, and overlay markers all feel populated
// during design review without needing real user traffic.
//
// Mechanism: setInterval ticks at the selected rate; each tick
// POSTs to /api/sim/prediction-bet which places a synthetic bet
// on a random market for a random sim user. The endpoint is
// admin-gated server-side; this component is also admin-gated by
// the parent before being rendered so non-admins never see it.
//
// Self-contained: no external state, no global toggle — just the
// component's own running state + tick counter.

import { useEffect, useRef, useState } from "react";
import { Loader2, Play, Square, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

const TICK_RATES = [
  { label: "1s", ms: 1000 },
  { label: "5s", ms: 5000 },
  { label: "15s", ms: 15_000 },
] as const;
type TickRate = (typeof TICK_RATES)[number]["label"];

export function PredictionSimulator() {
  const [running, setRunning] = useState(false);
  const [rate, setRate] = useState<TickRate>("5s");
  const [betsPlaced, setBetsPlaced] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);

  const tickMs =
    TICK_RATES.find((t) => t.label === rate)?.ms ?? 5000;

  useEffect(() => {
    if (!running) {
      if (intervalRef.current) clearInterval(intervalRef.current);
      intervalRef.current = null;
      return;
    }
    async function tick() {
      // Guard against overlapping requests when the tick rate is
      // shorter than the typical request latency. Skip the tick if
      // a previous one is still in flight.
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        const res = await fetch("/api/sim/prediction-bet", {
          method: "POST",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            message?: string;
          };
          setLastError(body.message ?? body.error ?? `Status ${res.status}`);
          // 403 means we lost admin permission mid-session — stop.
          if (res.status === 403) setRunning(false);
          return;
        }
        setBetsPlaced((n) => n + 1);
        setLastError(null);
      } catch (err) {
        setLastError(
          err instanceof Error ? err.message : "Network error"
        );
      } finally {
        inFlightRef.current = false;
      }
    }
    // Fire one immediately so the user sees activity right away,
    // then keep ticking on the interval.
    void tick();
    intervalRef.current = setInterval(tick, tickMs);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      intervalRef.current = null;
    };
  }, [running, tickMs]);

  return (
    <div
      className="fixed bottom-4 right-4 z-[60] rounded-2xl border border-amber-500/40 bg-black/90 backdrop-blur-md shadow-2xl p-3 text-white"
      style={{
        boxShadow:
          "0 12px 32px rgba(0,0,0,0.55), 0 0 14px rgba(245, 158, 11, 0.25)",
      }}
    >
      <div className="flex items-center gap-2 mb-2">
        <Zap size={13} className="text-amber-400" />
        <span className="text-[11px] uppercase font-extrabold tracking-wider text-amber-300">
          Simulator
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setRunning((v) => !v)}
          className={cn(
            "h-8 px-3 rounded-lg text-[11px] font-extrabold uppercase tracking-wider transition inline-flex items-center gap-1.5",
            running
              ? "bg-red-500/25 border border-red-400 text-red-100 hover:bg-red-500/40"
              : "bg-amber-500/25 border border-amber-400 text-amber-100 hover:bg-amber-500/40"
          )}
        >
          {running ? (
            <>
              <Square size={11} />
              Stop
            </>
          ) : (
            <>
              <Play size={11} />
              Start
            </>
          )}
        </button>
        <div
          role="radiogroup"
          aria-label="Tick rate"
          className="inline-flex p-0.5 rounded-lg bg-ink-950 border border-ink-700"
        >
          {TICK_RATES.map((t) => {
            const selected = rate === t.label;
            return (
              <button
                key={t.label}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setRate(t.label)}
                className={cn(
                  "px-2 py-1 rounded text-[10px] font-extrabold uppercase tracking-wider transition",
                  selected
                    ? "bg-white text-black"
                    : "text-ink-300 hover:text-white"
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        {running && (
          <Loader2 size={12} className="animate-spin text-amber-300" />
        )}
      </div>
      <div className="mt-2 flex items-center justify-between text-[10px] tabular-nums">
        <span className="text-ink-400">
          {betsPlaced} bets placed
        </span>
        {lastError && (
          <span className="text-red-300 max-w-[160px] truncate" title={lastError}>
            {lastError}
          </span>
        )}
      </div>
    </div>
  );
}
