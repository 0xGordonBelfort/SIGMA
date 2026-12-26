/**
 * Sigma Gold — localnet integration tests (docs/TOKEN_CONTRACTS_SPEC.md §3, on
 * the fee-split contract docs/fee-split-pivot-2026-10-11.md §6).
 * Programs under test: sigma-launchpad (`create_launch_split` at the
 * holders-only ratio 0/0/50 — `create_launch_gold` is RETIRED — the split
 * routing inside buy/sell's creator-leg branch, the split-aware probes in
 * configure_big_red / init_quote_config), sigma-gold (the COMPOSITE Token-2022
 * transfer hook, enroll/claim/sync/set_gold_hour) and sigma-dex (the gold hook
 * admitted by the guard, the same split routing on `swap`).
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 *   LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/gold.ts
 *
 * ── THE FIXTURE IS A 0/0/50 SPLIT ───────────────────────────────────────────
 * Since the pivot every Gold-hooked mint IS a split launch: the holders-only
 * market this file has always measured is `create_launch_split(team 0, dev 0,
 * holders 50, hour h)` on the composite hook, and every trade on it shows the
 * `["split", mint]` row or is refused (`SplitMissing` 6092 on the curve, 6028
 * on the AMM). With the whole leg the holders', the CURVE figures below are
 * the lamports the retired Gold create produced: the vault takes the whole
 * 0.50% and the hour waives the whole 0.50%. ON THE AMM THE HOUR NOW WAIVES THE
 * WHOLE 0.50% TOO — the legacy path waived the creator's own 40 and sent the
 * unreferred 10 to the vault; a split pool has no referral leg at all, its
 * GROSS 50-bps leg (ONE floor of 40 + 10, `apply_split`) is divided by the
 * ratio, and the holders' cut — all of it, here — is what the hour waives
 * (O4). The pre-pivot AMM figures survive only as the LEGACY path of a
 * plain-mint pool, pinned in tests/fee-split.ts.
 *
 * ── THE REMAINING-ACCOUNTS CONTRACT THIS FILE SENDS ─────────────────────────
 * Curve `buy`/`sell` and DEX `swap`: the composite hook's accounts (spl-token's
 * standard resolver: FIVE extras + the hook program + its validation account)
 * and `["split", mint]` read-only; with team_bps 0 nothing else. A hooked mint
 * whose Gold accounts are absent is refused `GoldAccountsMissing` — the probe
 * runs BEFORE the split check, so that is the error whether or not the split
 * is on the wire; a hooked mint whose split is absent (hook accounts present)
 * is refused `SplitMissing`. `configure_big_red` / `init_quote_config`: the
 * mint AND the split (with the mint alone the probe sees a Gold mint and the
 * LEGACY refusal fires — pinned here as the legacy arm). `migrate`,
 * sigma-gold's own enroll/claim/sync and a plain `transfer_checked` never read
 * the split (no `find_launch_split` in those handlers): the hook's accounts
 * alone, and this file sends exactly that.
 *
 * ── WHAT IS PROVEN HERE AND NOWHERE ELSE ───────────────────────────────────
 * The money path. Outside the creator's hour every curve buy and sell, and
 * every AMM swap after graduation, moves the 0.5% creator leg (the gross 50
 * on the AMM) into the Gold vault TO THE LAMPORT and the creator's wallet
 * does not move. Inside the hour the same trades leave the vault untouched
 * and the trader keeps the leg — a buyer is debited `sol_in − leg`, a seller
 * is credited `proceeds + leg`. The hook is live on the real value path: the
 * same buy that passes with the gold accounts is refused `GoldAccountsMissing`
 * without them, and the accumulator is checked against the TS mirror of
 * math.rs (`claimable`) at every step: the first enrollee takes the income
 * that waited for it, a later reflection splits pro-rata by tracked balance,
 * a plain transfer moves the balance (and the future share) with the tokens,
 * an un-enrolled recipient earns nothing, and `claim` pays exactly what was
 * quoted while the vault debits exactly that.
 *
 * ── WHAT THE VALIDATOR CANNOT DO ────────────────────────────────────────────
 * It cannot move its clock. "Inside the hour" is therefore proven by moving
 * the HOUR to the clock (`set_gold_hour(now's hour)`, waiting out the last
 * minute of an hour when the boundary is that close) and "outside" by moving
 * it twelve hours away. The boundary second itself and the 23→0 wrap are
 * PENDING here, named with the reason, and pinned in sigma-gold's math.rs
 * (`hour_window_is_half_open_on_the_wall_clock`, `hour_window_wraps_at_midnight`)
 * and the DEX's copy (`gold_hour_window_is_half_open_and_wraps`).
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import {
  AddressLookupTableProgram,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PACKET_DATA_SIZE,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  AuthorityType,
  ExtensionType,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAccount,
  createAssociatedTokenAccountIdempotent,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
  setAuthority,
} from "@solana/spl-token";
import { assert } from "chai";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultPda, pushFeeVaults } from "./lib/fee-vaults";
import * as fs from "fs";
import * as path from "path";

// One commitment for every read, write and preflight — see
// tests/marketing-bolt-on.ts for the measured reason.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;

// Every id is read out of the IDL the build wrote — never pasted.
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const goldIdl = loadIdl("sigma_gold");
const paperhandsIdl = loadIdl("sigma_paperhands");
const launchpadIdl = loadIdl("sigma_launchpad");
const dexIdl = loadIdl("sigma_dex");
const gold = new anchor.Program(goldIdl as anchor.Idl, provider);
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const dex = new anchor.Program(dexIdl as anchor.Idl, provider);
const GOLD_ID = new PublicKey(goldIdl.address);
const PAPERHANDS_ID = new PublicKey(paperhandsIdl.address);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);

type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const goldAccount = gold.account as unknown as Fetchable;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
const NO_GOLD_HOUR = 255; // mirrors sigma-launchpad::NO_GOLD_HOUR
const BPS_DENOMINATOR = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const STD_CREATOR_FEE_BPS = 40; // mirrors sigma-dex::STD_CREATOR_FEE_BPS
const STD_REFERRAL_FEE_BPS = 10; // mirrors sigma-dex::STD_REFERRAL_FEE_BPS
const STD_HOUSE_FEE_BPS = 60; // mirrors sigma-dex::STD_HOUSE_FEE_BPS
const SPLIT_LEG_BPS = 50; // mirrors sigma-dex::SPLIT_LEG_BPS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
const MAX_HOUR_UTC = 23; // mirrors sigma-gold::MAX_HOUR_UTC

/* ── fixture numbers ── */
const ACC_PRECISION = 1n << 64n; // local — sigma-gold::ACC_PRECISION is `1u128 << 64`, not a literal the gate can evaluate
const BUY_LAMPORTS = 1_000_000_000; // local — 1 SOL per curve buy
const BIG_BUY_LAMPORTS = 2_000_000_000; // local — 2 SOL: the reflection that splits pro-rata
const GRADUATION_BUY_LAMPORTS = 10_000_000_000; // local — 10 SOL per step toward the 85 SOL threshold
const AMM_BUY_LAMPORTS = 500_000_000; // local — 0.5 SOL on the AMM: fee 6,500,000 → gross creator leg 2,500,000 · house 3,000,000 · lp 1,000,000
const CU_LIMIT = 1_000_000; // local — launchpad → Token-2022 → gold hook (sync + two rows) is past the 200k default; the one marketing-bearing create (Gold CPI + allocation + vault + two mints) is the budget tests/marketing-bolt-on.ts runs at
/** What the app asks for on a Big Red fire: src/lib/solana/bigRedFire.ts. */
const APP_FIRE_COMPUTE_UNITS = 1_000_000;
const HOUR_BOUNDARY_MARGIN_SECONDS = 75; // local — if the clock is this close to the top of the hour, wait for the next one before an "inside the hour" spec
const MARKETING_BPS = 1_000; // local — the 10% slider, for the one launch here that carries the airdrop beside Gold
const CAMPAIGN_WINDOW_SECONDS = 604_800; // local — the 7-day window the creation flow defaults to

/* ── PDA helpers (must mirror src/lib/gold/pda.ts and the programs' seeds) ── */
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId);
// sigma-gold
const goldConfigPda = (mint: PublicKey) => pda([seed("gold"), mint.toBuffer()], GOLD_ID)[0];
const goldVaultPda = (mint: PublicKey) => pda([seed("gold_vault"), mint.toBuffer()], GOLD_ID)[0];
const holderPda = (mint: PublicKey, owner: PublicKey) => pda([seed("holder"), mint.toBuffer(), owner.toBuffer()], GOLD_ID)[0];
const goldExtraMetasPda = (mint: PublicKey) => pda([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID)[0];
// sigma-launchpad — same seeds as tests/big-red.ts and tests/fee-split.ts
const lpConfigPda = pda([seed("config")], LAUNCHPAD_ID)[0];
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const lpVaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const lpVaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")], LAUNCHPAD_ID)[0];
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], LAUNCHPAD_ID)[0];
/** ["creator_handoff", mint] — `migrate`'s 20th account; holds a record only once the creator leg is handed to fee sharing. */
const creatorHandoffPda = (mint: PublicKey) => pda([seed("creator_handoff"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const bigRedQuoteVaultPda = (mint: PublicKey) => pda([seed("bigred_vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const contributionPda = (market: PublicKey, user: PublicKey) => pda([seed("contribution"), market.toBuffer(), user.toBuffer()], LAUNCHPAD_ID)[0];
/** ["split", mint] — the launch's locked three-way division of the creator leg (0/0/50 here). */
const splitPda = (mint: PublicKey) => pda([seed("split"), mint.toBuffer()], LAUNCHPAD_ID)[0];
/** The marketing bolt-on's rows — launchpad-owned, launchpad seeds (tests/marketing-bolt-on.ts drives them). */
const allocationPda = (mint: PublicKey) => pda([seed("allocation"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const marketingVaultPda = (mint: PublicKey) => pda([seed("marketing_vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
// sigma-dex
const dexConfigPda = pda([seed("config")], DEX_ID)[0];
const poolPda = (mint: PublicKey) => pda([seed("pool"), mint.toBuffer()], DEX_ID)[0];
const lpMintPda = (mint: PublicKey) => pda([seed("lp_mint"), mint.toBuffer()], DEX_ID)[0];
const poolQuotePda = (mint: PublicKey) => pda([seed("pool_quote"), mint.toBuffer()], DEX_ID)[0];

/* ── actors ── */
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // launchpad / DEX Config.authority when this file inits them — the ONE key every suite shares (tests/lib/launchpad-authority.ts)
const creator = Keypair.generate(); // launches the Gold coin; the only signer of set_gold_hour; must never be paid a leg
const h1 = Keypair.generate(); // enrolled holder
const h2 = Keypair.generate(); // enrolled holder
const rando = Keypair.generate(); // buys, never enrolls — untracked, earns nothing
const stranger = Keypair.generate(); // receives a transfer, never enrolls
const empty = Keypair.generate(); // enrolls with no ATA
const graduator = Keypair.generate(); // carries the curve to the threshold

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
const hourOf = (unix: number) => Math.floor(((unix % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY / SECONDS_PER_HOUR);
const ata = (mint: PublicKey, owner: PublicKey, programId = TOKEN_2022_PROGRAM_ID) => getAssociatedTokenAddressSync(mint, owner, true, programId);
async function bal(addr: PublicKey, programId = TOKEN_2022_PROGRAM_ID): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", programId)).amount;
  } catch {
    return 0n;
  }
}
const lamports = async (addr: PublicKey) => BigInt(await connection.getBalance(addr, "confirmed"));
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const big = (v: BN | number | bigint) => BigInt(v.toString());
let RENT_FLOOR = 0n; // the dataless vault's rent-exempt minimum, read once

/** One transaction, compute budget raised, signers[0] paying the fee. Returns
 *  the signature AND the fee the validator charged, so a balance assertion
 *  can be exact rather than "about 5,000 lamports" — and the log lines, so an
 *  assertion can decode what the program REPORTED, not only what it moved. */
async function send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<{ sig: string; fee: bigint; logs: string[] }> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  let fee: bigint | null = null;
  let logs: string[] = [];
  for (let i = 0; i < 10 && fee === null; i++) {
    const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t?.meta) {
      fee = BigInt(t.meta.fee);
      logs = t.meta.logMessages ?? [];
    } else await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(fee !== null, "the transaction's fee is readable");
  return { sig, fee: fee!, logs };
}

/** The compute units a program's top-level instruction consumed (its CPIs
 *  included), from the transaction's logs. Audit gap-02-03: #6 adds two ATA
 *  derivations to every hooked transfer, and its cost had only been estimated. */
function cuOf(logs: string[], programId: PublicKey): number | null {
  const re = new RegExp(`^Program ${programId.toBase58()} consumed (\\d+) of (\\d+) compute units$`);
  let units: number | null = null;
  for (const line of logs) {
    const m = re.exec(line);
    if (m) units = Number(m[1]);
  }
  return units;
}

/** One reading for the D5 report; the localnet log is grepped for CU-READING.
 *  The app's own buy, sell and swap set no compute-unit limit, so a reading
 *  over the 200,000 per-instruction default is a finding, not a pass. */
function cuReading(what: string, logs: string[], programId: PublicKey) {
  const units = cuOf(logs, programId);
  console.log(`CU-READING ${JSON.stringify({ what, units, overDefault200k: units !== null && units > 200_000 })}`);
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

/* ── events: what the programs REPORTED, decoded with their own coders ── */
function lpEvents(logs: string[]): { name: string; data: any }[] {
  const parser = new anchor.EventParser(launchpad.programId, launchpad.coder);
  return [...parser.parseLogs(logs)].map((e) => ({ name: e.name, data: e.data }));
}
/** Anchor's EventParser has reported names in both spellings across versions. */
const named = (evs: { name: string; data: any }[], snake: string, camel: string) =>
  evs.filter((e) => e.name === snake || e.name === camel);
/** The one SplitPaid the launchpad emitted on a curve trade, its four figures as bigints. */
function splitPaidOf(logs: string[]) {
  const sp = named(lpEvents(logs), "SplitPaid", "splitPaid");
  assert.lengthOf(sp, 1, "exactly one SplitPaid");
  const d = sp[0].data;
  return { isBuy: d.isBuy as boolean, team: big(d.team), dev: big(d.dev), holders: big(d.holders), waived: big(d.waived) };
}
/** The DEX's events, decoded with the DEX's coder. Other programs' `Program
 *  data:` lines in the same transaction carry discriminators this coder does
 *  not know and decode to null, so the match is by discriminator. Names are
 *  matched case-insensitively and each field read by either spelling, for the
 *  reason measured in tests/marketing-bolt-on.ts: `Program` camel-cases the IDL. */
function dexEvents(logs: string[]): { name: string; data: any }[] {
  return logs
    .filter((l) => l.startsWith("Program data: "))
    .map((l) => dex.coder.events.decode(l.slice("Program data: ".length)))
    .filter((e): e is NonNullable<typeof e> => !!e)
    .map((e) => ({ name: e.name, data: e.data }));
}
const dexField = (d: any, snake: string): bigint => big(d[snake] ?? d[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())]);
function swapEventOf(logs: string[]) {
  const ev = dexEvents(logs).find((e) => e.name.toLowerCase() === "swapevent");
  assert.ok(ev, `SwapEvent was emitted — ${logs.length} log lines, tail:\n${logs.slice(-6).join("\n")}`);
  const d = ev!.data;
  return {
    amountIn: dexField(d, "amount_in"),
    amountOut: dexField(d, "amount_out"),
    creatorFee: dexField(d, "creator_fee"),
    referralFee: dexField(d, "referral_fee"),
    houseFee: dexField(d, "house_fee"),
    lpFee: dexField(d, "lp_fee"),
  };
}
function dexSplitPaidOf(logs: string[]) {
  const ev = dexEvents(logs).find((e) => e.name.toLowerCase() === "splitpaid");
  assert.ok(ev, "the DEX's SplitPaid emitted");
  const d = ev!.data;
  return { team: dexField(d, "team"), dev: dexField(d, "dev"), holders: dexField(d, "holders"), waived: dexField(d, "waived") };
}

/** Append the composite gold hook's accounts through spl-token's STANDARD
 *  resolver — an independent check on the validation list `initialize` wrote
 *  (the app client derives the same locally, src/lib/gold/hookAccounts.ts).
 *  The composite hook (docs/fee-split-pivot-2026-10-11.md §6.3) added a FIFTH
 *  extra, ["ph", mint, source owner] — the paper-hands row, tolerated absent. */
async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 7, "FIVE extras (gold config, gold vault, two holder rows, the source owner's paper-hands row) + the hook program + the validation account");
  return ix;
}
/* ── the remaining accounts a trade appends after the hook's ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
/** ["split", mint], read-only — REQUIRED on every trade of a hooked mint. */
const splitKey = (mint: PublicKey): Meta => ({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
const mintKey = (mint: PublicKey): Meta => ({ pubkey: mint, isSigner: false, isWritable: false });

/* ── fee math, mirrored from split_trade_fee / curve::fee_cut / split_cuts ── */
/** curve::fee_cut — CEILED since the 2026-11-01 review (L-2): no non-zero trade is
 *  fee-free. A sell's gross is read off the market's own reserve counter below,
 *  so this is the one rounding that decides the seller's lamport. */
const feeOf = (base: bigint) => (base * BigInt(TRADE_FEE_BPS) + BigInt(BPS_DENOMINATOR) - 1n) / BigInt(BPS_DENOMINATOR);
const creatorLegOf = (fee: bigint) => (fee * BigInt(CREATOR_FEE_BPS)) / BigInt(TRADE_FEE_BPS);
type Split = { team: number; dev: number; holders: number };
/** The holders-only launch: the whole creator leg to the vault, nobody else a share. */
const HOLDERS_ONLY: Split = { team: 0, dev: 0, holders: 50 };
/** `split_cuts`: team and holders floor as a ratio of the leg, the dev takes the
 *  remainder. At 0/0/50 the holders' cut IS the leg — asserted, not assumed. */
function cutsOf(creatorSlice: bigint, s: Split) {
  const team = (creatorSlice * BigInt(s.team)) / BigInt(LEG_BPS);
  const holders = (creatorSlice * BigInt(s.holders)) / BigInt(LEG_BPS);
  return { team, holders, dev: creatorSlice - team - holders };
}
const dexBps = (solLeg: bigint, bps: number) => (solLeg * BigInt(bps)) / BigInt(BPS_DENOMINATOR);
/** The DEX's TOTAL fee on a Sigma-launched pool: rounded UP since 2026-11-15
 *  (`sigma_dex::constants::trade_fee_total`). The recipient legs stay floored
 *  (`dexBps`) and the LP leg is `total − the others`. */
const dexTotalFee = (solLeg: bigint) => (solLeg * BigInt(DEFAULT_DEX_FEE_BPS) + BigInt(BPS_DENOMINATOR) - 1n) / BigInt(BPS_DENOMINATOR);
/** A SPLIT pool's GROSS creator leg: ONE floor of 40 + 10 (`apply_split`) —
 *  where the LEGACY path floors the two legs separately and can land one
 *  lamport lower. On a 0/0/50 pool the whole of it is the holders'. */
const dexGrossLegOf = (solLeg: bigint) => dexBps(solLeg, STD_CREATOR_FEE_BPS + STD_REFERRAL_FEE_BPS);
function dexCutsOf(gross: bigint, s: Split) {
  const team = (gross * BigInt(s.team)) / BigInt(SPLIT_LEG_BPS);
  const holders = (gross * BigInt(s.holders)) / BigInt(SPLIT_LEG_BPS);
  return { team, holders, dev: gross - team - holders };
}

/* ── the accumulator, mirrored from math.rs (what src/lib/gold/encode.ts quotes) ── */
type Cfg = { accPerShare: bigint; eligibleSupply: bigint; accounted: bigint; totalReflected: bigint; holders: number; hourUtc: number };
type Holder = { trackedBalance: bigint; accPaid: bigint; pending: bigint; wallet: PublicKey };
async function fetchCfg(mint: PublicKey): Promise<Cfg> {
  const c = await goldAccount.goldConfig.fetch(goldConfigPda(mint));
  return { accPerShare: big(c.accPerShare), eligibleSupply: big(c.eligibleSupply), accounted: big(c.accounted), totalReflected: big(c.totalReflected), holders: c.holders, hourUtc: c.hourUtc };
}
async function fetchHolder(mint: PublicKey, owner: PublicKey): Promise<Holder> {
  const h = await goldAccount.holderState.fetch(holderPda(mint, owner));
  return { trackedBalance: big(h.trackedBalance), accPaid: big(h.accPaid), pending: big(h.pending), wallet: h.wallet };
}
const available = (vaultLamports: bigint) => (vaultLamports > RENT_FLOOR ? vaultLamports - RENT_FLOOR : 0n);
/** `sync` + `checkpoint`: pending + tracked × (projected acc − paid) / 2^64, floored as the program floors. */
function claimable(c: Cfg, h: Holder, vaultLamports: bigint): bigint {
  const avail = available(vaultLamports);
  const delta = avail > c.accounted ? avail - c.accounted : 0n;
  const acc = c.eligibleSupply > 0n ? c.accPerShare + (delta * ACC_PRECISION) / c.eligibleSupply : c.accPerShare;
  const earned = acc > h.accPaid ? (h.trackedBalance * (acc - h.accPaid)) / ACC_PRECISION : 0n;
  return h.pending + earned;
}

/* ── the launch mint: Token-2022 with the gold hook, initialised client-side in the launch transaction ── */
async function hookedMintIxs(payer: PublicKey, mint: PublicKey, mintAuthority: PublicKey, o: { hook?: PublicKey | null } = {}) {
  const hook = o.hook === undefined ? GOLD_ID : o.hook;
  const space = getMintLen(hook ? [ExtensionType.TransferHook] : []);
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  const ixs: TransactionInstruction[] = [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space, lamports, programId: TOKEN_2022_PROGRAM_ID }),
  ];
  if (hook) ixs.push(createInitializeTransferHookInstruction(mint, PublicKey.default, hook, TOKEN_2022_PROGRAM_ID));
  ixs.push(createInitializeMintInstruction(mint, DECIMALS, mintAuthority, null, TOKEN_2022_PROGRAM_ID));
  return ixs;
}

/** The RETIRED create, wire intact: the one spec that calls it expects 6091. */
function createLaunchGoldIx(mint: PublicKey, launcher: PublicKey, hourUtc: number, tokenProgram = TOKEN_2022_PROGRAM_ID) {
  return launchpad.methods
    .createLaunchGold({ fairLaunch: {} }, Array(32).fill(0), 0, hourUtc)
    .accountsPartial({
      config: lpConfigPda,
      market: marketPda(mint),
      mint,
      vaultToken: lpVaultTokenPda(mint),
      vault: lpVaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      goldConfig: goldConfigPda(mint),
      goldVault: goldVaultPda(mint),
      extraAccountMetaList: goldExtraMetasPda(mint),
      goldProgram: GOLD_ID,
      tokenProgram,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}

type CreateArgs = Split & {
  teamWallet?: PublicKey;
  hourUtc: number;
  mode?: any;
  marketingBps?: number;
  windowSeconds?: number;
};
/** `create_launch_split` — the ONE create for every new launch (tests/fee-split.ts's
 *  helper). The two marketing accounts are OPTIONAL: `null` (Anchor's None = the
 *  program id) when marketing_bps is 0, the launchpad's allocation row and vault
 *  when it is not. */
function createLaunchSplitIx(mint: PublicKey, launcher: PublicKey, a: CreateArgs, o: { tokenProgram?: PublicKey } = {}) {
  const marketingOn = (a.marketingBps ?? 0) > 0;
  return launchpad.methods
    .createLaunchSplit(
      a.mode ?? { fairLaunch: {} },
      Array(32).fill(0),
      0,
      a.hourUtc,
      a.teamWallet ?? PublicKey.default,
      a.team,
      a.dev,
      a.holders,
      a.marketingBps ?? 0,
      a.windowSeconds ?? 0
    )
    .accountsPartial({
      config: lpConfigPda,
      market: marketPda(mint),
      mint,
      vaultToken: lpVaultTokenPda(mint),
      vault: lpVaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      goldConfig: goldConfigPda(mint),
      goldVault: goldVaultPda(mint),
      extraAccountMetaList: goldExtraMetasPda(mint),
      launchSplit: splitPda(mint),
      marketingAllocation: marketingOn ? allocationPda(mint) : null,
      marketingVault: marketingOn ? marketingVaultPda(mint) : null,
      goldProgram: GOLD_ID,
      tokenProgram: o.tokenProgram ?? TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}
/** The whole launch transaction: mint account, hook, mint init, then the create. */
async function createLaunchSplit(launcher: Keypair, a: CreateArgs, o: { hook?: PublicKey | null } = {}) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(launcher.publicKey, mint, marketPda(mint), o);
  ixs.push(await createLaunchSplitIx(mint, launcher.publicKey, a));
  const { logs } = await send(ixs, [launcher, mintKp]);
  return { mint, logs };
}
/** THE fixture: a holders-only launch — `create_launch_split(0/0/50, hour)` on
 *  a gold-hooked mint, no team wallet (the default key), no marketing. What
 *  `create_launch_gold(hour)` produced before it was retired. */
async function launchHoldersOnly(launcher: Keypair, hourUtc: number) {
  return createLaunchSplit(launcher, { ...HOLDERS_ONLY, hourUtc });
}

async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint));
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Wait until the clock is comfortably inside an hour, then return that
 *  hour — the one an "inside the hour" spec sets on the market. */
async function settledHour(): Promise<number> {
  for (;;) {
    const now = await chainNow();
    if (now % SECONDS_PER_HOUR < SECONDS_PER_HOUR - HOUR_BOUNDARY_MARGIN_SECONDS) return hourOf(now);
    await new Promise((r) => setTimeout(r, 2_000));
  }
}
/** An hour the clock cannot reach during this suite. */
const farHour = (now: number) => (hourOf(now) + 12) % 24;

/** The buyer's ATA, created in its own transaction (paid by the buyer) so a
 *  spec can read balances AFTER it exists and assert a buy to the lamport. */
async function ensureAta(owner: Keypair, mint: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
}
/** One curve buy: the hook's accounts and the split appended (`hook: false` /
 *  `split: false` are the negative halves of the "the venue requires them"
 *  proofs). Returns the buyer's ATA, the fee the tx paid and its logs. */
type TradeOpts = { hook?: boolean; split?: boolean };
async function curveBuy(buyer: Keypair, mint: PublicKey, lamportsIn: number, o: TradeOpts = {}) {
  const userToken = await ensureAta(buyer, mint);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(lamportsIn), new BN(1), [])
    .accountsPartial({
      config: lpConfigPda,
      market,
      vaultToken: lpVaultTokenPda(mint),
      vault: lpVaultAuthPda(mint),
      user: buyer.publicKey,
      userToken,
      treasury: platformTreasury,
      creator: mktCreator,
      contribution: contributionPda(market, buyer.publicKey),
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  if (o.hook !== false) await withGoldHook(ix, mint, lpVaultTokenPda(mint), userToken, lpVaultAuthPda(mint));
  if (o.split !== false) ix.keys.push(splitKey(mint));
  // Review 2026-11-01: the dev leg's ["fee_vault", creator] (launchpad id).
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator);
  const { fee, logs } = await send([ix], [buyer]);
  return { userToken, fee, logs };
}

async function curveSell(seller: Keypair, mint: PublicKey, tokens: bigint, o: TradeOpts = {}) {
  const userToken = ata(mint, seller.publicKey);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .sell(new BN(tokens.toString()), new BN(0))
    .accountsPartial({
      config: lpConfigPda,
      market,
      vaultToken: lpVaultTokenPda(mint),
      user: seller.publicKey,
      userToken,
      treasury: platformTreasury,
      creator: mktCreator,
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  if (o.hook !== false) await withGoldHook(ix, mint, userToken, lpVaultTokenPda(mint), seller.publicKey);
  if (o.split !== false) ix.keys.push(splitKey(mint));
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator);
  return send([ix], [seller]);
}

/** A plain Token-2022 transfer — NOT through any venue; spl-token resolves
 *  the hook's accounts itself. No split: the hook never reads it. */
async function plainTransfer(mint: PublicKey, from: Keypair, source: PublicKey, destination: PublicKey, tokens: bigint) {
  const ix = await createTransferCheckedWithTransferHookInstruction(
    connection, source, mint, destination, from.publicKey, tokens, DECIMALS, [], "confirmed", TOKEN_2022_PROGRAM_ID
  );
  return send([ix], [from]);
}

/* ── gold-program builders: account order per the IDL ── */
async function enroll(mint: PublicKey, who: Keypair, o: { noAta?: boolean } = {}) {
  const ix: TransactionInstruction = await gold.methods
    .enroll()
    .accountsPartial({
      config: goldConfigPda(mint),
      vault: goldVaultPda(mint),
      mint,
      wallet: who.publicKey,
      holderToken: o.noAta ? null : ata(mint, who.publicKey),
      holder: holderPda(mint, who.publicKey),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return send([ix], [who]);
}
async function claim(mint: PublicKey, who: Keypair) {
  const ix: TransactionInstruction = await gold.methods
    .claim()
    .accountsPartial({
      config: goldConfigPda(mint),
      vault: goldVaultPda(mint),
      wallet: who.publicKey,
      holder: holderPda(mint, who.publicKey),
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return send([ix], [who]);
}
const setGoldHour = (mint: PublicKey, signer: Keypair, hourUtc: number) =>
  gold.methods
    .setGoldHour(hourUtc)
    .accountsStrict({ config: goldConfigPda(mint), creator: signer.publicKey, creatorHandoff: creatorHandoffPda(mint) })
    .signers([signer])
    .rpc();
const syncIx = (mint: PublicKey) =>
  gold.methods.sync().accountsPartial({ config: goldConfigPda(mint), vault: goldVaultPda(mint) }).rpc();

/* ═══════════════════════════════════════════════════════════════════════════ */

describe("sigma-gold — holder reflections and the creator's hour, on a 0/0/50 split launch", () => {
  let mint: PublicKey;
  let FAR_HOUR: number;

  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(authority.publicKey, 10),
      fund(creator.publicKey, 20),
      fund(h1.publicKey, 20),
      fund(h2.publicKey, 20),
      fund(rando.publicKey, 20),
      fund(stranger.publicKey, 5),
      fund(empty.publicKey, 5),
      fund(graduator.publicKey, 200),
    ]);
    RENT_FLOOR = BigInt(await connection.getMinimumBalanceForRentExemption(0));
    // Singletons gated on the upgrade authority — claimed only when nobody
    // has (tests/fee-split.ts and tests/marketing-bolt-on.ts do the same).
    if (!(await exists(lpConfigPda))) {
      await launchpad.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
    }
    if (!(await exists(dexConfigPda))) {
      await dex.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, DEFAULT_DEX_FEE_BPS)
        .accountsPartial({ config: dexConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
    }
    FAR_HOUR = farHour(await chainNow());
  });

  /* ── create_launch_split at 0/0/50 ──────────────────────────────────────── */

  describe("create_launch_split 0/0/50 — the holders-only launch (create_launch_gold is RETIRED)", () => {
    /** A create_launch_split that must be refused: no market, no Gold config afterwards. */
    async function refusedSplit(a: CreateArgs, needle: string, o: { hook?: PublicKey | null } = {}) {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey), o);
      ixs.push(await createLaunchSplitIx(kp.publicKey, creator.publicKey, a));
      await expectFail(send(ixs, [creator, kp]), needle);
      assert.isFalse(await exists(marketPda(kp.publicKey)), "no market was opened");
      assert.isFalse(await exists(goldConfigPda(kp.publicKey)), "no Gold config was opened");
    }

    it("launches on a gold-hooked Token-2022 mint: ['split', mint] reads 0/0/50 with the default team wallet; Gold config at hour h, rent-exempt vault, validation list, the full supply on the curve; LaunchSplitSet", async () => {
      const r = await launchHoldersOnly(creator, FAR_HOUR);
      mint = r.mint;
      const s = await lpAccount.launchSplit.fetch(splitPda(mint));
      assert.equal(s.mint.toBase58(), mint.toBase58());
      assert.deepEqual([s.teamBps, s.devBps, s.holdersBps], [0, 0, 50], "the whole leg is the holders'");
      assert.isTrue(s.teamWallet.equals(PublicKey.default), "no team: the default key is stored");
      const c = await goldAccount.goldConfig.fetch(goldConfigPda(mint));
      assert.equal(c.mint.toBase58(), mint.toBase58());
      assert.equal(c.creator.toBase58(), creator.publicKey.toBase58(), "the launch creator is the hour's owner");
      assert.equal(c.hourUtc, FAR_HOUR);
      assert.isTrue(c.quoteMint.equals(PublicKey.default), "SOL-denominated: the zero key");
      assert.equal(big(c.accPerShare), 0n);
      assert.equal(big(c.eligibleSupply), 0n);
      assert.equal(big(c.totalReflected), 0n);
      assert.equal(c.holders, 0);
      assert.equal(await lamports(goldVaultPda(mint)), RENT_FLOOR, "the vault's rent floor was paid at creation, so it never has to be the first reflection's job");
      const metas = await connection.getAccountInfo(goldExtraMetasPda(mint), "confirmed");
      assert.ok(metas && metas.owner.equals(GOLD_ID), "the hook's validation account exists and is the Gold program's");
      assert.equal(await bal(lpVaultTokenPda(mint)), BigInt(TOTAL_SUPPLY), "the curve holds exactly the supply create_launch mints");
      const m = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.isNull(m.mintAuthority, "fixed supply forever");
      const brs = await lpAccount.bigRedState.fetch(bigRedStatePda(mint));
      assert.isFalse(brs.enabled, "Big Red state exists (buy/sell require it) and is off");
      const market = await lpAccount.market.fetch(marketPda(mint));
      assert.equal(market.creator.toBase58(), creator.publicKey.toBase58());
      const set = named(lpEvents(r.logs), "LaunchSplitSet", "launchSplitSet");
      assert.lengthOf(set, 1, "the split, as its own event");
      assert.deepEqual([set[0].data.teamBps, set[0].data.devBps, set[0].data.holdersBps, set[0].data.hourUtc], [0, 0, 50, FAR_HOUR]);
      assert.lengthOf(named(lpEvents(r.logs), "MarketingAllocated", "marketingAllocated"), 0, "no marketing on this launch");
    });

    it("create_launch_gold is RETIRED: GoldRetiredUseSplit (6091) before any account is written — a valid hour and hour 24 alike", async () => {
      for (const hour of [FAR_HOUR, MAX_HOUR_UTC + 1]) {
        const kp = Keypair.generate();
        const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
        ixs.push(await createLaunchGoldIx(kp.publicKey, creator.publicKey, hour));
        await expectFail(send(ixs, [creator, kp]), "GoldRetiredUseSplit", `hour ${hour}: the retirement fires before the hour is read`);
        assert.isFalse(await exists(marketPda(kp.publicKey)), "no market was opened");
        assert.isFalse(await exists(goldConfigPda(kp.publicKey)), "no Gold config was opened");
      }
    });

    it("the hour exists iff holders do (O4): 0/0/50 with hour 24, and with 255 → SplitHourInvalid", async () => {
      await refusedSplit({ ...HOLDERS_ONLY, hourUtc: MAX_HOUR_UTC + 1 }, "SplitHourInvalid");
      await refusedSplit({ ...HOLDERS_ONLY, hourUtc: NO_GOLD_HOUR }, "SplitHourInvalid");
    });

    it("refuses a mint hooked by paper-hands (SplitMintExtensions) — ONE mint shape, hooked by sigma_gold alone", async () => {
      await refusedSplit({ ...HOLDERS_ONLY, hourUtc: FAR_HOUR }, "SplitMintExtensions", { hook: PAPERHANDS_ID });
    });

    it("refuses a hook-less Token-2022 mint (SplitMintExtensions)", async () => {
      await refusedSplit({ ...HOLDERS_ONLY, hourUtc: FAR_HOUR }, "SplitMintExtensions", { hook: null });
    });

    it("refuses the legacy token program (SplitMintExtensions)", async () => {
      const kp = Keypair.generate();
      const lamportsNeeded = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
      const ixs = [
        SystemProgram.createAccount({ fromPubkey: creator.publicKey, newAccountPubkey: kp.publicKey, space: MINT_SIZE, lamports: lamportsNeeded, programId: TOKEN_PROGRAM_ID }),
        createInitializeMintInstruction(kp.publicKey, DECIMALS, marketPda(kp.publicKey), null, TOKEN_PROGRAM_ID),
        await createLaunchSplitIx(kp.publicKey, creator.publicKey, { ...HOLDERS_ONLY, hourUtc: FAR_HOUR }, { tokenProgram: TOKEN_PROGRAM_ID }),
      ];
      await expectFail(send(ixs, [creator, kp]), "SplitMintExtensions");
      assert.isFalse(await exists(marketPda(kp.publicKey)));
    });

    it("Gold and the airdrop share the ONE hook: a 0/0/50 split WITH marketing_bps 1000 is ACCEPTED — the MarketingAllocation and its vault exist beside the GoldConfig, 10% of the supply minted ON TOP of the curve's", async () => {
      const { mint: m, logs } = await createLaunchSplit(creator, { ...HOLDERS_ONLY, hourUtc: FAR_HOUR, marketingBps: MARKETING_BPS, windowSeconds: CAMPAIGN_WINDOW_SECONDS });
      assert.isTrue(await exists(goldConfigPda(m)), "the Gold config");
      const info = await connection.getAccountInfo(allocationPda(m), "confirmed");
      assert.ok(info && info.owner.equals(LAUNCHPAD_ID), "the allocation row, launchpad-owned, beside it");
      const a = await lpAccount.marketingAllocation.fetch(allocationPda(m));
      assert.equal(a.mint.toBase58(), m.toBase58());
      assert.equal(a.allocationBps, MARKETING_BPS);
      const reserved = (BigInt(TOTAL_SUPPLY) * BigInt(MARKETING_BPS)) / BigInt(BPS_DENOMINATOR);
      assert.equal(big(a.reserved), reserved);
      assert.equal(await bal(marketingVaultPda(m)), reserved, "the marketing vault holds the reserve");
      assert.equal(await bal(lpVaultTokenPda(m)), BigInt(TOTAL_SUPPLY), "the curve's supply is untouched: the reserve is minted on top");
      assert.deepEqual((({ teamBps, devBps, holdersBps }) => [teamBps, devBps, holdersBps])(await lpAccount.launchSplit.fetch(splitPda(m))), [0, 0, 50]);
      const evs = lpEvents(logs);
      assert.lengthOf(named(evs, "MarketingAllocated", "marketingAllocated"), 1);
      assert.lengthOf(named(evs, "LaunchSplitSet", "launchSplitSet"), 1);
    });

    it("create_launch_marketing — the OLD marketing create — is RETIRED (MarketingRetiredUseSplit): the marketing bolt-on rides create_launch_split on this same hook now", async () => {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
      const marketingIdl = loadIdl("sigma_marketing");
      const MARKETING_ID = new PublicKey(marketingIdl.address);
      ixs.push(
        await launchpad.methods
          .createLaunchMarketing({ fairLaunch: {} }, Array(32).fill(0), 0, 1_000)
          .accountsPartial({
            config: lpConfigPda,
            market: marketPda(kp.publicKey),
            mint: kp.publicKey,
            vaultToken: lpVaultTokenPda(kp.publicKey),
            vault: lpVaultAuthPda(kp.publicKey),
            creator: creator.publicKey,
            bigRedState: bigRedStatePda(kp.publicKey),
            marketingConfig: pda([seed("config")], MARKETING_ID)[0],
            marketingAllocation: pda([seed("allocation"), kp.publicKey.toBuffer()], MARKETING_ID)[0],
            marketingVault: pda([seed("marketing_vault"), kp.publicKey.toBuffer()], MARKETING_ID)[0],
            extraAccountMetaList: pda([seed("extra-account-metas"), kp.publicKey.toBuffer()], PAPERHANDS_ID)[0],
            marketingProgram: MARKETING_ID,
            paperhandsProgram: PAPERHANDS_ID,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            rent: SYSVAR_RENT_PUBKEY,
          })
          .instruction()
      );
      await expectFail(send(ixs, [creator, kp]), "MarketingRetiredUseSplit");
    });

    it("sigma-gold `initialize` is CPI-only: a direct call cannot produce the market PDA's signature", async () => {
      const kp = Keypair.generate();
      const fakeMarket = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
      ixs.push(
        await gold.methods
          .initialize(0)
          .accountsPartial({
            market: fakeMarket.publicKey,
            payer: creator.publicKey,
            mint: kp.publicKey,
            config: goldConfigPda(kp.publicKey),
            vault: goldVaultPda(kp.publicKey),
            extraAccountMetaList: goldExtraMetasPda(kp.publicKey),
            systemProgram: SystemProgram.programId,
          })
          .instruction()
      );
      await expectFail(send(ixs, [creator, kp, fakeMarket]), "ConstraintSeeds", "a signer that is not the launchpad's market PDA");
    });
  });

  /* ── outside the hour: the leg goes to the vault ────────────────────────── */

  describe("outside the hour — the creator leg reflects to the vault", () => {
    let legs = 0n; // Σ creator legs routed into the vault so far

    before(async () => {
      await waitPastSnipeWindow(mint);
    });

    it("a buy without the gold accounts is refused GoldAccountsMissing — before any lamport moves, the split on the wire or not (the probe runs first)", async () => {
      const vault0 = await lamports(goldVaultPda(mint));
      await expectFail(curveBuy(h1, mint, BUY_LAMPORTS, { hook: false }), "GoldAccountsMissing");
      await expectFail(curveBuy(h1, mint, BUY_LAMPORTS, { hook: false, split: false }), "GoldAccountsMissing", "no split either: the Gold probe is the first refusal");
      assert.equal(await lamports(goldVaultPda(mint)), vault0);
    });

    it("a buy WITHOUT ['split', mint] (the hook's accounts present) is refused SplitMissing (6092): a Gold-hooked mint is a split launch, and the whole-leg route cannot be reached by omission", async () => {
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      await expectFail(curveBuy(h1, mint, BUY_LAMPORTS, { split: false }), "SplitMissing");
      await expectFail(curveBuy(h1, mint, BUY_LAMPORTS, { split: false }), "6092");
      assert.equal(await lamports(goldVaultPda(mint)), vault0, "a refusal moves nothing");
      assert.equal(await lamports(creator.publicKey), creator0);
    });

    it("a buy routes the 0.5% creator leg — the holders' 50/50 of it — to the Gold vault to the lamport; the creator receives nothing; SplitPaid says team 0 · dev 0 · holders = leg", async () => {
      await ensureAta(h1, mint);
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      const buyer0 = await lamports(h1.publicKey);
      const contribution0 = await lamports(contributionPda(marketPda(mint), h1.publicKey));
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const { fee: txFee, logs } = await curveBuy(h1, mint, BUY_LAMPORTS);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const solForCurve = big(m1.realSolReserves) - big(m0.realSolReserves);
      const fee = feeOf(BigInt(BUY_LAMPORTS));
      assert.equal(solForCurve, BigInt(BUY_LAMPORTS) - fee, "past the snipe window the fee is 1.30% of sol_in");
      const leg = creatorLegOf(fee);
      const cuts = cutsOf(leg, HOLDERS_ONLY);
      assert.deepEqual([cuts.team, cuts.dev, cuts.holders], [0n, 0n, leg], "0/0/50: the holders' cut IS the leg");
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, leg, "the vault grew by exactly the creator leg");
      assert.equal(await lamports(creator.publicKey), creator0, "the creator's wallet did not move");
      // The buyer paid the whole sol_in, the tx fee, the first-buy Contribution
      // rent (read off the account the buy created) and the idempotent ATA
      // instruction's own tx fee (the helper sends it as its own transaction).
      const contributionRent = (await lamports(contributionPda(marketPda(mint), h1.publicKey))) - contribution0;
      assert.isTrue(contributionRent > 0n, "the first buy created the Contribution row");
      assert.equal(buyer0 - (await lamports(h1.publicKey)), BigInt(BUY_LAMPORTS) + txFee + contributionRent + 5_000n, "the buyer paid sol_in in full outside the hour");
      const sp = splitPaidOf(logs);
      assert.isTrue(sp.isBuy);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [0n, 0n, leg, 0n], "SplitPaid carries the three cuts and nothing waived");
      legs += leg;
    });

    it("the hook ran inside the buy: with nobody enrolled the income WAITS in the vault, unaccounted and unlost", async () => {
      const c = await fetchCfg(mint);
      assert.equal(c.accounted, 0n);
      assert.equal(c.totalReflected, 0n);
      assert.equal(c.eligibleSupply, 0n);
      assert.equal(available(await lamports(goldVaultPda(mint))), legs, "the leg is in the vault, waiting for the first enrollee");
    });

    it("enroll two holders: the first takes the waiting income on the next sync, the second starts at the index after it", async () => {
      await curveBuy(h2, mint, BUY_LAMPORTS);
      legs += creatorLegOf(feeOf(BigInt(BUY_LAMPORTS)));
      const b1 = await bal(ata(mint, h1.publicKey));
      const b2 = await bal(ata(mint, h2.publicKey));
      assert.isTrue(b1 > 0n && b2 > 0n);

      await enroll(mint, h1);
      let c = await fetchCfg(mint);
      let r1 = await fetchHolder(mint, h1.publicKey);
      assert.equal(r1.trackedBalance, b1, "tracked starts at the ATA balance");
      assert.equal(r1.accPaid, 0n, "the index was 0: nothing could fold with eligible 0 before this enroll");
      assert.equal(c.eligibleSupply, b1);
      assert.equal(c.holders, 1);
      assert.equal(c.accounted, 0n, "enroll synced BEFORE adding the balance, so the waiting income still waits");
      const vaultLamports = await lamports(goldVaultPda(mint));
      const projected = claimable(c, r1, vaultLamports);
      const waiting = available(vaultLamports);
      assert.isTrue(projected === waiting || projected + 1n === waiting, `projected: the sole enrollee is owed every waiting lamport within one of floor: ${projected} of ${waiting}`);

      await enroll(mint, h2);
      c = await fetchCfg(mint);
      r1 = await fetchHolder(mint, h1.publicKey);
      const r2 = await fetchHolder(mint, h2.publicKey);
      assert.equal(c.eligibleSupply, b1 + b2);
      assert.equal(c.holders, 2);
      assert.equal(c.accounted, legs, "h2's enroll synced the waiting income over h1's balance alone");
      assert.equal(c.totalReflected, legs);
      assert.equal(r2.accPaid, c.accPerShare, "h2 starts at the index AFTER that fold — it was not there for it");
      assert.equal(r2.trackedBalance, b2);
      const owed1 = claimable(c, r1, await lamports(goldVaultPda(mint)));
      assert.isTrue(owed1 === legs || owed1 + 1n === legs, `h1 is owed the waiting legs (${legs}) within one lamport of floor: ${owed1}`);
      assert.equal(claimable(c, r2, await lamports(goldVaultPda(mint))), 0n, "h2 is owed nothing yet");
    });

    it("AlreadyEnrolled on a second enroll; a wallet with no ATA enrolls at zero", async () => {
      await expectFail(enroll(mint, h1), "AlreadyEnrolled");
      await enroll(mint, empty, { noAta: true });
      const r = await fetchHolder(mint, empty.publicKey);
      assert.equal(r.trackedBalance, 0n);
      assert.equal((await fetchCfg(mint)).holders, 3);
    });

    it("a later buy's leg splits pro-rata by tracked balance, to the lamport of floor", async () => {
      const c0 = await fetchCfg(mint);
      const r1 = await fetchHolder(mint, h1.publicKey);
      const r2 = await fetchHolder(mint, h2.publicKey);
      const vault0 = await lamports(goldVaultPda(mint));
      const owed1Before = claimable(c0, r1, vault0);
      const owed2Before = claimable(c0, r2, vault0);
      await curveBuy(rando, mint, BIG_BUY_LAMPORTS);
      const leg = creatorLegOf(feeOf(BigInt(BIG_BUY_LAMPORTS)));
      legs += leg;
      const c1 = await fetchCfg(mint);
      const vault1 = await lamports(goldVaultPda(mint));
      assert.equal(vault1 - vault0, leg);
      assert.equal(c1.accounted, legs, "the hook folded this leg in the same transaction");
      assert.equal(c1.totalReflected, legs);
      const E = c0.eligibleSupply;
      const grow = (leg * ACC_PRECISION) / E;
      assert.equal(c1.accPerShare - c0.accPerShare, grow, "acc_per_share grew by leg × 2^64 / eligible");
      const share1 = (r1.trackedBalance * grow) / ACC_PRECISION;
      const share2 = (r2.trackedBalance * grow) / ACC_PRECISION;
      const owed1 = claimable(c1, await fetchHolder(mint, h1.publicKey), vault1);
      const owed2 = claimable(c1, await fetchHolder(mint, h2.publicKey), vault1);
      // floor(a + b) is floor(a) + floor(b) or one more: the row was not
      // checkpointed between the two reflections, so one floor replaces two.
      const within1 = (got: bigint, want: bigint) => got === want || got === want + 1n;
      assert.isTrue(within1(owed1, owed1Before + share1), `h1's share of the new leg, floored: ${owed1} vs ${owed1Before + share1}`);
      assert.isTrue(within1(owed2, owed2Before + share2), `h2's share of the new leg, floored: ${owed2} vs ${owed2Before + share2}`);
      assert.isTrue(share1 + share2 <= leg && share1 + share2 + 2n >= leg, "Σ shares is the leg less at most one lamport of floor per holder");
      assert.isFalse(await exists(holderPda(mint, rando.publicKey)), "the un-enrolled buyer has no row: it earns nothing and the hook created nothing");
    });

    it("a sell routes the creator leg to the vault; the seller receives the proceeds net of the whole 1.30%; without the split the sell is refused SplitMissing", async () => {
      const r2Before = await fetchHolder(mint, h2.publicKey);
      const tokens = r2Before.trackedBalance / 2n;
      const vault0 = await lamports(goldVaultPda(mint));
      await expectFail(curveSell(h2, mint, tokens, { split: false }), "SplitMissing", "the sell refuses the omission the same way the buy does");
      assert.equal(await lamports(goldVaultPda(mint)), vault0, "a refusal moves nothing");
      const seller0 = await lamports(h2.publicKey);
      const creator0 = await lamports(creator.publicKey);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const { fee: txFee, logs } = await curveSell(h2, mint, tokens);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const gross = big(m0.realSolReserves) - big(m1.realSolReserves);
      const fee = feeOf(gross);
      const leg = creatorLegOf(fee);
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, leg, "the sell's creator leg reached the vault");
      assert.equal((await lamports(h2.publicKey)) - seller0 + txFee, gross - fee, "the seller received gross − fee");
      assert.equal(await lamports(creator.publicKey), creator0);
      const sp = splitPaidOf(logs);
      assert.isFalse(sp.isBuy);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [0n, 0n, leg, 0n]);
      const r2 = await fetchHolder(mint, h2.publicKey);
      assert.equal(r2.trackedBalance, r2Before.trackedBalance - tokens, "the hook moved the sold balance out of h2's tracked balance");
      assert.equal((await fetchCfg(mint)).eligibleSupply, (await fetchHolder(mint, h1.publicKey)).trackedBalance + r2.trackedBalance, "eligible supply is Σ tracked");
      legs += leg;
    });

    it("a transfer between enrolled wallets moves tracked balance (and the future share) with the tokens", async () => {
      const c0 = await fetchCfg(mint);
      const r1 = await fetchHolder(mint, h1.publicKey);
      const r2 = await fetchHolder(mint, h2.publicKey);
      const vault0 = await lamports(goldVaultPda(mint));
      const owed1 = claimable(c0, r1, vault0);
      const owed2 = claimable(c0, r2, vault0);
      const x = r1.trackedBalance / 4n;
      await plainTransfer(mint, h1, ata(mint, h1.publicKey), ata(mint, h2.publicKey), x);
      const c1 = await fetchCfg(mint);
      const n1 = await fetchHolder(mint, h1.publicKey);
      const n2 = await fetchHolder(mint, h2.publicKey);
      assert.equal(n1.trackedBalance, r1.trackedBalance - x);
      assert.equal(n2.trackedBalance, r2.trackedBalance + x);
      assert.equal(c1.eligibleSupply, c0.eligibleSupply, "a transfer between enrolled wallets moves supply, it does not create or destroy it");
      assert.equal(n1.pending, owed1, "the hook checkpointed h1 at its OLD balance before moving it");
      assert.equal(n2.pending, owed2, "and h2 at its old balance before growing it");
      assert.equal(n1.accPaid, c1.accPerShare);
      assert.equal(n2.accPaid, c1.accPerShare);
    });

    it("a transfer to an un-enrolled wallet shrinks the sender's share; the recipient earns nothing", async () => {
      await createAssociatedTokenAccountIdempotent(connection, stranger, mint, stranger.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      const c0 = await fetchCfg(mint);
      const r1 = await fetchHolder(mint, h1.publicKey);
      const x = r1.trackedBalance / 2n;
      await plainTransfer(mint, h1, ata(mint, h1.publicKey), ata(mint, stranger.publicKey), x);
      const c1 = await fetchCfg(mint);
      assert.equal((await fetchHolder(mint, h1.publicKey)).trackedBalance, r1.trackedBalance - x);
      assert.equal(c1.eligibleSupply, c0.eligibleSupply - x, "the untracked recipient's tokens leave the eligible supply");
      assert.isFalse(await exists(holderPda(mint, stranger.publicKey)), "no row was created for the stranger");
      // The next reflection: h1 earns at its smaller balance, h2 at the larger.
      const r1b = await fetchHolder(mint, h1.publicKey);
      const r2b = await fetchHolder(mint, h2.publicKey);
      const vault0 = await lamports(goldVaultPda(mint));
      const owed1 = claimable(c1, r1b, vault0);
      const owed2 = claimable(c1, r2b, vault0);
      await curveBuy(rando, mint, BUY_LAMPORTS);
      const leg = creatorLegOf(feeOf(BigInt(BUY_LAMPORTS)));
      legs += leg;
      const grow = (leg * ACC_PRECISION) / c1.eligibleSupply;
      const c2 = await fetchCfg(mint);
      const vault1 = await lamports(goldVaultPda(mint));
      const got1 = claimable(c2, await fetchHolder(mint, h1.publicKey), vault1);
      const got2 = claimable(c2, await fetchHolder(mint, h2.publicKey), vault1);
      const want1 = owed1 + (r1b.trackedBalance * grow) / ACC_PRECISION;
      const want2 = owed2 + (r2b.trackedBalance * grow) / ACC_PRECISION;
      assert.isTrue(got1 === want1 || got1 === want1 + 1n, `h1 earns at its smaller balance: ${got1} vs ${want1}`);
      assert.isTrue(got2 === want2 || got2 === want2 + 1n, `h2 earns at its larger balance: ${got2} vs ${want2}`);
      assert.isTrue(r2b.trackedBalance > r1b.trackedBalance, "h2's share is now the larger one");
    });

    it("audit #6: a side account re-owned in a loop cannot inflate tracked balance — every enrolled row stays its owner's ATA balance", async () => {
      // On main before #6 the first move below fails this check: the hook
      // credited any account an enrolled owner held, so tokens moved ATA →
      // side account stayed tracked, and re-owning the side account (no hook
      // runs on SetAuthority) let the same tokens be credited again.
      const rowsMatchAtas = async (when: string) => {
        for (const w of [h1, h2]) {
          const r = await fetchHolder(mint, w.publicKey);
          assert.equal(r.trackedBalance, await bal(ata(mint, w.publicKey)), `${when}: tracked == the ATA balance`);
        }
        const tracked = async (w: Keypair) => (await fetchHolder(mint, w.publicKey)).trackedBalance;
        assert.equal(
          (await fetchCfg(mint)).eligibleSupply,
          (await tracked(h1)) + (await tracked(h2)) + (await tracked(empty)),
          `${when}: eligible supply is Σ tracked`
        );
      };
      await rowsMatchAtas("before the loop");
      const start1 = (await fetchHolder(mint, h1.publicKey)).trackedBalance;
      const start2 = (await fetchHolder(mint, h2.publicKey)).trackedBalance;
      const eligible0 = (await fetchCfg(mint)).eligibleSupply;

      const side = Keypair.generate();
      await createAccount(connection, h1, mint, h1.publicKey, side, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      const reown = (from: Keypair, to: Keypair) =>
        setAuthority(connection, from, side.publicKey, from, AuthorityType.AccountOwner, to.publicKey, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      const x = start1 / 4n;
      assert.isTrue(x > 0n, "h1 holds enough to loop");

      for (let i = 1; i <= 3; i++) {
        await plainTransfer(mint, h1, ata(mint, h1.publicKey), side.publicKey, x);
        await rowsMatchAtas(`loop ${i}: h1 ATA → side`);
        await reown(h1, h2);
        await plainTransfer(mint, h2, side.publicKey, ata(mint, h2.publicKey), x);
        await rowsMatchAtas(`loop ${i}: side (now h2's) → h2 ATA`);
        await plainTransfer(mint, h2, ata(mint, h2.publicKey), ata(mint, h1.publicKey), x);
        await rowsMatchAtas(`loop ${i}: h2 ATA → h1 ATA`);
        await reown(h2, h1);
      }

      assert.equal((await fetchHolder(mint, h1.publicKey)).trackedBalance, start1, "three loops later h1 tracks what it started with");
      assert.equal((await fetchHolder(mint, h2.publicKey)).trackedBalance, start2, "and h2 the same");
      assert.equal((await fetchCfg(mint)).eligibleSupply, eligible0, "no balance was created");
      assert.equal(await bal(side.publicKey), 0n, "the side account ends empty");
    });

    it("compute units under #6: a hooked curve buy, curve sell and plain transfer (D5 readings)", async () => {
      const buy = await curveBuy(rando, mint, BUY_LAMPORTS);
      legs += creatorLegOf(feeOf(BigInt(BUY_LAMPORTS)));
      cuReading("curve buy, Gold-hooked split, outside the hour", buy.logs, LAUNCHPAD_ID);
      const held = await bal(ata(mint, rando.publicKey));
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const sell = await curveSell(rando, mint, held / 4n);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      legs += creatorLegOf(feeOf(big(m0.realSolReserves) - big(m1.realSolReserves)));
      cuReading("curve sell, Gold-hooked split, outside the hour", sell.logs, LAUNCHPAD_ID);
      const moved = await plainTransfer(mint, h1, ata(mint, h1.publicKey), ata(mint, h2.publicKey), 1n);
      cuReading("plain hooked transfer between enrolled ATAs", moved.logs, TOKEN_2022_PROGRAM_ID);
      assert.isNotNull(cuOf(buy.logs, LAUNCHPAD_ID), "the buy's launchpad line was in its logs");
    });

    it("claim pays exactly what the mirror quoted and the vault debits exactly that; a second claim is NothingToClaim", async () => {
      const c0 = await fetchCfg(mint);
      const r1 = await fetchHolder(mint, h1.publicKey);
      const vault0 = await lamports(goldVaultPda(mint));
      const quoted = claimable(c0, r1, vault0);
      assert.isTrue(quoted > 0n);
      const wallet0 = await lamports(h1.publicKey);
      const { fee: txFee } = await claim(mint, h1);
      assert.equal((await lamports(h1.publicKey)) - wallet0 + txFee, quoted, "paid to the lamport");
      assert.equal(vault0 - (await lamports(goldVaultPda(mint))), quoted, "the vault debited exactly the claim");
      const r1b = await fetchHolder(mint, h1.publicKey);
      assert.equal(r1b.pending, 0n);
      const c1 = await fetchCfg(mint);
      assert.equal(c1.accounted, available(await lamports(goldVaultPda(mint))), "accounted fell with the vault: no phantom income on the next sync");
      assert.isTrue((await lamports(goldVaultPda(mint))) >= RENT_FLOOR, "the rent floor is untouched");
      await expectFail(claim(mint, h1), "NothingToClaim");
      // An explicit sync folds nothing new.
      await syncIx(mint);
      assert.equal((await fetchCfg(mint)).accounted, c1.accounted);
    });

    it("set_gold_hour: a stranger is Unauthorized, hour 24 is BadHour, the creator moves it", async () => {
      await expectFail(setGoldHour(mint, stranger, 5), "Unauthorized");
      await expectFail(setGoldHour(mint, creator, MAX_HOUR_UTC + 1), "BadHour");
      await setGoldHour(mint, creator, (FAR_HOUR + 1) % 24);
      assert.equal((await fetchCfg(mint)).hourUtc, (FAR_HOUR + 1) % 24);
      await setGoldHour(mint, creator, FAR_HOUR);
    });
  });

  /* ── inside the hour: the leg is not charged ────────────────────────────── */

  describe("inside the hour — the holders' share is the whole leg, and the hour waives it: nobody is paid", () => {
    before(async () => {
      const hour = await settledHour();
      await setGoldHour(mint, creator, hour);
      assert.isTrue(hourOf(await chainNow()) === hour, "the market's hour is the clock's hour");
    });
    after(async () => {
      await setGoldHour(mint, creator, FAR_HOUR);
    });

    it("a buy inside the hour: the vault is unchanged, the creator receives nothing, the buyer kept the leg; SplitPaid.waived is the leg", async () => {
      await ensureAta(rando, mint);
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      const buyer0 = await lamports(rando.publicKey);
      const contribution0 = await lamports(contributionPda(marketPda(mint), rando.publicKey));
      const c0 = await fetchCfg(mint);
      const { fee: txFee, logs } = await curveBuy(rando, mint, BUY_LAMPORTS);
      const leg = creatorLegOf(feeOf(BigInt(BUY_LAMPORTS)));
      assert.equal(await lamports(goldVaultPda(mint)), vault0, "nothing reached the vault");
      assert.equal(await lamports(creator.publicKey), creator0, "nothing reached the creator");
      // + Contribution rent if this was rando's first buy (0 otherwise) and
      // + 5_000 for the idempotent ATA instruction's own tx fee.
      const contributionRent = (await lamports(contributionPda(marketPda(mint), rando.publicKey))) - contribution0;
      assert.equal(buyer0 - (await lamports(rando.publicKey)), BigInt(BUY_LAMPORTS) - leg + txFee + contributionRent + 5_000n, "the buyer was debited sol_in minus the creator leg — 0.8%, not 1.3%");
      assert.equal((await fetchCfg(mint)).accounted, c0.accounted, "nothing to fold");
      const sp = splitPaidOf(logs);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [0n, 0n, 0n, leg], "the holders' cut — the whole leg — was waived");
    });

    it("a sell inside the hour: the seller receives the proceeds PLUS the creator leg; the vault is unchanged", async () => {
      const r2 = await fetchHolder(mint, h2.publicKey);
      const tokens = r2.trackedBalance / 4n;
      const vault0 = await lamports(goldVaultPda(mint));
      const seller0 = await lamports(h2.publicKey);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const { fee: txFee, logs } = await curveSell(h2, mint, tokens);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const gross = big(m0.realSolReserves) - big(m1.realSolReserves);
      const fee = feeOf(gross);
      const leg = creatorLegOf(fee);
      assert.equal(await lamports(goldVaultPda(mint)), vault0);
      assert.equal((await lamports(h2.publicKey)) - seller0 + txFee, gross - fee + leg, "gross − fee + the waived leg");
      assert.equal(splitPaidOf(logs).waived, leg);
    });

    it("PENDING: a trade at exactly hour+1:00:00 is charged the leg again — the boundary second needs a movable clock; pinned in math.rs hour_window_is_half_open_on_the_wall_clock");
    it("PENDING: the window wraps 23→0 at midnight — pinned in math.rs hour_window_wraps_at_midnight and the DEX's gold_hour_window_is_half_open_and_wraps");
  });

  /* ── Big Red and the quote path on a holders-only split ────────────────── */

  describe("a holders-only split has no dev share for Big Red to redirect and no pair asset to take", () => {
    const configureBigRedIx = () =>
      launchpad.methods
        .configureBigRed(true, 5_000, new BN(0))
        .accountsPartial({
          market: marketPda(mint),
          bigRedVault: bigRedVaultPda(mint),
          bigRedState: bigRedStatePda(mint),
          creator: creator.publicKey,
          systemProgram: SystemProgram.programId,
        });

    it("configure_big_red(enabled): the mint alone → GoldMarket (the LEGACY probe, no split on the wire); the mint AND the split → BigRedNothingToRedirect (dev_bps 0); the flag stays off", async () => {
      await expectFail(configureBigRedIx().remainingAccounts([mintKey(mint)]).signers([creator]).rpc(), "GoldMarket", "with the mint alone the probe sees a Gold mint");
      await expectFail(configureBigRedIx().remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(), "BigRedNothingToRedirect", "0/0/50: nothing for Big Red to take");
      assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(mint))).enabled);
    });

    it("configure_big_red with NOTHING passed enables an inert Big Red: the dev cut it would redirect is 0, so the next buy still routes the whole leg to the Gold vault", async () => {
      await configureBigRedIx().signers([creator]).rpc();
      assert.isTrue((await lpAccount.bigRedState.fetch(bigRedStatePda(mint))).enabled, "the flag is on — the struct cannot see the mint without a wire change");
      const br0 = await lamports(bigRedVaultPda(mint));
      const vault0 = await lamports(goldVaultPda(mint));
      const { logs } = await curveBuy(h1, mint, BUY_LAMPORTS);
      assert.equal(await lamports(bigRedVaultPda(mint)), br0, "Big Red's vault did not accrue: the dev share is 0 (O3 — Big Red redirects the dev share only)");
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, creatorLegOf(feeOf(BigInt(BUY_LAMPORTS))));
      assert.equal(splitPaidOf(logs).dev, 0n);
      // Back off, so the graduation below does not run with a flag nobody meant.
      await launchpad.methods
        .configureBigRed(false, 0, new BN(0))
        .accountsPartial({ market: marketPda(mint), bigRedVault: bigRedVaultPda(mint), bigRedState: bigRedStatePda(mint), creator: creator.publicKey, systemProgram: SystemProgram.programId })
        .signers([creator])
        .rpc();
    });

    it("init_quote_config: the mint alone → GoldQuoteMarketUnsupported (the LEGACY probe); the split → SplitHoldersOnQuoteMarket (O6 — a holders share cannot pair); no quote config either way", async () => {
      // A 9-decimal pair asset, the only scale init_quote_config admits.
      const quoteMint = Keypair.generate();
      const lamportsNeeded = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
      await send(
        [
          SystemProgram.createAccount({ fromPubkey: creator.publicKey, newAccountPubkey: quoteMint.publicKey, space: MINT_SIZE, lamports: lamportsNeeded, programId: TOKEN_PROGRAM_ID }),
          createInitializeMintInstruction(quoteMint.publicKey, 9, creator.publicKey, null, TOKEN_PROGRAM_ID),
        ],
        [creator, quoteMint]
      );
      const initQuoteConfig = () =>
        launchpad.methods
          .initQuoteConfig()
          .accountsPartial({
            market: marketPda(mint),
            quoteMint: quoteMint.publicKey,
            quoteConfig: quoteConfigPda(mint),
            quoteVault: quoteVaultPda(mint),
            bigRedQuoteVault: bigRedQuoteVaultPda(mint),
            bigRedVault: bigRedVaultPda(mint),
            creator: creator.publicKey,
            quoteTokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          });
      await expectFail(initQuoteConfig().remainingAccounts([mintKey(mint)]).signers([creator]).rpc(), "GoldQuoteMarketUnsupported", "the mint alone");
      await expectFail(initQuoteConfig().remainingAccounts([splitKey(mint)]).signers([creator]).rpc(), "SplitHoldersOnQuoteMarket", "the split: holders 50 > 0");
      await expectFail(initQuoteConfig().remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(), "SplitHoldersOnQuoteMarket", "both — the split wins the probe");
      assert.isFalse(await exists(quoteConfigPda(mint)));
    });
  });

  /* ── graduation → migrate → AMM ─────────────────────────────────────────── */

  describe("graduation → migrate → the DEX divides the same gross leg the same way", () => {
    /** `referrer` is the DEX's NAMED `Swap::referrer` slot. On a split pool
     *  `resolve_split_team` is the only reader of it: with team_bps 0 it pays
     *  nobody and reads nothing, so a nominee — the trader's own key included —
     *  is ignored outright, and the self-referred specs below are numerically
     *  identical to the unreferred ones by construction. */
    async function ammSwap(user: Keypair, amountIn: bigint, solToToken: boolean, o: TradeOpts & { referrer?: PublicKey } = {}) {
      const pool = poolPda(mint);
      const poolToken = ata(mint, pool);
      const userToken = ata(mint, user.publicKey);
      const { treasury } = await dexAccount.config.fetch(dexConfigPda);
      const { creator: poolCreator } = await dexAccount.pool.fetch(pool);
      const ix: TransactionInstruction = await dex.methods
        .swap(new BN(amountIn.toString()), new BN(0), solToToken)
        .accountsPartial({
          config: dexConfigPda,
          pool,
          tokenMint: mint,
          poolToken,
          user: user.publicKey,
          userToken,
          treasury,
          creator: poolCreator,
          referrer: o.referrer ?? null,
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
      if (o.hook !== false) {
        if (solToToken) await withGoldHook(ix, mint, poolToken, userToken, pool);
        else await withGoldHook(ix, mint, userToken, poolToken, user.publicKey);
      }
      if (o.split !== false) ix.keys.push(splitKey(mint));
      // Review 2026-11-01: the creator's ["fee_vault", creator] under the DEX id.
      pushFeeVaults(ix, DEX_ID, poolCreator);
      return send([ix], [user]);
    }
    /** `math::swap_out`: out = out_res × in / (in_res + in), floored. */
    const swapOut = (inRes: bigint, outRes: bigint, amountIn: bigint) => (outRes * amountIn) / (inRes + amountIn);

    it("hooked buys carry the curve to the graduation threshold, every leg into the vault", async () => {
      const cfg = await lpAccount.config.fetch(lpConfigPda);
      const threshold = big(cfg.graduationSolThreshold);
      const vault0 = await lamports(goldVaultPda(mint));
      let legs = 0n;
      for (let i = 0; i < 12; i++) {
        const m = await lpAccount.market.fetch(marketPda(mint));
        if (big(m.realSolReserves) >= threshold) break;
        const before = await lpAccount.market.fetch(marketPda(mint));
        await curveBuy(graduator, mint, GRADUATION_BUY_LAMPORTS);
        const after = await lpAccount.market.fetch(marketPda(mint));
        // On the graduating (clamped) buy the fee is re-based onto the
        // charged amount: derive it from what the curve took.
        const solForCurve = big(after.realSolReserves) - big(before.realSolReserves);
        const feeBase = (solForCurve * BigInt(BPS_DENOMINATOR) + BigInt(BPS_DENOMINATOR - TRADE_FEE_BPS) - 1n) / BigInt(BPS_DENOMINATOR - TRADE_FEE_BPS);
        legs += creatorLegOf(feeOf(feeBase));
      }
      const m = await lpAccount.market.fetch(marketPda(mint));
      assert.isTrue(big(m.realSolReserves) >= threshold, "graduatable");
      const grew = (await lamports(goldVaultPda(mint))) - vault0;
      assert.isTrue(grew >= legs - 12n && grew <= legs + 12n, `the vault grew by the legs (±1 lamport of gross-up rounding per buy): ${grew} vs ${legs}`);
      assert.equal((await fetchCfg(mint)).accounted, available(await lamports(goldVaultPda(mint))), "every leg was folded by the hook as it landed");
    });

    it("graduate → init_pool → migrate: the DEX guard admits the gold hook and seed_pool receives every reserved token; ['split', mint] outlives the curve", async () => {
      const market = marketPda(mint);
      const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
      await launchpad.methods
        .graduate()
        .accountsPartial({
          config: lpConfigPda,
          market,
          treasury: platformTreasury,
          signer: wallet.publicKey,
          quoteConfig: quoteConfigPda(mint),
          marketQuoteVault: null,
          treasuryQuote: null,
          quoteMint: null,
          quoteTokenProgram: null,
        })
        .rpc();
      const graduated = await lpAccount.market.fetch(market);
      const lpTokens = big(graduated.lpReservedTokens);
      const pool = poolPda(mint);
      const poolToken = ata(mint, pool);
      await dex.methods
        .initPool()
        .accountsPartial({
          config: dexConfigPda,
          pool,
          tokenMint: mint,
          lpMint: lpMintPda(mint),
          poolToken,
          payer: wallet.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .rpc();
      // The migrate's vault → pool transfer is hooked; `migrate` routes no fee
      // and never reads the split, so only the hook's accounts ride.
      const ix: TransactionInstruction = await launchpad.methods
        .migrate()
        .accountsPartial({
          config: lpConfigPda,
          market,
          mint,
          vault: lpVaultAuthPda(mint),
          vaultToken: lpVaultTokenPda(mint),
          dexProgram: DEX_ID,
          dexConfig: dexConfigPda,
          pool,
          poolToken,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          quoteConfig: quoteConfigPda(mint),
          marketQuoteVault: null,
          poolQuote: poolQuotePda(mint),
          poolQuoteVault: null,
          quoteMint: null,
          quoteTokenProgram: null,
          payer: wallet.publicKey,
          systemProgram: SystemProgram.programId,
          // Migrate::treasury, APPENDED LAST (review 2026-11-01): the
          // migration-fee recipient, pinned to config.platform_treasury.
          treasury: (await lpAccount.config.fetch(lpConfigPda)).platformTreasury,
          // Migrate::creator_handoff, APPENDED LAST (fee sharing, 2026-11-15): the
          // ["creator_handoff", mint] slot — empty unless the creator leg was handed over.
          creatorHandoff: creatorHandoffPda(mint),
        })
        .instruction();
      await withGoldHook(ix, mint, lpVaultTokenPda(mint), poolToken, lpVaultAuthPda(mint));
      await send([ix], [wallet]);
      const p = await dexAccount.pool.fetch(pool);
      assert.isTrue(p.graduated, "the pool is live");
      assert.equal(big(p.tokenReserves), lpTokens, "every reserved token reached the pool");
      assert.equal(p.creator.toBase58(), creator.publicKey.toBase58(), "a creator-bearing (standard tier) pool");
      assert.isTrue((await lpAccount.market.fetch(market)).migrated);
      assert.isTrue(await exists(splitPda(mint)), "['split', mint] outlives the curve: the AMM reads the same row");
    });

    it("an AMM swap without the gold accounts is refused GoldAccountsMissing; without ['split', mint] it is refused SplitMissing (6028) — the DEX follows the launchpad's rule", async () => {
      await createAssociatedTokenAccountIdempotent(connection, rando, mint, rando.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      const vault0 = await lamports(goldVaultPda(mint));
      await expectFail(ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true, { hook: false }), "GoldAccountsMissing");
      await expectFail(ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true, { split: false }), "SplitMissing", "hook accounts only");
      await expectFail(ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true, { split: false }), "6028");
      assert.equal(await lamports(goldVaultPda(mint)), vault0, "a refusal moves nothing");
    });

    // ⚠️ THE LEG IS THE SPLIT POOL'S GROSS 50, ONE FLOOR — AND IT IS ALL THE HOLDERS'.
    // The legacy path folded an absent referrer's 10 bps into the creator leg
    // and floored 40 and 10 separately; a split pool has no referral leg at all:
    // `apply_split` takes ONE floor of 40 + 10 and divides it by the ratio, so
    // on 0/0/50 the whole gross is the holders'. `SwapEvent.creator_fee` is the
    // DEV cut (0) and `referral_fee` the TEAM cut (0); the holders' figure is in
    // SplitPaid, and the event's books close with it.
    it("an AMM buy outside the hour: the GROSS 0.50% creator leg — the holders' 50/50 — to the Gold vault; the pool creator receives nothing; SwapEvent.creator_fee = dev = 0, referral_fee = team = 0; SplitPaid.holders is the leg", async () => {
      assert.notEqual(hourOf(await chainNow()), (await fetchCfg(mint)).hourUtc, "the market's hour is far from the clock");
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      const p0 = await dexAccount.pool.fetch(poolPda(mint));
      const { logs } = await ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true);
      cuReading("AMM buy (DEX swap), Gold-hooked split pool, outside the hour", logs, DEX_ID);
      const p1 = await dexAccount.pool.fetch(poolPda(mint));
      const amountIn = BigInt(AMM_BUY_LAMPORTS);
      const gross = dexGrossLegOf(amountIn);
      const cuts = dexCutsOf(gross, HOLDERS_ONLY);
      assert.equal(gross.toString(), "2500000", "fixture: 0.50% of 0.5 SOL");
      assert.deepEqual([cuts.team, cuts.dev, cuts.holders], [0n, 0n, gross]);
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, gross, "the AMM's whole gross creator leg reached the vault");
      assert.equal(await lamports(creator.publicKey), creator0);
      const ev = swapEventOf(logs);
      assert.equal(ev.amountIn, amountIn, "SwapEvent.amount_in is the whole amount_in outside the hour");
      assert.equal(ev.creatorFee, 0n, "SwapEvent.creator_fee is the DEV cut: 0");
      assert.equal(ev.referralFee, 0n, "SwapEvent.referral_fee is the TEAM cut: 0");
      assert.equal(ev.houseFee, dexBps(amountIn, STD_HOUSE_FEE_BPS), "House's 60, untouched by the split");
      assert.equal(ev.lpFee, dexTotalFee(amountIn) - gross - ev.houseFee, "the LP leg re-absorbs the remainder: total − gross − house");
      const sp = dexSplitPaidOf(logs);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [0n, 0n, gross, 0n]);
      // The event's books close with SplitPaid.holders: amount_in − Σ fee fields − holders = the principal the fill was priced on.
      assert.equal(ev.amountIn - ev.creatorFee - ev.referralFee - ev.houseFee - ev.lpFee - sp.holders, amountIn - dexTotalFee(amountIn));
      // The pool keeps amount_in less the gross leg and House — Sigma takes its constant, never more.
      const toPool = amountIn - gross - dexBps(amountIn, STD_HOUSE_FEE_BPS);
      assert.equal(big(p1.solReserves) - big(p0.solReserves), toPool, "the reserves saw the same lamports as on any pool");
      assert.equal((await fetchCfg(mint)).accounted, available(await lamports(goldVaultPda(mint))), "the hook folded the AMM leg as it landed");
    });

    describe("inside the hour on the AMM — the holders' cut is the whole gross leg, and the hour waives all of it", () => {
      before(async () => {
        await setGoldHour(mint, creator, await settledHour());
      });
      after(async () => {
        await setGoldHour(mint, creator, FAR_HOUR);
      });

      // ⚠️ THE HOUR WAIVES THE WHOLE 0.50% ON THE AMM NOW, AND THE VAULT IS UNTOUCHED.
      // The legacy Gold pool waived the creator's OWN 40 (`gold_hour_waiver`)
      // and sent the unreferred fold's 10 to the vault. A split pool waives
      // the HOLDERS cut (`waived_in_hour`, O4: Gold waives what Gold receives)
      // — on 0/0/50 that is the whole gross leg, so the buyer keeps 50 bps
      // and nothing reaches the vault. The 40 + 10 figures are the legacy
      // path's and live on only for plain-mint pools (tests/fee-split.ts).
      it("an AMM buy inside the hour: the buyer keeps the WHOLE 0.50%; the vault is untouched; SwapEvent.amount_in nets the waiver; SplitPaid.waived = 2,500,000", async () => {
        const vault0 = await lamports(goldVaultPda(mint));
        const buyer0 = await lamports(rando.publicKey);
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const { fee: txFee, logs } = await ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true);
        const p1 = await dexAccount.pool.fetch(poolPda(mint));
        const amountIn = BigInt(AMM_BUY_LAMPORTS);
        const gross = dexGrossLegOf(amountIn);
        assert.equal(await lamports(goldVaultPda(mint)), vault0, "Gold waives what Gold receives: the vault saw nothing");
        assert.equal(buyer0 - (await lamports(rando.publicKey)), amountIn - gross + txFee, "debited amount_in minus the whole gross leg");
        // The event reports what the buyer MOVED, as the launchpad's
        // TradeEvent and both EVM venues do: the indexer sums this field into
        // volume and prices the fill from it, and the waived leg never
        // changed hands. The event's own books then balance — amount_in less
        // the four fee legs (and the 0 holders paid) is the principal that
        // priced the fill.
        const ev = swapEventOf(logs);
        assert.equal(ev.amountIn, amountIn - gross, "SwapEvent.amount_in is net of the waived 0.50%");
        assert.equal(ev.creatorFee, 0n);
        assert.equal(ev.referralFee, 0n);
        const sp = dexSplitPaidOf(logs);
        assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [0n, 0n, 0n, gross]);
        assert.equal(
          ev.amountIn - ev.creatorFee - ev.referralFee - ev.houseFee - ev.lpFee - sp.holders,
          amountIn - dexTotalFee(amountIn),
          "amount_in − Σ fee fields is the principal the fill was priced on"
        );
        // And the pool saw amount_in less the gross leg and House, whatever
        // the hour did — a waived cut never leaves the buyer, so it was never
        // the reserves' to begin with.
        const toPool = amountIn - gross - dexBps(amountIn, STD_HOUSE_FEE_BPS);
        assert.equal(big(p1.solReserves) - big(p0.solReserves), toPool, "the reserves saw the same lamports as outside the hour");
      });

      it("an AMM sell inside the hour: the seller receives trader_net PLUS the whole 0.50% (= SwapEvent.amount_out); the vault is untouched", async () => {
        const tokens = (await bal(ata(mint, rando.publicKey))) / 2n;
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const outGross = swapOut(big(p0.tokenReserves), big(p0.solReserves), tokens);
        const total = dexTotalFee(outGross);
        const gross = dexGrossLegOf(outGross);
        const vault0 = await lamports(goldVaultPda(mint));
        const seller0 = await lamports(rando.publicKey);
        const { fee: txFee, logs } = await ammSwap(rando, tokens, false);
        assert.equal(await lamports(goldVaultPda(mint)), vault0);
        assert.equal((await lamports(rando.publicKey)) - seller0 + txFee, outGross - total + gross, "out_gross − total fee + the waived gross leg");
        const ev = swapEventOf(logs);
        assert.equal(ev.amountOut, outGross - total + gross, "SwapEvent.amount_out is what the seller received, the waiver included");
        const sp = dexSplitPaidOf(logs);
        assert.deepEqual([sp.holders, sp.waived], [0n, gross]);
      });

      // The hour rule composed with the named `referrer` slot. On a split pool
      // `resolve_split_team` is the slot's only reader and, with team_bps 0,
      // reads nothing — the trader's own key in it is simply ignored. So these
      // two specs assert the SAME NUMBERS as the two unreferred ones above,
      // down to the lamport: that redundancy is the property, not duplication
      // to collapse — each reaches it by a different account list.
      it("an AMM buy inside the hour by a self-referrer: the nominee is IGNORED on a split pool — the same debit, the same waiver, the same event as unreferred", async () => {
        const vault0 = await lamports(goldVaultPda(mint));
        const buyer0 = await lamports(rando.publicKey);
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const { fee: txFee, logs } = await ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true, { referrer: rando.publicKey });
        const p1 = await dexAccount.pool.fetch(poolPda(mint));
        const amountIn = BigInt(AMM_BUY_LAMPORTS);
        const gross = dexGrossLegOf(amountIn);
        assert.equal(await lamports(goldVaultPda(mint)), vault0, "nothing reached the vault: the whole holders' cut was waived");
        assert.equal(buyer0 - (await lamports(rando.publicKey)), amountIn - gross + txFee, "self-referral bought nothing: the same 0.50% back as no referrer");
        const ev = swapEventOf(logs);
        assert.equal(ev.amountIn, amountIn - gross);
        assert.equal(ev.referralFee, 0n, "no team cut: the slot's nominee is not a team wallet");
        assert.equal(dexSplitPaidOf(logs).waived, gross);
        const toPool = amountIn - gross - dexBps(amountIn, STD_HOUSE_FEE_BPS);
        assert.equal(big(p1.solReserves) - big(p0.solReserves), toPool, "the reserves saw the same lamports as any other referrer state");
      });

      it("an AMM sell inside the hour by a self-referrer: proceeds + exactly the whole 0.50%, the vault untouched", async () => {
        const tokens = (await bal(ata(mint, rando.publicKey))) / 2n;
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const outGross = swapOut(big(p0.tokenReserves), big(p0.solReserves), tokens);
        const total = dexTotalFee(outGross);
        const gross = dexGrossLegOf(outGross);
        const vault0 = await lamports(goldVaultPda(mint));
        const seller0 = await lamports(rando.publicKey);
        const { fee: txFee } = await ammSwap(rando, tokens, false, { referrer: rando.publicKey });
        assert.equal(await lamports(goldVaultPda(mint)), vault0);
        assert.equal((await lamports(rando.publicKey)) - seller0 + txFee, outGross - total + gross, "out_gross − total fee + the waived gross leg");
      });
    });

    it("an AMM sell outside the hour routes the WHOLE gross 0.50% to the vault (one floor of 40 + 10); SwapEvent and SplitPaid agree", async () => {
      const tokens = (await bal(ata(mint, rando.publicKey))) / 2n;
      const p0 = await dexAccount.pool.fetch(poolPda(mint));
      const outGross = swapOut(big(p0.tokenReserves), big(p0.solReserves), tokens);
      const gross = dexGrossLegOf(outGross);
      const vault0 = await lamports(goldVaultPda(mint));
      const seller0 = await lamports(rando.publicKey);
      const { fee: txFee, logs } = await ammSwap(rando, tokens, false);
      cuReading("AMM sell (DEX swap), Gold-hooked split pool, outside the hour", logs, DEX_ID);
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, gross, "the whole gross leg, nothing waived outside the hour");
      const ev = swapEventOf(logs);
      assert.equal(ev.creatorFee, 0n);
      assert.equal(ev.referralFee, 0n);
      assert.equal((await lamports(rando.publicKey)) - seller0 + txFee, ev.amountOut, "the seller received SwapEvent.amount_out");
      assert.equal(ev.amountOut, outGross - dexTotalFee(outGross), "out_gross − the whole fee");
      const sp = dexSplitPaidOf(logs);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [0n, 0n, gross, 0n]);
    });
  });
});

/* ── Big Red fires on a Gold-hooked split pool: what the fire costs ──────── */
/*
 * D5-REBASE-PREP.md §5: the readings decide whether the PR adds a CU limit,
 * and the fire is the heaviest Gold-hooked path. One `execute_big_red` makes
 * THREE hooked moves: LEG A's buyback (pool → creator), LEG B's buy (pool → Big
 * Red's vault) and LEG B's LP add (vault → pool). So it carries the gold hook's
 * accounts for all three, plus ['split', mint] and the fee vaults; the
 * launchpad forwards its remaining accounts into each DEX CPI. The split is
 * 0/40/10: a dev share for Big Red to redirect, and a holders share so the mint
 * carries the Gold hook. This block is self-contained: its own launch, keys
 * and setup, so the specs above are untouched.
 */

/** The gold hook's accounts for several hooked moves in ONE instruction,
 *  derived locally by owner pair and merged by key, as the app's own fire
 *  builders do (src/lib/gold/hookAccounts.ts `goldHookAccountMetas`, called
 *  from useSigma.executeBigRed and the Big Red cron). Per move: the gold config,
 *  the gold vault, the source and destination owners' holder rows, the source
 *  owner's paper-hands row ["ph", mint, owner], the hook program and the
 *  validation account. spl-token's resolver cannot be used here: it reads each
 *  token account's owner from chain, and the fire's creator and vault ATAs do
 *  not exist until the fire creates them (`init_if_needed`). */
function goldHookUnion(mint: PublicKey, moves: [PublicKey, PublicKey][]): Meta[] {
  const merged = new Map<string, Meta>();
  const add = (pubkey: PublicKey, isWritable: boolean) => {
    const prev = merged.get(pubkey.toBase58());
    merged.set(pubkey.toBase58(), { pubkey, isSigner: false, isWritable: (prev?.isWritable ?? false) || isWritable });
  };
  const phRowPda = (owner: PublicKey) => pda([seed("ph"), mint.toBuffer(), owner.toBuffer()], GOLD_ID)[0];
  for (const [sourceOwner, destinationOwner] of moves) {
    add(goldConfigPda(mint), true);
    add(goldVaultPda(mint), true);
    add(holderPda(mint, sourceOwner), true);
    add(holderPda(mint, destinationOwner), true);
    add(phRowPda(sourceOwner), true);
    add(GOLD_ID, false);
    add(goldExtraMetasPda(mint), false);
  }
  return [...merged.values()];
}

describe("Big Red fires on a Gold-hooked split pool (0/40/10): the fire lands, and reports its CU", () => {
  const brCreator = Keypair.generate(); // launches the coin and receives the fire
  const cranker = Keypair.generate(); // permissionless AUTO cranker
  const SPLIT: Split = { team: 0, dev: 40, holders: 10 };
  let mint: PublicKey;

  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(brCreator.publicKey, 20),
      fund(cranker.publicKey, 5),
      fund(graduator.publicKey, 200),
    ]);
    RENT_FLOOR = BigInt(await connection.getMinimumBalanceForRentExemption(0));
    if (!(await exists(lpConfigPda))) {
      await launchpad.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
    }
    if (!(await exists(dexConfigPda))) {
      await dex.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, DEFAULT_DEX_FEE_BPS)
        .accountsPartial({ config: dexConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
    }
  });

  it("launch 0/40/10 with Big Red on (the mint and the split on the wire); hooked buys carry the curve to graduation and the dev share accrues to Big Red's vault", async () => {
    ({ mint } = await createLaunchSplit(brCreator, { ...SPLIT, hourUtc: farHour(await chainNow()) }));
    await launchpad.methods
      .configureBigRed(true, 7_000, new BN(LAMPORTS_PER_SOL))
      .accountsPartial({
        market: marketPda(mint),
        bigRedVault: bigRedVaultPda(mint),
        bigRedState: bigRedStatePda(mint),
        creator: brCreator.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([mintKey(mint), splitKey(mint)])
      .signers([brCreator])
      .rpc();
    assert.isTrue((await lpAccount.bigRedState.fetch(bigRedStatePda(mint))).enabled, "Big Red is on");
    await waitPastSnipeWindow(mint);
    const pot0 = await lamports(bigRedVaultPda(mint));
    const threshold = big((await lpAccount.config.fetch(lpConfigPda)).graduationSolThreshold);
    for (let i = 0; i < 12; i++) {
      if (big((await lpAccount.market.fetch(marketPda(mint))).realSolReserves) >= threshold) break;
      await curveBuy(graduator, mint, GRADUATION_BUY_LAMPORTS);
    }
    assert.isTrue(big((await lpAccount.market.fetch(marketPda(mint))).realSolReserves) >= threshold, "graduatable");
    assert.isTrue((await lamports(bigRedVaultPda(mint))) > pot0, "Big Red's vault accrued the dev share");
  });

  it("graduate → init_pool → migrate: the hooked pool is live and carries the launch creator", async () => {
    const market = marketPda(mint);
    const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
    await launchpad.methods
      .graduate()
      .accountsPartial({
        config: lpConfigPda,
        market,
        treasury: platformTreasury,
        signer: wallet.publicKey,
        quoteConfig: quoteConfigPda(mint),
        marketQuoteVault: null,
        treasuryQuote: null,
        quoteMint: null,
        quoteTokenProgram: null,
      })
      .rpc();
    const pool = poolPda(mint);
    const poolToken = ata(mint, pool);
    await dex.methods
      .initPool()
      .accountsPartial({
        config: dexConfigPda,
        pool,
        tokenMint: mint,
        lpMint: lpMintPda(mint),
        poolToken,
        payer: wallet.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .rpc();
    const ix: TransactionInstruction = await launchpad.methods
      .migrate()
      .accountsPartial({
        config: lpConfigPda,
        market,
        mint,
        vault: lpVaultAuthPda(mint),
        vaultToken: lpVaultTokenPda(mint),
        dexProgram: DEX_ID,
        dexConfig: dexConfigPda,
        pool,
        poolToken,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        quoteConfig: quoteConfigPda(mint),
        marketQuoteVault: null,
        poolQuote: poolQuotePda(mint),
        poolQuoteVault: null,
        quoteMint: null,
        quoteTokenProgram: null,
        payer: wallet.publicKey,
        systemProgram: SystemProgram.programId,
        treasury: platformTreasury,
        creatorHandoff: creatorHandoffPda(mint),
      })
      .instruction();
    await withGoldHook(ix, mint, lpVaultTokenPda(mint), poolToken, lpVaultAuthPda(mint));
    await send([ix], [wallet]);
    const p = await dexAccount.pool.fetch(pool);
    assert.isTrue(p.graduated, "the pool is live");
    assert.equal(p.creator.toBase58(), brCreator.publicKey.toBase58(), "the pool carries the launch creator");
  });

  it("AUTO fire by a permissionless cranker: LEG A's tokens and LEG B's LP reach the creator through three hooked moves, and the latch is set", async () => {
    const pool = poolPda(mint);
    const poolToken = ata(mint, pool);
    const vault = bigRedVaultPda(mint);
    const lpMint = lpMintPda(mint);
    const lpProgram = (await connection.getAccountInfo(lpMint, "confirmed"))!.owner;
    const creatorToken = ata(mint, brCreator.publicKey);
    const vaultToken = ata(mint, vault);
    const creatorLp = ata(lpMint, brCreator.publicKey, lpProgram);
    const { treasury: dexTreasury } = await dexAccount.config.fetch(dexConfigPda);
    const ix: TransactionInstruction = await launchpad.methods
      .executeBigRed()
      .accountsPartial({
        config: lpConfigPda,
        market: marketPda(mint),
        mint,
        creator: brCreator.publicKey,
        bigRedVault: vault,
        bigRedState: bigRedStatePda(mint),
        cranker: cranker.publicKey,
        dexProgram: DEX_ID,
        dexConfig: dexConfigPda,
        pool,
        poolToken,
        lpMint,
        dexTreasury,
        creatorToken,
        vaultToken,
        vaultLp: ata(lpMint, vault, lpProgram),
        creatorLp,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        bigRedQuoteVault: null,
        poolQuoteVault: null,
        quoteMint: null,
        dexTreasuryQuote: null,
        creatorQuote: null,
        referrerQuote: null,
        quoteTokenProgram: null,
      })
      .instruction();
    // The app's two owner pairs, pool → creator and vault → pool, cover all
    // three hooked moves: LEG B's buy (pool → vault) needs the pool's and the
    // vault's rows, which the pairs already carry.
    ix.keys.push(
      ...goldHookUnion(mint, [
        [pool, brCreator.publicKey], // LEG A's buyback; the swaps' source side
        [vault, pool], // LEG B's LP add
      ]),
      splitKey(mint)
    );
    pushFeeVaults(ix, DEX_ID, brCreator.publicKey);
    const budget = ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT });

    // What the fire would weigh as a LEGACY transaction, which is how the app
    // sent it until 2026-12-25: past PACKET_DATA_SIZE, so it could not be sent at
    // all. The app now sends the version 0 form below (src/lib/solana/bigRedFire.ts;
    // verify-launch-tx-budget §5 holds its size).
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const legacy = new Transaction({ feePayer: cranker.publicKey, blockhash, lastValidBlockHeight }).add(budget, ix);
    const legacyBytes = 1 + 64 + legacy.serializeMessage().length; // one signature

    // Version 0 with the fire's GLOBAL accounts loaded from a lookup table, as
    // src/lib/solana/sharedAlt.ts does for launches: programs, configs and the
    // DEX treasury, never anything derived from the mint.
    const globals = [lpConfigPda, dexConfigPda, dexTreasury, DEX_ID, GOLD_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, SystemProgram.programId];
    const [createTable, table] = AddressLookupTableProgram.createLookupTable({
      authority: cranker.publicKey,
      payer: cranker.publicKey,
      recentSlot: await connection.getSlot("finalized"),
    });
    const extendTable = AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: cranker.publicKey, payer: cranker.publicKey, addresses: globals });
    await send([createTable, extendTable], [cranker]);
    const extendedAt = await connection.getSlot("confirmed");
    while ((await connection.getSlot("confirmed")) <= extendedAt) await new Promise((r) => setTimeout(r, 200)); // usable from the next slot
    const lookup = (await connection.getAddressLookupTable(table, { commitment: "confirmed" })).value;
    assert.ok(lookup && lookup.state.addresses.length === globals.length, "the lookup table is live with every global");
    const fresh = await connection.getLatestBlockhash("confirmed");
    const vtx = new VersionedTransaction(
      new TransactionMessage({ payerKey: cranker.publicKey, recentBlockhash: fresh.blockhash, instructions: [budget, ix] }).compileToV0Message([lookup!])
    );
    vtx.sign([cranker]);
    const v0Bytes = vtx.serialize().length;
    console.log(`TX-SIZE ${JSON.stringify({ what: "Big Red fire, Gold-hooked split pool", legacyBytes, v0WithLookupTableBytes: v0Bytes, limit: PACKET_DATA_SIZE })}`);
    assert.isAtMost(v0Bytes, PACKET_DATA_SIZE, "the version-0 fire fits");

    const pot0 = await lamports(vault);
    const sig = await connection.sendTransaction(vtx);
    // Polled, not subscribed: the websocket confirm is the localnet flake.
    let status = null;
    for (let i = 0; i < 150 && !status; i++) {
      const s = (await connection.getSignatureStatuses([sig])).value[0];
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) status = s;
      else await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(status, "the fire confirmed");
    assert.isNull(status!.err, `the fire succeeded: ${JSON.stringify(status!.err)}`);
    const landed = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const logs = landed?.meta?.logMessages ?? [];
    // The program's own "consumed" line when the log has it; otherwise the
    // transaction's figure (the fire's many CPIs can fill the log buffer). The
    // compute-budget instruction's share of the latter is a few hundred units.
    const fromLog = cuOf(logs, LAUNCHPAD_ID);
    const total = landed?.meta?.computeUnitsConsumed;
    assert.ok(fromLog !== null || total != null, "a CU figure is readable");
    const units = fromLog ?? Number(total);
    const truncated = logs.some((l) => l.includes("Log truncated"));
    console.log(
      `CU-READING ${JSON.stringify({
        what: "Big Red AUTO fire (LEG A buyback + LEG B buy and LP add), Gold-hooked split pool",
        units,
        overDefault200k: units > 200_000,
        overAppFireLimit: units > APP_FIRE_COMPUTE_UNITS,
        source: fromLog !== null ? "program log" : `transaction meta (no program line in ${logs.length} log lines${truncated ? ", log truncated" : ""})`,
      })}`
    );
    // The app asks for this much (src/lib/solana/bigRedFire.ts
    // BIG_RED_FIRE_COMPUTE_UNITS). The figure varies with each market's keys, in
    // steps of 1,500 CU: one more PDA bump tried. A first fire, which also creates
    // the four output ATAs, measured 539,658 in one full run and 614,658 in the
    // next (2026-12-11), so the 600k it asked for until 2026-12-25 did not hold.
    assert.isBelow(units, APP_FIRE_COMPUTE_UNITS, "the fire fits in the compute units the app asks for");
    assert.isTrue((await bal(creatorToken)) > 0n, "LEG A: bought tokens reached the creator");
    assert.isTrue((await bal(creatorLp, lpProgram)) > 0n, "LEG B: LP reached the creator");
    assert.isTrue((await lamports(vault)) < pot0, "the fire spent from the pot");
    assert.isTrue((await lpAccount.bigRedState.fetch(bigRedStatePda(mint))).autoFired, "the AUTO latch is set");
  });
});
