/**
 * graduation-keeper.ts — push bonding curves that have reached the graduation
 * threshold through the on-chain graduate → init_pool → migrate sequence so
 * they cross from the curve to the DEX.
 *
 * This is the production trigger the app was missing: without it a curve that
 * hits GRADUATION_SOL_THRESHOLD (85 SOL) is permanently stranded — the
 * launchpad → DEX → Big Red loop is untestable through the product.
 *
 * It faithfully mirrors scripts/launchpad-e2e.ts (the proven localnet chain):
 * identical PDAs, identical account maps, identical method calls — via
 * @coral-xyz/anchor + the generated IDLs. graduate / init_pool / migrate are
 * all PERMISSIONLESS (fee-payer only, no program authority), so the keeper
 * just needs a funded keypair. graduate/migrate are byte-identical between the
 * original launchpad and the Big Red fork, so this works against either
 * deployed bytecode.
 *
 * SAFE BY DEFAULT: dry-run unless --execute is passed (mirrors
 * end-stale-streams.ts). Idempotent: reads on-chain state and skips any step
 * already done (already graduated / pool exists / already migrated), so it is
 * safe to run on a schedule or re-run after a partial failure.
 *
 * Usage:
 *   tsx scripts/graduation-keeper.ts                     # dry-run: report eligible LIVE launches
 *   tsx scripts/graduation-keeper.ts --execute           # graduate + migrate every eligible LIVE launch
 *   tsx scripts/graduation-keeper.ts --execute <mint>…   # target specific mints (skips the DB scan)
 *
 * Env:
 *   SOLANA_RPC_URL                    RPC (default http://127.0.0.1:8899; set the devnet URL for the beta)
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID      deployed launchpad program id; falls back to the IDL address
 *   NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID  deployed DEX program id; falls back to the IDL address
 *   GRADUATION_KEEPER_SECRET_KEY      keeper keypair — a JSON secret-key array, a base58 secret key,
 *                                     or a path to a keypair json. Defaults to ~/.config/solana/id.json
 *   GRADUATION_SOL_THRESHOLD_SOL      override the eligibility threshold in SOL (default 85, must match
 *                                     GRADUATION_SOL_THRESHOLD in the program's constants.rs)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as anchor from "@coral-xyz/anchor";
import { PrismaClient } from "@prisma/client";
import bs58 from "bs58";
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
} from "@solana/spl-token";

const repo = path.resolve(__dirname, "..");
const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
const THRESHOLD_LAMPORTS = Math.round(
  Number(process.env.GRADUATION_SOL_THRESHOLD_SOL ?? "85") * LAMPORTS_PER_SOL
);

const args = process.argv.slice(2);
const EXECUTE = args.includes("--execute");
const explicitMints = args.filter((a) => !a.startsWith("--"));

const connection = new Connection(RPC, "confirmed");
const prisma = new PrismaClient();

/** Load the keeper keypair from GRADUATION_KEEPER_SECRET_KEY (a JSON array, a
 *  base58 string, or a path to a keypair json) or ~/.config/solana/id.json. */
function loadKeeper(): Keypair {
  const raw = process.env.GRADUATION_KEEPER_SECRET_KEY?.trim();
  if (raw) {
    if (raw.startsWith("[")) {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
    }
    if (fs.existsSync(raw)) {
      return Keypair.fromSecretKey(
        Uint8Array.from(JSON.parse(fs.readFileSync(raw, "utf8")))
      );
    }
    return Keypair.fromSecretKey(bs58.decode(raw));
  }
  const fallback = path.join(os.homedir(), ".config/solana/id.json");
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(fallback, "utf8")))
  );
}

/** Read a generated IDL and override its `address` with the deployed program
 *  id (env-supplied when set) so the Program targets the real deployment —
 *  important for the Big Red in-place upgrade, where the fork runs at the
 *  ORIGINAL launchpad id, not its own declare_id. */
function loadIdl(file: string, envName: string): { idl: any; programId: PublicKey } {
  const idl = JSON.parse(fs.readFileSync(path.join(repo, "target/idl", file), "utf8"));
  const override = process.env[envName]?.trim();
  const programId = override ? new PublicKey(override) : new PublicKey(idl.address);
  idl.address = programId.toBase58();
  return { idl, programId };
}

async function main() {
  const payer = loadKeeper();
  // Use the IDL that matches the DEPLOYED launchpad: the Big Red fork only when
  // NEXT_PUBLIC_LAUNCHPAD_BIGRED=1 (same seam as the client), otherwise the
  // original. graduate/init_pool/migrate are identical between them, but the
  // IDL's `address` differs (the fork declares its own id), so picking the
  // wrong one derives PDAs under the wrong program unless an env id overrides.
  const useBigred =
    process.env.NEXT_PUBLIC_LAUNCHPAD_BIGRED === "1" &&
    fs.existsSync(path.join(repo, "target/idl/sigma_launchpad_bigred.json"));
  const launchpadIdlFile = useBigred
    ? "sigma_launchpad_bigred.json"
    : "sigma_launchpad.json";
  const { idl: launchpadIdl, programId: LAUNCHPAD_ID } = loadIdl(
    launchpadIdlFile,
    "NEXT_PUBLIC_SIGMA_PROGRAM_ID"
  );
  const { idl: dexIdl, programId: DEX_ID } = loadIdl(
    "sigma_dex.json",
    "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID"
  );

  console.log(`graduation-keeper ${EXECUTE ? "EXECUTE" : "DRY-RUN"}`);
  console.log("  RPC:       ", RPC);
  console.log("  Launchpad: ", LAUNCHPAD_ID.toBase58(), `(${launchpadIdlFile})`);
  console.log("  DEX:       ", DEX_ID.toBase58());
  console.log("  Keeper:    ", payer.publicKey.toBase58());
  console.log("  Threshold: ", THRESHOLD_LAMPORTS / LAMPORTS_PER_SOL, "SOL");
  const keeperBal = await connection.getBalance(payer.publicKey, "confirmed");
  console.log("  Keeper SOL:", keeperBal / LAMPORTS_PER_SOL);
  if (EXECUTE && keeperBal < LAMPORTS_PER_SOL / 20) {
    console.warn(
      "  ⚠ keeper balance is low; init_pool needs rent (~0.02 SOL/pool) + fees."
    );
  }

  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), {
    commitment: "confirmed",
  });
  anchor.setProvider(provider);
  const launchpad = new anchor.Program(launchpadIdl, provider);
  const dex = new anchor.Program(dexIdl, provider);
  const lpAccounts = launchpad.account as Record<
    string,
    { fetch: (pk: PublicKey) => Promise<any> }
  >;

  const [lpConfig] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    LAUNCHPAD_ID
  );
  const [dexConfig] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    DEX_ID
  );
  // graduate() enforces `treasury == config.platform_treasury` (address
  // constraint), so pass the configured treasury — NOT the keeper wallet.
  const lpCfg: any = await lpAccounts.config.fetch(lpConfig);
  const platformTreasury: PublicKey = lpCfg.platformTreasury;
  console.log("  Treasury:  ", platformTreasury.toBase58());

  // Candidate mints: explicit CLI list, else every LIVE/GRADUATED launch in the
  // DB (GRADUATED too, so a launch stuck mid-sequence — graduated on-chain but
  // migrate failed — still gets finished). On-chain checks below decide what
  // actually runs, so a stale DB status is harmless.
  let mints = explicitMints;
  if (mints.length === 0) {
    const rows = await prisma.tokenLaunch.findMany({
      where: { status: { in: ["LIVE", "GRADUATED"] } },
      select: { mint: true },
      orderBy: { createdAt: "asc" },
      take: 1000,
    });
    mints = rows.map((r) => r.mint);
  }
  console.log(`\n${mints.length} candidate launch(es) to check.\n`);

  let graduated = 0;
  let migrated = 0;
  let skipped = 0;
  let failed = 0;

  for (const mintStr of mints) {
    let mint: PublicKey;
    try {
      mint = new PublicKey(mintStr);
    } catch {
      console.log(`  ✗ ${mintStr}: not a valid mint, skipping`);
      failed++;
      continue;
    }
    const short = `${mintStr.slice(0, 8)}…`;

    const [market] = PublicKey.findProgramAddressSync(
      [Buffer.from("market"), mint.toBuffer()],
      LAUNCHPAD_ID
    );
    const [vaultToken] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), mint.toBuffer()],
      LAUNCHPAD_ID
    );
    const [vaultAuth] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), mint.toBuffer(), Buffer.from("auth")],
      LAUNCHPAD_ID
    );
    const [pool] = PublicKey.findProgramAddressSync(
      [Buffer.from("pool"), mint.toBuffer()],
      DEX_ID
    );
    const [lpMint] = PublicKey.findProgramAddressSync(
      [Buffer.from("lp_mint"), mint.toBuffer()],
      DEX_ID
    );
    const poolToken = getAssociatedTokenAddressSync(mint, pool, true);

    // Read on-chain market state — the authoritative signal (DB status lags).
    let m: any;
    try {
      m = await lpAccounts.market.fetch(market);
    } catch {
      console.log(`  · ${short}: no on-chain market yet, skipping`);
      skipped++;
      continue;
    }
    const isGraduated = !!m.status?.graduated;
    const isMigrated = !!m.migrated;
    const reserves = Number(m.realSolReserves ?? 0);

    if (isMigrated) {
      console.log(`  · ${short}: already migrated, nothing to do`);
      skipped++;
      continue;
    }
    if (!isGraduated && reserves < THRESHOLD_LAMPORTS) {
      console.log(
        `  · ${short}: not eligible (${(reserves / LAMPORTS_PER_SOL).toFixed(2)}/${
          THRESHOLD_LAMPORTS / LAMPORTS_PER_SOL
        } SOL)`
      );
      skipped++;
      continue;
    }

    const need = [
      !isGraduated ? "graduate" : null,
      "init_pool?",
      "migrate",
    ].filter(Boolean);
    console.log(
      `  → ${short}: eligible (${(reserves / LAMPORTS_PER_SOL).toFixed(2)} SOL) — ${need.join(
        " → "
      )}`
    );
    if (!EXECUTE) {
      graduated++;
      continue;
    }

    try {
      // 1. graduate (skip if already graduated on-chain).
      if (!isGraduated) {
        const sig = await launchpad.methods
          .graduate()
          .accounts({
            config: lpConfig,
            market,
            treasury: platformTreasury,
            signer: payer.publicKey,
          })
          .rpc();
        console.log(`     ✓ graduate ${sig}`);
        graduated++;
      }

      // 2. init DEX pool (skip if it already exists).
      if (!(await connection.getAccountInfo(pool))) {
        const sig = await dex.methods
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
        console.log(`     ✓ init_pool ${sig}`);
      } else {
        console.log(`     · pool already exists`);
      }

      // 3. migrate — launchpad CPIs into the DEX seed_pool, locks liquidity.
      const sig = await launchpad.methods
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
      console.log(`     ✓ migrate ${sig}`);
      migrated++;
    } catch (e) {
      failed++;
      console.error(`     ✗ ${short} failed:`, e instanceof Error ? e.message : e);
    }
  }

  console.log(
    `\nDone. graduated=${graduated} migrated=${migrated} skipped=${skipped} failed=${failed}` +
      (EXECUTE ? "" : "  (dry-run — re-run with --execute to act)")
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
