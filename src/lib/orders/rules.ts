// Spot orders: what a placement must be before it is kept. Pure: no fetch, no
// store, no clock of its own. rules.check.ts runs every rule, and
// scripts/verify-orders.ts runs `sideProblem` against the phone chart's own
// `levelProblem` over a grid, so the server and the screen can never disagree
// about which side of the price a level may stand on.
//
// THE PRICE A LEVEL IS JUDGED AGAINST IS THE SERVER'S, read from the venue
// when the order is placed. The price a browser sends is never used: a level
// that the screen allowed and the server's own reading does not is refused,
// with the server's price, so the screen can say which way to move it.

import {
  LIMIT_ORDER_LASTS_MS,
  MAX_LEVEL_USD,
  MAX_ORDER_USD,
  MAX_STOP_LOSS_PCT,
  MAX_TAKE_PROFIT_PCT,
  MIN_LEVEL_USD,
  MIN_ORDER_USD,
  MIN_STOP_LOSS_PCT,
  MIN_TAKE_PROFIT_PCT,
  SWAPS_AT_ONCE,
} from "./constants";
import { EXIT_COPY, SIZE_COPY, WALLET_NOT_YOURS, refusal } from "./copy";
import { carriedExits } from "./exits";
import {
  ONE_PER_ASSET,
  ORDER_KINDS,
  ORDER_WAITS_ABOVE,
  type OrderAsset,
  type OrderAssetKind,
  type OrderKind,
  type OrderRecord,
  type OrderRefusal,
} from "./types";

/** What a page says that can swap (types.ts `CoinWords`). */
export interface CoinSaid {
  came: { key: string; units: bigint }[];
  left: string[];
}

/** A placement with every figure checked and in its kept form. */
export interface CheckedPlacement {
  asset: OrderAsset;
  kind: OrderKind;
  levelUsd: number;
  /** What the chart showed as the level was set; null where the page did not
   *  say. Compared with the server's price, and not kept with the order. */
  seenPriceUsd: number | null;
  sizeUsd: number | null;
  sizePct: number | null;
  /** The exits a limit buy carries, to the hundredth of a percent. */
  tpPct: number | null;
  slPct: number | null;
  /** The wallet it is for, as its chain's record spells one; null on a stock. */
  wallet: string | null;
  /** Null: its page cannot swap. */
  coin: CoinSaid | null;
  /** Milliseconds, or null: good until cancelled. */
  expiresAt: number | null;
  /** The id of the order it takes the place of, or null. */
  replaces: string | null;
  /** Milliseconds, or null: the request does not say. */
  sentAt: number | null;
  /** ... and when its owner asked for it, however often it has been sent since. */
  askedAt: number | null;
  idempotencyKey: string;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; refusal: OrderRefusal };

const no = <T>(r: OrderRefusal): Checked<T> => ({ ok: false, refusal: r });

/** The shortest an end date may be from now, and the longest. */
export const MIN_EXPIRY_AHEAD_MS = 60_000;
export const MAX_EXPIRY_AHEAD_MS = 366 * 24 * 60 * 60_000;

/** No colon: the kept key is `${account}:${key}`, and that join must split
 *  one way only. */
const KEY_RE = /^[A-Za-z0-9_.-]{8,128}$/;

/** What an order's id may look like. (Whose it is, and of what, is asked of the
 *  record.) */
const ORDER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Is this a key a placement may carry? Asked before the key is looked up:
 *  nothing a request sent reaches the database unread. */
export function isPlacementKey(v: unknown): v is string {
  return typeof v === "string" && KEY_RE.test(v);
}

/** So much of a coin, in base units. */
const UNITS_RE = /^\d{1,30}$/;
const SWAP_KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const isSwapKey = (v: unknown): v is string => typeof v === "string" && SWAP_KEY_RE.test(v);

/**
 * What a page says of the swaps that it was asked for, or null: it cannot swap.
 * Undefined: that cannot be read.
 *
 * It is its owner's own word about their own money. It says how much of the coin in their
 * wallet was made of dollars, and so is made dollars again when no order needs it. That is
 * never more than the wallet holds (book.ts).
 */
export function readCoinWords(v: unknown): CoinSaid | null | undefined {
  if (!given(v)) return null;
  const { came, left } = (v ?? {}) as Record<string, unknown>;
  if (!Array.isArray(came) || !Array.isArray(left) || came.length > SWAPS_AT_ONCE || left.length > SWAPS_AT_ONCE || !left.every(isSwapKey)) return undefined;
  const ends = came.flatMap((it) => {
    const { key, units } = (it ?? {}) as Record<string, unknown>;
    return isSwapKey(key) && typeof units === "string" && UNITS_RE.test(units) ? { key, units: BigInt(units) } : [];
  });
  return ends.length === came.length ? { came: ends, left } : undefined;
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A wallet on this chain, as the chain's record spells one (an EVM address in
 *  lower case, a Solana one as it is, where the case counts); null when it is
 *  no address there. Whose it is, is asked of the record (ports.ts
 *  `knowsWallet`). */
export function walletOn(chain: string, address: string): string | null {
  if (chain === "solana") return SOLANA_ADDRESS.test(address) ? address : null;
  return EVM_ADDRESS.test(address) ? address.toLowerCase() : null;
}

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** null and undefined both mean "not given". */
const given = (v: unknown): boolean => v !== null && v !== undefined;

/** Dollars kept to the millionth, as the column keeps them. */
const toMicro = (usd: number) => Math.round(usd * 1e6) / 1e6;
/** A gain kept to the hundredth of a percent, as its column keeps it. */
const toHundredth = (pct: number) => Math.round(pct * 100) / 100;

/** Does this body ask for a take profit or a stop of the buy's own? */
export function asksForExits(body: unknown): boolean {
  const { tpPct, slPct } = (body ?? {}) as { tpPct?: unknown; slPct?: unknown };
  return given(tpPct) || given(slPct);
}

/** Does this body ask for the size an order was kept with? For a placement
 *  sent again: read as `checkPlacement` reads it, with nothing refused. */
export function asksForSize(body: unknown, kept: { sizeUsd: number | null; sizePct: number | null }): boolean {
  const { sizeUsd, sizePct } = (body ?? {}) as { sizeUsd?: unknown; sizePct?: unknown };
  if (kept.sizeUsd !== null) return !given(sizePct) && typeof sizeUsd === "number" && toMicro(sizeUsd) === kept.sizeUsd;
  return !given(sizeUsd) && (given(sizePct) ? sizePct : 100) === kept.sizePct;
}

/** ... and for the exits it was kept with? */
export function asksForSameExits(body: unknown, kept: { tpPct: number | null; slPct: number | null }): boolean {
  const { tpPct, slPct } = (body ?? {}) as { tpPct?: unknown; slPct?: unknown };
  const same = (asked: unknown, has: number | null) =>
    has === null ? !given(asked) : typeof asked === "number" && toHundredth(asked) === has;
  return same(tpPct, kept.tpPct) && same(slPct, kept.slPct);
}

/** The asset a request names, before it is put in its stored form; null when
 *  the request names none. */
export function readAsset(body: unknown): OrderAsset | null {
  if (!body || typeof body !== "object") return null;
  const a = (body as { asset?: unknown }).asset as { chain?: unknown; address?: unknown } | null | undefined;
  if (!a || typeof a !== "object") return null;
  if (typeof a.chain !== "string" || typeof a.address !== "string") return null;
  const chain = a.chain.trim();
  const address = a.address.trim();
  if (!chain || !address || chain.length > 32 || address.length > 128) return null;
  return { chain, address };
}

/** The kind a request names, or null. */
export function readKind(body: unknown): OrderKind | null {
  if (!body || typeof body !== "object") return null;
  const k = (body as { kind?: unknown }).kind;
  return typeof k === "string" && ORDER_KINDS.includes(k as OrderKind) ? (k as OrderKind) : null;
}

/**
 * Which side of the price a level may stand on. Null when it may stand; the
 * code of the refusal when it may not. A limit buy and a stop loss wait UNDER
 * the price, a limit sell and a take profit OVER it, and a level AT the price
 * does not wait at all. The phone chart's `levelProblem`, as codes.
 */
export function sideProblem(
  kind: OrderKind,
  levelUsd: number,
  priceUsd: number
): "LEVEL_NOT_UNDER_PRICE" | "LEVEL_NOT_OVER_PRICE" | null {
  if (ORDER_WAITS_ABOVE[kind]) return levelUsd > priceUsd ? null : "LEVEL_NOT_OVER_PRICE";
  return levelUsd < priceUsd ? null : "LEVEL_NOT_UNDER_PRICE";
}

/**
 * Everything about a placement that needs no price and no database: its
 * shape, its level, its size for its kind, the exits it carries, the wallet it
 * is for, its end date and its key. (What it may slip by is Sigma's to set: a
 * request that names a figure is not heard.) `assetKind` is known by now: the
 * asset was resolved first.
 */
export function checkPlacement(body: unknown, assetKind: OrderAssetKind, now: number): Checked<CheckedPlacement> {
  if (!body || typeof body !== "object") return no(refusal("INVALID_BODY"));
  const b = body as Record<string, unknown>;

  const assetIn = b.asset as { chain?: unknown; address?: unknown } | null | undefined;
  if (
    !assetIn ||
    typeof assetIn !== "object" ||
    typeof assetIn.chain !== "string" ||
    typeof assetIn.address !== "string" ||
    !assetIn.chain ||
    !assetIn.address ||
    assetIn.chain.length > 32 ||
    assetIn.address.length > 128
  ) {
    return no(refusal("INVALID_ASSET"));
  }
  const asset: OrderAsset = { chain: assetIn.chain, address: assetIn.address };

  const kind = b.kind as OrderKind;
  if (typeof kind !== "string" || !ORDER_KINDS.includes(kind)) return no(refusal("INVALID_KIND"));

  // The level as the column will KEEP it (eighteen places), so that the side
  // it is judged on a few lines from now is the side it is stored on.
  const levelIn = finite(b.levelUsd);
  const levelUsd = levelIn === null ? null : Number(levelIn.toFixed(18));
  if (levelUsd === null || !(levelUsd >= MIN_LEVEL_USD) || !(levelUsd < MAX_LEVEL_USD)) {
    return no(refusal("INVALID_LEVEL"));
  }
  const seenPriceUsd = given(b.seenPriceUsd) ? finite(b.seenPriceUsd) : null;
  if (given(b.seenPriceUsd) && (seenPriceUsd === null || !(seenPriceUsd > 0))) return no(refusal("INVALID_BODY"));
  const sentAt = given(b.sentAt) ? finite(b.sentAt) : null;
  if (given(b.sentAt) && sentAt === null) return no(refusal("INVALID_BODY"));
  const askedAt = given(b.askedAt) ? finite(b.askedAt) : null;
  if (given(b.askedAt) && askedAt === null) return no(refusal("INVALID_BODY"));

  // ── Size, by kind ──
  const hasUsd = given(b.sizeUsd);
  const hasPct = given(b.sizePct);
  const usdIn = hasUsd ? finite(b.sizeUsd) : null;
  const pctIn = hasPct ? finite(b.sizePct) : null;
  if ((hasUsd && usdIn === null) || (hasPct && pctIn === null)) return no(refusal("INVALID_SIZE"));

  const usdProblem = (usd: number): OrderRefusal | null => {
    if (!(usd >= MIN_ORDER_USD)) return refusal("INVALID_SIZE", { message: SIZE_COPY.tooSmall });
    if (!(usd <= MAX_ORDER_USD)) return refusal("INVALID_SIZE", { message: SIZE_COPY.tooLarge });
    return null;
  };
  // A WHOLE percent. The engines sell whole percents (usePhoneTrade.ts rounds
  // the share it is given), so an order kept at 12.5% would sell 13%, and one
  // at 0.4% nothing at all. Refused, not rounded: what is kept is what sells.
  const pctProblem = (pct: number): OrderRefusal | null =>
    Number.isInteger(pct) && pct >= 1 && pct <= 100 ? null : refusal("INVALID_SIZE", { message: SIZE_COPY.badShare });

  let sizeUsd: number | null = null;
  let sizePct: number | null = null;
  if (kind === "limit-buy") {
    // A buy spends dollars. There is no position to take a share of.
    if (usdIn === null || hasPct) return no(refusal("INVALID_SIZE", { message: SIZE_COPY.buyNeedsDollars }));
    const p = usdProblem(usdIn);
    if (p) return no(p);
    sizeUsd = toMicro(usdIn);
  } else if (kind === "limit-sell") {
    if (hasUsd === hasPct) return no(refusal("INVALID_SIZE", { message: SIZE_COPY.sellNeedsOne }));
    if (usdIn !== null) {
      const p = usdProblem(usdIn);
      if (p) return no(p);
      sizeUsd = toMicro(usdIn);
    } else {
      const p = pctProblem(pctIn as number);
      if (p) return no(p);
      sizePct = pctIn as number;
    }
  } else {
    // A take profit and a stop loss sell a share of whatever is held when
    // they fill: all of it unless the owner said less.
    if (hasUsd) return no(refusal("INVALID_SIZE", { message: SIZE_COPY.exitIsAShare }));
    if (pctIn === null) sizePct = 100;
    else {
      const p = pctProblem(pctIn);
      if (p) return no(p);
      sizePct = pctIn;
    }
  }

  // ── The take profit and the stop a limit buy carries ──
  // Settled here in full, so that nothing can stand in their way once the buy
  // has filled: a level that could not be kept then would be a stop that its
  // owner believes in and that does not exist.
  let tpPct: number | null = null;
  let slPct: number | null = null;
  if (asksForExits(b)) {
    const bad = (message: string) => no<CheckedPlacement>(refusal("INVALID_EXITS", { message }));
    if (kind !== "limit-buy") return bad(EXIT_COPY.buysOnly);
    if (given(b.tpPct)) {
      const p = finite(b.tpPct);
      tpPct = p === null ? Number.NaN : toHundredth(p);
      if (!(tpPct >= MIN_TAKE_PROFIT_PCT && tpPct <= MAX_TAKE_PROFIT_PCT)) return bad(EXIT_COPY.badTakeProfit);
    }
    if (given(b.slPct)) {
      const p = finite(b.slPct);
      slPct = p === null ? Number.NaN : toHundredth(p);
      if (!(slPct >= MIN_STOP_LOSS_PCT && slPct <= MAX_STOP_LOSS_PCT)) return bad(EXIT_COPY.badStopLoss);
    }
    for (const exit of carriedExits({ kind, levelUsd, tpPct, slPct })) {
      if (!(exit.levelUsd >= MIN_LEVEL_USD) || !(exit.levelUsd < MAX_LEVEL_USD)) return no(refusal("INVALID_EXITS"));
    }
  }

  // ── The wallet it is for ──
  // What pays for a launch, and what holds it, is a wallet: the one its page
  // trades with. A stock is paid for from the balance, whichever is named.
  let wallet: string | null = null;
  if (assetKind === "launch") {
    const said = typeof b.wallet === "string" ? b.wallet.trim() : "";
    if (!said) return no(refusal("NO_WALLET"));
    wallet = walletOn(asset.chain, said);
    if (wallet === null) return no(refusal("WALLET_NOT_LINKED", { message: WALLET_NOT_YOURS }));
  }

  const coin = readCoinWords(b.coin);
  if (coin === undefined) return no(refusal("INVALID_BODY"));

  // ── End date ──
  // A limit order that is given none ends by itself after a while; a take
  // profit and a stop loss stand until they are cancelled.
  let expiresAt: number | null = ONE_PER_ASSET[kind] ? null : now + LIMIT_ORDER_LASTS_MS;
  if (given(b.expiresAt)) {
    const t =
      typeof b.expiresAt === "number" ? b.expiresAt : typeof b.expiresAt === "string" ? Date.parse(b.expiresAt) : NaN;
    if (!Number.isFinite(t) || t < now + MIN_EXPIRY_AHEAD_MS || t > now + MAX_EXPIRY_AHEAD_MS) {
      return no(refusal("INVALID_EXPIRY"));
    }
    expiresAt = Math.floor(t);
  }

  // ── The order it takes the place of ──
  const replaces = given(b.replaces) ? b.replaces : null;
  if (replaces !== null && !(typeof replaces === "string" && ORDER_ID_RE.test(replaces))) return no(refusal("INVALID_BODY"));

  // ── The caller's key ──
  if (!isPlacementKey(b.idempotencyKey)) return no(refusal("INVALID_KEY"));

  return {
    ok: true,
    value: { asset, kind, levelUsd, seenPriceUsd, sizeUsd, sizePct, tpPct, slPct, wallet, coin, expiresAt, replaces, sentAt, askedAt, idempotencyKey: b.idempotencyKey },
  };
}

// ── What its owner has asked for since ──
// A request that finds no answer is sent again, for as long as two minutes. In
// that time its owner may have thought again, on this page or on another, and
// the one that arrives last is not the one they asked for last. So an order
// keeps when its owner last ASKED for something of it: to have it placed, or to
// have it taken down. Both stores ask these two as they write.
//
// The times are compared as they are, with nothing allowed for two clocks that
// disagree: two taps close together are nearly always one page's, which gives
// them in the order they were made (client.ts `tapTime`). Two devices know the
// server's clock to about a second, and on a slow line to a few. Of two taps on
// two of them closer together than that, the later one can be told that the
// order has changed since.

/** A take profit or a stop, and another of its kind that is or was the asset's
 *  own: has its owner asked for anything of that one later than for this one?
 *  Then this is the older wish of the two. */
export function askedAgain(order: Pick<OrderRecord, "askedAt">, other: Pick<OrderRecord, "askedAt">): boolean {
  return other.askedAt > order.askedAt;
}

/** A limit order, and the one that it names, whose place it was to take: has
 *  that one been changed already, or been taken down later than this one was
 *  asked for? Placed all the same, it would stand beside the other change, or
 *  bring back what its owner has given up. (One that ended by itself, or was
 *  taken down before, says nothing of the kind.) */
export function changedSince(order: Pick<OrderRecord, "askedAt">, named: Pick<OrderRecord, "askedAt" | "closeReason">): boolean {
  return named.closeReason === "replaced" || (named.closeReason === "user" && askedAgain(order, named));
}

/** The last check of a placement: its level against the price the SERVER
 *  just read. */
export function checkSide(kind: OrderKind, levelUsd: number, priceUsd: number): OrderRefusal | null {
  const code = sideProblem(kind, levelUsd, priceUsd);
  return code ? refusal(code, { priceUsd }) : null;
}

