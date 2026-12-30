// Spot orders: the take profit and the stop a limit buy carries. Pure.
// exits.check.ts runs it, and scripts/verify-orders.ts holds the levels to the
// phone drawer's own (orderMath.ts `gainLevel`).
//
// Founder, 2026-12-24: a limit order can carry its own take profit and stop
// loss, so that once it fills the trade goes on as its owner planned it.
//
// ── WHAT THEY ARE ──
// Two gains in percent on the price the order buys at. While the buy waits
// they are two figures on it: nothing watches them, because there is nothing
// to sell. WHEN THE BUY'S FILL IS WRITTEN THEY BECOME TWO ORDERS, in that same
// transaction (both stores), so there is no moment in which the buy has filled
// and its stop does not exist, and no way for one to be written without the
// other. A buy that never fills, or whose fill could not be proved, starts
// neither.
//
// From then on each is a take profit or a stop loss like any other: watched,
// made ready, slid and proved by the same code. Five things set them apart:
//
//   • SIZE. They sell what THAT buy brought in, in tokens, and not a share of
//     whatever is held: its owner may have held some before. And the asset's own
//     pair, and a limit sell, leave them what is theirs: EACH PLAN SELLS ONLY
//     ITS OWN TOKENS (`setAside`, and funds.ts `ownTokens`).
//   • PLACE. They stand beside the asset's own take profit and stop (one of
//     each per asset, "each sells the whole position"). Neither pair takes the
//     other's place, and clearing one leaves the other.
//   • PARTNER. They are each other's: when one fills the other is cancelled.
//     The asset's own two stand, unless that sale left nothing at all.
//   • WALLET. They are for the wallet that made the buy. (Any other order is
//     for the one it was placed for.)
//   • END. They are given no end date, whatever date the buy had.
//
// A level already passed when they begin (the price fell on through the stop
// while the buy was being made) is not refused: it is simply reached, at the
// watcher's next two sightings. That is what a stop is for.
//
// ── WHEN THEY END ──
// With the buy, which is HELD from its fill on (`isHeld`) until it is put away
// (`putAwayAt`): when one of them has sold it; when an order has sold
// EVERYTHING (`sellsAll`), which leaves them nothing to sell; or when their
// owner puts the buy away. What an owner sells by hand the server does not
// see: the page that sold it puts the buy away.
//
// The asset's own take profit and stop end with a sale that left nothing too,
// whichever order made it (`overWith`): they are for the position, and it is
// gone. But not while a buy OUTLIVES that sale (`outlives`): one that is held in
// another of the owner's wallets, or was made since. That is what they are for
// then. (Sold by hand, the page takes them down.) A buy that is being made as
// that sale is written may be one, and nobody can say so yet: they stand until
// it is known what became of it, and are asked about again then
// (`salesToAskAgain`).
//
// A buy can be PROVED after such a sale though it was made before it (its
// browser was closed, or a node was slow). It is then over as it fills, and
// starts nothing: a stop set on tokens that are gone would come ready on
// whatever its owner buys next (`goneWith`, asked by both stores both ways).

import { FOUND_TRADE_ALL_OF_IT, MAX_LEVEL_USD, REQUEST_RUNS_MS } from "./constants";
import type { NewOrder } from "./ports";
import { ONE_PER_ASSET, ORDER_SIDE, type OrderKind, type OrderRecord, type TradeSize } from "./types";

export type ExitKind = Extract<OrderKind, "take-profit" | "stop-loss">;

/** The two, and which of a buy's figures each one is. */
const EXITS: readonly { kind: ExitKind; gain: "tpPct" | "slPct" }[] = [
  { kind: "take-profit", gain: "tpPct" },
  { kind: "stop-loss", gain: "slPct" },
];

/** The price a gain on a buy's level comes to, as the column keeps it. */
export function exitLevel(levelUsd: number, gainPct: number): number {
  return Number((levelUsd * (1 + gainPct / 100)).toFixed(18));
}

/** What a limit buy carries: each exit's kind, its gain and its level. Empty
 *  for a buy that carries none, and for every other kind. */
export function carriedExits(
  order: Pick<OrderRecord, "kind" | "levelUsd" | "tpPct" | "slPct">
): { kind: ExitKind; gainPct: number; levelUsd: number }[] {
  if (order.kind !== "limit-buy") return [];
  return EXITS.flatMap(({ kind, gain }) => {
    const gainPct = order[gain];
    return gainPct === null ? [] : [{ kind, gainPct, levelUsd: exitLevel(order.levelUsd, gainPct) }];
  });
}

/** The key an exit is kept under: one of each kind to a buy, for good, by the
 *  key's own unique rule. No caller's key can spell it: those begin with an
 *  account's id and hold one colon (rules.ts). */
export function exitKey(parentId: string, kind: ExitKind): string {
  return `exit:${parentId}:${kind}`;
}

/** So few whole tokens, or so many, that their column could not keep them. */
const LEAST_TOKENS = 1e-18;
const MOST_TOKENS = 1e21;
const over = (n: number | null): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const keepable = (n: number | null): n is number => over(n) && n >= LEAST_TOKENS && n <= MOST_TOKENS;

/** A count of tokens to the eighteen places the column keeps, or null where it
 *  could not keep it. */
export function countOf(tokens: number): number | null {
  const kept = Number.isFinite(tokens) ? Number(tokens.toFixed(18)) : null;
  return keepable(kept) ? kept : null;
}

/** How many tokens a buy that filled brought in: as its proof gave them, or,
 *  where it gave none, the order's dollars at the price seen nearest to the
 *  trade, to the eighteen places the column keeps. Null when neither can be
 *  said. */
export function boughtTokens(
  filled: Pick<OrderRecord, "sizeUsd" | "levelUsd" | "filledTokens" | "filledPriceUsd" | "triggeredPriceUsd">
): number | null {
  if (keepable(filled.filledTokens)) return filled.filledTokens;
  const at = [filled.filledPriceUsd, filled.triggeredPriceUsd, filled.levelUsd].find(over);
  return over(filled.sizeUsd) && at !== undefined ? countOf(filled.sizeUsd / at) : null;
}

/** Is this a limit buy that has filled, of something that can be sold again
 *  here? A stock's is over once it has filled: Sigma has no way to sell one, so
 *  a card that stayed up to offer it would offer nothing, for ever. */
export function wasBought(o: Pick<OrderRecord, "assetKind" | "kind" | "status">): boolean {
  return o.kind === "limit-buy" && o.assetKind === "launch" && o.status === "filled";
}

/** ... and has it not been put away? A trade that is held, as far as the
 *  server knows. */
export function isHeld(o: Pick<OrderRecord, "assetKind" | "kind" | "status" | "putAwayAt">): boolean {
  return wasBought(o) && o.putAwayAt === null;
}

/** The wallet that a buy's tokens went to: the one its proof names, or else the
 *  one its slide said it traded with, or else the one it was placed for. */
export const boughtBy = (buy: Pick<OrderRecord, "filledWallet" | "fillWallet" | "wallet">): string | null =>
  buy.filledWallet ?? buy.fillWallet ?? buy.wallet;

/**
 * How many of the tokens in a wallet belong to a plan of their own: what limit
 * buys brought in there, of those that have a take profit or a stop of theirs
 * standing. Nothing else sells these. (A buy that has none left is part of the
 * position, like anything that was bought by hand.)
 * `live`: the account's live orders on ONE asset. One list and no second, so a
 * fill that lands between two looks cannot be missed by both. An exit whose
 * wallet nobody knows is counted wherever it is asked about: too few are sold
 * then, and never another plan's.
 */
export function setAside(live: readonly Pick<OrderRecord, "parentId" | "sizeTokens" | "wallet">[], wallet: string | null): number {
  // A buy's two exits are for the same tokens: they count once.
  const bought = new Map<string, number>();
  for (const o of live) {
    if (o.parentId === null || o.sizeTokens === null) continue;
    if (o.wallet !== null && wallet !== null && o.wallet !== wallet) continue;
    bought.set(o.parentId, Math.max(bought.get(o.parentId) ?? 0, o.sizeTokens));
  }
  return [...bought.values()].reduce((sum, tokens) => sum + tokens, 0);
}

/** Did this fill leave nothing of the asset in the wallet it was made from?
 *  Its proof says so, whatever the order asked for: a stop on one buy's tokens
 *  sells everything when the rest was sold by hand before it. Where the proof
 *  cannot say, an order for the whole position is taken to have, unless its
 *  slide was told to leave some there. */
export function sellsAll(order: Pick<OrderRecord, "kind" | "sizePct" | "fillTokens">, size: Pick<TradeSize, "shareLeft"> | null | undefined): boolean {
  if (ORDER_SIDE[order.kind] !== "sell") return false;
  const left = size?.shareLeft ?? null;
  return left === null ? order.sizePct === 100 && order.fillTokens === null : leftNothing(left);
}

/** Is this one FOR everything there is, and no buy's own? Whatever a slide before it
 *  has sold, it can only sell what is left: nothing that nobody knows of that slide
 *  keeps Sigma from making it (service.ts `begin`). */
export const ofEverything = (o: Pick<OrderRecord, "kind" | "parentId" | "sizePct">): boolean =>
  ORDER_SIDE[o.kind] === "sell" && o.parentId === null && o.sizePct === 100;

/** So little of a holding that it is none: what a sale of "everything" leaves
 *  behind, in dust. */
export const leftNothing = (share: number): boolean => share <= 1 - FOUND_TRADE_ALL_OF_IT;

/** Two fills of one account on one asset: is what this buy brought in gone
 *  with that sale? It is, if the sale left nothing, was made after the buy,
 *  and was made from the wallet the buy went to, as far as both are known. (A
 *  sale of everything in one wallet says nothing of what is in another.) */
export function goneWith(
  buy: Pick<OrderRecord, "filledAt" | "filledWallet">,
  sale: Pick<OrderRecord, "soldAll" | "filledAt" | "filledWallet">
): boolean {
  if (!sale.soldAll || sale.filledAt === null || buy.filledAt === null) return false;
  if (sale.filledAt <= buy.filledAt) return false;
  return buy.filledWallet === null || sale.filledWallet === null || buy.filledWallet === sale.filledWallet;
}

/** ... and the other way about: is this a buy of theirs that a sale of
 *  everything has NOT taken? One that is held in another wallet, or was made
 *  since. Or one that is being made right now, whenever its slide began: its
 *  trade may be made after that sale all the same, and it is held as soon as it
 *  is proved. (Of tokens bought by hand the server knows nothing.) */
export function outlives(
  buy: Pick<OrderRecord, "id" | "assetKind" | "kind" | "status" | "putAwayAt" | "filledAt" | "filledWallet">,
  sale: Pick<OrderRecord, "parentId" | "soldAll" | "filledAt" | "filledWallet">
): boolean {
  if (isHeld(buy)) return buy.id !== sale.parentId && !goneWith(buy, sale);
  return buy.kind === "limit-buy" && buy.assetKind === "launch" && buy.status === "filling";
}

/** The asset's own take profit or stop, and a sale by another of the account's
 *  orders there: has it anything left to sell? Not where that sale left nothing
 *  and was made after it was placed; unless a buy of theirs outlives that sale,
 *  which both stores ask beside this. (They are for the position, whoever sells
 *  it. One placed since is for what its owner has bought since. And a limit
 *  sell is for a price and not for a position: that one stands.) */
export function overWith(
  order: Pick<OrderRecord, "kind" | "parentId" | "createdAt">,
  sale: Pick<OrderRecord, "soldAll" | "filledAt">
): boolean {
  return ONE_PER_ASSET[order.kind] && order.parentId === null && sale.soldAll && sale.filledAt !== null && sale.filledAt > order.createdAt;
}

/** ... and one that is mid-slide as that sale is written is left alone, and
 *  asked about when its slide comes to nothing: by the sales that were written
 *  since the slide began. (One from before was asked about then, and left it
 *  standing: a buy outlived it, or was being made. If that one comes to nothing
 *  while THIS slide goes on, the order stands over nothing till its owner takes
 *  it down. It can only ring. Asked about every sale there ever was, it would
 *  be taken down where its owner has put a buy away and holds its tokens.) */
export function overMeanwhile(
  order: Pick<OrderRecord, "kind" | "parentId" | "createdAt" | "fillStartedAt">,
  sale: Pick<OrderRecord, "soldAll" | "filledAt" | "closedAt">
): boolean {
  return overWith(order, sale) && sale.closedAt !== null && sale.closedAt >= (order.fillStartedAt ?? 0) - REQUEST_RUNS_MS;
}

/** A slide has come to its end (`slid`: its order, as that was written). Can the
 *  asset's own take profit and stop have been left standing because of it? By a
 *  sale of everything that was written while a buy was being made. Or by one
 *  that was written while a buy was held which THIS sale, proved only now, had
 *  sold by then. So now that it is known, both stores ask about them once more:
 *  by the sales written since the time that this gives, which is when the slide
 *  began. Null: there is nothing to ask. (Of a buy that may have traded nobody
 *  knows yet, and they go on standing.) */
export function salesToAskAgain(
  slid: Pick<OrderRecord, "assetKind" | "kind" | "status" | "soldAll" | "attention" | "fillStartedAt">
): number | null {
  const buy = slid.kind === "limit-buy" && slid.assetKind === "launch";
  const known = slid.status === "filled" ? buy || slid.soldAll : buy && slid.attention === null;
  return known ? Math.max(0, (slid.fillStartedAt ?? 0) - REQUEST_RUNS_MS) : null;
}

/**
 * The orders a filled limit buy starts, ready to be kept; none for any other
 * order. `filled` is the order AS ITS FILL WAS WRITTEN. It never throws, and
 * gives only what a store can keep: a fill is never refused over what comes
 * after it. (Every level was settled when the buy was placed, rules.ts.)
 */
export function exitsOf(filled: OrderRecord): NewOrder[] {
  const tokens = boughtTokens(filled);
  if (tokens === null || !wasBought(filled)) return [];
  const carried = carriedExits(filled).filter(({ levelUsd }) => over(levelUsd) && levelUsd < MAX_LEVEL_USD);
  return carried.map(({ kind, levelUsd }) => ({
    userId: filled.userId,
    assetKind: filled.assetKind,
    chain: filled.chain,
    evmChainId: filled.evmChainId,
    cluster: filled.cluster,
    address: filled.address,
    label: filled.label,
    kind,
    levelUsd,
    sizeUsd: null,
    payMostRaw: null,
    swappedRaw: null,
    sizePct: null,
    sizeTokens: tokens,
    tpPct: null,
    slPct: null,
    parentId: filled.id,
    slippageBps: filled.slippageBps,
    wallet: boughtBy(filled),
    askedAt: filled.askedAt,
    placedPriceUsd: [filled.filledPriceUsd, filled.triggeredPriceUsd].find(over) ?? filled.levelUsd,
    sharesPerToken: filled.sharesPerToken,
    // A reading from before the buy was made is no news about what it bought.
    placedPriceAt: filled.filledAt ?? filled.updatedAt,
    // What its owner allowed for this buy is for its exits too (permit/grants.ts).
    executor: filled.executor === "notify" ? "notify" : "signer",
    expiresAt: null,
  }));
}
