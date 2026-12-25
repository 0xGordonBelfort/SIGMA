// Which token the phone token page's tabs are about, and the addresses they
// read. Pure: no React, no fetch.
//
// Four kinds, because four different things are on record:
//   demo     a sample token: nothing is read, everything is made up (tabSamples)
//   launch   launched on Sigma: its own ledger and its own tape
//   stock    on the stock registry: the market feed, and buys in dollars
//   outside  any other token: the market feed

import { CHAINS, ROBINHOOD_NETWORK } from "@/lib/wallets/chains";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import type { SigmaChain } from "@/lib/wallets/chains";
import type { TapeKey } from "@/lib/marketTokens/tokenFeed";
import { thesisSubjectId, type ThesisAssetClass } from "@/lib/thesis/types";
import type { ThesisOrder, TradeFilter } from "./tabMath";

export interface TabToken {
  kind: "demo" | "launch" | "stock" | "outside";
  /** The market feed's name for its chain: "bsc", never "bnb". */
  chain: string;
  address: string;
}

const query = (t: TabToken) => new URLSearchParams({ chain: t.chain, address: t.address }).toString();
const launchPath = (t: TabToken) => `/api/launchpad/${encodeURIComponent(t.address)}`;

/** A launch with a ledger of its own to replay. Robinhood Chain's trades are
 *  not kept anywhere yet, so its launches are read as every other token is,
 *  from who holds it on the chain. */
export const hasLedger = (t: TabToken): boolean => t.kind === "launch" && t.chain === "solana";

/** What a sample token has no address for: nothing about it is read. */
const of = (t: TabToken, url: string): string | null => (t.kind === "demo" ? null : url);

export const thesesUrl = (t: TabToken) => of(t, `/api/theses/by-token?${query(t)}`);
/** The theses on something with no address: a perp, an NFT collection. */
export const subjectThesesUrl = (a: { assetClass: ThesisAssetClass; key: string }) =>
  `/api/theses/by-token?${new URLSearchParams({ subject: thesisSubjectId(a.assetClass, a.key) })}`;
export const membersUrl = (t: TabToken, who: "everyone" | "following") => of(t, `/api/market-tokens/members?${query(t)}&who=${who}`);
export const holdersUrl = (t: TabToken) => of(t, `${launchPath(t)}/holders`);
export const closedUrl = (t: TabToken) => of(t, `${launchPath(t)}/holders/closed`);
export const tapeUrl = (t: TabToken) =>
  of(t, t.kind === "launch" ? `${launchPath(t)}/trades?limit=60&window=24h` : `/api/market-tokens/trades?${query(t)}`);
/** A launch's buys and sells over one window, with no more of the tape than
 *  the route insists on. */
export const tallyUrl = (t: TabToken, over: TapeKey) => of(t, `${launchPath(t)}/trades?limit=1&window=${over}`);
export const factsUrl = (t: TabToken) => of(t, `/api/market-tokens/about?${query(t)}`);

/** Every holder of the token, on its chain's own explorer. Null for a chain
 *  the app has no explorer for.
 *
 *  A launch is on the network Sigma is set to; any other token is on the real
 *  one, whatever that setting says. */
export function holdersPage(t: TabToken): string | null {
  if (t.kind === "demo") return null;
  const own = t.kind === "launch";
  if (t.chain === "solana") {
    return `https://explorer.solana.com/address/${encodeURIComponent(t.address)}/largest${own ? EXPLORER_CLUSTER_PARAM : ""}`;
  }
  if (t.chain === "robinhood") {
    const host = own && ROBINHOOD_NETWORK === "testnet" ? "explorer.testnet" : "explorer.mainnet";
    return `https://${host}.chain.robinhood.com/token/${encodeURIComponent(t.address)}?tab=holders`;
  }
  const at = (CHAINS as Partial<Record<string, (typeof CHAINS)[SigmaChain]>>)[t.chain]?.explorerTxUrl;
  return at ? `${at.replace(/tx\/$/, "")}token/${encodeURIComponent(t.address)}#balances` : null;
}

export const THESIS_ORDERS: readonly { key: ThesisOrder; label: string }[] = [
  { key: "newest", label: "Newest" },
  { key: "top", label: "Top" },
  { key: "following", label: "Following" },
];
export const TRADE_FILTERS: readonly { key: TradeFilter; label: string }[] = [
  { key: "all", label: "All trades" },
  { key: "buy", label: "Buys" },
  { key: "sell", label: "Sells" },
];
