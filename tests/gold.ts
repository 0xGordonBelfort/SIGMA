/**
 * Sigma Gold — localnet integration tests (docs/TOKEN_CONTRACTS_SPEC.md §3).
 * Programs under test: sigma-launchpad (`create_launch_gold`, the hour/vault
 * routing appended inside buy/sell's creator-leg branches, the Gold refusals
 * in configure_big_red / init_quote_config), sigma-gold (the Token-2022
 * transfer hook, enroll/claim/sync/set_gold_hour) and sigma-dex (the gold
 * hook admitted by the guard, the same routing on `swap`).
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 *   LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/gold.ts
 *
 * ── WHAT IS PROVEN HERE AND NOWHERE ELSE ───────────────────────────────────
 * The money path. Outside the creator's hour every curve buy and sell, and
 * every AMM swap after graduation, moves the 0.5% (curve) / 0.4% (AMM)
 * creator leg into the Gold vault TO THE LAMPORT and the creator's wallet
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
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
} from "@solana/spl-token";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";

// One commitment for every read, write and preflight — see
// tests/marketing-allocation.test.ts for the measured reason.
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
const BPS_DENOMINATOR = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const STD_CREATOR_FEE_BPS = 40; // mirrors sigma-dex::STD_CREATOR_FEE_BPS
const STD_REFERRAL_FEE_BPS = 10; // mirrors sigma-dex::STD_REFERRAL_FEE_BPS
const STD_HOUSE_FEE_BPS = 60; // mirrors sigma-dex::STD_HOUSE_FEE_BPS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
const MAX_HOUR_UTC = 23; // mirrors sigma-gold::MAX_HOUR_UTC

/* ── fixture numbers ── */
const ACC_PRECISION = 1n << 64n; // local — sigma-gold::ACC_PRECISION is `1u128 << 64`, not a literal the gate can evaluate
const BUY_LAMPORTS = 1_000_000_000; // local — 1 SOL per curve buy
const BIG_BUY_LAMPORTS = 2_000_000_000; // local — 2 SOL: the reflection that splits pro-rata
const GRADUATION_BUY_LAMPORTS = 10_000_000_000; // local — 10 SOL per step toward the 85 SOL threshold
const AMM_BUY_LAMPORTS = 500_000_000; // local — 0.5 SOL on the AMM
const CU_LIMIT = 800_000; // local — launchpad → Token-2022 → gold hook (sync + two rows) is past the 200k default
const HOUR_BOUNDARY_MARGIN_SECONDS = 75; // local — if the clock is this close to the top of the hour, wait for the next one before an "inside the hour" spec

/* ── PDA helpers (must mirror src/lib/gold/pda.ts and the programs' seeds) ── */
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId);
// sigma-gold
const goldConfigPda = (mint: PublicKey) => pda([seed("gold"), mint.toBuffer()], GOLD_ID)[0];
const goldVaultPda = (mint: PublicKey) => pda([seed("gold_vault"), mint.toBuffer()], GOLD_ID)[0];
const holderPda = (mint: PublicKey, owner: PublicKey) => pda([seed("holder"), mint.toBuffer(), owner.toBuffer()], GOLD_ID)[0];
const goldExtraMetasPda = (mint: PublicKey) => pda([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID)[0];
// sigma-launchpad — same seeds as tests/big-red.ts
const lpConfigPda = pda([seed("config")], LAUNCHPAD_ID)[0];
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const lpVaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const lpVaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")], LAUNCHPAD_ID)[0];
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const bigRedQuoteVaultPda = (mint: PublicKey) => pda([seed("bigred_vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const contributionPda = (market: PublicKey, user: PublicKey) => pda([seed("contribution"), market.toBuffer(), user.toBuffer()], LAUNCHPAD_ID)[0];
// sigma-dex
const dexConfigPda = pda([seed("config")], DEX_ID)[0];
const poolPda = (mint: PublicKey) => pda([seed("pool"), mint.toBuffer()], DEX_ID)[0];
const lpMintPda = (mint: PublicKey) => pda([seed("lp_mint"), mint.toBuffer()], DEX_ID)[0];
const poolQuotePda = (mint: PublicKey) => pda([seed("pool_quote"), mint.toBuffer()], DEX_ID)[0];

/* ── actors ── */
const authority = Keypair.generate(); // launchpad / DEX Config.authority when this file inits them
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

/** Append the gold hook's accounts through spl-token's STANDARD resolver —
 *  an independent check on the validation list `initialize` wrote (the app
 *  client derives the same six locally, src/lib/gold/hookAccounts.ts). */
async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 6, "four extras + the hook program + the validation account");
  return ix;
}

/* ── fee math, mirrored from split_trade_fee / curve::fee_cut ── */
const feeOf = (base: bigint) => (base * BigInt(TRADE_FEE_BPS)) / BigInt(BPS_DENOMINATOR);
const creatorLegOf = (fee: bigint) => (fee * BigInt(CREATOR_FEE_BPS)) / BigInt(TRADE_FEE_BPS);
const dexBps = (solLeg: bigint, bps: number) => (solLeg * BigInt(bps)) / BigInt(BPS_DENOMINATOR);
/** The creator's OWN slice on a STANDARD pool — `split.creator`, net of the
 *  team-wallet slice carved out of it. This is exactly what `gold_hour_waiver`
 *  waives and nothing else (spec §3: "the creator leg is Tier-1's
 *  `STD_CREATOR_FEE_BPS`; referral unchanged"), so it is the figure every
 *  in-hour assertion nets from, in EVERY referrer state. */
const dexCreatorLegOf = (solLeg: bigint) => dexBps(solLeg, STD_CREATOR_FEE_BPS);
/** The WHOLE creator leg a Gold pool's vault is owed: the creator's own slice
 *  PLUS the team-wallet slice, because `compute_fees` folds the referral leg
 *  back into `creator` in every state but a payable referrer —
 *  `if referrer != Referrer::Payable { creator += referral; referral = 0 }`.
 *
 *  ⚠️ TWO FLOORS, NOT `dexBps(leg, 40 + 10)`. The program calls `bps_of` once
 *  per leg and adds the two floored results, so a single 50-bps floor is a
 *  DIFFERENT number by up to a lamport whenever flooring bites. Mirroring the
 *  two calls is what keeps this from rotting the next time a leg moves. */
const dexCreatorFullLegOf = (solLeg: bigint) => dexBps(solLeg, STD_CREATOR_FEE_BPS) + dexBps(solLeg, STD_REFERRAL_FEE_BPS);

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

/** The whole launch transaction: mint account, hook, mint init, then
 *  `create_launch_gold`. Returns the mint. */
async function createLaunchGold(launcher: Keypair, hourUtc: number): Promise<PublicKey> {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(launcher.publicKey, mint, marketPda(mint));
  ixs.push(await createLaunchGoldIx(mint, launcher.publicKey, hourUtc));
  await send(ixs, [launcher, mintKp]);
  return mint;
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

/** One curve buy, gold accounts appended (or not: `hook: false` is the
 *  negative half of the "the venue requires them" proof). Returns the
 *  buyer's ATA and the fee the tx paid. */
/** The buyer's ATA, created in its own transaction (paid by the buyer) so a
 *  spec can read balances AFTER it exists and assert a buy to the lamport. */
async function ensureAta(owner: Keypair, mint: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
}
async function curveBuy(buyer: Keypair, mint: PublicKey, lamportsIn: number, o: { hook?: boolean } = {}) {
  const userToken = await ensureAta(buyer, mint);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(lamportsIn), new BN(0), [])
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
  const { fee } = await send([ix], [buyer]);
  return { userToken, fee };
}

async function curveSell(seller: Keypair, mint: PublicKey, tokens: bigint) {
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
  return send([ix], [seller]);
}

/** A plain Token-2022 transfer — NOT through any venue; spl-token resolves
 *  the hook's accounts itself. */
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
    .accountsPartial({ config: goldConfigPda(mint), creator: signer.publicKey })
    .signers([signer])
    .rpc();
const syncIx = (mint: PublicKey) =>
  gold.methods.sync().accountsPartial({ config: goldConfigPda(mint), vault: goldVaultPda(mint) }).rpc();

/* ═══════════════════════════════════════════════════════════════════════════ */

describe("sigma-gold — holder reflections and the creator's hour", () => {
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
    // has (tests/marketing-allocation.test.ts does the same).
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

  /* ── create_launch_gold ─────────────────────────────────────────────────── */

  describe("create_launch_gold", () => {
    it("launches on a gold-hooked Token-2022 mint: config, rent-exempt vault, validation list, the full supply on the curve", async () => {
      mint = await createLaunchGold(creator, FAR_HOUR);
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
    });

    it("refuses hour 24 (GoldHourOutOfRange)", async () => {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
      ixs.push(await createLaunchGoldIx(kp.publicKey, creator.publicKey, MAX_HOUR_UTC + 1));
      await expectFail(send(ixs, [creator, kp]), "GoldHourOutOfRange");
    });

    it("refuses a mint hooked by paper-hands (GoldMintExtensions) — one hook per mint, Gold ⟂ Marketing", async () => {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey), { hook: PAPERHANDS_ID });
      ixs.push(await createLaunchGoldIx(kp.publicKey, creator.publicKey, 0));
      await expectFail(send(ixs, [creator, kp]), "GoldMintExtensions");
    });

    it("refuses a hook-less Token-2022 mint (GoldMintExtensions)", async () => {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey), { hook: null });
      ixs.push(await createLaunchGoldIx(kp.publicKey, creator.publicKey, 0));
      await expectFail(send(ixs, [creator, kp]), "GoldMintExtensions");
    });

    it("refuses the legacy token program (GoldMintExtensions)", async () => {
      const kp = Keypair.generate();
      const lamportsNeeded = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
      const ixs = [
        SystemProgram.createAccount({ fromPubkey: creator.publicKey, newAccountPubkey: kp.publicKey, space: MINT_SIZE, lamports: lamportsNeeded, programId: TOKEN_PROGRAM_ID }),
        createInitializeMintInstruction(kp.publicKey, DECIMALS, marketPda(kp.publicKey), null, TOKEN_PROGRAM_ID),
        await createLaunchGoldIx(kp.publicKey, creator.publicKey, 0, TOKEN_PROGRAM_ID),
      ];
      await expectFail(send(ixs, [creator, kp]), "GoldMintExtensions");
    });

    it("create_launch_marketing refuses a gold-hooked mint (MarketingMintExtensions): both programs refuse the pair", async () => {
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
      await expectFail(send(ixs, [creator, kp]), "MarketingMintExtensions");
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

    it("a buy without the gold accounts is refused GoldAccountsMissing — before any lamport moves", async () => {
      const vault0 = await lamports(goldVaultPda(mint));
      await expectFail(curveBuy(h1, mint, BUY_LAMPORTS, { hook: false }), "GoldAccountsMissing");
      assert.equal(await lamports(goldVaultPda(mint)), vault0);
    });

    it("a buy routes the 0.5% creator leg to the Gold vault to the lamport; the creator receives nothing", async () => {
      await ensureAta(h1, mint);
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      const buyer0 = await lamports(h1.publicKey);
      const contribution0 = await lamports(contributionPda(marketPda(mint), h1.publicKey));
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const { fee: txFee } = await curveBuy(h1, mint, BUY_LAMPORTS);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const solForCurve = big(m1.realSolReserves) - big(m0.realSolReserves);
      const fee = feeOf(BigInt(BUY_LAMPORTS));
      assert.equal(solForCurve, BigInt(BUY_LAMPORTS) - fee, "past the snipe window the fee is 1.30% of sol_in");
      const leg = creatorLegOf(fee);
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, leg, "the vault grew by exactly the creator leg");
      assert.equal(await lamports(creator.publicKey), creator0, "the creator's wallet did not move");
      // The buyer paid the whole sol_in, the tx fee, the first-buy Contribution
      // rent (read off the account the buy created) and the idempotent ATA
      // instruction's own tx fee (the helper sends it as its own transaction).
      const contributionRent = (await lamports(contributionPda(marketPda(mint), h1.publicKey))) - contribution0;
      assert.isTrue(contributionRent > 0n, "the first buy created the Contribution row");
      assert.equal(buyer0 - (await lamports(h1.publicKey)), BigInt(BUY_LAMPORTS) + txFee + contributionRent + 5_000n, "the buyer paid sol_in in full outside the hour");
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
      const { fee: _f } = await curveBuy(h2, mint, BUY_LAMPORTS);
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

    it("a sell routes the creator leg to the vault; the seller receives the proceeds net of the whole 1.30%", async () => {
      const r2Before = await fetchHolder(mint, h2.publicKey);
      const tokens = r2Before.trackedBalance / 2n;
      const vault0 = await lamports(goldVaultPda(mint));
      const seller0 = await lamports(h2.publicKey);
      const creator0 = await lamports(creator.publicKey);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const { fee: txFee } = await curveSell(h2, mint, tokens);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const gross = big(m0.realSolReserves) - big(m1.realSolReserves);
      const fee = feeOf(gross);
      const leg = creatorLegOf(fee);
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, leg, "the sell's creator leg reached the vault");
      assert.equal((await lamports(h2.publicKey)) - seller0 + txFee, gross - fee, "the seller received gross − fee");
      assert.equal(await lamports(creator.publicKey), creator0);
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
      assert.isTrue(available(await lamports(goldVaultPda(mint))) >= RENT_FLOOR - RENT_FLOOR, "the rent floor is untouched");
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

  describe("inside the hour — the creator leg is not charged, and nobody is paid it", () => {
    before(async () => {
      const hour = await settledHour();
      await setGoldHour(mint, creator, hour);
      assert.isTrue(hourOf(await chainNow()) === hour, "the market's hour is the clock's hour");
    });
    after(async () => {
      await setGoldHour(mint, creator, FAR_HOUR);
    });

    it("a buy inside the hour: the vault is unchanged, the creator receives nothing, the buyer kept the leg", async () => {
      await ensureAta(rando, mint);
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      const buyer0 = await lamports(rando.publicKey);
      const contribution0 = await lamports(contributionPda(marketPda(mint), rando.publicKey));
      const c0 = await fetchCfg(mint);
      const { fee: txFee } = await curveBuy(rando, mint, BUY_LAMPORTS);
      const leg = creatorLegOf(feeOf(BigInt(BUY_LAMPORTS)));
      assert.equal(await lamports(goldVaultPda(mint)), vault0, "nothing reached the vault");
      assert.equal(await lamports(creator.publicKey), creator0, "nothing reached the creator");
      // + Contribution rent if this was rando's first buy (0 otherwise) and
      // + 5_000 for the idempotent ATA instruction's own tx fee.
      const contributionRent = (await lamports(contributionPda(marketPda(mint), rando.publicKey))) - contribution0;
      assert.equal(buyer0 - (await lamports(rando.publicKey)), BigInt(BUY_LAMPORTS) - leg + txFee + contributionRent + 5_000n, "the buyer was debited sol_in minus the creator leg — 0.8%, not 1.3%");
      assert.equal((await fetchCfg(mint)).accounted, c0.accounted, "nothing to fold");
    });

    it("a sell inside the hour: the seller receives the proceeds PLUS the creator leg; the vault is unchanged", async () => {
      const r2 = await fetchHolder(mint, h2.publicKey);
      const tokens = r2.trackedBalance / 4n;
      const vault0 = await lamports(goldVaultPda(mint));
      const seller0 = await lamports(h2.publicKey);
      const m0 = await lpAccount.market.fetch(marketPda(mint));
      const { fee: txFee } = await curveSell(h2, mint, tokens);
      const m1 = await lpAccount.market.fetch(marketPda(mint));
      const gross = big(m0.realSolReserves) - big(m1.realSolReserves);
      const fee = feeOf(gross);
      const leg = creatorLegOf(fee);
      assert.equal(await lamports(goldVaultPda(mint)), vault0);
      assert.equal((await lamports(h2.publicKey)) - seller0 + txFee, gross - fee + leg, "gross − fee + the waived leg");
    });

    it("PENDING: a trade at exactly hour+1:00:00 is charged the leg again — the boundary second needs a movable clock; pinned in math.rs hour_window_is_half_open_on_the_wall_clock");
    it("PENDING: the window wraps 23→0 at midnight — pinned in math.rs hour_window_wraps_at_midnight and the DEX's gold_hour_window_is_half_open_and_wraps");
  });

  /* ── exclusivity with Big Red and the quote path ────────────────────────── */

  describe("Gold is exclusive with Big Red and with a quote asset", () => {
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

    it("configure_big_red(enabled) with the mint passed is refused GoldMarket", async () => {
      await expectFail(
        configureBigRedIx().remainingAccounts([{ pubkey: mint, isSigner: false, isWritable: false }]).signers([creator]).rpc(),
        "GoldMarket"
      );
      assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(mint))).enabled);
    });

    it("configure_big_red WITHOUT the mint enables an inert Big Red: the next buy still routes the leg to the Gold vault", async () => {
      await configureBigRedIx().signers([creator]).rpc();
      assert.isTrue((await lpAccount.bigRedState.fetch(bigRedStatePda(mint))).enabled, "the flag is on — the struct cannot see the mint without a wire change");
      const br0 = await lamports(bigRedVaultPda(mint));
      const vault0 = await lamports(goldVaultPda(mint));
      await curveBuy(h1, mint, BUY_LAMPORTS);
      assert.equal(await lamports(bigRedVaultPda(mint)), br0, "Big Red's vault did not accrue: Gold took the leg first (D1)");
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, creatorLegOf(feeOf(BigInt(BUY_LAMPORTS))));
      // Back off, so the graduation below does not run with a flag nobody meant.
      await launchpad.methods
        .configureBigRed(false, 0, new BN(0))
        .accountsPartial({ market: marketPda(mint), bigRedVault: bigRedVaultPda(mint), bigRedState: bigRedStatePda(mint), creator: creator.publicKey, systemProgram: SystemProgram.programId })
        .signers([creator])
        .rpc();
    });

    it("init_quote_config with the mint passed is refused GoldQuoteMarketUnsupported (Gold is SOL-only in this release)", async () => {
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
      await expectFail(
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
          })
          .remainingAccounts([{ pubkey: mint, isSigner: false, isWritable: false }])
          .signers([creator])
          .rpc(),
        "GoldQuoteMarketUnsupported"
      );
      assert.isFalse(await exists(quoteConfigPda(mint)));
    });
  });

  /* ── graduation → migrate → AMM ─────────────────────────────────────────── */

  describe("graduation → migrate → the DEX routes the creator leg the same way", () => {
    /** `referrer` is the DEX's per-trade referrer account (D8). `null` is the
     *  `Referrer::None` arm and the user's own key is `Referrer::SelfReferral`
     *  — and `compute_fees` treats them the SAME, folding the 10 bps into the
     *  creator leg before the hour rule runs (`referrer != Referrer::Payable`).
     *  So the unreferred and self-referred specs below are numerically
     *  identical by construction, which is what makes self-referral worthless. */
    async function ammSwap(user: Keypair, amountIn: bigint, solToToken: boolean, o: { hook?: boolean; referrer?: PublicKey } = {}) {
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
      return send([ix], [user]);
    }
    /** `math::swap_out`: out = out_res × in / (in_res + in), floored. */
    const swapOut = (inRes: bigint, outRes: bigint, amountIn: bigint) => (outRes * amountIn) / (inRes + amountIn);
    /** The SwapEvent the DEX emitted in `logs`, decoded with the DEX's coder.
     *  Other programs' `Program data:` lines in the same transaction carry
     *  discriminators this coder does not know and decode to null, so the
     *  match is by discriminator. The name is matched case-insensitively and
     *  each field read by either spelling, for the reason measured in
     *  tests/marketing-allocation.test.ts: `Program` camel-cases the IDL. */
    function swapEventOf(logs: string[]) {
      const found = logs
        .filter((l) => l.startsWith("Program data: "))
        .map((l) => dex.coder.events.decode(l.slice("Program data: ".length)))
        .find((e) => e?.name.toLowerCase() === "swapevent");
      assert.ok(found, `SwapEvent was emitted — ${logs.length} log lines, tail:\n${logs.slice(-6).join("\n")}`);
      const d = found!.data as any;
      const f = (snake: string): bigint => big(d[snake] ?? d[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())]);
      return {
        amountIn: f("amount_in"),
        amountOut: f("amount_out"),
        creatorFee: f("creator_fee"),
        referralFee: f("referral_fee"),
        houseFee: f("house_fee"),
        lpFee: f("lp_fee"),
      };
    }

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
        const charged = solForCurve * 10_000n;
        void charged;
        const feeBase = (solForCurve * BigInt(BPS_DENOMINATOR) + BigInt(BPS_DENOMINATOR - TRADE_FEE_BPS) - 1n) / BigInt(BPS_DENOMINATOR - TRADE_FEE_BPS);
        legs += creatorLegOf(feeOf(feeBase));
      }
      const m = await lpAccount.market.fetch(marketPda(mint));
      assert.isTrue(big(m.realSolReserves) >= threshold, "graduatable");
      const grew = (await lamports(goldVaultPda(mint))) - vault0;
      assert.isTrue(grew >= legs - 12n && grew <= legs + 12n, `the vault grew by the legs (±1 lamport of gross-up rounding per buy): ${grew} vs ${legs}`);
      assert.equal((await fetchCfg(mint)).accounted, available(await lamports(goldVaultPda(mint))), "every leg was folded by the hook as it landed");
    });

    it("graduate → init_pool → migrate: the DEX guard admits the gold hook and seed_pool receives every reserved token", async () => {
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
        })
        .instruction();
      await withGoldHook(ix, mint, lpVaultTokenPda(mint), poolToken, lpVaultAuthPda(mint));
      await send([ix], [wallet]);
      const p = await dexAccount.pool.fetch(pool);
      assert.isTrue(p.graduated, "the pool is live");
      assert.equal(big(p.tokenReserves), lpTokens, "every reserved token reached the pool");
      assert.equal(p.creator.toBase58(), creator.publicKey.toBase58());
      assert.isTrue((await lpAccount.market.fetch(market)).migrated);
    });

    it("an AMM swap without the gold accounts is refused GoldAccountsMissing", async () => {
      await createAssociatedTokenAccountIdempotent(connection, rando, mint, rando.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      await expectFail(ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true, { hook: false }), "GoldAccountsMissing");
    });

    // ⚠️ THE UNREFERRED LEG IS THE WHOLE 0.50%, AND IT USED TO BE 0.40%.
    // `compute_fees` folded an absent referrer's 10 bps to HOUSE, which handed
    // Sigma 70 bps where its constant is 60 and left a Gold pool's holders 40
    // where the creator leg is 50. It folds to the creator leg now, and on a
    // Gold pool that leg IS the vault — so the vault is owed both slices.
    it("an AMM buy outside the hour routes the WHOLE 0.50% creator leg to the Gold vault; the pool creator receives nothing", async () => {
      assert.notEqual(hourOf(await chainNow()), (await fetchCfg(mint)).hourUtc, "the market's hour is far from the clock");
      const vault0 = await lamports(goldVaultPda(mint));
      const creator0 = await lamports(creator.publicKey);
      const p0 = await dexAccount.pool.fetch(poolPda(mint));
      const { logs } = await ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true);
      const p1 = await dexAccount.pool.fetch(poolPda(mint));
      const amountIn = BigInt(AMM_BUY_LAMPORTS);
      const leg = dexCreatorFullLegOf(amountIn);
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, leg, "the AMM's whole creator leg reached the vault");
      assert.equal(await lamports(creator.publicKey), creator0);
      // Outside the hour nothing is waived, so the event reports the full
      // amount_in and the leg it routed — the baseline the in-hour specs net from.
      const ev = swapEventOf(logs);
      assert.equal(ev.amountIn, amountIn, "SwapEvent.amount_in is the whole amount_in outside the hour");
      assert.equal(ev.creatorFee, leg, "SwapEvent.creator_fee is the whole leg that reached the vault");
      // The fold left `referral` at zero, so the pool keeps amount_in less the
      // creator leg (50) and House (60) — Sigma takes its constant, never more.
      const toPool = amountIn - leg - dexBps(amountIn, STD_HOUSE_FEE_BPS);
      assert.equal(big(p1.solReserves) - big(p0.solReserves), toPool, "the reserves saw the same lamports as on any pool");
      assert.equal((await fetchCfg(mint)).accounted, available(await lamports(goldVaultPda(mint))), "the hook folded the AMM leg as it landed");
    });

    describe("inside the hour on the AMM", () => {
      before(async () => {
        await setGoldHour(mint, creator, await settledHour());
      });
      after(async () => {
        await setGoldHour(mint, creator, FAR_HOUR);
      });

      // ⚠️ THE HOUR WAIVES 0.40%, AND THE VAULT IS NO LONGER UNCHANGED.
      // The hour waives the creator's OWN slice — `gold_hour_waiver` is
      // `split.creator` of the SOL leg, capped at what is charged — and the
      // team-wallet slice the unreferred fold just added to the leg is NOT
      // part of it (spec §3: "referral unchanged"). So the buyer keeps 40 bps
      // and the remaining 10 reaches the holders, exactly where the same trade
      // sends it outside the hour. This spec asserted a motionless vault while
      // the absent referrer's 10 bps went to House; that slice is the
      // creator leg's now, and on a Gold pool the creator leg is the vault.
      //
      // This makes the unreferred path NUMERICALLY IDENTICAL to the
      // self-referral specs below — same debit, same vault credit, same
      // event — which is the point of the fold: your own address buys nothing.
      it("an AMM buy inside the hour: the buyer keeps the 0.40% and the undelegated 0.10% reaches the vault", async () => {
        const vault0 = await lamports(goldVaultPda(mint));
        const buyer0 = await lamports(rando.publicKey);
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const { fee: txFee, logs } = await ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true);
        const p1 = await dexAccount.pool.fetch(poolPda(mint));
        const amountIn = BigInt(AMM_BUY_LAMPORTS);
        // What the hour did NOT waive: the whole leg less the creator's own slice.
        const toVault = dexCreatorFullLegOf(amountIn) - dexCreatorLegOf(amountIn);
        assert.equal((await lamports(goldVaultPda(mint))) - vault0, toVault, "the team-wallet slice the hour does not waive reached the holders");
        assert.equal(buyer0 - (await lamports(rando.publicKey)), amountIn - dexCreatorLegOf(amountIn) + txFee, "debited amount_in minus the creator's own leg");
        // The event reports what the buyer MOVED, as the launchpad's
        // TradeEvent and both EVM venues do: the indexer sums this field into
        // volume and prices the fill from it, and the waived leg never
        // changed hands. The event's own books then balance — amount_in less
        // the four fee legs is the principal that priced the fill.
        const ev = swapEventOf(logs);
        assert.equal(ev.amountIn, amountIn - dexCreatorLegOf(amountIn), "SwapEvent.amount_in is net of the waived 0.40%, not of the slice that was charged");
        assert.equal(ev.creatorFee, toVault, "SwapEvent.creator_fee is the unwaived slice that reached the vault");
        assert.equal(
          ev.amountIn - ev.creatorFee - ev.referralFee - ev.houseFee - ev.lpFee,
          amountIn - dexBps(amountIn, DEFAULT_DEX_FEE_BPS),
          "amount_in − Σ fee fields is the principal the fill was priced on"
        );
        // And the pool saw amount_in less the creator leg and House, whatever
        // the hour did — a waived slice never leaves the buyer, so it was never
        // the reserves' to begin with.
        const toPool = amountIn - dexCreatorFullLegOf(amountIn) - dexBps(amountIn, STD_HOUSE_FEE_BPS);
        assert.equal(big(p1.solReserves) - big(p0.solReserves), toPool, "the reserves saw the same lamports as any other referrer state");
      });

      // The sell-side twin of the buy above, and it moved for the same reason:
      // the hour waives the seller's own 0.40% out of the proceeds, and the
      // 0.10% the unreferred fold added to the leg is paid to the holders
      // rather than handed back.
      it("an AMM sell inside the hour: the seller receives trader_net PLUS the 0.40%, the undelegated 0.10% to the vault", async () => {
        const tokens = (await bal(ata(mint, rando.publicKey))) / 2n;
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const outGross = swapOut(big(p0.tokenReserves), big(p0.solReserves), tokens);
        const total = dexBps(outGross, DEFAULT_DEX_FEE_BPS);
        const leg = dexCreatorLegOf(outGross);
        const toVault = dexCreatorFullLegOf(outGross) - leg;
        const vault0 = await lamports(goldVaultPda(mint));
        const seller0 = await lamports(rando.publicKey);
        const { fee: txFee } = await ammSwap(rando, tokens, false);
        assert.equal((await lamports(goldVaultPda(mint))) - vault0, toVault, "the team-wallet slice the hour does not waive reached the holders");
        assert.equal((await lamports(rando.publicKey)) - seller0 + txFee, outGross - total + leg, "out_gross − total fee + the waived creator slice, not the fold too");
      });

      // The hour rule composed with the DEX's self-referral fold. Outside the
      // hour a trader who passes their own address has the 10 bps folded into
      // the creator leg, and on a Gold pool that whole leg lands in the vault
      // — the `Referrer` enum's promise that self-referral buys nothing. The
      // hour waives the creator's OWN 40 bps and nothing else (spec §3:
      // "referral unchanged"), so inside it the same trader is debited exactly
      // what a trader with no referrer is, and the folded 10 bps still reaches
      // the holders. This used to waive all 50, making your own address the
      // cheapest referrer state by 10 bps taken from the vault.
      //
      // Since the unreferred fold was reversed these two specs assert the SAME
      // NUMBERS as the two unreferred ones above, down to the lamport — `None`
      // and `SelfReferral` are one arm of `compute_fees`. That redundancy is
      // the property, not duplication to collapse: each spec reaches it by a
      // different account list, so they fail independently if the arms diverge.
      it("an AMM buy inside the hour by a self-referrer: debited amount_in − 0.40% like anyone, the folded 0.10% to the vault", async () => {
        const vault0 = await lamports(goldVaultPda(mint));
        const buyer0 = await lamports(rando.publicKey);
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const { fee: txFee, logs } = await ammSwap(rando, BigInt(AMM_BUY_LAMPORTS), true, { referrer: rando.publicKey });
        const p1 = await dexAccount.pool.fetch(poolPda(mint));
        const amountIn = BigInt(AMM_BUY_LAMPORTS);
        assert.equal((await lamports(goldVaultPda(mint))) - vault0, dexBps(amountIn, STD_REFERRAL_FEE_BPS), "the folded referral leg reached the vault, not the buyer");
        assert.equal(buyer0 - (await lamports(rando.publicKey)), amountIn - dexCreatorLegOf(amountIn) + txFee, "self-referral bought nothing: the same 0.40% back as no referrer");
        // The event nets exactly what the hour waived — the 40, never the
        // folded 10 — and reports the fold as the creator leg it rode in on.
        const ev = swapEventOf(logs);
        assert.equal(ev.amountIn, amountIn - dexCreatorLegOf(amountIn), "SwapEvent.amount_in nets the waived 0.40%, not the fold");
        assert.equal(ev.creatorFee, dexBps(amountIn, STD_REFERRAL_FEE_BPS), "SwapEvent.creator_fee is the folded 0.10% that reached the vault");
        // The fold moved 10 bps from House to the creator leg; the pool's
        // share is the same amount_in − 110 bps as with no referrer.
        const toPool = amountIn - dexCreatorLegOf(amountIn) - dexBps(amountIn, STD_HOUSE_FEE_BPS) - dexBps(amountIn, STD_REFERRAL_FEE_BPS);
        assert.equal(big(p1.solReserves) - big(p0.solReserves), toPool, "the reserves saw the same lamports as any other referrer state");
      });

      it("an AMM sell inside the hour by a self-referrer: proceeds + exactly the 0.40%, the folded 0.10% to the vault", async () => {
        const tokens = (await bal(ata(mint, rando.publicKey))) / 2n;
        const p0 = await dexAccount.pool.fetch(poolPda(mint));
        const outGross = swapOut(big(p0.tokenReserves), big(p0.solReserves), tokens);
        const total = dexBps(outGross, DEFAULT_DEX_FEE_BPS);
        const leg = dexCreatorLegOf(outGross);
        const vault0 = await lamports(goldVaultPda(mint));
        const seller0 = await lamports(rando.publicKey);
        const { fee: txFee } = await ammSwap(rando, tokens, false, { referrer: rando.publicKey });
        assert.equal((await lamports(goldVaultPda(mint))) - vault0, dexBps(outGross, STD_REFERRAL_FEE_BPS), "the folded referral leg reached the vault");
        assert.equal((await lamports(rando.publicKey)) - seller0 + txFee, outGross - total + leg, "out_gross − total fee + the creator's own leg, not the fold too");
      });
    });

    it("an AMM sell outside the hour routes the WHOLE creator leg to the vault", async () => {
      const tokens = (await bal(ata(mint, rando.publicKey))) / 2n;
      const p0 = await dexAccount.pool.fetch(poolPda(mint));
      const outGross = swapOut(big(p0.tokenReserves), big(p0.solReserves), tokens);
      const vault0 = await lamports(goldVaultPda(mint));
      await ammSwap(rando, tokens, false);
      // Both slices, as on the buy: nothing is waived outside the hour and the
      // fold leaves no referral leg for anyone else to be paid.
      assert.equal((await lamports(goldVaultPda(mint))) - vault0, dexCreatorFullLegOf(outGross));
    });
  });
});
