// NOTE: deliberately NOT `import "server-only"` — reached from the plain Node
// sidecars in scripts/ through the router.

// An order whose network fee Jupiter pays.
//
// ══════════════════════════════════════════════════════════════════════════
//  SOMEBODY WHO HAS DOLLARS AND NO SOL CAN TRADE
// ══════════════════════════════════════════════════════════════════════════
// Every transaction on Solana costs whoever pays for it a little SOL, and so does
// every account it opens. The balance is in dollars, and nobody who paid them in
// is told to go and find SOL. For a wallet with less than 0.01 SOL Jupiter's order
// desk pays both, and takes it out of what the trade brings: 3 to 30 hundredths
// of a percent at $25, down to orders of $0.10 (measured 2026-12-29). No key of
// Sigma's has any part in it.
//
// ── WHAT IS DIFFERENT ──
//   • The transaction comes finished. Jupiter's wallet pays for it and stands
//     first, the user's second, and not a byte can be changed. So nothing is put
//     together here. It is taken apart, held against the rules every other order
//     has to meet (solana/jupiterChecks.ts), run against the user's wallet
//     (spendBound.ts), and signed as it is or not at all.
//   • How much worse than quoted it may fill is Jupiter's own estimate: with
//     these options it refuses every question that names a limit (4 of 4). So an
//     answer that allows more than the order does is not used.
//   • Only Jupiter can land it (`landPaid`), because its own signature is added
//     last. What the user has signed sends nothing by itself.

import { createPublicKey, verify } from "node:crypto";
import {
  type Connection,
  ComputeBudgetProgram,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuiltRoute,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";
import {
  amount,
  askJupiter,
  type Asked,
  buildFrom,
  checkSurroundings,
  JUPITER_API,
  jupiterKey,
  node,
  priced,
  readSwap,
  readTables,
} from "@/lib/execution/solana/jupiterChecks";
import { JUPITER_V6_PROGRAM } from "@/lib/execution/solana/jupiterRouteV2";
import { readMints } from "@/lib/execution/solana/mints";
import { assertSpendBounded, RouteWouldFailError } from "@/lib/execution/solana/spendBound";

/** The parts of the order desk's answer that are used. */
type Answer = {
  /** Jupiter pays the network. */
  gasless?: boolean;
  /** base64, both signatures still empty. */
  transaction?: string | null;
  requestId?: string;
  lastValidBlockHeight?: string | number;
  inAmount?: string;
  /** Net of what Jupiter takes. */
  outAmount?: string;
  /** What it takes, the network's fee included. */
  feeBps?: number;
  slippageBps?: number;
  /** A fraction, and unlike the builder's a loss is below zero. */
  priceImpactPct?: string | number;
  routePlan?: Array<{ swapInfo?: { label?: string } }>;
};

const bps = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 10_000 ? v : null;

/** Null: Jupiter does not pay for this one, or did not answer. The ordinary way
 *  then says what is missing. */
async function ask(intent: TradeIntent, without: string[] = []): Promise<Asked<Answer> | null> {
  const answer = await askJupiter<Answer>("order", {
    inputMint: intent.sell.token,
    outputMint: intent.buy.token,
    amount: intent.sell.amountRaw.toString(),
    taker: intent.sender,
    // Its own router and no other: a market maker's transaction is another thing
    // altogether, and nothing here reads one.
    excludeRouters: "jupiterz,dflow,okx",
    maxSupportedTransactionVersion: "0",
    ...(without.length > 0 ? { excludeDexes: without.join(",") } : {}),
  }).catch((e: unknown) => {
    if (e instanceof NoRouteError) return null;
    throw e;
  });
  return answer?.gasless === true && answer.transaction && answer.requestId
    ? { answer, at: Date.now() }
    : null;
}

export async function quotePaid(intent: TradeIntent, buyDecimals: number): Promise<RouteQuote | null> {
  const asked = await ask(intent);
  if (!asked) return null;
  const { inAmount, outAmount, priceImpactPct } = asked.answer;
  const outRaw = amount(outAmount);
  const slippageBps = bps(asked.answer.slippageBps);
  const change = Number(priceImpactPct ?? NaN);
  if (amount(inAmount) !== intent.sell.amountRaw || !outRaw || !Number.isFinite(change)) return null;
  if (slippageBps === null || slippageBps > intent.slippageBps) return null;
  return priced(intent, 1 + change, {
    estimatedOutRaw: outRaw,
    buyDecimals,
    slippageBps,
    sol: null,
    payload: asked,
  });
}

/** `minOut`: what the chain has to insist on, at least. */
export function buildPaid(intent: TradeIntent, quote: RouteQuote, minOut: bigint): Promise<BuiltRoute> {
  return buildFrom(
    quote.payload as Asked<Answer>,
    (without) => ask(intent, without),
    (answer) => checked(intent, answer, minOut)
  );
}

/** The transaction as it came, if there is nothing against signing it. */
async function checked(intent: TradeIntent, answer: Answer, minOut: bigint): Promise<BuiltRoute> {
  const connection = node();
  const refuse = (why: string): never => {
    throw new UnsafeRouteError(`Jupiter's transaction ${why}`);
  };

  const raw = Buffer.from(answer.transaction ?? "", "base64");
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(raw);
    // What is read here is what will be signed, to the byte.
    if (!Buffer.from(tx.serialize()).equals(raw)) throw new Error("it reads back differently");
  } catch (e) {
    return refuse(`could not be read (${e instanceof Error ? e.message : String(e)})`);
  }
  const { staticAccountKeys: keys, header, addressTableLookups } = tx.message;
  const [payer, user] = keys;
  if (tx.version !== 0) refuse(`is version ${tx.version}`);
  if (header.numRequiredSignatures !== 2 || user?.toBase58() !== intent.sender || payer.equals(user)) {
    refuse("is not one that somebody else pays for and the user signs");
  }

  // Its floor cannot be raised, so it is good enough or it is not. In its own
  // words first: a price that moved is said to have moved.
  const quoted = amount(answer.outAmount) ?? 0n;
  const least = (quoted * BigInt(10_000 - (bps(answer.slippageBps) ?? 0))) / 10_000n;
  if (least < minOut) {
    throw new RouteWouldFailError("price", `Jupiter promises ${least} at least, the order wants ${minOut}`);
  }

  // Read from the chain by us, in case the answer lies about any of it.
  let coins: Awaited<ReturnType<typeof readMints>>;
  let tables: Awaited<ReturnType<typeof readTables>>;
  let newest: Awaited<ReturnType<Connection["getLatestBlockhash"]>>;
  try {
    [coins, tables, newest] = await Promise.all([
      readMints(connection, [intent.sell.token, intent.buy.token]),
      readTables(
        connection,
        addressTableLookups.map((l) => ({
          address: l.accountKey.toBase58(),
          needs: Math.max(-1, ...l.writableIndexes, ...l.readonlyIndexes) + 1,
        }))
      ),
      connection.getLatestBlockhash("confirmed"),
    ]);
  } catch (e) {
    if (e instanceof UnsafeRouteError) throw e;
    throw new RoutePreflightUnavailableError(e instanceof Error ? e.message : String(e));
  }
  const [sold, bought] = coins;
  if (!sold || !bought) return refuse("trades a coin that is not on chain");

  let instructions: TransactionMessage["instructions"];
  try {
    ({ instructions } = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables }));
  } catch (e) {
    return refuse(`could not be taken apart (${e instanceof Error ? e.message : String(e)})`);
  }
  const [swap, ...more] = instructions.filter((ix) => ix.programId.toBase58() === JUPITER_V6_PROGRAM);
  if (!swap || more.length > 0) return refuse(`carries ${more.length + (swap ? 1 : 0)} swaps`);
  // What it asks to pay for being taken early is the payer's own affair.
  const around = instructions.filter(
    (ix) => ix !== swap && !ix.programId.equals(ComputeBudgetProgram.programId)
  );
  checkSurroundings(around, swap, intent, payer);
  const route = readSwap(swap, intent, { sold, bought }, minOut, {
    by: payer.toBase58(),
    feeBps: answer.feeBps ?? 0,
  });
  await assertSpendBounded(
    connection,
    tx,
    {
      owner: intent.sender,
      sell: { token: intent.sell.token, raw: route.inAmount },
      buy: { token: intent.buy.token, raw: minOut, recipient: intent.recipient },
      paidBy: payer.toBase58(),
    },
    tables
  );

  // ── THE LAST BLOCK IT CAN BE IN ──
  // The dollars it spends stay reserved until then, so too late is safe and too
  // early is not. Jupiter names a block. The newest one of our own node, asked for
  // after the answer came, bounds it from the other side.
  const ours = BigInt(newest.lastValidBlockHeight);
  const theirs = amount(String(answer.lastValidBlockHeight ?? ""));
  if (theirs !== null && theirs > ours + 150n) refuse("says it can land for longer than any can");

  return {
    provider: "SIGMA_SOLANA",
    kind: "solana-tx",
    payload: `0x${raw.toString("hex")}`,
    providerOrderId: answer.requestId ?? null,
    minReceiveRaw: route.onChainFloor,
    actualInRaw: route.inAmount,
    lastValidBlockHeight: theirs !== null && theirs > ours ? theirs : ours,
  };
}

/* ───────────── once the user has signed ───────────── */

/** Longer than it takes to land one, and well inside what a request may last. */
const LANDING_MS = 25_000;

/** Jupiter's own words for an order it did not send: unknown or too old (-1),
 *  malformed (-2, -3, -1002), not signed (-1003), a block that is none (-1004). */
const NOT_SENT = new Set([-1, -2, -3, -1002, -1003, -1004]);

export type PaidLanding =
  /** The payer's signature on this very transaction, which is its id. Whether it
   *  went through is for the chain to say. */
  | { signature: string }
  /** Turned away, and sent nowhere. */
  | { refused: string };

/**
 * Hand a signed order back to Jupiter, which signs it too and lands it. It
 * answers once it knows. Null: no answer, and then it may be out.
 */
export async function landPaid(tx: VersionedTransaction, requestId: string): Promise<PaidLanding | null> {
  let status: number;
  let said: { signature?: unknown; code?: unknown; error?: unknown } | null;
  try {
    const res = await fetch(`${JUPITER_API}/execute`, {
      method: "POST",
      headers: { "content-type": "application/json", ...jupiterKey() },
      cache: "no-store",
      signal: AbortSignal.timeout(LANDING_MS),
      body: JSON.stringify({
        signedTransaction: Buffer.from(tx.serialize()).toString("base64"),
        requestId,
      }),
    });
    status = res.status;
    said = await res.json().catch(() => null);
  } catch {
    return null;
  }
  // An id is only believed when it is one: the order is looked for by it, and one
  // of some other transaction would set the dollars aside for good.
  const { signature, code } = said ?? {};
  if (typeof signature === "string" && isPayers(signature, tx)) return { signature };
  const refused = NOT_SENT.has(Number(code ?? NaN)) || (status >= 400 && status < 500 && status !== 408 && status !== 429);
  if (refused) return { refused: `HTTP ${status}, ${String(code ?? "no code")}: ${String(said?.error ?? "")}`.slice(0, 200) };
  return null;
}

/** What node:crypto wants in front of an ed25519 key. */
const KEY_HEAD = Buffer.from("302a300506032b6570032100", "hex");

function isPayers(signature: string, { message }: VersionedTransaction): boolean {
  try {
    const key = Buffer.concat([KEY_HEAD, new PublicKey(message.staticAccountKeys[0]).toBuffer()]);
    return verify(
      null,
      message.serialize(),
      createPublicKey({ key, format: "der", type: "spki" }),
      bs58.decode(signature)
    );
  } catch {
    return false;
  }
}
