/**
 * devnet-seed-launch.ts — create ONE real launch on devnet + a few trades so the
 * Terminal board and Portfolio have actual on-chain activity to show. Mirrors
 * the app's create flow: writes the TokenLaunch DB row (as the metadata POST
 * does) then does the on-chain create_launch + buys/sell. The running indexer
 * picks up the MarketCreated/TradeEvent logs → flips status LIVE, writes
 * TokenTrade rows, and the aggregate sweep computes price/volume.
 *
 *   SOLANA_RPC_URL=<devnet> tsx scripts/devnet-seed-launch.ts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as anchor from "@coral-xyz/anchor";
import { PrismaClient } from "@prisma/client";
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
const prisma = new PrismaClient();
const TREASURY = new PublicKey("3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa");

/** ⚠️ THE PROGRAM ID IS READ OUT OF THE IDL, NOT RESTATED HERE.
 *
 *  It used to be a base58 literal. The launchpad's `declare_id!` moved to the
 *  v2 address for the Phase I deploy and this literal stayed on v1 — so market,
 *  vault, vault_auth and quote_config were all derived under a DIFFERENT
 *  program than the transaction was sent to. Nothing at build time can see
 *  that; the accounts just do not exist and the instruction fails on chain.
 *
 *  `anchor build` writes `declare_id!` into target/idl/*.json, so reading it
 *  here makes the id FOLLOW the build. Same pattern as scripts/launchpad-e2e.ts
 *  and scripts/test-localnet.sh. Requires `anchor build` to have run — a louder
 *  failure than silently deriving addresses for the wrong program.
 *
 *  Hoisted to module scope on purpose: `quoteConfigPda` below closes over it. */
const launchpadIdlPath = path.join(repo, "target/idl/sigma_launchpad.json");
if (!fs.existsSync(launchpadIdlPath)) {
  throw new Error(
    `missing target/idl/sigma_launchpad.json — run \`anchor build\` first. ` +
      `This script reads the program id from the IDL so it cannot drift from declare_id!.`
  );
}
const launchpadIdl = JSON.parse(fs.readFileSync(launchpadIdlPath, "utf8"));
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);

/** ["quote", mint] — the market's QuoteConfig sibling.
 *
 *  `buy` and `sell` REQUIRE it as an existence probe: a market that has one is
 *  quote-denominated and the v1 lamport path refuses it (QuoteMarketUseV2).
 *  Always sent — a PDA is a valid address whether or not an account lives at
 *  it, and omitting it is the bypass the gate exists to prevent. */
const quoteConfigPda = (m: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("quote"), m.toBuffer()], LAUNCHPAD_ID)[0];

const sol = (n: number) => Math.round(n * LAMPORTS_PER_SOL);

// The launch to seed.
const NAME = "Sigma Genesis";
const TICKER = "SGEN";
const TAGLINE = "First real launch on the Sigma DevNet.";

async function main() {
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8")))
  );
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), { commitment: "confirmed" });
  anchor.setProvider(provider);
  const launchpad = new anchor.Program(launchpadIdl, provider);

  const owner = await prisma.user.findFirst({
    where: { username: { not: "" } },
    select: { id: true, username: true },
    orderBy: { createdAt: "asc" },
  });
  console.log("owner:", owner?.username, "| buyer:", payer.publicKey.toBase58());

  const [lpConfig] = PublicKey.findProgramAddressSync([Buffer.from("config")], LAUNCHPAD_ID);
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const mintStr = mint.toBase58();
  const [market] = PublicKey.findProgramAddressSync([Buffer.from("market"), mint.toBuffer()], LAUNCHPAD_ID);
  const [vaultToken] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mint.toBuffer()], LAUNCHPAD_ID);
  const [vaultAuth] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), mint.toBuffer(), Buffer.from("auth")], LAUNCHPAD_ID
  );

  // 1. DB row (PENDING) — the indexer flips it to LIVE on the create event.
  await prisma.tokenLaunch.create({
    data: {
      mint: mintStr,
      name: NAME,
      ticker: TICKER,
      tagline: TAGLINE,
      kind: "FAIR_LAUNCH",
      status: "PENDING",
      ...(owner ? { createdById: owner.id } : {}),
      community: { create: { gateMint: mintStr } },
    },
  });
  console.log(`✓ DB row created (PENDING) mint=${mintStr}`);

  // 2. On-chain create_launch.
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0))
    .accounts({
      config: lpConfig, market, mint, vaultToken, vault: vaultAuth, creator: payer.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([mintKp])
    .rpc();
  console.log("✓ on-chain create_launch");

  // 3. Buyer ATA + a few trades (2 buys + 1 sell) to generate real volume/price.
  const buyerToken = getAssociatedTokenAddressSync(mint, payer.publicKey);
  const [contribution] = PublicKey.findProgramAddressSync(
    [Buffer.from("contribution"), market.toBuffer(), payer.publicKey.toBuffer()], LAUNCHPAD_ID
  );
  await provider.sendAndConfirm(
    new Transaction().add(createAssociatedTokenAccountInstruction(payer.publicKey, buyerToken, payer.publicKey, mint)), []
  );
  // The creator's ["fee_vault", creator] PDA (review 2026-11-01): the
  // launchpad credits the creator leg there, never to the wallet, and refuses
  // a trade that owes it without the vault (FeeVaultMissing, 6103).
  const [creatorFeeVault] = PublicKey.findProgramAddressSync(
    [Buffer.from("fee_vault"), payer.publicKey.toBuffer()], LAUNCHPAD_ID
  );
  const feeVaultRemaining = [{ pubkey: creatorFeeVault, isSigner: false, isWritable: true }];
  const buy = async (amtSol: number) => {
    await launchpad.methods
      .buy(new anchor.BN(sol(amtSol)), new anchor.BN(1), [])
      .accounts({
        config: lpConfig, market, vaultToken, vault: vaultAuth, user: payer.publicKey, userToken: buyerToken,
        treasury: TREASURY, creator: payer.publicKey, contribution, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
        // Existence probe — see quoteConfigPda. The v1 path refuses a quote market.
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
      .remainingAccounts(feeVaultRemaining)
      .rpc();
    console.log(`  ✓ buy ${amtSol} SOL`);
  };
  await buy(1.0);
  await buy(0.6);

  // one sell (half of a portion) for a two-sided trade history
  const bal = Number((await getAccount(connection, buyerToken)).amount);
  await launchpad.methods
    .sell(new anchor.BN(Math.floor(bal * 0.2)), new anchor.BN(0))
    .accounts({
      config: lpConfig, market, vaultToken, user: payer.publicKey, userToken: buyerToken,
      treasury: TREASURY, creator: payer.publicKey, tokenProgram: TOKEN_PROGRAM_ID,
      quoteConfig: quoteConfigPda(mint),
      // See the buy above — `mint` is required and not derivable.
      mint,
      bigRedVault: null,
    } as any)
    .remainingAccounts(feeVaultRemaining)
    .rpc();
  console.log("  ✓ sell 20%");

  const held = Number((await getAccount(connection, buyerToken)).amount);
  console.log(`\n✓ seeded. mint=${mintStr}`);
  console.log(`  buyer (${payer.publicKey.toBase58()}) holds ${(held / 1e6).toLocaleString()} ${TICKER}`);
  console.log("  the running indexer should now flip status→LIVE, write 3 trades, and price it on the next sweep.");
}

main()
  .catch((e) => { console.error("SEED FAILED:", e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
