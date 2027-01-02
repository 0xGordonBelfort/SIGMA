// Self-check for a trade on Solana (tradeSolana.ts).
//   npx tsx src/lib/orders/server/tradeSolana.check.ts
//
// ── HELD AGAINST THE APP'S OWN TRADES ──
// What the app's Buy and Sell do is in two hooks of its pages (useSigma.ts,
// useSigmaDex.ts). They run here as they are, with a wallet signed in that keeps
// what it is asked to sign; beside them, on the same coins and for the same
// amounts, the trader that acts while an owner is away. Every kind of coin that
// Sigma launches is gone through, on the launch market and in the pool, and the two
// trades must be one and the same: every account in its place, every byte. A change
// to either that the other does not have fails here.
//
// Each trade is also held to the list that its owner would have signed
// (permit/rules.ts), read as Privy reads one (scripts/lib/orders/privyRules.ts).
//
// The coins' accounts are written by the programs' own descriptions (target/idl).
// The node is a stand-in, below. NOTHING LEAVES THE MACHINE: what no stand-in knows
// is counted and fails the check. Every key is made here and is gone when it ends.

import { answerWith, nobody, turnedAway } from "../../../../scripts/lib/orders/offline";
import { standIn } from "../../../../scripts/lib/orders/serverOnly";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as anchor from "@coral-xyz/anchor";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  type VersionedMessage,
} from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";

import { refusedBy, readSolana, solanaSubjects, type ImitationRule } from "../../../../scripts/lib/orders/privyRules";
import { MONEY_SPENT } from "../copy";
import type { Cannot, Signed, TradeAsk } from "../hand/ports";
import type { PrivyDoor, Said } from "../permit/ports";
import type { Grant } from "../permit/types";
import type { FillSizing, OrderKind, OrderRecord } from "../types";

// ─────────────────────────── the settings ───────────────────────────

type Described = { address: string };
const described = (name: string) => JSON.parse(readFileSync(join(__dirname, "../../../../target/idl", `${name}.json`), "utf8")) as Described;
const [launchpadIdl, dexIdl, goldIdl] = ["sigma_launchpad", "sigma_dex", "sigma_gold"].map(described);
const [LAUNCHPAD, DEX, GOLD] = [launchpadIdl, dexIdl, goldIdl].map((idl) => new PublicKey(idl.address));
const someone = () => Keypair.generate().publicKey;
const TREASURY = someone();
const DEX_TREASURY = someone();
Object.assign(process.env, {
  NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
  NEXT_PUBLIC_SOLANA_RPC_URL: "https://solana.invalid/",
  NEXT_PUBLIC_SIGMA_PROGRAM_ID: LAUNCHPAD.toBase58(),
  NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: DEX.toBase58(),
  NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID: GOLD.toBase58(),
  NEXT_PUBLIC_PLATFORM_TREASURY: TREASURY.toBase58(),
});
for (const name of ["SOLANA_RPC_URL", "SPOT_ORDERS_FEE_SOL", "NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID"]) delete process.env[name];

let pass = 0;
let fail = 0;
let last = "nothing yet";
let finished = false;
const print = console.log.bind(console);
process.on("exit", () => {
  if (finished) return;
  print(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
const show = (v: unknown) => String(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x))).slice(0, 900);
function check(name: string, ok: boolean, got: unknown = ""): boolean {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    if (fail < 40) print(`FAIL ${name}${got === "" ? "" : `: ${show(got)}`}`);
  }
  return ok;
}

// ─────────────────────────── the node ───────────────────────────

const node = {
  accounts: new Map<string, { owner: PublicKey; data: Buffer; lamports: number }>(),
  /** By how many seconds its clock is off. Null: it shows none. */
  clockOff: 0 as number | null,
  /** The calls that get no answer, and those that it is too busy for. */
  down: new Set<string>(),
  busy: new Set<string>(),
  /** What becomes of the next ones that ask for a transaction, one after the other. */
  stumbles: [] as ("down" | "busy" | "none" | "hangs")[],
  /** What one transaction takes, where a check counts how many are asked for at once. */
  takes: null as null | (() => Promise<void>),
  /** How each of them was asked for: what a store has kept is no answer. */
  stored: new Set<unknown>(),
  hung: [] as AbortSignal[],
  blockhash: someone().toBase58(),
  lastBlock: 1_000,
  /** What others paid for a unit of work lately. */
  paid: [] as number[],
  tried: { err: null as unknown, logs: [] as string[] | null, units: 200_000 as number | undefined },
  /** What the wallet has after the trade that was tried out. Null: it does not say. */
  after: null as number | null,
  /** Every transaction that it was asked to try out, and every one sent to it. */
  tries: [] as string[],
  sent: [] as { bytes: string; how: unknown }[],
  status: null as null | { confirmationStatus: string; err: unknown },
  height: 900,
  slot: 5_000,
  /** What happened to an account, newest first. */
  history: [] as { signature: string; err: unknown }[],
  transactions: new Map<string, unknown>(),
  asked: [] as { method: string; params: unknown[] }[],
};
const account = (address: string) => {
  if (address === SYSVAR_CLOCK_PUBKEY.toBase58()) {
    if (node.clockOff === null) return null;
    const data = Buffer.alloc(40);
    data.writeBigInt64LE(BigInt(Math.floor(Date.now() / 1000) + node.clockOff), 32);
    return { owner: "Sysvar1111111111111111111111111111111111111", data: [data.toString("base64"), "base64"], lamports: 1, executable: false, rentEpoch: 0, space: 40 };
  }
  const a = node.accounts.get(address);
  return a ? { owner: a.owner.toBase58(), data: [a.data.toString("base64"), "base64"], lamports: a.lamports, executable: false, rentEpoch: 0, space: a.data.length } : null;
};
/** What a node says no to, in its own words. */
class SaysNo extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}
function answer(method: string, params: unknown[]): unknown {
  const context = { slot: node.slot };
  const wrap = (value: unknown) => ({ context, value });
  switch (method) {
    case "getAccountInfo":
      return wrap(account(params[0] as string));
    case "getMultipleAccounts":
      return wrap((params[0] as string[]).map(account));
    case "getLatestBlockhash":
      return wrap({ blockhash: node.blockhash, lastValidBlockHeight: node.lastBlock });
    case "getTokenAccountBalance": {
      const a = node.accounts.get(params[0] as string);
      const amount = String(a ? a.data.readBigUInt64LE(64) : 0n);
      return wrap({ amount, decimals: 6, uiAmount: Number(amount) / 1e6, uiAmountString: String(Number(amount) / 1e6) });
    }
    case "getRecentPrioritizationFees":
      return node.paid.map((prioritizationFee, i) => ({ slot: i, prioritizationFee }));
    case "simulateTransaction":
      node.tries.push(params[0] as string);
      return wrap({
        err: node.tried.err,
        logs: node.tried.logs,
        accounts: node.after === null ? null : [{ owner: "11111111111111111111111111111111", data: ["", "base64"], lamports: node.after, executable: false, rentEpoch: 0, space: 0 }],
        unitsConsumed: node.tried.units,
        returnData: null,
      });
    case "sendTransaction":
      node.sent.push({ bytes: params[0] as string, how: params[1] });
      return bs58.encode(Buffer.from(params[0] as string, "base64").subarray(1, 65));
    case "getSignatureStatuses":
      return wrap([node.status && { slot: node.slot, confirmations: node.status.confirmationStatus === "processed" ? 0 : null, ...node.status }]);
    case "getEpochInfo":
      // What is there for good lies 32 slots behind the newest.
      return { epoch: 1, slotIndex: 1, slotsInEpoch: 8_192, absoluteSlot: node.slot - (show(params).includes("finalized") ? 32 : 0), blockHeight: node.height, transactionCount: 1 };
    case "getSignaturesForAddress":
      return node.history.slice(0, (params[1] as { limit?: number } | undefined)?.limit ?? 1_000).map((h) => ({ ...h, slot: 1, memo: null, blockTime: 1 }));
    case "getTransaction": {
      // (A node gives none of a newer form than whoever asks says that they can read.)
      const tx = (node.transactions.get(params[0] as string) ?? null) as { version?: unknown } | null;
      const newest = (params[1] as { maxSupportedTransactionVersion?: number } | undefined)?.maxSupportedTransactionVersion ?? -1;
      if (typeof tx?.version === "number" && tx.version > newest) throw new SaysNo(-32015, `Transaction version (${tx.version}) is not supported by the requesting client`);
      return tx;
    }
    default:
      turnedAway.push(method);
      throw new Error(`nobody answers ${method} here`);
  }
}
answerWith(async (to, init) => {
  const url = String(to);
  // Only a launch with a list asks its buyers for proof, and those are not made.
  if (url.startsWith("/api/launchpad/whitelist/proof")) return Response.json({ proof: [] });
  if (url !== "https://solana.invalid/") return nobody(to);
  const { id, method, params } = JSON.parse(String(init?.body)) as { id: unknown; method: string; params: unknown[] };
  node.asked.push({ method, params });
  const stumble = method === "getTransaction" ? node.stumbles.shift() : undefined;
  if (method === "getTransaction") {
    node.stored.add(init?.cache);
    await node.takes?.();
  }
  if (stumble === "hangs") {
    node.hung.push(init!.signal!);
    return new Promise((_, no) => init!.signal!.addEventListener("abort", () => no(new Error("given up"))));
  }
  if (node.down.has(method) || stumble === "down") throw new TypeError("fetch failed");
  if (node.busy.has(method) || stumble === "busy") return new Response("Too many requests", { status: 429 });
  if (stumble === "none") return Response.json({ jsonrpc: "2.0", id, result: null });
  try {
    return Response.json({ jsonrpc: "2.0", id, result: answer(method, params) });
  } catch (e) {
    if (e instanceof SaysNo) return Response.json({ jsonrpc: "2.0", id, error: { code: e.code, message: e.message } });
    throw e;
  }
});

// ─────────────────────────── the coins ───────────────────────────

/** Numbers as they come, the same on every run. */
let seed = Number(process.argv[2] ?? 20_261_229);
function random(): number {
  seed = (Math.imul(seed ^ (seed >>> 15), 2_246_822_519) + 0x9e3779b9) | 0;
  const t = Math.imul(seed ^ (seed >>> 13), 3_266_489_917);
  return ((t ^ (t >>> 16)) >>> 0) / 2 ** 32;
}
const between = (from: number, to: number) => from + random() * (to - from);
const units = (from: number, to: number) => BigInt(Math.floor(between(from, to)));

const u64 = (v: bigint | number) => new anchor.BN(String(v));
const coders = { launchpad: launchpadIdl, dex: dexIdl, gold: goldIdl };
const coderOf = Object.fromEntries(Object.entries(coders).map(([k, idl]) => [k, new anchor.BorshAccountsCoder(idl as unknown as anchor.Idl)])) as Record<keyof typeof coders, anchor.BorshAccountsCoder>;
async function keep(program: PublicKey, at: PublicKey, of: keyof typeof coders, name: string, fields: Record<string, unknown>) {
  node.accounts.set(at.toBase58(), { owner: program, data: await coderOf[of].encode(name, fields), lamports: 2_000_000 });
}

/** A coin's mint, with the transfer hook that is named, by hand: a mint of 82
 *  bytes, its kind at 165, and one entry behind it. */
function mintBytes(supply: bigint, hook: PublicKey | null): Buffer {
  const plain = Buffer.alloc(82);
  plain.writeBigUInt64LE(supply, 36);
  plain[44] = 6;
  plain[45] = 1;
  if (hook === null) return plain;
  const b = Buffer.alloc(166 + 4 + 64);
  plain.copy(b);
  b[165] = 1;
  b.writeUInt16LE(14, 166);
  b.writeUInt16LE(64, 168);
  hook.toBuffer().copy(b, 170 + 32);
  return b;
}
function heldBytes(mint: PublicKey, owner: PublicKey, amount: bigint): Buffer {
  const b = Buffer.alloc(165);
  mint.toBuffer().copy(b, 0);
  owner.toBuffer().copy(b, 32);
  b.writeBigUInt64LE(amount, 64);
  b[108] = 1;
  return b;
}

interface Kind {
  program: "legacy" | "2022" | "gold";
  /** Its creator's leg: whose it is. */
  legs: "creator" | "partner" | "team" | "no-team";
  bigRed: boolean;
  handed: boolean;
  pool: boolean;
}

async function main() {
  // The page's wallet, and what it was asked to sign.
  const me = Keypair.generate();
  const ME = me.publicKey;
  const asked: Transaction[] = [];
  const quiet = console.warn;
  console.warn = () => {};
  /* eslint-disable @typescript-eslint/no-require-imports */
  standIn(require.resolve("@/lib/privy/usePrivyWallet"), { useSigmaWallet: () => ({ address: ME.toBase58(), ready: true }) });
  const { publishWindowSigner, useSigma } = require("@/lib/solana/useSigma") as typeof import("@/lib/solana/useSigma");
  const { useSigmaDex } = require("@/lib/solana/useSigmaDex") as typeof import("@/lib/solana/useSigmaDex");
  const { registerPaperHandsAckPrompter } = require("@/lib/marketing/client/paperHandsAckGate") as typeof import("@/lib/marketing/client/paperHandsAckGate");
  const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
  const { createElement } = require("react") as typeof import("react");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const at = await import("@/lib/solana/programs");
  const dexAt = await import("@/lib/solana/dexPrograms");
  const marks = await import("@/lib/solana/marketDecode");
  const { quoteDexBuy, quoteDexSell } = await import("@/lib/solana/dexPoolDecode");
  const { allocationPda, paperHandsRowPda } = await import("@/lib/marketing/pda");
  const { createSolanaTrader, whyNot } = await import("./tradeSolana");
  const { createCoinReader } = await import("./coins");
  const { MOST_COMPUTE, MOST_COMPUTE_PRICE, rulesOf } = await import("../permit/rules");
  const { placesOn, networkOf } = await import("../permit/places");
  const { withinBps, worstUsd } = await import("../hand/decide");
  console.warn = quiet;

  registerPaperHandsAckPrompter(async () => true);
  publishWindowSigner({
    address: ME.toBase58(),
    signTransaction: async (tx: Transaction) => {
      asked.push(tx);
      throw new Error("that will do");
    },
  } as never);
  const page = {} as { curve: ReturnType<typeof useSigma>; pool: ReturnType<typeof useSigmaDex> };
  renderToStaticMarkup(createElement(() => ((page.curve = useSigma()), (page.pool = useSigmaDex()), null)));
  /** What the page would have had signed. */
  async function pressed(trade: () => Promise<unknown>): Promise<{ message: VersionedMessage } | { refused: string }> {
    asked.length = 0;
    const say = [console.warn, console.error] as const;
    console.warn = console.error = () => {};
    const why = await trade().then(() => "nothing", (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`);
    [console.warn, console.error] = say;
    return asked.length === 1 ? { message: asked[0].compileMessage() } : { refused: why };
  }

  // ─────────────────────────── both programs' settings ───────────────────────────
  const settings = (paused = { launchpad: false, dex: false }) =>
    Promise.all([
      keep(LAUNCHPAD, at.deriveSigmaConfig()[0], "launchpad", "Config", {
        authority: someone(), platform_treasury: TREASURY, trade_fee_bps: 130, graduation_fee_bps: 0,
        init_virtual_sol: u64(30e9), init_virtual_token: u64(1_073_000_000_000_000), curve_tokens: u64(793_100_000_000_000),
        lp_reserved_tokens: u64(206_900_000_000_000), graduation_sol_threshold: u64(85e9), presale_fixed_target: u64(0),
        paused: paused.launchpad, launch_count: u64(3), bump: 255,
      }),
      keep(DEX, dexAt.deriveDexConfig()[0], "dex", "Config", {
        authority: someone(), treasury: DEX_TREASURY, default_fee_bps: 130, paused: paused.dex, pool_count: u64(1), bump: 254,
      }),
    ]);
  await settings();

  interface Coin {
    mint: PublicKey;
    program: PublicKey;
    creator: PublicKey;
    account: PublicKey;
  }
  /** What a coin's market says, where it is not as it mostly is. */
  type MarketFields = Partial<{ launch_mode: unknown; status: unknown; finalized: boolean; migrated: boolean; trading_starts_at: anchor.BN; real_token_reserves: anchor.BN; creator: PublicKey }>;
  async function coinOf(kind: Kind, o: { market?: MarketFields; holds?: bigint | null; hook?: PublicKey } = {}): Promise<Coin> {
    const mint = someone();
    const creator = o.market?.creator ?? someone();
    const program = kind.program === "legacy" ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID;
    const supply = units(4e14, 1e15);
    node.accounts.set(mint.toBase58(), { owner: program, data: mintBytes(supply, o.hook ?? (kind.program === "gold" ? GOLD : null)), lamports: 1 });
    const left = units(3e14, 7.9e14);
    const bought = 793_100_000_000_000n - left;
    const virtualToken = 1_073_000_000_000_000n - bought;
    const virtualSol = (30_000_000_000n * 1_073_000_000_000_000n) / virtualToken;
    await keep(LAUNCHPAD, at.deriveSigmaMarket(mint)[0], "launchpad", "Market", {
      mint, creator, launch_mode: { FairLaunch: {} }, virtual_sol: u64(virtualSol), virtual_token: u64(virtualToken),
      real_sol_reserves: u64(virtualSol - 30_000_000_000n + 1n), real_token_reserves: u64(left), lp_reserved_tokens: u64(206_900_000_000_000),
      fixed_raise_target: u64(0), total_contributed: u64(0), whitelist_root: Array(32).fill(0), status: kind.pool ? { Graduated: {} } : { Active: {} },
      finalized: kind.pool, migrated: kind.pool, lp_reserved_sol: u64(0), lp_fee_reserve: u64(0), vault_bump: 254, bump: 255,
      last_activity_at: u64(1_700_000_000), protocol_fee_reserve: u64(0), created_at: u64(1_700_000_000), trading_starts_at: u64(1_700_000_000),
      ...o.market,
    });
    const recipient = someone();
    if (kind.legs === "partner") await keep(LAUNCHPAD, at.deriveLaunchReferral(mint)[0], "launchpad", "LaunchReferral", { mint, wallet: someone(), bump: 255 });
    if (kind.legs === "team" || kind.legs === "no-team") {
      const team = kind.legs === "team" ? Math.floor(between(1, 30)) : 0;
      const holders = kind.program === "gold" ? Math.floor(between(1, 20)) : 0;
      await keep(LAUNCHPAD, at.deriveLaunchSplit(mint)[0], "launchpad", "LaunchSplit", {
        mint, team_wallet: team > 0 ? someone() : PublicKey.default, team_bps: team, dev_bps: 50 - team - holders, holders_bps: holders, bump: 255,
      });
    }
    if (kind.bigRed || kind.handed) {
      await keep(LAUNCHPAD, at.deriveBigRedState(mint)[0], "launchpad", "BigRedState", {
        mint, enabled: kind.bigRed && !kind.handed, buyback_bps: kind.handed ? 65_535 : 5_000, target_sol: u64(0), auto_fired: false, bump: 255,
      });
    }
    if (kind.handed) await keep(LAUNCHPAD, at.deriveCreatorHandoff(mint)[0], "launchpad", "CreatorHandoff", { mint, recipient, bump: 255 });
    if (kind.pool) {
      const [pool, bump] = dexAt.deriveDexPool(mint);
      await keep(DEX, pool, "dex", "Pool", {
        token_mint: mint, lp_mint: someone(), sol_reserves: u64(units(5e9, 4e12)), token_reserves: u64(units(2e13, 2e14)), lp_supply: u64(units(1e10, 1e12)),
        fee_bps: 130, graduated: true, creator: kind.handed ? recipient : creator, large_cap: false, auth_bump: 255, bump,
      });
    }
    const its = getAssociatedTokenAddressSync(mint, ME, false, program);
    if (o.holds !== null) node.accounts.set(its.toBase58(), { owner: program, data: heldBytes(mint, ME, o.holds ?? units(1e9, 3e12)), lamports: 1 });
    return { mint, program, creator, account: its };
  }
  const purse = (sol: number) => node.accounts.set(ME.toBase58(), { owner: new PublicKey("11111111111111111111111111111111"), data: Buffer.alloc(0), lamports: Math.round(sol * 1e9) });
  purse(500);

  // ─────────────────────────── the trader ───────────────────────────
  const payUsd = 187.35;
  const wallet = { chain: "solana" as const, network: networkOf("solana"), address: ME.toBase58() };
  const places = placesOn("solana")!;
  /** The door to Privy, with a list that is read as theirs is. */
  let rules: ImitationRule[] = [];
  let lastRefusal: string | null = null;
  let signs: (base64: string) => Said<string> = (base64) => {
    const tx = readSolana(base64)!;
    lastRefusal = refusedBy(rules, "signTransaction", solanaSubjects(tx), Math.floor(Date.now() / 1000));
    if (lastRefusal !== null) return { ok: false, trouble: "refused", said: "policy_violation" };
    tx.sign([me]);
    return { ok: true, value: Buffer.from(tx.serialize()).toString("base64") };
  };
  const honest = signs;
  const door = { signSolana: async (_id: string, base64: string) => signs(base64) } as unknown as PrivyDoor;
  let doorThere = true;
  let rate: number | null = payUsd;
  let oneAnswer = false;
  const trader = createSolanaTrader({
    door: () => (doorThere ? door : null),
    rate: async () => (rate === null ? { ok: false, detail: "none" } : { ok: true, usd: rate, ...(oneAnswer ? { oneAnswer: true as const } : {}) }),
  });

  const orderOf = (kind: OrderKind, mint: PublicKey, over: Partial<OrderRecord> = {}) =>
    ({ id: "o", kind, chain: "solana", cluster: "devnet", address: mint.toBase58(), levelUsd: 1, wallet: ME.toBase58(), payMostRaw: kind === "limit-buy" ? 400_000_000_000n : null, fillRef: null, ...over }) as OrderRecord;
  function askOf(kind: OrderKind, coin: Coin, sizing: FillSizing, o: { grant?: Partial<Grant>; order?: Partial<OrderRecord>; tries?: number; levelUsd?: number } = {}): TradeAsk {
    const order = orderOf(kind, coin.mint, { levelUsd: o.levelUsd ?? (kind === "limit-buy" ? 1 : 1e-9), ...o.order });
    const buying = kind === "limit-buy";
    const grant: Grant = {
      order: "o", token: coin.mint.toBase58(), side: buying ? "buy" : "sell", curve: true, pool: "dex", program: coin.program.toBase58(),
      until: Math.floor(Date.now() / 1000) + 3_600, most: buying ? String(400_000_000_000) : null, least: buying ? "1" : null, ...o.grant,
    };
    rules = rulesOf(wallet, places, [grant]) as unknown as ImitationRule[];
    return { order, permit: { id: "p", wallet, walletId: "w", grant, seenAt: Date.now() }, sizing, worstUsd: worstUsd(order), withinBps: withinBps(o.tries ?? 0), tries: o.tries ?? 0 };
  }
  const isCannot = (x: object): x is Cannot => "cannot" in x;
  const unsignedOf = (bytes: string) => VersionedTransaction.deserialize(Buffer.from(bytes, "base64"));

  /** A transaction, taken apart: what it asks of the network, what it opens, and
   *  the trade itself. */
  function partsOf(message: VersionedMessage) {
    const all = TransactionMessage.decompile(message).instructions.map((i) => ({
      program: i.programId.toBase58(),
      keys: i.keys.map((k) => `${k.pubkey.toBase58()}${k.isSigner ? " signs" : ""}${k.isWritable ? " written" : ""}`),
      data: Buffer.from(i.data).toString("hex"),
    }));
    const by = (program: PublicKey) => all.filter((i) => i.program === program.toBase58());
    const work = by(ComputeBudgetProgram.programId);
    const opens = by(ASSOCIATED_TOKEN_PROGRAM_ID);
    return { payer: message.staticAccountKeys[0].toBase58(), work, opens, trades: all.filter((i) => !work.includes(i) && !opens.includes(i)) };
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  // ═════════════════ A. every kind of coin: the two trades are one ═════════════════
  let longest = 0;
  let gone = 0;
  for (const program of ["legacy", "2022", "gold"] as const)
    for (const legs of ["creator", "partner", "team", "no-team"] as const)
      for (const bigRed of [false, true])
        for (const handed of [false, true])
          for (const pool of [false, true])
            for (const buying of [true, false])
              for (const holds of [true, false]) {
                // (Nothing can be sold that is not there.)
                if (!buying && !holds) continue;
                gone += 1;
                const kind: Kind = { program, legs, bigRed, handed, pool };
                const name = `${program}, ${legs}${bigRed ? ", Big Red" : ""}${handed ? ", handed over" : ""}, ${pool ? "in the pool" : "on the launch market"}, ${buying ? "a buy" : "a sale"}${holds ? "" : " by somebody new"}`;
                const coin = await coinOf(kind, { holds: holds ? undefined : null });
                const ask = buying ? askOf("limit-buy", coin, { usd: between(5, 900) }) : askOf("stop-loss", coin, { pct: Math.ceil(between(1, 100)) });
                const offer = await trader.offer(ask);
                if (isCannot(offer)) {
                  check(`${name}: it is priced`, false, offer);
                  continue;
                }
                const sol = Number(offer.pays) / 1e9;
                // What it says it brings is what the page would have shown.
                const shown = pool
                  ? await (buying ? page.pool.quoteBuy(coin.mint, sol) : page.pool.quoteSell(coin.mint, offer.pays))
                  : buying
                    ? await page.curve.quoteBuy(coin.mint, sol)
                    : await page.curve.quoteSell(coin.mint, offer.pays);
                check(`${name}: at the page's own price`, shown === offer.brings, { shown, offer });

                const signed = await trader.make(ask, offer);
                if (isCannot(signed)) {
                  check(`${name}: it is made`, false, { signed, lastRefusal });
                  continue;
                }
                const theirs = await pressed(() =>
                  pool
                    ? page.pool.swap(coin.mint, offer.pays, buying, { minOut: offer.least })
                    : buying
                      ? page.curve.buy(coin.mint, sol, { minTokensOut: offer.least })
                      : page.curve.sell(coin.mint, offer.pays, { minSolOut: offer.least })
                );
                if ("refused" in theirs) {
                  check(`${name}: the page makes it too`, false, theirs);
                  continue;
                }
                const tx = unsignedOf(signed.bytes);
                const [mine, its] = [partsOf(tx.message), partsOf(theirs.message)];
                check(`${name}: it is the page's own trade, account by account and byte by byte`, mine.trades.length === 1 && same(mine.trades, its.trades) && mine.payer === its.payer, { mine: mine.trades, its: its.trades });
                // The page opens the token account in every pool trade, and on the
                // launch market where it is not there yet (which the market does
                // anyway). The hand opens it where a trade needs it: a buy in the
                // pool.
                check(`${name}: and opens nothing but a buyer's own account in the pool`, pool && buying ? same(mine.opens, its.opens) && mine.opens.length === 1 : mine.opens.length === 0, mine.opens);
                longest = Math.max(longest, Buffer.from(signed.bytes, "base64").length);
              }
  check("every kind of coin was gone through", gone === 3 * 4 * 2 * 2 * 2 * 3);
  check("and the longest of those trades can be sent", longest > 600 && longest <= 1_232, longest);


  // ═════════════════ B. what it is worth, and what it will not make ═════════════════
  const plain: Kind = { program: "gold", legs: "team", bigRed: true, handed: false, pool: false };
  const inPool: Kind = { ...plain, pool: true };
  const offered = async (ask: TradeAsk) => {
    const o = await trader.offer(ask);
    return isCannot(o) ? o.cannot : o;
  };
  /** The trader says no, and why, as one word. */
  async function will(what: string, no: Cannot["cannot"], ask: TradeAsk, why?: string): Promise<void> {
    const o = await trader.offer(ask);
    check(what, isCannot(o) && o.cannot === no && (why === undefined || o.why === why), o);
  }
  const BUY = { usd: 100 };
  const ALL = { pct: 100 };

  const coin = await coinOf(plain, { holds: 1_000_000_000_000n });
  const graduated = await coinOf(inPool, { holds: 1_000_000_000_000n });
  for (const c of [coin, graduated]) {
    const where = c === coin ? "on the launch market" : "in the pool";
    const buy = await trader.offer(askOf("limit-buy", c, BUY));
    if (!isCannot(buy)) check(`a buy ${where} spends its dollars, and not a lamport more`, buy.pays === BigInt(Math.floor((100 / payUsd) * 1e9)), buy);
    const aside = BigInt(Math.floor((90 / payUsd) * 1e9));
    const fallen = await trader.offer(askOf("limit-buy", c, BUY, { order: { payMostRaw: aside } }));
    check(`... and no more of the coin than was set aside for it ${where}`, !isCannot(fallen) && fallen.pays === aside, fallen);
    const all = await trader.offer(askOf("stop-loss", c, ALL));
    check(`a sale of all of it ${where} sells all of it`, !isCannot(all) && all.pays === 1_000_000_000_000n && all.meets, all);
    const worth = isCannot(all) ? 0 : (Number(all.brings) / 1e9) * payUsd;
    const most = await trader.offer(askOf("limit-sell", c, { usd: worth * 3 }));
    check(`one in dollars that is more than there is ${where} sells all of it`, !isCannot(most) && most.pays === 1_000_000_000_000n, most);
    const some = await trader.offer(askOf("take-profit", c, { tokens: 1_234.5 }));
    check(`one of so many ${where} sells so many`, !isCannot(some) && some.pays === 1_234_500_000n, some);
    const more = await trader.offer(askOf("take-profit", c, { tokens: 2_000_000 }));
    check(`and never more than there are ${where}`, !isCannot(more) && more.pays === 1_000_000_000_000n, more);
    const usd = !isCannot(all) ? (Number(all.brings) / 1e9) * payUsd : 0;
    const half = await trader.offer(askOf("limit-sell", c, { usd: usd / 2 }));
    check(`one in dollars ${where} sells what brings that much, and next to nothing over it`, !isCannot(half) && Number(half.brings) / 1e9 * payUsd >= usd / 2 - 1e-6 && Number(half.brings) / 1e9 * payUsd < usd / 2 + 1e-3 && half.pays < 1_000_000_000_000n, { half, usd });
    const twice = await trader.offer(askOf("limit-sell", c, { usd: usd * 2 }));
    check(`and all of it where that is not enough ${where}`, !isCannot(twice) && twice.pays === 1_000_000_000_000n, twice);
    const dear = await trader.offer(askOf("limit-buy", c, BUY, { levelUsd: 1e-7 }));
    check(`a price that is worse than its own is said, and nothing is made of it ${where}`, !isCannot(dear) && !dear.meets, dear);
    await will(`more than its list allows is not made ${where}`, "permit", askOf("limit-buy", c, BUY, { grant: { most: "1000" } }));
    await will(`nor is a trade where its list is for the other program ${where}`, "permit", askOf("stop-loss", c, ALL, { grant: { program: TOKEN_PROGRAM_ID.toBase58() } }));
  }
  await will("a list that is not for the launch market makes nothing there", "permit", askOf("stop-loss", coin, ALL, { grant: { curve: false } }));
  await will("nor one that is not for the pool, there", "permit", askOf("stop-loss", graduated, ALL, { grant: { pool: null } }));

  // In the first moments of a launch every buyer but its creator pays more.
  const market = async (c: Coin) => (marks.decodeMarketAccount(node.accounts.get(at.deriveSigmaMarket(c.mint)[0].toBase58())!.data))!;
  for (const mine of [false, true]) {
    const opened = Math.floor(Date.now() / 1000) - 1;
    const young = await coinOf(plain, { market: { trading_starts_at: u64(opened), ...(mine ? { creator: ME } : {}) } });
    const got = await trader.offer(askOf("limit-buy", young, BUY));
    const m = await market(young);
    const since = Math.floor(Date.now() / 1000) - opened;
    const says = [since - 1, since].map((elapsedSeconds) => (isCannot(got) ? 0n : marks.quoteBuyTokensOut(m, got.pays, 130, { elapsedSeconds, isCreator: mine })));
    const later = isCannot(got) ? 0n : marks.quoteBuyTokensOut(m, got.pays, 130, { elapsedSeconds: 1_000_000 });
    check(mine ? "its creator pays no more than ever" : "what a launch's first seconds cost a buyer is in the price", !isCannot(got) && says.includes(got.brings) && (mine ? got.brings === later : got.brings < later), { got, says, later });
  }

  // What is not a plain trade of a plain coin is its owner's.
  await will("an order of another network is not made here", "owner", askOf("stop-loss", coin, ALL, { order: { cluster: "mainnet-beta" } }));
  await will("nor one of something that is no coin of ours", "owner", askOf("stop-loss", { ...coin, mint: someone() }, ALL));
  await will("nor of what is no address", "owner", askOf("stop-loss", coin, ALL, { order: { address: "abc" } }));
  await will("a coin with a hook that this app does not know is its owner's", "owner", askOf("stop-loss", await coinOf({ ...plain, program: "2022" }, { hook: someone() }), ALL));
  const paired = await coinOf(plain);
  node.accounts.set(at.deriveSigmaQuoteConfig(paired.mint)[0].toBase58(), { owner: LAUNCHPAD, data: Buffer.alloc(120, 1), lamports: 1 });
  await will("and so is one that is paired with another coin", "owner", askOf("stop-loss", paired, ALL));
  await will("a raise takes no trades of anybody's", "owner", askOf("limit-buy", await coinOf(plain, { market: { launch_mode: { PresaleFixed: {} }, trading_starts_at: u64(0) } }), BUY));
  const listed = await coinOf(plain, { market: { launch_mode: { PresaleWhitelist: {} } } });
  await will("a launch that asks its buyers for proof is bought by its owner", "owner", askOf("limit-buy", listed, BUY));
  check("and sold without it", typeof (await offered(askOf("stop-loss", listed, ALL))) === "object");
  const listedOut = await coinOf(inPool, { market: { launch_mode: { PresaleWhitelist: {} } } });
  check("in the pool nobody is asked for any", typeof (await offered(askOf("limit-buy", listedOut, BUY))) === "object");

  {
    // A large coin's pool takes less while it is large, and that is decided anew as
    // the swap lands: what a trade must bring is counted at the higher fee.
    const big = await coinOf({ program: "2022", legs: "creator", bigRed: false, handed: false, pool: true }, { holds: 1_000_000_000_000n });
    const [pool, bump] = dexAt.deriveDexPool(big.mint);
    const fields = { solReserves: 90_000_000_000_000n, tokenReserves: 200_000_000_000_000n };
    await keep(DEX, pool, "dex", "Pool", {
      token_mint: big.mint, lp_mint: someone(), sol_reserves: u64(fields.solReserves), token_reserves: u64(fields.tokenReserves), lp_supply: u64(1e12),
      fee_bps: 130, graduated: true, creator: big.creator, large_cap: false, auth_bump: 255, bump,
    });
    for (const [kind, sizing] of [["stop-loss", ALL], ["limit-buy", BUY]] as const) {
      const ask = askOf(kind, big, sizing, { levelUsd: kind === "limit-buy" ? 1e6 : 1e-9 });
      const o = await trader.offer(ask);
      const of = kind === "limit-buy" ? quoteDexBuy : quoteDexSell;
      const [now, then] = isCannot(o) ? [0n, 0n] : [of({ ...fields, largeCap: true }, o.pays), of({ ...fields, largeCap: false }, o.pays)];
      check(`a large coin's pool, ${kind}: at its lower fee, and held to what the higher one leaves`, !isCannot(o) && o.brings === now && then < now && o.least === (then * BigInt(10_000 - ask.withinBps)) / 10_000n, { o, now, then });
    }
  }
  // What will pass is waited for.
  await will("a launch that is not open yet waits", "later", askOf("limit-buy", await coinOf(plain, { market: { trading_starts_at: u64(Math.floor(Date.now() / 1000) + 600) } }), BUY));
  await will("one that is between its markets waits", "later", askOf("stop-loss", await coinOf(plain, { market: { status: { Graduated: {} }, finalized: true } }), ALL));
  await settings({ launchpad: true, dex: false });
  await will("no buy is made while the launch market is paused", "later", askOf("limit-buy", coin, BUY));
  check("in the pool one is", typeof (await offered(askOf("limit-buy", graduated, BUY))) === "object");
  /** A sale is tried out, and the program says: paused, or not. */
  const sold = async (c: Coin, says: string[] | null) => {
    node.tried = { err: says && { InstructionError: [2, { Custom: 6_000 }] }, logs: says, units: 200_000 };
    const ask = askOf("stop-loss", c, ALL);
    const offer = await trader.offer(ask);
    const got = isCannot(offer) ? offer : await trader.make(ask, offer);
    node.tried = { err: null, logs: [], units: 200_000 };
    return isCannot(got) ? got.cannot : "made";
  };
  const paused = (by: PublicKey) => [`Program ${by} failed: custom program error: 0x1770`];
  check("a sale is made where the program takes it, and waits where it does not", (await sold(coin, null)) === "made" && (await sold(coin, paused(LAUNCHPAD))) === "later");
  await settings({ launchpad: false, dex: true });
  await will("no buy is made in a pool that is paused", "later", askOf("limit-buy", graduated, BUY));
  check("on the launch market one is", typeof (await offered(askOf("limit-buy", coin, BUY))) === "object");
  check("... and a sale in the pool as the program has it", (await sold(graduated, null)) === "made" && (await sold(graduated, paused(DEX))) === "later");
  await settings();
  node.clockOff = -3_600;
  await will("a node that is an hour behind is not believed", "later", askOf("stop-loss", coin, ALL));
  node.clockOff = null;
  await will("nor one that shows no clock", "later", askOf("stop-loss", coin, ALL));
  node.clockOff = 0;
  rate = null;
  await will("with no dollar rate there is no price", "later", askOf("limit-buy", coin, BUY));
  rate = payUsd;
  oneAnswer = true;
  for (const kind of ["limit-buy", "stop-loss"] as const) await will(`nor where a single source has given one, and only once, ${kind}`, "later", askOf(kind, coin, kind === "limit-buy" ? BUY : ALL));
  oneAnswer = false;
  node.down.add("getMultipleAccounts");
  await will("a node that does not answer is asked again later", "later", askOf("limit-buy", coin, BUY));
  node.down.clear();

  // What there is in the wallet.
  purse(0.02);
  await will("a buy is not made with money that is not there", "owner", askOf("limit-buy", coin, BUY), MONEY_SPENT);
  purse(100 / payUsd + 0.0049);
  const nearly = await trader.offer(askOf("limit-buy", coin, BUY));
  check("one that is short by next to nothing buys with what there is, and leaves the fee", !isCannot(nearly) && nearly.pays === BigInt(Math.round((100 / payUsd + 0.0049) * 1e9)) - 5_000_000n, nearly);
  // (What one trade costs, and not all that a wallet keeps for a fee: so much is there
  // beside each order that waits. And Sigma's own trades are paid for by the wallet, also
  // where Sigma pays for a slide.)
  for (const said of ["0", "0.002", undefined]) {
    if (said !== undefined) process.env.SPOT_ORDERS_FEE_SOL = said;
    const there = Math.round((1_000 / payUsd) * 0.995 * 1e9);
    purse(there / 1e9);
    const tightly = await trader.offer(askOf("limit-buy", coin, { usd: 1_000 }));
    check(`a buy that takes all there is leaves what its trade costs, with ${said ?? "nothing"} set`, !isCannot(tightly) && tightly.pays === BigInt(there) - 5_000_000n, [there, tightly]);
    delete process.env.SPOT_ORDERS_FEE_SOL;
  }
  purse(0.0001);
  await will("a sale needs its network fee", "owner", askOf("stop-loss", coin, ALL));
  const paid = { SPOT_ORDERS_FEE_SOL: "0", SPOT_ORDERS_ENABLED: "1", SPOT_ORDERS_WATCH_ENABLED: "1", SPOT_ORDERS_AUTOFILL_ENABLED: "1" };
  Object.assign(process.env, paid);
  await will("... also where Sigma pays for a slide", "owner", askOf("stop-loss", coin, ALL), "there is no SOL for the network fee");
  for (const name of Object.keys(paid)) delete process.env[name];
  purse(500);
  const nobodys = await coinOf(plain, { holds: null });
  const began = Date.now();
  await will("a sale of what is not there any more is over", "gone", askOf("stop-loss", nobodys, ALL));
  check("and that was looked at twice, a moment apart", Date.now() - began >= 800);
  setTimeout(() => node.accounts.set(nobodys.account.toBase58(), { owner: nobodys.program, data: heldBytes(nobodys.mint, ME, 77n * 1_000_000n), lamports: 1 }), 300);
  const shows = await trader.offer(askOf("stop-loss", nobodys, ALL));
  check("a node that was a little behind shows them the second time", !isCannot(shows) && shows.pays === 77_000_000n, shows);
  const nearlyOut = await coinOf(plain, { market: { real_token_reserves: u64(1_000_000_000) } });
  await will("a launch market with less left than a buy asks for is left to graduate", "price", askOf("limit-buy", nearlyOut, BUY));
  const dust = await coinOf(plain, { holds: 1n });
  await will("what is worth nothing at all is as good as gone", "gone", askOf("stop-loss", dust, ALL));

  // ═════════════════ C. the trade that is signed ═════════════════
  const make = async (ask: TradeAsk): Promise<Signed | Cannot> => {
    const o = await trader.offer(ask);
    if (isCannot(o)) return o;
    return trader.make(ask, o);
  };
  node.tried.units = 200_001;
  node.tries.length = 0;
  const good = await make(askOf("stop-loss", coin, ALL));
  if (isCannot(good)) throw new Error(`nothing to go on with: ${show(good)}`);
  const goodTx = unsignedOf(good.bytes);
  check(
    "it comes with its own name, by which the chain will know it, and the last block that takes it",
    good.ref === `sig:${bs58.encode(goodTx.signatures[0])}` && good.lastBlock === node.lastBlock && good.deadline === null && nacl.sign.detached.verify(goodTx.message.serialize(), goodTx.signatures[0], ME.toBytes()),
    good.ref
  );
  const tried = partsOf(unsignedOf(node.tries[0]).message);
  const [limit, price] = partsOf(goodTx.message).work.map((i) => i.data);
  const limitOf = (units: number) => Buffer.from(ComputeBudgetProgram.setComputeUnitLimit({ units }).data).toString("hex");
  const priceOf = (perUnit: number) => Buffer.from(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: perUnit }).data).toString("hex");
  check("it was tried out first: the same trade, with all the work there is, and nothing offered for it", node.tries.length === 1 && same(tried.trades, partsOf(goodTx.message).trades) && same(tried.work.map((i) => i.data), [limitOf(MOST_COMPUTE), priceOf(0)]));
  check("it asks for the work that took and a third more", limit === limitOf(Math.ceil(200_001 * 1.3) + 10_000));
  check("and offers what the app's own trades offer", price === priceOf(50_000));
  const pays = async (tries: number, paid: number[]) => {
    node.paid = paid;
    const m = await make(askOf("stop-loss", coin, ALL, { tries }));
    return isCannot(m) ? m : partsOf(unsignedOf(m.bytes).message).work[1].data;
  };
  check("each next try offers four times as much", (await pays(1, [])) === priceOf(200_000) && (await pays(2, [])) === priceOf(800_000));
  check("up to the most that a list allows", (await pays(4, [])) === priceOf(MOST_COMPUTE_PRICE) && (await pays(19, [])) === priceOf(MOST_COMPUTE_PRICE) && (await pays(0, [9e9])) === priceOf(MOST_COMPUTE_PRICE));
  check("where others have been paying more, it offers what three in four of them paid less than", (await pays(0, [900_000, 100_000, 300_000, 200_000])) === priceOf(900_000) && (await pays(0, [1, 2, 3, 4])) === priceOf(50_000));
  node.down.add("getRecentPrioritizationFees");
  check("a node that cannot say holds nothing up", (await pays(0, [])) === priceOf(50_000));
  node.down.clear();
  node.paid = [];

  // A wallet that is low on SOL: no more is offered than it can pay, or the trade
  // would never land, and the less so the more it offered.
  const units270 = 200_000 * 1.3 + 10_000;
  const spares = (lamports: number) => priceOf(Math.floor((lamports * 1e6) / units270));
  node.tried.units = 200_000;
  purse(0.0011);
  check("a sale from a wallet that is low on SOL offers what is left over what it has to keep", (await pays(4, [])) === spares(1_100_000 - 5_000 - 890_880) && (await pays(9, [9e9])) === spares(1_100_000 - 5_000 - 890_880), await pays(4, []));
  check("and as much as ever where that is enough", (await pays(0, [])) === priceOf(50_000) && (await pays(1, [])) === priceOf(200_000));
  const askedAfter = node.asked.filter((a) => a.method === "simulateTransaction").at(-1)?.params[1] as { accounts?: { addresses?: string[] } } | undefined;
  check("what the wallet has after the trade is asked for as it is tried out", same(askedAfter?.accounts?.addresses, [ME.toBase58()]), askedAfter);
  purse(500);
  node.after = 890_880 + 270_000;
  check("a buy offers no more than it leaves", (await pays(4, [])) === priceOf(1_000_000));
  node.after = 890_879;
  check("and nothing where it leaves none", (await pays(4, [])) === priceOf(0));
  node.after = null;
  node.tried.units = undefined;
  const guess = await make(askOf("stop-loss", coin, ALL));
  check("nor one that does not say how much work it was", !isCannot(guess) && partsOf(unsignedOf(guess.bytes).message).work[0].data === limitOf(600_000 * 1.3 + 10_000), guess);
  node.tried.units = 1_399_000;
  const most = await make(askOf("stop-loss", coin, ALL));
  check("no trade asks for more work than there is", !isCannot(most) && partsOf(unsignedOf(most.bytes).message).work[0].data === limitOf(MOST_COMPUTE), most);
  node.tried.units = 200_000;

  const makes = async (what: string, no: Cannot["cannot"], ask = askOf("stop-loss", coin, ALL)) => {
    const m = await make(ask);
    check(what, isCannot(m) && m.cannot === no, m);
  };
  doorThere = false;
  await makes("with no key set up nothing is made", "later");
  doorThere = true;
  const own = askOf("stop-loss", coin, ALL);
  const its = await trader.offer(own);
  const copy = isCannot(its) ? null : await trader.make(own, { ...its });
  check("nor of an offer that is not this trader's own", copy !== null && isCannot(copy) && copy.cannot === "later", copy);
  for (const method of ["getLatestBlockhash", "simulateTransaction"]) {
    node.down.add(method);
    await makes(`where ${method} gets no answer, later`, "later");
    node.down.clear();
  }
  node.tried = { err: { InstructionError: [2, { Custom: 6009 }] }, logs: [`Program ${LAUNCHPAD} invoke [1]`, `Program ${LAUNCHPAD} failed: custom program error: 0x1779`], units: 5 };
  await makes("a market that has moved meanwhile is seen when it is tried out, and nothing is signed", "price");
  node.tried = { err: null, logs: [], units: 200_000 };

  for (const [trouble, no] of [["later", "later"], ["refused", "refused"], ["no-right", "refused"], ["wrong", "owner"]] as const) {
    signs = () => ({ ok: false, trouble, said: "x" });
    await makes(`Privy says ${trouble}`, no);
  }
  const other = Keypair.generate();
  const altered = (change: (tx: VersionedTransaction, base64: string) => string) => (base64: string): Said<string> => ({ ok: true, value: change(unsignedOf(base64), base64) });
  const inBase64 = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString("base64");
  const strange: [string, (base64: string) => Said<string>][] = [
    ["what is no transaction", altered(() => "bm8=")],
    ["nothing", altered(() => "")],
    ["the trade without a signature", altered((_tx, base64) => base64)],
    ["one that somebody else signed", altered((tx) => ((tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), other.secretKey)), inBase64(tx)))],
    [
      "another trade, rightly signed",
      altered((tx) => {
        const m = TransactionMessage.decompile(tx.message);
        m.instructions[2].data[9] ^= 1;
        const next = new VersionedTransaction(m.compileToLegacyMessage());
        next.sign([me]);
        return inBase64(next);
      }),
    ],
    ["the trade with something behind it", altered((tx) => (tx.sign([me]), Buffer.concat([Buffer.from(tx.serialize()), Buffer.from([0])]).toString("base64")))],
    ...([
      ["the trade's own signature with another trade behind it", (signed) => (signed[signed.length - 1] ^= 1)],
      ["the trade, as one that two have signed", (signed) => (signed[0] = 2)],
    ] as [string, (signed: Buffer) => unknown][]).map(([what, change]): [string, (base64: string) => Said<string>] => [
      what,
      altered((tx) => {
        tx.sign([me]);
        const signed = Buffer.from(tx.serialize());
        change(signed);
        return signed.toString("base64");
      }),
    ]),
  ];
  for (const [what, says] of strange) {
    signs = says;
    await makes(`what comes back is not used where it is ${what}`, "later");
  }
  signs = honest;
  check("and is where it is the trade", !isCannot(await make(askOf("stop-loss", coin, ALL))));

  // ── The tax on selling an airdrop early ──
  // (A coin with fewer legs: with all of them the page's own taxed sale is a few
  // bytes too long to be sent.)
  const airdrop = await coinOf({ ...plain, legs: "no-team", bigRed: false }, { holds: 1_000_000_000n });
  const claimed = (firstAt: number, out = 0n) =>
    Promise.all([
      keep(LAUNCHPAD, allocationPda(airdrop.mint), "launchpad", "MarketingAllocation", {
        mint: airdrop.mint, founder: someone(), allocation_bps: 500, reserved: u64(1e13), launch_at: u64(1_700_000_000), claim_end: u64(1_900_000_000), window_seconds: 86_400,
        wallet_cap_bps: 100, threshold_wallets: 1, threshold_met: true, snapshot_root: Array(32).fill(0), total_points: u64(1), participant_count: 1, snapshot_version: 1,
        snapshot_at: u64(1), total_claimed: u64(1e9), claimant_count: 1, settled: false, vault_bump: 255, bump: 255,
      }),
      keep(GOLD, paperHandsRowPda(airdrop.mint, ME), "gold", "PaperHandsRow", {
        mint: airdrop.mint, wallet: ME, claimed: u64(1_000_000_000), first_claim_at: u64(firstAt), last_outflow_at: u64(out > 0n ? Math.floor(Date.now() / 1000) - 60 : 0),
        window_outflow: u64(out), prepaid_excess: u64(0), bump: 255,
      }),
    ]);
  const sells = (pct: number) => askOf("take-profit", airdrop, { pct });
  const today = Math.floor(Date.now() / 1000) - 3_600;
  await claimed(today);
  await makes("a sale that owes the tax on an airdrop is its owner's to agree to", "owner", sells(50));
  const free = await make(sells(20));
  check("one within what may be sold freely is made", !isCannot(free), free);
  const asOwner = await pressed(() => page.curve.sell(airdrop.mint, 500_000_000n, { minSolOut: 1n }));
  check("(the page pays the tax in front of such a sale, with its owner there)", "message" in asOwner && partsOf(asOwner.message).trades.length === 2, asOwner);
  await claimed(today, 150_000_000n);
  await makes("what has gone out already counts", "owner", sells(20));
  await claimed(Math.floor(Date.now() / 1000) - 8 * 86_400);
  const over = await make(sells(100));
  check("and once that time is over, all of it is", !isCannot(over), over);
  await claimed(today);
  const buys = await make(askOf("limit-buy", airdrop, BUY));
  check("a buy owes none", !isCannot(buys), buys);

  // ═════════════════ D. sent, and looked for ═════════════════
  node.sent.length = 0;
  await trader.send(good);
  check("what is sent is what was signed, and it is not tried out again", node.sent.length === 1 && node.sent[0].bytes === good.bytes && (node.sent[0].how as { skipPreflight?: boolean }).skipPreflight === true, node.sent);
  node.down.add("sendTransaction");
  await trader.send(good);
  node.down.clear();
  check("a node that does not take it throws nothing", true);

  const land = async () => trader.mayLand(good);
  node.status = null;
  node.height = node.lastBlock;
  check("until its last block has passed it may land", (await land()) === true);
  node.height = node.lastBlock + 1;
  node.asked.length = 0;
  check("after it, and with no trace of it, it never will", (await land()) === false);
  check("... and that is what the chain has settled for good, and all of its history", node.asked.some((a) => a.method === "getEpochInfo" && show(a.params).includes("finalized")) && node.asked.some((a) => a.method === "getSignatureStatuses" && show(a.params).includes('"searchTransactionHistory":true')), node.asked);
  node.status = { confirmationStatus: "confirmed", err: null };
  check("one that is there has landed", (await land()) === true);
  node.status = { confirmationStatus: "processed", err: null };
  check("in a block that is still voted on it may", (await land()) === true);
  node.status = null;
  node.down.add("getEpochInfo");
  check("of what cannot be asked nobody can say", (await land()) === null);
  node.down.clear();
  check("nor of a trade of another chain", (await trader.mayLand({ ...good, ref: `tx:0x${"1".repeat(64)}` })) === null && (await trader.mayLand({ ...good, lastBlock: null })) === null);

  // ── What its owner sold by hand meanwhile ──
  const name = () => bs58.encode(nacl.randomBytes(64));
  type Form = "legacy" | "table" | "newer";
  /** As a node gives one. `had` and `amount`: what was in the coin's account before it
   *  and after it. Null: there was none. */
  const left = (of: Coin, amount: bigint | null, form: Form = "legacy", balances: object = {}, had: bigint | null = 7n) => {
    const fromTable = form === "table";
    const keys = [ME, ...(fromTable ? [] : [of.account]), someone()].map(String);
    const row = (accountIndex: number, mint: PublicKey, units: bigint) => ({ accountIndex, mint: String(mint), owner: String(ME), programId: String(of.program), uiTokenAmount: { amount: String(units), decimals: 6, uiAmount: 0, uiAmountString: "0" } });
    const its = (units: bigint | null) => [row(0, someone(), 1n), ...(units === null ? [] : [row(fromTable ? 2 : 1, of.mint, units)])];
    return {
      slot: 1, blockTime: 1, version: { legacy: "legacy", table: 0, newer: 1 }[form],
      meta: {
        err: null, fee: 5_000, innerInstructions: [], logMessages: [], preBalances: keys.map(() => 1).concat(fromTable ? [1, 1] : []), postBalances: [], computeUnitsConsumed: 1,
        preTokenBalances: its(had),
        postTokenBalances: its(amount),
        loadedAddresses: { writable: fromTable ? [String(of.account)] : [], readonly: fromTable ? [String(someone())] : [] },
        ...balances,
      },
      transaction: {
        signatures: [name()],
        message: { accountKeys: keys, header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 }, recentBlockhash: node.blockhash, instructions: [], ...(form === "newer" ? { transactionConfig: {} } : {}), ...(fromTable ? { addressTableLookups: [{ accountKey: String(someone()), writableIndexes: [0], readonlyIndexes: [1] }] } : {}) },
      },
    };
  };
  /** One that names the account, and has to do with no tokens at all. */
  const names = (form: Form) => left(coin, null, form, { preTokenBalances: [], postTokenBalances: [] });
  /** Newest first: what each left in the account, and which of them failed. */
  function lived(steps: (bigint | null | "failed" | "unread" | "table" | object)[]): string[] {
    node.history = steps.map((step) => ({ signature: name(), err: step === "failed" ? { InstructionError: [0, "Custom"] } : null }));
    node.transactions = new Map(node.history.flatMap(({ signature }, i): [string, unknown][] => {
      const step = steps[i];
      if (step === "unread") return [];
      if (typeof step === "object" && step !== null) return [[signature, step]];
      return [[signature, step === "table" ? left(coin, 250_000_000n, "table") : left(coin, step === "failed" ? 1n : (step as bigint | null))]];
    }));
    return node.history.map((h) => h.signature);
  }
  const since = (signature: string | null, over: Partial<OrderRecord> = {}) => trader.heldSince(orderOf("limit-buy", coin.mint, { fillRef: signature && `sig:${signature}`, ...over }));
  let path = lived([400_000_000n, "failed", 1_200_000_000n, 300_000_000n, 1_000_000_000n, 50_000_000n]);
  check("the fewest and the most that were held at any moment since the buy, and what is held now, in whole tokens", same(await since(path[4]), { least: 300, most: 1_200, now: 400 }), await since(path[4]));
  check("counted from the buy itself", same(await since(path[2]), { least: 400, most: 1_200, now: 400 }) && same(await since(path[0]), { least: 400, most: 400, now: 400 }));
  path = lived([1_000_000_000n, 0n, 1_000_000_000n]);
  check("tokens that went away and came back are seen to have been away", same(await since(path[2]), { least: 0, most: 1_000, now: 1_000 }), await since(path[2]));
  path = lived(["table", 900_000_000n]);
  check("in a transaction that takes its accounts from a table as well", same(await since(path[1]), { least: 250, most: 900, now: 250 }), await since(path[1]));
  path = lived([null, 900_000_000n]);
  check("an account that was closed held nothing", same(await since(path[1]), { least: 0, most: 900, now: 0 }), await since(path[1]));
  // What its owner trades with another app is mostly written in the newer form.
  path = lived([700_000_000n, left(coin, 0n, "newer"), 900_000_000n]);
  check("one of a newer form than the library reads is read as any other", same(await since(path[2]), { least: 0, most: 900, now: 700 }), await since(path[2]));
  path = lived([left(coin, null, "newer"), 900_000_000n]);
  check("... and one of it that closed the account", same(await since(path[1]), { least: 0, most: 900, now: 0 }), await since(path[1]));
  path = lived([left(coin, 5n, "newer", { postTokenBalances: null }), 900_000_000n]);
  check("where a node has not kept what was held, that is not taken for nothing: nobody can say", (await since(path[1])) === null, await since(path[1]));
  for (const nothing of [{ postTokenBalances: undefined }, { preTokenBalances: undefined }, { preTokenBalances: null }]) {
    path = lived([left(coin, null, "newer", nothing), 900_000_000n]);
    check(`... nor where it says nothing of it: ${Object.keys(nothing)}`, (await since(path[1])) === null, await since(path[1]));
  }
  // Anybody's transaction can name it, a payment between two others for instance.
  for (const form of ["legacy", "table", "newer"] as const) {
    path = lived([names(form), 900_000_000n]);
    check(`one that only names the account took nothing out of it: ${form}`, same(await since(path[1]), { least: 900, most: 900, now: 900 }), await since(path[1]));
    path = lived([names(form), 700_000_000n, names(form), names(form), 1_000_000_000n, names(form), 900_000_000n]);
    check(`... wherever it stands: ${form}`, same(await since(path[6]), { least: 700, most: 1_000, now: 700 }), await since(path[6]));
    path = lived([names(form), 0n, names(form), 900_000_000n]);
    check(`... and what had really gone is gone all the same: ${form}`, same(await since(path[3]), { least: 0, most: 900, now: 0 }), await since(path[3]));
  }
  path = lived([left(coin, null, "legacy", {}, null), 900_000_000n]);
  check("nor did one that has to do with other tokens, and not with those", same(await since(path[1]), { least: 900, most: 900, now: 900 }), await since(path[1]));
  path = lived([800_000_000n, names("legacy")]);
  check("where the buy's own does not say what it left there, nobody can say", (await since(path[1])) === null, await since(path[1]));
  path = lived([left(coin, 5n, "newer", { preBalances: [1, 1] }), 900_000_000n]);
  check("nor where it counts the accounts in another way than they are given in", (await since(path[1])) === null, await since(path[1]));
  path = lived([left(graduated, 5n, "newer"), 900_000_000n]);
  check("nor of one that this account is not in", (await since(path[1])) === null, await since(path[1]));
  path = lived(["unread", 900_000_000n]);
  check("where one of them cannot be read, nobody can say", (await since(path[1])) === null);
  check("nor where the buy is not among them yet", (await since(name())) === null);
  path = lived(Array.from({ length: 51 }, () => 900_000_000n));
  check("one with more behind it than is read can never be told, and that is said: it is no node that does not answer", (await since(path[50])) === "never", await since(path[50]));
  check("... and the last that is read is", same(await since(path[49]), { least: 900, most: 900, now: 900 }), await since(path[49]));
  const together = { now: 0, most: 0 };
  node.takes = async () => {
    together.most = Math.max(together.most, (together.now += 1));
    await new Promise((go) => setImmediate(go));
    together.now -= 1;
  };
  await since(path[49]);
  node.takes = null;
  check("... five at a time", together.most === 5 && together.now === 0, together);
  check("... and never from what was kept of an earlier answer", [...node.stored].join() === "no-store", [...node.stored]);
  check("nor can one that has no name here, or no wallet", (await since(null)) === "never" && (await since(path[1], { wallet: null })) === "never" && (await since(null, { fillRef: `tx:0x${"1".repeat(64)}` })) === "never");
  for (const method of ["getSignaturesForAddress", "getTransaction"]) {
    path = lived([800_000_000n, 900_000_000n]);
    node.down.add(method);
    check(`nor where the node does not answer: ${method}`, (await since(path[1])) === null);
    node.down.clear();
    check(`... and at the next look it can: ${method}`, same(await since(path[1]), { least: 800, most: 900, now: 800 }));
  }
  node.busy.add("getTransaction");
  check("nor where it has no time for it", (await since(path[1])) === null);
  node.busy.clear();
  // It has no answer once, or twice.
  const asks = () => node.asked.filter((a) => a.method === "getTransaction").length;
  for (const stumble of ["busy", "none", "down"] as const) {
    path = lived([800_000_000n, 900_000_000n]);
    node.stumbles = [stumble, stumble];
    node.asked.length = 0;
    check(`a node that has no answer for one is asked again: ${stumble}`, same(await since(path[1]), { least: 800, most: 900, now: 800 }) && asks() === 4, [await since(path[1]), asks()]);
  }
  path = lived([900_000_000n]);
  node.stumbles = ["busy", "none", "down"];
  const [realTimer, pauses] = [globalThis.setTimeout, [] as (number | undefined)[]];
  globalThis.setTimeout = ((go: () => void, ms?: number, ...rest: unknown[]) => (pauses.push(ms), realTimer(go, ms, ...rest))) as typeof setTimeout;
  check("... three times in all", same(await since(path[0]), { least: 900, most: 900, now: 900 }) && node.stumbles.length === 0);
  globalThis.setTimeout = realTimer;
  // (The first is the time that all of it has.)
  check("... and later each time", pauses.join() === "5000,400,800,1600", pauses);
  node.stumbles = ["busy", "busy", "busy", "busy", "busy"];
  check("... and no more than that", (await since(path[0])) === null && node.stumbles.length === 1, node.stumbles);
  node.stumbles = ["hangs", "hangs"];
  const askedAt = performance.now();
  check("one that never answers is given up within its time", (await since(path[0])) === null && performance.now() - askedAt < 6_000, performance.now() - askedAt);
  // (Longer than the wait before one is asked for again.)
  await new Promise((go) => setTimeout(go, 600));
  check("... and that question with it, and nobody asks again", node.hung.length === 1 && node.hung[0].aborted && node.stumbles.length === 1, [node.hung.map((h) => h.aborted), node.stumbles]);
  node.stumbles = [];

  // ═════════════════ E. why the chain would not take it ═════════════════
  const failed = (by: PublicKey, code: number) => [`Program ${by} invoke [1]`, "Program log: x", `Program ${by} failed: custom program error: 0x${code.toString(16)}`];
  const custom = { InstructionError: [2, { Custom: 1 }] };
  const errors = (idl: Described, name: string) => (idl as unknown as { errors: { code: number; name: string }[] }).errors.find((e) => e.name === name)!.code;
  const called = (by: PublicKey, code: number, caller: PublicKey) => [...failed(by, code), `Program ${caller} failed: custom program error: 0x${code.toString(16)}`];
  const says: [string, unknown, string[] | null, Cannot["cannot"]][] = [
    ...(["SlippageExceeded", "InsufficientCurveTokens", "SellWorthNothing", "MinTokensOutZero"] as const).map((n): [string, unknown, string[], "price"] => [`the launchpad's ${n}`, custom, failed(LAUNCHPAD, errors(launchpadIdl, n)), "price"]),
    ...(["ZeroOutput", "SlippageExceeded", "InsufficientLiquidity"] as const).map((n): [string, unknown, string[], "price"] => [`the pool's ${n}`, custom, failed(DEX, errors(dexIdl, n)), "price"]),
    ...(["Paused", "NotActive", "AlreadyGraduated", "BigRedVaultMissing", "TradingNotOpen", "GoldAccountsMissing", "TeamWalletMissing", "SplitMissing", "FeeVaultMissing", "FeeVaultTopUpExceedsProceeds", "HandoffAccountsMissing"] as const).map((n): [string, unknown, string[], "later"] => [`the launchpad's ${n}`, custom, failed(LAUNCHPAD, errors(launchpadIdl, n)), "later"]),
    ...(["Paused", "NotGraduated", "BadCreatorAccount", "BadReferrerAccount", "GoldAccountsMissing", "TeamWalletMissing", "SplitMissing", "FeeVaultMissing", "FeeVaultTopUpExceedsProceeds"] as const).map((n): [string, unknown, string[], "later"] => [`the pool's ${n}`, custom, failed(DEX, errors(dexIdl, n)), "later"]),
    ["NotWhitelisted", custom, failed(LAUNCHPAD, errors(launchpadIdl, "NotWhitelisted")), "owner"],
    ["the tax on selling an airdrop early", custom, called(GOLD, errors(goldIdl, "PaperHandsTaxDue"), LAUNCHPAD), "owner"],
    ["the hook's own no, and not the number of whoever called it", custom, [...failed(GOLD, 6_009), `Program ${TOKEN_2022_PROGRAM_ID} failed: custom program error: 0x1779`, `Program ${LAUNCHPAD} failed: custom program error: 0x1779`], "owner"],
    // What has no reason of Sigma's own is not known to last: the node may be behind.
    ...[TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, new PublicKey("11111111111111111111111111111111")].map((by): [string, unknown, string[], "later"] => [`fewer of them there than a moment ago, by ${by.toBase58().slice(0, 8)}`, custom, called(by, 1, LAUNCHPAD), "later"]),
    ["an account that this node does not have yet", custom, failed(LAUNCHPAD, 3_012), "later"],
    ["... nor for the pool", custom, failed(DEX, 3_012), "later"],
    ["a program that failed without a number", { InstructionError: [2, "ProgramFailedToComplete"] }, [`Program ${LAUNCHPAD} failed: Program failed to complete`], "later"],
    ["a program that is not ours", custom, failed(someone(), errors(launchpadIdl, "SlippageExceeded")), "later"],
    ["no logs at all", custom, null, "later"],
    ["BlockhashNotFound", "BlockhashNotFound", [], "later"],
    ["a word that is new", "SomethingElse", null, "later"],
    ["no such wallet", "AccountNotFound", [], "later"],
    ["no money for the fee", "InsufficientFundsForFee", [], "owner"],
    ["no money for the wallet's own rent", { InsufficientFundsForRent: { account_index: 0 } }, [], "owner"],
    ["none for another account's", { InsufficientFundsForRent: { account_index: 1 } }, [], "later"],
  ];
  for (const [what, err, logs, no] of says) check(`${what}: ${no}`, whyNot(err, logs).cannot === no, whyNot(err, logs));

  // ═════════════════ F. what a coin is, for its list ═════════════════
  const reader = createCoinReader({ sol: async () => (rate === null ? { ok: false, detail: "none" } : { ok: true, usd: rate }), eth: async () => ({ ok: false, detail: "none" }) });
  const read = async (...coins: string[]) => {
    const got = await reader.read(coins.map((address) => ({ chain: "solana" as const, address })));
    return coins.map((address) => got.get(`solana:${address}`)!);
  };
  const facts = { decimals: 6, payDecimals: 9, payUsd, curve: true, buys: true, pool: "dex", program: TOKEN_2022_PROGRAM_ID.toBase58() };
  const old = await coinOf({ ...plain, program: "legacy" });
  const opensLater = await coinOf(plain, { market: { trading_starts_at: u64(Math.floor(Date.now() / 1000) + 600) } });
  const unknown = await coinOf({ ...plain, program: "2022" }, { hook: someone() });
  const [a, b, c, d, e, f, g, h, i] = await read(...[coin, graduated, old, listed, listedOut, opensLater, paired, unknown].map((x) => x.mint.toBase58()), "abc");
  check("a coin on its launch market trades there, and in the pool from the day it graduates", same(a, { ok: true, facts }), a);
  check("one in the pool trades there only", same(b, { ok: true, facts: { ...facts, curve: false } }), b);
  check("each by its own token program", c.ok && c.facts.program === TOKEN_PROGRAM_ID.toBase58(), c);
  check("one with a list of buyers is sold and not bought, until it is in the pool", d.ok && !d.facts.buys && e.ok && e.facts.buys, { d, e });
  check("one that is not open yet can be on a list already", f.ok, f);
  check("a paired one, one with a strange hook and what is no coin are not ours", [g, h, i].every((x) => !x.ok && x.why === "not-ours"), { g, h, i });
  node.asked.length = 0;
  const many = await read(...Array.from({ length: 25 }, () => someone().toBase58()), coin.mint.toBase58());
  check("more than one call holds are asked for in two, and each gets its own answer", node.asked.filter((x) => x.method === "getMultipleAccounts").length === 2 && many.slice(0, 25).every((x) => !x.ok && x.why === "not-ours") && many[25].ok);
  for (const [what, go] of [["the node does not answer", () => void node.down.add("getMultipleAccounts")], ["its clock is behind", () => void (node.clockOff = -3_600)], ["there is no dollar rate", () => void (rate = null)]] as const) {
    go();
    const [x] = await read(coin.mint.toBase58());
    check(`nothing is said of a coin while ${what}`, !x.ok && x.why === "unread", x);
    node.down.clear();
    node.clockOff = 0;
    rate = payUsd;
  }

  check("nothing was asked of anybody else", turnedAway.length === 0, turnedAway);
  finished = true;
  print(`trade on Solana: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

void main().catch((e) => {
  print("FAIL the check threw:", e);
  process.exit(1);
});
