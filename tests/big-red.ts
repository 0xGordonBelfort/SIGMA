/**
 * Big Red Button V2 — Anchor integration tests.
 * Program under test: programs/sigma-launchpad (Big Red was merged in — Phase C, 2026-09-21).
 *
 * ── THE REAL DEX, NOT A MIRROR OF IT ───────────────────────────────────────
 * Big Red CPIs the DEX (seed_pool / swap / add_liquidity), and the DEX trusts
 * exactly one seed_pool caller: PDA([b"market", mint], LAUNCHPAD_PROGRAM_ID),
 * hardcoded so a compromised Config.authority cannot repoint it.
 *
 * That constraint is why a duplicate used to exist. While Big Red lived in a
 * fork with its own program id, the fork could not satisfy it, so the firing
 * tests ran against `programs/sigma-dex-testonly` — byte-identical to sigma-dex
 * except for a repointed LAUNCHPAD_PROGRAM_ID, deployed at the real DEX's
 * address using a copy of its keypair.
 *
 * ⚠️ BOTH THE FORK AND THE DUPLICATE ARE GONE (Phase C, 2026-09-21). Big Red is
 * in `sigma-launchpad` at the real launchpad id, which the REAL sigma-dex
 * already trusts — so these tests now deploy and exercise the program that
 * actually ships. A maintained duplicate is a silent-divergence generator: the
 * first time someone fixes one and forgets the other, the tests certify
 * behaviour that nothing deploys.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 *       npm run test:anchor            # accrual / config / reclaim
 *       npm run test:anchor:firing     # + graduate → migrate → execute_big_red
 *       npm run test:anchor:types      # tsc (tsx transpiles, it does not check)
 *
 * ⚠️ NOT `anchor test`. It starts the validator with `--bpf-program`, which
 * loads programs with NO upgrade authority, and `initialize_config` is gated on
 * `program_data.upgrade_authority_address == Some(payer.key())`. Every suite
 * then dies in its `before` hook with `Unauthorized` and ZERO tests run.
 * `scripts/test-localnet.sh` uses `--upgradeable-program <id> <so> <authority>`
 * instead and asserts the authority actually landed before running anything.
 *
 * ── SECURITY REVIEW 2026-11-01, AS THIS FILE SEES IT ────────────────────────
 * Ported alongside tests/fee-split.ts (272a99fb). What moved:
 *   · the creator's (dev's) fee leg is credited to the system-owned PDA
 *     ["fee_vault", creator] — under the LAUNCHPAD id on the curve, the DEX id
 *     on a swap — never to the wallet (H-1). Every buy / sell / swap here
 *     carries that vault in its remaining accounts or is refused
 *     FeeVaultMissing (launchpad 6103, DEX 6030). With Big Red ENABLED the dev
 *     cut goes to the Big Red pot instead, as before. A fresh vault's FIRST
 *     credit is topped up to the rent floor (M-1, `vault_rent_top_up`) — a
 *     buyer pays it on top of sol_in, a seller out of their proceeds.
 *   · the curve fee is CEILED (`curve::fee_cut`, L-2), `buy` needs
 *     min_tokens_out >= 1 (MinTokensOutZero), a sell worth 0 lamports is
 *     refused (SellWorthNothing).
 *   · `init_quote_config` refuses a quote mint with a live mint or freeze
 *     authority (M-2, `reject_hazardous_quote_mint`, QuoteMintHasAuthority) —
 *     the quote fixtures burn the authority after minting (`createQuoteMint`).
 *   · `Buy` carries `associated_token_program` as its 16th account: the handler
 *     creates `user_token` idempotently (the atomic create + buy).
 *
 * ── WHAT RUNNING THIS SUITE FOR THE FIRST TIME FOUND ────────────────────────
 * Until 2026-09-21 mocha, chai and ts-mocha were not installed in this checkout
 * at all, so these tests had never once executed. Four defects were sitting in
 * them, each of which looks exactly like working code in a diff:
 *
 *   1. `CREATOR_FEE_BPS = 45` against a program that says 50 — the assertion
 *      would have FAILED. Now pinned by scripts/verify-test-constants.ts, which
 *      runs in `verify:all` and needs no validator.
 *   2. `anchor.workspace.SigmaLaunchpadBigred` — a crate deleted in Phase C.
 *   3. The `buy` helper omitted `creator` (Buy ordinal 7, a pinned address, not
 *      a PDA, so Anchor cannot derive it). Four tests could not run.
 *   4. `market.bigRedAutoFired` — `Market` HAS NO BIG RED FIELDS. The read
 *      returned `undefined`, so `assert.isTrue(undefined)` could never pass.
 *      A fossil of the abandoned MARKET_LAYOUT_VERSION = 2 design.
 *
 * (2) was merge fallout. (1), (3) and (4) pre-dated it. None were visible to
 * a compiler, a linter, or `verify:all`.
 *
 * Two waves (mirrors the testing plan):
 *   • ACCRUAL / CONFIG / RECLAIM — touch only the launchpad. Run as-is:
 *         anchor test
 *   • FIRING (graduate → migrate → execute_big_red) — CPIs the DEX, so it needs
 *     sigma_dex deployed on the same validator. Enable with:
 *         BIGRED_FIRING=1 anchor test
 *     (Local validator airdrop is unlimited, so reaching the ~85 SOL graduation
 *     threshold is cheap.)
 * ────────────────────────────────────────────────────────────────────────────
 */
import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  PublicKey,
  Keypair,
  SystemProgram,
  LAMPORTS_PER_SOL,
  ComputeBudgetProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
  createAssociatedTokenAccountIdempotent,
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  mintTo,
  transfer,
  setAuthority,
  AuthorityType,
} from "@solana/spl-token";
import { assert } from "chai";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultMeta, feeVaultPda } from "./lib/fee-vaults";
import { buyToReach, ceilBps, floorBps, isLargeCap, lineSolReserves, mintSupply, sellToReach } from "./lib/dex-tier";

// Run the firing suites only when sigma_dex is deployed alongside (see header).
const RUN_FIRING = process.env.BIGRED_FIRING === "1";
const firingDescribe = RUN_FIRING ? describe : describe.skip;

const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);
const connection = provider.connection;

const launchpad = anchor.workspace.SigmaLaunchpad as Program<any>;
// DEX program handle (IDL + program id 3bEepHPc) — the REAL sigma-dex, which is
// also the bytecode the local validator loads. It trusts exactly one seed_pool
// caller, PDA([b"market", mint], LAUNCHPAD_PROGRAM_ID), and since Phase C that
// id is the merged sigma-launchpad these tests drive.
const dex = anchor.workspace.SigmaDex as Program<any>;

// Anchor's `AccountNamespace<any>` is not indexable by name — with an `any` IDL
// there is nothing for TS to map over, so `launchpad.account.market` is a type
// error even though it resolves fine at runtime. Route decoded-account reads
// through one narrow cast instead of sprinkling `as any` at five call sites.
// The `fetch` argument stays typed; only the DECODED SHAPE is `any`, which is
// honest — an `any` IDL cannot describe it.
type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;

// Fee constants mirrored from the program (programs/sigma-launchpad/src/constants.rs).
const TRADE_FEE_BPS = 130;
// ⚠️ WAS 45, AND THE PROGRAM SAYS 50. A pre-existing defect, not merge fallout:
// the assertion below reads "vault grew by exactly the 0.45% slice" while
// `split_trade_fee` credits 0.50%. It would FAIL if run, and was masked because
// these tests need a local validator and are not in `verify:all`. A test that
// asserts the wrong split is worse than no test — it invites someone to "fix"
// the program to match it.
const CREATOR_FEE_BPS = 50;
// `scripts/verify-test-constants.ts` pins each of these to its Rust source and
// fails `verify:all` if either side moves. BPS_DENOMINATOR is declared by three
// crates, so that one must be qualified — an unqualified mirror of a shared name
// would resolve to whichever file was walked last.
const BPS = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const MIN_MANUAL_REFIRE = 100_000_000; // 0.1 SOL — mirrors MIN_BIGRED_MANUAL_REFIRE_LAMPORTS

// Shared actors.
const keeper = LAUNCHPAD_CONFIG_AUTHORITY; // == launchpad config.authority (keeper path) — the ONE key every suite shares (tests/lib/launchpad-authority.ts)
// Both are address-pinned to the LIVE config in the root hook below: this file
// claims a singleton only when nobody has, and follows whoever did otherwise
// (the same guard tests/gold.ts, fee-split.ts, launch-referral.ts and
// bagwork.ts use so the files can share one validator in any order).
let treasury = Keypair.generate().publicKey;
let dexTreasury = Keypair.generate().publicKey;

// ── PDA helpers ─────────────────────────────────────────────────────────────
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, programId)[0];

const lpConfig = () => pda([seed("config")], launchpad.programId);
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], launchpad.programId);
const vaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], launchpad.programId);
const vaultAuthPda = (mint: PublicKey) =>
  pda([seed("vault"), mint.toBuffer(), seed("auth")], launchpad.programId);
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], launchpad.programId);
// ⚠️ THE BIG RED FIELDS ARE NOT ON `Market`, AND THAT IS THE DESIGN.
// They live in this sibling PDA so a Market written by either program stays
// byte-identical — see docs/market-layout-migration.md and the note on
// MARKET_LAYOUT_VERSION in constants.rs. `Market` has twenty fields and not one
// of them matches /big_red/.
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], launchpad.programId);
/** ["creator_handoff", mint] — `migrate`'s 20th account; holds a record only once the creator leg is handed to fee sharing. */
const creatorHandoffPda = (mint: PublicKey) => pda([seed("creator_handoff"), mint.toBuffer()], launchpad.programId);
// ── Phase I quote PDAs ──
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], launchpad.programId);
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()], launchpad.programId);
const bigRedQuoteVaultPda = (mint: PublicKey) =>
  pda([seed("bigred_vault"), mint.toBuffer()], launchpad.programId);
const contributionPda = (market: PublicKey, user: PublicKey) =>
  pda([seed("contribution"), market.toBuffer(), user.toBuffer()], launchpad.programId);

const dexConfig = () => pda([seed("config")], dex.programId);
const poolPda = (mint: PublicKey) => pda([seed("pool"), mint.toBuffer()], dex.programId);
const lpMintPda = (mint: PublicKey) => pda([seed("lp_mint"), mint.toBuffer()], dex.programId);

// ── small utilities ─────────────────────────────────────────────────────────
const sol = (n: number) => new BN(n * LAMPORTS_PER_SOL);

async function airdrop(pubkey: PublicKey, amountSol: number) {
  const sig = await connection.requestAirdrop(pubkey, amountSol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

async function tokenBal(ata: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, ata)).amount;
  } catch {
    return 0n;
  }
}

const ataOf = (mint: PublicKey, owner: PublicKey, allowOffCurve = false) =>
  getAssociatedTokenAddressSync(mint, owner, allowOffCurve);

// ── review 2026-11-01 helpers (the tests/fee-split.ts shape) ─────────────────
/** The rent-exempt floor of a 0-byte account — what a fresh fee vault's FIRST
 *  credit is topped up to (review 2026-11-01, M-1; lib.rs `vault_rent_top_up`). */
const rentFloor = async () => BigInt(await connection.getMinimumBalanceForRentExemption(0));
/** `vault_rent_top_up`: what a credit of `amount` into a vault holding `before`
 *  must add so it ends rent-exempt — non-zero only on a fresh vault's first
 *  small credits; `claim_fee_vault` always leaves the floor. */
const topUpOf = (floor: bigint, before: bigint, amount: bigint) =>
  amount > 0n && floor > before + amount ? floor - before - amount : 0n;
/** A recipient's ["fee_vault", recipient] — the launchpad's by default, the
 *  DEX's for a swap (lib.rs `fee_vault_address` / sigma-dex `dex_fee_vault_address`). */
const vaultOf = (recipient: PublicKey, programId: PublicKey = launchpad.programId) =>
  feeVaultPda(recipient, programId);
/** curve::fee_cut — CEILED since the 2026-11-01 review (L-2): no non-zero
 *  trade is fee-free. Exact on every 10-SOL figure in this file. */
const feeOf = (amount: bigint) => (amount * BigInt(TRADE_FEE_BPS) + BigInt(BPS) - 1n) / BigInt(BPS);

/** A pair asset `init_quote_config` will ADMIT. Review 2026-11-01 (M-2):
 *  `reject_hazardous_quote_mint` (lib.rs ~5407) refuses a quote mint whose
 *  issuer can still mint or freeze — QuoteMintHasAuthority (6110) — so the
 *  fixture mints its whole supply to the provider wallet's ATA first and then
 *  burns the mint authority (it never had a freeze authority). `fundQuote`
 *  hands the asset out of that faucet from then on. */
async function createQuoteMint(decimals = 9, supply = 1_000_000_000_000_000n): Promise<PublicKey> {
  const payer = (provider.wallet as any).payer as Keypair;
  const quoteMint = await createMint(connection, payer, payer.publicKey, null, decimals);
  const faucet = await createAssociatedTokenAccountIdempotent(connection, payer, quoteMint, payer.publicKey);
  await mintTo(connection, payer, quoteMint, faucet, payer.publicKey, supply);
  await setAuthority(connection, payer, quoteMint, payer.publicKey, AuthorityType.MintTokens, null);
  return quoteMint;
}

/** Hand `amount` raw units of a `createQuoteMint` asset to `dest` — a transfer
 *  out of the provider wallet's faucet ATA, since the mint authority is gone. */
async function fundQuote(quoteMint: PublicKey, dest: PublicKey, amount: number | bigint) {
  const payer = (provider.wallet as any).payer as Keypair;
  return transfer(connection, payer, ataOf(quoteMint, payer.publicKey), dest, payer.publicKey, amount);
}

// ── flow helpers ────────────────────────────────────────────────────────────

/** Fresh FairLaunch market (the only mode Big Red supports). */
async function createLaunch(creator: Keypair, delaySeconds = 0) {
  const mint = Keypair.generate();
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0), delaySeconds)
    .accountsPartial({
      config: lpConfig(),
      market: marketPda(mint.publicKey),
      mint: mint.publicKey,
      vaultToken: vaultTokenPda(mint.publicKey),
      vault: vaultAuthPda(mint.publicKey),
      creator: creator.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([creator, mint])
    .rpc();
  return mint.publicKey;
}

async function configureBigRed(
  creator: Keypair,
  mint: PublicKey,
  enabled: boolean,
  buybackBps: number,
  targetSol: BN
) {
  return launchpad.methods
    .configureBigRed(enabled, buybackBps, targetSol)
    .accountsPartial({
      market: marketPda(mint),
      bigRedVault: bigRedVaultPda(mint),
      creator: creator.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([creator])
    .rpc();
}

/** One curve buy. Creates the buyer's token ATA if needed, passes the Big Red vault.
 *
 *  ⚠️ `creator` WAS MISSING HERE, and it is not optional. Buy ordinal 7 is
 *  `creator`, pinned by `address = market.creator` — a pinned address is NOT a
 *  PDA, so Anchor's client cannot derive it and `accountsPartial` threw
 *  "Account `creator` not provided" on every buy. That took out four tests: the
 *  two accrual cases, both reclaim cases, and (through `buyUntilGraduatable`)
 *  every firing test downstream. A third pre-existing defect in this file,
 *  found the first time the suite was ever executed — see the note on
 *  CREATOR_FEE_BPS above and the runner note in the header.
 *
 *  It is read off the Market rather than passed in, so it cannot drift from the
 *  launch it belongs to. `big_red_state` (ordinal 10) is left to Anchor: it IS
 *  a PDA over ["bigred_state", market.mint] and resolves from account data. */
async function buy(buyer: Keypair, mint: PublicKey, solIn: BN) {
  const userToken = await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey);
  const market = marketPda(mint);
  const { creator } = await lpAccount.market.fetch(market);
  return launchpad.methods
    .buy(solIn, new BN(1), [])
    .accountsPartial({
      config: lpConfig(),
      market,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      user: buyer.publicKey,
      userToken,
      treasury,
      creator,
      contribution: contributionPda(market, buyer.publicKey),
      bigRedVault: bigRedVaultPda(mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      // The appended Token-2022 slot. Optional ON CHAIN — the program falls
      // back to the unchecked legacy transfer without it — but Anchor's TS
      // client will not omit an account it cannot resolve, and these tests are
      // a NEW client, so they pass it and exercise `transfer_checked`.
      mint,
    })
    // Review 2026-11-01: the creator leg lands in ["fee_vault", creator]
    // (launchpad id), never the wallet — FeeVaultMissing without it.
    .remainingAccounts([feeVaultMeta(creator, launchpad.programId)])
    .signers([buyer])
    .rpc();
}

/** Buy in 10-SOL steps until the curve reaches the graduation threshold. */
async function buyUntilGraduatable(buyer: Keypair, mint: PublicKey) {
  const cfg = await lpAccount.config.fetch(lpConfig());
  const threshold = new BN(cfg.graduationSolThreshold);
  for (let i = 0; i < 12; i++) {
    const m = await lpAccount.market.fetch(marketPda(mint));
    if (new BN(m.realSolReserves).gte(threshold)) return;
    await buy(buyer, mint, sol(10));
  }
}

/** graduate → init_pool → migrate, leaving a graduated DEX pool ready to fire. */
async function graduateAndMigrate(payer: Keypair, mint: PublicKey) {
  const market = marketPda(mint);
  await launchpad.methods
    .graduate()
    .accountsPartial({
      config: lpConfig(), market, treasury, signer: payer.publicKey,
      // Phase I quote accounts — NULL on a SOL market. `quote_config` is
      // required and seeds-bound so Anchor derives it; these four are Optional
      // and Anchor's client needs them stated explicitly.
      marketQuoteVault: null,
      treasuryQuote: null,
      quoteMint: null,
      quoteTokenProgram: null,
    })
    .signers([payer])
    .rpc();

  const pool = poolPda(mint);
  const poolToken = ataOf(mint, pool, true);
  await dex.methods
    .initPool()
    .accountsPartial({
      config: dexConfig(),
      pool,
      tokenMint: mint,
      lpMint: lpMintPda(mint),
      poolToken,
      payer: payer.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([payer])
    .rpc();

  await launchpad.methods
    .migrate()
    .accountsPartial({
      config: lpConfig(),
      market,
      mint,
      vault: vaultAuthPda(mint),
      vaultToken: vaultTokenPda(mint),
      dexProgram: dex.programId,
      dexConfig: dexConfig(),
      pool,
      poolToken,
      tokenProgram: TOKEN_PROGRAM_ID,
          // Phase I quote accounts. NULL on a SOL market — `quote_config` and
      // `pool_quote` are required-and-seeds-bound so Anchor derives them, but
      // these four are Optional and Anchor's client needs them stated. The
      // SOL path is unchanged on chain; only the account list grew.
      marketQuoteVault: null,
      poolQuoteVault: null,
      quoteMint: null,
      quoteTokenProgram: null,
      // Rent payer for the PoolQuote pair. Unused on the SOL path — nothing is
      // initialised — but the ordinal is unconditional.
      payer: provider.wallet.publicKey,
      systemProgram: SystemProgram.programId,
      // Migrate::treasury, APPENDED LAST (review 2026-11-01): the migration-fee
      // recipient, pinned to config.platform_treasury.
      treasury,
      // Migrate::creator_handoff, APPENDED LAST (fee sharing, 2026-11-15): the
      // ["creator_handoff", mint] slot — empty unless the creator leg was handed over.
      creatorHandoff: creatorHandoffPda(mint),
    })
    .rpc();
}

/** Full execute_big_red account set, with optional overrides for negative tests. */
function execAccounts(
  mint: PublicKey,
  creator: PublicKey,
  cranker: PublicKey,
  overrides: Record<string, PublicKey> = {}
) {
  const pool = poolPda(mint);
  return {
    config: lpConfig(),
    market: marketPda(mint),
    mint,
    creator,
    bigRedVault: bigRedVaultPda(mint),
    cranker,
    dexProgram: dex.programId,
    dexConfig: dexConfig(),
    pool,
    poolToken: ataOf(mint, pool, true),
    lpMint: lpMintPda(mint),
    dexTreasury,
    creatorToken: ataOf(mint, creator),
    vaultToken: ataOf(mint, bigRedVaultPda(mint), true),
    vaultLp: ataOf(lpMintPda(mint), bigRedVaultPda(mint), true),
    creatorLp: ataOf(lpMintPda(mint), creator),
    tokenProgram: TOKEN_PROGRAM_ID,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
    // Phase I quote accounts. NULL on a SOL market: `poolQuote` and
    // `quoteConfig` are required-and-seeds-bound so Anchor derives them, but
    // these seven are Optional and Anchor's client needs them STATED — a
    // missing optional is "Account `poolQuoteVault` not provided", not a
    // silent default. Same caller cost migrate paid.
    bigRedQuoteVault: null,
    poolQuoteVault: null,
    quoteMint: null,
    dexTreasuryQuote: null,
    creatorQuote: null,
    referrerQuote: null,
    quoteTokenProgram: null,
    ...overrides,
  };
}

/** Call execute_big_red as `cranker`, with the compute budget bumped for 3 CPIs. */
async function executeBigRed(cranker: Keypair, mint: PublicKey, creator: PublicKey) {
  return launchpad.methods
    .executeBigRed()
    .accountsPartial(execAccounts(mint, creator, cranker.publicKey))
    // Review 2026-11-01: the inner DEX swaps pay the creator leg into
    // ["fee_vault", creator] under the DEX id (FeeVaultMissing, DEX 6030).
    .remainingAccounts([feeVaultMeta(creator, dex.programId)])
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
    .signers([cranker])
    .rpc();
}

/** Same call but with adversarial account overrides (and an explicit signer). */
async function executeBigRedRaw(
  signer: Keypair,
  mint: PublicKey,
  creator: PublicKey,
  overrides: Record<string, PublicKey>
) {
  return launchpad.methods
    .executeBigRed()
    .accountsPartial(execAccounts(mint, creator, signer.publicKey, overrides))
    .remainingAccounts([feeVaultMeta(creator, dex.programId)])
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
    .signers([signer])
    .rpc();
}

async function expectReject(p: Promise<unknown>, label: string) {
  let threw = false;
  try {
    await p;
  } catch {
    threw = true;
  }
  assert.isTrue(threw, label);
}

// ── one-time program config ──────────────────────────────────────────────────
before(async () => {
  // Ensure the provider wallet (config payer) and keeper are funded on the fresh validator.
  await airdrop(provider.wallet.publicKey, 100);
  await airdrop(keeper.publicKey, 5);

  // Singletons — claimed only when nobody has. Mocha runs every file's root
  // hooks before any test, so in a multi-file run whichever file is listed
  // first owns them; an unconditional `initializeConfig` here fails the whole
  // run with "account already in use" (combined run, 2026-11-07).
  if (!(await exists(lpConfig()))) {
    await launchpad.methods
      .initializeConfig(keeper.publicKey, treasury, TRADE_FEE_BPS, 0)
      .accountsPartial({
        config: lpConfig(),
        payer: provider.wallet.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  if (!(await exists(dexConfig()))) {
    await dex.methods
      .initializeConfig(keeper.publicKey, dexTreasury, 125)
      .accountsPartial({
        config: dexConfig(),
        payer: provider.wallet.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  // FOLLOW WHOEVER OWNS THE SINGLETONS. Every house figure below is a delta on
  // these addresses, and `keeper` (tests/lib/launchpad-authority.ts) is the one
  // authority key every suite shares, so the keeper-only paths still sign.
  const lpCfg = await lpAccount.config.fetch(lpConfig());
  assert.equal(lpCfg.tradeFeeBps, TRADE_FEE_BPS, "the live launchpad fee must be the 130 bps this file's numbers assume");
  assert.isTrue(
    new PublicKey(lpCfg.authority).equals(keeper.publicKey),
    "the live launchpad authority must be the shared keeper key (tests/lib/launchpad-authority.ts)"
  );
  treasury = new PublicKey(lpCfg.platformTreasury);
  const dexCfg = await dexAccount.config.fetch(dexConfig());
  dexTreasury = new PublicKey(dexCfg.treasury);
});

async function exists(addr: PublicKey) {
  return (await connection.getAccountInfo(addr, "confirmed")) !== null;
}

// ═══════════════════════════════════════════════════════════════════════════
// WAVE 1 — accrual / config / reclaim (launchpad only, no DEX involved)
// ═══════════════════════════════════════════════════════════════════════════
describe("Big Red V2 — accrual, config & reclaim", () => {
  it("redirects exactly the 0.50% creator slice into the vault on a buy", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 5);
    await airdrop(buyer.publicKey, 30);

    const mint = await createLaunch(creator);
    await configureBigRed(creator, mint, true, 7000, sol(1));

    const vault = bigRedVaultPda(mint);
    const before = await connection.getBalance(vault);

    // ⚠️ PAST THE SNIPE WINDOW, DELIBERATELY. S1 charges a decaying fee on the
    // first SNIPE_FEE_WINDOW_SECONDS of a market, cut from the gross BEFORE the
    // trade fee — so inside it the creator's 0.50% is 0.50% of what survives
    // the tax, not of `solIn`. This spec measures the REDIRECT, not the fee
    // schedule; when the fee landed it read 25,250,000 against the expected
    // 50,000,000, which is 0.50% x the 4,950 bps tier exactly. The assertion
    // below is unchanged — only the clock is.
    await new Promise((r) => setTimeout(r, 4200));

    const solIn = sol(10);
    await buy(buyer, mint, solIn);

    const after = await connection.getBalance(vault);
    const expectedSlice = solIn.muln(CREATOR_FEE_BPS).divn(BPS).toNumber();
    assert.equal(after - before, expectedSlice, "vault grew by exactly the 0.50% slice");
  });

  it("disabled market: nothing accrues to the vault (baseline byte-identical)", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 5);
    await airdrop(buyer.publicKey, 30);

    const mint = await createLaunch(creator); // never configured → disabled
    await buy(buyer, mint, sol(10));

    // Vault PDA was never funded; balance stays 0.
    assert.equal(await connection.getBalance(bigRedVaultPda(mint)), 0);
  });

  it("rejects configure from a non-creator (has_one)", async () => {
    const creator = Keypair.generate();
    const stranger = Keypair.generate();
    await airdrop(creator.publicKey, 5);
    await airdrop(stranger.publicKey, 5);
    const mint = await createLaunch(creator);

    let threw = false;
    try {
      await configureBigRed(stranger, mint, true, 5000, sol(1));
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "stranger must not be able to configure Big Red");
  });

  it("reclaim returns the pot to the creator while disabled / not graduated", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 5);
    await airdrop(buyer.publicKey, 30);

    const mint = await createLaunch(creator);
    await configureBigRed(creator, mint, true, 7000, sol(1));
    await buy(buyer, mint, sol(10));
    await configureBigRed(creator, mint, false, 7000, sol(1)); // disable → reclaimable

    const creatorBefore = await connection.getBalance(creator.publicKey);
    await reclaimBigRed(creator, mint, false);
    const creatorAfter = await connection.getBalance(creator.publicKey);
    assert.isAbove(creatorAfter, creatorBefore, "creator recovered the vault pot");
  });

  it("reclaim works on a graduated-but-not-migrated launch (#2 — !migrated gate)", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 5);
    await airdrop(buyer.publicKey, 150);

    const mint = await createLaunch(creator);
    await configureBigRed(creator, mint, true, 7000, sol(1));
    await buyUntilGraduatable(buyer, mint);
    // graduate WITHOUT migrate → status=Graduated, migrated=false, still enabled.
    await launchpad.methods
      .graduate()
      .accountsPartial({
        config: lpConfig(), market: marketPda(mint), treasury, signer: buyer.publicKey,
      // Phase I quote accounts — NULL on a SOL market. `quote_config` is
      // required and seeds-bound so Anchor derives it; these four are Optional
      // and Anchor's client needs them stated explicitly.
      marketQuoteVault: null,
      treasuryQuote: null,
      quoteMint: null,
      quoteTokenProgram: null,
      })
      .signers([buyer])
      .rpc();

    // Old gate (enabled && Graduated) would block; the new !migrated disjunct allows it.
    const before = await connection.getBalance(creator.publicKey);
    await reclaimBigRed(creator, mint, false);
    assert.isAbove(await connection.getBalance(creator.publicKey), before, "reclaimed without the disable dance");
  });

  // ── STAGE 2: THE COMPATIBILITY WINDOW IS CLOSED, AND THAT IS ASSERTED ────
  // In stage 1 this test proved the OPPOSITE: a client that omitted the appended
  // mint still bought, via `allow-missing-optionals`. Stage 2 made the slot
  // required and removed that feature, so the same transaction must now be
  // REJECTED. Inverting the assertion rather than deleting the test is the
  // point — it is the only thing that proves the window actually closed, rather
  // than that nobody happens to be sending the old shape any more.
  it("STAGE 2: a pre-upgrade client that omits the mint is now REJECTED — the current client sends 16 accounts (associated_token_program appended for the handler's idempotent user_token create)", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const mint = await createLaunch(creator);
    const buyer = Keypair.generate();
    await airdrop(buyer.publicKey, 20);

    const market = marketPda(mint);
    const userToken = await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey);
    const { creator: mktCreator } = await lpAccount.market.fetch(market);

    const ix = await launchpad.methods
      .buy(sol(1), new BN(1), [])
      .accountsPartial({
        config: lpConfig(),
        market,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        user: buyer.publicKey,
        userToken,
        treasury,
        creator: mktCreator,
        contribution: contributionPda(market, buyer.publicKey),
        bigRedVault: bigRedVaultPda(mint),
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        mint,
      })
      .instruction();

    // 16 since `associated_token_program` was appended (lib.rs `Buy`, the slot
    // after `quote_config`): the handler now creates `user_token` idempotently
    // through it, so a first buy needs no separate create-ATA instruction.
    // ... token_program, system_program, mint, quote_config,
    // associated_token_program. Both appends landed AFTER the last slot of the
    // day, so no pre-existing ordinal moved. (Was 15 before that append.)
    assert.equal(ix.keys.length, 16, "the current client sends 16 accounts");

    // 3005 = AccountNotEnoughKeys. Asserting the CODE, not just that it threw:
    // any bug that made buy fail for an unrelated reason would otherwise pass
    // this test and be read as proof the window closed.
    const truncatedMustFail = async (n: number, what: string) => {
      const short = await launchpad.methods
        .buy(sol(1), new BN(1), [])
        .accountsPartial({
          config: lpConfig(), market, vaultToken: vaultTokenPda(mint),
          vault: vaultAuthPda(mint), user: buyer.publicKey, userToken,
          treasury, creator: mktCreator,
          contribution: contributionPda(market, buyer.publicKey),
          bigRedVault: bigRedVaultPda(mint), tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId, mint,
        })
        .instruction();
      short.keys = short.keys.slice(0, n);
      let err: any = null;
      try {
        await provider.sendAndConfirm!(new anchor.web3.Transaction().add(short), [buyer]);
      } catch (e) {
        err = e;
      }
      assert.isNotNull(err, `a ${n}-account buy must not succeed (${what})`);
      assert.match(
        String(err),
        /AccountNotEnoughKeys|3005|0xbbd/,
        `must fail specifically because ${what}`
      );
    };

    // ⚠️ THE 14-CASE IS THE GATE'S OWN BYPASS TEST.
    // `quote_config` is what stops `buy` crediting lamports to a
    // quote-denominated curve. A caller who simply stops sending the last
    // account would walk straight past it — so Anchor rejecting the short
    // account list is not incidental, it is the reason the slot can be
    // REQUIRED rather than Option<>. Proven here, not assumed. The 15-case is
    // the newest append: a client built before `associated_token_program`
    // rode along is refused the same way, not served a legacy path.
    await truncatedMustFail(15, "the associated_token_program slot is missing");
    await truncatedMustFail(14, "the quote_config gate is missing");
    await truncatedMustFail(13, "the mint account is missing");
  });

  it("update_config rejects trade_fee_bps below the creator slice (#5)", async () => {
    await expectReject(
      launchpad.methods
        .updateConfig(null, 30, null, null)
        .accountsPartial({ config: lpConfig(), authority: keeper.publicKey })
        .signers([keeper])
        .rpc(),
      "trade_fee_bps below CREATOR_FEE_BPS must be rejected"
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// WAVE 2 — end-to-end firing (needs sigma_dex on the validator; BIGRED_FIRING=1)
// ═══════════════════════════════════════════════════════════════════════════
firingDescribe("Big Red V2 — end-to-end firing", () => {
  it("HAPPY PATH: accrue → graduate → migrate → AUTO fire delivers to the creator", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    const cranker = Keypair.generate(); // random, permissionless AUTO cranker
    await airdrop(creator.publicKey, 5);
    await airdrop(buyer.publicKey, 150);
    await airdrop(cranker.publicKey, 5);

    // 1. launch + opt in (70% buyback / 30% liquidity, low target so AUTO arms post-migrate)
    const mint = await createLaunch(creator);
    await configureBigRed(creator, mint, true, 7000, sol(1));

    // 2. accrue the creator slice across the curve, up to graduation
    await buyUntilGraduatable(buyer, mint);
    const potBefore = await connection.getBalance(bigRedVaultPda(mint));
    assert.isAbove(potBefore, 0, "vault accrued a pot from the curve");

    // 3. graduate + seed the DEX pool
    await graduateAndMigrate(cranker, mint);
    const pool = await dexAccount.pool.fetch(poolPda(mint));
    assert.isTrue(pool.graduated, "pool graduated");
    assert.isTrue(new PublicKey(pool.creator).equals(creator.publicKey), "pool.creator == launch creator");

    // 4. AUTO fire by a random cranker
    const creatorTok = ataOf(mint, creator.publicKey);
    const creatorLp = ataOf(lpMintPda(mint), creator.publicKey);
    await executeBigRed(cranker, mint, creator.publicKey);

    // 5. assert the split landed with the CREATOR, and the one-shot latched
    assert.isAbove(Number(await tokenBal(creatorTok)), 0, "LEG A bought tokens → creator");
    assert.isAbove(Number(await tokenBal(creatorLp)), 0, "LEG B LP → creator");
    // ⚠️ WAS `market.bigRedAutoFired`, WHICH DOES NOT EXIST. `Market` carries no
    // Big Red fields at all, so this read returned `undefined` and
    // `assert.isTrue(undefined)` could never have passed — the assertion was
    // structurally incapable of succeeding, not merely wrong. It is a fossil of
    // the layout that was briefly tried (MARKET_LAYOUT_VERSION = 2, Market
    // 190 → 202 bytes) and reverted to the sibling-PDA design; the test was
    // never moved back. Fourth pre-existing defect found by running this suite.
    const brs = await lpAccount.bigRedState.fetch(bigRedStatePda(mint));
    assert.isTrue(brs.autoFired, "AUTO one-shot latch set on BigRedState");
  });

  it("AUTO fires at most once — a second permissionless crank is rejected", async () => {
    const { mint, creator } = await freshFiredReady(7000);
    const cranker = Keypair.generate();
    await airdrop(cranker.publicKey, 5);

    await executeBigRed(cranker, mint, creator.publicKey); // first AUTO ok
    let threw = false;
    try {
      await executeBigRed(cranker, mint, creator.publicKey); // latched → falls to manual-auth → Unauthorized
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "second permissionless AUTO must be rejected");
  });

  it("MANUAL fires repeatedly for the creator; a stranger is rejected", async () => {
    // target = 0 → AUTO disabled, so every fire is the MANUAL (creator/keeper) path.
    const { mint, creator } = await freshFiredReady(7000, new BN(0));
    await executeBigRed(creator, mint, creator.publicKey); // manual fire #1 (creator == keeper)

    // Refill and fire again MANUALLY (creator). top_up keeps the pot above MIN_MANUAL_REFIRE.
    await topUp(creator, mint, new BN(MIN_MANUAL_REFIRE * 2));
    await executeBigRed(creator, mint, creator.publicKey); // manual fire #2

    // A stranger cannot manual-fire.
    const stranger = Keypair.generate();
    await airdrop(stranger.publicKey, 5);
    await topUp(stranger, mint, new BN(MIN_MANUAL_REFIRE * 2));
    let threw = false;
    try {
      await executeBigRed(stranger, mint, creator.publicKey);
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "stranger manual fire must be rejected");
  });

  it("SPLIT: buyback_bps = 10000 → tokens only, no LP", async () => {
    const { mint, creator } = await freshFiredReady(10_000);
    const cranker = Keypair.generate();
    await airdrop(cranker.publicKey, 5);
    await executeBigRed(cranker, mint, creator.publicKey);
    assert.isAbove(Number(await tokenBal(ataOf(mint, creator.publicKey))), 0, "got tokens");
    assert.equal(Number(await tokenBal(ataOf(lpMintPda(mint), creator.publicKey))), 0, "no LP at 100% buyback");
  });

  it("SPLIT: buyback_bps = 0 → LP only, no buyback tokens", async () => {
    const { mint, creator } = await freshFiredReady(0);
    const cranker = Keypair.generate();
    await airdrop(cranker.publicKey, 5);
    await executeBigRed(cranker, mint, creator.publicKey);
    assert.isAbove(Number(await tokenBal(ataOf(lpMintPda(mint), creator.publicKey))), 0, "got LP");
    assert.equal(
      Number(await tokenBal(ataOf(mint, creator.publicKey))),
      0,
      "LEG A skipped at 0% buyback → no buyback tokens"
    );
  });

  it("SIZE CAP: a large top_up only deploys ~0.5% of pool depth per fire (rest carries forward)", async () => {
    const { mint, creator } = await freshFiredReady(7000);
    const cranker = Keypair.generate();
    await airdrop(cranker.publicKey, 25); // enough to fund a 20-SOL top_up
    await topUp(cranker, mint, sol(20)); // pot >> 0.5% of pool depth
    const vault = bigRedVaultPda(mint);
    const before = await connection.getBalance(vault);
    await executeBigRed(cranker, mint, creator.publicKey);
    const after = await connection.getBalance(vault);
    const pool = await dexAccount.pool.fetch(poolPda(mint));
    const cap = new BN(pool.solReserves).muln(50).divn(BPS).toNumber(); // 0.5%
    assert.isAtMost(before - after, cap + 50_000, "fire deployed at most the depth cap");
    assert.isAbove(after, 0, "remainder carried forward in the vault");
  });

  it("reclaim sweeps SPL token residue out of the vault after a fire (#1)", async () => {
    const { mint, creator } = await freshFiredReady(7000);
    const cranker = Keypair.generate();
    await airdrop(cranker.publicKey, 5);
    await executeBigRed(cranker, mint, creator.publicKey); // AUTO fires (latches); LEG B may leave surplus tokens in the vault

    // Disable to make the vault reclaimable. target_sol MUST be 0 here — the AUTO
    // latch is set, so configure rejects a non-zero target (BigRedAutoAlreadyFired).
    await configureBigRed(creator, mint, false, 7000, new BN(0));
    await reclaimBigRed(creator, mint, true); // sweep SOL + token residue

    const vaultTok = ataOf(mint, bigRedVaultPda(mint), true);
    assert.equal(Number(await tokenBal(vaultTok)), 0, "vault token residue swept to the creator");
  });

  describe("NEGATIVE — output redirection & account substitution are closed", () => {
    it("cranker cannot redirect LEG A tokens to their own ATA", async () => {
      const { mint, creator } = await freshFiredReady(7000);
      const attacker = Keypair.generate();
      await airdrop(attacker.publicKey, 5);
      await expectReject(
        executeBigRedRaw(attacker, mint, creator.publicKey, {
          creatorToken: ataOf(mint, attacker.publicKey), // ← not the creator's ATA
        }),
        "redirected creator_token must be rejected (associated_token::authority = creator)"
      );
    });

    it("cranker cannot redirect LEG B LP to their own ATA", async () => {
      const { mint, creator } = await freshFiredReady(7000);
      const attacker = Keypair.generate();
      await airdrop(attacker.publicKey, 5);
      await expectReject(
        executeBigRedRaw(attacker, mint, creator.publicKey, {
          creatorLp: ataOf(lpMintPda(mint), attacker.publicKey), // ← not the creator's LP ATA
        }),
        "redirected creator_lp must be rejected"
      );
    });

    it("rejects a pool not derived from market.mint (seed binding)", async () => {
      const { mint, creator } = await freshFiredReady(7000);
      const cranker = Keypair.generate();
      await airdrop(cranker.publicKey, 5);
      await expectReject(
        executeBigRedRaw(cranker, mint, creator.publicKey, {
          pool: poolPda(Keypair.generate().publicKey), // pool for a different mint
        }),
        "a pool bound to a different mint must be rejected"
      );
    });

    it("rejects a Big Red vault not derived from market.mint", async () => {
      const { mint, creator } = await freshFiredReady(7000);
      const cranker = Keypair.generate();
      await airdrop(cranker.publicKey, 5);
      await expectReject(
        executeBigRedRaw(cranker, mint, creator.publicKey, {
          bigRedVault: bigRedVaultPda(Keypair.generate().publicKey),
        }),
        "a vault bound to a different mint must be rejected"
      );
    });

    // NOTE: the `require!(deployed)` no-op-fire guard is intentionally NOT tested:
    // MIN_BIGRED_POT (0.01) and MIN_MANUAL_REFIRE (0.1) both far exceed 2×MIN_BUY
    // (0.002), so any fire that clears the pot floor deploys at least one leg.
    // It's defensive depth, unreachable through normal config.
  });

  // ⚠️ THE "LARGE-tier gate" SPEC THAT SAT HERE MOVED, AND HOW IT REACHED THE
  // LARGE TIER IS WHY. It called `set_pool_tier(true)` — an authority flipping
  // a stored flag. The DEX no longer prices anything off that flag: the tier
  // is computed on every swap from the pool's reserves and the mint's supply,
  // and `set_pool_tier` refuses (TierIsReserveDerived, 6034). The gate is now
  // proven on BOTH sides of the line, on a pool that was BOUGHT across it, in
  // "the fee tier is DERIVED FROM THE RESERVES" below.
});

// ── firing-suite helpers ─────────────────────────────────────────────────────

/** Reclaim the vault to the creator. withSpl=true also sweeps the token residue. */
async function reclaimBigRed(creator: Keypair, mint: PublicKey, withSpl: boolean) {
  const vault = bigRedVaultPda(mint);
  return launchpad.methods
    .reclaimBigRed()
    .accountsPartial({
      market: marketPda(mint),
      mint,
      bigRedVault: vault,
      creator: creator.publicKey,
      vaultToken: withSpl ? ataOf(mint, vault, true) : null,
      creatorToken: withSpl ? ataOf(mint, creator.publicKey) : null,
      vaultLp: null,
      creatorLp: null,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      // The LP-mint slot the original plan missed: reclaim sweeps TWO mints.
      // STILL OPTIONAL after stage 2, deliberately — these calls pass neither
      // vaultLp nor creatorLp, so the LP leg does not run and there is nothing
      // to check decimals against. On a launch that never graduated the DEX has
      // not created an LP mint at all, so passing its PDA would fail with
      // AccountNotInitialized on a perfectly legitimate reclaim.
      lpMint: null,
      // Phase I quote leg. `quote_config` is required and seeds-bound so Anchor
      // derives it; these four are Optional and must be STATED. Null here: this
      // helper drives SOL markets, where the pot is lamports.
      bigRedQuoteVault: null,
      creatorQuote: null,
      quoteMint: null,
      quoteTokenProgram: null,
    })
    .signers([creator])
    .rpc();
}

async function topUp(payer: Keypair, mint: PublicKey, amount: BN) {
  return launchpad.methods
    .topUpBigRed(amount)
    .accountsPartial({
      market: marketPda(mint),
      bigRedVault: bigRedVaultPda(mint),
      payer: payer.publicKey,
      systemProgram: SystemProgram.programId,
      // Phase I. `quote_config` is required and seeds-bound so Anchor derives
      // it; these four are Optional and must be STATED. Null here: this helper
      // drives SOL markets, where the pot is lamports.
      bigRedQuoteVault: null,
      payerQuote: null,
      quoteMint: null,
      quoteTokenProgram: null,
    })
    .signers([payer])
    .rpc();
}

/**
 * Spin up a launch that is accrued, graduated, migrated and ready to fire.
 * `targetSol` arms the AUTO trigger; pass new BN(0) to disable AUTO so every
 * fire takes the MANUAL (keeper/creator) path.
 */
async function freshFiredReady(buybackBps: number, targetSol: BN = sol(1)) {
  const creator = Keypair.generate();
  const buyer = Keypair.generate();
  await airdrop(creator.publicKey, 5);
  await airdrop(buyer.publicKey, 150);

  const mint = await createLaunch(creator);
  await configureBigRed(creator, mint, true, buybackBps, targetSol);
  await buyUntilGraduatable(buyer, mint);
  await graduateAndMigrate(buyer, mint);
  return { mint, creator, buyer };
}


// ═══════════════════════════════════════════════════════════════════════════
// PHASE I — quote-denominated markets
//
// The claim under test is the one the whole quote-asset design turns on, and
// it is the one that flipped three times before the upstream docs were read:
// on a quote market the creator's fee accrues in THE PAIR ASSET, in Big Red's
// TOKEN vault — not in lamports, and not in the ["bigred", mint] SystemAccount
// that holds lamports on a SOL market.
//
//   pump.fun custom-pairs FAQ — "Trading fees, Creator Fees, and [rewards] on
//   a coin are collected and paid in the asset it is paired with."
//
// A source-level gate cannot prove this; only moving real tokens through a
// real validator can.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — quote markets: the creator fee accrues in the PAIR ASSET", () => {
  const QUOTE_DECIMALS = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)

  it("buy_v2 routes the creator leg into the Big Red QUOTE vault", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);

    // The pair asset — a plain SPL mint standing in for a tokenised stock.
    const quoteMint = await createQuoteMint(QUOTE_DECIMALS);

    const mint = await createLaunch(creator);

    // Name the market's quote asset. Creates QuoteConfig, the curve's quote
    // vault, and Big Red's quote vault in one instruction.
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint),
        quoteMint,
        quoteConfig: quoteConfigPda(mint),
        quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();

    // Big Red ON — so the creator leg is REDIRECTED to the buyback pot rather
    // than paid straight out. 100% buyback slider, AUTO disabled.
    await configureBigRed(creator, mint, true, 10_000, sol(0));

    // Fund the buyer with the pair asset and prepare the token accounts.
    const buyerQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, buyer.publicKey
    );
    const creatorQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, creator.publicKey
    );
    const buyerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey
    );
    await fundQuote(quoteMint, buyerQuote, 1_000_000_000);

    const QUOTE_IN = 100_000_000; // 0.1 units at 9dp — the RAW value is what the fee maths uses
    const brVault = bigRedQuoteVaultPda(mint);
    const curveVault = quoteVaultPda(mint);
    const beforeBr = await tokenBal(brVault);
    const beforeCurve = await tokenBal(curveVault);
    const beforeLamports = await connection.getBalance(bigRedVaultPda(mint));

    await launchpad.methods
      .buyV2(new BN(QUOTE_IN), new BN(1))
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(mint),
        quoteConfig: quoteConfigPda(mint),
        mint,
        quoteMint,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        quoteVault: curveVault,
        bigRedQuoteVault: brVault,
        bigRedState: bigRedStatePda(mint),
        user: buyer.publicKey,
        userToken: buyerToken,
        userQuote: buyerQuote,
        creator: creator.publicKey,
        creatorQuote,
        tokenProgram: TOKEN_PROGRAM_ID,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer])
      .rpc();

    // fee = 100_000_000 * 130 / 10_000 = 1_300_000
    // creator leg = fee * CREATOR_FEE_BPS / TRADE_FEE_BPS = 1_300_000 * 50/130
    const fee = (BigInt(QUOTE_IN) * 130n) / 10_000n;
    const expectedCreatorLeg = (fee * 50n) / 130n;

    const afterBr = await tokenBal(brVault);
    assert.equal(
      (afterBr - beforeBr).toString(),
      expectedCreatorLeg.toString(),
      "the creator leg must land in Big Red's QUOTE vault, denominated in the pair asset"
    );
    assert.equal(expectedCreatorLeg.toString(), "500000", "sanity: 0.5% of 100_000_000 raw");

    // ⚠️ AND IT MUST NOT HAVE ARRIVED AS LAMPORTS. This is the half that would
    // still pass if the fee had been routed the old way and the token vault
    // merely happened to be credited by something else.
    const afterLamports = await connection.getBalance(bigRedVaultPda(mint));
    assert.equal(
      afterLamports,
      beforeLamports,
      "the lamport Big Red vault must be untouched on a quote market"
    );

    // Principal + the held legs ride into the curve's own quote vault.
    const afterCurve = await tokenBal(curveVault);
    assert.isTrue(afterCurve > beforeCurve, "the curve's quote vault must receive the principal");
    assert.equal(
      (afterBr - beforeBr + (afterCurve - beforeCurve)).toString(),
      BigInt(QUOTE_IN).toString(),
      "every base unit the buyer paid is accounted for across the two vaults"
    );

    // The buyer actually received launch tokens.
    assert.isTrue((await tokenBal(buyerToken)) > 0n, "buyer must receive tokens");
  });

  it("buy_v2 refuses a quote mint that is not the market's", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const quoteMint = await createQuoteMint(QUOTE_DECIMALS);
    const mint = await createLaunch(creator);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint), quoteMint,
        quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    // ⚠️ THIS SPEC USED TO ASSERT THAT TWO FRESH MINTS ARE DIFFERENT.
    // Its only assertion was `assert.notEqual(impostor, quoteMint)` — a fact
    // about createMint, not about the program — and it never called buy_v2 at
    // all. Green on any implementation, including one with the constraint
    // deleted. Found by the second adversarial review of this branch; a spec
    // that cannot fail is worse than no spec, because the title claims coverage
    // the body does not provide.
    const impostor = await createMint(
      connection, (provider.wallet as any).payer, provider.wallet.publicKey, null, QUOTE_DECIMALS
    );
    const buyer = Keypair.generate();
    await airdrop(buyer.publicKey, 20);
    // Fund the buyer in the IMPOSTOR asset, so the only thing wrong with the
    // call is which mint it names.
    const buyerImpostor = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, impostor, buyer.publicKey);
    await mintTo(connection, (provider.wallet as any).payer, impostor, buyerImpostor,
      provider.wallet.publicKey, 10_000_000_000);
    const buyerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey);
    const creatorImpostor = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, impostor, creator.publicKey);

    let threw: unknown = null;
    try {
      await launchpad.methods
        .buyV2(new BN(1_000_000_000), new BN(1))
        .accountsPartial({
          config: lpConfig(), market: marketPda(mint), quoteConfig: quoteConfigPda(mint),
          mint,
          // THE LIE: the caller names its own asset, not the market's.
          quoteMint: impostor,
          vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
          quoteVault: quoteVaultPda(mint), bigRedQuoteVault: bigRedQuoteVaultPda(mint),
          bigRedState: bigRedStatePda(mint), user: buyer.publicKey, userToken: buyerToken,
          userQuote: buyerImpostor, creator: creator.publicKey, creatorQuote: creatorImpostor,
          tokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(
      threw,
      `buy_v2 ACCEPTED a quote mint that is not the market's. The caller paid in ` +
        `${impostor.toBase58().slice(0, 8)}… while the market's asset is ` +
        `${quoteMint.toBase58().slice(0, 8)}…, so the curve would credit ` +
        `real_sol_reserves for an asset the vault does not hold — and the quote ` +
        `vault's own mint would then disagree with QuoteConfig.`
    );
    // The CONSTRAINT, not merely a failure: `quote_mint` carries
    // `address = quote_config.quote_mint`, so Anchor rejects it during account
    // validation. Asserting the code distinguishes that from the transfer later
    // failing for an unrelated reason, which would read identically.
    assert.match(
      String(threw),
      /ConstraintAddress|2012|0x7dc|QuoteVaultMismatch/,
      `it reverted, but not on the mint pin. Got: ${String(threw).slice(0, 240)}`
    );
    // And nothing moved.
    assert.equal(
      (await tokenBal(buyerImpostor)).toString(), "10000000000",
      "the buyer was charged despite the revert"
    );
    assert.equal(
      (await tokenBal(quoteVaultPda(mint))).toString(), "0",
      "the market's quote vault received something in the wrong asset"
    );
  });
});


// ═══════════════════════════════════════════════════════════════════════════
// PHASE I — DEX QUOTE POOLS  (FAILING BY DESIGN until sigma-dex is changed)
//
// This is the round's specification, written as assertions before the code
// exists. Every check below states a capability the implementation must
// provide and FAILS WITH THAT SENTENCE if it does not — deliberately, rather
// than crashing on an undefined method, because a crash tells you the test is
// broken and an assertion tells you the feature is.
//
// ── WHAT THIS UNBLOCKS ──
// The launchpad round proved ACCRUAL: on a quote market the creator's fee
// lands in ["bigred_vault", mint] denominated in the pair asset. It could not
// prove SPENDING, because execute_big_red's LEG A pays
// sigma_dex::cpi::swap(amount_in, min_out, sol_to_token) — SOL/TOKEN by
// construction. Big Red cannot fire on a DOGE/STRCx market until a
// DOGE/STRCx POOL can exist. That is this round.
//
// ── WHAT IT DOES NOT ASK FOR ──
// Not a general multi-quote AMM, and not a SOL/USDC routing venue. There is
// nothing to route: the fee is ALREADY in the pool's quote asset, so LEG A
// spends STRCx directly into a STRCx-denominated pool. One branch, keyed off
// the pool's own config, the same shape as buy_v2.
// ═══════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════
// CRITICAL #1 — THE V1 LAMPORT PATH MUST BE CLOSED ON A QUOTE MARKET.
//
// `buy`/`sell` predate quote markets and know nothing about them. They move
// LAMPORTS onto the Market PDA and mutate `virtual_sol` / `real_sol_reserves` /
// `lp_fee_reserve` / `protocol_fee_reserve` — the SAME u64s `buy_v2`/`sell_v2`
// denominate in quote base units. Nothing stops them being called on a market
// that has a QuoteConfig, so those counters become a mixture of two assets:
//
//   • MIS-PRICING. The curve prices lamports as if they were quote base units.
//     Against a 9-decimal pair asset, 1 SOL (1e9 lamports) is read as 1
//     units of the pair. Buy with SOL, exit through sell_v2, and the quote
//     vault — funded by honest buyers — pays out.
//   • A GRADUATION BRICK, with no attacker at all. `graduate` sets
//     lp_reserved_sol = real_sol_reserves + lp_fee_reserve, and `migrate`
//     transfers exactly that out of `market_quote_vault`. One lamport buy makes
//     the figure exceed what the vault holds, so the transfer fails — and
//     migrate is ONE-SHOT on a finalized market. The pool is unmigratable
//     forever.
//
// A revert is the only correct answer. Silently mis-pricing is the failure.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — a quote market REFUSES the v1 lamport path", () => {
  const QDEC = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)

  async function quoteMkt(creator: Keypair) {
    const quoteMint = await createQuoteMint(QDEC);
    const mint = await createLaunch(creator);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint), quoteMint,
        quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    return { mint, quoteMint };
  }

  it("buy (v1) reverts on a quote market instead of crediting lamports to it", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);
    const { mint } = await quoteMkt(creator);

    const before = await lpAccount.market.fetch(marketPda(mint));
    let threw: unknown = null;
    try {
      await buy(buyer, mint, sol(1));
    } catch (e) {
      threw = e;
    }

    const after = await lpAccount.market.fetch(marketPda(mint));
    assert.isNotNull(
      threw,
      "`buy` SUCCEEDED on a quote market. It credited " +
        `${Number(after.realSolReserves) - Number(before.realSolReserves)} ` +
        "LAMPORTS to real_sol_reserves, a counter this market denominates in " +
        "quote base units. Buy in SOL, get priced as the pair asset, exit " +
        "through sell_v2 against the honest buyers' quote vault. And with no " +
        "attacker at all: graduate now owes more than market_quote_vault holds, " +
        "so migrate — which is ONE-SHOT — can never complete."
    );
    assert.match(
      String(threw),
      /QuoteMarketUseV2/,
      `\`buy\` reverted, but not with the gate's error. Got: ${String(threw).slice(0, 300)}`
    );
    // And it moved nothing.
    assert.equal(
      after.realSolReserves.toString(), before.realSolReserves.toString(),
      "the revert still left real_sol_reserves changed"
    );
    assert.equal(
      after.virtualSol.toString(), before.virtualSol.toString(),
      "the revert still left virtual_sol changed"
    );
  });

  it("sell (v1) reverts on a quote market too — the symmetric hole", async () => {
    const creator = Keypair.generate();
    const seller = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(seller.publicKey, 20);
    const { mint } = await quoteMkt(creator);

    const sellerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, seller.publicKey);
    const market = marketPda(mint);
    const { creator: mktCreator } = await lpAccount.market.fetch(market);

    let threw: unknown = null;
    try {
      await launchpad.methods
        .sell(new BN(1_000_000), new BN(0))
        .accountsPartial({
          config: lpConfig(), market,
          vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
          user: seller.publicKey, userToken: sellerToken,
          treasury, creator: mktCreator,
          bigRedVault: bigRedVaultPda(mint),
          tokenProgram: TOKEN_PROGRAM_ID,
          mint,
        })
        .signers([seller])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(threw, "`sell` did not revert on a quote market");
    assert.match(
      String(threw),
      /QuoteMarketUseV2/,
      "`sell` reverted for some other reason — an empty token balance or a " +
        "missing account, not the quote gate. That is not proof the gate exists: " +
        `it would read the same with no gate at all. Got: ${String(threw).slice(0, 300)}`
    );
  });

  it("the gate is an ACCOUNT the caller cannot omit, not a flag", () => {
    const lpIdl = require("../target/idl/sigma_launchpad.json");
    // Provenance, not shape. If `quote_config` were Option<>, a caller would
    // re-open the hole by passing null — the same failure mode big_red_state
    // is REQUIRED to avoid, for the same reason.
    const ix = (lpIdl.instructions ?? []).find((i: any) => i.name === "buy");
    assert.isDefined(ix, "no `buy` instruction in the launchpad IDL");
    const qc = (ix!.accounts ?? []).find((a: any) => /^quote_?config$/i.test(a.name));
    assert.isDefined(
      qc,
      "`buy` has no quote_config account, so nothing on chain can tell a quote " +
        "market from a SOL one on the v1 path. IDL accounts: " +
        (ix!.accounts ?? []).map((a: any) => a.name).join(", ")
    );
    assert.notOk(
      (qc as any).optional,
      "`buy`'s quote_config is OPTIONAL. An optional gate is one a caller closes " +
        "by omitting the account — exactly the bypass it exists to prevent."
    );
    const sellIx = (lpIdl.instructions ?? []).find((i: any) => i.name === "sell");
    const sqc = (sellIx?.accounts ?? []).find((a: any) => /^quote_?config$/i.test(a.name));
    assert.isDefined(sqc, "`sell` has no quote_config account");
    assert.notOk((sqc as any).optional, "`sell`'s quote_config is OPTIONAL");
  });
});


// ═══════════════════════════════════════════════════════════════════════════
// MEDIUM — A QUOTE MARKET WITH NO BUY PATH MUST NOT BE CREATABLE.
//
// `init_quote_config` checked status, finalized, and that no accumulator had
// taken value. It did NOT check `launch_mode`. So a PresaleFixed launch could be
// given a quote asset — and then had no way to take money at all:
//
//   • `buy_v2` is FairLaunch-only by an explicit require
//     (QuoteBuyFairLaunchOnly), and its docblock says why: "whether a
//     quote-denominated presale should exist is a product decision nobody has
//     made. Refused loudly rather than half-supported."
//   • `buy` is the ONLY contribution path for PresaleFixed, and it refuses a
//     quote market outright (QuoteMarketUseV2 — the critical-#1 gate, which is
//     correct and must stay: it would credit lamports to a quote-denominated
//     curve).
//
// Both doors shut, by two correct changes that never met. The launch was bricked
// at creation, and the creator had already paid rent for QuoteConfig, the curve's
// quote vault and Big Red's quote vault — stranded, because none of those PDAs
// has a close path. `init_quote_config` is also `init`, so there was no second
// attempt on that mint.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — init_quote_config refuses a launch mode with no buy path", () => {
  const QDEC = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)

  it("a PresaleFixed launch cannot be given a quote asset", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const quoteMint = await createQuoteMint(QDEC);

    // A PresaleFixed launch — the mode whose only buy path is the v1 lamport one.
    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    await launchpad.methods
      .createLaunch({ presaleFixed: {} }, Array(32).fill(0), 0)
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(mint),
        mint,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        bigRedState: bigRedStatePda(mint),
        creator: creator.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([creator, mintKp])
      .rpc();
    const m = await lpAccount.market.fetch(marketPda(mint));
    assert.isTrue(
      Object.keys(m.launchMode)[0].toLowerCase().includes("presale"),
      `precondition: the launch is a presale mode, got ${JSON.stringify(m.launchMode)}`
    );

    let threw: unknown = null;
    try {
      await launchpad.methods
        .initQuoteConfig()
        .accountsPartial({
          market: marketPda(mint), quoteMint,
          quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
          bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
          creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([creator])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(
      threw,
      "init_quote_config ACCEPTED a PresaleFixed launch. buy_v2 refuses that mode " +
        "(QuoteBuyFairLaunchOnly) and buy refuses a quote market " +
        "(QuoteMarketUseV2), so the market now has no way to take money — and the " +
        "creator has paid non-refundable rent for three PDAs on a launch that is " +
        "bricked at creation. `init` means there is no second attempt."
    );
    assert.match(
      String(threw),
      /QuoteBuyFairLaunchOnly/,
      `it reverted for another reason. Got: ${String(threw).slice(0, 220)}`
    );
    // And nothing was created, so no rent was taken.
    assert.isNull(
      await connection.getAccountInfo(quoteConfigPda(mint)),
      "QuoteConfig exists despite the revert — rent was taken for a bricked market"
    );
  });
});


// ═══════════════════════════════════════════════════════════════════════════
// A STALLED QUOTE MARKET'S FEES MUST NOT BE STRANDED.
//
// `sweep_stalled_lp_reserve` is the exit for `lp_fee_reserve` +
// `protocol_fee_reserve` on a launch that never graduates — the fund trap its own
// docblock says is "a standing rule: a bucket whose only exit is a threshold most
// launches never cross is a permanent loss".
//
// It ends in `debit_market`, which moves LAMPORTS off the Market PDA. On a quote
// market those two counters hold PAIR-ASSET base units and the PDA holds nothing
// but rent, so:
//   • amount > the PDA's spare lamports  -> checked_sub underflows, MathOverflow
//   • amount <= them                     -> BelowRentExempt
// Either way every call reverts and the fees are stranded permanently — the exact
// trap this instruction exists to prevent, reintroduced for quote markets.
//
// And the one path that does NOT revert is worse: donate enough lamports to the
// Market PDA and the sweep succeeds, pays the treasury in SOL, and ZEROES both
// quote counters — while the quote tokens stay in the vault with nothing tracking
// them. Same shape as graduate's gap #2, which produced MathOverflow on every
// quote graduation until it was branched.
//
// ⚠️ WHAT THESE SPECS CAN AND CANNOT PROVE — PROVEN BY SHARED-HELPER IDENTITY,
// NOT BY DIRECT EXECUTION.
// STALL_PERIOD_SECONDS is 90 days, nothing writes `last_activity_at` into the
// past, and this suite has no way to move the validator's clock (no bankrun). So
// the debit branch itself is UNREACHABLE at runtime here — a call on a fresh
// market stops at NotStalled long before it. What IS executed is `graduate`'s
// quote path (freshQuoteGraduated, below), and the sweep pays through the SAME
// function graduate does, pay_treasury_leg. That identity is the only runtime
// evidence the sweep's value path has; the second spec pins it. An inline copy
// of graduate's branch — which is what this instruction shipped with — would be
// code that nothing runs, however correct it reads.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — a stalled quote market's fees are reachable (proven by shared-helper identity, not by direct execution)", () => {
  const QDEC = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)
  const lpIdlS = require("../target/idl/sigma_launchpad.json");
  const sweepIx = () =>
    (lpIdlS.instructions ?? []).find((i: any) => i.name === "sweep_stalled_lp_reserve");

  it("sweep_stalled_lp_reserve carries the quote leg, and quote_config is not optional", () => {
    const ix = sweepIx();
    assert.isDefined(ix, "no sweep_stalled_lp_reserve in the launchpad IDL");
    const names: string[] = (ix.accounts ?? []).map((a: any) => a.name);

    const qc = (ix.accounts ?? []).find((a: any) => /^quote_?config$/i.test(a.name));
    assert.isDefined(
      qc,
      "sweep_stalled_lp_reserve has no quote_config account, so nothing on chain " +
        "can tell a quote market from a SOL one — and it ends in debit_market, " +
        "which moves LAMPORTS against counters a quote market denominates in the " +
        `pair asset. IDL accounts: ${names.join(", ")}`
    );
    assert.notOk(
      (qc as any).optional,
      "quote_config is OPTIONAL here. An optional probe is one the caller closes " +
        "by omitting it, which re-opens the lamport path on a quote market — the " +
        "same reasoning that made it REQUIRED on buy, sell, graduate and reclaim."
    );
    for (const need of ["market_quote_vault", "treasury_quote", "quote_mint", "quote_token_program"]) {
      assert.include(
        names, need,
        `sweep_stalled_lp_reserve is missing \`${need}\`, so it cannot pay a ` +
          `stalled quote market's fees in the asset they were collected in. ` +
          `Has: ${names.join(", ")}`
      );
    }
  });

  it("pays through the SAME helper graduate does [structural: graduate's runtime run is the evidence, not the sweep's own]", () => {
    // Source-derived, and weaker than moving tokens — which the 90-day stall
    // makes impossible here. What it pins is the IDENTITY that makes graduate's
    // runtime coverage transfer: both handlers call pay_treasury_leg, the sweep
    // debits no lamports directly, and the properties the inline copy used to
    // be checked for now hold on the one helper.
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const src = fs.readFileSync(
      path.resolve(__dirname, "../programs/sigma-launchpad/src/lib.rs"), "utf8");
    const handler = (fn: string) => {
      const start = src.indexOf(`pub fn ${fn}(`);
      assert.isAbove(start, 0, `could not find ${fn} in the source`);
      return src.slice(start, src.indexOf("\n    }", start));
    };
    const sweep = handler("sweep_stalled_lp_reserve");
    const grad = handler("graduate");
    assert.match(
      sweep,
      /pay_treasury_leg\(/,
      "the sweep does not pay through pay_treasury_leg — its quote branch is a second " +
        "copy that nothing executes, however correct it reads"
    );
    assert.match(
      grad,
      /pay_treasury_leg\(/,
      "graduate does not pay through pay_treasury_leg — the identity that makes its " +
        "runtime run count as evidence for the sweep is gone"
    );
    assert.notMatch(
      sweep,
      /debit_market\(/,
      "the sweep still debits lamports directly, on a market whose reserves may be quote units"
    );

    const helperStart = src.indexOf("fn pay_treasury_leg<");
    assert.isAbove(helperStart, 0, "pay_treasury_leg not found in the source");
    const helper = src.slice(helperStart, src.indexOf("\n}\n", helperStart));
    assert.match(
      helper,
      /quote_config\s*\.\s*data_is_empty\(\)/,
      "the helper never reads quote_config, so it takes the lamport path on every market"
    );
    assert.match(
      helper,
      /transfer_checked/,
      "the helper has no SPL transfer, so a quote market's fees still have no exit"
    );
    assert.match(
      helper,
      /to\.owner\s*==\s*treasury\.key\(\)/,
      "the destination is not checked by OWNER against the pinned treasury. " +
        "`treasury` is `address = config.platform_treasury` in both callers, so " +
        "pinning the destination's owner to it is what stops an anonymous sweeper " +
        "naming their own account."
    );
    assert.match(
      helper,
      /qprog\.key\(\)\s*==\s*qc\.quote_token_program/,
      "the token program is not pinned to what QuoteConfig recorded — a CPI's " +
        "dispatch target is the market's choice, never the caller's"
    );
  });

  // ⚠️ A THIRD, RUNTIME SPEC WAS WRITTEN HERE AND DELETED. RECORDED BECAUSE THE
  //    REASON IS THE POINT.
  // It created a quote market, called sweepStalledLpReserve with the four quote
  // accounts, and asserted the call reached the stall gate (NotStalled /
  // NothingToClaim) rather than an account error — the idea being that reaching
  // program logic proves the account layer is wired.
  //
  // IT PASSED AGAINST THE UNFIXED PROGRAM. `.accountsPartial()` silently IGNORES
  // keys the instruction does not declare, so the four quote accounts were
  // dropped on the floor and the call hit NothingToClaim exactly as it does with
  // no quote leg at all. Green before the fix and green after: a test that cannot
  // fail is not evidence, and keeping it would have made this describe block look
  // better covered than it is.
  //
  // There is no discriminating runtime assertion available here. STALL_PERIOD_SECONDS
  // is 90 days, nothing writes `last_activity_at` backwards, and this suite cannot
  // move the validator clock — so every call stops at NotStalled long before the
  // debit. The two specs above are structural on purpose, and the arithmetic
  // behind that gate is genuinely unexercised. Closing it needs either a clock the
  // suite can set (solana-bankrun) or a devnet market left to stall.
});


// ═══════════════════════════════════════════════════════════════════════════
// MEDIUM — A TOP-UP MUST LAND WHERE THE FIRE READS.
//
// `top_up_big_red` was a pure System transfer into ["bigred", mint], and its
// docblock stated the invariant it relied on: "the pot is ALWAYS derived from
// the vault's lamports, so there is no stored counter that could desync."
//
// The quote round made that false. `execute_big_red` reads
//     let is_quote_mkt = !quote_config.data_is_empty();
//     let raw_pot = if is_quote_mkt { big_red_quote_vault.amount } else { lamports }
// so on a quote market the fire spends the PAIR-ASSET vault and never looks at
// the lamports a top-up deposited. The instruction whose whole purpose is
// "refuel post-graduation, where curve fees no longer accrue" credited an
// account nothing reads.
//
// Reachable and silent: Ok returned, the payer's SOL left, and the buyback was
// exactly as funded as before. The lamports stayed recoverable through reclaim's
// lamport sweep, so this was a capability failure rather than a permanent loss —
// but a quote market could not be refuelled at all, which every SOL market can.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — a top-up funds the pot the fire actually spends", () => {
  const QDEC = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)

  it("top_up_big_red credits the QUOTE pot on a quote market", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);

    const quoteMint = await createQuoteMint(QDEC);
    const mint = await createLaunch(creator);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint), quoteMint,
        quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    await configureBigRed(creator, mint, true, 10_000, sol(0));

    // The topper holds the pair asset, which is what a refuel must cost.
    const topperQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, creator.publicKey);
    await fundQuote(quoteMint, topperQuote, 10_000_000);

    const TOP_UP = 4_000_000n; // 0.004 tokens at 9dp — raw, which is what the pot counts
    const potBefore = await tokenBal(bigRedQuoteVaultPda(mint));
    const lamportsBefore = await connection.getBalance(bigRedVaultPda(mint));
    const topperBefore = await tokenBal(topperQuote);

    await launchpad.methods
      .topUpBigRed(new BN(TOP_UP.toString()))
      .accountsPartial({
        market: marketPda(mint),
        bigRedVault: bigRedVaultPda(mint),
        payer: creator.publicKey,
        systemProgram: SystemProgram.programId,
        // The quote leg this instruction was missing.
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        payerQuote: topperQuote,
        quoteMint,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([creator])
      .rpc();

    const potAfter = await tokenBal(bigRedQuoteVaultPda(mint));
    assert.equal(
      (potAfter - potBefore).toString(), TOP_UP.toString(),
      `the QUOTE pot did not grow: ${potBefore} -> ${potAfter}. top_up_big_red ` +
        "moves LAMPORTS into [\"bigred\", mint], but execute_big_red reads the pot " +
        "from big_red_quote_vault on a quote market — so a refuel credits an " +
        "account the fire never looks at, and returns Ok while funding nothing."
    );
    assert.equal(
      (topperBefore - (await tokenBal(topperQuote))).toString(), TOP_UP.toString(),
      "the topper was not charged in the pair asset"
    );
    // And it did NOT take lamports for a market whose pot is tokens.
    assert.equal(
      (await connection.getBalance(bigRedVaultPda(mint))).toString(),
      lamportsBefore.toString(),
      "lamports moved into the SOL vault on a quote market — the refuel was " +
        "charged in the wrong asset as well as credited to the wrong account"
    );
  });
});


// ═══════════════════════════════════════════════════════════════════════════
// HIGH — THE CREATOR'S QUOTE POT MUST BE RECLAIMABLE.
//
// On a quote market the creator's accrued fee leg lands in
// ["bigred_vault", mint] — an SPL token account in the PAIR ASSET, authority
// `big_red_vault`. `reclaim_big_red` sweeps three things: the vault's token ATA
// (LEG B surplus), any LP residue, and spendable LAMPORTS. It never mentions the
// quote vault, so on a quote market the creator's entire accrued pot has no exit
// from the one instruction whose whole job is to give it back.
//
// Same shape as the three criticals: the code exists, reads correctly, and moves
// the wrong asset. And it is the creator's OWN money — accrued by the redirect
// they opted into — behind an instruction that reports success while moving none
// of it. A silent no-op is worse than a revert here, because the creator is told
// they reclaimed.
//
// The authority is already right: `big_red_quote_vault` is
// `token::authority = big_red_vault`, the same PDA reclaim already signs for
// with [BIG_RED_SEED, mint]. Nothing new needs authority — only the accounts.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — the creator can reclaim their QUOTE pot", () => {
  const QDEC = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)

  it("reclaim_big_red returns the accrued pair-asset pot, not just lamports", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);

    const quoteMint = await createQuoteMint(QDEC);
    const mint = await createLaunch(creator);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint), quoteMint,
        quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    // Big Red ON so the creator leg is REDIRECTED into the pot rather than paid
    // straight out — that redirect is the only reason there is anything to
    // reclaim. AUTO target 0 keeps it from firing.
    await configureBigRed(creator, mint, true, 10_000, sol(0));

    const buyerQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, buyer.publicKey);
    const creatorQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, creator.publicKey);
    const buyerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey);
    await fundQuote(quoteMint, buyerQuote, 50_000_000_000);

    await launchpad.methods
      .buyV2(new BN(10_000_000_000), new BN(1))
      .accountsPartial({
        config: lpConfig(), market: marketPda(mint), quoteConfig: quoteConfigPda(mint),
        mint, quoteMint, vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
        quoteVault: quoteVaultPda(mint), bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedState: bigRedStatePda(mint), user: buyer.publicKey, userToken: buyerToken,
        userQuote: buyerQuote, creator: creator.publicKey, creatorQuote,
        tokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer])
      .rpc();

    const pot = await tokenBal(bigRedQuoteVaultPda(mint));
    assert.isTrue(pot > 0n, "precondition: the creator leg accrued in the QUOTE pot");
    const creatorQuoteBefore = await tokenBal(creatorQuote);

    // Reclaim is legal here: the market has not migrated, so the
    // !enabled || !Graduated || !migrated disjunct holds while Big Red is ON.
    await launchpad.methods
      .reclaimBigRed()
      .accountsPartial({
        market: marketPda(mint),
        mint,
        bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey,
        vaultToken: null,
        creatorToken: null,
        vaultLp: null,
        creatorLp: null,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        lpMint: null,
        // The quote leg — the accounts this instruction is missing.
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        creatorQuote,
        quoteMint,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([creator])
      .rpc();

    const potAfter = await tokenBal(bigRedQuoteVaultPda(mint));
    const creatorQuoteAfter = await tokenBal(creatorQuote);
    assert.equal(
      potAfter.toString(), "0",
      `the QUOTE pot did not drain: ${pot} -> ${potAfter}. reclaim_big_red sweeps ` +
        "the vault's token ATA, LP residue and LAMPORTS, and never mentions " +
        "big_red_quote_vault — so on a quote market the creator's entire accrued " +
        "pot has no exit from the instruction that exists to return it, and the " +
        "call reports SUCCESS while moving none of it."
    );
    assert.equal(
      (creatorQuoteAfter - creatorQuoteBefore).toString(), pot.toString(),
      `the creator received ${creatorQuoteAfter - creatorQuoteBefore} of a ${pot} pot — ` +
        "a partial sweep pays some of it back and silently keeps the rest"
    );

    // ── AND THE SWEEP CANNOT BE SKIPPED BY OMITTING THE ACCOUNTS. ──
    // The four quote slots are Optional, so a caller can pass null for all of
    // them. If the branch were gated on "did they pass the accounts" rather than
    // on the REQUIRED quote_config, that call would return Ok having moved
    // nothing — which is precisely the silent no-op this commit fixes, reachable
    // again from the client side. It must REVERT.
    //
    // Accrue a second pot so there is something at stake in the attempt.
    await launchpad.methods
      .buyV2(new BN(5_000_000_000), new BN(1))
      .accountsPartial({
        config: lpConfig(), market: marketPda(mint), quoteConfig: quoteConfigPda(mint),
        mint, quoteMint, vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
        quoteVault: quoteVaultPda(mint), bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedState: bigRedStatePda(mint), user: buyer.publicKey, userToken: buyerToken,
        userQuote: buyerQuote, creator: creator.publicKey, creatorQuote,
        tokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer])
      .rpc();
    const pot2 = await tokenBal(bigRedQuoteVaultPda(mint));
    assert.isTrue(pot2 > 0n, "precondition: a second pot accrued");

    let threw: unknown = null;
    try {
      await launchpad.methods
        .reclaimBigRed()
        .accountsPartial({
          market: marketPda(mint), mint, bigRedVault: bigRedVaultPda(mint),
          creator: creator.publicKey,
          vaultToken: null, creatorToken: null, vaultLp: null, creatorLp: null,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          lpMint: null,
          // All four omitted, on a market that HAS a quote pot.
          bigRedQuoteVault: null, creatorQuote: null,
          quoteMint: null, quoteTokenProgram: null,
        })
        .signers([creator])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(
      threw,
      "reclaim SUCCEEDED on a quote market with every quote account omitted, " +
        `leaving a ${pot2}-unit pot behind. The branch is gated on the caller's ` +
        "accounts rather than on the required quote_config, so the silent no-op " +
        "is reachable again from the client."
    );
    assert.match(
      String(threw),
      /QuoteVaultMismatch/,
      `it reverted for another reason. Got: ${String(threw).slice(0, 220)}`
    );
    assert.equal(
      (await tokenBal(bigRedQuoteVaultPda(mint))).toString(), pot2.toString(),
      "the failed reclaim still moved part of the pot"
    );
  });
});


describe("Phase I — DEX quote pools (failing until implemented)", () => {
  const dexIdl = require("../target/idl/sigma_dex.json");
  const poolFields: string[] =
    dexIdl.types?.find((t: any) => t.name.toLowerCase() === "pool")?.type?.fields?.map(
      (f: any) => f.name
    ) ?? [];
  const instructionNames: string[] = (dexIdl.instructions ?? []).map((i: any) => i.name);
  const accountsOf = (ix: string): string[] =>
    (dexIdl.instructions ?? []).find((i: any) => i.name === ix)?.accounts?.map((a: any) => a.name) ?? [];

  // ⚠️ THESE TWO WERE WRITTEN WRONG THE FIRST TIME, AND THE TEST-FIRST ORDER IS
  // WHY THAT IS RECORDED RATHER THAN QUIETLY FIXED.
  // They originally asserted a `quote_mint` FIELD ON Pool. That shape cannot
  // ship: src/lib/solana/dexPoolDecode.ts pins POOL_ACCOUNT_LEN = 8 + 126 and
  // checks `bytes.length !== POOL_ACCOUNT_LEN` — EXACT equality, deliberately,
  // "so a layout drift or a wrong-account buffer fails loudly instead of
  // decoding stale trailing bytes". Adding a field breaks the decode of every
  // pool that already exists, in the client AND in the launchpad's read_pool.
  // The repo already answered this twice — BigRedState beside Market,
  // QuoteConfig beside Market — with a SIBLING PDA. Same answer here.
  it("Pool keeps its 126 bytes — the quote asset is named by a SIBLING, not a new field", () => {
    assert.isAbove(poolFields.length, 0, "could not read Pool's fields from the DEX IDL");

    // ⚠️ THIS ASSERTED A FIELD NAME, NOT A SIZE, AND THE TITLE PROMISED A SIZE.
    // It checked that no Pool field matches /quote/i — so a field called
    // `denomMint` or `pairAsset` would have sailed through while breaking the
    // exact-length decode of every pool on chain. The name was never the
    // invariant; the BYTE COUNT is. Now computed from the IDL's own field types
    // and compared against the pinned length read out of the decoder, so neither
    // side is a literal in this test.
    const WIDTH: Record<string, number> = { pubkey: 32, u64: 8, u32: 4, u16: 2, u8: 1, bool: 1 };
    const poolType = (dexIdl.types ?? []).find((x: any) => x.name === "Pool");
    assert.isDefined(poolType, "no Pool type in the DEX IDL");
    const fields: any[] = poolType!.type?.fields ?? [];
    assert.isAbove(fields.length, 0, "Pool has no fields in the IDL");
    let size = 0;
    for (const f of fields) {
      const w = WIDTH[f.type as string];
      assert.isDefined(
        w,
        `Pool gained a field of type ${JSON.stringify(f.type)}, whose width this ` +
          `spec cannot compute — so it can no longer verify the 126-byte layout. ` +
          `Add the width rather than deleting the check.`
      );
      size += w;
    }
    const decoder = require("node:fs").readFileSync(
      require("node:path").resolve(__dirname, "../src/lib/solana/dexPoolDecode.ts"), "utf8");
    const pinned = /POOL_ACCOUNT_LEN\s*=\s*8\s*\+\s*(\d+)/.exec(decoder);
    assert.isNotNull(pinned, "could not read POOL_ACCOUNT_LEN out of dexPoolDecode.ts");
    assert.equal(
      size, Number(pinned![1]),
      `Pool is now ${size} bytes but dexPoolDecode.ts pins ${pinned![1]}. That ` +
        "decoder checks length with EXACT equality, deliberately, so every pool " +
        "already on chain stops decoding — in the client AND in the launchpad's " +
        `read_pool. Fields: ${fields.map((f: any) => `${f.name}:${f.type}`).join(" ")}`
    );

    // And the original name check stays, as the cheap early signal.
    assert.isFalse(
      poolFields.some((f) => /quote/i.test(f)),
      "Pool grew a quote field. That breaks decodePoolAccount's exact-length " +
        "check (8 + 126) for every pool already on chain, and read_pool with it. " +
        `Pool fields: ${poolFields.join(", ")}`
    );
    const siblingNames: string[] = (dexIdl.accounts ?? []).map((a: any) => a.name);
    assert.isTrue(
      siblingNames.some((n) => /poolquote|quotepool|quoteconfig/i.test(n)),
      "no sibling account naming a pool's quote asset. A quote-denominated pool " +
        "needs its quote mint recorded somewhere, and it cannot be on Pool. " +
        `DEX accounts today: ${siblingNames.join(", ")}`
    );
  });

  it("the pool's quote side lives in a vault, not as lamports on the PDA", () => {
    const hasQuoteVault = instructionNames.some((n) =>
      accountsOf(n).some((a) => /quote.*vault/i.test(a))
    );
    assert.isTrue(
      hasQuoteVault,
      "no quote vault anywhere in the DEX. `sol_reserves` is documented as " +
        "'lamports tracked as the SOL side (mirrors the Pool PDA lamports)', which " +
        "cannot hold an SPL token — a quote-denominated pool needs a token account."
    );
  });

  // ⚠️ THE QUOTE ACCOUNTS WERE INSERTED, NOT APPENDED, AND NOTHING CAUGHT IT.
  // c9485fb8 put `pool_quote` and `pool_quote_vault` at ordinals 5 and 6 of
  // SeedPool, which moved `authority` 5 -> 7 and `token_program` 6 -> 8.
  // Anchor matches POSITIONALLY, so the shifted `authority` slot is a SIGNER:
  // deploy the DEX without the launchpad and `migrate`'s CPI puts an
  // UncheckedAccount where a PDA-constrained Signer is expected. The struct's
  // own docblock states the invariant it had just broken — "DEPLOY THE LAUNCHPAD
  // BEFORE THE DEX ... MISSING ones are not [ignored]" — which is true only
  // while every change is an append.
  //
  // It survived because nothing measures it. `seed_pool` has no TS caller (the
  // market PDA must sign), so verify-client-ordinals cannot see it, and the
  // launchpad's CPI uses NAMED fields so the compiler renumbers both sides
  // together and stays silent. Only the deployed pair can disagree.
  //
  // A PINNED LIST IS THE RIGHT SHAPE HERE, unusually. Elsewhere in this repo a
  // hardcoded list is a second source of truth that rots — but the invariant
  // being asserted IS "this prefix never changes", so the pin failing when
  // somebody inserts an account is the entire point. Appending is still free.
  it("seed_pool's pre-Phase-I accounts keep their ordinals — quote accounts go LAST", () => {
    const before = ["config", "pool", "token_mint", "pool_token", "authority", "token_program"];
    const got = accountsOf("seed_pool");
    assert.isAbove(got.length, 0, "could not read seed_pool's accounts from the DEX IDL");
    assert.deepEqual(
      got.slice(0, before.length),
      before,
      "seed_pool's first six accounts are no longer the six it shipped with. " +
        "Anchor matches positionally, so an INSERT re-ordinals every later slot — " +
        "including `authority`, a Signer that migrate's CPI fills with the " +
        "launchpad's market PDA. Appending is free; inserting breaks the " +
        `deploy-order invariant this struct documents. Got: ${got.join(", ")}`
    );
    const quoteAt = got.findIndex((a) => /quote/i.test(a));
    assert.isTrue(
      quoteAt === -1 || quoteAt >= before.length,
      `a quote account sits at ordinal ${quoteAt}, inside the pre-existing six. ` +
        `Move it to the END. Got: ${got.join(", ")}`
    );
  });

  it("seed_pool can hand the pool quote tokens, so a quote market can graduate", () => {
    const seedAccounts = accountsOf("seed_pool");
    assert.isAbove(seedAccounts.length, 0, "seed_pool not found in the DEX IDL");
    assert.isTrue(
      seedAccounts.some((a) => /quote/i.test(a)),
      "seed_pool takes no quote account. The launchpad's `migrate` CPIs it with " +
        "lamports (lp_sol), so a quote market would graduate into a SOL-denominated " +
        "pool and the mismatch would be permanent — migrate is one-shot. " +
        `seed_pool accounts today: ${seedAccounts.join(", ")}`
    );
  });

  it("swap moves the pool's quote asset, not lamports, when the pool is quote-denominated", () => {
    const swapAccounts = accountsOf("swap");
    assert.isAbove(swapAccounts.length, 0, "swap not found in the DEX IDL");
    assert.isTrue(
      swapAccounts.some((a) => /quote/i.test(a)),
      "swap takes no quote account. Its SOL leg is system_program::transfer and its " +
        "direction flag is literally `sol_to_token`, so Big Red's LEG A cannot pay a " +
        "quote-denominated pool with the STRCx sitting in its quote vault. " +
        `swap accounts today: ${swapAccounts.join(", ")}`
    );
  });

  // ⚠️ THIS ASSERTION WAS TOO WEAK AND IT GAVE A FALSE GREEN.
  // It first checked only that execute_big_red had SOME account matching
  // /quote/i. Spec 4 added `pool_quote` for an unrelated reason — to satisfy
  // swap's required account — and this went green while Big Red still passed
  // `user_quote: None` at both CPI sites and could not spend the vault at all.
  // Shape, not provenance: the same failure this repo keeps finding in other
  // people's gates, in my own test.
  //
  // It now reads what the CPI actually PASSES. A name cannot satisfy it.
  it("execute_big_red passes the Big Red quote vault to swap, not None", () => {
    const src = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "../programs/sigma-launchpad/src/lib.rs"),
      "utf8"
    ) as string;
    const body = src.slice(src.indexOf("pub fn execute_big_red"), src.indexOf("require!(deployed,"));
    const cpiSites = (body.match(/sigma_dex::cpi::(swap|add_liquidity)\(/g) ?? []).length;
    assert.isAtLeast(cpiSites, 2, "expected LEG A and LEG B to both CPI the DEX");
    assert.isFalse(
      /user_quote:\s*None/.test(body),
      "execute_big_red passes `user_quote: None` to the DEX, so the Big Red QUOTE " +
        "vault is never the source of a fire. `raw_pot` also still reads " +
        "big_red_vault.lamports() — the SystemAccount — which is EMPTY on a quote " +
        "market because buy_v2 routed the creator leg to the token vault. Big Red " +
        "computes pot = 0 and fails BigRedUnderfunded on a market that has been " +
        "accruing the whole time."
    );
    assert.isTrue(
      /big_red_quote_vault/.test(body),
      "execute_big_red's body never mentions big_red_quote_vault, so it cannot be " +
        "reading the pot from it."
    );
  });

  // ⚠️ STILL OWED: a RUNTIME proof. The check above reads source, which is
  // stronger than a name but weaker than moving tokens. The real assertion is
  // a quote market that accrues through buy_v2, graduates into a quote pool,
  // fires, and ends with big_red_quote_vault DOWN and the creator's token
  // account UP. That needs quote variants of graduateAndMigrate and
  // executeBigRed, and it is the next piece of work — not a green yet.
});


// ═══════════════════════════════════════════════════════════════════════════
// PHASE I — RUNTIME PROOF (failing until init_pool_quote is wired into migrate)
//
// Every spec above reads SOURCE or IDL. They confirm init_pool_quote EXISTS and
// that seed_pool CAN branch. None asks whether anything ever CALLS it — and
// nothing does. `migrate` CPIs only seed_pool, so on a quote market
// `pool_quote` is empty, seed_pool takes the LAMPORT branch, and the market
// graduates into a SOL pool permanently. migrate is one-shot.
//
// That is the same shape-vs-provenance failure spec 5 had in its first
// version: an assertion satisfied by code existing rather than being reachable.
// Only a real graduation can tell the difference.
// ═══════════════════════════════════════════════════════════════════════════
describe("Phase I — runtime: a quote market graduates into a QUOTE pool", () => {
  const QDEC = 9; // 9dp: the only scale init_quote_config admits (QUOTE_DECIMALS_SUPPORTED)
  const poolQuotePda = (mint: PublicKey) => pda([seed("pool_quote"), mint.toBuffer()], dex.programId);
  const poolQuoteVaultPda = (mint: PublicKey) =>
    pda([seed("pool_quote_vault"), mint.toBuffer()], dex.programId);

  /** A launch whose pair asset is a 9-decimal SPL token, not SOL. */
  async function quoteMarket(creator: Keypair) {
    const quoteMint = await createQuoteMint(QDEC);
    const mint = await createLaunch(creator);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint), quoteMint,
        quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    return { mint, quoteMint };
  }

  // ⚠️ THE SCALE, NOT THE TRANSPORT. Everything else in this describe proves a
  //    quote market can MOVE the pair asset. This proves the program refuses an
  // asset whose SCALE it cannot express.
  //
  // The curve's two scale numbers are lamport literals: INIT_VIRTUAL_SOL =
  // 30 * 1e9 seeds m.virtual_sol (lib.rs:242) and GRADUATION_SOL_THRESHOLD =
  // 85 * 1e9 is what graduate compares real_sol_reserves against (lib.rs:744).
  // On a quote market those same raw u64s are reinterpreted as the pair asset's
  // base units, so the curve's SHAPE survives — 85/30 either way — and its
  // ABSOLUTE SCALE is silently SOL's nine decimals.
  //
  // Measured against the repo's own registry (src/lib/launchpad/quoteAssets.ts,
  // whose initVirtualQuoteRaw is 2_700_000_000 for a $1-pegged 6dp asset):
  //   solana:sol   (9dp)  bar 85_000_000_000 = 85 SOL        — correct
  //   solana:usdc  (6dp)  bar 85_000_000_000 = 85,000 USDC   — should be 7,650
  //   solana:usdg  (6dp)  same                               — 11.11x too high
  //   an 18dp mint        bar 85e9/1e18 ≈ 0.000000085 units  — graduates on dust
  // The creator picks quote_mint freely — InitQuoteConfig has no allowlist and
  // reject_hazardous_quote_mint checks only mint EXTENSIONS — so the low
  // direction is attacker-chosen, not hypothetical.
  //
  // contracts/evm/SigmaBondingCurve.sol:57 already states the principle the
  // Solana side broke: "The quote scale is a DEPLOY PARAMETER (`initVirtualQuote`),
  // not a constant, because the GRADUATION POINT IS PER-CHAIN while the curve's
  // shape is not." That contract keeps only the ratio as a constant.
  //
  // Wiring the registry's per-asset scale into the program is a separate,
  // sequenced round (new PDA, new authority instruction, an ABI change to a
  // struct this branch has already broken twice). Until then the program REFUSES
  // rather than half-supports — the same choice init_quote_config already makes
  // for presale modes with QuoteBuyFairLaunchOnly.
  it("init_quote_config REFUSES a pair asset whose decimals are not 9", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    // 6 decimals: USDC's, and what every other quote spec in this file used.
    const sixDp = await createQuoteMint(6);
    const mint = await createLaunch(creator);
    let threw: unknown = null;
    try {
      await launchpad.methods
        .initQuoteConfig()
        .accountsPartial({
          market: marketPda(mint), quoteMint: sixDp,
          quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
          bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
          creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([creator])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(
      threw,
      "init_quote_config ACCEPTED a 6-decimal pair asset. The curve's scale " +
        "constants are lamport literals, so this market's graduation bar is " +
        "85_000_000_000 of a 6-decimal asset = 85,000 whole units, against the " +
        "7,650 its own registry calibration (initVirtualQuoteRaw 2_700_000_000 x " +
        "85/30) calls for — 11.11x. With an 18-decimal mint the same bar is ~0 " +
        "and the market graduates on the first dust buy."
    );
    assert.match(
      String(threw),
      /QuoteScaleUnsupported/,
      "init_quote_config reverted, but not with the scale gate's error. Got: " +
        String(threw).slice(0, 300)
    );
    // And it created NOTHING — a partial init would strand the creator's rent,
    // the failure mode QuoteConfigTooLate's own docblock records.
    assert.isNull(
      await connection.getAccountInfo(quoteConfigPda(mint)),
      "the QuoteConfig account must not exist after a refusal"
    );
    assert.isNull(
      await connection.getAccountInfo(quoteVaultPda(mint)),
      "the quote vault must not exist after a refusal"
    );
  });

  // The positive half, so the refusal is not mistaken for "quote markets are off".
  it("and ACCEPTS a 9-decimal pair asset, where the lamport constants are exact", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const nineDp = await createQuoteMint(9);
    const mint = await createLaunch(creator);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint), quoteMint: nineDp,
        quoteConfig: quoteConfigPda(mint), quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint), bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    // `lpAccount`, not `launchpad.account`: with an `any` IDL the namespace is
    // not indexable by name and `test:anchor:types` fails on it (TS2339).
    const qc = await lpAccount.quoteConfig.fetch(quoteConfigPda(mint));
    assert.equal(qc.quoteDecimals, 9, "QuoteConfig stores the mint's decimals");
  });

  // ⚠️ buy_v2 HAD NO MINIMUM AT ALL, ONLY `quote_in > 0`.
  // v1 `buy` requires `sol_in >= MIN_BUY_LAMPORTS` (1_000_000 = 0.001 SOL,
  // constants.rs:101) and buy_v2 required only that the amount be non-zero
  // (lib.rs:1918). A dust floor exists to stop one-lamport trades from being a
  // free write amplifier: every buy touches the Market, both vaults, Big Red's
  // vault and the creator's ATA, and rewrites last_activity_at — which also
  // resets the 90-day stall clock, so dust can hold a dead market off
  // sweep_stalled_lp_reserve indefinitely.
  //
  // The value is MIRRORED, not chosen: the same MIN_BUY_LAMPORTS v1 uses. That is
  // only sound because init_quote_config now admits 9-decimal pair assets only
  // (QUOTE_DECIMALS_SUPPORTED), so 1_000_000 raw is the same relative floor on a
  // quote market as it is on a SOL market. Before that refusal landed, mirroring
  // a lamport constant onto a 6-decimal asset would have made the floor 1000x
  // stricter in real terms — the scale defect this branch fixed one commit ago.
  it("buy_v2 REFUSES a trade below MIN_BUY_LAMPORTS, as v1 does", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);
    const { mint, quoteMint } = await quoteMarket(creator);
    const buyerQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, buyer.publicKey
    );
    const creatorQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, creator.publicKey
    );
    const buyerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey
    );
    await fundQuote(quoteMint, buyerQuote, 1_000_000_000);
    // ⚠️ BOTH CALL SITES BELOW TAKE AN INLINE LITERAL, NOT A SHARED `accounts`
    // VARIABLE, AND THAT IS NOT STYLE. scripts/verify-caller-accounts.ts treats a
    // site it cannot parse as a FAILURE rather than a skip — "a call site this gate
    // cannot parse is a FAILURE, not a skip" — and a hoisted object is exactly that.
    // The first draft of this spec hoisted one and the gate caught it. The
    // duplication is the price of a gate that cannot miss a truncated account list,
    // which is the defect class it was built for after four incidents.
    // One base unit BELOW the floor v1 enforces.
    let threw: unknown = null;
    try {
      await launchpad.methods
        .buyV2(new BN(999_999), new BN(1))
        .accountsPartial({
          config: lpConfig(),
          market: marketPda(mint),
          quoteConfig: quoteConfigPda(mint),
          mint,
          quoteMint,
          vaultToken: vaultTokenPda(mint),
          vault: vaultAuthPda(mint),
          quoteVault: quoteVaultPda(mint),
          bigRedQuoteVault: bigRedQuoteVaultPda(mint),
          bigRedState: bigRedStatePda(mint),
          user: buyer.publicKey,
          userToken: buyerToken,
          userQuote: buyerQuote,
          creator: creator.publicKey,
          creatorQuote,
          tokenProgram: TOKEN_PROGRAM_ID,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(
      threw,
      "buy_v2 ACCEPTED 999_999 base units. v1 refuses anything under MIN_BUY_LAMPORTS " +
        "(1_000_000); buy_v2 required only `quote_in > 0`, so the quote path had no dust " +
        "floor at all — and every such trade resets last_activity_at, which is the same " +
        "clock sweep_stalled_lp_reserve reads."
    );
    assert.match(
      String(threw),
      /TradeTooSmall/,
      "buy_v2 reverted, but not with the floor's error. Got: " + String(threw).slice(0, 300)
    );
    // And the floor itself is EXACTLY v1's, not merely "some minimum": one unit
    // more must be accepted, which is what pins the two paths to one value.
    await launchpad.methods
      .buyV2(new BN(1_000_000), new BN(1))
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(mint),
        quoteConfig: quoteConfigPda(mint),
        mint,
        quoteMint,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedState: bigRedStatePda(mint),
        user: buyer.publicKey,
        userToken: buyerToken,
        userQuote: buyerQuote,
        creator: creator.publicKey,
        creatorQuote,
        tokenProgram: TOKEN_PROGRAM_ID,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer])
      .rpc();
    const m = await lpAccount.market.fetch(marketPda(mint));
    assert.isTrue(
      Number(m.realSolReserves) > 0,
      "the at-the-floor buy must succeed, so the floor is v1's value and not something stricter"
    );
  });


  async function buyV2(
    buyer: Keypair, mint: PublicKey, quoteMint: PublicKey, creator: PublicKey,
    buyerToken: PublicKey, buyerQuote: PublicKey, creatorQuote: PublicKey, amount: BN
  ) {
    await launchpad.methods
      .buyV2(amount, new BN(1))
      .accountsPartial({
        config: lpConfig(), market: marketPda(mint), quoteConfig: quoteConfigPda(mint),
        mint, quoteMint, vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
        quoteVault: quoteVaultPda(mint), bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedState: bigRedStatePda(mint), user: buyer.publicKey, userToken: buyerToken,
        userQuote: buyerQuote, creator, creatorQuote,
        tokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer])
      .rpc();
  }

  /** graduate → init_pool → migrate, the QUOTE variant of graduateAndMigrate. */
  async function graduateAndMigrateQuote(
    payer: Keypair, mint: PublicKey, quoteMint: PublicKey
  ): Promise<bigint> {
    const market = marketPda(mint);
    // The treasury's own account in the pair asset. `graduate` pays the
    // protocol leg in the asset it was collected in, so this must exist.
    const treasuryQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, treasury);
    await launchpad.methods
      .graduate()
      .accountsPartial({
        config: lpConfig(), market, treasury, signer: payer.publicKey,
        marketQuoteVault: quoteVaultPda(mint),
        treasuryQuote,
        quoteMint,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([payer])
      .rpc();

    // THE authoritative LP leg, read between graduate and migrate: `graduate`
    // folds the accrued LP fee reserve into it, and `migrate` zeroes it.
    const lpLeg = BigInt(
      (await lpAccount.market.fetch(market)).lpReservedSol.toString()
    );

    const pool = poolPda(mint);
    const poolToken = ataOf(mint, pool, true);
    await dex.methods
      .initPool()
      .accountsPartial({
        config: dexConfig(), pool, tokenMint: mint, lpMint: lpMintPda(mint), poolToken,
        payer: payer.publicKey, tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([payer])
      .rpc();

    await launchpad.methods
      .migrate()
      .accountsPartial({
        config: lpConfig(), market, mint,
        vault: vaultAuthPda(mint), vaultToken: vaultTokenPda(mint),
        dexProgram: dex.programId, dexConfig: dexConfig(), pool, poolToken,
        tokenProgram: TOKEN_PROGRAM_ID,
        // The quote leg, stated in full — this is the path under test.
        marketQuoteVault: quoteVaultPda(mint),
        poolQuoteVault: poolQuoteVaultPda(mint),
        quoteMint,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        payer: provider.wallet.publicKey,
        systemProgram: SystemProgram.programId,
        treasury, // Migrate::treasury, appended last (review 2026-11-01)
        // Migrate::creator_handoff, APPENDED LAST (fee sharing, 2026-11-15): the
        // ["creator_handoff", mint] slot — empty unless the creator leg was handed over.
        creatorHandoff: creatorHandoffPda(mint),
      })
      .rpc();
    return lpLeg;
  }

  /** A quote market bought out across the curve and graduated into a pool. */
  async function freshQuoteGraduated(buybackBps: number, targetSol: BN = sol(1)) {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 30);
    await airdrop(buyer.publicKey, 30);
    const { mint, quoteMint } = await quoteMarket(creator);
    // A non-zero AUTO target so the fire is PERMISSIONLESS: `threshold_met`
    // is `target_sol > 0 && pool.sol_reserves >= target_sol`, so a zero target
    // silently forces the MANUAL (creator/keeper) path.
    await configureBigRed(creator, mint, true, buybackBps, targetSol);

    const buyerQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, buyer.publicKey);
    const creatorQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, creator.publicKey);
    const buyerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey);
    // The curve axis is the config's INIT_VIRTUAL_SOL either way — a quote
    // market counts BASE UNITS on the same numbers, so graduation is 85e9 of
    // them. Mint comfortably past that.
    await fundQuote(quoteMint, buyerQuote, 300_000_000_000);

    // Accrue across the curve, in the same 10e9 steps the SOL helper uses.
    const cfg = await lpAccount.config.fetch(lpConfig());
    const threshold = new BN(cfg.graduationSolThreshold);
    for (let i = 0; i < 12; i++) {
      const m = await lpAccount.market.fetch(marketPda(mint));
      if (new BN(m.realSolReserves).gte(threshold)) break;
      await buyV2(buyer, mint, quoteMint, creator.publicKey,
        buyerToken, buyerQuote, creatorQuote, new BN(10_000_000_000));
    }
    const pot = await tokenBal(bigRedQuoteVaultPda(mint));
    assert.isTrue(pot > 0n, "precondition: the creator leg accrued in the QUOTE vault");

    const lpLeg = await graduateAndMigrateQuote(buyer, mint, quoteMint);
    return { mint, quoteMint, creator, buyer, creatorQuote, lpLeg, pot };
  }

  it("after migrate, PoolQuote is live and the pool holds QUOTE, not lamports", async () => {
    const { mint, quoteMint, lpLeg } = await freshQuoteGraduated(10_000);

    const pqInfo = await connection.getAccountInfo(poolQuotePda(mint));
    assert.isNotNull(
      pqInfo,
      "PoolQuote does not exist after migrate. `migrate` CPIs only seed_pool, and " +
        "nothing CPIs init_pool_quote — which requires the launchpad's market PDA " +
        "as a Signer, so only the launchpad can create it. seed_pool therefore reads " +
        "`pool_quote` as empty, takes the LAMPORT branch, and the market graduates " +
        "into a SOL-denominated pool. migrate is ONE-SHOT: there is no second attempt."
    );
    const pq: any = await dexAccount.poolQuote.fetch(poolQuotePda(mint));
    assert.isTrue(new PublicKey(pq.quoteMint).equals(quoteMint), "PoolQuote names the pair asset");
    assert.equal(pq.quoteDecimals, QDEC, "PoolQuote stores the mint's decimals");

    // The LP leg is QUOTE TOKENS in the pool's quote vault, and `sol_reserves`
    // — the field the curve math reads — counts those base units, not lamports.
    const vaultBal = await tokenBal(poolQuoteVaultPda(mint));
    const pool: any = await dexAccount.pool.fetch(poolPda(mint));
    assert.equal(
      vaultBal.toString(), lpLeg.toString(),
      "the market's quote LP leg did not land in the pool's quote vault"
    );
    assert.equal(
      pool.solReserves.toString(), vaultBal.toString(),
      "pool.sol_reserves does not match the quote vault it is supposed to be " +
        "denominated in — the pool was seeded from the wrong balance"
    );
    assert.isTrue(pool.graduated, "pool graduated");

    // And nothing rode in as lamports: the pool PDA holds rent, not a SOL leg.
    const poolLamports = await connection.getBalance(poolPda(mint));
    const rent = await connection.getMinimumBalanceForRentExemption(pqInfo!.data.length);
    assert.isBelow(
      poolLamports, Number(lpLeg),
      `pool holds ${poolLamports} lamports — a quote market seeded a SOL pool ` +
        `(rent for a PoolQuote is ${rent})`
    );
  });

  // ── THE OWED RUNTIME PROOF ────────────────────────────────────────────────
  // Every earlier quote spec reads SOURCE or IDL: they prove the instructions
  // exist, that the branches are written, that the CPI passes the quote vault.
  // None of them moves a token. This one does: a pot accrued in the pair asset,
  // a fire, and the two legs landing with the CREATOR.
  it("execute_big_red drains the QUOTE pot and pays the creator both legs", async () => {
    // 70/30 so BOTH legs run — LEG A buys tokens for the creator, LEG B adds
    // two-sided liquidity and forwards the LP. LEG B is the add_liquidity
    // quote branch, which no source-reading gate can prove is reachable.
    const { mint, quoteMint, creator, buyer, creatorQuote, pot } =
      await freshQuoteGraduated(7_000);

    const potVault = bigRedQuoteVaultPda(mint);
    assert.isTrue(
      (await tokenBal(potVault)) === pot,
      "the pot is still in the quote vault after graduation"
    );

    // The swap's fee legs are paid in the pool's asset, so their destinations
    // are quote accounts. The cranker funds them, as it funds every other ATA.
    const dexTreasuryQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, dexTreasury);

    const creatorToken = ataOf(mint, creator.publicKey);
    const creatorLp = ataOf(lpMintPda(mint), creator.publicKey);

    await launchpad.methods
      .executeBigRed()
      .accountsPartial(
        execAccounts(mint, creator.publicKey, buyer.publicKey, {
          bigRedQuoteVault: potVault,
          poolQuoteVault: poolQuoteVaultPda(mint),
          quoteMint,
          dexTreasuryQuote,
          creatorQuote,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
        } as any)
      )
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
      .signers([buyer])
      .rpc();

    // THE POT MOVED, AND IT MOVED AS QUOTE TOKENS.
    const potAfter = await tokenBal(potVault);
    assert.isTrue(
      potAfter < pot,
      `the Big Red QUOTE vault did not drain: ${pot} → ${potAfter}. The fire ran ` +
        `against lamports the vault does not hold, or took the SOL branch on a ` +
        `quote market.`
    );

    // LEG A — bought tokens, with the creator.
    assert.isTrue(
      (await tokenBal(creatorToken)) > 0n,
      "LEG A bought no tokens for the creator"
    );
    // LEG B — LP, with the creator. This is the add_liquidity quote branch.
    assert.isTrue(
      (await tokenBal(creatorLp)) > 0n,
      "LEG B minted no LP to the creator — add_liquidity's quote branch did not run"
    );

    // And the one-shot latched.
    const brs: any = await lpAccount.bigRedState.fetch(bigRedStatePda(mint));
    assert.isTrue(brs.autoFired, "the one-shot latch did not set");
  });

  // ── HIGH — A LAMPORT RENT TEST MUST NOT DECIDE A QUOTE FEE ───────────────
  // `swap` computes, unconditionally and BEFORE it has even worked out whether
  // the pool is quote-denominated:
  //
  //     let rent_min = Rent::get()?.minimum_balance(0);
  //     let creator_lamports  = ctx.accounts.creator.as_ref().map(|c| c.lamports());
  //     let referrer_lamports = ctx.accounts.referrer.as_ref().map(|r| r.lamports());
  //     …
  //     let is_quote = !ctx.accounts.pool_quote.data_is_empty();   // ← LATER
  //
  // then hands those to `fold_sub_rent_fees`, which diverts a fee to House when
  // `recipient_lamports + fee < rent_min`. That guard is correct for a LAMPORT
  // payout: crediting a system account below rent-exemption would fail, so the
  // leg is folded rather than reverting the swap.
  //
  // On a QUOTE pool the fee is an SPL transfer into a token account that already
  // exists. The recipient's SOL balance has nothing to do with whether it can be
  // paid — so a creator whose wallet happens to hold less than ~0.0009 SOL has
  // their PAIR-ASSET fee taken and given to House, on every trade, forever.
  // Nothing reverts and nothing logs it.
  //
  // Same shape as the criticals again: a real guard, correct in the asset it was
  // written for, silently wrong in the other.
  it("a creator with no SOL is still paid their QUOTE fee, not folded to House", async () => {
    const { mint, quoteMint, creator, buyer, creatorQuote } = await freshQuoteGraduated(7_000);

    // ── Put the creator below the rent floor. ──
    // fold_sub_rent_fees fires when `lamports + fee < rent_min`, and rent_min
    // for a 0-data account is ~890,880.
    //
    // ⚠️ THE ONLY WAY TO GET THERE IS ZERO, AND FINDING THAT OUT CORRECTED THE
    // TEST. Draining to a small non-zero balance is IMPOSSIBLE: the runtime
    // rejects it with "Transaction results in an account with insufficient funds
    // for rent" — a funded system account may not be left below the minimum.
    // Transferring the FULL balance is allowed, and deallocates the account.
    //
    // So the reachable precondition is a creator wallet that holds nothing —
    // one that withdrew everything, which is an ordinary thing for a creator to
    // do. `lamports()` on a non-existent account reads 0, and `creator_quote`
    // still records its owner pubkey, so the fee leg is fully resolvable. The
    // bug needs no exotic state, just an empty wallet.
    const rentMin = await connection.getMinimumBalanceForRentExemption(0);
    const bal = await connection.getBalance(creator.publicKey);
    const sink = Keypair.generate();
    // The PROVIDER pays the fee, so the creator can send its entire balance.
    await provider.sendAndConfirm!(
      new anchor.web3.Transaction().add(
        SystemProgram.transfer({
          fromPubkey: creator.publicKey,
          toPubkey: sink.publicKey,
          lamports: bal,
        })
      ),
      [creator]
    );
    const drained = await connection.getBalance(creator.publicKey);
    assert.isBelow(
      drained, rentMin,
      `precondition: the creator must sit below rent-exemption (${drained} vs ${rentMin})`
    );

    // A trader buys the launch token with the pair asset. Fees come out of the
    // QUOTE side, so the creator's leg is a token transfer into creatorQuote.
    const traderQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, buyer.publicKey);
    const traderToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey);
    await fundQuote(quoteMint, traderQuote, 20_000_000_000);
    const dexTreasuryQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, dexTreasury);

    const creatorQuoteBefore = await tokenBal(creatorQuote);
    const houseQuoteBefore = await tokenBal(dexTreasuryQuote);

    // ⚠️ THE TRADE HAS TO BE SMALL, AND THE FIRST VERSION OF THIS TEST WAS NOT.
    // The guard compares a fee against `rent_min` (~890,880) — a LAMPORT
    // quantity — while on a quote pool the fee is in the pair asset's BASE
    // UNITS. So the fold only fires when the creator's fee is NUMERICALLY below
    // that floor, whatever it is worth. At 40 bps that means an input under
    // ~222,720,000 base units. A 2,000,000,000 input yields a 8,000,000 fee,
    // sails past the floor, and the test passed against the BUGGY program —
    // which is exactly the false green this repo keeps catching.
    //
    // 50,000,000 raw in => a 200,000 creator fee, well
    // under the floor. That is an ordinary small trade, not a contrived one.
    const QUOTE_IN = 50_000_000n;
    const CREATOR_BPS = 40n;   // STD_CREATOR_FEE_BPS — what remains after the slice
    const HOUSE_BPS = 60n;     // STD_HOUSE_FEE_BPS
    const REFERRAL_BPS = 10n;  // STD_REFERRAL_FEE_BPS — the team-wallet slice
    // ⚠️ THIS COMMENT SAID "no referrer, folds to House by design" AND IT WAS
    // THE DEFECT, not the design. The slice is carved out of the CREATOR's 50,
    // so with no team wallet it returns to the creator: this trade pays the
    // creator 50 bps and Sigma exactly 60. See the regression block at the end
    // of this file.
    const CREATOR_LEG_BPS = CREATOR_BPS + REFERRAL_BPS; // 50 — the whole leg
    await dex.methods
      .swap(new BN(QUOTE_IN.toString()), new BN(0), true) // quote -> token
      .accountsPartial({
        config: dexConfig(),
        pool: poolPda(mint),
        tokenMint: mint,
        poolToken: ataOf(mint, poolPda(mint), true),
        user: buyer.publicKey,
        userToken: traderToken,
        treasury: dexTreasury,
        creator: creator.publicKey,
        referrer: null,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        poolQuote: poolQuotePda(mint),
        poolQuoteVault: poolQuoteVaultPda(mint),
        quoteMint,
        userQuote: traderQuote,
        treasuryQuote: dexTreasuryQuote,
        creatorQuote,
        referrerQuote: null,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([buyer])
      .rpc();

    const creatorGain = (await tokenBal(creatorQuote)) - creatorQuoteBefore;
    const houseGain = (await tokenBal(dexTreasuryQuote)) - houseQuoteBefore;

    assert.isTrue(
      creatorGain > 0n,
      `the creator was paid NOTHING in quote while House gained ${houseGain}. ` +
        `Their SOL balance (${drained} lamports, below the ${rentMin} rent floor) ` +
        "decided a PAIR-ASSET fee: fold_sub_rent_fees applied a lamport " +
        "rent-exemption test to an SPL transfer into a token account that already " +
        "exists. Nothing reverted and nothing logged it."
    );

    // ── AND HOUSE MUST NOT BE HOLDING THE CREATOR'S LEG. ──
    // ⚠️ THIS WAS A CEILING-ONLY ASSERT, AND A CEILING IS WHAT LET THE WRONG
    // FIGURE STAND. It read `houseGain < house + referral + creator` and called
    // `house + referral` (70 bps) the "honest figure", so the 10 bps diversion
    // sailed through the very test written to catch a diversion. Both legs are
    // now pinned by EQUALITY: the creator keeps their whole 50 bps because no
    // team wallet was named, and Sigma takes exactly its own 60 — never 70.
    const honestHouse = (QUOTE_IN * HOUSE_BPS) / 10_000n;
    assert.equal(
      houseGain,
      honestHouse,
      `House gained ${houseGain} where its constant is ${honestHouse}. The ` +
        "undelegated 10 bps folded to House instead of back to the creator's leg."
    );
    assert.equal(
      creatorGain,
      (QUOTE_IN * CREATOR_LEG_BPS) / 10_000n,
      `the creator was paid ${creatorGain} where their FULL leg is ` +
        `${(QUOTE_IN * CREATOR_LEG_BPS) / 10_000n}. With no team wallet named they keep all 0.50%.`
    );
  });

  // ── A PAIR POOL NEVER TIERS (founder, 2026-11-15) ────────────────────────
  // The DEX's fee tier is the pool's market cap IN LAMPORTS against a lamport
  // threshold. A pair pool's `sol_reserves` counts the PAIR ASSET's base
  // units and there is no pair→SOL price on chain, so the number means
  // nothing there: `swap_tier_is_large` pins a quote pool to STANDARD before
  // it looks at a reserve. Proven with a pool whose raw figures are FAR past
  // the line — 2,000 units of a 9-decimal asset bought in, so the same
  // arithmetic on a SOL pool would say LARGE — still charging 1.30%.
  it("a QUOTE pool is PINNED TO STANDARD: bought far past what would be the line on a SOL pool, it still charges creator 0.50% · Sigma 0.60% · total 1.30%", async () => {
    const { mint, quoteMint, creator, buyer, creatorQuote } = await freshQuoteGraduated(7_000);
    const payer = (provider.wallet as any).payer as Keypair;
    const traderQuote = await createAssociatedTokenAccountIdempotent(connection, payer, quoteMint, buyer.publicKey);
    const traderToken = await createAssociatedTokenAccountIdempotent(connection, payer, mint, buyer.publicKey);
    const dexTreasuryQuote = await createAssociatedTokenAccountIdempotent(connection, payer, quoteMint, dexTreasury);
    await fundQuote(quoteMint, traderQuote, 2_100_000_000_000n);
    const swapQuote = (quoteIn: bigint) =>
      dex.methods
        .swap(new BN(quoteIn.toString()), new BN(0), true)
        .accountsPartial({
          config: dexConfig(),
          pool: poolPda(mint),
          tokenMint: mint,
          poolToken: ataOf(mint, poolPda(mint), true),
          user: buyer.publicKey,
          userToken: traderToken,
          treasury: dexTreasury,
          creator: creator.publicKey,
          referrer: null,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          poolQuote: poolQuotePda(mint),
          poolQuoteVault: poolQuoteVaultPda(mint),
          quoteMint,
          userQuote: traderQuote,
          treasuryQuote: dexTreasuryQuote,
          creatorQuote,
          referrerQuote: null,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([buyer])
        .rpc();
    // 2,000 units in: the raw reserves go from ≈85e9 to ≈2,063e9.
    await swapQuote(2_000_000_000_000n);
    const p: any = await dexAccount.pool.fetch(poolPda(mint));
    const supply = await mintSupply(connection, mint);
    assert.isTrue(
      isLargeCap(supply, BigInt(p.solReserves.toString()), BigInt(p.tokenReserves.toString())),
      "fixture: by the raw numbers alone this pool is past the line — only the quote pin keeps it STANDARD"
    );
    const creator0 = await tokenBal(creatorQuote);
    const house0 = await tokenBal(dexTreasuryQuote);
    const res0 = BigInt(p.solReserves.toString());
    const QUOTE_IN = 1_000_000_001n; // local — awkward on purpose: the total rounds up
    await swapQuote(QUOTE_IN);
    const creatorGain = (await tokenBal(creatorQuote)) - creator0;
    const houseGain = (await tokenBal(dexTreasuryQuote)) - house0;
    assert.equal(houseGain, floorBps(QUOTE_IN, 60), "Sigma's 60 bps — the STANDARD leg, not the LARGE tier's 5");
    assert.equal(creatorGain, floorBps(QUOTE_IN, 40) + floorBps(QUOTE_IN, 10), "the creator's whole 50 bps — not the LARGE tier's 5");
    const p1: any = await dexAccount.pool.fetch(poolPda(mint));
    assert.equal(
      BigInt(p1.solReserves.toString()) - res0,
      QUOTE_IN - creatorGain - houseGain,
      "the pool kept principal + the LP leg (which carries the rounded-up lamport: total 13,000,001)"
    );
    assert.equal(ceilBps(QUOTE_IN, 130).toString(), "13000001");
  });

  // ── CRITICAL #2 — LP ON A QUOTE POOL MUST BE REDEEMABLE ──────────────────
  // `add_liquidity` branches on `pool_quote`; `remove_liquidity` does not
  // mention it anywhere. It pays the quote side with `debit_pool`, a LAMPORT
  // debit against a Pool PDA that on a quote pool holds nothing but rent — so
  // the rent-exemption guard refuses and the whole redemption reverts.
  //
  // That makes every LP position on a quote pool PERMANENT, with no other exit
  // in the program. And it is not hypothetical for the creator: the fire test
  // above proves LEG B mints them LP, so Big Red hands the creator a position
  // it cannot take back out. Depositing into a one-way door is the fund-trap
  // shape this codebase treats as a standing rule, not a nice-to-have.
  it("remove_liquidity returns the QUOTE side, so quote-pool LP is not a one-way door", async () => {
    const { mint, quoteMint, creator, creatorQuote } = await freshQuoteGraduated(7_000);

    // Fire, so the creator is holding LP exactly as Big Red leaves them.
    const dexTreasuryQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, dexTreasury);
    await launchpad.methods
      .executeBigRed()
      .accountsPartial(
        execAccounts(mint, creator.publicKey, creator.publicKey, {
          bigRedQuoteVault: bigRedQuoteVaultPda(mint),
          poolQuoteVault: poolQuoteVaultPda(mint),
          quoteMint,
          dexTreasuryQuote,
          creatorQuote,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
        } as any)
      )
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
      .signers([creator])
      .rpc();

    const creatorLp = ataOf(lpMintPda(mint), creator.publicKey);
    const lpHeld = await tokenBal(creatorLp);
    assert.isTrue(lpHeld > 0n, "precondition: LEG B left the creator holding LP");

    const quoteBefore = await tokenBal(creatorQuote);
    const tokenBefore = await tokenBal(ataOf(mint, creator.publicKey));

    let threw: unknown = null;
    try {
      await dex.methods
        .removeLiquidity(new BN(lpHeld.toString()), new BN(0), new BN(0))
        .accountsPartial({
          config: dexConfig(),
          pool: poolPda(mint),
          tokenMint: mint,
          lpMint: lpMintPda(mint),
          poolToken: ataOf(mint, poolPda(mint), true),
          user: creator.publicKey,
          userToken: ataOf(mint, creator.publicKey),
          userLp: creatorLp,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          poolQuote: poolQuotePda(mint),
          poolQuoteVault: poolQuoteVaultPda(mint),
          quoteMint,
          userQuote: creatorQuote,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([creator])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNull(
      threw,
      "remove_liquidity REVERTED on a quote pool. It pays the quote side with " +
        "debit_pool, a LAMPORT debit: `sol_out` is ~85e9 QUOTE base units while " +
        "the Pool PDA holds only rent, so checked_sub underflows and the whole " +
        "redemption reverts with MathOverflow — BelowRentExempt would be next if " +
        "it got that far. add_liquidity branches on pool_quote; this instruction " +
        `never mentions it, so the position can never be withdrawn. Error: ${String(threw).slice(0, 200)}`
    );

    // Both sides came back, in the pool's own assets.
    const quoteAfter = await tokenBal(creatorQuote);
    const tokenAfter = await tokenBal(ataOf(mint, creator.publicKey));
    assert.isTrue(
      quoteAfter > quoteBefore,
      `the QUOTE side did not come back: ${quoteBefore} -> ${quoteAfter}. ` +
        "A redemption that returns only the launch token pays half the position " +
        "and silently keeps the rest."
    );
    assert.isTrue(
      tokenAfter > tokenBefore,
      `the TOKEN side did not come back: ${tokenBefore} -> ${tokenAfter}`
    );
    // The LP was actually burned, so this is a redemption and not a free top-up.
    assert.equal(
      (await tokenBal(creatorLp)).toString(), "0",
      "the LP was not burned — value left the pool without the claim being retired"
    );
    // And the pool's own books agree with the vault it paid out of.
    const pool: any = await dexAccount.pool.fetch(poolPda(mint));
    assert.equal(
      pool.solReserves.toString(),
      (await tokenBal(poolQuoteVaultPda(mint))).toString(),
      "pool.sol_reserves and the quote vault disagree after the withdrawal"
    );
  });
});

// ⚠️ S1+S3: the on-chain open gate and the decaying snipe fee, in ONE layout change.
//
// Market gained TWO fields, not one. `last_activity_at` is rewritten by every buy and
// sell (lib.rs:265, 552, 715, 2050, 2194), so elapsed-since-creation is not derivable
// from it — a snipe fee anchored to it would reset on every trade and tax forever. So
// `created_at` survives untouched, and `trading_starts_at` is stamped beside it.
//
// ── THE COUPLING, WHICH IS WHY THESE SHIP TOGETHER ──
// The fee decays over 3 seconds. Anchored to CREATION, any delay of 3s or more means
// trading opens after it has already reached zero — dead code for every delayed launch,
// and "still charges the opening rate" would be unsatisfiable by construction rather
// than merely failing. It is anchored to `trading_starts_at`, exactly as EVM's
// SigmaBondingCurve does after E3. With delay 0 the two timestamps are equal.
//
// ── NO CLOCK CONTROL, AND THAT IS FINE HERE ──
// This suite has no bankrun, which is why the 90-day sweep window is untestable. These
// windows are SECONDS, so they are slept through for real — every wait below is genuine
// elapsed time on the validator, not a warp.
describe("S1+S3 — the open gate and the snipe fee, anchored together", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("a buy BEFORE trading_starts_at is refused", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);
    const mint = await createLaunch(creator, 3600); // an hour out
    let threw: unknown = null;
    try {
      await buy(buyer, mint, sol(1));
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(
      threw,
      "the curve accepted a buy on a market whose trading_starts_at is an hour away"
    );
    assert.match(String(threw), /TradingNotOpen/, `got: ${String(threw).slice(0, 220)}`);
  });

  it("a SELL before trading_starts_at is refused too — both directions", async () => {
    const creator = Keypair.generate();
    const seller = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(seller.publicKey, 20);
    const mint = await createLaunch(creator, 3600);
    const market = marketPda(mint);
    const { creator: mktCreator } = await lpAccount.market.fetch(market);
    const sellerToken = await createAssociatedTokenAccountIdempotent(
      connection, seller, mint, seller.publicKey
    );
    let threw: unknown = null;
    try {
      await launchpad.methods
        .sell(new BN(1_000), new BN(0))
        .accountsPartial({
          config: lpConfig(), market,
          vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
          user: seller.publicKey, userToken: sellerToken,
          treasury, creator: mktCreator,
          bigRedVault: bigRedVaultPda(mint),
          tokenProgram: TOKEN_PROGRAM_ID,
          mint,
        })
        .signers([seller])
        .rpc();
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(threw, "a gate on buy alone leaves the pre-open window one-directional");
    assert.match(String(threw), /TradingNotOpen/, `got: ${String(threw).slice(0, 220)}`);
  });

  it("a buy AT and AFTER the open succeeds — the boundary is inclusive", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);
    const mint = await createLaunch(creator, 2);
    const before = await lpAccount.market.fetch(marketPda(mint));
    assert.equal(
      Number(before.tradingStartsAt) - Number(before.createdAt),
      2,
      "trading_starts_at must be created_at + the requested delay"
    );
    await sleep(2500); // real elapsed seconds; this suite cannot warp
    await buy(buyer, mint, sol(1));
    const after = await lpAccount.market.fetch(marketPda(mint));
    assert.isTrue(Number(after.realSolReserves) > 0, "the buy at/after the open did not execute");
  });

  it("created_at is IMMUTABLE across trades, which is what makes it an anchor", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);
    const mint = await createLaunch(creator, 0);
    const before = await lpAccount.market.fetch(marketPda(mint));
    await buy(buyer, mint, sol(1));
    await sleep(1200);
    await buy(buyer, mint, sol(1));
    const after = await lpAccount.market.fetch(marketPda(mint));
    assert.equal(
      Number(after.createdAt),
      Number(before.createdAt),
      "a trade rewrote created_at — the fee anchor would reset on every buy and tax forever"
    );
    assert.equal(
      Number(after.tradingStartsAt),
      Number(before.tradingStartsAt),
      "a trade rewrote trading_starts_at — the open must not move after buyers priced it"
    );
    assert.isTrue(
      Number(after.lastActivityAt) > Number(before.lastActivityAt),
      "fixture: last_activity_at SHOULD move, which is exactly what distinguishes it"
    );
  });

  // ── S1 — THE DECAYING SNIPE FEE ────────────────────────────────────────────
  //
  // 99% at the open, halving each whole second, hard zero from 3s. Mirrored bit
  // for bit from SigmaBondingCurve.snipeTaxBps, and anchored to
  // `trading_starts_at` rather than to creation — which is the coupling the
  // third spec below makes executable rather than asserted in a comment.
  //
  // It accrues to `lp_fee_reserve`, which is EVM's `snipeTaxToLp` deploy
  // default: what the snipers pay seeds the pool the market graduates into.
  // There is deliberately NO flag here. EVM's is an immutable constructor
  // argument; the Solana twin would be a Config field, which is a second layout
  // change and a parameter with no product decision behind it.

  type Snap = Awaited<ReturnType<typeof snap>>;

  /** One consistent view of every account a buy moves. */
  async function snap(mint: PublicKey, buyer: PublicKey, creator: PublicKey) {
    const market = marketPda(mint);
    const m = await lpAccount.market.fetch(market);
    return {
      curve: BigInt(m.realSolReserves.toString()),
      lp: BigInt(m.lpFeeReserve.toString()),
      treas: BigInt(m.protocolFeeReserve.toString()),
      tokensLeft: BigInt(m.realTokenReserves.toString()),
      // ⚠️ NO EXPLICIT COMMITMENT, AND THAT IS THE WHOLE FIX. `fetch` above reads
      // at the provider's commitment, which Anchor defaults to "processed";
      // asking getBalance for "confirmed" reads a LAGGING view, so the account
      // deltas were real while every wallet delta came back zero. Two levels in
      // one snapshot is the defect — not which level.
      marketLamports: BigInt(await connection.getBalance(market)),
      buyerLamports: BigInt(await connection.getBalance(buyer)),
      // Review 2026-11-01 (H-1): the creator's leg is credited to the
      // system-owned ["fee_vault", creator] PDA under the launchpad id, never
      // to the wallet — the wallet is snapshotted so `charges` can prove it
      // did NOT move, the vault so the leg can be read where it lands.
      creatorLamports: BigInt(await connection.getBalance(creator)),
      creatorVault: BigInt(await connection.getBalance(vaultOf(creator))),
      rentFloor: await rentFloor(),
      // ⚠️ RENT, NOT A FEE, AND IT HAS TO BE NAMED RATHER THAN TOLERATED.
      // `buy` carries `contribution` as init_if_needed (lib.rs Buy, ordinal 8),
      // so a buyer's FIRST purchase on a market also funds an 82-byte PDA out of
      // their own wallet: (128 + 82) x 6960 = 1,461,600 lamports. The
      // conservation assertion below came up exactly that much short, and the
      // wrong repair is a bigger tolerance — a tolerance that swallows 1.46e6
      // also swallows a real leak. Snapshot the account instead.
      contributionLamports: BigInt(
        await connection.getBalance(contributionPda(market, buyer))
      ),
    };
  }

  /** What the program actually charged, derived from ON-CHAIN DELTAS ALONE.
   *
   *  Never from the implementation's own arithmetic: a test that recomputes the
   *  formula under test agrees with itself by construction, which is precisely
   *  how verify-quote-registry passed a wrong graduation bar for three review
   *  rounds. `fee` is recovered from the creator's leg, the one slice that
   *  actually leaves during bonding — floor(fee * 50/130), so the recovery
   *  carries up to ~3 lamports of rounding. Every assertion below separates by
   *  1e8 lamports or more. */
  function charges(before: Snap, after: Snap) {
    const dCurve = after.curve - before.curve; // sol_for_curve
    const dLp = after.lp - before.lp; // lp_cut + snipe_fee
    const dTreas = after.treas - before.treas; // referral + treasury legs
    // Review 2026-11-01 (H-1): the leg lands in the creator's FEE VAULT, and
    // the wallet must not move at all.
    assert.equal(
      after.creatorLamports,
      before.creatorLamports,
      "the creator's WALLET moved on a buy — the leg belongs in ['fee_vault', creator] " +
        "(lib.rs credit_vault_from_user), waiting for claim_fee_vault"
    );
    const creatorPaid = after.creatorVault - before.creatorVault;
    // ⚠️ THE FLOOR THAT CAUGHT THIS HELPER LYING. The creator's leg moves on
    // every fee-bearing buy, so a zero here is a STALE SNAPSHOT, not a free
    // trade — and a stale snapshot makes `fee` zero, `lpCut` zero with it, and
    // `snipe = dLp - 0` just the LP leg. Which reads as a fee being charged
    // when none is: four of these specs passed green against a program with no
    // snipe fee in it at all, the first time they ran. See `buySettled`.
    assert.isTrue(
      creatorPaid > 0n,
      "STALE SNAPSHOT: the creator's fee leg did not move on a buy, so every number " +
        "derived from it is zero and `snipe` collapses to the LP leg — a false PASS, " +
        "not a false fail. Read balances only after the tx is confirmed."
    );
    // ⚠️ AND THE CREDIT MUST BE THE LEG ALONE. A fresh vault's first credit is
    // topped up to the rent floor out of the buyer's pocket (M-1,
    // `vault_rent_top_up`), and a top-up lands the vault at EXACTLY the floor —
    // so a vault that ends above it took no top-up and `creatorPaid` is the
    // leg to the lamport. One that ends AT the floor is ambiguous (leg + an
    // unknown top-up), and deriving `fee` from it would be guessing. Every
    // buy in this describe pays a leg >= 1e6 against a floor of 890,880, so
    // this is a fixture check, not a tolerance.
    assert.isTrue(
      after.creatorVault > after.rentFloor,
      `the creator's vault ended AT the rent floor (${after.creatorVault}), so its credit ` +
        "is leg + top-up and the fee cannot be recovered from it — size the buy up"
    );
    const fee = (creatorPaid * 130n) / 50n;
    const lpCut = (fee * 20n) / 130n;
    return {
      dCurve,
      dLp,
      dTreas,
      creatorPaid,
      fee,
      snipe: dLp - lpCut,
      charged: dCurve + fee, // the gross the curve actually consumed
      marketDelta: after.marketLamports - before.marketLamports,
    };
  }

  /** Sleep until the VALIDATOR'S clock passes the market's open.
   *
   *  Wall clock is not the chain's clock, and a 3-second fee window has no room
   *  for the drift between them — a blind setTimeout can land the "buy at the
   *  open" spec after the fee it exists to observe has already expired. */
  async function waitForOpen(mint: PublicKey) {
    const openAt = Number((await lpAccount.market.fetch(marketPda(mint))).tradingStartsAt);
    for (let i = 0; i < 200; i++) {
      const t = await connection.getBlockTime(await connection.getSlot("confirmed"));
      if (t !== null && t >= openAt) return;
      await sleep(200);
    }
    throw new Error("the validator's clock never reached trading_starts_at");
  }

  /** A buy, durably landed before anything reads a balance.
   *
   *  ⚠️ THE FALSE PASS THIS PAIR OF FIXES CAME OUT OF, recorded because the
   *  failure mode is invisible: on their first run FOUR of the specs below
   *  passed GREEN against a program that charged no snipe fee at all.
   *  `lpAccount.market.fetch` reads at the provider's commitment ("processed"
   *  by Anchor default) while `snap` asked getBalance for "confirmed", which
   *  LAGS it. Account deltas were real, every wallet delta was zero, so the
   *  derived `fee` was zero, `lpCut` with it, and `snipe = dLp - 0` was just
   *  the LP leg — a positive number, read as "a fee was charged".
   *
   *  `snap` now reads one level throughout; this confirms the write on top of
   *  that, so the snapshot can never be taken mid-flight. */
  async function buySettled(buyer: Keypair, mint: PublicKey, solIn: BN) {
    const sig = await buy(buyer, mint, solIn);
    await connection.confirmTransaction(sig, "confirmed");
    return sig;
  }

  /** Airdrop past whatever a single faucet request will serve. */
  async function fund(pubkey: PublicKey, amountSol: number) {
    try {
      await airdrop(pubkey, amountSol);
    } catch {
      let left = amountSol;
      while (left > 0) {
        const chunk = Math.min(1000, left);
        await airdrop(pubkey, chunk);
        left -= chunk;
      }
    }
  }

  it("the snipe fee fires at the open, and every lamport of it is funded", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 60);
    const mint = await createLaunch(creator, 0);
    // Created BEFORE the snapshot so its rent is not mistaken for a charge.
    await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey);
    const before = await snap(mint, buyer.publicKey, creator.publicKey);
    await buySettled(buyer, mint, sol(20));
    const after = await snap(mint, buyer.publicKey, creator.publicKey);
    const c = charges(before, after);

    assert.isTrue(
      c.snipe > 0n,
      "NON-VACUITY FAILURE, which is not a pass: the buy landed with no snipe fee at " +
        "all. Either the fee is not charged, or this tx took longer than the 3s window " +
        "to confirm and the spec proved nothing. Re-run before reading it as a defect."
    );
    // HELD in the market PDA exactly as the LP and treasury legs are — accrued
    // against lamports that actually arrived, not conjured into a counter.
    assert.equal(
      c.marketDelta.toString(),
      (c.dCurve + c.dLp + c.dTreas).toString(),
      "the market PDA's lamports moved by something other than the sum of the three " +
        "reserves it tracks — the snipe fee was accrued without being funded"
    );
    // And nothing vanished: what left the buyer is what reached the market plus
    // the single leg that leaves during bonding, to within signature fees.
    const spent = before.buyerLamports - after.buyerLamports;
    const rent = after.contributionLamports - before.contributionLamports;
    assert.equal(
      rent.toString(),
      "1461600",
      "the contribution PDA's rent is not the 82-byte exemption minimum — if this " +
        "number moved, the residual below is absorbing something else too"
    );
    const slack = spent - (c.marketDelta + c.creatorPaid + rent);
    // What is left is signature fees and nothing else: two transactions, at most
    // four signatures, 5,000 lamports each. Four orders of magnitude below the
    // smallest tax any firing tier can produce on this buy.
    assert.isTrue(
      slack >= 0n && slack <= 20_000n,
      `buyer -${spent}, market +${c.marketDelta}, creator +${c.creatorPaid}, ` +
        `contribution rent +${rent}: ${slack} lamports went somewhere unaccounted`
    );
  });

  it("the fee decays to nothing — a buy past the window is untaxed", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 60);
    const mint = await createLaunch(creator, 0);
    await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey);
    await sleep(4200); // SNIPE_FEE_WINDOW_SECONDS is 3; this is past it
    const before = await snap(mint, buyer.publicKey, creator.publicKey);
    await buySettled(buyer, mint, sol(20));
    const after = await snap(mint, buyer.publicKey, creator.publicKey);
    const c = charges(before, after);
    // The SMALLEST tier that can fire is 2475 bps, which on a 20-SOL buy is
    // ~4.95e9 lamports. The bar here is 1e5 — four orders of magnitude above the
    // rounding in `charges`, four below the smallest possible real tax.
    assert.isTrue(
      c.snipe < 100_000n,
      `a buy 4s after the open still paid ${c.snipe} lamports of snipe fee — the ` +
        "window does not close, so the fee is a permanent surcharge rather than an anti-snipe"
    );
  });

  it("THE COUPLING: the fee is anchored to the OPEN, so a delayed launch still opens taxed", async () => {
    // ⚠️ THIS IS THE SPEC THAT MAKES S1 AND S3 ONE CHANGE.
    // The fee decays over 3 seconds. Anchored to CREATION, a launch delayed 8
    // seconds opens with the tax already at zero, and this assertion is not
    // merely failing — it is UNSATISFIABLE, for every delayed launch there will
    // ever be. That is EVM's E3 defect in its Solana form, and the reason
    // `trading_starts_at` had to exist before the fee could be charged at all.
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 60);
    const mint = await createLaunch(creator, 8);
    await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey);
    await waitForOpen(mint);
    const before = await snap(mint, buyer.publicKey, creator.publicKey);
    await buySettled(buyer, mint, sol(20));
    const after = await snap(mint, buyer.publicKey, creator.publicKey);
    const c = charges(before, after);
    assert.isTrue(
      c.snipe > 0n,
      "the FIRST buy of a launch delayed 8 seconds paid NO snipe fee. The fee is " +
        "anchored to created_at rather than trading_starts_at: 8s is past " +
        "SNIPE_FEE_WINDOW_SECONDS, so the tax had decayed to zero before anyone was " +
        "allowed to trade. Every delayed launch would ship with the anti-snipe silently off."
    );
  });

  it("THE CLAMP: a curve-exhausting buy taxes the CHARGE, not the SEND", async () => {
    // ⚠️ THE MONEY-PATH ASSERTION, AND THE ONE EVM GOT WRONG.
    //
    // Solana has no refund: what the curve declines to consume simply never
    // leaves the buyer's wallet. So the defect's shape here is that the TAX is
    // cut from the full `sol_in` while the trade fee is re-based onto the
    // clamped `charged` — the buyer is taxed 99% on lamports the program
    // itself decided not to spend. Unbounded in their own amount in.
    //
    // Exhausting the curve costs ~85 SOL of principal, ~86.1 gross. At the
    // opening tier only 1% of a send survives the tax, so one buy that BOTH
    // exhausts the curve AND lands inside the 3s window needs ~8,612 SOL —
    // which is exactly the whale this fee exists to price.
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await fund(buyer.publicKey, 25_000);
    const mint = await createLaunch(creator, 0);
    await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey);
    const sendLamports = 20_000n * BigInt(LAMPORTS_PER_SOL);
    const before = await snap(mint, buyer.publicKey, creator.publicKey);
    await buySettled(buyer, mint, new BN(sendLamports.toString()));
    const after = await snap(mint, buyer.publicKey, creator.publicKey);
    const c = charges(before, after);
    const spent = before.buyerLamports - after.buyerLamports;

    assert.equal(
      after.tokensLeft.toString(),
      "0",
      "FIXTURE BROKEN: the buy did not exhaust the curve, so the clamp never ran and " +
        "this spec asserts nothing about it"
    );
    assert.isTrue(
      c.snipe > 0n,
      "NON-VACUITY FAILURE: no snipe fee was charged, so the clamp x tax interaction " +
        "was never exercised. The tx must confirm inside the 3s window — re-run."
    );

    // THE ASSERTION. Charged correctly, the tax is a slice of the EXECUTED
    // gross, so even the 99% tier makes the total 100x what the curve consumed.
    // Taxing the SEND instead costs 0.99 x 20,000 = 19,800 SOL against a
    // ceiling here of ~8,698. Every firing tier separates by more than 4x.
    assert.isTrue(
      spent <= c.charged * 101n,
      `the buyer spent ${spent} lamports to consume ${c.charged}. The snipe fee was ` +
        "cut from the full sol_in and never re-derived onto the clamped charge, so the " +
        "buyer paid the opening tax on lamports the curve declined to spend — " +
        "unbounded in their own amount in, and deterministic on the buy that exhausts " +
        "the curve, which is the largest of every launch."
    );
    assert.isTrue(
      spent < sendLamports / 2n,
      `${spent} of ${sendLamports} lamports left the wallet on a clamped fill — the ` +
        "unexecuted remainder is supposed to stay put"
    );
  });

  it("a SELL is never taxed — the fee prices entering early, not exiting", async () => {
    const creator = Keypair.generate();
    const trader = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(trader.publicKey, 60);
    const mint = await createLaunch(creator, 0);
    const traderToken = await createAssociatedTokenAccountIdempotent(
      connection, trader, mint, trader.publicKey
    );
    await buySettled(trader, mint, sol(20)); // at the open, so this one IS taxed
    const held = await tokenBal(traderToken);
    assert.isTrue(held > 0n, "fixture: the opening buy delivered no tokens to sell back");
    const before = await snap(mint, trader.publicKey, creator.publicKey);
    const { creator: mktCreator } = await lpAccount.market.fetch(marketPda(mint));
    await launchpad.methods
      .sell(new BN(held.toString()), new BN(0))
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(mint),
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        user: trader.publicKey,
        userToken: traderToken,
        treasury,
        creator: mktCreator,
        bigRedVault: bigRedVaultPda(mint),
        tokenProgram: TOKEN_PROGRAM_ID,
        mint,
      })
      .remainingAccounts([feeVaultMeta(mktCreator, launchpad.programId)]) // review 2026-11-01
      .signers([trader])
      .rpc();
    const after = await snap(mint, trader.publicKey, creator.publicKey);
    const grossOut = before.curve - after.curve;
    const dLp = after.lp - before.lp;
    assert.isTrue(grossOut > 0n, "fixture: the sell moved nothing out of the curve");
    // The LP leg on a sell is 0.20% of the gross out. 50x that is still only
    // 10% of it, while the smallest snipe tier is 24.75% — so this bar cannot
    // be cleared by a taxed sell at any tier.
    assert.isTrue(
      dLp * 50n < grossOut,
      `a sell inside the window moved ${dLp} into lp_fee_reserve against ${grossOut} ` +
        "of gross out — the snipe fee was applied to an EXIT, which taxes the victims " +
        "of the snipe rather than the snipers"
    );
  });

  it("buy_v2 charges the same fee on the quote path", async () => {
    // The quote path is a separate ~200-line instruction, so "buy is fixed"
    // says nothing about it — buy_v2 shipped WITHOUT the clamp that `buy` had
    // documented at length, and a quote market was ungraduatable as a result.
    //
    // The 12-second delay is the fixture, not the feature: a quote market takes
    // a mint, an init_quote_config, three ATAs and a mintTo to stand up, which
    // is far more than 3 seconds of setup. The delay holds the market closed
    // through all of it so the first buy still lands inside the fee window.
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    await airdrop(buyer.publicKey, 20);
    const quoteMint = await createQuoteMint(9);
    const mint = await createLaunch(creator, 12);
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint),
        quoteMint,
        quoteConfig: quoteConfigPda(mint),
        quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    const buyerQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, buyer.publicKey
    );
    const creatorQuote = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, quoteMint, creator.publicKey
    );
    const buyerToken = await createAssociatedTokenAccountIdempotent(
      connection, (provider.wallet as any).payer, mint, buyer.publicKey
    );
    await fundQuote(quoteMint, buyerQuote, 20_000_000_000);
    await waitForOpen(mint);

    const m0 = await lpAccount.market.fetch(marketPda(mint));
    const vaultBefore = await tokenBal(quoteVaultPda(mint));
    const creatorQuoteBefore = await tokenBal(creatorQuote);
    await launchpad.methods
      .buyV2(new BN(10_000_000_000), new BN(1))
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(mint),
        quoteConfig: quoteConfigPda(mint),
        mint,
        quoteMint,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedState: bigRedStatePda(mint),
        user: buyer.publicKey,
        userToken: buyerToken,
        userQuote: buyerQuote,
        creator: creator.publicKey,
        creatorQuote,
        tokenProgram: TOKEN_PROGRAM_ID,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer])
      .rpc();
    const m1 = await lpAccount.market.fetch(marketPda(mint));

    const dCurve = BigInt(m1.realSolReserves.toString()) - BigInt(m0.realSolReserves.toString());
    const dLp = BigInt(m1.lpFeeReserve.toString()) - BigInt(m0.lpFeeReserve.toString());
    const dTreas =
      BigInt(m1.protocolFeeReserve.toString()) - BigInt(m0.protocolFeeReserve.toString());
    const creatorGot = (await tokenBal(creatorQuote)) - creatorQuoteBefore;
    // The same staleness floor `charges` carries: a zero creator leg makes the
    // whole derivation zero, and `snipe` would then just be the LP leg.
    assert.isTrue(
      creatorGot > 0n,
      "STALE SNAPSHOT: the creator's quote leg did not move on a buy_v2, so every " +
        "number derived from it is zero and `snipe` collapses to the LP leg"
    );
    const fee = (creatorGot * 130n) / 50n;
    const snipe = dLp - (fee * 20n) / 130n;

    assert.isTrue(
      snipe > 0n,
      "buy_v2 charged no snipe fee on the first buy of a market that had only just " +
        "opened. The quote path is a separate instruction and does not inherit `buy`'s " +
        "fee any more than it inherited its clamp."
    );
    // Held in the QUOTE vault, the quote analogue of the market PDA's lamports.
    assert.equal(
      ((await tokenBal(quoteVaultPda(mint))) - vaultBefore).toString(),
      (dCurve + dLp + dTreas).toString(),
      "the quote vault received something other than principal + the two held legs — " +
        "the snipe fee was accrued in a counter nothing funded"
    );
  });

  it("a delay above the 24h cap is refused", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    let threw: unknown = null;
    try {
      await createLaunch(creator, 24 * 3600 + 1);
    } catch (e) {
      threw = e;
    }
    assert.isNotNull(threw, "the program accepted a delay past the documented 24h bound");
    assert.match(String(threw), /DelayTooLong/, `got: ${String(threw).slice(0, 220)}`);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// THE DEX's UNREFERRED FEE SPLIT — the founder's required regression.
//
// ── WHAT WAS WRONG ─────────────────────────────────────────────────────────
// The 1.30% is the TOTAL a trader pays. On Solana it divides creator 50 / LP
// 20 / Sigma 60, and the 10 bps team-wallet slice is carved OUT OF THE
// CREATOR'S 50 — never out of Sigma's 60, and never charged "on top". The team
// wallet is OPTIONAL: with none set the creator keeps their whole 50.
//
// `compute_fees` did not do that. Its `Referrer::None` arm folded the 10 bps
// into `house`, so on the path EVERY current client takes — nobody sets a team
// wallet — Sigma realised 70 bps against a constant of 60 and the creator took
// 40 against a leg of 50. Ten basis points of every unreferred trade moved from
// the creator to Sigma, silently, on a deployed program.
//
// ── WHY THIS SPEC AND NOT ANOTHER RUST UNIT ────────────────────────────────
// `cargo test -p sigma-dex --lib` now pins the arithmetic by absolute value in
// every tier and referrer state. It cannot prove the LAMPORTS went where the
// arithmetic says: that the creator's DEX fee vault grew by 50 bps (review
// 2026-11-01: the wallet itself never moves), that the DEX
// treasury grew by exactly 60 and not 70, and that the two figures are the
// same whether or not a team wallet rode along. Those need a validator, a real
// graduated pool and a real transaction, which is this block.
//
// ── WHY HERE, AND WHAT MOVED TO tests/launch-referral.ts ───────────────────
// THE UNREFERRED split belongs here. This file already graduates a plain
// (unhooked) mint into a real AMM pool with a real recorded creator and a real
// DEX treasury, and it already carried the ONE localnet assertion that
// described the old 70-bps house share (see the quote-pool spec above, now
// corrected). The claim and its counter-example belong in the same file.
//
// ⚠️ THE REFERRED SPLIT DOES NOT BELONG HERE, AND USED TO BE ASSERTED HERE
// ANYWAY (spec §1.6 D8). This file never calls `set_launch_referral`, so no
// ["referral", mint] account exists for any market in it and nothing is ever
// delegated. The "40 to the creator, 10 to the team wallet" spec below was
// therefore measuring a wallet the TRADER handed to `swap` — the residual, not
// the model — and the AMM no longer reads that slot on a market with a creator.
// The referred half now lives in tests/launch-referral.ts §7, which is the file
// that owns `set_launch_referral` and can carry ONE partner keypair from
// creation through graduation to an AMM swap; it has the DEX plumbing (init_pool,
// migrate, pool PDA, swap) for exactly that reason. What stays here is the
// counter-example: a nomination must move nothing.
// ═══════════════════════════════════════════════════════════════════════════
firingDescribe("the DEX's unreferred split IS the default model — creator 50 / LP 20 / Sigma 60", () => {
  // Mirrors programs/sigma-dex/src/constants.rs. CREATOR_LEG_BPS is the leg as
  // the fee model states it; STD_CREATOR_FEE_BPS is what remains after the
  // team-wallet slice is carved out of it. The two differ by exactly the slice,
  // and that identity is asserted below rather than assumed.
  const STD_CREATOR_FEE_BPS = 40n; // mirrors sigma-dex::STD_CREATOR_FEE_BPS
  const STD_REFERRAL_FEE_BPS = 10n; // mirrors sigma-dex::STD_REFERRAL_FEE_BPS
  const STD_HOUSE_FEE_BPS = 60n; // mirrors sigma-dex::STD_HOUSE_FEE_BPS
  const STD_LP_FEE_BPS = 20n; // mirrors sigma-dex::STD_LP_FEE_BPS
  const DEFAULT_DEX_FEE_BPS = 130n; // mirrors sigma-dex::DEFAULT_FEE_BPS
  // local — the creator's WHOLE leg. Derived from the two above rather than
  // typed as 50 so the identity "kept + delegated == the leg" cannot drift
  // into a third hardcoded number that agrees with neither.
  const CREATOR_LEG_BPS = STD_CREATOR_FEE_BPS + STD_REFERRAL_FEE_BPS;

  // `pool_quote` is required-and-seeds-bound on `swap`; absent means SOL.
  const poolQuotePda = (mint: PublicKey) => pda([seed("pool_quote"), mint.toBuffer()], dex.programId);

  /** floor(amount × bps / 10_000) — `bps_of` in the program, same flooring. */
  const bps = (amount: bigint, b: bigint) => (amount * b) / 10_000n;
  const lamportsOf = async (k: PublicKey) => BigInt(await connection.getBalance(k));
  const big = (v: any) => BigInt(v.toString());

  /** The DEX's SwapEvent out of the transaction logs, decoded with the DEX's
   *  own coder. Other programs' `Program data:` lines in the same transaction
   *  carry discriminators this coder does not know and decode to null, so the
   *  match is by name on what decoded. Each field is read by either spelling:
   *  `Program` camel-cases the IDL (measured in marketing-allocation.test.ts). */
  function swapEventOf(logs: string[]) {
    const found = logs
      .filter((l) => l.startsWith("Program data: "))
      .map((l) => {
        try {
          return dex.coder.events.decode(l.slice("Program data: ".length));
        } catch {
          return null;
        }
      })
      .find((e) => e?.name?.toLowerCase() === "swapevent");
    assert.ok(found, `SwapEvent was emitted — tail of ${logs.length} log lines:\n${logs.slice(-8).join("\n")}`);
    const d = found!.data as any;
    const f = (snake: string): bigint =>
      big(d[snake] ?? d[snake.replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase())]);
    return {
      amountIn: f("amount_in"),
      creatorFee: f("creator_fee"),
      referralFee: f("referral_fee"),
      houseFee: f("house_fee"),
      lpFee: f("lp_fee"),
    };
  }

  /** One AMM buy on a plain SOL pool. `referrer` null = the unreferred path. */
  async function ammBuy(
    trader: Keypair,
    mint: PublicKey,
    creator: PublicKey,
    amountIn: bigint,
    referrer: PublicKey | null
  ) {
    const pool = poolPda(mint);
    const sig = await dex.methods
      .swap(new BN(amountIn.toString()), new BN(0), true)
      .accountsPartial({
        config: dexConfig(),
        pool,
        tokenMint: mint,
        poolToken: ataOf(mint, pool, true),
        user: trader.publicKey,
        userToken: await createAssociatedTokenAccountIdempotent(connection, trader, mint, trader.publicKey),
        treasury: dexTreasury,
        creator,
        referrer,
        tokenProgram: TOKEN_PROGRAM_ID,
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
      // Review 2026-11-01: the creator's ["fee_vault", creator] under the DEX id.
      .remainingAccounts([feeVaultMeta(creator, dex.programId)])
      .signers([trader])
      .rpc();
    // `getTransaction` returns null for a few hundred ms after the signature
    // confirms — the status cache is ahead of the ledger read. Poll, as
    // tests/gold.ts's `send` does; a bare read here nulled the whole hook.
    for (let i = 0; i < 20; i++) {
      const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (t?.meta) return t.meta.logMessages ?? [];
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.fail(`the swap confirmed (${sig}) but its logs never became readable`);
  }

  /** Every lamport figure one buy moved, measured on chain rather than decoded. */
  async function measureBuy(
    trader: Keypair,
    mint: PublicKey,
    creator: PublicKey,
    amountIn: bigint,
    referrer: PublicKey | null
  ) {
    const pool = poolPda(mint);
    // Review 2026-11-01 (DEX H-2): the creator's leg is credited to
    // ["fee_vault", creator] under the DEX id, never to the wallet. `creator`
    // below is the VAULT's delta; the wallet is asserted not to move.
    const creatorVault = vaultOf(creator, dex.programId);
    const before = {
      creator: await lamportsOf(creatorVault),
      creatorWallet: await lamportsOf(creator),
      house: await lamportsOf(dexTreasury),
      referrer: referrer ? await lamportsOf(referrer) : 0n,
      reserves: big((await dexAccount.pool.fetch(pool)).solReserves),
    };
    const logs = await ammBuy(trader, mint, creator, amountIn, referrer);
    assert.equal(
      await lamportsOf(creator),
      before.creatorWallet,
      "the creator's WALLET moved on a swap — the leg belongs in their DEX fee vault, " +
        "waiting for claim_fee_vault"
    );
    // A fresh vault's first credit is topped up to the rent floor (M-1), and a
    // top-up lands it at EXACTLY the floor — so a vault above the floor took
    // none and its delta is the leg to the lamport. 1 SOL pays 5,000,000 against
    // a floor of 890,880, so this is a fixture check, not a tolerance.
    assert.isTrue(
      (await lamportsOf(creatorVault)) > BigInt(await connection.getMinimumBalanceForRentExemption(0)),
      "the creator's DEX vault ended AT the rent floor: its credit is leg + top-up and cannot be read as the leg"
    );
    return {
      creator: (await lamportsOf(creatorVault)) - before.creator,
      house: (await lamportsOf(dexTreasury)) - before.house,
      referrer: referrer ? (await lamportsOf(referrer)) - before.referrer : 0n,
      reserves: big((await dexAccount.pool.fetch(pool)).solReserves) - before.reserves,
      event: swapEventOf(logs),
    };
  }

  // One graduated pool, both trades, so the only difference between them is
  // whether a team wallet rode along. 1 SOL is deliberately large enough that
  // every leg clears the ~890,880-lamport rent floor `fold_sub_rent_fees`
  // tests against — otherwise the rent path, not the model, would decide where
  // the slice landed, and the spec would be measuring the wrong thing.
  const AMOUNT_IN = BigInt(LAMPORTS_PER_SOL);
  let mint: PublicKey;
  let creator: PublicKey;
  let trader: Keypair;
  /** ⚠️ THIS WAS `teamWallet` AND THE RENAME IS THE POINT (spec §1.6 D8).
   *  A wallet handed to `swap` in the `referrer` slot is a CALLER NOMINATION,
   *  not a team wallet: on a market Sigma launched, the AMM now honours only
   *  the wallet the launchpad's ["referral", mint] account records, and this
   *  file never calls `set_launch_referral`, so every market here has none.
   *  Calling it `teamWallet` is what made the spec below assert the residual. */
  let nominee: PublicKey;
  let unreferred: Awaited<ReturnType<typeof measureBuy>>;
  let withNominee: Awaited<ReturnType<typeof measureBuy>>;

  before(async () => {
    const fresh = await freshFiredReady(7_000);
    mint = fresh.mint;
    creator = fresh.creator.publicKey;

    const p = await dexAccount.pool.fetch(poolPda(mint));
    assert.isTrue(p.graduated, "precondition: the pool is graduated, so it prices at TIER 1");
    // The STORED flag is an inert leftover (false on every pool); the tier a
    // swap pays is computed from the reserves — a fresh pool is ≈411 SOL of
    // cap against a 170,455 SOL line, so every trade in this block is STANDARD.
    assert.isFalse(p.largeCap, "the stored flag is never set");
    assert.isFalse(
      isLargeCap(await mintSupply(connection, mint), BigInt(p.solReserves.toString()), BigInt(p.tokenReserves.toString())),
      "precondition: STANDARD tier — the pool's own reserves put it far under the line"
    );
    assert.equal(p.creator.toBase58(), creator.toBase58(), "precondition: seed_pool recorded the real creator");

    trader = Keypair.generate();
    await airdrop(trader.publicKey, 20);
    // Funded well above the rent floor, so if this wallet WERE honoured its
    // 10 bps would be genuinely payable — the specs below must measure the D8
    // rule, not a sub-rent fold to House that would look just like it.
    nominee = Keypair.generate().publicKey;
    await airdrop(nominee, 1);

    unreferred = await measureBuy(trader, mint, creator, AMOUNT_IN, null);
    withNominee = await measureBuy(trader, mint, creator, AMOUNT_IN, nominee);
  });

  it("THE FOUNDER'S SPEC: an UNREFERRED swap pays creator 0.50% (into their DEX fee vault — review 2026-11-01), LP 0.20%, Sigma 0.60% — to the lamport", async () => {
    // Creator 50 bps, into ["fee_vault", creator] under the DEX id (the wallet
    // is asserted unmoved in `measureBuy`). This is the assertion the defect
    // failed: it paid 40 and gave the other 10 to Sigma.
    assert.equal(
      unreferred.creator,
      bps(AMOUNT_IN, CREATOR_LEG_BPS),
      `the creator was paid ${unreferred.creator} where their FULL leg is ` +
        `${bps(AMOUNT_IN, CREATOR_LEG_BPS)}. With no team wallet set they keep the whole 0.50% — ` +
        "the 10 bps slice is theirs to delegate, and nobody was delegated it here."
    );
    // Sigma 60 bps, and NOT 70. Pinned by equality, not by a ceiling: a
    // ceiling-only assert is what let the 70-bps figure stand as "legitimate".
    assert.equal(
      unreferred.house,
      bps(AMOUNT_IN, STD_HOUSE_FEE_BPS),
      `Sigma realised ${unreferred.house} against a constant of ` +
        `${bps(AMOUNT_IN, STD_HOUSE_FEE_BPS)}. The undelegated slice folded to House ` +
        "instead of back to the creator's leg."
    );
    // LP 20 bps. The pool keeps principal + lp, so the reserve delta is
    // amount_in less the three legs that left — which must equal
    // amount_in − 110 bps exactly.
    assert.equal(
      unreferred.reserves,
      AMOUNT_IN - bps(AMOUNT_IN, CREATOR_LEG_BPS) - bps(AMOUNT_IN, STD_HOUSE_FEE_BPS),
      "the pool kept something other than principal + the 0.20% LP leg"
    );
    assert.equal(unreferred.event.lpFee, bps(AMOUNT_IN, STD_LP_FEE_BPS), "SwapEvent.lp_fee is 0.20%");
    assert.equal(unreferred.event.referralFee, 0n, "no team wallet, so nothing was paid to one");
    assert.equal(unreferred.event.creatorFee, bps(AMOUNT_IN, CREATOR_LEG_BPS), "SwapEvent.creator_fee is the full 0.50%");
    assert.equal(unreferred.event.houseFee, bps(AMOUNT_IN, STD_HOUSE_FEE_BPS), "SwapEvent.house_fee is 0.60%");
    // The 1.30% is the TOTAL. The four legs are the whole of it and nothing
    // was charged on top.
    const ev = unreferred.event;
    assert.equal(
      ev.creatorFee + ev.referralFee + ev.houseFee + ev.lpFee,
      bps(AMOUNT_IN, DEFAULT_DEX_FEE_BPS),
      "the four legs must be the WHOLE 1.30% — not 1.30% plus something"
    );
  });

  // ⚠️ THIS SPEC IS WEAKER THAN ITS NAME SOUNDS, SINCE D8. Both readings are
  // now the SAME on-chain state — a market with no recorded team wallet, where
  // the nominee is not read — so "with and without" is not what separates them
  // here any more. It is kept because it still pins Sigma's leg to its own
  // constant on two independent transactions, and because a regression that
  // made the nominee matter again would break it.
  // THE REAL WITH/WITHOUT PAIR IS NOW MEASURED IN tests/launch-referral.ts §7,
  // against a market that really did call `set_launch_referral`: that file
  // compares a trade whose ["referral", mint] account rides along against one
  // whose does not, and asserts Sigma takes exactly 0.60% in both.
  it("SIGMA'S LEG IS ITS OWN CONSTANT ON EVERY REFERRER STATE THIS FILE CAN REACH", async () => {
    assert.equal(
      withNominee.house,
      unreferred.house,
      `Sigma took ${withNominee.house} on the nominated trade and ${unreferred.house} on the ` +
        "bare one, on the same trade size. Sigma's portion is never touched by " +
        "delegation — in EITHER direction. Delegating must not cost Sigma, and NOT " +
        "delegating must not pay Sigma extra."
    );
    assert.equal(withNominee.house, bps(AMOUNT_IN, STD_HOUSE_FEE_BPS), "and both are exactly the 0.60% constant");
    assert.equal(withNominee.event.lpFee, unreferred.event.lpFee, "the LPs cannot tell the two cases apart either");
    assert.equal(
      withNominee.event.creatorFee + withNominee.event.referralFee + withNominee.event.houseFee + withNominee.event.lpFee,
      unreferred.event.creatorFee + unreferred.event.referralFee + unreferred.event.houseFee + unreferred.event.lpFee,
      "the trader paid 1.30% either way"
    );
  });

  // ⚠️ THIS SPEC ASSERTED THE D8 RESIDUAL, AND IT PASSED WHILE THE RESIDUAL
  // WAS LIVE. It read "40 to the creator, 10 to the team wallet" off a wallet
  // the TRADER handed to `swap`, and called that wallet a team wallet. It was
  // not one: this file never calls `set_launch_referral`, so no ["referral",
  // mint] account exists for this market and nobody ever delegated anything.
  // What the spec actually measured was any caller's ability to point 10 bps of
  // the CREATOR's leg at an address of their choosing on every post-graduation
  // trade — and by asserting it as the published model, it made the residual
  // look like the feature.
  //
  // The AMM now honours only the wallet the launchpad recorded at creation
  // (`resolve_referral`), so on this market the nominee is not read at all and
  // the creator keeps their whole leg. The "40 to the creator, 10 to the
  // partner" claim is REAL and still proven — against a market that genuinely
  // delegated, in tests/launch-referral.ts §7, which carries one partner
  // keypair from `set_launch_referral` through graduation to an AMM swap.
  it("a CALLER-SUPPLIED referrer is IGNORED on a Sigma-launched market: the creator keeps the whole 0.50%", async () => {
    assert.equal(
      withNominee.referrer,
      0n,
      `the caller's nominee was paid ${withNominee.referrer}. On a market that HAS a creator the ` +
        "only referrer the AMM honours is the one ['referral', mint] records, and this market " +
        "recorded none — so a trader naming a wallet must move nothing to it."
    );
    assert.equal(withNominee.event.referralFee, 0n, "SwapEvent.referral_fee agrees: no slice was paid out");
    assert.equal(
      withNominee.creator,
      bps(AMOUNT_IN, CREATOR_LEG_BPS),
      "the creator is paid their FULL 0.50% leg — the undelegated slice returns to the leg it " +
        "was carved from, not to the caller and not to House"
    );
    // The nomination changed NOTHING. Pinned leg by leg against the bare trade,
    // which is the strongest form of "ignored" that lamports can express.
    assert.equal(withNominee.creator, unreferred.creator, "the creator is paid the same either way");
    assert.equal(withNominee.house, unreferred.house, "Sigma is paid the same either way");
    assert.equal(withNominee.reserves, unreferred.reserves, "and the pool's share does not depend on the referrer state");
  });

  it("a SELF-REFERRING trader buys nothing: the split is the unreferred one, lamport for lamport", async () => {
    // The accepted boundary stated as a measurement. A trader passing their own
    // address has the slice folded back into the creator's leg — so they pay
    // the same 1.30% and the creator is paid the same 0.50%. There is no
    // cheaper referrer state to find.
    const self = await measureBuy(trader, mint, creator, AMOUNT_IN, trader.publicKey);
    assert.equal(self.creator, bps(AMOUNT_IN, CREATOR_LEG_BPS), "the creator still receives their full leg");
    assert.equal(self.house, bps(AMOUNT_IN, STD_HOUSE_FEE_BPS), "Sigma still takes exactly 0.60%");
    assert.equal(self.event.referralFee, 0n, "the trader was paid no slice");
    assert.equal(self.reserves, unreferred.reserves, "and the pool saw the same lamports");
  });

  it("a TIER 2 permissionless pool is CREATORLESS and UNREACHABLE — so the House sweep is the right code and dead code at once", async () => {
    // THE EXCEPTION THE FIX HAD TO PRESERVE, and the reason it can only be
    // pinned here in part. `create_pool` sets `creator = Pubkey::default()`
    // and `graduated = false`. With no creator there is nothing for the slice
    // to fold back to, so `compute_fees` must keep sweeping it to House — the
    // one case where House legitimately holds a folded share.
    //
    // ⚠️ AND NO TRANSACTION CAN REACH IT. Measured here, not assumed: the only
    // writers that give a pool non-zero reserves are `add_liquidity`, which
    // `require!(pool.graduated)`, and `seed_pool`, which SETS `graduated` true
    // and records a real creator. So a permissionless pool keeps zero reserves
    // forever and `swap` refuses it with EmptyPool. TIER 2's 0.70% — and with
    // it the whole `!has_creator` branch — is unreachable on chain.
    //
    // That is why the creatorless sweep is proven by
    // `tier2_creatorless_pool_still_sweeps_the_slice_to_house` in
    // `cargo test -p sigma-dex --lib` and NOT by a swap here: a localnet spec
    // that claimed to exercise it would be asserting against a transaction the
    // program cannot accept. What this spec pins is the two facts that make
    // that unreachability true, so if either moves — a pool becomes seedable
    // without graduation, or a permissionless pool gains a creator — the
    // Rust-only proof stops being sufficient and this test says so.
    const outsider = Keypair.generate();
    await airdrop(outsider.publicKey, 50);
    const extMint = await createMint(connection, outsider, outsider.publicKey, null, 6);
    const pool = poolPda(extMint);
    const poolToken = ataOf(extMint, pool, true);
    await dex.methods
      .initPool()
      .accountsPartial({
        config: dexConfig(),
        pool,
        tokenMint: extMint,
        lpMint: lpMintPda(extMint),
        poolToken,
        payer: outsider.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([outsider])
      .rpc();

    const p = await dexAccount.pool.fetch(pool);
    assert.isFalse(p.graduated, "a permissionless pool is not graduated — it would price at TIER 2");
    assert.equal(
      p.creator.toBase58(),
      PublicKey.default.toBase58(),
      "and it has NO creator, which is what makes the House sweep correct for it"
    );
    assert.equal(big(p.solReserves), 0n, "it starts empty");
    assert.equal(big(p.tokenReserves), 0n, "on both sides");

    // FACT 1 — liquidity cannot be added to it, so it can never stop being empty.
    const outsiderToken = await createAssociatedTokenAccountIdempotent(connection, outsider, extMint, outsider.publicKey);
    await mintTo(connection, outsider, extMint, outsiderToken, outsider, 1_000_000_000_000);
    await expectReject(
      dex.methods
        .addLiquidity(sol(10), new BN(500_000_000_000), new BN(0))
        .accountsPartial({
          config: dexConfig(),
          pool,
          tokenMint: extMint,
          lpMint: lpMintPda(extMint),
          poolToken,
          user: outsider.publicKey,
          userToken: outsiderToken,
          userLp: await createAssociatedTokenAccountIdempotent(connection, outsider, lpMintPda(extMint), outsider.publicKey),
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          poolQuote: poolQuotePda(extMint),
          poolQuoteVault: null,
          quoteMint: null,
          userQuote: null,
          quoteTokenProgram: null,
        })
        .signers([outsider])
        .rpc(),
      "add_liquidity must refuse a pool that has not graduated (NotGraduated) — if it stops " +
        "refusing, TIER 2 becomes reachable and the creatorless sweep needs an on-chain spec"
    );

    // FACT 2 — and an empty pool cannot be swapped, so no fee is ever split on it.
    await expectReject(
      ammBuy(trader, extMint, PublicKey.default, AMOUNT_IN, null),
      "swap must refuse an empty pool (EmptyPool) — TIER 2's split is never computed on chain"
    );
    const after = await dexAccount.pool.fetch(pool);
    assert.equal(big(after.solReserves), 0n, "and the pool is still empty afterwards");
  });
  // ═════════════════════════════════════════════════════════════════════════
  // THE FEE TIER IS DERIVED FROM THE RESERVES (founder, 2026-11-15)
  //
  // On every swap of a pool the launchpad seeded, the DEX computes
  //     market cap (lamports) = mint supply × sol_reserves ÷ token_reserves
  // from the PRE-TRADE reserves, and charges LARGE (0.30%: creator 5, LP 20,
  // Sigma 5) at or above 170,455 SOL and STANDARD (1.30%: creator 50, LP 20,
  // Sigma 60) below. No oracle, no keeper, no signature; the stored
  // `Pool.large_cap` decides nothing and `set_pool_tier` refuses.
  //
  // The Rust units pin the arithmetic. What they cannot show is the LAMPORTS:
  // that the swap which carries the pool over the line is still charged the
  // tier it started in, that the very next one is charged the other, that a
  // sell falling back through it is charged LARGE and the one after STANDARD,
  // and that Big Red — which prices its own buys with the same helper — is
  // gated and priced correctly on both sides. One pool, bought across the
  // line for real (≈1,650 SOL of buys; the local faucet is unlimited), read
  // back after every step. The specs run IN ORDER and share that pool.
  // ═════════════════════════════════════════════════════════════════════════
  describe("the fee tier is DERIVED FROM THE RESERVES — one pool bought across the 170,455 SOL line and sold back", () => {
    const LARGE_HOUSE_FEE_BPS = 5n; // mirrors sigma-dex::LARGE_HOUSE_FEE_BPS
    const LARGE_CREATOR_FEE_BPS = 5n; // mirrors sigma-dex::LARGE_CREATOR_FEE_BPS
    const LARGE_FEE_BPS = 30n; // mirrors sigma-dex::LARGE_FEE_BPS
    const ONE_SOL = BigInt(LAMPORTS_PER_SOL);

    let tMint: PublicKey;
    let tCreator: PublicKey;
    let whale: Keypair;

    const state = async () => {
      const p = await dexAccount.pool.fetch(poolPda(tMint));
      const supply = await mintSupply(connection, tMint);
      const solRes = big(p.solReserves);
      const tokRes = big(p.tokenReserves);
      return { p, supply, solRes, tokRes, large: isLargeCap(supply, solRes, tokRes), line: lineSolReserves(supply, solRes, tokRes) };
    };

    /** One AMM swap either way on the plain SOL pool; returns its logs. */
    async function tierSwap(user: Keypair, amountIn: bigint, solToToken: boolean) {
      const pool = poolPda(tMint);
      const sig = await dex.methods
        .swap(new BN(amountIn.toString()), new BN(0), solToToken)
        .accountsPartial({
          config: dexConfig(),
          pool,
          tokenMint: tMint,
          poolToken: ataOf(tMint, pool, true),
          user: user.publicKey,
          userToken: ataOf(tMint, user.publicKey),
          treasury: dexTreasury,
          creator: tCreator,
          referrer: null,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          poolQuote: poolQuotePda(tMint),
          poolQuoteVault: null,
          quoteMint: null,
          userQuote: null,
          treasuryQuote: null,
          creatorQuote: null,
          referrerQuote: null,
          quoteTokenProgram: null,
        })
        .remainingAccounts([feeVaultMeta(tCreator, dex.programId)])
        .signers([user])
        .rpc();
      return logsOf(sig);
    }
    async function logsOf(sig: string): Promise<string[]> {
      for (let i = 0; i < 40; i++) {
        const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        if (t?.meta) return t.meta.logMessages ?? [];
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.fail(`the transaction confirmed (${sig}) but its logs never became readable`);
    }
    /** EVERY SwapEvent in a transaction, in order — a Big Red fire carries two. */
    function swapEventsOf(logs: string[]) {
      const out: { solToToken: boolean; amountIn: bigint; amountOut: bigint; creatorFee: bigint; referralFee: bigint; houseFee: bigint; lpFee: bigint }[] = [];
      for (const l of logs) {
        if (!l.startsWith("Program data: ")) continue;
        let e: any = null;
        try {
          e = dex.coder.events.decode(l.slice("Program data: ".length));
        } catch {
          e = null;
        }
        if (e?.name?.toLowerCase() !== "swapevent") continue;
        const d = e.data as any;
        const f = (snake: string) => d[snake] ?? d[snake.replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase())];
        out.push({
          solToToken: Boolean(f("sol_to_token")),
          amountIn: big(f("amount_in")),
          amountOut: big(f("amount_out")),
          creatorFee: big(f("creator_fee")),
          referralFee: big(f("referral_fee")),
          houseFee: big(f("house_fee")),
          lpFee: big(f("lp_fee")),
        });
      }
      return out;
    }

    /** One swap, with every figure it moved measured on chain around it. */
    async function measured(amountIn: bigint, solToToken: boolean) {
      const vault = vaultOf(tCreator, dex.programId);
      const userToken = ataOf(tMint, whale.publicKey);
      const s0 = await state();
      const b = { vault: await lamportsOf(vault), house: await lamportsOf(dexTreasury), tok: await tokenBal(userToken) };
      const logs = await tierSwap(whale, amountIn, solToToken);
      const s1 = await state();
      const evs = swapEventsOf(logs);
      assert.lengthOf(evs, 1, "one swap, one SwapEvent");
      return {
        pre: s0,
        post: s1,
        ev: evs[0],
        creator: (await lamportsOf(vault)) - b.vault,
        house: (await lamportsOf(dexTreasury)) - b.house,
        tokens: (await tokenBal(userToken)) - b.tok,
      };
    }

    /** A BUY's whole ledger against one tier, to the lamport. `creatorLeg` is
     *  the legacy path's leg (this pool has no split): STANDARD floors 40 and
     *  10 separately and folds the 10 back; LARGE is 5 + 0. */
    function assertBuy(m: Awaited<ReturnType<typeof measured>>, amountIn: bigint, tier: "standard" | "large", tag: string) {
      const total = ceilBps(amountIn, tier === "standard" ? DEFAULT_DEX_FEE_BPS : LARGE_FEE_BPS);
      const creatorLeg =
        tier === "standard"
          ? floorBps(amountIn, STD_CREATOR_FEE_BPS) + floorBps(amountIn, STD_REFERRAL_FEE_BPS)
          : floorBps(amountIn, LARGE_CREATOR_FEE_BPS);
      const house = floorBps(amountIn, tier === "standard" ? STD_HOUSE_FEE_BPS : LARGE_HOUSE_FEE_BPS);
      const lp = total - creatorLeg - house;
      assert.equal(m.ev.amountIn, amountIn, `${tag}: SwapEvent.amount_in`);
      assert.equal(m.creator, creatorLeg, `${tag}: the creator's DEX fee vault received the ${tier} creator leg`);
      assert.equal(m.house, house, `${tag}: Sigma received the ${tier} house leg`);
      assert.deepEqual(
        [m.ev.creatorFee, m.ev.referralFee, m.ev.houseFee, m.ev.lpFee],
        [creatorLeg, 0n, house, lp],
        `${tag}: SwapEvent's four legs are the ${tier} tier's, and the LP leg is total − the others`
      );
      assert.equal(m.ev.creatorFee + m.ev.houseFee + m.ev.lpFee, total, `${tag}: the legs are the WHOLE (rounded-up) total`);
      // The pool keeps principal + lp: amount_in less the two legs that left.
      assert.equal(m.post.solRes - m.pre.solRes, amountIn - creatorLeg - house, `${tag}: the pool kept principal + the LP leg`);
      // …and the fill is the fee-free curve on amount_in − total at the
      // PRE-trade reserves — `math::swap_out`, floored.
      const principal = amountIn - total;
      const out = (m.pre.tokRes * principal) / (m.pre.solRes + principal);
      assert.equal(m.tokens, out, `${tag}: tokens out are the curve's on amount_in − the ${tier} total`);
      assert.equal(m.pre.tokRes - m.post.tokRes, out, `${tag}: and the token reserve fell by exactly that`);
    }

    /** A SELL's whole ledger against one tier. The fee is on the gross SOL
     *  out, which the reserves give exactly. */
    function assertSell(m: Awaited<ReturnType<typeof measured>>, tokensIn: bigint, tier: "standard" | "large", tag: string) {
      const og = (m.pre.solRes * tokensIn) / (m.pre.tokRes + tokensIn); // math::swap_out(token_res, sol_res, in)
      const total = ceilBps(og, tier === "standard" ? DEFAULT_DEX_FEE_BPS : LARGE_FEE_BPS);
      const creatorLeg =
        tier === "standard" ? floorBps(og, STD_CREATOR_FEE_BPS) + floorBps(og, STD_REFERRAL_FEE_BPS) : floorBps(og, LARGE_CREATOR_FEE_BPS);
      const house = floorBps(og, tier === "standard" ? STD_HOUSE_FEE_BPS : LARGE_HOUSE_FEE_BPS);
      const lp = total - creatorLeg - house;
      assert.equal(m.creator, creatorLeg, `${tag}: the creator's DEX fee vault received the ${tier} creator leg of the gross`);
      assert.equal(m.house, house, `${tag}: Sigma received the ${tier} house leg of the gross`);
      assert.deepEqual([m.ev.creatorFee, m.ev.referralFee, m.ev.houseFee, m.ev.lpFee], [creatorLeg, 0n, house, lp], `${tag}: SwapEvent's legs`);
      assert.equal(m.ev.amountOut, og - total, `${tag}: the seller received the gross less the ${tier} (rounded-up) total`);
      assert.equal(m.pre.solRes - m.post.solRes, og - lp, `${tag}: SOL leaving the pool = gross − the LP leg`);
      assert.equal(m.post.tokRes - m.pre.tokRes, tokensIn, `${tag}: the pool received the tokens`);
      assert.equal(m.tokens, -tokensIn, `${tag}: the seller moved them`);
    }

    before(async function () {
      this.timeout(600_000);
      const fresh = await freshFiredReady(7_000); // Big Red ENABLED, AUTO armed at 1 SOL of reserves
      tMint = fresh.mint;
      tCreator = fresh.creator.publicKey;
      whale = Keypair.generate();
      // ≈1,650 SOL of buys carries the pool over the line; fund 2,500.
      for (let i = 0; i < 5; i++) await airdrop(whale.publicKey, 500);
      await createAssociatedTokenAccountIdempotent(connection, whale, tMint, whale.publicKey);
      // Prime the creator's DEX fee vault above its rent floor, so every
      // delta below is a leg and never a leg plus a one-time top-up.
      await tierSwap(whale, ONE_SOL, true);
      assert.isTrue(
        (await lamportsOf(vaultOf(tCreator, dex.programId))) > BigInt(await connection.getMinimumBalanceForRentExemption(0)),
        "fixture: the creator's DEX vault is above its floor"
      );
    });

    it("a freshly graduated pool is hundreds of times UNDER the line; a ~1,650 SOL buy that stops short of it is charged STANDARD on its whole size", async () => {
      const s = await state();
      const cap = (s.supply * s.solRes) / s.tokRes;
      assert.isFalse(s.large, "a fresh pool is STANDARD");
      assert.isFalse(s.p.largeCap, "and the stored flag is false, as on every pool");
      assert.isTrue(cap < 500n * ONE_SOL && cap > 300n * ONE_SOL, `a fresh pool's cap is ≈411 SOL (measured ${cap} lamports) — the line is 170,455 SOL`);
      assert.equal(s.supply, 1_000_000_000_000_000n, "fixture: the supply is the launch's 1e15");
      // Aim 0.6 SOL of reserves under the (pre-buy) line. The LP fee this buy
      // leaves in the pool lifts k, and with it the line, by a further SOL or
      // two — the next spec reads the real line back.
      const amount = buyToReach(s.solRes, s.line - (6n * ONE_SOL) / 10n);
      assert.isTrue(amount > 1_500n * ONE_SOL && amount < 1_800n * ONE_SOL, `the crossing costs about 1,650 SOL of buys (this one: ${amount} lamports)`);
      const m = await measured(amount, true);
      assertBuy(m, amount, "standard", "the positioning buy");
      assert.isFalse(m.post.large, "it stopped short of the line");
      assert.isTrue(m.post.line - m.post.solRes < 5n * ONE_SOL, "and within a few SOL of it");
    });

    it("BELOW the line: 1.30% with the STANDARD legs to the lamport — and the TOTAL is rounded UP on an awkward amount (100,000,001 → 1,300,001; the extra lamport is the LP's)", async () => {
      const exact = await measured(100_000_000n, true);
      assertBuy(exact, 100_000_000n, "standard", "0.1 SOL");
      assert.deepEqual([exact.creator, exact.house, exact.ev.lpFee].map(String), ["500000", "600000", "200000"]);
      const awkward = await measured(100_000_001n, true);
      assertBuy(awkward, 100_000_001n, "standard", "0.100000001 SOL");
      assert.deepEqual(
        [awkward.creator, awkward.house, awkward.ev.lpFee].map(String),
        ["500000", "600000", "200001"],
        "floor(1,300,000.013) would be 1,300,000; the total is 1,300,001 and the recipients' legs did not move"
      );
      assert.isFalse(awkward.post.large, "still under the line");
    });

    it("the swap that CROSSES the line is charged the PRE-TRADE tier — STANDARD on its whole size — though it ends above it", async () => {
      const s = await state();
      assert.isFalse(s.large, "precondition: under the line");
      // ⚠️ IT OVERSHOOTS BY 25 SOL ON PURPOSE. The first version of this spec
      // crossed by half a SOL, and a program that fed `sol_res + amount_in`
      // into the tier (the POST-trade SOL reserve against the pre-trade token
      // reserve) PASSED it: from 2 SOL under to 0.5 over, that mixed product
      // is still under the line. A crossing has to be decisive for the two
      // readings to disagree — from ~2 under to ~25 over, every post-trade
      // reading says LARGE and only the pre-trade one says STANDARD.
      const amount = buyToReach(s.solRes, s.line + 25n * ONE_SOL);
      assert.isTrue(
        isLargeCap(s.supply, s.solRes + amount, s.tokRes),
        "fixture: even the weakest post-trade reading (post-trade SOL against PRE-trade tokens) calls this buy LARGE — so charging it STANDARD proves the tier was the pre-trade one"
      );
      const m = await measured(amount, true);
      assert.isFalse(m.pre.large, "priced from reserves that were under the line");
      assertBuy(m, amount, "standard", "the crossing buy");
      assert.isTrue(m.post.large, "and it carried the pool over: supply × sol ≥ 170,455 SOL × token");
      assert.isFalse(m.post.p.largeCap, "with the stored flag still false — nothing wrote it");
    });

    it("the NEXT swap is charged 0.30% with the LARGE legs — creator 500,000 · Sigma 500,000 · LP 2,000,000 on 1 SOL — and its total rounds up too (1,000,001 → 3,001)", async () => {
      const m = await measured(ONE_SOL, true);
      assert.isTrue(m.pre.large);
      assertBuy(m, ONE_SOL, "large", "1 SOL above the line");
      assert.deepEqual([m.creator, m.house, m.ev.lpFee, m.ev.referralFee].map(String), ["500000", "500000", "2000000", "0"]);
      const awkward = await measured(1_000_001n, true);
      assertBuy(awkward, 1_000_001n, "large", "1,000,001 lamports above the line");
      assert.deepEqual([awkward.creator, awkward.house, awkward.ev.lpFee].map(String), ["500", "500", "2001"]);
    });

    it("set_pool_tier CANNOT change a fee: it refuses the authority (TierIsReserveDerived, 6034) either way, a stranger never gets that far, the stored flag and fee_bps do not move, and the next swap is still LARGE", async () => {
      const before = await dexAccount.pool.fetch(poolPda(tMint));
      const call = (who: Keypair, large: boolean) =>
        dex.methods
          .setPoolTier(large)
          .accountsPartial({ config: dexConfig(), pool: poolPda(tMint), tokenMint: tMint, authority: who.publicKey })
          .signers([who])
          .rpc();
      for (const large of [true, false]) {
        let msg = "";
        try {
          await call(keeper, large);
        } catch (e: any) {
          msg = `${e?.error?.errorCode?.code ?? ""} ${e?.error?.errorCode?.number ?? ""} ${String(e)} ${(e?.logs ?? []).join("\n")}`;
        }
        assert.match(msg, /TierIsReserveDerived|6034|0x1792/, `set_pool_tier(${large}) by the DEX authority must be refused as reserve-derived — got: ${msg.slice(0, 300)}`);
      }
      const stranger = Keypair.generate();
      await airdrop(stranger.publicKey, 1);
      await expectReject(call(stranger, false), "a stranger is refused by the authority gate, as before");
      const after = await dexAccount.pool.fetch(poolPda(tMint));
      assert.equal(after.largeCap, before.largeCap, "the stored flag did not move");
      assert.isFalse(after.largeCap, "and it is false — on a pool the DEX is charging the LARGE tier");
      assert.equal(after.feeBps, before.feeBps, "nor did the display fee_bps");
      const m = await measured(ONE_SOL, true);
      assert.isTrue(m.pre.large);
      assertBuy(m, ONE_SOL, "large", "after the refused set_pool_tier calls");
    });

    it("BIG RED above the line: a permissionless AUTO fire is REFUSED (the gate reads the computed tier), the keeper's MANUAL fire lands, and BOTH of its swaps are priced LARGE", async () => {
      const s = await state();
      assert.isTrue(s.large, "precondition: the pool is in the LARGE tier by its reserves");
      const brs0 = await lpAccount.bigRedState.fetch(bigRedStatePda(tMint));
      assert.isFalse(brs0.autoFired, "precondition: the AUTO latch is armed");
      assert.isTrue(big(brs0.targetSol) <= s.solRes, "precondition: the AUTO threshold is met — only the tier stands in the way");
      const cranker = Keypair.generate();
      await airdrop(cranker.publicKey, 5);
      await expectReject(
        executeBigRed(cranker, tMint, tCreator),
        "permissionless AUTO must be refused while the pool's reserves put it in the LARGE tier"
      );
      const tok0 = await tokenBal(ataOf(tMint, tCreator));
      await airdrop(keeper.publicKey, 2);
      const logs = await logsOf(await executeBigRed(keeper, tMint, tCreator));
      assert.isTrue((await tokenBal(ataOf(tMint, tCreator))) > tok0, "the keeper's MANUAL fire delivered LEG A to the creator");
      const evs = swapEventsOf(logs);
      assert.lengthOf(evs, 2, "LEG A's buyback and LEG B's buy");
      for (const [i, e] of evs.entries()) {
        assert.isTrue(e.solToToken);
        assert.equal(e.houseFee, floorBps(e.amountIn, LARGE_HOUSE_FEE_BPS), `leg ${i}: Sigma's leg is the LARGE tier's 5 bps`);
        assert.equal(e.creatorFee + e.referralFee + e.houseFee + e.lpFee, ceilBps(e.amountIn, LARGE_FEE_BPS), `leg ${i}: 0.30%, rounded up`);
      }
      const brs1 = await lpAccount.bigRedState.fetch(bigRedStatePda(tMint));
      assert.isFalse(brs1.autoFired, "a MANUAL fire does not burn the AUTO latch");
    });

    it("a SELL that drops the cap back UNDER the line is charged the LARGE tier (pre-trade) on its whole size; the swap after it is 1.30% again — nothing is stored, the tier snaps back", async () => {
      const s = await state();
      assert.isTrue(s.large, "precondition: above the line");
      // Land about 5 SOL of reserves under it.
      const tokensIn = sellToReach(s.solRes, s.tokRes, s.line - 5n * ONE_SOL);
      assert.isTrue((await tokenBal(ataOf(tMint, whale.publicKey))) > tokensIn, "fixture: the whale holds enough to sell through the line");
      const m = await measured(tokensIn, false);
      assert.isTrue(m.pre.large, "priced from reserves that were above the line");
      assertSell(m, tokensIn, "large", "the sell through the line");
      assert.isFalse(m.post.large, "and it carried the pool back under");

      const buy = await measured(ONE_SOL, true);
      assert.isFalse(buy.pre.large);
      assertBuy(buy, ONE_SOL, "standard", "the buy after the snap-back");
      assert.deepEqual([buy.creator, buy.house, buy.ev.lpFee].map(String), ["5000000", "6000000", "2000000"]);
      const sell = await measured(123_456_789n, false);
      assertSell(sell, 123_456_789n, "standard", "an awkward sell under the line");
      assert.isFalse(sell.post.large);
    });

    it("BIG RED under the line again: the SAME latch a LARGE pool refused now AUTO-fires for a permissionless cranker, and both swaps are priced STANDARD", async () => {
      const s = await state();
      assert.isFalse(s.large, "precondition: back in the STANDARD tier by its reserves");
      await topUp(keeper, tMint, new BN(MIN_MANUAL_REFIRE * 2));
      const cranker = Keypair.generate();
      await airdrop(cranker.publicKey, 5);
      const logs = await logsOf(await executeBigRed(cranker, tMint, tCreator));
      const evs = swapEventsOf(logs);
      assert.lengthOf(evs, 2, "LEG A's buyback and LEG B's buy");
      for (const [i, e] of evs.entries()) {
        assert.equal(e.houseFee, floorBps(e.amountIn, STD_HOUSE_FEE_BPS), `leg ${i}: Sigma's leg is the STANDARD tier's 60 bps`);
        assert.equal(e.creatorFee + e.referralFee + e.houseFee + e.lpFee, ceilBps(e.amountIn, DEFAULT_DEX_FEE_BPS), `leg ${i}: 1.30%, rounded up`);
      }
      const brs = await lpAccount.bigRedState.fetch(bigRedStatePda(tMint));
      assert.isTrue(brs.autoFired, "the AUTO one-shot latch is set by the permissionless fire");
      assert.isFalse((await state()).large, "and the fire (0.5%-of-depth capped) did not carry the pool over the line");
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CLIENT PATH — the APP'S OWN builders on a Big Red market (regression,
// 2026-11-07). Every suite above drives the program through Anchor's generated
// client and passes `bigRedVault` by hand, so none of them could see what the
// web app actually sent. What it sent was wrong: src/lib/solana/useSigma.ts
// built every buy and sell WITHOUT `bigRedEnabled`, so programs.ts
// `bigRedVaultKeys` encoded the optional vault slot as Anchor None, and the
// program refused every trade on an enabled market with BigRedVaultMissing
// (6028) — reproduced on devnet against mint GgwAgQzp…. The fix reads
// BigRedState before each trade (`readBigRedEnabled`) and passes the flag.
// These specs pin the whole client path: the read, the key on the wire, and
// the trade landing — not merely that the builders accept the flag.
// ═══════════════════════════════════════════════════════════════════════════
describe("CLIENT PATH — src/lib/solana/programs.ts builders on a Big Red market", () => {
  // The app's module reads its program ids from NEXT_PUBLIC_* at import time
  // (a missing id resolves to the System Program sentinel and every builder
  // would target that), so the env is pinned to THIS validator's ids first and
  // the module is imported afterwards. Same pattern as scripts/verify-client-ordinals.ts.
  //
  // Imported through a NON-LITERAL specifier on purpose: tsconfig.test.json is
  // the loose CommonJS config for these suites (no `@/` alias, no DOM lib,
  // strict off) and a literal import would pull the whole app module graph
  // into its type-check and fail on the app's own strict-mode narrowing. The
  // runner (tsx/cjs) resolves the alias from the root tsconfig at runtime, so
  // only the typing is hand-declared here — the four names this suite uses.
  // (eslint: a bare require is deliberate here, see the before hook.)
  type AppClient = {
    SIGMA_PROGRAM_ID: PublicKey;
    readBigRedEnabled: (connection: anchor.web3.Connection, mint: PublicKey) => Promise<boolean>;
    buildBuyInstruction: (args: Record<string, unknown>) => anchor.web3.TransactionInstruction;
    buildSellInstruction: (args: Record<string, unknown>) => anchor.web3.TransactionInstruction;
  };
  const APP_CLIENT_MODULE = "../src/lib/solana/programs";
  let app: AppClient;
  const creator = Keypair.generate();
  const buyer = Keypair.generate();
  let mintOn: PublicKey; // Big Red configured ON
  let mintOff: PublicKey; // never configured — the control

  before(async () => {
    process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = launchpad.programId.toBase58();
    process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID = dex.programId.toBase58();
    process.env.NEXT_PUBLIC_PLATFORM_TREASURY = treasury.toBase58();
    process.env.NEXT_PUBLIC_PREDICTION_ADMIN = provider.wallet.publicKey.toBase58();
    // `require`, not `import()`: the runner is tsx/cjs, and a dynamic import()
    // of a non-literal path is handed to Node's own ESM resolver, which does
    // not know .ts files (ERR_MODULE_NOT_FOUND). require goes through tsx.
    app = require(APP_CLIENT_MODULE) as AppClient;
    assert.isTrue(
      app.SIGMA_PROGRAM_ID.equals(launchpad.programId),
      "the app client must target the validator's launchpad id, or every assertion below is about the wrong program"
    );
    await airdrop(creator.publicKey, 5);
    await airdrop(buyer.publicKey, 10);
    mintOn = await createLaunch(creator);
    await configureBigRed(creator, mintOn, true, 5_000, new BN(0));
    mintOff = await createLaunch(creator);
  });

  /** Build exactly what useSigma.buy builds once it knows the flag. */
  async function appBuy(mint: PublicKey, solIn: bigint, bigRedEnabled: boolean) {
    const userToken = getAssociatedTokenAddressSync(mint, buyer.publicKey);
    const { creator: marketCreator } = await lpAccount.market.fetch(marketPda(mint));
    return {
      userToken,
      ix: app.buildBuyInstruction({
        mint,
        user: buyer.publicKey,
        userToken,
        treasury,
        creator: marketCreator,
        solIn,
        minTokensOut: 1n,
        proof: [],
        tokenProgram: TOKEN_PROGRAM_ID,
        referralWallet: null,
        split: null,
        bigRedEnabled,
      }),
    };
  }
  async function appSell(mint: PublicKey, tokensIn: bigint, bigRedEnabled: boolean) {
    const userToken = getAssociatedTokenAddressSync(mint, buyer.publicKey);
    const { creator: marketCreator } = await lpAccount.market.fetch(marketPda(mint));
    return app.buildSellInstruction({
      mint,
      user: buyer.publicKey,
      userToken,
      treasury,
      creator: marketCreator,
      tokensIn,
      minSolOut: 0n,
      tokenProgram: TOKEN_PROGRAM_ID,
      referralWallet: null,
      split: null,
      bigRedEnabled,
    });
  }
  const hasKey = (ix: { keys: { pubkey: PublicKey; isWritable: boolean }[] }, key: PublicKey) =>
    ix.keys.find((k) => k.pubkey.equals(key));
  const send = (ixs: anchor.web3.TransactionInstruction[]) =>
    sendAndConfirmTransaction(connection, new Transaction().add(...ixs), [buyer], { commitment: "confirmed" });

  it("readBigRedEnabled: TRUE on the configured market, FALSE on the control and on a mint with no state", async () => {
    assert.isTrue(await app.readBigRedEnabled(connection, mintOn), "configured ON must read true");
    assert.isFalse(await app.readBigRedEnabled(connection, mintOff), "never configured must read false");
    assert.isFalse(await app.readBigRedEnabled(connection, Keypair.generate().publicKey), "no state account at all must read false, not throw");
  });

  it("BUY: the app's builder puts the Big Red VAULT on the wire when the read says enabled — and the trade lands, accruing the dev share", async () => {
    const vault = bigRedVaultPda(mintOn);
    const enabled = await app.readBigRedEnabled(connection, mintOn);
    const { ix, userToken } = await appBuy(mintOn, 1_000_000_000n, enabled);
    const slot = hasKey(ix, vault);
    assert.isOk(slot, "the ['bigred', mint] vault pubkey must appear in the buy's account keys");
    assert.isTrue(slot!.isWritable, "and it must be writable — the dev share is transferred into it");
    assert.isOk(hasKey(ix, bigRedStatePda(mintOn)), "big_red_state rides alongside (it is never optional)");
    // PAST THE SNIPE WINDOW, like the file's first accrual spec: the buyer is
    // not the creator, and inside SNIPE_FEE_WINDOW_SECONDS (3) S1 taxes the
    // gross BEFORE the trade fee, so the literal below would not hold.
    await new Promise((r) => setTimeout(r, 4200));
    const before = await connection.getBalance(vault);
    const setup = createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, userToken, buyer.publicKey, mintOn);
    await send([setup, ix]);
    const after = await connection.getBalance(vault);
    // 1 SOL buy: fee = ceil(1e9 × 130 / 10_000) = 13_000_000; the creator leg
    // is 50 of those 130 bps. This is a v1 `create_launch` market with no
    // LaunchSplit, so the LEGACY branch redirects the whole creator cut to the
    // vault: floor(13_000_000 × 50 / 130) = 5_000_000.
    assert.equal(after - before, 5_000_000, "the creator cut landed in the vault — the trade went through the Big Red path");
  });

  it("SELL: the same vault key is on the wire and the sell lands", async () => {
    const vault = bigRedVaultPda(mintOn);
    const userToken = getAssociatedTokenAddressSync(mintOn, buyer.publicKey);
    const held = (await getAccount(connection, userToken)).amount;
    assert.isTrue(held > 0n, "the buy above left tokens to sell");
    const ix = await appSell(mintOn, held / 2n, await app.readBigRedEnabled(connection, mintOn));
    const slot = hasKey(ix, vault);
    assert.isOk(slot, "the vault pubkey must appear in the sell's account keys");
    assert.isTrue(slot!.isWritable, "writable, as on the buy");
    const before = await connection.getBalance(vault);
    await send([ix]);
    assert.isTrue((await connection.getBalance(vault)) > before, "the sell's dev share accrued into the vault too");
  });

  it("THE REGRESSION: the same buy built WITHOUT the flag carries no vault and the program refuses it — BigRedVaultMissing (6028)", async () => {
    const vault = bigRedVaultPda(mintOn);
    const { ix } = await appBuy(mintOn, 100_000_000n, false);
    assert.isNotOk(hasKey(ix, vault), "with bigRedEnabled false the vault slot is the program id placeholder (Anchor None)");
    assert.isOk(hasKey(ix, launchpad.programId), "…which is what useSigma used to send on every trade");
    let logs = "";
    try {
      await send([ix]);
      assert.fail("a vault-less buy on an enabled market must not land");
    } catch (e: unknown) {
      logs = JSON.stringify((e as { logs?: string[] }).logs ?? (e as Error).message);
    }
    assert.include(logs, "BigRedVaultMissing", `the program names the refusal; got: ${logs.slice(0, 300)}`);
  });

  it("CONTROL: a market with Big Red OFF reads false, carries no vault, and trades", async () => {
    const vault = bigRedVaultPda(mintOff);
    const enabled = await app.readBigRedEnabled(connection, mintOff);
    assert.isFalse(enabled);
    const { ix, userToken } = await appBuy(mintOff, 100_000_000n, enabled);
    assert.isNotOk(hasKey(ix, vault), "no vault on an OFF market");
    const setup = createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, userToken, buyer.publicKey, mintOff);
    await send([setup, ix]);
    assert.isTrue((await getAccount(connection, userToken)).amount > 0n, "the OFF-market buy landed through the same builder");
  });
});
