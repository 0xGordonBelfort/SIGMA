// Server-only assembly of the macro feed: the Fed's calendar, the latest
// policy-rate statement, ETF and tech share prices read on-chain from
// Chainlink (chainlink.ts), prediction-market odds on macro questions
// (polymarket.ts), the crypto Fear and Greed index (fearGreed.ts), and the
// (unconnected) geopolitical slot.
// Read-only public endpoints, cached in memory.
// It must never throw out of getMacroFeed, never invent a value a source did
// not return (a failed source is null plus a line in `errors`), never
// hardcode a rate, and never reach any host but federalreserve.gov and,
// through chainlink.ts, polymarket.ts and fearGreed.ts, the public hosts
// those modules name.
import "server-only";
import type { MacroEvent, MacroFeed } from "../core/analysisTypes";
import { readFearGreed } from "./fearGreed";
import { NOT_CONNECTED_NOTE, buildNote, readChainlinkQuotes, type ChainlinkRead } from "./chainlink";
import { STATIC_FOMC, mergeFomc, parseFedCalendar, parseTargetRange } from "./fomc";
import { readPredictionMarkets } from "./polymarket";

// The statement parsers are pure and live in fomc.ts; re-exported so this
// module's surface is unchanged.
export { parseMixedNumber, parseTargetRange } from "./fomc";

const FED_CALENDAR_URL = "https://www.federalreserve.gov/json/calendar.json";
const FED_RSS_URL = "https://www.federalreserve.gov/feeds/press_monetary.xml";
const FETCH_TIMEOUT_MS = 8_000;
const FED_TTL_MS = 6 * 3_600_000;
const INDICES_TTL_MS = 60_000;
/** A failed source is retried sooner than a good one is refreshed, but not
 *  on every request. */
const FAIL_TTL_MS = 5 * 60_000;
/** Prices are worth retrying sooner than the Fed's files. */
const INDICES_FAIL_TTL_MS = 30_000;
/** The Fed calendar and the rate line do not wait longer than this for the
 *  prices. A healthy read takes about a second; a hanging RPC can hold one
 *  for many, and the whole response used to hang with it. */
const INDICES_WAIT_MS = 6_000;
/** The same bound for the prediction-market odds. That reader caches itself
 *  (60 s, 30 s after a failure) and never rejects. */
const PREDICTIONS_WAIT_MS = 6_000;
/** The same bound for the Fear and Greed index. That reader caches itself
 *  (10 minutes, 1 minute after a failure) and never rejects. */
const FEAR_GREED_WAIT_MS = 6_000;
/** Events older than this are dropped from the feed; the Fed file goes back years. */
const RECENT_WINDOW_MS = 35 * 86_400_000;

const GEO_NOTE =
  "No feed connected. Geopolitical events have no structured public source; this would be a curated list.";

// A plain browser-style agent with no project or contact details in it.
const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; calendar-reader)" };

interface Slot<T> {
  at: number;
  ttl: number;
  /** The last GOOD value. Kept through a failed refresh. */
  value: T | null;
  /** When that good value was read, epoch ms. Optional: a slot made before
   *  a hot reload added the field has none. */
  goodAt?: number;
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
  load: () => Promise<T>,
  failTtl: number = FAIL_TTL_MS
): Promise<{ value: T | null; error: string | null; goodAt: number | null }> {
  const slot = (cache[key] ??= { at: 0, ttl: 0, value: null, error: null, inflight: null }) as Slot<T>;
  if (Date.now() - slot.at >= slot.ttl) {
    // Concurrent requests share one fetch.
    slot.inflight ??= load()
      .then((value) => {
        slot.value = value;
        slot.goodAt = Date.now();
        slot.error = null;
        slot.ttl = ttl;
      })
      .catch((err: unknown) => {
        slot.error = err instanceof Error ? err.message : "unknown error";
        slot.ttl = Math.min(ttl, failTtl);
      })
      .finally(() => {
        slot.at = Date.now();
        slot.inflight = null;
      });
    await slot.inflight;
  }
  // A slot filled before `goodAt` existed (kept across a hot reload) has a
  // good value and no stamp: its last attempt, when that one succeeded, is
  // the read it came from.
  const goodAt = slot.goodAt ?? (slot.value !== null && slot.error === null ? slot.at : null);
  return { value: slot.value, error: slot.error, goodAt };
}

/** The last good reading of a source that itself returns null on a failed
 *  read (the odds, the index). A refresh that fails inside `keepMs` of the
 *  last good one hands that one back marked stale, so one missed request
 *  does not blank a figure the reader was looking at; past `keepMs` it is
 *  dropped and the block says it has no data. Never a made-up value: only
 *  what the source itself last returned. */
const kept: Record<string, { at: number; value: unknown } | undefined> = ((
  globalThis as typeof globalThis & { __maxAiMacroKept?: Record<string, { at: number; value: unknown } | undefined> }
).__maxAiMacroKept ??= {});
/** Exported for feed.check.ts only. */
export function keepLast<T extends { stale?: boolean }>(key: string, fresh: T | null, keepMs: number, now: number): T | null {
  if (fresh !== null) {
    kept[key] = { at: now, value: fresh };
    return fresh;
  }
  const last = kept[key];
  if (!last || now - last.at > keepMs) return null;
  return { ...(last.value as T), stale: true };
}
/** Odds move by the minute: a kept list older than this is not shown. */
const PREDICTIONS_KEEP_MS = 15 * 60_000;
/** The index is published once a day, so a kept reading is good for longer. */
const FEAR_GREED_KEEP_MS = 6 * 3_600_000;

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

async function loadIndices(): Promise<ChainlinkRead> {
  // readChainlinkQuotes never throws; a read with no quotes is turned into
  // a throw here so the cache treats it as a failure (short retry).
  const read = await readChainlinkQuotes();
  if (read.quotes.length === 0) throw new Error(read.errors.join(" ") || "no feed returned a price");
  return read;
}

/** `p`, or null once `ms` has passed. `p` keeps running either way and its
 *  result lands in the cache for the next request. `p` must not reject. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    void p.then((v) => {
      clearTimeout(timer);
      resolve(v);
    });
  });
}

export async function getMacroFeed(): Promise<MacroFeed> {
  const errors: string[] = [];

  const [calendar, rate, indicesInTime, predictionsInTime, fearGreedInTime] = await Promise.all([
    cached("fed-calendar", FED_TTL_MS, loadFedCalendar),
    cached("fed-rate", FED_TTL_MS, loadRate),
    // A new cache key: a hot reload must not hand this code a value the
    // previous "indices" loader stored in another shape.
    within(cached("chainlink-quotes", INDICES_TTL_MS, loadIndices, INDICES_FAIL_TTL_MS), INDICES_WAIT_MS),
    within(readPredictionMarkets(), PREDICTIONS_WAIT_MS),
    within(readFearGreed(), FEAR_GREED_WAIT_MS),
  ]);
  // Slow is reported as what it is; no price is shown for it.
  const indices = indicesInTime ?? {
    value: null,
    error: `The read was still running after ${INDICES_WAIT_MS / 1000} seconds; the next refresh picks up its result.`,
  };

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
  // Unlike the Fed data, a stale price is not shown: a minute-old number
  // that reads as live is worse than none. `value` is the last GOOD read and
  // survives a failed refresh, so it is used only when there is no error.
  const read = indices.error === null ? indices.value : null;
  if (indices.error) errors.push(`On-chain price feeds could not be read. ${indices.error}`);
  // Feeds left out of an otherwise good read, each with its reason.
  else if (read) errors.push(...read.errors);

  // Prediction-market odds: the reason for a failed read goes in `errors`.
  // What is SHOWN for that read is decided below (keepLast): the last good
  // list, marked stale, for up to 15 minutes, then nothing. Never a made-up
  // list, and never a kept one without its stale mark.
  if (predictionsInTime === null) {
    errors.push(
      `Prediction-market odds were still being read after ${PREDICTIONS_WAIT_MS / 1000} seconds; the next refresh picks up the result.`
    );
  } else {
    if (predictionsInTime.feed === null) errors.push("Prediction-market odds are not connected right now.");
    errors.push(...predictionsInTime.errors);
  }

  // The Fear and Greed index: the reason for a failed read goes in `errors`.
  // As with the odds, the last good reading stands in below, marked stale,
  // for up to 6 hours (it is published once a day), then nothing. Never a
  // made-up number, and never a kept one without its stale mark.
  if (fearGreedInTime === null) {
    errors.push(
      `Fear and Greed was still being read after ${FEAR_GREED_WAIT_MS / 1000} seconds; the next refresh picks up the result.`
    );
  } else {
    if (fearGreedInTime.reading === null) errors.push("Fear and Greed is not connected right now.");
    errors.push(...fearGreedInTime.errors);
  }

  const asOf = Date.now();
  // A read that was merely slow (null here) is a failed attempt for this
  // response too: the kept copy, if any, is what is shown. A kept reading
  // still counts in the Confidence score for as long as it is shown — the
  // score and the block always read the same figure.
  const predictions = keepLast("predictions", predictionsInTime?.feed ?? null, PREDICTIONS_KEEP_MS, asOf);
  const fearGreed = keepLast("fear-greed", fearGreedInTime?.reading ?? null, FEAR_GREED_KEEP_MS, asOf);
  const events = mergeFomc(calendar.value ?? [], STATIC_FOMC).filter((e) => e.at >= asOf - RECENT_WINDOW_MS);

  return {
    asOf,
    events,
    indices: read ? read.quotes : null,
    // Rebuilt on every request, not taken from the cached read: its open /
    // closed clause is about now, and the read can be a minute old.
    indicesNote: read && read.asOf !== null ? buildNote(read.asOf, asOf) : NOT_CONNECTED_NOTE,
    rate: rate.value,
    geopolitical: { connected: false, note: GEO_NOTE, items: [] },
    errors,
    freshness: {
      calendar: { asOf: calendar.goodAt, stale: calendar.error !== null },
      rate: { asOf: rate.goodAt, stale: rate.error !== null },
      indices: { asOf: read?.asOf ?? null, stale: false },
    },
    predictions,
    fearGreed,
  };
}
