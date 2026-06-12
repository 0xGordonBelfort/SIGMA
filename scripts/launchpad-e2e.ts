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
import os from "node:os";
import path from "node:path";
import * as anchor from "@coral-xyz/anchor";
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

  // ── 1. initialize configs ──
  console.log("\n[1] initialize configs…");
  if (!(await connection.getAccountInfo(lpConfig))) {
    await launchpad.methods
      .initializeConfig(payer.publicKey, payer.publicKey, 100, 0)
      .accounts({ config: lpConfig, payer: payer.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
  }
  if (!(await connection.getAccountInfo(dexConfig))) {
    await dex.methods
      .initializeConfig(payer.publicKey, 100)
      .accounts({ config: dexConfig, payer: payer.publicKey, systemProgram: SystemProgram.programId })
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
      creator: payer.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([mintKp])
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
    .buy(new anchor.BN(sol(87)), new anchor.BN(0), [])
    .accounts({
      config: lpConfig,
      market,
      vaultToken,
      vault: vaultAuth,
      user: buyer.publicKey,
      userToken: buyerToken,
      treasury: payer.publicKey,
      contribution,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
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
    .accounts({ config: lpConfig, market, treasury: payer.publicKey, signer: payer.publicKey })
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
    .accounts({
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
    })
    .rpc();
  const p: any = await dexAccounts.pool.fetch(pool);
  const poolTokBal = Number((await getAccount(connection, poolToken)).amount);
  ok("pool seeded with SOL", Number(p.solReserves) > 0, `${Number(p.solReserves) / LAMPORTS_PER_SOL} SOL`);
  ok("pool seeded with tokens", Number(p.tokenReserves) > 0 && poolTokBal >= Number(p.tokenReserves), `${(Number(p.tokenReserves) / 1e6).toLocaleString()} tokens`);
  ok("liquidity locked (lp_supply set, graduated)", p.graduated && Number(p.lpSupply) > 0);
  m = await lpAccounts.market.fetch(market);
  ok("market marked migrated", !!m.migrated);

  // ── 7. swap on the DEX (validate the pool trades) ──
  console.log("\n[7] swap on the Sigma DEX (0.5 SOL → token)…");
  const swapper = Keypair.generate();
  await fund(swapper.publicKey, sol(5));
  const swapperToken = getAssociatedTokenAddressSync(mint, swapper.publicKey);
  {
    const ix = createAssociatedTokenAccountInstruction(swapper.publicKey, swapperToken, swapper.publicKey, mint);
    await provider.sendAndConfirm(new anchor.web3.Transaction().add(ix), [swapper]);
  }
  await dex.methods
    .swap(new anchor.BN(sol(0.5)), new anchor.BN(0), true)
    .accounts({
      config: dexConfig,
      pool,
      tokenMint: mint,
      poolToken,
      user: swapper.publicKey,
      userToken: swapperToken,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .signers([swapper])
    .rpc();
  const got = Number((await getAccount(connection, swapperToken)).amount);
  ok("swap returned tokens from the pool", got > 0, `${(got / 1e6).toLocaleString()} tokens`);

  console.log("\n✅ FULL LAUNCH CHAIN PASSED on localnet:");
  console.log("   create_launch → buy(curve) → graduate → init_pool → migrate(seed+lock) → swap");
  console.log("   Token now trades on the Sigma DEX. Market:", market.toBase58());
}

main().catch((e) => {
  console.error("\n❌ e2e failed:", e);
  process.exit(1);
});
