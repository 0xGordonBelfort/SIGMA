// Used by checks only, never by the app.
//
// A small Solana held in memory: accounts written the way the token programs
// write them, a node that answers from them, and enough of the programs a swap
// touches to run a finished transaction and say what it leaves behind. Nothing
// here is taken from the code it is used to check.
//
// A run that fails says so in the network's own words, copied from real runs
// (2026-12-29): the reason in one line, then every program that gave up with the
// same bare number, from the inside out. A friendlier sentence here would hide a
// check that only understands the friendly one.

import { createHash } from "node:crypto";
import {
  type AddressLookupTableAccount,
  PublicKey,
  SystemProgram,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  MintLayout,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import bs58 from "bs58";

export type Account = { owner: PublicKey; lamports: bigint; data: Buffer };
export type World = Map<string, Account>;

/** What the network makes an account of so many bytes hold (read 2026-12-29). */
const rentOf = (bytes: number): bigint => BigInt(128 + bytes) * 2_575n;
/** For a coin's account, and what a wallet has to keep. */
export const RENT = rentOf(165);
export const KEEP = rentOf(0);

const WSOL = "So11111111111111111111111111111111111111112";
const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const BUDGET = "ComputeBudget111111111111111111111111111111";
const RELAY = "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2";
const SYSTEM = SystemProgram.programId.toBase58();
const ATA = ASSOCIATED_TOKEN_PROGRAM_ID.toBase58();
const TOKEN = TOKEN_PROGRAM_ID.toBase58();

export const world = (list: Array<[PublicKey, Account]>): World =>
  new Map(list.map(([k, a]) => [k.toBase58(), a]));

export function mintAccount(program: PublicKey, decimals: number): Account {
  const data = Buffer.alloc(82);
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: PublicKey.default,
      supply: 1_000_000_000_000n,
      decimals,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    data
  );
  return { owner: program, lamports: 1_461_600n, data };
}

export function tokenAccount(
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
  o: { program?: PublicKey; delegate?: PublicKey; closer?: PublicKey; lamports?: bigint } = {}
): Account {
  const data = Buffer.alloc(165);
  mint.toBuffer().copy(data, 0);
  owner.toBuffer().copy(data, 32);
  data.writeBigUInt64LE(amount, 64);
  if (o.delegate) {
    data.writeUInt32LE(1, 72);
    o.delegate.toBuffer().copy(data, 76);
    data.writeBigUInt64LE(amount, 121);
  }
  data[108] = 1;
  if (o.closer) {
    data.writeUInt32LE(1, 129);
    o.closer.toBuffer().copy(data, 133);
  }
  return { owner: o.program ?? TOKEN_PROGRAM_ID, lamports: o.lamports ?? RENT, data };
}

export const walletAccount = (lamports: bigint, owner = SystemProgram.programId): Account => ({
  owner,
  lamports,
  data: Buffer.alloc(0),
});

/** An address lookup table as it lies on chain. */
export function tableAccount(addresses: PublicKey[]): Account {
  const head = Buffer.alloc(56);
  head.writeUInt32LE(1, 0);
  head.writeBigUInt64LE(2n ** 64n - 1n, 4);
  return {
    owner: new PublicKey("AddressLookupTab1e1111111111111111111111111"),
    lamports: RENT,
    data: Buffer.concat([head, ...addresses.map((a) => a.toBuffer())]),
  };
}

export const amountOf = (a: Account | undefined): bigint =>
  a && a.data.length >= 72 ? a.data.readBigUInt64LE(64) : 0n;

/** What the network takes for these bytes: so much a signature, and what they
 *  offer for being taken early, on all the units they ask for. */
function feeOf({ message }: VersionedTransaction): bigint {
  let limit = 200_000n;
  let price = 0n;
  for (const ix of message.compiledInstructions) {
    if (message.staticAccountKeys[ix.programIdIndex].toBase58() !== BUDGET) continue;
    const d = Buffer.from(ix.data);
    if (d[0] === 2) limit = BigInt(d.readUInt32LE(1));
    if (d[0] === 3) price = d.readBigUInt64LE(1);
  }
  return 5_000n * BigInt(message.header.numRequiredSignatures) + (price * limit + 999_999n) / 1_000_000n;
}

export type RunResult = { err: unknown; logs: string[]; units: number; after: World };

/** What a swap brings when it is not what it quoted. Two numbers: what its own
 *  program counts against its minimum, and what of that is there afterwards. */
export type Delivers = (quoted: bigint) => bigint | readonly [counted: bigint, there: bigint];

/**
 * Run a transaction. A route pays the account its STEP names, as the real program
 * does, whatever its own list of fixed accounts says.
 */
export function run(
  before: World,
  tx: VersionedTransaction,
  tables: AddressLookupTableAccount[],
  delivers?: Delivers
): RunResult {
  const w: World = new Map([...before].map(([k, a]) => [k, { ...a, data: Buffer.from(a.data) }]));
  const failed = (err: unknown, logs: string[] = []): RunResult => ({ err, logs, units: 1, after: before });
  /** A program's error, on its way out through everybody who called it. */
  const gaveUp = (n: number, code: number, reason: string | null, ...programs: string[]): RunResult =>
    failed({ InstructionError: [n, { Custom: code }] }, [
      ...(reason ? [reason] : []),
      ...programs.map((p) => `Program ${p} failed: custom program error: 0x${code.toString(16)}`),
    ]);
  const all = tx.message.getAccountKeys({ addressLookupTableAccounts: tables });
  const key = (i: number) => all.get(i)!.toBase58();
  /** Whoever is named is there, if only with nothing. */
  const there = (k: string): Account => {
    const a = w.get(k) ?? walletAccount(0n);
    w.set(k, a);
    return a;
  };

  // The network's fee is taken from the first to sign, before anything runs.
  const fee = feeOf(tx);
  const payer = w.get(key(0));
  if (!payer) return failed("AccountNotFound");
  if (payer.lamports < fee) return failed("InsufficientFundsForFee");
  payer.lamports -= fee;

  const move = (mint: string, from: string, to: string, n: bigint): boolean => {
    const a = w.get(from);
    const b = w.get(to);
    if (!a || !b || amountOf(a) < n) return false;
    a.data.writeBigUInt64LE(amountOf(a) - n, 64);
    b.data.writeBigUInt64LE(amountOf(b) + n, 64);
    if (mint === WSOL) {
      a.lamports -= n;
      b.lamports += n;
    }
    return true;
  };

  for (const [n, ix] of tx.message.compiledInstructions.entries()) {
    const program = key(ix.programIdIndex);
    const at = (i: number) => key(ix.accountKeyIndexes[i]);
    const d = Buffer.from(ix.data);
    if (program === BUDGET) {
      continue;
    } else if (program === ATA) {
      if (w.get(at(1))?.data.length) continue;
      const a = there(at(0));
      if (a.lamports < RENT) return gaveUp(n, 1, `Transfer: insufficient lamports ${a.lamports}, need ${RENT}`, SYSTEM, ATA);
      a.lamports -= RENT;
      w.set(at(1), tokenAccount(new PublicKey(at(3)), new PublicKey(at(2)), 0n, { program: new PublicKey(at(5)) }));
    } else if (program === SYSTEM) {
      const lamports = d.readBigUInt64LE(4);
      const a = there(at(0));
      if (a.lamports < lamports) return gaveUp(n, 1, `Transfer: insufficient lamports ${a.lamports}, need ${lamports}`, SYSTEM);
      a.lamports -= lamports;
      there(at(1)).lamports += lamports;
    } else if (program === TOKEN || program === TOKEN_2022_PROGRAM_ID.toBase58()) {
      const a = w.get(at(0));
      if (!a) return failed({ InstructionError: [n, "InvalidAccountData"] });
      if (d[0] === 17) a.data.writeBigUInt64LE(a.lamports - RENT, 64);
      else if (d[0] === 9) {
        there(at(1)).lamports += a.lamports;
        w.delete(at(0));
      } else if (d[0] === 3) {
        if (!move("", at(0), at(1), d.readBigUInt64LE(1))) return gaveUp(n, 1, "Program log: Error: insufficient funds", program);
      } else if (d[0] === 12) {
        // TransferChecked: from, the coin, to, whose it is; so much of it, and its decimals.
        const to = w.get(at(2));
        const mintOf = (x: Account) => new PublicKey(x.data.subarray(0, 32)).toBase58();
        if (!to?.data.length) return failed({ InstructionError: [n, "InvalidAccountData"] });
        if (to.data[108] === 2 || a.data[108] === 2) return gaveUp(n, 17, "Program log: Error: Account is frozen", program);
        if (mintOf(a) !== at(1) || mintOf(to) !== at(1)) return gaveUp(n, 3, "Program log: Error: Account not associated with this Mint", program);
        if (w.get(at(1))!.data[44] !== d[9]) return gaveUp(n, 18, "Program log: Error: the provided decimals value different from the Mint decimals", program);
        if (new PublicKey(a.data.subarray(32, 64)).toBase58() !== at(3)) return gaveUp(n, 4, "Program log: Error: owner does not match", program);
        if (!move(at(1), at(0), at(2), d.readBigUInt64LE(1))) return gaveUp(n, 1, "Program log: Error: insufficient funds", program);
      } else if (d[0] === 4) {
        a.data.writeUInt32LE(1, 72);
        new PublicKey(at(1)).toBuffer().copy(a.data, 76);
        a.data.writeBigUInt64LE(d.readBigUInt64LE(1), 121);
      }
    } else if (program === RELAY) {
      // deposit_token: so much@8, for the order@16. Who pays stands second, their account
      // sixth and Relay's behind it.
      if (!move(at(4), at(5), at(6), d.readBigUInt64LE(8))) return gaveUp(n, 1, "Program log: Error: insufficient funds", TOKEN, RELAY);
    } else if (program === JUPITER) {
      // route_v2: in@8, quoted@16, slippage@24, platform fee@26. Ten accounts,
      // whom that fee goes to if there is one, then the step's: the venue, whom it
      // takes from, whom it pays, its two pools. What is quoted is after the fee.
      const takes = BigInt(d.readUInt16LE(26));
      const step = takes > 0n ? 11 : 10;
      const spends = d.readBigUInt64LE(8);
      const quoted = d.readBigUInt64LE(16);
      const floor = (quoted * BigInt(10_000 - d.readUInt16LE(24)) + 9_999n) / 10_000n;
      const brings = delivers ? delivers(quoted) : quoted;
      const [counted, there] = typeof brings === "bigint" ? [brings, brings] : brings;
      if (counted < floor) return gaveUp(n, 6001, null, JUPITER); // it says no more than its number
      if (
        !move(at(3), at(step + 1), at(step + 3), spends) ||
        !move(at(4), at(step + 4), at(step + 2), there) ||
        (takes > 0n && !move(at(4), at(step + 4), at(10), (counted * takes) / (10_000n - takes)))
      ) {
        return gaveUp(n, 1, "Program log: Error: insufficient funds", TOKEN, JUPITER);
      }
    }
  }

  // An account holds what the network makes it keep, or nothing, and then it is
  // gone. One that had less already may stay as it is.
  for (let i = 0; i < all.length; i++) {
    const a = w.get(key(i));
    if (a?.lamports === 0n) w.delete(key(i));
    else if (a && a.lamports < rentOf(a.data.length) && a.lamports !== before.get(key(i))?.lamports) {
      return failed({ InsufficientFundsForRent: { account_index: i } });
    }
  }
  return { err: null, logs: [], units: 90_000 + 10_000 * tx.message.compiledInstructions.length, after: w };
}

const asJson = (a: Account | undefined) =>
  a
    ? {
        owner: a.owner.toBase58(),
        lamports: Number(a.lamports),
        data: [a.data.toString("base64"), "base64"],
        executable: false,
        rentEpoch: 0,
        space: a.data.length,
      }
    : null;

export type Chain = {
  world: World;
  blockhash: string;
  height: number;
  delivers?: Delivers;
  /** What a run comes to, whatever the bytes say: a coin that is frozen, a venue
   *  that is paused. */
  fails?: { err: unknown; logs: string[] } | null;
  /** The next so many runs reach a node that is a moment behind, and this is
   *  what it still takes the world to be. */
  behind?: { runs: number; world: World } | null;
  /** What it has taken so far, oldest first. */
  landed?: Landed[];
  /** The blockhashes it has given out: others it does not take. Absent: it takes any. */
  given?: Set<string>;
  /** This node keeps no records: it knows of the last 300 blocks, and nothing of any before. */
  forgets?: boolean;
  /** How many of a token one of it is shown as: a stock's shares. 1 for the rest. */
  shownAs?: Record<string, number>;
};

export type Landed = {
  signature: string;
  tx: VersionedTransaction;
  before: World;
  after: World;
  err: unknown;
  height: number;
  /** Past being taken back. */
  final: boolean;
};

/** The lookup tables a transaction names, as they lie in this world. */
const tablesOf = (w: World, tx: VersionedTransaction): AddressLookupTableAccount[] =>
  tx.message.addressTableLookups.map((l) => {
    const data = w.get(l.accountKey.toBase58())!.data.subarray(56);
    const addresses = Array.from({ length: data.length / 32 }, (_, i) => new PublicKey(data.subarray(i * 32, i * 32 + 32)));
    return { key: l.accountKey, state: { addresses } } as unknown as AddressLookupTableAccount;
  });

const keysOf = (w: World, tx: VersionedTransaction): string[] => {
  const all = tx.message.getAccountKeys({ addressLookupTableAccounts: tablesOf(w, tx) });
  return Array.from({ length: all.length }, (_, i) => all.get(i)!.toBase58());
};

/** The network takes a signed transaction into its next block, which has a hash
 *  of its own. */
export function land(state: Chain, tx: VersionedTransaction): Landed {
  const done = run(state.world, tx, tablesOf(state.world, tx), state.delivers);
  const { err } = state.fails ?? done;
  const landed: Landed = {
    signature: bs58.encode(tx.signatures[0]),
    tx,
    before: state.world,
    after: err ? state.world : done.after,
    err,
    height: ++state.height,
    final: false,
  };
  (state.landed ??= []).push(landed);
  state.world = landed.after;
  state.blockhash = bs58.encode(createHash("sha256").update(state.blockhash).digest());
  return landed;
}

const EMPTY_SLOTS = 40; // a slot without a block counts too
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

/** What else there is in every block: nobody here sent it, and the node knows it. */
const others = (slot: number) => ["a", "b", "c"].map((which) => `other${slot}${which}`);
const OTHER = /^other(\d+)[abc]$/;

/** A landed transaction, the way a node tells it. */
function told({ signature, tx, before, after, err, height }: Landed) {
  const keys = keysOf(before, tx);
  const loaded = tx.message.getAccountKeys({ addressLookupTableAccounts: tablesOf(before, tx) }).accountKeysFromLookups;
  const text = (list: PublicKey[] = []) => list.map((k) => k.toBase58());
  const lamports = (w: World) => keys.map((k) => Number(w.get(k)?.lamports ?? 0n));
  const tokens = (w: World) =>
    keys.flatMap((k, accountIndex) => {
      const a = w.get(k);
      if (!a || a.data.length !== 165) return [];
      const mint = new PublicKey(a.data.subarray(0, 32)).toBase58();
      return [{ accountIndex, mint, owner: new PublicKey(a.data.subarray(32, 64)).toBase58(), uiTokenAmount: amountSaid(w, mint, amountOf(a)) }];
    });
  const m = tx.message;
  return {
    slot: height + EMPTY_SLOTS,
    blockTime: Math.floor(Date.now() / 1000),
    version: 0,
    meta: {
      err,
      fee: Number(feeOf(tx)),
      innerInstructions: [],
      logMessages: [],
      preBalances: lamports(before),
      postBalances: lamports(after),
      preTokenBalances: tokens(before),
      postTokenBalances: tokens(after),
      loadedAddresses: { writable: text(loaded?.writable), readonly: text(loaded?.readonly) },
      computeUnitsConsumed: 1,
    },
    transaction: {
      signatures: [signature],
      message: {
        header: m.header,
        accountKeys: text(m.staticAccountKeys),
        recentBlockhash: m.recentBlockhash,
        instructions: m.compiledInstructions.map((ix) => ({
          programIdIndex: ix.programIdIndex,
          accounts: [...ix.accountKeyIndexes],
          data: bs58.encode(ix.data),
        })),
        addressTableLookups: m.addressTableLookups.map((l) => ({
          accountKey: l.accountKey.toBase58(),
          writableIndexes: [...l.writableIndexes],
          readonlyIndexes: [...l.readonlyIndexes],
        })),
      },
    },
  };
}

const amountSaid = (w: World, mint: string, raw: bigint) => {
  const decimals = w.get(mint)?.data[44] ?? 0;
  const ui = Number(raw) / 10 ** decimals;
  return { amount: String(raw), decimals, uiAmount: ui, uiAmountString: String(ui) };
};

/** An account the way a node reads it out for whoever asks. */
function readOut(state: Chain, key: string, how: { encoding?: string; dataSlice?: { offset: number; length: number } } = {}) {
  const a = state.world.get(key);
  if (!a) return null;
  if (how.encoding === "jsonParsed" && [82, 165].includes(a.data.length)) {
    const type = a.data.length === 82 ? "mint" : "account";
    const mint = type === "mint" ? key : new PublicKey(a.data.subarray(0, 32)).toBase58();
    const each = state.shownAs?.[mint] ?? 1;
    const amount = amountSaid(state.world, mint, amountOf(a));
    const scaled = { extension: "scaledUiAmountConfig", state: { multiplier: String(each), newMultiplier: String(each), newMultiplierEffectiveTimestamp: 0 } };
    const info =
      type === "mint"
        ? { decimals: a.data[44], extensions: each === 1 ? [] : [scaled] }
        : { mint, owner: new PublicKey(a.data.subarray(32, 64)).toBase58(), state: a.data[108] === 2 ? "frozen" : "initialized", tokenAmount: { ...amount, uiAmount: amount.uiAmount * each } };
    return { ...asJson(a), data: { program: "spl-token", parsed: { type, info }, space: a.data.length } };
  }
  const { offset = 0, length = a.data.length } = how.dataSlice ?? {};
  return asJson({ ...a, data: a.data.subarray(offset, offset + length) });
}

/** What a node says to the few questions the app needs answered. */
export function askNode(state: Chain, method: string, params: unknown[]): unknown {
  const slot = state.height + EMPTY_SLOTS;
  const value = <T>(v: T) => ({ context: { slot, apiVersion: "4.0.0" }, value: v });
  const landed = state.landed ?? [];
  switch (method) {
    case "getGenesisHash":
      return MAINNET;
    case "getBlockHeight":
      return state.height;
    case "getEpochInfo":
      return { epoch: 900, slotIndex: 1, slotsInEpoch: 432_000, absoluteSlot: slot, blockHeight: state.height, transactionCount: 1 };
    case "sendTransaction": {
      const tx = VersionedTransaction.deserialize(Buffer.from(params[0] as string, "base64"));
      if (tx.signatures.some((s) => s.every((b) => b === 0))) throw new Error("Transaction signature verification failure");
      if (state.given && !state.given.has(tx.message.recentBlockhash)) throw new Error("Transaction simulation failed: Blockhash not found");
      const { err } = state.fails ?? run(state.world, tx, tablesOf(state.world, tx), state.delivers);
      // Told to skip that look, it passes one on that will fail, and a block takes it in.
      const skips = (params[1] as { skipPreflight?: boolean } | undefined)?.skipPreflight === true;
      if (err && !(skips && typeof err === "object")) throw new Error(`Transaction simulation failed: ${JSON.stringify(err)}`);
      const there = landed.find((l) => l.signature === bs58.encode(tx.signatures[0]));
      if (there && skips) return there.signature;
      if (there) throw new Error("Transaction simulation failed: This transaction has already been processed");
      return land(state, tx).signature;
    }
    case "getBlocks": {
      const [from, to] = params as [number, number];
      const first = Math.max(from, EMPTY_SLOTS + 1);
      return Array.from({ length: Math.max(0, Math.min(to, slot) - first + 1) }, (_, i) => first + i);
    }
    case "getBlock": {
      const [at, how] = params as [number, { transactionDetails?: string }];
      if (at > slot) throw new Error(`Block not available for slot ${at}`);
      const block = { blockhash: state.blockhash, previousBlockhash: state.blockhash, parentSlot: at - 1, blockTime: Math.floor(Date.now() / 1000), blockHeight: at - EMPTY_SLOTS };
      const ours = landed.filter((l) => l.height + EMPTY_SLOTS === at).map((l) => l.signature);
      return how?.transactionDetails === "signatures" ? { ...block, signatures: [...others(at), ...ours] } : block;
    }
    case "getSignatureStatuses": {
      // It looks further back than that only when it is told to.
      const all = (params[1] as { searchTransactionHistory?: boolean } | undefined)?.searchTransactionHistory === true && !state.forgets;
      const from = all ? 0 : slot - 300;
      return value(
        (params[0] as string[]).map((s) => {
          const other = Number(OTHER.exec(s)?.[1] ?? NaN);
          if (other <= slot && other > from) return { slot: other, confirmations: null, err: null, status: { Ok: null }, confirmationStatus: "finalized" };
          const l = landed.find((x) => x.signature === s);
          return l && l.height + EMPTY_SLOTS > from
            ? { slot: l.height + EMPTY_SLOTS, confirmations: l.final ? null : 1, err: l.err, status: l.err ? { Err: l.err } : { Ok: null }, confirmationStatus: l.final ? "finalized" : "confirmed" }
            : null;
        })
      );
    }
    case "getSignaturesForAddress": {
      const newest = [...landed].reverse().filter((l) => keysOf(l.before, l.tx).includes(params[0] as string));
      const until = newest.findIndex((l) => l.signature === (params[1] as { until?: string } | undefined)?.until);
      return newest.slice(0, until < 0 ? undefined : until).map((l) => ({
        signature: l.signature,
        slot: l.height + EMPTY_SLOTS,
        err: l.err,
        memo: null,
        blockTime: Math.floor(Date.now() / 1000),
        confirmationStatus: l.final ? "finalized" : "confirmed",
      }));
    }
    case "getTransaction": {
      const l = landed.find((x) => x.signature === params[0]);
      return l ? told(l) : null;
    }
    case "getMinimumBalanceForRentExemption":
      return Number(rentOf(params[0] as number));
    case "getBalance":
      return value(Number(state.world.get(params[0] as string)?.lamports ?? 0n));
    case "getTokenAccountBalance": {
      const a = state.world.get(params[0] as string);
      if (!a) throw new Error("Invalid param: could not find account");
      return value(amountSaid(state.world, new PublicKey(a.data.subarray(0, 32)).toBase58(), amountOf(a)));
    }
    case "getAccountInfo":
      return value(readOut(state, params[0] as string, params[1] as object));
    case "getMultipleAccounts":
      return value((params[0] as string[]).map((k) => readOut(state, k, params[1] as object)));
    case "getTokenAccountsByOwner": {
      const [owner, { programId }, how] = params as [string, { programId: string }, object];
      return value(
        [...state.world].flatMap(([pubkey, a]) =>
          a.data.length === 165 && a.owner.toBase58() === programId && new PublicKey(a.data.subarray(32, 64)).toBase58() === owner
            ? [{ pubkey, account: readOut(state, pubkey, how) }]
            : []
        )
      );
    }
    case "getLatestBlockhash":
      state.given?.add(state.blockhash);
      return value({ blockhash: state.blockhash, lastValidBlockHeight: state.height + 150 });
    case "simulateTransaction": {
      const { accounts, minContextSlot } = params[1] as { accounts?: { addresses: string[] }; minContextSlot?: number };
      let world = state.world;
      if (state.behind && state.behind.runs-- > 0) {
        if ((minContextSlot ?? 0) > slot - 1) throw new Error("Minimum context slot has not been reached");
        world = state.behind.world;
      }
      const tx = VersionedTransaction.deserialize(Buffer.from(params[0] as string, "base64"));
      const done = run(world, tx, tablesOf(world, tx), state.delivers);
      const { err, logs } = state.fails ?? done;
      // Whoever the transaction names is told of, also with nothing left (read
      // 2026-12-29). Anybody else who is not there is not.
      const named = new Set(keysOf(world, tx));
      return value({
        err,
        logs,
        unitsConsumed: done.units,
        accounts:
          accounts?.addresses.map((k) => (err ? null : asJson(done.after.get(k) ?? (named.has(k) ? walletAccount(0n) : undefined)))) ?? null,
      });
    }
    case "getFirstAvailableBlock":
      // It has thrown nothing away.
      return 0;
    default:
      throw new Error(`the made-up node does not know ${method}`);
  }
}
