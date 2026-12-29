"use client";

// usePhoneTrade — the phone token page's buy and sell, on the SAME engines as
// the desktop ticket (TradePanel in tradeViewV2/TradeViewV2.tsx), routed the
// same way and with the same checks in the same order:
//
//   a registry stock      useStockBuy: priced first (a dry run, nothing
//                         locked), then bought at that exact all-in total,
//                         from the USD balance. One on Solana is sold back
//                         into it (useDollarSale); on another network there
//                         is no Sell yet.
//   a coin on Solana      the same two, in one slide each way: what is typed
//   from outside          is all that leaves the balance, the fee included.
//   a Robinhood launch    useEvmTrade: the Sigma wallet's ETH, dollars turned
//                         to wei at the live rate past the submit only.
//   everything else       useTokenTrade: the bonding curve or the Sigma pool
//                         by the launch's phase, the Sigma wallet's SOL. What
//                         is missing of it is made up out of the USD balance,
//                         and what a sale brings goes back into it
//                         (execution/silentSwap.ts), wherever Sigma's programs
//                         are on the network the dollars are on.
//
// Nothing here decides what can be traded: a token the engine refuses is
// refused by the engine, exactly as on the desktop ticket. Founder,
// 2026-12-23: "buying and selling both work just fine".
//
// LAUNCHED WITH US, OR JUST TRADED WITH US (his D3, the decisions register).
// A token launched here pays 1.30% in all on its curve and its pool (0.30%
// past the size line on Solana); one that did not is the lower tier (0.70%
// on Solana, FEE-MAP.md), and a stock counts as not launched with us. The
// tier is the program's and the server's to charge: this screen shows no fee
// of its own, as the desktop ticket shows none, except a stock's all-in
// total, which is confirmed before it is spent. A coin from outside on
// another network than Solana cannot be bought here yet, so the engine's
// answer for one is a refusal; this file only words that refusal as the DEX
// screener already does, instead of the shared guard's sentence about another
// chain, and never sends anyone to add funds or connect a wallet for it first.
//
// WHOSE COIN IT IS is looked up again on the server. A board can miss that a
// coin was launched here; its page then finds out with what is held of it
// (/api/positions/held), and it is traded as the launch it is.
//
// THE ONE ADDITION is a demo token (a fixture off terminalData): nothing about
// one is ever sent. With the Demo switch on its page trades it as a practice
// run does (practiceTrade), and it ends as a real trade ends (founder,
// 2026-12-27: "Make sure [there] is no sample market text after it's done. No
// preview data badges nothing. Market ready"). The page does the same, with
// that switch on, for a token this file could only turn down: an outside one,
// and a stock.
//
// DIAMONDS. The founder's locked rule D9 (2026-12-11; the decisions register):
// "The meme-token buy rate equals the perps and stock rate, the same per
// dollar on buys and sells. Only meme-token sells earn the lighter rate."
// Restated by him on 2026-12-23: "diamonds are on all trades and
// transactions". So every real buy and sell reports the diamonds its dollars
// come to at the points engine's own rates (phoneTradeMath.tradeDiamonds).
// The same register's D10 holds too: "The diamond counter moves only on
// recorded points", so nothing here touches the counter; the after-trade
// screen states the trade's diamonds and the counter follows the engine.
// ⚠️ What the engine RECORDS today is narrower than D9 (the register's own
// "D9 status" list and FEE-MAP.md say so): src/lib/points.ts adds up
// TokenTrade (bonding-curve trades) and the perps fill ledger, and reads
// neither DexSwap (a graduated token's pool) nor anything for Robinhood or
// stock trades. That is points-engine work, not this file's.
//
// The amount is DOLLARS everywhere on the page. SOL and ETH exist only past
// the submit, converted at the live rate, and a missing rate refuses the
// order instead of guessing one.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { getTerminalEntryByMint } from "@/components/launchpad/terminalData";
import { useTv2Display, useTv2Launch } from "@/components/launchpad/tradeViewV2/tokenContext";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { venueRefusal } from "@/lib/evm/evmTradeCore";
import { useEvmTrade } from "@/lib/evm/useEvmTrade";
import { launchTradeChain } from "@/lib/launchpad/tradeChainGuard";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { useNativeUsd, useSolUsd } from "@/lib/launchpad/useSolUsd";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { ASSUMED_COMPUTE_UNITS } from "@/lib/priorityFee";
import { bankAfter, fundFirst, mostUsd, SOL, whyNotFunded } from "@/lib/execution/silentSwap";
import type { HeldAnswer } from "@/lib/execution/solana/holding";
import { solanaSteps } from "@/lib/execution/solanaSteps";
import { useDollarSale, type SaleSize } from "@/lib/execution/useDollarSale";
import { executionFeeLamports } from "@/lib/launchpad/firstBuy";
import { resolveSniperPlan } from "@/lib/launchpad/sniperMode";
import { associatedTokenAddressFor } from "@/lib/solana/quickSell";
import { useReferrerWallet } from "@/lib/solana/useReferrerWallet";
import { tradeFailureWords } from "@/lib/solana/describeTxError";
import { NoWalletError, TxError } from "@/lib/solana/useSigma";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { getConnection, IS_MAINNET } from "@/lib/solanaConfig";
import type { StockToken } from "@/lib/stocks/spotEquities";
import {
  maxStockNotionalUsdFor,
  stockLateFillSentence,
  stockPendingSentence,
  stockSellRefusal,
  stockUnconfirmedSentence,
  ticketRefusal,
} from "@/lib/stocks/stockBuyCopy";
import { useStockBuy, type DollarAsset, type StockPreview } from "@/lib/stocks/useStockBuy";
import { toast } from "@/lib/ui/toast";
import { curveWhitelist } from "./curveWhitelist";
import { MAX_ORDER_USD, tradeDiamonds, usdToWei, type TradeSide } from "./phoneTradeMath";
import { useRead } from "./useRead";
import { useWalletMoved, walletMoved } from "./walletMoved";

export type TradeKind = "solana" | "robinhood" | "stock" | "demo";

/** A trade that happened, or a practice run's. */
export interface TradeDone {
  side: TradeSide;
  /** Dollars, as the order was sized. */
  usd: number;
  /** The signature, hash or order id; `PRACTICE_ID` where nothing was sent. */
  id: string;
  /** Diamonds this trade comes to; null where there is nothing to say (an
   *  NFT, or a sell whose dollars are not known). */
  diamonds: number | null;
}

export type TradeOutcome =
  | { status: "done"; done: TradeDone }
  /** A stock's first slide: the all-in total to confirm. Nothing is locked. */
  | { status: "priced"; totalMicro: bigint }
  /** Sent, and not filled yet (a stock order still working). */
  | { status: "pending"; message: string }
  /** Not traded, and `message` says why. Every engine finds out before it says
   *  so: a trade whose answer got lost is looked up on chain, and the slide
   *  keeps saying "Buying…" until that is known. Nobody is told a trade may
   *  have gone through (founder, 2026-12-24).
   *  `mayHaveSent` FALSE IS A PROMISE that nothing was traded. True only for a
   *  stock order the server itself has not settled, with its `txId` if known. */
  | { status: "refused"; message: string; mayHaveSent: boolean; txId?: string }
  /** The slide did something else first: sign-in, funding, a wallet connect. */
  | { status: "handled" };

/** Why a side cannot be traded right now: the bar's words, what a tap does
 *  instead (when there is something to do), and the longer sentence. */
export interface TradeGate {
  label: string;
  act?: () => void;
  notice?: string;
}

export interface PhoneTrade {
  kind: TradeKind;
  /** A practice run, or a sample token (see practiceTrade): nothing is sent,
   *  so no gate stands in the way and cash limits nothing. */
  practice?: boolean;
  gate: (side: TradeSide) => TradeGate | null;
  /** Dollars the buy side can spend. Null while it is not known. */
  availableUsd: number | null;
  /** What of that is in the wallet as the network's own coin, for a screen that
   *  pays with nothing else. Left out where nothing is. */
  walletUsd?: number | null;
  /** What "100%" of it means, with the fee reserve held back. */
  maxBuyUsd: number | null;
  /** The viewer's position, in tokens and in dollars. Null while unknown. */
  heldTokens: number | null;
  heldUsd: number | null;
  /** Something of this token is held, and it can be sold from here. */
  canSell: boolean;
  /** Held or not, it can only be bought from here. */
  buyOnly?: boolean;
  /** It is traded out of the USD balance and into it: a stock, and a coin from
   *  outside. */
  inDollars?: boolean;
  deposit: () => void;
  buy: (usd: number, opts?: { slippagePct?: number; confirmTotalMicro?: bigint }) => Promise<TradeOutcome>;
  sell: (sizing: { pct: number } | { usd: number }, opts?: { slippagePct?: number }) => Promise<TradeOutcome>;
}

/** How long a practice fill takes, so the bar's "Buying…" is seen. */
const PRACTICE_MS = 650;
/** What stands for the signature where nothing was sent. */
export const PRACTICE_ID = "practice";

/** The same trade with nothing behind it: a sample token's, and any token's
 *  on the preview's practice run. Founder, 2026-12-23, of the old preview link that
 *  opened the success screen with the page: "it rushes me straight through
 *  looking at the chart and pretends I buy right away. I should have to hit
 *  buy then based on my setting for quick buy or regular I should have to
 *  potentially go through the longer two step buy modal then see the
 *  confetti and the diamond pts and create thesis button."
 *
 *  So on a practice run every step is the real screen and the last one sends
 *  NOTHING: no gate (the preview has no wallet to connect or fund), and the
 *  slide answers after a moment as a filled trade of the dollars typed, with
 *  the diamonds those dollars come to. The page decides when: on a sample
 *  token always; with the Demo switch on, on a token Sigma has no market for;
 *  on any other only in a development build that was asked (practiceOn).
 *
 *  SELL IS OFFERED AS IT IS ON A REAL RUN: only with something held (founder,
 *  2026-12-23: "The buy and sell button only display both when the holder
 *  owns this asset otherwise it is just a buy button the way we had it
 *  before"). On a practice run that is what the wallet really holds plus
 *  `pretendHeldUsd`, what the run itself has bought and not yet sold
 *  (usePracticePosition). So a practice buy is what makes Sell appear, and a
 *  practice sale of all of it takes Sell away again. */
export function practiceTrade(live: PhoneTrade, pretendHeldUsd: number): PhoneTrade {
  const asset = live.kind === "stock" ? "stock" : "meme";
  const held = (live.heldUsd != null && live.heldUsd > 0 ? live.heldUsd : 0) + (pretendHeldUsd > 0 ? pretendHeldUsd : 0);
  const fill = (side: TradeSide, usd: number) =>
    new Promise<TradeOutcome>((resolve) => {
      window.setTimeout(
        () => resolve({ status: "done", done: { side, usd, id: PRACTICE_ID, diamonds: tradeDiamonds(side, usd, asset) } }),
        PRACTICE_MS
      );
    });
  const none: TradeOutcome = { status: "refused", message: "Enter an amount first.", mayHaveSent: false };
  return {
    ...live,
    practice: true,
    gate: () => null,
    canSell: !live.buyOnly && held > 0,
    heldUsd: held > 0 ? held : live.heldUsd,
    buy: (usd) => (usd > 0 ? fill("buy", usd) : Promise.resolve(none)),
    sell: (sizing) => {
      const usd = "usd" in sizing ? sizing.usd : (held * sizing.pct) / 100;
      return usd > 0 ? fill("sell", usd) : Promise.resolve(none);
    },
  };
}

/** ETH the Robinhood 100% holds back for network fees (the ticket's own
 *  client-side estimate; gas policy never lives in a contract). */
const EVM_MAX_GAS_RESERVE_ETH = 0.001;
/** Lamports the network takes beside a trade's price, at most, its fee apart: the
 *  two accounts a first purchase opens (the coin's, and the curve's own record of
 *  the buyer) and what any wallet has to keep. A sale opens none. */
const BUY_TAKES = 3_000_000n;
const SALE_TAKES = 1_000_000n;
/** And that fee, as this trade will be sent. */
const networkFee = () => executionFeeLamports(resolveSniperPlan(getActivePreset()), ASSUMED_COMPUTE_UNITS, 1);

const notSent = (message: string): TradeOutcome => ({ status: "refused", message, mayHaveSent: false });

/** An order no venue can take. The phone names no reason that is ours to fix
 *  (founder: no deployment or status words on a phone screen). */
const cannotTrade = (ticker: string) => notSent(`${ticker} can't be traded right now. Nothing was charged.`);
/** The Solana engines' ways of saying there is no Sigma market for a mint. */
const NO_MARKET = new Set(["MARKET_NOT_FOUND", "POOL_NOT_FOUND"]);

interface Held {
  raw: bigint;
  decimals: number;
}

/** What a Solana wallet holds of a coin. */
async function readHeld(mint: string, owner: string): Promise<Held> {
  const connection = getConnection();
  const ata = await associatedTokenAddressFor(connection, new PublicKey(mint), new PublicKey(owner));
  if (!(await connection.getAccountInfo(ata, "confirmed"))) return { raw: 0n, decimals: 0 };
  const { value } = await connection.getTokenAccountBalance(ata, "confirmed");
  return { raw: BigInt(value.amount), decimals: value.decimals };
}

/** What kind of token this is, which decides the engine its trades go to.
 *  Fixture first, then the chain (the dock's order: a fixture's mint fails
 *  every parser, and must never be described as a real market). */
export function tradeKindOf(stock: StockToken | null, token: { mint: string; chain?: string | null }): TradeKind {
  if (stock) return "stock";
  if (getTerminalEntryByMint(token.mint) !== null) return "demo";
  return token.chain === "robinhood" ? "robinhood" : "solana";
}

export function usePhoneTrade(
  stock: StockToken | null,
  /** The token's price now, as the page shows it: the position is valued at
   *  it, so the two always agree. Null while there is none. No order is sized
   *  by it: a sell in dollars asks the market itself (below). */
  priceNow: number | null
): PhoneTrade {
  const launch = useTv2Launch();
  const router = useRouter();
  const demo = useDemoMode();
  const wallet = useSigmaWallet();
  const session = useSigmaSessionWallet();
  const { price: solUsd } = useSolUsd();
  const referrer = useReferrerWallet();

  const kind = useMemo(() => tradeKindOf(stock, { mint: launch.mint, chain: launch.chain }), [stock, launch.mint, launch.chain]);
  const isEvm = kind === "robinhood";
  const isStock = kind === "stock";
  // A token Sigma did not launch (and that is not a stock): the engines are
  // still asked, since a failed join can mark a real launch this way; only
  // their "no market for this mint" answers are reworded.
  const { isSigma } = useTv2Display();
  const outside = kind === "solana" && !isSigma;
  // Whether the Solana engines can take this mint at all (an 0x address on
  // another chain, or a `chain:address` row identity, cannot).
  const solanaMint = launchTradeChain(launch.mint) === "solana";

  // ── What the USD balance trades: a stock, and a coin from outside ──
  // What is held of one is asked of the server, which looks on the network the
  // dollars are on: this browser talks to the one Sigma's programs are on.
  const bareMint = launch.mint.replace(/^solana:/, "");
  const outsideMint = outside && launchTradeChain(bareMint) === "solana" ? bareMint : null;
  const dollarMint = stock ? (stock.chain === "solana" ? stock.address : null) : outsideMint;
  const owned = useRead<HeldAnswer>(dollarMint && session.status !== "no-session" ? `/api/positions/held?token=${dollarMint}` : null);
  const inWallet = owned.data && typeof owned.data.sellable === "string" ? owned.data : null;
  const market = inWallet?.market ?? null;
  const coin = useMemo<DollarAsset | null>(
    () =>
      outsideMint && market !== "sigma"
        ? // Its decimals are the server's to read.
          { chain: "solana", address: outsideMint, symbol: launch.ticker.replace(/^\$/, ""), name: launch.name, decimals: 0, coin: { imageUrl: launch.imageUrl ?? null } }
        : null,
    [outsideMint, market, launch.ticker, launch.name, launch.imageUrl]
  );
  const asset = stock ?? coin;
  // A fixed-raise presale's buy is a contribution with no tokens-out leg.
  const isPresale = launch.kind === "max" && launch.phase === "presale";

  // Every engine is called on every render (the rules of hooks). Each is
  // inert until used: the EVM hook is `enabled: false` off Robinhood, and the
  // USD balance is read only where it is what is spent.
  const trade = useTokenTrade(launch);
  const evm = useEvmTrade({ mint: launch.mint, ticker: launch.ticker, enabled: isEvm });
  const { price: ethUsd } = useNativeUsd(isEvm ? "robinhood" : "solana");
  const stockEngine = useStockBuy();
  const saleEngine = useDollarSale();
  const curved = kind === "solana" && !coin;
  // A launch is settled in SOL. Where the dollars are on the same network, they
  // are what it is bought with and what it is sold for.
  const outOfDollars = IS_MAINNET && curved && solanaMint;
  const ledger = useLedgerBalance({ enabled: asset !== null || outOfDollars });

  // ── The position in a launch (Solana): the wallet's token account, as the
  // ticket reads it. Null while loading or after a failed read; a real zero
  // when the wallet never held any. ──
  const [position, setPosition] = useState<Held | null>(null);
  const [positionVersion, setPositionVersion] = useState(0);
  // The last read of it, answered or still on its way: what a sale is sized by.
  const heldRead = useRef<Promise<Held | null>>(Promise.resolve(null));
  // Of another coin, or in another wallet, nothing is known yet.
  useEffect(() => setPosition(null), [curved, wallet.address, launch.mint]);
  useEffect(() => {
    let cancelled = false;
    // Not a Solana mint, or the read failed: no position to state.
    const read = curved && wallet.address && launch.mint ? readHeld(launch.mint, wallet.address).catch(() => null) : Promise.resolve(null);
    heldRead.current = read;
    void read.then((held) => {
      if (!cancelled) setPosition(held);
    });
    return () => {
      cancelled = true;
    };
  }, [curved, wallet.address, launch.mint, positionVersion]);

  // Whatever moved the wallet, from this screen or another one: what is in it is
  // read again. What was there stays on screen until then.
  const { refresh: refreshWallet } = wallet;
  const { refresh: refreshEvm } = evm;
  const { reload: readOwned } = owned;
  useWalletMoved(() => {
    if (isEvm) refreshEvm();
    if (dollarMint) readOwned();
    if (kind !== "solana") return;
    void refreshWallet();
    setPositionVersion((v) => v + 1);
  });

  // ── Balances, in dollars. Withheld (null) until the rate answers: never
  // valued at a guessed rate, never a false $0.00. ──
  const solBalance = wallet.solBalance;
  const hasSol = (solBalance ?? 0) > 0;
  const ethBalance = evm.nativeBalanceWei == null ? null : Number(evm.nativeBalanceWei) / 1e18;
  const ledgerUsd =
    session.status === "no-session" || ledger.loading || ledger.error !== null || ledger.balance === null
      ? null
      : microUsdToDisplay(ledger.balance.available);
  // Dollars that make up for the SOL a launch costs.
  const besideUsd = outOfDollars ? ledgerUsd : 0;
  const walletUsd: number | null | undefined = asset
    ? undefined
    : isEvm
      ? ethBalance == null || ethUsd == null
        ? null
        : ethBalance * ethUsd
      : solBalance == null || solUsd == null
        ? null
        : solBalance * solUsd;
  const availableUsd: number | null = asset ? ledgerUsd : walletUsd == null || besideUsd === null ? null : walletUsd + besideUsd;
  const maxBuyUsd: number | null = asset
    ? ledger.balance !== null && ledgerUsd !== null
      ? stock
        ? maxStockNotionalUsdFor(stock.chain, ledger.balance.available)
        : // A coin's fee is in the amount: all of it can be spent, to the cent.
          Math.min(MAX_ORDER_USD, Number(ledger.balance.available / 10_000n) / 100)
      : null
    : isEvm
      ? ethBalance == null || !ethUsd || ethUsd <= 0
        ? null
        : Math.min(MAX_ORDER_USD, Math.floor(Math.max(0, ethBalance - EVM_MAX_GAS_RESERVE_ETH) * ethUsd))
      : solBalance == null || !solUsd || solUsd <= 0 || besideUsd === null
        ? null
        : Math.min(MAX_ORDER_USD, mostUsd(SOL, { coins: solBalance, usdEach: solUsd, dollars: besideUsd }));

  // A stock in shares, as it is priced.
  const heldTokens: number | null = asset
    ? inWallet
      ? (Number(inWallet.sellable) / 10 ** inWallet.decimals) * inWallet.perToken
      : null
    : kind === "demo"
      ? null
      : isEvm
        ? evm.tokenBalanceRaw == null
          ? null
          : Number(evm.tokenBalanceRaw) / 10 ** evm.tokenDecimals
        : position
          ? Number(position.raw) / 10 ** position.decimals
          : null;
  const priceUsd = priceNow != null && priceNow > 0 && Number.isFinite(priceNow) ? priceNow : null;
  const heldUsd = heldTokens != null && priceUsd != null ? heldTokens * priceUsd : null;
  const canSell = kind !== "demo" && (heldTokens ?? 0) > 0;
  const buyOnly = stock !== null && stock.chain !== "solana";

  const signIn = useCallback(() => {
    router.push(`/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
  }, [router]);
  const deposit = useCallback(() => {
    if (isEvm) openFundingSheet({ chain: "robinhood" });
    else openFundingSheet();
  }, [isEvm]);

  // ── Why a side cannot trade right now (the ticket's own states) ──
  const evmNotice: string | null = !isEvm
    ? null
    : !evm.configured
      ? "Robinhood trading isn't available right now."
      : !evm.walletAddress
        ? evm.walletStatus === "unavailable"
          ? "Robinhood trading needs your Sigma wallet, which couldn't load. Refresh the page."
          : evm.walletStatus === "signed-out"
            ? "Sign in to trade. Robinhood trades are signed by your Sigma wallet."
            : "Your Sigma wallet is still being set up. Try again in a moment."
        : null;
  const gate = useCallback(
    (side: TradeSide): TradeGate | null => {
      if (kind === "demo") return null;
      if (asset) {
        if (session.status === "no-session") return { label: "Sign in to trade", act: signIn };
        // With nothing to buy a coin with, the bar leads to it, as it does for
        // a launch.
        if (coin && side === "buy" && ledgerUsd !== null && ledgerUsd < 0.01) return { label: "Add funds", act: deposit };
        return null;
      }
      if (isEvm) {
        if (!evm.configured) return { label: "Not available right now", notice: evmNotice ?? undefined };
        if (!evm.walletAddress) {
          if (evm.walletStatus === "signed-out") return { label: "Sign in to trade", act: signIn };
          return {
            label: evm.walletStatus === "unavailable" ? "Wallet unavailable" : "Setting up your wallet…",
            notice: evmNotice ?? undefined,
          };
        }
        if (evm.venue === null) return { label: "Loading market…" };
        const paused = evm.venue.kind === "curve" && side === "buy" && evm.venue.buysPaused;
        if (paused) return { label: "Buys are paused", notice: "Buys are paused right now. Selling still works." };
        if (evm.venue.kind === "graduating") {
          return { label: "Pool opening", notice: "Pool opening. Trading resumes when it's live." };
        }
        if (evm.venue.kind === "pool") {
          const no = venueRefusal(evm.venue, side);
          return no ? { label: "Not available right now", notice: no.message } : null;
        }
        if (evm.venue.kind === "unavailable") return { label: "Not available right now", notice: evm.venue.reason };
        return null;
      }
      // A mint the Solana engines cannot take has nothing to fund or connect
      // for: the slide answers it.
      if (!solanaMint) return null;
      // Solana. A buy needs SOL, or dollars where they make up for it; with
      // neither the bar leads to it.
      const nothing = !hasSol && besideUsd !== null && besideUsd < 0.01;
      if (side === "buy" && (nothing || (outOfDollars && !wallet.address))) {
        if (!wallet.address) {
          if (session.status === "no-session") return { label: "Sign in to trade", act: signIn };
          return { label: wallet.ready || session.status === "error" ? "Wallet not connected" : "Setting up your wallet…" };
        }
        return { label: "Add funds", act: deposit };
      }
      if (!trade.ready) {
        return {
          label: "Connect wallet to trade",
          act: () => {
            void trade.connect().catch((e: unknown) => {
              toast(e instanceof Error ? `Wallet connect failed: ${e.message}` : "Wallet connect failed.");
            });
          },
        };
      }
      return null;
    },
    [kind, asset, coin, ledgerUsd, isEvm, session.status, signIn, evm, evmNotice, solanaMint, hasSol, besideUsd, outOfDollars, wallet.address, wallet.ready, deposit, trade]
  );

  // The steps around a launch's trade, for the wallet it is made by.
  const steps = useMemo(
    () => (outOfDollars && wallet.address ? solanaSteps(wallet.address, stockEngine, saleEngine) : null),
    [outOfDollars, wallet.address, stockEngine, saleEngine]
  );

  const done = useCallback(
    (side: TradeSide, usd: number | null, id: string): TradeOutcome => ({
      status: "done",
      done: {
        side,
        usd: usd ?? 0,
        id,
        diamonds: usd == null ? null : tradeDiamonds(side, usd, isStock ? "stock" : "meme"),
      },
    }),
    [isStock]
  );

  // ONE TRADE A SIDE AT A TIME. The buy screen can be closed while a trade is
  // still being looked up. A slide made after opening it again waits for that
  // trade and gets its answer; it never sends a second one.
  const running = useRef<Partial<Record<TradeSide, Promise<TradeOutcome>>>>({});
  const oneAtATime = useCallback((side: TradeSide, start: () => Promise<TradeOutcome>) => {
    const now = running.current[side];
    if (now) return now;
    const trading = start().finally(() => {
      delete running.current[side];
    });
    running.current[side] = trading;
    return trading;
  }, []);

  const sendBuy = useCallback<PhoneTrade["buy"]>(
    async (usd, opts) => {
      if (!(usd > 0)) return notSent("Enter an amount first.");
      const slippagePct = opts?.slippagePct ?? getActivePreset().slippagePct;

      // ── A demo token: never sent. Its page trades with practiceTrade. ──
      if (kind === "demo") return cannotTrade(launch.ticker);

      // ── Out of the USD balance: a stock, or a coin from outside ──
      if (asset) {
        const symbol = asset.symbol;
        if (session.status === "no-session") {
          signIn();
          return { status: "handled" };
        }
        // Never a real buy with the Demo switch on: the chart under the price
        // is a sample's then.
        if (demo) return cannotTrade(symbol);
        // A stock is priced first, then bought at that exact total. A coin takes
        // one slide: what was typed is its total.
        const total = coin ? BigInt(Math.floor(usd * 1_000_000)) : opts?.confirmTotalMicro;
        if (stock && total === undefined) {
          let p: StockPreview;
          try {
            p = await stockEngine.preview(stock, usd, slippagePct);
          } catch {
            p = { ok: false, code: "PREVIEW_FAILED", detail: "" };
          }
          if (!p.ok) return notSent(ticketRefusal(symbol, p.detail));
          return { status: "priced", totalMicro: p.notionalMicroUsd + p.sigmaFeeMicroUsd };
        }
        try {
          const r = await stockEngine.buy(asset, usd, slippagePct, {
            onLate: (late) => {
              walletMoved();
              toast(late.ok ? stockLateFillSentence(symbol, usd) : late.detail);
            },
            // The total the slide confirmed: a quote above it is never signed.
            expectTotalMicroUsd: total,
            amountIsTotal: coin !== null,
            // The slide says "Buying…" until the order is bought or not.
            untilFinal: true,
          });
          if (r.ok) {
            walletMoved();
            return r.state === "filled"
              ? done("buy", usd, r.txId)
              : { status: "pending", message: stockPendingSentence(symbol, usd) };
          }
          if (r.code === "UNCONFIRMED") return { status: "pending", message: r.detail };
          // The wallet's own window was closed on it.
          if (r.code === "NOT_SENT") return notSent(`${symbol} wasn't bought. What was held for it is back in your balance within a minute.`);
          if (r.mayHaveSent) {
            return { status: "refused", message: r.detail, mayHaveSent: true, ...(r.txId ? { txId: r.txId } : {}) };
          }
          // "Nothing was charged" is said only where it is true: before the lock.
          return notSent(r.prelock ? ticketRefusal(symbol, r.detail) : r.detail);
        } catch {
          return { status: "pending", message: stockUnconfirmedSentence(symbol) };
        }
      }

      // ── A Robinhood launch ──
      if (isEvm) {
        const g = gate("buy");
        if (g) {
          if (g.act) {
            g.act();
            return { status: "handled" };
          }
          return notSent(g.notice ?? g.label);
        }
        const wei = usdToWei(usd, ethUsd);
        if (wei === null) return notSent("Live price unavailable. Try again in a moment.");
        if (wei <= 0n) return notSent("That amount is too small to trade.");
        try {
          const { hash } = await evm.buy(wei, slippagePct);
          walletMoved();
          return done("buy", usd, hash);
        } catch (e) {
          return notSent(tradeFailureWords(e));
        }
      }

      // ── The bonding curve or the Sigma pool ──
      if (outside && !solanaMint) return cannotTrade(launch.ticker);
      const g = gate("buy");
      if (g) {
        if (g.act) {
          g.act();
          return { status: "handled" };
        }
        return notSent(g.notice ?? g.label);
      }
      if (!trade.configured) return cannotTrade(launch.ticker);
      try {
        if (!trade.isAmm && trade.walletAddress) {
          const allow = await curveWhitelist(launch.mint, trade.walletAddress);
          if (!allow.allowed) return notSent(allow.reason);
        }
        if (!solUsd || solUsd <= 0) return notSent("Live price unavailable. Try again in a moment.");
        let sol = usd / solUsd;
        let spent = usd;
        if (steps) {
          const wanted = BigInt(Math.round(sol * 1e9));
          const funded = await fundFirst(steps, SOL, { wanted, needs: BUY_TAKES + networkFee(), usdEach: solUsd, dollars: ledgerUsd });
          if (!funded.ok) {
            walletMoved();
            return notSent(whyNotFunded(funded, `${launch.ticker} wasn't bought.`));
          }
          if (funded.spend < wanted) {
            sol = Number(funded.spend) / 1e9;
            spent = sol * solUsd;
          }
        }
        // A presale contribution has no tokens-out leg, so no slippage guard.
        const result = await trade.buy(sol, slippagePct, isPresale ? { minTokensOut: 0n } : { referrer });
        walletMoved();
        if (isPresale) {
          // A contribution, not a fill: it earns nothing until there is one.
          return { status: "done", done: { side: "buy", usd: spent, id: result.signature, diamonds: null } };
        }
        return done("buy", spent, result.signature);
      } catch (e) {
        // What was converted for it is in the wallet, and the next one uses it.
        if (steps) walletMoved();
        if (e instanceof NoWalletError) return notSent("Wallet not ready. Reconnect and try again.");
        if (e instanceof TxError && outside && NO_MARKET.has(e.code)) return cannotTrade(launch.ticker);
        return notSent(tradeFailureWords(e));
      }
    },
    [kind, stock, coin, asset, session.status, signIn, demo, stockEngine, done, isEvm, gate, ethUsd, evm, trade, launch.mint, launch.ticker, solUsd, steps, ledgerUsd, referrer, outside, solanaMint, isPresale]
  );

  // Pricing a stock (the first of its two slides) sends nothing, so it neither
  // waits for a trade nor stands in for one.
  const buy = useCallback<PhoneTrade["buy"]>(
    (usd, opts) =>
      stock && opts?.confirmTotalMicro === undefined ? sendBuy(usd, opts) : oneAtATime("buy", () => sendBuy(usd, opts)),
    [stock, sendBuy, oneAtATime]
  );

  const sendSell = useCallback<PhoneTrade["sell"]>(
    async (sizing, opts) => {
      const slippagePct = opts?.slippagePct ?? getActivePreset().slippagePct;
      if (buyOnly && asset) return notSent(stockSellRefusal(asset.symbol));
      if (kind === "demo") return cannotTrade(launch.ticker);
      const g = gate("sell");
      if (g) {
        if (g.act) {
          g.act();
          return { status: "handled" };
        }
        return notSent(g.notice ?? g.label);
      }
      // The dollars this sale comes to, for the after-trade screen: the typed
      // amount, or the share of the position at today's price.
      let usd = "usd" in sizing ? sizing.usd : heldUsd != null ? (heldUsd * sizing.pct) / 100 : null;

      // ── Into the USD balance: a stock, or a coin from outside ──
      if (asset) {
        if (demo) return cannotTrade(asset.symbol);
        let size: SaleSize;
        if ("pct" in sizing) size = { shareBps: Math.round(sizing.pct * 100) };
        // A figure that is all of it, to the cent, sells all of it.
        else if (heldUsd !== null && heldUsd - sizing.usd < 0.01) {
          size = { shareBps: 10_000 };
          usd = heldUsd;
        } else {
          if (!inWallet || priceUsd === null) return notSent("Live price unavailable. Try again in a moment.");
          const raw = Math.floor(Math.min(Number(inWallet.sellable), (sizing.usd / (priceUsd * inWallet.perToken)) * 10 ** inWallet.decimals));
          if (!(raw > 0)) return notSent("That amount is too small to sell.");
          size = { raw: BigInt(raw) };
        }
        const r = await saleEngine.sell(asset, size, slippagePct);
        walletMoved();
        if (r.ok) return done("sell", usd, r.txId);
        if (r.code === "UNCONFIRMED") return { status: "pending", message: r.detail };
        return r.mayHaveSent
          ? { status: "refused", message: r.detail, mayHaveSent: true, ...(r.txId ? { txId: r.txId } : {}) }
          : notSent(r.detail);
      }

      if (isEvm) {
        try {
          let tokensRaw: bigint;
          const held = evm.tokenBalanceRaw;
          if ("pct" in sizing) {
            if (held === null) return notSent("Still loading your balance. Try again in a moment.");
            if (held <= 0n) return notSent(`You don't hold any ${launch.ticker} in your Sigma wallet.`);
            tokensRaw = (held * BigInt(Math.round(sizing.pct))) / 100n;
          } else {
            const wei = usdToWei(sizing.usd, ethUsd);
            if (wei === null) return notSent("Live price unavailable. Try again in a moment.");
            tokensRaw = wei > 0n ? await evm.tokensForWei(wei) : 0n;
            // Never more than is held: a typed figure a hair over the
            // position sells the position.
            if (held !== null && tokensRaw > held) tokensRaw = held;
          }
          if (tokensRaw <= 0n) return notSent("That amount is too small to sell.");
          const { hash } = await evm.sell(tokensRaw, slippagePct);
          walletMoved();
          return done("sell", usd, hash);
        } catch (e) {
          return notSent(tradeFailureWords(e));
        }
      }

      if (outside && !solanaMint) return cannotTrade(launch.ticker);
      if (!trade.configured) return cannotTrade(launch.ticker);
      try {
        let tokensRaw: bigint;
        // Right after a trade it is still being read, and what is on screen is the old one.
        const held = await heldRead.current;
        if ("pct" in sizing) {
          if (!held) return notSent("Still loading your balance. Try again in a moment.");
          if (held.raw <= 0n) return notSent(`You don't hold any ${launch.ticker} in this wallet.`);
          tokensRaw = (held.raw * BigInt(Math.round(sizing.pct))) / 100n;
          if (usd !== null && position && position.raw > 0n) usd *= Number(held.raw) / Number(position.raw);
        } else {
          if (!solUsd || solUsd <= 0) return notSent("Live price unavailable. Try again in a moment.");
          tokensRaw = await trade.tokensForSol(sizing.usd / solUsd);
          if (held && tokensRaw > held.raw) tokensRaw = held.raw;
        }
        if (tokensRaw <= 0n) return notSent("That amount is too small to sell.");
        let had: bigint | null = null;
        if (steps) {
          const funded = await fundFirst(steps, SOL, { wanted: 0n, needs: SALE_TAKES + networkFee(), usdEach: solUsd ?? 0, dollars: ledgerUsd });
          if (!funded.ok && funded.why === "closed") return notSent(whyNotFunded(funded, `${launch.ticker} wasn't sold.`));
          // Whether it can go without is for the sale to find out.
          had = funded.ok ? funded.holds : await steps.holds();
        }
        const result = await trade.sell(tokensRaw, slippagePct, { referrer });
        // It is sold by now, whatever becomes of the SOL it brought.
        if (steps) await bankAfter(steps, SOL, had).catch(() => {});
        walletMoved();
        return done("sell", usd, result.signature);
      } catch (e) {
        if (e instanceof NoWalletError) return notSent("Wallet not ready. Reconnect and try again.");
        if (e instanceof TxError && outside && NO_MARKET.has(e.code)) return cannotTrade(launch.ticker);
        return notSent(tradeFailureWords(e));
      }
    },
    [asset, buyOnly, kind, gate, heldUsd, demo, inWallet, priceUsd, saleEngine, isEvm, evm, launch.ticker, ethUsd, done, trade, position, solUsd, steps, ledgerUsd, referrer, outside, solanaMint]
  );

  const sell = useCallback<PhoneTrade["sell"]>(
    (sizing, opts) => oneAtATime("sell", () => sendSell(sizing, opts)),
    [sendSell, oneAtATime]
  );

  return { kind, gate, availableUsd, walletUsd, maxBuyUsd, heldTokens, heldUsd, canSell, buyOnly, inDollars: asset !== null, deposit, buy, sell };
}
