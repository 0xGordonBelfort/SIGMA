// NOTE: deliberately NOT `import "server-only"`, like its neighbours: plain Node runs
// it too (trigger.check.ts).

// An order that waits for its price and fills by itself, through Jupiter's
// trigger desk (developers.jup.ag/docs/trigger).
//
// ══════════════════════════════════════════════════════════════════════════
//  THE MONEY WAITS IN A VAULT, AND NO KEY TO IT IS KEPT HERE
// ══════════════════════════════════════════════════════════════════════════
// The wallet signs ONE transaction, the deposit. From then on its dollars, or its
// coins, lie in a vault that Jupiter keeps for this wallet, and Jupiter trades them
// once the price is there, with the phone off. What a fill brings is paid into the
// wallet by itself, and so is what is left of an order that runs out. To take one
// back before that, the wallet signs a second transaction, the withdrawal.
//
// ── WHAT IS SIGNED IS READ FIRST ──
// All their transactions come finished, and the wallet signs them without a word.
// So each one is taken apart, and anything in it that there is no reason for is a
// reason not to sign it (`stepOf`). The two that move something are then run
// against the wallet as well (spendBound.ts). The run alone would not do: a program
// nobody knows can behave while it is watched.
//   signing in   words for the record and nothing else, so it can't move anything,
//                whoever puts it on chain. At worst that costs the network's fee.
//   a deposit    one payment of exactly the order's amount, from the wallet's own
//                account into the account of the vault that `GET /vault` named.
//   a withdrawal nothing is done by the wallet, all that moves goes to the wallet,
//                and what is left of the order arrives, as good as all of it.
// None can carry an instruction of the system program, so none can hang on a stored
// nonce either: each dies with its blockhash, and `till` is the end of it.
//
// ── NOTHING TWICE, NOTHING LOST ──
// Placing an order is one call that lands the deposit AND makes the order. Its
// answer can be lost before, between and after the two. What holds all the same:
// the deposit is one transaction, so however often it is handed in, the money
// leaves the wallet once. And the chain knows whether it has. Its id is the first
// signature in the signed bytes (`signatureOf`), known before anything is sent.
// Where Jupiter pays the network that one is theirs to make, and the wallet's own
// history has the transaction by the hash of its message (landedScan.ts).
//
// Whatever `place` said, short of an id, two questions settle it: is the deposit on
// chain (`askLater`), and is there an order with it (`orderBy`)?
//
//   on chain        order      what it means
//   ─────────────   ────────   ─────────────────────────────────────────────────
//   landed          found      It stands. An answer that came late or never.
//   landed          not found  The money is in this wallet's vault, and no order is
//                              known for it. Ask again for a minute, because one can
//                              show up late and two on one deposit are one too many.
//                              Then hand in the SAME signed bytes once more with
//                              `place`; what is on chain can't land again, so all
//                              that can come of it is the order. Still none: their
//                              docs name no way to pay out a deposit without an
//                              order. It stays open, and is told as it is. The
//                              request, the vault and the signature are what their
//                              support needs.
//   landed, failed  either     Nothing left the wallet. Over.
//   can still land  either     Wait. Nothing new is made for it until this is known.
//   never landed    not found  They never got it, or did nothing with it. Nothing
//                              has happened, and a new deposit may be made.
//   never landed    found      An order without money, which can't fill. Over.
//   can't tell      either     `askLater` throws: ask again later.
//
// What they say to the same signed deposit a second time isn't stated: the same order
// again, or a no because it is used up. Either way it is the first line of the table.
//
// ── WHO MAY READ A SESSION ──
// Its two tokens can't take anything out of the vault: that needs the wallet's
// signature. But they can stop an order and move its price. They are secrets, and
// so they stand in no error and in no log.

import { createPublicKey, verify } from "node:crypto";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  type Connection,
  PublicKey,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import { InsufficientSellBalanceError, UnsafeRouteError } from "@/lib/execution/types";
import { jupiterKey, readTables } from "@/lib/execution/solana/jupiterChecks";
import { accountFor, readMints, type MintFacts } from "@/lib/execution/solana/mints";
import { assertSpendBounded, RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import { OWN_PRICE_WITHIN_BPS } from "@/lib/orders/constants";
import { signatureOf } from "@/lib/solana/landSigned";
import { DEFAULT_SLIPPAGE_BPS, MAX_SLIPPAGE_BPS } from "@/lib/trading/slippage";

const API = "https://api.jup.ag/trigger/v2";
/** So long they have for an answer, and for one that lands a transaction first. */
const ANSWER_MS = 10_000;
const LANDING_MS = 30_000;
/** Turned away, they are asked again this much later, and so many times more. The key is
 *  good for 60 questions a minute, the whole app's. */
const AGAIN_MS = 2_000;
const MORE_TRIES = 2;

/** The key is there. Without one nobody is ever asked anything. */
export const available = (): boolean => "x-api-key" in jupiterKey();

/**
 * Why not.
 *   "small"    less than `LEAST_USD`;
 *   "coin"     not one they take, or not one there is an order for (SOL, the dollar);
 *   "short"    the wallet hasn't got it, or nothing to pay the network with;
 *   "session"  it has to be renewed, or the wallet has to sign in again;
 *   "busy"     no answer, from them or from the chain: ask again later;
 *   "gone"     the order is over already, so there is nothing to take back;
 *   "other"    anything else, an order that makes no sense and bytes that are not
 *              signed included.
 */
export type Refusal = "small" | "coin" | "short" | "session" | "busy" | "gone" | "other";

/** The code is for whoever asked. The message is for the log, in our own words, and
 *  never for a screen. */
export class TriggerRefused extends Error {
  /** The order had been stopped by then, so it fires no more: only its money isn't back. */
  stopped?: true;
  constructor(
    readonly code: Refusal,
    why: string,
    options?: ErrorOptions
  ) {
    super(why, options);
    this.name = "TriggerRefused";
  }
}

/* ───────────── asking them ───────────── */

type Said = Record<string, unknown>;
/** `status` 0: no answer. `said` null: none that can be read. */
type Answer = { status: number; said: Said | null };

const isRecord = (v: unknown): v is Said => typeof v === "object" && v !== null && !Array.isArray(v);
const good = (a: Answer): a is { status: number; said: Said } => a.status >= 200 && a.status < 300 && a.said !== null;
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function askOnce(method: "GET" | "POST", path: string, limit: number, s?: Session, body?: Said): Promise<Answer> {
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...jupiterKey(),
        ...(s ? { authorization: `Bearer ${s.access}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      cache: "no-store",
      // The key and the session are for this host and no other.
      redirect: "error",
      signal: AbortSignal.timeout(limit),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const said: unknown = await res.json().catch(() => null); // a page instead of an answer
    return { status: res.status, said: isRecord(said) ? said : null };
  } catch {
    // A line that broke, or the time was up. What that means depends on the question.
    return { status: 0, said: null };
  }
}

/**
 * Ask, and where they are too busy once or twice more.
 *
 * `lands`: the call puts a transaction on chain. Then it has longer, and only a 429 is
 * asked again, which means that nobody has read it. After a 5xx it may be on chain.
 */
async function ask(method: "GET" | "POST", path: string, o: { s?: Session; body?: Said; lands?: true } = {}): Promise<Answer> {
  if (!available()) throw new TriggerRefused("other", "there is no key for the trigger desk");
  if (o.s && !(o.s.till > Date.now())) throw new TriggerRefused("session", "the session is over");
  const began = Date.now();
  for (let more = MORE_TRIES; ; more--) {
    const a = await askOnce(method, path, o.lands ? LANDING_MS : ANSWER_MS, o.s, o.body);
    const busy = a.status === 429 || (a.status >= 500 && !o.lands);
    if (!busy || more === 0 || Date.now() - began > ANSWER_MS) return a;
    await pause(AGAIN_MS);
  }
}

/** Their own words: to tell one no from another, and for the log. */
const wordsOf = (said: Said | null): string =>
  [said?.error, said?.message, said?.details].map((v) => (typeof v === "string" ? v : v ? JSON.stringify(v) : "")).join(" ").trim();

function codeOf({ status, said }: Answer): Refusal {
  if (status === 401) return "session";
  // An answer that can't be read is none.
  if (status < 400 || status === 408 || status === 429 || status >= 500) return "busy";
  const words = wordsOf(said);
  if (/at least .*(usd|\$)|minimum (order|amount|value|size)|too small/i.test(words)) return "small";
  if (/transfer[- ]?(fee|hook)|(token|mint|coin).*(not (supported|allowed|tradable|whitelisted)|unsupported|blacklisted)|unsupported (token|mint|coin)/i.test(words)) return "coin";
  if (/insufficient|not enough/i.test(words) && !/liquidity/i.test(words)) return "short";
  return "other";
}

/** They said no. What they said is noted as far as it holds no secret: a token, a key and
 *  an address are all longer than any word. */
function no(what: string, a: Answer): TriggerRefused {
  const words = wordsOf(a.said).replace(/[\w\-+/=.]{20,}/g, "…").slice(0, 160);
  console.warn(`[trigger] ${what}: ${a.status || "no answer"}${words ? ` (${words})` : ""}`);
  return new TriggerRefused(codeOf(a), `the trigger desk answered ${what} with ${a.status || "nothing"}`);
}

/** What came instead of an order or a transaction that can be used. */
function refusedFor(e: unknown): TriggerRefused {
  if (e instanceof TriggerRefused) return e;
  if (e instanceof InsufficientSellBalanceError) return new TriggerRefused("short", "the wallet has less than the order takes", { cause: e });
  if (e instanceof RouteWouldFailError && e.why === "sol") return new TriggerRefused("short", "the wallet can't pay the network", { cause: e });
  if (e instanceof UnsafeRouteError) return new TriggerRefused("other", `not signed: ${e.message}`, { cause: e });
  return new TriggerRefused("busy", "the chain could not be asked", { cause: e });
}

/* ───────────── reading what they say ───────────── */

/** An amount in a coin's smallest units. */
const units = (v: unknown): bigint | null => {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null;
  return typeof v === "string" && /^[0-9]{1,20}$/.test(v) ? BigInt(v) : null;
};
const dollars = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
};
/** A moment in milliseconds. How they write one isn't stated: a date, seconds or
 *  milliseconds. */
const moment = (v: unknown): number | null => {
  const n = typeof v === "string" ? (/^[0-9]+$/.test(v) ? Number(v) : Date.parse(v)) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null;
  return n < 100_000_000_000 ? n * 1_000 : n;
};
const isKey = (v: unknown): v is string => {
  try {
    return typeof v === "string" && new PublicKey(v).toBase58() === v;
  } catch {
    return false; // not an address at all
  }
};
/** Their number for an order or a request. */
const isId = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{1,200}$/.test(v);

/* ───────────── a transaction of theirs, taken apart ───────────── */

const unsafe = (why: string): never => {
  throw new UnsafeRouteError(`the trigger desk's transaction ${why}`);
};

const BUDGET = ComputeBudgetProgram.programId.toBase58();
/** Words for the record. They move nothing. */
const MEMOS = ["MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"];

const signersOf = ({ message }: VersionedTransaction): string[] =>
  message.staticAccountKeys.slice(0, message.header.numRequiredSignatures).map((k) => k.toBase58());

function readBytes(transaction: unknown, wallet: string): VersionedTransaction {
  const raw = Buffer.from(typeof transaction === "string" ? transaction : "", "base64");
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(raw);
    // What is read here is what will be signed, to the byte.
    if (!Buffer.from(tx.serialize()).equals(raw)) throw new Error("it reads back differently");
  } catch (e) {
    return unsafe(`could not be read (${e instanceof Error ? e.message : String(e)})`);
  }
  return signersOf(tx).includes(wallet) ? tx : unsafe("is not one this wallet signs");
}
const base64Of = (tx: VersionedTransaction): string => Buffer.from(tx.serialize()).toString("base64");

/** The few things that theirs have a reason to do. */
type Step =
  | { does: "open"; owner: string; payer: string }
  | { does: "move"; from: string; to: string; by: string; raw: bigint }
  | { does: "close"; by: string };

/** What an instruction does. Null: nothing. Anything there is no reason for is not
 *  signed: an Approve, a new owner, SOL for anybody, a program nobody named. */
function stepOf({ programId, keys, data }: TransactionInstruction, coins: MintFacts[]): Step | null {
  const at = (i: number): string => keys[i]?.pubkey.toBase58() ?? "";
  const program = programId.toBase58();
  const op = data[0];
  if (MEMOS.includes(program)) return null;
  if (program === BUDGET && op >= 1 && op <= 4) return null; // what it asks of the network, and offers for it
  if (programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) && data.length <= 1 && (op ?? 0) <= 1) {
    const coin = coins.find((c) => c.mint.toBase58() === at(3));
    if (coin && at(5) === coin.program.toBase58() && at(1) === accountFor(coin, keys[2].pubkey).toBase58()) {
      return { does: "open", payer: at(0), owner: at(2) };
    }
  }
  if (programId.equals(TOKEN_PROGRAM_ID) || programId.equals(TOKEN_2022_PROGRAM_ID)) {
    if (op === 3 && data.length === 9 && keys.length === 3) {
      return { does: "move", from: at(0), to: at(1), by: at(2), raw: data.readBigUInt64LE(1) };
    }
    if (op === 12 && data.length === 10 && keys.length === 4) {
      return { does: "move", from: at(0), to: at(2), by: at(3), raw: data.readBigUInt64LE(1) };
    }
    if (op === 9 && data.length === 1 && keys.length === 3) return { does: "close", by: at(2) };
  }
  return unsafe(`carries an instruction we do not sign (program ${program}, op ${op ?? "none"})`);
}

function stepsOf(tx: VersionedTransaction, coins: MintFacts[], tables: AddressLookupTableAccount[]): Step[] {
  let instructions: TransactionInstruction[];
  try {
    ({ instructions } = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables }));
  } catch (e) {
    return unsafe(`could not be taken apart (${e instanceof Error ? e.message : String(e)})`);
  }
  return instructions.map((ix) => stepOf(ix, coins)).filter((x) => x !== null);
}

/** One that moves something: its steps, and the tables it was written with. */
async function takeApart(connection: Connection, tx: VersionedTransaction, coins: MintFacts[]) {
  const tables = await readTables(
    connection,
    tx.message.addressTableLookups.map((l) => ({
      address: l.accountKey.toBase58(),
      needs: Math.max(-1, ...l.writableIndexes, ...l.readonlyIndexes) + 1,
    }))
  );
  return { steps: stepsOf(tx, coins, tables), tables };
}

/** Who pays the network isn't stated. Where the wallet pays for nothing, the run may not
 *  cost it a lamport (spendBound.ts). */
const paidBy = (tx: VersionedTransaction, steps: Step[], wallet: string): string | undefined => {
  const payer = signersOf(tx)[0];
  return payer === wallet || steps.some((x) => x.does === "open" && x.payer === wallet) ? undefined : payer;
};

/** Their node can be a moment ahead of ours. */
const AHEAD = 10;
/** The last block it can be in, asked for after it came. They name none, and theirs is no
 *  newer than the newest. Too late is safe here, and too early is not. */
const lastBlock = async (connection: Connection): Promise<number> =>
  (await connection.getLatestBlockhash("confirmed")).lastValidBlockHeight + AHEAD;

/** What node:crypto wants in front of an ed25519 key. */
const KEY_HEAD = Buffer.from("302a300506032b6570032100", "hex");

/** Is this their signature on this very transaction? */
function isOn(tx: VersionedTransaction, by: string, signature: Uint8Array | undefined): boolean {
  if (signature?.length !== 64) return false;
  const key = createPublicKey({ key: Buffer.concat([KEY_HEAD, new PublicKey(by).toBuffer()]), format: "der", type: "spki" });
  return verify(null, tx.message.serialize(), key, signature);
}
const signedBy = (tx: VersionedTransaction, wallet: string): boolean => isOn(tx, wallet, tx.signatures[signersOf(tx).indexOf(wallet)]);

/** A transaction's id, once it was handed in: the signature of whoever pays the network.
 *  Ours to know where that is the wallet. Otherwise theirs to tell. Either way it is only
 *  believed when it is one, since a wrong id would be looked for and never be found. */
function idOf(tx: VersionedTransaction, told: unknown): string | null {
  const isIt = (id: unknown): id is string => {
    try {
      return typeof id === "string" && isOn(tx, signersOf(tx)[0], bs58.decode(id));
    } catch {
      return false; // letters no signature has
    }
  };
  return [told, signatureOf(tx.serialize())].find(isIt) ?? null;
}

/* ───────────── signing in ───────────── */

/** What lets us ask for a wallet: a secret, like a password. One wallet's is renewed in
 *  one place at a time, since every renewal uses up the one before. */
export interface Session {
  access: string;
  /** For the next one. Null: the wallet signs in again. */
  refresh: string | null;
  /** Milliseconds. */
  till: number;
}

/** So long an access token is good. */
const ACCESS_MS = 15 * 60_000;
/** The most that signing in could cost, if somebody put it on chain, in lamports. */
const MOST_FOR_WORDS = 100_000n;

const isToken = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{16,8192}$/.test(v);

function sessionOf(said: Said): Session | null {
  if (!isToken(said.accessToken)) return null;
  const now = Date.now();
  const told = moment(said.expiresAt);
  return {
    access: said.accessToken,
    refresh: isToken(said.refreshToken) ? said.refreshToken : null,
    till: told !== null && told > now ? Math.min(told, now + ACCESS_MS) : now + ACCESS_MS,
  };
}

/** What the network takes for these bytes: signatures, and the priority they ask for. */
function networkFee({ message }: VersionedTransaction): bigint {
  let price = 0n;
  let most = 1_400_000n; // what one transaction gets at all
  for (const ix of message.compiledInstructions) {
    if (message.staticAccountKeys[ix.programIdIndex]?.toBase58() !== BUDGET) continue;
    const d = Buffer.from(ix.data);
    if (d[0] === 2 && d.length >= 5) most = BigInt(d.readUInt32LE(1));
    if (d[0] === 3 && d.length >= 9) price = d.readBigUInt64LE(1);
  }
  return 5_000n * BigInt(message.header.numRequiredSignatures) + (price * most) / 1_000_000n;
}

/** The transaction that proves whose wallet it is. It has to say something and do
 *  nothing. */
function onlyWords(transaction: unknown, wallet: string): VersionedTransaction {
  const tx = readBytes(transaction, wallet);
  if (stepsOf(tx, [], []).length > 0) unsafe("does more than sign in");
  if (networkFee(tx) > MOST_FOR_WORDS) unsafe("would cost too much on chain");
  return tx;
}

/** What the wallet signs to sign in. Of the two ways they have this is the one that needs
 *  nothing new of the device, which signs transactions and nothing else. */
export async function challenge(wallet: string): Promise<{ transaction: string }> {
  const a = await ask("POST", "/auth/challenge", { body: { walletPubkey: wallet, type: "transaction" } });
  if (!good(a)) throw no("POST /auth/challenge", a);
  try {
    return { transaction: base64Of(onlyWords(a.said.transaction, wallet)) };
  } catch (e) {
    throw refusedFor(e);
  }
}

/** Is this a wallet's own word to sign in with, and nothing else? */
export function signsIn(wallet: string, signed: string): boolean {
  try {
    return signedBy(onlyWords(signed, wallet), wallet);
  } catch {
    return false; // something else it signed, or nothing that can be read
  }
}

/** `signed`: the same transaction, base64, signed by the wallet. */
export async function signIn(wallet: string, signed: string): Promise<Session> {
  let tx: VersionedTransaction;
  try {
    // Read again: nothing else this wallet has signed is ever handed out this way.
    tx = onlyWords(signed, wallet);
    if (!signedBy(tx, wallet)) unsafe("is not signed by this wallet");
  } catch (e) {
    throw refusedFor(e);
  }
  const a = await ask("POST", "/auth/verify", {
    body: { type: "transaction", walletPubkey: wallet, signedTransaction: base64Of(tx), authMode: "access_refresh" },
  });
  const session = good(a) ? sessionOf(a.said) : null;
  if (session) return session;
  const refused = no("POST /auth/verify", a);
  // 400: the challenge is too old by now. It starts again with a new one.
  throw a.status === 400 ? new TriggerRefused("session", refused.message) : refused;
}

/** The next session. Null: the wallet has to sign in again. */
export async function renewed(s: Session): Promise<Session | null> {
  if (!s.refresh) return null;
  const a = await ask("POST", "/auth/refresh", { body: { refreshToken: s.refresh } });
  // Whatever became of that one, it is used up.
  if (good(a)) return sessionOf(a.said);
  if ([400, 401, 404, 422].includes(a.status)) return null;
  throw no("POST /auth/refresh", a);
}

/* ───────────── what is ordered ───────────── */

/** They take no order below this. */
export const LEAST_USD = 10;
const LEAST_RAW = BigInt(LEAST_USD) * 1_000_000n;

/** What a waiting order is, in our own words. Every price is dollars for ONE WHOLE TOKEN
 *  as it is on chain; what a stock costs a share is the caller's to convert. Whether a
 *  price lies above or below today's is too. */
export type Waits = (
  | {
      /** Dollars into a coin. With both a take profit and a stop loss, the coins stay in
       *  the vault and are sold again at whichever comes first. */
      kind: "buy";
      coin: string;
      usdMicro: bigint;
      at: number;
      when: "below" | "above";
      takeProfit?: number;
      stopLoss?: number;
    }
  /** A limit sell, or a take profit or a stop loss alone. */
  | { kind: "sell"; coin: string; raw: bigint; at: number; when: "above" | "below" }
  /** Whichever comes first. */
  | { kind: "both"; coin: string; raw: bigint; takeProfit: number; stopLoss: number }
) & {
  /** How much worse than its price it may fill. Left out it is the app's own, as for every
   *  order that fills by itself (lib/orders): what is bought, and a profit that is taken, is
   *  had at its price or a little past it, and else waited for. A stop has to come out of a
   *  market that falls, so it may take what it gets. Theirs isn't stated. */
  slippageBps?: number;
};

type Terms = {
  type: "single" | "oco" | "otoco";
  coin: string;
  from: string;
  to: string;
  raw: bigint;
  /** The part of their order that says when. */
  prices: Said;
  /** The highest price it can be worth anything at by now, where one is known. */
  atMost: number | null;
};

/** The order as they want it, or why it is none. Nobody is asked anything for this. */
function termsOf(w: Waits): Terms {
  const nonsense = (why: string): never => {
    throw new TriggerRefused("other", why);
  };
  const isPrice = (n: number | undefined): n is number => dollars(n) === n;
  // Whether a deposit of SOL is the coin itself or the wrapped one isn't stated.
  if (!isKey(w.coin) || w.coin === WSOL_MINT || w.coin === USDC_MINT) {
    throw new TriggerRefused("coin", "there is no waiting order for this coin");
  }
  const [near, stop] = [w.slippageBps ?? OWN_PRICE_WITHIN_BPS, w.slippageBps ?? DEFAULT_SLIPPAGE_BPS];
  if (!Number.isInteger(near) || near < 1 || near > MAX_SLIPPAGE_BPS) nonsense("no such slippage");

  const raw = w.kind === "buy" ? w.usdMicro : w.raw;
  if (raw <= 0n || raw >= 2n ** 64n) nonsense("no such amount");
  if (w.kind === "buy" && raw < LEAST_RAW) throw new TriggerRefused("small", `less than ${LEAST_USD} dollars`);

  const pair = (takeProfit: number | undefined, stopLoss: number | undefined): Said => {
    if (!isPrice(takeProfit) || !isPrice(stopLoss) || takeProfit <= stopLoss) return nonsense("a take profit has to lie above its stop loss");
    return { tpPriceUsd: takeProfit, slPriceUsd: stopLoss, tpSlippageBps: near, slSlippageBps: stop };
  };
  if (w.kind === "both") {
    return { type: "oco", coin: w.coin, from: w.coin, to: USDC_MINT, raw, prices: pair(w.takeProfit, w.stopLoss), atMost: w.takeProfit };
  }
  if (!isPrice(w.at) || (w.when !== "above" && w.when !== "below")) nonsense("no such price");
  const first: Said = { triggerCondition: w.when, triggerPriceUsd: w.at, slippageBps: w.kind === "sell" && w.when === "below" ? stop : near };
  if (w.kind === "sell") {
    return { type: "single", coin: w.coin, from: w.coin, to: USDC_MINT, raw, prices: first, atMost: w.when === "above" ? w.at : null };
  }
  const buys = { coin: w.coin, from: USDC_MINT, to: w.coin, raw, atMost: null };
  if (w.takeProfit === undefined && w.stopLoss === undefined) return { type: "single", ...buys, prices: first };
  // Only the two together are described. One alone is refused and not guessed at.
  const then = pair(w.takeProfit, w.stopLoss);
  if (w.takeProfit! <= w.at || w.stopLoss! >= w.at) nonsense("it would be sold again as it is bought");
  return { type: "otoco", ...buys, prices: { ...first, ...then } };
}

/** What one of it costs by their own list, a share of it where it is a stock (stocks/stockPrices.ts).
 *  By which price an order fires isn't stated, and this is the one they publish. Null: they have none
 *  they would stand for. */
export async function pricedAt(coin: string): Promise<number | null> {
  if (!available()) throw new TriggerRefused("other", "there is no key for the trigger desk");
  let said: unknown;
  try {
    const url = `https://api.jup.ag/price/v3?ids=${encodeURIComponent(coin)}`;
    const res = await fetch(url, { headers: jupiterKey(), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(ANSWER_MS) });
    said = res.ok ? await res.json() : null;
  } catch {
    said = null; // a line that broke, the time was up, or a page instead of an answer
  }
  if (!isRecord(said)) throw new TriggerRefused("busy", "nobody said what it costs");
  const it = said[coin];
  return isRecord(it) ? dollars(it.usdPrice) : null;
}

/* ───────────── the deposit ───────────── */

export interface Deposit {
  /** base64, not signed yet: the very bytes that were checked. */
  transaction: string;
  /** The last block it can be in. */
  till: number;
  /** Their number for it. */
  request: string;
  vault: string;
  /** What goes in, and how much of it, in its smallest units. */
  token: string;
  raw: bigint;
}

/** The vault they keep for this wallet, made now where there is none. */
async function vaultOf(s: Session, wallet: string): Promise<string> {
  let a = await ask("GET", "/vault", { s });
  if (a.status === 404) {
    a = await ask("GET", "/vault/register", { s });
    if (a.status === 409) a = await ask("GET", "/vault", { s }); // somebody else was quicker
  }
  if (!good(a)) throw no("GET /vault", a);
  const { userPubkey, vaultPubkey } = a.said;
  if (userPubkey !== wallet) throw new TriggerRefused("session", "this session is another wallet's");
  if (!isKey(vaultPubkey) || vaultPubkey === wallet) throw new TriggerRefused("other", "they name no vault");
  return vaultPubkey;
}

/** The transaction that puts an order's money into the vault: written by them, and
 *  checked. */
export async function deposit(connection: Connection, s: Session, wallet: string, w: Waits): Promise<Deposit> {
  const t = termsOf(w);
  try {
    const [from, to] = await readMints(connection, [t.from, t.to]);
    // With a fee on every transfer less would arrive than was ordered, each time it moves.
    if (!from || !to || from.transferFee || to.transferFee) throw new TriggerRefused("coin", "not a coin that can wait in a vault");
    // Whoever values it, at the order's price or at today's: it isn't worth enough. They
    // may say so only once the money is in.
    if (t.atMost !== null && (Number(t.raw) / 10 ** from.decimals) * t.atMost < LEAST_USD) {
      throw new TriggerRefused("small", `less than ${LEAST_USD} dollars`);
    }

    const vault = await vaultOf(s, wallet);
    const a = await ask("POST", "/deposit/craft", {
      s,
      body: { inputMint: t.from, outputMint: t.to, userAddress: wallet, amount: t.raw.toString(), orderType: "price", orderSubType: t.type },
    });
    if (!good(a)) throw no("POST /deposit/craft", a);
    const { transaction, requestId, receiverAddress, mint, amount } = a.said;
    if (!isId(requestId)) throw new TriggerRefused("other", "they gave the deposit no number");

    // First what they say of it, then what it is.
    const [own, theirs] = [wallet, vault].map((owner) => accountFor(from, new PublicKey(owner)).toBase58());
    if (mint !== t.from || units(amount) !== t.raw) unsafe("is said to be for another amount, or another coin");
    if (receiverAddress !== vault && receiverAddress !== theirs) unsafe("is said to go somewhere else than the vault");

    const tx = readBytes(transaction, wallet);
    const { steps, tables } = await takeApart(connection, tx, [from, to]);
    const moves = steps.filter((x) => x.does === "move");
    const [pays] = moves;
    if (moves.length !== 1 || pays.from !== own || pays.by !== wallet || pays.to !== theirs || pays.raw !== t.raw) {
      unsafe("is not one payment of the order's amount into the vault");
    }
    // An account for what goes in and for what comes out, the vault's or the wallet's own.
    if (steps.some((x) => x.does === "close" || (x.does === "open" && x.owner !== vault && x.owner !== wallet))) {
      unsafe("opens or closes an account it has no business with");
    }
    await assertSpendBounded(
      connection,
      tx,
      {
        owner: wallet,
        sell: { token: t.from, raw: t.raw },
        buy: { token: t.from, raw: t.raw, recipient: vault },
        paidBy: paidBy(tx, steps, wallet),
      },
      tables
    );
    return { transaction: base64Of(tx), till: await lastBlock(connection), request: requestId, vault, token: t.from, raw: t.raw };
  } catch (e) {
    throw refusedFor(e);
  }
}

/* ───────────── the order ───────────── */

export type Placed =
  /** The order is made. That its money is there is for the chain to say. */
  | { id: string; signature: string }
  /** They read it and said no. They hold the signed deposit all the same, and can land it
   *  until `till`: it is over once the chain says so. */
  | { refused: Refusal }
  /** No answer, or none that settles it. The table at the top says what to ask. */
  | "unsure";

/**
 * Hand in the signed deposit, and make the order that goes with it.
 *
 * What is thrown was read by nobody: after "session" and "busy" the same bytes are handed
 * in again. `until`: when the order runs out, in milliseconds.
 */
export async function place(s: Session, wallet: string, w: Waits, d: Omit<Deposit, "till" | "vault">, signed: string, until: number): Promise<Placed> {
  const t = termsOf(w);
  if (d.token !== t.from || d.raw !== t.raw) throw new TriggerRefused("other", "the deposit is another order's");
  if (!Number.isSafeInteger(until) || until <= Date.now()) throw new TriggerRefused("other", "it would be over before it began");
  let tx: VersionedTransaction;
  try {
    tx = readBytes(signed, wallet);
    // Only what was checked leaves this house.
    const checked = readBytes(d.transaction, wallet);
    if (!Buffer.from(tx.message.serialize()).equals(Buffer.from(checked.message.serialize()))) unsafe("is not the one that was checked");
    if (!signedBy(tx, wallet)) unsafe("is not signed by this wallet");
  } catch (e) {
    throw refusedFor(e);
  }

  const a = await ask("POST", "/orders/price", {
    s,
    lands: true,
    body: {
      orderType: t.type,
      depositRequestId: d.request,
      depositSignedTx: base64Of(tx),
      userPubkey: wallet,
      inputMint: t.from,
      inputAmount: t.raw.toString(),
      outputMint: t.to,
      triggerMint: t.coin,
      expiresAt: until,
      ...t.prices,
    },
  });
  if (good(a)) {
    const signature = idOf(tx, a.said.txSignature);
    return isId(a.said.id) && signature ? { id: a.said.id, signature } : "unsure";
  }
  return turnedAway("POST /orders/price", a);
}

/** A call that lands something, and did not say that it has. */
function turnedAway(what: string, a: Answer): { refused: Refusal } | "unsure" {
  const refused = no(what, a);
  if (a.status === 401 || a.status === 429) throw refused; // at the door: nobody has read it
  return a.status >= 400 && a.status < 500 && a.status !== 408 ? { refused: refused.code } : "unsure";
}

/* ───────────── what became of one ───────────── */

export interface Open {
  id: string;
  /**
   *   "waits"      for its price;
   *   "filling"    now;
   *   "filled"     `got` is in the wallet, or on its way there;
   *   "back"       stopped or run out. Empty, `back` says that the rest is on its way;
   *   "toCollect"  over, and the rest waits for the wallet's signature (`takeBack`);
   *   "over"       it failed, and there is nothing in the vault for it.
   */
  state: "waits" | "filling" | "filled" | "back" | "toCollect" | "over";
  coin: string;
  side: "buy" | "sell";
  /** What went in, and how much of that was not traded, in its smallest units: dollars of
   *  a purchase, the coin of a sale. */
  raw: bigint;
  left: bigint;
  at: number | null;
  when: "above" | "below" | null;
  takeProfit: number | null;
  stopLoss: number | null;
  /** When it runs out, in milliseconds. */
  until: number | null;
  /** What its fills have brought so far, for the wallet, and the last of them. Null:
   *  nothing yet, or they don't say. */
  got: { token: string; raw: bigint; signature: string | null } | null;
  /** Of a purchase that is to be sold again: how much of the coin it bought, which stays in the
   *  vault until then. Null: nothing yet, or they don't say. */
  bought: bigint | null;
  /** What was paid back. Empty: nothing, or not yet. */
  back: Array<{ token: string; raw: bigint; signature: string | null }>;
  /** When the last of it was traded, in milliseconds. Null: nothing yet, or they don't say. */
  last: number | null;
  /** What lies in the vault for it now. After a purchase that is to be sold again, that is
   *  the coin. Null: they don't say. */
  holds: Array<{ token: string; raw: bigint }> | null;
  /** The deposit's id on chain. */
  deposit: string | null;
}

const STATES: Record<string, Open["state"]> = {
  pending: "waits",
  open: "waits",
  executing: "filling",
  filled: "filled",
  pending_withdraw: "toCollect",
  cancelled: "back",
  expired: "back",
  failed: "over",
};

const sum = (list: Array<bigint | null>): bigint => list.reduce<bigint>((n, x) => n + (x ?? 0n), 0n);
/** All of it, but for what rounding takes, or they for bringing it. */
const nearly = (n: bigint, all: bigint): boolean => n * 100n >= all * 99n;
/** One that ran out is paid back by itself. What isn't by then, somebody has to fetch. */
const PAID_BACK_MS = 60 * 60_000;

/** One of their orders in our words. Null: it is none we could have made, or they leave
 *  out what it takes to tell it. */
function readOrder(o: unknown): Open | null {
  if (!isRecord(o)) return null;
  const { id, inputMint: from, outputMint: to } = o;
  const stands = STATES[String(o.orderState)];
  const side = from === USDC_MINT ? "buy" : to === USDC_MINT ? "sell" : null;
  if (!isId(id) || !isKey(from) || !isKey(to) || !side || from === to || !stands) return null;
  const coin = side === "buy" ? to : from;
  /** What it buys stays in the vault, and is sold again out of it. */
  const turns = o.orderType === "otoco";

  // ── WHAT HAS HAPPENED ──
  const events = (Array.isArray(o.events) ? o.events : []).filter(isRecord).map((e) => ({
    type: e.type,
    state: e.state,
    time: moment(e.timestamp) ?? 0,
    id: typeof e.txSignature === "string" ? e.txSignature : null,
    gives: e.mint,
    raw: units(e.amount),
    takes: e.outputMint,
    brings: units(e.outputAmount),
  }));
  const landed = (type: string) => events.filter((e) => e.type === type && e.state === "success").sort((x, y) => x.time - y.time);
  const [paidIn, fills] = [landed("deposit"), landed("fill")];
  const returns = landed("withdrawal").map((e) => ({ ...e, gives: isKey(e.gives) ? e.gives : from }));
  const traded = (mint: string) => sum(fills.filter((e) => e.gives === mint).map((e) => e.raw));
  const brought = (mint: string) => sum(fills.filter((e) => e.takes === mint).map((e) => e.brings));
  const returned = (mint: string) => sum(returns.filter((e) => e.gives === mint).map((e) => e.raw));

  // ── HOW MUCH OF IT WAS TRADED ──
  const raw = units(o.initialInputAmount) ?? paidIn[0]?.raw;
  // In what they count isn't stated. A purchase below the least there is was told in whole
  // dollars, and would be read as millionths of one.
  if (!raw || (side === "buy" && raw < LEAST_RAW)) return null;
  const used = traded(from) || units(o.inputUsed);
  const percent = typeof o.fillPercent === "number" && o.fillPercent > 0 ? Math.min(o.fillPercent, 100) : 0;
  const counted = stands === "filled" ? 0n : used !== null ? raw - used : (raw * BigInt(Math.floor((100 - percent) * 10_000))) / 1_000_000n;
  const told = units(o.remainingInputAmount);
  // What was paid back was not traded, whatever is left of it by now. And where there is
  // something to collect, "nothing left" isn't believed without the sum.
  const gone = returned(from);
  const rest = used !== null ? raw - used : (told ?? gone);
  const left = gone > 0n ? (rest > gone ? rest : gone) : told === null || (told === 0n && stands === "toCollect") ? counted : told;
  if (left < 0n || left > raw) return null;

  // Its last leg pays the wallet.
  const pays = turns ? USDC_MINT : to;
  const came = brought(pays) || (!turns && left < raw ? (units(o.outputAmount) ?? 0n) : 0n);

  // ── WHERE THE REST IS ──
  const bought = brought(coin);
  /** What of `all` still lies there. Of `of` in all a ten-thousandth is nothing: rounding leaves
   *  that much behind. */
  const lying = (token: string, all: bigint, of: bigint): bigint => {
    const back = returned(token);
    const isBack = returns.some((e) => e.gives === token && (e.raw === null || nearly(back, all)));
    return isBack || (all - back) * 10_000n <= of ? 0n : all - back;
  };
  const inVault = [
    { token: from, raw: lying(from, left, raw) },
    ...(turns ? [{ token: coin, raw: lying(coin, bought - traded(coin), bought) }] : []),
  ].filter((x) => x.raw > 0n);
  // Dollars were traded for a coin, and nobody says for how much of it.
  const untold = turns && stands !== "filled" && left < raw && bought === 0n && !returns.some((e) => e.gives === coin);
  const now = Date.now();
  const isComing = events.some((e) => e.type === "withdrawal" && e.state !== "failed" && e.state !== "success" && now - e.time < PAID_BACK_MS);
  const neverCame = paidIn.length === 0 && events.some((e) => e.type === "deposit");

  let state = stands;
  // One that ran out is paid back by itself, and soon. Of one that was stopped or broke off, what
  // was paid in and never back lies there until somebody signs for it.
  const until = moment(o.expiresAt);
  const broken = o.orderState === "cancelled" || o.orderState === "failed" || (o.orderState === "expired" && until !== null && now - until > PAID_BACK_MS);
  if (broken && paidIn.length > 0 && !isComing && (untold || inVault.length > 0)) state = "toCollect";
  const empty = neverCame || state === "over";

  return {
    id,
    state,
    coin,
    side,
    raw,
    left,
    at: dollars(o.triggerPriceUsd),
    when: o.triggerCondition === "above" || o.triggerCondition === "below" ? o.triggerCondition : null,
    takeProfit: dollars(o.tpPriceUsd),
    stopLoss: dollars(o.slPriceUsd),
    until,
    got: came > 0n ? { token: pays, raw: came, signature: fills.filter((e) => e.takes === pays).at(-1)?.id ?? null } : null,
    bought: turns && bought > 0n ? bought : null,
    last: fills.at(-1)?.time || null,
    back: returns.map((e) => ({ token: e.gives, raw: e.raw ?? left, signature: e.id })),
    holds: empty ? [] : untold ? null : inVault,
    deposit: (paidIn[0] ?? events.find((e) => e.type === "deposit"))?.id ?? null,
  };
}

/** The most they give in one answer. */
const PAGE = 100;
/** So many answers are read through for one order. */
const PAGES = 5;

/** A page of this wallet's orders, the newest first. */
async function history(s: Session, state: "active" | "past", offset: number): Promise<{ list: unknown[]; total: number }> {
  const a = await ask("GET", `/orders/history?state=${state}&limit=${PAGE}&offset=${offset}&sort=created_at&dir=desc`, { s });
  if (!good(a) || !Array.isArray(a.said.orders)) throw no("GET /orders/history", a);
  const { orders: list, pagination } = a.said;
  return { list, total: isRecord(pagination) ? Number(pagination.total) || 0 : 0 };
}

/** The newest hundred of them. One that can't be read is left out here and noted; asked
 *  for by itself (`orderBy`) it is said to be there. */
export async function orders(s: Session, state: "active" | "past"): Promise<Open[]> {
  const { list } = await history(s, state, 0);
  const read = list.map(readOrder).filter((x) => x !== null);
  if (read.length < list.length) console.warn(`[trigger] ${list.length - read.length} of ${list.length} orders could not be read`);
  return read;
}

/**
 * One order, by its own id or by its deposit's on chain. Null: they know of none, which
 * right after it was handed in can change yet.
 */
export async function orderBy(s: Session, signatureOrId: string): Promise<Open | null> {
  if (!isId(signatureOrId)) throw new TriggerRefused("other", "no such order");
  const isIt = (o: unknown) =>
    isRecord(o) &&
    (o.id === signatureOrId ||
      (Array.isArray(o.events) && o.events.some((e) => isRecord(e) && e.type === "deposit" && e.txSignature === signatureOrId)));
  // In this order: one that is filled in between goes from the first list to the second.
  for (const state of ["active", "past"] as const) {
    let seen = 0;
    for (let page = 1; ; page++) {
      const { list, total } = await history(s, state, seen);
      const it = list.find(isIt);
      if (it) {
        const open = readOrder(it);
        if (!open) throw new TriggerRefused("other", "the order is there, and can't be read");
        return open;
      }
      seen += list.length;
      if (list.length === 0 || (list.length < PAGE && seen >= total)) break;
      // Not found among some of them is not the same as not there.
      if (page === PAGES) throw new TriggerRefused("other", "there are more orders than are looked through");
      await pause(AGAIN_MS);
    }
  }
  return null;
}

/* ───────────── taking it back ───────────── */

export interface Withdrawal {
  /** base64, not signed yet: the very bytes that were checked. */
  transaction: string;
  /** The last block it can be in. */
  till: number;
  /** Their number for it. */
  request: string;
  /** What arrives in the wallet, and how much of it at least. */
  token: string;
  least: bigint;
  /** And the other half, of a purchase that was made in part and was to be sold again. */
  also: { token: string; raw: bigint } | null;
  /** That other half doesn't come with this one: it is fetched by the next. */
  more: boolean;
}

const isOver = (o: Open): boolean => o.state === "filled" || o.state === "back" || o.state === "over";

/** Stop it. Once they have said yes it does not fire any more, whether it is signed for or
 *  not. */
async function stop(s: Session, id: string): Promise<Said> {
  const what = "POST /orders/price/cancel";
  for (let more = MORE_TRIES; ; more--) {
    const a = await ask("POST", `/orders/price/cancel/${encodeURIComponent(id)}`, { s });
    if (good(a)) return a.said;
    if (![400, 404, 409].includes(a.status)) throw no(what, a);
    // Not ready to be stopped: still on its way in, or being filled. Or it is over.
    if (a.status !== 404 && more > 0) {
      await pause(AGAIN_MS);
      continue;
    }
    const { message } = no(what, a);
    const is = await orderBy(s, id);
    throw new TriggerRefused((is ? isOver(is) : a.status === 404) ? "gone" : "busy", message);
  }
}

/**
 * Stop an order, and get the transaction that brings back what is left of it: written by
 * them, and checked. Asked again it is the same order's next one.
 *
 * It is held against what their own list says is left, read after the order was stopped.
 * What is refused after that says so (`stopped`).
 */
export async function takeBack(connection: Connection, s: Session, wallet: string, id: string): Promise<Withdrawal> {
  if (!isId(id)) throw new TriggerRefused("other", "no such order");
  let isStopped = false;
  try {
    const { transaction, requestId } = await stop(s, id);
    isStopped = true;
    if (!isId(requestId)) throw new TriggerRefused("other", "they gave the withdrawal no number");
    const order = await orderBy(s, id);
    if (!order?.holds) throw new TriggerRefused("busy", "nobody says what is left of the order");
    if (order.holds.length === 0) throw new TriggerRefused(isOver(order) ? "gone" : "busy", "nothing of the order is in the vault");

    const coins = (await readMints(connection, [order.coin, USDC_MINT])).filter((c) => c !== null);
    const own = new Map(coins.map((c) => [c.mint.toBase58(), accountFor(c, new PublicKey(wallet)).toBase58()]));
    const tx = readBytes(transaction, wallet);
    const { steps, tables } = await takeApart(connection, tx, coins);
    for (const x of steps) {
      const fine = x.does === "open" ? x.owner === wallet : x.by !== wallet && (x.does === "close" || [...own.values()].includes(x.to));
      if (!fine) unsafe("does more than bring the wallet its own");
    }
    // It can do nothing but bring money. With much less than is left it is not signed all the same:
    // they would take the order for paid back. Two coins may come one after the other.
    const brings = order.holds.flatMap(({ token, raw }) => {
      const n = steps.reduce((all, x) => (x.does === "move" && x.to === own.get(token) ? all + x.raw : all), 0n);
      if (n > 0n && !nearly(n, raw)) unsafe("brings less than is left of the order");
      return n > 0n ? [{ token, raw: n < raw ? n : raw }] : [];
    });
    const [main, also = null] = brings;
    if (!main) return unsafe("brings nothing of the order");
    for (const { token, raw } of brings) {
      await assertSpendBounded(
        connection,
        tx,
        { owner: wallet, sell: { token, raw: 0n }, buy: { token, raw, recipient: wallet }, paidBy: paidBy(tx, steps, wallet) },
        tables
      );
    }
    return { transaction: base64Of(tx), till: await lastBlock(connection), request: requestId, token: main.token, least: main.raw, also, more: brings.length < order.holds.length };
  } catch (e) {
    const refused = refusedFor(e);
    if (isStopped) refused.stopped = true;
    throw refused;
  }
}

/**
 * Hand in the signed withdrawal, which they sign too and land. As with `place`: an id is
 * not yet an arrival, a no is not the end before the chain says so, and what is thrown
 * was read by nobody. Once it is on chain the money is back, whatever their list says.
 * One that never lands is taken back again, with a new transaction.
 */
export async function tookBack(s: Session, id: string, request: string, signed: string): Promise<{ signature: string } | { refused: Refusal } | "unsure"> {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
  } catch (e) {
    throw new TriggerRefused("other", "the signed withdrawal could not be read", { cause: e });
  }
  const a = await ask("POST", `/orders/price/confirm-cancel/${encodeURIComponent(id)}`, {
    s,
    lands: true,
    body: { signedTransaction: base64Of(tx), cancelRequestId: request },
  });
  if (!good(a)) return turnedAway("POST /orders/price/confirm-cancel", a);
  const signature = idOf(tx, a.said.txSignature);
  return signature ? { signature } : "unsure";
}
