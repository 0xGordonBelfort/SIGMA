// alerts — the price/market-cap alert engine.
//
// Founder 2026-08-27: "build the real engine ... this should correlate to
// any alert bell anywhere in the application, not just the trading modals.
// Every alert bell across the whole app should feed into and appear in
// this same Alerts panel."
//
// So there is exactly ONE way to arm an alert (POST /api/alerts) and ONE
// place a tripped alert appears (an Alert row flips status + a PRICE_ALERT
// Notification is written). Bells call the API; nothing keeps its own
// private store. The localStorage `sigma:price-alerts` rows the Terminal
// drawer used to write are NOT migrated — they were never evaluated, so
// there is no history to preserve, only a shape.
//
// ── HONESTY RULES, and they are the whole point of this file ──────────
//
// 1. The sweep NEVER prices a token itself. It reads the indexer's cached
//    TokenLaunch aggregates (lastPriceUsd / marketCapUsd / change24hPct),
//    which a sidecar refreshes on a ~5-minute tick. An alert therefore
//    cannot be fresher than the indexer, and if the indexer is DOWN the
//    sweep must not fire on stale numbers — see MAX_STALENESS_MS.
// 2. A NULL aggregate is not a zero. A token the indexer has never priced
//    fails the comparison rather than tripping a "price below $X" alert
//    at an imaginary $0. This is the same fail-closed rule the USD-first
//    law puts on every figure in the UI.
// 3. Firing is idempotent per pass: an alert that trips is either
//    re-armed (repeat) or moved to TRIGGERED in the same update that
//    writes the notification, so a crashed sweep cannot double-notify.
// 4. A repeat alert fires on the CROSSING, not on the level. `repeat` used
//    to mean "re-arm immediately", so a token parked past the threshold
//    notified on every five-minute sweep, forever — 288 rows a day from
//    one alert. It now means "notify again on the NEXT crossing": the trip
//    STANDS (triggeredAt stays set while the row is ARMED) until the value
//    retreats back past the threshold by REARM_BAND_FRACTION, and only
//    then can the alert fire again.

import { prisma } from "@/lib/prisma";
import { broadcastNotification } from "@/lib/notifications";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import type { Prisma } from "@prisma/client";

export type AlertMetric = "PRICE" | "MARKET_CAP" | "CHANGE_24H";
export type AlertDirection = "ABOVE" | "BELOW";
export type AlertStatus = "ARMED" | "TRIGGERED" | "DISABLED";
export type AlertSubjectKind = "TOKEN" | "MARKET";

/** Hard cap per user. An alert list is a working set, not an archive. */
export const MAX_ALERTS_PER_USER = 100;

/** If the indexer has not touched a launch in this long, its aggregates
 *  are treated as UNKNOWN rather than current, and no alert fires off
 *  them. The sidecar's own tick is ~5 minutes; 30 covers a slow pass
 *  without covering an outage. */
export const MAX_STALENESS_MS = 30 * 60 * 1000;

export const ALERT_METRICS: readonly AlertMetric[] = [
  "PRICE",
  "MARKET_CAP",
  "CHANGE_24H",
];
export const ALERT_DIRECTIONS: readonly AlertDirection[] = ["ABOVE", "BELOW"];

/** Human summary for one alert.
 *
 *  This said it was "used by the panel row AND the notification line, so the
 *  two can never describe the same alert differently" while having NO callers
 *  at all — the notification line did not exist (PRICE_ALERT had no case in
 *  NotificationRow and rendered as "did something"), and the panel row builds
 *  its own text. It is now genuinely the notification line's phrasing; the
 *  panel row is the half still owed. */
export function describeAlert(a: {
  subjectLabel: string;
  metric: AlertMetric;
  direction: AlertDirection;
  threshold: string | number;
}): string {
  const n = typeof a.threshold === "string" ? Number(a.threshold) : a.threshold;
  const dir = a.direction === "ABOVE" ? "above" : "below";
  if (a.metric === "CHANGE_24H") {
    return `${a.subjectLabel} 24h change ${dir} ${Number.isFinite(n) ? n.toFixed(2) : "—"}%`;
  }
  const what = a.metric === "PRICE" ? "price" : "market cap";
  return `${a.subjectLabel} ${what} ${dir} ${formatThresholdUsd(n)}`;
}

function formatThresholdUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

/** Decimal | null -> number | null, WITHOUT turning null into 0. */
function toNum(d: Prisma.Decimal | number | null | undefined): number | null {
  if (d === null || d === undefined) return null;
  const n = Number(d);
  return Number.isFinite(n) ? n : null;
}

/** The subject's current value for one metric, or null when the indexer
 *  has nothing usable. Null is a REFUSAL to evaluate, never a zero. */
export function currentValue(
  launch: {
    lastPriceUsd: Prisma.Decimal | number | null;
    marketCapUsd: Prisma.Decimal | number | null;
    change24hPct: Prisma.Decimal | number | null;
  },
  metric: AlertMetric
): number | null {
  switch (metric) {
    case "PRICE":
      return toNum(launch.lastPriceUsd);
    case "MARKET_CAP":
      return toNum(launch.marketCapUsd);
    case "CHANGE_24H":
      return toNum(launch.change24hPct);
  }
}

export function crosses(
  value: number,
  direction: AlertDirection,
  threshold: number
): boolean {
  return direction === "ABOVE" ? value >= threshold : value <= threshold;
}

/**
 * How far back past the threshold a value must retreat before a fired repeat
 * alert re-arms.
 *
 * Relative to the threshold so it scales from a $0.00004 memecoin to a $9B
 * market cap. Without a band, edge detection alone is not enough: a price
 * wandering across a round number re-crosses on alternate sweeps and notifies
 * 144 times a day instead of 288.
 */
export const REARM_BAND_FRACTION = 0.005;

/**
 * Has a fired repeat alert's condition cleared far enough to arm again?
 *
 * Deliberately NOT `!crosses()`. `crosses` is inclusive on both sides, so the
 * plain negation re-arms on a tick sitting a hair the other side of the
 * threshold — which is the chatter this band exists to stop. With a zero
 * threshold (legal for CHANGE_24H) the band is zero and this degenerates to
 * the exact strict complement of `crosses`: no gap, no overlap.
 */
export function hasReset(
  value: number,
  direction: AlertDirection,
  threshold: number
): boolean {
  const band = Math.abs(threshold) * REARM_BAND_FRACTION;
  return direction === "ABOVE" ? value < threshold - band : value > threshold + band;
}

export type SweepResult = {
  scanned: number;
  /** Skipped because the subject had no usable value, or was stale. */
  skipped: number;
  fired: number;
  /** Repeat alerts whose standing trip was cleared this pass because the
   *  value retreated past the threshold. They can notify again on the next
   *  crossing. Reported so a sweep that fires 0 and re-arms 0 for hours is
   *  distinguishable from one that is quietly stuck. */
  rearmed: number;
  errors: number;
};

/** What the screener's tokens cost and are worth now, as every screen shows
 *  them (lib/marketTokens/figures.ts). Handed to the sweep, because this file
 *  is also loaded in the browser and that reader is the server's. */
export type FiguresOf = typeof import("@/lib/marketTokens/figures").withFigures;

/**
 * One evaluation pass over every ARMED alert.
 *
 * Reads are batched by subject (one findMany for all the mints in play),
 * so the cost is O(alerts) writes and O(1) reads regardless of how many
 * users are watching the same token.
 */
export async function runAlertSweep(figuresOf: FiguresOf, now = new Date()): Promise<SweepResult> {
  const out: SweepResult = { scanned: 0, skipped: 0, fired: 0, rearmed: 0, errors: 0 };

  const armed = await prisma.alert.findMany({
    where: { status: "ARMED", subjectKind: "TOKEN" },
    select: {
      id: true,
      userId: true,
      subjectId: true,
      subjectLabel: true,
      metric: true,
      direction: true,
      threshold: true,
      repeat: true,
      // The standing trip. For a repeat row this is the edge state: set
      // means "already fired and not yet re-armed".
      triggeredAt: true,
    },
  });
  out.scanned = armed.length;
  if (armed.length === 0) return out;

  const mints = [...new Set(armed.map((a) => a.subjectId))];
  // A bell can be armed on a Robinhood token, so this is a mixed read: a row of
  // the OTHER network is not found here and the alert is skipped, the same
  // fail-closed path as an unindexed mint (src/lib/launchpad/evmNetwork.ts).
  // The fragment is `as const` and Prisma's OR wants a mutable array, hence
  // the copy of its tuple.
  const launches = await prisma.tokenLaunch.findMany({
    where: { mint: { in: mints }, AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }] },
    select: {
      mint: true,
      lastPriceUsd: true,
      marketCapUsd: true,
      change24hPct: true,
      updatedAt: true,
    },
  });
  // Shape every source to one row type: the sweep reads `updatedAt` as
  // "when this figure was last refreshed" for the staleness rule.
  type Priced = {
    lastPriceUsd: Prisma.Decimal | number | null;
    marketCapUsd: Prisma.Decimal | number | null;
    change24hPct: Prisma.Decimal | number | null;
    updatedAt: Date;
  };
  const byMint = new Map<string, Priced>(launches.map((l) => [l.mint, l]));

  // ── EXTERNAL TOKENS: the screener's index, not silence ──
  // The bell is mounted on TradeView V2 for ANY token, external DEX pairs
  // included, and POST /api/alerts arms them — but this sweep only read
  // TokenLaunch, so every external alert was skipped forever while its bell
  // showed "Alerts (1)". A mint with no launch row is now priced from
  // MarketToken (the DexScreener sync the screener reads), keyed the way
  // resolveExternalToken keys it: "chain:address" exactly, a bare address
  // by its deepest pool. The threshold was typed off a screen, so it is held
  // to the figures a screen shows: a stock's price for one SHARE, a coin's
  // whole market cap. They are read now; where the feed did not answer they
  // are as old as the row's lastSyncedAt, and the staleness rule applies.
  const external = mints.filter((m) => !byMint.has(m));
  if (external.length > 0) {
    const split = external.map((m) => {
      const colon = m.indexOf(":");
      return colon > 0
        ? { key: m, chain: m.slice(0, colon), address: m.slice(colon + 1) }
        : { key: m, chain: null as string | null, address: m };
    });
    const tokens = await figuresOf(
      await prisma.marketToken.findMany({
        where: { tokenAddress: { in: [...new Set(split.map((x) => x.address))] } },
        select: {
          chain: true,
          tokenAddress: true,
          pairAddress: true,
          imageUrl: true,
          coingeckoId: true,
          priceUsd: true,
          marketCapUsd: true,
          change24hPct: true,
          liquidityUsd: true,
          lastSyncedAt: true,
        },
      })
    );
    for (const x of split) {
      const candidates = tokens.filter(
        (t) => t.tokenAddress === x.address && (x.chain === null || t.chain === x.chain)
      );
      if (candidates.length === 0) continue;
      const best = candidates.reduce((a, b) => ((b.liquidityUsd ?? 0) > (a.liquidityUsd ?? 0) ? b : a));
      byMint.set(x.key, {
        lastPriceUsd: best.priceUsd,
        marketCapUsd: best.marketCapUsd,
        change24hPct: best.change24hPct,
        updatedAt: best.live ? now : best.lastSyncedAt,
      });
    }
  }

  // Every armed row gets its lastCheckedAt stamped, INCLUDING the ones we
  // refuse to evaluate — "checked and had no data" and "never checked"
  // are different states and the UI distinguishes them.
  const checkedIds: string[] = [];
  // Repeat rows whose trip has cleared this pass; batched into one write
  // after the loop for the same reason lastCheckedAt is.
  const rearmIds: string[] = [];

  for (const a of armed) {
    checkedIds.push(a.id);
    const launch = byMint.get(a.subjectId);
    if (!launch) {
      out.skipped++;
      continue;
    }
    // Rule 1: an indexer that has stopped writing must not arm the
    // trigger on numbers it froze half an hour ago.
    if (now.getTime() - launch.updatedAt.getTime() > MAX_STALENESS_MS) {
      out.skipped++;
      continue;
    }
    const value = currentValue(launch, a.metric as AlertMetric);
    // Rule 2: null is not zero.
    if (value === null) {
      out.skipped++;
      continue;
    }
    const threshold = Number(a.threshold);
    if (!Number.isFinite(threshold)) {
      out.skipped++;
      continue;
    }
    const dir = a.direction as AlertDirection;

    // ── EDGE-TRIGGERING, and it is the whole reason `repeat` is survivable ──
    // A repeat alert fires on the CROSSING, not on the level. The fire below
    // re-arms the row in the SAME update that stamps triggeredAt, so before
    // this gate a token parked past the threshold re-fired on every sweep:
    // 288 notifications a day, per alert, for as long as the level held, and
    // the Notification table grew without bound.
    //
    // triggeredAt is the only state this needs and it already exists. While a
    // repeat row is ARMED with triggeredAt set, a trip is STANDING: it cannot
    // fire again until the value retreats past the threshold by
    // REARM_BAND_FRACTION, at which point the trip is cleared after the loop
    // and the NEXT crossing notifies.
    //
    // Failure direction (checklist G): a re-arm that never happens costs the
    // user a REPEAT notification — the first one still landed, the row still
    // reports as checked, and re-arming from the panel or the bell clears the
    // trip. Firing on the level instead floods the bell forever. This guard
    // fails toward the wait.
    if (a.repeat && a.triggeredAt) {
      if (hasReset(value, dir, threshold)) rearmIds.push(a.id);
      continue;
    }
    if (!crosses(value, dir, threshold)) continue;

    try {
      // Rule 3: the status flip and the notification land together, so a
      // crash between them cannot produce a second notification on the
      // next pass.
      const notification = await prisma.$transaction(async (tx) => {
        // Re-read under the transaction: another pass (or the owner
        // disarming it) may have moved this row since the scan.
        const fresh = await tx.alert.findUnique({
          where: { id: a.id },
          select: { status: true, repeat: true, triggeredAt: true },
        });
        if (!fresh || fresh.status !== "ARMED") return null;
        // Two passes CAN overlap: the route runs on a */5 cron and also
        // accepts a manual admin GET. The gate above read a snapshot taken
        // before this transaction; this re-read is the one that decides, so a
        // trip stamped since the scan blocks the second fire instead of
        // double-notifying.
        if (fresh.repeat && fresh.triggeredAt) return null;

        // ── THE OBSERVED VALUE MUST NEVER BE ABLE TO ROLL BACK THE TRIGGER ──
        // triggeredValue is Decimal(20,12), i.e. eight integer digits, so a
        // market cap of 1e8 or more raises 22003 INSIDE this transaction — and
        // that takes the status flip AND the Notification insert down with it.
        // The alert stays ARMED and repeats identically every five minutes
        // forever, while the updateMany afterwards still stamps lastCheckedAt,
        // so the panel renders the dead alert as freshly checked and healthy.
        //
        // The create route already caps the THRESHOLD at 1e8 "to reject
        // anything the column cannot hold"; the sweep wrote the OBSERVED value
        // with no such bound, and TokenLaunch.marketCapUsd is Decimal(20,6) —
        // roughly 1e14 of headroom — so the observation routinely exceeds what
        // the record of it can store.
        //
        // Storing null keeps the firing correct (which is what the user asked
        // for) and loses only the recorded figure. Silently not firing is the
        // strictly worse trade.
        const storedValue =
          Number.isFinite(value) && Math.abs(value) < 1e8 ? value : null;
        await tx.alert.update({
          where: { id: a.id },
          data: {
            status: a.repeat ? "ARMED" : "TRIGGERED",
            triggeredValue: storedValue,
            triggeredAt: now,
            lastCheckedAt: now,
          },
        });
        // recipient == actor: an alert has no other party. Same convention
        // the SUBSCRIPTION_* notifications use — notifications require a
        // non-null actor and there is no system user. createNotification()
        // is deliberately NOT used here: it refuses self-notification.
        return tx.notification.create({
          data: {
            recipientId: a.userId,
            actorId: a.userId,
            type: "PRICE_ALERT",
            alertId: a.id,
          },
          select: { id: true, recipientId: true },
        });
      });

      if (notification) {
        out.fired++;
        // Fire-and-forget badge bump; the bell polls too, so a dropped
        // broadcast self-heals.
        void broadcastNotification(notification.recipientId, notification.id);
      }
    } catch (e) {
      out.errors++;
      console.error("[alerts] fire failed for", a.id, (e as Error).message);
    }
  }

  if (checkedIds.length) {
    await prisma.alert.updateMany({
      where: { id: { in: checkedIds } },
      data: { lastCheckedAt: now },
    });
  }

  if (rearmIds.length) {
    // Clear the standing trip so the next crossing can notify. Scoped to rows
    // that are STILL armed and STILL repeating: the owner may have muted the
    // alert or turned repeat off while this pass was running, and the sweep
    // must not quietly undo either. triggeredValue goes with triggeredAt —
    // PATCH clears them as a pair, and a recorded value with no time is a
    // half-record the panel cannot render.
    const res = await prisma.alert.updateMany({
      where: { id: { in: rearmIds }, status: "ARMED", repeat: true },
      data: { triggeredAt: null, triggeredValue: null },
    });
    out.rearmed = res.count;
  }

  return out;
}
