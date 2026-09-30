/**
 * Bagwork — the Solana half of BAGWORK_CONTRACT_SPEC.md, on a local validator.
 *
 * Mirrors test/evm/BagworkSpec.t.sol BY NAME, against the programs that ship:
 * a Token-2022 mint carrying sigma-bagwork's transfer hook and transfer-fee
 * config, created through sigma-launchpad's `create_launch_bagwork`, traded on
 * the curve and — after `migrate` — on sigma-dex.
 *
 * ── WHAT THE VALIDATOR CANNOT DO, AND WHERE THOSE SPECS LIVE ──
 * solana-test-validator cannot move its clock, and no clock-controllable
 * runtime is installed. So the specs that span a 24 h window (I11, I24,
 * I32–I34, and the cross-window halves of I2, I14, I15) are PENDING here, with
 * the reason in their title, and are pinned instead in the hook program's own
 * unit tests — programs/sigma-bagwork/src/lib.rs `mod tests` — against the
 * very functions the hook runs, with `now` supplied. Everything that needs no
 * clock runs end to end below.
 *
 * ── TWO ARITHMETIC DIFFERENCES FROM THE EVM BINDING, STATED ──
 *   • Token-2022 rounds a transfer fee UP (ceiling division); SigmaBagworkToken
 *     rounds down. The tax on `x` is ceil(x · bps / 10,000) here.
 *   • A wallet's reflections are settled by sigma-bagwork and PAID by the
 *     launchpad's `claim_reflections`, grossed up so the wallet nets the amount
 *     after the fee the extension withholds on the payout (A10 (d)).
 *
 * ── THE GRADUATION CROSSING (I38) ──
 * The EVM binding crosses the 85-quote threshold AS THE VENUE, a movement the
 * token taxes nothing on. A Solana program's PDA cannot sign a client buy, so
 * the crossing buy here is a taxed buy by GRADUATOR and is part of the FIXTURE:
 * I38 reads its baseline after it and pins what the spec pins — that graduate
 * + init_pool + migrate, the venue's own tokens moving between its own
 * accounts, grow the accumulator by nothing and are made whole for the pool.
 *
 * Run: bash scripts/test-localnet.sh tests/bagwork.ts
 */
import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMintInstruction,
  createInitializeTransferFeeConfigInstruction,
  createInitializeTransferHookInstruction,
  createMint,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMintLen,
  harvestWithheldTokensToMint,
  mintTo,
} from "@solana/spl-token";
import { assert } from "chai";

// ⚠️ ONE COMMITMENT FOR EVERY READ, WRITE AND PREFLIGHT. AnchorProvider.env()
// confirms writes at "processed" while a later preflight or account read at
// "confirmed" may not see them yet — measured here as a pool that "did not
// exist" one instruction after init_pool created it, and a harvest that read
// as zero one instruction after it landed. Both vanish at one commitment.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const connection = provider.connection;
const ws = anchor.workspace as any;
const launchpad = (ws.SigmaLaunchpad ?? ws.sigmaLaunchpad) as Program<any>;
const dex = (ws.SigmaDex ?? ws.sigmaDex) as Program<any>;
const bagwork = (ws.SigmaBagwork ?? ws.sigmaBagwork) as Program<any>;
type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;
const bwAccount = bagwork.account as unknown as Fetchable;

// ── The spec's numbers (BagworkSpec.t.sol) ──────────────────────────────────
const BPS = 10_000n;
const MAX_TAX_BPS = 300;
const HARD_WALL_BPS = 2_000n;
const SOFT_LINE_BPS = 500n;
const FLOOR_USD = 1_000_000_000n; // $1,000.00 in micro-dollars
const QUOTE_IN = BigInt(LAMPORTS_PER_SOL); // 1 SOL — "units are the venue's quote"
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const DECIMALS = 6; // mirrors TOKEN_DECIMALS
const ACC_PRECISION = 1n << 64n; // mirrors sigma-bagwork::ACC_PRECISION

// ── Fixtures. Test-only numbers, not product numbers. ───────────────────────
// The venue's dollar-stable pool is seeded at 100 SOL : 300,000 MUSD — $3,000
// per SOL — so QUOTE_IN lands a wallet well over the $1,000 floor. The WHALE
// buys 40 SOL of the 30-SOL curve before the first dollar-sized bag exists: one
// 20% sale of that bag moves the curve's spot more than 30% (I31), which a
// validator without a clock has to manage in a single window.
const STABLE_SOL_SEED = 100n * BigInt(LAMPORTS_PER_SOL);
const STABLE_USD_SEED = 300_000n * 1_000_000n;
const WHALE_BUY = 40n * BigInt(LAMPORTS_PER_SOL);

// ── Actors ──────────────────────────────────────────────────────────────────
const keeper = Keypair.generate();
const treasury = Keypair.generate().publicKey;
const dexTreasury = Keypair.generate().publicKey;
const CREATOR = Keypair.generate();
const ALICE = Keypair.generate();
const BOB = Keypair.generate();
const CAROL = Keypair.generate();
const WHALE = Keypair.generate();
const GRADUATOR = Keypair.generate();
const ACTORS = [CREATOR, ALICE, BOB, CAROL, WHALE, GRADUATOR];

// ── PDAs ────────────────────────────────────────────────────────────────────
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, programId)[0];
const lpConfig = () => pda([seed("config")], launchpad.programId);
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], launchpad.programId);
const vaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], launchpad.programId);
const vaultAuthPda = (mint: PublicKey) =>
  pda([seed("vault"), mint.toBuffer(), seed("auth")], launchpad.programId);
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], launchpad.programId);
const contributionPda = (market: PublicKey, user: PublicKey) =>
  pda([seed("contribution"), market.toBuffer(), user.toBuffer()], launchpad.programId);
const accumAuthPda = (mint: PublicKey) => pda([seed("bagwork_vault"), mint.toBuffer()], launchpad.programId);
const dexConfig = () => pda([seed("config")], dex.programId);
const poolPda = (mint: PublicKey) => pda([seed("pool"), mint.toBuffer()], dex.programId);
const lpMintPda = (mint: PublicKey) => pda([seed("lp_mint"), mint.toBuffer()], dex.programId);
const bagworkConfigPda = (mint: PublicKey) => pda([seed("bagwork"), mint.toBuffer()], bagwork.programId);
const holderPda = (mint: PublicKey, owner: PublicKey) =>
  pda([seed("holder"), mint.toBuffer(), owner.toBuffer()], bagwork.programId);
const extraMetasPda = (mint: PublicKey) =>
  pda([seed("extra-account-metas"), mint.toBuffer()], bagwork.programId);

// ── Token helpers (the launch mint is Token-2022) ───────────────────────────
const ata = (mint: PublicKey, owner: PublicKey) =>
  getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);
async function bal(mint: PublicKey, owner: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, ata(mint, owner), "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
async function exists(addr: PublicKey) {
  return (await connection.getAccountInfo(addr, "confirmed")) !== null;
}
async function airdrop(pubkey: PublicKey, amountSol: number) {
  const sig = await connection.requestAirdrop(pubkey, amountSol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
const cuLimit = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 });
/** Compute units consumed per labelled transaction — the compute report's source. */
const cu: Record<string, number[]> = {};
async function send(ixs: TransactionInstruction[], signers: Keypair[], label = "other") {
  const tx = new Transaction().add(cuLimit(), ...ixs);
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  const meta = (await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))?.meta;
  if (meta?.computeUnitsConsumed !== undefined) (cu[label] ??= []).push(Number(meta.computeUnitsConsumed));
  return sig;
}
after(() => {
  console.log("\n      compute units consumed per transaction (whole transaction, hook included):");
  for (const [label, xs] of Object.entries(cu).sort()) {
    const sorted = [...xs].sort((a, b) => a - b);
    console.log(`      ${label.padEnd(22)} n=${String(xs.length).padStart(3)}  min=${sorted[0]}  median=${sorted[Math.floor(sorted.length / 2)]}  max=${sorted[sorted.length - 1]}`);
  }
});
/** ceil(x · bps / 10,000): Token-2022's transfer-fee rounding. */
const ceilPct = (x: bigint, bps: bigint) => (x * bps + BPS - 1n) / BPS;
const pct = (x: bigint, bps: bigint) => (x * bps) / BPS;
const big = (v: BN | number | bigint) => BigInt(v.toString());

// ── The live market ─────────────────────────────────────────────────────────
let mint: PublicKey;
let stableMint: PublicKey;
let stablePool: PublicKey;
let graduated = false;
let whaleSeeded = false;
let taxBpsLive = 0;

/* ── The binding ─────────────────────────────────────────────────────────── */

/** Deploy a fresh Bagwork market with CREATOR at `taxBps`. Rejects above 300. */
async function deploy(taxBps: number) {
  const mintKp = Keypair.generate();
  const m = mintKp.publicKey;
  const market = marketPda(m);
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen);
  const create = (launchpad.methods as any)
    .createLaunchBagwork({ fairLaunch: {} }, Array(32).fill(0), taxBps, DECIMALS)
    .accountsPartial({
      config: lpConfig(),
      market,
      mint: m,
      vaultToken: vaultTokenPda(m),
      vault: vaultAuthPda(m),
      creator: CREATOR.publicKey,
      bigRedState: pda([seed("bigred_state"), m.toBuffer()], launchpad.programId),
      bagworkConfig: bagworkConfigPda(m),
      extraAccountMetaList: extraMetasPda(m),
      accumulatorAuthority: accumAuthPda(m),
      accumulatorVault: ata(m, accumAuthPda(m)),
      quoteUsdPool: stablePool,
      bagworkProgram: bagwork.programId,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction();
  await send(
    [
      SystemProgram.createAccount({
        fromPubkey: CREATOR.publicKey,
        newAccountPubkey: m,
        space: mintLen,
        lamports,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      // A10: rate = the tax, maximum fee unbounded, config authority burned,
      // withdraw authority = the Bagwork config PDA.
      createInitializeTransferFeeConfigInstruction(
        m, null, bagworkConfigPda(m), taxBps, BigInt("18446744073709551615"), TOKEN_2022_PROGRAM_ID
      ),
      // Sigma's own hook, authority burned (the zero key encodes None).
      createInitializeTransferHookInstruction(m, PublicKey.default, bagwork.programId, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(m, DECIMALS, market, null, TOKEN_2022_PROGRAM_ID),
      await create,
    ],
    [CREATOR, mintKp],
    "create_launch_bagwork"
  );
  mint = m;
  graduated = false;
  whaleSeeded = false;
  taxBpsLive = taxBps;
}

async function tryDeploy(taxBps: number) {
  try {
    await deploy(taxBps);
    return true;
  } catch {
    return false;
  }
}

/** Create the wallet's token account and its holder row, once. */
async function enroll(wallet: Keypair) {
  const holder = holderPda(mint, wallet.publicKey);
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      wallet.publicKey, ata(mint, wallet.publicKey), wallet.publicKey, mint, TOKEN_2022_PROGRAM_ID
    ),
  ];
  if (!(await exists(holder))) {
    ixs.push(
      await (bagwork.methods as any)
        .enroll()
        .accountsPartial({
          payer: wallet.publicKey,
          owner: wallet.publicKey,
          mint,
          config: bagworkConfigPda(mint),
          holder,
          ownerToken: ata(mint, wallet.publicKey),
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    );
  }
  await send(ixs, [wallet], ixs.length > 1 ? "enroll" : "create_ata");
}

/** Append the hook's accounts for the transfer an instruction will make. */
async function withHook(ix: TransactionInstruction, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  await addExtraAccountMetasForExecute(connection, ix, bagwork.programId, source, mint, destination, owner, 0n, "confirmed");
  return ix;
}

/** `wallet` buys with `lamports` through the live venue: the curve, or the pool after graduation. */
async function buy(wallet: Keypair, lamports: bigint) {
  await enroll(wallet);
  const userToken = ata(mint, wallet.publicKey);
  let ix: TransactionInstruction;
  if (graduated) {
    const pool = poolPda(mint);
    ix = await (dex.methods as any)
      .swap(new BN(lamports.toString()), new BN(0), true)
      .accountsPartial({
        config: dexConfig(),
        pool: poolPda(mint),
        tokenMint: mint,
        poolToken: ata(mint, poolPda(mint)),
        user: wallet.publicKey,
        userToken,
        treasury: dexTreasury,
        creator: CREATOR.publicKey,
        referrer: null,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        poolQuoteVault: null,
        quoteMint: null,
        userQuote: null,
        treasuryQuote: null,
        creatorQuote: null,
        referrerQuote: null,
        quoteTokenProgram: null,
      })
      .instruction();
    await withHook(ix, ata(mint, pool), userToken, pool);
  } else {
    const market = marketPda(mint);
    ix = await (launchpad.methods as any)
      .buy(new BN(lamports.toString()), new BN(0), [])
      .accountsPartial({
        config: lpConfig(),
        market,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        user: wallet.publicKey,
        userToken,
        treasury,
        creator: CREATOR.publicKey,
        contribution: contributionPda(market, wallet.publicKey),
        bigRedVault: bigRedVaultPda(mint),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        mint,
      })
      .instruction();
    await withHook(ix, vaultTokenPda(mint), userToken, vaultAuthPda(mint));
  }
  await send([ix], [wallet], graduated ? "pool_buy" : "curve_buy");
}

/** `wallet` sells exactly `tokens` through the live venue. Throws when gate 1 refuses. */
async function sell(wallet: Keypair, tokens: bigint) {
  await enroll(wallet);
  const userToken = ata(mint, wallet.publicKey);
  let ix: TransactionInstruction;
  if (graduated) {
    const pool = poolPda(mint);
    ix = await (dex.methods as any)
      .swap(new BN(tokens.toString()), new BN(0), false)
      .accountsPartial({
        config: dexConfig(),
        pool: poolPda(mint),
        tokenMint: mint,
        poolToken: ata(mint, poolPda(mint)),
        user: wallet.publicKey,
        userToken,
        treasury: dexTreasury,
        creator: CREATOR.publicKey,
        referrer: null,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        poolQuoteVault: null,
        quoteMint: null,
        userQuote: null,
        treasuryQuote: null,
        creatorQuote: null,
        referrerQuote: null,
        quoteTokenProgram: null,
      })
      .instruction();
    await withHook(ix, userToken, ata(mint, pool), wallet.publicKey);
  } else {
    ix = await (launchpad.methods as any)
      .sell(new BN(tokens.toString()), new BN(0))
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(mint),
        vaultToken: vaultTokenPda(mint),
        user: wallet.publicKey,
        userToken,
        treasury,
        creator: CREATOR.publicKey,
        bigRedVault: bigRedVaultPda(mint),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        mint,
      })
      .instruction();
    await withHook(ix, userToken, vaultTokenPda(mint), wallet.publicKey);
  }
  await send([ix], [wallet], graduated ? "pool_sell" : "curve_sell");
}

async function trySell(wallet: Keypair, tokens: bigint) {
  try {
    await sell(wallet, tokens);
    return true;
  } catch {
    return false;
  }
}

/** A plain Token-2022 transfer — NOT through the venue. */
async function transfer(from: Keypair, to: Keypair, tokens: bigint) {
  await enroll(from);
  await enroll(to);
  const ix = await createTransferCheckedWithTransferHookInstruction(
    connection, ata(mint, from.publicKey), mint, ata(mint, to.publicKey), from.publicKey,
    tokens, DECIMALS, [], "confirmed", TOKEN_2022_PROGRAM_ID
  );
  await send([ix], [from], "transfer");
}

async function tryTransfer(from: Keypair, to: Keypair, tokens: bigint) {
  try {
    await transfer(from, to, tokens);
    return true;
  } catch {
    return false;
  }
}

async function taxBps(): Promise<number> {
  return (await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint))).taxBps;
}
async function accumulator(): Promise<bigint> {
  return big((await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint))).totalTaxCollected);
}
async function disqualified(wallet: Keypair): Promise<boolean> {
  const h = holderPda(mint, wallet.publicKey);
  if (!(await exists(h))) return false;
  return (await bwAccount.holderState.fetch(h)).disqualified;
}
/** pending + tracked × (index − paid) / 2^64: the hook's own arithmetic, mirrored. */
async function claimable(wallet: Keypair): Promise<bigint> {
  const h = holderPda(mint, wallet.publicKey);
  if (!(await exists(h))) return 0n;
  const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
  const row = await bwAccount.holderState.fetch(h);
  let owed = big(row.pending);
  if (!row.disqualified) {
    const delta = big(c.accPerShare) - big(row.accPaid);
    if (delta > 0n) owed += (big(row.trackedBalance) * delta) / ACC_PRECISION;
  }
  return owed;
}
/** The contract's OWN valuation of the wallet's bag, in micro-dollars. */
async function holdingsUsd(wallet: Keypair): Promise<bigint> {
  const balance = await bal(mint, wallet.publicKey);
  const v: BN = await (bagwork.methods as any)
    .quoteHoldingsUsd(new BN(balance.toString()))
    .accountsPartial({
      config: bagworkConfigPda(mint),
      market: marketPda(mint),
      pool: poolPda(mint),
      quoteUsdPool: stablePool,
    })
    .view();
  return big(v);
}
async function spotLamportsPerToken(): Promise<[bigint, bigint]> {
  if (graduated) {
    const p = await dexAccount.pool.fetch(poolPda(mint));
    return [big(p.solReserves), big(p.tokenReserves)];
  }
  const m = await lpAccount.market.fetch(marketPda(mint));
  return [big(m.virtualSol), big(m.virtualToken)];
}
/** The venue's own fee take: the two legs the curve holds, plus the DEX treasury after graduation. */
async function platformFeeCollected(): Promise<bigint> {
  const m = await lpAccount.market.fetch(marketPda(mint));
  let fee = big(m.lpFeeReserve) + big(m.protocolFeeReserve);
  if (graduated) fee += BigInt(await connection.getBalance(dexTreasury, "confirmed"));
  return fee;
}
async function creatorProceedsFromBagwork(): Promise<bigint> {
  return bal(mint, CREATOR.publicKey);
}

/** Size a buy so the wallet's holdings land close to `usdE6`, on the venue's own arithmetic. */
async function buyWorth(wallet: Keypair, usdE6: bigint) {
  if (!whaleSeeded) {
    whaleSeeded = true;
    await buy(WHALE, WHALE_BUY);
  }
  const have = await bal(mint, wallet.publicKey);
  const [q0, t0] = await spotLamportsPerToken();
  const sp = await dexAccount.pool.fetch(stablePool);
  const usdPerLamportNum = big(sp.tokenReserves); // 6-decimal stable: already micro-dollars
  const usdPerLamportDen = big(sp.solReserves);
  const tax = BigInt(taxBpsLive);
  const worthAfter = (q: bigint) => {
    const inAfterFee = q - (q * BigInt(TRADE_FEE_BPS)) / BPS;
    let out: bigint;
    let qq: bigint;
    let tt: bigint;
    if (graduated) {
      out = (t0 * inAfterFee) / (q0 + inAfterFee);
      qq = q0 + inAfterFee;
      tt = t0 - out;
    } else {
      const k = q0 * t0;
      qq = q0 + inAfterFee;
      tt = k / qq;
      out = t0 - tt;
    }
    const net = out - ceilPct(out, tax);
    const lamports = ((have + net) * qq) / tt;
    return (lamports * usdPerLamportNum) / usdPerLamportDen;
  };
  let lo = 0n;
  let hi = 50n * BigInt(LAMPORTS_PER_SOL);
  for (let i = 0; i < 64 && hi - lo > 1n; i++) {
    const mid = (lo + hi) / 2n;
    if (worthAfter(mid) < usdE6) lo = mid;
    else hi = mid;
  }
  await buy(wallet, hi);
}
async function fundAbove(wallet: Keypair, usdE6: bigint) {
  await buyWorth(wallet, usdE6);
  assert.isTrue((await holdingsUsd(wallet)) >= FLOOR_USD, "binding: expected holdings at or above the $1,000 floor");
}
async function fundBelow(wallet: Keypair, usdE6: bigint) {
  await buyWorth(wallet, usdE6);
  assert.isTrue((await holdingsUsd(wallet)) < FLOOR_USD, "binding: expected holdings below the $1,000 floor");
}

/** The whale sells its window's 20%: on this fixture one sale moves the spot more than `bps`. */
async function crashTokenPrice(bps: bigint) {
  assert.isTrue(whaleSeeded, "binding: no whale to sell; fund a bag with buyWorth first");
  const [q0, t0] = await spotLamportsPerToken();
  const start = (q0 * 10n ** 18n) / t0;
  await sell(WHALE, pct(await bal(mint, WHALE.publicKey), HARD_WALL_BPS));
  const [q1, t1] = await spotLamportsPerToken();
  const now = (q1 * 10n ** 18n) / t1;
  assert.isTrue(now <= (start * (BPS - bps)) / BPS, "binding: the whale's one window could not move the price far enough");
}

/** Harvest every withheld fee into the accumulator vault, then pay the wallet. Returns what it netted. */
async function claim(wallet: Keypair): Promise<bigint> {
  const pool = poolPda(mint);
  const candidates = [
    ...ACTORS.map((a) => ata(mint, a.publicKey)),
    vaultTokenPda(mint),
    ata(mint, pool),
    ata(mint, accumAuthPda(mint)),
  ];
  const sources: PublicKey[] = [];
  for (const c of candidates) if (await exists(c)) sources.push(c);
  await harvestWithheldTokensToMint(connection, (provider.wallet as any).payer, mint, sources, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
  await (bagwork.methods as any)
    .withdrawWithheldToVault()
    .accountsPartial({
      config: bagworkConfigPda(mint),
      mint,
      accumulatorVault: ata(mint, accumAuthPda(mint)),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    })
    .rpc();

  const before = await bal(mint, wallet.publicKey);
  const ix = await (launchpad.methods as any)
    .claimReflections()
    .accountsPartial({
      owner: wallet.publicKey,
      mint,
      bagworkConfig: bagworkConfigPda(mint),
      holder: holderPda(mint, wallet.publicKey),
      accumulatorAuthority: accumAuthPda(mint),
      accumulatorVault: ata(mint, accumAuthPda(mint)),
      ownerToken: ata(mint, wallet.publicKey),
      bagworkProgram: bagwork.programId,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    })
    .instruction();
  await withHook(ix, ata(mint, accumAuthPda(mint)), ata(mint, wallet.publicKey), accumAuthPda(mint));
  await send([ix], [wallet], "claim_reflections");
  return (await bal(mint, wallet.publicKey)) - before;
}

/** The venue's own graduation path: graduate → init_pool → migrate. See the header for the crossing. */
async function graduateVenue() {
  const market = marketPda(mint);
  await (launchpad.methods as any)
    .graduate()
    .accountsPartial({
      config: lpConfig(),
      market,
      treasury,
      signer: provider.wallet.publicKey,
      marketQuoteVault: null,
      treasuryQuote: null,
      quoteMint: null,
      quoteTokenProgram: null,
    })
    .rpc();
  const pool = poolPda(mint);
  const poolToken = ata(mint, pool);
  await (dex.methods as any)
    .initPool()
    .accountsPartial({
      config: dexConfig(),
      pool,
      tokenMint: mint,
      lpMint: lpMintPda(mint),
      poolToken,
      payer: provider.wallet.publicKey,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .rpc();
  const ix = await (launchpad.methods as any)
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
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      marketQuoteVault: null,
      poolQuoteVault: null,
      quoteMint: null,
      quoteTokenProgram: null,
      payer: provider.wallet.publicKey,
      systemProgram: SystemProgram.programId,
      bagworkProgram: bagwork.programId,
      bagworkConfig: bagworkConfigPda(mint),
    })
    .instruction();
  await withHook(ix, vaultTokenPda(mint), poolToken, vaultAuthPda(mint));
  await send([ix], [(provider.wallet as any).payer], "migrate");
  graduated = true;
}

/** Cross the 85-SOL threshold with GRADUATOR — a taxed buy, part of the fixture (see the header). */
async function crossThreshold() {
  const cfg = await lpAccount.config.fetch(lpConfig());
  const threshold = big(cfg.graduationSolThreshold);
  for (let i = 0; i < 20; i++) {
    const m = await lpAccount.market.fetch(marketPda(mint));
    if (big(m.realSolReserves) >= threshold) return;
    await buy(GRADUATOR, 10n * BigInt(LAMPORTS_PER_SOL));
  }
  throw new Error("binding: could not reach the graduation threshold");
}

/** A fresh market at `taxBps` with ALICE holding a window-sized balance. */
async function aliceFunded(taxBps: number): Promise<bigint> {
  await deploy(taxBps);
  await buy(ALICE, QUOTE_IN);
  const base = await bal(mint, ALICE.publicKey);
  assert.isTrue(base > BPS, "binding: ALICE's balance must be > 10_000 units");
  assert.isTrue((await holdingsUsd(ALICE)) >= FLOOR_USD, "binding: QUOTE_IN must land ALICE at or above the $1,000 floor");
  return base;
}

const venue = () => (graduated ? poolPda(mint) : vaultAuthPda(mint));
async function venueIsUntouched() {
  // A counterparty has no holder row and no eligibility; it never accrues.
  assert.isFalse(await exists(holderPda(mint, venue())), "the venue's reserve is not a holder: it has no row");
}

/* ── one-time program config ─────────────────────────────────────────────── */
before(async () => {
  for (const a of [provider.wallet.publicKey, keeper.publicKey, ...ACTORS.map((a) => a.publicKey)]) {
    await airdrop(a, 500);
  }
  await (launchpad.methods as any)
    .initializeConfig(keeper.publicKey, treasury, TRADE_FEE_BPS, 0)
    .accountsPartial({ config: lpConfig(), payer: provider.wallet.publicKey, systemProgram: SystemProgram.programId })
    .rpc();
  // The provider wallet is the DEX authority: it seeds the venue's stable pool.
  await (dex.methods as any)
    .initializeConfig(provider.wallet.publicKey, dexTreasury, 130)
    .accountsPartial({ config: dexConfig(), payer: provider.wallet.publicKey, systemProgram: SystemProgram.programId })
    .rpc();

  // The venue's own dollar-stable pool: a legacy SPL mint at 6 decimals, a
  // DEX pool for it, seeded by the authority at the fixture rate.
  const payer = (provider.wallet as any).payer as Keypair;
  stableMint = await createMint(connection, payer, payer.publicKey, null, DECIMALS);
  const authorityToken = await createAssociatedTokenAccountIdempotent(connection, payer, stableMint, payer.publicKey);
  await mintTo(connection, payer, stableMint, authorityToken, payer, STABLE_USD_SEED);
  stablePool = poolPda(stableMint);
  const stablePoolToken = getAssociatedTokenAddressSync(stableMint, stablePool, true);
  await (dex.methods as any)
    .initPool()
    .accountsPartial({
      config: dexConfig(),
      pool: stablePool,
      tokenMint: stableMint,
      lpMint: lpMintPda(stableMint),
      poolToken: stablePoolToken,
      payer: payer.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .rpc();
  await (dex.methods as any)
    .seedVenuePool(new BN(STABLE_SOL_SEED.toString()), new BN(STABLE_USD_SEED.toString()))
    .accountsPartial({
      config: dexConfig(),
      authority: payer.publicKey,
      pool: stablePool,
      tokenMint: stableMint,
      poolToken: stablePoolToken,
      authorityToken,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
});

/* ═══════════════════════════════════════════════════════════════════════════
   THE THIRTY-EIGHT, BY NAME
   ═══════════════════════════════════════════════════════════════════════════ */
describe("Bagwork on Solana — BAGWORK_CONTRACT_SPEC.md, mirrored by name", () => {
  /* §2 The tax */

  it("test_taxBps_isBoundedAt300", async () => {
    assert.isTrue(await tryDeploy(MAX_TAX_BPS), "300 bps is the ceiling and must deploy");
    assert.equal(await taxBps(), MAX_TAX_BPS);
    assert.isFalse(await tryDeploy(MAX_TAX_BPS + 1), "301 bps must be refused at creation");
    assert.isTrue(await tryDeploy(0), "0 bps (reflections off) must deploy");
    assert.equal(await taxBps(), 0);
  });

  it("test_taxBps_isImmutableAcrossActivity (same window; the rollover half is pinned in the Rust unit tests)", async () => {
    const base = await aliceFunded(250);
    assert.equal(await taxBps(), 250);
    await sell(ALICE, pct(base, 100n));
    await buy(BOB, QUOTE_IN);
    await sell(ALICE, pct(base, 100n));
    assert.equal(await taxBps(), 250, "taxBps moved after trading");
  });

  it("test_taxZero_isReflectionsOff_theThrottleStaysOn", async () => {
    const base = await aliceFunded(0);
    assert.equal(await accumulator(), 0n, "a buy at 0 bps must route nothing to the accumulator");
    assert.isFalse(await trySell(ALICE, pct(base, 2_500n)), "at 0 bps the wall is still up: 25% by sale must revert");
    assert.isFalse(await tryTransfer(ALICE, BOB, pct(base, 2_500n)), "and 25% by transfer must revert");
    assert.equal(await bal(mint, ALICE.publicKey), base, "a reverted outflow must move nothing");
    assert.isTrue(await trySell(ALICE, pct(base, 1_000n)), "10% is under the wall: allowed");
    assert.isTrue(await disqualified(ALICE), "and over the line: the line still strikes at 0 bps");
    await buy(BOB, QUOTE_IN);
    assert.equal(await accumulator(), 0n, "zero tax is the reflection pool off: nothing ever accrues");
    assert.equal(await claimable(BOB), 0n, "and nobody is owed anything");
  });

  it("test_tax_isLinearInRate", async () => {
    await deploy(100);
    await buy(ALICE, QUOTE_IN);
    const at100 = await accumulator();
    assert.isTrue(at100 > 0n, "a taxed buy must route something to the accumulator");
    await deploy(300);
    await buy(ALICE, QUOTE_IN);
    const at300 = await accumulator();
    // Ceiling division: 3·ceil(x) and ceil(3x) differ by at most 2.
    const d = at300 > 3n * at100 ? at300 - 3n * at100 : 3n * at100 - at300;
    assert.isTrue(d <= 2n, `the tax is not linear in taxBps: ${at300} vs 3×${at100}`);
  });

  it("test_creator_receivesNoneOfTheTax", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    await buy(BOB, QUOTE_IN);
    await sell(ALICE, pct(base, 100n));
    assert.isTrue((await accumulator()) > 0n, "precondition: tax flowed");
    assert.equal(await creatorProceedsFromBagwork(), 0n, "the creator was paid from the tax");
    assert.equal(await claimable(CREATOR), 0n, "a creator holding nothing accrued reflections");
  });

  it("test_platformFee_isIndependentOfTheTax", async () => {
    await deploy(0);
    await buy(ALICE, QUOTE_IN);
    const feeAt0 = await platformFeeCollected();
    await deploy(100);
    await buy(ALICE, QUOTE_IN);
    const feeAt100 = await platformFeeCollected();
    await deploy(MAX_TAX_BPS);
    await buy(ALICE, QUOTE_IN);
    const feeAt300 = await platformFeeCollected();
    assert.isTrue(feeAt0 > 0n, "precondition: the venue charges its fee");
    assert.equal(feeAt100, feeAt0, "the platform fee moved with the tax");
    assert.equal(feeAt300, feeAt0, "the platform fee moved with the tax");
  });

  /* §4.5 Buys */

  it("test_buys_areNeverThrottled", async () => {
    await deploy(MAX_TAX_BPS);
    for (let i = 0; i < 6; i++) await buy(ALICE, QUOTE_IN);
    assert.isFalse(await disqualified(ALICE), "buying disqualified a wallet");
  });

  /* §4.2 Gate 1, the hard wall */

  it("test_hardWall_exactly20pct_isAllowed", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    assert.isTrue(await trySell(ALICE, pct(base, HARD_WALL_BPS)), "exactly 20% must be allowed");
  });

  it("test_hardWall_above20pct_reverts", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    assert.isFalse(await trySell(ALICE, pct(base, HARD_WALL_BPS) + 1n), "20% + 1 unit must revert");
    assert.isTrue(await trySell(ALICE, pct(base, HARD_WALL_BPS)));
    assert.isFalse(await trySell(ALICE, 1n), "1 unit past the wall must revert");
  });

  it("test_hardWall_isCumulativeOnTheWindowBase", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    // base is a multiple of 10 here or two 10% slices would fall one unit short of the 20% — see the EVM binding.
    const slice = pct(base, 1_000n);
    assert.isTrue(await trySell(ALICE, slice), "10% must be allowed");
    assert.isTrue(await trySell(ALICE, slice), "another 10% (cumulative 20%) must be allowed");
    const wall = pct(base, HARD_WALL_BPS);
    assert.isFalse(await trySell(ALICE, wall - 2n * slice + 1n), "1 unit past a cumulative 20% must revert");
  });

  it("test_hardWall_resetsAfter24h — PENDING on a validator that cannot move its clock; pinned in sigma-bagwork's unit tests (hard_wall_resets_after_24h_not_before)");

  it("test_window_runs24hFromTheLastOutflow_bySale — PENDING (clock); pinned in sigma-bagwork's unit tests (window_runs_24h_from_the_last_outflow)");
  it("test_window_runs24hFromTheLastOutflow_aTransferHittingTheCapResetsItLikeASale — PENDING (clock); the hook measures a transfer exactly as a sale (I28 below) and the clock is pinned in the unit tests");
  it("test_window_anyOutflowReanchorsTheClock_notOnlyACapHit — PENDING (clock); pinned in sigma-bagwork's unit tests (any_outflow_reanchors_the_clock_not_only_a_cap_hit)");

  /* The venues: the rules follow the wallet, not the pool */

  it("test_venue_afterGraduation_theWallAndTheLineBindOnTheAmm", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    await crossThreshold();
    await graduateVenue();
    assert.equal(await bal(mint, ALICE.publicKey), base, "precondition: graduation moved no holder's tokens");
    assert.isFalse(await trySell(ALICE, pct(base, 2_500n)), "25% on the AMM must revert: the wall follows the wallet");
    assert.isFalse(await tryTransfer(ALICE, BOB, pct(base, 2_500n)), "and 25% out by transfer after graduation");
    assert.isTrue(await trySell(ALICE, pct(base, 1_500n)), "15% on the AMM must succeed (under the wall)");
    assert.isTrue(await disqualified(ALICE), "and disqualify (over the line): the line follows the wallet");
    assert.isTrue(await trySell(ALICE, pct(base, HARD_WALL_BPS) - pct(base, 1_500n)), "up to the cap is still allowed");
    assert.isFalse(await trySell(ALICE, 1n), "and the cap is the cap on the AMM");
  });

  it("test_venue_theWindowFollowsTheWallet_acrossGraduation", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    const x = pct(base, 1_000n);
    await sell(ALICE, x); // on the curve
    await crossThreshold();
    await graduateVenue();
    assert.isTrue(await trySell(ALICE, pct(base, HARD_WALL_BPS) - x), "10% on the curve then the rest of the 20% on the AMM: allowed");
    assert.isFalse(await trySell(ALICE, 1n), "1 unit more on the AMM must revert: one window, both venues");
    assert.isFalse(await tryTransfer(ALICE, BOB, 1n), "and by transfer");
  });

  it("test_venue_afterGraduation_theFloorAndTheTaxBindOnTheAmm", async () => {
    await deploy(MAX_TAX_BPS);
    await crossThreshold();
    await graduateVenue();
    await fundBelow(BOB, 600_000_000n);
    const bag = await bal(mint, BOB.publicKey);
    const acc0 = await accumulator();
    const fee0 = await platformFeeCollected();
    assert.isTrue(await trySell(BOB, bag), "below the floor, on the AMM, the whole bag clips out in one sale");
    assert.equal(await bal(mint, BOB.publicKey), 0n);
    assert.equal((await accumulator()) - acc0, ceilPct(bag, BigInt(MAX_TAX_BPS)), "taxed at the creator rate, in launch tokens, on the AMM");
    assert.isTrue(await disqualified(BOB), "and 100% is over the line, on the AMM");
    assert.isTrue((await platformFeeCollected()) > fee0, "the pool's own fee accrues beside it: two streams");
  });

  it("test_venue_reservesAreCounterparties_notHolders", async () => {
    await aliceFunded(MAX_TAX_BPS);
    await buy(BOB, QUOTE_IN);
    assert.isTrue((await claimable(ALICE)) > 0n, "precondition: a holder accrued");
    await venueIsUntouched();
    await crossThreshold(); // the fixture's taxed crossing — see the header
    const acc0 = await accumulator();
    const owed0 = await claimable(ALICE);
    const m = await lpAccount.market.fetch(marketPda(mint));
    const lpTokens = big(m.lpReservedTokens);
    await graduateVenue();
    assert.equal(await accumulator(), acc0, "graduation moves the venue's own tokens between its own accounts: not a taxed movement");
    assert.equal(await claimable(ALICE), owed0, "and nobody accrues on it");
    const p = await dexAccount.pool.fetch(poolPda(mint));
    assert.equal(big(p.tokenReserves), lpTokens, "the seed was made whole: the pool holds every reserved token");
    await buy(CAROL, QUOTE_IN);
    await sell(ALICE, pct(await bal(mint, ALICE.publicKey), 100n));
    await venueIsUntouched();
  });

  /* §4.3 Gate 2, the soft line */

  it("test_softLine_exactly5pct_keepsReflections", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    await sell(ALICE, pct(base, SOFT_LINE_BPS));
    assert.isFalse(await disqualified(ALICE), "exactly 5% must not disqualify");
    const before = await claimable(ALICE);
    await buy(BOB, QUOTE_IN);
    assert.isTrue((await claimable(ALICE)) > before, "an eligible holder must keep accruing reflections");
  });

  it("test_softLine_above5pct_disqualifies_butTheSellSucceeds", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    assert.isTrue(await trySell(ALICE, pct(base, SOFT_LINE_BPS) + 1n), "5% + 1 unit is under the wall and MUST succeed");
    assert.isTrue(await disqualified(ALICE), "5% + 1 unit must disqualify");
    const frozen = await claimable(ALICE);
    await buy(BOB, QUOTE_IN);
    await buy(CAROL, QUOTE_IN);
    assert.equal(await claimable(ALICE), frozen, "a disqualified wallet accrued more reflections");
  });

  it("test_softLine_isCumulativeWithinTheWindow (the next-window half is pinned in the Rust unit tests)", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    await sell(ALICE, pct(base, 300n));
    assert.isFalse(await disqualified(ALICE), "3% is under the line");
    await sell(ALICE, pct(base, 300n));
    assert.isTrue(await disqualified(ALICE), "3% + 3% in one window is 6%: over the line");
  });

  it("test_disqualification_isPermanent (the thirty-day half is pinned in the Rust unit tests)", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    await sell(ALICE, pct(base, 1_000n));
    assert.isTrue(await disqualified(ALICE));
    const frozen = await claimable(ALICE);
    await buy(BOB, QUOTE_IN);
    assert.isTrue(await disqualified(ALICE), "disqualification lifted");
    assert.equal(await claimable(ALICE), frozen, "a permanently disqualified wallet accrued again");
  });

  /* §4 The two gates are two gates */

  it("test_gatesAreDistinct_15pctDisqualifies_25pctReverts", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    assert.isTrue(await trySell(ALICE, pct(base, 1_500n)), "15% must succeed (under the wall)");
    assert.isTrue(await disqualified(ALICE), "15% must disqualify (over the line)");
    await buy(BOB, QUOTE_IN);
    assert.isTrue((await holdingsUsd(BOB)) >= FLOOR_USD, "binding: BOB must be at or above the floor for the wall to apply");
    const bobBase = await bal(mint, BOB.publicKey);
    assert.isFalse(await trySell(BOB, pct(bobBase, 2_500n)), "25% must revert (over the wall)");
    assert.isFalse(await disqualified(BOB), "a reverted sell must not disqualify");
    assert.equal(await bal(mint, BOB.publicKey), bobBase, "a reverted sell must move nothing");
  });

  it("test_disqualified_isStillBoundByTheHardWall", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    const slice = pct(base, 1_000n);
    await sell(ALICE, slice);
    assert.isTrue(await disqualified(ALICE));
    assert.isTrue(await trySell(ALICE, slice), "up to the wall is still allowed");
    assert.isFalse(await trySell(ALICE, pct(base, HARD_WALL_BPS) - 2n * slice + 1n), "the wall holds for a disqualified wallet");
  });

  /* §3 Disqualification is prospective only */

  it("test_disqualification_isProspective_accruedStaysClaimable", async () => {
    const base = await aliceFunded(MAX_TAX_BPS);
    await buy(BOB, QUOTE_IN);
    const accrued = await claimable(ALICE);
    assert.isTrue(accrued > 0n, "precondition: an eligible holder accrued reflections");
    await sell(ALICE, pct(base, 1_000n));
    assert.isTrue(await disqualified(ALICE), "precondition: 10% disqualifies");
    const atBreach = await claimable(ALICE);
    assert.isTrue(atBreach >= accrued, "the breach forfeited reflections already earned");
    const paid = await claim(ALICE);
    assert.isTrue(paid >= atBreach, "a disqualified wallet must be paid its whole pre-breach balance");
    assert.equal(await claimable(ALICE), 0n, "claiming must drain the balance");
    assert.isTrue(await disqualified(ALICE), "claiming must not restore eligibility");
    await buy(BOB, QUOTE_IN);
    await buy(CAROL, QUOTE_IN);
    await sell(BOB, pct(await bal(mint, BOB.publicKey), 100n));
    assert.equal(await claimable(ALICE), 0n, "a disqualified wallet earned on subsequent taxed transfers");
  });

  /* §4.6 The floor */

  it("test_floor_wallHoldsAtOrAbove1000Usd_25pctReverts", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, 4_000_000_000n);
    const bag = await bal(mint, ALICE.publicKey);
    assert.isFalse(await trySell(ALICE, pct(bag, 2_500n)), "25% must revert at or above the floor");
    assert.equal(await bal(mint, ALICE.publicKey), bag, "a reverted sell must move nothing");
  });

  it("test_floor_below1000Usd_clipsOutInOneSell", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, 600_000_000n);
    const bag = await bal(mint, BOB.publicKey);
    assert.isTrue(await trySell(BOB, bag), "100% of a sub-floor bag must be allowed, in one sell");
    assert.equal(await bal(mint, BOB.publicKey), 0n, "the whole bag must leave");
  });

  it("test_floor_below1000Usd_sellIsTaxed_platformFeeToo", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, 600_000_000n);
    const accBefore = await accumulator();
    const feeBefore = await platformFeeCollected();
    await sell(BOB, await bal(mint, BOB.publicKey));
    assert.isTrue((await accumulator()) > accBefore, "a sub-floor sell must still route tax to the accumulator");
    assert.isTrue((await platformFeeCollected()) > feeBefore, "and the platform fee is the venue's, unaffected by the floor");
  });

  it("test_floor_below1000Usd_lineStillMeasures_100pctExitDisqualifies", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, 600_000_000n);
    assert.isTrue(await trySell(BOB, await bal(mint, BOB.publicKey)), "100% of a sub-floor bag: no wall");
    assert.isTrue(await disqualified(BOB), "but 100% is over the 5% line: a sub-floor exit disqualifies");
    await fundBelow(BOB, 600_000_000n);
    assert.isTrue(await trySell(BOB, await bal(mint, BOB.publicKey)), "a second sub-floor exit in the same 24 h: still no wall");
    assert.isTrue(await disqualified(BOB), "and still disqualified");
  });

  it("test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, 1_200_000_000n);
    const bag = await bal(mint, ALICE.publicKey);
    assert.isTrue(await trySell(ALICE, pct(bag, HARD_WALL_BPS)), "20% at $1,200 is inside the wall");
    assert.isTrue(await disqualified(ALICE), "and over the line: a measured sell");
    assert.isTrue((await holdingsUsd(ALICE)) < FLOOR_USD, "binding: 20% off $1,200 lands below the floor without a second window");
    const accBefore = await accumulator();
    assert.isTrue(await trySell(ALICE, await bal(mint, ALICE.publicKey)), "below the floor the remainder must clip out in one sell");
    assert.equal(await bal(mint, ALICE.publicKey), 0n);
    assert.isTrue((await accumulator()) > accBefore, "and taxed: the floor lifts the wall, never the tax");
  });

  it("test_disqualification_isPerWallet_aRebuyInheritsIt — PENDING (clock: the rebuy is a month later); the inheritance itself is I22's second exit above and the Rust unit tests");

  /* §2 / §4.5 Transfers */

  async function transferTaxPaid(from: Keypair, to: Keypair, tokens: bigint): Promise<bigint> {
    const a0 = await bal(mint, from.publicKey);
    const b0 = await bal(mint, to.publicKey);
    await transfer(from, to, tokens);
    const loss = a0 - (await bal(mint, from.publicKey));
    const gain = (await bal(mint, to.publicKey)) - b0;
    assert.equal(loss, tokens, "the sender parts with exactly what it sent: the tax is carved from the amount moved");
    assert.isTrue(gain <= tokens, "the receiver must not receive more than was sent");
    return tokens - gain;
  }

  it("test_transfer_isTaxedAtTheCreatorRate_intoTheAccumulator", async () => {
    await aliceFunded(MAX_TAX_BPS);
    await buy(BOB, QUOTE_IN);
    const x = pct(await bal(mint, ALICE.publicKey), 1_000n);
    const acc0 = await accumulator();
    const tax = await transferTaxPaid(ALICE, BOB, x);
    assert.equal(tax, ceilPct(x, BigInt(MAX_TAX_BPS)), "a transfer must be taxed at exactly the creator rate");
    assert.equal((await accumulator()) - acc0, tax, "the accumulator grows by exactly the transfer's tax");
    assert.equal(await creatorProceedsFromBagwork(), 0n, "and never with the creator");
  });

  it("test_transfer_taxIsLinearInRate_andZeroAtZero", async () => {
    await deploy(MAX_TAX_BPS);
    await buy(ALICE, QUOTE_IN);
    const x = pct(await bal(mint, ALICE.publicKey), 1_000n);
    const at300 = await transferTaxPaid(ALICE, BOB, x);
    assert.isTrue(at300 > 0n, "precondition: a transfer at 300 bps is taxed");
    await deploy(100);
    await buy(ALICE, QUOTE_IN);
    const at100 = await transferTaxPaid(ALICE, BOB, x);
    const d = at300 > 3n * at100 ? at300 - 3n * at100 : 3n * at100 - at300;
    assert.isTrue(d <= 2n, "the transfer tax is not linear in taxBps");
    await deploy(0);
    await buy(ALICE, QUOTE_IN);
    const acc0 = await accumulator();
    assert.equal(await transferTaxPaid(ALICE, BOB, x), 0n, "at 0 bps the tax is off: a transfer pays nothing");
    assert.equal(await accumulator(), acc0);
  });

  it("test_transfer_belowTheFloor_stillPaysTheTax", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, 600_000_000n);
    const bag = await bal(mint, BOB.publicKey);
    const acc0 = await accumulator();
    const tax = await transferTaxPaid(BOB, CAROL, bag);
    assert.equal(tax, ceilPct(bag, BigInt(MAX_TAX_BPS)), "a sub-floor transfer must be taxed at the creator rate");
    assert.equal((await accumulator()) - acc0, tax, "and the accumulator grows by exactly it");
    assert.equal(await bal(mint, BOB.publicKey), 0n, "the whole bag left in one transfer: below the floor, no wall");
    assert.isTrue(await disqualified(BOB), "and 100% out is over the line");
    assert.isFalse(await disqualified(CAROL), "receiving is not an outflow");
  });

  it("test_transfer_isAnOutflow_walledAndMeasuredLikeASell", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, 4_000_000_000n);
    const bag = await bal(mint, ALICE.publicKey);
    assert.isFalse(await tryTransfer(ALICE, BOB, pct(bag, 2_500n)), "25% out by transfer must revert: the wall asks no venue");
    assert.equal(await bal(mint, ALICE.publicKey), bag, "a reverted transfer must move nothing");
    assert.isFalse(await disqualified(ALICE), "a reverted transfer disqualifies nobody");
    const x = pct(bag, 1_000n);
    const acc0 = await accumulator();
    const tax = await transferTaxPaid(ALICE, BOB, x);
    assert.equal(tax, ceilPct(x, BigInt(MAX_TAX_BPS)), "the allowed transfer is taxed at the creator rate");
    assert.equal((await accumulator()) - acc0, tax, "into the accumulator");
    assert.isTrue(await disqualified(ALICE), "10% out by transfer is over the line: the sender is disqualified");
    assert.isFalse(await disqualified(BOB), "receiving is not an outflow: the receiver is not");
    assert.isTrue(await trySell(ALICE, pct(bag, HARD_WALL_BPS) - x), "10% by transfer then 10% by sale is exactly 20%: allowed");
    assert.isFalse(await trySell(ALICE, 1n), "1 unit past a cumulative 20% must revert by sale");
    assert.isFalse(await tryTransfer(ALICE, BOB, 1n), "and by transfer: sells and transfers share the window");
  });

  it("test_launder_viaFreshWallet_isTaxedTwice_andTheWhaleStaysWalled", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, 4_000_000_000n);
    const slice = pct(await bal(mint, ALICE.publicKey), 1_000n);
    const acc0 = await accumulator();
    const transferTax = await transferTaxPaid(ALICE, CAROL, slice);
    assert.equal(transferTax, ceilPct(slice, BigInt(MAX_TAX_BPS)), "the transfer to the fresh wallet is taxed");
    const acc1 = await accumulator();
    assert.equal(acc1 - acc0, transferTax, "and the accumulator grew by exactly it");
    assert.isTrue((await holdingsUsd(CAROL)) < FLOOR_USD, "precondition: the fresh wallet is below the floor");
    const carolBag = await bal(mint, CAROL.publicKey);
    assert.isTrue(await trySell(CAROL, carolBag), "the fresh wallet clips out in one sell: no wall");
    assert.equal((await accumulator()) - acc1, ceilPct(carolBag, BigInt(MAX_TAX_BPS)), "and pays the tax again on the sell");
    assert.isTrue(await disqualified(CAROL), "and is disqualified: 100% is over the line");
    assert.isTrue(await disqualified(ALICE), "the whale's transfer is an outflow over the line");
    assert.isFalse(await trySell(ALICE, pct(await bal(mint, ALICE.publicKey), 2_500n)), "and the whale is still walled");
  });

  /* §4.6 Valuation is live */

  it("test_floor_readsLivePoolPrices_aPriceDropLiftsTheWall", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, 1_200_000_000n);
    const bag = await bal(mint, ALICE.publicKey);
    assert.isFalse(await trySell(ALICE, pct(bag, 2_500n)), "precondition: at $1,200 the wall holds");
    const worthBefore = await holdingsUsd(ALICE);
    await crashTokenPrice(3_000n);
    assert.equal(await bal(mint, ALICE.publicKey), bag, "precondition: the bag is untouched");
    assert.isTrue((await holdingsUsd(ALICE)) < worthBefore, "the contract's valuation must follow the pool down");
    assert.isTrue((await holdingsUsd(ALICE)) < FLOOR_USD, "binding: a 30% drop from $1,200 must land below the $1,000 floor");
    assert.isTrue(await trySell(ALICE, bag), "below the floor, read live, the whole bag clips out in one sell");
    assert.equal(await bal(mint, ALICE.publicKey), 0n);
  });

  /* §3 The reward asset is the launch token */

  it("test_claim_paysLaunchTokens_untaxed", async () => {
    await aliceFunded(MAX_TAX_BPS);
    await buy(BOB, QUOTE_IN);
    const owed = await claimable(ALICE);
    assert.isTrue(owed > 0n, "precondition: ALICE accrued reflections");
    const bal0 = await bal(mint, ALICE.publicKey);
    const acc0 = await accumulator();
    const paid = await claim(ALICE);
    assert.isTrue(paid >= owed && paid <= owed + 1n, `a claim pays everything claimable: netted ${paid} for ${owed} owed`);
    assert.equal((await bal(mint, ALICE.publicKey)) - bal0, paid, "in LAUNCH TOKENS: the balance grows by exactly the amount netted");
    assert.equal(await accumulator(), acc0, "a payout is the tax's destination, not a taxed movement");
    assert.equal(await claimable(ALICE), 0n, "and drains the balance");
    assert.isFalse(await disqualified(ALICE), "claiming is not a sell");
  });
});
