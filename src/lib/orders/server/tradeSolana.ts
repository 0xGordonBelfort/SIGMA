// Spot orders: one trade of a Sigma launch on Solana, made while its owner is
// away (hand/ports.ts `Trader`): priced, written, tried out, signed at Privy under
// the wallet's own list, sent, and looked for.
//
// ── IT IS THE TRADE THAT A SLIDE MAKES ──
// Built from the same pieces as the app's own (src/lib/solana: useSigma.ts `buy`
// and `sell` on the launch market, useSigmaDex.ts `swap` in the pool), which are
// hooks of the browser's and cannot be called here. tradeSolana.check.ts runs those
// hooks and this file on the same coins and holds the one to the other, account by
// account and byte by byte: a change to either that the other does not have fails
// there.
//
// Priced off the program's own arithmetic (marketDecode.ts, dexPoolDecode.ts), on
// everything it needs read in ONE call: the market, the pool, the wallet's money
// and tokens, both programs' settings and the chain's clock are of one moment.
//
// ── WHAT IT WILL NOT MAKE ──
// Its owner is told and slides (`owner`) where a trade would take more than a
// plain one: a coin paired with another, one with a transfer hook that this app
// does not know, a tax on selling an airdrop early (theirs to agree to), a launch
// that asks each buyer for proof, a transaction too long to be sent without help.
//
// Nothing here throws. No key is here: signer.ts has the only one.

import "server-only";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  TransactionMessage,
  VersionedTransaction,
  type AccountMeta,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import { appendGoldHookAccounts } from "@/lib/gold/hookAccounts";
import { SIGMA_GOLD_PROGRAM_ID } from "@/lib/gold/pda";
import { readMintTransferInfo } from "@/lib/marketing/client/hookAccounts";
import { quotePaperHandsTax } from "@/lib/marketing/client/paperHands";
import {
  decodeDexConfigAccount,
  dexFloorQuotePool,
  dexQuotePool,
  quoteDexBuy,
  quoteDexSell,
  quoteDexSellTokensForSol,
  type DexPoolState,
} from "@/lib/solana/dexPoolDecode";
import { DEX_PROGRAM_ID, buildSwapInstruction, deriveDexConfig, deriveDexPool } from "@/lib/solana/dexPrograms";
import { askChain, signatureOf } from "@/lib/solana/landSigned";
import {
  decodeConfigAccount,
  maxUsefulSolIn,
  quoteBuyTokensOut,
  quoteSellSolOut,
  quoteSellTokensForSol,
  type SigmaMarketSnapshot,
} from "@/lib/solana/marketDecode";
import {
  LAUNCH_TOKEN_DECIMALS,
  SIGMA_PROGRAM_ID,
  buildBuyInstruction,
  buildSellInstruction,
  deriveFeeVault,
  deriveSigmaConfig,
  deriveSigmaMarket,
  deriveSigmaVaultAuthority,
  feeVaultMeta,
  launchReferralKeys,
  launchSplitKeys,
  readCreatorLegRoute,
  readLaunchReferral,
  readLaunchSplit,
} from "@/lib/solana/programs";
import { PACKET_DATA_SIZE_BYTES, wireSize } from "@/lib/solana/txSize";
import { EACH_TRADE, SELL_FEE_PART } from "../constants";
import { MONEY_SPENT } from "../copy";
import { makeFillRef, parseFillRef } from "../fill";
import { cannot, offerOf, toSpend, unitsToSell, unsigned } from "../hand/decide";
import type { Cannot, Offer, Signed, TradeAsk, Trader } from "../hand/ports";
import type { PrivyDoor } from "../permit/ports";
import { MOST_COMPUTE, MOST_COMPUTE_PRICE } from "../permit/rules";
import { ORDER_SIDE, type OrderRecord } from "../types";
import { baseUnits, inWhole } from "../units";
import { BY_A_LIST, ofGap, plainProgram } from "./coins";
import { chainReadingTime, clockSeconds, decideSolanaLaunch, forEachLimited, settleWithin, type RateRead } from "./pricesDecide";
import { accountsFor, launchFacts, solRate, solanaHere, type Account } from "./pricesSolana";
import { solanaAsAsked, toBeSigned } from "./signedBack";
import { solanaNode } from "./solanaNode";
import { WALLET_KEEPS, feeBesideOrders } from "./switches";

const SOL_DECIMALS = 9;
/** Where a token account keeps its amount: after its mint and its owner. */
const AMOUNT_AT = 64;

/** How long each question is waited for. */
const LOOK_MS = 5_000;
const PIECES_MS = 5_000;
const TRY_OUT_MS = 4_000;
const SEND_MS = 4_000;
const LANDED_MS = 5_000;
const HISTORY_MS = 5_000;
/** A node that is a little behind shows none of what has just been bought, so
 *  "none" is asked for once more, this long after. */
const LOOK_AGAIN_MS = 900;

/** What is offered for each unit of work at the least, in millionths of a lamport:
 *  the app's own pool trades offer it. Each next try offers four times as much,
 *  and all of them what trades of this market have been paying lately, where that
 *  is more. What the wallet's list allows is the end of it. */
const COMPUTE_PRICE = 50_000;
/** ... lately: three trades in four paid less than this one. */
const PAID_LATELY = 0.75;
const LATELY_MS = 1_500;
/** Beside what the trade took when it was tried out: a trade that lands between
 *  can make it a little more work. */
const COMPUTE_ROOM = 1.3;
const COMPUTE_SPARE = 10_000;
/** Where a node does not say what it took. */
const COMPUTE_GUESS = 600_000;
/** What its one signature costs, in lamports. */
const SIGNATURE_COSTS = 5_000;

/** How many of a token account's movements are read back at the most, and how
 *  many at the same time. */
const MOST_MOVES = 50;
const MOVES_AT_ONCE = 5;
/** A node that gives none of them is asked for it again, this long after: it is busy, or
 *  a moment behind the one that has just named it. */
const MOVES_AGAIN_MS = [400, 800, 1_600];

/** A coin's market and its owner's wallet, all of one moment. */
interface Moment {
  mint: PublicKey;
  owner: PublicKey;
  /** The wallet's account for the coin. */
  account: PublicKey;
  /** The chain's clock. */
  seconds: number;
  program: PublicKey;
  /** The coin has Sigma's own transfer hook. */
  gold: boolean;
  launch: SigmaMarketSnapshot;
  /** Null: it trades on the launch market. */
  pool: DexPoolState | null;
  treasury: PublicKey;
  feeBps: number;
  lamports: bigint;
  tokens: bigint;
  payUsd: number;
}

const isCannot = (x: object): x is Cannot => "cannot" in x;
const owned = (account: Account, by: PublicKey) => account !== null && account.owner.equals(by);
const lamportsOf = (sol: number) => baseUnits(sol, SOL_DECIMALS, true);

export interface SolanaTraderParts {
  door(): PrivyDoor | null;
  connection(): Promise<Connection>;
  /** What a SOL is worth in dollars. */
  rate(): Promise<RateRead>;
}

export function createSolanaTrader({ door, connection = solanaNode, rate = solRate }: Pick<SolanaTraderParts, "door"> & Partial<SolanaTraderParts>): Trader {
  /** What an offer was made on, for the trade that is made of it. */
  const madeOn = new WeakMap<Offer, Moment>();

  // ─────────────────────────── the price ───────────────────────────

  async function look(order: OrderRecord, wallet: string, buying: boolean): Promise<Moment | Cannot> {
    const here = solanaHere();
    const five = accountsFor(order.address);
    if (order.cluster !== here.cluster || !here.launchpadReady || five === null) return cannot("owner", "it is not a coin of this network's");
    const mint = new PublicKey(order.address);
    const owner = new PublicKey(wallet);
    const programs = [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID];
    const its = programs.map((program) => getAssociatedTokenAddressSync(mint, owner, false, program));
    const askedAt = Date.now();
    const [usd, got] = await Promise.all([
      settleWithin(rate, LOOK_MS),
      settleWithin(
        async () => (await connection()).getMultipleAccountsInfo([SYSVAR_CLOCK_PUBKEY, owner, ...its, deriveSigmaConfig()[0], deriveDexConfig()[0], ...five], "confirmed"),
        LOOK_MS
      ),
    ]);
    if (!usd.ok || !usd.value.ok) return cannot("later", "the dollar rate could not be read");
    if (usd.value.oneAnswer) return cannot("later", "only one source has given the dollar rate, and only once");
    if (!got.ok) return cannot("later", `the Solana node: ${got.kind}`);
    const [clock, own, ...rest] = got.value;
    const seconds = clockSeconds(clock);
    if (seconds === null || !chainReadingTime(askedAt, seconds).ok) return cannot("later", "the Solana node is behind");
    const [as2022, asLegacy, launchConfig, dexConfig, ...launchAccounts] = rest;

    const facts = launchFacts(order.address, launchAccounts, here);
    const venue = decideSolanaLaunch(facts, here, { wallSeconds: askedAt / 1000, chainSeconds: seconds });
    if (!venue.ok) return cannot(ofGap(venue.gap) === "not-ours" ? "owner" : "later", venue.gap);
    const token = launchAccounts[3] && plainProgram(mint, launchAccounts[3]);
    if (!token) return cannot("owner", "the token has a transfer hook that is not ours");
    const pool = venue.source === "solana-pool" ? facts.pool : null;
    const settings = pool
      ? owned(dexConfig, DEX_PROGRAM_ID) && decodeDexConfigAccount(dexConfig!.data)
      : owned(launchConfig, SIGMA_PROGRAM_ID) && decodeConfigAccount(launchConfig!.data);
    if (!settings) return cannot("later", "the market's settings could not be read");
    // (Whether a sale goes through all the same is the program's to say: it is
    // tried out before it is signed.)
    if (settings.paused && buying) return cannot("later", "the market is paused");

    const at = programs.findIndex((p) => p.equals(token.program));
    const held = [as2022, asLegacy][at];
    return {
      mint,
      owner,
      account: its[at],
      seconds,
      program: token.program,
      gold: token.gold,
      launch: facts.market!.snapshot!,
      pool,
      treasury: new PublicKey("treasury" in settings ? settings.treasury : settings.platformTreasury),
      feeBps: "tradeFeeBps" in settings ? settings.tradeFeeBps : 0,
      lamports: BigInt(own?.lamports ?? 0),
      tokens: held && held.data.length >= AMOUNT_AT + 8 ? held.data.readBigUInt64LE(AMOUNT_AT) : 0n,
      payUsd: usd.value.usd,
    };
  }

  /** What `pays` brings, as its market says, and the figure under it that the
   *  least it is to bring is taken from: in the pool the fee is decided anew when
   *  the swap lands, and can only be the higher one then (useSigmaDex.ts `swap`). */
  function quote(m: Moment, buying: boolean, pays: bigint): { brings: bigint; floor: bigint } {
    if (m.pool) {
      const of = buying ? quoteDexBuy : quoteDexSell;
      return { brings: of(dexQuotePool(m.pool), pays), floor: of(dexFloorQuotePool(m.pool), pays) };
    }
    if (!buying) {
      const brings = quoteSellSolOut(m.launch, pays, m.feeBps);
      return { brings, floor: brings };
    }
    const since = BigInt(m.seconds) - m.launch.tradingStartsAt;
    const brings = quoteBuyTokensOut(m.launch, pays, m.feeBps, {
      elapsedSeconds: since < 0n ? 0n : since,
      isCreator: m.launch.creator === m.owner.toBase58(),
    });
    return { brings, floor: brings };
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
    if (g.program !== m.program.toBase58() || (m.pool ? g.pool !== "dex" : !g.curve)) return cannot("permit", "its list is not for where the coin trades now");

    let pays: bigint;
    const keeps = lamportsOf(buying ? EACH_TRADE.solana : feeBesideOrders("solana") * SELL_FEE_PART);
    if (buying) {
      if (!("usd" in sizing)) return cannot("owner", "a buy that is not in dollars");
      if (!m.pool && m.launch.launchMode === BY_A_LIST) return cannot("owner", "the launch asks its buyers for proof");
      const spends = toSpend(baseUnits(sizing.usd / m.payUsd, SOL_DECIMALS), order.payMostRaw, m.lamports, keeps);
      if (spends === null) return cannot("owner", MONEY_SPENT);
      const room = m.pool ? null : maxUsefulSolIn(m.launch, m.feeBps);
      if (room !== null && room < spends) return cannot("price", "the launch market has less left than this buys");
      pays = spends;
    } else {
      if (m.tokens === 0n) return cannot("gone", "there is none of it in the wallet");
      if (m.lamports < keeps) return cannot("owner", "there is no SOL for the network fee");
      const units = unitsToSell(sizing, m.tokens, LAUNCH_TOKEN_DECIMALS);
      if (units === null) {
        const wants = baseUnits(("usd" in sizing ? sizing.usd : 0) / m.payUsd, SOL_DECIMALS);
        // (None: no number of them brings that much.)
        const sells = m.pool ? quoteDexSellTokensForSol(dexQuotePool(m.pool), wants) : quoteSellTokensForSol(m.launch, wants, m.feeBps);
        pays = sells === 0n || sells > m.tokens ? m.tokens : sells;
      } else {
        pays = units;
      }
    }
    const { brings, floor } = quote(m, buying, pays);
    if (brings === 0n) return cannot(!buying && pays === m.tokens ? "gone" : "price", "it brings nothing");
    const made = offerOf(ask, { decimals: LAUNCH_TOKEN_DECIMALS, payDecimals: SOL_DECIMALS, payUsd: m.payUsd }, pays, brings, floor);
    if (made.meets && g.most !== null && pays > BigInt(g.most)) return cannot("permit", "it is more than its list allows");
    madeOn.set(made, m);
    return made;
  }

  // ─────────────────────────── the trade ───────────────────────────

  /** The trade itself, as useSigma.ts and useSigmaDex.ts write it. */
  async function written(m: Moment, buying: boolean, { pays, least }: Offer): Promise<TransactionInstruction[]> {
    const node = await connection();
    const [partner, split, leg] = await Promise.all([
      readLaunchReferral(node, m.mint),
      readLaunchSplit(node, m.mint),
      m.pool ? null : readCreatorLegRoute(node, m.mint),
    ]);
    const common = { mint: m.mint, user: m.owner, userToken: m.account, treasury: m.treasury, tokenProgram: m.program };

    if (!m.pool) {
      const legs = {
        creator: new PublicKey(m.launch.creator),
        referralWallet: partner,
        split,
        bigRedEnabled: leg!.bigRedEnabled,
        handoff: leg!.handoff,
      };
      const vault = deriveSigmaVaultAuthority(m.mint)[0];
      const trade = buying
        ? buildBuyInstruction({ ...common, ...legs, solIn: pays, minTokensOut: least, proof: [] })
        : buildSellInstruction({ ...common, ...legs, tokensIn: pays, minSolOut: least });
      if (m.gold) appendGoldHookAccounts(trade, m.mint, buying ? vault : m.owner, buying ? m.owner : vault);
      return [trade];
    }

    const kept = new PublicKey(m.pool.pool.creator);
    const creator = kept.equals(PublicKey.default) ? null : kept;
    const vaultOf = (wallet: PublicKey) => deriveFeeVault(wallet, DEX_PROGRAM_ID)[0];
    const team = split ? (split.teamBps > 0 ? split.teamWallet : null) : creator ? partner : null;
    const trade = buildSwapInstruction({ ...common, creator, referrer: team && vaultOf(team), amountIn: pays, minOut: least, solToToken: buying });
    const extra: AccountMeta[] = split
      ? launchSplitKeys(m.mint, split, undefined, DEX_PROGRAM_ID)
      : launchReferralKeys(m.mint, partner, undefined, DEX_PROGRAM_ID);
    if (creator) extra.push(feeVaultMeta(creator, DEX_PROGRAM_ID));
    for (const key of extra) {
      const there = trade.keys.find((k) => k.pubkey.equals(key.pubkey));
      if (there) there.isWritable = there.isWritable || key.isWritable;
      else trade.keys.push(key);
    }
    const pool = deriveDexPool(m.mint)[0];
    if (m.gold) appendGoldHookAccounts(trade, m.mint, buying ? pool : m.owner, buying ? m.owner : pool);
    // (The launch market opens a buyer's account itself, and the pool does not.)
    return buying ? [createAssociatedTokenAccountIdempotentInstruction(m.owner, m.account, m.owner, m.mint, m.program), trade] : [trade];
  }

  /** What to offer for each unit of work. A node that does not say what others
   *  paid holds nothing up. */
  async function computePrice(m: Moment, tries: number): Promise<number> {
    const market = m.pool ? deriveDexPool(m.mint)[0] : deriveSigmaMarket(m.mint)[0];
    const paid = await settleWithin(async () => (await connection()).getRecentPrioritizationFees({ lockedWritableAccounts: [market] }), LATELY_MS);
    const lately = paid.ok ? paid.value.map((p) => p.prioritizationFee).sort((a, b) => a - b) : [];
    const theirs = lately[Math.floor(lately.length * PAID_LATELY)] ?? 0;
    return Math.min(MOST_COMPUTE_PRICE, Math.max(COMPUTE_PRICE * 4 ** Math.min(tries, 4), theirs));
  }

  async function make(ask: TradeAsk, made: Offer): Promise<Signed | Cannot> {
    const m = madeOn.get(made);
    const privy = door();
    if (!m || !privy) return cannot("later", "nothing can be signed just now");
    const buying = ORDER_SIDE[ask.order.kind] === "buy";
    const node = await connection();
    const got = await settleWithin(
      () =>
        Promise.all([
          written(m, buying, made),
          computePrice(m, ask.tries),
          node.getLatestBlockhash("confirmed"),
          // A wallet that sells its airdrop early pays a tax on it. That is its
          // owner's to agree to, and no list allows it.
          buying || !m.gold ? null : quotePaperHandsTax({ connection: node, mint: m.mint, wallet: m.owner, amount: made.pays }),
        ]),
      PIECES_MS
    );
    if (!got.ok) return cannot("later", `the Solana node: ${got.kind}`);
    const [trade, price, { blockhash, lastValidBlockHeight }, tax] = got.value;
    if (tax && tax.excess > 0n) return cannot("owner", "selling this much of it now is taxed");

    const whole = (units: number, perUnit: number) => [
      ComputeBudgetProgram.setComputeUnitLimit({ units }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: perUnit }),
      ...trade,
    ];
    if (wireSize(m.owner, whole(MOST_COMPUTE, price), null) > PACKET_DATA_SIZE_BYTES) return cannot("owner", "the trade is too long to be sent like this");
    const asMessage = (instructions: TransactionInstruction[]) =>
      new TransactionMessage({ payerKey: m.owner, recentBlockhash: blockhash, instructions }).compileToLegacyMessage();

    // Tried out against the chain as it stands. (Its fee is offered only when it is
    // sent: with the most work there is, it would be more than the trade pays.)
    const tried = await settleWithin(
      () =>
        node.simulateTransaction(new VersionedTransaction(asMessage(whole(MOST_COMPUTE, 0))), {
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: "confirmed",
          accounts: { encoding: "base64", addresses: [m.owner.toBase58()] },
        }),
      TRY_OUT_MS
    );
    if (!tried.ok) return cannot("later", `the Solana node: ${tried.kind}`);
    if (tried.value.value.err) return whyNot(tried.value.value.err, tried.value.value.logs);
    const took = tried.value.value.unitsConsumed ?? COMPUTE_GUESS;
    const units = Math.min(MOST_COMPUTE, Math.ceil(took * COMPUTE_ROOM) + COMPUTE_SPARE);
    // No more is offered than the wallet can pay, before the trade and after it: one
    // that would leave it with less than it has to keep never lands.
    const after = tried.value.value.accounts?.[0]?.lamports ?? Number.POSITIVE_INFINITY;
    const spare = Math.min(Number(m.lamports) - SIGNATURE_COSTS, after) - WALLET_KEEPS;
    const most = Math.floor((Math.max(0, spare) * 1_000_000) / units);

    const message = asMessage(whole(units, Math.min(price, most))).serialize();
    const blank = toBeSigned(message);
    const said = await privy.signSolana(ask.permit.walletId, blank.toString("base64"));
    if (!said.ok) return unsigned(said);

    // It is exactly what was asked for, or it is not used.
    const signed = solanaAsAsked(blank, said.value, m.owner.toBytes());
    const signature = signed && signatureOf(signed);
    const ref = signature ? makeFillRef("solana", signature) : null;
    if (!signed || !ref) return cannot("later", "what came back is not the trade that was to be signed");
    return { ref, bytes: signed.toString("base64"), lastBlock: lastValidBlockHeight, deadline: null };
  }

  // ─────────────────────────── what became of it ───────────────────────────

  return {
    offer,
    make,

    async send({ bytes }) {
      // (It has been tried out, and whether it lands is asked of the chain.)
      await settleWithin(async () => (await connection()).sendRawTransaction(Buffer.from(bytes, "base64"), { skipPreflight: true }), SEND_MS);
    },

    async mayLand({ ref, lastBlock }) {
      const named = parseFillRef(ref);
      if (named?.kind !== "sig" || lastBlock === null) return null;
      const node = await connection();
      // (Past its last block for good, and not only as far as has been voted on.)
      const chain = {
        getSignatureStatuses: node.getSignatureStatuses.bind(node),
        getEpochInfo: () => node.getEpochInfo("finalized"),
      };
      const is = await settleWithin(() => askChain(chain, named.value, lastBlock), LANDED_MS);
      if (!is.ok) return null;
      return is.value === null || is.value.landed;
    },

    async heldSince(buy) {
      const named = buy.fillRef === null ? null : parseFillRef(buy.fillRef);
      const { wallet } = buy;
      if (named?.kind !== "sig" || wallet === null) return "never";
      const node = await connection();
      const until = Date.now() + HISTORY_MS;
      const read = await settleWithin(async () => {
        const mint = new PublicKey(buy.address);
        const { tokenProgram } = await readMintTransferInfo(node, mint);
        const account = getAssociatedTokenAddressSync(mint, new PublicKey(wallet), false, tokenProgram);
        // Newest first. The buy's own is among them, or this is not all there is: a node
        // that is behind does not have it yet, and one that gives as many as were asked
        // for has more.
        const all = await node.getSignaturesForAddress(account, { limit: MOST_MOVES }, "confirmed");
        const its = all.findIndex((s) => s.signature === named.value);
        if (its < 0) return all.length < MOST_MOVES ? null : "never";
        const moves = all.slice(0, its + 1).filter((s) => s.err === null);
        const after = moves.map((): bigint | "untouched" | null => null);
        await forEachLimited(moves, MOVES_AT_ONCE, async ({ signature }, i) => {
          after[i] = await heldAfter(node, signature, account, until);
        });
        const units = after.filter((x): x is bigint => typeof x === "bigint");
        // (The buy's own is the last of them, and what it left has to be there.)
        if (after.includes(null) || after.at(-1) === "untouched") return null;
        return { least: units.reduce((a, b) => (b < a ? b : a)), most: units.reduce((a, b) => (b > a ? b : a)), now: units[0] };
      }, HISTORY_MS);
      const held = read.ok ? read.value : null;
      if (held === null || held === "never") return held;
      const whole = (units: bigint) => inWhole(units, LAUNCH_TOKEN_DECIMALS);
      return { least: whole(held.least), most: whole(held.most), now: whole(held.now) };
    },
  };
}

/** A transaction as a node gives it, as far as it is read here. */
interface PlainTransaction {
  transaction: { message: { accountKeys: string[] } };
  meta: {
    preBalances: number[];
    preTokenBalances?: TokensOf[] | null;
    postTokenBalances?: TokensOf[] | null;
    loadedAddresses?: { writable: string[]; readonly: string[] } | null;
  } | null;
}
interface TokensOf {
  accountIndex: number;
  uiTokenAmount: { amount: string };
}
/** Every form of transaction that there is, or will be. */
const ANY_VERSION = 255;

/** One transaction, whoever wrote it: another app of its owner's too. Many of those are
 *  of a newer form than web3.js reads (version 1: two in three of one main network
 *  block, 30 December 2026). So the node is asked for it plainly, and again for as long
 *  as it has no answer and there is time. Null: there is none. */
async function transactionOf(node: Connection, signature: string, until: number): Promise<PlainTransaction | null> {
  for (const again of [...MOVES_AGAIN_MS, null]) {
    try {
      const said = await fetch(node.rpcEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [signature, { commitment: "confirmed", encoding: "json", maxSupportedTransactionVersion: ANY_VERSION }] }),
        cache: "no-store",
        signal: AbortSignal.timeout(Math.max(1, until - Date.now())),
      });
      const { result } = said.ok ? ((await said.json()) as { result?: PlainTransaction | null }) : { result: null };
      if (result) return result;
    } catch {
      // As no answer.
    }
    if (again === null || Date.now() + again >= until) return null;
    await new Promise((resolve) => setTimeout(resolve, again));
  }
  return null;
}

/** What a token account held as this transaction left it. "untouched": the account is
 *  only named in it, and what is there has nothing to do with it. Null: it cannot be read.
 *
 *  Balances are written the same way in every form of transaction, and count the
 *  accounts in the order that they are given in, those out of a table last. A node gives
 *  what each token account in it held before, and after. One that is there before and not
 *  after was closed, and held nothing. One that is in neither says nothing: a
 *  transaction without a token program has no such balances at all, whatever it names. */
async function heldAfter(node: Connection, signature: string, account: PublicKey, until: number): Promise<bigint | "untouched" | null> {
  const tx = await transactionOf(node, signature, until);
  if (!tx?.meta?.preTokenBalances || !tx.meta.postTokenBalances) return null;
  const keys = [...tx.transaction.message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? []), ...(tx.meta.loadedAddresses?.readonly ?? [])];
  const at = keys.indexOf(account.toBase58());
  if (at < 0 || keys.length !== tx.meta.preBalances.length) return null;
  const [before, after] = [tx.meta.preTokenBalances, tx.meta.postTokenBalances].map((held) => held.find((b) => b.accountIndex === at));
  if (after) return BigInt(after.uiTokenAmount.amount);
  return before ? 0n : "untouched";
}

// ─────────────────────────── a trade the chain would not take ───────────────────────────

/** By the number that each program gives: the market moved ... */
const MOVED = {
  launch: new Set([6009, 6010, 6111, 6114]), // SlippageExceeded, InsufficientCurveTokens, SellWorthNothing, MinTokensOutZero
  pool: new Set([6010, 6011, 6013]), // ZeroOutput, SlippageExceeded, InsufficientLiquidity
};
/** ... or it was read a moment too early: it is paused, it has just left the
 *  launch market, it was written off a record that has since been added, or it is a
 *  small sale that the first trade there would have to pay the rent for. */
const NOT_NOW = {
  // Paused, NotActive, AlreadyGraduated, BigRedVaultMissing, TradingNotOpen,
  // GoldAccountsMissing, TeamWalletMissing, SplitMissing, FeeVaultMissing,
  // FeeVaultTopUpExceedsProceeds, HandoffAccountsMissing
  launch: new Set([6000, 6003, 6004, 6028, 6041, 6050, 6065, 6092, 6103, 6112, 6119]),
  // Paused, NotGraduated, BadCreatorAccount, BadReferrerAccount, GoldAccountsMissing,
  // TeamWalletMissing, SplitMissing, FeeVaultMissing, FeeVaultTopUpExceedsProceeds
  pool: new Set([6000, 6006, 6017, 6023, 6024, 6026, 6028, 6030, 6032]),
};
/** Ours give their own reasons by numbers from here on. (Under it are those of what
 *  they are written in: an account that is not there, or not what it was.) */
const OWN_REASONS_FROM = 6_000;
const FAILED = /^Program (\w+) failed: custom program error: 0x([0-9a-f]+)$/;

/** Why a trade that was tried out would not go through. A refusal is only its owner's
 *  to see to where it is known to last: a reason of Sigma's own programs, or a wallet
 *  that cannot pay the network. Without one, nothing says that it does: the next try
 *  may be made on a node that is further on. Exported for the check. */
export function whyNot(err: unknown, logs: readonly string[] | null): Cannot {
  const said = typeof err === "string" ? err : JSON.stringify(err);
  if (err === "InsufficientFundsForFee" || (err as { InsufficientFundsForRent?: { account_index?: number } } | null)?.InsufficientFundsForRent?.account_index === 0) {
    return cannot("owner", "there is not enough SOL for the network fee");
  }
  // The first to fail is the one that said no: whoever called it fails with it.
  const [, program, code] = (logs ?? []).map((line) => FAILED.exec(line)).find((hit) => hit !== null) ?? [];
  const number = code === undefined ? null : parseInt(code, 16);
  const which = program === SIGMA_PROGRAM_ID.toBase58() ? "launch" : program === DEX_PROGRAM_ID.toBase58() ? "pool" : program === SIGMA_GOLD_PROGRAM_ID.toBase58() ? "hook" : null;
  if (which === null || number === null || number < OWN_REASONS_FROM) return cannot("later", `the chain does not take it just now: ${number === null ? said.slice(0, 80) : `${which ?? program} ${number}`}`);
  if (which !== "hook") {
    if (MOVED[which].has(number)) return cannot("price", `the market moved (${number})`);
    if (NOT_NOW[which].has(number)) return cannot("later", `the market does not take it just now (${number})`);
  }
  return cannot("owner", `the chain turns it down: ${which} ${number}`);
}
