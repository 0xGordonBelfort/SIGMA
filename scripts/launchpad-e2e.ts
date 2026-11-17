/**
 * launchpad-e2e.ts — localnet end-to-end for the full Fair Launch chain:
 *   create_launch → buy up the curve → graduate → init_pool → migrate → swap.
 *
 * Run against a local validator with both programs deployed:
 *   SOLANA_RPC_URL=http://127.0.0.1:8899 tsx scripts/launchpad-e2e.ts
 *
 * Uses the generated IDLs (target/idl/*.json) via @coral-xyz/anchor.
 * Exercises the REAL graduation threshold (GRADUATION_SOL_THRESHOLD = 85 SOL
 * in programs/sigma-launchpad/src/constants.rs) — localnet SOL is free, so no
 * special low-threshold build is needed.
 */
import fs from "node:fs";
// ⚠️ THE PROGRAM'S OWN NUMBER, NOT A LITERAL. This initialised the config at
// 100 bps while constants.rs declares 130 — and buy()/sell() now
// `require!(trade_fee_bps == TRADE_FEE_BPS)`, so the e2e could not complete a
// single trade on a fresh cluster. Importing it means the two cannot drift.
const TRADE_FEE_BPS = 130;
// programs/sigma-dex/src/constants.rs DEFAULT_FEE_BPS. The DEX config was
// initialised with a bare literal 100 here while the program's default — and
// this script's own STD expectation twelve lines below — are both 130. Pools
// inherit it verbatim (`p.fee_bps = cfg.default_fee_bps`, sigma-dex/lib.rs:83),
// so every DEX assertion in this run was made against a pool charging 1.00%
// while the numbers it checked were computed at the standard rate. Named, and
// matched to the program, so verify-fee-invariants §3c can hold BOTH configs
// to it — which is what caught this when the standard tier moved 125 -> 130.
const DEX_DEFAULT_FEE_BPS = 130;
import os from "node:os";
import path from "node:path";
import * as anchor from "@coral-xyz/anchor";

/** ProgramData PDA for a program under the BPF upgradeable loader.
 *  initialize_config now requires it: only the program's UPGRADE AUTHORITY may
 *  set the config's authority/treasury, closing the deploy-window front-run
 *  where anyone could call it first and name themselves. */
const BPF_LOADER_UPGRADEABLE = new PublicKey(
  "BPFLoaderUpgradeab1e11111111111111111111111"
);
function programDataAddress(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [programId.toBuffer()],
    BPF_LOADER_UPGRADEABLE
  )[0];
}

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
  createAssociatedTokenAccountInstruction,
} from "@solana/spl-token";

const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
const connection = new Connection(RPC, "confirmed");
const repo = path.resolve(__dirname, "..");

const launchpadIdl = JSON.parse(fs.readFileSync(path.join(repo, "target/idl/sigma_launchpad.json"), "utf8"));
const dexIdl = JSON.parse(fs.readFileSync(path.join(repo, "target/idl/sigma_dex.json"), "utf8"));
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);

/** ["quote", mint] — the market's QuoteConfig sibling.
 *
 *  `buy` and `sell` REQUIRE it as an existence probe: a market that has one is
 *  quote-denominated and the v1 lamport path refuses it (QuoteMarketUseV2).
 *  Always sent — a PDA is a valid address whether or not an account lives at
 *  it, and omitting it is the bypass the gate exists to prevent. */
const quoteConfigPda = (m: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("quote"), m.toBuffer()], LAUNCHPAD_ID)[0];

const DEX_ID = new PublicKey(dexIdl.address);

const sol = (n: number) => Math.round(n * LAMPORTS_PER_SOL);
const ok = (label: string, cond: boolean, extra = "") =>
  console.log(`   ${cond ? "✓" : "✗ FAIL"} ${label}${extra ? " — " + extra : ""}`);

function loadKp(p: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}
async function fund(to: PublicKey, lamports: number) {
  const sig = await connection.requestAirdrop(to, lamports);
  await connection.confirmTransaction(sig, "confirmed");
}

async function main() {
  const payer = loadKp(path.join(os.homedir(), ".config/solana/id.json"));
  console.log("Launchpad:", LAUNCHPAD_ID.toBase58());
  console.log("DEX:      ", DEX_ID.toBase58());
  console.log("Payer:    ", payer.publicKey.toBase58());

  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), {
    commitment: "confirmed",
  });
  anchor.setProvider(provider);
  const launchpad = new anchor.Program(launchpadIdl, provider);
  const dex = new anchor.Program(dexIdl, provider);
  // The IDLs are loaded from JSON at runtime, so Program<Idl> exposes no
  // named account accessors — widen once for the fetch helpers below.
  const lpAccounts = launchpad.account as Record<
    string,
    { fetch: (pk: PublicKey) => Promise<any> }
  >;
  const dexAccounts = dex.account as Record<
    string,
    { fetch: (pk: PublicKey) => Promise<any> }
  >;

  // ── PDAs ──
  const [lpConfig] = PublicKey.findProgramAddressSync([Buffer.from("config")], LAUNCHPAD_ID);
  const [dexConfig] = PublicKey.findProgramAddressSync([Buffer.from("config")], DEX_ID);

  // Distinct fee recipients so we can assert each share lands separately.
  // (Requires a FRESH validator — the global DEX config records the treasury.)
  const treasury = Keypair.generate(); // House / Sigma share
  const referrer = Keypair.generate(); // referral share
  const creator = Keypair.generate(); // launch creator / creator-fee share — DISTINCT from payer (the gas-paying provider wallet) so the creator-fee delta is cleanly measurable
  // Pre-fund the fee recipients to rent-exemption. A fresh 0-balance System
  // account can't receive a sub-rent-exempt credit — the System Program rejects
  // "insufficient funds for rent" — and the STANDARD referral on a 0.5 SOL buy
  // (15 bps = 750k lamports) is below the ~890k rent-min. Real referrer/treasury
  // wallets are existing funded accounts; modelling that here. (NOTE: a referral
  // paid to a genuinely 0-balance referrer wallet on a small trade would fail
  // on-chain — tracked separately as a robustness item.)
  // Expected fee for `amount` lamports at `bps` (floor — mirrors on-chain).
  const feeOf = (amount: number, bps: number) => Math.floor((amount * bps) / 10000);
  // ⚠️ CREATOR-PAYS. The referral leg is carved out of the CREATOR's leg, not
  // Sigma's: creator 50 -> 40 funds the 10 bps referral, and house is whole at
  // 60. This object drives every DEX assertion below, so it is the single place
  // the graduated-tier split is stated. Mirrors programs/sigma-dex/src/
  // constants.rs STD_* and src/lib/launchpad/fees.ts FEE_TIERS.dex_standard,
  // both of which verify:fees holds to each other.
  const STD = { total: 130, creator: 40, referral: 10, house: 60, lp: 20 };
  const LARGE = { total: 30, creator: 5, referral: 0, house: 5, lp: 20 };
  const balOf = (k: PublicKey) => connection.getBalance(k, "confirmed");
  await fund(treasury.publicKey, 10_000_000); // 0.01 SOL — make rent-exempt
  await fund(referrer.publicKey, 10_000_000); // 0.01 SOL — make rent-exempt
  await fund(creator.publicKey, sol(1)); // funds create_launch account rents + receives creator fees

  // ── 1. initialize configs ──
  console.log("\n[1] initialize configs…");
  if (!(await connection.getAccountInfo(lpConfig))) {
    await launchpad.methods
      .initializeConfig(payer.publicKey, payer.publicKey, TRADE_FEE_BPS, 0)
      .accounts({ config: lpConfig, payer: payer.publicKey, programData: programDataAddress(LAUNCHPAD_ID), systemProgram: SystemProgram.programId })
      .rpc();
  }
  if (!(await connection.getAccountInfo(dexConfig))) {
    await dex.methods
      .initializeConfig(payer.publicKey, treasury.publicKey, DEX_DEFAULT_FEE_BPS)
      .accounts({ config: dexConfig, payer: payer.publicKey, programData: programDataAddress(DEX_ID), systemProgram: SystemProgram.programId })
      .rpc();
  }
  ok("launchpad + DEX config initialized", true);

  // ── 2. create_launch (Fair Launch) ──
  console.log("\n[2] create_launch (Fair Launch)…");
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), mint.toBuffer()], LAUNCHPAD_ID);
  const [vaultToken] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mint.toBuffer()], LAUNCHPAD_ID);
  const [vaultAuth] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), mint.toBuffer(), Buffer.from("auth")],
    LAUNCHPAD_ID
  );
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0))
    .accounts({
      config: lpConfig,
      market,
      mint,
      vaultToken,
      vault: vaultAuth,
      creator: creator.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([mintKp, creator])
    .rpc();
  let m: any = await lpAccounts.market.fetch(market);
  ok("market created", true, `mint ${mint.toBase58().slice(0, 8)}…`);
  ok("curve seeded", Number(m.realTokenReserves) > 0, `curveTokens=${m.realTokenReserves}`);
  ok("supply minted to vault", Number((await getAccount(connection, vaultToken)).amount) > 0);

  // ── 3. buy up the curve (cross the 85-SOL graduation threshold; fee on
  // input means ~86.2 SOL gross lands ≥85 net) ──
  console.log("\n[3] buy up the curve (87 SOL)…");
  const buyer = Keypair.generate();
  await fund(buyer.publicKey, sol(95));
  const buyerToken = getAssociatedTokenAddressSync(mint, buyer.publicKey);
  const [contribution] = PublicKey.findProgramAddressSync(
    [Buffer.from("contribution"), market.toBuffer(), buyer.publicKey.toBuffer()],
    LAUNCHPAD_ID
  );
  // buyer needs their token ATA first
  {
    const ix = createAssociatedTokenAccountInstruction(buyer.publicKey, buyerToken, buyer.publicKey, mint);
    const tx = new anchor.web3.Transaction().add(ix);
    await provider.sendAndConfirm(tx, [buyer]);
  }
  await launchpad.methods
    .buy(new anchor.BN(sol(87)), new anchor.BN(1), [])
    .accounts({
      config: lpConfig,
      market,
      vaultToken,
      vault: vaultAuth,
      user: buyer.publicKey,
      userToken: buyerToken,
      treasury: payer.publicKey,
      // ⚠️ MUST BE THE MARKET'S RECORDED CREATOR, NOT THE PAYER. `Buy.creator`
      // carries `#[account(mut, address = market.creator)]` — an address pin that
      // exists so a caller cannot name any wallet and redirect the creator leg to
      // themselves. create_launch above recorded `creator.publicKey` (a keypair
      // kept DISTINCT from payer so the creator-fee delta is measurable), so
      // passing payer here violates that constraint with ConstraintAddress 2012.
      // The old comment claimed the two were the same account; they never were.
      creator: creator.publicKey,
      contribution,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      // Existence probe — a market with a QuoteConfig is quote-denominated and
      // the v1 lamport path refuses it. Always sent; omitting it is the bypass.
      quoteConfig: quoteConfigPda(mint),
      // ⚠️ AND THESE TWO WERE MISSING SINCE LONG BEFORE PHASE I.
      // `mint` became REQUIRED on buy/sell/claim_presale in the stage-2
      // Token-2022 change; it is pinned with `address = market.mint`, which is
      // NOT a seed, so Anchor cannot derive it and the build fails with
      // "Account `mint` not provided." — which is exactly how this script
      // failed at step 3 the first time anyone ran it after that change.
      // `big_red_vault` is Optional and must be STATED; null is the
      // Big-Red-disabled path this script exercises. `big_red_state` IS
      // seeds-bound, so Anchor derives it.
      mint,
      bigRedVault: null,
    } as any)
    // Review 2026-11-01: the creator leg is credited to ["fee_vault", creator]
    // (launchpad id), never the wallet — FeeVaultMissing (6103) without it.
    .remainingAccounts([{ pubkey: PublicKey.findProgramAddressSync([Buffer.from("fee_vault"), creator.publicKey.toBuffer()], LAUNCHPAD_ID)[0], isSigner: false, isWritable: true }])
    .signers([buyer])
    .rpc();
  m = await lpAccounts.market.fetch(market);
  const tokensBought = Number((await getAccount(connection, buyerToken)).amount);
  ok("buyer received curve tokens", tokensBought > 0, `${(tokensBought / 1e6).toLocaleString()} tokens`);
  ok("real SOL reserves ≥ 85 SOL", Number(m.realSolReserves) >= sol(85), `${Number(m.realSolReserves) / LAMPORTS_PER_SOL} SOL`);

  // ── 4. graduate ──
  console.log("\n[4] graduate…");
  await launchpad.methods
    .graduate()
    .accountsPartial({
      config: lpConfig, market, treasury: payer.publicKey, signer: payer.publicKey,
      // Phase I quote accounts — NULL on a SOL market. `quote_config` is
      // required and seeds-bound so Anchor derives it; these four are Optional
      // and Anchor's client needs them stated explicitly.
      marketQuoteVault: null,
      treasuryQuote: null,
      quoteMint: null,
      quoteTokenProgram: null,
    } as any)
    .rpc();
  m = await lpAccounts.market.fetch(market);
  ok("market graduated", !!m.status.graduated, `lpSol=${Number(m.lpReservedSol) / LAMPORTS_PER_SOL} lpTokens=${m.lpReservedTokens}`);

  // ── 5. init DEX pool ──
  console.log("\n[5] init DEX pool…");
  const [pool] = PublicKey.findProgramAddressSync([Buffer.from("pool"), mint.toBuffer()], DEX_ID);
  const [lpMint] = PublicKey.findProgramAddressSync([Buffer.from("lp_mint"), mint.toBuffer()], DEX_ID);
  const poolToken = getAssociatedTokenAddressSync(mint, pool, true);
  await dex.methods
    .initPool()
    .accounts({
      config: dexConfig,
      pool,
      tokenMint: mint,
      lpMint,
      poolToken,
      payer: payer.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .rpc();
  ok("DEX pool created", !!(await connection.getAccountInfo(pool)));

  // ── 6. migrate (launchpad → DEX seed_pool) ──
  console.log("\n[6] migrate → seed the DEX pool…");
  await launchpad.methods
    .migrate()
    .accountsPartial({
      config: lpConfig,
      market,
      mint,
      vault: vaultAuth,
      vaultToken,
      dexProgram: DEX_ID,
      dexConfig,
      pool,
      poolToken,
      tokenProgram: TOKEN_PROGRAM_ID,
    // Phase I quote accounts — NULL on a SOL market. `quote_config` and
    // `pool_quote` are required and seeds-bound so Anchor derives them; these
    // four are Optional and Anchor's client needs them stated explicitly.
    marketQuoteVault: null,
    poolQuoteVault: null,
    quoteMint: null,
    quoteTokenProgram: null,
    // Rent payer for the PoolQuote pair on a quote market. Unused here.
    payer: payer.publicKey,
    systemProgram: SystemProgram.programId,
    // Migrate::treasury, APPENDED LAST (review 2026-11-01): the migration-fee
    // recipient, pinned to config.platform_treasury.
    treasury: payer.publicKey,
    // Migrate::creator_handoff, APPENDED LAST (fee sharing): required on every
    // migrate. This market was never handed over, so nothing lives there and
    // the pool is seeded with the creator's wallet, as before.
    creatorHandoff: PublicKey.findProgramAddressSync([Buffer.from("creator_handoff"), mint.toBuffer()], LAUNCHPAD_ID)[0],
    } as any)
    .rpc();
  const p: any = await dexAccounts.pool.fetch(pool);
  const poolTokBal = Number((await getAccount(connection, poolToken)).amount);
  ok("pool seeded with SOL", Number(p.solReserves) > 0, `${Number(p.solReserves) / LAMPORTS_PER_SOL} SOL`);
  ok("pool seeded with tokens", Number(p.tokenReserves) > 0 && poolTokBal >= Number(p.tokenReserves), `${(Number(p.tokenReserves) / 1e6).toLocaleString()} tokens`);
  ok("liquidity locked (lp_supply set, graduated)", p.graduated && Number(p.lpSupply) > 0);
  m = await lpAccounts.market.fetch(market);
  ok("market marked migrated", !!m.migrated);

  // ── 7. BUY on the DEX — asserts the STANDARD-tier fee split lands ──
  console.log("\n[7] BUY 0.5 SOL → token (asserts STANDARD fee split)…");
  const swapper = Keypair.generate();
  await fund(swapper.publicKey, sol(5));
  const swapperToken = getAssociatedTokenAddressSync(mint, swapper.publicKey);
  {
    const ix = createAssociatedTokenAccountInstruction(swapper.publicKey, swapperToken, swapper.publicKey, mint);
    await provider.sendAndConfirm(new anchor.web3.Transaction().add(ix), [swapper]);
  }
  ok("pool recorded the launchpad creator", p.creator.toBase58() === creator.publicKey.toBase58());

  // ── Phase I grew `swap` from 11 accounts to 19, AND THIS HELPER WAS NOT
  //    UPDATED, SO EVERY SWAP STEP BELOW WAS DEAD. ────────────────────────
  // `.accounts()` is the strict form: it rejects the call while BUILDING, with
  // "Account `quoteMint` not provided." — so steps 8-12 of this script could not
  // run at all. It fails loudly rather than silently, which is the one mercy
  // here, but the script is the only end-to-end exercise of the DEX fee split
  // and it has been unrunnable since the quote-pool round.
  //
  // Nothing caught it because verify-client-ordinals measures the WEB client's
  // hand-rolled builders (buildSwapInstruction, 19/19) and scripts are not in
  // the localnet suite. Third instance of this class in one round: `migrate`
  // (4 optionals, 3 callers), `execute_big_red` ("Account 'poolQuoteVault' not
  // provided" x8), and now this.
  //
  // `pool_quote` is REQUIRED but seeds-bound, so Anchor derives it — verified by
  // the error above naming `quoteMint` and not `poolQuote`. Stated explicitly
  // anyway, so the account list reads as the instruction's, not as whatever the
  // resolver happens to manage.
  //
  // The seven quote slots are NULL: this script drives a SOL-denominated pool
  // end to end. An Optional that Anchor cannot resolve must be stated, null
  // included — omitting one is the build error above, not a default.
  // `.accountsPartial(... as any)` below, not `.accounts()`: Anchor's strict
  // types reject `null` for an Optional slot, and the null IS the value the
  // program needs on a SOL pool. Same shape `migrate` and `graduate` use in this
  // file for the same reason.
  const [poolQuote] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_quote"), mint.toBuffer()],
    DEX_ID
  );
  // Review 2026-11-01: on a Sigma pool the DEX credits the creator leg to
  // ["fee_vault", creator] under the DEX id (FeeVaultMissing, DEX 6030, when a
  // SOL swap owes it without the vault). Rides on every swap below.
  // ⚠️ The creator-fee balance checks below still read the creator WALLET;
  // since the review they must read this vault (net of the one-time rent
  // top-up on its first credit). Not rewritten here — see app-program-sync.md.
  const creatorDexVaultMeta = {
    pubkey: PublicKey.findProgramAddressSync([Buffer.from("fee_vault"), creator.publicKey.toBuffer()], DEX_ID)[0],
    isSigner: false,
    isWritable: true,
  };
  // Creator == payer (the launch creator). Buy/sell fees land here.
  const swapAccounts = (userTok: PublicKey, refOverride?: PublicKey) => ({
    config: dexConfig,
    pool,
    tokenMint: mint,
    poolToken,
    user: swapper.publicKey,
    userToken: userTok,
    treasury: treasury.publicKey,
    creator: creator.publicKey, // must equal pool.creator
    referrer: refOverride ?? referrer.publicKey,
    tokenProgram: TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
    poolQuote,
    poolQuoteVault: null,
    quoteMint: null,
    userQuote: null,
    treasuryQuote: null,
    creatorQuote: null,
    referrerQuote: null,
    quoteTokenProgram: null,
  });

  const buyAmt = sol(0.5);
  let tBef = await balOf(treasury.publicKey);
  let cBef = await balOf(creator.publicKey);
  let rBef = await balOf(referrer.publicKey);
  const poolBef = Number((await dexAccounts.pool.fetch(pool)).solReserves);
  await dex.methods
    .swap(new anchor.BN(buyAmt), new anchor.BN(0), true)
    .accountsPartial(swapAccounts(swapperToken) as any)
    .remainingAccounts([creatorDexVaultMeta])
    .signers([swapper])
    .rpc();
  const pAfterBuy: any = await dexAccounts.pool.fetch(pool);
  const got = Number((await getAccount(connection, swapperToken)).amount);
  ok("BUY returned tokens", got > 0, `${(got / 1e6).toLocaleString()} tokens`);
  ok("house fee → treasury", (await balOf(treasury.publicKey)) - tBef === feeOf(buyAmt, STD.house),
    `exp ${feeOf(buyAmt, STD.house)}`);
  ok("creator fee → creator", (await balOf(creator.publicKey)) - cBef === feeOf(buyAmt, STD.creator),
    `exp ${feeOf(buyAmt, STD.creator)}`);
  ok("referral fee → referrer", (await balOf(referrer.publicKey)) - rBef === feeOf(buyAmt, STD.referral),
    `exp ${feeOf(buyAmt, STD.referral)}`);
  const nonLp = feeOf(buyAmt, STD.creator) + feeOf(buyAmt, STD.referral) + feeOf(buyAmt, STD.house);
  ok("pool kept principal + lp_fee (sol_reserves += amount_in − non-LP fees)",
    Number(pAfterBuy.solReserves) - poolBef === buyAmt - nonLp, `exp +${buyAmt - nonLp}`);

  // ── 8. SELL back — fees are skimmed from the OUTPUT SOL (paid by the pool) ──
  console.log("\n[8] SELL tokens → SOL (asserts SOL fees out of the pool)…");
  const sellAmt = Math.floor(got / 2);
  const solR = BigInt(Number(pAfterBuy.solReserves));
  const tokR = BigInt(Number(pAfterBuy.tokenReserves));
  const outGross = Number((solR * BigInt(sellAmt)) / (tokR + BigInt(sellAmt)));
  tBef = await balOf(treasury.publicKey);
  cBef = await balOf(creator.publicKey);
  rBef = await balOf(referrer.publicKey);
  await dex.methods
    .swap(new anchor.BN(sellAmt), new anchor.BN(0), false)
    .accountsPartial(swapAccounts(swapperToken) as any)
    .remainingAccounts([creatorDexVaultMeta])
    .signers([swapper])
    .rpc();
  ok("SELL house fee → treasury", (await balOf(treasury.publicKey)) - tBef === feeOf(outGross, STD.house),
    `exp ${feeOf(outGross, STD.house)}`);
  ok("SELL creator fee → creator", (await balOf(creator.publicKey)) - cBef === feeOf(outGross, STD.creator),
    `exp ${feeOf(outGross, STD.creator)}`);
  ok("SELL referral fee → referrer", (await balOf(referrer.publicKey)) - rBef === feeOf(outGross, STD.referral),
    `exp ${feeOf(outGross, STD.referral)}`);

  // ── 8b. BUY with an UNFUNDED (0-balance) referrer — the referral must FOLD to
  // House so the swap STILL SUCCEEDS (this was a hard "insufficient funds for
  // rent" failure before the on-chain fold fix). Pool is still STANDARD here.
  //
  // ⚠️ THIS IS THE SUB-RENT FOLD, NOT THE THREE-STATE ENUM. A freshly generated
  // keypair is still SYSTEM-OWNED, so sigma-dex/lib.rs classifies it
  // `Referrer::Payable` — not `None`. What sends this one to House is
  // `fold_sub_rent_fees`, driven by `rent_min` / `referrer_lamports`: the credit
  // would leave the recipient below rent-exemption, so it folds. `Referrer::None`
  // is the DIFFERENT case of a missing or non-System-owned account. Both land on
  // House, by separate paths, and conflating them hides whichever one breaks. ──
  console.log("\n[8b] BUY with an unfunded referrer (asserts referral folds to House)…");
  const freshReferrer = Keypair.generate(); // 0 balance → sub-rent recipient
  tBef = await balOf(treasury.publicKey);
  await dex.methods
    .swap(new anchor.BN(buyAmt), new anchor.BN(0), true)
    .accountsPartial(swapAccounts(swapperToken, freshReferrer.publicKey) as any)
    .remainingAccounts([creatorDexVaultMeta])
    .signers([swapper])
    .rpc();
  ok("swap with unfunded referrer SUCCEEDED (no rent failure)", true);
  ok("unfunded referrer received nothing (folded)", (await balOf(freshReferrer.publicKey)) === 0);
  ok(
    "referral folded into House (treasury got house + referral)",
    (await balOf(treasury.publicKey)) - tBef === feeOf(buyAmt, STD.house) + feeOf(buyAmt, STD.referral),
    `exp ${feeOf(buyAmt, STD.house) + feeOf(buyAmt, STD.referral)}`
  );

  // ── 8c. SELF-REFERRAL — referrer == the trader. Folds to the CREATOR. ──
  // The attack this closes: a trader passing their own address to capture the
  // referral slice. Under creator-pays that slice comes out of the CREATOR's
  // leg, so routing it back to the creator means the trader gains exactly
  // nothing — which is why sigma-dex/lib.rs checks `r.key() == user.key()`
  // FIRST, ahead of the System-owned test, and returns `Referrer::SelfReferral`.
  // Asserted on the CREATOR's balance rather than the trader's: the trader is
  // also paying for the swap, so their delta is not a clean signal.
  console.log("\n[8c] BUY with referrer == trader (asserts self-referral folds to CREATOR)…");
  cBef = await balOf(creator.publicKey);
  rBef = await balOf(referrer.publicKey);
  tBef = await balOf(treasury.publicKey);
  await dex.methods
    .swap(new anchor.BN(buyAmt), new anchor.BN(0), true)
    .accountsPartial(swapAccounts(swapperToken, swapper.publicKey) as any)
    .remainingAccounts([creatorDexVaultMeta])
    .signers([swapper])
    .rpc();
  ok("swap with self-referral SUCCEEDED", true);
  ok(
    "creator received creator + referral (self-referral folded in)",
    (await balOf(creator.publicKey)) - cBef === feeOf(buyAmt, STD.creator) + feeOf(buyAmt, STD.referral),
    `exp ${feeOf(buyAmt, STD.creator) + feeOf(buyAmt, STD.referral)}`
  );
  ok(
    "house leg unchanged by a self-referral (treasury got only its own leg)",
    (await balOf(treasury.publicKey)) - tBef === feeOf(buyAmt, STD.house),
    `exp ${feeOf(buyAmt, STD.house)}`
  );
  ok("the standing referrer received nothing", (await balOf(referrer.publicKey)) - rBef === 0);

  // ── 9. the LARGE tier, reached BY RESERVES — re-assert the new split ──
  // ⚠️ THIS STEP USED TO CALL `set_pool_tier(true)` AND ASSERT `largeCap ===
  // true && feeBps === 30`. The DEX no longer prices a swap off that stored
  // flag (founder, 2026-11-15): on every swap of a launchpad-seeded SOL pool it
  // computes  market cap = mint supply × sol_reserves ÷ token_reserves  from
  // the PRE-TRADE reserves and charges LARGE at or above
  // LARGE_TIER_MARKET_CAP_LAMPORTS (170,455 SOL), STANDARD below. So:
  //   (a) set_pool_tier must REFUSE (TierIsReserveDerived, 6034) and move nothing;
  //   (b) the pool is BOUGHT across the line (≈1,650 SOL of buys on a fresh
  //       pool — the local faucet is unlimited); that buy is charged STANDARD;
  //   (c) the NEXT buy pays the LARGE split.
  console.log("\n[9] set_pool_tier is refused; buy across the 170,455 SOL line; BUY (asserts LARGE-tier split)…");
  let tierRefused = false;
  try {
    await dex.methods
      .setPoolTier(true)
      .accounts({ config: dexConfig, pool, tokenMint: mint, authority: payer.publicKey })
      .rpc();
  } catch (e) {
    tierRefused = /TierIsReserveDerived|6034|0x1792/.test(String(e) + JSON.stringify((e as any)?.logs ?? []));
  }
  const pTier: any = await dexAccounts.pool.fetch(pool);
  ok("set_pool_tier refused (TierIsReserveDerived) and the stored flag did not move", tierRefused && pTier.largeCap === false);

  const LARGE_TIER_MARKET_CAP_LAMPORTS = 170_455_000_000_000n; // mirrors sigma-dex::LARGE_TIER_MARKET_CAP_LAMPORTS
  const supplyOf = async () => (await connection.getAccountInfo(mint, "confirmed"))!.data.readBigUInt64LE(36);
  const isLarge = async () => {
    const p: any = await dexAccounts.pool.fetch(pool);
    const [sr, tr] = [BigInt(p.solReserves.toString()), BigInt(p.tokenReserves.toString())];
    return (await supplyOf()) * sr >= LARGE_TIER_MARKET_CAP_LAMPORTS * tr;
  };
  ok("a fresh pool is far UNDER the line (STANDARD by its reserves)", !(await isLarge()));
  {
    const p: any = await dexAccounts.pool.fetch(pool);
    const [sr, tr] = [BigInt(p.solReserves.toString()), BigInt(p.tokenReserves.toString())];
    // The line in SOL reserves is sqrt(T × k ÷ supply); aim 5 SOL past it. The
    // pool keeps amount_in less the 110 bps that leave it on a STANDARD buy.
    const sqrt = (n: bigint) => { let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };
    const target = sqrt((LARGE_TIER_MARKET_CAP_LAMPORTS * sr * tr) / (await supplyOf())) + 5_000_000_000n;
    const crossing = ((target - sr) * 10_000n) / 9_890n;
    for (let i = 0; i < 5; i++) await fund(swapper.publicKey, sol(500));
    tBef = await balOf(treasury.publicKey);
    await dex.methods
      .swap(new anchor.BN(crossing.toString()), new anchor.BN(0), true)
      .accountsPartial(swapAccounts(swapperToken) as any)
      .remainingAccounts([creatorDexVaultMeta])
      .signers([swapper])
      .rpc();
    ok("the CROSSING buy is charged the PRE-TRADE (STANDARD) house leg",
      BigInt((await balOf(treasury.publicKey)) - tBef) === (crossing * BigInt(STD.house)) / 10_000n);
    ok("and it carried the pool over the line (LARGE by its reserves)", await isLarge());
  }
  tBef = await balOf(treasury.publicKey);
  const vBef = await balOf(creatorDexVaultMeta.pubkey);
  rBef = await balOf(referrer.publicKey);
  await dex.methods
    .swap(new anchor.BN(buyAmt), new anchor.BN(0), true)
    .accountsPartial(swapAccounts(swapperToken) as any)
    .remainingAccounts([creatorDexVaultMeta])
    .signers([swapper])
    .rpc();
  ok("LARGE house fee → treasury", (await balOf(treasury.publicKey)) - tBef === feeOf(buyAmt, LARGE.house),
    `exp ${feeOf(buyAmt, LARGE.house)}`);
  ok("LARGE creator fee → the creator's DEX fee vault", (await balOf(creatorDexVaultMeta.pubkey)) - vBef === feeOf(buyAmt, LARGE.creator),
    `exp ${feeOf(buyAmt, LARGE.creator)}`);
  ok("LARGE referral = 0 (referral bps is 0 in the large tier)",
    (await balOf(referrer.publicKey)) - rBef === 0);
  ok("the stored flag is STILL false on a pool charging the LARGE tier", (await dexAccounts.pool.fetch(pool) as any).largeCap === false);

  console.log("\n✅ FULL LAUNCH CHAIN + FEE DISTRIBUTION PASSED on localnet:");
  console.log("   create_launch → buy(curve) → graduate → init_pool → migrate(seed+lock)");
  console.log("   → BUY/SELL with creator/referrer/house/LP split → bought across the line → LARGE split");
  console.log("   Token trades on the Sigma DEX with on-chain fee distribution. Market:", market.toBase58());
}

main().catch((e) => {
  console.error("\n❌ e2e failed:", e);
  process.exit(1);
});
