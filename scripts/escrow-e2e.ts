/**
 * escrow-e2e.ts — devnet end-to-end smoke test for the prediction-escrow program.
 *
 * Run AFTER `solana program deploy` with a funded deployer keypair:
 *   tsx scripts/escrow-e2e.ts
 *
 * Flow: initialize_config (idempotent) → create_market (HOST/SOL) → place_bet
 * (YES from user A, NO from user B) → read pools → wait for resolves_at →
 * propose (assert YES, posting the bond) → finalize → claim (winner A).
 * Prints Solscan links throughout.
 *
 * ⚠️ THE 4h CHALLENGE WINDOW IS REAL. A HOST market no longer settles in one
 * call: `propose` opens a CHALLENGE_WINDOW_SECS window and `finalize` fails
 * with ChallengeWindowOpen until it closes. A single run therefore stops after
 * proving the proposal landed, prints the exact resume command, and exits
 * NON-ZERO-FREE-BUT-INCOMPLETE — it never pretends the market settled. Finish it
 * with the market id it prints:
 *
 *   tsx scripts/escrow-e2e.ts                      # run 1: create → bet → propose
 *   RESUME_MARKET_ID=<id> tsx scripts/escrow-e2e.ts  # run 2 (4h later): finalize → claim
 *
 * Or wait it out in one process with WAIT_FOR_WINDOW=1 (sleeps up to 4 hours).
 *
 * Uses the SAME instruction builders the app uses (src/lib/escrow/programs.ts),
 * so a green run here means the app's create/bet/settle paths are correct too.
 */
import { createHash } from "node:crypto";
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
  CHALLENGE_WINDOW_SECS,
  deriveConfig,
  deriveMarket,
  fetchConfig,
  fetchMarket,
  ixCreateMarket,
  ixFinalize,
  ixInitializeConfig,
  ixPlaceBet,
  ixClaim,
  ixPropose,
  MarketStatus,
  PREDICTION_ESCROW_PROGRAM_ID,
  PROPOSAL_BOND_LAMPORTS,
  WinningSide,
} from "../src/lib/escrow/programs";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const connection = new Connection(RPC, "confirmed");

/** Anchor error code for EscrowError::ChallengeWindowOpen (6000 + variant 27). */
const ERR_CHALLENGE_WINDOW_OPEN = 6027;

function loadKeypair(p: string): Keypair {
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}
const sol = (n: number) => Math.round(n * LAMPORTS_PER_SOL);
const link = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const acct = (a: PublicKey) =>
  `https://solscan.io/account/${a.toBase58()}?cluster=devnet`;
const stamp = (unix: number | bigint) =>
  new Date(Number(unix) * 1000).toISOString();

/** Bettor keypairs derived deterministically so a RESUME run can claim with the
 *  SAME wallets that bet. Seeded from the deployer's SECRET key — never its
 *  public key, which would let anyone else re-derive (and drain) them. */
function bettor(deployer: Keypair, marketId: bigint, tag: "A" | "B"): Keypair {
  const seed = createHash("sha256")
    .update(Buffer.from(deployer.secretKey))
    .update(`escrow-e2e:${marketId.toString()}:${tag}`)
    .digest();
  return Keypair.fromSeed(Uint8Array.from(seed));
}

/** True when a failed send is the program refusing to finalize early. Matches
 *  on the Anchor code in the logs/message — not on prose, which changes. */
function isChallengeWindowOpen(err: unknown): boolean {
  const logs = (err as { logs?: string[] })?.logs?.join("\n") ?? "";
  const text = `${err instanceof Error ? err.message : String(err)}\n${logs}`;
  return (
    text.includes(`0x${ERR_CHALLENGE_WINDOW_OPEN.toString(16)}`) ||
    text.includes(`Error Number: ${ERR_CHALLENGE_WINDOW_OPEN}`) ||
    text.includes("ChallengeWindowOpen")
  );
}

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

  // ── 2. create_market (HOST/SOL, 5-min), or pick up an earlier run ──
  const resumeId = process.env.RESUME_MARKET_ID;
  let marketId: bigint;
  let market: PublicKey;
  if (resumeId) {
    marketId = BigInt(resumeId);
    [market] = deriveMarket(marketId);
    console.log(`\n[2] resuming market #${marketId} — skipping create + bets.`);
    console.log("   ", acct(market));
  } else {
    console.log("\n[2] create_market…");
    const created = ixCreateMarket({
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
    market = created.market;
    marketId = config.marketCount;
    const createSig = await send([created.ix] as never, [deployer]);
    console.log("   ✓ market", market.toBase58());
    console.log("   ", link(createSig), "\n   ", acct(market));
  }

  // ── 3. two bettors ──
  // Deterministic (see `bettor`): a RESUME run rebuilds the exact wallets that
  // placed the bets, so the winner can still claim hours later.
  const userA = bettor(deployer, marketId, "A");
  const userB = bettor(deployer, marketId, "B");
  if (!resumeId) {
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
  } else {
    console.log("\n[3] bettors (re-derived):", userA.publicKey.toBase58());
  }

  let m = await fetchMarket(connection, marketId);
  if (!m) throw new Error(`Market #${marketId} not found on-chain.`);
  console.log(
    "   pools → YES",
    Number(m.poolYes) / LAMPORTS_PER_SOL,
    "NO",
    Number(m.poolNo) / LAMPORTS_PER_SOL
  );

  // ── 4. wait for resolves_at ──
  const waitMs = Number(m.resolvesAt) * 1000 - Date.now() + 3000;
  if (waitMs > 0) {
    console.log(`\n[4] waiting ${Math.ceil(waitMs / 1000)}s for market to close…`);
    await new Promise((r) => setTimeout(r, waitMs));
  } else {
    console.log("\n[4] resolves_at already passed.");
  }

  // ── 5. propose (HOST → YES) ──
  // HOST markets no longer take a one-shot `resolve`: the outcome is ASSERTED
  // here against a 0.05 SOL bond, challengeable for 4h, and only then finalized.
  if (m.status === MarketStatus.OPEN) {
    console.log(
      `[5] propose → YES (bond ${PROPOSAL_BOND_LAMPORTS / LAMPORTS_PER_SOL} SOL)…`
    );
    const proposeIx = ixPropose({
      proposer: deployer.publicKey,
      marketId,
      outcome: "YES",
    });
    console.log("   ✓", link(await send([proposeIx] as never, [deployer])));
    m = await fetchMarket(connection, marketId);
    if (!m) throw new Error("Market vanished after propose.");
  } else {
    console.log("[5] already past Open on-chain — skipping propose.");
  }

  // ── 6. assert the proposal landed ──
  if (m.status !== MarketStatus.PROPOSED) {
    throw new Error(
      `Expected status Proposed (${MarketStatus.PROPOSED}), chain says ${m.status} ` +
        "(0=Open 1=Proposed 2=Disputed 3=Resolved 4=Voided). Disputed needs the " +
        "authority to adjudicate; Resolved/Voided means this market is already done."
    );
  }
  if (m.proposedSide !== WinningSide.YES) {
    throw new Error(`Expected proposed_side YES, chain says ${m.proposedSide}.`);
  }
  const challengeEndsAt = Number(m.proposedAt) + CHALLENGE_WINDOW_SECS;
  console.log("\n[6] status: Proposed ✓");
  console.log("   proposer:", m.proposer.toBase58());
  console.log("   bond held:", Number(m.bondLamports) / LAMPORTS_PER_SOL, "SOL");
  console.log("   challenge window closes:", stamp(challengeEndsAt));

  // ── 7. finalize ──
  const nowSecs = () => Math.floor(Date.now() / 1000);
  const finalizeIx = ixFinalize({
    signer: deployer.publicKey,
    marketId,
    currency: "SOL",
    proposer: m.proposer,
    platformWallet: config.platformWallet,
    creator: m.creator,
  });

  if (nowSecs() < challengeEndsAt && process.env.WAIT_FOR_WINDOW === "1") {
    const sleepMs = (challengeEndsAt - nowSecs() + 5) * 1000;
    console.log(
      `\n[7] WAIT_FOR_WINDOW=1 — sleeping ${Math.ceil(sleepMs / 60000)}min for the window…`
    );
    await new Promise((r) => setTimeout(r, sleepMs));
  }

  if (nowSecs() < challengeEndsAt) {
    // The window is still open, so finalize MUST fail. Prove the guard rather
    // than skipping the step — a silent skip is how a broken window would ship.
    console.log("\n[7] finalize (expected to be REJECTED — window still open)…");
    let landed = false;
    try {
      const sig = await send([finalizeIx] as never, [deployer]);
      landed = true;
      console.log("   ‼️", link(sig));
    } catch (e) {
      if (!isChallengeWindowOpen(e)) throw e;
      console.log("   ✓ rejected with ChallengeWindowOpen, as expected.");
    }
    if (landed) {
      throw new Error(
        "finalize SUCCEEDED inside the challenge window — the on-chain guard is broken."
      );
    }
    console.log("\n⏳ PARTIAL RUN — the market is NOT settled and nothing was paid out.");
    console.log(`   Proposal is live until ${stamp(challengeEndsAt)}.`);
    console.log("   Finish the run (finalize → claim) after that with:");
    console.log(`     RESUME_MARKET_ID=${marketId} tsx scripts/escrow-e2e.ts`);
    console.log("Market:", acct(market));
    return;
  }

  console.log("\n[7] finalize…");
  console.log("   ✓", link(await send([finalizeIx] as never, [deployer])));
  m = await fetchMarket(connection, marketId);
  console.log(
    "   status:",
    m!.status,
    "winning_side:",
    m!.winningSide,
    "fee_total:",
    m!.feeTotal.toString()
  );
  if (m!.status !== MarketStatus.RESOLVED) {
    throw new Error(`Expected Resolved after finalize, chain says ${m!.status}.`);
  }

  // ── 8. winner claims ──
  console.log("\n[8] userA claims…");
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

  console.log("\n✅ end-to-end complete on devnet (propose → finalize → claim).");
  console.log("Market:", acct(market));
}

main().catch((e) => {
  console.error("\n❌ e2e failed:", e);
  process.exit(1);
});
