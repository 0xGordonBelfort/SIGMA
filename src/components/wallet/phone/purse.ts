// What is in a wallet and can be sent to somebody: cash, Diamond Points, a token, an NFT.
// A Super Chat (liveroom/phone/SuperChatSheet) and a profile's Send (profile/phone/SendAny)
// are both paid with it.
//
// Founder, 2026-12-27, of Super Chats: "They should be able to send as much as they want in
// a super chat and or any type of token", "I think we should be able to send diamond pts
// inside the super chat as well"; and of Send on a profile: "send them whatever you want
// out of your wallet. Usdc, any token, any nft or diamond pts."
//
// Money is counted in dollars whatever it is sent in, as everywhere; Diamond Points are
// counted in themselves, and an NFT goes whole. Pure.

import type { Face } from "@/components/diamonds/phone/types";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { amountLabel } from "@/components/token/phone/phoneTradeMath";
import type { DiamondTier } from "@/lib/diamonds/tiers";
import type { ThesisAssetClass } from "@/lib/thesis/types";

export interface CashPay {
  kind: "cash";
  key: "cash";
  /** What there is of it, in dollars; null while that is not known. */
  has: number | null;
}
export interface PointsPay {
  kind: "points";
  key: "points";
  has: number;
}
export interface TokenPay {
  kind: "token";
  key: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  assetClass: ThesisAssetClass;
  priceUsd: number;
  /** In dollars. */
  has: number;
}
export interface NftPay {
  kind: "nft";
  key: string;
  /** "Trenchers #0214" */
  name: string;
  chain: DexChain;
  imageUrl: string | null;
  /** How it is drawn without a picture; or which of our diamonds it is. */
  face: Face | null;
  tier: DiamondTier | null;
  /** The least one of its collection costs. */
  floorUsd: number | null;
}

/** What is sent by an amount. */
export type Counted = CashPay | PointsPay | TokenPay;
export type Pay = Counted | NftPay;

export const isCounted = (pay: Pay): pay is Counted => pay.kind !== "nft";

export const payName = (pay: Pay): string => (pay.kind === "cash" ? "Cash" : pay.kind === "points" ? "Diamond pts" : pay.kind === "token" ? pay.ticker : pay.name);

/** A count of coins: "1,949", "41.7", "2.4M". */
export function coinsOf(usd: number, { priceUsd, ticker }: TokenPay): string {
  const n = usd / priceUsd;
  const count =
    !(n > 0) ? "0" : n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 100 ? Math.round(n).toLocaleString("en-US") : n >= 1 ? String(Number(n.toFixed(2))) : String(Number(n.toPrecision(3)));
  return `${count} ${ticker}`;
}

/** How much there is of it, in what it is counted in. */
export const hasText = (pay: Counted): string => (pay.has === null ? "\u2014" : pay.kind === "points" ? pay.has.toLocaleString("en-US") : usdFull(pay.has));

/** The big figure while it is typed: "$1,250", or Diamond Points without the sign. */
export const figureOf = (pay: Counted, text: string): string => (pay.kind === "points" ? amountLabel(text).slice(1) : amountLabel(text));

/** Why that much of it can't be sent; null when it can. */
export function refusal(pay: Counted, amount: number): string | null {
  if (amount <= 0) return "Enter an amount";
  if (amount < 1) return "$1 minimum";
  if (pay.has === null) return "Reading your balance";
  // To the cent, as the figure on the screen is.
  if (Math.round(amount * 100) > Math.floor(pay.has * 100 + 1e-6)) return `Not enough ${pay.kind === "cash" ? "cash" : pay.kind === "points" ? "diamond pts" : pay.ticker}`;
  return null;
}
