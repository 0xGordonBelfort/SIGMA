// Spot orders: one trade of a Sigma launch on Robinhood, made while its owner is
// away (hand/ports.ts `Trader`): priced, written, tried out, signed at Privy under
// the wallet's own list, sent, and looked for.
//
// It is the trade that a slide makes, by the app's own trade core
// (src/lib/evm/evmTradeCore.ts): the same market or pool, its own quote for this
// very buyer, the same calls. Everything a price needs is read at ONE block, and a
// node that is behind is not believed (pricesEvm.ts).
//
// ── A SALE CAN TAKE TWO STEPS ──
// Both markets take the tokens themselves, once the token has been told that they
// may. The first sale from a wallet says so first: a transaction of its own, for
// exactly so many, which trades nothing. It is seen to have landed before the sale
// is even tried out.
//
// ── WHEN A TRADE IS OVER ──
// Each carries its own deadline, a minute by the chain's clock and never past the
// end of the permission it is signed on, and the contracts refuse it in any later
// block. The wallet's own count of transactions, as of one block past that
// deadline, says whether it is in: no node has to be believed about what it does
// not have.
//
// Nothing here throws. No key is here: signer.ts has the only one.

import "server-only";
import {
  createPublicClient,
  erc20Abi,
  getAbiItem,
  getAddress,
  http,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  TransactionReceiptNotFoundError,
  type PublicClient,
} from "viem";
import {
  buildApprove,
  buildBuy,
  buildPoolBuy,
  buildPoolSell,
  buildSell,
  decodeTradeError,
  estimateTradeGas,
  needsApproval,
  quoteBuy,
  quotePoolBuy,
  quotePoolSell,
  quoteSell,
  readPaused,
  readTokenBalance,
  tokensForWeiAtPoolSpot,
  tokensForWeiAtSpot,
  type MarketState,
  type PoolState,
  type SimKind,
  type TxRequest,
} from "@/lib/evm/evmTradeCore";
import { EVM_LAUNCHPAD_CHAIN_ID, launchpadAddress } from "@/lib/evm/launchpadConfig";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { EACH_TRADE, FEE_KEPT_BACK, HAND_DEADLINE_S, SELL_FEE_PART } from "../constants";
import { MONEY_SPENT } from "../copy";
import { makeFillRef, parseFillRef } from "../fill";
import { cannot, offerOf, toSpend, unitsToSell, unsigned } from "../hand/decide";
import type { Cannot, Offer, Signed, TradeAsk, Trader } from "../hand/ports";
import type { PrivyDoor, RobinhoodTx } from "../permit/ports";
import { ROBINHOOD_LAUNCH_DECIMALS } from "../spot";
import { ORDER_SIDE, type OrderRecord } from "../types";
import { baseUnits, inWhole } from "../units";
import { ofGap } from "./coins";
import { chainReadingTime, decideEvmLaunch, settleWithin, type RateRead } from "./pricesDecide";
import { atBlock, ethRate, readFacts, robinhoodClient } from "./pricesEvm";
import { robinhoodAsAsked } from "./signedBack";
import { feeBesideOrders, feeKeptBack } from "./switches";

type Address = `0x${string}`;
type Hex = `0x${string}`;

const ETH_DECIMALS = 18;

/** How long each question is waited for. */
const LOOK_MS = 5_000;
const PIECES_MS = 5_000;
const SEND_MS = 4_000;
const LANDED_MS = 5_000;
const HISTORY_MS = 5_000;
/** How long a market's leave to take the tokens is watched for. Blocks come
 *  several times a second. */
const LEAVE_MS = 8_000;
const LEAVE_EVERY_MS = 400;
/** A node that is a little behind shows none of what has just been bought, so
 *  "none" is asked for once more, this long after. */
const LOOK_AGAIN_MS = 900;

/** The chain takes its going price for the work, and beside it the whole tip that is
 *  offered. So many times that price are offered, as it can climb before the trade
 *  lands; and no tip that would take more than is kept back for the fee. */
const PRICE_ROOM = 2n;
/** In its Golden Hour a coin's launch market gives a buyer a part of the fee back,
 *  and one that has less left than a buy would take gives back what it did not. The
 *  first is under a hundredth of what the buy pays. */
const GIVEN_BACK_PART = 100n;
/** A node that is a little behind has no receipt of a trade that is there. So long
 *  after its time is over, they all have it. */
const ALL_KNOW_MS = 30_000;

/** How many blocks of a token's own record one request asks for, and how many
 *  such requests are made for one buy at the most. (The nodes answer twice as many
 *  for one wallet of one token: evidenceEvm.ts.) */
const BLOCKS_AT_ONCE = 5_000_000n;
const MOST_REQUESTS = 24;

const TRANSFER_EVENT = getAbiItem({ abi: erc20Abi, name: "Transfer" });

let own: PublicClient | null = null;
/** Its own way to the node, and not the price reader's: that one hides what a
 *  contract gives as its reason, and here the reason is what is asked for. */
function tradingClient(): PublicClient {
  own ??= createPublicClient({ chain: robinhoodChain, transport: http(evmRpcUrl("robinhood"), { timeout: 4_000, retryCount: 1 }) }) as PublicClient;
  return own;
}

/** A coin's market and its owner's wallet, all as of one block. */
interface Moment {
  token: Address;
  owner: Address;
  curve: Address;
  market: MarketState;
  /** Null: it trades on the launch market. */
  pool: PoolState | null;
  /** The node, asked as of that block. */
  then: PublicClient;
  wei: bigint;
  tokens: bigint;
  payUsd: number;
}

const isCannot = (x: object): x is Cannot => "cannot" in x;
const weiOf = (eth: number) => baseUnits(eth, ETH_DECIMALS, true);

export interface RobinhoodTraderParts {
  door(): PrivyDoor | null;
  /** For what is read, and for what is tried out and sent. */
  reader(): PublicClient;
  node(): PublicClient;
  /** What an ETH is worth in dollars. */
  rate(): Promise<RateRead>;
}

export function createRobinhoodTrader({
  door,
  reader = robinhoodClient,
  node = tradingClient,
  rate = ethRate,
}: Pick<RobinhoodTraderParts, "door"> & Partial<RobinhoodTraderParts>): Trader {
  /** What an offer was made on, for the trade that is made of it. */
  const madeOn = new WeakMap<Offer, Moment>();

  // ─────────────────────────── the price ───────────────────────────

  async function look(order: OrderRecord, wallet: string, buying: boolean): Promise<Moment | Cannot> {
    const curve = launchpadAddress();
    if (order.evmChainId !== EVM_LAUNCHPAD_CHAIN_ID || curve === null) return cannot("owner", "it is not a coin of this network's");
    const token = order.address as Address;
    const owner = wallet as Address;
    const askedAt = Date.now();
    const [usd, got] = await Promise.all([
      settleWithin(rate, LOOK_MS),
      settleWithin(async () => {
        const block = await reader().getBlock({ blockTag: "latest" });
        const then = atBlock(reader(), block.number);
        const [facts, paused, wei, tokens] = await Promise.all([
          readFacts(then, curve, token),
          buying ? readPaused(then, curve) : false,
          reader().getBalance({ address: owner, blockNumber: block.number }),
          readTokenBalance(then, token, owner),
        ]);
        return { seconds: Number(block.timestamp), then, facts, paused, wei, tokens };
      }, LOOK_MS),
    ]);
    if (!usd.ok || !usd.value.ok) return cannot("later", "the dollar rate could not be read");
    if (usd.value.oneAnswer) return cannot("later", "only one source has given the dollar rate, and only once");
    if (!got.ok) return cannot("later", `the Robinhood node: ${got.kind}`);
    const { seconds, then, facts, paused, wei, tokens } = got.value;
    if (!chainReadingTime(askedAt, seconds).ok) return cannot("later", "the Robinhood node is behind");
    const venue = decideEvmLaunch(facts, { wallSeconds: askedAt / 1000, chainSeconds: seconds });
    if (!venue.ok) return cannot(ofGap(venue.gap) === "not-ours" ? "owner" : "later", venue.gap);
    const pool = venue.source === "robinhood-pool" ? facts.pool : null;
    if (paused && !pool) return cannot("later", "buys are paused on the launch market");
    return { token, owner, curve, market: facts.market!, pool, then, wei, tokens, payUsd: usd.value.usd };
  }

  /** What `pays` brings, as its market says for this very wallet, and the figure
   *  that the market holds the least against. Null: it has less left than this
   *  would buy. */
  async function quote(m: Moment, buying: boolean, pays: bigint): Promise<{ brings: bigint; floor: bigint } | null> {
    if (buying) {
      const { tokensOut, refund } = m.pool ? await quotePoolBuy(m.then, m.pool.address, pays) : await quoteBuy(m.then, m.curve, m.token, pays, m.owner);
      return refund * GIVEN_BACK_PART > pays ? null : { brings: tokensOut, floor: tokensOut };
    }
    const { weiOut, floorBase } = m.pool ? await quotePoolSell(m.then, m.pool.address, pays) : await quoteSell(m.then, m.curve, m.token, pays);
    return { brings: weiOut, floor: floorBase ?? weiOut };
  }

  async function offer(ask: TradeAsk): Promise<Offer | Cannot> {
    const { permit, sizing, order } = ask;
    const g = permit.grant;
    const buying = ORDER_SIDE[order.kind] === "buy";
    let m = await look(order, permit.wallet.address, buying);
    if (!buying && !isCannot(m) && m.tokens === 0n) {
      await new Promise((done) => setTimeout(done, LOOK_AGAIN_MS));
      m = await look(order, permit.wallet.address, buying);
    }
    if (isCannot(m)) return m;
    if (m.pool ? g.pool?.toLowerCase() !== m.pool.address.toLowerCase() : !g.curve) return cannot("permit", "its list is not for where the coin trades now");

    let pays: bigint;
    const keeps = weiOf(buying ? EACH_TRADE.robinhood : feeBesideOrders("robinhood") * SELL_FEE_PART);
    if (buying) {
      if (!("usd" in sizing)) return cannot("owner", "a buy that is not in dollars");
      const spends = toSpend(baseUnits(sizing.usd / m.payUsd, ETH_DECIMALS), order.payMostRaw, m.wei, keeps);
      if (spends === null) return cannot("owner", MONEY_SPENT);
      pays = spends;
    } else {
      if (m.tokens === 0n) return cannot("gone", "there is none of it in the wallet");
      if (m.wei < keeps) return cannot("owner", "there is no ETH for the network fee");
      const units = unitsToSell(sizing, m.tokens, ROBINHOOD_LAUNCH_DECIMALS);
      if (units === null) {
        const worth = baseUnits(("usd" in sizing ? sizing.usd : 0) / m.payUsd, ETH_DECIMALS);
        const sells = m.pool ? tokensForWeiAtPoolSpot(m.pool, worth) : tokensForWeiAtSpot(m.market, worth);
        pays = sells === 0n || sells > m.tokens ? m.tokens : sells;
      } else {
        pays = units;
      }
    }
    const now = m;
    const got = await settleWithin(async () => {
      try {
        return (await quote(now, buying, pays)) ?? cannot("price", "the launch market has less left than this buys");
      } catch (e) {
        return whyNot(e);
      }
    }, LOOK_MS);
    if (!got.ok) return cannot("later", `the Robinhood node: ${got.kind}`);
    if (isCannot(got.value)) return got.value;
    const { brings, floor } = got.value;
    if (brings === 0n) return cannot(!buying && pays === m.tokens ? "gone" : "price", "it brings nothing");
    const made = offerOf(ask, { decimals: ROBINHOOD_LAUNCH_DECIMALS, payDecimals: ETH_DECIMALS, payUsd: m.payUsd }, pays, brings, floor);
    if (made.meets && g.most !== null && pays > BigInt(g.most)) return cannot("permit", "it is more than its list allows");
    madeOn.set(made, m);
    return made;
  }

  // ─────────────────────────── the trade ───────────────────────────

  /** One transaction, with nothing left open, signed and read back. `rushed`: it is
   *  a stop's, which gets out at any price of the chain's own. */
  async function signed(
    privy: PrivyDoor,
    walletId: string,
    m: Moment,
    tx: TxRequest,
    kind: SimKind,
    nonce: number,
    rushed: boolean
  ): Promise<{ raw: Hex; hash: Hex } | Cannot> {
    const got = await settleWithin(async () => {
      try {
        // (What it takes is found by trying it out: a call that the contract would
        // refuse is refused here, with its reason.)
        const [gas, block, tip, wei] = await Promise.all([
          estimateTradeGas(node(), m.owner, tx, kind),
          node().getBlock({ blockTag: "latest" }),
          node().estimateMaxPriorityFeePerGas().catch(() => 0n),
          node().getBalance({ address: m.owner }),
        ]);
        return { gas, price: block.baseFeePerGas ?? (await node().getGasPrice()), tip, wei };
      } catch (e) {
        return whyNot(e);
      }
    }, PIECES_MS);
    if (!got.ok) return cannot("later", `the Robinhood node: ${got.kind}`);
    if (isCannot(got.value)) return got.value;
    const { gas, price, wei } = got.value;
    // (However little is kept back for it: "0" is where Sigma pays for a slide.)
    const kept = weiOf(Math.max(feeKeptBack("robinhood"), FEE_KEPT_BACK.robinhood)) / gas;
    if (price > kept && !rushed) return cannot("later", "the network takes more just now than is kept back for it");
    // What it could cost has to be there, or no node takes it.
    const most = (wei - tx.value) / gas;
    if (most < price) return cannot("owner", "there is not enough ETH for the network fee");
    const spare = (kept < most ? kept : most) - price;
    const tip = spare <= 0n ? 0n : got.value.tip < spare ? got.value.tip : spare;
    const offers = price * PRICE_ROOM + tip;
    const asked: RobinhoodTx = {
      chainId: EVM_LAUNCHPAD_CHAIN_ID,
      to: getAddress(tx.to),
      value: tx.value,
      data: tx.data,
      nonce,
      gas,
      maxFeePerGas: offers < most ? offers : most,
      maxPriorityFeePerGas: tip,
    };
    const said = await privy.signRobinhood(walletId, asked);
    if (!said.ok) return unsigned(said);
    // It is exactly what was asked for, or it is not used.
    const raw = await robinhoodAsAsked(asked, said.value, m.owner);
    return raw ? { raw, hash: keccak256(raw) } : cannot("later", "what came back is not the trade that was to be signed");
  }

  const count = (m: Moment) => settleWithin(() => node().getTransactionCount({ address: m.owner, blockTag: "pending" }), PIECES_MS);

  /** The market may take exactly so many. Gives the wallet's next number. */
  async function giveLeave(privy: PrivyDoor, walletId: string, m: Moment, market: Address, amount: bigint, rushed: boolean): Promise<number | Cannot> {
    const at = await count(m);
    if (!at.ok) return cannot("later", `the Robinhood node: ${at.kind}`);
    const must = () => settleWithin(() => needsApproval(node(), m.token, m.owner, market, amount), PIECES_MS);
    const first = await must();
    if (!first.ok) return cannot("later", `the Robinhood node: ${first.kind}`);
    if (!first.value) return at.value;
    const leave = await signed(privy, walletId, m, buildApprove(m.token, market, amount), "erc20", at.value, rushed);
    if (isCannot(leave)) return leave;
    await settleWithin(() => node().sendRawTransaction({ serializedTransaction: leave.raw }), SEND_MS);
    for (const until = Date.now() + LEAVE_MS; Date.now() < until; ) {
      await new Promise((done) => setTimeout(done, LEAVE_EVERY_MS));
      const still = await must();
      if (!still.ok || still.value) continue;
      // (Its owner may have traded by hand meanwhile. And a node that is a little
      // behind has not counted the leave itself.)
      const next = await count(m);
      return next.ok ? Math.max(next.value, at.value + 1) : cannot("later", `the Robinhood node: ${next.kind}`);
    }
    return cannot("later", "the market has not been given leave to take the tokens yet");
  }

  async function make(ask: TradeAsk, made: Offer): Promise<Signed | Cannot> {
    const m = madeOn.get(made);
    const privy = door();
    if (!m || !privy) return cannot("later", "nothing can be signed just now");
    const { grant, walletId } = ask.permit;
    const buying = ORDER_SIDE[ask.order.kind] === "buy";
    const rushed = ask.order.kind === "stop-loss";
    const market = m.pool ? m.pool.address : m.curve;
    let nonce: number | Cannot;
    if (buying) {
      const at = await count(m);
      nonce = at.ok ? at.value : cannot("later", `the Robinhood node: ${at.kind}`);
    } else {
      nonce = await giveLeave(privy, walletId, m, market, made.pays, rushed);
    }
    if (typeof nonce !== "number") return nonce;

    // (By the chain's clock and ours, whichever is ahead: a node that is some
    // seconds behind would have it over before it was sent.)
    const block = await settleWithin(() => node().getBlock({ blockTag: "latest" }), PIECES_MS);
    if (!block.ok) return cannot("later", `the Robinhood node: ${block.kind}`);
    const now = Math.max(Number(block.value.timestamp), Math.floor(Date.now() / 1000));
    const until = Math.min(now + HAND_DEADLINE_S, grant.until);
    const by = BigInt(until);
    const tx = m.pool
      ? buying
        ? buildPoolBuy(market, made.pays, made.least, by)
        : buildPoolSell(market, made.pays, made.least, by)
      : buying
        ? buildBuy(market, m.token, made.pays, made.least, by)
        : buildSell(market, m.token, made.pays, made.least, by);
    const trade = await signed(privy, walletId, m, tx, m.pool ? "pool" : "curve", nonce, rushed);
    if (isCannot(trade)) return trade;
    const ref = makeFillRef("robinhood", trade.hash);
    return ref === null ? cannot("later", "the trade has no name") : { ref, bytes: trade.raw, lastBlock: null, deadline: until * 1000 };
  }

  // ─────────────────────────── what became of it ───────────────────────────

  return {
    offer,
    make,

    async send({ bytes }) {
      await settleWithin(() => node().sendRawTransaction({ serializedTransaction: bytes as Hex }), SEND_MS);
    },

    async mayLand({ ref, bytes, deadline }) {
      const named = parseFillRef(ref);
      if (named?.kind !== "tx" || deadline === null) return null;
      const is = await settleWithin(async () => {
        const block = await node().getBlock({ blockTag: "latest" });
        const past = Number(block.timestamp) * 1000 - deadline;
        if (past <= 0) return true;
        // The chain is past its deadline. As of this very block, has the wallet's
        // number been used?
        const { nonce } = parseTransaction(bytes as `0x02${string}`);
        const from = await recoverTransactionAddress({ serializedTransaction: bytes as `0x02${string}` });
        const next = await node().getTransactionCount({ address: from, blockNumber: block.number });
        if (next <= (nonce ?? 0)) return false;
        // By this one or by another. (Only a node that says that there is no receipt
        // has said so. One that does not answer has not.)
        try {
          await node().getTransactionReceipt({ hash: named.value as Hex });
          return true;
        } catch (e) {
          if (!(e instanceof TransactionReceiptNotFoundError)) throw e;
          return past > ALL_KNOW_MS ? false : null;
        }
      }, LANDED_MS);
      return is.ok ? is.value : null;
    },

    async heldSince(buy) {
      const named = buy.fillRef === null ? null : parseFillRef(buy.fillRef);
      if (named?.kind !== "tx" || buy.wallet === null) return "never";
      const token = buy.address as Address;
      const wallet = buy.wallet.toLowerCase() as Address;
      const read = await settleWithin(async () => {
        const [bought, head] = await Promise.all([node().getTransactionReceipt({ hash: named.value as Hex }), node().getBlock({ blockTag: "latest" })]);
        const spans: { fromBlock: bigint; toBlock: bigint }[] = [];
        for (let from = bought.blockNumber; from <= head.number; from += BLOCKS_AT_ONCE) {
          const to = from + BLOCKS_AT_ONCE - 1n;
          spans.push({ fromBlock: from, toBlock: to < head.number ? to : head.number });
        }
        if (spans.length * 2 > MOST_REQUESTS) return "never";
        const [now, ...moved] = await Promise.all([
          readTokenBalance(atBlock(node(), head.number), token, wallet),
          ...spans.flatMap((span) =>
            [{ to: wallet }, { from: wallet }].map((args) => node().getLogs({ address: token, event: TRANSFER_EVENT, args, strict: true, ...span }))
          ),
        ]);
        // From what it holds now back to the buy, one movement at a time.
        const logs = moved.flat().sort((a, b) => Number(b.blockNumber - a.blockNumber) || b.logIndex - a.logIndex);
        let held = now;
        let [least, most] = [now, now];
        for (const { transactionHash, args } of logs) {
          if (transactionHash.toLowerCase() === named.value) return { least, most, now };
          if (args.to.toLowerCase() === wallet) held -= args.value;
          if (args.from.toLowerCase() === wallet) held += args.value;
          if (held < least) least = held;
          if (held > most) most = held;
        }
        // The buy's own is not among them, so this is not all there is.
        return null;
      }, HISTORY_MS);
      const held = read.ok ? read.value : null;
      if (held === null || held === "never") return held;
      const whole = (units: bigint) => inWhole(units, ROBINHOOD_LAUNCH_DECIMALS);
      return { least: whole(held.least), most: whole(held.most), now: whole(held.now) };
    },
  };
}

/** By the name of what the contracts give as their reason: the market moved ... */
const MOVED = new Set(["SlippageExceeded", "InsufficientCurveTokens", "MinTokensOutZero"]);
/** ... or it does not take it just now, or its node did not answer. (Without a
 *  reason that this app knows, nothing says that it never will.) */
const NOT_NOW = new Set([
  "Paused",
  "NotActive",
  "TradingNotOpen",
  "NotSeeded",
  "Expired",
  "Reentrancy",
  "ERC20InsufficientBalance",
  "ERC20InsufficientAllowance",
  "NO_ANSWER",
  "TRADE_FAILED",
]);

/** Why a trade that was tried out would not go through. Exported for the check. */
export function whyNot(e: unknown): Cannot {
  const { code } = decodeTradeError(e);
  if (MOVED.has(code)) return cannot("price", `the market moved (${code})`);
  if (NOT_NOW.has(code)) return cannot("later", `the market does not take it just now (${code})`);
  return cannot("owner", `the chain turns it down: ${code}`);
}
