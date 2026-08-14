// pythResolver — the PRICE_PYTH crank. Its ONLY job is to put a fresh,
// guardian-verified Pyth price update on-chain and hand the escrow program the
// account that holds it. It does not decide anything.
//
// ── Why this module exists in this exact shape ─────────────────────────────
//
// `resolve` in programs/prediction-escrow is permissionless for PRICE_PYTH
// markets precisely because the OUTCOME IS READ ON-CHAIN: the program calls
// `pyth::read_price_e6`, compares the result against the market's own
// `comparator`/`threshold_e6`, and writes the winner itself. Nothing in this
// file may ever pre-compute that comparison and pass a side to the chain —
// that would recreate the trusted-oracle problem the design removed. Note what
// is deliberately absent from `PythResolveRequest`: the comparator, the
// threshold, and the pools. This module cannot form an opinion about the
// outcome even if it wanted to.
//
// `read_price_e6` REVERTS (it does not void, and it does not silently pass)
// unless the `price_update` account it is handed is:
//
//   (a) owned by the Pyth receiver program rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ,
//   (b) carrying the exact 32-byte `feed_id` stored on the market,
//   (c) published within MAX_PRICE_AGE_SECS (90s) of the on-chain clock, and
//   (d) confident: conf/price <= MAX_CONF_BPS (50 bps).
//
// That revert is a deliberate security fix, not an inconvenience: voiding on a
// bad read let any stranger cancel a live market one second past `resolves_at`
// by passing a junk or deliberately stale account. So the ONLY way to resolve
// such a market is to post a fresh update and consume it in the same crank —
// which is exactly what the Pyth receiver's transaction builder produces here:
// post-encoded-VAA → post-update → OUR `resolve` → close-the-ephemeral-accounts,
// batched into as few transactions as fit, with `resolve` landing in the same
// transaction as the `postUpdate` that created the account it reads.
//
// ── The no-fallback rule ───────────────────────────────────────────────────
//
// If Hermes is unreachable, returns nothing, returns a different feed, or
// returns an update that would already fail the on-chain guards, this module
// returns `{ ok: false, reason }` and NOTHING HAPPENS. There is no secondary
// price source, no cached last-good price, no "close enough" side, and no
// void. Doing nothing is always the safe failure: the market simply waits, and
// the 72h abandon path in resolverCron voids it and refunds every bettor in
// full. A price feed that never recovers costs everyone their fees; a guessed
// outcome costs the losing side their entire stake.

import {
  Keypair,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import type { Connection, TransactionInstruction } from "@solana/web3.js";
import { HermesClient } from "@pythnetwork/hermes-client";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";

/** Hermes is Pyth's public price-update service (the source of the signed
 *  Wormhole VAAs the receiver program verifies). Overridable so an operator can
 *  point at a dedicated/paid endpoint — the public one is rate limited, and a
 *  429 here is just a skipped tick. */
const HERMES_ENDPOINT =
  process.env.PYTH_HERMES_ENDPOINT?.trim() || "https://hermes.pyth.network";

/** MUST stay in sync with MAX_PRICE_AGE_SECS in
 *  programs/prediction-escrow/src/constants.rs. Mirrored, not imported —
 *  there is no shared source between Rust and TS — so a change there is a
 *  change here. */
const MAX_PRICE_AGE_SECS = 90;

/** MUST stay in sync with MAX_CONF_BPS in constants.rs (50 = 0.5%). */
const MAX_CONF_BPS = 50n;

/** How much of the 90s freshness window we refuse to spend before sending.
 *
 *  The clock the program checks against is the SLOT clock at execution time,
 *  not the moment we fetched. Between Hermes returning and `resolve` executing
 *  we still have to build, sign, send and confirm the post sequence — a couple
 *  of seconds normally, much worse on a congested cluster or a slow RPC. If we
 *  send an update that is already 85s old it will very likely be 91s old when
 *  the program reads it, and the whole transaction reverts: fees burnt, market
 *  unchanged. Refusing anything older than (90 - 30)s means a rejected attempt
 *  costs one HTTP call instead of a failed transaction. */
const POST_LATENCY_RESERVE_SECS = 30;

/** Hard ceiling on how long we will wait on Hermes. The cron has a function
 *  timeout to respect and a whole sweep to finish; a hanging price service must
 *  not be able to consume the tick. */
const HERMES_TIMEOUT_MS = 8_000;

/** Hermes calls allowed per crank instance (i.e. per cron run). The per-feed
 *  failure cache below already collapses N markets on ONE dead feed into a
 *  single call; this bounds the other direction — many markets on many
 *  different dead feeds — so a bad tick degrades into "some markets waited"
 *  rather than "the cron was killed mid-sweep". */
const MAX_HERMES_FETCHES_PER_RUN = 8;

/** Priority fee for the post/resolve sequence. Small, but non-zero: the whole
 *  point of the exercise is landing inside a 90s window, and an unprioritized
 *  transaction is the one that gets dropped when the cluster is busy. */
const PRIORITY_FEE_MICRO_LAMPORTS = 50_000;

/** What the crank needs to know about ONE market. Chain-derived only. */
export interface PythResolveRequest {
  /** The market's `feed_id`: 32 RAW BYTES straight off the decoded Market
   *  account. Never a string from our own DB mirror — the feed the program
   *  will check is the one stored on-chain. */
  feedId: Uint8Array;
  /** Builds the instruction that consumes the posted update. Called with the
   *  ephemeral account the receiver is about to write the price into, so the
   *  caller (resolverCron) keeps sole ownership of escrow instruction
   *  encoding and this module never touches fee recipients or currencies. */
  buildConsumerIx: (priceUpdate: PublicKey) => TransactionInstruction;
}

export type PythResolveResult =
  /** The consuming transaction landed. `signature` is the transaction that
   *  actually carried `resolve`, not merely the last one in the batch, so it
   *  is safe to store as the market's settlement tx hash. */
  | { ok: true; signature: string; priceUpdate: string }
  /** Nothing was written. `reason` is safe to log and to store in the cron's
   *  failures array. */
  | { ok: false; reason: string };

export interface PythCrank {
  resolve(req: PythResolveRequest): Promise<PythResolveResult>;
}

/** True when this build can post price updates at all. The receiver program id
 *  is a fixed mainnet+devnet constant and Hermes is a public HTTP service, so
 *  the only real prerequisite is a fee-paying keypair — which the caller owns.
 *  Kept as a named check so `pythAutoResolveConfigured` reads honestly. */
export function pythCrankAvailable(): boolean {
  return HERMES_ENDPOINT.length > 0;
}

/**
 * One crank per cron run. The instance is the unit of budgeting: it caches the
 * receiver/Hermes clients, counts Hermes calls, and remembers which feeds have
 * already failed THIS RUN so a market whose feed is persistently stale is
 * attempted once and then short-circuited for every other market sharing it.
 * Nothing is remembered across runs — the next tick starts clean, because a
 * feed being stale for 10 seconds says nothing about the next 10 minutes.
 */
export function createPythCrank(
  connection: Connection,
  signer: Keypair
): PythCrank {
  let receiver: PythSolanaReceiver | null = null;
  let hermes: HermesClient | null = null;
  let fetchesUsed = 0;
  /** feed hex → the reason it failed earlier in THIS run. */
  const deadFeeds = new Map<string, string>();

  return {
    async resolve(req: PythResolveRequest): Promise<PythResolveResult> {
      const feedHex = feedIdToHex(req.feedId);
      if (!feedHex) return { ok: false, reason: "PYTH_INVALID_FEED_ID" };

      const alreadyDead = deadFeeds.get(feedHex);
      if (alreadyDead) return { ok: false, reason: alreadyDead };

      if (fetchesUsed >= MAX_HERMES_FETCHES_PER_RUN) {
        return { ok: false, reason: "PYTH_FETCH_BUDGET_EXHAUSTED" };
      }

      // ── 1. Fetch. base64 is what the receiver's builder expects; `parsed`
      //       gives us the publish time and confidence so a hopeless update can
      //       be dropped before it costs a transaction.
      hermes ??= new HermesClient(HERMES_ENDPOINT, {
        timeout: HERMES_TIMEOUT_MS,
        // One retry, not the default 3: three exponential-backoff retries
        // inside a 90s freshness window can spend the window itself.
        httpRetries: 1,
      });
      fetchesUsed += 1;
      let update: Awaited<ReturnType<HermesClient["getLatestPriceUpdates"]>>;
      try {
        update = await hermes.getLatestPriceUpdates([feedHex], {
          encoding: "base64",
          parsed: true,
        });
      } catch (err) {
        return fail(
          deadFeeds,
          feedHex,
          `PYTH_HERMES_UNREACHABLE: ${errText(err)}`
        );
      }

      const vaas = update.binary?.data ?? [];
      if (vaas.length === 0) {
        return fail(deadFeeds, feedHex, "PYTH_NO_UPDATE");
      }

      // ── 2. Pre-flight the guards that would revert on-chain.
      //
      //       This is a COST optimisation, not the decision. The program
      //       re-checks feed id, freshness, confidence AND account ownership
      //       itself, and its verdict is the only one that settles anything.
      //       All this can do is decline to send.
      const parsed = (update.parsed ?? []).find(
        (p) => `0x${p.id.toLowerCase()}` === feedHex
      );
      if (!parsed) {
        // Hermes answered about a feed we did not ask about. Never post it:
        // the program would reject it anyway, and it is a strong signal that
        // something upstream is misconfigured.
        return fail(deadFeeds, feedHex, "PYTH_FEED_MISMATCH");
      }
      const ageSecs = Math.floor(Date.now() / 1000) - parsed.price.publish_time;
      if (ageSecs > MAX_PRICE_AGE_SECS - POST_LATENCY_RESERVE_SECS) {
        return fail(
          deadFeeds,
          feedHex,
          `PYTH_STALE_AT_SOURCE: ${ageSecs}s old`
        );
      }
      const confBps = confidenceBps(parsed.price.conf, parsed.price.price);
      if (confBps === null || confBps > MAX_CONF_BPS) {
        // A feed this uncertain is exactly the case the on-chain guard exists
        // for. Waiting is correct: either the feed tightens up before the 72h
        // abandon deadline, or everyone is refunded.
        return fail(
          deadFeeds,
          feedHex,
          `PYTH_LOW_CONFIDENCE: ${confBps ?? "unreadable"}bps`
        );
      }

      // ── 3. Build post → consume → close, in that order, in one batch.
      //
      //       `closeUpdateAccounts: true` appends instructions that close the
      //       ephemeral price-update and encoded-VAA accounts and refund their
      //       rent to the cron keypair. Without it every tick would strand
      //       ~0.008 SOL of rent per resolved market in accounts nobody ever
      //       reads again, and the cron would quietly bleed itself dry.
      receiver ??= new PythSolanaReceiver({
        connection,
        wallet: cronWallet(signer),
      });
      const builder = receiver.newTransactionBuilder({
        closeUpdateAccounts: true,
      });

      let priceUpdate: PublicKey;
      let consumerProgramId: PublicKey | null = null;
      try {
        await builder.addPostPriceUpdates(vaas);
        // The builder keys this map with the feed id parsed out of the VAA
        // ITSELF, prefixed "0x" and lowercased. So a successful lookup is a
        // second, independent confirmation that the update we are about to
        // post really is for this market's feed — and the 0x prefix is load
        // bearing: the raw account bytes carry none, Hermes' `parsed[].id`
        // carries none, and this map requires one.
        priceUpdate = builder.getPriceUpdateAccount(feedHex);
        await builder.addPriceConsumerInstructions(async (getAccount) => {
          // Built exactly once. The account comes from `getAccount`, not from
          // the local `priceUpdate`, because the builder is the authority on
          // where the update will actually land.
          const instruction = req.buildConsumerIx(getAccount(feedHex));
          consumerProgramId = instruction.programId;
          return [{ instruction, signers: [] }];
        });
      } catch (err) {
        return fail(deadFeeds, feedHex, `PYTH_BUILD_FAILED: ${errText(err)}`);
      }

      // ── 4. Send. Sequential and confirmed: the posted account must exist
      //       before the transaction that reads it, and `resolve` must be
      //       CONFIRMED before the caller re-reads the market — otherwise a
      //       successful settlement looks like a failure and gets retried.
      try {
        const txs = await builder.buildVersionedTransactions({
          computeUnitPriceMicroLamports: PRIORITY_FEE_MICRO_LAMPORTS,
          tightComputeBudget: true,
        });
        const consumerIndex = consumerProgramId
          ? indexOfTxCalling(
              txs.map((t) => t.tx),
              consumerProgramId
            )
          : -1;
        const signatures = await receiver.provider.sendAll(txs, {
          commitment: "confirmed",
          preflightCommitment: "confirmed",
          // Preflight ON: a simulation failure (stale by the time it lands,
          // market already resolved by someone else) costs nothing, while the
          // same failure on-chain costs fees. This path is expected to fail
          // routinely, so it must fail cheaply.
          skipPreflight: false,
          maxRetries: 3,
        });
        const signature =
          (consumerIndex >= 0 ? signatures[consumerIndex] : undefined) ??
          signatures[signatures.length - 1];
        if (!signature) {
          return fail(deadFeeds, feedHex, "PYTH_NO_SIGNATURE");
        }
        return { ok: true, signature, priceUpdate: priceUpdate.toBase58() };
      } catch (err) {
        // Do NOT poison `deadFeeds` here: the feed was fine, the cluster (or
        // this one market) was not. Another market on the same feed deserves
        // its own attempt within this run.
        return { ok: false, reason: `PYTH_TX_FAILED: ${errText(err)}` };
      }
    },
  };
}

/* ── helpers ────────────────────────────────────────────────────────────── */

/** Record why a feed is hopeless for the rest of this run, and return it. Only
 *  used for failures that are properties of the FEED (unreachable, stale,
 *  wrong id, low confidence) — never for transaction failures, which are
 *  properties of the cluster or of one market. */
function fail(
  deadFeeds: Map<string, string>,
  feedHex: string,
  reason: string
): PythResolveResult {
  deadFeeds.set(feedHex, reason);
  return { ok: false, reason };
}

/** 32 raw bytes → the `0x`-prefixed lowercase hex both Hermes and the
 *  receiver's account map speak. Returns null for anything that is not a real
 *  feed id: a wrong length, or the all-zero id that HOST/COMMUNITY markets
 *  carry (those must never reach this module, and if one does, posting a price
 *  for feed 0x00..00 is not the way to find out). */
function feedIdToHex(feedId: Uint8Array): string | null {
  if (feedId.length !== 32) return null;
  if (feedId.every((b) => b === 0)) return null;
  return `0x${Buffer.from(feedId).toString("hex")}`;
}

/** conf/price in basis points, mirroring the program's arithmetic (integer
 *  math on the raw Pyth values, so the exponent cancels out). Null when the
 *  price is non-positive or unparseable — which the program also rejects. */
function confidenceBps(conf: string, price: string): bigint | null {
  try {
    const c = BigInt(conf);
    const p = BigInt(price);
    if (p <= 0n || c < 0n) return null;
    return (c * 10_000n) / p;
  } catch {
    return null;
  }
}

/** Which transaction in the batch actually invokes `programId`. The builder is
 *  free to split the post/consume/close sequence across transactions however
 *  it fits, so "the last signature" is NOT reliably the settling one — and the
 *  settling one is what gets stored as the market's resolve tx hash. */
function indexOfTxCalling(
  txs: VersionedTransaction[],
  programId: PublicKey
): number {
  const target = programId.toBase58();
  return txs.findIndex((tx) => {
    const keys = tx.message.staticAccountKeys;
    return tx.message.compiledInstructions.some(
      (ix) => keys[ix.programIdIndex]?.toBase58() === target
    );
  });
}

type ReceiverWallet = ConstructorParameters<typeof PythSolanaReceiver>[0]["wallet"];

/** The receiver SDK wants an Anchor `Wallet`; the cron has a bare Keypair.
 *  This is the whole adapter — it signs, and it can do nothing else. It is
 *  deliberately NOT anchor's NodeWallet: the SDK carries its own pinned Anchor,
 *  and importing a second copy's class here is how version-skew bugs start. */
function cronWallet(signer: Keypair): ReceiverWallet {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([signer]);
    else tx.partialSign(signer);
    return tx;
  };
  return {
    publicKey: signer.publicKey,
    payer: signer,
    signTransaction: async <T extends Transaction | VersionedTransaction>(
      tx: T
    ): Promise<T> => sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(
      txs: T[]
    ): Promise<T[]> => txs.map(sign),
  } as unknown as ReceiverWallet;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : "unknown";
}
