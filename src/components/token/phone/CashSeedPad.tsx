"use client";

// The buy screen as a market is seeded on it where there is no token page behind it:
// on the "+" of the bottom bar, and after a swap. It is paid from the reader's cash.

import { ArtImg } from "@/components/ui/ArtImg";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { chainSign } from "@/lib/marketTokens/chainSign";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import { BuyKeypad } from "./BuyKeypad";
import { SEED_AMOUNTS, SEED_MAX_USD, SEED_MIN_USD } from "./phoneTradeMath";
import type { PhoneTrade } from "./usePhoneTrade";
import t from "./phoneTrade.module.css";

/** A seed is not a trade of the token on the screen. */
const NOT_A_TRADE = async () => ({ status: "handled" }) as const;

export function CashSeedPad({
  asset,
  cash,
  capNow,
  priceNow,
  move = null,
  onClose,
  confirm,
}: {
  asset: PromptAsset;
  /** Dollars there are to seed with. Null while not known. */
  cash: number | null;
  capNow: number | null;
  priceNow: number | null;
  move?: number | null;
  onClose: () => void;
  confirm: (usd: number) => Promise<boolean>;
}) {
  const trade: PhoneTrade = {
    kind: "stock",
    gate: () => null,
    availableUsd: cash,
    maxBuyUsd: cash,
    heldTokens: null,
    heldUsd: null,
    canSell: false,
    deposit: () => openFundingSheet(),
    buy: NOT_A_TRADE,
    sell: NOT_A_TRADE,
  };
  return (
    <BuyKeypad
      side="buy"
      trade={trade}
      title={asset.ticker}
      logo={asset.imageUrl ? <ArtImg src={asset.imageUrl} /> : <span className={t.padLogoBlank}>{asset.ticker.slice(0, 1).toUpperCase()}</span>}
      plate={<ChainCorner chain={chainSign(asset)} size={18} />}
      capUsd={capNow}
      priceUsd={priceNow ?? 0}
      move={move}
      onClose={onClose}
      onDone={() => {}}
      seed={{ min: SEED_MIN_USD, max: SEED_MAX_USD, amounts: SEED_AMOUNTS, confirm }}
    />
  );
}
