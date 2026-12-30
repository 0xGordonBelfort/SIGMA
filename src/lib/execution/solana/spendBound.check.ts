// What a transaction somebody else wrote may do to the wallet that signs it.
//
// Runs the real check (spendBound.ts) on an imitation of the chain: the user's
// accounts before, and what a run of the bytes would leave of them. One honest
// order of each kind passes; every way of taking something is refused; and a run
// that fails is told for what it was, from the words the real network uses.
//
// Run: npx tsx src/lib/execution/solana/spendBound.check.ts

import {
  ComputeBudgetProgram,
  type Connection,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  mintAccount,
  RENT,
  tokenAccount,
  walletAccount as wallet,
  world,
  type Account,
  type World,
} from "./imitation";
import { assertSpendBounded, RouteWouldFailError, type SpendOrder } from "./spendBound";
import { USDC_MINT, WSOL_MINT } from "./venues";
import {
  InsufficientSellBalanceError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
} from "@/lib/execution/types";

const key = () => Keypair.generate().publicKey;
const WALLET = key();
const STRANGER = key();
const STOCK = key();
const OTHER = key();
const USDC = new PublicKey(USDC_MINT);
const WSOL = new PublicKey(WSOL_MINT);

const dollars = getAssociatedTokenAddressSync(USDC, WALLET, true);
const shares = getAssociatedTokenAddressSync(STOCK, WALLET, true, TOKEN_2022_PROGRAM_ID);
const wrapped = getAssociatedTokenAddressSync(WSOL, WALLET, true);
const others = getAssociatedTokenAddressSync(OTHER, WALLET, true);
const venue = key();
const venueNew = key();
const newOne = key();
const JUPITER = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");

const token = (
  of: PublicKey,
  amount: bigint,
  o: { owner?: PublicKey; program?: PublicKey; delegate?: boolean; closer?: boolean; lamports?: bigint } = {}
): Account =>
  tokenAccount(of, o.owner ?? WALLET, amount, {
    program: o.program,
    lamports: o.lamports,
    delegate: o.delegate ? STRANGER : undefined,
    closer: o.closer ? STRANGER : undefined,
  });

/* ───────────── a pretend Solana ───────────── */

/** Every account the pretend route may write to. */
const NAMED = [dollars, shares, wrapped, others, venue, venueNew, newOne];
const MINTS: World = new Map([
  [USDC_MINT, mintAccount(TOKEN_PROGRAM_ID, 6)],
  [WSOL_MINT, mintAccount(TOKEN_PROGRAM_ID, 9)],
  [STOCK.toBase58(), mintAccount(TOKEN_2022_PROGRAM_ID, 8)],
  [OTHER.toBase58(), mintAccount(TOKEN_PROGRAM_ID, 6)],
]);

/** 1 SOL, $100, five shares of the stock and 40 of another coin. */
const BEFORE = world([
  [WALLET, wallet(1_000_000_000n)],
  [dollars, token(USDC, 100_000_000n)],
  [shares, token(STOCK, 500_000_000n, { program: TOKEN_2022_PROGRAM_ID })],
  [others, token(OTHER, 40_000_000n)],
  [venue, token(USDC, 9_000_000_000n, { owner: STRANGER })],
]);
const FEE = 5_000n;

type Run = {
  before?: World;
  /** What the bytes change. Null: the account is gone afterwards. */
  changes: Array<[PublicKey, Account | null]>;
  order?: SpendOrder;
  err?: unknown;
  logs?: string[];
  /** micro-lamports per unit */
  price?: bigint;
  units?: number;
  down?: "read" | "run";
  silent?: boolean;
  /** So many of the runs reach a node that has not seen the last slot. */
  behind?: number;
};
/** The slot the accounts are read at. */
const SLOT = 4_711;
let runs = 0;

const buyStock: SpendOrder = {
  owner: WALLET.toBase58(),
  sell: { token: USDC_MINT, raw: 25_000_000n },
  buy: { token: STOCK.toBase58(), raw: 17_000_000n, recipient: WALLET.toBase58() },
};
const buySol: SpendOrder = { ...buyStock, buy: { token: WSOL_MINT, raw: 100_000_000n, recipient: WALLET.toBase58() } };
const sellSol: SpendOrder = {
  owner: WALLET.toBase58(),
  sell: { token: WSOL_MINT, raw: 400_000_000n },
  buy: { token: USDC_MINT, raw: 23_000_000n, recipient: WALLET.toBase58() },
};
const bridge: SpendOrder = { ...buyStock, buy: null };
/** The same, and somebody else pays the network. */
const paidFor = (o: SpendOrder): SpendOrder => ({ ...o, paidBy: STRANGER.toBase58() });

async function attempt(run: Run): Promise<Error | null> {
  const before = run.before ?? BEFORE;
  const after: World = new Map(before);
  for (const [k, a] of run.changes) {
    if (a) after.set(k.toBase58(), a);
    else after.delete(k.toBase58());
  }
  runs = 0;
  const read = (keys: PublicKey[]) => {
    if (run.down === "read") throw new Error("endpoint gone");
    return keys.map((k) => {
      const a = before.get(k.toBase58()) ?? MINTS.get(k.toBase58());
      return a ? { owner: a.owner, lamports: Number(a.lamports), data: a.data, executable: false } : null;
    });
  };
  const connection = {
    getMultipleAccountsInfo: async (keys: PublicKey[]) => read(keys),
    getMultipleAccountsInfoAndContext: async (keys: PublicKey[]) => ({ context: { slot: SLOT }, value: read(keys) }),
    async simulateTransaction(_: unknown, o: { minContextSlot?: number; accounts: { addresses: string[] } }) {
      runs++;
      if (run.down === "run") throw new Error("endpoint gone");
      if (o.minContextSlot !== SLOT) throw new Error(`run at any slot at all (${o.minContextSlot})`);
      if (runs <= (run.behind ?? 0)) {
        throw new Error("failed to simulate transaction: Minimum context slot has not been reached");
      }
      return {
        context: { slot: SLOT },
        value: {
          err: run.err ?? null,
          logs: run.logs ?? [],
          unitsConsumed: 120_000,
          accounts: run.silent
            ? null
            : o.accounts.addresses.map((k) => {
                const a = after.get(k);
                return a
                  ? { owner: a.owner.toBase58(), lamports: Number(a.lamports), data: [a.data.toString("base64"), "base64"] }
                  : null;
              }),
        },
      };
    },
  } as unknown as Connection;

  const message = new TransactionMessage({
    payerKey: WALLET,
    recentBlockhash: key().toBase58(),
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: run.units ?? 200_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: run.price ?? 0n }),
      new TransactionInstruction({
        programId: JUPITER,
        keys: NAMED.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })),
        data: Buffer.alloc(0),
      }),
    ],
  }).compileToV0Message();
  try {
    await assertSpendBounded(connection, new VersionedTransaction(message), run.order ?? buyStock, []);
    return null;
  } catch (e) {
    return e as Error;
  }
}

/* ───────────── the stories ───────────── */

const t22 = { program: TOKEN_2022_PROGRAM_ID };
const paid: [PublicKey, Account] = [dollars, token(USDC, 75_000_000n)];
const got: [PublicKey, Account] = [shares, token(STOCK, 517_000_000n, t22)];
const less = (lamports: bigint): [PublicKey, Account] => [WALLET, wallet(1_000_000_000n - lamports)];

const without = (gone: PublicKey): World => {
  const w = new Map(BEFORE);
  w.delete(gone.toBase58());
  return w;
};
const holdingWrapped = new Map(BEFORE).set(wrapped.toBase58(), token(WSOL, 5_000_000_000n, { lamports: 5_000_000_000n + RENT }));

const honest: Array<[string, Run]> = [
  ["a stock is bought", { changes: [paid, got, less(FEE)] }],
  ["and its account is opened for it", { before: without(shares), changes: [paid, [shares, token(STOCK, 17_000_000n, t22)], less(FEE + RENT)] }],
  ["a coin on the way leaves an empty account behind", { changes: [paid, got, [newOne, token(OTHER, 0n)], less(FEE + RENT)] }],
  ["a venue opens an account of its own", { changes: [paid, got, [venueNew, token(USDC, 5n, { owner: STRANGER, delegate: true })], less(FEE)] }],
  ["a coin they hold already is worth more afterwards", { changes: [paid, got, [others, token(OTHER, 41_000_000n)], less(FEE)] }],
  ["SOL is bought", { order: buySol, changes: [paid, [WALLET, wallet(1_100_000_000n - FEE)]] }],
  ["SOL is bought with a priority fee", { order: buySol, price: 5_000_000n, changes: [paid, [WALLET, wallet(1_100_000_000n - FEE - 1_000_000n)]] }],
  ["SOL is bought by somebody who holds wrapped SOL", { before: holdingWrapped, order: buySol, changes: [paid, [wrapped, null], [WALLET, wallet(6_100_000_000n - FEE + RENT)]] }],
  ["SOL is sold", { order: sellSol, changes: [[dollars, token(USDC, 123_000_000n)], less(400_000_000n + FEE)] }],
  ["dollars go over a bridge", { order: bridge, changes: [paid, less(FEE)] }],
  ["somebody else pays, and the wallet holds nothing before or after", { order: paidFor(buyStock), before: without(WALLET), changes: [paid, got, [WALLET, wallet(0n)]] }],
  ["somebody else pays, and SOL is bought", { order: paidFor(buySol), before: without(WALLET), changes: [paid, [WALLET, wallet(100_000_000n)]] }],
  ["somebody else pays, and an account opened on the way is closed again", { order: paidFor(buyStock), changes: [paid, got, [newOne, wallet(0n)]] }],
  ["the node it is run on needs a moment to catch up", { behind: 3, changes: [paid, got, less(FEE)] }],
];

const refused: Array<[string, new (...a: never[]) => Error, RegExp, Run]> = [
  ["it spends more than the order", UnsafeRouteError, /more than the order's/, { changes: [[dollars, token(USDC, 74_999_999n)], got, less(FEE)] }],
  ["it brings less than the floor", UnsafeRouteError, /below the order's floor/, { changes: [paid, [shares, token(STOCK, 516_999_999n, t22)], less(FEE)] }],
  ["it brings nothing", UnsafeRouteError, /below the order's floor/, { changes: [paid, less(FEE)] }],
  ["the bought coin lands with somebody else", UnsafeRouteError, /not the user's|owner/, { changes: [paid, [shares, token(STOCK, 517_000_000n, { ...t22, owner: STRANGER })], less(FEE)] }],
  ["the account opened for it belongs to somebody else", UnsafeRouteError, /not the user's/, { before: without(shares), changes: [paid, [shares, token(STOCK, 17_000_000n, { ...t22, owner: STRANGER })], less(FEE)] }],
  ["it was never opened", UnsafeRouteError, /no account to land in/, { before: without(shares), changes: [paid, less(FEE)] }],
  ["somebody may move the bought coin later", UnsafeRouteError, /delegate/, { changes: [paid, [shares, token(STOCK, 517_000_000n, { ...t22, delegate: true })], less(FEE)] }],
  ["somebody may move the dollars that are left", UnsafeRouteError, /delegate/, { changes: [[dollars, token(USDC, 75_000_000n, { delegate: true })], got, less(FEE)] }],
  ["somebody may close the dollar account", UnsafeRouteError, /close authority/, { changes: [[dollars, token(USDC, 75_000_000n, { closer: true })], got, less(FEE)] }],
  ["the dollar account is given away", UnsafeRouteError, /owner/, { changes: [[dollars, token(USDC, 75_000_000n, { owner: STRANGER })], got, less(FEE)] }],
  ["the dollar account is closed", UnsafeRouteError, /close the user's token account/, { changes: [[dollars, null], got, less(FEE)] }],
  ["it takes another coin of theirs", UnsafeRouteError, /which the order never spends/, { changes: [paid, got, [others, token(OTHER, 39_999_999n)], less(FEE)] }],
  ["it closes another account of theirs", UnsafeRouteError, /close the user's token account/, { changes: [paid, got, [others, null], less(FEE)] }],
  ["somebody may move another coin of theirs later", UnsafeRouteError, /delegate/, { changes: [paid, got, [others, token(OTHER, 40_000_000n, { delegate: true })], less(FEE)] }],
  ["it opens one of theirs with somebody else's say in it", UnsafeRouteError, /delegate/, { changes: [paid, got, [newOne, token(OTHER, 0n, { delegate: true })], less(FEE + RENT)] }],
  ["it takes SOL", UnsafeRouteError, /lamports from the user/, { changes: [paid, got, less(10_000_001n)] }],
  ["the wallet itself is given to a program", UnsafeRouteError, /wallet itself/, { changes: [paid, got, [WALLET, wallet(999_995_000n, STRANGER)]] }],
  ["wrapped SOL goes to somebody else", UnsafeRouteError, /lamports from the user/, { before: holdingWrapped, changes: [paid, got, [wrapped, null], less(FEE)] }],
  ["the bought SOL stays wrapped", UnsafeRouteError, /below the order's floor/, { order: buySol, changes: [paid, [wrapped, token(WSOL, 100_000_000n, { lamports: 100_000_000n + RENT })], less(FEE + RENT)] }],
  ["wrapped SOL they had is all that arrives", UnsafeRouteError, /below the order's floor/, { before: holdingWrapped, order: buySol, changes: [paid, [wrapped, null], [WALLET, wallet(6_000_000_000n - FEE + RENT)]] }],
  ["less SOL arrives than the floor", UnsafeRouteError, /below the order's floor/, { order: buySol, changes: [paid, [WALLET, wallet(1_099_999_999n - FEE)]] }],
  ["half of the bought SOL goes to the network", UnsafeRouteError, /in fees/, { order: buySol, price: 250_000_000n, changes: [paid, [WALLET, wallet(1_050_000_000n - FEE)]] }],
  ["more SOL is sold than ordered", UnsafeRouteError, /the order plus/, { order: sellSol, changes: [[dollars, token(USDC, 123_000_000n)], less(410_000_001n)] }],
  ["the dollars for the SOL never came", UnsafeRouteError, /below the order's floor/, { order: sellSol, changes: [less(400_000_000n + FEE)] }],
  ["SOL is bought into another wallet", UnsafeRouteError, /into the wallet that pays/, { order: { ...buySol, buy: { ...buySol.buy!, recipient: STRANGER.toBase58() } }, changes: [paid] }],
  ["a bridge takes more than the order", UnsafeRouteError, /more than the order's/, { order: bridge, changes: [[dollars, token(USDC, 74_000_000n)], less(FEE)] }],
  ["somebody else pays, and it takes a lamport all the same", UnsafeRouteError, /take 1 lamports from the user/, { order: paidFor(buyStock), changes: [paid, got, less(1n)] }],
  ["somebody else pays, and it takes from the wrapped SOL", UnsafeRouteError, /take 1 lamports from the user/, { order: paidFor(buyStock), before: holdingWrapped, changes: [paid, got, [wrapped, token(WSOL, 4_999_999_999n, { lamports: 4_999_999_999n + RENT })]] }],
  ["somebody else pays, so no fee explains a lamport less than the floor", UnsafeRouteError, /below the order's floor/, { order: paidFor(buySol), changes: [paid, [WALLET, wallet(1_099_999_999n)]] }],
  ["it would fail on chain", RouteWouldFailError, /6001/, { err: { InstructionError: [2, { Custom: 6001 }] }, changes: [] }],
  ["the run does not say what became of the accounts", UnsafeRouteError, /did not say/, { silent: true, changes: [paid, got, less(FEE)] }],
  ["the run does not report the wallet", UnsafeRouteError, /did not report/, { changes: [paid, got, [WALLET, null]] }],
  ["the dollars are not there", InsufficientSellBalanceError, /./, { before: new Map(BEFORE).set(dollars.toBase58(), token(USDC, 24_999_999n)), changes: [] }],
  ["there is no dollar account at all", InsufficientSellBalanceError, /./, { before: without(dollars), changes: [] }],
  ["the SOL is not there", InsufficientSellBalanceError, /./, { before: new Map(BEFORE).set(WALLET.toBase58(), wallet(399_999_999n)), order: sellSol, changes: [] }],
  ["the bought coin does not exist", UnsafeRouteError, /not on chain/, { order: { ...buyStock, buy: { ...buyStock.buy!, token: key().toBase58() } }, changes: [] }],
  ["the chain cannot be read", RoutePreflightUnavailableError, /./, { down: "read", changes: [] }],
  ["the bytes cannot be run", RoutePreflightUnavailableError, /./, { down: "run", changes: [] }],
  ["the node never catches up", RoutePreflightUnavailableError, /Minimum context slot/, { behind: 99, changes: [] }],
];

// The words of real runs, 2026-12-29.
const SYSTEM = "11111111111111111111111111111111";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const TOKEN = TOKEN_PROGRAM_ID.toBase58();
const gaveUp = (code: number, ...programs: Array<string | PublicKey>) =>
  programs.map((p) => `Program ${String(p)} failed: custom program error: 0x${code.toString(16)}`);
const at = (n: number, code: number) => ({ InstructionError: [n, { Custom: code }] });
const reasons: Array<[string, RouteWouldFailError["why"], unknown, string[]]> = [
  ["Jupiter's own floor", "price", at(2, 6001), gaveUp(6001, JUPITER)],
  ["Jupiter's own floor, and the node says no more than the number", "price", at(2, 6001), []],
  ["Jupiter refuses it for another reason of its own", "other", at(2, 6024), gaveUp(6024, JUPITER)],
  ["a venue's own error under the same number", "other", at(2, 6001), gaveUp(6001, STRANGER, JUPITER)],
  ["the same number from another program", "other", at(1, 6001), gaveUp(6001, STRANGER)],
  ["an account it opens cannot be paid for", "sol", at(2, 1), ["Transfer: insufficient lamports 482650, need 754475", ...gaveUp(1, SYSTEM, ATA)]],
  ["and neither can one that Jupiter opens on the way", "sol", at(2, 1), ["Transfer: insufficient lamports 459475, need 790525", ...gaveUp(1, SYSTEM, ATA, JUPITER)]],
  ["nothing there for the network's fee", "sol", "InsufficientFundsForFee", []],
  ["a wallet the network has never seen", "sol", "AccountNotFound", []],
  ["the wallet would be left with less than it must keep", "sol", { InsufficientFundsForRent: { account_index: 0 } }, []],
  ["somebody else's account would be", "other", { InsufficientFundsForRent: { account_index: 3 } }, []],
  ["the coin is frozen", "other", at(2, 17), ["Program log: Error: Account is frozen", ...gaveUp(17, TOKEN, JUPITER)]],
  ["a venue is out of the coin", "other", at(2, 1), ["Program log: Error: insufficient funds", ...gaveUp(1, TOKEN, JUPITER)]],
  ["it runs out of room", "other", { InstructionError: [2, "ProgramFailedToComplete"] }, ["Program failed: exceeded CUs meter at BPF instruction"]],
];

async function main() {
  let passed = 0;
  const failed: string[] = [];
  const say = (ok: boolean, what: string, got: string) => {
    if (ok) passed++;
    else failed.push(`${what}: ${got}`);
    console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${got}`}`);
  };
  console.log("\nmay be signed");
  for (const [what, run] of honest) {
    const e = await attempt(run);
    say(e === null, what, String(e));
  }
  console.log("\nrefused");
  for (const [what, kind, why, run] of refused) {
    const e = await attempt(run);
    say(e instanceof kind && why.test(e.message), what, e === null ? "it was let through" : `${e.name}: ${e.message}`);
  }
  console.log("\nwhy a run failed");
  for (const [what, why, err, logs] of reasons) {
    const e = await attempt({ err, logs, changes: [] });
    say(e instanceof RouteWouldFailError && e.why === why, `${what}: "${why}"`, e instanceof RouteWouldFailError ? e.why : String(e));
    // Where somebody else pays, it is never the user's SOL that is missing.
    const theirs = await attempt({ err, logs, changes: [], order: paidFor(buyStock) });
    const instead = why === "sol" ? "other" : why;
    if (!(theirs instanceof RouteWouldFailError && theirs.why === instead)) say(false, `${what}, and somebody else pays: "${instead}"`, String(theirs));
  }
  const slow = await attempt({ behind: 3, changes: [paid, got, less(FEE)] });
  say(slow === null && runs === 4, "a node that is behind is asked again, and only until it has caught up", `${slow} after ${runs}`);
  const gone = await attempt({ down: "run", changes: [] });
  say(gone instanceof RoutePreflightUnavailableError && runs === 1, "one that does not answer is not", `${gone} after ${runs}`);
  console.log(`\n${passed} passed, ${failed.length} failed`);
  if (failed.length > 0) process.exit(1);
}
void main();
