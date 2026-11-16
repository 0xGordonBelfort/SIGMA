/**
 * client-smoke-e2e.ts — integration smoke for the HAND-ROLLED client tx layer
 * (src/lib/solana/programs.ts + marketDecode.ts) against a live validator.
 *
 * The launchpad e2e (launchpad-e2e.ts) drives the program through Anchor's
 * generated client; this script drives it through the same builders the web
 * app uses, so it catches account-ordering / signing / encoding drift that
 * byte-level review can't. Slippage guards are set to the EXACT quote, so any
 * divergence between marketDecode's curve math and the on-chain math reverts.
 *
 *   SOLANA_RPC_URL=http://127.0.0.1:8899 \
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID=<launchpad id> tsx scripts/client-smoke-e2e.ts
 *
 * Requires: validator running with the program deployed and Config initialized
 * (run launchpad-e2e.ts first, or initialize_config by hand).
 */
import fs from "fs";
import os from "os";
import path from "path";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";

/** ⚠️ THE FALLBACK IS THE BUILT IDL'S ADDRESS, NOT A PASTED LITERAL.
 *
 *  It used to default to the v1 launchpad id. This script's own default RPC is
 *  LOCALNET, and scripts/test-localnet.sh loads the freshly built binary at
 *  whatever `declare_id!` says — v2 since the Phase I deploy. So the default
 *  addressed a program that is not loaded on the cluster it defaults to, and
 *  every derivation in src/lib/solana/programs.ts (which reads this env var at
 *  import) came out under the wrong program.
 *
 *  An explicit NEXT_PUBLIC_SIGMA_PROGRAM_ID still wins — that is how you aim
 *  this at a deployed devnet program (v1 is what the flag serves today; see
 *  docs/deploy-phase-i-devnet.md). Only the FALLBACK follows the build. */
const repo = path.resolve(__dirname, "..");
if (!process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID) {
  const idlPath = path.join(repo, "target/idl/sigma_launchpad.json");
  if (!fs.existsSync(idlPath)) {
    throw new Error(
      "NEXT_PUBLIC_SIGMA_PROGRAM_ID is unset and target/idl/sigma_launchpad.json " +
        "is missing — run `anchor build`, or set the env var explicitly to target " +
        "a deployed program."
    );
  }
  process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = JSON.parse(
    fs.readFileSync(idlPath, "utf8")
  ).address;
}

let failures = 0;
function ok(label: string, cond: boolean, detail = "") {
  console.log(`   ${cond ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures += 1;
}

async function main() {
  // Dynamic imports AFTER the env is set — programs.ts reads it at load.
  const {
    LAUNCH_MODE_FAIR_LAUNCH,
    SIGMA_PROGRAM_ID,
    ZERO_WHITELIST_ROOT,
    buildBuyInstruction,
    buildCreateLaunchInstruction,
    buildSellInstruction,
    deriveSigmaConfig,
    deriveSigmaMarket,
    isSigmaConfigured,
    readCreatorLegRoute,
  } = await import("../src/lib/solana/programs");
  const { decodeConfigAccount, decodeMarketAccount, quoteBuyTokensOut, quoteSellSolOut } =
    await import("../src/lib/solana/marketDecode");

  if (!isSigmaConfigured()) throw new Error("program id env not set");
  const connection = new Connection(RPC, "confirmed");
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(
        fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8")
      )
    )
  );
  console.log(`Program: ${SIGMA_PROGRAM_ID.toBase58()}\nPayer:   ${payer.publicKey.toBase58()}\nRPC:     ${RPC}\n`);

  // ── 1. create_launch via the client builder (mint co-signs) ──
  console.log("[1] create_launch via client builders…");
  const mintKp = Keypair.generate();
  const createIx = buildCreateLaunchInstruction({
    mint: mintKp.publicKey,
    creator: payer.publicKey,
    mode: LAUNCH_MODE_FAIR_LAUNCH,
    whitelistRoot: ZERO_WHITELIST_ROOT,
    // Open immediately: this script buys on the market it just created, and
    // any delay would make the program refuse that buy with TradingNotOpen.
    delaySeconds: 0,
  });
  await sendAndConfirmTransaction(connection, new Transaction().add(createIx), [
    payer,
    mintKp,
  ]);
  const [marketPda] = deriveSigmaMarket(mintKp.publicKey);
  let marketInfo = await connection.getAccountInfo(marketPda);
  let market = marketInfo && decodeMarketAccount(marketInfo.data);
  ok("market created + decoded", !!market, `mint ${mintKp.publicKey.toBase58().slice(0, 8)}…`);
  if (!market) throw new Error("market decode failed");
  ok("decoded as fair_launch", market.launchType === "fair_launch");
  ok("curve seeded", market.virtualSol > 0n && market.realTokenReserves > 0n);

  // ── 2. buy with min_tokens_out = EXACT quote (zero tolerance) ──
  console.log("[2] buy 1 SOL with min_tokens_out = exact client quote…");
  const [configPda] = deriveSigmaConfig();
  const configInfo = await connection.getAccountInfo(configPda);
  const config = configInfo && decodeConfigAccount(configInfo.data);
  if (!config) throw new Error("config missing — run launchpad-e2e.ts first");
  const solIn = BigInt(1 * LAMPORTS_PER_SOL);
  // The payer created this market and buys inside the snipe window: the
  // creator is exempt (curve::snipe_fee_bps_for), so the exact quote holds.
  const expectedTokens = quoteBuyTokensOut(market, solIn, config.tradeFeeBps, {
    elapsedSeconds: BigInt(Math.floor(Date.now() / 1000)) - market.tradingStartsAt,
    isCreator: market.creator === payer.publicKey.toBase58(),
  });
  const userToken = getAssociatedTokenAddressSync(mintKp.publicKey, payer.publicKey);
  // The read every app trade makes first (useSigma buy/sell): Big Red on/off
  // and, on a market whose creator fees were handed to a fee sharing config,
  // the handoff the builders must append. This market is seconds old and
  // neither, so both builders below go out exactly as they always did.
  const creatorLeg = await readCreatorLegRoute(connection, mintKp.publicKey);
  ok("fresh market: Big Red off, creator fees not handed over", !creatorLeg.bigRedEnabled && creatorLeg.handoff === null);
  const buyTx = new Transaction()
    .add(
      createAssociatedTokenAccountIdempotentInstruction(
        payer.publicKey,
        userToken,
        payer.publicKey,
        mintKp.publicKey
      )
    )
    .add(
      buildBuyInstruction({
        mint: mintKp.publicKey,
        user: payer.publicKey,
        userToken,
        treasury: new PublicKey(config.platformTreasury),
        // Pinned on chain to `market.creator`; read from the decoded market
        // rather than assuming it is the payer, so this smoke test would catch
        // a create_launch that recorded a different creator.
        creator: new PublicKey(market.creator),
        solIn,
        minTokensOut: expectedTokens,
        bigRedEnabled: creatorLeg.bigRedEnabled,
        handoff: creatorLeg.handoff,
      })
    );
  await sendAndConfirmTransaction(connection, buyTx, [payer]);
  const tokenBal = (await getAccount(connection, userToken)).amount;
  ok(
    "received EXACTLY the quoted tokens",
    tokenBal === expectedTokens,
    `${tokenBal} raw (quote ${expectedTokens})`
  );

  // ── 3. sell half with min_sol_out = EXACT quote ──
  console.log("[3] sell half with min_sol_out = exact client quote…");
  marketInfo = await connection.getAccountInfo(marketPda);
  market = marketInfo && decodeMarketAccount(marketInfo.data);
  if (!market) throw new Error("market re-decode failed");
  const tokensIn = tokenBal / 2n;
  const expectedSol = quoteSellSolOut(market, tokensIn, config.tradeFeeBps);
  const preLamports = BigInt(await connection.getBalance(payer.publicKey));
  const sellTx = new Transaction().add(
    buildSellInstruction({
      mint: mintKp.publicKey,
      user: payer.publicKey,
      userToken,
      treasury: new PublicKey(config.platformTreasury),
      creator: new PublicKey(market.creator),
      tokensIn,
      minSolOut: expectedSol,
      bigRedEnabled: creatorLeg.bigRedEnabled,
      handoff: creatorLeg.handoff,
    })
  );
  await sendAndConfirmTransaction(connection, sellTx, [payer]);
  const postLamports = BigInt(await connection.getBalance(payer.publicKey));
  // Tx fee (5000/sig) muddies an exact balance check; the on-chain min_sol_out
  // guard already enforced >= quote, so assert the net credit is sane.
  ok(
    "sell credited ~the quoted SOL (min_sol_out guard held on-chain)",
    postLamports + 10_000n >= preLamports + expectedSol,
    `quote ${expectedSol} lamports`
  );
  const postTokenBal = (await getAccount(connection, userToken)).amount;
  ok("token balance reduced by tokens_in", postTokenBal === tokenBal - tokensIn);

  if (failures > 0) {
    console.log(`\n❌ CLIENT SMOKE FAILED — ${failures} assertion(s)`);
    process.exit(1);
  }
  console.log(
    "\n✅ CLIENT TX LAYER PASSED: create_launch → buy → sell via the web app's own builders,\n   with slippage guards at the exact quote (client curve math == on-chain math)."
  );
}

main().catch((e) => {
  console.error("\n❌ client smoke failed:", e);
  process.exit(1);
});
