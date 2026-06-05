/**
 * escrow-e2e.ts — devnet end-to-end smoke test for the prediction-escrow program.
 *
 * Run AFTER `solana program deploy` with a funded deployer keypair:
 *   tsx scripts/escrow-e2e.ts
 *
 * Flow: initialize_config (idempotent) → create_market (HOST/SOL) → place_bet
 * (YES from user A, NO from user B) → read pools → wait for resolves_at →
 * resolve (declare YES) → claim (winner A). Prints Solscan links throughout.
 *
 * Uses the SAME instruction builders the app uses (src/lib/escrow/programs.ts),
 * so a green run here means the app's create/bet/claim paths are correct too.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  deriveConfig,
  fetchConfig,
  fetchMarket,
  ixCreateMarket,
  ixInitializeConfig,
  ixPlaceBet,
  ixClaim,
  ixResolve,
  PREDICTION_ESCROW_PROGRAM_ID,
} from "../src/lib/escrow/programs";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const connection = new Connection(RPC, "confirmed");

function loadKeypair(p: string): Keypair {
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}
const sol = (n: number) => Math.round(n * LAMPORTS_PER_SOL);
const link = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const acct = (a: PublicKey) =>
  `https://solscan.io/account/${a.toBase58()}?cluster=devnet`;

async function send(
  ixs: Parameters<Transaction["add"]>,
  signers: Keypair[]
): Promise<string> {
  const tx = new Transaction().add(...ixs);
  return sendAndConfirmTransaction(connection, tx, signers, {
    commitment: "confirmed",
  });
}

async function airdropFrom(from: Keypair, to: PublicKey, lamports: number) {
  const ix = SystemProgram.transfer({
    fromPubkey: from.publicKey,
    toPubkey: to,
    lamports,
  });
  await send([ix] as never, [from]);
}

async function main() {
  console.log("Program:", PREDICTION_ESCROW_PROGRAM_ID.toBase58());
  console.log("RPC:", RPC);

  const deployer = loadKeypair(
    path.join(os.homedir(), ".config/solana/id.json")
  );
  console.log("Deployer/authority:", deployer.publicKey.toBase58());
  const bal = await connection.getBalance(deployer.publicKey);
  console.log("Deployer balance:", bal / LAMPORTS_PER_SOL, "SOL");
  if (bal < sol(1)) throw new Error("Deployer underfunded (need ≥1 SOL).");

  // ── 1. initialize_config (idempotent) ──
  const [configPda] = deriveConfig();
  let config = await fetchConfig(connection);
  if (!config) {
    console.log("\n[1] initialize_config…");
    const ix = ixInitializeConfig({
      payer: deployer.publicKey,
      authority: deployer.publicKey,
      platformWallet: deployer.publicKey,
      usdcMint: new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"),
      platformFeeBps: 400,
      creatorFeeBps: 100,
      createFeeLamports: sol(0.1),
      minBetLamports: sol(0.01),
      minBetUsdc: 5_000_000,
    });
    const sig = await send([ix] as never, [deployer]);
    console.log("   ✓", link(sig));
    config = await fetchConfig(connection);
  } else {
    console.log("\n[1] Config already initialized:", acct(configPda));
  }
  if (!config) throw new Error("Config missing after init.");
  console.log("   market_count:", config.marketCount.toString());

  // ── 2. create_market (HOST/SOL, 5-min) ──
  console.log("\n[2] create_market…");
  const { ix: createIx, market } = ixCreateMarket({
    creator: deployer.publicKey,
    marketCount: config.marketCount,
    platformWallet: config.platformWallet,
    currency: "SOL",
    resolution: "HOST",
    feedId: new Uint8Array(32),
    comparator: "GTE",
    thresholdE6: 0,
    durationSecs: Number(process.env.DURATION_SECS ?? 300),
  });
  const createSig = await send([createIx] as never, [deployer]);
  const marketId = config.marketCount;
  console.log("   ✓ market", market.toBase58());
  console.log("   ", link(createSig), "\n   ", acct(market));

  // ── 3. two bettors ──
  const userA = Keypair.generate();
  const userB = Keypair.generate();
  console.log("\n[3] funding 2 bettors…");
  await airdropFrom(deployer, userA.publicKey, sol(0.3));
  await airdropFrom(deployer, userB.publicKey, sol(0.3));

  console.log("   userA bets YES 0.05 SOL…");
  const { ix: betA } = ixPlaceBet({
    user: userA.publicKey,
    marketId,
    side: "YES",
    amount: sol(0.05),
    currency: "SOL",
  });
  console.log("   ✓", link(await send([betA] as never, [userA])));

  console.log("   userB bets NO 0.03 SOL…");
  const { ix: betB } = ixPlaceBet({
    user: userB.publicKey,
    marketId,
    side: "NO",
    amount: sol(0.03),
    currency: "SOL",
  });
  console.log("   ✓", link(await send([betB] as never, [userB])));

  let m = await fetchMarket(connection, marketId);
  console.log(
    "   pools → YES",
    Number(m!.poolYes) / LAMPORTS_PER_SOL,
    "NO",
    Number(m!.poolNo) / LAMPORTS_PER_SOL
  );

  // ── 4. wait for resolves_at ──
  const resolvesAt = Number(m!.resolvesAt) * 1000;
  const waitMs = resolvesAt - Date.now() + 3000;
  console.log(`\n[4] waiting ${Math.ceil(waitMs / 1000)}s for market to close…`);
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));

  // ── 5. resolve (HOST → YES) ──
  console.log("[5] resolve → YES…");
  const resolveIx = ixResolve({
    signer: deployer.publicKey,
    marketId,
    currency: "SOL",
    hostOutcome: "YES",
    platformWallet: config.platformWallet,
    creator: deployer.publicKey,
  });
  console.log("   ✓", link(await send([resolveIx] as never, [deployer])));
  m = await fetchMarket(connection, marketId);
  console.log("   winning_side:", m!.winningSide, "fee_total:", m!.feeTotal.toString());

  // ── 6. winner claims ──
  console.log("\n[6] userA claims…");
  const balBefore = await connection.getBalance(userA.publicKey);
  const claimIx = ixClaim({
    user: userA.publicKey,
    marketId,
    side: "YES",
    currency: "SOL",
  });
  console.log("   ✓", link(await send([claimIx] as never, [userA])));
  const balAfter = await connection.getBalance(userA.publicKey);
  console.log(
    "   userA net:",
    (balAfter - balBefore) / LAMPORTS_PER_SOL,
    "SOL (payout − tx fee)"
  );

  console.log("\n✅ end-to-end complete on devnet.");
  console.log("Market:", acct(market));
}

main().catch((e) => {
  console.error("\n❌ e2e failed:", e);
  process.exit(1);
});
