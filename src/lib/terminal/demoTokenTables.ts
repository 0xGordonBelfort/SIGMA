// demoTokenTables — demo stand-ins for a token detail page's
// Holders / Trades / Stats / Chart.
//
// WHY: the expanded trade view (TradeViewV2) reads three real endpoints —
// /api/launchpad/[mint]/holders, /trades and /chart. Every fixture mint 404s
// on the first two (no TokenLaunch row exists on this frozen database) and
// the third answers 200 with `points: []`. The result is a detail page that
// says "Reading holders from chain…", then nothing; "Volume —, — buys,
// — sells"; and an empty chart. The header above it, meanwhile, prints a
// $1.84B market cap — so the page contradicts itself.
//
// COHERENCE — everything here is DERIVED, never re-invented:
//   • The holder split is the SAME `topHolders` array the board card's
//     "TOP 10 HOLDERS · 71.9%" popover renders (getTerminalEntryByMint), so
//     the card and the page agree to the decimal.
//   • Trade counts, dev wallet and holder totals come from the same entry.
//   • The chart walks from the token's 24h-ago implied cap to its CURRENT
//     market cap and closes exactly on it, so the last candle equals the
//     header readout and the % move equals `change24h`.
//   • Where a token is not on the board (screener-only rows), everything is
//     seeded off the mint so it is at least stable across reloads.
//
// GATING: every export takes a REQUIRED `demo` — the viewer's switch, read
// once by the calling hook (useDemoMode()) — and returns null / [] / 0
// without it. The hooks that call them only do so AFTER the real request has
// failed or come back empty, so a live endpoint always wins and a switch-off
// page keeps its real (possibly empty) reads.

import {
  getTerminalEntryByMint,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";

/* ── seeding ───────────────────────────────────────────────────────── */

function hash(s: string, salt: number): number {
  let h = salt >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function unit(s: string, salt: number): number {
  return hash(s, salt) / 0xffffffff;
}
function range(s: string, salt: number, min: number, max: number): number {
  return min + unit(s, salt) * (max - min);
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function addr(seedStr: string): string {
  let out = "";
  for (let i = 0; i < 44; i++) out += BASE58[hash(seedStr, 31 + i * 7) % BASE58.length];
  return out;
}

function entryFor(mint: string): TerminalEntry | null {
  return getTerminalEntryByMint(mint);
}

/* ── holders ───────────────────────────────────────────────────────── */

export interface DemoHolderRow {
  rank: number;
  /** Full owner address. */
  owner: string;
  tokenAccount: string;
  /** Token units held. */
  amount: number;
  /** % of supply. */
  pct: number;
  isDev: boolean;
}

export interface DemoHolders {
  holders: DemoHolderRow[];
  top10Pct: number;
}

/**
 * 24 holders: the board card's own top-10 split verbatim, then a seeded
 * decaying tail so the table scrolls like a real holder list.
 * Null unless `demo`.
 */
export function demoTokenHolders(
  mint: string,
  demo: boolean
): DemoHolders | null {
  if (!demo || !mint) return null;
  const e = entryFor(mint);
  // 1e9 circulating supply — the launchpad's default mint size, and the
  // same basis demoLaunches uses to keep price × supply ≈ market cap.
  const supply = 1e9;

  const top =
    e?.topHolders?.length
      ? e.topHolders
      : Array.from({ length: 10 }, (_, i) => ({
          label: i === 0 ? "Dev" : `#${i + 1}`,
          pct: Number((22 * Math.pow(0.72, i)).toFixed(1)),
        }));
  const top10Pct =
    e?.top10Pct ?? Number(top.reduce((a, r) => a + r.pct, 0).toFixed(1));

  const rows: DemoHolderRow[] = top.map((h, i) => ({
    rank: i + 1,
    owner: i === 0 ? (e?.devWalletAddress ?? addr(`${mint}:dev`)) : addr(`${mint}:h${i}`),
    tokenAccount: addr(`${mint}:ata${i}`),
    amount: Math.round((supply * h.pct) / 100),
    pct: h.pct,
    isDev: i === 0,
  }));

  // Tail: 14 more wallets, each strictly smaller than the last so the
  // ordering the table assumes (descending) always holds.
  let pct = Math.max(0.08, top[top.length - 1]?.pct ?? 0.5);
  for (let i = 10; i < 24; i++) {
    pct = Math.max(0.01, pct * (0.62 + unit(mint, 400 + i) * 0.3));
    rows.push({
      rank: i + 1,
      owner: addr(`${mint}:h${i}`),
      tokenAccount: addr(`${mint}:ata${i}`),
      amount: Math.round((supply * pct) / 100),
      pct: Number(pct.toFixed(2)),
      isDev: false,
    });
  }
  return { holders: rows, top10Pct };
}

/* ── trades ────────────────────────────────────────────────────────── */

export interface DemoTradeRow {
  id: string;
  venue: "curve" | "amm";
  side: "buy" | "sell";
  wallet: string;
  sol: number;
  usd: number;
  tokens: number;
  priceUsd: number;
  txHash: string;
  at: string;
}

export interface DemoTrades {
  solUsd: number;
  trades: DemoTradeRow[];
  stats: {
    buys: number;
    sells: number;
    buyers: number;
    sellers: number;
    buySol: number;
    sellSol: number;
    volumeSol: number;
    buyUsd: number;
    sellUsd: number;
    volumeUsd: number;
  };
}

/** Minutes of history each window covers — drives how far back the tape runs. */
const WINDOW_MIN: Record<string, number> = {
  "5m": 5,
  "1h": 60,
  "6h": 360,
  "24h": 1_440,
  "7d": 10_080,
  "30d": 43_200,
  all: 43_200,
};

const SOL_USD = 152;

/**
 * A deterministic trade tape. Buy/sell mix leans the same way the token's
 * 24h change does (a token up 28% shows more buy pressure than sell), and
 * the window's volume is a proportional slice of the board's own 24h volume
 * — so the Stats card can never claim more volume than the header does.
 * Null unless `demo`.
 */
export function demoTokenTrades(
  mint: string,
  demo: boolean,
  window = "24h",
  limit = 50
): DemoTrades | null {
  if (!demo || !mint) return null;
  const e = entryFor(mint);
  const priceUsd = e?.launch.priceUsd ?? 0.01;
  const change = e?.launch.change24h ?? 0;
  const vol24 = e?.launch.volumeUsd24h ?? 250_000;
  const trades24 = Math.max(20, e?.trades ?? 400);
  const mins = WINDOW_MIN[window] ?? 1_440;
  // The window is a proportional slice of the board's own 24h figures, capped
  // at them — the Stats card can never claim MORE volume than the header
  // prints, which is the contradiction this whole module exists to avoid.
  const frac = Math.min(1, mins / 1_440);
  const windowVolUsd = Math.round(vol24 * frac);
  const windowTrades = Math.max(4, Math.round(trades24 * frac));

  // Buy share tracks momentum: +50% 24h → ~66% buys; −50% → ~34%.
  const buyShare = Math.max(0.28, Math.min(0.72, 0.5 + change / 300));

  // ── Window aggregates (the Stats card) ─────────────────────────────
  // Derived from the window totals above, NOT summed from the visible tape:
  // the tape is the most recent handful of tickets, the same way a real
  // trade feed shows the last N fills under a full-window summary.
  const buys = Math.round(windowTrades * buyShare);
  const sells = windowTrades - buys;
  const buyUsd = Math.round(windowVolUsd * buyShare);
  const sellUsd = windowVolUsd - buyUsd;
  // Unique wallets: heavy repeat trading, so wallets < fills.
  const buyers = Math.max(1, Math.round(buys * (0.22 + unit(mint, 611) * 0.3)));
  const sellers = Math.max(1, Math.round(sells * (0.22 + unit(mint, 613) * 0.3)));

  // ── The visible tape ───────────────────────────────────────────────
  // Ticket sizes centre on the window's average fill so the rows and the
  // summary describe the same market.
  const avgTicket = windowVolUsd / windowTrades;
  const n = Math.max(12, Math.min(limit, 50));
  const rows: DemoTradeRow[] = [];
  for (let i = 0; i < n; i++) {
    const side: "buy" | "sell" = unit(mint, 700 + i) < buyShare ? "buy" : "sell";
    // Log-ish spread around the average: many small tickets, a few whales.
    const usd = Math.max(
      1,
      Math.round(avgTicket * (0.15 + Math.pow(unit(mint, 800 + i), 2.2) * 6))
    );
    rows.push({
      id: `demo-trade-${mint}-${i}`,
      // Graduated tokens trade on the AMM; on-curve tokens on the curve.
      venue: e?.bucket === "graduated" ? "amm" : "curve",
      side,
      wallet: addr(`${mint}:t${i % 17}`),
      sol: Number((usd / SOL_USD).toFixed(4)),
      usd,
      tokens: priceUsd > 0 ? Math.round(usd / priceUsd) : 0,
      priceUsd,
      txHash: addr(`${mint}:tx${i}`),
      // The tape covers only the most recent slice of the window.
      at: new Date(
        Date.now() -
          Math.round(range(mint, 900 + i, 0.2, Math.max(2, mins * 0.15)) * 60_000)
      ).toISOString(),
    });
  }
  rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return {
    solUsd: SOL_USD,
    trades: rows,
    stats: {
      buys,
      sells,
      buyers,
      sellers,
      buySol: Number((buyUsd / SOL_USD).toFixed(3)),
      sellSol: Number((sellUsd / SOL_USD).toFixed(3)),
      volumeSol: Number((windowVolUsd / SOL_USD).toFixed(3)),
      buyUsd,
      sellUsd,
      volumeUsd: windowVolUsd,
    },
  };
}

/* ── chart ─────────────────────────────────────────────────────────── */

export interface DemoChartPoint {
  t: string;
  priceRaw: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number;
}

/** Buckets per range — matches the resolution the real endpoint returns. */
const RANGE_BUCKETS: Record<string, { n: number; minutes: number }> = {
  "24h": { n: 96, minutes: 15 },
  "5d": { n: 120, minutes: 60 },
  "30d": { n: 120, minutes: 6 * 60 },
  "90d": { n: 90, minutes: 24 * 60 },
  "1y": { n: 104, minutes: 7 * 24 * 60 },
};

/**
 * OHLCV that OPENS at the price implied by `change24h` and CLOSES exactly on
 * the token's current price — so the chart's own move equals the % printed
 * in the header, and the last candle equals the market cap beside it.
 * Empty unless `demo`.
 */
export function demoTokenChart(
  mint: string,
  demo: boolean,
  rangeKey = "24h"
): DemoChartPoint[] {
  if (!demo || !mint) return [];
  const e = entryFor(mint);
  if (!e) return [];
  const cfg = RANGE_BUCKETS[rangeKey] ?? RANGE_BUCKETS["24h"];
  const close = e.launch.priceUsd;
  if (!(close > 0)) return [];
  const chg = e.launch.change24h / 100;
  // Longer ranges start further from the close so the curve has somewhere to
  // travel; 24h uses the exact implied open.
  const stretch = rangeKey === "24h" ? 1 : rangeKey === "5d" ? 1.6 : 2.4;
  const open = Math.max(close * 0.05, close / (1 + chg * stretch || 1));
  const vol24 = e.launch.volumeUsd24h;

  const pts: DemoChartPoint[] = [];
  let prev = open;
  for (let i = 0; i < cfg.n; i++) {
    const p = i / (cfg.n - 1);
    // Smooth trend to the close + seeded noise; the final bucket is pinned.
    const trend = open + (close - open) * (0.5 - Math.cos(Math.PI * p) / 2);
    const noise = 1 + (unit(mint, 1_000 + i) - 0.5) * 0.06;
    const c = i === cfg.n - 1 ? close : Math.max(close * 0.02, trend * noise);
    const o = i === 0 ? open : prev;
    const h = Math.max(o, c) * (1 + unit(mint, 2_000 + i) * 0.018);
    const l = Math.min(o, c) * (1 - unit(mint, 3_000 + i) * 0.018);
    const v = Math.round((vol24 / cfg.n) * (0.4 + unit(mint, 4_000 + i) * 1.4));
    pts.push({
      t: new Date(
        Date.now() - (cfg.n - 1 - i) * cfg.minutes * 60_000
      ).toISOString(),
      // The real endpoint emits lamports-per-token × 1e12; the hook rescales
      // it to market cap via the launch's own price→cap ratio, so any stable
      // unit works as long as it's proportional to price.
      priceRaw: c,
      o,
      h,
      l,
      c,
      v,
      n: Math.max(1, Math.round(v / Math.max(1, vol24 / cfg.n / 8))),
    });
    prev = c;
  }
  return pts;
}

/** Trade count the chart's summary reports — the board's own figure.
 *  0 unless `demo`. */
export function demoTokenTradeCount(mint: string, demo: boolean): number {
  if (!demo) return 0;
  return entryFor(mint)?.trades ?? 0;
}
