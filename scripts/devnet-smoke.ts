/**
 * devnet-smoke.ts — one-off functional smoke test of the DEPLOYED devnet
 * programs: initialize the launchpad + DEX configs (real beta values), then
 * create_launch → buy → sell against the bonding curve and assert the state
 * moved correctly. Proves the on-chain deployment executes (NOT graduation —
 * that needs ~85 SOL of buys or a low-threshold build; see notes).
 *
 * Uses @coral-xyz/anchor + the generated IDLs, and takes each program id FROM
 * the IDL (see idlOf below) so it cannot drift from `declare_id!`. Funds a fresh
 * buyer by TRANSFER from the payer (devnet airdrops are rate-limited).
 * Idempotent config init (skips if present).
 *
 * ⚠️ Requires `anchor build` first, and targets whatever id HEAD declares — on
 * devnet today that is v2, which is deployed but has NO Config and no markets
 * (docs/deploy-phase-i-devnet.md). Step 1 initializes the config it needs.
 *
 *   SOLANA_RPC_URL=https://api.devnet.solana.com tsx scripts/devnet-smoke.ts
 */
import fs from "node:fs";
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
  Transaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
  createAssociatedTokenAccountInstruction,
} from "@solana/spl-token";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const repo = path.resolve(__dirname, "..");
const connection = new Connection(RPC, "confirmed");

// Real beta treasury (NEXT_PUBLIC_PLATFORM_TREASURY). Fees land here.
const TREASURY = new PublicKey("3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa");

/** ⚠️ THE PROGRAM IDS ARE READ OUT OF THE IDL, NOT RESTATED HERE.
 *
 *  They used to be two base58 literals. The launchpad's moved to the v2 address
 *  for the Phase I deploy and this literal stayed on v1 — so every PDA below
 *  (market, vault, vault_auth, quote_config) was derived under a DIFFERENT
 *  program than the one the transaction was addressed to. That does not error
 *  at build time and `cargo check` and `verify:all` cannot see it; the accounts
 *  simply do not exist and the instruction fails on chain, far from the edit.
 *
 *  `anchor build` writes the id into target/idl/*.json from `declare_id!`, so
 *  reading it here makes the id FOLLOW the build instead of restating it.
 *  scripts/launchpad-e2e.ts does the same; so does scripts/test-localnet.sh.
 *
 *  This means the IDL must exist — run `anchor build` first. That is a louder
 *  and earlier failure than deriving the wrong addresses, which is the trade
 *  being made on purpose. */
function idlOf(file: string): any {
  const at = path.join(repo, "target/idl", file);
  if (!fs.existsSync(at)) {
    throw new Error(
      `missing ${path.relative(repo, at)} — run \`anchor build\` first. ` +
        `This script reads the program id from the IDL so it cannot drift from declare_id!.`
    );
  }
  return JSON.parse(fs.readFileSync(at, "utf8"));
}

const launchpadIdl = idlOf("sigma_launchpad.json");
const dexIdl = idlOf("sigma_dex.json");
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

/** Failed-check counter. The exit code is derived from it at the end of main() —
 *  this script used to print "✗ FAIL" and still exit 0, which silently defeated
 *  every caller that gated on $?. */
let failures = 0;
const ok = (label: string, cond: boolean, extra = "") => {
  if (!cond) failures += 1;
  console.log(`   ${cond ? "✓" : "✗ FAIL"} ${label}${extra ? " — " + extra : ""}`);
};
const sol = (n: number) => Math.round(n * LAMPORTS_PER_SOL);


async function main() {
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8"))
    )
  );
  console.log("devnet-smoke");
  console.log("  RPC:  ", RPC);
  console.log("  Payer:", payer.publicKey.toBase58());
  console.log("  Bal:  ", (await connection.getBalance(payer.publicKey)) / LAMPORTS_PER_SOL, "SOL");

  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), {
    commitment: "confirmed",
  });
  anchor.setProvider(provider);
  const launchpad = new anchor.Program(launchpadIdl, provider);
  const dex = new anchor.Program(dexIdl, provider);
  const lpAccounts = launchpad.account as Record<string, { fetch: (pk: PublicKey) => Promise<any> }>;

  const [lpConfig] = PublicKey.findProgramAddressSync([Buffer.from("config")], LAUNCHPAD_ID);
  const [dexConfig] = PublicKey.findProgramAddressSync([Buffer.from("config")], DEX_ID);

  // ── 1. configs (idempotent) ──
  console.log("\n[1] initialize configs (real beta values)…");
  if (!(await connection.getAccountInfo(lpConfig))) {
    await launchpad.methods
      .initializeConfig(payer.publicKey, TREASURY, 130, 0) // authority, platform_treasury, trade_fee_bps, graduation_fee_bps
      .accounts({ config: lpConfig, payer: payer.publicKey, programData: programDataAddress(LAUNCHPAD_ID), systemProgram: SystemProgram.programId })
      .rpc();
    ok("launchpad config initialized", true, `treasury=${TREASURY.toBase58().slice(0, 8)}…`);
  } else {
    const c: any = await lpAccounts.config.fetch(lpConfig);
    ok("launchpad config already exists", true, `treasury=${c.platformTreasury.toBase58().slice(0, 8)}…`);
  }
  if (!(await connection.getAccountInfo(dexConfig))) {
    await dex.methods
      .initializeConfig(payer.publicKey, TREASURY, 100) // authority, treasury, default_fee_bps
      .accounts({ config: dexConfig, payer: payer.publicKey, programData: programDataAddress(DEX_ID), systemProgram: SystemProgram.programId })
      .rpc();
    ok("dex config initialized", true);
  } else {
    ok("dex config already exists", true);
  }

  // ── 2. create_launch ──
  console.log("\n[2] create_launch (fair launch)…");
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
  ok("curve seeded (tokens minted to vault)", Number((await getAccount(connection, vaultToken)).amount) > 0);
  const reserves0 = Number(m.realSolReserves);

  // ── 3. buy 0.5 SOL from a fresh buyer (funded by transfer) ──
  console.log("\n[3] buy 0.5 SOL…");
  const buyer = Keypair.generate();
  {
    const fundTx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: buyer.publicKey, lamports: sol(1) })
    );
    await provider.sendAndConfirm(fundTx, []);
  }
  const buyerToken = getAssociatedTokenAddressSync(mint, buyer.publicKey);
  const [contribution] = PublicKey.findProgramAddressSync(
    [Buffer.from("contribution"), market.toBuffer(), buyer.publicKey.toBuffer()],
    LAUNCHPAD_ID
  );
  {
    const ix = createAssociatedTokenAccountInstruction(buyer.publicKey, buyerToken, buyer.publicKey, mint);
    await provider.sendAndConfirm(new Transaction().add(ix), [buyer]);
  }
  const trePre = await connection.getBalance(TREASURY);
  await launchpad.methods
    .buy(new anchor.BN(sol(0.5)), new anchor.BN(0), [])
    .accounts({
      config: lpConfig,
      market,
      vaultToken,
      vault: vaultAuth,
      user: buyer.publicKey,
      userToken: buyerToken,
      treasury: TREASURY,
      // Pinned on chain to market.creator; this script created the launch.
      creator: payer.publicKey,
      contribution,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      // Existence probe: a market with a QuoteConfig is quote-denominated and
      // the v1 lamport path refuses it. Always sent; omitting it is the bypass.
      quoteConfig: quoteConfigPda(mint),
      // ⚠️ `mint` IS REQUIRED and Anchor CANNOT derive it: it is pinned with
      // `address = market.mint`, which is not a seed, so it carries neither
      // `pda` nor `address` in the IDL. Omitting it throws
      // "Account `mint` not provided." before a transaction exists — this call
      // site was dead from the stage-2 Token-2022 change until
      // verify-caller-accounts found it.
      mint,
      bigRedVault: null,
    } as any)
    .signers([buyer])
    .rpc();
  m = await lpAccounts.market.fetch(market);
  const tokensBought = Number((await getAccount(connection, buyerToken)).amount);
  const treDelta = (await connection.getBalance(TREASURY)) - trePre;
  ok("buyer received curve tokens", tokensBought > 0, `${(tokensBought / 1e6).toLocaleString()} tokens`);
  ok("real SOL reserves increased", Number(m.realSolReserves) > reserves0, `${(Number(m.realSolReserves) / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
  // ── Fee accounting — mirrors split_trade_fee() in the program ──
  //
  // ⚠️ THIS USED TO ASSERT A TREASURY BALANCE DELTA AND REPORT A FALSE "✗ FAIL"
  // against entirely correct program behaviour. Founder rule, stated at
  // programs/sigma-launchpad/src/lib.rs:333: the creator is paid in REAL TIME
  // during bonding and EVERYTHING ELSE is held until graduation. So on a buy:
  //
  //   creator leg              → the creator's wallet          (leaves now)
  //   LP leg                   → Market.lp_fee_reserve         (held)
  //   referral + treasury legs → Market.protocol_fee_reserve   (held)
  //
  // The treasury WALLET therefore receives nothing on a trade, by design. The
  // legs use integer division by TRADE_FEE_BPS, so this mirror must too.
  const TRADE_FEE_BPS = 130;
  const fee = Math.floor((sol(0.5) * TRADE_FEE_BPS) / 10000);
  const legCreator = Math.floor((fee * 50) / TRADE_FEE_BPS);
  const legReferral = Math.floor((fee * 10) / TRADE_FEE_BPS);
  const legLp = Math.floor((fee * 20) / TRADE_FEE_BPS);
  const legTreasury = fee - legCreator - legReferral - legLp; // remainder, as the program does
  const expectProtocol = legTreasury + legReferral;
  ok(
    "treasury wallet received nothing (held until graduation, by design)",
    treDelta === 0,
    `${treDelta} lamports`
  );
  ok(
    "protocol_fee_reserve accrued referral + treasury",
    Number(m.protocolFeeReserve) === expectProtocol,
    `${Number(m.protocolFeeReserve)} lamports (expected ${expectProtocol})`
  );
  ok(
    "lp_fee_reserve accrued the LP leg",
    Number(m.lpFeeReserve) === legLp,
    `${Number(m.lpFeeReserve)} lamports (expected ${legLp})`
  );

  // ── 4. sell half back ──
  console.log("\n[4] sell half the tokens back…");
  const sellAmt = Math.floor(tokensBought / 2);
  const solPre = await connection.getBalance(buyer.publicKey);
  await launchpad.methods
    .sell(new anchor.BN(sellAmt), new anchor.BN(0))
    .accounts({
      config: lpConfig,
      market,
      vaultToken,
      user: buyer.publicKey,
      userToken: buyerToken,
      treasury: TREASURY,
      // Pinned on chain to market.creator; this script created the launch.
      creator: payer.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      quoteConfig: quoteConfigPda(mint),
      // See the buy above — `mint` is required and not derivable.
      mint,
      bigRedVault: null,
    } as any)
    .signers([buyer])
    .rpc();
  m = await lpAccounts.market.fetch(market);
  const tokensAfter = Number((await getAccount(connection, buyerToken)).amount);
  const solDelta = (await connection.getBalance(buyer.publicKey)) - solPre;
  ok("tokens debited on sell", tokensAfter < tokensBought, `${(tokensAfter / 1e6).toLocaleString()} left`);
  ok("buyer received SOL back", solDelta > 0, `+${(solDelta / LAMPORTS_PER_SOL).toFixed(4)} SOL`);

  console.log(
    "\n" +
      (failures === 0
        ? "✓ create → buy → sell verified on the deployed devnet programs."
        : `✗ ${failures} check(s) FAILED — see the ✗ lines above.`)
  );
  console.log(`  test mint: ${mint.toBase58()}`);
  console.log(`  market:    ${market.toBase58()}`);
  console.log(`  final reserves: ${(Number(m.realSolReserves) / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
  // The exit code IS the gate. Callers gate on $?; a failing check must not exit 0.
  if (failures > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("SMOKE FAILED:", e);
  process.exitCode = 1;
});
