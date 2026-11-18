// Hyperliquid public market data (the `info` endpoint). READ-ONLY: no wallet,
// no key, no signature. Nothing in this file can place or cancel an order.
import type { Bar } from "@/features/max-ai/types";
import { HL_ENDPOINTS } from "../config";

export const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
export type Interval = (typeof INTERVALS)[number];

export const INTERVAL_MS: Record<Interval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};

export interface PerpMarket {
  coin: string;
  szDecimals: number;
  maxLeverage: number;
  markPx: number;
  oraclePx: number;
  change24h: number | null;
  /** 24h notional volume, USD. */
  volume24h: number;
  /** Hourly funding rate as a fraction (0.0000125 = 0.00125%/h). */
  funding: number;
  /** Open interest in USD (contracts × mark). */
  openInterest: number;
}

export interface BookLevel {
  px: number;
  sz: number;
}
export interface Book {
  coin: string;
  bids: BookLevel[];
  asks: BookLevel[];
}

async function info<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${HL_ENDPOINTS.http}/info`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`HL_INFO_${res.status}`);
  return (await res.json()) as T;
}

interface RawMeta {
  universe: { name: string; szDecimals: number; maxLeverage: number; isDelisted?: boolean }[];
}
interface RawCtx {
  funding: string;
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  oraclePx: string;
  markPx: string;
}

export async function fetchMarkets(signal?: AbortSignal): Promise<PerpMarket[]> {
  const [meta, ctxs] = await info<[RawMeta, RawCtx[]]>({ type: "metaAndAssetCtxs" }, signal);
  const out: PerpMarket[] = [];
  meta.universe.forEach((u, i) => {
    const c = ctxs[i];
    if (!c || u.isDelisted) return;
    const mark = Number(c.markPx);
    const prev = Number(c.prevDayPx);
    if (!Number.isFinite(mark) || mark <= 0) return;
    out.push({
      coin: u.name,
      szDecimals: u.szDecimals,
      maxLeverage: u.maxLeverage,
      markPx: mark,
      oraclePx: Number(c.oraclePx),
      change24h: prev > 0 ? ((mark - prev) / prev) * 100 : null,
      volume24h: Number(c.dayNtlVlm) || 0,
      funding: Number(c.funding) || 0,
      openInterest: (Number(c.openInterest) || 0) * mark,
    });
  });
  return out.sort((a, b) => b.volume24h - a.volume24h);
}

export interface RawCandle {
  t: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
}

export const candleToBar = (c: RawCandle): Bar => ({
  time: Math.floor(c.t / 1000),
  open: Number(c.o),
  high: Number(c.h),
  low: Number(c.l),
  close: Number(c.c),
  volume: Number(c.v),
});

export async function fetchCandles(
  coin: string,
  interval: Interval,
  count = 240,
  signal?: AbortSignal
): Promise<Bar[]> {
  const endTime = Date.now();
  const startTime = endTime - count * INTERVAL_MS[interval];
  const raw = await info<RawCandle[]>(
    { type: "candleSnapshot", req: { coin, interval, startTime, endTime } },
    signal
  );
  return raw.map(candleToBar).filter((b) => Number.isFinite(b.close));
}

export interface RawBook {
  coin: string;
  levels: [{ px: string; sz: string }[], { px: string; sz: string }[]];
}

export const parseBook = (raw: RawBook): Book => ({
  coin: raw.coin,
  bids: raw.levels[0].map((l) => ({ px: Number(l.px), sz: Number(l.sz) })),
  asks: raw.levels[1].map((l) => ({ px: Number(l.px), sz: Number(l.sz) })),
});

export async function fetchBook(coin: string, signal?: AbortSignal): Promise<Book> {
  return parseBook(await info<RawBook>({ type: "l2Book", coin }, signal));
}
