// Walks an ordered list of liquidation sources and answers with the first one
// that has a figure, separately for the long/short TOTALS and for the HEAT
// MAP, with each one's source, age and stale flag. When no source answers the
// reply names Sigma's own estimate (built in the browser) and carries no
// number at all.
//
// It runs on the server so an upstream's rate limit and CORS never depend on
// a visitor: every visitor shares one cached answer per source and selection.
//
// It must never: invent or scale a figure (a source that cannot serve a range
// is skipped); present a kept value as current (it is marked stale, with the
// time it was read); pass on a source's raw payload or message; or throw.
// It reads no configuration and names no source — registry.ts does that.
import type { LiqExtras, LiqFreshness, LiqSource, LiqTotals } from "../core/analysisTypes";
import {
  SIGMA_ESTIMATE,
  type LiquidationSource,
  type LiquidationsResponse,
  type SourceHeatmap,
  type SourceQuery,
  type SourceResult,
  type SourceTotals,
} from "./source";

/** One upstream call per source + selection in this long, however many
 *  visitors ask. Applies to failures too, so a down source is not hammered. */
export const CHAIN_FRESH_MS = 30_000;
/** A good value may stand in, marked stale, for this long after the source
 *  starts failing. Past it the figure is too old to show beside a live price
 *  and the chain moves on. */
export const CHAIN_STALE_WINDOW_MS = 15 * 60_000;
export const CHAIN_DEFAULT_TIMEOUT_MS = 5_000;
const MAX_ENTRIES = 300;
/** Above any real market's liquidations in one window; a larger figure is a
 *  unit error (cents, or coin units times something), not data. */
const ABSURD = 1e13;
/** A source's clock may run a little ahead of ours. */
const FUTURE_SLACK_MS = 5 * 60_000;
/** How old a figure a source STAMPED ITSELF may be when it arrives, unless
 *  the source sets its own `maxSourceAgeMs`. A source can answer promptly
 *  with a figure it last worked out days ago; without this bound that reply
 *  would be shown as current. Past it the reply counts as a failed attempt
 *  (the kept copy, if still inside its window, is shown stale; otherwise the
 *  chain moves on). The same span as the stale window: one rule for "too old
 *  to show beside a live price". */
export const CHAIN_MAX_SOURCE_AGE_MS = CHAIN_STALE_WINDOW_MS;

export const ESTIMATE_SOURCE_LABEL = "Sigma estimate · test-network data";

interface Entry {
  /** When the last attempt settled. */
  at: number;
  last: SourceResult<unknown> | null;
  inflight: Promise<SourceResult<unknown>> | null;
  /** The last good value and when it was fetched — the stale-while-error copy. */
  good: { value: unknown; at: number } | null;
}
// On globalThis so a dev hot-reload keeps the cache instead of re-asking a
// metered upstream on every save (the pattern coinglass.ts uses).
const g = globalThis as typeof globalThis & { __maxAiLiqChainCache?: Map<string, Entry> };
const store: Map<string, Entry> = (g.__maxAiLiqChainCache ??= new Map());

/** For the self-check only. */
export function resetChainCacheForCheck(): void {
  store.clear();
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** `from` + `maxAgeMs`: only a time the SOURCE stamped can be old on
 *  arrival; a read time is the moment of the call. */
function validTime(asOf: unknown, now: number, from?: "source" | "fetch", maxAgeMs = CHAIN_MAX_SOURCE_AGE_MS): asOf is number {
  if (!finite(asOf) || asOf <= 0 || asOf > now + FUTURE_SLACK_MS) return false;
  return from !== "source" || now - asOf <= maxAgeMs;
}

/** A source is trusted to map its own payload, not to be right: a NaN, a
 *  negative, an absurd size, a timestamp from the future or a source's own
 *  stamp older than `maxSourceAgeMs` is refused here, once, for every source. */
export function validateTotals(v: SourceTotals, now: number, maxSourceAgeMs = CHAIN_MAX_SOURCE_AGE_MS): boolean {
  return (
    finite(v.longUsd) &&
    finite(v.shortUsd) &&
    v.longUsd >= 0 &&
    v.shortUsd >= 0 &&
    v.longUsd < ABSURD &&
    v.shortUsd < ABSURD &&
    (v.venues === null || (Number.isInteger(v.venues) && v.venues > 0 && v.venues < 1000)) &&
    validTime(v.asOf, now, v.asOfFrom, maxSourceAgeMs)
  );
}

/** Figures beside a map: at least one, each in its documented form. */
export function validExtras(v: LiqExtras): boolean {
  const ratio = v.accountRatio;
  const ratioOk =
    ratio === null ||
    (finite(ratio.long) && finite(ratio.short) && ratio.long >= 0 && ratio.short >= 0 && typeof ratio.what === "string" && ratio.what !== "");
  const oiOk =
    v.openInterestUsd === null ||
    (finite(v.openInterestUsd) && v.openInterestUsd > 0 && v.openInterestUsd < ABSURD && typeof v.openInterestWhat === "string");
  return ratioOk && oiOk && (ratio !== null || v.openInterestUsd !== null);
}

function withTimeout<T>(
  label: string,
  ms: number,
  call: (signal: AbortSignal) => Promise<SourceResult<T>>
): Promise<SourceResult<T>> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<SourceResult<T>>((resolve) => {
    timer = setTimeout(() => {
      ctl.abort();
      resolve({ kind: "failed", error: `${label} did not answer in time` });
    }, ms);
  });
  const work = (async () => {
    try {
      return await call(ctl.signal);
    } catch {
      // Whatever was thrown may quote the upstream; none of it is passed on.
      return { kind: "failed", error: `${label} did not answer` } as const;
    }
  })();
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

type Asked<T> =
  | { kind: "ok"; value: T; stale: boolean; fetchedAt: number; error?: string }
  | { kind: "miss"; error: string };

async function ask<T>(
  key: string,
  label: string,
  timeoutMs: number,
  now: () => number,
  call: (signal: AbortSignal) => Promise<SourceResult<T>>,
  valid: (v: T, at: number) => boolean
): Promise<Asked<T>> {
  let entry = store.get(key);
  if (!entry) {
    entry = { at: 0, last: null, inflight: null, good: null };
    store.set(key, entry);
    // Bounded: coins × exchanges × ranges × sources is open-ended. The oldest
    // settled entries go first.
    if (store.size > MAX_ENTRIES) {
      for (const [k, e] of store) {
        if (store.size <= MAX_ENTRIES) break;
        if (e.inflight === null && e !== entry) store.delete(k);
      }
    }
  }
  const e = entry;
  let result: SourceResult<T>;
  if (e.inflight) {
    // Concurrent visitors share the one request in flight.
    result = (await e.inflight) as SourceResult<T>;
  } else if (e.last !== null && now() - e.at < CHAIN_FRESH_MS) {
    result = e.last as SourceResult<T>;
  } else {
    const run = withTimeout(label, timeoutMs, call).then((r): SourceResult<T> => {
      const at = now();
      const checked: SourceResult<T> =
        r.kind === "ok" && !valid(r.value, at) ? { kind: "failed", error: `${label} sent a reply Sigma could not read` } : r;
      e.last = checked;
      e.at = at;
      e.inflight = null;
      if (checked.kind === "ok") e.good = { value: checked.value, at };
      return checked;
    });
    e.inflight = run;
    result = await run;
  }
  if (result.kind === "ok") return { kind: "ok", value: result.value, stale: false, fetchedAt: e.good?.at ?? e.at };
  if (result.kind === "failed" && e.good !== null && now() - e.good.at <= CHAIN_STALE_WINDOW_MS) {
    return { kind: "ok", value: e.good.value as T, stale: true, fetchedAt: e.good.at, error: result.error };
  }
  return { kind: "miss", error: result.kind === "failed" ? result.error : result.reason };
}

const keyOf = (source: LiquidationSource, what: string, q: SourceQuery) =>
  `${source.id}|${what}|${q.coin}|${q.exchange}|${q.range}`;

/** The selection as one source sees it: a source that cannot split by
 *  exchange is always asked for everything, under one cache key. */
const scoped = (source: LiquidationSource, q: SourceQuery): SourceQuery =>
  source.perExchange ? q : { ...q, exchange: "all" };

export interface ResolveOptions {
  /** For the self-check: a clock that can be moved. */
  now?: () => number;
  /** The reason given when the list is empty. */
  noSourceReason?: string;
}

/** Never throws. `sources` is in order of preference. */
export async function resolveLiquidations(
  q: SourceQuery,
  sources: readonly LiquidationSource[],
  opts: ResolveOptions = {}
): Promise<LiquidationsResponse> {
  const now = opts.now ?? Date.now;
  let totalsError: string | undefined;
  let heatError: string | undefined;

  // ── Totals ─────────────────────────────────────────────────────────────────
  let totals: LiqTotals | null = null;
  for (const source of sources) {
    // A sample is a picture only: the totals are always the real sources'.
    if (source.sample === true) continue;
    const sq = scoped(source, q);
    const got = await ask<SourceTotals>(
      keyOf(source, "totals", sq),
      source.label,
      source.timeoutMs ?? CHAIN_DEFAULT_TIMEOUT_MS,
      now,
      (signal) => source.fetchTotals(sq, signal),
      // The window must be the one asked for: a source answering with another
      // window's figure would be shown under the wrong range.
      (v, at) => validateTotals(v, at, source.maxSourceAgeMs) && v.window === sq.range
    );
    if (got.kind === "miss") {
      totalsError ??= got.error;
      continue;
    }
    totals = {
      source: { id: source.id, label: source.label },
      estimated: false,
      asOf: got.value.asOf,
      asOfFrom: got.value.asOfFrom,
      stale: got.stale,
      ...(got.error ? { error: got.error } : {}),
      ...(source.url ? { url: source.url } : {}),
      longUsd: got.value.longUsd,
      shortUsd: got.value.shortUsd,
      unit: got.value.unit,
      venues: got.value.venues,
      window: got.value.window,
      perExchange: source.perExchange,
      ...(got.value.basis === "recorded" ? { basis: "recorded" as const } : {}),
      ...(typeof got.value.what === "string" && got.value.what !== "" ? { what: got.value.what } : {}),
    };
    break;
  }

  // ── Heat map ───────────────────────────────────────────────────────────────
  let heatmap: LiqFreshness | null = null;
  let map: SourceHeatmap | null = null;
  let mapIsSample = false;
  for (const source of sources) {
    if (!source.fetchHeatmap) continue;
    const fetchHeatmap = source.fetchHeatmap.bind(source);
    const sq = scoped(source, q);
    const got = await ask<SourceHeatmap>(
      keyOf(source, "heatmap", sq),
      source.label,
      source.timeoutMs ?? CHAIN_DEFAULT_TIMEOUT_MS,
      now,
      (signal) => fetchHeatmap(sq, signal),
      (v, at) => validTime(v.asOf, at, v.asOfFrom, source.maxSourceAgeMs) && v.heat.range === sq.range
    );
    if (got.kind === "miss") {
      heatError ??= got.error;
      continue;
    }
    map = got.value;
    mapIsSample = source.sample === true;
    heatmap = {
      source: { id: source.id, label: source.label },
      estimated: false,
      asOf: got.value.asOf,
      asOfFrom: got.value.asOfFrom,
      stale: got.stale,
      ...(got.error ? { error: got.error } : {}),
      ...(source.url ? { url: source.url } : {}),
    };
    break;
  }

  // ── Figures beside the map ─────────────────────────────────────────────────
  // With a map they are that map's. Without one (a plan that does not include
  // it) the first source that serves them on their own; a kept copy is not
  // shown — they carry no time of their own to mark it stale by. A SAMPLE map
  // has no figures of its own: they come from the real sources, as if there
  // were no map, and never from the sample.
  let extras: LiqExtras | null = mapIsSample ? null : (map?.extras ?? null);
  if (map === null || mapIsSample) {
    for (const source of sources) {
      if (!source.fetchExtras || source.sample === true) continue;
      const fetchExtras = source.fetchExtras.bind(source);
      const sq = scoped(source, q);
      const got = await ask<LiqExtras>(
        keyOf(source, "extras", sq),
        source.label,
        source.timeoutMs ?? CHAIN_DEFAULT_TIMEOUT_MS,
        now,
        (signal) => fetchExtras(sq, signal),
        validExtras
      );
      if (got.kind === "ok" && !got.stale) {
        extras = got.value;
        break;
      }
    }
  }

  // A sample alone is not a connected source.
  const none = sources.every((s) => s.sample === true) ? opts.noSourceReason : undefined;
  totalsError ??= none;
  heatError ??= none;

  // No outside source answered: Sigma's estimate, named, with NO number. The
  // model lives in the browser; the hook fills in its figures and its time.
  const estimate = (error: string | undefined): LiqFreshness => ({
    source: { ...SIGMA_ESTIMATE },
    estimated: true,
    asOf: null,
    asOfFrom: null,
    stale: false,
    ...(error ? { error } : {}),
  });
  const legacy: LiqSource = map
    ? map.source
    : {
        kind: "estimate",
        network: "testnet",
        label: ESTIMATE_SOURCE_LABEL,
        fallbackReason: heatError ?? "No outside liquidation source answered",
      };

  const outTotals: LiqTotals =
    totals ?? { ...estimate(totalsError), longUsd: null, shortUsd: null, unit: "usd", venues: null, window: q.range, perExchange: false };
  return {
    heat: map?.heat ?? null,
    extras,
    source: legacy,
    totals: outTotals,
    heatmap: heatmap ?? estimate(heatError),
    // What the configured sources CAN do, not how this selection turned out:
    // if one exchange has no data and the control were disabled for it, the
    // reader could not select their way back out.
    perExchange: sources.some((s) => s.perExchange && s.sample !== true),
  };
}
