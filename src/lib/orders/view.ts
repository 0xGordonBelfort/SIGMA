// Spot orders: an order as a route sends it, and as the chart draws it. Pure
// and client-safe. view.check.ts runs both mappings.

import { CHECK_EVERY_SECONDS, WATCH_STALE_AFTER_MS } from "./constants";
import { isHeld, ofEverything } from "./exits";
import { wasTold } from "./hand/decide";
import type { OrderExecutor, OrderSwitches } from "./ports";
import { inWhole } from "./units";
import { ORDER_KINDS, ORDER_SIDE, isLive, type OrderKind, type OrderRecord, type OrderStatus, type OrderSystemView, type SpotOrderView } from "./types";

/**
 * A number as a plain decimal string: fifteen significant digits (all a
 * double holds exactly) and never an exponent, however small or large the
 * figure is. Built from the number's own digits and exponent, because
 * JavaScript's `String` writes 1e-7 and 1e+21 and its `toFixed` stops short
 * of a very small figure's last digits.
 */
export function decimalText(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const [mantissa, exponentText] = Math.abs(n).toExponential(14).split("e");
  const exponent = Number(exponentText);
  const digits = mantissa.replace(".", "").replace(/0+$/, "") || "0";
  let text: string;
  if (exponent >= digits.length - 1) {
    // A whole number: pad out to the units.
    text = digits + "0".repeat(exponent - (digits.length - 1));
  } else if (exponent >= 0) {
    text = `${digits.slice(0, exponent + 1)}.${digits.slice(exponent + 1)}`;
  } else {
    text = `0.${"0".repeat(-exponent - 1)}${digits}`;
  }
  return n < 0 ? `-${text}` : text;
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
const dec = (n: number | null): string | null => (n === null ? null : decimalText(n));
const num = (text: string | null): number | null => (text === null ? null : Number(text));
/** A stock's proof counts in millionths of a dollar (types.ts `filledQuoteRaw`). */
const MICRO_USD_DECIMALS = 6;

/**
 * What a fill came to, for its owner: how much was traded, for how many
 * dollars, and so at what price. Of a stock in SHARES, where one token can be
 * several; its dollars are all that left the balance, as they were typed, and
 * its price is without Sigma's fee, which its proof gives apart. A buy whose proof
 * could not give its dollars (the coin's rate was not to be had) spent what it was
 * for: that is what its slide was told to.
 */
export function filledAs(
  o: Pick<OrderRecord, "kind" | "assetKind" | "status" | "sizeUsd" | "filledUsd" | "filledQuoteRaw" | "filledTokens" | "sharesPerToken">
): { tokens: number | null; usd: number | null; priceUsd: number | null } {
  if (o.status !== "filled") return { tokens: null, usd: null, priceUsd: null };
  const tokens = o.filledTokens === null ? null : o.filledTokens * (o.sharesPerToken ?? 1);
  const usd = o.filledUsd ?? (ORDER_SIDE[o.kind] === "buy" ? o.sizeUsd : null);
  const at = tokens === null || usd === null ? NaN : usd / tokens;
  const inAll = o.assetKind === "stock" && o.filledQuoteRaw !== null ? inWhole(o.filledQuoteRaw, MICRO_USD_DECIMALS) : usd;
  return { tokens, usd: inAll, priceUsd: Number.isFinite(at) && at > 0 ? at : null };
}

/** An order as its owner's routes send it. Nothing of anyone else's order
 *  ever passes through here: every read is by account first. `fillsWhileAway`:
 *  orders fill by themselves here just now, those whose owner has allowed it. */
export function toView(o: OrderRecord, fillsWhileAway = false): SpotOrderView {
  const filled = filledAs(o);
  return {
    id: o.id,
    kind: o.kind,
    side: ORDER_SIDE[o.kind],
    status: o.status,
    asset: { kind: o.assetKind, chain: o.chain, address: o.address, label: o.label },
    levelUsd: decimalText(o.levelUsd),
    sizeUsd: dec(o.sizeUsd),
    sizePct: o.sizePct,
    sizeTokens: dec(o.sizeTokens),
    tpPct: o.tpPct,
    slPct: o.slPct,
    parentId: o.parentId,
    held: isHeld(o),
    slippageBps: o.slippageBps,
    placedPriceUsd: decimalText(o.placedPriceUsd),
    linkId: o.linkId,
    expiresAt: iso(o.expiresAt),
    askedAt: new Date(o.askedAt).toISOString(),
    createdAt: new Date(o.createdAt).toISOString(),
    watch: {
      lastPriceUsd: dec(o.lastPriceUsd),
      lastPriceAt: o.lastPriceAt === null ? null : iso(Math.floor(o.lastPriceAt / 60_000) * 60_000),
    },
    trigger: { at: iso(o.triggeredAt), priceUsd: dec(o.triggeredPriceUsd), count: o.triggerCount },
    fill: {
      // The slide in flight's own start; a past slide's is the server's to know.
      startedAt: o.status === "filling" ? iso(o.fillStartedAt) : null,
      reported: o.status === "filling" && o.fillReportedAt !== null,
      ref: o.fillRef,
      filledAt: iso(o.filledAt),
      tokens: dec(filled.tokens),
      usd: dec(filled.usd),
      priceUsd: dec(filled.priceUsd),
    },
    closed: { at: iso(o.closedAt), reason: o.closeReason },
    executor: o.executor,
    fillsItself: fillsWhileAway && o.executor === "signer" && (o.attention === null || ofEverything(o)) && !(o.status === "triggered" && wasTold(o)),
  };
}

export function systemView(switches: OrderSwitches, executor: Pick<OrderExecutor, "id" | "fillsWhileAway">): OrderSystemView {
  return {
    placing: switches.placing,
    watching: switches.watching,
    executor: executor.fillsWhileAway ? "signer" : executor.id,
    fillsWhileAway: executor.fillsWhileAway,
    checkEverySeconds: CHECK_EVERY_SECONDS,
  };
}

/**
 * Is this order being watched right now? True only for an order that is
 * waiting or ready AND was judged against a fresh price lately. A screen that
 * draws an order as armed must draw this too: a stop that looks armed while
 * nothing is looking at it is the worst case of the honest-actions rule.
 */
export function isWatched(view: Pick<SpotOrderView, "status" | "watch">, system: Pick<OrderSystemView, "watching">, now: number): boolean {
  if (!system.watching) return false;
  if (view.status !== "open" && view.status !== "triggered") return false;
  const at = view.watch.lastPriceAt ? Date.parse(view.watch.lastPriceAt) : NaN;
  // (Either way: a price from well after "now" says that this clock was set
  // back, and how old that price is cannot be told.)
  return Number.isFinite(at) && Math.abs(now - at) <= WATCH_STALE_AFTER_MS;
}

/**
 * The same, of an order as a screen has it drawn, by its id: `views` is the list
 * it is drawn from. A buy that is held is drawn with the take profit and the
 * stop it carried, and it is THOSE that are watched: true only where every one
 * of them that waits is.
 */
export function isDrawnWatched(id: string, views: readonly SpotOrderView[], system: Pick<OrderSystemView, "watching">, now: number): boolean {
  const drawn = views.find((v) => v.id === id);
  if (!drawn) return false;
  if (!drawn.held) return isWatched(drawn, system, now);
  const own = standingExits(id, views).filter((e) => e.status !== "filling");
  return own.length > 0 && own.every((e) => isWatched(e, system, now));
}

/** What a buy that is held brought in and what it cost, and what still stands
 *  on it: for the screen that shows it, sells it, slides on its exits or puts
 *  it away. */
export interface HeldBuy {
  /** Whole tokens, as the proof of its fill has them. Null where that could
   *  not say. */
  tokens: number | null;
  /** What it spent, and the price for each token that comes to: its entry. */
  usd: number | null;
  entryUsd: number | null;
  /** The take profit and the stop it carried, those of them that still stand:
   *  the orders a slide fills, whether each is ready for one, and whether it
   *  needs none (types.ts `fillsItself`). */
  exits: readonly { id: string; kind: OrderKind; status: OrderStatus; fillsItself: boolean }[];
}

/**
 * The phone chart's own order shape (src/components/token/phone/orderMath.ts
 * `TokenOrder`), field for field, so the page's hook can be fed from the
 * server without a second shape; and, for a buy that is held, `held` besides.
 * Kept structurally equal and not imported: the phone's folder belongs to its
 * own session, and view.check.ts fails to compile if the two ever stop
 * matching.
 */
export interface ChartOrder {
  id: string;
  kind: OrderKind;
  priceUsd: number;
  usd: number | null;
  pct: number | null;
  at: number;
  /** The gains a limit buy carries as its own take profit and stop. Left out
   *  where it carries none (and, once it has filled, where that one no longer
   *  stands). */
  tpPct?: number | null;
  slPct?: number | null;
  /** When a limit buy filled: from then on it is a trade that is held. Left
   *  out while it waits. */
  filledAt?: number | null;
  /** Only of a buy that is held. */
  held?: HeldBuy;
}

/** An order as the chart draws it. Which orders belong on a chart is
 *  `chartOrders`' to say. */
export function toChartOrder(view: SpotOrderView): ChartOrder {
  return {
    id: view.id,
    kind: view.kind,
    priceUsd: Number(view.levelUsd),
    usd: view.sizeUsd === null ? null : Number(view.sizeUsd),
    pct: view.sizePct,
    at: Date.parse(view.createdAt),
    ...(view.tpPct !== null ? { tpPct: view.tpPct } : {}),
    ...(view.slPct !== null ? { slPct: view.slPct } : {}),
    ...(view.fill.filledAt !== null ? { filledAt: Date.parse(view.fill.filledAt) } : {}),
  };
}

/** A buy's own exits among these orders: the ones that still stand. */
const standingExits = (buyId: string, views: readonly SpotOrderView[]) =>
  views.filter((v) => v.parentId === buyId && isLive(v.status)).sort((a, b) => ORDER_KINDS.indexOf(a.kind) - ORDER_KINDS.indexOf(b.kind));

/**
 * News of ONE order, against the list a screen has: may it be laid over that
 * list by itself? A buy and the exits it carried are written together and drawn
 * as one. So a buy that has filled is not laid in without the exits that began
 * with its fill (it would be drawn as a position with no stop), nor an exit that
 * has filled (its buy, and the other exit, ended with it), nor one whose buy the
 * list has not as held yet (it would be drawn as a stop of the asset's own). The
 * whole list, which is asked for next, brings all of them at once.
 */
export function laysAlone(order: SpotOrderView, list: readonly SpotOrderView[]): boolean {
  if (order.parentId !== null) return order.status !== "filled" && list.some((b) => b.id === order.parentId && b.held);
  return !(order.held && (order.tpPct !== null || order.slPct !== null) && !list.some((e) => e.parentId === order.id));
}

/**
 * The orders to draw on one asset's chart, newest first: those that can still
 * act, and the limit buys that have filled and are still held.
 *
 * A buy and the exits it carried are ONE order here, as the chart has them: the
 * two stand on the buy (`tpPct`, `slPct`) and never by themselves, where a
 * screen would take them for the asset's own take profit and stop. Once it has
 * filled only the ones that still stand are on it. (Its level is what the
 * gains are counted from, so a line drawn from them is where the server is
 * watching.) An exit whose buy is not in the list is drawn by itself: an order
 * that can still act is never left out.
 */
export function chartOrders(views: readonly SpotOrderView[]): ChartOrder[] {
  const held = new Set(views.filter((v) => v.held).map((v) => v.id));
  return views
    .filter((v) => v.held || (isLive(v.status) && !(v.parentId !== null && held.has(v.parentId))))
    .map((v) => {
      if (!v.held) return toChartOrder(v);
      const exits = standingExits(v.id, views);
      const standing = new Set(exits.map((e) => e.kind));
      return {
        ...toChartOrder({
          ...v,
          tpPct: standing.has("take-profit") ? v.tpPct : null,
          slPct: standing.has("stop-loss") ? v.slPct : null,
        }),
        held: {
          tokens: num(v.fill.tokens),
          usd: num(v.fill.usd),
          entryUsd: num(v.fill.priceUsd),
          exits: exits.map(({ id, kind, status, fillsItself }) => ({ id, kind, status, fillsItself })),
        },
      };
    })
    .sort((a, b) => b.at - a.at);
}
