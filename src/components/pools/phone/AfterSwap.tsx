"use client";

// What a swap ends with: the screen a buy or a sell of the coin ends with on its own
// page (TradeDone), with its diamonds and the thesis that can be written on it.

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CashSeedPad } from "@/components/token/phone/CashSeedPad";
import { ratioNow } from "@/components/token/phone/phoneTokenMath";
import { entryAfterTrade } from "@/components/token/phone/phoneTradeMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { thesesUrl } from "@/components/token/phone/tabToken";
import { TradeDone } from "@/components/token/phone/TradeDone";
import type { TradeDone as Done } from "@/components/token/phone/usePhoneTrade";
import { usePositionEntry } from "@/components/token/phone/usePositionEntry";
import { useAtRead } from "@/components/token/phone/useRead";
import { useTokenTargets } from "@/components/token/phone/useTokenTarget";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { launchBuyTrade, stockBuyTrade } from "@/lib/thesis/postTradeAssets";
import type { PoolCoin } from "./types";

export interface AfterSwapProps {
  /** The coin that was bought, or the one that was sold for cash. */
  coin: PoolCoin;
  done: Done;
  /** A practice run's, or a sample's: nothing was sent, and nothing is posted. */
  practice: boolean;
  onClose: () => void;
}

export function AfterSwap({ coin, done, practice, onClose }: AfterSwapProps) {
  const { key: mint, home: chain, sample, stock, ticker, name, imageUrl, priceUsd: priceNow, capUsd: capNow } = coin;
  const asset = useMemo(() => {
    if (stock) return stockBuyTrade(stock, done.id).asset;
    const trade = launchBuyTrade({ mint, ticker, chain, id: done.id });
    return { ...trade.asset, name, imageUrl };
  }, [stock, mint, ticker, chain, name, imageUrl, done]);
  const recorded = usePositionEntry({ chain, address: mint, enabled: !practice, sig: done.id });
  const capThen = useAtRead(recorded, capNow);
  const entry = entryAfterTrade({
    side: done.side,
    usd: done.usd,
    priceNow,
    recorded: recorded && { ...recorded, avgRatio: ratioNow(recorded.avgRatio, capThen, capNow) },
  });
  // Once the records have a position sold out they hold no entry for it any more.
  const [soldAt, setSoldAt] = useState<number | null>(null);
  if (done.side === "sell" && soldAt === null && entry !== null) setSoldAt(entry);
  const targets = useTokenTargets(mint);
  const { balance } = useLedgerBalance();
  const cash = balance ? microUsdToDisplay(balance.available) : null;
  return createPortal(
    <>
      <TradeDone
        done={done}
        title={ticker}
        asset={asset}
        imageUrl={imageUrl}
        marketMint={asset.key}
        thesesFrom={thesesUrl({ kind: stock ? "stock" : sample ? "demo" : "launch", chain, address: mint })}
        priceNow={priceNow}
        capNow={capNow}
        savedTargets={targets.targets}
        onTarget={(next, kind) => (next ? targets.save(next) : targets.clear(kind))}
        entryUsd={done.side === "sell" ? soldAt : entry}
        practice={practice}
        seedPad={(seed) => <CashSeedPad asset={asset} cash={cash} capNow={capNow} priceNow={priceNow} {...seed} />}
        onClose={onClose}
      />
      <ScrollLock />
    </>,
    document.body
  );
}
