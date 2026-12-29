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

export type RunResult = { err: unknown; logs: string[]; units: number; after: World };

/**
 * Run a transaction. `delivers` is what a swap brings when it is not what it
 * quoted. A route pays the account its STEP names, as the real program does,
 * whatever its own list of fixed accounts says.
 */
export function run(
  before: World,
  tx: VersionedTransaction,
  tables: AddressLookupTableAccount[],
  delivers?: (quoted: bigint) => bigint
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
  const payer = key(0);

  // The network's fee is taken before anything runs, for all that is asked for.
  let limit = 200_000n;
  let price = 0n;
  for (const ix of tx.message.compiledInstructions) {
    if (key(ix.programIdIndex) !== BUDGET) continue;
    const d = Buffer.from(ix.data);
    if (d[0] === 2) limit = BigInt(d.readUInt32LE(1));
    if (d[0] === 3) price = d.readBigUInt64LE(1);
  }
  const fee = 5_000n * BigInt(tx.message.header.numRequiredSignatures) + (price * limit + 999_999n) / 1_000_000n;
  const wallet = w.get(payer);
  if (!wallet) return failed("AccountNotFound");
  if (wallet.lamports < fee) return failed("InsufficientFundsForFee");
  wallet.lamports -= fee;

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
      if (w.has(at(1))) continue;
      const a = w.get(at(0))!;
      if (a.lamports < RENT) return gaveUp(n, 1, `Transfer: insufficient lamports ${a.lamports}, need ${RENT}`, SYSTEM, ATA);
      a.lamports -= RENT;
      w.set(at(1), tokenAccount(new PublicKey(at(3)), new PublicKey(at(2)), 0n, { program: new PublicKey(at(5)) }));
    } else if (program === SYSTEM) {
      const lamports = d.readBigUInt64LE(4);
      const a = w.get(at(0))!;
      if (a.lamports < lamports) return gaveUp(n, 1, `Transfer: insufficient lamports ${a.lamports}, need ${lamports}`, SYSTEM);
      a.lamports -= lamports;
      const b = w.get(at(1)) ?? walletAccount(0n);
      b.lamports += lamports;
      w.set(at(1), b);
    } else if (program === TOKEN || program === TOKEN_2022_PROGRAM_ID.toBase58()) {
      const a = w.get(at(0));
      if (!a) return failed({ InstructionError: [n, "InvalidAccountData"] });
      if (d[0] === 17) a.data.writeBigUInt64LE(a.lamports - RENT, 64);
      else if (d[0] === 9) {
        w.get(at(1))!.lamports += a.lamports;
        w.delete(at(0));
      } else if (d[0] === 3) {
        if (!move("", at(0), at(1), d.readBigUInt64LE(1))) return gaveUp(n, 1, "Program log: Error: insufficient funds", program);
      } else if (d[0] === 4) {
        a.data.writeUInt32LE(1, 72);
        new PublicKey(at(1)).toBuffer().copy(a.data, 76);
        a.data.writeBigUInt64LE(d.readBigUInt64LE(1), 121);
      }
    } else if (program === JUPITER) {
      // route_v2: in@8, quoted@16, slippage@24; ten accounts, then the step's:
      // the venue, whom it takes from, whom it pays, its two pools.
      const spends = d.readBigUInt64LE(8);
      const quoted = d.readBigUInt64LE(16);
      const floor = (quoted * BigInt(10_000 - d.readUInt16LE(24)) + 9_999n) / 10_000n;
      const brings = delivers ? delivers(quoted) : quoted;
      if (brings < floor) return gaveUp(n, 6001, null, JUPITER); // it says no more than its number
      if (!move(at(3), at(11), at(13), spends) || !move(at(4), at(14), at(12), brings)) {
        return gaveUp(n, 1, "Program log: Error: insufficient funds", TOKEN, JUPITER);
      }
    }
  }

  if (wallet.lamports < KEEP) return failed({ InsufficientFundsForRent: { account_index: 0 } });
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
  delivers?: (quoted: bigint) => bigint;
  /** What a run comes to, whatever the bytes say: a coin that is frozen, a venue
   *  that is paused. */
  fails?: { err: unknown; logs: string[] } | null;
  /** The next so many runs reach a node that is a moment behind, and this is
   *  what it still takes the world to be. */
  behind?: { runs: number; world: World } | null;
};

/** What a node says to the few questions a swap needs answered. */
export function askNode(state: Chain, method: string, params: unknown[]): unknown {
  const slot = state.height + 40; // slots without a block count too
  const value = <T>(v: T) => ({ context: { slot, apiVersion: "4.0.0" }, value: v });
  switch (method) {
    case "getMinimumBalanceForRentExemption":
      return Number(rentOf(params[0] as number));
    case "getBalance":
      return value(Number(state.world.get(params[0] as string)?.lamports ?? 0n));
    case "getAccountInfo":
      return value(asJson(state.world.get(params[0] as string)));
    case "getMultipleAccounts":
      return value((params[0] as string[]).map((k) => asJson(state.world.get(k))));
    case "getLatestBlockhash":
      return value({ blockhash: state.blockhash, lastValidBlockHeight: state.height + 150 });
    case "simulateTransaction": {
      const { accounts, minContextSlot } = params[1] as { accounts: { addresses: string[] }; minContextSlot?: number };
      let world = state.world;
      if (state.behind && state.behind.runs-- > 0) {
        if ((minContextSlot ?? 0) > slot - 1) throw new Error("Minimum context slot has not been reached");
        world = state.behind.world;
      }
      const tx = VersionedTransaction.deserialize(Buffer.from(params[0] as string, "base64"));
      const tables = tx.message.addressTableLookups.map((l) => {
        const data = world.get(l.accountKey.toBase58())!.data.subarray(56);
        const addresses = Array.from({ length: data.length / 32 }, (_, i) => new PublicKey(data.subarray(i * 32, i * 32 + 32)));
        return { key: l.accountKey, state: { addresses } } as unknown as AddressLookupTableAccount;
      });
      const done = run(world, tx, tables, state.delivers);
      const { err, logs } = state.fails ?? done;
      return value({
        err,
        logs,
        unitsConsumed: done.units,
        accounts: err ? null : accounts.addresses.map((k) => asJson(done.after.get(k))),
      });
    }
    default:
      throw new Error(`the made-up node does not know ${method}`);
  }
}
