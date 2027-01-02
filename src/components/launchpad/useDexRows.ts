"use client";

// useDexRows — the launchpad DEX screener's data source.
//
// REPLACES buildDexRows(), which returned 50 rows synthesized from ticker
// hashes ("every metric is seeded purely off the ticker hash"). This reads
// the real multi-chain board from /api/market-tokens.
//
// ── WHY A SHARED MODULE STORE AND NOT A HOOK PER CALLER ──
// buildDexRows() was synchronous and pure, so five call sites simply called
// it whenever they liked — DexScreener, DexBoostRail, LaunchpadPageLayout,
// PurchaseDexBoostsModal and TerminalBottomBar. Turning that into a fetch
// without a shared store would mean five independent requests for one
// answer, several of them mounting at once on the Terminal. So: one fetch,
// one poller, refcounted, exactly like the feed's workspace store.
//
// ── WHAT IS AND IS NOT REAL ON THESE ROWS ──
// Real, from the vendor: price, market cap, FDV, liquidity, 24h volume,
// 5m/1h/6h/24h change, 24h transaction count, pair age, chain, logo.
// NOT real, and deliberately not invented:
//   holders  — DexScreener does not report it. NULL, renders an em dash.
//   features — the fee Split / Big Red / Marketing / Agent are SIGMA launch
//              contracts. They are REAL only for a token Sigma launched, so
//              the rows are JOINED to TokenLaunch by mint (below); an external
//              pair has none — flags false, `contract` and `split` null —
//              never seeded.
//   diamonds/hearts — Sigma engagement counters. Zero is the TRUTH for a
//              token nobody has hearted on Sigma; it is not a stand-in.
//
// ── THE SIGMA JOIN ──
// /api/market-tokens is "NEVER TokenLaunch" by design, so a Sigma launch that
// trades on an aggregator-indexed pool arrives here as an anonymous external
// pair. The contract badges have to come from the launch row, so this store
// makes ONE more cheap read — /api/launchpad/live, the same serializeForCard
// payload the Terminal already fetches, up to 100 rows — and joins by mint.
// A failed join read is not a failed board: the market rows still render,
// with every Sigma perk absent rather than guessed, and the next poll retries.

import { useMemo, useSyncExternalStore } from "react";
import type { DexRow, DexChain } from "./dexScreenerData";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  buildDexRows,
  marketTokenToDexRow,
  type MarketTokenApiRow,
  type SigmaLaunchFacts,
} from "./dexScreenerData";

export type DexRowsSnapshot = {
  rows: DexRow[];
  loading: boolean;
  /** The last fetch failed. `rows` may still hold the previous good page. */
  failed: boolean;
  /** A response has landed at least once — separates "empty" from "not asked". */
  loaded: boolean;
  /** Live rows exist but the sync sweep has gone quiet. */
  stale: boolean;
};

const POLL_MS = 30_000;

const START: DexRowsSnapshot = {
  rows: [],
  loading: true,
  failed: false,
  loaded: false,
  stale: false,
};
let snapshot = START;

const subscribers = new Set<() => void>();
let timer: number | null = null;
let inFlight = false;

function emit(next: Partial<DexRowsSnapshot>) {
  snapshot = { ...snapshot, ...next };
  subscribers.forEach((fn) => fn());
}

/** The Sigma launches keyed for the join. Solana mints are case-sensitive
 *  base58; EVM addresses are not, and the aggregator may checksum them, so
 *  the EVM side is keyed lowercase and looked up the same way. */
function keyFor(chain: string, address: string): string {
  return chain === "solana" ? address : address.toLowerCase();
}

async function loadSigmaFacts(): Promise<Map<string, SigmaLaunchFacts>> {
  const map = new Map<string, SigmaLaunchFacts>();
  try {
    const res = await fetch("/api/launchpad/live", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { launches?: SigmaLaunchFacts[] };
    for (const l of data.launches ?? []) {
      if (!l?.mint) continue;
      map.set(keyFor(l.chain ?? "solana", l.mint), l);
    }
  } catch (err) {
    // Honest degradation: the board renders, the Sigma perks do not. Logged
    // so a dead launch feed is visible in the console, not silent.
    console.error("[dex screener] launch join read failed:", err);
  }
  return map;
}

async function load() {
  if (inFlight) return;
  inFlight = true;
  emit({ loading: true });
  try {
    // No `limit` — the screener shows the whole board. Passing one here
    // would reintroduce the cap the API just stopped imposing, and the
    // truncation would be invisible: the table would simply end.
    const [res, sigma] = await Promise.all([
      fetch("/api/market-tokens", { cache: "no-store" }),
      loadSigmaFacts(),
    ]);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      tokens?: MarketTokenApiRow[];
      stale?: boolean;
      error?: string;
    };
    if (data.error) throw new Error(data.error);
    const rows = (data.tokens ?? []).map((t) =>
      marketTokenToDexRow(t, sigma.get(keyFor(t.chain, t.tokenAddress)) ?? null)
    );
    emit({
      rows,
      loading: false,
      failed: false,
      loaded: true,
      stale: !!data.stale,
    });
  } catch (err) {
    console.error("[dex screener] market load failed:", err);
    // A failed POLL must never blank a populated screener.
    emit({ loading: false, failed: true, loaded: true });
  } finally {
    inFlight = false;
  }
}

function onVisible() {
  if (!document.hidden) void load();
}

function start() {
  if (timer !== null) return;
  void load();
  timer = window.setInterval(() => {
    if (document.hidden) return;
    void load();
  }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
}

function stop() {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
  document.removeEventListener("visibilitychange", onVisible);
}

/** The first reader starts the reads, and the last one to go ends them. */
function subscribe(then: () => void): () => void {
  subscribers.add(then);
  start();
  return () => {
    subscribers.delete(then);
    if (subscribers.size === 0) stop();
  };
}

/** The fixture universe, built once — deterministic. */
let demoRowsCache: DexRow[] | null = null;
function demoRows(): DexRow[] {
  if (!demoRowsCache) demoRowsCache = buildDexRows(true);
  return demoRowsCache;
}

/** Real rows ALWAYS (founder 2026-10-24: "Real market data from Solana and
 *  the other chains should always load regardless of the demo switch"). With
 *  the viewer's demo switch ON the fixture tokens are layered ALONGSIDE them
 *  — never instead of them; a fixture whose mint a real row already carries
 *  is dropped. OFF, the rows are purely real, and an empty board is an
 *  honest empty state. `realCount` / `demoCount` say which is which. */
export function useDexRows(): DexRowsSnapshot & {
  reload: () => void;
  realCount: number;
  demoCount: number;
} {
  // The rows can be here before a part of the page is taken over from the server, which drew it
  // without any: that part starts without them too, or React throws the server's drawing away.
  const state = useSyncExternalStore(subscribe, () => snapshot, () => START);
  const demo = useDemoMode();
  const rows = useMemo(() => {
    if (!demo) return state.rows;
    const real = new Set(state.rows.map((r) => r.launch.mint));
    return [...state.rows, ...demoRows().filter((r) => !real.has(r.launch.mint))];
  }, [demo, state.rows]);
  return {
    ...state,
    rows,
    realCount: state.rows.length,
    demoCount: rows.length - state.rows.length,
    reload: () => void load(),
  };
}
