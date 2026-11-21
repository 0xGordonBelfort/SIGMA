// Server-only assembly of the macro feed: the Fed's calendar, the latest
// policy-rate statement, optional index moves, and the (unconnected)
// geopolitical slot. Read-only public endpoints, cached in memory.
// It must never throw out of getMacroFeed, never invent a value a source did
// not return (a failed source is null plus a line in `errors`), never
// hardcode a rate, and never call anything but Hyperliquid's read-only /info.
import "server-only";
import type { IndexQuote, MacroEvent, MacroFeed } from "../core/analysisTypes";
import { STATIC_FOMC, mergeFomc, parseFedCalendar, parseTargetRange } from "./fomc";

// The statement parsers are pure and live in fomc.ts; re-exported so this
// module's surface is unchanged.
export { parseMixedNumber, parseTargetRange } from "./fomc";

const FED_CALENDAR_URL = "https://www.federalreserve.gov/json/calendar.json";
const FED_RSS_URL = "https://www.federalreserve.gov/feeds/press_monetary.xml";
// THE ONE PERMITTED MAINNET URL IN THE WHOLE BUILD. Everything else in Max AI
// is Hyperliquid testnet. This is the public, read-only /info endpoint, used
// only for index market data, only in this file, and only when the env
// switch below is set — reading mainnet at all is a founder decision that
// has not been made, so the switch is off by default. Never /exchange.
const HL_MAINNET_INFO_URL = "https://api.hyperliquid.xyz/info";
const INDICES_SWITCH = "hyperliquid-mainnet-readonly";

const FETCH_TIMEOUT_MS = 8_000;
const FED_TTL_MS = 6 * 3_600_000;
const INDICES_TTL_MS = 60_000;
/** A failed source is retried sooner than a good one is refreshed, but not
 *  on every request. */
const FAIL_TTL_MS = 5 * 60_000;
/** Events older than this are dropped from the feed; the Fed file goes back years. */
const RECENT_WINDOW_MS = 35 * 86_400_000;

const INDICES_OFF_NOTE =
  "Not connected. Real index levels are only on Hyperliquid mainnet (read-only market data); this is switched off until approved.";
const INDICES_ON_NOTE =
  "Index perps on Hyperliquid mainnet, read-only. Perp prices, not the cash index.";
const INDICES_FAILED_NOTE =
  "Not connected. The index read from Hyperliquid mainnet did not return data this time.";
const GEO_NOTE =
  "No feed connected. Geopolitical events have no structured public source; this would be a curated list.";

// A plain browser-style agent with no project or contact details in it.
const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; calendar-reader)" };

interface Slot<T> {
  at: number;
  ttl: number;
  /** The last GOOD value. Kept through a failed refresh. */
  value: T | null;
  error: string | null;
  inflight: Promise<void> | null;
}
type Cache = Record<string, Slot<unknown>>;

// On globalThis so a dev hot-reload of this module keeps the cache instead of
// refetching the Fed's 550 KB file on every save.
const g = globalThis as typeof globalThis & { __maxAiMacroCache?: Cache };
const cache: Cache = (g.__maxAiMacroCache ??= {});

async function cached<T>(
  key: string,
  ttl: number,
  load: () => Promise<T>
): Promise<{ value: T | null; error: string | null }> {
  const slot = (cache[key] ??= { at: 0, ttl: 0, value: null, error: null, inflight: null }) as Slot<T>;
  if (Date.now() - slot.at >= slot.ttl) {
    // Concurrent requests share one fetch.
    slot.inflight ??= load()
      .then((value) => {
        slot.value = value;
        slot.error = null;
        slot.ttl = ttl;
      })
      .catch((err: unknown) => {
        slot.error = err instanceof Error ? err.message : "unknown error";
        slot.ttl = Math.min(ttl, FAIL_TTL_MS);
      })
      .finally(() => {
        slot.at = Date.now();
        slot.inflight = null;
      });
    await slot.inflight;
  }
  return { value: slot.value, error: slot.error };
}

async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: { ...HEADERS, ...(init?.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function loadFedCalendar(): Promise<MacroEvent[]> {
  // The file starts with a UTF-8 byte-order mark, which JSON.parse rejects.
  const text = (await fetchText(FED_CALENDAR_URL)).replace(/^﻿/, "");
  const events = parseFedCalendar(JSON.parse(text));
  if (events.length === 0) throw new Error("no FOMC entries in the file");
  return events;
}

async function loadRate(): Promise<NonNullable<MacroFeed["rate"]>> {
  const xml = await fetchText(FED_RSS_URL);
  // Items are newest first; take the first whose title is an FOMC statement.
  let link: string | null = null;
  let pubDate: number | null = null;
  for (const item of xml.split(/<item>/i).slice(1)) {
    const field = (tag: string) => {
      const m = new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${tag}>`, "i").exec(item);
      return m ? m[1].trim() : null;
    };
    if (!/FOMC statement/i.test(field("title") ?? "")) continue;
    link = field("link");
    pubDate = Date.parse(field("pubDate") ?? "");
    break;
  }
  if (!link || pubDate === null || Number.isNaN(pubDate)) throw new Error("no FOMC statement in the RSS feed");
  // Only ever follow a link back to the Fed's own site.
  if (!/^https:\/\/www\.federalreserve\.gov\//.test(link)) throw new Error("statement link is not on federalreserve.gov");

  const range = parseTargetRange(await fetchText(link));
  if (!range) throw new Error("target range not found in the statement text");
  return {
    label: `Federal funds target range ${range.lo.toFixed(2)}% to ${range.hi.toFixed(2)}%`,
    asOf: new Date(pubDate).toISOString(),
  };
}

const INDEX_SYMBOLS: { symbol: string; label: string }[] = [
  { symbol: "xyz:SP500", label: "S&P 500" },
  { symbol: "xyz:XYZ100", label: "Nasdaq-100" },
];
/** Large tech names in preference order; the first four that are live are shown. */
const TECH_SYMBOLS: { symbol: string; label: string }[] = [
  { symbol: "xyz:NVDA", label: "Nvidia" },
  { symbol: "xyz:AAPL", label: "Apple" },
  { symbol: "xyz:MSFT", label: "Microsoft" },
  { symbol: "xyz:GOOGL", label: "Alphabet" },
  { symbol: "xyz:AMZN", label: "Amazon" },
  { symbol: "xyz:META", label: "Meta" },
];
const MAX_TECH = 4;

async function loadIndices(): Promise<IndexQuote[]> {
  // "xyz" is the only mainnet builder dex with live S&P / Nasdaq perps. The
  // testnet dex of the same name is NOT used: its prices are not index levels.
  const text = await fetchText(HL_MAINNET_INFO_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "metaAndAssetCtxs", dex: "xyz" }),
  });
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data) || data.length < 2) throw new Error("unexpected response shape");
  const universe = (data[0] as { universe?: unknown } | null)?.universe;
  const ctxs: unknown = data[1];
  if (!Array.isArray(universe) || !Array.isArray(ctxs)) throw new Error("unexpected response shape");

  // ctxs is index-aligned with meta.universe; every number is a string.
  const quote = (symbol: string, label: string): IndexQuote | null => {
    const i = universe.findIndex((u) => (u as { name?: unknown } | null)?.name === symbol);
    if (i < 0 || (universe[i] as { isDelisted?: unknown }).isDelisted === true) return null;
    const ctx = ctxs[i] as { markPx?: unknown; prevDayPx?: unknown } | null;
    const price = Number(ctx?.markPx);
    const prev = Number(ctx?.prevDayPx);
    if (!Number.isFinite(price) || !Number.isFinite(prev) || price <= 0 || prev <= 0) return null;
    return { symbol, label, price, changePct: ((price - prev) / prev) * 100 };
  };

  const out: IndexQuote[] = [];
  for (const s of INDEX_SYMBOLS) {
    const q = quote(s.symbol, s.label);
    if (q) out.push(q);
  }
  let tech = 0;
  for (const s of TECH_SYMBOLS) {
    if (tech >= MAX_TECH) break;
    const q = quote(s.symbol, s.label);
    if (q) {
      out.push(q);
      tech += 1;
    }
  }
  if (out.length === 0) throw new Error("none of the index markets are listed");
  return out;
}

export async function getMacroFeed(): Promise<MacroFeed> {
  const errors: string[] = [];
  const indicesOn = process.env.MAX_AI_MACRO_INDICES === INDICES_SWITCH;

  const [calendar, rate, indices] = await Promise.all([
    cached("fed-calendar", FED_TTL_MS, loadFedCalendar),
    cached("fed-rate", FED_TTL_MS, loadRate),
    indicesOn ? cached("indices", INDICES_TTL_MS, loadIndices) : null,
  ]);

  if (calendar.error) {
    errors.push(
      calendar.value
        ? `Fed calendar refresh failed (${calendar.error}); showing the last copy read.`
        : `Fed calendar could not be read (${calendar.error}); showing the dates verified on 2026-11-20.`
    );
  }
  if (rate.error) {
    errors.push(
      rate.value
        ? `Fed rate statement refresh failed (${rate.error}); showing the last one read.`
        : `Fed rate statement could not be read (${rate.error}).`
    );
  }
  // Unlike the Fed data, a stale index price is not shown: a minute-old
  // number that reads as live is worse than none.
  const indicesOk = indices !== null && indices.error === null && indices.value !== null;
  if (indices?.error) errors.push(`Index read from Hyperliquid mainnet failed (${indices.error}).`);

  const asOf = Date.now();
  const events = mergeFomc(calendar.value ?? [], STATIC_FOMC).filter((e) => e.at >= asOf - RECENT_WINDOW_MS);

  return {
    asOf,
    events,
    indices: indicesOk ? indices.value : null,
    indicesNote: !indicesOn ? INDICES_OFF_NOTE : indicesOk ? INDICES_ON_NOTE : INDICES_FAILED_NOTE,
    rate: rate.value,
    geopolitical: { connected: false, note: GEO_NOTE, items: [] },
    errors,
  };
}
