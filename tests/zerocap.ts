/**
 * Sigma Zero Capital — localnet integration tests
 * (docs/zero-capital-launch-2026-11-06.md §8 "FINALIZED", interface §8.1).
 * Programs under test: sigma-launchpad (`create_launch_zerocap` — the Gold
 * Standard create plus the grant; the unchanged split routing of buy/sell),
 * sigma-zerocap (initialize_config / set_unlock / record_grant / arm /
 * challenge / claim) and sigma-gold (the composite hook the grant's claim and
 * the creator's sell run through).
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 *   LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/zerocap.ts
 *
 * ── THE FIXTURE IS A 10/20/20 SPLIT WITH A REAL TEAM WALLET ────────────────
 * The founder freed the sliders (F1), so this file launches the shape the
 * fee-split suite measures — team 10 · dev 20 · holders 20 of the 50-bps leg,
 * hour = the clock's hour + 12 so every trade here is OUTSIDE the hour —
 * marketing off, FairLaunch, delay 0. On that market the 1.30% of a 1 SOL buy
 * divides exactly: fee 13,000,000 → creator leg 5,000,000 → team 1,000,000 ·
 * holders 2,000,000 (Gold vault) · dev 2,000,000 (creator) · Sigma 6,000,000
 * and LP 2,000,000 HELD in the market until graduation (as on every launch).
 *
 * ── WHAT IS PROVEN HERE AND NOWHERE ELSE ───────────────────────────────────
 *   · THE PACKET. The create transaction is built exactly as the app builds it
 *     (ComputeBudget · createAccount(mint) · initializeTransferHook(gold, no
 *     authority) · initializeMint2(6, market, no freeze) · create_launch_zerocap)
 *     with a blockhash and both signatures, serialized, and its byte length is
 *     asserted ≤ 1232 — the legacy packet cap the split create already sits
 *     near (spec §5.3) — AND printed as `ZEROCAP_CREATE_TX_BYTES=<n>` so the
 *     integrator reads a number, not a pass. Over the cap this file FAILS with
 *     the number; it never falls back to a v0 transaction, because the fallback
 *     is the founder's call, not the test's.
 *   · THE MINT MATH, to the base unit: supply 1_030_927_835_051_546 with both
 *     authorities revoked; 1e15 on the curve; 30_927_835_051_546 (exactly
 *     three percent of the FINAL supply, floored — founder change 3) in the
 *     zerocap vault; the grant row's fields; the market's virtual reserves
 *     written from Config exactly as a standard launch (the curve never sees
 *     the grant).
 *   · THE LOCK IS SUSTAINED, NOT SPOT (founder change 2). The FDV at launch
 *     (mint.supply × virtual_sol / virtual_token = 28,823,704,614 lamports) is
 *     below the unlock this file stamps, so the first claim is `Locked`; buys
 *     carry the FDV across it and claim is then `NotArmed` — the level alone
 *     no longer unlocks. A STRANGER arms (permissionless); a claim inside the
 *     window is `WindowNotElapsed`; a dust sell plus `challenge` in one
 *     transaction is `NotBelowUnlock` (inside the band the hold stands); a
 *     real sell below the challenge level lets `challenge` reset the hold; the
 *     creator re-arms, the file waits ONCE for the window on the validator's
 *     clock, an un-challenged dip below the unlock is `Locked` at claim (the
 *     strict re-read — and the arm survives, the liveness cost asserted on
 *     purpose); then `claim` moves exactly the grant to the creator's ATA,
 *     once. A second claim, arm or challenge is `AlreadyClaimed`, a stranger's
 *     claim is `NotCreator`, a direct `record_grant` from a signer that is not
 *     the market PDA is `ConstraintSeeds`.
 *   · THE FEE SPLIT IS GOLD'S. A buy outside the hour routes the three cuts
 *     to the lamport; Sigma's 60 and the LP's 20 are untouched by the grant.
 *   · THE GRANT IS SELLABLE. The creator sells a third of it into the curve and
 *     `real_token_reserves` rises by exactly the tokens the vault received.
 *
 * ── THE RULE THIS FILE STAMPS ───────────────────────────────────────────────
 * There is no SOL/USD rate on localnet, so the ≈$30K figure is meaningless
 * here; what matters is a threshold ABOVE the launch FDV that a few buys can
 * cross. It is derived by mirroring the curve (`buy_tokens_out`'s floor) over
 * the buys this file actually sends — three 1 SOL buys — and stamped via
 * `initialize_config` (or `set_unlock` on a re-run against a live validator)
 * with a 3-second window (one above the program's localnet floor, so the
 * file's single wall-clock wait stays short — NOT the production 3_600) and
 * the recommended 10% band.
 *
 * ── WHAT THE VALIDATOR CANNOT DO ────────────────────────────────────────────
 * It cannot move its clock, so "inside the hour" is not re-proven here —
 * tests/gold.ts proves the waiver on the same hook and the same split body —
 * and a production-length window is never run end to end: the elapsed rule
 * is pinned by sigma-zerocap's `window_elapsed_rule` with `now` an argument.
 * Graduation (the other unlock arm, `status != Active`) needs ~85 SOL of
 * buys and is tests/fee-split.ts's job; the arm itself is pinned in
 * sigma-zerocap's `unlock_state_in_order` unit test.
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
  sendAndConfirmRawTransaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  createMint,
  createInitializeMint2Instruction,
  createInitializeTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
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

// Every id is read out of the IDL the build wrote — never pasted. The
// sigma_zerocap IDL exists only after the integrator's `anchor build`; this
// file loads it the way it loads the others, so a missing IDL fails here by
// name rather than as a typing error.
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const goldIdl = loadIdl("sigma_gold");
const launchpadIdl = loadIdl("sigma_launchpad");
const zerocapIdl = loadIdl("sigma_zerocap");
// The last describe hands a Zero Capital launch to fee sharing; the DEX rides
// only as two addresses that instruction names (its fee vault and its pool).
const feeSharingIdl = loadIdl("sigma_fee_sharing");
const dexIdl = loadIdl("sigma_dex");
const feeSharing = new anchor.Program(feeSharingIdl as anchor.Idl, provider);
const FEE_SHARING_ID = new PublicKey(feeSharingIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);
const gold = new anchor.Program(goldIdl as anchor.Idl, provider);
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const zerocap = new anchor.Program(zerocapIdl as anchor.Idl, provider);
const GOLD_ID = new PublicKey(goldIdl.address);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const ZEROCAP_ID = new PublicKey(zerocapIdl.address);

type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const goldAccount = gold.account as unknown as Fetchable;
const lpAccount = launchpad.account as unknown as Fetchable;
const zcAccount = zerocap.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const INIT_VIRTUAL_SOL = 30_000_000_000; // mirrors sigma-launchpad::INIT_VIRTUAL_SOL
const INIT_VIRTUAL_TOKEN = 1_073_000_000_000_000; // mirrors sigma-launchpad::INIT_VIRTUAL_TOKEN
const CURVE_TOKENS = 793_100_000_000_000; // mirrors sigma-launchpad::CURVE_TOKENS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const LP_FEE_BPS = 20; // mirrors sigma-launchpad::LP_FEE_BPS
const TREASURY_FEE_BPS = 60; // mirrors sigma-launchpad::TREASURY_FEE_BPS
const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
const BPS_DENOMINATOR = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
const GRANT_BPS = 300; // mirrors sigma-zerocap::GRANT_BPS — of the FINAL supply
const ZEROCAP_BPS = 10_000; // mirrors sigma-zerocap::BPS
const MIN_UNLOCK_WINDOW_SECONDS = 2; // mirrors LOCALNET_MIN_UNLOCK_WINDOW_SECONDS (zerocap built --features localnet)
const MAX_UNLOCK_WINDOW_SECONDS = 2_592_000; // mirrors MAX_UNLOCK_WINDOW_SECONDS
const MAX_CHALLENGE_BAND_BPS = 5_000; // mirrors MAX_CHALLENGE_BAND_BPS
const MARKET_VIRTUAL_SOL_OFFSET = 73; // mirrors sigma-zerocap::MARKET_VIRTUAL_SOL_OFFSET
const MARKET_VIRTUAL_TOKEN_OFFSET = 81; // mirrors sigma-zerocap::MARKET_VIRTUAL_TOKEN_OFFSET
const MARKET_STATUS_OFFSET = 161; // mirrors sigma-zerocap::MARKET_STATUS_OFFSET
const MARKET_STATUS_ACTIVE = 0; // mirrors sigma-zerocap::MARKET_STATUS_ACTIVE

/* ── fixture numbers ── */
/** sigma_zerocap::math::grant_amount(TOTAL_SUPPLY): total × 300 / 9_700, FLOORED — the g with g / (t + g) = 3%. */
const GRANT = (BigInt(TOTAL_SUPPLY) * BigInt(GRANT_BPS)) / BigInt(ZEROCAP_BPS - GRANT_BPS);
const GRANT_BASE_UNITS = 30_927_835_051_546n; // local — the literal the program's grant_is_three_percent_of_final_supply and src/lib/zerocap/constants.ts pin
const FINAL_SUPPLY = 1_030_927_835_051_546n; // local — 1e15 + GRANT, no marketing on this launch
const LAUNCH_FDV_LAMPORTS = 28_823_704_614; // local — floor(FINAL_SUPPLY × 30e9 / 1.073e15), the pin sigma-zerocap's fdv_at_launch_is_pinned carries
const UNLOCK_WINDOW_SECONDS = 3; // local — one above the program's floor: the file's one wait is this long, and a claim sent right after an arm still lands inside it
const CHALLENGE_BAND_BPS = 1_000; // local — the production recommendation (doc §8 F2c): the hold survives a 10% dip
const MAX_LEGACY_TX_BYTES = 1232; // local — web3.js PACKET_DATA_SIZE, the legacy transaction cap (spec §5.3)
const BUY_LAMPORTS = 1_000_000_000; // local — 1 SOL per curve buy: the one size whose 13,000,000 fee divides by every leg and slider
const UNLOCK_BUYS = 3; // local — the unlock is the FDV after this many 1 SOL buys, mirrored off the curve
const MAX_UNLOCK_BUYS = 6; // local — the loop that carries the FDV across the unlock gives up after this many
const CU_LIMIT = 1_000_000; // local — launchpad → Token-2022 → gold hook is past the 200k default; the create (Gold CPI + zerocap CPI + two mints) runs here too
const ZEROCAP_CONFIG_LEN = 59; // local — 8 + 32 + 8 + 1, then i64 + u16 appended after the bump
const ZEROCAP_GRANT_LEN = 132; // local — 8 + 32 + 32 + 8 + 8 + 8 + 8 + 1 + 1, then i64 + u16 + i64 + u64 appended after the bumps
/** The appended fields' byte offsets (src/lib/zerocap/pda.ts reads the same) — pinned so the decode and the raw bytes are checked against each other. */
const GRANT_OFFSET_WINDOW = 106; // local
const GRANT_OFFSET_BAND = 114; // local
const GRANT_OFFSET_ARMED_AT = 116; // local
const GRANT_OFFSET_ARMED_FDV = 124; // local
const CONFIG_OFFSET_WINDOW = 49; // local
const CONFIG_OFFSET_BAND = 57; // local
/** sha256("account:ZeroCapConfig")[..8] / sha256("account:ZeroCapGrant")[..8] — pinned in sigma-zerocap's unit tests too. */
const ZEROCAP_CONFIG_DISCRIMINATOR = [114, 13, 242, 146, 187, 68, 163, 17];
const ZEROCAP_GRANT_DISCRIMINATOR = [187, 216, 221, 56, 97, 3, 61, 162];

/* ── PDA helpers (must mirror the programs' seeds and src/lib/solana/programs.ts) ── */
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId)[0];
// sigma-gold
const goldConfigPda = (mint: PublicKey) => pda([seed("gold"), mint.toBuffer()], GOLD_ID);
const goldVaultPda = (mint: PublicKey) => pda([seed("gold_vault"), mint.toBuffer()], GOLD_ID);
const holderPda = (mint: PublicKey, owner: PublicKey) => pda([seed("holder"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);
const phRowPda = (mint: PublicKey, owner: PublicKey) => pda([seed("ph"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);
const goldExtraMetasPda = (mint: PublicKey) => pda([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID);
// sigma-launchpad — same seeds as tests/gold.ts and tests/fee-split.ts
const lpConfigPda = pda([seed("config")], LAUNCHPAD_ID);
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], LAUNCHPAD_ID);
const lpVaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], LAUNCHPAD_ID);
const lpVaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")], LAUNCHPAD_ID);
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], LAUNCHPAD_ID);
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], LAUNCHPAD_ID);
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], LAUNCHPAD_ID);
/** ["quote_vault", mint] — the address `init_quote_config` must `init`; on a Zero Capital launch it holds the `NativeQuoteLock` the create squats there (as Bagwork's does). */
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()], LAUNCHPAD_ID);
const bigRedQuoteVaultPda = (mint: PublicKey) => pda([seed("bigred_vault"), mint.toBuffer()], LAUNCHPAD_ID);
const NATIVE_QUOTE_LOCK_LEN = 8 + 32 + 1; // local — NativeQuoteLock { mint, bump } under its discriminator
// fee sharing — the same seeds as tests/fee-sharing.ts
const sharingConfigPda = (mint: PublicKey) => pda([seed("sharing-config"), mint.toBuffer()], FEE_SHARING_ID);
const creatorHandoffPda = (mint: PublicKey) => pda([seed("creator_handoff"), mint.toBuffer()], LAUNCHPAD_ID);
const dexPoolPda = (mint: PublicKey) => pda([seed("pool"), mint.toBuffer()], DEX_ID);
const SHARING_CONFIG_SPACE = 1024; // mirrors sigma-fee-sharing::CONFIG_SPACE
const CREATOR_HANDOFF_LEN = 8 + 32 + 32 + 1; // local — CreatorHandoff { mint, recipient, bump } under its discriminator
const HANDED_OVER_SENTINEL = 65_535; // local — BigRedState.buyback_bps once the creator leg is handed over (u16::MAX)
/** The BPF upgradeable loader's ProgramData PDA for a program — what `initialize_config` reads the upgrade authority from. */
const BPF_LOADER_UPGRADEABLE_ID = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const programDataPda = (programId: PublicKey) => pda([programId.toBuffer()], BPF_LOADER_UPGRADEABLE_ID);
const contributionPda = (market: PublicKey, user: PublicKey) => pda([seed("contribution"), market.toBuffer(), user.toBuffer()], LAUNCHPAD_ID);
/** ["split", mint] — the launch's locked three-way division of the creator leg (10/20/20 here). */
const splitPda = (mint: PublicKey) => pda([seed("split"), mint.toBuffer()], LAUNCHPAD_ID);
// sigma-zerocap (spec §8.1: CONFIG_SEED · GRANT_SEED · VAULT_SEED)
const zerocapConfigPda = pda([seed("zerocap_config")], ZEROCAP_ID);
const grantPda = (mint: PublicKey) => pda([seed("zerocap"), mint.toBuffer()], ZEROCAP_ID);
const zerocapVaultPda = (mint: PublicKey) => pda([seed("zerocap_vault"), mint.toBuffer()], ZEROCAP_ID);

/* ── actors ── */
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // launchpad Config.authority when this file claims the singleton — the ONE key every suite shares (tests/lib/launchpad-authority.ts)
const creator = Keypair.generate(); // launches the Zero Capital coin, puts no SOL in, claims the grant
const team = Keypair.generate(); // the split's team wallet — a REAL system account, so its cut can be read
const h1 = Keypair.generate(); // the measured buyer
const h2 = Keypair.generate(); // carries the FDV across the unlock, arms as a stranger, sells to dip it
const stranger = Keypair.generate(); // tries to claim and to retune; must be refused both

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
/** Sleep until the VALIDATOR'S clock reaches `t` — the shape tests/big-red.ts
 *  waits for an open with: a blind setTimeout would disagree with `Clock::get`
 *  by the drift between the host and the validator, and a 3-second window has
 *  no room for it. Polls the latest confirmed block's time, ≤ 200 × 200 ms. */
async function waitUntilChain(t: number) {
  for (let i = 0; i < 200; i++) {
    const bt = await connection.getBlockTime(await connection.getSlot("confirmed"));
    if (bt !== null && bt >= t) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the validator's clock never reached ${t}`);
}
const hourOf = (unix: number) => Math.floor((((unix % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
/** An hour the clock cannot reach during this suite. */
const farHour = (now: number) => (hourOf(now) + 12) % 24;
const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);
async function bal(addr: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
const lamports = async (addr: PublicKey) => BigInt(await connection.getBalance(addr, "confirmed"));
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const big = (v: BN | number | bigint) => BigInt(v.toString());

/** The fee the validator charged and the log lines of a landed transaction,
 *  so a balance assertion is exact and an event is decoded from what the
 *  program REPORTED, not only from what it moved. */
async function meta(sig: string): Promise<{ fee: bigint; logs: string[] }> {
  for (let i = 0; i < 10; i++) {
    const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t?.meta) return { fee: BigInt(t.meta.fee), logs: t.meta.logMessages ?? [] };
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail("the transaction's fee is readable");
}
/** One transaction, compute budget raised, signers[0] paying the fee. */
async function send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<{ sig: string; fee: bigint; logs: string[] }> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  return { sig, ...(await meta(sig)) };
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
/** sigma-zerocap's events, decoded with ITS coder: a CPI's `Program data:`
 *  line sits among the launchpad's and gold's in the same transaction, whose
 *  discriminators this coder does not know and decodes to null — so the match
 *  is by discriminator, names compared case-insensitively and fields read by
 *  either spelling (tests/gold.ts's `dexEvents`, for the same reason). */
function zcEvents(logs: string[]): { name: string; data: any }[] {
  return logs
    .filter((l) => l.startsWith("Program data: "))
    .map((l) => zerocap.coder.events.decode(l.slice("Program data: ".length)))
    .filter((e): e is NonNullable<typeof e> => !!e)
    .map((e) => ({ name: e.name, data: e.data }));
}
const zcField = (d: any, snake: string): any => d[snake] ?? d[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
function zcEventOf(logs: string[], name: string) {
  const ev = zcEvents(logs).find((e) => e.name.toLowerCase() === name.toLowerCase());
  assert.ok(ev, `${name} was emitted — ${logs.length} log lines, tail:\n${logs.slice(-8).join("\n")}`);
  return ev!.data;
}

/** Append the composite gold hook's accounts through spl-token's STANDARD
 *  resolver — an independent check on the validation list `initialize` wrote
 *  (the app client derives the same locally, src/lib/gold/hookAccounts.ts). */
async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 7, "FIVE extras (gold config, gold vault, two holder rows, the source owner's paper-hands row) + the hook program + the validation account");
  return ix;
}
/* ── the remaining accounts a trade appends after the hook's ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const rw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
/** ["split", mint] read-only and the team's ["fee_vault", team] WRITABLE — what
 *  every trade on a team-bearing split market appends (tests/fee-split.ts O2;
 *  review 2026-11-01: fee legs land in recipient vaults, never in wallets). */
const splitAndTeam = (mint: PublicKey): Meta[] => [ro(splitPda(mint)), rw(feeVaultPda(team.publicKey, LAUNCHPAD_ID))];
/** The hook's accounts for the CLAIM's vault → creator transfer, resolved by
 *  hand the way tests/marketing-bolt-on.ts does for claim_marketing_v2: the
 *  standard resolver cannot run here because the vault's owner is the grant
 *  PDA and its holder / paper-hands rows do not exist (the hook tolerates both
 *  absent — the grant moves untracked and untaxed, as the founder decided). */
const claimHookMetas = (mint: PublicKey): Meta[] => [
  ro(GOLD_ID),
  ro(goldExtraMetasPda(mint)),
  rw(goldConfigPda(mint)),
  rw(goldVaultPda(mint)),
  rw(holderPda(mint, grantPda(mint))),
  rw(holderPda(mint, creator.publicKey)),
  rw(phRowPda(mint, grantPda(mint))),
];

/* ── fee math, mirrored from split_trade_fee / curve::fee_cut / split_cuts ── */
/** curve::fee_cut — CEILED since the branch's 2026-11-01 review (L-1): no non-zero amount is fee-free. */
const feeOf = (base: bigint) => (base * BigInt(TRADE_FEE_BPS) + BigInt(BPS_DENOMINATOR) - 1n) / BigInt(BPS_DENOMINATOR);
/** curve::ceil_div — the rounding the branch's curve uses on new_vt (buys) and new_vs (sells), so k never shrinks. */
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
function legsOf(fee: bigint) {
  const leg = (bps: number) => (fee * BigInt(bps)) / BigInt(TRADE_FEE_BPS);
  const creatorLeg = leg(CREATOR_FEE_BPS);
  const lp = leg(LP_FEE_BPS);
  return { creator: creatorLeg, lp, treasury: fee - creatorLeg - lp };
}
type Split = { team: number; dev: number; holders: number };
const TEN_TWENTY_TWENTY: Split = { team: 10, dev: 20, holders: 20 };
/** `split_cuts`: team and holders floor as a ratio of the leg, the dev takes the remainder. */
function cutsOf(creatorSlice: bigint, s: Split) {
  const t = (creatorSlice * BigInt(s.team)) / BigInt(LEG_BPS);
  const h = (creatorSlice * BigInt(s.holders)) / BigInt(LEG_BPS);
  return { team: t, holders: h, dev: creatorSlice - t - h };
}

/* ── the curve and the FDV, mirrored from curve::buy_tokens_out and sigma_zerocap::math::fdv_lamports ── */
/** One buy of `lamportsIn` (fee-inclusive, past the snipe window) against the
 *  virtual reserves: fee (ceiled) off the top, then new_vt = k/(vs + Δ) CEILED — the
 *  rounding is the program's (curve.rs, review L-1), so this mirror lands on the same base unit. */
function simulateBuy(vs: bigint, vt: bigint, lamportsIn: bigint) {
  const solForCurve = lamportsIn - feeOf(lamportsIn);
  const newVs = vs + solForCurve;
  // CEILING on new_vt (curve.rs buy_tokens_out, review L-1): the fill is floored.
  return { vs: newVs, vt: ceilDiv(vs * vt, newVs) };
}
/** One sell of `tokens` against the virtual reserves (curve::sell_sol_out,
 *  then the handler's `virtual_sol -= gross`): vt grows by the tokens, vs
 *  becomes k / vt' CEILED (the payout floored). Not clamped to real_sol_reserves — every sell
 *  this file sends is smaller than what was bought into the curve. */
function simulateSell(vs: bigint, vt: bigint, tokens: bigint) {
  const newVt = vt + tokens;
  // CEILING on new_vs (curve.rs sell_sol_out, review L-1): the payout is floored.
  return { vs: ceilDiv(vs * vt, newVt), vt: newVt };
}
/** supply × virtual_sol / virtual_token, floored — what `claim`, `arm` and `challenge` compute. */
const fdvOf = (supply: bigint, vs: bigint, vt: bigint) => (supply * vs) / vt;
/** sigma_zerocap::math::challenge_level: unlock × (10_000 − band) / 10_000, floored. */
const challengeLevelOf = (unlock: bigint, bandBps: number) => (unlock * BigInt(ZEROCAP_BPS - bandBps)) / BigInt(ZEROCAP_BPS);
/** floor(√n) — Newton on bigints, for sizing a sell that lands the FDV on a target. */
function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) break;
    x = y;
  }
  while (x * x > n) x -= 1n;
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  return x;
}
/** The tokens a seller must put into the curve for the FDV to land at or
 *  just below `target`: after a sell of t, FDV = supply × k / (vt + t)², so
 *  t = ⌈√(supply × k / target)⌉ − vt, then nudged until the mirror agrees. */
function tokensToReachFdv(vs: bigint, vt: bigint, target: bigint): bigint {
  const k = vs * vt;
  let t = isqrt((FINAL_SUPPLY * k) / target) + 1n - vt;
  if (t < 1n) t = 1n;
  const after = (x: bigint) => {
    const s = simulateSell(vs, vt, x);
    return fdvOf(FINAL_SUPPLY, s.vs, s.vt);
  };
  while (after(t) > target) t += 1n;
  return t;
}
/** The unlock this file stamps: the FDV after UNLOCK_BUYS × 1 SOL on a fresh curve. */
function unlockForThisFile(): bigint {
  let vs = BigInt(INIT_VIRTUAL_SOL);
  let vt = BigInt(INIT_VIRTUAL_TOKEN);
  for (let i = 0; i < UNLOCK_BUYS; i++) ({ vs, vt } = simulateBuy(vs, vt, BigInt(BUY_LAMPORTS)));
  return fdvOf(FINAL_SUPPLY, vs, vt);
}
const UNLOCK_FDV_LAMPORTS = unlockForThisFile();
const CHALLENGE_LEVEL_LAMPORTS = challengeLevelOf(UNLOCK_FDV_LAMPORTS, CHALLENGE_BAND_BPS);
/** The chain's own FDV for a market, read as `claim` reads it. */
async function chainFdv(mint: PublicKey): Promise<bigint> {
  const m = await lpAccount.market.fetch(marketPda(mint));
  const supply = (await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID)).supply;
  return fdvOf(supply, big(m.virtualSol), big(m.virtualToken));
}

/* ── the launch mint: Token-2022 with the gold hook, initialised client-side in the launch transaction ── */
/** EXACTLY the app's three instructions (src/lib/solana/useSigma.ts
 *  createSplitLaunch): createAccount sized for one extension, the hook with
 *  NO authority, `initializeMint2` (not the sysvar-bearing `initializeMint` —
 *  one account fewer on the wire, and the packet is what this file measures). */
async function hookedMintIxs(payer: PublicKey, mint: PublicKey, mintAuthority: PublicKey) {
  const space = getMintLen([ExtensionType.TransferHook]);
  const rent = await connection.getMinimumBalanceForRentExemption(space);
  return [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space, lamports: rent, programId: TOKEN_2022_PROGRAM_ID }),
    createInitializeTransferHookInstruction(mint, PublicKey.default, GOLD_ID, TOKEN_2022_PROGRAM_ID),
    createInitializeMint2Instruction(mint, DECIMALS, mintAuthority, null, TOKEN_2022_PROGRAM_ID),
  ];
}

type CreateArgs = Split & { teamWallet: PublicKey; hourUtc: number };
/** `create_launch_zerocap` — the eleven arguments of `create_launch_split_v2`
 *  (mode, root, delay, hour, team wallet, three sliders, marketing bps,
 *  marketing window, marketing mode) and `CreateLaunchSplit`'s accounts plus
 *  the three zerocap rows and the zerocap program (spec §8.1). The marketing
 *  optionals are `null` — Anchor's None, the launchpad program id — because
 *  marketing is off; stated explicitly so verify-caller-accounts can see it. */
function createLaunchZerocapIx(mint: PublicKey, launcher: PublicKey, a: CreateArgs) {
  return launchpad.methods
    .createLaunchZerocap(
      { fairLaunch: {} },
      Array(32).fill(0),
      0,
      a.hourUtc,
      a.teamWallet,
      a.team,
      a.dev,
      a.holders,
      0,
      0,
      0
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
      marketingAllocation: null,
      marketingVault: null,
      zerocapConfig: zerocapConfigPda,
      zerocapGrant: grantPda(mint),
      zerocapVault: zerocapVaultPda(mint),
      quoteLock: quoteVaultPda(mint),
      goldProgram: GOLD_ID,
      zerocapProgram: ZEROCAP_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}
/** THE create transaction, built as the app builds it, MEASURED, then sent as
 *  the very bytes that were measured. Returns the mint, the serialized size,
 *  the number of account keys and the logs. The compute-unit figure does not
 *  move the byte count (a u32 either way), so this file runs it at CU_LIMIT
 *  and PRINTS what the create consumed for the app's constant. */
async function createLaunchZerocap(launcher: Keypair, a: CreateArgs) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(launcher.publicKey, mint, marketPda(mint));
  ixs.push(await createLaunchZerocapIx(mint, launcher.publicKey, a));
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.feePayer = launcher.publicKey;
  tx.partialSign(mintKp);
  tx.partialSign(launcher);
  const wire = tx.serialize();
  const keys = tx.compileMessage().accountKeys.length;
  console.log(`ZEROCAP_CREATE_TX_BYTES=${wire.length}`);
  console.log(`ZEROCAP_CREATE_TX_KEYS=${keys}`);
  // Over the cap this is the whole finding — the number, not a workaround.
  assert.isAtMost(
    wire.length,
    MAX_LEGACY_TX_BYTES,
    `the Zero Capital create transaction is ${wire.length} bytes with ${keys} account keys — over the ${MAX_LEGACY_TX_BYTES}-byte legacy cap; spec §5.3's fallback (a v0 transaction with an address lookup table) is the founder's call, this file does not take it`
  );
  const sig = await sendAndConfirmRawTransaction(connection, wire, { commitment: "confirmed" });
  const { logs } = await meta(sig);
  const consumed = logs.map((l) => l.match(new RegExp(`^Program ${LAUNCHPAD_ID.toBase58()} consumed (\\d+) of`))).find((m) => m);
  if (consumed) console.log(`ZEROCAP_CREATE_CU=${consumed[1]}`);
  return { mint, bytes: wire.length, keys, logs };
}

async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint));
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}
/** The buyer's ATA in its own transaction (paid by the buyer), so a spec can
 *  take its baselines AFTER it exists and assert a trade to the lamport. */
async function ensureAta(owner: Keypair, mint: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
}
/** One curve buy on the fixture: the hook's accounts, then the split and the
 *  team wallet. The ATA must already exist (ensureAta) — this helper sends ONE
 *  transaction, so the buyer's lamport delta is sol_in + its fee + rent. */
async function curveBuy(buyer: Keypair, mint: PublicKey, lamportsIn: number) {
  const userToken = ata(mint, buyer.publicKey);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(lamportsIn), new BN(1), []) // min_tokens_out ≥ 1: MinTokensOutZero (review 2026-11-01)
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
  await withGoldHook(ix, mint, lpVaultTokenPda(mint), userToken, lpVaultAuthPda(mint));
  ix.keys.push(...splitAndTeam(mint));
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator); // the dev leg's ["fee_vault", creator] (review 2026-11-01)
  return send([ix], [buyer]);
}
/** The sell instruction alone, so a spec can put a sell and a `challenge` in
 *  ONE transaction (the holder-who-just-sold shape the program documents). */
async function curveSellIx(seller: Keypair, mint: PublicKey, tokens: bigint): Promise<TransactionInstruction> {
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
  await withGoldHook(ix, mint, userToken, lpVaultTokenPda(mint), seller.publicKey);
  ix.keys.push(...splitAndTeam(mint));
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator); // the dev leg's ["fee_vault", creator] (review 2026-11-01)
  return ix;
}
const curveSell = async (seller: Keypair, mint: PublicKey, tokens: bigint) => send([await curveSellIx(seller, mint, tokens)], [seller]);

/* ── sigma-zerocap builders: account order per spec §8.1 / the IDL ── */
/** Gated on the upgrade authority (the ProgramData account, like the launchpad's
 *  initialize_config): the provider wallet is the authority scripts/test-localnet.sh
 *  loads every program with, so it is the one key that may claim the singleton. */
const initializeZerocapConfig = (unlock: bigint, windowSeconds: number, bandBps: number, signer: Keypair = wallet) =>
  zerocap.methods
    .initializeConfig(new BN(unlock.toString()), new BN(windowSeconds), bandBps)
    .accountsPartial({
      authority: signer.publicKey,
      config: zerocapConfigPda,
      systemProgram: SystemProgram.programId,
      programData: programDataPda(ZEROCAP_ID),
    })
    .signers(signer === wallet ? [] : [signer])
    .rpc();
const setZerocapAuthority = (signer: Keypair, next: PublicKey) =>
  zerocap.methods
    .setAuthority(next)
    .accountsPartial({ authority: signer.publicKey, config: zerocapConfigPda })
    .signers([signer])
    .rpc();
/** `init_quote_config` on a launch, as tests/bagwork.ts attempts it: a legacy-SPL
 *  9-decimal quote mint, the creator signing. On a Zero Capital market this must
 *  fail in the system program's `allocate` — the quote lock squats `quoteVault`. */
async function initQuoteConfigOn(launchMint: PublicKey, who: Keypair) {
  const quoteMint = await createMint(connection, who, who.publicKey, null, 9, undefined, { commitment: "confirmed" }, TOKEN_PROGRAM_ID);
  return (launchpad.methods as any)
    .initQuoteConfig()
    .accountsPartial({
      market: marketPda(launchMint),
      quoteMint,
      quoteConfig: quoteConfigPda(launchMint),
      quoteVault: quoteVaultPda(launchMint),
      bigRedQuoteVault: bigRedQuoteVaultPda(launchMint),
      bigRedVault: bigRedVaultPda(launchMint),
      creator: who.publicKey,
      quoteTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .signers([who])
    .rpc();
}
/** `set_unlock` — the three-argument rule (u64 · i64 · u16); returns the signature so a spec can read ZeroCapUnlockSet off its logs. */
const setUnlock = (signer: Keypair, unlock: bigint, windowSeconds: number = UNLOCK_WINDOW_SECONDS, bandBps: number = CHALLENGE_BAND_BPS) =>
  zerocap.methods
    .setUnlock(new BN(unlock.toString()), new BN(windowSeconds), bandBps)
    .accountsPartial({ authority: signer.publicKey, config: zerocapConfigPda })
    .signers([signer])
    .rpc();
/** `arm` / `challenge`: the same four slots — caller (a signer, NOT writable:
 *  it pays nothing), the grant (writable), the mint, the market. Anyone. */
const armIx = (mint: PublicKey, caller: PublicKey) =>
  zerocap.methods
    .arm()
    .accountsPartial({ caller, grant: grantPda(mint), mint, market: marketPda(mint) })
    .instruction() as Promise<TransactionInstruction>;
const challengeIx = (mint: PublicKey, caller: PublicKey) =>
  zerocap.methods
    .challenge()
    .accountsPartial({ caller, grant: grantPda(mint), mint, market: marketPda(mint) })
    .instruction() as Promise<TransactionInstruction>;
const armGrant = async (mint: PublicKey, who: Keypair) => send([await armIx(mint, who.publicKey)], [who]);
const challengeGrant = async (mint: PublicKey, who: Keypair) => send([await challengeIx(mint, who.publicKey)], [who]);
/** The grant row, decoded, with the appended fields read AGAIN from the raw
 *  bytes at the offsets the app pins — so a decode that moved would show. */
async function grantRow(mint: PublicKey) {
  const g = await zcAccount.zeroCapGrant.fetch(grantPda(mint));
  const raw = (await connection.getAccountInfo(grantPda(mint), "confirmed"))!.data;
  const row = {
    amount: big(g.amount),
    unlock: big(g.unlockFdvLamports),
    grantedAt: big(g.grantedAt),
    claimedAt: big(g.claimedAt),
    window: big(g.unlockWindowSeconds),
    band: Number(g.challengeBandBps),
    armedAt: big(g.armedAt),
    armedFdv: big(g.armedFdvLamports),
  };
  assert.equal(raw.readBigInt64LE(GRANT_OFFSET_WINDOW), row.window, "unlock_window_seconds @106");
  assert.equal(raw.readUInt16LE(GRANT_OFFSET_BAND), row.band, "challenge_band_bps @114");
  assert.equal(raw.readBigInt64LE(GRANT_OFFSET_ARMED_AT), row.armedAt, "armed_at @116");
  assert.equal(raw.readBigUInt64LE(GRANT_OFFSET_ARMED_FDV), row.armedFdv, "armed_fdv_lamports @124");
  return row;
}
/** `claim`, signed by `who` as the grant's creator; the hook's extras as remaining accounts. */
async function claimGrant(mint: PublicKey, who: Keypair) {
  const ix: TransactionInstruction = await zerocap.methods
    .claim()
    .accountsPartial({
      creator: who.publicKey,
      grant: grantPda(mint),
      mint,
      vault: zerocapVaultPda(mint),
      creatorToken: ata(mint, who.publicKey),
      market: marketPda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(claimHookMetas(mint))
    .instruction();
  return send([ix], [who]);
}

/** Claim a program singleton only if nobody has, judged at PROCESSED, and
 *  wait for it to confirm — tests/fee-split.ts's helper, for the race it
 *  measured between suites' root hooks in a full run. */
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

/* ═══════════════════════════════════════════════════════════════════════════ */
describe("sigma-zerocap — the Zero Capital launch: Gold's create plus a 3%-of-final-supply grant, held until the curve SUSTAINS the unlock, on a 10/20/20 split", () => {
  let mint: PublicKey;
  let FAR_HOUR: number;
  let createLogs: string[] = [];

  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(authority.publicKey, 10),
      fund(creator.publicKey, 20),
      fund(team.publicKey, 1),
      fund(h1.publicKey, 20),
      fund(h2.publicKey, 20),
      fund(stranger.publicKey, 5),
    ]);
    // The launchpad singleton, gated on the upgrade authority — claimed only
    // when nobody has (tests/gold.ts and tests/fee-split.ts do the same).
    await claimSingleton(
      lpConfigPda,
      () =>
        launchpad.methods
          .initializeConfig(authority.publicKey, Keypair.generate().publicKey, TRADE_FEE_BPS, 0)
          .accountsPartial({ config: lpConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
          .rpc(),
      "the launchpad Config"
    );
    const cfg = await lpAccount.config.fetch(lpConfigPda);
    assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps the legs and the unlock mirror are stated against");

    // The zerocap singleton: `record_grant` refuses without it (`config` is a
    // required account, and a zero unlock is BadUnlock), so it exists BEFORE the
    // first create. Opened by the provider wallet as authority; on a re-run
    // against a live validator it is retuned to this file's rule instead.
    assert.equal(GRANT, GRANT_BASE_UNITS, "the mirror of grant_amount lands on the pinned literal");
    assert.equal(BigInt(TOTAL_SUPPLY) + GRANT, FINAL_SUPPLY);
    assert.isTrue(UNLOCK_FDV_LAMPORTS > BigInt(LAUNCH_FDV_LAMPORTS), `the unlock this file stamps (${UNLOCK_FDV_LAMPORTS}) is above the launch FDV (${LAUNCH_FDV_LAMPORTS}), or the first claim could never be Locked`);
    assert.isTrue(UNLOCK_WINDOW_SECONDS >= MIN_UNLOCK_WINDOW_SECONDS && CHALLENGE_BAND_BPS <= MAX_CHALLENGE_BAND_BPS, "the rule this file stamps is one the program accepts");
    if (!(await exists(zerocapConfigPda))) {
      await initializeZerocapConfig(UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
    } else {
      const c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.equal(c.authority.toBase58(), wallet.publicKey.toBase58(), "a config somebody else opened cannot be retuned by this file — reset the validator");
      if (big(c.unlockFdvLamports) !== UNLOCK_FDV_LAMPORTS || Number(c.unlockWindowSeconds) !== UNLOCK_WINDOW_SECONDS || Number(c.challengeBandBps) !== CHALLENGE_BAND_BPS) {
        await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
      }
    }
    FAR_HOUR = farHour(await chainNow());
  });

  /* ── the config ─────────────────────────────────────────────────────────── */

  describe("ZeroCapConfig — Sigma's authority-tuned rule (unlock · window · band), a program fact (F3)", () => {
    it("(C1) reads back: authority = the wallet, unlock = this file's threshold, window 3 s, band 1_000 bps; 59 bytes under the pinned discriminator, the two appended fields at 49 / 57; ZeroCapUnlockSet carries all three", async () => {
      const c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.equal(c.authority.toBase58(), wallet.publicKey.toBase58());
      assert.equal(big(c.unlockFdvLamports), UNLOCK_FDV_LAMPORTS);
      assert.equal(Number(c.unlockWindowSeconds), UNLOCK_WINDOW_SECONDS);
      assert.equal(Number(c.challengeBandBps), CHALLENGE_BAND_BPS);
      const info = await connection.getAccountInfo(zerocapConfigPda, "confirmed");
      assert.ok(info && info.owner.equals(ZEROCAP_ID), "owned by sigma_zerocap");
      assert.equal(info!.data.length, ZEROCAP_CONFIG_LEN);
      assert.deepEqual([...info!.data.subarray(0, 8)], ZEROCAP_CONFIG_DISCRIMINATOR, "sha256('account:ZeroCapConfig')[..8]");
      assert.equal(Number(info!.data.readBigInt64LE(CONFIG_OFFSET_WINDOW)), UNLOCK_WINDOW_SECONDS, "unlock_window_seconds @49 — appended after the bump, so authority @8 / unlock @40 / bump @48 did not move");
      assert.equal(info!.data.readUInt16LE(CONFIG_OFFSET_BAND), CHALLENGE_BAND_BPS, "challenge_band_bps @57");
      // The event, read off a no-op retune (the root hook's initialize may
      // have run on an earlier process against a live validator).
      const { logs } = await meta(await setUnlock(wallet, UNLOCK_FDV_LAMPORTS));
      const ev = zcEventOf(logs, "ZeroCapUnlockSet");
      assert.equal(big(zcField(ev, "unlock_fdv_lamports")), UNLOCK_FDV_LAMPORTS);
      assert.equal(Number(zcField(ev, "unlock_window_seconds")), UNLOCK_WINDOW_SECONDS);
      assert.equal(Number(zcField(ev, "challenge_band_bps")), CHALLENGE_BAND_BPS);
    });

    it("(C2) the rule's bounds: window 1 → BadWindow, 2_592_001 → BadWindow, band 5_001 → BadBand; the floor (2 s) and the ceiling (30 d / 5_000 bps) are accepted, then the file's rule is restored", async () => {
      await expectFail(setUnlock(wallet, UNLOCK_FDV_LAMPORTS, MIN_UNLOCK_WINDOW_SECONDS - 1, CHALLENGE_BAND_BPS), "BadWindow", "below the localnet floor");
      await expectFail(setUnlock(wallet, UNLOCK_FDV_LAMPORTS, MAX_UNLOCK_WINDOW_SECONDS + 1, CHALLENGE_BAND_BPS), "BadWindow", "a typo cannot lock a grant for years");
      await expectFail(setUnlock(wallet, UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, MAX_CHALLENGE_BAND_BPS + 1), "BadBand", "the level is never below half the unlock");
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, MIN_UNLOCK_WINDOW_SECONDS, 0);
      let c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.deepEqual([Number(c.unlockWindowSeconds), Number(c.challengeBandBps)], [MIN_UNLOCK_WINDOW_SECONDS, 0], "the floor and the strict band");
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, MAX_UNLOCK_WINDOW_SECONDS, MAX_CHALLENGE_BAND_BPS);
      c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.deepEqual([Number(c.unlockWindowSeconds), Number(c.challengeBandBps)], [MAX_UNLOCK_WINDOW_SECONDS, MAX_CHALLENGE_BAND_BPS], "both ceilings");
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
      c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.deepEqual([big(c.unlockFdvLamports), Number(c.unlockWindowSeconds), Number(c.challengeBandBps)], [UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS], "restored");
    });

    it("(C4) initialize_config is gated on the upgrade authority: a second claim of the singleton is refused (the PDA exists), and the gate is the ProgramData account the launchpad's own config reads", async () => {
      // The singleton exists (the root hook), so any second init fails before
      // the handler — proving `init` is the once-rule. The upgrade-authority
      // gate itself cannot be exercised by a stranger on THIS validator for a
      // different reason: the account is already taken. What this spec pins
      // is the account the gate reads — present, owned by the loader, and the
      // address the client must pass (the launchpad suites pass the same).
      await expectFail(initializeZerocapConfig(UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS, stranger), "already in use", "the singleton is claimed once");
      const pd = await connection.getAccountInfo(programDataPda(ZEROCAP_ID), "confirmed");
      assert.ok(pd && pd.owner.equals(BPF_LOADER_UPGRADEABLE_ID), "sigma_zerocap's ProgramData exists under the upgradeable loader — the validator loaded it --upgradeable-program, as test-localnet.sh does");
    });

    it("(C4) set_authority: a stranger is Unauthorized; the authority hands the config to a new key, which alone may retune, then hands it back", async () => {
      await expectFail(setZerocapAuthority(stranger, stranger.publicKey), "Unauthorized");
      const next = Keypair.generate();
      await fund(next.publicKey, 1);
      await setZerocapAuthority(wallet, next.publicKey);
      let c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.equal(c.authority.toBase58(), next.publicKey.toBase58());
      await expectFail(setUnlock(wallet, UNLOCK_FDV_LAMPORTS + 1n), "Unauthorized", "the old key no longer retunes");
      await setUnlock(next, UNLOCK_FDV_LAMPORTS + 1n);
      await setUnlock(next, UNLOCK_FDV_LAMPORTS);
      await setZerocapAuthority(next, wallet.publicKey);
      c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.equal(c.authority.toBase58(), wallet.publicKey.toBase58(), "handed back, so the rest of this file retunes as before");
    });

    it("(C3) set_unlock: a stranger is Unauthorized, a zero unlock is BadUnlock, the authority moves all three and moves them back", async () => {
      await expectFail(setUnlock(stranger, 1n), "Unauthorized");
      await expectFail(setUnlock(wallet, 0n), "BadUnlock");
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS + 1n, UNLOCK_WINDOW_SECONDS + 1, CHALLENGE_BAND_BPS + 1);
      let c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.deepEqual([big(c.unlockFdvLamports), Number(c.unlockWindowSeconds), Number(c.challengeBandBps)], [UNLOCK_FDV_LAMPORTS + 1n, UNLOCK_WINDOW_SECONDS + 1, CHALLENGE_BAND_BPS + 1]);
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
      c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.deepEqual([big(c.unlockFdvLamports), Number(c.unlockWindowSeconds), Number(c.challengeBandBps)], [UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS]);
    });
  });

  /* ── the create ─────────────────────────────────────────────────────────── */

  describe("create_launch_zerocap — one transaction, the mint keypair partial-signing", () => {
    it("(a) THE PACKET: built as the app builds it, signed by both, serialized ≤ 1232 bytes — printed as ZEROCAP_CREATE_TX_BYTES — and it lands", async () => {
      const r = await createLaunchZerocap(creator, { ...TEN_TWENTY_TWENTY, teamWallet: team.publicKey, hourUtc: FAR_HOUR });
      mint = r.mint;
      createLogs = r.logs;
      assert.isAtMost(r.bytes, MAX_LEGACY_TX_BYTES);
      assert.equal(r.keys, 22, "the 22-slot shape the spec fixes: the grant row and the vault are created by CPI, so the appended rule fields cost the packet nothing");
      assert.isTrue(await exists(marketPda(mint)), "the market was opened");
    });

    it("(b) the mint: supply 1_030_927_835_051_546 — the curve's 1e15 plus the exact-3% grant — mint and freeze authority both None, so a second grant is impossible", async () => {
      const m = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.equal(m.supply, FINAL_SUPPLY);
      assert.equal(m.supply, 1_000_000_000n * 10n ** BigInt(DECIMALS) + GRANT_BASE_UNITS);
      assert.equal(m.decimals, DECIMALS);
      assert.isNull(m.mintAuthority, "fixed supply forever");
      assert.isNull(m.freezeAuthority, "nothing can freeze the creator's ATA — which is WHY the grant sits in a program vault until the unlock (F2)");
    });

    it("(b) the two buckets: the curve vault holds exactly 1e15, the zerocap vault exactly 30_927_835_051_546 under the grant PDA's authority — three percent of the FINAL supply to nine decimals, minted ON TOP of the curve, never out of it", async () => {
      assert.equal(await bal(lpVaultTokenPda(mint)), BigInt(TOTAL_SUPPLY), "the curve holds exactly the supply every create mints");
      const v = await getAccount(connection, zerocapVaultPda(mint), "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.equal(v.amount, GRANT);
      assert.equal(v.amount, GRANT_BASE_UNITS, "30,927,835.051546 tokens — not a whole token, and not 30M flat (founder change 3)");
      assert.equal(v.mint.toBase58(), mint.toBase58());
      assert.equal(v.owner.toBase58(), grantPda(mint).toBase58(), "only `claim`, signed by the grant's seeds, can move it");
      assert.equal(await bal(ata(mint, creator.publicKey)), 0n, "nothing reached the creator's wallet at create");
      // Floored: 1e15 × 300 is not a multiple of 9_700, so the grant is
      // 2.999999999% and the curve 97.000000000% of what exists — and one
      // more base unit would tip the grant past three percent.
      assert.notEqual((BigInt(TOTAL_SUPPLY) * BigInt(GRANT_BPS)) % BigInt(ZEROCAP_BPS - GRANT_BPS), 0n);
      assert.equal((GRANT * 100_000_000_000n) / FINAL_SUPPLY, 2_999_999_999n);
      assert.equal((BigInt(TOTAL_SUPPLY) * 100_000_000_000n) / FINAL_SUPPLY, 97_000_000_000n);
      assert.isTrue((GRANT + 1n) * BigInt(ZEROCAP_BPS) > (FINAL_SUPPLY + 1n) * BigInt(GRANT_BPS));
    });

    it("(b) the grant row: {mint, creator, amount = the grant, unlock / window 3 / band 1_000 stamped from the config, granted_at > 0, claimed_at 0, armed_at 0, armed_fdv 0}; 132 bytes under the pinned discriminator, the appended fields at 106 / 114 / 116 / 124; ZeroCapGranted carries amount, unlock, window and band", async () => {
      const g = await zcAccount.zeroCapGrant.fetch(grantPda(mint));
      assert.equal(g.mint.toBase58(), mint.toBase58());
      assert.equal(g.creator.toBase58(), creator.publicKey.toBase58(), "the grant is the launch creator's — the launchpad's signer, not an argument");
      const row = await grantRow(mint);
      assert.equal(row.amount, GRANT);
      assert.equal(row.unlock, UNLOCK_FDV_LAMPORTS, "stamped from the config at creation");
      assert.equal(Number(row.window), UNLOCK_WINDOW_SECONDS, "stamped from the config at creation");
      assert.equal(row.band, CHALLENGE_BAND_BPS, "stamped from the config at creation");
      assert.isTrue(row.grantedAt > 0n);
      assert.equal(row.claimedAt, 0n, "0 = unclaimed");
      assert.equal(row.armedAt, 0n, "0 = not armed");
      assert.equal(row.armedFdv, 0n);
      const info = await connection.getAccountInfo(grantPda(mint), "confirmed");
      assert.ok(info && info.owner.equals(ZEROCAP_ID), "owned by sigma_zerocap");
      assert.equal(info!.data.length, ZEROCAP_GRANT_LEN);
      assert.deepEqual([...info!.data.subarray(0, 8)], ZEROCAP_GRANT_DISCRIMINATOR, "sha256('account:ZeroCapGrant')[..8]");
      const ev = zcEventOf(createLogs, "ZeroCapGranted");
      assert.equal((zcField(ev, "mint") as PublicKey).toBase58(), mint.toBase58());
      assert.equal((zcField(ev, "creator") as PublicKey).toBase58(), creator.publicKey.toBase58());
      assert.equal(big(zcField(ev, "amount")), GRANT);
      assert.equal(big(zcField(ev, "unlock_fdv_lamports")), UNLOCK_FDV_LAMPORTS);
      assert.equal(Number(zcField(ev, "unlock_window_seconds")), UNLOCK_WINDOW_SECONDS);
      assert.equal(Number(zcField(ev, "challenge_band_bps")), CHALLENGE_BAND_BPS);
    });

    it("(b) a retune after the create does not move the grant: every grant keeps the rule it was stamped with", async () => {
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS + 1n, UNLOCK_WINDOW_SECONDS + 1, CHALLENGE_BAND_BPS + 1);
      const row = await grantRow(mint);
      assert.deepEqual([row.unlock, Number(row.window), row.band], [UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS], "untouched");
      await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
    });

    it("(b) the market is a standard launch's: virtual reserves and real_token_reserves (793.1M) written from Config, lp 206.9M, 0 SOL — the curve never sees the grant; the three bytes sigma-zerocap reads by offset agree with the decode", async () => {
      const cfg = await lpAccount.config.fetch(lpConfigPda);
      const m = await lpAccount.market.fetch(marketPda(mint));
      assert.equal(m.creator.toBase58(), creator.publicKey.toBase58());
      assert.equal(big(m.virtualSol), big(cfg.initVirtualSol));
      assert.equal(big(m.virtualToken), big(cfg.initVirtualToken));
      assert.equal(big(m.virtualSol), BigInt(INIT_VIRTUAL_SOL), "30 SOL");
      assert.equal(big(m.virtualToken), BigInt(INIT_VIRTUAL_TOKEN), "1.073B tokens");
      assert.equal(big(m.realTokenReserves), big(cfg.curveTokens));
      assert.equal(big(m.realTokenReserves), BigInt(CURVE_TOKENS), "793,100,000 tokens sellable on the curve");
      assert.equal(big(m.lpReservedTokens), BigInt(TOTAL_SUPPLY) - BigInt(CURVE_TOKENS), "206,900,000 held for the DEX seed");
      assert.equal(big(m.realSolReserves), 0n, "no SOL went into the curve: there is no buy in the create");
      // The offsets `claim`, `arm` and `challenge` read with no crate dependency on the launchpad.
      const raw = (await connection.getAccountInfo(marketPda(mint), "confirmed"))!.data;
      assert.equal(raw.readBigUInt64LE(MARKET_VIRTUAL_SOL_OFFSET), big(m.virtualSol), "virtual_sol @73");
      assert.equal(raw.readBigUInt64LE(MARKET_VIRTUAL_TOKEN_OFFSET), big(m.virtualToken), "virtual_token @81");
      assert.equal(raw[MARKET_STATUS_OFFSET], MARKET_STATUS_ACTIVE, "status @161 = Active");
      const set = named(lpEvents(createLogs), "MarketCreated", "marketCreated");
      assert.lengthOf(set, 1);
      assert.equal(big(set[0].data.virtualSol), BigInt(INIT_VIRTUAL_SOL));
      assert.equal(big(set[0].data.virtualToken), BigInt(INIT_VIRTUAL_TOKEN));
    });

    it("(b) the split is Gold's: ['split', mint] reads 10/20/20 with the team wallet, hour h; Gold config at hour h, rent-exempt vault, validation list; LaunchSplitSet; no marketing", async () => {
      const s = await lpAccount.launchSplit.fetch(splitPda(mint));
      assert.equal(s.mint.toBase58(), mint.toBase58());
      assert.deepEqual([s.teamBps, s.devBps, s.holdersBps], [10, 20, 20]);
      assert.equal(s.teamWallet.toBase58(), team.publicKey.toBase58());
      const c = await goldAccount.goldConfig.fetch(goldConfigPda(mint));
      assert.equal(c.creator.toBase58(), creator.publicKey.toBase58(), "the launch creator is the hour's owner");
      assert.equal(c.hourUtc, FAR_HOUR);
      assert.equal(await lamports(goldVaultPda(mint)), BigInt(await connection.getMinimumBalanceForRentExemption(0)), "the vault's rent floor was paid at creation");
      const metas = await connection.getAccountInfo(goldExtraMetasPda(mint), "confirmed");
      assert.ok(metas && metas.owner.equals(GOLD_ID), "the hook's validation account exists and is the Gold program's");
      const brs = await lpAccount.bigRedState.fetch(bigRedStatePda(mint));
      assert.isFalse(brs.enabled, "Big Red state exists (buy/sell require it) and is off");
      const evs = lpEvents(createLogs);
      const set = named(evs, "LaunchSplitSet", "launchSplitSet");
      assert.lengthOf(set, 1);
      assert.deepEqual([set[0].data.teamBps, set[0].data.devBps, set[0].data.holdersBps, set[0].data.hourUtc], [10, 20, 20, FAR_HOUR]);
      assert.equal(set[0].data.teamWallet.toBase58(), team.publicKey.toBase58());
      assert.lengthOf(named(evs, "MarketingAllocated", "marketingAllocated"), 0, "no marketing on this launch");
    });

    it("the FDV at launch is 28,823,704,614 lamports (≈28.82 SOL) — 1.0309× a standard launch's at the same price — and BELOW the unlock", async () => {
      const fdv = await chainFdv(mint);
      assert.equal(fdv, BigInt(LAUNCH_FDV_LAMPORTS));
      assert.equal(fdv, fdvOf(FINAL_SUPPLY, BigInt(INIT_VIRTUAL_SOL), BigInt(INIT_VIRTUAL_TOKEN)));
      assert.isTrue(fdv < UNLOCK_FDV_LAMPORTS, `${fdv} < ${UNLOCK_FDV_LAMPORTS}`);
    });

    it("(h) the native-SOL quote lock: ['quote_vault', mint] holds a NativeQuoteLock naming this mint, and init_quote_config on the market is refused in the system program (already in use) — the grant's lamport unlock can never be compared against another asset's units", async () => {
      const info = await connection.getAccountInfo(quoteVaultPda(mint), "confirmed");
      assert.ok(info && info.owner.equals(LAUNCHPAD_ID), "the lock is a launchpad-owned account at the quote-vault address");
      assert.equal(info!.data.length, NATIVE_QUOTE_LOCK_LEN);
      assert.equal(new PublicKey(info!.data.subarray(8, 40)).toBase58(), mint.toBase58(), "self-describing: NativeQuoteLock.mint");
      // Before any buy — the only moment init_quote_config's own gates would
      // admit a market — and still refused, because the refusal is the
      // runtime account model, not a handler branch.
      await expectFail(initQuoteConfigOn(mint, creator), "already in use", "init on a squatted ['quote_vault', mint]");
      assert.isFalse(await exists(quoteConfigPda(mint)), "no QuoteConfig was written — the market stays lamport-denominated");
    });

    it("(f) record_grant is CPI-only: a direct call with a signer that is not the launchpad's market PDA is ConstraintSeeds — no grant, no vault", async () => {
      const kp = Keypair.generate();
      const fakeMarket = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
      ixs.push(
        await zerocap.methods
          .recordGrant(new BN(GRANT.toString()))
          .accountsPartial({
            market: fakeMarket.publicKey,
            payer: creator.publicKey,
            mint: kp.publicKey,
            config: zerocapConfigPda,
            grant: grantPda(kp.publicKey),
            vault: zerocapVaultPda(kp.publicKey),
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .instruction()
      );
      await expectFail(send(ixs, [creator, kp, fakeMarket]), "ConstraintSeeds", "a signer that is not the launchpad's market PDA");
      assert.isFalse(await exists(grantPda(kp.publicKey)), "no grant row");
      assert.isFalse(await exists(zerocapVaultPda(kp.publicKey)), "no vault");
    });
  });

  /* ── locked · armed · challenged · re-armed · the window · the money path · liquid ── */

  describe("the grant is held until the curve sustains the unlock; trades route Gold's split meanwhile", () => {
    /** `armed_at` of the arm that pays out, recorded at F8 for the assertions after. */
    let armedAtF8 = 0n;

    before(async () => {
      await waitPastSnipeWindow(mint);
    });

    /** 1 SOL buys until the chain's FDV is at or above the unlock; the count. */
    async function buyAcrossUnlock(buyer: Keypair): Promise<number> {
      let buys = 0;
      while ((await chainFdv(mint)) < UNLOCK_FDV_LAMPORTS) {
        assert.isBelow(buys, MAX_UNLOCK_BUYS, `the FDV did not reach ${UNLOCK_FDV_LAMPORTS} within ${MAX_UNLOCK_BUYS} buys of 1 SOL — the mirror and the chain disagree`);
        await curveBuy(buyer, mint, BUY_LAMPORTS);
        buys += 1;
      }
      return buys;
    }

    it("(F1) at launch: claim is Locked, arm is Locked (the FDV is below the stamped unlock, the market Active), challenge is NotArmed; the vault still holds the grant and nothing was armed", async () => {
      await expectFail(claimGrant(mint, creator), "Locked");
      await expectFail(armGrant(mint, h2), "Locked", "an arm below the unlock writes nothing");
      await expectFail(challengeGrant(mint, h2), "NotArmed", "nothing to reset");
      assert.equal(await bal(zerocapVaultPda(mint)), GRANT);
      const row = await grantRow(mint);
      assert.deepEqual([row.claimedAt, row.armedAt, row.armedFdv], [0n, 0n, 0n]);
    });

    it("(F2) a 1 SOL buy outside the hour: team's fee vault +1,000,000 · Gold vault +2,000,000 · creator's fee vault +2,000,000 (each plus its one-time rent top-up, paid by the buyer — review 2026-11-01) · Sigma's 6,000,000 and the LP's 2,000,000 HELD in the market · the curve took sol_in − fee; SplitPaid agrees — the grant changed nothing", async () => {
      await ensureAta(h1, mint);
      const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
      // Review 2026-11-01: the team and dev legs land in ["fee_vault", recipient]
      // (launchpad id), never in the wallets; the FIRST credit tops the vault up
      // to the rent floor out of the buyer's pocket (vault_rent_top_up).
      const teamVault = feeVaultPda(team.publicKey, LAUNCHPAD_ID);
      const creatorVault = feeVaultPda(creator.publicKey, LAUNCHPAD_ID);
      const rentFloor = BigInt(await connection.getMinimumBalanceForRentExemption(0));
      const topUp = (before: bigint, amount: bigint) => (rentFloor > before + amount ? rentFloor - before - amount : 0n);
      const team0 = await lamports(teamVault);
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creatorVault);
      const treasury0 = await lamports(platformTreasury);
      const buyer0 = await lamports(h1.publicKey);
      const contribution0 = await lamports(contributionPda(marketPda(mint), h1.publicKey));
      const m0 = await lpAccount.market.fetch(marketPda(mint));

      const { fee: txFee, logs } = await curveBuy(h1, mint, BUY_LAMPORTS);

      const fee = feeOf(BigInt(BUY_LAMPORTS));
      const legs = legsOf(fee);
      const cuts = cutsOf(legs.creator, TEN_TWENTY_TWENTY);
      // ⚠️ LITERAL LAMPORTS on the one trade size that divides exactly.
      assert.equal(fee, 13_000_000n);
      assert.equal(legs.creator, 5_000_000n);
      assert.deepEqual([cuts.team, cuts.holders, cuts.dev], [1_000_000n, 2_000_000n, 2_000_000n]);
      assert.equal(legs.treasury, (fee * BigInt(TREASURY_FEE_BPS)) / BigInt(TRADE_FEE_BPS), "Sigma's 60 is the constant, not a remainder that happens to match");
      const teamTop = topUp(team0, cuts.team);
      const creatorTop = topUp(creator0, cuts.dev);
      assert.equal((await lamports(teamVault)) - team0, cuts.team + teamTop, "the team's 0.10%, into its fee vault (plus the first credit's rent floor)");
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, cuts.holders, "the holders' 0.20%, into the Gold vault");
      assert.equal((await lamports(creatorVault)) - creator0, cuts.dev + creatorTop, "the dev's 0.20%, into Market.creator's fee vault (plus the first credit's rent floor)");
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      assert.equal(big(m1.protocolFeeReserve) - big(m0.protocolFeeReserve), legs.treasury, "Sigma's 0.60%, HELD in protocol_fee_reserve during bonding");
      assert.equal(await lamports(platformTreasury), treasury0, "and not paid to the treasury wallet until graduation");
      assert.equal(big(m1.lpFeeReserve) - big(m0.lpFeeReserve), legs.lp, "the liquidity leg's 0.20%, held");
      assert.equal(big(m1.realSolReserves) - big(m0.realSolReserves), BigInt(BUY_LAMPORTS) - fee, "the curve received sol_in minus the whole 1.30%");
      const contributionRent = (await lamports(contributionPda(marketPda(mint), h1.publicKey))) - contribution0;
      assert.isTrue(contributionRent > 0n, "the first buy created the Contribution row");
      assert.equal(buyer0 - (await lamports(h1.publicKey)), BigInt(BUY_LAMPORTS) + txFee + contributionRent + teamTop + creatorTop, "the buyer paid sol_in in full plus the two vaults' one-time rent top-ups: nothing is waived outside the hour");
      const sp = splitPaidOf(logs);
      assert.isTrue(sp.isBuy);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [cuts.team, cuts.dev, cuts.holders, 0n]);
      // The mirror of the curve landed on the chain's base unit.
      const sim = simulateBuy(big(m0.virtualSol), big(m0.virtualToken), BigInt(BUY_LAMPORTS));
      assert.equal(big(m1.virtualSol), sim.vs);
      assert.equal(big(m1.virtualToken), sim.vt);
    });

    it("after one buy the FDV is still below the unlock: claim and arm are still Locked", async () => {
      const fdv = await chainFdv(mint);
      assert.isTrue(fdv > BigInt(LAUNCH_FDV_LAMPORTS), "the buy moved the price up");
      assert.isTrue(fdv < UNLOCK_FDV_LAMPORTS, `${fdv} is below ${UNLOCK_FDV_LAMPORTS}`);
      await expectFail(claimGrant(mint, creator), "Locked");
      await expectFail(armGrant(mint, creator), "Locked");
    });

    it("(F3) buys carry the FDV across the unlock; claim is now NotArmed — the level alone no longer unlocks (founder change 2)", async () => {
      await ensureAta(h2, mint);
      const buys = await buyAcrossUnlock(h2);
      assert.isTrue(buys >= 1, "at least one more buy was needed after (F2): the threshold was not already met");
      const fdv = await chainFdv(mint);
      assert.isTrue(fdv >= UNLOCK_FDV_LAMPORTS, `${fdv} ≥ ${UNLOCK_FDV_LAMPORTS}`);
      await expectFail(claimGrant(mint, creator), "NotArmed");
      assert.equal(await bal(zerocapVaultPda(mint)), GRANT, "nothing moved");
    });

    it("(F4) a STRANGER arms — a non-writable signer and the four accounts in order (caller · grant · mint · market); armed_at > 0 and equal to ZeroCapArmed.armed_at, armed_fdv = the chain's FDV, ≥ the unlock", async () => {
      const ix = await armIx(mint, h2.publicKey);
      assert.deepEqual(
        ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]),
        [
          [h2.publicKey.toBase58(), true, false],
          [grantPda(mint).toBase58(), false, true],
          [mint.toBase58(), false, false],
          [marketPda(mint).toBase58(), false, false],
        ],
        "the four slots, the caller signing and paying nothing"
      );
      const fdvBefore = await chainFdv(mint);
      const { logs } = await send([ix], [h2]);
      const row = await grantRow(mint);
      assert.isTrue(row.armedAt > 0n, "armed");
      assert.equal(row.armedFdv, fdvBefore, "the FDV the arm read — no trade landed between the read and the arm");
      assert.isTrue(row.armedFdv >= UNLOCK_FDV_LAMPORTS);
      assert.equal(row.claimedAt, 0n);
      const ev = zcEventOf(logs, "ZeroCapArmed");
      assert.equal((zcField(ev, "mint") as PublicKey).toBase58(), mint.toBase58());
      assert.equal(big(zcField(ev, "fdv_lamports")), row.armedFdv);
      assert.equal(big(zcField(ev, "armed_at")), row.armedAt);
    });

    it("(F5) claim inside the window is WindowNotElapsed; a second arm is AlreadyArmed; a challenge at the level is NotBelowUnlock — armed_at unchanged by all three", async () => {
      const before = await grantRow(mint);
      const now = await chainNow();
      // The window is 3 s and the arm landed one or two confirmations ago;
      // if the validator has already run the window out, this spec cannot
      // prove the refusal and says so rather than blaming the program.
      assert.isTrue(now < Number(before.armedAt) + UNLOCK_WINDOW_SECONDS, `the validator ran the ${UNLOCK_WINDOW_SECONDS} s window out before the claim could be sent (armed_at ${before.armedAt}, now ${now}) — a slow localnet, not a program fault; re-run`);
      await expectFail(claimGrant(mint, creator), "WindowNotElapsed");
      await expectFail(armGrant(mint, creator), "AlreadyArmed", "the creator cannot restart a stranger's clock either");
      await expectFail(challengeGrant(mint, h2), "NotBelowUnlock", "the FDV is at or above the level");
      const after = await grantRow(mint);
      assert.deepEqual([after.armedAt, after.armedFdv, after.claimedAt], [before.armedAt, before.armedFdv, 0n], "a refused instruction writes nothing");
      assert.equal(await bal(zerocapVaultPda(mint)), GRANT);
    });

    it("(F6) a dust sell (1 token = 1,000,000 base units ≈ 30 lamports — the smallest sell the branch's SellWorthNothing rule admits; 1,000 base units is worth 0.03 lamports and is refused) and a challenge in ONE transaction: NotBelowUnlock — inside the 10% band the hold stands, and the sell is rolled back with it", async () => {
      const before = await grantRow(mint);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const DUST = 1_000_000n; // one token
      const sim = simulateSell(big(m0.virtualSol), big(m0.virtualToken), DUST);
      assert.isTrue(big(m0.virtualSol) - sim.vs > 0n, "fixture: the dust is worth at least one lamport (SellWorthNothing otherwise)");
      assert.isTrue(fdvOf(FINAL_SUPPLY, sim.vs, sim.vt) >= CHALLENGE_LEVEL_LAMPORTS, "fixture: a dust sell cannot cross the challenge level");
      const ixs = [await curveSellIx(h2, mint, DUST), await challengeIx(mint, h2.publicKey)];
      await expectFail(send(ixs, [h2]), "NotBelowUnlock", "the holder-who-just-sold shape, refused as a whole");
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      assert.equal(big(m1.virtualToken), big(m0.virtualToken), "the sell did not land either — one transaction");
      const after = await grantRow(mint);
      assert.deepEqual([after.armedAt, after.armedFdv], [before.armedAt, before.armedFdv]);
    });

    it("(F7) h2 sells its whole position, the FDV falls below the challenge level (unlock × 9_000 / 10_000), and challenge RESETS the hold: armed_at 0, armed_fdv 0, ZeroCapChallenged {mint, fdv < level, level}; claim is Locked (the FDV is below the unlock, which unlock_state tests before armed_at), a second challenge NotArmed", async () => {
      const position = await bal(ata(mint, h2.publicKey));
      assert.isTrue(position > 0n);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const sim = simulateSell(big(m0.virtualSol), big(m0.virtualToken), position);
      const fdvAfterSell = fdvOf(FINAL_SUPPLY, sim.vs, sim.vt);
      assert.isTrue(
        fdvAfterSell < CHALLENGE_LEVEL_LAMPORTS,
        `fixture: selling h2's whole position (${position}) leaves the FDV at ${fdvAfterSell}, not below the challenge level ${CHALLENGE_LEVEL_LAMPORTS} — the unlock sits too close to the post-(F2) price for a ${CHALLENGE_BAND_BPS} bps band`
      );
      await curveSell(h2, mint, position);
      const fdv = await chainFdv(mint);
      assert.equal(fdv, fdvAfterSell, "the sell mirror landed on the chain's base unit");
      assert.isTrue(fdv < CHALLENGE_LEVEL_LAMPORTS);

      const { logs } = await challengeGrant(mint, h2);

      const row = await grantRow(mint);
      assert.deepEqual([row.armedAt, row.armedFdv, row.claimedAt], [0n, 0n, 0n], "reset, not claimed");
      const ev = zcEventOf(logs, "ZeroCapChallenged");
      assert.equal((zcField(ev, "mint") as PublicKey).toBase58(), mint.toBase58());
      assert.equal(big(zcField(ev, "fdv_lamports")), fdv);
      assert.equal(big(zcField(ev, "challenge_level_lamports")), CHALLENGE_LEVEL_LAMPORTS);
      assert.equal(CHALLENGE_LEVEL_LAMPORTS, (UNLOCK_FDV_LAMPORTS * 9_000n) / 10_000n);
      // Locked, not NotArmed: the sell left the FDV below the unlock, and
      // unlock_state answers the level before it looks at armed_at (math.rs) —
      // NotArmed is what the creator sees only once the price is back across
      // the unlock, which (F8) shows. challenge checks armed_at first, so it
      // names the reset itself.
      await expectFail(claimGrant(mint, creator), "Locked", "below the unlock after the sell; the reset is not what claim names");
      await expectFail(challengeGrant(mint, h2), "NotArmed", "nothing left to reset");
      assert.equal(await bal(zerocapVaultPda(mint)), GRANT, "nothing moved through any of it");
    });

    it("(F8) h2 re-buys across the unlock; the CREATOR arms (permissionless: either signer); the file waits ONCE, on the validator's clock, for the window; a stranger's claim is still NotCreator", async () => {
      const buys = await buyAcrossUnlock(h2);
      assert.isTrue(buys >= 1, "the sell in (F7) had taken the FDV below the unlock");
      await expectFail(challengeGrant(mint, h2), "NotArmed", "at the level, nothing armed: still nothing to reset");
      const { logs } = await armGrant(mint, creator);
      const row = await grantRow(mint);
      armedAtF8 = row.armedAt;
      assert.isTrue(armedAtF8 > 0n);
      assert.equal(big(zcField(zcEventOf(logs, "ZeroCapArmed"), "armed_at")), armedAtF8);
      await expectFail(claimGrant(mint, stranger), "NotCreator");
      assert.equal(await bal(zerocapVaultPda(mint)), GRANT, "nothing moved");
      await waitUntilChain(Number(armedAtF8) + UNLOCK_WINDOW_SECONDS);
    });

    it("(F9) THE STRICT RE-READ: h2 sells just enough that the FDV is below the unlock but still above the challenge level, nobody challenges — claim is Locked (the level at claim is the full unlock, not the band) and the arm SURVIVES: an un-challenged dip is the liveness cost, asserted on purpose", async () => {
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const vs = big(m0.virtualSol);
      const vt = big(m0.virtualToken);
      assert.isTrue(fdvOf(FINAL_SUPPLY, vs, vt) >= UNLOCK_FDV_LAMPORTS, "(F8) left the FDV at or above the unlock");
      const tokens = tokensToReachFdv(vs, vt, UNLOCK_FDV_LAMPORTS - 1n);
      const sim = simulateSell(vs, vt, tokens);
      const expected = fdvOf(FINAL_SUPPLY, sim.vs, sim.vt);
      assert.isTrue(expected < UNLOCK_FDV_LAMPORTS && expected >= CHALLENGE_LEVEL_LAMPORTS, `the sized sell lands the FDV at ${expected}: inside [${CHALLENGE_LEVEL_LAMPORTS}, ${UNLOCK_FDV_LAMPORTS})`);
      const position = await bal(ata(mint, h2.publicKey));
      assert.isTrue(position >= tokens, `h2 holds ${position}, the dip needs ${tokens}`);
      await curveSell(h2, mint, tokens);
      const fdv = await chainFdv(mint);
      assert.equal(fdv, expected, "the sell mirror landed on the chain's base unit");
      assert.isTrue(fdv < UNLOCK_FDV_LAMPORTS && fdv >= CHALLENGE_LEVEL_LAMPORTS);
      assert.isTrue((await chainNow()) >= Number(armedAtF8) + UNLOCK_WINDOW_SECONDS, "the window HAS elapsed — Locked is about the price, not the clock");
      await expectFail(claimGrant(mint, creator), "Locked");
      const row = await grantRow(mint);
      assert.equal(row.armedAt, armedAtF8, "the hold stands: nobody showed it fell");
      assert.equal(row.claimedAt, 0n);
    });

    it("(F10) h2 re-buys across the unlock and claim succeeds with no further wait: exactly the grant to the creator's ATA, the vault 0, claimed_at ≥ armed_at + the window, ZeroCapClaimed.amount = the grant; the arm is left as the record", async () => {
      const buys = await buyAcrossUnlock(h2);
      assert.isTrue(buys >= 1, "(F9) had taken the FDV below the unlock");
      const creatorAta = ata(mint, creator.publicKey);
      assert.isFalse(await exists(creatorAta), "the creator never held an ATA: claim creates it (init_if_needed)");
      assert.equal(await bal(zerocapVaultPda(mint)), GRANT);

      const { logs } = await claimGrant(mint, creator);

      assert.equal(await bal(creatorAta), GRANT, "the whole grant, to the base unit");
      assert.equal(await bal(creatorAta), GRANT_BASE_UNITS);
      assert.equal(await bal(zerocapVaultPda(mint)), 0n, "the vault is empty");
      const row = await grantRow(mint);
      assert.isTrue(row.claimedAt > 0n);
      assert.isTrue(row.claimedAt >= armedAtF8 + BigInt(UNLOCK_WINDOW_SECONDS), "on the chain's clock, the window had run since the arm that paid out");
      assert.equal(row.amount, GRANT, "the record is untouched by the claim");
      assert.equal(row.armedAt, armedAtF8, "claim never touches the arm");
      assert.isTrue(row.armedFdv >= UNLOCK_FDV_LAMPORTS);
      const ev = zcEventOf(logs, "ZeroCapClaimed");
      assert.equal((zcField(ev, "mint") as PublicKey).toBase58(), mint.toBase58());
      assert.equal((zcField(ev, "creator") as PublicKey).toBase58(), creator.publicKey.toBase58());
      assert.equal(big(zcField(ev, "amount")), GRANT);
      // The hook ran on the claim's transfer and created nothing for the
      // vault's owner: no holder row, no paper-hands row — untracked, untaxed.
      assert.isFalse(await exists(holderPda(mint, grantPda(mint))), "no holder row for the grant PDA");
      assert.isFalse(await exists(phRowPda(mint, grantPda(mint))), "no paper-hands row: that rule measures marketing claims only");
      assert.isFalse(await exists(holderPda(mint, creator.publicKey)), "the creator is not enrolled either (it may enroll like any holder)");
    });

    it("(F11) after the claim: a second claim, an arm and a challenge are all AlreadyClaimed; a stranger's claim is still NotCreator", async () => {
      await expectFail(claimGrant(mint, creator), "AlreadyClaimed");
      await expectFail(armGrant(mint, h2), "AlreadyClaimed");
      await expectFail(challengeGrant(mint, h2), "AlreadyClaimed");
      await expectFail(claimGrant(mint, stranger), "NotCreator");
      assert.equal(await bal(ata(mint, creator.publicKey)), GRANT, "nothing moved");
    });

    it("(F12) the creator sells a third of the grant into the curve: real_token_reserves rises by EXACTLY the tokens the vault received; the exit leg splits 10/20/20 with the dev cut into the creator's own fee vault (review 2026-11-01: not back to the wallet)", async () => {
      const tokens = GRANT / 3n;
      const creatorAta = ata(mint, creator.publicKey);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const curve0 = await bal(lpVaultTokenPda(mint));
      const held0 = await bal(creatorAta);
      const teamVault = feeVaultPda(team.publicKey, LAUNCHPAD_ID);
      const creatorVault = feeVaultPda(creator.publicKey, LAUNCHPAD_ID);
      const rentFloor = BigInt(await connection.getMinimumBalanceForRentExemption(0));
      const topUp = (before: bigint, amount: bigint) => (rentFloor > before + amount ? rentFloor - before - amount : 0n);
      const team0 = await lamports(teamVault);
      const creatorVault0 = await lamports(creatorVault);
      const vault0 = await lamports(goldVaultPda(mint));
      const seller0 = await lamports(creator.publicKey);

      const { fee: txFee, logs } = await curveSell(creator, mint, tokens);

      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const received = (await bal(lpVaultTokenPda(mint))) - curve0;
      assert.equal(received, tokens, "a plain hooked mint: the vault received every token sent");
      assert.equal(big(m1.realTokenReserves) - big(m0.realTokenReserves), received, "real_token_reserves rose by exactly what arrived");
      assert.equal(big(m1.virtualToken) - big(m0.virtualToken), received);
      assert.equal(held0 - (await bal(creatorAta)), tokens);
      const gross = big(m0.realSolReserves) - big(m1.realSolReserves);
      const fee = feeOf(gross);
      const cuts = cutsOf(legsOf(fee).creator, TEN_TWENTY_TWENTY);
      const teamTop = topUp(team0, cuts.team);
      const creatorTop = topUp(creatorVault0, cuts.dev);
      assert.equal((await lamports(teamVault)) - team0, cuts.team + teamTop, "team: 10/50 of the exit leg, into the team's fee vault");
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, cuts.holders, "holders: 20/50, into the Gold vault");
      // The seller IS Market.creator, but the dev cut goes to the creator's
      // FEE VAULT (claim_fee_vault drains it), not back to the wallet; any
      // one-time vault rent top-up comes out of the seller's proceeds.
      assert.equal((await lamports(creatorVault)) - creatorVault0, cuts.dev + creatorTop, "dev: 20/50 of the exit leg, into the creator's fee vault");
      assert.equal((await lamports(creator.publicKey)) - seller0 + txFee, gross - fee - teamTop - creatorTop, "proceeds net of the whole 1.30% and of any vault rent top-ups; the dev's 20/50 is in the vault, not the wallet");
      const sp = splitPaidOf(logs);
      assert.isFalse(sp.isBuy);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [cuts.team, cuts.dev, cuts.holders, 0n]);
      assert.isTrue(big(m1.realTokenReserves) <= BigInt(CURVE_TOKENS), "fixture: more was bought than the creator sold, so the curve is not above its opening reserve");
    });
  });

  /* ── fee sharing on a Zero Capital launch ─────────────────────────────────
   * LAST IN THE FILE ON PURPOSE: a handover is irreversible and changes where
   * this market's creator leg goes, so every spec above — which measures the
   * 10/20/20 split — has to have run first.
   *
   * WHAT IS PROVEN. `hand_over_creator_fees` leaves a NativeQuoteLock at
   * ["quote_vault", mint] so `init_quote_config` can never pair the market.
   * A Zero Capital launch already HAS that account, from its create. An
   * Anchor `init` there would fail "already in use" and no Zero Capital
   * market could ever share its fees; the handover therefore accepts the
   * existing lock as it stands — not rewritten, not re-funded, not charged
   * for a second time. */
  describe("handed to fee sharing: the native-SOL quote lock this launch was born with is ACCEPTED, not re-created", () => {
    it("create_fee_sharing_config lands on a Zero Capital market; the lock's bytes and lamports do not move and the creator pays nothing for it; init_quote_config is still refused in the system program", async () => {
      const lockAddr = quoteVaultPda(mint);
      const lock0 = await connection.getAccountInfo(lockAddr, "confirmed");
      assert.ok(lock0 && lock0.owner.equals(LAUNCHPAD_ID) && lock0.data.length === NATIVE_QUOTE_LOCK_LEN, "fixture: the create's lock is there");
      const config = sharingConfigPda(mint);
      const state0 = await lpAccount.bigRedState.fetch(bigRedStatePda(mint));
      assert.isFalse(state0.enabled, "fixture: Big Red is off, so the handover is admitted");
      const rentOf = async (bytes: number) => BigInt(await connection.getMinimumBalanceForRentExemption(bytes));
      const due = async (addr: PublicKey, want: bigint) => {
        const have = await lamports(addr);
        return have < want ? want - have : 0n;
      };
      const handoffRent = await rentOf(CREATOR_HANDOFF_LEN);
      const configRent = await rentOf(SHARING_CONFIG_SPACE);
      const floor = await rentOf(0);
      const vaultTopUps = (await due(feeVaultPda(config, LAUNCHPAD_ID), floor)) + (await due(feeVaultPda(config, DEX_ID), floor));
      const creator0 = await lamports(creator.publicKey);

      const ix: TransactionInstruction = await feeSharing.methods
        .createFeeSharingConfig()
        .accountsPartial({
          creator: creator.publicKey,
          mint,
          sharingConfig: config,
          market: marketPda(mint),
          launchSplit: splitPda(mint),
          bigRedState: bigRedStatePda(mint),
          quoteConfig: quoteConfigPda(mint),
          creatorHandoff: creatorHandoffPda(mint),
          launchpadFeeVault: feeVaultPda(config, LAUNCHPAD_ID),
          dexFeeVault: feeVaultPda(config, DEX_ID),
          dexPool: dexPoolPda(mint),
          launchpadProgram: LAUNCHPAD_ID,
          dexProgram: DEX_ID,
          systemProgram: SystemProgram.programId,
          quoteLock: lockAddr,
        })
        .instruction();
      const { fee } = await send([ix], [creator]);

      const state1 = await lpAccount.bigRedState.fetch(bigRedStatePda(mint));
      assert.equal(state1.buybackBps, HANDED_OVER_SENTINEL, "handed over");
      assert.isFalse(state1.enabled);
      const h = await lpAccount.creatorHandoff.fetch(creatorHandoffPda(mint));
      assert.equal(h.recipient.toBase58(), config.toBase58(), "the record names the config");
      const lock1 = await connection.getAccountInfo(lockAddr, "confirmed");
      assert.ok(lock1!.owner.equals(LAUNCHPAD_ID), "still the launchpad's");
      assert.isTrue(lock1!.data.equals(lock0!.data), "the lock's bytes did not move");
      assert.equal(lock1!.lamports, lock0!.lamports, "nor its lamports");
      assert.equal(
        creator0 - (await lamports(creator.publicKey)),
        fee + configRent + handoffRent + vaultTopUps,
        "the creator paid the config's rent, the record's, the vault floors and the fee — and NOTHING for a lock that already existed"
      );
      await expectFail(initQuoteConfigOn(mint, creator), "already in use", "a handed-over Zero Capital market is as un-pairable as it was at birth");
      assert.isFalse(await exists(quoteConfigPda(mint)));
    });
  });
});
