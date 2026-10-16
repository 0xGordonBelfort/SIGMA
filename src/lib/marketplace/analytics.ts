// ANALYTICS — the collection page's charts, and an exercise in refusing to
// mislabel an axis.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THIS TAB IS ACTUALLY MEASURING
// ─────────────────────────────────────────────────────────────────────────────
// Every number on this tab comes out of ONE table: Mint — (collectionId,
// mintedAt, priceMicroUsdAtMint, ownerWallet, status). That table records
// PRIMARY SALES. One row per piece bought FROM THE DROP, at the drop's price,
// by the wallet that received it. It records nothing about what happened to
// that piece afterwards, because nothing in this schema does: there is no
// Listing model, no Sale/Fill model and no transfer index (see ./gaps.ts).
//
// So the honest summary of this file is:
//
//   volume  REAL — SUM(priceMicroUsdAtMint) per day. It is PRIMARY MINT
//           volume. It is NOT marketplace volume, and the two are not the
//           same quantity by any interpretation: one is money paid to the
//           creator at mint, the other is money moving between holders. A
//           chart titled "Volume" over mint revenue, sitting next to a Buy
//           button, tells a buyer the secondary market is liquid when the
//           secondary market does not exist yet. The title and subtitle this
//           module emits say "primary mint" in words, on the chart, always.
//
//   sales   REAL AS A COUNT, MISLABELLED BY ITS OWN KEY. These are MINTS.
//           MarketSeries.key is a closed union in types.ts and "sales" is the
//           member that exists, so the key stays "sales" for the wire — but
//           the two human-readable fields (`title`, `subtitle`) are where a
//           reader learns what the bars are, and they say "Mints per day",
//           never "Sales". Calling a mint count a sale is precisely the unit
//           lie this codebase has a standing rule against (the schema's own
//           words on priceMicroUsdAtMint: "a `Usd` suffix over a micro-USD
//           integer is the unit lie this codebase keeps paying for").
//
//   owners  REAL, BUT A SCALAR — NOT A TIME SERIES. Mint.ownerWallet is
//           OVERWRITTEN IN PLACE (GAP_TRANSFERS: "no history"). There is no
//           per-day ownership snapshot anywhere, so "owners over time" cannot
//           be reconstructed — not approximately, not at all. Served as a
//           SINGLE point at `now` so the tab can show the current cap-table
//           width, with the subtitle stating it is point-in-time. A second
//           point would imply a trend, and a trend would be fabricated.
//
//   floor   NOT COMPUTABLE. A floor is min(active ask). There is no ask.
//           See the decision block above the floor series below — this is the
//           one place in the file where a judgement call was made, and it is
//           written down rather than inferred.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY ZERO IS THE TRUE ANSWER HERE, UNIQUELY
// ─────────────────────────────────────────────────────────────────────────────
// The house rule is USD-FIRST, FAIL CLOSED: an unknown figure is `null`, never
// 0, because a 0 on a money surface is a claim. Bucket filling looks like it
// breaks that rule and does not. A day inside the queried window with no Mint
// rows is not an UNKNOWN day — the Mint table is the complete and authoritative
// record of primary mints, so its silence for that day is a measurement, and
// the measurement is zero. $0 of mint volume and 0 mints on a quiet Tuesday are
// facts. Contrast `floorUsd`, where the absence of a row means the CONCEPT is
// unrecorded; that is unknown, and it gets null / no point, never 0.
//
// (MarketSeriesPoint.v is a non-nullable number, which is itself a statement
// that a series only ever carries points it can stand behind. A day we cannot
// measure is omitted from `points`, not zero-filled.)

import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveCollectionKey } from "./collection";
import { GAP_FLOOR, GAP_LISTINGS, GAP_TRANSFERS, GAP_ITEM_MINT_LINK, mergeGaps } from "./gaps";
import type {
  MarketAnalytics,
  MarketGap,
  MarketSeries,
  MarketSeriesPoint,
} from "./types";

/* ════════════════════════════════════════════════════════════════════
   RANGE POLICY
   ════════════════════════════════════════════════════════════════════ */

/** The windows the tab's range control offers. Exported so the client renders
 *  exactly the set the loader honours — a range chip that silently falls back
 *  to another window is the "sort that does nothing" failure in types.ts,
 *  moved onto the time axis. */
export const ANALYTICS_RANGES = [7, 30, 90, 365] as const;
export const DEFAULT_RANGE_DAYS = 30;
/** Ceiling. Buckets are DAILY, so this also bounds the row count of every
 *  query below at ~366 — which is why the scan needs no separate row cap the
 *  way the launchpad's per-trade chart does. */
export const MAX_RANGE_DAYS = 365;

/** Clamp whatever arrived on the wire into the supported window.
 *
 *  Clamped rather than rejected because this is a chart, not a trade: a caller
 *  asking for 10 000 days gets a year and `rangeDays: 365` back in the payload,
 *  so it can see what it actually received. A refusal is reserved for figures
 *  that move money. */
export function normalizeRangeDays(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_RANGE_DAYS;
  return Math.max(1, Math.min(MAX_RANGE_DAYS, Math.floor(n)));
}

/* ════════════════════════════════════════════════════════════════════
   UTC DAY KEYS
   ════════════════════════════════════════════════════════════════════ */

/** `YYYY-MM-DD` in UTC.
 *
 *  ⚠️ UTC ON BOTH SIDES, DELIBERATELY. Prisma stores DateTime as UTC in a
 *  NAIVE Postgres `timestamp` column, so `date_trunc('day', "mintedAt")`
 *  truncates on UTC day boundaries with no timezone involved. Keying the Node
 *  side off anything but UTC (a local `getDate()`, say) would shift the bucket
 *  labels relative to the SQL grouping and produce two buckets for one day on
 *  any server west of Greenwich. points.ts makes the same note about its own
 *  date_trunc caps. */
function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Midnight UTC of the day `d` falls in. */
function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Every UTC day in the window, oldest → newest, as `YYYY-MM-DD` keys.
 *
 *  The window is inclusive of today, so `rangeDays` buckets come back and the
 *  chart's right edge is the current (partial) day. */
function dayKeysFor(rangeDays: number, now: Date): string[] {
  const end = startOfUtcDay(now);
  const keys: string[] = [];
  for (let i = rangeDays - 1; i >= 0; i--) {
    keys.push(utcDayKey(new Date(end.getTime() - i * 86_400_000)));
  }
  return keys;
}

/** The SQL cutoff: midnight UTC of the oldest bucket.
 *
 *  Bound as an ISO STRING cast `::timestamp`, never as a Date — the house
 *  pattern from /api/launchpad/[mint]/trades. Reason, repeated here because it
 *  is the kind of thing that gets "simplified" back: the column is a naive
 *  `timestamp` holding UTC, so binding a parameter that Postgres reads as
 *  `timestamptz` drags the session timezone into the comparison and silently
 *  moves the window by the server's offset. */
function cutoffIsoFor(rangeDays: number, now: Date): string {
  const end = startOfUtcDay(now);
  return new Date(end.getTime() - (rangeDays - 1) * 86_400_000).toISOString();
}

/* ════════════════════════════════════════════════════════════════════
   THE READ-FAILURE GAP
   ════════════════════════════════════════════════════════════════════ */

/** A transient Postgres failure, reported in the one channel this payload has.
 *
 *  Constructed locally rather than added to ./gaps.ts on purpose: that file is
 *  a registry of MISSING CAPABILITIES — things someone has to go build — and a
 *  failed read is not one of those. It is a liveness event.
 *
 *  ⚠️ THIS IS A WORKAROUND, AND THE SHAPE IS THE PROBLEM. `Provenanced` has
 *  `source` and `gaps` and no `error` channel, while DataSource's only
 *  non-real members are "mock" (fixtures were served) and "empty" (the real
 *  source exists and is genuinely empty). Neither describes "the read threw".
 *  Reporting a failure as "empty" would tell the UI to render "no mints yet" —
 *  turning an outage into a factual claim about the collection, which is the
 *  exact confusion the degrade rule exists to prevent ("return a 200 carrying
 *  an `error` string next to empty data so the client can tell 'failed' from
 *  'zero'"). So: `points` stays empty, this gap is attached so a client can
 *  branch on it machine-side, and the SUBTITLE — the string that is actually
 *  rendered on the chart — says the read failed in words. See `newGaps` in
 *  this task's report: Provenanced wants an `error: string | null`. */
function readFailureGap(what: string): MarketGap {
  return {
    field: `analyticsRead:${what}`,
    reason:
      `The ${what} aggregate could not be read from Postgres on this request. The ` +
      "series is empty because the read FAILED, not because the collection has no " +
      "mints — those are different facts and only one of them is about the collection.",
    needs:
      "Nothing to build. If it persists, it is a DB health problem. Note that " +
      "MarketAnalytics has no `error` field, so this gap is the only machine-readable " +
      "signal a caller gets; Provenanced should grow `error: string | null`.",
    mocked: false,
  };
}

/* ════════════════════════════════════════════════════════════════════
   THE MINT AGGREGATE  (volume + sales, in one DB-side pass)
   ════════════════════════════════════════════════════════════════════ */

interface DayRow {
  /** `date_trunc('day', ...)` comes back as a Date (midnight UTC). */
  day: Date;
  /** COUNT(*), cast `::int` in SQL so Prisma hands back a number rather than
   *  a BigInt — matching the trades route's `COUNT(DISTINCT ...)::int`. */
  mints: number;
  /** SUM(bigint) is `numeric` in Postgres, which Prisma maps to Decimal for a
   *  raw query. Cast `::text` in SQL and parsed here instead: a decimal STRING
   *  is the house serialization for a ledger-scale integer, and it keeps a
   *  Prisma.Decimal out of this module entirely. */
  microUsd: string;
}

/**
 * Mints and mint revenue per UTC day, for one collection, over one window.
 *
 * ONE query, aggregated DB-SIDE. A `findMany` folded in Node would stream every
 * Mint row of a sold-out 10k drop into the heap to produce 30 integers, and the
 * house rule forbids it; `prisma.mint.groupBy` cannot express a date_trunc, so
 * this is $queryRaw — the same escape hatch, for the same reason, as the
 * distinct-trader count in /api/launchpad/[mint]/trades.
 *
 * CONFIRMED ONLY. A PENDING mint has not been paid for and a FAILED one never
 * will be; summing either into volume would book revenue that does not exist.
 * The enum is compared as `::text`, which is this codebase's convention for
 * enums in raw SQL (points.ts: `m."kind"::text WHEN 'HEART'`). The cast costs
 * the `status` half of @@index([collectionId, status]), which is fine — the
 * leading `collectionId` is the selective column and does all the work.
 *
 * ORDERED NEWEST-FIRST, THEN REVERSED by the caller — the house time-series
 * pattern. With daily buckets and a 365-day ceiling the result is at most 366
 * rows so nothing can actually overflow, but the ordering is kept anyway so
 * that if someone later tightens the bucket to an hour, an over-long window
 * drops the OLDEST rows and the chart's right edge survives.
 */
async function mintDaysFor(
  collectionId: string,
  rangeDays: number,
  now: Date
): Promise<DayRow[] | null> {
  const cutoffIso = cutoffIsoFor(rangeDays, now);
  try {
    return await prisma.$queryRaw<DayRow[]>`
      SELECT date_trunc('day', "mintedAt")              AS "day",
             COUNT(*)::int                              AS "mints",
             COALESCE(SUM("priceMicroUsdAtMint"), 0)::text AS "microUsd"
        FROM "Mint"
       WHERE "collectionId" = ${collectionId}
         AND "status"::text = 'CONFIRMED'
         AND "mintedAt" >= ${cutoffIso}::timestamp
       GROUP BY 1
       ORDER BY 1 DESC
       LIMIT ${MAX_RANGE_DAYS + 1}
    `;
  } catch {
    // Degrade, never 500 — and never fall through to fixtures. The caller
    // distinguishes this null from an empty array: [] is "zero mints", null is
    // "we could not look".
    return null;
  }
}

/** Distinct owning wallets, right now. One integer out of Postgres.
 *
 *  NOT `ownerCounts()` from ./collection.ts, even though it answers the same
 *  question: that helper groupBy's and returns a Map of wallet → count, which
 *  means a 10 000-holder collection ships 10 000 rows into Node so the caller
 *  can read `.size`. The chart needs the cardinality and nothing else, so
 *  COUNT(DISTINCT) computes it where the rows already are. */
async function distinctOwners(collectionId: string): Promise<number | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ owners: number }>>`
      SELECT COUNT(DISTINCT "ownerWallet")::int AS "owners"
        FROM "Mint"
       WHERE "collectionId" = ${collectionId}
         AND "status"::text = 'CONFIRMED'
    `;
    return rows[0]?.owners ?? 0;
  } catch {
    return null;
  }
}

/* ════════════════════════════════════════════════════════════════════
   THE LOADER
   ════════════════════════════════════════════════════════════════════ */

export interface AnalyticsOptions {
  rangeDays?: number;
}

/**
 * The Analytics tab's charts for one collection.
 *
 * @param collectionKey  collection id OR slug (resolveCollectionKey takes both)
 * @param opts.rangeDays window in days; clamped to [1, 365], default 30
 *
 * Returns null ONLY when the collection does not exist. A collection that
 * exists but cannot be measured comes back as a payload whose series say so —
 * a 404 and an outage are different answers and the route renders them
 * differently.
 */
export async function getMarketAnalytics(
  collectionKey: string,
  opts: AnalyticsOptions = {}
): Promise<MarketAnalytics | null> {
  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return null;

  const rangeDays = normalizeRangeDays(opts.rangeDays ?? DEFAULT_RANGE_DAYS);
  const now = new Date();

  const [days, owners] = await Promise.all([
    mintDaysFor(resolved.id, rangeDays, now),
    distinctOwners(resolved.id),
  ]);

  const series: MarketSeries[] = [
    volumeSeries(days, rangeDays, now),
    mintsSeries(days, rangeDays, now),
    ownersSeries(owners, now),
    floorSeries(),
  ];

  return {
    series,
    rangeDays,
    // "derived" rather than "db": every point is computed per-read (bucketed,
    // zero-filled, converted from micro-USD) and is stored nowhere, so it can
    // legitimately disagree with a cached figure elsewhere on the page.
    source: "derived",
    gaps: mergeGaps(...series.map((s) => s.gaps)),
  };
}

/* ════════════════════════════════════════════════════════════════════
   THE SERIES
   ════════════════════════════════════════════════════════════════════

   Each one carries its OWN source and its OWN gaps. Stamping the tab as a
   whole would have to take the worst of the four — "mock", because of the
   floor — and would thereby hide that two of them are real DB aggregates.
   Same reasoning as MarketExploreRail's per-rail provenance in types.ts. */

/** Bucket the rows into one point per day, zero-filling the quiet days.
 *
 *  `value` extracts the figure from a row; days with no row get 0, which is the
 *  measured truth here (see the header's note on why this is not a fail-open). */
function bucketed(
  rows: DayRow[],
  rangeDays: number,
  now: Date,
  value: (r: DayRow) => number
): MarketSeriesPoint[] {
  const byDay = new Map<string, DayRow>();
  // Newest-first out of SQL, reversed to oldest-first for plotting.
  for (const r of [...rows].reverse()) byDay.set(utcDayKey(r.day), r);
  return dayKeysFor(rangeDays, now).map((key) => {
    const row = byDay.get(key);
    return {
      // `t` is an ISO STRING on every point — the wire contract in types.ts.
      // Midnight UTC of the bucket, which is the bucket's START, matching
      // date_trunc's own semantics rather than its end.
      t: `${key}T00:00:00.000Z`,
      v: row ? value(row) : 0,
    };
  });
}

function volumeSeries(
  days: DayRow[] | null,
  rangeDays: number,
  now: Date
): MarketSeries {
  if (!days) {
    return {
      key: "volume",
      title: "Primary mint volume",
      subtitle: "Unavailable — the mint catalog could not be read. This is not $0.",
      unit: "usd",
      points: [],
      source: "derived",
      gaps: [readFailureGap("mint volume")],
    };
  }
  const points = bucketed(days, rangeDays, now, (r) =>
    // MICRO-USD → USD at the serializer edge, which is here. BigInt first so a
    // sold-out 10k drop at $500 (5e12 micro-USD) is parsed exactly before the
    // division; the quotient is far inside Number's safe range.
    Number(BigInt(r.microUsd || "0")) / 1_000_000
  );
  return {
    key: "volume",
    title: "Primary mint volume",
    // The whole point of this file, in one rendered string.
    subtitle:
      "USD paid to mint from this drop, per day. Primary sales only — there is no " +
      "secondary marketplace volume to show yet.",
    unit: "usd",
    points,
    // Genuinely empty (the collection has no confirmed mints in the window) vs
    // real rows. Both are true answers; "empty" tells the UI to draw its empty
    // state instead of a flat line at zero across the whole window.
    source: points.some((p) => p.v > 0) ? "db" : "empty",
    gaps: [],
  };
}

function mintsSeries(
  days: DayRow[] | null,
  rangeDays: number,
  now: Date
): MarketSeries {
  if (!days) {
    return {
      key: "sales",
      title: "Mints per day",
      subtitle: "Unavailable — the mint catalog could not be read. This is not zero mints.",
      unit: "count",
      points: [],
      source: "derived",
      gaps: [readFailureGap("mint count")],
    };
  }
  const points = bucketed(days, rangeDays, now, (r) => r.mints);
  return {
    key: "sales",
    // ⚠️ The KEY is "sales" because MarketSeries.key is a closed union and that
    // is the member that exists. The TITLE is what a human reads, and these
    // bars are mints. Do not "fix" the title to match the key.
    title: "Mints per day",
    subtitle:
      "Confirmed primary mints per day. These are mints from the drop, NOT resales — " +
      "nothing in this schema records a sale between two holders.",
    unit: "count",
    points,
    source: points.some((p) => p.v > 0) ? "db" : "empty",
    gaps: [],
  };
}

/** Owners: ONE point, on purpose.
 *
 *  Mint.ownerWallet is the MINT RECIPIENT and is overwritten in place with no
 *  history (GAP_TRANSFERS). There is therefore no per-day ownership record to
 *  bucket, and the usual trick — reconstructing holders by replaying mints —
 *  does not work either, because per-item ownership is not even attributable
 *  today (GAP_ITEM_MINT_LINK: no Mint→GeneratedItem key). A two-point line
 *  between "owners at the start of the window" and "owners now" would be a
 *  drawn trend, and the first of those two numbers does not exist.
 *
 *  So: the current cardinality, plotted once, with the subtitle saying it is a
 *  snapshot. A chart with a single marker is visibly a snapshot; a flat line
 *  across 30 days would read as "ownership has not changed", which is a claim
 *  nobody here is in a position to make. */
function ownersSeries(owners: number | null, now: Date): MarketSeries {
  if (owners == null) {
    return {
      key: "owners",
      title: "Owners (now)",
      subtitle: "Unavailable — the mint catalog could not be read.",
      unit: "count",
      points: [],
      source: "derived",
      gaps: [readFailureGap("owner count")],
    };
  }
  return {
    key: "owners",
    title: "Owners (now)",
    subtitle:
      "Distinct wallets holding a confirmed mint, right now — a snapshot, not a " +
      "history. Owner counts over time are not recorded, and this counts the wallet " +
      "that RECEIVED each mint, so it is stale after any transfer.",
    unit: "count",
    points: [{ t: now.toISOString(), v: owners }],
    source: "db",
    gaps: mergeGaps([GAP_TRANSFERS()], [GAP_ITEM_MINT_LINK()]),
  };
}

/** Floor over time: REFUSED, served as an empty series.
 *
 *  ── THE DECISION, AND WHY ──────────────────────────────────────────────────
 *  There were two options. Synthesize a floor history through listingSource()
 *  and stamp `source: "mock"`, the way the collection header already does for
 *  its single `floorUsd` figure; or serve no points and attach GAP_FLOOR.
 *
 *  This takes the second, and the reason is that a floor CHART is a different
 *  kind of object from a floor NUMBER. The header's mocked floor is a
 *  placeholder LEVEL — obviously provisional, and the stamp travels with it.
 *  A floor chart is a placeholder TREND: thirty synthesized points describe
 *  price DIRECTION, and direction is the thing a trader reads off this tab and
 *  acts on. A `source: "mock"` badge in a corner does not undo a line sloping
 *  up and to the right. ("⚠️ NEVER let a synthesized price reach a path that
 *  moves money" — listings.ts; a chart that shapes a buy decision is such a
 *  path even though no money crosses it.)
 *
 *  It is also not what listingSource() can honestly produce. Its contract is
 *  three CURRENT reads — forItems / cheapest / summary. There is no `asOf`
 *  anywhere in it, so a history would have to be invented on top of the
 *  fixture rather than derived from it: a fiction about a fiction.
 *
 *  The series is still RETURNED rather than omitted, so the tab renders the
 *  chart frame with its reason printed in it. An omitted series looks like a
 *  tab that forgot a chart; an empty one with this subtitle is a statement
 *  about the product's backend, which is what it is.
 *
 *  ⚠️ `source: "empty"` is the least-wrong member of DataSource and not an
 *  exact fit — its doc says "the real source exists and is genuinely empty",
 *  and here the real source does not exist at all. The distinction is carried
 *  by the attached GAP_FLOOR/GAP_LISTINGS (mocked: false — nothing was
 *  fabricated) and, for the reader, by the subtitle. DataSource wants an
 *  "unavailable" member; that is in this task's newGaps. */
function floorSeries(): MarketSeries {
  return {
    key: "floor",
    title: "Floor price",
    subtitle:
      "No data. A floor is the cheapest active listing, and this product has no " +
      "listings yet — so there is no floor to chart, past or present. It will " +
      "populate when the listing model ships.",
    unit: "usd",
    points: [],
    source: "empty",
    gaps: mergeGaps([GAP_FLOOR()], [GAP_LISTINGS()]),
  };
}
