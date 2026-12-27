"use client";

// The pools there are, what can be swapped, and what the reader has of both.
//
// The coins are Sigma's own launches, off the list every board of theirs reads,
// which has the last day's trading in it. What is in a pool and in the reader's
// wallet is read off its own network, and so is the price of a coin that is held, or
// that the list has no price for. With the Demo switch on the samples stand among
// them.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { practiceOn } from "@/components/token/phone/practice";
import { useRead } from "@/components/token/phone/useRead";
import { useWalletMoved } from "@/components/token/phone/walletMoved";
import type { Address } from "@/lib/evm/evmTradeCore";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { launchTradeChain } from "@/lib/launchpad/tradeChainGuard";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { usePrivySdkStatus, usePrivySnapshot, useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { getConnection } from "@/lib/solanaConfig";
import { robinhoodCurves, robinhoodHoldings, robinhoodPools, solanaCurves, solanaHoldings, solanaPools, type FoundCurves, type FoundPools, type Holdings } from "./chainPools";
import { inDollars, priced, tradeFeeBps, worth, type PoolSides } from "./poolMath";
import { robinhoodClient } from "./robinhoodPool";
import type { PracticeMoney, SampleMoney } from "./sampleEngine";
import { SAMPLE_CASH_USD, samplePools } from "./samples";
import type { Pool, PoolCoin, PoolHome } from "./types";

export interface PoolMarket {
  pools: readonly Pool[];
  /** Everything that can be swapped, a pool with us or not. */
  coins: readonly PoolCoin[];
  /** The first answer has not come yet. */
  waiting: boolean;
  failed: boolean;
  /** The same of what the reader has in the pools. */
  mine: { waiting: boolean; failed: boolean };
  reload: () => void;
  sample: SampleMoney;
  /** What one ETH, and one SOL, costs. Null until it is known. */
  prices: Readonly<Record<PoolHome, number | null>>;
}

const LAUNCHES_MS = 45_000;
const SIDES_MS = 15_000;
/** How long after the first, the second and every later read that got nothing. */
const RETRY_MS = [4_000, 12_000, 30_000];
const NO_POOLS: FoundPools = new Map();
const NO_CURVES: FoundCurves = new Map();
const NOTHING: Holdings = { coins: new Map(), shares: new Map() };

interface Network {
  /** Of the coins that have left their curve. */
  pools: (left: readonly string[]) => Promise<FoundPools>;
  curves: (coins: readonly string[]) => Promise<FoundCurves>;
  holdings: (owner: string, all: readonly string[], pools: FoundPools) => Promise<Holdings>;
}

const NETWORK: Record<PoolHome, Network> = {
  robinhood: {
    pools: async (left) => {
      const launchpad = launchpadAddress();
      return launchpad && left.length > 0 ? robinhoodPools(robinhoodClient(), launchpad, left) : NO_POOLS;
    },
    curves: async (coins) => {
      const launchpad = launchpadAddress();
      return launchpad ? robinhoodCurves(robinhoodClient(), launchpad, coins) : NO_CURVES;
    },
    holdings: async (owner, all, pools) => (launchpadAddress() ? robinhoodHoldings(robinhoodClient(), owner as Address, all, pools) : NOTHING),
  },
  solana: {
    pools: async (left) => (isDexConfigured() && left.length > 0 ? solanaPools(getConnection(), left) : NO_POOLS),
    curves: (coins) => solanaCurves(getConnection(), coins),
    holdings: (owner, all, pools) => solanaHoldings(getConnection(), owner, all, pools),
  },
};

interface Answer<T> {
  data: T | null;
  failed: boolean;
  again: () => void;
}

/** What `read` answers, again whenever it changes and, with `every`, that often while the
 *  page is in view. The last answer stands until there is another, or until it is about
 *  something else (`of`). */
function useAnswer<T>(of: string, read: (() => Promise<T>) | null, every = 0): Answer<T> {
  const [state, setState] = useState<{ of: string; data: T | null; failed: boolean }>({ of, data: null, failed: false });
  const [turn, setTurn] = useState(0);
  const shown = state.of === of ? state : { of, data: null, failed: false };
  if (shown !== state) setState(shown);
  useEffect(() => {
    if (!read) return;
    let live = true;
    let timer = 0;
    let lost = 0;
    const askIn = (ms: number) => {
      timer = window.setTimeout(() => (document.hidden ? askIn(ms) : ask()), ms);
    };
    const ask = () => {
      read().then(
        (data) => {
          if (!live) return;
          lost = 0;
          setState({ of, data, failed: false });
          if (every > 0) askIn(every);
        },
        () => {
          if (!live) return;
          setState((was) => (was.of === of ? { ...was, failed: true } : was));
          askIn(RETRY_MS[Math.min(lost++, RETRY_MS.length - 1)]);
        }
      );
    };
    ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [of, read, every, turn]);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  return { data: shown.data, failed: shown.failed, again };
}

/** One network's pools, and what the reader's wallet has there. */
function useNetwork(home: PoolHome, coins: readonly PoolCoin[], owner: string | null) {
  const here = useMemo(() => coins.filter((one) => one.home === home), [coins, home]);
  const readPools = useCallback(() => NETWORK[home].pools(here.filter((one) => one.launch.phase === "graduated").map((one) => one.key)), [home, here]);
  const pools = useAnswer(home, readPools);
  // Without the pools, what is held of the coins is still worth knowing.
  const at = pools.data ?? (pools.failed ? NO_POOLS : null);
  const readHoldings = useMemo(() => (owner && at ? () => NETWORK[home].holdings(owner, here.map((one) => one.key), at) : null), [home, here, owner, at]);
  const holdings = useAnswer(owner ?? "", readHoldings);
  const held = holdings.data?.coins;
  const readCurves = useMemo(() => {
    const asks = here.filter((one) => one.launch.phase !== "graduated" && (one.priceUsd === null || (held?.get(one.key) ?? 0n) > 0n)).map((one) => one.key);
    return asks.length > 0 ? () => NETWORK[home].curves(asks) : null;
  }, [home, here, held]);
  const curves = useAnswer(home, readCurves);
  return { pools, holdings, curves };
}

/** The reader's wallet on each network: the one its trades are signed by. `known`
 *  is false until that is settled. */
function useOwners(): Record<PoolHome, { address: string | null; known: boolean }> {
  const { address: solana } = useSigmaWallet();
  const { status } = useSigmaSessionWallet();
  const sdk = usePrivySdkStatus();
  const { linkedWallets, ready } = usePrivySnapshot();
  const robinhood = findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? null;
  const signedOut = status === "no-session";
  return {
    robinhood: { address: robinhood, known: robinhood !== null || signedOut || ready || sdk === "failed" || sdk === "disabled" },
    solana: { address: solana, known: solana !== null || (status !== "idle" && status !== "loading") },
  };
}

/** What a coin trades on as it stands: its pool with us, or its curve. Null for cash,
 *  and until it is read. A sample, and a pool on a practice run, is as the run left it. */
export function useSides(coin: PoolCoin | null, market: PoolMarket, on: boolean): PoolSides | null {
  const { key = "", home, sample } = coin ?? {};
  const pool = market.pools.find((one) => one.coin.key === key);
  const inHand = sample || (pool !== undefined && market.sample.move !== null);
  const left = coin?.launch.phase === "graduated";
  const read = useMemo(() => {
    if (!on || !home || inHand) return null;
    const { pools, curves } = NETWORK[home];
    return async () => (left ? (await pools([key])).get(key)?.sides : (await curves([key])).get(key)) ?? null;
  }, [on, home, key, inHand, left]);
  const { data, again } = useAnswer(key, read, SIDES_MS);
  useWalletMoved(again);
  return (inHand ? null : data) ?? pool?.sides ?? null;
}

/** A launch as something to swap. Null for one that is not trading, or that neither
 *  network's trades can take. */
function coinOf(launch: FakeSigmaLaunch): PoolCoin | null {
  const chain = launchTradeChain(launch.mint);
  if (chain === null || launch.phase === "presale" || (chain === "evm" && !launchpadAddress())) return null;
  const coin = {
    key: launch.mint,
    home: chain === "evm" ? ("robinhood" as const) : ("solana" as const),
    sample: false,
    pooled: false,
    ticker: launch.ticker,
    name: launch.name,
    imageUrl: launch.logoUrl ?? launch.imageUrl,
    priceUsd: launch.priceUsd > 0 ? launch.priceUsd : null,
    capUsd: launch.marketCapUsd > 0 ? launch.marketCapUsd : null,
    held: null,
    heldUsd: null,
    launch,
  };
  return { ...coin, feeBps: tradeFeeBps(coin) };
}

/** Sigma's launches, with their pools and what is held of them. */
function useLaunched(on: boolean, prices: PoolMarket["prices"]): Omit<PoolMarket, "sample" | "prices"> {
  const list = useRead<{ launches?: FakeSigmaLaunch[] }>(on ? "/api/launchpad/live" : null, LAUNCHES_MS);
  const launched = useMemo(() => (list.data?.launches ?? []).flatMap((launch) => coinOf(launch) ?? []), [list.data]);
  const owners = useOwners();
  const robinhood = useNetwork("robinhood", launched, on ? owners.robinhood.address : null);
  const solana = useNetwork("solana", launched, on ? owners.solana.address : null);
  const networks = [
    { ...robinhood, owner: owners.robinhood },
    { ...solana, owner: owners.solana },
  ];
  const { coins, pools } = useMemo(() => {
    const pools: Pool[] = [];
    const coins = launched.map((one): PoolCoin => {
      const { home, key } = one;
      const at = home === "robinhood" ? robinhood : solana;
      // Nobody signed in holds nothing; a wallet that was not read is not known.
      const none = owners[home].address === null && owners[home].known ? 0n : null;
      const held = at.holdings.data?.coins.get(key) ?? none;
      const coin = priced({ ...one, held, heldUsd: worth(held, home, one.priceUsd) }, at.curves.data?.get(key) ?? null, prices[home]);
      const found = at.pools.data?.get(key);
      if (!found) return coin;
      const pool = inDollars(
        { ...found, coin, id: key, mine: at.holdings.data?.shares.get(key) ?? none, volumeUsd: one.launch.volumeUsd24h, bornAt: Date.parse(one.launch.launchedAt) },
        prices[home]
      );
      pools.push(pool);
      return pool.coin;
    });
    return { coins, pools };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each read's answer, and not the object around it
  }, [launched, robinhood.pools.data, robinhood.holdings.data, robinhood.curves.data, solana.pools.data, solana.holdings.data, solana.curves.data, owners.robinhood.address, owners.robinhood.known, owners.solana.address, owners.solana.known, prices]);

  const again = [robinhood.pools.again, robinhood.holdings.again, solana.pools.again, solana.holdings.again];
  useWalletMoved(() => again.forEach((one) => one()));
  const { reload } = list;
  return {
    coins,
    pools,
    waiting: list.loading || (on && networks.some((one) => one.pools.data === null && !one.pools.failed)),
    failed: list.failed || (on && networks.some((one) => one.pools.data === null && one.pools.failed)),
    mine: {
      waiting: on && networks.some((one) => !one.owner.known || (one.owner.address !== null && one.holdings.data === null && !one.holdings.failed)),
      failed: on && networks.some((one) => one.owner.address !== null && one.holdings.data === null && one.holdings.failed),
    },
    reload: () => {
      reload();
      again.forEach((one) => one());
    },
  };
}

/** `drawn`: the samples alone, with the Demo switch off as well (the preview page). */
export function usePools(drawn = false): PoolMarket {
  const demo = useDemoMode() || drawn;
  const { price: solUsd } = useNativeUsd("solana");
  const { price: ethUsd } = useNativeUsd("robinhood");
  const prices = useMemo(() => ({ robinhood: ethUsd, solana: solUsd }), [ethUsd, solUsd]);
  const [practice, setPractice] = useState(false);
  useEffect(() => setPractice(practiceOn()), []);
  const [moved, setMoved] = useState<PracticeMoney>({ cashUsd: SAMPLE_CASH_USD, held: {}, pools: {} });
  const samples = useMemo(() => (demo ? samplePools(prices) : []), [demo, prices]);
  const real = useLaunched(!drawn, prices);
  // What a practice run has moved lies over all of it, so nothing on one is sent.
  const { pools, coins } = useMemo(() => {
    const holding = (one: PoolCoin) => {
      const held = moved.held[one.key];
      return held === undefined ? one : { ...one, held, heldUsd: worth(held, one.home, one.priceUsd) };
    };
    const pools = [...samples, ...real.pools].map((one) => {
      const pool = moved.pools[one.coin.key];
      const coin = holding(one.coin);
      return pool === undefined && coin === one.coin ? one : inDollars({ ...one, ...pool, coin }, one.nativeUsd);
    });
    const pooled = new Map(pools.map((one) => [one.coin.key, one.coin]));
    return { pools, coins: [...samples.map((one) => one.coin), ...real.coins].map((one) => pooled.get(one.key) ?? holding(one)) };
  }, [samples, real.pools, real.coins, moved]);
  return { ...real, pools, coins, prices, sample: { cashUsd: moved.cashUsd, move: practice ? setMoved : null } };
}
