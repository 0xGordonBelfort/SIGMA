/**
 * The Solana full cycle, end to end on a local validator — founder
 * 2026-11-06, docs/pre-mainnet-decisions-2026-11-06.md item 10.
 *
 *   1 · LAUNCH   — create_launch_split_v3 (mint created by the program, Gold
 *                  hook, a 10/20/20 team/dev/holders split) with the creator's
 *                  first buy bundled in the SAME transaction, as the app sends it
 *   2 · TRADE    — an outside buy and a sell on the curve
 *   3 · SELLOUT  — buy until the curve's real token reserves hit zero; the
 *                  clamped last fill refunds the excess
 *   4 · MIGRATE  — graduate → DEX init_pool → migrate (hooked vault → pool)
 *   5 · SWAP     — sigma_dex swap both directions on the seeded pool
 *   6 · CLAIM    — creator and team drain their fee vaults on BOTH venues
 *
 * Every stage prints one `STAGE n` line with the figures it landed with.
 * Uses the program's own graduation rule (sellout), whatever the localnet
 * Config's numbers are; no DevNet config, no faucet beyond the local airdrop.
 *
 * Run alone:  LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/full-cycle.ts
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
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultPda, pushFeeVaults } from "./lib/fee-vaults";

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

const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const launchpadIdl = loadIdl("sigma_launchpad");
const dexIdl = loadIdl("sigma_dex");
const goldIdl = loadIdl("sigma_gold");
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const dex = new anchor.Program(dexIdl as anchor.Idl, provider);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);
const GOLD_ID = new PublicKey(goldIdl.address);
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;

/* ── program constants ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR

/* ── fixture numbers ── */
const FIRST_BUY_LAMPORTS = 1_000_000_000n; // local — 1 SOL, the creator's bundled opening buy
const OUTSIDE_BUY_LAMPORTS = 2_000_000_000n; // local — 2 SOL, the first outside buyer
const SELLOUT_STEP_LAMPORTS = 10_000_000_000n; // local — 10 SOL per buy until the curve is empty
const SELLOUT_MAX_STEPS = 40; // local — a bound on the loop, far above any reachable threshold
const SWAP_LAMPORTS = 1_000_000_000n; // local — 1 SOL into the pool
const MIGRATION_FEE_LAMPORTS = 15_000_001n; // mirrors sigma-launchpad::MIGRATION_FEE_LAMPORTS
const CU_LIMIT = 800_000; // local — launchpad → Token-2022 → the composite gold hook
const SPLIT = { team: 10, dev: 20, holders: 20 }; // local — team/dev/holders bps of the 50-bps creator leg

/* ── PDAs ── */
const seed = (s: string) => Buffer.from(s);
const lp = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, LAUNCHPAD_ID)[0];
const gd = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, GOLD_ID)[0];
const dx = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, DEX_ID)[0];
const lpConfig = lp([seed("config")]);
const marketPda = (mint: PublicKey) => lp([seed("market"), mint.toBuffer()]);
const vaultTokenPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer()]);
const vaultAuthPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer(), seed("auth")]);
const bigRedStatePda = (mint: PublicKey) => lp([seed("bigred_state"), mint.toBuffer()]);
/** ["creator_handoff", mint] — `migrate`'s 20th account; holds a record only once the creator leg is handed to fee sharing. */
const creatorHandoffPda = (mint: PublicKey) => lp([seed("creator_handoff"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => lp([seed("quote"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) => lp([seed("contribution"), market.toBuffer(), user.toBuffer()]);
const splitPda = (mint: PublicKey) => lp([seed("split"), mint.toBuffer()]);
const goldConfigPda = (mint: PublicKey) => gd([seed("gold"), mint.toBuffer()]);
const goldVaultPda = (mint: PublicKey) => gd([seed("gold_vault"), mint.toBuffer()]);
const goldExtraMetasPda = (mint: PublicKey) => gd([seed("extra-account-metas"), mint.toBuffer()]);
const dexConfig = dx([seed("config")]);
const poolPda = (mint: PublicKey) => dx([seed("pool"), mint.toBuffer()]);
const lpMintPda = (mint: PublicKey) => dx([seed("lp_mint"), mint.toBuffer()]);
const poolQuotePda = (mint: PublicKey) => dx([seed("pool_quote"), mint.toBuffer()]);
const ataOf = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);

const authority = LAUNCHPAD_CONFIG_AUTHORITY;
let platformTreasury = Keypair.generate().publicKey; // reconciled in before()
let dexTreasury = Keypair.generate().publicKey; // likewise

/* ── utilities ── */
const sol = (l: bigint | number) => (Number(l) / LAMPORTS_PER_SOL).toFixed(6);
const big = (v: BN | number | bigint) => BigInt(v.toString());
const stage = (n: number, what: string, figures: Record<string, string | number | bigint | boolean>) =>
  console.log(`      STAGE ${n} · ${what} · ${Object.entries(figures).map(([k, v]) => `${k}=${v}`).join(" · ")}`);
async function fund(pk: PublicKey, n: number) {
  const sig = await connection.requestAirdrop(pk, n * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
async function chainNow(): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  assert.ok(info, "clock sysvar missing");
  return Number(info!.data.readBigInt64LE(32));
}
const farHour = (now: number) => (Math.floor((((now % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY) / SECONDS_PER_HOUR) + 12) % 24;
const lamportsOf = async (a: PublicKey) => BigInt(await connection.getBalance(a, "confirmed"));
async function tokenBal(addr: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
async function claimSingleton(addr: PublicKey, init: () => Promise<unknown>, what: string) {
  const seen = async (c: "processed" | "confirmed") => (await connection.getAccountInfo(addr, c)) !== null;
  if (!(await seen("processed"))) {
    try {
      await init();
    } catch (e) {
      if (!(await seen("processed"))) throw e;
    }
  }
  for (let i = 0; i < 50 && !(await seen("confirmed")); i++) await new Promise((r) => setTimeout(r, 200));
  assert.isTrue(await seen("confirmed"), `${what} (${addr.toBase58()}) never confirmed`);
}
async function send(ixs: TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  return sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
}

/** The composite hook's accounts for one launch-token transfer, in the order
 *  sigma_gold `initialize` writes them (src/lib/gold/hookAccounts.ts). */
function pushGoldHook(ix: TransactionInstruction, mint: PublicKey, sourceOwner: PublicKey, destOwner: PublicKey) {
  const holder = (o: PublicKey) => gd([seed("holder"), mint.toBuffer(), o.toBuffer()]);
  const ph = (o: PublicKey) => gd([seed("ph"), mint.toBuffer(), o.toBuffer()]);
  const metas = [
    { pubkey: goldConfigPda(mint), isWritable: true },
    { pubkey: goldVaultPda(mint), isWritable: true },
    { pubkey: holder(sourceOwner), isWritable: true },
    { pubkey: holder(destOwner), isWritable: true },
    { pubkey: ph(sourceOwner), isWritable: true },
    { pubkey: GOLD_ID, isWritable: false },
    { pubkey: goldExtraMetasPda(mint), isWritable: false },
  ];
  for (const m of metas) {
    const existing = ix.keys.find((k) => k.pubkey.equals(m.pubkey));
    if (existing) existing.isWritable = existing.isWritable || m.isWritable;
    else ix.keys.push({ pubkey: m.pubkey, isSigner: false, isWritable: m.isWritable });
  }
}

/* ── the cycle's actors and state, shared across the stages ── */
const creator = Keypair.generate();
const team = Keypair.generate();
const trader = Keypair.generate();
const whale = Keypair.generate();
const mintKp = Keypair.generate();
const mint = mintKp.publicKey;

async function buyIx(buyer: PublicKey, solIn: bigint) {
  const market = marketPda(mint);
  const userToken = ataOf(mint, buyer);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(solIn.toString()), new BN(1), [])
    .accountsPartial({
      config: lpConfig, market, vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint), user: buyer, userToken,
      treasury: platformTreasury, creator: creator.publicKey, contribution: contributionPda(market, buyer),
      bigRedVault: null, bigRedState: bigRedStatePda(mint), tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId, mint, quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  pushGoldHook(ix, mint, vaultAuthPda(mint), buyer);
  ix.keys.push({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
  pushFeeVaults(ix, LAUNCHPAD_ID, creator.publicKey, team.publicKey);
  return ix;
}
async function sellIx(seller: PublicKey, tokensIn: bigint) {
  const userToken = ataOf(mint, seller);
  const ix: TransactionInstruction = await launchpad.methods
    .sell(new BN(tokensIn.toString()), new BN(0))
    .accountsPartial({
      config: lpConfig, market: marketPda(mint), vaultToken: vaultTokenPda(mint), user: seller, userToken,
      treasury: platformTreasury, creator: creator.publicKey, bigRedVault: null, bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID, mint, quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  pushGoldHook(ix, mint, seller, vaultAuthPda(mint));
  ix.keys.push({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
  pushFeeVaults(ix, LAUNCHPAD_ID, creator.publicKey, team.publicKey);
  return ix;
}
async function swapIx(user: PublicKey, amountIn: bigint, solToToken: boolean) {
  const pool = poolPda(mint);
  const ix: TransactionInstruction = await dex.methods
    .swap(new BN(amountIn.toString()), new BN(1), solToToken)
    .accountsPartial({
      config: dexConfig, pool, tokenMint: mint, poolToken: ataOf(mint, pool), user, userToken: ataOf(mint, user),
      treasury: dexTreasury, creator: creator.publicKey, referrer: null, tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId, poolQuote: poolQuotePda(mint), poolQuoteVault: null, quoteMint: null,
      userQuote: null, treasuryQuote: null, creatorQuote: null, referrerQuote: null, quoteTokenProgram: null,
    })
    .instruction();
  if (solToToken) pushGoldHook(ix, mint, pool, user);
  else pushGoldHook(ix, mint, user, pool);
  ix.keys.push({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
  pushFeeVaults(ix, DEX_ID, creator.publicKey, team.publicKey);
  return ix;
}

before(async () => {
  await Promise.all([fund(wallet.publicKey, 50), fund(authority.publicKey, 5)]);
  await claimSingleton(
    lpConfig,
    () =>
      launchpad.methods
        .initializeConfig(authority.publicKey, platformTreasury, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc(TX),
    "the launchpad Config"
  );
  platformTreasury = (await lpAccount.config.fetch(lpConfig, "confirmed")).platformTreasury;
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
  await Promise.all([fund(creator.publicKey, 10), fund(team.publicKey, 1), fund(trader.publicKey, 10)]);
  // The sellout needs more than one airdrop's worth; top the whale up in parts.
  for (let i = 0; i < 6; i++) await fund(whale.publicKey, 100);
});

describe("full-cycle — launch · trade · sellout · migrate · swap · claim (Solana, local validator)", () => {
  it("STAGE 1 · LAUNCH — v3 create with the creator's first buy in the same transaction", async () => {
    const create: TransactionInstruction = await launchpad.methods
      .createLaunchSplitV3({ fairLaunch: {} }, Array(32).fill(0), 0, farHour(await chainNow()), team.publicKey, SPLIT.team, SPLIT.dev, SPLIT.holders, 0, 0, 0)
      .accountsPartial({
        config: lpConfig, market: marketPda(mint), mint, vaultToken: vaultTokenPda(mint), vault: vaultAuthPda(mint),
        creator: creator.publicKey, bigRedState: bigRedStatePda(mint), goldConfig: goldConfigPda(mint),
        goldVault: goldVaultPda(mint), extraAccountMetaList: goldExtraMetasPda(mint), launchSplit: splitPda(mint),
        marketingAllocation: null, marketingVault: null, goldProgram: GOLD_ID, tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    const sig = await send([create, await buyIx(creator.publicKey, FIRST_BUY_LAMPORTS)], [creator, mintKp]);
    const held = await tokenBal(ataOf(mint, creator.publicKey));
    const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
    assert.isTrue(held > 0n, "the creator holds the first buy");
    assert.equal(big(m.realTokenReserves) + held < BigInt(TOTAL_SUPPLY), true);
    stage(1, "LAUNCH", { mint: mint.toBase58(), sig: sig.slice(0, 16) + "…", creatorTokens: held, realSol: sol(big(m.realSolReserves)) });
  });

  it("STAGE 2 · TRADE — an outside buy, then a sell on the curve", async () => {
    await send([await buyIx(trader.publicKey, OUTSIDE_BUY_LAMPORTS)], [trader]);
    const bought = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(bought > 0n);
    const sol0 = await lamportsOf(trader.publicKey);
    await send([await sellIx(trader.publicKey, bought / 2n)], [trader]);
    const left = await tokenBal(ataOf(mint, trader.publicKey));
    const sol1 = await lamportsOf(trader.publicKey);
    assert.equal(left, bought - bought / 2n, "half sold");
    assert.isTrue(sol1 > sol0, "the sell paid SOL back (net of the tx fee)");
    stage(2, "TRADE", { bought, sold: bought / 2n, solBack: sol(sol1 - sol0) });
  });

  it("STAGE 3 · SELLOUT — buy until the curve's real token reserves are zero", async () => {
    let steps = 0;
    for (; steps < SELLOUT_MAX_STEPS; steps++) {
      const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
      if (big(m.realTokenReserves) === 0n) break;
      await send([await buyIx(whale.publicKey, SELLOUT_STEP_LAMPORTS)], [whale]);
    }
    const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
    assert.equal(big(m.realTokenReserves), 0n, "the curve sold out");
    stage(3, "SELLOUT", { buys: steps, realSol: sol(big(m.realSolReserves)), whaleTokens: await tokenBal(ataOf(mint, whale.publicKey)) });
  });

  it("STAGE 4 · MIGRATE — graduate, init the DEX pool, migrate the liquidity", async () => {
    const market = marketPda(mint);
    await launchpad.methods
      .graduate()
      .accountsPartial({
        config: lpConfig, market, treasury: platformTreasury, signer: whale.publicKey, quoteConfig: quoteConfigPda(mint),
        marketQuoteVault: null, treasuryQuote: null, quoteMint: null, quoteTokenProgram: null,
      })
      .signers([whale])
      .rpc(TX);
    const pool = poolPda(mint);
    const poolToken = ataOf(mint, pool);
    await dex.methods
      .initPool()
      .accountsPartial({
        config: dexConfig, pool, tokenMint: mint, lpMint: lpMintPda(mint), poolToken, payer: whale.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([whale])
      .rpc(TX);
    const ix: TransactionInstruction = await launchpad.methods
      .migrate()
      .accountsPartial({
        config: lpConfig, market, mint, vault: vaultAuthPda(mint), vaultToken: vaultTokenPda(mint), dexProgram: DEX_ID,
        dexConfig, pool, poolToken, tokenProgram: TOKEN_2022_PROGRAM_ID, quoteConfig: quoteConfigPda(mint),
        marketQuoteVault: null, poolQuote: poolQuotePda(mint), poolQuoteVault: null, quoteMint: null, quoteTokenProgram: null,
        payer: wallet.publicKey, systemProgram: SystemProgram.programId, treasury: platformTreasury,
        // Migrate::creator_handoff, APPENDED LAST (fee sharing, 2026-11-15): the
        // ["creator_handoff", mint] slot — empty unless the creator leg was handed over.
        creatorHandoff: creatorHandoffPda(mint),
      })
      .instruction();
    pushGoldHook(ix, mint, vaultAuthPda(mint), pool);
    const g = await lpAccount.market.fetch(market, "confirmed");
    const lpSol = big(g.lpReservedSol);
    const lpTokens = big(g.lpReservedTokens);
    const pool0 = await lamportsOf(pool);
    const treasury0 = await lamportsOf(platformTreasury);
    await send([ix], [wallet]);
    const poolDelta = (await lamportsOf(pool)) - pool0;
    const treasuryDelta = (await lamportsOf(platformTreasury)) - treasury0;
    assert.equal(treasuryDelta, MIGRATION_FEE_LAMPORTS, "the treasury received exactly the migration fee");
    assert.equal(poolDelta, lpSol - MIGRATION_FEE_LAMPORTS, "the pool received the reserved LP SOL less the migration fee");
    const m = await lpAccount.market.fetch(market, "confirmed");
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    assert.isTrue(m.migrated, "the market is migrated");
    assert.isTrue(p.graduated, "the pool was seeded by the launchpad");
    const poolTokens = await tokenBal(poolToken);
    assert.equal(poolTokens, lpTokens, "the pool holds exactly the reserved LP tokens");
    stage(4, "MIGRATE", { pool: pool.toBase58(), lpSolReserved: sol(lpSol), poolSolIn: sol(poolDelta), migrationFee: sol(treasuryDelta), poolTokens });
  });

  it("STAGE 5 · SWAP — sigma_dex swap SOL → token, then token → SOL", async () => {
    const t0 = await tokenBal(ataOf(mint, trader.publicKey));
    await send([await swapIx(trader.publicKey, SWAP_LAMPORTS, true)], [trader]);
    const t1 = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(t1 > t0, "SOL → token paid tokens");
    const s0 = await lamportsOf(trader.publicKey);
    await send([await swapIx(trader.publicKey, t1 - t0, false)], [trader]);
    const s1 = await lamportsOf(trader.publicKey);
    assert.equal(await tokenBal(ataOf(mint, trader.publicKey)), t0, "token → SOL took exactly the tokens back");
    assert.isTrue(s1 > s0, "token → SOL paid SOL");
    stage(5, "SWAP", { tokensIn: t1 - t0, solBack: sol(s1 - s0) });
  });

  it("STAGE 6 · CLAIM — creator and team drain their fee vaults on the launchpad and the DEX", async () => {
    const out: Record<string, string> = {};
    for (const [who, kp] of [["creator", creator], ["team", team]] as const) {
      for (const [venue, program, id] of [["launchpad", launchpad, LAUNCHPAD_ID], ["dex", dex, DEX_ID]] as const) {
        const vault = feeVaultPda(kp.publicKey, id);
        const accrued = await lamportsOf(vault);
        const w0 = await lamportsOf(kp.publicKey);
        await program.methods
          .claimFeeVault()
          .accountsPartial({ recipient: kp.publicKey, feeVault: vault, systemProgram: SystemProgram.programId })
          .signers([kp])
          .rpc(TX);
        const w1 = await lamportsOf(kp.publicKey);
        const rent = BigInt(await connection.getMinimumBalanceForRentExemption(0));
        assert.equal(await lamportsOf(vault), rent, `${who}'s ${venue} vault is back at the rent floor`);
        assert.isTrue(w1 > w0, `${who} was paid by the ${venue} claim`);
        out[`${who}.${venue}`] = sol(accrued - rent);
      }
    }
    stage(6, "CLAIM", out);
  });
});
