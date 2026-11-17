/**
 * Fee sharing — the localnet proof (founder decisions 2026-11-15).
 *
 * `create_fee_sharing_config` (sigma_fee_sharing) hands a split SOL market's
 * WHOLE creator leg — dev + team + holders, 50 bps of the trade on the curve,
 * the gross 50 of the standard tier on the AMM — to ["sharing-config", mint],
 * an account that is its own vault. The handover is one transaction: the fee
 * program writes the config (the creator alone, 10,000 bps, unlocked) and CPIs
 * the launchpad's `hand_over_creator_fees` with the config PDA as signer, which
 * writes ["creator_handoff", mint], sets the sentinel in the market's
 * BigRedState (`buyback_bps = u16::MAX`), pre-funds both venues'
 * ["fee_vault", config] to the rent floor, and — on a migrated market —
 * repoints the pool's creator through a nested CPI to the DEX.
 * `update_fee_shares_v2` writes the share list exactly once (that write is the
 * lock); `distribute_creator_fees_v2` is permissionless.
 *
 * Pinned here, to the lamport:
 *   1. the create: config, record, sentinel, both vaults; who may; only once;
 *   2. the curve after handover, buy and sell; INSIDE the launch's Golden
 *      Hour the whole creator leg is waived (second-round decision 2: the
 *      config's vault receives 0, the buyer pays / the seller receives
 *      exactly that leg more, Sigma's and the LP legs unchanged), it lands
 *      whole again outside the hour, and a market with no hour never waives
 *      — on the curve and on the AMM; the refusals when the record or the
 *      vault is left out (in the hour too); an un-handed-over market trading
 *      on the old account list;
 *   3. Big Red and pairing refused after handover; handover refused under an
 *      enabled Big Red and on a pair market;
 *   4. distribute before the lock; the one-shot lock; every bad list;
 *   5. ten shareholders: floors, dust, deferral, later payment, hard errors;
 *   6. graduation: handed over BEFORE migrate and AFTER migrate; the DEX's
 *      `set_pool_creator` guard;
 *   7. compute units and transaction sizes (printed after the run);
 *   8. the sequences an audit (2026-11-15) found unproven: the lock and a
 *      ten-holder distribution over DEX-swept fees; a Big Red pot reclaimed
 *      after the handover; the OLD vaults (creator, team, Gold holders)
 *      claimed after it, on both venues; a handover at Graduated-but-not-
 *      migrated; the large-cap tier; create + lock in ONE transaction; and
 *      the lock refused by name (AdminNotPayable, 6011) when the admin's
 *      wallet is empty and someone else pays the transaction fee.
 *
 * ── THE REMAINING-ACCOUNTS CONTRACT OF A HANDED-OVER MARKET ──
 * Curve `buy` / `sell`: the composite hook's accounts and ["split", mint]
 * exactly as before (`find_gold_route` / `SplitMissing` are untouched), plus
 * ["creator_handoff", mint] (read-only) and the launchpad's
 * ["fee_vault", config] (writable). The team's and the creator's fee vaults
 * are no longer needed. Without the record → `HandoffAccountsMissing` (6119);
 * without the vault → `FeeVaultMissing` (6103).
 * DEX `swap`: the NAMED `creator` slot is the config (it IS `pool.creator`),
 * the hook's accounts, and the DEX's ["fee_vault", config] (writable). The
 * split and the team's vault may ride and are ignored.
 * `migrate`: the appended, required `creator_handoff` slot — on every market.
 * `init_quote_config`: UNCHANGED — its nine accounts, as deployed. A handed-
 * over market refuses it anyway, in the system program: the handover leaves a
 * `NativeQuoteLock` at ["quote_vault", mint], the account it must `init`.
 *
 * Run alone:  LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/fee-sharing.ts
 * Uses the fee-split.ts shape: IDLs from target/idl, never anchor.workspace;
 * the Config singletons claimed only if nobody has, with the shared authority.
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ACCOUNT_SIZE,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  AuthorityType,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getMintLen,
  setAuthority,
} from "@solana/spl-token";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultPda, pushFeeVaults } from "./lib/fee-vaults";
import { buyToReach, ceilBps, isLargeCap, lineSolReserves, mintSupply } from "./lib/dex-tier";

// One commitment for every read, write and preflight — see tests/gold.ts.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;
const TX = { commitment: "confirmed" as const, preflightCommitment: "confirmed" as const };

// Every id is read out of the IDL the build wrote — never pasted.
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const launchpadIdl = loadIdl("sigma_launchpad");
const dexIdl = loadIdl("sigma_dex");
const goldIdl = loadIdl("sigma_gold");
const feeIdl = loadIdl("sigma_fee_sharing");
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const dex = new anchor.Program(dexIdl as anchor.Idl, provider);
const gold = new anchor.Program(goldIdl as anchor.Idl, provider);
const feeSharing = new anchor.Program(feeIdl as anchor.Idl, provider);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);
const GOLD_ID = new PublicKey(goldIdl.address);
const FEE_SHARING_ID = new PublicKey(feeIdl.address);
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;
const goldAccount = gold.account as unknown as Fetchable;
const feeAccount = feeSharing.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const LP_FEE_BPS = 20; // mirrors sigma-launchpad::LP_FEE_BPS
const TREASURY_FEE_BPS = 60; // mirrors sigma-launchpad::TREASURY_FEE_BPS
const BPS_DENOMINATOR = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
const NO_GOLD_HOUR = 255; // mirrors sigma-launchpad::NO_GOLD_HOUR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const QUOTE_DECIMALS = 9; // mirrors sigma-launchpad::QUOTE_DECIMALS_SUPPORTED
const HANDED_OVER_SENTINEL = 65_535; // local — u16::MAX, sigma-launchpad's BIG_RED_HANDED_OVER_SENTINEL (the gate reads integer arithmetic only)
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const STD_HOUSE_FEE_BPS = 60; // mirrors sigma-dex::STD_HOUSE_FEE_BPS
const SPLIT_LEG_BPS = 50; // mirrors sigma-dex::SPLIT_LEG_BPS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
const CONFIG_SPACE = 1024; // mirrors sigma-fee-sharing::CONFIG_SPACE
const CONFIG_VERSION = 1; // mirrors sigma-fee-sharing::CONFIG_VERSION
const STATUS_ACTIVE = 0; // mirrors sigma-fee-sharing::STATUS_ACTIVE
const MAX_SHAREHOLDERS = 10; // mirrors sigma-fee-sharing::MAX_SHAREHOLDERS
const SHARE_BPS = 10_000; // mirrors sigma-fee-sharing::BPS
const HANDOFF_ACCOUNT_SIZE = 73; // local — CreatorHandoff: 8 + 32 mint + 32 recipient + 1 bump
const NATIVE_QUOTE_LOCK_SIZE = 41; // local — NativeQuoteLock: 8 + 32 mint + 1 bump

/* ── fixture numbers ── */
const SOL_IN = 10_000_000_000n; // local — 10 SOL: fee 130,000,000 → creator leg 50,000,000, exactly
const CU_LIMIT = 800_000; // local — launchpad → Token-2022 → the composite gold hook is past the 200k default
const GRADUATION_BUY_LAMPORTS = 10_000_000_000n; // local — 10 SOL per step toward the graduation threshold
const GRADUATION_STEPS = 9; // local — 9 × ~9.87 SOL net clears the 85 SOL threshold with room
const AMM_SWAP_LAMPORTS = 1_000_000_000n; // local — 1 SOL: gross creator leg 5,000,000 · house 6,000,000 · lp 2,000,000
const HOUR_BOUNDARY_MARGIN_SECONDS = 75; // local — if the clock is this close to the top of the hour, wait for the next one
const DEX_HOUR_BOUNDARY_MARGIN_SECONDS = 150; // local — the same, for the pool spec: the hour is frozen at the handover, so graduate → init_pool → migrate run between choosing it and measuring it
const PACKET_DATA_SIZE = 1232; // local — the wire limit of one transaction (web3.js PACKET_DATA_SIZE)
const MAX_COMPUTE_UNITS = 1_400_000; // local — the per-transaction compute ceiling
// local — ten shares that sum to 10,000 and leave dust on any amount that is not a multiple of 10,000 (the last is 1 bps)
const TEN_SHARES: number[] = [3333, 1667, 1111, 1111, 1111, 1111, 333, 111, 111, 1];
const TOKEN_HOLDER_INDEX = 2; // local — the 1,111-bps shareholder who turns its wallet into a token account (program-owned)
const EMPTY_HOLDER_INDEX = 9; // local — the 1-bps shareholder who empties its wallet (its cut is below the rent floor)
const SMALL_BUY_LAMPORTS = 100_000_000n; // local — 0.1 SOL: fee 1,300,000 → creator leg 500,000, under the 890,880 rent-exempt minimum of a bare wallet
const LARGE_CREATOR_FEE_BPS = 5; // mirrors sigma-dex::LARGE_CREATOR_FEE_BPS
const LARGE_HOUSE_FEE_BPS = 5; // mirrors sigma-dex::LARGE_HOUSE_FEE_BPS
const LARGE_LP_FEE_BPS = 20; // mirrors sigma-dex::LARGE_LP_FEE_BPS
const SOLD_OUT_MAX_BUYS = 12; // local — a ceiling on the buys that carry a curve to sellout (nine 10-SOL buys do it from empty)

/* ── PDA helpers (mirror the programs' seeds) ── */
const seed = (s: string) => Buffer.from(s);
const pdaOf = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId)[0];
// sigma-launchpad
const lp = (seeds: (Buffer | Uint8Array)[]) => pdaOf(seeds, LAUNCHPAD_ID);
const lpConfig = lp([seed("config")]);
const marketPda = (mint: PublicKey) => lp([seed("market"), mint.toBuffer()]);
const vaultTokenPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer()]);
const vaultAuthPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer(), seed("auth")]);
const bigRedVaultPda = (mint: PublicKey) => lp([seed("bigred"), mint.toBuffer()]);
const bigRedStatePda = (mint: PublicKey) => lp([seed("bigred_state"), mint.toBuffer()]);
const bigRedQuoteVaultPda = (mint: PublicKey) => lp([seed("bigred_vault"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => lp([seed("quote"), mint.toBuffer()]);
const quoteVaultPda = (mint: PublicKey) => lp([seed("quote_vault"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) => lp([seed("contribution"), market.toBuffer(), user.toBuffer()]);
const splitPda = (mint: PublicKey) => lp([seed("split"), mint.toBuffer()]);
/** ["creator_handoff", mint] — the launchpad's record that the leg is handed over, and to whom. */
const handoffPda = (mint: PublicKey) => lp([seed("creator_handoff"), mint.toBuffer()]);
// sigma-gold (the composite hook)
const goldConfigPda = (mint: PublicKey) => pdaOf([seed("gold"), mint.toBuffer()], GOLD_ID);
const goldVaultPda = (mint: PublicKey) => pdaOf([seed("gold_vault"), mint.toBuffer()], GOLD_ID);
const goldExtraMetasPda = (mint: PublicKey) => pdaOf([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID);
/** ["holder", mint, wallet] — one enrolled holder's row. */
const goldHolderPda = (mint: PublicKey, owner: PublicKey) => pdaOf([seed("holder"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);
// sigma-dex
const dexPda = (seeds: (Buffer | Uint8Array)[]) => pdaOf(seeds, DEX_ID);
const dexConfig = dexPda([seed("config")]);
const poolPda = (mint: PublicKey) => dexPda([seed("pool"), mint.toBuffer()]);
const lpMintPda = (mint: PublicKey) => dexPda([seed("lp_mint"), mint.toBuffer()]);
const poolQuotePda = (mint: PublicKey) => dexPda([seed("pool_quote"), mint.toBuffer()]);
// sigma-fee-sharing
/** ["sharing-config", mint] — the config, which is also the vault. */
const configPda = (mint: PublicKey) => pdaOf([seed("sharing-config"), mint.toBuffer()], FEE_SHARING_ID);

/* ── actors ── */
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // Config.authority when this file claims a singleton — shared, see tests/lib
let platformTreasury = Keypair.generate().publicKey; // reconciled against the config in before()
let dexTreasury = Keypair.generate().publicKey; // likewise, against the DEX config
/** Pays for every permissionless `distribute`, so no shareholder's balance carries a transaction fee. */
const cranker = Keypair.generate();
const stranger = Keypair.generate();
/** A classic SPL mint with its authorities burned: the pair asset of the quote fixtures, and the mint of the token account a shareholder turns into. */
let plainMint: PublicKey;

/* ── utilities ── */
async function fund(pk: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
/** The clock the programs read (`Clock::get`), not the host's. */
async function chainNow(): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  assert.ok(info, "clock sysvar missing");
  return Number(info!.data.readBigInt64LE(32));
}
const hourOf = (unix: number) => Math.floor((((unix % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
/** The hour that ended most recently: the clock is outside it by under an hour and cannot re-enter it. */
const hourJustEnded = (now: number) => (hourOf(now) + 23) % 24;
/** The one SplitPaid of a trade, as numbers — the hour's report on a handed-over market. */
function splitPaidOf(program: anchor.Program, logs: string[]) {
  const evs = named(eventsOf(program, logs), "SplitPaid");
  assert.lengthOf(evs, 1, "exactly one SplitPaid");
  const d = evs[0].data;
  return { team: bigField(d, "team"), dev: bigField(d, "dev"), holders: bigField(d, "holders"), waived: bigField(d, "waived") };
}
/** An hour the clock cannot reach during this suite. */
const farHour = (now: number) => (hourOf(now) + 12) % 24;
/** Wait until the clock is comfortably inside an hour, then return that hour. */
async function settledHour(margin: number = HOUR_BOUNDARY_MARGIN_SECONDS): Promise<number> {
  for (;;) {
    const now = await chainNow();
    if (now % SECONDS_PER_HOUR < SECONDS_PER_HOUR - margin) return hourOf(now);
    await new Promise((r) => setTimeout(r, 2_000));
  }
}
const big = (v: BN | number | bigint) => BigInt(v.toString());
const lamportsOf = async (addr: PublicKey) => BigInt(await connection.getBalance(addr, "confirmed"));
/** The rent-exempt floor of a 0-byte account — what both fee vaults are pre-funded to by the handover. */
const rentFloor = async () => BigInt(await connection.getMinimumBalanceForRentExemption(0));
const rentOf = async (bytes: number) => BigInt(await connection.getMinimumBalanceForRentExemption(bytes));
/** `vault_rent_top_up` — see tests/fee-split.ts. */
const topUpOf = (floor: bigint, before: bigint, amount: bigint) => (amount > 0n && floor > before + amount ? floor - before - amount : 0n);
const vaultOf = (recipient: PublicKey, programId: PublicKey = LAUNCHPAD_ID) => feeVaultPda(recipient, programId);
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
/** Claim a program singleton only if nobody has — see tests/fee-split.ts for the race this shape survives. */
async function claimSingleton(addr: PublicKey, init: () => Promise<unknown>, what: string) {
  const seen = async (c: "processed" | "confirmed") => (await connection.getAccountInfo(addr, c)) !== null;
  if (!(await seen("processed"))) {
    try {
      await init();
    } catch (e) {
      if (!(await seen("processed"))) throw e; // a genuine failure, not a lost race
    }
  }
  for (let i = 0; i < 50 && !(await seen("confirmed")); i++) await new Promise((r) => setTimeout(r, 200));
  assert.isTrue(await seen("confirmed"), `${what} (${addr.toBase58()}) never confirmed`);
}
const ataOf = (mint: PublicKey, owner: PublicKey, programId = TOKEN_2022_PROGRAM_ID) =>
  getAssociatedTokenAddressSync(mint, owner, true, programId);
async function tokenBal(addr: PublicKey, programId = TOKEN_2022_PROGRAM_ID): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", programId)).amount;
  } catch {
    return 0n;
  }
}

type Sent = { sig: string; fee: bigint; logs: string[]; cu: number; size: number };
/** One transaction, signers[0] paying the fee. Returns what the validator
 *  charged, the logs, the compute units it consumed and the wire size it had
 *  — the last two are §7's evidence. */
async function send(ixs: TransactionInstruction[], signers: Keypair[], o: { budget?: boolean } = {}): Promise<Sent> {
  const tx = new Transaction();
  if (o.budget !== false) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }));
  tx.add(...ixs);
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  const size = tx.serialize().length;
  let fee: bigint | null = null;
  let logs: string[] = [];
  let cu = 0;
  for (let i = 0; i < 10 && fee === null; i++) {
    const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t?.meta) {
      fee = BigInt(t.meta.fee);
      logs = t.meta.logMessages ?? [];
      cu = Number(t.meta.computeUnitsConsumed ?? 0);
    } else await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(fee !== null, "the transaction's fee is readable");
  assert.isTrue(cu > 0, "the transaction's compute units are readable");
  return { sig, fee: fee!, logs, cu, size };
}

/* ── §7: the measurements, printed once the run is over ── */
const measured: { label: string; cu: number; size: number }[] = [];
function measure(label: string, r: Sent) {
  assert.isAtMost(r.size, PACKET_DATA_SIZE, `${label}: fits one packet`);
  assert.isAtMost(r.cu, MAX_COMPUTE_UNITS, `${label}: fits the compute ceiling`);
  assert.isAtMost(r.cu, CU_LIMIT, `${label}: and the limit every client here sets`);
  measured.push({ label, cu: r.cu, size: r.size });
}
const measuredOf = (label: string) => {
  const m = measured.find((x) => x.label === label);
  assert.ok(m, `"${label}" was measured`);
  return m!;
};

/* ── events: every `Program data:` line a program's coder recognises ── */
type Ev = { name: string; data: any };
function eventsOf(program: anchor.Program, logs: string[]): Ev[] {
  const out: Ev[] = [];
  for (const l of logs) {
    if (!l.startsWith("Program data: ")) continue;
    let e: Ev | null = null;
    try {
      e = program.coder.events.decode(l.slice("Program data: ".length)) as Ev | null;
    } catch {
      e = null;
    }
    if (e) out.push({ name: e.name, data: e.data });
  }
  return out;
}
/** Anchor has reported event names in both spellings across versions. */
const named = (evs: Ev[], name: string) => evs.filter((e) => e.name.toLowerCase() === name.toLowerCase());
const field = (d: any, snake: string) => d[snake] ?? d[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
const bigField = (d: any, snake: string): bigint => big(field(d, snake));
/** The one FeeVaultCredited of a handed-over trade: role 3, the config, the whole leg. */
function creditedOf(program: anchor.Program, logs: string[]) {
  const evs = named(eventsOf(program, logs), "FeeVaultCredited");
  assert.lengthOf(evs, 1, "exactly one FeeVaultCredited");
  const d = evs[0].data;
  return { recipient: field(d, "recipient") as PublicKey, role: Number(field(d, "role")), amount: bigField(d, "amount"), rentTopUp: bigField(d, "rent_top_up") };
}
function tradeEventOf(logs: string[]) {
  const te = named(eventsOf(launchpad, logs), "TradeEvent");
  assert.lengthOf(te, 1, "exactly one TradeEvent");
  return { solAmount: bigField(te[0].data, "sol_amount") };
}
function swapEventOf(logs: string[]) {
  const ev = named(eventsOf(dex, logs), "SwapEvent");
  assert.lengthOf(ev, 1, "SwapEvent emitted");
  const d = ev[0].data;
  return {
    amountIn: bigField(d, "amount_in"),
    amountOut: bigField(d, "amount_out"),
    creatorFee: bigField(d, "creator_fee"),
    referralFee: bigField(d, "referral_fee"),
    houseFee: bigField(d, "house_fee"),
    lpFee: bigField(d, "lp_fee"),
  };
}
function distributedOf(logs: string[]) {
  const ev = named(eventsOf(feeSharing, logs), "CreatorFeesDistributed");
  assert.lengthOf(ev, 1, "exactly one CreatorFeesDistributed");
  const d = ev[0].data;
  return { distributable: bigField(d, "distributable"), paid: bigField(d, "paid"), owed: bigField(d, "owed"), dust: bigField(d, "dust") };
}
function sweptOf(logs: string[]) {
  const ev = named(eventsOf(feeSharing, logs), "CreatorFeesSwept");
  if (ev.length === 0) return { launchpad: 0n, dex: 0n };
  assert.lengthOf(ev, 1, "at most one CreatorFeesSwept");
  return { launchpad: bigField(ev[0].data, "launchpad_amount"), dex: bigField(ev[0].data, "dex_amount") };
}

async function errText(e: any): Promise<string> {
  let logs: unknown = e?.transactionLogs ?? e?.logs;
  if (!Array.isArray(logs) && typeof e?.getLogs === "function") {
    try {
      logs = await e.getLogs(connection);
    } catch {
      logs = undefined;
    }
  }
  return `${e?.message ?? e}\n${Array.isArray(logs) ? logs.join("\n") : ""}\n${e?.error ? JSON.stringify(e.error) : ""}`;
}
async function expectFail(p: Promise<unknown>, needle: string, why = "") {
  let text: string;
  try {
    await p;
  } catch (e: any) {
    text = await errText(e);
    assert.include(text, needle, `expected a failure naming "${needle}"${why ? ` (${why})` : ""}, got: ${text.slice(0, 900)}`);
    return;
  }
  assert.fail(`expected a failure naming "${needle}"${why ? ` (${why})` : ""}, but the tx succeeded`);
}

/* ── fee math, mirrored from split_trade_fee / curve::fee_cut / split_cuts ── */
/** curve::fee_cut — CEILED (review L-2). */
const feeOf = (amount: bigint) => (amount * BigInt(TRADE_FEE_BPS) + BigInt(BPS_DENOMINATOR) - 1n) / BigInt(BPS_DENOMINATOR);
function legsOf(fee: bigint) {
  const leg = (bps: number) => (fee * BigInt(bps)) / BigInt(TRADE_FEE_BPS);
  const creator = leg(CREATOR_FEE_BPS);
  const lpLeg = leg(LP_FEE_BPS);
  return { creator, lp: lpLeg, treasury: fee - creator - lpLeg };
}
type Split = { team: number; dev: number; holders: number };
/** `split_cuts`: team and holders floor as a ratio of the leg, the dev takes the remainder. */
function cutsOf(creatorSlice: bigint, s: Split) {
  const team = (creatorSlice * BigInt(s.team)) / BigInt(LEG_BPS);
  const holders = (creatorSlice * BigInt(s.holders)) / BigInt(LEG_BPS);
  return { team, holders, dev: creatorSlice - team - holders };
}
const TEN_TWENTY_TWENTY: Split = { team: 10, dev: 20, holders: 20 };
const dexBps = (amount: bigint, bps: number) => (amount * BigInt(bps)) / BigInt(BPS_DENOMINATOR);
/** The DEX's gross creator leg of a standard-tier pool: ONE floor of the 50 (`apply_split`). */
const dexGrossLegOf = (amount: bigint) => dexBps(amount, SPLIT_LEG_BPS);
/** math::share_of — floor(distributable × bps / 10,000). */
const shareOf = (distributable: bigint, bps: number) => (distributable * BigInt(bps)) / BigInt(SHARE_BPS);

/* ── the launch (tests/fee-split.ts's shape) ── */
async function hookedMintIxs(payer: PublicKey, mint: PublicKey, mintAuthority: PublicKey) {
  const space = getMintLen([ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  return [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space, lamports, programId: TOKEN_2022_PROGRAM_ID }),
    createInitializeTransferHookInstruction(mint, PublicKey.default, GOLD_ID, TOKEN_2022_PROGRAM_ID),
    createInitializeMintInstruction(mint, DECIMALS, mintAuthority, null, TOKEN_2022_PROGRAM_ID),
  ];
}
type CreateArgs = Split & { teamWallet?: PublicKey; hourUtc: number };
async function createLaunchSplit(creator: Keypair, a: CreateArgs) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs: TransactionInstruction[] = await hookedMintIxs(creator.publicKey, mint, marketPda(mint));
  ixs.push(
    await launchpad.methods
      .createLaunchSplit({ fairLaunch: {} }, Array(32).fill(0), 0, a.hourUtc, a.teamWallet ?? PublicKey.default, a.team, a.dev, a.holders, 0, 0)
      .accountsPartial({
        config: lpConfig,
        market: marketPda(mint),
        mint,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        creator: creator.publicKey,
        bigRedState: bigRedStatePda(mint),
        goldConfig: goldConfigPda(mint),
        goldVault: goldVaultPda(mint),
        extraAccountMetaList: goldExtraMetasPda(mint),
        launchSplit: splitPda(mint),
        marketingAllocation: null,
        marketingVault: null,
        goldProgram: GOLD_ID,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .instruction()
  );
  await send(ixs, [creator, mintKp]);
  return mint;
}
/** The LEGACY control: `create_launch` on a plain SPL mint — no split, so no handover. */
async function createLaunch(creator: Keypair) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0), 0)
    .accountsPartial({
      config: lpConfig,
      market: marketPda(mint),
      mint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      creator: creator.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([creator, mintKp])
    .rpc(TX);
  return mint;
}
async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}
/** `set_gold_hour` — config · creator · the launchpad's ["creator_handoff", mint]
 *  (the third, REQUIRED and seeds-pinned since 2026-11-16: the hour is FROZEN
 *  once that record exists). `handoff` overrides the third slot for the
 *  substitution refusals. */
const setGoldHourIx = (mint: PublicKey, signer: PublicKey, hourUtc: number, handoff: PublicKey = handoffPda(mint)): Promise<TransactionInstruction> =>
  gold.methods
    .setGoldHour(hourUtc)
    .accountsStrict({ config: goldConfigPda(mint), creator: signer, creatorHandoff: handoff })
    .instruction();
const setGoldHour = async (mint: PublicKey, signer: Keypair, hourUtc: number, handoff?: PublicKey) =>
  send([await setGoldHourIx(mint, signer.publicKey, hourUtc, handoff)], [signer]);
const hourOnChain = async (mint: PublicKey): Promise<number> => (await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed")).hourUtc;

/* ── the remaining accounts a trade appends ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const rw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
const splitKey = (mint: PublicKey): Meta => ro(splitPda(mint));
const mintKey = (mint: PublicKey): Meta => ro(mint);
/** ["creator_handoff", mint], read-only — REQUIRED on every trade of a handed-over market. */
const handoffKey = (mint: PublicKey): Meta => ro(handoffPda(mint));
/** The config's ["fee_vault", config] under a venue's id — where the whole leg accrues. */
const configVaultKey = (mint: PublicKey, programId: PublicKey = LAUNCHPAD_ID, writable = true): Meta =>
  ({ pubkey: feeVaultPda(configPda(mint), programId), isSigner: false, isWritable: writable });
/** What a curve trade on a team-bearing split market appends — the OLD list. */
const oldRemaining = (mint: PublicKey, team: PublicKey, programId: PublicKey = LAUNCHPAD_ID): Meta[] =>
  [splitKey(mint), rw(feeVaultPda(team, programId))];
/** What a curve trade on a HANDED-OVER market appends after the hook's accounts. */
const handedRemaining = (mint: PublicKey): Meta[] => [splitKey(mint), handoffKey(mint), configVaultKey(mint)];

async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 7, "five extras + the hook program + the validation account");
  return ix;
}

/* ── trades (SOL market) ── */
async function ensureAta(owner: Keypair, mint: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, TX, TOKEN_2022_PROGRAM_ID);
}
/** `creatorVault: false` is the handed-over shape — the creator's own fee vault is not on the wire at all. */
type TradeOpts = { remaining?: Meta[]; creatorVault?: boolean };
async function buy(buyer: Keypair, mint: PublicKey, solIn: bigint, o: TradeOpts = {}) {
  const market = marketPda(mint);
  const userToken = ataOf(mint, buyer.publicKey);
  const { creator } = await lpAccount.market.fetch(market, "confirmed");
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(solIn.toString()), new BN(1), [])
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      user: buyer.publicKey,
      userToken,
      treasury: platformTreasury,
      creator,
      contribution: contributionPda(market, buyer.publicKey),
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  await withGoldHook(ix, mint, vaultTokenPda(mint), userToken, vaultAuthPda(mint));
  for (const k of o.remaining ?? []) ix.keys.push(k);
  if (o.creatorVault !== false) pushFeeVaults(ix, LAUNCHPAD_ID, creator);
  return send([ix], [buyer]);
}
async function sell(seller: Keypair, mint: PublicKey, tokensIn: bigint, o: TradeOpts = {}) {
  const market = marketPda(mint);
  const userToken = ataOf(mint, seller.publicKey);
  const { creator } = await lpAccount.market.fetch(market, "confirmed");
  const ix: TransactionInstruction = await launchpad.methods
    .sell(new BN(tokensIn.toString()), new BN(0))
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      user: seller.publicKey,
      userToken,
      treasury: platformTreasury,
      creator,
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  await withGoldHook(ix, mint, userToken, vaultTokenPda(mint), seller.publicKey);
  for (const k of o.remaining ?? []) ix.keys.push(k);
  if (o.creatorVault !== false) pushFeeVaults(ix, LAUNCHPAD_ID, creator);
  return send([ix], [seller]);
}
const HANDED: (mint: PublicKey) => TradeOpts = (mint) => ({ remaining: handedRemaining(mint), creatorVault: false });
/** Sigma's and the LP legs are HELD during bonding — observable only here. */
async function reserves(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  return { protocol: big(m.protocolFeeReserve), lp: big(m.lpFeeReserve), realSol: big(m.realSolReserves) };
}
function configureBigRedIx(creator: PublicKey, mint: PublicKey, enabled: boolean, buybackBps: number) {
  return launchpad.methods
    .configureBigRed(enabled, buybackBps, new BN(0))
    .accountsPartial({
      market: marketPda(mint),
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      creator,
      systemProgram: SystemProgram.programId,
    });
}
/** `init_quote_config` — the deployed nine accounts, nothing appended. */
function initQuoteConfigIx(mint: PublicKey, quoteMint: PublicKey, creator: PublicKey) {
  return launchpad.methods
    .initQuoteConfig()
    .accountsPartial({
      market: marketPda(mint),
      quoteMint,
      quoteConfig: quoteConfigPda(mint),
      quoteVault: quoteVaultPda(mint),
      bigRedQuoteVault: bigRedQuoteVaultPda(mint),
      bigRedVault: bigRedVaultPda(mint),
      creator,
      quoteTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    });
}

/** A 10/20/20 Gold SOL market (team > 0, dev > 0, holders > 0), its actors
 *  funded, its buyer's ATA created, past the snipe window. */
async function splitMarket(a: Partial<CreateArgs> = {}) {
  const creator = Keypair.generate();
  const team = Keypair.generate();
  const buyer = Keypair.generate();
  await Promise.all([fund(creator.publicKey, 5), fund(team.publicKey, 1), fund(buyer.publicKey, 120)]);
  const args: CreateArgs = { ...TEN_TWENTY_TWENTY, teamWallet: team.publicKey, hourUtc: farHour(await chainNow()), ...a };
  const mint = await createLaunchSplit(creator, args);
  await ensureAta(buyer, mint);
  await waitPastSnipeWindow(mint);
  return { creator, team, buyer, mint, args, config: configPda(mint) };
}
type Fixture = Awaited<ReturnType<typeof splitMarket>>;

/* ── the fee program's three instructions ── */
/** `create_fee_sharing_config` — fifteen named accounts, no arguments, no
 *  remaining accounts. `dex_pool` rides whether or not the market migrated;
 *  `quote_lock` (last) is the launchpad's ["quote_vault", mint], where the
 *  handover leaves the lock that keeps the market on SOL. */
function createConfigIx(creator: PublicKey, mint: PublicKey): Promise<TransactionInstruction> {
  const config = configPda(mint);
  return feeSharing.methods
    .createFeeSharingConfig()
    .accountsPartial({
      creator,
      mint,
      sharingConfig: config,
      market: marketPda(mint),
      launchSplit: splitPda(mint),
      bigRedState: bigRedStatePda(mint),
      quoteConfig: quoteConfigPda(mint),
      creatorHandoff: handoffPda(mint),
      launchpadFeeVault: feeVaultPda(config, LAUNCHPAD_ID),
      dexFeeVault: feeVaultPda(config, DEX_ID),
      dexPool: poolPda(mint),
      launchpadProgram: LAUNCHPAD_ID,
      dexProgram: DEX_ID,
      systemProgram: SystemProgram.programId,
      quoteLock: quoteVaultPda(mint),
    })
    .instruction();
}
const createConfig = async (creator: Keypair, mint: PublicKey) => send([await createConfigIx(creator.publicKey, mint)], [creator]);
type Share = { address: PublicKey; bps: number };
/** `update_fee_shares_v2` — the list, and one WRITABLE account per new
 *  shareholder in the list's order (`metas` overrides them for the refusals). */
function updateSharesIx(admin: PublicKey, mint: PublicKey, list: Share[], metas?: Meta[]): Promise<TransactionInstruction> {
  return feeSharing.methods
    .updateFeeSharesV2(list.map((s) => ({ address: s.address, shareBps: s.bps })))
    .accountsPartial({
      admin,
      sharingConfig: configPda(mint),
      launchpadFeeVault: feeVaultPda(configPda(mint), LAUNCHPAD_ID),
      dexFeeVault: feeVaultPda(configPda(mint), DEX_ID),
      launchpadProgram: LAUNCHPAD_ID,
      dexProgram: DEX_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(metas ?? list.map((s) => rw(s.address)))
    .instruction();
}
/** `feePayer` set: the admin only SIGNS — a relayed or sponsored lock. */
async function updateShares(admin: Keypair, mint: PublicKey, list: Share[], metas?: Meta[], feePayer?: Keypair) {
  const ix = await updateSharesIx(admin.publicKey, mint, list, metas);
  return send([ix], feePayer ? [feePayer, admin] : [admin]);
}
/** `distribute_creator_fees_v2` — permissionless; the recipients ride in the config's order, writable. */
async function distribute(mint: PublicKey, recipients: Meta[], payer: Keypair = cranker) {
  const ix: TransactionInstruction = await feeSharing.methods
    .distributeCreatorFeesV2()
    .accountsPartial({
      payer: payer.publicKey,
      sharingConfig: configPda(mint),
      launchpadFeeVault: feeVaultPda(configPda(mint), LAUNCHPAD_ID),
      dexFeeVault: feeVaultPda(configPda(mint), DEX_ID),
      launchpadProgram: LAUNCHPAD_ID,
      dexProgram: DEX_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(recipients)
    .instruction();
  return send([ix], [payer]);
}
const fetchConfig = async (mint: PublicKey) => {
  const c = await feeAccount.sharingConfig.fetch(configPda(mint), "confirmed");
  return {
    bump: c.bump as number,
    version: c.version as number,
    status: c.status as number,
    mint: c.mint as PublicKey,
    admin: c.admin as PublicKey,
    adminRevoked: (c.adminRevoked ?? c.admin_revoked) as boolean,
    shareholders: (c.shareholders as any[]).map((s) => ({ address: s.address as PublicKey, bps: Number(s.shareBps ?? s.share_bps) })),
    owed: (c.owed as BN[]).map(big),
  };
};
const fetchBigRed = async (mint: PublicKey) => {
  const b = await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed");
  return { enabled: b.enabled as boolean, buybackBps: Number(b.buybackBps ?? b.buyback_bps) };
};
/** Everything a handover must leave in place, read back from the chain. */
async function assertHandedOver(f: Fixture) {
  const cfg = await fetchConfig(f.mint);
  assert.equal(cfg.mint.toBase58(), f.mint.toBase58());
  assert.equal(cfg.admin.toBase58(), f.creator.publicKey.toBase58(), "the creator is the admin");
  assert.isFalse(cfg.adminRevoked, "unlocked until the one share write");
  assert.deepEqual(cfg.shareholders.map((s) => [s.address.toBase58(), s.bps]), [[f.creator.publicKey.toBase58(), SHARE_BPS]], "100% the creator");
  assert.deepEqual(cfg.owed, [0n]);
  assert.deepEqual([cfg.version, cfg.status], [CONFIG_VERSION, STATUS_ACTIVE]);
  const h = await lpAccount.creatorHandoff.fetch(handoffPda(f.mint), "confirmed");
  assert.equal(h.mint.toBase58(), f.mint.toBase58());
  assert.equal(h.recipient.toBase58(), f.config.toBase58(), "the record names the config");
  const brs = await fetchBigRed(f.mint);
  assert.equal(brs.buybackBps, HANDED_OVER_SENTINEL, "the sentinel every trade reads");
  assert.isFalse(brs.enabled, "and Big Red stays off");
}

/* ── the DEX, after graduation ── */
/** graduate → init_pool → migrate (tests/fee-split.ts's path), with migrate's
 *  appended, REQUIRED `creator_handoff` slot — on every market, handed over or not. */
async function graduateAndMigrate(payer: Keypair, m: PublicKey) {
  await graduateOnly(payer, m);
  return initPoolAndMigrate(payer, m);
}
/** `graduate` alone: the market is Graduated and NOT migrated — no pool yet. */
async function graduateOnly(payer: Keypair, m: PublicKey) {
  const market = marketPda(m);
  await launchpad.methods
    .graduate()
    .accountsPartial({
      config: lpConfig, market, treasury: platformTreasury, signer: payer.publicKey, quoteConfig: quoteConfigPda(m),
      marketQuoteVault: null, treasuryQuote: null, quoteMint: null, quoteTokenProgram: null,
    })
    .signers([payer])
    .rpc(TX);
}
async function initPoolAndMigrate(payer: Keypair, m: PublicKey) {
  const market = marketPda(m);
  const p = poolPda(m);
  const poolToken = ataOf(m, p);
  await dex.methods
    .initPool()
    .accountsPartial({
      config: dexConfig, pool: p, tokenMint: m, lpMint: lpMintPda(m), poolToken,
      payer: payer.publicKey, tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([payer])
    .rpc(TX);
  const ix: TransactionInstruction = await launchpad.methods
    .migrate()
    .accountsPartial({
      config: lpConfig, market, mint: m, vault: vaultAuthPda(m), vaultToken: vaultTokenPda(m),
      dexProgram: DEX_ID, dexConfig, pool: p, poolToken, tokenProgram: TOKEN_2022_PROGRAM_ID,
      quoteConfig: quoteConfigPda(m), marketQuoteVault: null, poolQuote: poolQuotePda(m), poolQuoteVault: null, quoteMint: null, quoteTokenProgram: null,
      payer: wallet.publicKey, systemProgram: SystemProgram.programId,
      treasury: platformTreasury,
      creatorHandoff: handoffPda(m),
    })
    .instruction();
  await withGoldHook(ix, m, vaultTokenPda(m), poolToken, vaultAuthPda(m));
  await send([ix], [wallet]);
  return p;
}
/** A swap. `creator` is the NAMED `Swap::creator` slot and the recipient whose
 *  DEX fee vault is appended — the human creator on an ordinary pool, the
 *  config on a handed-over one. */
async function ammSwap(mint: PublicKey, creator: PublicKey, user: Keypair, amountIn: bigint, solToToken: boolean, remaining: Meta[] = []) {
  const pool = poolPda(mint);
  const poolToken = ataOf(mint, pool);
  const userToken = ataOf(mint, user.publicKey);
  const ix: TransactionInstruction = await dex.methods
    .swap(new BN(amountIn.toString()), new BN(0), solToToken)
    .accountsPartial({
      config: dexConfig,
      pool,
      tokenMint: mint,
      poolToken,
      user: user.publicKey,
      userToken,
      treasury: dexTreasury,
      creator,
      referrer: null,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      poolQuote: poolQuotePda(mint),
      poolQuoteVault: null,
      quoteMint: null,
      userQuote: null,
      treasuryQuote: null,
      creatorQuote: null,
      referrerQuote: null,
      quoteTokenProgram: null,
    })
    .instruction();
  if (solToToken) await withGoldHook(ix, mint, poolToken, userToken, pool);
  else await withGoldHook(ix, mint, userToken, poolToken, user.publicKey);
  for (const k of remaining) ix.keys.push(k);
  pushFeeVaults(ix, DEX_ID, creator);
  return send([ix], [user]);
}

/* ── §8's builders: the doors that are NOT the fee program's ── */
/** `claim_fee_vault` on either venue — the recipient signs and drains their own ["fee_vault", recipient]. */
async function claimVault(recipient: Keypair, programId: PublicKey) {
  const program = programId.equals(DEX_ID) ? dex : launchpad;
  const ix: TransactionInstruction = await program.methods
    .claimFeeVault()
    .accountsPartial({ recipient: recipient.publicKey, feeVault: feeVaultPda(recipient.publicKey, programId), systemProgram: SystemProgram.programId })
    .instruction();
  return send([ix], [recipient]);
}
/** Claim a recipient's OLD vault and pin it: everything above the floor, to the wallet, and a second claim finds it empty. */
async function claimOldVault(recipient: Keypair, programId: PublicKey, what: string) {
  const floor = await rentFloor();
  const vault = feeVaultPda(recipient.publicKey, programId);
  const owed = (await lamportsOf(vault)) - floor;
  assert.isTrue(owed > 0n, `fixture: ${what} holds fees from before the handover`);
  const wallet0 = await lamportsOf(recipient.publicKey);
  const r = await claimVault(recipient, programId);
  assert.equal((await lamportsOf(recipient.publicKey)) - wallet0 + r.fee, owed, `${what}: every lamport it held before the handover, to its owner`);
  assert.equal(await lamportsOf(vault), floor, `${what}: left at its floor`);
  await expectFail(claimVault(recipient, programId), "FeeVaultEmpty", `${what}: nothing accrues there any more`);
  return owed;
}
/** `reclaim_big_red` on a SOL market with no token / LP residue (a pot that never fired). */
async function reclaimBigRed(creator: Keypair, mint: PublicKey) {
  const ix: TransactionInstruction = await launchpad.methods
    .reclaimBigRed()
    .accountsPartial({
      market: marketPda(mint), mint, bigRedVault: bigRedVaultPda(mint), bigRedState: bigRedStatePda(mint), creator: creator.publicKey,
      vaultToken: null, creatorToken: null, vaultLp: null, creatorLp: null,
      tokenProgram: TOKEN_2022_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
      lpMint: null, quoteConfig: quoteConfigPda(mint), bigRedQuoteVault: null, creatorQuote: null, quoteMint: null, quoteTokenProgram: null,
    })
    .instruction();
  return send([ix], [creator]);
}
/** `execute_big_red` on a migrated SOL market (tests/big-red.ts's account set, on the hooked mint's token program). */
async function executeBigRed(cranker: Keypair, mint: PublicKey, creator: PublicKey) {
  const pool = poolPda(mint);
  const vault = bigRedVaultPda(mint);
  const ix: TransactionInstruction = await launchpad.methods
    .executeBigRed()
    .accountsPartial({
      config: lpConfig, market: marketPda(mint), mint, creator, bigRedVault: vault, bigRedState: bigRedStatePda(mint), cranker: cranker.publicKey,
      dexProgram: DEX_ID, dexConfig, pool, poolToken: ataOf(mint, pool), lpMint: lpMintPda(mint), dexTreasury,
      creatorToken: ataOf(mint, creator), vaultToken: ataOf(mint, vault), vaultLp: ataOf(lpMintPda(mint), vault), creatorLp: ataOf(lpMintPda(mint), creator),
      tokenProgram: TOKEN_2022_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
      poolQuote: poolQuotePda(mint), quoteConfig: quoteConfigPda(mint),
      bigRedQuoteVault: null, poolQuoteVault: null, quoteMint: null, dexTreasuryQuote: null, creatorQuote: null, referrerQuote: null, quoteTokenProgram: null,
    })
    .remainingAccounts([rw(feeVaultPda(creator, DEX_ID))])
    .instruction();
  return send([ix], [cranker]);
}
/** sigma-gold `enroll` then `claim` for one holder of the launch token. Returns what the claim paid. */
async function enrollAndClaimGold(mint: PublicKey, who: Keypair) {
  const enroll: TransactionInstruction = await gold.methods
    .enroll()
    .accountsPartial({
      config: goldConfigPda(mint), vault: goldVaultPda(mint), mint, wallet: who.publicKey, holderToken: ataOf(mint, who.publicKey),
      holder: goldHolderPda(mint, who.publicKey), tokenProgram: TOKEN_2022_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })
    .instruction();
  await send([enroll], [who]);
  const vault0 = await lamportsOf(goldVaultPda(mint));
  const wallet0 = await lamportsOf(who.publicKey);
  const claim: TransactionInstruction = await gold.methods
    .claim()
    .accountsPartial({ config: goldConfigPda(mint), vault: goldVaultPda(mint), wallet: who.publicKey, holder: goldHolderPda(mint, who.publicKey), systemProgram: SystemProgram.programId })
    .instruction();
  const r = await send([claim], [who]);
  const paid = (await lamportsOf(who.publicKey)) - wallet0 + r.fee;
  assert.equal(vault0 - (await lamportsOf(goldVaultPda(mint))), paid, "the Gold vault was debited exactly what the holder received");
  return { paid, vault0 };
}
/** The wire size of [compute budget, ...ixs] with one signer, or null when it does not fit one packet. */
function wireSizeOf(ixs: TransactionInstruction[], payer: PublicKey): number | null {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  tx.feePayer = payer;
  tx.recentBlockhash = PublicKey.default.toBase58();
  try {
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length;
  } catch {
    return null;
  }
}
/** N whole shares summing to 10,000: N − 1 equal floors, the last takes the remainder. */
function evenShares(holders: Keypair[]): Share[] {
  const base = Math.floor(SHARE_BPS / holders.length);
  return holders.map((h, i) => ({ address: h.publicKey, bps: i === holders.length - 1 ? SHARE_BPS - base * (holders.length - 1) : base }));
}
/** Handed-over buys until the curve is SOLD OUT (`finalized`) — for a curve that has already traded. */
async function sellOutCurve(f: { mint: PublicKey }, graduator: Keypair, o: () => TradeOpts) {
  await ensureAta(graduator, f.mint);
  for (let i = 0; i < SOLD_OUT_MAX_BUYS; i++) {
    if ((await lpAccount.market.fetch(marketPda(f.mint), "confirmed")).finalized) return;
    await buy(graduator, f.mint, GRADUATION_BUY_LAMPORTS, o());
  }
  assert.isTrue((await lpAccount.market.fetch(marketPda(f.mint), "confirmed")).finalized, "fixture: the curve sold out");
}

/* ── one-time program config ── */
before(async () => {
  await Promise.all([fund(wallet.publicKey, 100), fund(authority.publicKey, 5), fund(cranker.publicKey, 5), fund(stranger.publicKey, 20)]);
  await claimSingleton(
    lpConfig,
    () =>
      launchpad.methods
        .initializeConfig(authority.publicKey, platformTreasury, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc(TX),
    "the launchpad Config"
  );
  const cfg = await lpAccount.config.fetch(lpConfig, "confirmed");
  assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps the legs are stated against");
  platformTreasury = cfg.platformTreasury;
  await claimSingleton(
    dexConfig,
    () =>
      dex.methods
        .initializeConfig(authority.publicKey, dexTreasury, DEFAULT_DEX_FEE_BPS)
        .accountsPartial({ config: dexConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc(TX),
    "the DEX Config"
  );
  dexTreasury = (await dexAccount.config.fetch(dexConfig, "confirmed")).treasury;
  // The pair asset must have no live mint or freeze authority (QuoteMintHasAuthority).
  plainMint = await createMint(connection, wallet, wallet.publicKey, null, QUOTE_DECIMALS, undefined, TX);
  await setAuthority(connection, wallet, plainMint, wallet.publicKey, AuthorityType.MintTokens, null, [], TX);
});

after(() => {
  if (measured.length === 0) return;
  const w = Math.max(...measured.map((m) => m.label.length));
  console.log("\n  ── §7 · compute units and transaction sizes (limits: 1,400,000 CU · 1,232 bytes) ──");
  for (const m of measured) console.log(`    ${m.label.padEnd(w)}  ${String(m.cu).padStart(7)} CU  ${String(m.size).padStart(4)} bytes`);
});

/* ═══════════════════════════════════════════════════════════════════════════ */

describe("fee-sharing — the handover, the curve after it, and the one-shot lock (a 10/20/20 Gold SOL market)", () => {
  let f: Fixture;
  let FAR_HOUR: number;
  const holders: Keypair[] = Array.from({ length: MAX_SHAREHOLDERS }, () => Keypair.generate());
  const tenShares = (): Share[] => holders.map((h, i) => ({ address: h.publicKey, bps: TEN_SHARES[i] }));
  const tenMetas = (): Meta[] => holders.map((h) => rw(h.publicKey));
  /** Buy then sell half: a creator leg that is not a multiple of 10,000, so a distribution leaves dust. */
  async function accrue() {
    await buy(f.buyer, f.mint, SOL_IN, HANDED(f.mint));
    await sell(f.buyer, f.mint, (await tokenBal(ataOf(f.mint, f.buyer.publicKey))) / 3n, HANDED(f.mint));
  }
  /** What the config can distribute once both venues are swept: everything above its rent, its earmarks and the vault floors. */
  async function pending() {
    const floor = await rentFloor();
    const lpVault = (await lamportsOf(vaultOf(f.config))) - floor;
    const dexVault = (await lamportsOf(vaultOf(f.config, DEX_ID))) - floor;
    const held = (await lamportsOf(f.config)) - (await rentOf(CONFIG_SPACE));
    return { lpVault, dexVault, held, total: lpVault + dexVault + held };
  }

  before(async () => {
    FAR_HOUR = farHour(await chainNow());
    f = await splitMarket({ hourUtc: FAR_HOUR });
    assert.equal(TEN_SHARES.reduce((a, b) => a + b, 0), SHARE_BPS, "fixture: the ten shares are whole");
    await Promise.all(holders.map((h) => fund(h.publicKey, 1)));
  });

  it("BEFORE any handover the market trades exactly as it always has, on the OLD account list: a 10 SOL buy pays team 10,000,000 · holders 20,000,000 · dev 20,000,000 and emits SplitPaid; the sentinel is not set", async () => {
    const { mint, creator, team, buyer } = f;
    assert.deepEqual(await fetchBigRed(mint), { enabled: false, buybackBps: 0 });
    const floor = await rentFloor();
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const first = await buy(buyer, mint, SOL_IN, { remaining: oldRemaining(mint, team.publicKey) });
    assert.equal((await lamportsOf(vaultOf(team.publicKey))) - team0, 10_000_000n + topUpOf(floor, team0, 10_000_000n));
    assert.equal((await lamportsOf(goldVaultPda(mint))) - gold0, 20_000_000n);
    assert.equal((await lamportsOf(vaultOf(creator.publicKey))) - creator0, 20_000_000n + topUpOf(floor, creator0, 20_000_000n));
    assert.lengthOf(named(eventsOf(launchpad, first.logs), "SplitPaid"), 1, "the split's own event");
    assert.isFalse(await exists(f.config), "no config");
    assert.isFalse(await exists(handoffPda(mint)), "no record");
    // The like-for-like baseline of §7: a repeat buy (the Contribution row exists, both vaults are funded).
    const again = await buy(buyer, mint, SOL_IN, { remaining: oldRemaining(mint, team.publicKey) });
    measure("curve buy — normal (10/20/20 split)", again);
    const sold = await sell(buyer, mint, (await tokenBal(ataOf(mint, buyer.publicKey))) / 4n, { remaining: oldRemaining(mint, team.publicKey) });
    measure("curve sell — normal (10/20/20 split)", sold);
  });

  it("a NON-CREATOR cannot hand a market over — the launchpad's has_one refuses it through the fee program (ConstraintHasOne) — and nothing is written or paid", async () => {
    const { mint } = f;
    const stranger0 = await lamportsOf(stranger.publicKey);
    await expectFail(createConfig(stranger, mint), "ConstraintHasOne", "the signer is not Market.creator");
    assert.isFalse(await exists(f.config), "no config was left behind");
    assert.isFalse(await exists(handoffPda(mint)));
    assert.isFalse(await exists(vaultOf(f.config)));
    assert.isFalse(await exists(vaultOf(f.config, DEX_ID)));
    assert.equal((await fetchBigRed(mint)).buybackBps, 0, "the sentinel is not set");
    assert.equal(await lamportsOf(stranger.publicKey), stranger0, "a refusal moves nothing");
  });

  it("create_fee_sharing_config by the creator: the config (1,024 B, the creator alone at 10,000 bps, unlocked), the handoff record (73 B, recipient = the config), the sentinel, the SOL lock (a 41 B NativeQuoteLock at ['quote_vault', mint], the launchpad's) and BOTH fee vaults pre-funded to the rent floor — the creator pays exactly those five rents and the fee", async () => {
    const { mint, creator, config } = f;
    const floor = await rentFloor();
    const configRent = await rentOf(CONFIG_SPACE);
    const handoffRent = await rentOf(HANDOFF_ACCOUNT_SIZE);
    const lockRent = await rentOf(NATIVE_QUOTE_LOCK_SIZE);
    assert.isFalse(await exists(quoteVaultPda(mint)), "fixture: a plain split market has nothing at ['quote_vault', mint]");
    const creator0 = await lamportsOf(creator.publicKey);
    const r = await createConfig(creator, mint);
    measure("create_fee_sharing_config (Active market)", r);
    // The SOL lock: the account `init_quote_config` must create, now taken.
    const lock = await connection.getAccountInfo(quoteVaultPda(mint), "confirmed");
    assert.ok(lock, "the lock exists");
    assert.ok(lock!.owner.equals(LAUNCHPAD_ID), "and it is the LAUNCHPAD's — data under a non-system owner is what `allocate` refuses");
    assert.equal(lock!.data.length, NATIVE_QUOTE_LOCK_SIZE);
    assert.equal(BigInt(lock!.lamports), lockRent);
    const decodedLock = await lpAccount.nativeQuoteLock.fetch(quoteVaultPda(mint), "confirmed");
    assert.equal(decodedLock.mint.toBase58(), mint.toBase58(), "a NativeQuoteLock naming this mint — the Bagwork / Zero Capital account, byte for byte");
    assert.equal(decodedLock.bump, PublicKey.findProgramAddressSync([seed("quote_vault"), mint.toBuffer()], LAUNCHPAD_ID)[1]);

    await assertHandedOver(f);
    const info = await connection.getAccountInfo(config, "confirmed");
    assert.equal(info!.data.length, CONFIG_SPACE, "allocated at exactly 1,024 bytes");
    assert.ok(info!.owner.equals(FEE_SHARING_ID));
    assert.equal(BigInt(info!.lamports), configRent, "the config holds its rent and nothing else");
    const [, bump] = PublicKey.findProgramAddressSync([seed("sharing-config"), mint.toBuffer()], FEE_SHARING_ID);
    assert.equal((await fetchConfig(mint)).bump, bump);
    const h = await connection.getAccountInfo(handoffPda(mint), "confirmed");
    assert.equal(h!.data.length, HANDOFF_ACCOUNT_SIZE);
    assert.ok(h!.owner.equals(LAUNCHPAD_ID), "the record is the LAUNCHPAD's");
    assert.equal(BigInt(h!.lamports), handoffRent);
    assert.equal(await lamportsOf(vaultOf(config)), floor, "the launchpad's ['fee_vault', config], at the floor");
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), floor, "the DEX's ['fee_vault', config], at the floor — before any pool exists");
    assert.equal(creator0 - (await lamportsOf(creator.publicKey)), r.fee + configRent + handoffRent + lockRent + 2n * floor, "the creator paid the three rents, the two floors and the fee — to the lamport");
    const created = named(eventsOf(feeSharing, r.logs), "FeeSharingConfigCreated");
    assert.lengthOf(created, 1);
    assert.equal(field(created[0].data, "config").toBase58(), config.toBase58());
    assert.equal(field(created[0].data, "admin").toBase58(), creator.publicKey.toBase58());
    const handed = named(eventsOf(launchpad, r.logs), "CreatorFeesHandedOver");
    assert.lengthOf(handed, 1, "the launchpad's own event, from inside the CPI");
    assert.equal(field(handed[0].data, "recipient").toBase58(), config.toBase58());
    assert.equal(field(handed[0].data, "creator").toBase58(), creator.publicKey.toBase58());
    // Exactly three instructions, none of which closes, resizes or re-opens a config.
    assert.deepEqual(
      (feeIdl.instructions as { name: string }[]).map((i) => i.name).sort(),
      ["create_fee_sharing_config", "distribute_creator_fees_v2", "update_fee_shares_v2"],
      "the roster the DEX's handed-over test relies on"
    );
  });

  it("a SECOND create fails (the config is already in use) and changes nothing", async () => {
    const { mint, creator } = f;
    const creator0 = await lamportsOf(creator.publicKey);
    await expectFail(createConfig(creator, mint), "already in use");
    await assertHandedOver(f);
    assert.equal(await lamportsOf(creator.publicKey), creator0);
  });

  it("a handed-over BUY of 10 SOL pays the WHOLE creator leg — 50,000,000 — into the launchpad's ['fee_vault', config]; the team's vault, the creator's vault and the Gold vault do not move; Sigma 60,000,000 and LP 20,000,000 held; FeeVaultCredited role 3 and NO SplitPaid", async () => {
    const { mint, creator, team, buyer, config } = f;
    const cfgVault = vaultOf(config);
    const cfg0 = await lamportsOf(cfgVault);
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const config0 = await lamportsOf(config);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);

    const r = await buy(buyer, mint, SOL_IN, HANDED(mint));
    measure("curve buy — handed over", r);

    const fee = feeOf(SOL_IN);
    const legs = legsOf(fee);
    // ⚠️ LITERAL LAMPORTS on the one trade size that divides exactly.
    assert.equal(legs.creator.toString(), "50000000");
    assert.equal(((await lamportsOf(cfgVault)) - cfg0).toString(), "50000000", "the whole 0.50% — team + dev + holders — in one place, and no top-up: the handover funded the floor");
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0, "the team's vault: nothing");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0, "the creator's vault: nothing");
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0, "the Gold vault: nothing");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0);
    assert.equal(await lamportsOf(team.publicKey), teamWallet0);
    assert.equal(await lamportsOf(config), config0, "the config itself is credited only by a sweep");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60%, untouched");
    assert.equal(legs.treasury, (fee * BigInt(TREASURY_FEE_BPS)) / BigInt(TRADE_FEE_BPS));
    assert.equal((r1.lp - r0.lp).toString(), "20000000", "the liquidity leg's 0.20%, untouched");
    assert.equal(r1.realSol - r0.realSol, SOL_IN - fee, "the curve received sol_in minus the whole 1.30%");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN + r.fee, "the buyer paid sol_in and the transaction fee — nothing else");
    assert.equal(tradeEventOf(r.logs).solAmount, SOL_IN);
    const c = creditedOf(launchpad, r.logs);
    assert.equal(c.recipient.toBase58(), config.toBase58());
    assert.deepEqual([c.role, c.amount, c.rentTopUp], [3, 50_000_000n, 0n], "role 3 = sharing config, the whole leg");
    assert.lengthOf(named(eventsOf(launchpad, r.logs), "SplitPaid"), 0, "no SplitPaid: role 3 is the whole report");
  });

  it("a handed-over SELL mirrors it from the curve: the config's vault receives the whole (ceiled-fee) exit leg, the seller gross − fee, the other three vaults nothing", async () => {
    const { mint, creator, team, buyer, config } = f;
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    assert.isTrue(held > 0n);
    const cfg0 = await lamportsOf(vaultOf(config));
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const seller0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);

    const r = await sell(buyer, mint, held / 3n, HANDED(mint));
    measure("curve sell — handed over", r);

    const r1 = await reserves(mint);
    const gross = r0.realSol - r1.realSol;
    assert.isTrue(gross > 0n, "the sell must have consumed reserves");
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    assert.equal((await lamportsOf(vaultOf(config))) - cfg0, legs.creator, "the whole exit leg");
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0);
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + r.fee, gross - fee, "gross − the whole fee, to the lamport — no top-up, nothing waived back");
    assert.equal(r1.protocol - r0.protocol, legs.treasury);
    assert.equal(r1.lp - r0.lp, legs.lp);
    assert.equal(tradeEventOf(r.logs).solAmount, gross - fee);
    const c = creditedOf(launchpad, r.logs);
    assert.deepEqual([c.recipient.toBase58(), c.role, c.amount, c.rentTopUp], [config.toBase58(), 3, legs.creator, 0n]);
    assert.lengthOf(named(eventsOf(launchpad, r.logs), "SplitPaid"), 0);
  });

  it("INSIDE the Golden Hour the WHOLE creator leg is waived on a handed-over market: the config's vault receives 0, a 10 SOL buyer pays exactly 50,000,000 less, a seller receives exactly the leg more; Sigma's 60 and the LP's 20 are held as ever; SplitPaid (0, 0, 0, waived) and no FeeVaultCredited; the record and the vault are still required. The second the hour is not the market's, the whole leg lands again", async () => {
    // ⚠️ THE HOUR IS FROZEN AT THE HANDOVER (founder, 2026-11-16, D4), so it
    // can no longer be moved to the clock on the suite's handed-over fixture.
    // The validator cannot move its clock either, so each side of the hour
    // gets a market of its own whose hour is lined up BEFORE it is handed
    // over — which is also the order a real creator has to use.
    const w = await splitMarket({ hourUtc: FAR_HOUR });
    const { mint, creator, team, buyer, config } = w;
    // The buyer's first buy opens their Contribution row (rent) and funds the old vaults; the measured buys are repeats.
    await buy(buyer, mint, SOL_IN, { remaining: oldRemaining(mint, team.publicKey) });
    await setGoldHour(mint, creator, await settledHour());
    await createConfig(creator, mint);
    await assertHandedOver(w);
    {
      const cfg0 = await lamportsOf(vaultOf(config));
      const gold0 = await lamportsOf(goldVaultPda(mint));
      const team0 = await lamportsOf(vaultOf(team.publicKey));
      const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
      const config0 = await lamportsOf(config);
      const buyer0 = await lamportsOf(buyer.publicKey);
      const r0 = await reserves(mint);
      const b = await buy(buyer, mint, SOL_IN, HANDED(mint));
      measure("curve buy — handed over, inside the Golden Hour", b);
      const fee = feeOf(SOL_IN);
      const legs = legsOf(fee);
      // ⚠️ LITERAL LAMPORTS: the leg the hour waives on a 10 SOL buy.
      assert.equal(legs.creator.toString(), "50000000");
      assert.equal(await lamportsOf(vaultOf(config)), cfg0, "the config's vault: NOTHING — the creator's cut is zero in the hour");
      assert.equal((buyer0 - (await lamportsOf(buyer.publicKey))).toString(), (SOL_IN - 50_000_000n + b.fee).toString(), "the buyer kept exactly the 50,000,000 creator leg");
      assert.equal(await lamportsOf(goldVaultPda(mint)), gold0, "the Gold vault: nothing");
      assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0, "the team's vault: nothing");
      assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0, "the creator's vault: nothing");
      assert.equal(await lamportsOf(config), config0);
      const r1 = await reserves(mint);
      assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60% — the hour never touches it");
      assert.equal((r1.lp - r0.lp).toString(), "20000000", "the liquidity leg's 0.20% — nor this");
      assert.equal(r1.realSol - r0.realSol, SOL_IN - fee, "the curve was priced on sol_in minus the whole 1.30%, as outside the hour");
      assert.equal(tradeEventOf(b.logs).solAmount, SOL_IN - 50_000_000n, "TradeEvent.sol_amount is what was actually taken");
      assert.lengthOf(named(eventsOf(launchpad, b.logs), "FeeVaultCredited"), 0, "nothing was credited, so nothing says it was");
      assert.deepEqual(splitPaidOf(launchpad, b.logs), { team: 0n, dev: 0n, holders: 0n, waived: 50_000_000n }, "the hour's report: the whole leg, waived");

      // The hour changes what is charged, never what must be shown.
      const held0 = await tokenBal(ataOf(mint, buyer.publicKey));
      await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint), configVaultKey(mint)], creatorVault: false }), "HandoffAccountsMissing", "in the hour, the vault without the record");
      await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint), handoffKey(mint)], creatorVault: false }), "FeeVaultMissing", "in the hour, the record without the config's vault");
      await expectFail(buy(buyer, mint, SOL_IN, { remaining: oldRemaining(mint, team.publicKey) }), "HandoffAccountsMissing", "in the hour, the pre-handover list");
      await expectFail(sell(buyer, mint, held0 / 4n, { remaining: [splitKey(mint), handoffKey(mint)], creatorVault: false }), "FeeVaultMissing", "in the hour, a sell without the vault");
      await expectFail(sell(buyer, mint, held0 / 4n, { remaining: [splitKey(mint), configVaultKey(mint)], creatorVault: false }), "HandoffAccountsMissing", "in the hour, a sell without the record");

      const seller0 = await lamportsOf(buyer.publicKey);
      const s0 = await reserves(mint);
      const sl = await sell(buyer, mint, held0 / 3n, HANDED(mint));
      measure("curve sell — handed over, inside the Golden Hour", sl);
      const s1 = await reserves(mint);
      const gross = s0.realSol - s1.realSol;
      assert.isTrue(gross > 0n, "the sell must have consumed reserves");
      const sFee = feeOf(gross);
      const sLegs = legsOf(sFee);
      assert.isTrue(sLegs.creator > 0n);
      assert.equal(await lamportsOf(vaultOf(config)), cfg0, "the config's vault: still nothing");
      assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + sl.fee, gross - sFee + sLegs.creator, "gross − fee PLUS the whole creator leg, back to the seller — to the lamport");
      assert.equal(s1.protocol - s0.protocol, sLegs.treasury, "Sigma's leg of the exit, unchanged");
      assert.equal(s1.lp - s0.lp, sLegs.lp, "the LP leg of the exit: the (rounded-up) total less the two legs that left");
      assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
      assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0);
      assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0);
      assert.equal(tradeEventOf(sl.logs).solAmount, gross - sFee + sLegs.creator, "what the seller actually received");
      assert.lengthOf(named(eventsOf(launchpad, sl.logs), "FeeVaultCredited"), 0);
      assert.deepEqual(splitPaidOf(launchpad, sl.logs), { team: 0n, dev: 0n, holders: 0n, waived: sLegs.creator });
      assert.equal(hourOf(await chainNow()), (await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed")).hourUtc, "fixture: the clock was inside the market's hour throughout");

      // The hour that waived all of the above can no longer be moved, to any value.
      await expectFail(setGoldHour(mint, creator, FAR_HOUR), "HourFrozenAtHandover", "the hour is frozen at the handover");

      // ── JUST OUTSIDE: a second market, handed over with its hour set to
      // the one that ended most recently. The whole leg lands, buy and sell. ──
      {
        const x = await splitMarket({ hourUtc: FAR_HOUR });
        const { mint, creator, team, buyer, config } = x;
        await buy(buyer, mint, SOL_IN, { remaining: oldRemaining(mint, team.publicKey) });
        await setGoldHour(mint, creator, hourJustEnded(await chainNow()));
        await createConfig(creator, mint);
        const cfg1 = await lamportsOf(vaultOf(config));
        const buyer1 = await lamportsOf(buyer.publicKey);
        const o0 = await reserves(mint);
        const ob = await buy(buyer, mint, SOL_IN, HANDED(mint));
        assert.equal(((await lamportsOf(vaultOf(config))) - cfg1).toString(), "50000000", "the whole leg, the moment the hour is not the market's");
        assert.equal(buyer1 - (await lamportsOf(buyer.publicKey)), SOL_IN + ob.fee, "and the buyer pays sol_in in full again");
        const o1 = await reserves(mint);
        assert.equal((o1.protocol - o0.protocol).toString(), "60000000");
        assert.equal((o1.lp - o0.lp).toString(), "20000000");
        assert.equal(tradeEventOf(ob.logs).solAmount, SOL_IN);
        const oc = creditedOf(launchpad, ob.logs);
        assert.deepEqual([oc.recipient.toBase58(), oc.role, oc.amount, oc.rentTopUp], [config.toBase58(), 3, 50_000_000n, 0n]);
        assert.lengthOf(named(eventsOf(launchpad, ob.logs), "SplitPaid"), 0, "outside the hour role 3 is the whole report again");
        const cfg2 = await lamportsOf(vaultOf(config));
        const seller1 = await lamportsOf(buyer.publicKey);
        const os = await sell(buyer, mint, (await tokenBal(ataOf(mint, buyer.publicKey))) / 3n, HANDED(mint));
        const oGross = o1.realSol - (await reserves(mint)).realSol;
        const oFee = feeOf(oGross);
        assert.equal((await lamportsOf(vaultOf(config))) - cfg2, legsOf(oFee).creator, "the exit's whole leg");
        assert.equal((await lamportsOf(buyer.publicKey)) - seller1 + os.fee, oGross - oFee, "gross − fee: nothing handed back");
        assert.lengthOf(named(eventsOf(launchpad, os.logs), "SplitPaid"), 0);
        assert.notEqual(hourOf(await chainNow()), (await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed")).hourUtc, "fixture: the clock was outside the market's hour");
      }
    }
  });

  it("a handed-over market with NO Golden Hour (10/40/0, hour 255) never waives: at this very second — inside some hour of the day — a 10 SOL buy pays the whole 50,000,000 to the config's vault and the seller gets nothing back", async () => {
    const g = await splitMarket({ team: 10, dev: 40, holders: 0, hourUtc: NO_GOLD_HOUR });
    await createConfig(g.creator, g.mint);
    await assertHandedOver(g);
    assert.equal((await goldAccount.goldConfig.fetch(goldConfigPda(g.mint), "confirmed")).hourUtc, NO_GOLD_HOUR, "fixture: the mint carries the no-hour marker");
    // Frozen at the handover like any other value: a handed-over coin with no hour can never be given one.
    await expectFail(setGoldHour(g.mint, g.creator, hourOf(await chainNow())), "HourFrozenAtHandover", "no hour, for good");
    assert.equal(await hourOnChain(g.mint), NO_GOLD_HOUR);
    // The buyer's first buy opens their Contribution row (rent); measure a repeat buy.
    await buy(g.buyer, g.mint, SOL_IN, HANDED(g.mint));
    const cfg0 = await lamportsOf(vaultOf(g.config));
    const buyer0 = await lamportsOf(g.buyer.publicKey);
    const r0 = await reserves(g.mint);
    const b = await buy(g.buyer, g.mint, SOL_IN, HANDED(g.mint));
    assert.equal(((await lamportsOf(vaultOf(g.config))) - cfg0).toString(), "50000000", "the whole leg");
    assert.equal(buyer0 - (await lamportsOf(g.buyer.publicKey)), SOL_IN + b.fee, "sol_in in full");
    const r1 = await reserves(g.mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000");
    assert.equal((r1.lp - r0.lp).toString(), "20000000");
    assert.equal(tradeEventOf(b.logs).solAmount, SOL_IN);
    assert.lengthOf(named(eventsOf(launchpad, b.logs), "SplitPaid"), 0, "no waiver, no SplitPaid");
    const cfg1 = await lamportsOf(vaultOf(g.config));
    const seller0 = await lamportsOf(g.buyer.publicKey);
    const sl = await sell(g.buyer, g.mint, (await tokenBal(ataOf(g.mint, g.buyer.publicKey))) / 3n, HANDED(g.mint));
    const gross = r1.realSol - (await reserves(g.mint)).realSol;
    const fee = feeOf(gross);
    assert.equal((await lamportsOf(vaultOf(g.config))) - cfg1, legsOf(fee).creator);
    assert.equal((await lamportsOf(g.buyer.publicKey)) - seller0 + sl.fee, gross - fee, "gross − fee: nothing handed back");
    assert.lengthOf(named(eventsOf(launchpad, sl.logs), "SplitPaid"), 0);
  });

  it("a handed-over trade that leaves out the handoff record is REFUSED HandoffAccountsMissing (6119), and one that leaves out the config's vault FeeVaultMissing (6103) — buy and sell, the OLD account list included; never routed the old way; nothing moves", async () => {
    const { mint, creator, team, buyer, config } = f;
    const cfg0 = await lamportsOf(vaultOf(config));
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    const noRecord: TradeOpts = { remaining: [splitKey(mint), configVaultKey(mint)], creatorVault: false };
    const noVault: TradeOpts = { remaining: [splitKey(mint), handoffKey(mint)], creatorVault: false };
    const readOnlyVault: TradeOpts = { remaining: [splitKey(mint), handoffKey(mint), configVaultKey(mint, LAUNCHPAD_ID, false)], creatorVault: false };
    const oldList: TradeOpts = { remaining: oldRemaining(mint, team.publicKey) }; // + the creator's vault: what every client sent before
    await expectFail(buy(buyer, mint, SOL_IN, noRecord), "HandoffAccountsMissing", "the vault without the record");
    await expectFail(buy(buyer, mint, SOL_IN, noRecord), "6119");
    await expectFail(buy(buyer, mint, SOL_IN, oldList), "HandoffAccountsMissing", "the pre-handover list is not a way around");
    await expectFail(buy(buyer, mint, SOL_IN, noVault), "FeeVaultMissing", "the record without the config's vault");
    await expectFail(buy(buyer, mint, SOL_IN, noVault), "6103");
    await expectFail(buy(buyer, mint, SOL_IN, readOnlyVault), "FeeVaultMissing", "a read-only vault");
    // The config ITSELF, or the DEX's vault, is not the launchpad's vault of the config.
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint), handoffKey(mint), rw(config)], creatorVault: false }), "FeeVaultMissing", "the config is not its vault");
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint), handoffKey(mint), configVaultKey(mint, DEX_ID)], creatorVault: false }), "FeeVaultMissing", "the other venue's vault");
    // The split is still required: a hooked mint is a split launch, handed over or not.
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [handoffKey(mint), configVaultKey(mint)], creatorVault: false }), "SplitMissing");
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    await expectFail(sell(buyer, mint, held / 4n, noRecord), "HandoffAccountsMissing", "the sell refuses the same way");
    await expectFail(sell(buyer, mint, held / 4n, oldList), "HandoffAccountsMissing");
    await expectFail(sell(buyer, mint, held / 4n, noVault), "FeeVaultMissing");
    assert.equal(await lamportsOf(vaultOf(config)), cfg0, "a refusal moves nothing");
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0);
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    assert.equal(await lamportsOf(buyer.publicKey), buyer0);
    assert.equal(await tokenBal(ataOf(mint, buyer.publicKey)), held);
  });

  it("after the handover configure_big_red is refused — enable AND disable — CreatorFeesHandedOver (6116); and init_quote_config, its deployed nine accounts UNCHANGED, is refused in the system program (its quote vault is already in use: the handover's lock); the sentinel is untouched", async () => {
    const { mint, creator } = f;
    const both = [mintKey(mint), splitKey(mint)];
    await expectFail(configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts(both).signers([creator]).rpc(TX), "CreatorFeesHandedOver", "enabling");
    await expectFail(configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts(both).signers([creator]).rpc(TX), "6116");
    await expectFail(configureBigRedIx(creator.publicKey, mint, false, 0).signers([creator]).rpc(TX), "CreatorFeesHandedOver", "disabling would overwrite the sentinel");
    // No handler line refuses this — the instruction is deployed and its
    // account list is frozen. Anchor's `init` of `quote_vault` runs into the
    // NativeQuoteLock and the system program's `allocate` says so.
    assert.lengthOf((launchpadIdl.instructions as { name: string; accounts: unknown[] }[]).find((i) => i.name === "init_quote_config")!.accounts, 9, "init_quote_config is the nine accounts it was deployed with");
    const lock0 = await connection.getAccountInfo(quoteVaultPda(mint), "confirmed");
    assert.ok(lock0 && lock0.owner.equals(LAUNCHPAD_ID) && lock0.data.length === NATIVE_QUOTE_LOCK_SIZE, "the lock is in the quote vault's place");
    await expectFail(initQuoteConfigIx(mint, plainMint, creator.publicKey).remainingAccounts([splitKey(mint)]).signers([creator]).rpc(TX), "already in use", "pairing a handed-over market");
    assert.isFalse(await exists(quoteConfigPda(mint)), "no QuoteConfig was left behind: the market is still a SOL market");
    const lock1 = await connection.getAccountInfo(quoteVaultPda(mint), "confirmed");
    assert.ok(lock1!.owner.equals(LAUNCHPAD_ID) && lock1!.data.equals(lock0!.data) && lock1!.lamports === lock0!.lamports, "and the lock did not move");
    assert.deepEqual(await fetchBigRed(mint), { enabled: false, buybackBps: HANDED_OVER_SENTINEL });
  });

  it("distribute BEFORE the lock pays the creator 100% of what accrued: the launchpad vault is swept to its floor, the config ends at its rent, CreatorFeesSwept and CreatorFeesDistributed carry the figure", async () => {
    const { mint, creator, config } = f;
    const p = await pending();
    assert.isTrue(p.lpVault > 100_000_000n, "fixture: the buys and sells above accrued in the vault");
    assert.deepEqual([p.dexVault, p.held], [0n, 0n]);
    const creator0 = await lamportsOf(creator.publicKey);
    const cranker0 = await lamportsOf(cranker.publicKey);
    const r = await distribute(mint, [rw(creator.publicKey)]);
    measure("distribute_creator_fees_v2 (1 recipient, before the lock)", r);
    assert.equal((await lamportsOf(creator.publicKey)) - creator0, p.total, "every lamport that accrued, to the creator");
    assert.equal(cranker0 - (await lamportsOf(cranker.publicKey)), r.fee, "the caller paid the fee and nothing else — and received nothing");
    assert.equal(await lamportsOf(vaultOf(config)), await rentFloor(), "the vault keeps its floor");
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE), "the config keeps its rent");
    assert.deepEqual(sweptOf(r.logs), { launchpad: p.lpVault, dex: 0n });
    assert.deepEqual(distributedOf(r.logs), { distributable: p.total, paid: p.total, owed: 0n, dust: 0n });
    assert.deepEqual((await fetchConfig(mint)).owed, [0n]);
  });

  it("a BAD share list is refused before a lamport moves: 0 or 11 entries (BadShareholderCount), a zero share (ZeroShare), a sum ≠ 10,000 (SharesNotWhole), a duplicate (DuplicateShareholder), the config / a fee vault / a program as shareholder (ForbiddenShareholder), an unfunded or program-owned wallet (ShareholderNotFundedWallet), the wrong / unordered / read-only accounts; and nobody but the admin may write", async () => {
    const { mint, creator, config } = f;
    await accrue();
    const p0 = await pending();
    assert.isTrue(p0.lpVault > 0n, "fixture: fees are waiting, so a bad list that moved them would show");
    const creator0 = await lamportsOf(creator.publicKey);
    const [a, b] = [holders[0].publicKey, holders[1].publicKey];
    const two = (x: PublicKey, y: PublicKey, xb = 5_000, yb = 5_000): Share[] => [{ address: x, bps: xb }, { address: y, bps: yb }];

    await expectFail(updateShares(creator, mint, []), "BadShareholderCount", "an empty list");
    const eleven: Share[] = [...tenShares(), { address: stranger.publicKey, bps: 1 }];
    assert.lengthOf(eleven, MAX_SHAREHOLDERS + 1);
    await expectFail(updateShares(creator, mint, eleven), "BadShareholderCount", "eleven — the count is judged before the shares");
    await expectFail(updateShares(creator, mint, two(a, b, SHARE_BPS, 0)), "ZeroShare");
    await expectFail(updateShares(creator, mint, two(a, b, 5_000, 4_999)), "SharesNotWhole", "9,999");
    await expectFail(updateShares(creator, mint, two(a, b, 5_000, 5_001)), "SharesNotWhole", "10,001");
    await expectFail(updateShares(creator, mint, two(a, a)), "DuplicateShareholder");
    await expectFail(updateShares(creator, mint, two(a, config)), "ForbiddenShareholder", "the config itself");
    await expectFail(updateShares(creator, mint, two(a, vaultOf(config))), "ForbiddenShareholder", "the launchpad's fee vault");
    await expectFail(updateShares(creator, mint, two(a, vaultOf(config, DEX_ID))), "ForbiddenShareholder", "the DEX's fee vault");
    await expectFail(updateShares(creator, mint, two(a, LAUNCHPAD_ID)), "ForbiddenShareholder", "a program");
    await expectFail(updateShares(creator, mint, two(a, FEE_SHARING_ID)), "ForbiddenShareholder", "this program");
    await expectFail(updateShares(creator, mint, two(a, Keypair.generate().publicKey)), "ShareholderNotFundedWallet", "a wallet that does not exist");
    await expectFail(updateShares(creator, mint, two(a, mint)), "ShareholderNotFundedWallet", "a program-owned account");
    await expectFail(updateShares(creator, mint, two(a, b), [rw(a)]), "ShareholderAccountsMismatch", "one account for two shareholders");
    await expectFail(updateShares(creator, mint, two(a, b), [rw(b), rw(a)]), "ShareholderAccountsMismatch", "out of order");
    await expectFail(updateShares(creator, mint, two(a, b), [rw(a), ro(b)]), "ShareholderNotWritable", "a read-only shareholder account");
    await expectFail(updateShares(stranger, mint, two(a, b)), "NotAdmin", "only the admin writes the list");

    assert.deepEqual(await pending(), p0, "nothing was swept and nothing was paid");
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    await assertHandedOver(f); // still the creator alone, still unlocked
  });

  it("update_fee_shares_v2 SWEEPS first, pays the admin everything that accrued under the old list, then writes ten shareholders and LOCKS (admin_revoked = true)", async () => {
    const { mint, creator, config } = f;
    const p = await pending();
    assert.isTrue(p.total > 0n);
    const creator0 = await lamportsOf(creator.publicKey);
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const r = await updateShares(creator, mint, tenShares());
    measure("update_fee_shares_v2 (10 shareholders)", r);
    assert.equal((await lamportsOf(creator.publicKey)) - creator0, p.total - r.fee, "the old shareholder — the admin — was paid what accrued before the lock, to the lamport");
    assert.equal(await lamportsOf(vaultOf(config)), await rentFloor(), "swept");
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
    assert.deepEqual(await Promise.all(holders.map((h) => lamportsOf(h.publicKey))), before, "the new shareholders received none of the old list's fees");
    const cfg = await fetchConfig(mint);
    assert.isTrue(cfg.adminRevoked, "locked");
    assert.equal(cfg.admin.toBase58(), creator.publicKey.toBase58());
    assert.deepEqual(cfg.shareholders.map((s) => [s.address.toBase58(), s.bps]), tenShares().map((s) => [s.address.toBase58(), s.bps]));
    assert.deepEqual(cfg.owed, Array(MAX_SHAREHOLDERS).fill(0n));
    const locked = named(eventsOf(feeSharing, r.logs), "FeeSharesLocked");
    assert.lengthOf(locked, 1);
    assert.equal(bigField(locked[0].data, "paid_to_admin"), p.total);
    assert.deepEqual(sweptOf(r.logs), { launchpad: p.lpVault, dex: 0n });
    assert.equal((await connection.getAccountInfo(config, "confirmed"))!.data.length, CONFIG_SPACE, "ten shareholders and their earmarks fit the allocation");
  });

  it("a SECOND update fails AdminRevoked — the same list, a different list, the admin or not — and the list does not move", async () => {
    const { mint, creator } = f;
    await expectFail(updateShares(creator, mint, tenShares()), "AdminRevoked");
    await expectFail(updateShares(creator, mint, [{ address: creator.publicKey, bps: SHARE_BPS }]), "AdminRevoked", "the creator cannot take it back");
    await expectFail(updateShares(stranger, mint, [{ address: stranger.publicKey, bps: SHARE_BPS }]), "NotAdmin");
    const cfg = await fetchConfig(mint);
    assert.deepEqual(cfg.shareholders.map((s) => s.bps), TEN_SHARES);
    assert.isTrue(cfg.adminRevoked);
  });

  it("distribute with ten shareholders pays each floor(distributable × bps / 10,000); the rounding dust stays in the config, earmarked for nobody", async () => {
    const { mint, creator, config } = f;
    await accrue();
    const p = await pending();
    assert.equal(p.held, 0n);
    const D = p.total;
    assert.isTrue(D % BigInt(SHARE_BPS) !== 0n, "fixture: an amount the 1-bps share cannot divide evenly");
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const creator0 = await lamportsOf(creator.publicKey);
    const r = await distribute(mint, tenMetas());
    measure("distribute_creator_fees_v2 (10 recipients)", r);
    const after = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const shares = TEN_SHARES.map((bps) => shareOf(D, bps));
    assert.deepEqual(after.map((v, i) => v - before[i]), shares, "each shareholder's floor, to the lamport");
    const dust = D - shares.reduce((x, y) => x + y, 0n);
    assert.isTrue(dust > 0n && dust < BigInt(MAX_SHAREHOLDERS), `fixture: a real dust, under one lamport per shareholder (got ${dust})`);
    assert.equal((await lamportsOf(config)) - (await rentOf(CONFIG_SPACE)), dust, "the dust stays");
    assert.deepEqual((await fetchConfig(mint)).owed, Array(MAX_SHAREHOLDERS).fill(0n), "and is nobody's earmark");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator is no longer a shareholder");
    assert.deepEqual(distributedOf(r.logs), { distributable: D, paid: D - dust, owed: 0n, dust });
    assert.lengthOf(named(eventsOf(feeSharing, r.logs), "ShareDeferred"), 0);
  });

  it("a wrong, unordered, short or read-only recipient list is a HARD ERROR (ShareholderAccountsMismatch / ShareholderNotWritable) — never a skip — and nothing moves", async () => {
    const { mint } = f;
    await accrue();
    const p0 = await pending();
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const swapped = tenMetas();
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    const impostor = tenMetas();
    impostor[4] = rw(stranger.publicKey);
    const readOnly = tenMetas();
    readOnly[3] = ro(holders[3].publicKey);
    await expectFail(distribute(mint, tenMetas().slice(0, 9)), "ShareholderAccountsMismatch", "nine of ten");
    await expectFail(distribute(mint, [...tenMetas(), rw(stranger.publicKey)]), "ShareholderAccountsMismatch", "eleven");
    await expectFail(distribute(mint, []), "ShareholderAccountsMismatch", "none");
    await expectFail(distribute(mint, swapped), "ShareholderAccountsMismatch", "out of order");
    await expectFail(distribute(mint, impostor), "ShareholderAccountsMismatch", "a stranger in a shareholder's place");
    await expectFail(distribute(mint, readOnly), "ShareholderNotWritable", "the caller controls that flag — it must never become a skip");
    assert.deepEqual(await pending(), p0, "nothing was swept");
    assert.deepEqual(await Promise.all(holders.map((h) => lamportsOf(h.publicKey))), before, "and nobody was paid");
  });

  it("an EMPTIED wallet (its cut below the rent floor) and a PROGRAM-OWNED recipient are DEFERRED — their cuts earmarked in the config — while the other eight are paid in full in the same call", async () => {
    const { mint, config } = f;
    const empty = holders[EMPTY_HOLDER_INDEX];
    const tokenHolder = holders[TOKEN_HOLDER_INDEX];
    // The 1-bps shareholder sends away every lamport it has: the account ceases to exist.
    const bal = await lamportsOf(empty.publicKey);
    const drained = await send([SystemProgram.transfer({ fromPubkey: empty.publicKey, toPubkey: wallet.publicKey, lamports: bal - 5_000n })], [empty], { budget: false });
    assert.equal(drained.fee, 5_000n, "fixture: one signature");
    assert.equal(await lamportsOf(empty.publicKey), 0n, "fixture: an empty wallet");
    // The 1,111-bps shareholder turns its own address into a token account: owned by the Token program.
    await send(
      [
        SystemProgram.allocate({ accountPubkey: tokenHolder.publicKey, space: ACCOUNT_SIZE }),
        SystemProgram.assign({ accountPubkey: tokenHolder.publicKey, programId: TOKEN_PROGRAM_ID }),
        createInitializeAccount3Instruction(tokenHolder.publicKey, plainMint, tokenHolder.publicKey, TOKEN_PROGRAM_ID),
      ],
      [wallet, tokenHolder]
    );
    assert.ok((await connection.getAccountInfo(tokenHolder.publicKey, "confirmed"))!.owner.equals(TOKEN_PROGRAM_ID), "fixture: program-owned");

    const dust0 = (await lamportsOf(config)) - (await rentOf(CONFIG_SPACE));
    const p = await pending(); // the accrue() of the hard-error spec is still waiting
    const D = p.total;
    assert.equal(p.held, dust0);
    const shares = TEN_SHARES.map((bps) => shareOf(D, bps));
    assert.isTrue(shares[EMPTY_HOLDER_INDEX] > 0n && shares[EMPTY_HOLDER_INDEX] < (await rentFloor()), "fixture: a real cut, too small to open an account");
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const r = await distribute(mint, tenMetas());
    measure("distribute_creator_fees_v2 (10 recipients, 2 deferred)", r);
    const after = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const deferred = [TOKEN_HOLDER_INDEX, EMPTY_HOLDER_INDEX];
    for (let i = 0; i < MAX_SHAREHOLDERS; i++) {
      const expected = deferred.includes(i) ? 0n : shares[i];
      assert.equal(after[i] - before[i], expected, `shareholder ${i}: ${deferred.includes(i) ? "deferred — not a lamport" : "paid its full floor, undiminished by the two who could not be"}`);
    }
    const cfg = await fetchConfig(mint);
    const owed = Array(MAX_SHAREHOLDERS).fill(0n);
    owed[TOKEN_HOLDER_INDEX] = shares[TOKEN_HOLDER_INDEX];
    owed[EMPTY_HOLDER_INDEX] = shares[EMPTY_HOLDER_INDEX];
    assert.deepEqual(cfg.owed, owed, "the two unpaid cuts are recorded against their owners");
    const dust = D - shares.reduce((x, y) => x + y, 0n);
    assert.equal((await lamportsOf(config)) - (await rentOf(CONFIG_SPACE)), owed[TOKEN_HOLDER_INDEX] + owed[EMPTY_HOLDER_INDEX] + dust, "the config holds exactly its rent, the two earmarks and the dust");
    const ev = distributedOf(r.logs);
    assert.deepEqual(ev, { distributable: D, paid: D - dust - owed[TOKEN_HOLDER_INDEX] - owed[EMPTY_HOLDER_INDEX], owed: owed[TOKEN_HOLDER_INDEX] + owed[EMPTY_HOLDER_INDEX], dust });
    const def = named(eventsOf(feeSharing, r.logs), "ShareDeferred");
    assert.deepEqual(
      def.map((e) => [field(e.data, "shareholder").toBase58(), bigField(e.data, "owed")]),
      [[tokenHolder.publicKey.toBase58(), owed[TOKEN_HOLDER_INDEX]], [empty.publicKey.toBase58(), owed[EMPTY_HOLDER_INDEX]]]
    );
  });

  it("an earmark is nobody else's: a further distribution with nothing new divides only the dust, the two earmarks stand, and the config never dips under rent + earmarks", async () => {
    const { mint, config } = f;
    const cfg0 = await fetchConfig(mint);
    const p = await pending();
    assert.deepEqual([p.lpVault, p.dexVault], [0n, 0n], "fixture: nothing new accrued");
    const earmarked = cfg0.owed.reduce((x, y) => x + y, 0n);
    const D = p.held - earmarked; // the dust alone
    assert.isTrue(D >= 0n && D < BigInt(MAX_SHAREHOLDERS));
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const r = await distribute(mint, tenMetas());
    const after = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const shares = TEN_SHARES.map((bps) => shareOf(D, bps));
    const cfg1 = await fetchConfig(mint);
    for (let i = 0; i < MAX_SHAREHOLDERS; i++) {
      if (cfg0.owed[i] > 0n) {
        assert.equal(after[i], before[i], `shareholder ${i} is still unpayable`);
        assert.equal(cfg1.owed[i], cfg0.owed[i] + shares[i], "its earmark only ever grows");
      } else {
        assert.equal(after[i] - before[i], shares[i]);
        assert.equal(cfg1.owed[i], 0n);
      }
    }
    assert.equal(distributedOf(r.logs).distributable, D, "the earmarks were not in the pot");
    assert.isTrue((await lamportsOf(config)) - (await rentOf(CONFIG_SPACE)) >= cfg1.owed.reduce((x, y) => x + y, 0n));
  });

  it("both are paid IN FULL once payable: the emptied wallet after it is funded to the rent floor, the token account after it is closed (a cut that itself clears the floor reopens the wallet) — earmark + new share, and the earmarks return to zero", async () => {
    const { mint, config } = f;
    const empty = holders[EMPTY_HOLDER_INDEX];
    const tokenHolder = holders[TOKEN_HOLDER_INDEX];
    const floor = await rentFloor();
    await send([SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: empty.publicKey, lamports: floor })], [wallet], { budget: false });
    await send([createCloseAccountInstruction(tokenHolder.publicKey, wallet.publicKey, tokenHolder.publicKey, [], TOKEN_PROGRAM_ID)], [wallet, tokenHolder]);
    assert.isFalse(await exists(tokenHolder.publicKey), "fixture: closed — the address is an unfunded System wallet again");
    await accrue();
    const cfg0 = await fetchConfig(mint);
    assert.isTrue(cfg0.owed[TOKEN_HOLDER_INDEX] > 0n && cfg0.owed[EMPTY_HOLDER_INDEX] > 0n, "fixture: two earmarks waiting");
    const p = await pending();
    const earmarked = cfg0.owed.reduce((x, y) => x + y, 0n);
    const D = p.total - earmarked;
    const shares = TEN_SHARES.map((bps) => shareOf(D, bps));
    assert.isTrue(cfg0.owed[TOKEN_HOLDER_INDEX] + shares[TOKEN_HOLDER_INDEX] >= floor, "fixture: the closed account's due alone clears the rent floor");
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    assert.deepEqual([before[EMPTY_HOLDER_INDEX], before[TOKEN_HOLDER_INDEX]], [floor, 0n]);
    const r = await distribute(mint, tenMetas());
    const after = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    for (let i = 0; i < MAX_SHAREHOLDERS; i++) {
      assert.equal(after[i] - before[i], cfg0.owed[i] + shares[i], `shareholder ${i}: everything it was ever owed, plus this round's floor`);
    }
    const dust = D - shares.reduce((x, y) => x + y, 0n);
    assert.deepEqual((await fetchConfig(mint)).owed, Array(MAX_SHAREHOLDERS).fill(0n), "no earmark is left");
    assert.equal((await lamportsOf(config)) - (await rentOf(CONFIG_SPACE)), dust, "the config is back to its rent and the dust");
    assert.deepEqual(distributedOf(r.logs), { distributable: D, paid: D - dust + earmarked, owed: 0n, dust });
    assert.lengthOf(named(eventsOf(feeSharing, r.logs), "ShareDeferred"), 0);
    assert.ok((await connection.getAccountInfo(tokenHolder.publicKey, "confirmed"))!.owner.equals(SystemProgram.programId));
  });
});

describe("fee-sharing — the Golden Hour is FROZEN at the handover (founder decision D4, 2026-11-16)", () => {
  // Why: on a handed-over market the WHOLE creator leg is waived inside the
  // hour. A creator who handed the leg over earns none of it, and could
  // otherwise point the hour at the busiest hour of the day and starve the
  // locked shareholders. `set_gold_hour` now names the launchpad's
  // ["creator_handoff", mint] as a REQUIRED, seeds-pinned account and refuses
  // once the launchpad has written a record there.
  let f: Fixture;
  let H0: number; // the hour the market was created with — one the clock cannot reach
  let A: number;
  let C: number;
  /** `set_gold_hour` with the third account simply not sent. */
  const withoutHandoff = async (hourUtc: number) => {
    const ix = await setGoldHourIx(f.mint, f.creator.publicKey, hourUtc);
    ix.keys = ix.keys.slice(0, 2);
    return send([ix], [f.creator]);
  };

  before(async () => {
    f = await splitMarket();
    H0 = await hourOnChain(f.mint);
    A = (H0 + 1) % 24;
    C = (H0 + 2) % 24;
  });

  it("BEFORE the handover set_gold_hour behaves exactly as it always has — the creator moves the hour, a stranger is Unauthorized, hour 24 is BadHour — and its third account can be neither LEFT OUT (AccountNotEnoughKeys) nor SWAPPED for any other address (ConstraintSeeds)", async () => {
    const { mint, creator } = f;
    assert.isFalse(await exists(handoffPda(mint)), "fixture: not handed over, nothing at the handoff address");
    await setGoldHour(mint, creator, A);
    assert.equal(await hourOnChain(mint), A, "the creator moved it");
    await expectFail(setGoldHour(mint, stranger, 5), "Unauthorized");
    await expectFail(setGoldHour(mint, creator, 24), "BadHour");
    await expectFail(withoutHandoff(H0), "AccountNotEnoughKeys", "the handoff slot is required, not optional");
    const impostors: [string, PublicKey][] = [
      ["another mint's handoff address", handoffPda(Keypair.generate().publicKey)],
      ["the same seeds under the Gold program", pdaOf([seed("creator_handoff"), mint.toBuffer()], GOLD_ID)],
      ["the same seeds under the fee program", pdaOf([seed("creator_handoff"), mint.toBuffer()], FEE_SHARING_ID)],
      ["the sharing config's address", f.config],
      ["the Gold config", goldConfigPda(mint)],
      ["the system program", SystemProgram.programId],
      ["a fresh key", Keypair.generate().publicKey],
    ];
    for (const [what, key] of impostors) await expectFail(setGoldHour(mint, creator, H0, key), "ConstraintSeeds", what);
    assert.equal(await hourOnChain(mint), A, "no refusal moved it");
  });

  it("a stranger's LAMPORTS at ['creator_handoff', mint] do NOT freeze the hour: the address is system-owned and dataless, which is not a handover — the creator still moves the hour", async () => {
    const { mint, creator } = f;
    const gift = 2n * (await rentFloor());
    await send([SystemProgram.transfer({ fromPubkey: stranger.publicKey, toPubkey: handoffPda(mint), lamports: gift })], [stranger]);
    const info = await connection.getAccountInfo(handoffPda(mint), "confirmed");
    assert.ok(info, "the address now exists");
    assert.isTrue(info!.owner.equals(SystemProgram.programId), "system-owned");
    assert.equal(info!.data.length, 0, "dataless");
    assert.equal(BigInt(info!.lamports), gift);
    await setGoldHour(mint, creator, H0);
    assert.equal(await hourOnChain(mint), H0, "moved, with lamports sitting at the handoff address");
    await setGoldHour(mint, creator, A);
    assert.equal(await hourOnChain(mint), A);
  });

  it("ORDER inside one transaction: the handover THEN set_gold_hour fails whole (HourFrozenAtHandover — nothing handed over, the hour unmoved); set_gold_hour THEN the handover succeeds, and the hour is frozen at the value it held when the record appeared", async () => {
    const { mint, creator } = f;
    await expectFail(
      send([await createConfigIx(creator.publicKey, mint), await setGoldHourIx(mint, creator.publicKey, C)], [creator]),
      "HourFrozenAtHandover",
      "the record exists by the time the second instruction runs"
    );
    assert.isFalse(await exists(f.config), "the whole transaction failed: no config");
    assert.isTrue((await connection.getAccountInfo(handoffPda(mint), "confirmed"))!.owner.equals(SystemProgram.programId), "and no record — still only the stranger's lamports");
    assert.equal((await fetchBigRed(mint)).buybackBps, 0, "the sentinel is not set");
    assert.equal(await hourOnChain(mint), A, "the hour did not move");

    // The allowed order — and the handover's `init` succeeds over the stranger's lamports.
    await send([await setGoldHourIx(mint, creator.publicKey, C), await createConfigIx(creator.publicKey, mint)], [creator]);
    await assertHandedOver(f);
    assert.equal(await hourOnChain(mint), C, "frozen at the value it held at the handover");
    const rec = await connection.getAccountInfo(handoffPda(mint), "confirmed");
    assert.isTrue(rec!.owner.equals(LAUNCHPAD_ID), "the record is the launchpad's");
    assert.isTrue(rec!.data.length > 0);
  });

  it("AFTER the handover the creator's set_gold_hour is REFUSED HourFrozenAtHandover (6010) — a different hour, the same hour, the first and the last of the day — and hour_utc does not move; the slot still cannot be left out or pointed at an EMPTY address to dodge the freeze; a stranger is still Unauthorized", async () => {
    const { mint, creator } = f;
    for (const h of [(C + 1) % 24, C, H0, 0, 23]) {
      await expectFail(setGoldHour(mint, creator, h), "HourFrozenAtHandover", `hour ${h}`);
    }
    await expectFail(setGoldHour(mint, creator, A), "Error Number: 6010", "appended last: 6010");
    await expectFail(withoutHandoff(A), "AccountNotEnoughKeys", "leaving the record out is not a way round");
    await expectFail(setGoldHour(mint, creator, A, handoffPda(Keypair.generate().publicKey)), "ConstraintSeeds", "nor is another mint's empty handoff address");
    await expectFail(setGoldHour(mint, creator, A, Keypair.generate().publicKey), "ConstraintSeeds", "nor a fresh key");
    await expectFail(setGoldHour(mint, stranger, A), "Unauthorized");
    await expectFail(setGoldHour(mint, creator, 24), "BadHour", "the argument is still checked first");
    assert.equal(await hourOnChain(mint), C, "hour_utc is unmoved");
  });

  it("a market that was NEVER handed over is untouched by any of this: its creator still moves the hour, after another market's handover", async () => {
    const g = await splitMarket();
    const h = await hourOnChain(g.mint);
    await setGoldHour(g.mint, g.creator, (h + 1) % 24);
    assert.equal(await hourOnChain(g.mint), (h + 1) % 24);
    await setGoldHour(g.mint, g.creator, h);
    assert.equal(await hourOnChain(g.mint), h);
  });
});

describe("fee-sharing — where the handover is refused", () => {
  it("while Big Red is ENABLED → HandoffBigRedEnabled (6117), nothing written; once it is disabled the same market hands over", async () => {
    const f = await splitMarket();
    const { mint, creator } = f;
    await configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(TX);
    assert.isTrue((await fetchBigRed(mint)).enabled, "fixture: armed");
    const creator0 = await lamportsOf(creator.publicKey);
    await expectFail(createConfig(creator, mint), "HandoffBigRedEnabled");
    await expectFail(createConfig(creator, mint), "6117");
    assert.isFalse(await exists(f.config));
    assert.isFalse(await exists(handoffPda(mint)));
    assert.deepEqual(await fetchBigRed(mint), { enabled: true, buybackBps: 5_000 });
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    await configureBigRedIx(creator.publicKey, mint, false, 0).signers([creator]).rpc(TX);
    await createConfig(creator, mint);
    await assertHandedOver(f);
  });

  it("on a PAIR market (init_quote_config ran) → HandoffQuoteMarket (6118), nothing written", async () => {
    const creator = Keypair.generate();
    const team = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(team.publicKey, 1)]);
    // A pair market carries no holders share (SplitHoldersOnQuoteMarket) — 10/40/0.
    const mint = await createLaunchSplit(creator, { team: 10, dev: 40, holders: 0, teamWallet: team.publicKey, hourUtc: NO_GOLD_HOUR });
    await initQuoteConfigIx(mint, plainMint, creator.publicKey).remainingAccounts([splitKey(mint)]).signers([creator]).rpc(TX);
    assert.isTrue(await exists(quoteConfigPda(mint)), "fixture: paired");
    await expectFail(createConfig(creator, mint), "HandoffQuoteMarket");
    await expectFail(createConfig(creator, mint), "6118");
    assert.isFalse(await exists(configPda(mint)));
    assert.isFalse(await exists(handoffPda(mint)));
    assert.equal((await fetchBigRed(mint)).buybackBps, 0);
  });

  it("a STRANGER'S LAMPORTS at ['quote_vault', mint] cannot block the handover: the gift is kept as part of the lock's rent, the creator pays only the shortfall, and the lock is the same 41-byte NativeQuoteLock — init_quote_config refused", async () => {
    // The address is public, and `create_account` refuses a target that holds
    // lamports — so a plain create would let anyone lock a launch out of fee
    // sharing for the price of a rent deposit. The handover tops up, allocates
    // and assigns instead (Anchor's own `init` sequence).
    const g = await splitMarket({ team: 10, dev: 40, holders: 0, hourUtc: NO_GOLD_HOUR });
    const lockAddr = quoteVaultPda(g.mint);
    const floor = await rentFloor();
    const lockRent = await rentOf(NATIVE_QUOTE_LOCK_SIZE);
    assert.isTrue(floor < lockRent, "fixture: the gift is a dataless account's floor, short of the lock's rent");
    await send([SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: lockAddr, lamports: Number(floor) })], [wallet]);
    assert.equal(await lamportsOf(lockAddr), floor, "fixture: a funded, system-owned, dataless squat");
    const creator0 = await lamportsOf(g.creator.publicKey);
    const r = await createConfig(g.creator, g.mint);
    measure("create_fee_sharing_config (lock address pre-funded by a stranger)", r);
    await assertHandedOver(g);
    const lock = await connection.getAccountInfo(lockAddr, "confirmed");
    assert.ok(lock!.owner.equals(LAUNCHPAD_ID), "converted into the launchpad's lock, not left as a wallet");
    assert.equal(lock!.data.length, NATIVE_QUOTE_LOCK_SIZE);
    assert.equal(BigInt(lock!.lamports), lockRent, "exactly rent-exempt: the gift plus the shortfall");
    assert.equal((await lpAccount.nativeQuoteLock.fetch(lockAddr, "confirmed")).mint.toBase58(), g.mint.toBase58());
    assert.equal(
      creator0 - (await lamportsOf(g.creator.publicKey)),
      r.fee + (await rentOf(CONFIG_SPACE)) + (await rentOf(HANDOFF_ACCOUNT_SIZE)) + (lockRent - floor) + 2n * floor,
      "the creator paid the lock's shortfall only"
    );
    // holders 0, so the split itself would admit a pair — only the lock refuses.
    await expectFail(initQuoteConfigIx(g.mint, plainMint, g.creator.publicKey).remainingAccounts([splitKey(g.mint)]).signers([g.creator]).rpc(TX), "already in use", "the lock, not a handler line");
    assert.isFalse(await exists(quoteConfigPda(g.mint)));
  });

  it("on a LEGACY market (create_launch, no ['split', mint]) → the launchpad's typed split account is not there (AccountNotInitialized): the handover is for split launches only", async () => {
    const creator = Keypair.generate();
    await fund(creator.publicKey, 5);
    const mint = await createLaunch(creator);
    await expectFail(createConfig(creator, mint), "AccountNotInitialized");
    assert.isFalse(await exists(configPda(mint)));
    assert.equal((await fetchBigRed(mint)).buybackBps, 0);
  });
});

/** Carry a market's curve to its threshold. */
async function fillCurve(f: Fixture, graduator: Keypair, o: () => TradeOpts) {
  await ensureAta(graduator, f.mint);
  for (let i = 0; i < GRADUATION_STEPS; i++) await buy(graduator, f.mint, GRADUATION_BUY_LAMPORTS, o());
}
/** A pool whose Golden Hour was chosen BEFORE its handover — the only order
 *  there is since the hour freezes at the handover (2026-11-16, D4). The curve
 *  is filled on the OLD list, THEN the hour is set, THEN the creator leg is
 *  handed over, and only then graduate → init_pool → migrate, so the pool is
 *  seeded with the config as its creator and the clock has had as little time
 *  as possible to leave the hour `hour()` returned. */
async function poolHandedOverAtHour(hour: () => Promise<number>, trader: Keypair) {
  const w = await splitMarket();
  const graduator = Keypair.generate();
  await fund(graduator.publicKey, 120);
  await ensureAta(trader, w.mint);
  await fillCurve(w, graduator, () => ({ remaining: oldRemaining(w.mint, w.team.publicKey) }));
  await setGoldHour(w.mint, w.creator, await hour());
  await createConfig(w.creator, w.mint);
  const pool = await graduateAndMigrate(graduator, w.mint);
  return { ...w, pool };
}

describe("fee-sharing — graduation, handed over BEFORE migrate: the pool is seeded with the config as its creator", () => {
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  let f: Fixture;
  let pool: PublicKey;
  let FAR_HOUR: number;

  before(async () => {
    FAR_HOUR = farHour(await chainNow());
    f = await splitMarket({ hourUtc: FAR_HOUR });
    await Promise.all([fund(graduator.publicKey, 120), fund(trader.publicKey, 20)]);
    await ensureAta(trader, f.mint);
    await createConfig(f.creator, f.mint);
    // Every step of the curve is a handed-over buy: the whole leg accrues in the launchpad's vault of the config.
    await fillCurve(f, graduator, () => HANDED(f.mint));
    pool = await graduateAndMigrate(graduator, f.mint);
  });

  it("migrate read the handoff record: pool.creator IS the config; the launchpad vault holds the curve's whole creator leg, the DEX vault its floor", async () => {
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    assert.isTrue(p.graduated);
    assert.equal(p.creator.toBase58(), f.config.toBase58(), "seeded with the sharing config, not the creator's wallet");
    const m = await lpAccount.market.fetch(marketPda(f.mint), "confirmed");
    assert.isTrue(m.migrated);
    assert.equal(m.creator.toBase58(), f.creator.publicKey.toBase58(), "Market.creator is untouched — the record is what moved");
    assert.isTrue((await lamportsOf(vaultOf(f.config))) - (await rentFloor()) >= 400_000_000n, "nine 10-SOL buys' creator legs");
    assert.equal(await lamportsOf(vaultOf(f.config, DEX_ID)), await rentFloor());
  });

  it("an AMM BUY of 1 SOL pays the WHOLE gross creator leg — 5,000,000 — into the DEX's ['fee_vault', config], with only the hook's accounts and that vault on the wire (no split, no team vault): no SplitMissing, no SplitPaid, FeeVaultCredited role 3; house 6,000,000 · lp 2,000,000 as on any pool", async () => {
    const { mint, creator, team, config } = f;
    const cfgVault = vaultOf(config, DEX_ID);
    const cfg0 = await lamportsOf(cfgVault);
    const team0 = await lamportsOf(vaultOf(team.publicKey, DEX_ID));
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey, DEX_ID));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const house0 = await lamportsOf(dexTreasury);
    const trader0 = await lamportsOf(trader.publicKey);
    const config0 = await lamportsOf(config);
    const p0 = await dexAccount.pool.fetch(pool, "confirmed");

    const r = await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    measure("DEX swap (buy) — handed over, seeded at migrate", r);

    const gross = dexGrossLegOf(AMM_SWAP_LAMPORTS);
    assert.equal(gross.toString(), "5000000", "fixture: the gross creator leg of a 1 SOL swap");
    assert.equal(((await lamportsOf(cfgVault)) - cfg0).toString(), "5000000", "team + dev + holders, whole, and no top-up");
    assert.equal(await lamportsOf(vaultOf(team.publicKey, DEX_ID)), team0, "the team's DEX vault: nothing");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey, DEX_ID)), creatorVault0, "the creator's DEX vault: nothing");
    assert.deepEqual([team0, creatorVault0], [0n, 0n], "neither was ever opened on this pool");
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0, "the Gold vault: nothing");
    assert.equal(await lamportsOf(config), config0, "the config (the named `creator` slot) is not credited by a swap");
    assert.equal(((await lamportsOf(dexTreasury)) - house0).toString(), "6000000", "House's 60, untouched");
    assert.equal(trader0 - (await lamportsOf(trader.publicKey)), AMM_SWAP_LAMPORTS + r.fee, "the buyer paid amount_in and the fee");
    const p1 = await dexAccount.pool.fetch(pool, "confirmed");
    assert.equal(big(p1.solReserves) - big(p0.solReserves), AMM_SWAP_LAMPORTS - gross - dexBps(AMM_SWAP_LAMPORTS, STD_HOUSE_FEE_BPS), "the pool kept principal + LP");
    const ev = swapEventOf(r.logs);
    assert.deepEqual([ev.amountIn, ev.creatorFee, ev.referralFee, ev.houseFee, ev.lpFee].map(String), ["1000000000", "5000000", "0", "6000000", "2000000"]);
    const c = creditedOf(dex, r.logs);
    assert.deepEqual([c.recipient.toBase58(), c.role, c.amount, c.rentTopUp], [config.toBase58(), 3, 5_000_000n, 0n]);
    assert.lengthOf(named(eventsOf(dex, r.logs), "SplitPaid"), 0, "no SplitPaid on a handed-over pool");
  });

  it("the split and the team's vault MAY still ride and are ignored — the same 5,000,000; the config's DEX vault left out → FeeVaultMissing (6030); the human creator in the creator slot → BadCreatorAccount", async () => {
    const { mint, creator, team, config } = f;
    const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
    await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true, oldRemaining(mint, team.publicKey, DEX_ID));
    assert.equal(((await lamportsOf(vaultOf(config, DEX_ID))) - cfg0).toString(), "5000000");
    assert.equal(await lamportsOf(vaultOf(team.publicKey, DEX_ID)), 0n, "the team's vault rode and received nothing");
    await expectFail(ammSwap(mint, creator.publicKey, trader, AMM_SWAP_LAMPORTS, true, oldRemaining(mint, team.publicKey, DEX_ID)), "BadCreatorAccount", "the pre-handover wire");
    // The vault is found by key under pool.creator: build the swap by hand so the helper does not append it.
    const ix: TransactionInstruction = await dex.methods
      .swap(new BN(AMM_SWAP_LAMPORTS.toString()), new BN(0), true)
      .accountsPartial({
        config: dexConfig, pool, tokenMint: mint, poolToken: ataOf(mint, pool), user: trader.publicKey, userToken: ataOf(mint, trader.publicKey),
        treasury: dexTreasury, creator: config, referrer: null, tokenProgram: TOKEN_2022_PROGRAM_ID, systemProgram: SystemProgram.programId,
        poolQuote: poolQuotePda(mint), poolQuoteVault: null, quoteMint: null, userQuote: null, treasuryQuote: null, creatorQuote: null, referrerQuote: null, quoteTokenProgram: null,
      })
      .instruction();
    await withGoldHook(ix, mint, ataOf(mint, pool), ataOf(mint, trader.publicKey), pool);
    await expectFail(send([ix], [trader]), "FeeVaultMissing", "the config's DEX vault is required");
    ix.keys.push(configVaultKey(mint, LAUNCHPAD_ID));
    await expectFail(send([ix], [trader]), "6030", "the launchpad's vault of the config is not the DEX's");
  });

  it("INSIDE the Golden Hour the AMM waives the WHOLE gross creator leg too: a 1 SOL buy moves 995,000,000 (the buyer keeps 5,000,000), the config's DEX vault receives 0, House 6,000,000 and LP 2,000,000 as ever; a sell hands the leg back with the proceeds; SplitPaid (0, 0, 0, waived), no FeeVaultCredited; the config's vault is still required. Outside the hour the 5,000,000 lands again", async () => {
    // ⚠️ THE HOUR IS FROZEN AT THE HANDOVER (2026-11-16, D4): this describe's
    // pool was handed over at an hour the clock cannot reach, and stays there.
    // Each side of the hour is a pool of its own, its hour set BEFORE the
    // handover (poolHandedOverAtHour) and its pool seeded with the config.
    const w = await poolHandedOverAtHour(() => settledHour(DEX_HOUR_BOUNDARY_MARGIN_SECONDS), trader);
    const { mint, creator, config, pool } = w;
    {
      const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
      const gold0 = await lamportsOf(goldVaultPda(mint));
      const house0 = await lamportsOf(dexTreasury);
      const trader0 = await lamportsOf(trader.publicKey);
      const p0 = await dexAccount.pool.fetch(pool, "confirmed");
      const r = await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
      measure("DEX swap (buy) — handed over, inside the Golden Hour", r);
      const gross = dexGrossLegOf(AMM_SWAP_LAMPORTS);
      assert.equal(gross.toString(), "5000000", "fixture: the gross creator leg of a 1 SOL swap");
      assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), cfg0, "the config's DEX vault: NOTHING in the hour");
      assert.equal((trader0 - (await lamportsOf(trader.publicKey))).toString(), (AMM_SWAP_LAMPORTS - 5_000_000n + r.fee).toString(), "the buyer kept exactly the 5,000,000 creator leg");
      assert.equal(((await lamportsOf(dexTreasury)) - house0).toString(), "6000000", "House's 60 — the hour never touches it");
      assert.equal(await lamportsOf(goldVaultPda(mint)), gold0, "the Gold vault: nothing");
      const p1 = await dexAccount.pool.fetch(pool, "confirmed");
      assert.equal(big(p1.solReserves) - big(p0.solReserves), AMM_SWAP_LAMPORTS - gross - dexBps(AMM_SWAP_LAMPORTS, STD_HOUSE_FEE_BPS), "the pool kept principal + LP, exactly as outside the hour");
      const ev = swapEventOf(r.logs);
      assert.deepEqual([ev.amountIn, ev.creatorFee, ev.referralFee, ev.houseFee, ev.lpFee].map(String), ["995000000", "0", "0", "6000000", "2000000"], "amount_in is what the buyer was charged; the LP's 20 unchanged");
      assert.lengthOf(named(eventsOf(dex, r.logs), "FeeVaultCredited"), 0, "nothing was credited");
      assert.deepEqual(splitPaidOf(dex, r.logs), { team: 0n, dev: 0n, holders: 0n, waived: 5_000_000n }, "the hour's report: the whole gross leg, waived");

      // The config's DEX vault is still required in the hour: build the swap by hand so the helper does not append it.
      const ix: TransactionInstruction = await dex.methods
        .swap(new BN(AMM_SWAP_LAMPORTS.toString()), new BN(0), true)
        .accountsPartial({
          config: dexConfig, pool, tokenMint: mint, poolToken: ataOf(mint, pool), user: trader.publicKey, userToken: ataOf(mint, trader.publicKey),
          treasury: dexTreasury, creator: config, referrer: null, tokenProgram: TOKEN_2022_PROGRAM_ID, systemProgram: SystemProgram.programId,
          poolQuote: poolQuotePda(mint), poolQuoteVault: null, quoteMint: null, userQuote: null, treasuryQuote: null, creatorQuote: null, referrerQuote: null, quoteTokenProgram: null,
        })
        .instruction();
      await withGoldHook(ix, mint, ataOf(mint, pool), ataOf(mint, trader.publicKey), pool);
      await expectFail(send([ix], [trader]), "FeeVaultMissing", "in the hour, the config's DEX vault left out");

      // SELL in the hour: the leg goes out with the proceeds.
      const tokens = (await tokenBal(ataOf(mint, trader.publicKey))) / 4n;
      const house1 = await lamportsOf(dexTreasury);
      const seller0 = await lamportsOf(trader.publicKey);
      const q0 = await dexAccount.pool.fetch(pool, "confirmed");
      const sl = await ammSwap(mint, config, trader, tokens, false);
      measure("DEX swap (sell) — handed over, inside the Golden Hour", sl);
      const q1 = await dexAccount.pool.fetch(pool, "confirmed");
      const sev = swapEventOf(sl.logs);
      const houseFee = (await lamportsOf(dexTreasury)) - house1;
      // out_gross = what left the pool + the LP leg that stayed in it.
      const outGross = big(q0.solReserves) - big(q1.solReserves) + sev.lpFee;
      const sGross = dexGrossLegOf(outGross);
      assert.isTrue(sGross > 0n);
      assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), cfg0, "the config's DEX vault: still nothing");
      assert.equal(houseFee, dexBps(outGross, STD_HOUSE_FEE_BPS), "House's 60 of the exit, unchanged");
      assert.equal(houseFee, sev.houseFee);
      assert.equal(sev.lpFee, ceilBps(outGross, DEFAULT_DEX_FEE_BPS) - sGross - houseFee, "the LP leg of the exit: the (rounded-up) total less the two legs that left");
      assert.equal((await lamportsOf(trader.publicKey)) - seller0 + sl.fee, outGross - ceilBps(outGross, DEFAULT_DEX_FEE_BPS) + sGross, "out_gross − the 1.30% PLUS the whole creator leg — to the lamport");
      assert.equal(sev.amountOut, outGross - ceilBps(outGross, DEFAULT_DEX_FEE_BPS) + sGross);
      assert.deepEqual([sev.creatorFee, sev.referralFee], [0n, 0n]);
      assert.equal(big(q0.solReserves) - big(q1.solReserves), sev.amountOut + houseFee, "sol leaving the pool = seller (leg included) + house");
      assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
      assert.lengthOf(named(eventsOf(dex, sl.logs), "FeeVaultCredited"), 0);
      assert.deepEqual(splitPaidOf(dex, sl.logs), { team: 0n, dev: 0n, holders: 0n, waived: sGross });
      assert.equal(hourOf(await chainNow()), (await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed")).hourUtc, "fixture: the clock was inside the market's hour throughout");

      await expectFail(setGoldHour(mint, creator, FAR_HOUR), "HourFrozenAtHandover", "the hour is frozen at the handover, on a migrated market too");

      // ── JUST OUTSIDE: a second pool, handed over with its hour set to the one that ended most recently. ──
      {
        const x = await poolHandedOverAtHour(async () => hourJustEnded(await chainNow()), trader);
        const { mint, config } = x;
        assert.equal((await dexAccount.pool.fetch(x.pool, "confirmed")).creator.toBase58(), config.toBase58(), "fixture: seeded with the config");
        const cfg1 = await lamportsOf(vaultOf(config, DEX_ID));
        const trader1 = await lamportsOf(trader.publicKey);
        const o = await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
        assert.equal(((await lamportsOf(vaultOf(config, DEX_ID))) - cfg1).toString(), "5000000", "the whole gross leg, the moment the hour is not the market's");
        assert.equal(trader1 - (await lamportsOf(trader.publicKey)), AMM_SWAP_LAMPORTS + o.fee, "amount_in in full again");
        assert.equal(swapEventOf(o.logs).amountIn, AMM_SWAP_LAMPORTS);
        const oc = creditedOf(dex, o.logs);
        assert.deepEqual([oc.recipient.toBase58(), oc.role, oc.amount, oc.rentTopUp], [config.toBase58(), 3, 5_000_000n, 0n]);
        assert.lengthOf(named(eventsOf(dex, o.logs), "SplitPaid"), 0);
      }
    }
  });

  it("an AMM SELL: the config's DEX vault receives the exit's whole gross leg (= SwapEvent.creator_fee, referral_fee 0); the seller SwapEvent.amount_out; conservation holds", async () => {
    const { mint, config } = f;
    const tokens = (await tokenBal(ataOf(mint, trader.publicKey))) / 2n;
    const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const house0 = await lamportsOf(dexTreasury);
    const seller0 = await lamportsOf(trader.publicKey);
    const p0 = await dexAccount.pool.fetch(pool, "confirmed");
    const r = await ammSwap(mint, config, trader, tokens, false);
    measure("DEX swap (sell) — handed over", r);
    const p1 = await dexAccount.pool.fetch(pool, "confirmed");
    const ev = swapEventOf(r.logs);
    assert.isTrue(ev.creatorFee > 0n);
    assert.equal(ev.referralFee, 0n);
    assert.equal((await lamportsOf(vaultOf(config, DEX_ID))) - cfg0, ev.creatorFee);
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    assert.equal((await lamportsOf(trader.publicKey)) - seller0 + r.fee, ev.amountOut);
    const houseFee = (await lamportsOf(dexTreasury)) - house0;
    assert.equal(houseFee, ev.houseFee);
    assert.equal(big(p0.solReserves) - big(p1.solReserves), ev.amountOut + ev.creatorFee + houseFee, "sol leaving the pool = seller + the whole creator leg + house");
    // The gross leg is 50 of the tier's 130 — 5/6 of the house's 60, give or take each one's floor.
    assert.isTrue(ev.creatorFee * 6n - ev.houseFee * 5n < 6n && ev.houseFee * 5n - ev.creatorFee * 6n < 6n, "the creator leg is the gross 50 bps");
    const c = creditedOf(dex, r.logs);
    assert.deepEqual([c.recipient.toBase58(), c.role, c.amount], [config.toBase58(), 3, ev.creatorFee]);
    assert.lengthOf(named(eventsOf(dex, r.logs), "SplitPaid"), 0);
  });

  it("distribute sweeps BOTH venues — the launchpad vault (the curve's legs) and the DEX vault (the swaps') — and, unlocked, pays the creator all of it", async () => {
    const { mint, creator, config } = f;
    // One more 1 SOL buy on THIS pool. The Golden Hour spec above used to end
    // with one (its "just outside" buy); since the hour freezes at the
    // handover that buy runs on a pool of its own, so the fixture is restored here.
    await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    const floor = await rentFloor();
    const lpAmt = (await lamportsOf(vaultOf(config))) - floor;
    const dexAmt = (await lamportsOf(vaultOf(config, DEX_ID))) - floor;
    assert.isTrue(lpAmt > 0n && dexAmt >= 15_000_000n, "fixture: both venues have something to sweep");
    const creator0 = await lamportsOf(creator.publicKey);
    const r = await distribute(mint, [rw(creator.publicKey)]);
    measure("distribute_creator_fees_v2 (1 recipient, both venues swept)", r);
    assert.equal((await lamportsOf(creator.publicKey)) - creator0, lpAmt + dexAmt);
    assert.deepEqual(sweptOf(r.logs), { launchpad: lpAmt, dex: dexAmt });
    assert.equal(await lamportsOf(vaultOf(config)), floor);
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), floor);
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
  });

  it("set_pool_creator answers to the launchpad's market PDA alone: a stranger, the creator, and the market PDA unsigned are all refused", async () => {
    const { mint, creator, config } = f;
    const call = (authorityKey: PublicKey) =>
      dex.methods.setPoolCreator(config).accountsPartial({ pool, tokenMint: mint, authority: authorityKey });
    await expectFail(call(stranger.publicKey).signers([stranger]).rpc(TX), "ConstraintSeeds", "a stranger's signature is not the market PDA's");
    await expectFail(call(creator.publicKey).signers([creator]).rpc(TX), "ConstraintSeeds", "nor is the creator's");
    const ix: TransactionInstruction = await call(marketPda(mint)).instruction();
    const slot = ix.keys.find((k) => k.pubkey.equals(marketPda(mint)))!;
    assert.isTrue(slot.isSigner, "fixture: the IDL marks the authority a signer");
    slot.isSigner = false;
    await expectFail(send([ix], [stranger]), "AccountNotSigner", "the right address, unsigned — only the launchpad can sign for it");
    assert.equal((await dexAccount.pool.fetch(pool, "confirmed")).creator.toBase58(), config.toBase58());
  });
});

describe("fee-sharing — graduation, handed over AFTER migrate: the handover repoints the pool through the nested CPI", () => {
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  let f: Fixture;
  let pool: PublicKey;

  before(async () => {
    f = await splitMarket();
    await Promise.all([fund(graduator.publicKey, 120), fund(trader.publicKey, 20)]);
    await ensureAta(trader, f.mint);
    // NOT handed over: the OLD account list on every step, and migrate's handoff slot names an empty address.
    await fillCurve(f, graduator, () => ({ remaining: oldRemaining(f.mint, f.team.publicKey) }));
    pool = await graduateAndMigrate(graduator, f.mint);
  });

  it("an un-handed-over market migrates with the empty handoff slot — pool.creator is the creator's wallet — and swaps exactly as before: team 1,000,000 · holders 2,000,000 · dev 2,000,000, SplitPaid", async () => {
    const { mint, creator, team } = f;
    assert.isFalse(await exists(handoffPda(mint)), "fixture: no record");
    assert.equal((await dexAccount.pool.fetch(pool, "confirmed")).creator.toBase58(), creator.publicKey.toBase58());
    const floor = await rentFloor();
    const team0 = await lamportsOf(vaultOf(team.publicKey, DEX_ID));
    const creator0 = await lamportsOf(vaultOf(creator.publicKey, DEX_ID));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const first = await ammSwap(mint, creator.publicKey, trader, AMM_SWAP_LAMPORTS, true, oldRemaining(mint, team.publicKey, DEX_ID));
    assert.equal((await lamportsOf(vaultOf(team.publicKey, DEX_ID))) - team0, 1_000_000n + topUpOf(floor, team0, 1_000_000n));
    assert.equal((await lamportsOf(goldVaultPda(mint))) - gold0, 2_000_000n);
    assert.equal((await lamportsOf(vaultOf(creator.publicKey, DEX_ID))) - creator0, 2_000_000n + topUpOf(floor, creator0, 2_000_000n));
    assert.lengthOf(named(eventsOf(dex, first.logs), "SplitPaid"), 1);
    // §7's like-for-like baseline: a repeat swap, both vaults funded.
    const again = await ammSwap(mint, creator.publicKey, trader, AMM_SWAP_LAMPORTS, true, oldRemaining(mint, team.publicKey, DEX_ID));
    measure("DEX swap (buy) — normal (10/20/20 split)", again);
  });

  it("create_fee_sharing_config on the MIGRATED market: fee program → launchpad → DEX set_pool_creator, signed by the market PDA; pool.creator becomes the config (PoolCreatorSet); what the creator's DEX vault already held stays the creator's", async () => {
    const { mint, creator, config } = f;
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey, DEX_ID));
    assert.isTrue(creatorVault0 > (await rentFloor()), "fixture: the creator earned on the pool before handing it over");
    const r = await createConfig(creator, mint);
    measure("create_fee_sharing_config (migrated market, nested set_pool_creator)", r);
    await assertHandedOver(f);
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    assert.equal(p.creator.toBase58(), config.toBase58(), "repointed");
    const set = named(eventsOf(dex, r.logs), "PoolCreatorSet");
    assert.lengthOf(set, 1);
    assert.equal(field(set[0].data, "old_creator").toBase58(), creator.publicKey.toBase58());
    assert.equal(field(set[0].data, "new_creator").toBase58(), config.toBase58());
    assert.equal(await lamportsOf(vaultOf(creator.publicKey, DEX_ID)), creatorVault0, "fees credited before the handover stay where they were");
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), await rentFloor());
  });

  it("the next swap behaves exactly as on a pool seeded handed-over: 5,000,000 whole to the DEX's ['fee_vault', config], the team's and creator's vaults and the Gold vault untouched, no SplitPaid; the stale creator slot → BadCreatorAccount", async () => {
    const { mint, creator, team, config } = f;
    await expectFail(ammSwap(mint, creator.publicKey, trader, AMM_SWAP_LAMPORTS, true, oldRemaining(mint, team.publicKey, DEX_ID)), "BadCreatorAccount", "a client still naming the wallet");
    const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
    const team0 = await lamportsOf(vaultOf(team.publicKey, DEX_ID));
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey, DEX_ID));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const trader0 = await lamportsOf(trader.publicKey);
    const r = await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    measure("DEX swap (buy) — handed over, repointed after migrate", r);
    assert.equal(((await lamportsOf(vaultOf(config, DEX_ID))) - cfg0).toString(), "5000000");
    assert.equal(await lamportsOf(vaultOf(team.publicKey, DEX_ID)), team0);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey, DEX_ID)), creatorVault0);
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    assert.equal(trader0 - (await lamportsOf(trader.publicKey)), AMM_SWAP_LAMPORTS + r.fee);
    const c = creditedOf(dex, r.logs);
    assert.deepEqual([c.recipient.toBase58(), c.role, c.amount, c.rentTopUp], [config.toBase58(), 3, 5_000_000n, 0n]);
    assert.lengthOf(named(eventsOf(dex, r.logs), "SplitPaid"), 0);
    const ev = swapEventOf(r.logs);
    assert.deepEqual([ev.creatorFee, ev.referralFee].map(String), ["5000000", "0"]);
  });

  it("distribute sweeps the DEX vault alone (the launchpad vault never accrued — the curve closed before the handover) and pays the creator the 5,000,000", async () => {
    const { mint, creator, config } = f;
    const floor = await rentFloor();
    assert.equal(await lamportsOf(vaultOf(config)), floor, "fixture: nothing on the launchpad side");
    const creator0 = await lamportsOf(creator.publicKey);
    const r = await distribute(mint, [rw(creator.publicKey)]);
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), "5000000");
    assert.deepEqual(sweptOf(r.logs), { launchpad: 0n, dex: 5_000_000n });
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), floor);
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
  });

  it("§8: the OLD DEX vaults are still their owners' after the handover — the creator and the team each claim_fee_vault what the pool paid them BEFORE it, to the lamport, and a second claim finds nothing (nothing accrues there any more)", async () => {
    const { mint, creator, team, config } = f;
    const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
    const creatorOwed = await claimOldVault(creator, DEX_ID, "the creator's DEX vault");
    const teamOwed = await claimOldVault(team, DEX_ID, "the team's DEX vault");
    // Two un-handed 1 SOL swaps: dev 2,000,000 and team 1,000,000 each, less the floor the first credit of each vault had to fund.
    assert.equal(creatorOwed, 4_000_000n - (await rentFloor()), "dev: 2 × 2,000,000 credited, the floor stays");
    assert.equal(teamOwed, 2_000_000n - (await rentFloor()), "team: 2 × 1,000,000 credited, the floor stays");
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), cfg0, "the config's vault is not what they claimed from");
    assert.equal((await dexAccount.pool.fetch(pool, "confirmed")).creator.toBase58(), config.toBase58());
    // A swap after the claims still pays the config alone.
    await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    assert.equal(((await lamportsOf(vaultOf(config, DEX_ID))) - cfg0).toString(), "5000000");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey, DEX_ID)), await rentFloor());
    assert.equal(await lamportsOf(vaultOf(team.publicKey, DEX_ID)), await rentFloor());
  });

  it("§7: every measured transaction fits one packet (1,232 bytes) and the compute ceiling (1,400,000 CU), and each figure the audit asked for was taken", async () => {
    for (const m of measured) {
      assert.isAtMost(m.size, PACKET_DATA_SIZE, m.label);
      assert.isAtMost(m.cu, MAX_COMPUTE_UNITS, m.label);
    }
    for (const label of [
      "create_fee_sharing_config (Active market)",
      "create_fee_sharing_config (migrated market, nested set_pool_creator)",
      "update_fee_shares_v2 (10 shareholders)",
      "distribute_creator_fees_v2 (10 recipients)",
      "curve buy — normal (10/20/20 split)",
      "curve buy — handed over",
      "DEX swap (buy) — normal (10/20/20 split)",
      "DEX swap (buy) — handed over, seeded at migrate",
      "DEX swap (buy) — handed over, repointed after migrate",
    ]) measuredOf(label);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * §8 — the sequences the audit of 2026-11-15 found unproven.
 * ═══════════════════════════════════════════════════════════════════════════ */

describe("fee-sharing §8 — a Big Red pot from BEFORE the handover, then the lock and a ten-holder distribution over fees swept from BOTH venues", () => {
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  const holders: Keypair[] = Array.from({ length: MAX_SHAREHOLDERS }, () => Keypair.generate());
  const tenShares = (): Share[] => holders.map((h, i) => ({ address: h.publicKey, bps: TEN_SHARES[i] }));
  const tenMetas = (): Meta[] => holders.map((h) => rw(h.publicKey));
  let f: Fixture;
  let pool: PublicKey;
  let pot = 0n;

  before(async () => {
    f = await splitMarket();
    await Promise.all([fund(graduator.publicKey, 120), fund(trader.publicKey, 20), ...holders.map((h) => fund(h.publicKey, 1))]);
    await ensureAta(trader, f.mint);
  });

  it("Big Red ENABLED collects the dev's 20,000,000 of a 10 SOL buy; DISABLED, the market hands over; the pot is still in the Big Red vault and a handed-over buy adds nothing to it", async () => {
    const { mint, creator, team, buyer, config } = f;
    await configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(TX);
    const br0 = await lamportsOf(bigRedVaultPda(mint)); // configure topped it up to rent — read AFTER
    assert.equal(br0, await rentFloor(), "fixture: the Big Red vault starts at its floor");
    await buy(buyer, mint, SOL_IN, { remaining: oldRemaining(mint, team.publicKey) });
    pot = (await lamportsOf(bigRedVaultPda(mint))) - br0;
    assert.equal(pot.toString(), "20000000", "the dev cut of one 10 SOL buy");
    await configureBigRedIx(creator.publicKey, mint, false, 0).signers([creator]).rpc(TX);
    await createConfig(creator, mint);
    await assertHandedOver(f);
    assert.equal((await lamportsOf(bigRedVaultPda(mint))) - br0, pot, "the handover does not touch the pot");
    const cfg0 = await lamportsOf(vaultOf(config));
    await buy(buyer, mint, SOL_IN, HANDED(mint));
    assert.equal(((await lamportsOf(vaultOf(config))) - cfg0).toString(), "50000000", "the whole leg, to the config");
    assert.equal((await lamportsOf(bigRedVaultPda(mint))) - br0, pot, "Big Red collects nothing after the handover");
  });

  it("reclaim_big_red AFTER the handover returns the whole pot to the creator — it is theirs, not the shareholders' — and leaves the vault at its floor; the config and its vaults do not move; the sentinel stands", async () => {
    const { mint, creator, config } = f;
    const creator0 = await lamportsOf(creator.publicKey);
    const cfgVault0 = await lamportsOf(vaultOf(config));
    const config0 = await lamportsOf(config);
    const r = await reclaimBigRed(creator, mint);
    assert.equal((await lamportsOf(creator.publicKey)) - creator0 + r.fee, pot, "the 20,000,000, to the lamport");
    assert.equal(await lamportsOf(bigRedVaultPda(mint)), await rentFloor());
    assert.equal(await lamportsOf(vaultOf(config)), cfgVault0);
    assert.equal(await lamportsOf(config), config0);
    assert.deepEqual(await fetchBigRed(mint), { enabled: false, buybackBps: HANDED_OVER_SENTINEL });
    await expectFail(configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(TX), "CreatorFeesHandedOver", "and it can never be armed again");
  });

  it("after graduation execute_big_red is refused BigRedDisabled on the handed-over market — by the creator and by a stranger — and the pool's creator is the config", async () => {
    const { mint, creator, config } = f;
    await sellOutCurve(f, graduator, () => HANDED(mint));
    pool = await graduateAndMigrate(graduator, mint);
    assert.equal((await dexAccount.pool.fetch(pool, "confirmed")).creator.toBase58(), config.toBase58());
    await expectFail(executeBigRed(creator, mint, creator.publicKey), "BigRedDisabled", "the creator's manual fire");
    await expectFail(executeBigRed(stranger, mint, creator.publicKey), "BigRedDisabled", "the permissionless fire");
  });

  it("update_fee_shares_v2 with fees waiting on BOTH venues: the launchpad claim CPI and the DEX claim CPI both run inside the lock, the admin is paid the sum, the ten new shareholders nothing", async () => {
    const { mint, creator, config } = f;
    await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    const floor = await rentFloor();
    const lpAmt = (await lamportsOf(vaultOf(config))) - floor;
    const dexAmt = (await lamportsOf(vaultOf(config, DEX_ID))) - floor;
    assert.isTrue(lpAmt >= 300_000_000n, "fixture: the curve's handed-over legs wait in the launchpad vault (every buy but the first, which Big Red took its cut of)");
    assert.equal(dexAmt.toString(), "5000000", "fixture: one 1 SOL swap's whole leg waits in the DEX vault");
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE), "fixture: nothing held in the config itself");
    const creator0 = await lamportsOf(creator.publicKey);
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const r = await updateShares(creator, mint, tenShares());
    measure("update_fee_shares_v2 (10 shareholders, both venues swept)", r);
    assert.equal((await lamportsOf(creator.publicKey)) - creator0 + r.fee, lpAmt + dexAmt, "launchpad + DEX, to the admin, to the lamport");
    assert.deepEqual(sweptOf(r.logs), { launchpad: lpAmt, dex: dexAmt });
    assert.deepEqual(await Promise.all(holders.map((h) => lamportsOf(h.publicKey))), before, "the new list was paid nothing from before the lock");
    assert.equal(await lamportsOf(vaultOf(config)), floor);
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), floor);
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
    const locked = named(eventsOf(feeSharing, r.logs), "FeeSharesLocked");
    assert.lengthOf(locked, 1);
    assert.equal(bigField(locked[0].data, "paid_to_admin"), lpAmt + dexAmt);
    const cfg = await fetchConfig(mint);
    assert.isTrue(cfg.adminRevoked);
    assert.deepEqual(cfg.shareholders.map((s) => s.bps), TEN_SHARES);
  });

  it("a distribution to the LOCKED ten-holder list of fees that came from the DEX alone (a buy and a sell on the pool): each holder floor(distributable × bps / 10,000), the creator nothing, the dust stays", async () => {
    const { mint, creator, config } = f;
    await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    await ammSwap(mint, config, trader, (await tokenBal(ataOf(mint, trader.publicKey))) / 3n, false);
    const floor = await rentFloor();
    const D = (await lamportsOf(vaultOf(config, DEX_ID))) - floor;
    assert.isTrue(D > 5_000_000n, "fixture: a buy's 5,000,000 and a sell's leg");
    assert.equal(await lamportsOf(vaultOf(config)), floor, "fixture: the curve is closed — nothing on the launchpad side");
    const before = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const creator0 = await lamportsOf(creator.publicKey);
    const r = await distribute(mint, tenMetas());
    measure("distribute_creator_fees_v2 (10 recipients, DEX-swept, locked)", r);
    const after = await Promise.all(holders.map((h) => lamportsOf(h.publicKey)));
    const shares = TEN_SHARES.map((bps) => shareOf(D, bps));
    assert.deepEqual(after.map((v, i) => v - before[i]), shares, "each shareholder's floor of the DEX-swept fees, to the lamport");
    const dust = D - shares.reduce((x, y) => x + y, 0n);
    assert.deepEqual(sweptOf(r.logs), { launchpad: 0n, dex: D });
    assert.deepEqual(distributedOf(r.logs), { distributable: D, paid: D - dust, owed: 0n, dust });
    assert.equal((await lamportsOf(config)) - (await rentOf(CONFIG_SPACE)), dust);
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator is no longer a shareholder");
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), floor);
  });
});

describe("fee-sharing §8 — handed over at GRADUATED, before migrate: no DEX CPI, and migrate still seeds the pool with the config", () => {
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  let f: Fixture;
  let pool: PublicKey;

  before(async () => {
    f = await splitMarket();
    await Promise.all([fund(graduator.publicKey, 120), fund(trader.publicKey, 20)]);
    await ensureAta(trader, f.mint);
    // NOT handed over on the curve: the old list, so the creator's, the team's and the Gold vault all hold fees.
    await fillCurve(f, graduator, () => ({ remaining: oldRemaining(f.mint, f.team.publicKey) }));
    await graduateOnly(graduator, f.mint);
  });

  it("create_fee_sharing_config on a Graduated, un-migrated market succeeds with no pool to repoint (no PoolCreatorSet); the old vaults keep what the curve paid them", async () => {
    const { mint, creator, team, config } = f;
    const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
    assert.isTrue("graduated" in m.status, "fixture: Graduated");
    assert.isFalse(m.migrated, "fixture: not migrated");
    assert.isFalse(await exists(poolPda(mint)), "fixture: no pool yet");
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const r = await createConfig(creator, mint);
    measure("create_fee_sharing_config (Graduated, un-migrated market)", r);
    await assertHandedOver(f);
    assert.lengthOf(named(eventsOf(dex, r.logs), "PoolCreatorSet"), 0, "the DEX was not called");
    assert.isFalse(await exists(poolPda(mint)));
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0);
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0);
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    assert.equal(await lamportsOf(vaultOf(config)), await rentFloor());
    assert.equal(await lamportsOf(vaultOf(config, DEX_ID)), await rentFloor());
  });

  it("migrate AFTER that handover seeds pool.creator = the config, and the first swap pays the whole 5,000,000 to the DEX's ['fee_vault', config] — team, creator and Gold vaults nothing, no SplitPaid", async () => {
    const { mint, creator, team, config } = f;
    pool = await initPoolAndMigrate(graduator, mint);
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    assert.isTrue(p.graduated);
    assert.equal(p.creator.toBase58(), config.toBase58(), "seeded with the sharing config");
    const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const r = await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    assert.equal(((await lamportsOf(vaultOf(config, DEX_ID))) - cfg0).toString(), "5000000");
    assert.equal(await lamportsOf(vaultOf(team.publicKey, DEX_ID)), 0n);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey, DEX_ID)), 0n);
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    const c = creditedOf(dex, r.logs);
    assert.deepEqual([c.recipient.toBase58(), c.role, c.amount, c.rentTopUp], [config.toBase58(), 3, 5_000_000n, 0n]);
    assert.lengthOf(named(eventsOf(dex, r.logs), "SplitPaid"), 0);
  });

  it("the OLD launchpad vaults are still their owners' after the handover: the creator claims the curve's dev cuts and the team its team cuts, to the lamport; and a Gold holder who enrolls after it claims the holders' cuts the curve paid — the Gold vault back at its floor", async () => {
    const { mint, creator, team, config } = f;
    const cfg0 = await lamportsOf(vaultOf(config));
    const creatorOwed = await claimOldVault(creator, LAUNCHPAD_ID, "the creator's launchpad vault");
    const teamOwed = await claimOldVault(team, LAUNCHPAD_ID, "the team's launchpad vault");
    assert.isTrue(creatorOwed >= 160_000_000n && teamOwed >= 80_000_000n, "eight full 10 SOL buys' dev (20,000,000) and team (10,000,000) cuts, and the clipped ninth's");
    assert.equal(await lamportsOf(vaultOf(config)), cfg0, "the config's vault is not what they claimed from");
    // Nobody was enrolled while the curve traded, so the whole holders income waits for the first enrolled balance (sigma-gold `enroll`).
    const floor = await rentFloor();
    const { paid, vault0 } = await enrollAndClaimGold(mint, graduator);
    const waiting = vault0 - floor;
    assert.isTrue(waiting >= 160_000_000n, "fixture: the curve's holders cuts were in the Gold vault");
    assert.isTrue(paid > 0n && waiting - paid >= 0n && waiting - paid < 2n, `the holders' cuts from before the handover, less at most the index's one-lamport floor (paid ${paid} of ${waiting})`);
  });

  it("LARGE tier BY RESERVES (the 5 bps creator leg): the buy that carries the handed-over pool over the 170,455 SOL line pays the STANDARD whole leg; the next 1 SOL swap pays the whole 500,000 to the config's DEX vault; house 500,000 · lp 2,000,000 — and the stored flag never moved", async () => {
    // ⚠️ THIS SPEC USED TO CALL `set_pool_tier(true)`. The DEX no longer prices
    // a swap off that flag (and the instruction refuses, 6034): the tier is
    // computed on every swap from the pool's PRE-TRADE reserves and the mint's
    // live supply. So the fixture is a real crossing — ≈1,650 SOL of buys on a
    // local validator whose faucet is unlimited.
    const { mint, config } = f;
    const whale = Keypair.generate();
    for (let i = 0; i < 5; i++) await fund(whale.publicKey, 500);
    await ensureAta(whale, mint);
    const state = async () => {
      const p = await dexAccount.pool.fetch(pool, "confirmed");
      const supply = await mintSupply(connection, mint);
      const solRes = big(p.solReserves);
      const tokRes = big(p.tokenReserves);
      return { p, supply, solRes, tokRes, large: isLargeCap(supply, solRes, tokRes) };
    };
    const s0 = await state();
    assert.isFalse(s0.large, "fixture: a freshly graduated pool is far under the line");
    // One buy, sized to end 2 SOL of reserves past the line — charged the
    // PRE-TRADE (STANDARD) tier on its whole size.
    const crossing = buyToReach(s0.solRes, lineSolReserves(s0.supply, s0.solRes, s0.tokRes) + 4_000_000_000n);
    const cfgA = await lamportsOf(vaultOf(config, DEX_ID));
    const houseA = await lamportsOf(dexTreasury);
    const rA = await ammSwap(mint, config, whale, crossing, true);
    const evA = swapEventOf(rA.logs);
    const grossA = dexBps(crossing, SPLIT_LEG_BPS);
    assert.equal((await lamportsOf(vaultOf(config, DEX_ID))) - cfgA, grossA, "the crossing buy pays the STANDARD tier's whole 50-bps leg to the config");
    assert.equal((await lamportsOf(dexTreasury)) - houseA, dexBps(crossing, STD_HOUSE_FEE_BPS), "and Sigma its STANDARD 60");
    assert.equal(evA.creatorFee + evA.referralFee + evA.houseFee + evA.lpFee, ceilBps(crossing, DEFAULT_DEX_FEE_BPS), "1.30%, the total rounded up");
    const s1 = await state();
    assert.isTrue(s1.large, "fixture: the pool's own reserves now put it in the LARGE tier");
    assert.isFalse(s1.p.largeCap, "and the stored flag is still false — nothing reads it");

    const cfg0 = await lamportsOf(vaultOf(config, DEX_ID));
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const house0 = await lamportsOf(dexTreasury);
    const r = await ammSwap(mint, config, trader, AMM_SWAP_LAMPORTS, true);
    measure("DEX swap (buy) — handed over, large tier (reserve-derived)", r);
    assert.equal(dexBps(AMM_SWAP_LAMPORTS, LARGE_CREATOR_FEE_BPS).toString(), "500000");
    assert.equal(((await lamportsOf(vaultOf(config, DEX_ID))) - cfg0).toString(), "500000", "the tier's whole creator leg");
    assert.equal((await lamportsOf(dexTreasury)) - house0, dexBps(AMM_SWAP_LAMPORTS, LARGE_HOUSE_FEE_BPS));
    assert.equal(await lamportsOf(goldVaultPda(mint)), gold0);
    const ev = swapEventOf(r.logs);
    assert.deepEqual([ev.creatorFee, ev.referralFee, ev.houseFee, ev.lpFee], [500_000n, 0n, 500_000n, dexBps(AMM_SWAP_LAMPORTS, LARGE_LP_FEE_BPS)]);
    const c = creditedOf(dex, r.logs);
    assert.deepEqual([c.recipient.toBase58(), c.role, c.amount], [config.toBase58(), 3, 500_000n]);
    assert.lengthOf(named(eventsOf(dex, r.logs), "SplitPaid"), 0);
  });
});

describe("fee-sharing §8 — create + lock in ONE transaction, and the lock refused by name when the admin cannot be paid", () => {
  it("create_fee_sharing_config + update_fee_shares_v2 in a single transaction (the client's default path), with the LARGEST list that fits one packet beside the create: handed over and locked at once, nothing to pay the admin", async () => {
    const f = await splitMarket();
    const { mint, creator, config } = f;
    const all: Keypair[] = Array.from({ length: MAX_SHAREHOLDERS }, () => Keypair.generate());
    await Promise.all(all.map((h) => fund(h.publicKey, 1)));
    const createIx = await createConfigIx(creator.publicKey, mint);
    let n = MAX_SHAREHOLDERS;
    let size: number | null = null;
    for (; n >= 1; n--) {
      size = wireSizeOf([createIx, await updateSharesIx(creator.publicKey, mint, evenShares(all.slice(0, n)))], creator.publicKey);
      if (size !== null) break;
    }
    assert.isTrue(n >= 2, "fixture: at least a two-holder list rides with the create");
    const list = evenShares(all.slice(0, n));
    assert.equal(list.reduce((x, s) => x + s.bps, 0), SHARE_BPS);
    const before = await Promise.all(all.map((h) => lamportsOf(h.publicKey)));
    const r = await send([createIx, await updateSharesIx(creator.publicKey, mint, list)], [creator]);
    measure(`create + lock in one transaction (${n} shareholders — the most that fit one packet)`, r);
    assert.equal(r.size, size, "the probe measured the wire it sent");
    const cfg = await fetchConfig(mint);
    assert.isTrue(cfg.adminRevoked, "locked in the transaction that created it");
    assert.equal(cfg.admin.toBase58(), creator.publicKey.toBase58());
    assert.deepEqual(cfg.shareholders.map((s) => [s.address.toBase58(), s.bps]), list.map((s) => [s.address.toBase58(), s.bps]));
    assert.deepEqual(cfg.owed, Array(n).fill(0n));
    assert.equal((await lpAccount.creatorHandoff.fetch(handoffPda(mint), "confirmed")).recipient.toBase58(), config.toBase58());
    assert.equal((await fetchBigRed(mint)).buybackBps, HANDED_OVER_SENTINEL);
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
    const locked = named(eventsOf(feeSharing, r.logs), "FeeSharesLocked");
    assert.lengthOf(locked, 1);
    assert.equal(bigField(locked[0].data, "paid_to_admin"), 0n, "nothing had accrued");
    assert.deepEqual(sweptOf(r.logs), { launchpad: 0n, dex: 0n });
    assert.deepEqual(await Promise.all(all.map((h) => lamportsOf(h.publicKey))), before);
    // And the locked market trades: the next buy's whole leg reaches the config's vault.
    const cfg0 = await lamportsOf(vaultOf(config));
    await buy(f.buyer, mint, SOL_IN, HANDED(mint));
    assert.equal(((await lamportsOf(vaultOf(config))) - cfg0).toString(), "50000000");
    await expectFail(updateShares(creator, mint, list), "AdminRevoked");
  });

  it("an EMPTY admin wallet with someone else paying the transaction fee: a lock that owes the admin less than a wallet's rent-exempt minimum is refused AdminNotPayable (6011) — nothing swept, nothing locked; once the wallet is funded the same lock goes through and pays it", async () => {
    const f = await splitMarket();
    const { mint, creator, buyer, config } = f;
    const holder = Keypair.generate();
    await fund(holder.publicKey, 1);
    const list: Share[] = [{ address: holder.publicKey, bps: SHARE_BPS }];
    await createConfig(creator, mint);
    await buy(buyer, mint, SMALL_BUY_LAMPORTS, HANDED(mint));
    const floor = await rentFloor();
    const owed = (await lamportsOf(vaultOf(config))) - floor;
    assert.equal(owed.toString(), "500000", "fixture: the creator leg of a 0.1 SOL buy");
    assert.isTrue(owed < floor, "fixture: less than a bare wallet's rent-exempt minimum");
    // The admin sends away every lamport: the account ceases to exist. It can still SIGN.
    const bal = await lamportsOf(creator.publicKey);
    const drained = await send([SystemProgram.transfer({ fromPubkey: creator.publicKey, toPubkey: wallet.publicKey, lamports: bal - 5_000n })], [creator], { budget: false });
    assert.equal(drained.fee, 5_000n, "fixture: one signature");
    assert.equal(await lamportsOf(creator.publicKey), 0n, "fixture: an empty admin wallet");
    const holder0 = await lamportsOf(holder.publicKey);

    await expectFail(updateShares(creator, mint, list, undefined, wallet), "AdminNotPayable", "0 + 500,000 is under the rent-exempt minimum");
    await expectFail(updateShares(creator, mint, list, undefined, wallet), "6011");
    assert.isFalse((await fetchConfig(mint)).adminRevoked, "not locked");
    assert.equal((await lamportsOf(vaultOf(config))) - floor, owed, "not swept");
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
    assert.equal(await lamportsOf(creator.publicKey), 0n);
    // The pre-lock distribution DEFERS the same credit rather than failing — and the earmark is still the admin's at the lock.
    const d = await distribute(mint, [rw(creator.publicKey)]);
    assert.deepEqual(distributedOf(d.logs), { distributable: owed, paid: 0n, owed, dust: 0n });
    assert.deepEqual((await fetchConfig(mint)).owed, [owed]);
    await expectFail(updateShares(creator, mint, list, undefined, wallet), "AdminNotPayable", "the earmark is the admin's too, and still cannot land");

    // Funded to the rent-exempt minimum, the same relayed lock lands and pays the earmark.
    await send([SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: creator.publicKey, lamports: floor })], [wallet], { budget: false });
    const r = await updateShares(creator, mint, list, undefined, wallet);
    assert.equal(await lamportsOf(creator.publicKey), floor + owed, "the admin signed, paid no fee, and received what accrued before the lock");
    const cfg = await fetchConfig(mint);
    assert.isTrue(cfg.adminRevoked);
    assert.deepEqual(cfg.owed, [0n]);
    assert.equal(await lamportsOf(config), await rentOf(CONFIG_SPACE));
    assert.equal(await lamportsOf(holder.publicKey), holder0, "the new shareholder received nothing from before the lock");
    const locked = named(eventsOf(feeSharing, r.logs), "FeeSharesLocked");
    assert.equal(bigField(locked[0].data, "paid_to_admin"), owed);
  });
});
