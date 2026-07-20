"use client";

// LiveTokensModule — dock module: the most active fair-launch tokens as
// the EXACT Quick Trade cue-card rows (round 32, item 11): the REAL
// TerminalTokenRow — the Terminal board's dense horizontal banner bubble
// (bonding-ring art + contract chip + name/$TICKER + ◆♥⋮ + creator/age/24h
// + MC/VOL/HOLDERS + T10/gauge/socials + Fast Buy, every hover state) —
// REUSED, not cloned, stacked vertically 5–6 rows. The row is w-full
// fluid and the Terminal board runs it in ~310–420px columns, so the
// dock's wider ~470px inner column needs NO size adaptation — only this
// stacked container. The row owns its own ♥→diamond bus wiring and the
// standardized ⋮ menu, so r30's DeckHeartContext bridge + menu clone are
// gone with the drawer bubbles. Row clicks land on the Terminal's ?v2=
// TradeView (the Quick Trade destination); Fast Buy keeps the board's
// pre-deploy console stub on this surface.
//
// Data (UNCHANGED): /api/launchpad/live?kind=fair (volume-desc,
// createdAt-desc — same ordering /dex renders). Polled on a 45s interval
// through a module-level shared cache (the useSolUsd pattern): N mounted
// consumers produce at most ONE fetch per window, and one interval runs
// while ANY consumer is mounted.

import { useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import { DEMO_MODE } from "@/lib/demoMode";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import { TerminalTokenRow } from "@/components/launchpad/TerminalTokenRow";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import { DockDensityContext } from "./DockCueBands";

const REFRESH_MS = 45_000;
// Round 32 (item 11): 5–6 quick-trade rows stacked vertically.
const MAX_CARDS = 6;
// Board default quick-buy amount (SOL) — mirrors TerminalBoard's toolbar
// initial value; the dock has no per-column toolbar.
const QUICK_BUY_SOL = 1;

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

export function LiveTokensModule() {
  const { launches, failed, retry } = useLiveLaunches();
  const router = useRouter();
  const { moduleCount } = useContext(DockDensityContext);

  // Row data — FakeSigmaLaunch shape (serializeForCard rows satisfy it;
  // the demo path uses the fixture set directly), adapted to the board's
  // TerminalEntry through the SAME terminalEntryFromLaunch the rails use.
  // Graduated rows keep their bucket so the lifecycle fee/gauge read right.
  const entries = useMemo<TerminalEntry[] | null>(() => {
    if (launches === null) return null;
    // Same demo-fallback guard as before: fixtures only when the API
    // resolved empty under DEMO_MODE.
    const rows: FakeSigmaLaunch[] =
      launches.length === 0
        ? DEMO_MODE
          ? liveFairLaunches()
          : []
        : (launches as unknown as FakeSigmaLaunch[]);
    return rows
      .slice(0, MAX_CARDS)
      .map((l) =>
        terminalEntryFromLaunch(
          l,
          (l as { status?: string }).status === "GRADUATED"
            ? "graduated"
            : "mid"
        )
      );
  }, [launches]);

  if (entries === null && failed) {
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

  if (entries === null) {
    return (
      <div className="flex flex-col gap-2 p-3 animate-pulse" aria-hidden>
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-2xl border border-white/[0.07] bg-ink-800 p-2"
          >
            <div className="h-16 w-16 shrink-0 rounded-xl bg-ink-700" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3 w-28 rounded-full bg-ink-700" />
              <div className="h-2.5 w-40 rounded-full bg-ink-700/70" />
            </div>
            <div className="h-8 w-20 shrink-0 rounded-lg bg-ink-700" />
          </div>
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-[11px] text-ink-400">
        Nothing live right now.
      </p>
    );
  }

  return (
    // Round 32 (item 9): with ≥2 modules docked the stack caps its height
    // and scrolls INTERNALLY (the dock column itself never grows); a lone
    // module has the vertical room for all 5–6 rows uncapped.
    <div
      className={
        "flex flex-col gap-2 p-3 " +
        (moduleCount >= 2 ? "max-h-[320px] overflow-y-auto overscroll-contain" : "")
      }
      data-testid="dock-live-tokens-rows"
    >
      {entries.map((entry) => (
        <TerminalTokenRow
          key={entry.launch.mint}
          entry={entry}
          quickBuySol={QUICK_BUY_SOL}
          // Round 35 (item 2): dock density — one age per row (the creator
          // line's green age stays; the right-edge CueAgeStamp goes) and a
          // compact Fast Buy pill sized for the 456px rows.
          dense
          // Rows land on the Terminal's ?v2= TradeView — the same
          // destination Quick Trade board rows use (was the community
          // page in the r30 bubble treatment).
          onOpen={(e) =>
            router.push(`/launchpad?tab=dex&v2=${e.launch.mint}`, {
              scroll: false,
            })
          }
          // Pre-deploy console stub — the same behavior the Terminal
          // preview's Fast Buy uses for mock/unwired entries.
          onFastBuy={(e) => {
            // eslint-disable-next-line no-console
            console.info("[Dock] Fast buy:", e.launch.ticker);
          }}
        />
      ))}
    </div>
  );
}
