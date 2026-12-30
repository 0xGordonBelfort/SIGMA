// Self-check for the decisions behind a price read and behind "what is this
// asset" (pricesDecide.ts): every branch, with states written by hand, and
// every clock moved by hand.
// Run:
//   npx tsx src/lib/orders/server/pricesDecide.check.ts
// No chain, no feed, no database. The real market-feed reader
// (src/lib/stocks/stockPrices.ts) is run too, on answers made up here.
import { createRequire } from "node:module";
import { poolSpotPriceX18 } from "@/lib/evm/evmTradeCore";
import { EVM_STOCK_TOKENS, allSpotEquities } from "@/lib/stocks/spotEquities";
import {
  CONFIRM_AFTER_MS,
  CONFIRM_WITHIN_MS,
  MAX_PRICE_AGE_MS,
  STOCK_CONFIRM_AFTER_MS,
  SWEEP_EVERY_MS,
  SWEEP_JITTER_MS,
} from "../constants";
import { evaluateOrder, type WatchedOrder } from "../evaluate";
import type { PricedAsset } from "../ports";
import { robinhoodPoolSpotEthFromX18 } from "../spot";
import { assetKey, type PriceGap, type PriceRead } from "../types";
import {
  CHAIN_BEHIND_MS,
  MARKED_STOCK_CHAINS,
  OPEN_MARGIN_SECONDS,
  READ_MEMO_MS,
  RATE_AGREE_FRACTION,
  RATE_COMPARE_EVERY_MS,
  RATE_DOUBT_KEPT_MS,
  RATE_JUMP_FRACTION,
  RATE_MEMORY_MS,
  RATE_SECOND_ANSWER_MS,
  RATE_STOPPED_MS,
  SHARES_MEMO_MS,
  STOCK_FRESH_MS,
  assemblePriceReader,
  chainReadingTime,
  createRateCheck,
  createStockReader,
  decideEvmLaunch,
  decideSolanaLaunch,
  errorKind,
  evmGapBeforeReading,
  evmPoolOf,
  forEachLimited,
  inChunks,
  normalizeAsset,
  notOpenYet,
  priceRead,
  resolveFromRecords,
  settleWithin,
  solanaGapBeforeReading,
  usdWithin,
  type EvmLaunchFacts,
  type EvmMarketView,
  type EvmPoolView,
  type MarkedStockChain,
  type ReadClocks,
  type SolanaHere,
  type SolanaLaunchFacts,
  type SolanaMarketView,
  type SolanaPoolView,
  type VenueSpot,
} from "./pricesDecide";

let pass = 0;
let fail = 0;
/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said and no error. */
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, detail = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const gapOf = (v: VenueSpot | PriceRead): string => (v.ok ? "PRICED" : v.gap);
const isGap = (v: VenueSpot | PriceRead, g: PriceGap["gap"]) => !v.ok && v.gap === g;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Address = `0x${string}`;
const TEN18 = 10n ** 18n;

async function main() {
  // ─────────────────────────── the small things ───────────────────────────
  {
    check("a failure is named by its code", errorKind({ code: "TIMEOUT", message: "https://node.example/?api-key=SECRET timed out" }) === "TIMEOUT");
    check("or by its class", errorKind(new TypeError("fetch failed: https://node.example/?api-key=SECRET")) === "TypeError");
    check("a numeric code is a name too", errorKind({ code: -32005 }) === "-32005");
    check(
      "and never by its message, whatever it is",
      [errorKind(new Error("https://node.example/?api-key=SECRET")), errorKind("https://x/?k=SECRET"), errorKind({ code: "has spaces and a key=SECRET" }), errorKind(null)].every(
        (k) => !/SECRET|https?:/.test(k) && k.length > 0
      )
    );

    const fine = await settleWithin(async () => 7, 1_000);
    check("a read that answers is its answer", fine.ok && fine.value === 7);
    const threw = await settleWithin(async () => {
      throw Object.assign(new Error("boom https://x/?key=SECRET"), { code: "E_NODE" });
    }, 1_000);
    check("a read that throws is 'failed', with its kind and not its message", !threw.ok && threw.why === "failed" && threw.kind === "E_NODE");
    const sync = await settleWithin(() => {
      throw new RangeError("not even a promise");
    }, 1_000);
    check("a read that throws before it starts is 'failed' too", !sync.ok && sync.why === "failed" && sync.kind === "RangeError");
    const slow = await settleWithin(() => sleep(200).then(() => 1), 20);
    check("a read that has not answered in time is 'late'", !slow.ok && slow.why === "late");
    let started = false;
    const none = await settleWithin(async () => {
      started = true;
      return 1;
    }, 0);
    check("with no time left the read is not started at all", !none.ok && none.why === "late" && !started);

    // A coin's rate for whoever has only so long (a proof): a figure or nothing.
    const said = [
      await usdWithin(async () => ({ ok: true, usd: 200 }), 1_000),
      await usdWithin(async () => ({ ok: true, usd: 200, oneAnswer: true }), 1_000),
      await usdWithin(async () => ({ ok: false, detail: "nobody knows" }), 1_000),
      await usdWithin(async () => {
        throw new Error("boom");
      }, 1_000),
      await usdWithin(() => sleep(200).then(() => ({ ok: true, usd: 200 })), 20),
    ];
    check("a rate that is known in time is its figure, and any other is none", show(said) === show([200, 200, null, null, null]), show(said));

    check("nineteen at a time", show(inChunks([...Array(40).keys()], 19).map((c) => c.length)) === "[19,19,2]");
    check("nothing chunks to nothing", inChunks([], 19).length === 0);
    check("a size of nothing is a size of one", inChunks([1, 2], 0).length === 2);

    let running = 0;
    let most = 0;
    const done: number[] = [];
    await forEachLimited([...Array(25).keys()], 4, async (n) => {
      running += 1;
      most = Math.max(most, running);
      await sleep(1 + (n % 3));
      running -= 1;
      done.push(n);
    });
    check("every item is done, and never more than four at once", done.length === 25 && new Set(done).size === 25 && most === 4, `most ${most}`);
    await forEachLimited([], 4, async () => {
      throw new Error("never called");
    });
    check("no items, no work", true);
  }

  // ─────────────────────────── is the market open ───────────────────────────
  const T0 = 1_800_000_000; // seconds
  {
    const opens = BigInt(T0);
    // With the chain's clock: both clocks, and the chain opens AT its second.
    check("long open on both clocks: open", !notOpenYet(opens, { wallSeconds: T0 + 3_600, chainSeconds: T0 + 3_599 }));
    check("both clocks exactly at the opening time: open, as the program has it", !notOpenYet(opens, { wallSeconds: T0, chainSeconds: T0 }));
    check(
      "a market that opens the moment it is made is open at once (no margin where the chain's clock is read)",
      !notOpenYet(opens, { wallSeconds: T0 + 0.4, chainSeconds: T0 })
    );
    check(
      "the chain's clock one second short, whatever the server's says: closed",
      notOpenYet(opens, { wallSeconds: T0 + 3_600, chainSeconds: T0 - 1 })
    );
    check("the server's clock one second short, whatever the chain's says: closed", notOpenYet(opens, { wallSeconds: T0 - 1, chainSeconds: T0 + 100 }));
    // Without it: the server's clock alone, and the boundary fails closed.
    check("no chain clock, the server's clock AT the opening time: closed", notOpenYet(opens, { wallSeconds: T0, chainSeconds: null }));
    check("no chain clock, inside the margin: closed", notOpenYet(opens, { wallSeconds: T0 + OPEN_MARGIN_SECONDS - 0.001, chainSeconds: null }));
    check("no chain clock, at the margin: open", !notOpenYet(opens, { wallSeconds: T0 + OPEN_MARGIN_SECONDS, chainSeconds: null }));
    check(
      "a clock that is not a number opens nothing",
      notOpenYet(opens, { wallSeconds: Number.NaN, chainSeconds: T0 + 100 }) && notOpenYet(opens, { wallSeconds: T0 + 3_600, chainSeconds: Number.NaN }) && notOpenYet(opens, { wallSeconds: Number.NaN, chainSeconds: null })
    );
    check("the margin is real and small", OPEN_MARGIN_SECONDS >= 5 && OPEN_MARGIN_SECONDS <= 60);
  }

  // ─────────────────────────── a Solana launch ───────────────────────────
  const LAUNCHPAD = "LaunchpadProgram1111111111111111111111111111";
  const MINT = "So1anaMintOfTheLaunch111111111111111111sigma";
  const HERE: SolanaHere = { cluster: "devnet", launchpadReady: true, launchpadProgram: LAUNCHPAD, dexReady: true, tokenDecimals: 6 };
  const OPEN: ReadClocks = { wallSeconds: T0, chainSeconds: T0 - 1 };
  const OPENING_PRICE = 30 / 1_073_000_000;

  const solMarket = (over: Partial<SolanaMarketView> = {}): SolanaMarketView => ({
    mint: MINT,
    launchMode: 0,
    virtualSol: 30_000_000_000n,
    virtualToken: 1_073_000_000_000_000n,
    status: "active",
    finalized: false,
    migrated: false,
    tradingStartsAt: BigInt(T0 - 3_600),
    ...over,
  });
  const solPool = (over: Partial<SolanaPoolView["pool"]> = {}, isQuotePool = false): SolanaPoolView => ({
    pool: { tokenMint: MINT, solReserves: 85_000_000_000n, tokenReserves: 206_900_000_000_000n, graduated: true, ...over },
    isQuotePool,
  });
  const solFacts = (over: Partial<SolanaLaunchFacts> = {}, market: Partial<SolanaMarketView> = {}): SolanaLaunchFacts => ({
    mint: MINT,
    market: { owner: LAUNCHPAD, snapshot: solMarket(market) },
    quoteConfigHasData: false,
    mintDecimals: 6,
    pool: null,
    ...over,
  });
  const sol = (f: SolanaLaunchFacts, here: SolanaHere = HERE, clocks = OPEN) => decideSolanaLaunch(f, here, clocks);
  const MOVED = { status: "graduated", finalized: true, migrated: true } as const;

  {
    // Before anything is read.
    check("an order of another cluster: wrong network", solanaGapBeforeReading({ cluster: "mainnet-beta" }, HERE)?.gap === "wrong-network");
    check("an order with no cluster on it: wrong network", solanaGapBeforeReading({ cluster: null }, HERE)?.gap === "wrong-network");
    check(
      "no launchpad on this deployment: unreachable",
      solanaGapBeforeReading({ cluster: "devnet" }, { ...HERE, launchpadReady: false })?.gap === "unreachable"
    );
    check(
      "the wrong cluster is said before the missing launchpad",
      solanaGapBeforeReading({ cluster: "mainnet-beta" }, { ...HERE, launchpadReady: false })?.gap === "wrong-network"
    );
    check("this cluster, with a launchpad: go and read", solanaGapBeforeReading({ cluster: "devnet" }, HERE) === null);

    // 1. Is there a market.
    check("no account at the market's address: no market", isGap(sol(solFacts({ market: null })), "no-market"));
    check(
      "an account of the right shape under ANOTHER owner: no market",
      isGap(sol(solFacts({ market: { owner: "SomeOtherProgram11111111111111111111111111", snapshot: solMarket() } })), "no-market")
    );
    check("the launchpad's account that does not read as a market: no market", isGap(sol(solFacts({ market: { owner: LAUNCHPAD, snapshot: null } })), "no-market"));
    check("a market that records another mint: no market", isGap(sol(solFacts({}, { mint: "AnotherMint1111111111111111111111111111sigma" })), "no-market"));

    // 2. Paired.
    check("its quote config holds data: paired market", isGap(sol(solFacts({ quoteConfigHasData: true })), "paired-market"));
    check(
      "paired is said even for a paired market that has moved to a pool",
      isGap(sol(solFacts({ quoteConfigHasData: true, pool: solPool() }, MOVED)), "paired-market")
    );

    // 3. Presale.
    check("a fixed raise still raising: presale", isGap(sol(solFacts({}, { launchMode: 1 })), "presale"));
    check("a fixed raise that filled and waits to graduate: still presale", isGap(sol(solFacts({}, { launchMode: 1, finalized: true })), "presale"));
    check(
      "a fixed raise that graduated and has not moved: between venues",
      isGap(sol(solFacts({}, { launchMode: 1, status: "graduated", finalized: true })), "between-venues")
    );
    {
      const v = sol(solFacts({ pool: solPool() }, { launchMode: 1, ...MOVED }));
      check("a fixed raise that graduated into its pool is priced from the pool", v.ok && v.source === "solana-pool", gapOf(v));
    }
    {
      const v = sol(solFacts({}, { launchMode: 2 }));
      check("a whitelisted curve is a curve, and has the curve's price", v.ok && v.source === "solana-curve" && v.spotNative === OPENING_PRICE, gapOf(v));
    }

    // 4. Not open yet.
    check("opens in an hour: not open yet", isGap(sol(solFacts({}, { tradingStartsAt: BigInt(T0 + 3_600) })), "not-open-yet"));
    check(
      "open by the server's clock and one second short on the chain's: not open yet",
      isGap(sol(solFacts({}, { tradingStartsAt: BigInt(T0) })), "not-open-yet")
    );
    check(
      "the chain's clock not read, and the server's only just there: not open yet",
      isGap(sol(solFacts({}, { tradingStartsAt: BigInt(T0) }), HERE, { wallSeconds: T0 + 1, chainSeconds: null }), "not-open-yet")
    );
    {
      const v = sol(solFacts({}, { tradingStartsAt: BigInt(T0) }), HERE, { wallSeconds: T0, chainSeconds: T0 });
      check("opened this very second on both clocks: on its curve", v.ok && v.source === "solana-curve", gapOf(v));
    }
    check(
      "open by the server's clock and not by the chain's: not open yet",
      isGap(sol(solFacts({}, { tradingStartsAt: BigInt(T0 - 60) }), HERE, { wallSeconds: T0, chainSeconds: T0 - 61 }), "not-open-yet")
    );
    check(
      "a paired market that is not open says paired (the lasting reason first)",
      isGap(sol(solFacts({ quoteConfigHasData: true }, { tradingStartsAt: BigInt(T0 + 3_600) })), "paired-market")
    );

    // 5. Moved to its pool.
    {
      const v = sol(solFacts({ pool: solPool() }, MOVED));
      const byHand = 85 / 206_900_000;
      check("moved to its pool: the pool's reserves, 85 SOL over 206.9 million tokens", v.ok && v.source === "solana-pool" && v.spotNative === byHand, show(v));
    }
    {
      // The curve's reserves are still on the market, at the price it
      // graduated at. They must never be what is read.
      const frozen = { virtualSol: 115_005_359_056n, virtualToken: 279_900_000_000_000n };
      const priced = sol(solFacts({ pool: solPool({ solReserves: 10_000_000_000n }) }, { ...MOVED, ...frozen }));
      check("the pool's price is the pool's, not the curve's last", priced.ok && priced.spotNative === 10 / 206_900_000);
      check("moved, and no pool can be read: between venues, NOT the curve", isGap(sol(solFacts({ pool: null }, { ...MOVED, ...frozen })), "between-venues"));
    }
    check("moved to a pool paired against another token: paired market", isGap(sol(solFacts({ pool: solPool({}, true) }, MOVED)), "paired-market"));
    check("a pool the launchpad never seeded: between venues", isGap(sol(solFacts({ pool: solPool({ graduated: false }) }, MOVED)), "between-venues"));
    check("a pool with no SOL in it: between venues", isGap(sol(solFacts({ pool: solPool({ solReserves: 0n }) }, MOVED)), "between-venues"));
    check("a pool with no tokens in it: between venues", isGap(sol(solFacts({ pool: solPool({ tokenReserves: 0n }) }, MOVED)), "between-venues"));
    check(
      "a pool recorded for another token: unreachable, not priced",
      isGap(sol(solFacts({ pool: solPool({ tokenMint: "AnotherMint1111111111111111111111111111sigma" }) }, MOVED)), "unreachable")
    );
    check("moved, and no pool program on this deployment: unreachable", isGap(sol(solFacts({ pool: solPool() }, MOVED), { ...HERE, dexReady: false }), "unreachable"));

    // 6. Between venues.
    check("sold out, waiting to graduate: between venues", isGap(sol(solFacts({}, { finalized: true })), "between-venues"));
    check("graduated, waiting to move: between venues", isGap(sol(solFacts({}, { status: "graduated", finalized: true })), "between-venues"));
    check(
      "a pool that already exists does not price a market that has not moved to it",
      isGap(sol(solFacts({ pool: solPool() }, { status: "graduated", finalized: true })), "between-venues")
    );
    check("marked moved with no graduation on record: between venues", isGap(sol(solFacts({}, { migrated: true })), "between-venues"));

    // 7. On its curve.
    {
      const v = sol(solFacts());
      check("on its curve: the virtual reserves, 30 SOL over 1.073 billion tokens", v.ok && v.source === "solana-curve" && v.spotNative === OPENING_PRICE, show(v));
    }
    check(
      "a pool somebody opened early does not price a market still on its curve",
      (() => {
        const v = sol(solFacts({ pool: solPool({ solReserves: 1n, tokenReserves: 1n }) }));
        return v.ok && v.source === "solana-curve" && v.spotNative === OPENING_PRICE;
      })()
    );
    check(
      "an account at the quote-config address with no data in it does not make a SOL market a paired one",
      sol(solFacts({ quoteConfigHasData: false })).ok
    );
    check("a curve whose reserves read as nothing: unreachable, never zero", isGap(sol(solFacts({}, { virtualSol: 0n })), "unreachable") && isGap(sol(solFacts({}, { virtualToken: 0n })), "unreachable"));
    {
      const v = sol(solFacts({ mintDecimals: null }));
      check("the token's own account could not be read: unreachable, and it says so", !v.ok && v.gap === "unreachable" && v.detail.includes("could not be read"), show(v));
    }
    check("a token with nine decimals is not priced as if it had six", isGap(sol(solFacts({ mintDecimals: 9 })), "unreachable"));
    check("nor is one in a pool", isGap(sol(solFacts({ mintDecimals: 9, pool: solPool() }, MOVED)), "unreachable"));
    check(
      "the decimals are not what turns a presale or a closed market away",
      isGap(sol(solFacts({ mintDecimals: 9 }, { launchMode: 1 })), "presale") && isGap(sol(solFacts({ mintDecimals: null }, { finalized: true })), "between-venues")
    );
  }

  // ─────────────────────────── a Robinhood launch ───────────────────────────
  const TOKEN = `0x${"ab".repeat(20)}` as Address;
  const POOL = `0x${"cd".repeat(20)}` as Address;
  const ZERO = `0x${"0".repeat(40)}` as Address;
  const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as Address;
  const EVM_OPENING = 1.482352941176470588 / 1_073_000_000;

  const evmMarket = (over: Partial<EvmMarketView> = {}): EvmMarketView => ({
    token: TOKEN,
    virtualQuote: 1_482_352_941_176_470_588n,
    virtualToken: 1_073_000_000n * TEN18,
    realTokenReserves: 793_100_000n * TEN18,
    graduated: false,
    finalized: false,
    migrated: false,
    pool: ZERO,
    tradingStartsAt: BigInt(T0 - 3_600),
    ...over,
  });
  /** A pool as the reader hands it over: the state, and what the trade
   *  core's own poolSpotPriceX18 says of it. */
  const evmPool = (over: Partial<Omit<EvmPoolView, "spotX18">> = {}): EvmPoolView => {
    const state = { token: TOKEN, quoteAsset: ZERO, seeded: true, reserveQuote: 4_200_000_000_000_000_000n, reserveToken: 206_900_000n * TEN18, ...over };
    return { ...state, spotX18: poolSpotPriceX18(state) };
  };
  const evmFacts = (over: Partial<EvmLaunchFacts> = {}): EvmLaunchFacts => ({ token: TOKEN, market: evmMarket(), pool: null, ...over });
  const evm = (f: EvmLaunchFacts, clocks = OPEN) => decideEvmLaunch(f, clocks);
  const EVM_MOVED = { graduated: true, finalized: true, migrated: true, pool: POOL, realTokenReserves: 0n } as const;

  {
    const here = { chainId: 46630, launchpad: `0x${"11".repeat(20)}` };
    check("an order of the other Robinhood network: wrong network", evmGapBeforeReading({ evmChainId: 4663 }, here)?.gap === "wrong-network");
    check("an order with no network on it: wrong network", evmGapBeforeReading({ evmChainId: null }, here)?.gap === "wrong-network");
    check("no launchpad on this deployment: unreachable", evmGapBeforeReading({ evmChainId: 46630 }, { ...here, launchpad: null })?.gap === "unreachable");
    check("this network, with a launchpad: go and read", evmGapBeforeReading({ evmChainId: 46630 }, here) === null);

    check("the curve has no market for it: no market", isGap(evm(evmFacts({ market: null })), "no-market"));
    check("a market that names another token: no market", isGap(evm(evmFacts({ market: evmMarket({ token: POOL }) })), "no-market"));
    {
      const v = evm(evmFacts({ token: TOKEN.toUpperCase().replace("0X", "0x"), market: evmMarket() }));
      check("the same address in another case is the same token", v.ok, gapOf(v));
    }

    // Moved to its pool.
    check("not moved: there is no pool to read", evmPoolOf(evmMarket()) === null && evmPoolOf(evmMarket({ pool: POOL })) === null);
    check("moved, with a pool on record: that pool", evmPoolOf(evmMarket(EVM_MOVED)) === POOL);
    check("moved, with the zero address on record: no pool", evmPoolOf(evmMarket({ ...EVM_MOVED, pool: ZERO })) === null);
    {
      const v = evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool() }));
      const byHand = 4.2 / 206_900_000;
      check("moved to its pool: 4.2 ETH over 206.9 million tokens", v.ok && v.source === "robinhood-pool" && v.spotNative === byHand, show(v));
    }
    check("moved to a pool priced in another token: paired market", isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ quoteAsset: USDG }) })), "paired-market"));
    check(
      "paired is said even of a pool that is not seeded yet",
      isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ quoteAsset: USDG, seeded: false }) })), "paired-market")
    );
    check("a pool not seeded yet: between venues", isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ seeded: false }) })), "between-venues"));
    check("a pool with no ETH in it: between venues", isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ reserveQuote: 0n }) })), "between-venues"));
    check("a pool with no tokens in it: between venues", isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ reserveToken: 0n }) })), "between-venues"));
    check("a pool on record for another token: unreachable", isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ token: POOL }) })), "unreachable"));
    check("moved, and the pool was not read: unreachable, NOT the curve", isGap(evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: null })), "unreachable"));
    {
      // The decision and the trade core's own rule for "this pool has a
      // price" must be one rule, over every corner of it.
      const quotes = [0n, 1n, 4_200_000_000_000_000_000n];
      const tokens = [0n, 1n, 206_900_000n * TEN18];
      const wrong: string[] = [];
      for (const seeded of [true, false]) {
        for (const reserveQuote of quotes) {
          for (const reserveToken of tokens) {
            const core = poolSpotPriceX18({ seeded, reserveQuote, reserveToken });
            const v = evm(evmFacts({ market: evmMarket(EVM_MOVED), pool: evmPool({ seeded, reserveQuote, reserveToken }) }));
            const priced = v.ok && v.source === "robinhood-pool";
            if (priced !== (core !== null)) wrong.push(`${seeded} ${reserveQuote} ${reserveToken}: ${gapOf(v)} vs ${core}`);
            if (v.ok && core !== null && core > 0n) {
              const fromFixed = robinhoodPoolSpotEthFromX18(core)!;
              if (Math.abs(fromFixed - v.spotNative) / v.spotNative > 1 / Number(core)) wrong.push(`${reserveQuote}/${reserveToken}: ${fromFixed} vs ${v.spotNative}`);
            }
          }
        }
      }
      check("a pool is priced exactly when the trade core says it has a price, and at that price", wrong.length === 0, wrong.join(" | "));
    }

    // Between venues.
    check("sold out (its last token gone), not graduated: between venues", isGap(evm(evmFacts({ market: evmMarket({ realTokenReserves: 0n }) })), "between-venues"));
    check("graduated, not moved: between venues", isGap(evm(evmFacts({ market: evmMarket({ graduated: true, finalized: true, realTokenReserves: 0n }) })), "between-venues"));
    check("finalized alone: between venues", isGap(evm(evmFacts({ market: evmMarket({ finalized: true }) })), "between-venues"));
    check("marked moved with no pool on record: between venues", isGap(evm(evmFacts({ market: evmMarket({ ...EVM_MOVED, pool: ZERO }) })), "between-venues"));
    check(
      "a pool handed over for a market that has not moved is not used",
      (() => {
        const v = evm(evmFacts({ market: evmMarket(), pool: evmPool({ reserveQuote: 1n, reserveToken: 1n }) }));
        return v.ok && v.source === "robinhood-curve";
      })()
    );

    // Not open yet: the chain's clock.
    check(
      "the chain's time before the opening time: not open yet",
      isGap(evm(evmFacts({ market: evmMarket({ tradingStartsAt: BigInt(T0 + 60) }) }), { wallSeconds: T0 + 3_600, chainSeconds: T0 + 59 }), "not-open-yet")
    );
    check(
      "the chain open and the server's clock not there yet: not open yet",
      isGap(evm(evmFacts({ market: evmMarket({ tradingStartsAt: BigInt(T0 + 60) }) }), { wallSeconds: T0 + 59, chainSeconds: T0 + 600 }), "not-open-yet")
    );
    {
      const v = evm(evmFacts({ market: evmMarket({ tradingStartsAt: BigInt(T0 + 60) }) }), { wallSeconds: T0 + 60, chainSeconds: T0 + 60 });
      check("the block's time AT the opening time: open, as the curve has it", v.ok && v.source === "robinhood-curve", gapOf(v));
    }
    check("sold out before it ever opened is between venues, not 'not open'", isGap(evm(evmFacts({ market: evmMarket({ realTokenReserves: 0n, tradingStartsAt: BigInt(T0 + 60) }) })), "between-venues"));

    // On its curve.
    {
      const v = evm(evmFacts());
      check("on its curve: the virtual reserves", v.ok && v.source === "robinhood-curve" && Math.abs(v.spotNative - EVM_OPENING) / EVM_OPENING < 1e-15, show(v));
    }
    check("a curve whose reserves read as nothing: unreachable, never zero", isGap(evm(evmFacts({ market: evmMarket({ virtualQuote: 0n }) })), "unreachable"));
  }

  // ─────────────────────────── no decision ever invents a price ───────────────────────────
  {
    // Every mix of the switches a market can be in, on both chains. Whatever
    // comes out priced is a positive number from the venue the state names;
    // a market that is not trading on its curve is never priced from it.
    let judged = 0;
    const wrong: string[] = [];
    const bools = [false, true];
    for (const launchMode of [0, 1, 2]) {
      for (const status of ["active", "graduated"] as const) {
        for (const finalized of bools) {
          for (const migrated of bools) {
            for (const paired of bools) {
              for (const pool of [null, solPool(), solPool({ solReserves: 0n }), solPool({}, true), solPool({ graduated: false })]) {
                for (const opensIn of [-3_600, 3_600]) {
                  judged += 1;
                  const f = solFacts({ quoteConfigHasData: paired, pool }, { launchMode, status, finalized, migrated, tradingStartsAt: BigInt(T0 + opensIn) });
                  const v = sol(f);
                  const label = `${launchMode} ${status} ${finalized} ${migrated} ${paired} ${show(pool)} ${opensIn}`;
                  if (!v.ok) continue;
                  if (!(v.spotNative > 0) || !Number.isFinite(v.spotNative)) wrong.push(`${label}: ${v.spotNative}`);
                  const onCurve = status === "active" && !finalized && !migrated;
                  const inPool = status === "graduated" && migrated;
                  if (paired || opensIn > 0) wrong.push(`${label}: priced while paired or closed`);
                  if (v.source === "solana-curve" && !onCurve) wrong.push(`${label}: priced from a curve that is not trading`);
                  if (v.source === "solana-pool" && !inPool) wrong.push(`${label}: priced from a pool it has not moved to`);
                  if (launchMode === 1 && v.source === "solana-curve") wrong.push(`${label}: a fixed raise priced as a curve`);
                }
              }
            }
          }
        }
      }
    }
    for (const graduated of bools) {
      for (const finalized of bools) {
        for (const migrated of bools) {
          for (const poolOnRecord of [ZERO, POOL]) {
            for (const left of [0n, 5n * TEN18]) {
              for (const pool of [null, evmPool(), evmPool({ seeded: false }), evmPool({ quoteAsset: USDG }), evmPool({ reserveQuote: 0n })]) {
                for (const opensIn of [-3_600, 3_600]) {
                  judged += 1;
                  const m = evmMarket({ graduated, finalized, migrated, pool: poolOnRecord, realTokenReserves: left, tradingStartsAt: BigInt(T0 + opensIn) });
                  const v = evm(evmFacts({ market: m, pool }));
                  const label = `${graduated} ${finalized} ${migrated} ${poolOnRecord === POOL} ${left} ${show(pool)} ${opensIn}`;
                  if (!v.ok) continue;
                  if (!(v.spotNative > 0) || !Number.isFinite(v.spotNative)) wrong.push(`${label}: ${v.spotNative}`);
                  const onCurve = !graduated && !finalized && !migrated && left > 0n && opensIn < 0;
                  const inPool = migrated && poolOnRecord === POOL;
                  if (v.source === "robinhood-curve" && !onCurve) wrong.push(`${label}: priced from a curve that is not trading`);
                  if (v.source === "robinhood-pool" && !inPool) wrong.push(`${label}: priced from a pool it has not moved to`);
                }
              }
            }
          }
        }
      }
    }
    check(`over ${judged.toLocaleString("en-US")} states nothing is priced that is not trading where it is priced`, wrong.length === 0, wrong.slice(0, 3).join(" | "));
  }

  // ─────────────────────────── dollars ───────────────────────────
  {
    const curve: VenueSpot = { ok: true, spotNative: 2e-8, source: "solana-curve" };
    const paired: VenueSpot = { ok: false, gap: "paired-market" };
    const at = T0 * 1000;
    const priced = priceRead(curve, { ok: true, usd: 150 }, at);
    check(
      "a venue price and a rate: dollars, the venue's name, and the time handed in",
      priced.ok && priced.observation.priceUsd === 2e-8 * 150 && priced.observation.source === "solana-curve" && priced.observation.observedAt === at
    );
    check("... and what one of the chain's coin is worth in the same reading", priced.ok && priced.observation.coinUsd === 150);
    const noRate = priceRead(curve, { ok: false, detail: "the SOL rate could not be read (TIMEOUT)" }, at);
    check("a venue price and no rate: no price", !noRate.ok && noRate.gap === "no-rate" && noRate.detail.includes("TIMEOUT"));
    check("a gap stays its own gap when the rate is missing too", isGap(priceRead(paired, { ok: false, detail: "x" }, at), "paired-market"));
    check("and when the rate is there", isGap(priceRead(paired, { ok: true, usd: 150 }, at), "paired-market"));
    check(
      "a rate that is not a positive number is no rate",
      [0, -150, Number.NaN, Number.POSITIVE_INFINITY].every((usd) => isGap(priceRead(curve, { ok: true, usd }, at), "no-rate"))
    );
    check("a reading with no time is not a reading", isGap(priceRead(curve, { ok: true, usd: 150 }, Number.NaN), "unreachable"));
  }

  // ─────────────────────────── the time a chain reading is given ───────────────────────────
  {
    const t = T0 * 1000;
    const at = (asked: number, chain: number | null) => {
      const r = chainReadingTime(asked, chain);
      return r.ok ? r.observedAt : r.gap;
    };
    check("a reading has the chain's own time for the state it shows", at(t + 1_400, T0) === t);
    check("a chain clock ahead of the server's: never later than the moment of asking", at(t, T0 + 5) === t && at(t, T0 + 3_600) === t);
    check("a node a minute behind is still read, as old as it is", at(t + CHAIN_BEHIND_MS, T0) === t);
    check("one further behind is not believed at all", at(t + CHAIN_BEHIND_MS + 1, T0) === "unreachable");
    check(
      "no chain clock, no reading",
      [null, Number.NaN, Number.POSITIVE_INFINITY, 0, -5].every((c) => at(t, c) === "unreachable") && at(Number.NaN, T0) === "unreachable"
    );
    {
      const r = chainReadingTime(t + 90_000, T0);
      check("and it says how far behind the node is", !r.ok && r.gap === "unreachable" && r.detail.includes("90 seconds behind"));
    }

    // Everything below is judged with NO memory between looks: each look may
    // be another process, which is what the old rule could not survive.
    const stop: WatchedOrder = { kind: "stop-loss", levelUsd: 100, status: "open", pendingSince: null, expiresAt: null };
    /** One look: what the order's own record says, a node's state, a wall clock. */
    const lookOnce = (o: WatchedOrder, wall: number, chainSeconds: number, priceUsd: number): WatchedOrder & { ready?: boolean } => {
      const when = chainReadingTime(wall, chainSeconds);
      const d = evaluateOrder(o, when.ok ? { priceUsd, observedAt: when.observedAt, source: "solana-curve" } : null, wall);
      const seenAt = d.type === "unpriced" || d.type === "expire" ? o.lastPriceAt : Math.max(o.lastPriceAt ?? 0, d.observedAt);
      if (d.type === "trigger") return { ...o, lastPriceAt: seenAt, ready: true };
      if (d.type === "pending") return { ...o, lastPriceAt: seenAt, pendingSince: d.since };
      if (d.type === "clear-pending") return { ...o, lastPriceAt: seenAt, pendingSince: null };
      return { ...o, lastPriceAt: seenAt };
    };
    {
      // A node stuck for ever at a state that shows a stop's level reached.
      const everReady = (everyMs: number) => {
        let o: WatchedOrder & { ready?: boolean } = stop;
        for (let wall = t; wall <= t + 20 * 60_000; wall += everyMs) {
          o = lookOnce(o, wall, T0, 90);
          if (o.ready) return true;
        }
        return false;
      };
      const paces = [1_000, 5_000, SWEEP_EVERY_MS, 60_000, 110_000];
      check("a node stuck at one state never makes an order ready, at any pace of looking, from any process", paces.every((ms) => !everReady(ms)), paces.filter((ms) => everReady(ms)).join(","));
    }
    {
      // A touch of the level, seen live, then again from a node that had not
      // caught up: ONE sighting.
      const first = lookOnce(stop, t, T0 - 1, 99);
      const second = lookOnce(first, t + SWEEP_EVERY_MS, T0 + 15 - 1 - 14, 99);
      check("a touch seen live and once more from a node that is behind is one sighting", first.pendingSince === t - 1_000 && !second.ready, show(second));
      // The same two looks with a node that kept up and a level still reached.
      const real = lookOnce(first, t + SWEEP_EVERY_MS, T0 + 14, 98);
      check("a level still reached on a node that kept up makes the order ready", real.ready === true);
      // And a node that is behind cannot un-see it either.
      const behind = lookOnce(first, t + SWEEP_EVERY_MS, T0 - 9, 105);
      check("an older state from a node that is behind does not drop the sighting", behind.pendingSince === first.pendingSince && !behind.ready);
    }
    {
      // Two nodes behind one address, one of them stuck, answering by turns:
      // whatever the stuck one shows, the live one's price decides.
      let seed = 20261224;
      const next = (n: number) => {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        return (seed >>> 8) % n;
      };
      let wrong = 0;
      for (let round = 0; round < 3_000; round += 1) {
        let o: WatchedOrder & { ready?: boolean } = stop;
        const stuckAt = T0 - next(50);
        for (let i = 0; i < 12 && !o.ready; i += 1) {
          const wall = t + i * SWEEP_EVERY_MS + next(6_000);
          // The live node shows a price that never reaches the level.
          o = next(2) === 0 ? lookOnce(o, wall, stuckAt, 90) : lookOnce(o, wall, Math.floor(wall / 1000) - next(3), 105);
        }
        if (o.ready) wrong += 1;
      }
      check("a stuck node taking turns with a live one never makes an order ready", wrong === 0, `${wrong} of 3000`);
    }
  }

  // ─────────────────────────── a registry stock ───────────────────────────
  const NVDA = "0xb20000000000000000000078ee7ce2fe4908108c";
  const NVDA_REGISTRY = "0xb20000000000000000000078ee7ce2fE4908108C";
  const AAPLX = "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp";
  const stockAsset = (chain: string, address: string): PricedAsset => ({ assetKind: "stock", chain, evmChainId: null, cluster: null, address });
  const markKey = (chain: string, address: string) => (chain === "solana" ? `solana:${address}` : `${chain}:${address.toLowerCase()}`);
  const CRCL = "0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5";
  const CRCL_REGISTRY = "0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5";
  /** A registry of three: one stock on each chain the real one has stocks on. */
  const registryAddress = (chain: string, address: string) => {
    if (chain === "base" && address.toLowerCase() === NVDA) return NVDA_REGISTRY;
    if (chain === "solana" && address === AAPLX) return AAPLX;
    if (chain === "robinhood" && address.toLowerCase() === CRCL) return CRCL_REGISTRY;
    return null;
  };

  /**
   * A stand-in for stockMarks, keeping its marks the way the real one does:
   * for a minute, counted from the moment the call STARTED, or for less when
   * the caller asks for less; a thin pool is kept as "no mark"; a failed fetch
   * is not kept at all. Each answer of the feed carries its own number in the
   * price, so two readings can be told to be one answer or two. One of these
   * is one process: two processes keep nothing in common. One token stands for
   * two shares.
   */
  function feed(clock: { t: number }, priceAt: (at: number, fetch: number) => number = (_at, n) => 100 + n / 1_000) {
    const TTL = 60_000;
    const kept = new Map<string, { at: number; price: number | null }>();
    const state = {
      fetches: 0,
      asked: [] as string[][],
      thin: false,
      failing: false,
      /** How long the function is in getting started, and how long the feed
       *  takes to answer: both move the clock. */
      startsAfterMs: 0,
      takesMs: 0,
    };
    const marks = async (chain: MarkedStockChain, addresses: string[], opts: { maxAgeMs?: number } = {}) => {
      clock.t += state.startsAfterMs;
      const now = clock.t;
      const keptFor = Math.min(TTL, opts.maxAgeMs ?? TTL);
      const out = new Map<string, { priceUsd: number; readAt: number; sharesPerToken: number }>();
      const need: string[] = [];
      for (const a of addresses) {
        const hit = kept.get(markKey(chain, a));
        if (hit && now - hit.at < keptFor) {
          if (hit.price !== null) out.set(markKey(chain, a), { priceUsd: hit.price, readAt: hit.at, sharesPerToken: 2 });
        } else need.push(a);
      }
      if (need.length > 0) {
        state.fetches += 1;
        state.asked.push(need);
        clock.t += state.takesMs;
        if (!state.failing) {
          for (const a of need) {
            const price = state.thin ? null : priceAt(now, state.fetches);
            kept.set(markKey(chain, a), { at: now, price });
            if (price !== null) out.set(markKey(chain, a), { priceUsd: price, readAt: now, sharesPerToken: 2 });
          }
        }
      }
      return out;
    };
    return { state, marks };
  }

  {
    const clock = { t: T0 * 1000 };
    const f = feed(clock);
    const read = createStockReader({ now: () => clock.t, marks: f.marks, markKey, registryAddress });
    const nvda = stockAsset("base", NVDA);
    const key = assetKey(nvda);
    const start = clock.t;

    f.state.takesMs = 700;
    const first = (await read([nvda])).get(key)!;
    check(
      "a stock's reading: the mark's dollars for a share as they are, how many shares a token stands for, the feed as its source, and the time the feed was ASKED",
      first.ok && show(first.observation) === show({ priceUsd: 100.001, observedAt: start, source: "stock-venue", sharesPerToken: 2 }),
      show(first)
    );
    check("the feed is asked with the registry's own spelling of the address", show(f.state.asked) === show([[NVDA_REGISTRY]]));

    clock.t = start + 15_000;
    const again = (await read([nvda])).get(key)!;
    check("fifteen seconds later: the feed's one answer again, with the time it had", f.state.fetches === 1 && show(again) === show(first));
    clock.t = start + 60_000;
    const second = (await read([nvda])).get(key)!;
    check("a minute on: a new answer, with a new time", second.ok && second.observation.observedAt === start + 60_000 && second.observation.priceUsd === 100.002 && f.state.fetches === 2, show(second));

    // At a slide: asked afresh, unless the figure is seconds old.
    clock.t = start + 60_000 + STOCK_FRESH_MS - 1;
    const nearly = (await read([nvda], { fresh: true })).get(key)!;
    check("at a slide, a figure seconds old will do", f.state.fetches === 2 && show(nearly) === show(second));
    clock.t = start + 60_000 + STOCK_FRESH_MS;
    const atSlide = (await read([nvda], { fresh: true })).get(key)!;
    check("at a slide, an older one is asked for again", f.state.fetches === 3 && atSlide.ok && atSlide.observation.observedAt === start + 60_000 + STOCK_FRESH_MS, show(atSlide));

    // The gaps.
    f.state.failing = true;
    clock.t += 60_000;
    const failed = (await read([nvda])).get(key)!;
    check("the feed fails once its minute is over: unreachable, and the old figure is NOT served", isGap(failed, "unreachable"), gapOf(failed));
    f.state.failing = false;
    f.state.thin = true;
    clock.t += 1_000;
    check("a pool too thin to mark comes back with no mark: unreachable", isGap((await read([nvda])).get(key)!, "unreachable"));
    f.state.thin = false;
    clock.t += 60_000;

    // A stock on Robinhood is read as any other is.
    const crcl = stockAsset("robinhood", CRCL);
    f.state.asked.length = 0;
    const onRobinhood = (await read([crcl])).get(assetKey(crcl))!;
    check("a stock on Robinhood has a price, asked for by the registry's spelling", onRobinhood.ok && onRobinhood.observation.source === "stock-venue" && show(f.state.asked) === show([[CRCL_REGISTRY]]), show(onRobinhood));
    const before = f.state.fetches;
    const stranger = stockAsset("base", `0x${"12".repeat(20)}`);
    check("an address that is not a registry stock: 'not-listed', and the feed is not asked", isGap((await read([stranger])).get(assetKey(stranger))!, "not-listed") && f.state.fetches === before);
    const elsewhere = stockAsset("arbitrum", NVDA);
    check("nor is it for a stock on a chain that has none", isGap((await read([elsewhere])).get(assetKey(elsewhere))!, "not-listed") && f.state.fetches === before);
    const answering = (mark: unknown) =>
      createStockReader({
        now: () => clock.t,
        marks: async () => new Map([[markKey("base", NVDA_REGISTRY), mark as { priceUsd: number; readAt: number; sharesPerToken: number }]]),
        markKey,
        registryAddress,
      });
    const said = { priceUsd: 5, readAt: clock.t, sharesPerToken: 8 };
    const none = async (mark: unknown) => isGap((await answering(mark)([nvda])).get(key)!, "unreachable");
    check("(a whole mark is a price)", (await answering(said)([nvda])).get(key)!.ok);
    check("a mark that is not a positive number is no price", (await none({ ...said, priceUsd: Number.NaN })) && (await none({ ...said, priceUsd: 0 })));
    check("a mark that does not say when it was read is no price", await none({ ...said, readAt: undefined }));
    check(
      "a mark that does not say how many shares a token stands for is no price: a split could not be told from a fall",
      (await none({ ...said, sharesPerToken: undefined })) && (await none({ ...said, sharesPerToken: 0 })) && (await none({ ...said, sharesPerToken: Number.POSITIVE_INFINITY }))
    );
    {
      const ahead = (await answering({ ...said, readAt: clock.t + 60_000 })([nvda])).get(key)!;
      check("a mark from the future is a mark from now", ahead.ok && ahead.observation.observedAt === clock.t);
    }
    const thrower = createStockReader({
      now: () => clock.t,
      marks: async () => {
        throw Object.assign(new Error("https://feed.example/?key=SECRET"), { code: "E_FEED" });
      },
      markKey,
      registryAddress,
    });
    const thrown = (await thrower([nvda])).get(key)!;
    check("a feed that throws is unreachable, named by its kind and not its message", !thrown.ok && thrown.gap === "unreachable" && thrown.detail.includes("E_FEED") && !thrown.detail.includes("SECRET"));
    const stuck = createStockReader({ now: () => clock.t, marks: () => new Promise(() => {}), markKey, registryAddress, budgetMs: 20 });
    check("a feed that never answers is waited for no longer than the budget", isGap((await stuck([nvda])).get(key)!, "unreachable"));
  }
  check(
    "a stock is read on every chain the registry has one on",
    show([...MARKED_STOCK_CHAINS].sort()) === show([...new Set(["solana", ...EVM_STOCK_TOKENS.map((t) => t.chain)])].sort())
  );
  {
    // Both chains in one look, each asked once, each address under its key.
    const clock = { t: T0 * 1000 };
    const f = feed(clock);
    const read = createStockReader({ now: () => clock.t, marks: f.marks, markKey, registryAddress });
    const got = await read([stockAsset("base", NVDA), stockAsset("solana", AAPLX), stockAsset("base", NVDA)]);
    check("two chains, one look: one answer each, and one call to the feed per chain", got.size === 2 && [...got.values()].every((r) => r.ok) && f.state.fetches === 2);
  }
  {
    // ── What the time is for: one wrong answer of the feed is never two
    //    sightings, WHATEVER processes look. Many of them, starting and
    //    stopping, each keeping its own marks; the feed is wrong for part of
    //    one minute only. An order on it must never become ready. And when
    //    the price really does stay past the level, it must. ──
    let seed = 20261224;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >>> 8) % n;
    };
    const buy: WatchedOrder = { kind: "limit-buy", levelUsd: 95, status: "open", pendingSince: null, expiresAt: null };
    const nvda = stockAsset("base", NVDA);
    const key = assetKey(nvda);
    /** When does the order become ready, looked at by several processes? */
    const run = async (priceAt: (at: number) => number, processes: number, forMs: number): Promise<number | null> => {
      const clock = { t: T0 * 1000 };
      const start = clock.t;
      const watchers = [...Array(processes)].map(() => {
        const f = feed(clock, priceAt);
        return { f, read: createStockReader({ now: () => clock.t, marks: f.marks, markKey, registryAddress }) };
      });
      let o: WatchedOrder = buy;
      for (let look = 0; clock.t - start <= forMs; look += 1) {
        // Any of the processes may be the one that looks; now and then a
        // slide or a page in one of them asks afresh.
        const w = watchers[next(processes)];
        if (next(5) === 0) await w.read([nvda], { fresh: true });
        const r = (await w.read([nvda])).get(key)!;
        const d = evaluateOrder(o, r.ok ? r.observation : null, clock.t);
        if (d.type === "trigger") return clock.t - start;
        if (d.type !== "unpriced" && d.type !== "expire") o = { ...o, lastPriceAt: Math.max(o.lastPriceAt ?? 0, d.observedAt) };
        if (d.type === "pending") o = { ...o, pendingSince: d.since };
        if (d.type === "clear-pending") o = { ...o, pendingSince: null };
        clock.t += SWEEP_EVERY_MS + next(2 * SWEEP_JITTER_MS) - SWEEP_JITTER_MS;
      }
      return null;
    };
    let wrongly = 0;
    const waits: number[] = [];
    for (let i = 0; i < 400; i += 1) {
      const from = T0 * 1000 + next(90_000);
      // The feed's answer is wrong for a stretch shorter than a minute.
      const until = from + 1_000 + next(STOCK_CONFIRM_AFTER_MS - 2_000);
      if ((await run((at) => (at >= from && at < until ? 90 : 100), 1 + next(4), 6 * 60_000)) !== null) wrongly += 1;
      const waited = await run(() => 90, 1 + next(4), 10 * 60_000);
      waits.push(waited ?? Number.POSITIVE_INFINITY);
    }
    check("a feed that is wrong for less than a minute never makes an order ready, whichever processes look", wrongly === 0, `${wrongly} of 400`);
    const slowest = Math.max(...waits);
    check(
      "a price that stays past the level does, a minute or two later",
      Math.min(...waits) >= STOCK_CONFIRM_AFTER_MS && slowest <= 3 * 60_000,
      `from ${Math.min(...waits) / 1000} s to ${slowest / 1000} s`
    );
    check(
      "a kept figure is never refused as old, and a minute's wait still confirms",
      60_000 + SWEEP_EVERY_MS < MAX_PRICE_AGE_MS && STOCK_CONFIRM_AFTER_MS >= CONFIRM_AFTER_MS && STOCK_CONFIRM_AFTER_MS + 60_000 + SWEEP_EVERY_MS <= CONFIRM_WITHIN_MS
    );
  }
  {
    // ── The real market-feed reader, on answers made up here. It is a server
    //    module; the marker that says so is set aside to load it. ──
    const load = createRequire(__filename);
    const marker = load.resolve("server-only");
    load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;
    const { stockMarkKey, stockMarks } = load("../../stocks/stockPrices") as typeof import("@/lib/stocks/stockPrices");
    const realFetch = globalThis.fetch;
    const realNow = Date.now;
    const clock = { t: T0 * 1000 };
    const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const SOL = "So11111111111111111111111111111111111111112";
    const intc = allSpotEquities().find((e) => e.symbol === "INTC")!;
    const intcx = allSpotEquities().find((e) => e.symbol === "INTCX")!;
    const WORTHLESS = "Fake1111111111111111111111111111111111111111";
    type Pair = { quote: string | undefined; usd: string; liq: number };
    let pairs: Pair[] = [];
    let asked = 0;
    let base = AAPLX;
    /** How many shares each token says it stands for. */
    let shares = 1;
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://api.dexscreener.com/")) {
        asked += 1;
        return json(pairs.map((x) => ({ baseToken: { address: base }, quoteToken: { address: x.quote }, priceUsd: x.usd, liquidity: { usd: x.liq }, marketCap: 1 })));
      }
      // The second feed knows of no pool. And a node of the chain: the tokens.
      if (init?.method !== "POST") return json({ data: [], included: [] });
      const call = JSON.parse(String(init.body)) as { id: unknown; params: [string[]] };
      const state = { multiplier: String(shares), newMultiplier: String(shares), newMultiplierEffectiveTimestamp: 0 };
      const mint = { data: { program: "spl-token-2022", space: 1, parsed: { type: "mint", info: { extensions: [{ extension: "scaledUiAmountConfig", state }] } } } };
      const value = call.params[0].map(() => ({ ...mint, executable: false, owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", lamports: 1, rentEpoch: 0 }));
      return json({ jsonrpc: "2.0", id: call.id, result: { context: { slot: 1 }, value } });
    }) as typeof fetch;
    Date.now = () => clock.t;
    try {
      const markOf = async (address: string, opts?: { maxAgeMs?: number }) => (await stockMarks("solana", [address], opts)).get(stockMarkKey("solana", address));
      pairs = [{ quote: USDC, usd: "200", liq: 1e6 }];
      const first = await markOf(AAPLX);
      check("a mark says when the feed was asked for it, and how many shares a token stands for", first?.priceUsd === 200 && first.sharesPerToken === 1 && first.readAt === clock.t && asked === 1, show(first));
      clock.t += 59_999;
      const kept = await markOf(AAPLX);
      check("kept inside its minute, with the time it had", asked === 1 && kept?.readAt === clock.t - 59_999);
      const young = await markOf(AAPLX, { maxAgeMs: 5_000 });
      check("asked for one no older than five seconds: the feed is asked again", asked === 2 && young?.readAt === clock.t);
      check("a longer limit than the minute does not keep it longer", (clock.t += 60_000) > 0 && (await markOf(AAPLX, { maxAgeMs: 10 * 60_000 }))?.readAt === clock.t && asked === 3);

      const priced = async (list: Pair[]) => {
        clock.t += 60_000;
        pairs = list;
        return (await markOf(base))?.priceUsd ?? null;
      };
      check("the deepest pool is the price", (await priced([{ quote: USDC, usd: "200", liq: 1e6 }, { quote: SOL, usd: "201", liq: 2e6 }])) === 201);
      check(
        "a pool against a token of somebody's own making is not a price, however deep it says it is",
        (await priced([{ quote: USDC, usd: "200", liq: 1e6 }, { quote: WORTHLESS, usd: "1", liq: 9e12 }])) === 200
      );
      check("nor is a pool that does not say what it is quoted in", (await priced([{ quote: undefined, usd: "1", liq: 9e12 }])) === null);
      check("with only such pools there is no price at all", (await priced([{ quote: WORTHLESS, usd: "1", liq: 9e12 }])) === null);
      base = intc.mint;
      check("a pool quoted in another registry stock counts (Intel's only pools are quoted in its other wrapper)", (await priced([{ quote: intcx.mint, usd: "30", liq: 1e6 }])) === 30);
      // Ten new shares for each old one: the pool's price stays, a share's is a
      // tenth, and the reading says both.
      base = AAPLX;
      shares = 10;
      clock.t += 11 * 60_000;
      pairs = [{ quote: USDC, usd: "200", liq: 1e6 }];
      const reader = createStockReader({
        now: () => clock.t,
        marks: (chain, addresses, opts) => stockMarks(chain, [...addresses], opts),
        markKey: stockMarkKey,
        registryAddress,
      });
      const aapl = stockAsset("solana", AAPLX);
      const split = (await reader([aapl])).get(assetKey(aapl))!;
      check("a stock's reading is dollars for one share, with the count that makes it so", split.ok && split.observation.priceUsd === 20 && split.observation.sharesPerToken === 10, show(split));
    } finally {
      globalThis.fetch = realFetch;
      Date.now = realNow;
    }
  }

  // ─────────────────────────── the three readers as one ───────────────────────────
  /** The reader, of these parts; a stock's token says nothing, unless said. */
  const assembled = (parts: Omit<Parameters<typeof assemblePriceReader>[0], "shares"> & Partial<Parameters<typeof assemblePriceReader>[0]>) =>
    assemblePriceReader({ shares: async () => null, ...parts });
  const solAsset = (address: string, cluster: string | null = "devnet"): PricedAsset => ({ assetKind: "launch", chain: "solana", evmChainId: null, cluster, address });
  const rhAsset = (address: string, evmChainId: number | null = 46630): PricedAsset => ({ assetKind: "launch", chain: "robinhood", evmChainId, cluster: null, address });
  {
    const clock = { t: T0 * 1000 };
    const calls = { sol: [] as string[][], rh: [] as string[][], stock: [] as string[][] };
    const answer = (source: "solana-curve" | "robinhood-curve" | "stock-venue", log: string[][]) => async (assets: readonly PricedAsset[]) => {
      log.push(assets.map((a) => a.address));
      // The time is the clock's when the reader was ASKED, as a real one's is.
      const at = clock.t;
      return new Map(assets.map((a): [string, PriceRead] => [assetKey(a), { ok: true, observation: { priceUsd: 1 + log.length, observedAt: at, source } }]));
    };
    const reader = assembled({
      now: () => clock.t,
      solanaLaunches: answer("solana-curve", calls.sol),
      robinhoodLaunches: answer("robinhood-curve", calls.rh),
      stocks: answer("stock-venue", calls.stock),
    });
    const a = solAsset("MintA");
    const b = solAsset("MintB");
    const r = rhAsset("0xaaa");
    const s = stockAsset("base", NVDA);
    const odd: PricedAsset = { assetKind: "launch", chain: "base", evmChainId: null, cluster: null, address: "0xbbb" };
    const unknownKind = { assetKind: "nft", chain: "solana", evmChainId: null, cluster: "devnet", address: "MintN" } as unknown as PricedAsset;

    const start = clock.t;
    const first = await reader.read([a, b, r, s, odd, unknownKind, a]);
    check("every asset asked for is answered, once", first.size === 6 && [a, b, r, s, odd, unknownKind].every((x) => first.has(assetKey(x))));
    check(
      "each kind goes to its own reader, in one batch",
      show(calls.sol) === show([["MintA", "MintB"]]) && show(calls.rh) === show([["0xaaa"]]) && show(calls.stock) === show([[NVDA]])
    );
    check(
      "a launch on a chain no reader is for, and a kind nobody knows: no market, not a throw",
      isGap(first.get(assetKey(odd))!, "no-market") && isGap(first.get(assetKey(unknownKind))!, "no-market")
    );

    // The memo.
    clock.t = start + READ_MEMO_MS - 1;
    const second = await reader.read([a]);
    check(
      "asked again inside three seconds: the SAME answer, its ORIGINAL time, and no second read",
      second.get(assetKey(a)) === first.get(assetKey(a)) && calls.sol.length === 1 && (() => {
        const x = second.get(assetKey(a))!;
        return x.ok && x.observation.observedAt === start;
      })()
    );
    clock.t = start + READ_MEMO_MS;
    const third = await reader.read([a]);
    check(
      "three seconds on: read again, with a new time",
      third.get(assetKey(a)) !== first.get(assetKey(a)) && calls.sol.length === 2 && show(calls.sol[1]) === show(["MintA"]) && (() => {
        const x = third.get(assetKey(a))!;
        return x.ok && x.observation.observedAt === start + READ_MEMO_MS;
      })()
    );
    check("only what was asked for is read again", calls.rh.length === 1 && calls.stock.length === 1);
    check("the memo is short: seconds, not a minute", READ_MEMO_MS >= 1_000 && READ_MEMO_MS <= 5_000 && READ_MEMO_MS < CONFIRM_AFTER_MS);
    clock.t += 10;
    const atSlide = await reader.read([a], { fresh: true });
    check(
      "at a slide the kept answer is passed over",
      atSlide.get(assetKey(a)) !== third.get(assetKey(a)) && calls.sol.length === 3 && (() => {
        const x = atSlide.get(assetKey(a))!;
        return x.ok && x.observation.observedAt === clock.t;
      })()
    );
    check("and what it brought is the one kept from then on", (await reader.read([a])).get(assetKey(a)) === atSlide.get(assetKey(a)) && calls.sol.length === 3);
  }
  {
    // Many askers at once cost one read.
    const clock = { t: T0 * 1000 };
    let reads = 0;
    const reader = assembled({
      now: () => clock.t,
      solanaLaunches: async (assets) => {
        reads += 1;
        await sleep(15);
        return new Map(assets.map((x): [string, PriceRead] => [assetKey(x), { ok: true, observation: { priceUsd: 2, observedAt: clock.t, source: "solana-curve" } }]));
      },
      robinhoodLaunches: async () => new Map(),
      stocks: async () => new Map(),
    });
    const a = solAsset("MintA");
    const all = await Promise.all([...Array(25)].map(() => reader.read([a])));
    check("twenty-five pages asking at once cost one read of the chain", reads === 1 && all.every((m) => m.get(assetKey(a)) === all[0].get(assetKey(a))));
  }
  {
    // "Asked afresh" reaches the reader, and only then.
    const said: unknown[] = [];
    const clock = { t: T0 * 1000 };
    const reader = assembled({
      now: () => clock.t,
      solanaLaunches: async () => new Map(),
      robinhoodLaunches: async () => new Map(),
      stocks: async (_assets, opts) => {
        said.push(opts?.fresh);
        return new Map();
      },
    });
    await reader.read([stockAsset("base", NVDA)]);
    clock.t += READ_MEMO_MS;
    await reader.read([stockAsset("base", NVDA)], { fresh: true });
    check("a stock's reader is told when a figure must be fresh, and only then", show(said) === "[false,true]", show(said));
  }
  {
    // It never throws.
    const clock = { t: T0 * 1000 };
    const a = solAsset("MintA");
    const r = rhAsset("0xaaa");
    const s = stockAsset("base", NVDA);
    const reader = assembled({
      now: () => clock.t,
      solanaLaunches: () => {
        throw Object.assign(new Error("https://node.example/?api-key=SECRET"), { code: "E_SYNC" });
      },
      robinhoodLaunches: async () => {
        throw new TypeError("fetch failed https://node.example/?api-key=SECRET");
      },
      // Answers, and leaves the asset out.
      stocks: async () => new Map(),
    });
    const got = await reader.read([a, r, s]);
    const [ga, gr, gs] = [got.get(assetKey(a))!, got.get(assetKey(r))!, got.get(assetKey(s))!];
    check("a reader that throws before it starts: unreachable", !ga.ok && ga.gap === "unreachable" && ga.detail.includes("E_SYNC"));
    check("a reader that rejects: unreachable", !gr.ok && gr.gap === "unreachable" && gr.detail.includes("TypeError"));
    check("a reader that leaves an asset out: unreachable", isGap(gs, "unreachable"));
    check("and none of them says the node's address", [ga, gr, gs].every((g) => !show(g).includes("SECRET")));

    let stampedReads = 0;
    const failing = assembled({
      now: () => clock.t,
      solanaLaunches: async (assets) => {
        stampedReads += 1;
        return new Map(assets.map((x): [string, PriceRead] => [assetKey(x), { ok: false, gap: "unreachable", detail: "the Solana node could not be read (429)" }]));
      },
      robinhoodLaunches: async () => new Map(),
      stocks: async () => new Map(),
    });
    await failing.read([a]);
    await failing.read([a]);
    check("a gap is kept the same few seconds: a refusing node is not asked again by every page", stampedReads === 1);
    clock.t += READ_MEMO_MS;
    await failing.read([a]);
    check("and is asked again after them", stampedReads === 2);

    const garbled = assembled({
      now: () => clock.t,
      solanaLaunches: async () => "not a map" as unknown as Map<string, PriceRead>,
      robinhoodLaunches: async () => new Map(),
      stocks: async () => new Map(),
    });
    check("a reader that answers with something that is not an answer: unreachable", isGap((await garbled.read([a])).get(assetKey(a))!, "unreachable"));

    const bad = await reader.read(null as unknown as PricedAsset[]);
    check("asked for something that is not a list: an empty answer, not a throw", bad instanceof Map && bad.size === 0);
    const clockless = assembled({
      now: () => {
        throw new Error("no clock");
      },
      solanaLaunches: async () => new Map(),
      robinhoodLaunches: async () => new Map(),
      stocks: async () => new Map(),
    });
    const lost = await clockless.read([a]);
    check("even its own clock failing leaves every asset answered: unreachable", isGap(lost.get(assetKey(a))!, "unreachable"));
  }
  {
    // How many shares a stock's token says that it stands for.
    const clock = { t: T0 * 1000 };
    const s = stockAsset("base", NVDA);
    const asked: string[] = [];
    let word: () => Promise<number | null> = async () => 8;
    const parts = {
      now: () => clock.t,
      solanaLaunches: async () => new Map<string, PriceRead>(),
      robinhoodLaunches: async () => new Map<string, PriceRead>(),
      stocks: async () => new Map<string, PriceRead>(),
      sharesBudgetMs: 25,
      shares: (a: PricedAsset) => {
        asked.push(a.address);
        return word();
      },
    };
    const reader = assembled(parts);
    const many = await Promise.all([...Array(25)].map(() => reader.sharesPerToken(s)));
    check("a stock's token is asked how many shares it stands for: once, for twenty-five who ask at once", many.every((n) => n === 8) && show(asked) === show([NVDA]), show(asked));
    word = async () => 80;
    clock.t += SHARES_MEMO_MS - 1;
    check("... and what it says is gone by for a minute", (await reader.sharesPerToken(s)) === 8 && asked.length === 1);
    clock.t += 1;
    check("... and asked again after it", (await reader.sharesPerToken(s)) === 80 && asked.length === 2);
    check("... which is no longer than the two sightings of a stock's price are apart", SHARES_MEMO_MS <= STOCK_CONFIRM_AFTER_MS);
    check("a launch has no shares, and nobody is asked", (await reader.sharesPerToken(solAsset("MintA"))) === null && asked.length === 2);

    for (const [what, says] of [
      ["does not say", async () => null],
      ["says nought", async () => 0],
      ["says less than nothing", async () => -8],
      ["says what is no number", async () => Number.NaN],
      ["says it without end", async () => Number.POSITIVE_INFINITY],
      ["says it in words", async () => "8" as unknown as number],
      ["does not answer", () => new Promise<number>(() => {})],
      ["cannot be read", () => Promise.reject(new TypeError("fetch failed https://node.example/?api-key=SECRET"))],
      ["breaks as it is asked", () => {
        throw new Error("no such token");
      }],
    ] as [string, () => Promise<number | null>][]) {
      clock.t += SHARES_MEMO_MS;
      word = says;
      const before = asked.length;
      const got = [await reader.sharesPerToken(s), await reader.sharesPerToken(s)];
      check(`a token that ${what}: no word, for the next minute too, and no throw`, show(got) === "[null,null]" && asked.length === before + 1, show(got));
    }
    clock.t += SHARES_MEMO_MS;
    word = async () => 8;
    check("... and its word again once it has one", (await reader.sharesPerToken(s)) === 8);
    clock.t -= 10 * SHARES_MEMO_MS;
    word = async () => 9;
    check("a clock that was put back keeps nothing for ever", (await reader.sharesPerToken(s)) === 9);
    const clockless = assembled({
      ...parts,
      now: () => {
        throw new Error("no clock");
      },
    });
    check("its own clock failing is no word, and no throw", (await clockless.sharesPerToken(s)) === null);
    check("nor is what is no asset at all", (await reader.sharesPerToken(null as unknown as PricedAsset)) === null);
  }
  {
    // One address on two networks in one call.
    const clock = { t: T0 * 1000 };
    let reads = 0;
    const reader = assembled({
      now: () => clock.t,
      solanaLaunches: async () => new Map(),
      robinhoodLaunches: async (assets) => {
        reads += 1;
        return new Map(assets.map((x): [string, PriceRead] => [assetKey(x), { ok: true, observation: { priceUsd: 3, observedAt: clock.t, source: "robinhood-curve" } }]));
      },
      stocks: async () => new Map(),
    });
    const test = rhAsset("0xaaa", 46630);
    const main = rhAsset("0xaaa", 4663);
    const both = await reader.read([test, main]);
    check("one address asked for on two networks at once: neither is priced", both.size === 1 && isGap(both.get(assetKey(test))!, "unreachable") && reads === 0);
    const one = await reader.read([test]);
    check("asked for on one network: priced", one.get(assetKey(test))!.ok && reads === 1);
    const other = await reader.read([main]);
    check(
      "the other network a moment later is its own read, not the first one's answer handed back",
      reads === 2 && other.get(assetKey(main)) !== one.get(assetKey(test))
    );
  }

  // ─────────────────────────── what an asset is ───────────────────────────
  {
    const MINT_OK = "So11111111111111111111111111111111111111112";
    const EVM_MIXED = "0xB20000000000000000000078EE7ce2fE4908108C";
    const n = normalizeAsset;
    check("a Solana mint is kept exactly as written", show(n({ chain: "solana", address: MINT_OK })) === show({ chain: "solana", address: MINT_OK }));
    check("spaces around either are dropped", show(n({ chain: " solana ", address: `  ${MINT_OK}\n` })) === show({ chain: "solana", address: MINT_OK }));
    check("the chain's name is lower-cased", show(n({ chain: "Solana", address: MINT_OK })) === show({ chain: "solana", address: MINT_OK }));
    check("an EVM address is lower-cased", show(n({ chain: "base", address: EVM_MIXED })) === show({ chain: "base", address: EVM_MIXED.toLowerCase() }));
    check("the same EVM address in two cases is one asset", assetKey(n({ chain: "robinhood", address: EVM_MIXED })!) === assetKey(n({ chain: "robinhood", address: EVM_MIXED.toLowerCase() })!));
    check("'bnb' is kept under the registry's 'bsc'", show(n({ chain: "bnb", address: EVM_MIXED })) === show({ chain: "bsc", address: EVM_MIXED.toLowerCase() }) && n({ chain: "BNB", address: EVM_MIXED })?.chain === "bsc");
    check("a row's `chain:address` name is not an address", n({ chain: "solana", address: `solana:${MINT_OK}` }) === null && n({ chain: "base", address: `base:${EVM_MIXED}` }) === null);
    check("nor is a chain with a colon in it a chain", n({ chain: "eip155:8453", address: EVM_MIXED }) === null);
    check("base58 of the right length that is not a 32-byte key is refused", n({ chain: "solana", address: "3333333333333333333333333333333333" }) === null);
    check("a 0x address on Solana is refused, and a mint on an EVM chain", n({ chain: "solana", address: EVM_MIXED }) === null && n({ chain: "base", address: MINT_OK }) === null);
    check("a short, a long and a non-hex 0x address are refused", n({ chain: "base", address: "0x1234" }) === null && n({ chain: "base", address: `${EVM_MIXED}00` }) === null && n({ chain: "base", address: `0x${"zz".repeat(20)}` }) === null);
    check("the all-zero address is no token", n({ chain: "base", address: `0x${"0".repeat(40)}` }) === null);
    check(
      "an empty, an over-long and a strange chain are refused",
      n({ chain: "", address: MINT_OK }) === null && n({ chain: "   ", address: MINT_OK }) === null && n({ chain: "a".repeat(33), address: MINT_OK }) === null && n({ chain: "sol ana", address: MINT_OK }) === null && n({ chain: "../etc", address: MINT_OK }) === null
    );
    check("a chain called 'constructor' is just a chain with no such address", n({ chain: "constructor", address: EVM_MIXED })?.chain === "constructor" && n({ chain: "__proto__", address: EVM_MIXED }) === null);
    check(
      "things that are not a chain and an address at all are refused, not thrown at",
      n(null) === null && n(undefined) === null && n({ chain: 5, address: MINT_OK } as never) === null && n({ chain: "solana" } as never) === null && n({ chain: "solana", address: "" }) === null && n({ chain: "solana", address: "x".repeat(200) }) === null
    );
    check("putting it in stored form twice changes nothing", show(n(n({ chain: " BNB ", address: EVM_MIXED })!)) === show({ chain: "bsc", address: EVM_MIXED.toLowerCase() }));
  }
  {
    const here = { evmChainId: 46630, cluster: "devnet" };
    const mint = { chain: "solana", address: "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAsigma" };
    const token = { chain: "robinhood", address: `0x${"ab".repeat(20)}` };
    const row = (over: Partial<Parameters<typeof resolveFromRecords>[2] & object> = {}) => ({ chain: "solana", evmChainId: null, ticker: "MEME", status: "LIVE", paired: false, listed: true, ...over });

    const stock = resolveFromRecords({ chain: "base", address: NVDA }, { chain: "base", symbol: "NVDAc", mayBuy: true }, null, here);
    check(
      "a registry stock: a stock, under its symbol, on no network of its own",
      show(stock) === show({ kind: "stock", chain: "base", address: NVDA, evmChainId: null, cluster: null, label: "NVDAc", mayBuy: true })
    );
    const unbought = resolveFromRecords({ chain: "robinhood", address: CRCL }, { chain: "robinhood", symbol: "CRCL", mayBuy: false }, null, here);
    check("one that cannot be bought here says so", unbought.kind === "stock" && !unbought.mayBuy);
    const shadowed = resolveFromRecords({ chain: "solana", address: AAPLX }, { chain: "solana", symbol: "AAPLx", mayBuy: true }, row({ ticker: "FAKE", status: "PENDING" }), here);
    check("a stock is never a launch: a row at a stock's address does not speak for it", shadowed.kind === "stock" && shadowed.label === "AAPLx");

    const live = resolveFromRecords(mint, null, row(), here);
    check(
      "a Solana launch: this deployment's cluster, no EVM network, its ticker, its state",
      show(live) === show({ kind: "launch", chain: "solana", address: mint.address, evmChainId: null, cluster: "devnet", label: "MEME", state: "live", paired: false, mayBuy: true })
    );
    const states = (["PENDING", "LIVE", "GRADUATED", "FAILED", "SOMETHING_NEW"] as const).map((status) => {
      const r = resolveFromRecords(mint, null, row({ status }), here);
      return r.kind === "launch" ? r.state : r.kind;
    });
    check("the row's status, as the service names it (and an unknown one is not open)", show(states) === show(["pending", "live", "graduated", "failed", "failed"]));
    const pairedLaunch = resolveFromRecords(mint, null, row({ paired: true }), here);
    check("a paired row is a paired launch", pairedLaunch.kind === "launch" && pairedLaunch.paired);

    const rh = resolveFromRecords(token, null, row({ chain: "robinhood", evmChainId: 46630, ticker: "RHOOD" }), here);
    check(
      "a Robinhood launch of this network: its network, no cluster",
      show(rh) === show({ kind: "launch", chain: "robinhood", address: token.address, evmChainId: 46630, cluster: null, label: "RHOOD", state: "live", paired: false, mayBuy: true })
    );
    {
      const said = resolveFromRecords(token, null, row({ chain: "robinhood", evmChainId: 46630, paired: true }), here);
      check("a Robinhood row's word that it is paired is not taken: the chain is asked when it is priced", said.kind === "launch" && !said.paired);
      const outside = resolveFromRecords(mint, null, row({ listed: false }), here);
      check("an account that is not on a launch's list of buyers may not buy it", outside.kind === "launch" && !outside.mayBuy);
    }
    check(
      "a Robinhood launch of the other network: wrong network",
      show(resolveFromRecords(token, null, row({ chain: "robinhood", evmChainId: 4663 }), here)) === show({ kind: "wrong-network", chain: "robinhood", address: token.address })
    );
    check("a Robinhood row with no network on it: wrong network", resolveFromRecords(token, null, row({ chain: "robinhood", evmChainId: null }), here).kind === "wrong-network");
    check(
      "a row found at this address on ANOTHER chain than the one asked: outside",
      resolveFromRecords({ chain: "base", address: token.address }, null, row({ chain: "robinhood", evmChainId: 46630 }), here).kind === "outside"
    );
    check("a row on a chain the launchpad does not trade on: outside", resolveFromRecords({ chain: "base", address: token.address }, null, row({ chain: "base" }), here).kind === "outside");
    check("no stock and no row: outside", show(resolveFromRecords(mint, null, null, here)) === show({ kind: "outside", chain: "solana", address: mint.address }));

    const named = (ticker: string) => {
      const r = resolveFromRecords(mint, null, row({ ticker }), here);
      return r.kind === "launch" ? r.label : "";
    };
    check("a ticker is trimmed and cut to thirty-two characters", named("  DOGE  ") === "DOGE" && named("X".repeat(80)).length === 32);
    check("control characters are dropped from it", named("DO\u0000GE\n\u001b[31m") === "DOGE[31m");
    check(
      "so are characters that are not seen, or that turn the text after them round",
      named("DO\u200bGE") === "DOGE" && named("\u202eEGOD\u202c") === "EGOD" && named("\u2066DOGE\u2069") === "DOGE" && named("DOGE\u2028\u2029") === "DOGE" && named("\ufeffDOGE\u00ad") === "DOGE"
    );
    check("a ticker made only of those is no ticker", [named("\u3164"), named("\u2800\u2800"), named("\u200b\u200d"), named("\u115f\u1160\uffa0")].every((n) => n === "Mint…igma"));
    check("letters of any script, and emoji, are kept", named("柴犬") === "柴犬" && named("ДОГЕ 🐕") === "ДОГЕ 🐕");
    check("an empty ticker falls back to a short form of the address, never to nothing", named("") === "Mint…igma" && named("   ") === "Mint…igma" && named("\u0000\n") === "Mint…igma");
  }

  // ── A dollar rate, asked of two ──
  {
    /** A world with two sources. `null` is a source that gives no answer. */
    const rates = (coin = "SOL") => {
      const w = { t: 1_800_000_000_000, oracle: 200 as number | null, pool: 200 as number | null, askedPool: 0 };
      const read = createRateCheck({
        now: () => w.t,
        coin,
        oracle: async () => {
          if (w.oracle === null) throw Object.assign(new Error("https://oracle.example/?key=SECRET"), { code: "E_ORACLE" });
          return w.oracle;
        },
        pool: async () => {
          w.askedPool += 1;
          return w.pool;
        },
      });
      return { w, read, usd: async (oracle: number | null, pool: number | null) => {
        w.oracle = oracle;
        w.pool = pool;
        const r = await read();
        return r.ok ? r.usd : null;
      } };
    };

    {
      const { w, usd, read } = rates();
      check("a process's first rate is put to the second source, and the oracle's is used when they agree", (await usd(200, 201)) === 200 && w.askedPool === 1);
      check("a rate close to the last one used is used, and nobody else is asked", (await usd(200 * (1 + RATE_JUMP_FRACTION * 0.9), null)) !== null && w.askedPool === 1);
      await usd(200, null);
      check("one wrong answer: the second source is asked, and the one nearer the last rate used is the rate", (await usd(100, 201)) === 201 && w.askedPool === 2);
      check("a real crash that both sources saw is the rate AT ONCE", (await usd(150, 151)) === 150);
      check("and is what the next answer is held against", (await usd(151, null)) === 151 && w.askedPool === 3);
      check("a crash only one of them has seen yet: the one that has not moved, and never nothing", (await usd(120, 150)) === 150 && (await usd(150, 120)) === 150);
      check("the oracle down: the second source stands in, close to the last rate used", (await usd(null, 152)) === 152);
      const both = await (async () => { w.oracle = null; w.pool = null; return read(); })();
      check("both down: no rate, named by its kind and not its message", !both.ok && both.detail.includes("E_ORACLE") && !both.detail.includes("SECRET"));
    }
    {
      // Nothing to compare with: a process that has just started.
      const { usd } = rates();
      check("a process with no memory and two sources that disagree has no rate", (await usd(100, 200)) === null);
      check("they agree again: it has one", (await usd(200, 199)) === 200);
      for (const [what, oracle, pool] of [
        ["one source", 200, null],
        ["whichever of the two it is", null, 201],
      ] as const) {
        const alone = rates();
        const say = async (o: number | null, p: number | null) => {
          alone.w.oracle = o;
          alone.w.pool = p;
          return alone.read();
        };
        const first = await say(oracle, pool);
        check(`a process with no memory takes ${what} at its word, and says that it is one answer`, first.ok && first.usd === (oracle ?? pool) && first.oneAnswer === true, show(first));
        alone.w.t += RATE_SECOND_ANSWER_MS - 1;
        const again = await say(oracle, pool);
        check("... for as long as that source may be giving the same answer again", again.ok && again.oneAnswer === true, show(again));
        alone.w.t += 1;
        const later = await say(oracle, pool);
        check("a minute on it has been asked again, and says the same: two answers", later.ok && later.oneAnswer === undefined, show(later));
      }
      const borne = rates();
      const lone = await borne.usd(200, null);
      borne.w.t += RATE_COMPARE_EVERY_MS;
      borne.w.pool = 201;
      const both = await borne.read();
      check("and one that both sources gave was never one answer", lone === 200 && both.ok && both.oneAnswer === undefined);
      check(
        "a price says of itself that its rate was one answer, and only then",
        (() => {
          const venue = { ok: true as const, spotNative: 1, source: "solana-curve" as const };
          const one = priceRead(venue, { ok: true, usd: 2, oneAnswer: true }, 9);
          const two = priceRead(venue, { ok: true, usd: 2 }, 9);
          return one.ok && one.observation.oneAnswer === true && two.ok && !("oneAnswer" in two.observation);
        })()
      );
      const agree = rates();
      check("two answers within the agreement are one rate", (await agree.usd(200, 200 * (1 + RATE_AGREE_FRACTION * 0.9))) === 200);
    }
    {
      // A source that has stopped says the same figure for ever, and every
      // answer of it is close to the last one used.
      const { w, usd } = rates();
      await usd(200, 200);
      const asked = w.askedPool;
      w.t += RATE_COMPARE_EVERY_MS - 1;
      check("a rate that does not move is not put to the second source at every look", (await usd(200, 150)) === 200 && w.askedPool === asked);
      w.t += 1;
      check("but it is every five minutes: one that has stopped is not believed against one that speaks", (await usd(200, 150)) === null && w.askedPool === asked + 1);
      w.t += SWEEP_EVERY_MS;
      check("the other's word is a jump, and is waited for like any other", (await usd(200, 150.5)) === null);
      w.t += RATE_SECOND_ANSWER_MS;
      check("said again a minute later it is the rate", (await usd(200, 151)) === 151);
      w.t += SWEEP_EVERY_MS;
      check("and stays so for as long as the first goes on saying the same", (await usd(200, 152)) === 152);
      w.t += SWEEP_EVERY_MS;
      check("until that one speaks again", (await usd(153, 152)) === 153);

      const calm = rates();
      await calm.usd(200, 200);
      calm.w.t += RATE_COMPARE_EVERY_MS;
      check("a coin that has stood still for both is still the rate", (await calm.usd(200, 200)) === 200);
      calm.w.t += SWEEP_EVERY_MS;
      check("one that has stopped does not count, however close to it the other still is", (await calm.usd(200, 201)) === 201);
      const askedThen = calm.w.askedPool;
      calm.w.t += SWEEP_EVERY_MS;
      check("... and the other is asked at every look for as long as it stands still", (await calm.usd(200, 202)) === 202 && calm.w.askedPool === askedThen + 1);
      calm.w.t += SWEEP_EVERY_MS;
      check("... a jump of the only one that speaks is said twice, though the one that has stopped is not far from it", (await calm.usd(200, 194)) === null);
      calm.w.t += SWEEP_EVERY_MS;
      check("... until the first speaks again", (await calm.usd(203, 202)) === 203);
      calm.w.t += SWEEP_EVERY_MS;
      check("... and is then the rate by itself, as before", (await calm.usd(204, 150)) === 204);
      const silentOther = rates();
      await silentOther.usd(200, 200);
      silentOther.w.t += RATE_STOPPED_MS - 1;
      check("the only one that speaks is the rate, though it has said the same for almost five minutes", (await silentOther.usd(200, null)) === 200);
      silentOther.w.t += 1;
      check("one that has stopped, while the other says nothing, is no rate: what the coin costs now, nobody knows", (await silentOther.usd(200, null)) === null);
      const said = await silentOther.read();
      check("... and says so", !said.ok && said.detail === "the SOL rate has not moved for minutes, and nothing else gives one", show(said));
      for (let i = 0; i < 4 * 60 * 2; i += 1) {
        silentOther.w.t += SWEEP_EVERY_MS;
        if ((await silentOther.usd(200, null)) !== null) throw new Error("a stopped rate was used");
      }
      check("... for as long as that lasts; the first word of either is the rate again, and says that it rests on one answer", (await silentOther.usd(150, null)) === 150 && show(await silentOther.read()) === show({ ok: true, usd: 150, oneAnswer: true }));
      const poolAlone = rates();
      await poolAlone.usd(null, 200);
      poolAlone.w.t += RATE_STOPPED_MS;
      check("the same of the second source, where the oracle says nothing", (await poolAlone.usd(null, 200)) === null && (await poolAlone.usd(null, 201)) === 201);

      const pool = rates();
      await pool.usd(200, 200);
      pool.w.t += RATE_COMPARE_EVERY_MS;
      check("a second source that has stopped does not count against the oracle", (await pool.usd(205, 200)) === 205);
      pool.w.t += RATE_COMPARE_EVERY_MS;
      check("... however far apart they come to be", (await pool.usd(211, 200)) === 211);

      const slow = rates();
      let [market, worst] = [200, 0];
      await slow.usd(200, 200);
      for (let i = 0; i < 480; i += 1) {
        slow.w.t += SWEEP_EVERY_MS;
        market *= 0.999;
        const got = await slow.usd(200, market);
        if (got !== null) worst = Math.max(worst, Math.abs(got / market - 1));
      }
      check("an oracle that stops while its coin falls by a third in two hours is never far behind for long", worst < 0.09, show(worst));
    }
    {
      // A process idle for longer than the memory starts over.
      const { w, usd } = rates();
      await usd(200, 200);
      w.t += RATE_MEMORY_MS + 1;
      check("after a long silence both are asked again, and a rate they agree on is used however far it has gone", (await usd(90, 91)) === 90 && w.askedPool === 2);
      w.t += RATE_MEMORY_MS + 1;
      check("and one they do not agree on is not", (await usd(200, 90)) === null);
    }
    {
      // One source only, and it jumps.
      const { w, usd } = rates();
      await usd(200, null);
      check("a jump from the only source that speaks is not used at its first word", (await usd(150, null)) === null);
      w.t += RATE_SECOND_ANSWER_MS - 1;
      check("nor a millisecond short of a separate answer", (await usd(150, null)) === null);
      w.t += 1;
      check("a separate answer that says the same makes it the rate", (await usd(150, null)) === 150);
      check("and a small move from there needs nobody", (await usd(151, null)) === 151);
    }
    {
      const { w, usd } = rates();
      await usd(200, null);
      await usd(100, null);
      check("the old level coming back is used at once: the jump was one wrong answer", (await usd(199, null)) === 199);
      w.t += RATE_SECOND_ANSWER_MS;
      check("and the wrong answer is forgotten: said again a minute later, it is a first word again", (await usd(100, null)) === null);
    }
    {
      // A market that keeps falling, seen by one source: nobody is blinded for ever.
      const { w, usd } = rates();
      await usd(200, null);
      const got: (number | null)[] = [];
      for (let i = 1; i <= 12; i += 1) {
        w.t += SWEEP_EVERY_MS;
        got.push(await usd(200 * Math.pow(0.985, i), null));
      }
      const blindFor = got.findIndex((x) => x !== null) + 1;
      check("a fall that never stops is followed all the same, no more than a minute behind", blindFor > 0 && blindFor * SWEEP_EVERY_MS <= RATE_SECOND_ANSWER_MS + 2 * SWEEP_EVERY_MS, show(got.map((x) => x && Math.round(x))));
      check("and no rate used on the way was below what the source had said", got.every((x, i) => x === null || x >= 200 * Math.pow(0.985, i + 1) - 1e-9));
    }
    {
      const { w, usd } = rates();
      await usd(200, null);
      await usd(150, null);
      w.t += RATE_SECOND_ANSWER_MS;
      check("a second word the OTHER way from the last rate confirms nothing", (await usd(260, null)) === null);
      w.t += RATE_SECOND_ANSWER_MS;
      check("two words the same way: the nearer of the two is the rate", (await usd(240, null)) === 240);
      const far = rates();
      await far.usd(200, null);
      await far.usd(150, null);
      far.w.t += RATE_SECOND_ANSWER_MS;
      check("the nearer one is the first word when the second has gone further", (await far.usd(100, null)) === 150);
      const old = rates();
      await old.usd(200, null);
      await old.usd(150, null);
      old.w.t += RATE_DOUBT_KEPT_MS + 1;
      check("a word said too long ago is not one of the two", (await old.usd(150, null)) === null);
    }
    check(
      "answers that are not a figure are no answer",
      (await Promise.all([Number.NaN, 0, -5, Number.POSITIVE_INFINITY].map((x) => rates().usd(x, null)))).every((x) => x === null) &&
        (await rates().usd(Number.NaN, 200)) === 200
    );
    {
      // The second source never answers: the wait for it is bounded, and the
      // first one is taken by itself. (Real time: a real timer is what bounds it.)
      const w = { t: 0 };
      const read = createRateCheck({ now: () => w.t, coin: "SOL", oracle: async () => 200, pool: () => Promise.reject(new Error("https://feed.example/?key=SECRET")) });
      const r = await read();
      check("a second source that fails is a second source that says nothing", r.ok && r.usd === 200);
    }

    // End to end with the evaluator: one wrong answer cannot make a stop
    // ready, and in a real crash nobody is held up.
    {
      const venue = { ok: true as const, spotNative: 0.005, source: "solana-curve" as const }; // $1.00 at $200
      const looks = async (levelUsd: number, answers: [number | null, number | null][], warm: boolean) => {
        const { w, read } = rates();
        if (warm) await read();
        let o: WatchedOrder = { kind: "stop-loss", levelUsd, status: "open", pendingSince: null, expiresAt: null };
        const said: string[] = [];
        for (const [oracle, pool] of answers) {
          w.t += SWEEP_EVERY_MS;
          w.oracle = oracle;
          w.pool = pool;
          const got = priceRead(venue, await read(), w.t);
          const d = evaluateOrder(o, got.ok ? got.observation : null, w.t);
          said.push(d.type);
          if (d.type === "pending") o = { ...o, pendingSince: d.since };
          if (d.type === "clear-pending") o = { ...o, pendingSince: null };
        }
        return said.join();
      };
      const wrongForAMinute: [number, number][] = [[100, 200], [100, 200], [100, 200], [100, 200]];
      check("one wrong answer of the oracle, for its whole minute: the stop just waits", (await looks(0.9, wrongForAMinute, true)) === "none,none,none,none");
      check("in a process that has just started it is not judged at all", (await looks(0.9, wrongForAMinute, false)) === "unpriced,unpriced,unpriced,unpriced");
      const aloneAndWrong: [number, number | null][] = [[100, null], [100, null], [100, null], [100, null]];
      check(
        "nor does it make one ready where the second source is down as well: its two sightings are one answer",
        (await looks(0.9, aloneAndWrong, false)) === "pending,none,none,none" && (await looks(0.9, [...aloneAndWrong, [200, null]], false)).endsWith("unpriced")
      );
      check(
        "said twice by the only source that speaks, a minute apart, it does: nobody is left waiting for a source that is down",
        (await looks(0.9, [...aloneAndWrong, [100, null]], false)) === "pending,none,none,none,trigger"
      );
      check("a real crash that both saw makes a stop ready at the second look, as any fall does", (await looks(0.9, [[170, 171], [168, 169]], true)) === "pending,trigger");
    }
  }

  finished = true;
  console.log(`pricesDecide: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  finished = true;
  console.error(`FAIL the check itself threw: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
