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
 *   tsx scripts/graduation-keeper.ts --execute --interval 60   # SIDECAR MODE: poll forever
 *
 * ── SIDECAR MODE (--interval), and why it is armed separately ──
 * Without a trigger, a curve that reaches the threshold is stranded forever:
 * buy() never reads graduation_sol_threshold (the only reads in the crate are
 * the config init and inside graduate() itself), so crossing 85 SOL does
 * nothing at all on chain. This loop IS that missing trigger.
 *
 * It is deliberately NOT armed by adding it to run-sidecars.sh. This process
 * SIGNS TRANSACTIONS AND SPENDS SOL, so `npm run sidecars` on a teammate's
 * laptop must not quietly start submitting graduations. Three independent
 * things must all be true before a single transaction is sent:
 *   1. GRADUATION_KEEPER_ENABLED=1     — explicit opt-in, checked here
 *   2. --execute                        — the pre-existing dry-run default
 *   3. GRADUATION_KEEPER_SECRET_KEY set — see loadKeeper(); in sidecar mode the
 *      ~/.config/solana/id.json fallback is REFUSED, because a supervised
 *      background process silently signing with a human's personal wallet is
 *      not an acceptable default.
 * Any one missing and the process explains which and exits.
 *
 * Env:
 *   SOLANA_RPC_URL                    RPC (default http://127.0.0.1:8899; set the devnet URL for the beta)
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID      deployed launchpad program id; falls back to the IDL address
 *   NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID  deployed DEX program id; falls back to the IDL address
 *   GRADUATION_KEEPER_SECRET_KEY      keeper keypair — a JSON secret-key array, a base58 secret key,
 *                                     or a path to a keypair json. Defaults to ~/.config/solana/id.json
 *   GRADUATION_SOL_THRESHOLD_SOL      override the eligibility threshold in SOL (default 85, must match
 *                                     GRADUATION_SOL_THRESHOLD in the program's constants.rs)
 *   NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID
 *                                     [optional] Sigma's paper-hands transfer-hook program. The keeper
 *                                     reads a mint's hook FROM THE MINT (so an unset value can never
 *                                     drop the hook accounts); when set, a mint hooked by any OTHER
 *                                     program is refused before `graduate` lands on it.
 *
 * ── HOOKED MINTS (marketing-allocation launches) ──
 * A launch created with a Marketing Allocation is a Token-2022 mint carrying
 * the paper-hands transfer hook. `init_pool` then needs the pool ATA derived
 * under Token-2022, both instructions need `token_program` = Token-2022, and
 * `migrate` — which moves the vault's tokens to the pool through
 * `transfer_launch_token` — needs the hook's accounts appended as remaining
 * accounts or Token-2022 fails inside the CPI. The token program and the hook
 * are read from the mint account per market; a legacy mint takes the identical
 * path with the legacy program and no appended accounts, so nothing about an
 * existing launch changes. The mint is read BEFORE `graduate`, so a coin this
 * keeper cannot migrate is skipped whole rather than left Graduated-but-stuck.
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
  Transaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { classifyMarketDenomination } from "../src/lib/launchpad/quoteDenomination";
import { mintTransferInfoFromAccount } from "../src/lib/marketing/client/hookAccounts";
import { isPaperhandsProgramConfigured, paperhandsProgramId } from "../src/lib/marketing/pda";
import { goldProgramId, isGoldProgramConfigured } from "../src/lib/gold/pda";

const repo = path.resolve(__dirname, "..");
const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
const THRESHOLD_LAMPORTS = Math.round(
  Number(process.env.GRADUATION_SOL_THRESHOLD_SOL ?? "85") * LAMPORTS_PER_SOL
);

const args = process.argv.slice(2);
const EXECUTE = args.includes("--execute");

/** Sidecar mode: poll every N seconds instead of running once and exiting. */
function parseInterval(): number | null {
  const i = args.indexOf("--interval");
  const raw = i >= 0 ? args[i + 1] : process.env.GRADUATION_KEEPER_INTERVAL_SEC;
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 10) {
    console.error(
      `graduation-keeper: --interval must be a number >= 10 seconds (got ${JSON.stringify(raw)}). ` +
        `Polling faster than that just burns RPC quota — the curve is not going anywhere.`
    );
    process.exit(1);
  }
  return Math.round(n);
}
const INTERVAL_SEC = parseInterval();
const SIDECAR = INTERVAL_SEC !== null;

// `--interval 60` puts a bare "60" in argv; it is a flag value, not a mint.
const explicitMints = args.filter((a, i) => {
  if (a.startsWith("--")) return false;
  return args[i - 1] !== "--interval";
});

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
  // A one-shot CLI run by a human may fall back to that human's own wallet.
  // A supervised background loop may NOT: it would sign an unbounded number of
  // transactions with a personal key nobody chose for the job, and on a shared
  // machine the key it picks up depends on whose home directory it starts in.
  if (SIDECAR) {
    throw new Error(
      "GRADUATION_KEEPER_SECRET_KEY is required in sidecar mode (--interval). " +
        "Refusing to fall back to ~/.config/solana/id.json: a supervised loop " +
        "must not sign with whichever personal wallet happens to be on the box. " +
        "Set it to a dedicated, funded keeper keypair."
    );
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
  // ⚠️ THE FORK IS GONE — Phase C merged Big Red into sigma-launchpad itself
  // (2026-09-21). There is ONE launchpad IDL now, at ONE program id, so the
  // fork-vs-original selection this block used to do has no subject.
  //
  // It mattered while two crates existed: `graduate`/`init_pool`/`migrate` were
  // identical between them but the IDL's `address` differed, so picking the
  // wrong one derived PDAs under the wrong program. After the merge there is
  // nothing to pick and a stale `sigma_launchpad_bigred.json` left in target/
  // from a pre-merge build must NOT be preferred — it would point this keeper
  // at an id nothing is deployed at.
  const launchpadIdlFile = "sigma_launchpad.json";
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
    // ["creator_handoff", mint] — the fee-sharing handover record, if the
    // creator ever made one. `migrate` requires the address either way.
    const [creatorHandoff] = PublicKey.findProgramAddressSync(
      [Buffer.from("creator_handoff"), mint.toBuffer()],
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
    // `poolToken` is derived below, once the mint's token program is known —
    // a hooked launch mint is Token-2022 and its ATA lives under that program.

    // ── IS THIS A QUOTE MARKET? ───────────────────────────────────────────
    // ⚠️ THE KEEPER IS THE ONLY THING THAT GRADUATES A MARKET IN PRODUCTION.
    // `graduate` pays the protocol leg, and `migrate` moves the LP leg, in the
    // asset the market was PAIRED in. Passing nulls for a market that has a
    // QuoteConfig does not degrade gracefully — both instructions revert with
    // QuoteVaultMismatch, and a market that cannot be cranked is a market whose
    // curve proceeds are stuck. So resolve the leg from the chain, per market.
    //
    // ⚠️ AND A FAILURE TO ESTABLISH THAT IS NOT "SOL". This was a
    // `try { fetch(); …; } catch { /* No QuoteConfig => SOL-denominated */ }`,
    // which is true of exactly ONE of the ways the block could throw. An RPC
    // 429, a layout change, or a blockhash expiry on the ATA write that shared
    // the try all classified a QUOTE market as SOL — and the dry run took the
    // other side of a ternary inside that block, so it printed "QUOTE market"
    // while the execute run decided SOL. The two runs disagreed about what the
    // market IS, silently.
    //
    // classifyMarketDenomination answers "sol" ONLY on a definitive absence and
    // propagates everything else, so an indeterminate market lands in the
    // per-market catch below and is SKIPPED with its real error. Driven by
    // scripts/verify-keeper-quote-detection.ts, which is the only automated
    // coverage this file has.
    const [quoteConfigPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("quote"), mint.toBuffer()],
      LAUNCHPAD_ID
    );
    let quote: {
      marketQuoteVault: PublicKey;
      poolQuoteVault: PublicKey;
      quoteMint: PublicKey;
      quoteTokenProgram: PublicKey;
      treasuryQuote: PublicKey;
    } | null = null;
    try {
      const denom = await classifyMarketDenomination<PublicKey, { data: Buffer }>({
        quoteConfigPda,
        // `getAccountInfo` resolves null ONLY for an absent account and rejects
        // on transport failure, which is the contract the classifier needs.
        getAccountInfo: async (k) => await connection.getAccountInfo(k),
        // Decode via the Anchor coder, not by hand. A layout mismatch THROWS
        // and must — see the classifier's docblock.
        decodeQuoteConfig: (acct) =>
          launchpad.coder.accounts.decode("quoteConfig", acct.data) as {
            quoteMint: PublicKey;
            quoteTokenProgram: PublicKey;
          },
      });
      if (denom.kind === "quote") {
        const quoteMint = new PublicKey(denom.quoteMint);
        const quoteTokenProgram = new PublicKey(denom.quoteTokenProgram);
        const [marketQuoteVault] = PublicKey.findProgramAddressSync(
          [Buffer.from("quote_vault"), mint.toBuffer()],
          LAUNCHPAD_ID
        );
        const [poolQuoteVault] = PublicKey.findProgramAddressSync(
          [Buffer.from("pool_quote_vault"), mint.toBuffer()],
          DEX_ID
        );
        // ⚠️ DERIVED HERE, CREATED LATER. This is an ADDRESS, not a write.
        // See the create call further down: it now sits after the
        // already-migrated and threshold checks, because a write inside the
        // classification probe sent an ATA transaction per quote market per
        // pass — including for markets the very next lines skip — and any
        // failure of that write was read as "this is a SOL market".
        const treasuryQuote = getAssociatedTokenAddressSync(
          quoteMint,
          platformTreasury,
          true, // the treasury may be a PDA (a multisig vault)
          quoteTokenProgram
        );
        quote = {
          marketQuoteVault, poolQuoteVault, quoteMint, quoteTokenProgram, treasuryQuote,
        };
        console.log(`  · ${short}: QUOTE market — pair ${quoteMint.toBase58().slice(0, 8)}…`);
      }
    } catch (e) {
      // INDETERMINATE, which is not SOL. Skip it and say why — the next pass
      // retries, and nothing has been sent on a guess.
      console.log(
        `  · ${short}: cannot establish denomination, skipping — ${
          e instanceof Error ? e.message : e
        }`
      );
      skipped++;
      continue;
    }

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
    // A FIXED-RAISE PRESALE is not on the curve: its buy never decrements
    // real_token_reserves, and graduate's PresaleFixed branch requires only
    // total_contributed >= fixed_raise_target (lib.rs graduate). The curve's
    // sold-out and SOL-threshold tests below would skip it forever, leaving
    // claim_presale locked until someone hand-cranked it.
    const isPresaleFixed = !!m.launchMode?.presaleFixed;
    const presaleTarget = BigInt((m.fixedRaiseTarget ?? 0).toString());
    const presaleRaised = BigInt((m.totalContributed ?? 0).toString());

    if (isMigrated) {
      console.log(`  · ${short}: already migrated, nothing to do`);
      skipped++;
      continue;
    }
    // The threshold is the same u64 either way — `real_sol_reserves` counts
    // the MARKET'S asset. Only the label changes, and it has to: printing
    // "85.00 SOL" for 85,000 units of a 6-decimal pair asset is a made-up
    // number on an operator surface.
    const unit = quote ? "quote units" : "SOL";
    const scale = quote ? 1 : LAMPORTS_PER_SOL;
    if (!isGraduated && isPresaleFixed) {
      if (presaleTarget === 0n || presaleRaised < presaleTarget) {
        console.log(
          `  · ${short}: not eligible (presale ${(Number(presaleRaised) / scale).toFixed(2)}/${(
            Number(presaleTarget) / scale
          ).toFixed(2)} ${unit} raised)`
        );
        skipped++;
        continue;
      }
    } else if (!isGraduated && reserves < THRESHOLD_LAMPORTS) {
      console.log(
        `  · ${short}: not eligible (${(reserves / scale).toFixed(2)}/${
          THRESHOLD_LAMPORTS / scale
        } ${unit})`
      );
      skipped++;
      continue;
    }
    // Review 2026-11-01: `graduate` now also requires a SOLD-OUT curve
    // (real_token_reserves == 0, CurveNotSoldOut 6109). A market over the SOL
    // threshold with tokens left is refused on chain, so skip it here rather
    // than spend a transaction fee on a known revert.
    if (!isGraduated && !isPresaleFixed && BigInt((m.realTokenReserves ?? 0).toString()) > 0n) {
      console.log(`  · ${short}: not eligible (curve not sold out: ${m.realTokenReserves.toString()} raw tokens left)`);
      skipped++;
      continue;
    }

    // ── WHICH TOKEN PROGRAM, AND IS THERE A HOOK? Read from the mint, here,
    // before anything is sent. `graduate` moves no tokens and would land on a
    // mint the next two steps cannot handle; a coin left Graduated with no
    // pool is every holder's tokens frozen. Both facts are immutable on the
    // mint, and both come from the chain rather than env so a missing env var
    // cannot silently turn a hooked mint into "legacy, no hook".
    let tokenProgram: PublicKey;
    let hookProgram: PublicKey | null;
    try {
      const mintAcct = await connection.getAccountInfo(mint, "confirmed");
      if (!mintAcct) throw new Error("mint account not found");
      const info = mintTransferInfoFromAccount(mint, mintAcct); // throws NotAMintError on a non-token owner
      tokenProgram = info.tokenProgram;
      hookProgram = info.hookProgram;
    } catch (e) {
      console.log(
        `  · ${short}: cannot read the mint, skipping — ${e instanceof Error ? e.message : e}`
      );
      skipped++;
      continue;
    }
    if (
      hookProgram &&
      isPaperhandsProgramConfigured() &&
      !hookProgram.equals(paperhandsProgramId()) &&
      !(isGoldProgramConfigured() && hookProgram.equals(goldProgramId()))
    ) {
      // The DEX admits exactly Sigma's own two hooks (its PAPERHANDS_PROGRAM_ID
      // and GOLD_PROGRAM_ID pins — every post-pivot launch is Gold-hooked), so
      // `migrate` would fail inside seed_pool for any other — refuse BEFORE graduate.
      console.log(
        `  · ${short}: foreign transfer hook ${hookProgram.toBase58()} — refusing to graduate`
      );
      skipped++;
      continue;
    }
    const poolToken = getAssociatedTokenAddressSync(mint, pool, true, tokenProgram);

    const need = [
      !isGraduated ? "graduate" : null,
      "init_pool?",
      "migrate",
    ].filter(Boolean);
    console.log(
      `  → ${short}: eligible (${(reserves / scale).toFixed(2)} ${unit})${
        hookProgram ? " — Token-2022, transfer hook" : ""
      } — ${need.join(" → ")}`
    );
    if (!EXECUTE) {
      graduated++;
      continue;
    }

    try {
      // ── 0. The treasury's account in the pair asset, created ONCE, HERE. ──
      // `graduate` pays the protocol leg in the market's own asset and will not
      // create the destination itself: it is retryable, so a missing account is
      // a revert-and-retry rather than a fund trap, and the on-chain surface
      // stays free of an init the SOL path would never use. The keeper owns that
      // liveness. Idempotent — a no-op once it exists.
      //
      // ⚠️ AFTER THE SKIP CHECKS, NOT INSIDE THE DENOMINATION PROBE.
      // It used to sit in the probe, which meant an ATA transaction per quote
      // market PER PASS — including for markets `isMigrated` or the threshold
      // check skips two screens above — and, worse, a failure of that write was
      // caught by the probe's `catch` and read as "this is a SOL market". A
      // network write does not belong in a question.
      //
      // ⚠️ ONE DERIVATION, AND THE CREATE IS CHECKED AGAINST IT.
      // `quote.treasuryQuote` was derived at classification time. spl-token
      // 0.4.14's signature is (connection, payer, mint, owner, confirmOptions?,
      // programId?, associatedTokenProgramId?, allowOwnerOffCurve?) and this
      // call once passed `(…, undefined, undefined, quoteTokenProgram)`, so the
      // token program landed in associatedTokenProgramId and programId
      // defaulted. Both derivations were wrong, for a plain SPL mint as well as
      // Token-2022 (intended 8mfLwiQo…, derived Fz4LpfAG…). Assert agreement so
      // a future slot slip throws instead of creating an account elsewhere.
      if (quote) {
        const created = await createAssociatedTokenAccountIdempotent(
          connection,
          payer,
          quote.quoteMint,
          platformTreasury,
          undefined, // confirmOptions
          quote.quoteTokenProgram, // programId  ← the slot that was wrong
          undefined, // associatedTokenProgramId ← where it used to land
          true // allowOwnerOffCurve
        );
        if (!created.equals(quote.treasuryQuote)) {
          throw new Error(
            `treasury quote ATA mismatch: derived ${quote.treasuryQuote.toBase58()} ` +
              `but createAssociatedTokenAccountIdempotent returned ${created.toBase58()}. ` +
              `The argument slots disagree with the derivation — do not send ` +
              `graduate with either address.`
          );
        }
      }

      // 1. graduate (skip if already graduated on-chain).
      if (!isGraduated) {
        const sig = await launchpad.methods
          .graduate()
          .accountsPartial({
            config: lpConfig,
            market,
            treasury: platformTreasury,
            signer: payer.publicKey,
            // Phase I. `quote_config` is required and seeds-bound so Anchor
            // derives it; these four are Optional and must be STATED — null on
            // a SOL market, the market's own accounts on a quote market.
            marketQuoteVault: quote?.marketQuoteVault ?? null,
            treasuryQuote: quote?.treasuryQuote ?? null,
            quoteMint: quote?.quoteMint ?? null,
            quoteTokenProgram: quote?.quoteTokenProgram ?? null,
          } as any)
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
            tokenProgram,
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
      // Built as an instruction so a hooked mint's accounts can be appended
      // (`transfer_launch_token` forwards remaining_accounts into the
      // Token-2022 transfer); a legacy mint appends nothing and goes out as
      // the same single-instruction transaction `.rpc()` used to send.
      const migrateIx = await launchpad.methods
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
          tokenProgram,
          // Phase I. `quote_config` and `pool_quote` are required and
          // seeds-bound so Anchor derives them; these four are Optional and
          // must be STATED.
          marketQuoteVault: quote?.marketQuoteVault ?? null,
          poolQuoteVault: quote?.poolQuoteVault ?? null,
          quoteMint: quote?.quoteMint ?? null,
          quoteTokenProgram: quote?.quoteTokenProgram ?? null,
          // Rent for the PoolQuote + its vault, which `migrate` CPIs into
          // existence on a quote market. Unused on the SOL path.
          payer: payer.publicKey,
          systemProgram: SystemProgram.programId,
          // Migrate::treasury, APPENDED LAST (review 2026-11-01): the
          // migration-fee recipient, pinned to config.platform_treasury.
          treasury: platformTreasury,
          // Migrate::creator_handoff, APPENDED LAST (fee sharing): REQUIRED
          // on every migrate, handed over or not — the program reads whether
          // a record exists there and, when one does, seeds the pool with the
          // sharing config as its creator instead of the wallet. Seeds-bound,
          // so Anchor would derive it; STATED so a keeper built against an
          // older IDL fails here, loudly, rather than on chain.
          creatorHandoff,
        } as any)
        .instruction();
      if (hookProgram) {
        // The transfer inside migrate is vault_token → pool_token, authorised
        // by the vault authority PDA — the tuple the resolver reconstructs
        // the hook's Execute from (the same one the localnet suite passes).
        await addExtraAccountMetasForExecute(
          connection,
          migrateIx,
          hookProgram,
          vaultToken,
          mint,
          poolToken,
          vaultAuth,
          0n,
          "confirmed"
        );
      }
      const sig = await provider.sendAndConfirm(new Transaction().add(migrateIx), [payer]);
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

/**
 * Boot checks that must pass ONCE before a sidecar loop is allowed to sign.
 *
 * These are deliberately fatal rather than warnings. A keeper that starts,
 * logs a complaint and then loops forever doing nothing is the same failure
 * mode as having no keeper at all — except it looks healthy in `ps`.
 */
async function preflight(): Promise<void> {
  if (process.env.GRADUATION_KEEPER_ENABLED !== "1") {
    throw new Error(
      "GRADUATION_KEEPER_ENABLED is not 1 — refusing to start the sidecar loop. " +
        "This process signs transactions and spends SOL, so it is opt-in per " +
        "deployment rather than on by default for anyone who runs `npm run sidecars`."
    );
  }
  if (!EXECUTE) {
    throw new Error(
      "--interval was given without --execute. A dry-run loop would poll forever " +
        "and never graduate anything, which is indistinguishable from a working " +
        "keeper until someone checks why a curve is stuck. Pass --execute."
    );
  }

  // Load the signing key HERE, not lazily inside the first pass.
  //
  // Found by running the guard rather than reasoning about it: with the key
  // missing, loadKeeper() threw inside main(), which the loop treats as a
  // transient pass failure — so a plain misconfiguration retried five times
  // across five minutes and only then exited, logging as if the RPC were
  // flaky. A config error must fail on the first second, loudly, once.
  const keeper = loadKeeper();
  console.log(`graduation-keeper: signing as ${keeper.publicKey.toBase58()}`);
  const bal = await connection.getBalance(keeper.publicKey, "confirmed");
  console.log(`graduation-keeper: keeper balance ${(bal / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
  if (bal < LAMPORTS_PER_SOL / 20) {
    // Not fatal: a keeper can be topped up while running, and refusing to boot
    // over a low balance would mean a funded top-up never gets picked up.
    console.warn(
      `graduation-keeper: WARNING balance is low — init_pool needs ~0.02 SOL of ` +
        `rent per pool plus fees. Graduations will fail until it is topped up.`
    );
  }

  // Both programs must actually EXIST on whichever cluster SOLANA_RPC_URL names.
  // As of 2026-08-28 neither is deployed to mainnet — getAccountInfo returns
  // null there — so pointing this at mainnet would produce a loop whose every
  // transaction fails. Better to refuse at boot and say why.
  const ids: Array<[string, string | undefined]> = [
    ["launchpad", process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID],
    ["dex", process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID],
  ];
  for (const [label, id] of ids) {
    if (!id) continue; // loadIdl() falls back to the IDL address; not fatal here
    let pk: PublicKey;
    try {
      pk = new PublicKey(id);
    } catch {
      throw new Error(`${label} program id ${JSON.stringify(id)} is not a valid pubkey`);
    }
    const info = await connection.getAccountInfo(pk, "confirmed");
    if (!info) {
      throw new Error(
        `${label} program ${pk.toBase58()} does not exist on ${RPC}. ` +
          `The keeper would fail every transaction. Point SOLANA_RPC_URL at the ` +
          `cluster where it is actually deployed.`
      );
    }
    if (!info.executable) {
      throw new Error(`${label} account ${pk.toBase58()} exists but is not executable`);
    }
  }
  console.log(`graduation-keeper: preflight OK — polling every ${INTERVAL_SEC}s`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runForever(): Promise<void> {
  await preflight();

  // A pass failing must NOT kill the loop: the usual cause is a transient RPC
  // error or one bad launch, and dying would hand the problem to the
  // supervisor's restart backoff, turning a 2-second blip into a 30-second
  // outage. Config errors already threw in preflight(), above.
  let consecutiveFailures = 0;
  for (;;) {
    try {
      await main();
      consecutiveFailures = 0;
    } catch (e) {
      consecutiveFailures += 1;
      console.error(
        `graduation-keeper: pass failed (${consecutiveFailures} in a row):`,
        e instanceof Error ? e.message : e
      );
      // Sustained failure is a real outage, not a blip. Exit and let the
      // supervisor restart us from a clean process — which also re-runs
      // preflight, catching an endpoint that has since gone bad.
      if (consecutiveFailures >= 5) {
        throw new Error(
          `5 consecutive failed passes — exiting so the supervisor restarts cleanly`
        );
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
