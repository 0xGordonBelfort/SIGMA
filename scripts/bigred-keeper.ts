/**
 * bigred-keeper.ts — fire Big Red's AUTO trigger on markets whose DEX pool has
 * reached the creator's target, the sidecar twin of scripts/graduation-keeper.ts.
 *
 * AUTO is PERMISSIONLESS on chain and TRIGGERED BY NOBODY: `execute_big_red`
 * fires the one-shot when the pool's reserves meet `target_sol` and the pot is
 * above the floor, but nothing on chain calls it — exactly as nothing on chain
 * calls `graduate`. /api/launchpad/cron/bigred is the hourly Vercel trigger;
 * this script is the same decision as a supervised loop (or a one-shot CLI) for
 * deployments without Vercel Cron, reading the SAME chain view and sending the
 * SAME instruction (src/lib/solana/programs.ts: readBigRedChainView,
 * buildExecuteBigRedInstruction) so the two cannot disagree about what fires.
 *
 * MANUAL fires are the creator's, from the dashboard. This never sends one.
 *
 * SAFE BY DEFAULT: dry-run unless --execute is passed. Idempotent: the AUTO
 * latch is on chain, so a fired market plans AUTO_ALREADY_FIRED and is skipped
 * on every later pass.
 *
 * Usage:
 *   tsx scripts/bigred-keeper.ts                      # dry-run: report AUTO-eligible markets
 *   tsx scripts/bigred-keeper.ts --execute            # fire every eligible market
 *   tsx scripts/bigred-keeper.ts --execute <mint>…    # target specific mints (skips the DB scan)
 *   tsx scripts/bigred-keeper.ts --execute --interval 300   # SIDECAR MODE: poll forever
 *
 * ── SIDECAR MODE (--interval), armed separately, for the graduation keeper's
 * reason: this process SIGNS TRANSACTIONS AND SPENDS SOL (ATA rent for the
 * creator's output accounts, fees), so `npm run sidecars` on a laptop must not
 * quietly start cranking buybacks. Three things must be true before a single
 * transaction is sent:
 *   1. BIGRED_KEEPER_ENABLED=1       — explicit opt-in, checked here
 *   2. --execute                      — the dry-run default
 *   3. BIGRED_KEEPER_SECRET_KEY set   — see loadKeeper(); in sidecar mode the
 *      ~/.config/solana/id.json fallback is REFUSED
 * Any one missing and the process explains which and exits.
 *
 * Env:
 *   SOLANA_RPC_URL                    RPC (default http://127.0.0.1:8899)
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID      deployed launchpad id; falls back to the IDL address
 *   NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID  deployed DEX id; falls back to the IDL address
 *   NEXT_PUBLIC_PLATFORM_TREASURY     only gates isSigmaConfigured(); falls back to the IDL address
 *   BIGRED_KEEPER_SECRET_KEY          keeper keypair — JSON secret-key array, base58, or a keypair
 *                                     path. Defaults to ~/.config/solana/id.json for a one-shot run.
 *   NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID
 *                                     [optional] Sigma's transfer hook. The hook is read FROM THE
 *                                     MINT; when set, a hooked mint gets the hook's accounts
 *                                     appended (both rows) and a foreign hook is refused.
 *
 * ── HOOKED MINTS. A marketing-allocation launch is Token-2022 with the
 * paper-hands hook. Its fire makes three hooked transfers from two source
 * owners (the pool, the Big Red vault), and BOTH rows must be forwarded or
 * LEG B's deposit fails inside the DEX (0xa261c2c0, measured in
 * tests/marketing-allocation.test.ts). appendBigRedFireHookAccounts does both.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import bs58 from "bs58";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

const repo = path.resolve(__dirname, "..");
const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";

const args = process.argv.slice(2);
const EXECUTE = args.includes("--execute");

/** Sidecar mode: poll every N seconds instead of running once and exiting. */
function parseInterval(): number | null {
  const i = args.indexOf("--interval");
  const raw = i >= 0 ? args[i + 1] : process.env.BIGRED_KEEPER_INTERVAL_SEC;
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 10) {
    console.error(
      `bigred-keeper: --interval must be a number >= 10 seconds (got ${JSON.stringify(raw)}). ` +
        `A pool's reserves do not move faster than that in a way a one-shot trigger cares about.`
    );
    process.exit(1);
  }
  return Math.round(n);
}
const INTERVAL_SEC = parseInterval();
const SIDECAR = INTERVAL_SEC !== null;

// `--interval 300` puts a bare "300" in argv; it is a flag value, not a mint.
const explicitMints = args.filter((a, i) => {
  if (a.startsWith("--")) return false;
  return args[i - 1] !== "--interval";
});

const connection = new Connection(RPC, "confirmed");
const prisma = new PrismaClient();

/** Load the keeper keypair from BIGRED_KEEPER_SECRET_KEY (a JSON array, a base58
 *  string, or a path to a keypair json) or ~/.config/solana/id.json. */
function loadKeeper(): Keypair {
  const raw = process.env.BIGRED_KEEPER_SECRET_KEY?.trim();
  if (raw) {
    if (raw.startsWith("[")) {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
    }
    if (fs.existsSync(raw)) {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(raw, "utf8"))));
    }
    return Keypair.fromSecretKey(bs58.decode(raw));
  }
  // A one-shot CLI run by a human may fall back to that human's own wallet. A
  // supervised loop may NOT — the graduation keeper's rule, for its reason.
  if (SIDECAR) {
    throw new Error(
      "BIGRED_KEEPER_SECRET_KEY is required in sidecar mode (--interval). " +
        "Refusing to fall back to ~/.config/solana/id.json: a supervised loop " +
        "must not sign with whichever personal wallet happens to be on the box. " +
        "Set it to a dedicated, funded keeper keypair."
    );
  }
  const fallback = path.join(os.homedir(), ".config/solana/id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(fallback, "utf8"))));
}

/** The program ids the client module reads from env at load. Default each to
 *  its IDL's address so a localnet run needs no .env, exactly as the graduation
 *  keeper's loadIdl() does — set BEFORE the module is imported. */
function pinProgramEnv(): void {
  const idlAddress = (file: string): string | null => {
    const p = path.join(repo, "target/idl", file);
    if (!fs.existsSync(p)) return null;
    return (JSON.parse(fs.readFileSync(p, "utf8")) as { address: string }).address;
  };
  if (!process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID?.trim()) {
    const a = idlAddress("sigma_launchpad.json");
    if (a) process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = a;
  }
  if (!process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID?.trim()) {
    const a = idlAddress("sigma_dex.json");
    if (a) process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID = a;
  }
  // isSigmaConfigured() also wants the treasury env; the builders here never
  // send it (execute_big_red takes the DEX treasury from the DEX Config), so
  // any valid pubkey satisfies the gate. The launchpad id is one.
  if (!process.env.NEXT_PUBLIC_PLATFORM_TREASURY?.trim() && process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID) {
    process.env.NEXT_PUBLIC_PLATFORM_TREASURY = process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID;
  }
}

/** Same figure as the dashboard's manual fire and the cron. */
const FIRE_COMPUTE_UNITS = 600_000;

async function main() {
  pinProgramEnv();
  // Imported AFTER the env is pinned: the module resolves its ids at load.
  const programs = await import("../src/lib/solana/programs");
  const { readMintTransferInfo } = await import("../src/lib/marketing/client/hookAccounts");
  const { isPaperhandsProgramConfigured } = await import("../src/lib/marketing/pda");
  const { appendGoldHookAccounts, isGoldHookProgram } = await import("../src/lib/gold/hookAccounts");
  const { deriveDexPool } = await import("../src/lib/solana/dexPrograms");
  const { describeBigRedBlocker } = programs;

  if (!programs.isBigRedConfigured()) {
    throw new Error(
      "The launchpad and DEX program ids are not configured and no IDL was found under target/idl — " +
        "set NEXT_PUBLIC_SIGMA_PROGRAM_ID and NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID, or `anchor build`."
    );
  }

  const payer = loadKeeper();
  console.log(`bigred-keeper ${EXECUTE ? "EXECUTE" : "DRY-RUN"}`);
  console.log("  RPC:       ", RPC);
  console.log("  Launchpad: ", programs.SIGMA_PROGRAM_ID.toBase58());
  console.log("  DEX:       ", programs.BIG_RED_DEX_PROGRAM_ID.toBase58());
  console.log("  Keeper:    ", payer.publicKey.toBase58());
  const keeperBal = await connection.getBalance(payer.publicKey, "confirmed");
  console.log("  Keeper SOL:", keeperBal / LAMPORTS_PER_SOL);
  if (EXECUTE && keeperBal < LAMPORTS_PER_SOL / 20) {
    console.warn("  ⚠ keeper balance is low; a fire creates up to four ATAs (~0.002 SOL each) + fees.");
  }

  // Candidates: explicit CLI list, else every launch the DB says opted into Big
  // Red and graduated, on Solana. The chain decides what actually fires.
  let mints = explicitMints;
  if (mints.length === 0) {
    const rows = await prisma.tokenLaunch.findMany({
      where: { bigRedButton: true, status: "GRADUATED", chain: "solana" },
      select: { mint: true },
      orderBy: { createdAt: "asc" },
      take: 1000,
    });
    mints = rows.map((r) => r.mint);
  }
  console.log(`\n${mints.length} candidate launch(es) to check.\n`);

  let eligible = 0;
  let fired = 0;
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

    let read: Awaited<ReturnType<typeof programs.readBigRedChainView>>;
    try {
      read = await programs.readBigRedChainView(connection, mint);
    } catch (e) {
      // INDETERMINATE — an RPC failure is not "not eligible". Skip and say why;
      // the next pass retries, and nothing has been sent on a guess.
      console.log(`  · ${short}: cannot read the chain, skipping — ${e instanceof Error ? e.message : e}`);
      skipped++;
      continue;
    }
    if (!read.ok) {
      console.log(`  · ${short}: ${read.reason}, skipping`);
      skipped++;
      continue;
    }
    const { view } = read;
    // ONE unit for the whole line. On a pool with a PoolQuote the DEX counts
    // `Pool.sol_reserves` in QUOTE BASE UNITS (sigma-dex state.rs), and
    // execute_big_red's threshold compares `target_sol` against that same
    // field — so the pot, the reserves and the target of a quote market are
    // all pair-asset units, scaled by the same decimals. This line used to
    // print the pot in quote units and the other two as "SOL" beside it.
    const unit = view.quote ? "quote units" : "SOL";
    const scale = view.quote ? 10 ** (view.quoteDecimals ?? 0) : LAMPORTS_PER_SOL;
    if (!view.plan.canAutoFire) {
      console.log(
        `  · ${short}: not eligible — ${view.plan.autoBlockers.map(describeBigRedBlocker).join(" ")} ` +
          `(pot ${(Number(view.plan.rawPot) / scale).toFixed(4)} ${unit}, reserves ${
            view.pool ? (Number(view.pool.solReserves) / scale).toFixed(2) : "—"
          } ${unit}, target ${(Number(view.state.targetSol) / scale).toFixed(2)} ${unit})`
      );
      skipped++;
      continue;
    }
    eligible++;

    // Which token program, and is there a hook? From the mint, before anything
    // is sent — a hooked fire without its accounts fails inside Token-2022.
    let info: Awaited<ReturnType<typeof readMintTransferInfo>>;
    try {
      info = await readMintTransferInfo(connection, mint);
    } catch (e) {
      console.log(`  · ${short}: cannot read the mint, skipping — ${e instanceof Error ? e.message : e}`);
      skipped++;
      continue;
    }
    const goldHooked = isGoldHookProgram(info.hookProgram);
    if (info.hookProgram && !info.hooked && !goldHooked) {
      console.log(
        `  · ${short}: foreign transfer hook ${info.hookProgram.toBase58()}` +
          (isPaperhandsProgramConfigured() ? "" : " (NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID unset)") +
          ` — refusing to fire`
      );
      skipped++;
      continue;
    }
    if (!view.dexConfig) {
      console.log(`  · ${short}: DEX config unreadable — cannot name the treasury, skipping`);
      skipped++;
      continue;
    }

    console.log(
      `  → ${short}: AUTO eligible — fire deploys ${(Number(view.plan.pot) / scale).toFixed(4)} ${unit} ` +
        `(split ${view.state.buybackBps / 100}/${100 - view.state.buybackBps / 100})${
          info.hooked ? " — Token-2022, paper-hands hook" : goldHooked ? " — Token-2022, Gold hook" : ""
        }`
    );
    if (!EXECUTE) continue;

    try {
      const creator = new PublicKey(view.market.creator);
      const ix = programs.buildExecuteBigRedInstruction({
        mint,
        creator,
        cranker: payer.publicKey,
        dexTreasury: new PublicKey(view.dexConfig.treasury),
        tokenProgram: info.tokenProgram,
        quote: view.quote,
      });
      if (info.hooked) {
        await programs.appendBigRedFireHookAccounts(connection, ix, {
          mint,
          creator,
          tokenProgram: info.tokenProgram,
        });
      } else if (goldHooked) {
        // The composite hook (every post-pivot launch): pool → creator for the
        // two swaps, Big Red vault → pool for the LP deposit (useSigma.executeBigRed).
        const [poolPda] = deriveDexPool(mint);
        const [bigRedVault] = programs.deriveBigRedVault(mint);
        appendGoldHookAccounts(ix, mint, poolPda, creator);
        appendGoldHookAccounts(ix, mint, bigRedVault, poolPda);
      }
      // A split market's record + team fee vault (DEX id) for the inner swaps
      // (review 2026-11-01). The creator's DEX vault is in the builder's tail.
      await programs.appendBigRedSplitKeys(connection, ix, mint);
      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: FIRE_COMPUTE_UNITS }),
        ix
      );
      const sig = await sendAndConfirmTransaction(connection, tx, [payer], { commitment: "confirmed" });
      console.log(`     ✓ execute_big_red (AUTO) ${sig}`);
      fired++;
    } catch (e) {
      failed++;
      console.error(`     ✗ ${short} failed:`, e instanceof Error ? e.message : e);
    }
  }

  console.log(
    `\nDone. eligible=${eligible} fired=${fired} skipped=${skipped} failed=${failed}` +
      (EXECUTE ? "" : "  (dry-run — re-run with --execute to act)")
  );
}

/**
 * Boot checks that must pass ONCE before a sidecar loop is allowed to sign.
 * Fatal rather than warnings: a keeper that starts, complains and loops doing
 * nothing is the same failure as no keeper, except it looks healthy in `ps`.
 */
async function preflight(): Promise<void> {
  if (process.env.BIGRED_KEEPER_ENABLED !== "1") {
    throw new Error(
      "BIGRED_KEEPER_ENABLED is not 1 — refusing to start the sidecar loop. " +
        "This process signs transactions and spends SOL, so it is opt-in per deployment."
    );
  }
  if (!EXECUTE) {
    throw new Error(
      "--interval was given without --execute. A dry-run loop would poll forever and never " +
        "fire anything, which is indistinguishable from a working keeper. Pass --execute."
    );
  }
  // Load the signing key HERE: a config error must fail on the first second,
  // loudly, once — not retry five times as a "transient pass failure".
  const keeper = loadKeeper();
  console.log(`bigred-keeper: signing as ${keeper.publicKey.toBase58()}`);
  const bal = await connection.getBalance(keeper.publicKey, "confirmed");
  console.log(`bigred-keeper: keeper balance ${(bal / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
  if (bal < LAMPORTS_PER_SOL / 20) {
    console.warn(`bigred-keeper: WARNING balance is low — fires create output ATAs and pay fees.`);
  }
  pinProgramEnv();
  const ids: Array<[string, string | undefined]> = [
    ["launchpad", process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID],
    ["dex", process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID],
  ];
  for (const [label, id] of ids) {
    if (!id) throw new Error(`${label} program id is unset and no IDL was found to default it from`);
    let pk: PublicKey;
    try {
      pk = new PublicKey(id);
    } catch {
      throw new Error(`${label} program id ${JSON.stringify(id)} is not a valid pubkey`);
    }
    const info = await connection.getAccountInfo(pk, "confirmed");
    if (!info) {
      throw new Error(
        `${label} program ${pk.toBase58()} does not exist on ${RPC}. The keeper would fail every ` +
          `transaction. Point SOLANA_RPC_URL at the cluster where it is actually deployed.`
      );
    }
    if (!info.executable) throw new Error(`${label} account ${pk.toBase58()} exists but is not executable`);
  }
  console.log(`bigred-keeper: preflight OK — polling every ${INTERVAL_SEC}s`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runForever(): Promise<void> {
  await preflight();
  // A pass failing must NOT kill the loop (a transient RPC error, one bad
  // launch); sustained failure is a real outage and exits for the supervisor.
  let consecutiveFailures = 0;
  for (;;) {
    try {
      await main();
      consecutiveFailures = 0;
    } catch (e) {
      consecutiveFailures += 1;
      console.error(`bigred-keeper: pass failed (${consecutiveFailures} in a row):`, e instanceof Error ? e.message : e);
      if (consecutiveFailures >= 5) {
        throw new Error(`5 consecutive failed passes — exiting so the supervisor restarts cleanly`);
      }
    }
    await sleep(INTERVAL_SEC! * 1000);
  }
}

(SIDECAR ? runForever() : main())
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
