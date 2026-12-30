// Which chart a "$TICKER" is on (cashtag.ts).
//
// A post keeps its words and nothing more, so the coin is found by its ticker, when the tag is
// tapped. Many coins can have the same one. tagIndex settles on one of them for every ticker there
// is, and what is offered to whoever writes goes by it too: the row they pick is the chart their
// readers open.
//
//   a share            by its company's ticker ("$NVDA"), and before any coin that calls itself that
//   a coin             the most traded of its name, launched here or not
//   a perp             where no coin of its name is traded here, or only a namesake: one far
//                      smaller than what the perp is on ("$BTC" is not a meme called BTC), or
//                      less traded, where the size of the perp's coin is not known
//
// Pure; cashtag.check.ts runs it.

import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { cardOf } from "@/components/profile/phone/chartOf";
import { baseSymbol } from "@/features/perps/marketNames";
import { companyFor } from "@/lib/stocks/spotEquities";
import { isTicker } from "./cashtag";
import { linkable, tokenId, type Found, type Lists } from "./linkable";

export interface Tagged {
  /** As it is written behind the sign. */
  ticker: string;
  to: Found;
}

/** By its ticker, in small letters. */
export type TagIndex = ReadonlyMap<string, Tagged>;

const isPerp = (f: Found) => "asset" in f;
const companyOf = (f: Found) => (isPerp(f) ? null : companyFor(f.row.chain, f.row.tokenAddress));
const cap = (f: Found) => f.row.marketCapUsd ?? 0;
const traded = (f: Found) => f.row.volume24hUsd ?? 0;

/** What it is tagged by. Null for what cannot be: a name with a space in it, an NFT collection. */
function tickerOf(f: Found): string | null {
  const said = "asset" in f ? (f.asset.assetClass === "PERP" ? baseSymbol(f.asset.key).symbol : "") : (companyOf(f)?.ticker ?? f.row.symbol.trim().replace(/^\$+/, ""));
  return isTicker(said) ? said : null;
}

function oneOf(same: readonly Found[]): Found {
  const share = same.find((f) => companyOf(f) !== null);
  if (share) return share;
  const perp = same.find(isPerp);
  const [coin] = same.filter((f) => !isPerp(f)).sort((a, b) => traded(b) - traded(a));
  if (!perp || !coin) return perp ?? coin;
  const larger = cap(perp) > 0 ? cap(perp) > 2 * cap(coin) : traded(perp) > traded(coin);
  return larger ? perp : coin;
}

/** `made` says which are samples (the Demo switch): one never stands before the real one. */
export function tagIndex(lists: Lists, made: (f: Found) => boolean): TagIndex {
  const by = new Map<string, Found[]>();
  const seen = new Set<string>();
  for (const f of [...lists.launches, ...lists.stocks, ...lists.board, ...(lists.others ?? [])]) {
    const id = tokenId({ chain: f.row.chain, address: f.row.tokenAddress });
    const ticker = seen.has(id) ? null : tickerOf(f)?.toLowerCase();
    seen.add(id);
    if (!ticker) continue;
    const same = by.get(ticker);
    if (same) same.push(f);
    else by.set(ticker, [f]);
  }
  const out = new Map<string, Tagged>();
  for (const [ticker, same] of by) {
    const real = same.filter((f) => !made(f));
    const to = oneOf(real.length > 0 ? real : same);
    out.set(ticker, { ticker: tickerOf(to) ?? ticker, to });
  }
  return out;
}

/** What is offered while a tag is written: its own ticker, those that start like it, the largest
 *  first, and then what goes by that name. Before anything is typed, what traded most in a day. */
export function offered(typed: string, lists: Lists, index: TagIndex, made: (f: Found) => boolean, most = 5): Tagged[] {
  const q = typed.toLowerCase();
  const starts = q ? [...index].filter(([ticker]) => ticker.startsWith(q)).map(([, on]) => on) : [];
  starts.sort((a, b) => Number(b.ticker.toLowerCase() === q) - Number(a.ticker.toLowerCase() === q) || cap(b.to) - cap(a.to));
  const named = starts.length < most ? linkable(typed, lists).flatMap((f) => (made(f) ? [] : (index.get(tickerOf(f)?.toLowerCase() ?? "") ?? []))) : [];
  return [...new Set([...starts, ...named])].filter((on) => !made(on.to)).slice(0, most);
}

/** What the door to a chart is asked for. */
export function chartOfTag({ to }: Tagged): DoorAsk {
  if ("asset" in to) return cardOf({ ...to.asset, marketMint: `perp:${to.asset.key}` });
  const { launch, opts } = to.open();
  const { name, symbol, imageUrl, chain, tokenAddress } = to.row;
  const on = { assetClass: companyOf(to) ? ("STOCK" as const) : ("MEME" as const), name, ticker: symbol, imageUrl, chain: launch.chain ?? null, marketMint: `${chain}:${tokenAddress}` };
  return { ...cardOf(on), launch, opts };
}
