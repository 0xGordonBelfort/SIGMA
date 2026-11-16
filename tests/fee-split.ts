/**
 * The fee split — docs/fee-split-pivot-2026-10-11.md §6, the Solana half.
 *
 * Every new launch is `create_launch_split`: a Gold-hooked Token-2022 mint and
 * a `["split", mint]` row (79 B, no setter) that divides the CREATOR leg — 50
 * bps of the 130-bps trade fee on the curve, the gross 50 (40 + 10) of the
 * standard tier on the AMM — three ways at creation: team wallet, dev wallet,
 * holders. Each share is a RATIO of the leg (`cut = leg × share / 50`), team
 * and holders floor, the dev takes the remainder. Sigma's 60 and the LP's 20
 * are a plain market's to the lamport.
 *
 * Pinned here on the one trade size that divides exactly (10 SOL: fee
 * 130,000,000 → creator 50,000,000 · Sigma 60,000,000 · LP 20,000,000; a
 * 10/20/20 split → team 10,000,000 · holders 20,000,000 · dev 20,000,000):
 *   · the money path on the curve, buy and sell, with TradeEvent + SplitPaid;
 *   · the refusals at creation (sum, wallet, hour, mint shape, presale);
 *   · O2 — a team share makes the team wallet's account REQUIRED on the wire;
 *   · zero sliders (0/50/0, 0/0/50, 50/0/0);
 *   · O4 — the Golden Hour waives the HOLDERS share only, curve and AMM;
 *   · O3 — Big Red redirects the DEV share only, refuses when dev_bps == 0;
 *   · O6 — pair markets carry no holders share, the team is paid in the pair asset;
 *   · the LEGACY path (`create_launch` + `set_launch_referral`) is byte-for-byte
 *     the pre-pivot behaviour: fixed 10 to the partner, 40 to the creator;
 *   · the AMM after graduation divides the same gross leg the same way.
 *
 * ── THE REMAINING-ACCOUNTS CONTRACT (the client's, pinned here) ──
 * Curve `buy` / `sell` on a split market, in any order:
 *   · the composite hook's accounts for the launch-token transfer — sigma_gold,
 *     its ["extra-account-metas", mint], ["gold", mint] (w), ["gold_vault", mint]
 *     (w), ["holder", mint, source owner] (w), ["holder", mint, destination
 *     owner] (w), ["ph", mint, source owner] (w) — FIVE extras, resolved by
 *     spl-token from the on-chain list `initialize` wrote (asserted below);
 *     the Gold config and vault among them ARE the holders' route;
 *   · ["split", mint] (read-only) — REQUIRED: every Gold-hooked mint is a
 *     split launch (`create_launch_gold` is retired), so a hooked mint whose
 *     split is not on the wire is REFUSED (`SplitMissing`, 6092); the ONLY
 *     legacy path is a plain `create_launch` mint;
 *   · the team's FEE VAULT — ["fee_vault", team] under the launchpad id,
 *     WRITABLE — whenever team_bps > 0 — keyed on the SHARE, so even a trade
 *     whose team cut floors to 0 must show it — absent or read-only the trade
 *     is REFUSED (`FeeVaultMissing`, 6103). The team WALLET is never credited
 *     (security review 2026-11-01, H-1): the cut waits in the vault for
 *     `claim_fee_vault`;
 *   · the dev's fee vault — ["fee_vault", Market.creator] — whenever a dev
 *     cut is owed and Big Red is off (same refusal); the creator's wallet is
 *     never credited either. The FIRST credit of a fresh vault is topped up
 *     to the rent-exempt floor (M-1): a buyer pays it on top of sol_in, a
 *     seller out of their proceeds (`vault_rent_top_up`), and after that the
 *     vault keeps its floor across every claim.
 * `buy_v2` / `sell_v2`: the same split and hook accounts, with a quote-mint
 * token account OWNED BY the team wallet as the team's destination (a pair
 * market pays in the pair asset, no vault; `TeamWalletMissing` 6065 stays the
 * refusal there). `configure_big_red` and `init_quote_config`: the mint AND
 * ["split", mint] (both — with the mint alone the probe sees a Gold mint and
 * the legacy refusal fires); `init_quote_config` also refuses a quote mint
 * with a live mint or freeze authority (`QuoteMintHasAuthority`). DEX `swap`:
 * the hook's accounts + ["split", mint] + the team's fee vault under the DEX
 * id (writable, in the remaining accounts or in the NAMED `referrer` slot)
 * + the creator's DEX fee vault — `FeeVaultMissing` is 6030 there and the
 * split's omission is `SplitMissing` 6028.
 * Rounding (review L-1/L-2): the curve's fee is CEILED and its payout
 * floored, `min_tokens_out` must be ≥ 1 (`MinTokensOutZero`), and a dust sell
 * worth 0 lamports is refused (`SellWorthNothing`).
 *
 * Run alone:  LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/fee-split.ts
 * Uses the gold.ts shape: IDLs from target/idl, never anchor.workspace; the
 * Config singletons claimed only if nobody has, with the shared authority.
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
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
  mintTo,
  setAuthority,
  AuthorityType,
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
const paperhandsIdl = loadIdl("sigma_paperhands");
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const dex = new anchor.Program(dexIdl as anchor.Idl, provider);
const gold = new anchor.Program(goldIdl as anchor.Idl, provider);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);
const GOLD_ID = new PublicKey(goldIdl.address);
const PAPERHANDS_ID = new PublicKey(paperhandsIdl.address);
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;
const goldAccount = gold.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const REFERRAL_FEE_BPS = 10; // mirrors sigma-launchpad::REFERRAL_FEE_BPS
const LP_FEE_BPS = 20; // mirrors sigma-launchpad::LP_FEE_BPS
const TREASURY_FEE_BPS = 60; // mirrors sigma-launchpad::TREASURY_FEE_BPS
const BPS = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
const NO_GOLD_HOUR = 255; // mirrors sigma-launchpad::NO_GOLD_HOUR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const QUOTE_DECIMALS = 9; // mirrors sigma-launchpad::QUOTE_DECIMALS_SUPPORTED
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const STD_CREATOR_FEE_BPS = 40; // mirrors sigma-dex::STD_CREATOR_FEE_BPS
const STD_REFERRAL_FEE_BPS = 10; // mirrors sigma-dex::STD_REFERRAL_FEE_BPS
const STD_HOUSE_FEE_BPS = 60; // mirrors sigma-dex::STD_HOUSE_FEE_BPS
const STD_LP_FEE_BPS = 20; // mirrors sigma-dex::STD_LP_FEE_BPS
const SPLIT_LEG_BPS = 50; // mirrors sigma-dex::SPLIT_LEG_BPS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
const MAX_HOUR_UTC = 23; // mirrors sigma-gold::MAX_HOUR_UTC

/* ── fixture numbers ── */
const SOL_IN = 10_000_000_000n; // local — 10 SOL: a 130,000,000-lamport fee that divides by every leg and every slider
const QUOTE_IN = 100_000_000n; // local — 0.1 units at 9dp: fee 1,300,000 → leg 500,000 → team 100,000 (10/50) · dev 400,000 (40/50)
const CU_LIMIT = 800_000; // local — launchpad → Token-2022 → the composite gold hook is past the 200k default
const GRADUATION_BUY_LAMPORTS = 10_000_000_000n; // local — 10 SOL per step toward the graduation threshold
const GRADUATION_STEPS = 9; // local — 9 × ~9.87 SOL net clears the 85 SOL threshold with room
const AMM_SWAP_LAMPORTS = 1_000_000_000n; // local — 1 SOL: fee 13,000,000 → gross creator 5,000,000 · house 6,000,000 · lp 2,000,000
const HOUR_BOUNDARY_MARGIN_SECONDS = 75; // local — if the clock is this close to the top of the hour, wait for the next one before an "inside the hour" spec

/* ── PDA helpers (mirror the programs' seeds and src/lib/solana/programs.ts) ── */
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
/** ["creator_handoff", mint] — `migrate`'s 20th account; holds a record only once the creator leg is handed to fee sharing. */
const creatorHandoffPda = (mint: PublicKey) => lp([seed("creator_handoff"), mint.toBuffer()]);
const bigRedQuoteVaultPda = (mint: PublicKey) => lp([seed("bigred_vault"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => lp([seed("quote"), mint.toBuffer()]);
const quoteVaultPda = (mint: PublicKey) => lp([seed("quote_vault"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) => lp([seed("contribution"), market.toBuffer(), user.toBuffer()]);
const referralPda = (mint: PublicKey) => lp([seed("referral"), mint.toBuffer()]);
/** ["split", mint] — the launch's locked three-way division of the creator leg. */
const splitPda = (mint: PublicKey) => lp([seed("split"), mint.toBuffer()]);
// sigma-gold (the composite hook)
const goldConfigPda = (mint: PublicKey) => pdaOf([seed("gold"), mint.toBuffer()], GOLD_ID);
const goldVaultPda = (mint: PublicKey) => pdaOf([seed("gold_vault"), mint.toBuffer()], GOLD_ID);
const goldExtraMetasPda = (mint: PublicKey) => pdaOf([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID);
// sigma-dex
const dexPda = (seeds: (Buffer | Uint8Array)[]) => pdaOf(seeds, DEX_ID);
const dexConfig = dexPda([seed("config")]);
const poolPda = (mint: PublicKey) => dexPda([seed("pool"), mint.toBuffer()]);
const lpMintPda = (mint: PublicKey) => dexPda([seed("lp_mint"), mint.toBuffer()]);
const poolQuotePda = (mint: PublicKey) => dexPda([seed("pool_quote"), mint.toBuffer()]);

/* ── actors ── */
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // Config.authority when this file claims a singleton — shared, see tests/lib
let platformTreasury = Keypair.generate().publicKey; // reconciled against the config in before()
let dexTreasury = Keypair.generate().publicKey; // likewise, against the DEX config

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
/** An hour the clock cannot reach during this suite. */
const farHour = (now: number) => (hourOf(now) + 12) % 24;
/** Wait until the clock is comfortably inside an hour, then return that hour. */
async function settledHour(): Promise<number> {
  for (;;) {
    const now = await chainNow();
    if (now % SECONDS_PER_HOUR < SECONDS_PER_HOUR - HOUR_BOUNDARY_MARGIN_SECONDS) return hourOf(now);
    await new Promise((r) => setTimeout(r, 2_000));
  }
}
const big = (v: BN | number | bigint) => BigInt(v.toString());
const lamportsOf = async (addr: PublicKey) => BigInt(await connection.getBalance(addr, "confirmed"));
/** The rent-exempt floor of a 0-byte account — what a fresh fee vault's FIRST
 *  credit is topped up to (review 2026-11-01, M-1). */
const rentFloor = async () => BigInt(await connection.getMinimumBalanceForRentExemption(0));
/** `vault_rent_top_up`: what a credit of `amount` into a vault holding `before`
 *  must add so it ends rent-exempt — non-zero only on a fresh vault's first
 *  small credits; `claim_fee_vault` always leaves the floor. */
const topUpOf = (floor: bigint, before: bigint, amount: bigint) => (amount > 0n && floor > before + amount ? floor - before - amount : 0n);
/** A recipient's ["fee_vault", recipient] — the launchpad's by default, the DEX's for a swap. */
const vaultOf = (recipient: PublicKey, programId: PublicKey = LAUNCHPAD_ID) => feeVaultPda(recipient, programId);
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
/** Claim a program singleton only if nobody has — and "nobody" is judged at
 *  PROCESSED, not at this file's `confirmed`. In a FULL run tests/big-red.ts's
 *  ROOT hook runs first (alphabetical) and creates both configs on an env
 *  provider that confirms at `processed`; this file's ROOT hook follows an
 *  instant later, and a `confirmed` probe saw the DEX config absent, sent a
 *  second `initialize_config`, and died in preflight on "already in use"
 *  (rendered as "Unknown action 'undefined'" by the Anchor/web3.js
 *  SendTransactionError mismatch — measured 2026-10-16, 0 passing in 3 s).
 *  Probe at processed; if the init still loses the race, re-probe rather than
 *  fail; then WAIT for the account to confirm, because every read below is at
 *  `confirmed` and would otherwise race the same way. */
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

/** One transaction, signers[0] paying the fee. Returns the fee the validator
 *  charged and the log lines, so balance assertions are exact and events are
 *  decoded from what the program REPORTED, not only what it moved. */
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
function events(logs: string[]): { name: string; data: any }[] {
  const parser = new anchor.EventParser(launchpad.programId, launchpad.coder);
  return [...parser.parseLogs(logs)].map((e) => ({ name: e.name, data: e.data }));
}
/** Anchor's EventParser has reported names in both spellings across versions. */
const named = (evs: { name: string; data: any }[], snake: string, camel: string) =>
  evs.filter((e) => e.name === snake || e.name === camel);
/** The one SplitPaid the launchpad emitted, with its four figures as bigints. */
function splitPaidOf(logs: string[]) {
  const sp = named(events(logs), "SplitPaid", "splitPaid");
  assert.lengthOf(sp, 1, "exactly one SplitPaid");
  const d = sp[0].data;
  return { trader: d.trader as PublicKey, isBuy: d.isBuy as boolean, team: big(d.team), dev: big(d.dev), holders: big(d.holders), waived: big(d.waived) };
}
function tradeEventOf(logs: string[]) {
  const te = named(events(logs), "TradeEvent", "tradeEvent");
  assert.lengthOf(te, 1, "exactly one TradeEvent");
  return { solAmount: big(te[0].data.solAmount), isBuy: te[0].data.isBuy as boolean };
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
/** curve::fee_cut — CEILED since the 2026-11-01 review (L-2): no non-zero trade
 *  is fee-free. On the 10 SOL fixture it divides exactly; on a sell, whose gross
 *  is read off the market's reserve counter, this rounding decides the lamport. */
const feeOf = (amount: bigint) => (amount * BigInt(TRADE_FEE_BPS) + BigInt(BPS) - 1n) / BigInt(BPS);
function legsOf(fee: bigint) {
  const leg = (bps: number) => (fee * BigInt(bps)) / BigInt(TRADE_FEE_BPS);
  const creator = leg(CREATOR_FEE_BPS);
  const referral = leg(REFERRAL_FEE_BPS);
  const lp = leg(LP_FEE_BPS);
  return { creator, referral, lp, treasury: fee - creator - lp };
}
type Split = { team: number; dev: number; holders: number };
/** `split_cuts`: team and holders floor as a ratio of the leg, the dev takes the remainder. */
function cutsOf(creatorSlice: bigint, s: Split) {
  const team = (creatorSlice * BigInt(s.team)) / BigInt(LEG_BPS);
  const holders = (creatorSlice * BigInt(s.holders)) / BigInt(LEG_BPS);
  return { team, holders, dev: creatorSlice - team - holders };
}
const TEN_TWENTY_TWENTY: Split = { team: 10, dev: 20, holders: 20 };

/* ── the launch mint: Token-2022 with the composite gold hook, initialised client-side in the launch transaction ── */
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

type CreateArgs = Split & {
  teamWallet?: PublicKey;
  hourUtc: number;
  mode?: any;
  marketingBps?: number;
  windowSeconds?: number;
};
/** `create_launch_split` — the ONE create for every new launch. The two
 *  marketing accounts are OPTIONAL: `null` (Anchor's None = the program id)
 *  when marketing_bps is 0; tests/marketing-bolt-on.ts drives the other arm. */
function createLaunchSplitIx(mint: PublicKey, launcher: PublicKey, a: CreateArgs, o: { tokenProgram?: PublicKey } = {}) {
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
      config: lpConfig,
      market: marketPda(mint),
      mint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      goldConfig: goldConfigPda(mint),
      goldVault: goldVaultPda(mint),
      extraAccountMetaList: goldExtraMetasPda(mint),
      launchSplit: splitPda(mint),
      marketingAllocation: null,
      marketingVault: null,
      goldProgram: GOLD_ID,
      tokenProgram: o.tokenProgram ?? TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}
/** The whole launch transaction: mint account, hook, mint init, then the create. */
async function createLaunchSplit(creator: Keypair, a: CreateArgs, o: { hook?: PublicKey | null } = {}) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(creator.publicKey, mint, marketPda(mint), o);
  ixs.push(await createLaunchSplitIx(mint, creator.publicKey, a));
  const { logs } = await send(ixs, [creator, mintKp]);
  return { mint, logs };
}
/** The LEGACY control: `create_launch` on a plain SPL mint, byte-for-byte
 *  what every client sent before the pivot. Deployed markets trade on it. */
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
async function setLaunchReferral(creator: Keypair, mint: PublicKey, partner: PublicKey) {
  return launchpad.methods
    .setLaunchReferral(partner)
    .accountsPartial({
      market: marketPda(mint),
      launchReferral: referralPda(mint),
      creator: creator.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([creator])
    .rpc(TX);
}
async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}
const setGoldHour = (mint: PublicKey, signer: Keypair, hourUtc: number) =>
  gold.methods
    .setGoldHour(hourUtc)
    .accountsStrict({ config: goldConfigPda(mint), creator: signer.publicKey, creatorHandoff: creatorHandoffPda(mint) })
    .signers([signer])
    .rpc(TX);
const fetchSplit = (mint: PublicKey) => lpAccount.launchSplit.fetch(splitPda(mint), "confirmed");

/* ── the remaining accounts a trade appends ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
/** ["split", mint], read-only — the whole flag. Omitted, the trade is LEGACY. */
const splitKey = (mint: PublicKey): Meta => ({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
/** The team's ["fee_vault", team] PDA (review 2026-11-01) — writable, or the
 *  trade is refused (FeeVaultMissing). Under the launchpad id for curve
 *  trades, the DEX id for a swap; the wallet itself is no longer credited. */
const teamKey = (teamWallet: PublicKey, writable = true, programId: PublicKey = LAUNCHPAD_ID): Meta =>
  ({ pubkey: feeVaultPda(teamWallet, programId), isSigner: false, isWritable: writable });
const mintKey = (mint: PublicKey): Meta => ({ pubkey: mint, isSigner: false, isWritable: false });
const referralRemaining = (mint: PublicKey, dest: PublicKey): Meta[] => [
  { pubkey: referralPda(mint), isSigner: false, isWritable: false },
  // The partner's ["fee_vault", partner] PDA on a SOL market (review 2026-11-01).
  { pubkey: feeVaultPda(dest, LAUNCHPAD_ID), isSigner: false, isWritable: true },
];

/** Append the composite hook's accounts through spl-token's STANDARD resolver
 *  — an independent check on the validation list `initialize` wrote: FIVE
 *  extras (gold config, gold vault, the two holder rows, the source owner's
 *  paper-hands row) plus the hook program and its validation account. */
async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 7, "five extras + the hook program + the validation account");
  return ix;
}

/* ── trades (SOL market) ── */
async function ensureAta(owner: Keypair, mint: PublicKey, programId = TOKEN_2022_PROGRAM_ID) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, TX, programId);
}
type TradeOpts = { remaining?: Meta[]; hook?: boolean; bigRedVault?: PublicKey | null; tokenProgram?: PublicKey };
async function buy(buyer: Keypair, mint: PublicKey, solIn: bigint, o: TradeOpts = {}) {
  const tokenProgram = o.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const hook = o.hook ?? tokenProgram.equals(TOKEN_2022_PROGRAM_ID);
  const market = marketPda(mint);
  const userToken = ataOf(mint, buyer.publicKey, tokenProgram);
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
      bigRedVault: o.bigRedVault === undefined ? bigRedVaultPda(mint) : o.bigRedVault,
      bigRedState: bigRedStatePda(mint),
      tokenProgram,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  if (hook) await withGoldHook(ix, mint, vaultTokenPda(mint), userToken, vaultAuthPda(mint));
  for (const k of o.remaining ?? []) ix.keys.push(k);
  pushFeeVaults(ix, LAUNCHPAD_ID, creator); // the dev / creator leg's vault (review 2026-11-01)
  return send([ix], [buyer]);
}
async function sell(seller: Keypair, mint: PublicKey, tokensIn: bigint, o: TradeOpts = {}) {
  const tokenProgram = o.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const hook = o.hook ?? tokenProgram.equals(TOKEN_2022_PROGRAM_ID);
  const market = marketPda(mint);
  const userToken = ataOf(mint, seller.publicKey, tokenProgram);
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
      bigRedVault: o.bigRedVault === undefined ? bigRedVaultPda(mint) : o.bigRedVault,
      bigRedState: bigRedStatePda(mint),
      tokenProgram,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  if (hook) await withGoldHook(ix, mint, userToken, vaultTokenPda(mint), seller.publicKey);
  for (const k of o.remaining ?? []) ix.keys.push(k);
  pushFeeVaults(ix, LAUNCHPAD_ID, creator); // the dev / creator leg's vault (review 2026-11-01)
  return send([ix], [seller]);
}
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

/** A fully-presented 10/20/20 SOL market, its actors funded, its buyer's ATA
 *  created in its own transaction, past the snipe window. */
async function splitMarket(a: Partial<CreateArgs> & { hourUtc?: number } = {}) {
  const creator = Keypair.generate();
  const team = Keypair.generate();
  const buyer = Keypair.generate();
  await Promise.all([fund(creator.publicKey, 5), fund(team.publicKey, 1), fund(buyer.publicKey, 80)]);
  const args: CreateArgs = {
    ...TEN_TWENTY_TWENTY,
    teamWallet: team.publicKey,
    hourUtc: a.hourUtc ?? farHour(await chainNow()),
    ...a,
  };
  if (args.team === 0) delete args.teamWallet;
  const { mint, logs } = await createLaunchSplit(creator, args);
  await ensureAta(buyer, mint);
  await waitPastSnipeWindow(mint);
  return { creator, team, buyer, mint, logs, args };
}
/** What a trade on a team-bearing split market appends after the hook's accounts. */
const fullRemaining = (mint: PublicKey, team: PublicKey, programId: PublicKey = LAUNCHPAD_ID): Meta[] =>
  [splitKey(mint), teamKey(team, true, programId)];

/* ── one-time program config ── */
before(async () => {
  await Promise.all([fund(wallet.publicKey, 100), fund(authority.publicKey, 5)]);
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
  // Whoever claimed the DEX config, its `default_fee_bps` prices only pools
  // `init_pool` opens cold; a graduated pool takes the tier's `split.total`
  // from `seed_pool`, so every pool this file trades on prices at the
  // standard tier's 130 whatever the singleton says.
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
});

/* ═══════════════════════════════════════════════════════════════════════════ */

describe("fee-split — create_launch_split and the 10/20/20 money path on the curve (SOL market)", () => {
  let f: Awaited<ReturnType<typeof splitMarket>>;
  before(async () => {
    f = await splitMarket();
  });

  it("create_launch_split writes ['split', mint] (79 B, no setter in the IDL), opens Gold at hour h on a hooked mint, mints the supply to the curve, emits MarketCreated + LaunchSplitSet", async () => {
    const { mint, creator, team, logs, args } = f;
    const s = await fetchSplit(mint);
    assert.equal(s.mint.toBase58(), mint.toBase58());
    assert.equal(s.teamWallet.toBase58(), team.publicKey.toBase58());
    assert.deepEqual([s.teamBps, s.devBps, s.holdersBps], [10, 20, 20]);
    const [, bump] = PublicKey.findProgramAddressSync([seed("split"), mint.toBuffer()], LAUNCHPAD_ID);
    assert.equal(s.bump, bump, "stores the bump the trade path re-derives from");
    const info = await connection.getAccountInfo(splitPda(mint), "confirmed");
    assert.equal(info!.data.length, 79, "LaunchSplit is 79 bytes: 8 + 32 + 32 + 2 + 2 + 2 + 1");
    assert.ok(info!.owner.equals(LAUNCHPAD_ID));
    // Immutable: the only instructions that know the word are the creates.
    const splitIxs = (launchpadIdl.instructions as { name: string }[]).map((i) => i.name).filter((n) => n.includes("split"));
    // Three CREATE doors and nothing else: create_launch_split_v2 is
    // create_launch_split plus the founder-curated marketing mode (pre-launch
    // marketing build, 2026-10-17); create_launch_split_v3 is the same create
    // on a mint the program initialises itself, for the hook-kept atomic
    // create-and-buy. Each was APPENDED so the deployed wire never moves, and
    // none can touch an existing ['split', mint] — init only — so the lock
    // still holds: no setter, no admin path.
    assert.deepEqual(
      splitIxs,
      ["create_launch_split", "create_launch_split_v2", "create_launch_split_v3"],
      "no setter, no admin path — the lock is the product"
    );
    const g = await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed");
    assert.equal(g.hourUtc, args.hourUtc, "the hour lives in the Gold config the CPI opened");
    assert.equal(g.creator.toBase58(), creator.publicKey.toBase58(), "the launch creator owns the hour");
    const metas = await connection.getAccountInfo(goldExtraMetasPda(mint), "confirmed");
    assert.ok(metas && metas.owner.equals(GOLD_ID), "the composite hook's validation account exists");
    assert.equal(await tokenBal(vaultTokenPda(mint)), BigInt(TOTAL_SUPPLY), "the curve holds exactly the supply");
    const m = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
    assert.isNull(m.mintAuthority, "fixed supply forever");
    assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed")).enabled, "Big Red is off");
    const evs = events(logs);
    assert.lengthOf(named(evs, "MarketCreated", "marketCreated"), 1);
    const set = named(evs, "LaunchSplitSet", "launchSplitSet");
    assert.lengthOf(set, 1, "the split, as its own event");
    assert.equal(set[0].data.mint.toBase58(), mint.toBase58());
    assert.equal(set[0].data.teamWallet.toBase58(), team.publicKey.toBase58());
    assert.deepEqual([set[0].data.teamBps, set[0].data.devBps, set[0].data.holdersBps, set[0].data.hourUtc], [10, 20, 20, args.hourUtc]);
    assert.lengthOf(named(evs, "MarketingAllocated", "marketingAllocated"), 0, "no marketing on this launch");
  });

  it("a BUY of 10 SOL: team 10,000,000 into the team's fee vault · holders 20,000,000 to the gold vault · dev 20,000,000 into the creator's fee vault (each vault plus its one-time rent top-up, paid by the buyer — review 2026-11-01) · neither wallet moves · Sigma 60,000,000 and LP 20,000,000 held · TradeEvent and SplitPaid agree", async () => {
    const { mint, creator, team, buyer } = f;
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const creatorVault = vaultOf(creator.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    const contribution0 = await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey));
    const r0 = await reserves(mint);

    const { fee: txFee, logs } = await buy(buyer, mint, SOL_IN, { remaining: fullRemaining(mint, team.publicKey) });

    const fee = feeOf(SOL_IN);
    const legs = legsOf(fee);
    const cuts = cutsOf(legs.creator, TEN_TWENTY_TWENTY);
    // ⚠️ LITERAL LAMPORTS on the one trade size that divides exactly.
    assert.equal(fee.toString(), "130000000");
    assert.equal(legs.creator.toString(), "50000000");
    assert.deepEqual([cuts.team, cuts.holders, cuts.dev].map(String), ["10000000", "20000000", "20000000"]);
    // A fresh vault's first credit is topped up to the rent floor out of the
    // buyer's pocket (vault_rent_top_up); a cut already past the floor needs none.
    const teamTop = topUpOf(floor, team0, cuts.team);
    const creatorTop = topUpOf(floor, creator0, cuts.dev);
    assert.equal((await lamportsOf(teamVault)) - team0, 10_000_000n + teamTop, "the team's 0.10%, into its ['fee_vault', team] (plus the first credit's rent floor)");
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - vault0).toString(), "20000000", "the holders' 0.20%, into the Gold vault");
    assert.equal((await lamportsOf(creatorVault)) - creator0, 20_000_000n + creatorTop, "the dev's 0.20%, into Market.creator's ['fee_vault', creator] (plus the first credit's rent floor)");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "the team WALLET is not credited: the cut waits in the vault for claim_fee_vault (review H-1)");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "nor is the creator's");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60%, untouched by the split");
    assert.equal(legs.treasury, (fee * BigInt(TREASURY_FEE_BPS)) / BigInt(TRADE_FEE_BPS), "and it is the constant, not a remainder that happens to match");
    assert.equal((r1.lp - r0.lp).toString(), "20000000", "the liquidity leg's 0.20%, untouched");
    assert.equal((r1.realSol - r0.realSol).toString(), (SOL_IN - fee).toString(), "the curve received sol_in minus the whole 1.30%");
    const contributionRent = (await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey))) - contribution0;
    assert.isTrue(contributionRent > 0n, "the first buy created the Contribution row");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN + txFee + contributionRent + teamTop + creatorTop, "the buyer paid sol_in in full plus the vaults' one-time rent top-ups: nothing is waived outside the hour");
    assert.equal(tradeEventOf(logs).solAmount, SOL_IN, "TradeEvent.sol_amount is what the curve and the fee took — a rent top-up is neither");
    const sp = splitPaidOf(logs);
    assert.isTrue(sp.isBuy);
    assert.equal(sp.trader.toBase58(), buyer.publicKey.toBase58());
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["10000000", "20000000", "20000000", "0"], "SplitPaid carries the three cuts and nothing waived");
  });

  it("a SELL mirrors it from the market: team vault / gold vault / creator vault each receive their ratio of the exit leg (the fee CEILED — review L-2); the seller receives gross − fee, less any one-time vault rent top-up; the wallets do not move", async () => {
    const { mint, creator, team, buyer } = f;
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    assert.isTrue(held > 0n, "the trader must hold tokens to sell");
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const creatorVault = vaultOf(creator.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const seller0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);

    const { fee: txFee, logs } = await sell(buyer, mint, held / 2n, { remaining: fullRemaining(mint, team.publicKey) });

    const r1 = await reserves(mint);
    // The gross is the program's own counter — see tests/launch-referral.ts.
    const gross = r0.realSol - r1.realSol;
    assert.isTrue(gross > 0n, "the sell must have consumed reserves");
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    const cuts = cutsOf(legs.creator, TEN_TWENTY_TWENTY);
    // On a sell a vault's one-time rent top-up comes out of the SELLER's
    // proceeds (credit_vault_from_market); both vaults were funded by the buy
    // above, so these are 0 here — computed, not assumed.
    const teamTop = topUpOf(floor, team0, cuts.team);
    const creatorTop = topUpOf(floor, creator0, cuts.dev);
    assert.equal((await lamportsOf(teamVault)) - team0, cuts.team + teamTop, "team: 10/50 of the exit leg, from the market into its vault");
    assert.equal((await lamportsOf(goldVaultPda(mint))) - vault0, cuts.holders, "holders: 20/50 of the exit leg");
    assert.equal((await lamportsOf(creatorVault)) - creator0, cuts.dev + creatorTop, "dev: the remainder, into the creator's vault");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "the team wallet did not move");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "nor the creator's");
    assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + txFee, gross - fee - teamTop - creatorTop, "gross − the whole (ceiled) fee, to the lamport");
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString(), "Sigma's leg on the exit, untouched");
    assert.equal((r1.lp - r0.lp).toString(), legs.lp.toString(), "the LP leg on the exit, untouched");
    assert.equal(tradeEventOf(logs).solAmount, gross - fee - teamTop - creatorTop, "TradeEvent.sol_amount is what the seller received");
    const sp = splitPaidOf(logs);
    assert.isFalse(sp.isBuy);
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [cuts.team, cuts.dev, cuts.holders, 0n]);
  });

  it("O2: a team share makes the team's FEE VAULT required — absent → FeeVaultMissing (6103), read-only → FeeVaultMissing (review 2026-11-01: the wallet's own account is never asked for); nothing moved", async () => {
    const { mint, creator, team, buyer } = f;
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint)] }), "FeeVaultMissing", "the split without the team's vault");
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint)] }), "6103");
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint), teamKey(team.publicKey, false)] }), "FeeVaultMissing", "a read-only team fee vault");
    // The team WALLET on the wire, writable, is not the vault: the vault is
    // found BY KEY, so the pre-review account satisfies nothing.
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint), { pubkey: team.publicKey, isSigner: false, isWritable: true }] }), "FeeVaultMissing", "the wallet itself is not its vault");
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    await expectFail(sell(buyer, mint, held / 4n, { remaining: [splitKey(mint)] }), "FeeVaultMissing", "the sell refuses the same way");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creator0);
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0);
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0);
    assert.equal(await lamportsOf(buyer.publicKey), buyer0, "a refusal moves nothing (preflight caught it)");
  });

  it("another market's ['split'] is not this market's: the probe skips it (stored mint mismatch) and, the mint being Gold-hooked, the trade is REFUSED SplitMissing — a hooked mint IS a split launch", async () => {
    // ⚠️ `SplitConfigMismatch` (6071) is UNREACHABLE from a client. It fires on
    // a launchpad-owned LaunchSplit for THIS mint at a non-canonical address,
    // and the only writer (`create_launch_split`, `init` at the seeds) never
    // produces one; a stranger's genuine split names another mint and is
    // skipped as "not this" — which lands in the OMISSION rule below.
    const { mint, creator, team, buyer } = f;
    const other = await splitMarket();
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const vault0 = await lamportsOf(goldVaultPda(mint));
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: [splitKey(other.mint), teamKey(team.publicKey)] }), "SplitMissing", "a stranger's split is not this market's");
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0, "nothing reached the holders");
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0, "nor the team's vault");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creator0, "nor the creator's");
  });

  it("OMITTING ['split', mint] on a Gold-hooked mint is REFUSED SplitMissing (6092), buy and sell — the split cannot be routed around (O2); the only legacy path is a plain `create_launch` mint", async () => {
    const { mint, creator, team, buyer } = f;
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    await expectFail(buy(buyer, mint, SOL_IN), "SplitMissing", "hook accounts only"); // the Gold config and vault ARE on the wire: the hook needs them
    await expectFail(buy(buyer, mint, SOL_IN), "6092");
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    await expectFail(sell(buyer, mint, held / 4n, { remaining: [teamKey(team.publicKey)] }), "SplitMissing", "the team's vault without the split is not a split trade either");
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0, "a refusal moves nothing");
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creator0);
    assert.equal(await lamportsOf(buyer.publicKey), buyer0);
  });

  it("the team's vault is keyed on the SHARE, not the lamport figure: a sell too small to carry a team lamport still needs the team's fee vault (FeeVaultMissing); with it, the trade passes and SplitPaid.team is 0", async () => {
    // A sell whose gross is a few hundred lamports: fee (CEILED) 4..12,
    // creator slice 1..4, team = slice × 10 / 50 = 0 — up to a 923-lamport
    // gross, where the ceiled fee first reaches 13 and the slice 5. Sized off
    // the curve's own reserves so the gross lands in that band whatever the
    // market has traded. Well above SellWorthNothing's 0-lamport floor.
    const { mint, team, buyer } = f;
    const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
    const tokens = (600n * big(m.virtualToken)) / big(m.virtualSol); // ≈ a 600-lamport gross
    assert.isTrue(tokens > 0n && tokens < (await tokenBal(ataOf(mint, buyer.publicKey))));
    await expectFail(sell(buyer, mint, tokens, { remaining: [splitKey(mint)] }), "FeeVaultMissing", "team_bps > 0 — whatever this trade's cut floors to");
    const r0 = await reserves(mint);
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const teamWallet0 = await lamportsOf(team.publicKey);
    const { logs } = await sell(buyer, mint, tokens, { remaining: fullRemaining(mint, team.publicKey) });
    const gross = r0.realSol - (await reserves(mint)).realSol;
    const cuts = cutsOf(legsOf(feeOf(gross)).creator, TEN_TWENTY_TWENTY);
    assert.isTrue(gross >= 231n && gross < 924n, `fixture: a gross in the 231..923-lamport band, got ${gross}`);
    assert.equal(cuts.team, 0n, "fixture: the team cut floors to 0");
    assert.equal(await lamportsOf(vaultOf(team.publicKey)), team0, "the team's vault received nothing — and was required anyway");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0);
    assert.equal(splitPaidOf(logs).team, 0n);
  });
});

describe("fee-split — refusals at creation", () => {
  const creator = Keypair.generate();
  const team = Keypair.generate();
  let FAR_HOUR: number;
  before(async () => {
    await Promise.all([fund(creator.publicKey, 20), fund(team.publicKey, 1)]);
    FAR_HOUR = farHour(await chainNow());
  });
  async function refused(a: CreateArgs, needle: string, o: { hook?: PublicKey | null } = {}) {
    const mintKp = Keypair.generate();
    const ixs = await hookedMintIxs(creator.publicKey, mintKp.publicKey, marketPda(mintKp.publicKey), o);
    ixs.push(await createLaunchSplitIx(mintKp.publicKey, creator.publicKey, a));
    await expectFail(send(ixs, [creator, mintKp]), needle);
    assert.isFalse(await exists(marketPda(mintKp.publicKey)), "no market was opened");
  }

  it("the three sliders must sum to the 50-bps leg: 49 and 51 → SplitSumMismatch", async () => {
    await refused({ team: 10, dev: 19, holders: 20, teamWallet: team.publicKey, hourUtc: FAR_HOUR }, "SplitSumMismatch");
    await refused({ team: 10, dev: 21, holders: 20, teamWallet: team.publicKey, hourUtc: FAR_HOUR }, "SplitSumMismatch");
  });

  it("team_bps > 0 needs a real wallet that is not the creator (O7): the default key and the creator's own → SplitTeamWalletRequired", async () => {
    await refused({ team: 10, dev: 20, holders: 20, hourUtc: FAR_HOUR }, "SplitTeamWalletRequired");
    await refused({ team: 10, dev: 20, holders: 20, teamWallet: creator.publicKey, hourUtc: FAR_HOUR }, "SplitTeamWalletRequired");
  });

  it("the hour exists iff holders do (O4): holders > 0 with 255, or with 24; holders 0 with hour 9 → SplitHourInvalid", async () => {
    await refused({ team: 10, dev: 20, holders: 20, teamWallet: team.publicKey, hourUtc: NO_GOLD_HOUR }, "SplitHourInvalid");
    await refused({ team: 10, dev: 20, holders: 20, teamWallet: team.publicKey, hourUtc: MAX_HOUR_UTC + 1 }, "SplitHourInvalid");
    await refused({ team: 10, dev: 40, holders: 0, teamWallet: team.publicKey, hourUtc: 9 }, "SplitHourInvalid");
  });

  it("one mint shape (O1): a hook-less Token-2022 mint, a mint hooked by another program, and the legacy token program → SplitMintExtensions", async () => {
    await refused({ ...TEN_TWENTY_TWENTY, teamWallet: team.publicKey, hourUtc: FAR_HOUR }, "SplitMintExtensions", { hook: null });
    await refused({ ...TEN_TWENTY_TWENTY, teamWallet: team.publicKey, hourUtc: FAR_HOUR }, "SplitMintExtensions", { hook: PAPERHANDS_ID });
    const kp = Keypair.generate();
    const lamportsNeeded = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
    const ixs = [
      SystemProgram.createAccount({ fromPubkey: creator.publicKey, newAccountPubkey: kp.publicKey, space: MINT_SIZE, lamports: lamportsNeeded, programId: TOKEN_PROGRAM_ID }),
      createInitializeMintInstruction(kp.publicKey, DECIMALS, marketPda(kp.publicKey), null, TOKEN_PROGRAM_ID),
      await createLaunchSplitIx(kp.publicKey, creator.publicKey, { ...TEN_TWENTY_TWENTY, teamWallet: team.publicKey, hourUtc: FAR_HOUR }, { tokenProgram: TOKEN_PROGRAM_ID }),
    ];
    await expectFail(send(ixs, [creator, kp]), "SplitMintExtensions");
  });

  it("a fixed-raise presale charges no trade fee, so holders > 0 → SplitPresaleFixedUnsupported", async () => {
    await refused({ ...TEN_TWENTY_TWENTY, teamWallet: team.publicKey, hourUtc: FAR_HOUR, mode: { presaleFixed: {} } }, "SplitPresaleFixedUnsupported");
  });
});

describe("fee-split — zero sliders (O8): each destination may take nothing, or everything", () => {
  const buyer = Keypair.generate();
  before(async () => {
    await fund(buyer.publicKey, 60);
  });

  it("0/50/0 (dev only), hour 255: no team vault on the wire, the creator's fee vault takes the whole leg (plus its first-credit rent top-up), the gold vault is unused, SplitPaid says so", async () => {
    const creator = Keypair.generate();
    await fund(creator.publicKey, 5);
    const { mint } = await createLaunchSplit(creator, { team: 0, dev: 50, holders: 0, hourUtc: NO_GOLD_HOUR });
    assert.equal((await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed")).hourUtc, NO_GOLD_HOUR, "255 = no hour, stored as such");
    assert.isTrue((await fetchSplit(mint)).teamWallet.equals(PublicKey.default), "no team: the default key is stored");
    await ensureAta(buyer, mint);
    await waitPastSnipeWindow(mint);
    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const { logs } = await buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint)] });
    assert.equal((await lamportsOf(creatorVault)) - creator0, 50_000_000n + topUpOf(floor, creator0, 50_000_000n), "the dev takes all 50, into the creator's vault");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "the creator's wallet is not credited");
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0, "the mint is hooked, the route is unused");
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["0", "50000000", "0", "0"]);
  });

  it("0/0/50 (holders only): the whole leg to the vault, the creator nothing", async () => {
    const creator = Keypair.generate();
    await fund(creator.publicKey, 5);
    const { mint } = await createLaunchSplit(creator, { team: 0, dev: 0, holders: 50, hourUtc: farHour(await chainNow()) });
    await ensureAta(buyer, mint);
    await waitPastSnipeWindow(mint);
    const creator0 = await lamportsOf(creator.publicKey);
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const { logs } = await buy(buyer, mint, SOL_IN, { remaining: [splitKey(mint)] });
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - vault0).toString(), "50000000");
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0, "a 0 dev cut credits the creator's vault with nothing — and needs no top-up");
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders].map(String), ["0", "0", "50000000"]);
  });

  it("50/0/0 (team only), hour 255: all 50 to the team's fee vault (plus its first-credit rent top-up), the creator nothing, the team wallet untouched", async () => {
    const creator = Keypair.generate();
    const team = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(team.publicKey, 1)]);
    const { mint } = await createLaunchSplit(creator, { team: 50, dev: 0, holders: 0, teamWallet: team.publicKey, hourUtc: NO_GOLD_HOUR });
    await ensureAta(buyer, mint);
    await waitPastSnipeWindow(mint);
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const teamWallet0 = await lamportsOf(team.publicKey);
    const team0 = await lamportsOf(teamVault);
    const { logs } = await buy(buyer, mint, SOL_IN, { remaining: fullRemaining(mint, team.publicKey) });
    assert.equal((await lamportsOf(teamVault)) - team0, 50_000_000n + topUpOf(floor, team0, 50_000_000n), "all 50, into the team's vault");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "the team wallet is not credited");
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0);
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders].map(String), ["50000000", "0", "0"]);
  });
});

describe("fee-split — the Golden Hour waives the HOLDERS share only (O4): team and dev are paid in the hour", () => {
  let f: Awaited<ReturnType<typeof splitMarket>>;
  let FAR_HOUR: number;
  before(async () => {
    FAR_HOUR = farHour(await chainNow());
    // The market's hour is the one the clock is already in, with enough of it
    // left to launch, clear the snipe window and trade (see tests/gold.ts).
    f = await splitMarket({ hourUtc: await settledHour() });
    assert.equal(hourOf(await chainNow()), f.args.hourUtc, "the market's hour is the clock's hour");
  });

  it("a BUY inside the hour: the buyer is debited 10 SOL − 20,000,000 (plus the two vaults' one-time rent top-ups); team 10,000,000 and dev 20,000,000 are paid into their fee vaults; the gold vault is untouched; TradeEvent nets the waiver, SplitPaid reports it", async () => {
    const { mint, creator, team, buyer } = f;
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const creatorVault = vaultOf(creator.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    const contribution0 = await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey));
    const r0 = await reserves(mint);
    const { fee: txFee, logs } = await buy(buyer, mint, SOL_IN, { remaining: fullRemaining(mint, team.publicKey) });
    const contributionRent = (await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey))) - contribution0;
    const teamTop = topUpOf(floor, team0, 10_000_000n);
    const creatorTop = topUpOf(floor, creator0, 20_000_000n);
    assert.equal((await lamportsOf(teamVault)) - team0, 10_000_000n + teamTop, "the partner's cut is locked — paid in the hour too, into its vault");
    assert.equal((await lamportsOf(creatorVault)) - creator0, 20_000_000n + creatorTop, "and so is the dev's");
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0, "Gold waives what Gold receives: the vault saw nothing");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN - 20_000_000n + txFee + contributionRent + teamTop + creatorTop, "the buyer kept the holders' 0.20% — 1.10%, not 1.30% — and paid the vaults' rent floors");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's leg is charged in the hour too");
    assert.equal((r1.lp - r0.lp).toString(), "20000000");
    assert.equal(tradeEventOf(logs).solAmount, SOL_IN - 20_000_000n, "TradeEvent.sol_amount is what was ACTUALLY taken");
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["10000000", "20000000", "0", "20000000"]);
  });

  it("a SELL inside the hour returns the holders' cut to the seller with the proceeds (the fee CEILED); team and dev still paid, into their vaults; the gold vault untouched", async () => {
    const { mint, creator, team, buyer } = f;
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const creatorVault = vaultOf(creator.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const seller0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);
    const { fee: txFee, logs } = await sell(buyer, mint, held / 2n, { remaining: fullRemaining(mint, team.publicKey) });
    const gross = r0.realSol - (await reserves(mint)).realSol;
    const fee = feeOf(gross);
    const cuts = cutsOf(legsOf(fee).creator, TEN_TWENTY_TWENTY);
    assert.isTrue(cuts.holders > 0n, "fixture: a non-zero holders cut to waive");
    const teamTop = topUpOf(floor, team0, cuts.team);
    const creatorTop = topUpOf(floor, creator0, cuts.dev);
    assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + txFee, gross - fee + cuts.holders - teamTop - creatorTop, "gross − fee + the waived holders cut (− any vault rent top-up)");
    assert.equal((await lamportsOf(teamVault)) - team0, cuts.team + teamTop);
    assert.equal((await lamportsOf(creatorVault)) - creator0, cuts.dev + creatorTop);
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0);
    assert.equal(tradeEventOf(logs).solAmount, gross - fee + cuts.holders - teamTop - creatorTop, "TradeEvent.sol_amount is what the seller received, the waiver included");
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived], [cuts.team, cuts.dev, 0n, cuts.holders]);
  });

  it("outside the hour nothing is waived: set_gold_hour moves the hour away and the next buy pays the vault its 20,000,000", async () => {
    const { mint, creator, team, buyer } = f;
    await setGoldHour(mint, creator, FAR_HOUR);
    assert.equal((await goldAccount.goldConfig.fetch(goldConfigPda(mint), "confirmed")).hourUtc, FAR_HOUR);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    const floor = await rentFloor();
    const team0 = await lamportsOf(vaultOf(team.publicKey));
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const { fee: txFee, logs } = await buy(buyer, mint, SOL_IN, { remaining: fullRemaining(mint, team.publicKey) });
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - vault0).toString(), "20000000");
    // Both vaults were credited by the buys above, so no top-up is due now.
    assert.equal(topUpOf(floor, team0, 10_000_000n) + topUpOf(floor, creator0, 20_000_000n), 0n, "fixture: the vaults already sit above the rent floor");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN + txFee, "the full 1.30%");
    assert.equal(splitPaidOf(logs).waived, 0n);
  });
});

describe("fee-split — configure_big_red redirects the DEV share only (O3)", () => {
  it("on a 10/20/20 market: enabling with the mint AND the split passed; the next buy sends the dev's 20,000,000 to the Big Red vault, the team's and holders' cuts untouched", async () => {
    const { mint, creator, team, buyer } = await splitMarket();
    // With the mint alone the probe sees a Gold-hooked mint and the LEGACY
    // refusal fires — the client passes both (the contract's remaining-accounts
    // rule for this instruction).
    await expectFail(configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts([mintKey(mint)]).signers([creator]).rpc(TX), "GoldMarket", "the mint without the split");
    await configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(TX);
    assert.isTrue((await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed")).enabled, "armed");
    // The vault was topped up to rent by the configure — read it AFTER.
    const br0 = await lamportsOf(bigRedVaultPda(mint));
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const { logs } = await buy(buyer, mint, SOL_IN, { remaining: fullRemaining(mint, team.publicKey) });
    assert.equal(((await lamportsOf(bigRedVaultPda(mint))) - br0).toString(), "20000000", "Big Red's pot accrues at dev_bps / 50 of the old rate — the dev's 20");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator's wallet did not move: the dev share was redirected");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0, "nor the creator's fee vault: Big Red's vault took the dev cut instead");
    assert.equal((await lamportsOf(teamVault)) - team0, 10_000_000n + topUpOf(floor, team0, 10_000_000n), "the team's is the partner's by contract — into its vault, this market's first credit");
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - vault0).toString(), "20000000", "the holders' is Gold's");
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders].map(String), ["10000000", "20000000", "20000000"], "SplitPaid.dev is the dev cut whoever receives it");
    // A buy with NO Big Red vault passed is refused on an armed split market,
    // exactly as on a legacy one: the dev share needs its destination.
    await expectFail(buy(buyer, mint, SOL_IN, { remaining: fullRemaining(mint, team.publicKey), bigRedVault: null }), "BigRedVaultMissing");
    await configureBigRedIx(creator.publicKey, mint, false, 0).signers([creator]).rpc(TX);
  });

  it("on a 10/0/40 market there is nothing to redirect: enabling → BigRedNothingToRedirect, the flag stays off", async () => {
    const { mint, creator } = await splitMarket({ team: 10, dev: 0, holders: 40 });
    await expectFail(configureBigRedIx(creator.publicKey, mint, true, 5_000).remainingAccounts([mintKey(mint), splitKey(mint)]).signers([creator]).rpc(TX), "BigRedNothingToRedirect");
    assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed")).enabled);
  });
});

describe("fee-split — a pair market (O6): no holders share, the team paid in the pair asset (init_quote_config / buy_v2 / sell_v2)", () => {
  const creator = Keypair.generate();
  const team = Keypair.generate();
  const trader = Keypair.generate();
  const SPLIT: Split = { team: 10, dev: 40, holders: 0 };
  let mint: PublicKey;
  let quoteMint: PublicKey;
  let traderQuote: PublicKey;
  let creatorQuote: PublicKey;
  let teamQuote: PublicKey;

  async function quoteAta(owner: PublicKey) {
    return createAssociatedTokenAccountIdempotent(connection, wallet, quoteMint, owner, TX);
  }
  function v2Accounts(user: PublicKey, userQuote: PublicKey) {
    return {
      config: lpConfig,
      market: marketPda(mint),
      quoteConfig: quoteConfigPda(mint),
      mint,
      quoteMint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      quoteVault: quoteVaultPda(mint),
      bigRedQuoteVault: bigRedQuoteVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      user,
      userToken: ataOf(mint, user),
      userQuote,
      creator: creator.publicKey,
      creatorQuote,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      quoteTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    };
  }
  function initQuoteConfigIx(m: PublicKey, q: PublicKey, c: PublicKey) {
    return launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(m),
        quoteMint: q,
        quoteConfig: quoteConfigPda(m),
        quoteVault: quoteVaultPda(m),
        bigRedQuoteVault: bigRedQuoteVaultPda(m),
        bigRedVault: bigRedVaultPda(m),
        creator: c,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      });
  }
  /** The team's destination on a pair market: a quote-mint token account it OWNS, writable. */
  const teamQuoteKey = (): Meta => ({ pubkey: teamQuote, isSigner: false, isWritable: true });
  async function buyV2(quoteIn: bigint, remaining: Meta[]) {
    const ix: TransactionInstruction = await launchpad.methods
      .buyV2(new BN(quoteIn.toString()), new BN(1))
      .accountsPartial(v2Accounts(trader.publicKey, traderQuote))
      .instruction();
    await withGoldHook(ix, mint, vaultTokenPda(mint), ataOf(mint, trader.publicKey), vaultAuthPda(mint));
    for (const k of remaining) ix.keys.push(k);
    return send([ix], [trader]);
  }
  async function sellV2(tokensIn: bigint, remaining: Meta[]) {
    const ix: TransactionInstruction = await launchpad.methods
      .sellV2(new BN(tokensIn.toString()), new BN(0))
      .accountsPartial(v2Accounts(trader.publicKey, traderQuote))
      .instruction();
    await withGoldHook(ix, mint, ataOf(mint, trader.publicKey), vaultTokenPda(mint), trader.publicKey);
    for (const k of remaining) ix.keys.push(k);
    return send([ix], [trader]);
  }

  before(async () => {
    await Promise.all([fund(creator.publicKey, 20), fund(team.publicKey, 1), fund(trader.publicKey, 20)]);
    quoteMint = await createMint(connection, wallet, wallet.publicKey, null, QUOTE_DECIMALS, undefined, TX);
    ({ mint } = await createLaunchSplit(creator, { ...SPLIT, teamWallet: team.publicKey, hourUtc: NO_GOLD_HOUR }));
    traderQuote = await quoteAta(trader.publicKey);
    creatorQuote = await quoteAta(creator.publicKey);
    teamQuote = await quoteAta(team.publicKey);
    await ensureAta(trader, mint);
    await mintTo(connection, wallet, quoteMint, traderQuote, wallet.publicKey, 10_000_000_000, [], TX);
    // Review 2026-11-01 (reject_hazardous_quote_mint): a pair asset whose
    // issuer can still mint or freeze is refused (QuoteMintHasAuthority), so
    // the fixture's supply is minted first and the authority burned after.
    await setAuthority(connection, wallet, quoteMint, wallet.publicKey, AuthorityType.MintTokens, null, [], TX);
  });

  it("init_quote_config admits a 10/40/0 split (the split passed); a 10/20/20 split → SplitHoldersOnQuoteMarket; the mint alone → the legacy GoldQuoteMarketUnsupported", async () => {
    const holders = await splitMarket();
    await expectFail(initQuoteConfigIx(holders.mint, quoteMint, holders.creator.publicKey).remainingAccounts([splitKey(holders.mint)]).signers([holders.creator]).rpc(TX), "SplitHoldersOnQuoteMarket");
    await expectFail(initQuoteConfigIx(holders.mint, quoteMint, holders.creator.publicKey).remainingAccounts([mintKey(holders.mint)]).signers([holders.creator]).rpc(TX), "GoldQuoteMarketUnsupported", "without the split the probe sees a Gold mint");
    assert.isFalse(await exists(quoteConfigPda(holders.mint)));
    await initQuoteConfigIx(mint, quoteMint, creator.publicKey).remainingAccounts([splitKey(mint)]).signers([creator]).rpc(TX);
    assert.isTrue(await exists(quoteConfigPda(mint)), "a holders-free split pairs");
    await waitPastSnipeWindow(mint);
  });

  it("buy_v2: the team's quote account receives 100,000 (10/50 of the 500,000 leg), creator_quote 400,000; Sigma 600,000 and LP 200,000 held; SplitPaid holders 0", async () => {
    const t0 = await tokenBal(traderQuote, TOKEN_PROGRAM_ID);
    const c0 = await tokenBal(creatorQuote, TOKEN_PROGRAM_ID);
    const p0 = await tokenBal(teamQuote, TOKEN_PROGRAM_ID);
    const r0 = await reserves(mint);
    const { logs } = await buyV2(QUOTE_IN, [splitKey(mint), teamQuoteKey()]);
    const legs = legsOf(feeOf(QUOTE_IN));
    assert.equal(legs.creator, 500_000n, "fixture: the published 0.50% of 100,000,000 raw");
    assert.equal((await tokenBal(teamQuote, TOKEN_PROGRAM_ID)) - p0, 100_000n, "the team's 10/50, in the pair asset");
    assert.equal((await tokenBal(creatorQuote, TOKEN_PROGRAM_ID)) - c0, 400_000n, "the dev's 40/50, in the pair asset");
    assert.equal(t0 - (await tokenBal(traderQuote, TOKEN_PROGRAM_ID)), QUOTE_IN, "quote_in in full");
    const r1 = await reserves(mint);
    assert.equal(r1.protocol - r0.protocol, 600_000n, "Sigma's 0.60% of the pair asset");
    assert.equal(r1.lp - r0.lp, 200_000n);
    assert.equal(tradeEventOf(logs).solAmount, QUOTE_IN);
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["100000", "400000", "0", "0"]);
  });

  it("sell_v2 mirrors it; without the team's quote account the trade is refused TeamWalletMissing", async () => {
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(held > 0n);
    await expectFail(sellV2(held / 2n, [splitKey(mint)]), "TeamWalletMissing", "a pair market needs the team's quote account");
    const t0 = await tokenBal(traderQuote, TOKEN_PROGRAM_ID);
    const c0 = await tokenBal(creatorQuote, TOKEN_PROGRAM_ID);
    const p0 = await tokenBal(teamQuote, TOKEN_PROGRAM_ID);
    const r0 = await reserves(mint);
    const { logs } = await sellV2(held / 2n, [splitKey(mint), teamQuoteKey()]);
    const gross = r0.realSol - (await reserves(mint)).realSol;
    const fee = feeOf(gross);
    const cuts = cutsOf(legsOf(fee).creator, SPLIT);
    assert.equal((await tokenBal(teamQuote, TOKEN_PROGRAM_ID)) - p0, cuts.team);
    assert.equal((await tokenBal(creatorQuote, TOKEN_PROGRAM_ID)) - c0, cuts.dev);
    assert.equal((await tokenBal(traderQuote, TOKEN_PROGRAM_ID)) - t0, gross - fee, "gross − fee, in the pair asset");
    const sp = splitPaidOf(logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders], [cuts.team, cuts.dev, 0n]);
  });
});

describe("fee-split — LEGACY: a market created by create_launch + set_launch_referral is byte-for-byte the pre-pivot path", () => {
  it("a referred BUY on a plain SPL market pays the fixed partner 10,000,000 and the creator 40,000,000 — into their fee vaults (review 2026-11-01); Sigma 60 and LP 20; no SplitPaid", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 20)]);
    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await ensureAta(buyer, mint, TOKEN_PROGRAM_ID);
    await waitPastSnipeWindow(mint);
    assert.isFalse(await exists(splitPda(mint)), "fixture: no split was ever written for a legacy launch");
    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const partnerVault = vaultOf(partner.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const partner0 = await lamportsOf(partnerVault);
    const r0 = await reserves(mint);
    const { logs } = await buy(buyer, mint, SOL_IN, { tokenProgram: TOKEN_PROGRAM_ID, remaining: referralRemaining(mint, partner.publicKey) });
    // Review 2026-11-01: the legacy legs go to fee vaults too — the figures are
    // the pre-pivot ones, the destinations are the vaults.
    assert.equal((await lamportsOf(partnerVault)) - partner0, 10_000_000n + topUpOf(floor, partner0, 10_000_000n), "the fixed 10 bps, into the partner's vault");
    assert.equal((await lamportsOf(creatorVault)) - creator0, 40_000_000n + topUpOf(floor, creator0, 40_000_000n), "the creator's 40, into the creator's vault");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "the partner's wallet is not credited");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "nor the creator's");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000");
    assert.equal((r1.lp - r0.lp).toString(), "20000000");
    const evs = events(logs);
    assert.lengthOf(named(evs, "TradeEvent", "tradeEvent"), 1);
    assert.lengthOf(named(evs, "SplitPaid", "splitPaid"), 0, "the legacy path emits no SplitPaid");
  });
});

/* ── the DEX, after graduation ── */
/** graduate → init_pool → migrate on a Gold-hooked (Token-2022) SOL market —
 *  tests/gold.ts's path: the migrate's vault → pool transfer is hooked. */
async function graduateAndMigrate(payer: Keypair, m: PublicKey) {
  const market = marketPda(m);
  await launchpad.methods
    .graduate()
    .accountsPartial({
      config: lpConfig, market, treasury: platformTreasury, signer: payer.publicKey, quoteConfig: quoteConfigPda(m),
      marketQuoteVault: null, treasuryQuote: null, quoteMint: null, quoteTokenProgram: null,
    })
    .signers([payer])
    .rpc(TX);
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
      // Migrate::treasury, APPENDED LAST (review 2026-11-01).
      treasury: platformTreasury,
      // Migrate::creator_handoff, APPENDED LAST (fee sharing, 2026-11-15): the
      // ["creator_handoff", mint] slot — empty unless the creator leg was handed over.
      creatorHandoff: creatorHandoffPda(m),
    })
    .instruction();
  await withGoldHook(ix, m, vaultTokenPda(m), poolToken, vaultAuthPda(m));
  await send([ix], [wallet]);
  return p;
}
/** One graduated pool's identity. `referrer` is the NAMED `Swap::referrer`
 *  slot — null unless a spec fills it (with the team wallet). */
type DexCtx = { mint: PublicKey; pool: PublicKey; creator: PublicKey; referrer: PublicKey | null };
function swapAccountsFor(c: DexCtx, user: PublicKey) {
  const { mint, pool } = c;
  return {
    config: dexConfig,
    pool,
    tokenMint: mint,
    poolToken: ataOf(mint, pool),
    user,
    userToken: ataOf(mint, user),
    treasury: dexTreasury,
    creator: c.creator,
    referrer: c.referrer,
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
  };
}
async function ammSwapOn(c: DexCtx, user: Keypair, amountIn: bigint, solToToken: boolean, remaining: Meta[] = []) {
  const ix: TransactionInstruction = await dex.methods
    .swap(new BN(amountIn.toString()), new BN(0), solToToken)
    .accountsPartial(swapAccountsFor(c, user.publicKey))
    .instruction();
  const poolToken = ataOf(c.mint, c.pool);
  const userToken = ataOf(c.mint, user.publicKey);
  if (solToToken) await withGoldHook(ix, c.mint, poolToken, userToken, c.pool);
  else await withGoldHook(ix, c.mint, userToken, poolToken, user.publicKey);
  for (const k of remaining) ix.keys.push(k);
  pushFeeVaults(ix, DEX_ID, c.creator); // the creator's DEX fee vault (review 2026-11-01)
  return send([ix], [user]);
}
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
  assert.ok(ev, "SwapEvent emitted");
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
  return { trader: d.trader as PublicKey, team: dexField(d, "team"), dev: dexField(d, "dev"), holders: dexField(d, "holders"), waived: dexField(d, "waived") };
}
const dexBps = (amount: bigint, bps: number) => (amount * BigInt(bps)) / BigInt(BPS);
/** The split pool's GROSS creator leg: ONE floor of 40 + 10 (`apply_split`),
 *  where the legacy path floors the two separately. */
const dexGrossLegOf = (amount: bigint) => dexBps(amount, STD_CREATOR_FEE_BPS + STD_REFERRAL_FEE_BPS);
function dexCutsOf(gross: bigint, s: Split) {
  const team = (gross * BigInt(s.team)) / BigInt(SPLIT_LEG_BPS);
  const holders = (gross * BigInt(s.holders)) / BigInt(SPLIT_LEG_BPS);
  return { team, holders, dev: gross - team - holders };
}

describe("fee-split — after graduation the DEX divides the same gross 50-bps leg (sigma_dex)", () => {
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  let f: Awaited<ReturnType<typeof splitMarket>>;
  let pool: PublicKey;
  let FAR_HOUR: number;
  const ctx = (referrer: PublicKey | null = null): DexCtx => ({ mint: f.mint, pool, creator: f.creator.publicKey, referrer });
  const ammSwap = (user: Keypair, amountIn: bigint, solToToken: boolean, remaining: Meta[] = [], referrer: PublicKey | null = null) =>
    ammSwapOn(ctx(referrer), user, amountIn, solToToken, remaining);
  /** What a SWAP appends: the split + the team's vault under the DEX id. */
  const splitAndTeam = (): Meta[] => fullRemaining(f.mint, f.team.publicKey, DEX_ID);

  before(async () => {
    FAR_HOUR = farHour(await chainNow());
    f = await splitMarket({ hourUtc: FAR_HOUR });
    await Promise.all([fund(graduator.publicKey, 120), fund(trader.publicKey, 20)]);
    await ensureAta(graduator, f.mint);
    await ensureAta(trader, f.mint);
    // Carry the curve to its threshold with the full remaining accounts on
    // every step — team, holders and dev are paid each time. The CURVE's team
    // vault is the launchpad's; the DEX's own (splitAndTeam) is for the swaps.
    for (let i = 0; i < GRADUATION_STEPS; i++) await buy(graduator, f.mint, GRADUATION_BUY_LAMPORTS, { remaining: fullRemaining(f.mint, f.team.publicKey) });
    pool = await graduateAndMigrate(graduator, f.mint);
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    assert.isTrue(p.graduated, "fixture: the pool was seeded by the launchpad");
    assert.equal(p.creator.toBase58(), f.creator.publicKey.toBase58(), "fixture: a creator-bearing (standard tier) pool");
    assert.isTrue(await exists(splitPda(f.mint)), "fixture: ['split', mint] outlives the curve");
  });

  it("an AMM BUY of 1 SOL with the split, the team's DEX fee vault and the hook's accounts: team 1,000,000 · holders 2,000,000 · dev 2,000,000 (team and dev into their DEX fee vaults, plus any first-credit rent top-up) · house 6,000,000 · lp 2,000,000; SwapEvent.creator_fee = dev, referral_fee = team; SplitPaid", async () => {
    const { mint, creator, team } = f;
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey, DEX_ID);
    const creatorVault = vaultOf(creator.publicKey, DEX_ID);
    const trader0 = await lamportsOf(trader.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const house0 = await lamportsOf(dexTreasury);
    const p0 = await dexAccount.pool.fetch(pool, "confirmed");
    const { fee: txFee, logs } = await ammSwap(trader, AMM_SWAP_LAMPORTS, true, splitAndTeam());
    const gross = dexGrossLegOf(AMM_SWAP_LAMPORTS);
    const cuts = dexCutsOf(gross, TEN_TWENTY_TWENTY);
    assert.equal(gross.toString(), "5000000", "fixture: the gross creator leg of a 1 SOL swap");
    const teamTop = topUpOf(floor, team0, cuts.team);
    const creatorTop = topUpOf(floor, creator0, cuts.dev);
    assert.equal((await lamportsOf(teamVault)) - team0, 1_000_000n + teamTop, "the team's cut, into ['fee_vault', team] under the DEX id");
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - vault0).toString(), "2000000");
    assert.equal((await lamportsOf(creatorVault)) - creator0, 2_000_000n + creatorTop, "the dev's cut, into the creator's DEX fee vault");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "the team wallet is not credited (DEX review H-2)");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "nor the creator's");
    assert.equal(((await lamportsOf(dexTreasury)) - house0).toString(), "6000000", "House's 60, untouched by the split");
    assert.equal(trader0 - (await lamportsOf(trader.publicKey)), AMM_SWAP_LAMPORTS + txFee + teamTop + creatorTop, "the buyer paid amount_in in full outside the hour, plus the vaults' one-time rent top-ups");
    const p1 = await dexAccount.pool.fetch(pool, "confirmed");
    assert.equal((big(p1.solReserves) - big(p0.solReserves)).toString(), (AMM_SWAP_LAMPORTS - gross - dexBps(AMM_SWAP_LAMPORTS, STD_HOUSE_FEE_BPS)).toString(), "the pool kept principal + LP, exactly as on a plain pool");
    const ev = swapEventOf(logs);
    assert.equal(ev.amountIn, AMM_SWAP_LAMPORTS);
    assert.equal(ev.creatorFee, cuts.dev, "SwapEvent.creator_fee is the DEV cut");
    assert.equal(ev.referralFee, cuts.team, "SwapEvent.referral_fee is the TEAM cut");
    assert.equal(ev.houseFee.toString(), "6000000");
    assert.equal(ev.lpFee.toString(), "2000000");
    assert.equal(ev.lpFee, dexBps(AMM_SWAP_LAMPORTS, STD_LP_FEE_BPS), "the LP leg is the standard tier's constant");
    const sp = dexSplitPaidOf(logs);
    assert.equal(sp.trader.toBase58(), trader.publicKey.toBase58());
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["1000000", "2000000", "2000000", "0"]);
    // The event's books close with SplitPaid.holders: amount_in − Σ fee fields = principal + holders.
    assert.equal(ev.amountIn - ev.creatorFee - ev.referralFee - ev.houseFee - ev.lpFee - sp.holders, AMM_SWAP_LAMPORTS - ceilBps(AMM_SWAP_LAMPORTS, DEFAULT_DEX_FEE_BPS));
  });

  it("the app's shape: the team's DEX fee vault in the NAMED referrer slot, the split in the remaining accounts — the same figures", async () => {
    const { mint, team } = f;
    const teamVault = vaultOf(team.publicKey, DEX_ID);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const { logs } = await ammSwap(trader, AMM_SWAP_LAMPORTS, true, [splitKey(mint)], teamVault);
    assert.equal(((await lamportsOf(teamVault)) - team0).toString(), "1000000", "paid through the named slot — the vault is already above its floor, so no top-up");
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - vault0).toString(), "2000000");
    assert.equal(swapEventOf(logs).referralFee.toString(), "1000000");
  });

  it("the team's vault omitted → FeeVaultMissing (6030): a split pool never folds the team's cut, and a stranger in the referrer slot is not the team's vault", async () => {
    const { mint } = f;
    // Review 2026-11-01: the team leg needs ["fee_vault", team] (DEX id) —
    // FeeVaultMissing (6030), no longer TeamWalletMissing (6026).
    await expectFail(ammSwap(trader, AMM_SWAP_LAMPORTS, true, [splitKey(mint)]), "FeeVaultMissing");
    await expectFail(ammSwap(trader, AMM_SWAP_LAMPORTS, true, [splitKey(mint)]), "6030");
    await expectFail(ammSwap(trader, AMM_SWAP_LAMPORTS, true, [splitKey(mint)], trader.publicKey), "FeeVaultMissing", "the nominee is not the recorded team's vault");
  });

  it("the split PDA omitted on a Gold-hooked pool → SplitMissing (6028), buy and sell: the DEX follows the launchpad's rule — the only legacy pools are plain-mint pools", async () => {
    const { mint, creator, team } = f;
    const creator0 = await lamportsOf(vaultOf(creator.publicKey, DEX_ID));
    const team0 = await lamportsOf(vaultOf(team.publicKey, DEX_ID));
    const vault0 = await lamportsOf(goldVaultPda(mint));
    await expectFail(ammSwap(trader, AMM_SWAP_LAMPORTS, true, [teamKey(team.publicKey, true, DEX_ID)]), "SplitMissing", "the team's vault present, the split not");
    await expectFail(ammSwap(trader, AMM_SWAP_LAMPORTS, true, []), "6028", "hook accounts only");
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    await expectFail(ammSwap(trader, held / 4n, false, []), "SplitMissing", "the sell likewise");
    assert.equal(await lamportsOf(goldVaultPda(mint)), vault0, "a refusal moves nothing");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey, DEX_ID)), creator0);
    assert.equal(await lamportsOf(vaultOf(team.publicKey, DEX_ID)), team0);
  });

  describe("inside the hour on the AMM — the holders' cut is waived, team and dev still paid", () => {
    before(async () => {
      await setGoldHour(f.mint, f.creator, await settledHour());
    });
    after(async () => {
      await setGoldHour(f.mint, f.creator, FAR_HOUR);
    });

    it("an AMM BUY: the buyer is debited amount_in − 2,000,000; team 1,000,000 and dev 2,000,000 paid; the vault untouched; SwapEvent.amount_in nets the waiver; SplitPaid.waived = 2,000,000", async () => {
      const { mint, creator, team } = f;
      const floor = await rentFloor();
      const teamVault = vaultOf(team.publicKey, DEX_ID);
      const creatorVault = vaultOf(creator.publicKey, DEX_ID);
      const trader0 = await lamportsOf(trader.publicKey);
      const creator0 = await lamportsOf(creatorVault);
      const team0 = await lamportsOf(teamVault);
      const vault0 = await lamportsOf(goldVaultPda(mint));
      const p0 = await dexAccount.pool.fetch(pool, "confirmed");
      const { fee: txFee, logs } = await ammSwap(trader, AMM_SWAP_LAMPORTS, true, splitAndTeam());
      const tops = topUpOf(floor, team0, 1_000_000n) + topUpOf(floor, creator0, 2_000_000n);
      assert.equal(trader0 - (await lamportsOf(trader.publicKey)), AMM_SWAP_LAMPORTS - 2_000_000n + txFee + tops, "the holders' 20 bps never left the buyer");
      assert.equal(((await lamportsOf(teamVault)) - team0 - topUpOf(floor, team0, 1_000_000n)).toString(), "1000000");
      assert.equal(((await lamportsOf(creatorVault)) - creator0 - topUpOf(floor, creator0, 2_000_000n)).toString(), "2000000");
      assert.equal(await lamportsOf(goldVaultPda(mint)), vault0);
      const ev = swapEventOf(logs);
      assert.equal(ev.amountIn, AMM_SWAP_LAMPORTS - 2_000_000n, "SwapEvent.amount_in is what the buyer MOVED");
      assert.equal(ev.creatorFee.toString(), "2000000");
      assert.equal(ev.referralFee.toString(), "1000000");
      const sp = dexSplitPaidOf(logs);
      assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["1000000", "2000000", "0", "2000000"]);
      const p1 = await dexAccount.pool.fetch(pool, "confirmed");
      assert.equal(big(p1.solReserves) - big(p0.solReserves), AMM_SWAP_LAMPORTS - dexGrossLegOf(AMM_SWAP_LAMPORTS) - dexBps(AMM_SWAP_LAMPORTS, STD_HOUSE_FEE_BPS), "the reserves saw the same lamports as outside the hour");
    });

    it("an AMM SELL: the seller receives trader_net + the waived holders cut (= SwapEvent.amount_out); team and dev paid; the vault untouched", async () => {
      const { mint, creator, team } = f;
      const tokens = (await tokenBal(ataOf(mint, trader.publicKey))) / 2n;
      const floor = await rentFloor();
      const teamVault = vaultOf(team.publicKey, DEX_ID);
      const creatorVault = vaultOf(creator.publicKey, DEX_ID);
      const seller0 = await lamportsOf(trader.publicKey);
      const creator0 = await lamportsOf(creatorVault);
      const team0 = await lamportsOf(teamVault);
      const vault0 = await lamportsOf(goldVaultPda(mint));
      const { fee: txFee, logs } = await ammSwap(trader, tokens, false, splitAndTeam());
      const ev = swapEventOf(logs);
      const sp = dexSplitPaidOf(logs);
      assert.isTrue(sp.waived > 0n, "fixture: a non-zero holders cut was waived");
      assert.equal(sp.holders, 0n);
      // amount_out is the seller's payout AFTER any vault top-up the legs took
      // out of the proceeds, so the seller's delta is the event's figure either way.
      assert.equal((await lamportsOf(trader.publicKey)) - seller0 + txFee, ev.amountOut, "the seller received exactly SwapEvent.amount_out, the waiver included");
      assert.equal((await lamportsOf(teamVault)) - team0, sp.team + topUpOf(floor, team0, sp.team));
      assert.equal((await lamportsOf(creatorVault)) - creator0, sp.dev + topUpOf(floor, creator0, sp.dev));
      assert.equal(await lamportsOf(goldVaultPda(mint)), vault0);
      const gross = sp.team + sp.dev + sp.waived;
      assert.deepEqual([sp.team, sp.waived], [(gross * 10n) / BigInt(SPLIT_LEG_BPS), (gross * 20n) / BigInt(SPLIT_LEG_BPS)], "the cuts are the ratios of the gross");
    });
  });

  it("an AMM SELL outside the hour mirrors the buy: team vault / gold vault / creator vault receive the ratios of the exit's gross leg; SwapEvent and SplitPaid agree", async () => {
    const { mint, creator, team } = f;
    const tokens = (await tokenBal(ataOf(mint, trader.publicKey))) / 2n;
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey, DEX_ID);
    const creatorVault = vaultOf(creator.publicKey, DEX_ID);
    const seller0 = await lamportsOf(trader.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const house0 = await lamportsOf(dexTreasury);
    const p0 = await dexAccount.pool.fetch(pool, "confirmed");
    const { fee: txFee, logs } = await ammSwap(trader, tokens, false, splitAndTeam());
    const p1 = await dexAccount.pool.fetch(pool, "confirmed");
    const ev = swapEventOf(logs);
    const sp = dexSplitPaidOf(logs);
    assert.equal(sp.waived, 0n);
    const teamTop = topUpOf(floor, team0, sp.team);
    const creatorTop = topUpOf(floor, creator0, sp.dev);
    assert.equal((await lamportsOf(teamVault)) - team0, sp.team + teamTop);
    assert.equal((await lamportsOf(goldVaultPda(mint))) - vault0, sp.holders);
    assert.equal((await lamportsOf(creatorVault)) - creator0, sp.dev + creatorTop);
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "the wallets never move on a swap");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0);
    assert.equal(ev.referralFee, sp.team);
    assert.equal(ev.creatorFee, sp.dev);
    assert.equal((await lamportsOf(trader.publicKey)) - seller0 + txFee, ev.amountOut, "the seller received SwapEvent.amount_out");
    const gross = sp.team + sp.dev + sp.holders;
    assert.isTrue(gross > 0n);
    const cuts = dexCutsOf(gross, TEN_TWENTY_TWENTY);
    assert.deepEqual([sp.team, sp.holders, sp.dev], [cuts.team, cuts.holders, cuts.dev], "10 / 20 / 20 of the gross, dust to the dev");
    const houseFee = (await lamportsOf(dexTreasury)) - house0;
    assert.equal(houseFee, ev.houseFee);
    // Conservation: what left the pool = seller + team + dev + holders + house
    // (+ any vault rent top-up, which the seller's amount_out already gave up); the LP leg stayed.
    const left = big(p0.solReserves) - big(p1.solReserves);
    assert.equal(left, ev.amountOut + sp.team + sp.dev + sp.holders + houseFee + teamTop + creatorTop, "sol leaving the pool = seller + the three cuts + house (+ top-ups)");
  });

  // ── THE SPLIT FOLLOWS THE RESERVE-DERIVED TIER (founder, 2026-11-15) ──
  // The split is a RATIO of whatever gross creator leg the tier carries: 50
  // bps STANDARD, 5 bps LARGE. The tier is no longer a stored flag — the DEX
  // computes it per swap from the pool's pre-trade reserves and the mint's
  // live supply — so the LARGE leg is reached here by BUYING the pool across
  // the 170,455 SOL line.
  //
  // ⚠️ IN ITS OWN describe, DEFINED LAST, AND THAT IS LOAD-BEARING: mocha runs
  // a suite's own `it`s BEFORE its nested describes, so as a plain `it` here
  // this ran ahead of "inside the hour on the AMM" and left that block a
  // LARGE-tier pool (its 2,000,000 waiver became 200,000). It moves the pool
  // for good, so it must be the last thing this fixture does.
  describe("the split pool follows the reserve-derived tier (LAST — it carries the pool over the line for good)", () => {
  it("the split pool follows the tier: the buy that crosses the line divides the STANDARD 50-bps leg 10/20/20; the next 1 SOL swap divides the LARGE 5-bps leg — team 100,000 · holders 200,000 · dev 200,000 · house 500,000 · lp 2,000,000", async () => {
    const { mint, team } = f;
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
    assert.isFalse(s0.large, "fixture: under the line");
    const crossing = buyToReach(s0.solRes, lineSolReserves(s0.supply, s0.solRes, s0.tokRes) + 4_000_000_000n);
    const houseA = await lamportsOf(dexTreasury);
    const goldA = await lamportsOf(goldVaultPda(mint));
    const a = await ammSwap(whale, crossing, true, splitAndTeam());
    const evA = swapEventOf(a.logs);
    const spA = dexSplitPaidOf(a.logs);
    const cutsA = dexCutsOf(dexGrossLegOf(crossing), TEN_TWENTY_TWENTY);
    assert.deepEqual([spA.team, spA.dev, spA.holders, spA.waived], [cutsA.team, cutsA.dev, cutsA.holders, 0n], "the crossing buy is charged the PRE-TRADE tier: the STANDARD 50-bps leg, 10/20/20");
    assert.equal((await lamportsOf(dexTreasury)) - houseA, dexBps(crossing, STD_HOUSE_FEE_BPS), "Sigma's STANDARD 60");
    assert.equal((await lamportsOf(goldVaultPda(mint))) - goldA, cutsA.holders);
    assert.equal(evA.creatorFee + evA.referralFee + evA.houseFee + evA.lpFee + spA.holders, ceilBps(crossing, DEFAULT_DEX_FEE_BPS), "1.30%, the total rounded up, the LP leg absorbing the remainder");
    const s1 = await state();
    assert.isTrue(s1.large, "the pool's own reserves now put it in the LARGE tier");
    assert.isFalse(s1.p.largeCap, "with the stored flag still false");

    const teamVault = vaultOf(team.publicKey, DEX_ID);
    const team0 = await lamportsOf(teamVault);
    const gold0 = await lamportsOf(goldVaultPda(mint));
    const house0 = await lamportsOf(dexTreasury);
    const b = await ammSwap(trader, AMM_SWAP_LAMPORTS, true, splitAndTeam());
    const ev = swapEventOf(b.logs);
    const sp = dexSplitPaidOf(b.logs);
    assert.deepEqual([sp.team, sp.dev, sp.holders, sp.waived].map(String), ["100000", "200000", "200000", "0"], "the LARGE tier's 5-bps leg (500,000), by the same locked ratio");
    assert.equal(((await lamportsOf(teamVault)) - team0).toString(), "100000");
    assert.equal(((await lamportsOf(goldVaultPda(mint))) - gold0).toString(), "200000");
    assert.equal(((await lamportsOf(dexTreasury)) - house0).toString(), "500000", "Sigma's LARGE 5");
    assert.deepEqual([ev.creatorFee, ev.referralFee, ev.houseFee, ev.lpFee].map(String), ["200000", "100000", "500000", "2000000"]);
    assert.equal(ev.creatorFee + ev.referralFee + ev.houseFee + ev.lpFee + sp.holders, 3_000_000n, "0.30% in all");
  });
  });
});
