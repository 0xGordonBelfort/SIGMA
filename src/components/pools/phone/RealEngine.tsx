"use client";

// The reader's own wallet behind a pool's Add and Take out, and behind Swap: what
// there is to put in, why it cannot go yet, and the hands that move it (poolMoney.ts
// and swapMoney.ts have the steps).
//
// The wallet, its cash and its gates are the token page's (usePhoneTrade) for the same
// coin, so nothing here says otherwise than its Buy does.

import { useMemo, type ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { Tv2TokenProvider } from "@/components/launchpad/tradeViewV2/tokenContext";
import { usePhoneTrade, type PhoneTrade } from "@/components/token/phone/usePhoneTrade";
import type { Address } from "@/lib/evm/evmTradeCore";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { useReferrerWallet } from "@/lib/solana/useReferrerWallet";
import { useSigma } from "@/lib/solana/useSigma";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { getConnection } from "@/lib/solanaConfig";
import { addBy, takeOutBy, type PoolEngine, type SwapEngine } from "./engine";
import { once } from "./oneAtATime";
import { units } from "./poolMath";
import type { Wallet } from "./poolMoney";
import { robinhoodClient, robinhoodSend, robinhoodWallet } from "./robinhoodPool";
import { solanaWallet } from "./solanaPool";
import { stockSwap } from "./stockSwap";
import { swapBy } from "./swapMoney";
import { HOMES, type Pool, type PoolCoin, type PoolHome } from "./types";

/** The wallet on each network. Null until there is one. */
function useWallets(): Record<PoolHome, Wallet | null> {
  const dex = useSigmaDex();
  const sigma = useSigma();
  const referrer = useReferrerWallet();
  const { linkedWallets, sendEvmEoaTransaction } = usePrivySnapshot();
  const owner = dex.walletAddress;
  const account = findEmbeddedWallet(linkedWallets, "ethereum")?.address as Address | undefined;
  const sponsored = evmSponsorshipEnabled();
  return {
    robinhood: account
      ? robinhoodWallet((token) => {
          const own = { client: robinhoodClient(), curve: launchpadAddress(), token, account, sponsored };
          return { ...own, send: robinhoodSend(sendEvmEoaTransaction, own) };
        }, sponsored)
      : null,
    solana: owner ? solanaWallet({ connection: getConnection(), dex, sigma, owner, referrer }) : null,
  };
}

/** A pool and a swap take the SOL or the ETH that is in the wallet, and nothing beside
 *  it. */
const inWallet = ({ walletUsd, availableUsd }: PhoneTrade): number | null => (walletUsd === undefined ? availableUsd : walletUsd);

/** Dollars of SOL or ETH that can go, with what the network's fees need held back. */
function spendable(trade: PhoneTrade, home: PoolHome, nativeUsd: number | null): number | null {
  const usd = inWallet(trade);
  return usd === null || nativeUsd === null ? null : Math.max(0, usd - HOMES[home].keep * nativeUsd);
}

/** What stays behind of what a sale brings, for the network's own fees: as much as there
 *  is too little of besides. */
function keptOf(trade: PhoneTrade, wallet: Wallet | null, home: PoolHome, nativeUsd: number | null): bigint {
  const usd = inWallet(trade);
  if (!wallet || usd === null || nativeUsd === null) return 0n;
  const has = units(usd / nativeUsd, HOMES[home].decimals);
  return has < wallet.keep ? wallet.keep - has : 0n;
}

const LOADING = "Your wallet is still loading: try again in a moment.";

/** What is inside trades the way the coin's own page does. */
function OnCoin({ coin: { launch }, children }: { coin: PoolCoin; children: ReactNode }) {
  const demo = useDemoMode();
  const token = useMemo(() => entryToTv2Token(terminalEntryFromLaunch(launch, demo)), [launch, demo]);
  return <Tv2TokenProvider value={token}>{children}</Tv2TokenProvider>;
}

export interface RealEngineProps {
  pool: Pool;
  coins: readonly PoolCoin[];
  children: (engine: PoolEngine) => ReactNode;
}

function ForPool({ pool, coins, children }: RealEngineProps) {
  const { coin, nativeUsd } = pool;
  const trade = usePhoneTrade(null, coin.priceUsd);
  const wallet = useWallets()[coin.home];
  const kept = keptOf(trade, wallet, coin.home, nativeUsd);
  return children({
    cashUsd: spendable(trade, coin.home, nativeUsd),
    kept,
    gate: (what) => trade.gate(what === "add" ? "buy" : "sell"),
    deposit: trade.deposit,
    add: async (plan, at, inHand) =>
      wallet
        ? once(`add ${coin.key}`, () => addBy(wallet.hands(pool), { pool, coins, sell: wallet.sell, kept, inHand }, plan, at))
        : { ok: false, message: `Nothing was added. ${LOADING}` },
    takeOut: async (pct, at) =>
      wallet ? once(`out ${coin.key}`, () => takeOutBy(wallet.hands(pool), pool, pct, at)) : { ok: false, message: `Nothing was taken out. ${LOADING}` },
  });
}

export const RealEngine = (props: RealEngineProps) => (
  <OnCoin coin={props.pool.coin}>
    <ForPool {...props} />
  </OnCoin>
);

export interface RealSwapProps {
  /** The coin that is bought, or the one that is sold for cash. */
  coin: PoolCoin;
  buys: boolean;
  nativeUsd: number | null;
  children: (engine: SwapEngine) => ReactNode;
}

function ForSwap({ coin, buys, nativeUsd, children }: RealSwapProps) {
  const trade = usePhoneTrade(coin.stock ?? null, coin.priceUsd);
  const wallet = useWallets()[coin.home];
  if (coin.stock) return children(stockSwap(coin, trade, buys));
  return children({
    cashUsd: spendable(trade, coin.home, nativeUsd),
    kept: keptOf(trade, wallet, coin.home, nativeUsd),
    gate: trade.gate(buys ? "buy" : "sell"),
    deposit: trade.deposit,
    swap: async (ask) => (wallet ? swapBy(wallet, ask) : { ok: false, message: `Nothing was swapped. ${LOADING}` }),
  });
}

export const RealSwap = (props: RealSwapProps) => (
  <OnCoin coin={props.coin}>
    <ForSwap {...props} />
  </OnCoin>
);
