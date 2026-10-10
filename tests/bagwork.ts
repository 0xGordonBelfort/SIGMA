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
 * ── THE BLOCKER IS GONE, AND WHAT REMOVED IT ──
 * ⚠️ THESE SPECS WERE PENDING, AND THE REASON WAS A DESIGN GAP, NOT A FIXTURE
 * GAP. Two blockers died in order. The FIRST was sigma-dex's unported
 * `seed_venue_pool`, needed to price a VENUE dollar-stable pool; that pool and
 * the `quote_usd_pool` account it fed were deleted when §4.6's floor moved onto
 * THE LAUNCH'S OWN RESERVES. `seed_venue_pool` is not a dependency of this file
 * and must not be ported for it.
 *
 * The SECOND was a consequence of the design that replaced it, measured on
 * chain rather than argued: the floor was ONE FIGURE IN DOLLARS plus an
 * authority-written registry naming which mint counted as a dollar. Native SOL
 * could never be a registered dollar, and `init_quote_config` admits 9-decimal
 * quote assets only, so EVERY launch the chain can create answered
 * `FloorQuoteNotStable` and the 20% wall could not be lifted on any of them.
 * §4.6's escape hatch was unreachable on 100% of launches, and the thirty-eight
 * specs below — nearly all of which read that floor — had no floor to read.
 *
 * ── THE SETTLED RULE THESE SPECS NOW RUN AGAINST: ONE FLOOR ──
 * The registry is deleted, and so is the second constant that briefly replaced
 * it. §4.6's wall applies to EVERY Bagwork launch, and the floor is ONE COMPILED
 * CONSTANT reached through a `match` on the launch's quote mint — not an
 * argument, not an account, not a feed:
 *   · SOL-quoted      → `FLOOR_SOL` = 10 SOL, in lamports. Compared DIRECTLY
 *                       against the pool's own reserve ratio: no conversion.
 *   · EVERYTHING ELSE → NO FLOOR AT ALL — USDC, an equity pair, any other mint.
 *                       `floor_for_quote` answers `None`, the reading is
 *                       `QuoteHasNoFloor`, and the wall therefore STANDS at
 *                       every bag size, refusing by its own name
 *                       (`FloorQuoteHasNoFloor`).
 *
 * ⚠️ A QUOTE WITH NO FLOOR IS THE STRICTEST CASE, NOT A GAP. A floor's only
 * power is to LIFT the wall, so an asset with no floor is an asset whose wall
 * never lifts. That is why deleting the former `FLOOR_QUOTE` (900 USDC) needed
 * no replacement: 900 USDC was 10 SOL × $90/SOL — a PRICE frozen into a deployed
 * program rather than a policy, drifting against the SOL floor the moment SOL
 * moves. A conversion is unavailable anyway: the floor is consulted inside a
 * Token-2022 transfer hook whose accounts come from the `ExtraAccountMetaList`
 * written once at `initialize`, so a hook cannot make a sender bring an oracle
 * update along, and the platform's only USD feed is a CoinGecko HTTP call no BPF
 * program can reach.
 *
 * A SOL-quoted launch is PRICEABLE, which is the whole unblock: the fixture
 * below needs no venue pool, no stable mint, no registry and no authority —
 * every account on the floor's path is a PDA of this launch's own mint — and
 * `fundAbove`/`fundBelow` drive both sides of the boundary for real.
 *
 * ── WHAT IS DRIVEN ON CHAIN HERE ──
 * FLOOR_SOL is driven end to end: above it the 20% wall binds, below it a whole
 * bag clips out in one movement, the valuation follows the pool down live, and
 * the INCLUSIVE EDGE is driven at the exact lamport — a bag the program values at
 * PRECISELY the floor it reports is walled, and the same wallet one token base
 * unit lighter is not (test_floor_solQuoted_theBoundaryIsInclusive_…).
 *
 * ── THE NON-NATIVE QUOTE IS NO LONGER DRIVEN HERE, AND THAT IS THE FIX
 *    LANDING (2026-10-05). READ THIS BEFORE LOOKING FOR THE SPEC THAT WENT ──
 * Until this round a Bagwork launch COULD be quoted in a 9-decimal mint, and
 * this file drove that launch end to end to prove the wall stood at 25%, 50%
 * and 100% of the bag with `FloorQuoteHasNoFloor`. That configuration was a
 * measured TRAP, not a feature: §4.6's relief was shut at every bag size for
 * every holder for the life of the launch, and nothing said so at creation —
 * holders found out on their first attempted exit.
 *
 * The founder's requirement was that the trap become IMPOSSIBLE TO HIT, "no
 * discovery by founder, creator, or trader", with "the unfloored configuration
 * cannot exist on chain". It now cannot: `create_launch_bagwork` creates a
 * `NativeQuoteLock` at ["quote_vault", mint], which is the exact address
 * `InitQuoteConfig.quote_vault` is Anchor-`init` on, so `init_quote_config`
 * fails inside the SYSTEM PROGRAM's `allocate` during `try_accounts` — before
 * any launchpad handler runs, for every quote asset, at every scale, for the
 * rest of that market's life.
 *
 * So the quote-market half of this file is now REFUSAL coverage rather than
 * BEHAVIOUR coverage, and the specs say which:
 *   · `test_floor_noQuoteOfAnyScaleCanBeCreatedOnABagworkLaunch_…` drives the
 *     lock for 6, 8 and 9 decimals and then shows the launch still priced in
 *     native SOL against the one floor there is.
 *   · the five `test_creation_…` specs drive the refusal with the launch mint
 *     named AND omitted, prove the lock is the mechanism rather than a branch,
 *     keep `QuoteScaleUnsupported`'s error map alive where it is still
 *     REACHABLE (a plain market), prove a PLAIN quote market still works — the
 *     whole point of scoping the refusal to Bagwork — and prove the trade-time
 *     gate's state is unconstructible.
 *
 * ⚠️ AND THE BRANCH COVERAGE THAT MOVED RATHER THAN VANISHED, NAMED HERE
 *    BECAUSE A SILENTLY REDUCED TEST SURFACE IS HOW THE ORIGINAL TRAP SURVIVED
 *    REVIEW. `FloorStatus::QuoteHasNoFloor` had its only ON-CHAIN exercise in
 * the deleted spec. It is pinned against `floor_decide` itself in
 * programs/sigma-bagwork/src/lib.rs `mod tests`, over every descriptor scale
 * and four bag sizes including `u64::MAX / 4`
 * (`a_non_sol_quote_asset_can_never_lift_the_wall_at_any_size`,
 * `every_path_without_a_usable_floor_is_named_and_leaves_the_wall_standing`,
 * `native_sol_is_the_only_quote_asset_with_a_floor`), alongside
 * `the_sol_floor_is_inclusive_at_exactly_ten_sol` and the two attacks the old
 * creator-supplied-decimals design permitted. What those units CANNOT reach is
 * named in the PENDING spec that stands where the deleted one did.
 *
 * The 6- and 8-decimal halves of the founder's pool-type matrix are unchanged
 * in outcome and only in error: a dollar stable's scale and an equity pair's
 * are still refused before they can reach the hook — on a Bagwork launch by
 * the lock, on every other launch by `init_quote_config`'s
 * `QuoteScaleUnsupported`.
 *
 * ── WHY THIS FILE TAKES MINUTES ──
 * Every `deploy` waits out SNIPE_FEE_WINDOW_SECONDS before the first buy (see
 * `deploy` for why that is load-bearing and not politeness), and four specs
 * drive a real 85-SOL graduation. ~6 minutes for 36 specs on a local validator.
 *
 * Run: LOCALNET_PORT=18899 SKIP_BUILD=1 ./scripts/test-localnet.sh tests/bagwork.ts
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
  calculateEpochFee,
  createAssociatedTokenAccountIdempotent,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMintInstruction,
  createMint,
  createInitializeTransferFeeConfigInstruction,
  createInitializeTransferHookInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
  getTransferFeeConfig,
  harvestWithheldTokensToMint,
} from "@solana/spl-token";
import { assert } from "chai";
import { readFileSync } from "fs";
import { join } from "path";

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
const connection = provider.connection;
/**
 * ⚠️ NO `anchor.setProvider`, AND NO `anchor.workspace` — A BUG FIX, NOT A STYLE
 * CHANGE, AND IT APPLIES EVEN THOUGH THE SUITE BELOW IS SKIPPED. Mocha executes
 * a file's MODULE BODY whether or not its specs run, so this block ran in every
 * full-suite run.
 *
 * `anchor.workspace` is a Proxy with a process-wide cache that binds each
 * Program to whatever provider `setProvider` left global at FIRST ACCESS. Every
 * test file is loaded before any test runs, so setting a custom provider here
 * and then touching the workspace handed this file's "confirmed" connection to
 * every later file's Programs. Measured: big-red.ts then sent transactions on
 * this connection while creating its token accounts on its own, and seventeen
 * of its specs died on `AccountNotInitialized (3012)` for an ATA it had just
 * created. The same note is on tests/bagwork-reflections.ts, at length.
 */
const idlOf = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "target", "idl", `${name}.json`), "utf8"));
const launchpad = new Program(idlOf("sigma_launchpad"), provider) as Program<any>;
const dex = new Program(idlOf("sigma_dex"), provider) as Program<any>;
const bagwork = new Program(idlOf("sigma_bagwork"), provider) as Program<any>;
type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;
const bwAccount = bagwork.account as unknown as Fetchable;

/**
 * `FloorStatus`'s variant names IN DECLARATION ORDER, read out of the IDL.
 *
 * ⚠️ WHY A NUMBER IS UNAVOIDABLE FOR ONE FIELD, AND WHY IT IS STILL NOT A MAGIC
 * NUMBER. `FloorQuote.status` is typed as the enum in the IDL, so Anchor decodes
 * it to a named variant and every assertion about a READING compares names
 * (`variantOf(q.status) === "quoteHasNoFloor"`). `BagworkConfig.floor_status` is
 * different: it is a stored `u8`, written with `status as u8`, so the account
 * decoder hands back a plain integer and there is no name to compare. Rather
 * than typing 5 into the spec, the index is looked up HERE, in the IDL the
 * program just built — so a renumbering of the enum moves these assertions with
 * it instead of silently passing against the wrong variant.
 *
 * This is sound for exactly the reason sigma-bagwork's state.rs gives: the
 * discriminants are required to stay SEQUENTIAL, because Borsh writes the
 * variant index while `as u8` writes the declared discriminant, and the stored
 * byte has to mean the same thing as the wire enum. The IDL carries the variant
 * ORDER, which under that rule IS the discriminant. If the two ever diverge, the
 * Rust unit test `the_stored_floor_status_byte_and_the_borsh_encoding_are_the_
 * same_number` fails first.
 *
 * ⚠️ LOOKED UP LAZILY, NOT AT MODULE LOAD, AND THAT IS THE SAME BUG CLASS THIS
 * FILE DOCUMENTS TWICE ELSEWHERE. Mocha executes every file's MODULE BODY before
 * running any spec, so a throw out here would not fail this file — it would fail
 * `"before all" hook in "{root}"` and skip EVERY spec in EVERY file. A missing or
 * renamed type must fail the spec that reads it and nobody else's.
 */
let floorStatusVariantsCache: string[] | null = null;
/** The stored `u8` for a named `FloorStatus` variant — from the IDL, never typed in. */
const floorStatusCode = (variant: string): number => {
  if (floorStatusVariantsCache === null) {
    const t = (idlOf("sigma_bagwork").types as any[]).find((x) => x.name === "FloorStatus");
    assert.isDefined(t, "binding: the IDL must carry a FloorStatus type");
    floorStatusVariantsCache = (t.type.variants as any[]).map((v) => v.name as string);
  }
  const i = floorStatusVariantsCache.indexOf(variant);
  assert.isTrue(
    i >= 0,
    `binding: FloorStatus has no variant "${variant}" — the IDL declares ${floorStatusVariantsCache.join(", ")}`
  );
  return i;
};

// ── The spec's numbers (BagworkSpec.t.sol) ──────────────────────────────────
const BPS = 10_000n;
const MAX_TAX_BPS = 300;
const HARD_WALL_BPS = 2_000n;
const SOFT_LINE_BPS = 500n;
const QUOTE_IN = BigInt(LAMPORTS_PER_SOL); // 1 SOL — "units are the venue's quote"
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const DECIMALS = 6; // mirrors TOKEN_DECIMALS
const ACC_PRECISION = 1n << 64n; // mirrors sigma-bagwork::ACC_PRECISION

// ── §4.6's ONE FLOOR ────────────────────────────────────────────────────────
//
// ⚠️ NOTHING HERE IS A DOLLAR ANY MORE, AND THERE IS NO SECOND FLOOR TO STATE.
// The former `FLOOR_USD = 1_000_000_000n` ("$1,000.00 in micro-dollars") went
// with the dollar basis, and the `FLOOR_QUOTE = 900_000_000` that briefly
// replaced it (900 USDC) went with the second leg: there is no rate inside the
// program, no micro-dollar on any path, and no floor for any asset but native
// SOL. A `Priced` bag is valued in LAMPORTS and in nothing else, which is what
// `FloorQuote.unit` reports — `NativeSol` on every priced reading there can be,
// `None` on every reading measured against no floor at all.
//
// ⚠️ ALMOST NOTHING HERE TREATS THE FLOOR AS A CONSTANT — IT IS READ OFF THE
// PROGRAM. `quote_holdings` returns the floor it applied, in the same base units
// as the value, precisely so a caller never has to know which constant did the
// work. `deploy` reads it once per launch into `floorLamports`, every bag size
// below is a FRACTION OF THAT (`floors`), and `floorOf` re-reads it on every
// assertion. The ONE figure stated outright is the next one, and it is stated so
// the specs pin the founder's DECISION rather than merely "whatever the program
// currently says".
/**
 * §4.6's SOL floor, IN LAMPORTS — the one product number this file states.
 *
 * ⚠️ BOUND TWICE, AT BUILD TIME AND AT RUN TIME. Belt and braces, and neither
 * belt is the other's spare: they fail at different moments, for different
 * reasons, and each one passes the case the other catches.
 *
 *   · BUILD TIME — the `// mirrors` annotation below.
 *     scripts/verify-test-constants.ts resolves `sigma-bagwork::FLOOR_SOL`
 *     (`10 * LAMPORTS_PER_SOL`, programs/sigma-bagwork/src/constants.rs) and
 *     FAILS if this literal has drifted from it. That check needs no validator,
 *     no toolchain and no deploy — it compares two source files in
 *     milliseconds — so an edit to the Rust constant breaks the commit that
 *     makes it, rather than waiting for whenever somebody next spends six
 *     minutes on a localnet run. The former `// local` marking opted this number
 *     out of that check — the same blind spot the gate was written for, where a
 *     stale `CREATOR_FEE_BPS` sat in `tests/big-red.ts` for weeks looking exactly
 *     like a right one because nothing compared it to anything.
 *   · RUN TIME — the assertion in `test_floor_solQuoted_…` below, against the
 *     floor the program REPORTS in `FloorQuote.floor`. That is the part no
 *     source comparison can do: it proves the floor PATH actually applies this
 *     constant on chain. A `floor_for_quote` that took the wrong `match` arm, a
 *     unit mix-up between lamports and the reserve ratio, or a stale `.so` in
 *     target/deploy all keep the two source files in perfect agreement and fail
 *     only here.
 *
 * Mirrorable only since the gate learned to strip `_` INSIDE NUMERIC LITERALS
 * rather than across the whole expression. While it did the latter,
 * `10 * LAMPORTS_PER_SOL` normalised to `10 * LAMPORTSPERSOL`, resolved to
 * nothing, and the gate failed the ANNOTATION without ever comparing the two
 * numbers — so the honest marking at the time was `// local`.
 */
const FLOOR_SOL = 10_000_000_000; // mirrors sigma-bagwork::FLOOR_SOL
/**
 * The same floor in WHOLE SOL, DERIVED — so the product figure is typed ONCE,
 * above, where the gate can see it. This exists for readability in assertion
 * messages; it is not an independent number, which is why it needs no `mirrors`
 * or `local` marking of its own.
 */
const FLOOR_SOL_IN_WHOLE_SOL = FLOOR_SOL / LAMPORTS_PER_SOL;
/** The ONLY quote-asset scale `init_quote_config` admits. Native SOL's, and the one `floor_decide` cross-checks. */
const QUOTE_DECIMALS_SUPPORTED = 9; // mirrors sigma-launchpad::QUOTE_DECIMALS_SUPPORTED
/**
 * The two OTHER real scales, and why both are literals rather than mirrors.
 *
 * ⚠️ NEITHER IS A PROGRAM CONSTANT ANY MORE, AND THAT IS THE DELETION WORKING.
 * `USDC_DECIMALS` was a `pub const` in sigma-bagwork while a dollar-quoted
 * launch had a floor of its own; it went with `FLOOR_QUOTE`, because the program
 * no longer needs to know which mint is a dollar — every asset but native SOL is
 * handled by the SAME branch (`floor_for_quote` → `None`) and needs no name, no
 * decimals and no constant. So these two numbers are NOT mirrors of anything:
 * they are the scales REAL quote assets carry in the world (6 for dollar
 * stables, 8 for tokenised equity — the two sigma-bagwork's constants.rs calls
 * out by name in prose), used here only to build the mints the launchpad must
 * REFUSE. A mirror annotation would be a lie; `// local` is the truth.
 */
const DOLLAR_STABLE_DECIMALS = 6; // local — a real-world scale, not a program constant: see above
const EQUITY_QUOTE_DECIMALS = 8; // local — a real-world scale, not a program constant: see above

// ── Fixtures. Test-only numbers, not product numbers. ───────────────────────
// The two STABLE_*_SEED numbers that stood here seeded a VENUE dollar-stable
// pool at $3,000/SOL. Both are gone with that pool: the floor no longer reads
// any pool but this launch's own, so there is no venue rate to fix and no
// dollar to convert into. Bag sizes below are stated in LAMPORTS, as multiples
// of the floor the program reports.
//
// The WHALE still buys 40 SOL of the 30-SOL curve before the first floor-sized
// bag exists: one 20% sale of that bag moves the curve's spot more than 30%
// (I31), which a validator without a clock has to manage in a single window.
const WHALE_BUY = 40n * BigInt(LAMPORTS_PER_SOL); // local — the whale's seed buy, a fixture size
/**
 * What `aliceFunded` spends so ALICE lands ABOVE the floor on a fresh curve.
 *
 * ⚠️ NOT A ROUND NUMBER PICKED FOR LOOKS. On the curve's own constants a buy of
 * `q` into virtual reserves `(Q, T)` leaves a bag worth `Q·(r² − r)` where
 * `r = 1 + q/Q`, so clearing a floor of `Q/3` needs `r ≥ 1.264` — about 7.9 SOL
 * before fees against `INIT_VIRTUAL_SOL = 30 SOL` and `FLOOR_SOL = 10 SOL`.
 * 12 SOL clears it with roughly 60% of headroom, which is what lets the specs
 * that sell 20% off the bag STAY above the floor for their next assertion.
 * `aliceFunded` asserts the outcome against the program rather than trusting
 * this number, so an arithmetic change here fails loudly instead of silently.
 */
const FLOOR_BUY = 12n * BigInt(LAMPORTS_PER_SOL); // local — sized against the curve, see above
/** Past SNIPE_FEE_WINDOW_SECONDS (3). See `deploy`. */
const SNIPE_WINDOW_WAIT_MS = 4_200; // local — wall-clock, not a program constant
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Actors ──────────────────────────────────────────────────────────────────
const keeper = Keypair.generate();
/**
 * ⚠️ `let`, NOT `const`, AND THAT IS A FULL-RUN BUG FIX RATHER THAN A STYLE
 * CHANGE — IT BECAME REACHABLE THE MOMENT THIS SUITE STOPPED BEING SKIPPED.
 * Both launchpad and DEX `Config` are SINGLETONS claimed by whichever file gets
 * there first, and both fee recipients are address-pinned to the live config:
 * `Buy.treasury` carries `address = config.platform_treasury` and the DEX's
 * `Swap.treasury` carries `address = config.treasury`, specifically so a trader
 * cannot redirect a fee. A hard-coded random treasury here therefore makes
 * EVERY buy and sell in this file fail `ConstraintAddress` whenever another
 * suite claimed the singleton first — which is exactly what
 * tests/bagwork-reflections.ts measured and documents at length ("the whole
 * fixture died in a seven-file run while passing on its own"). While this file
 * was `describe.skip`ped nothing here ran, so the same latent bug could not
 * show. Overwritten from the live configs in `fixture()`; every helper reads
 * them at call time.
 */
let treasury = Keypair.generate().publicKey;
let dexTreasury = Keypair.generate().publicKey;
const CREATOR = Keypair.generate();
const ALICE = Keypair.generate();
const BOB = Keypair.generate();
const CAROL = Keypair.generate();
const WHALE = Keypair.generate();
const GRADUATOR = Keypair.generate();
/** Buys, then has a row opened on it by somebody else — or tries to have one. */
const VICTIM = Keypair.generate();
/** Holds nothing, wants nothing, and pays rent to wall a stranger's wallet. */
const STRANGER = Keypair.generate();
const ACTORS = [CREATOR, ALICE, BOB, CAROL, WHALE, GRADUATOR, VICTIM, STRANGER];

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
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], launchpad.programId);
// ── Phase I quote markets. Used only by the `test_creation_…` specs, which
//    drive the REFUSAL of a quote asset on a Bagwork launch and the continued
//    acceptance of one on a plain launch. EVERY Bagwork launch in this file is
//    SOL-quoted, and now necessarily so: native SOL is the only quote asset
//    §4.6 has a floor for, and the native-SOL quote lock makes it the only one
//    a Bagwork market can have.
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], launchpad.programId);
/**
 * ["quote_vault", mint] — and on a BAGWORK launch this address does not hold a
 * token account at all. It holds the `NativeQuoteLock` that
 * `create_launch_bagwork` creates, whose only job is to occupy the address
 * `InitQuoteConfig.quote_vault` is Anchor `init` on. Same derivation either
 * way, which is the whole mechanism — see
 * `test_creation_theRefusalIsTheAccountModel_notABranch_andTheLockIsWhereItLives`.
 */
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()], launchpad.programId);
const bigRedQuoteVaultPda = (mint: PublicKey) =>
  pda([seed("bigred_vault"), mint.toBuffer()], launchpad.programId);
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
let graduated = false;
let whaleSeeded = false;
let taxBpsLive = 0;
/**
 * THE FLOOR THIS LAUNCH IS JUDGED BY, AS THE PROGRAM REPORTS IT. Read once per
 * launch by `deploy`, in the launch's own unit. Every bag size below is a
 * fraction of this (`floors`), so no spec carries a floor figure of its own.
 */
let floorLamports = 0n;

/* ── The binding ─────────────────────────────────────────────────────────── */

/** Deploy a fresh Bagwork market with CREATOR at `taxBps`. Rejects above 300. */
async function deploy(taxBps: number) {
  const mintKp = Keypair.generate();
  const m = mintKp.publicKey;
  const market = marketPda(m);
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen);
  const create = (launchpad.methods as any)
    // ⚠️ FOUR ARGUMENTS, NOT FIVE. `stable_decimals` is gone: the oracle fix
    // removed the creator-supplied u8 (decimals are read off the quote mint on
    // chain), and `quote_usd_pool` is gone from the accounts below with it.
    .createLaunchBagwork({ fairLaunch: {} }, Array(32).fill(0), 0, taxBps)
    .accountsPartial({
      config: lpConfig(),
      market,
      mint: m,
      vaultToken: vaultTokenPda(m),
      vault: vaultAuthPda(m),
      creator: CREATOR.publicKey,
      bigRedState: bigRedStatePda(m),
      bagworkConfig: bagworkConfigPda(m),
      extraAccountMetaList: extraMetasPda(m),
      accumulatorAuthority: accumAuthPda(m),
      accumulatorVault: ata(m, accumAuthPda(m)),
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
  // ⚠️ PAST THE SNIPE WINDOW BEFORE ANY BUY, AND THIS IS LOAD-BEARING TWICE.
  // S1 charges a DECAYING fee on the first SNIPE_FEE_WINDOW_SECONDS of a
  // market — 9,900 bps at the open, halving each second — cut from the gross
  // BEFORE the curve sees it. Two specs here compare one deploy's accumulator
  // or platform fee against another's (`test_tax_isLinearInRate`,
  // `test_platformFee_isIndependentOfTheTax`), and a buy that lands one second
  // later than its twin pays a different fee on a different gross: the ratio
  // breaks for a reason that has nothing to do with the tax. The floor
  // arithmetic is worse off still — a 99% cut on the input buys almost no
  // tokens, so no bag could be sized against the floor at all. tests/big-red.ts
  // waits the same way for the same reason; neither suite can warp a clock.
  await sleep(SNIPE_WINDOW_WAIT_MS);

  // ⚠️ THE FLOOR IS TAKEN FROM THE PROGRAM, NOT TYPED INTO THIS FILE, AND IT IS
  // AVAILABLE THE INSTANT THE LAUNCH EXISTS. `quote_holdings` takes the balance
  // to value as an ARGUMENT and reads the price off the launch's own virtual
  // reserves, which `create_launch_bagwork` seeded at `INIT_VIRTUAL_SOL` /
  // `INIT_VIRTUAL_TOKEN` — so one unit is enough to make the reading `Priced`
  // and the floor it names is the launch's real floor before anyone has traded.
  const q = await (bagwork.methods as any)
    .quoteHoldings(new BN(1))
    .accountsPartial({
      config: bagworkConfigPda(m),
      market,
      pool: poolPda(m),
      quoteConfig: quoteConfigPda(m),
      poolQuote: pda([seed("pool_quote"), m.toBuffer()], dex.programId),
    })
    .view();
  assert.equal(variantOf(q.status), "priced", "binding: a fresh SOL-quoted launch must be priceable");
  assert.equal(variantOf(q.unit), "nativeSol", "binding: and quoted in native SOL");
  floorLamports = big(q.floor);
  assert.isTrue(floorLamports > 0n, "binding: the program must report a positive floor");
}

async function tryDeploy(taxBps: number) {
  try {
    await deploy(taxBps);
    return true;
  } catch {
    return false;
  }
}

/* ── NAMING A LAUNCH'S QUOTE ASSET — A REFUSAL ON EVERY BAGWORK MARKET ────── */
/**
 * Attempt `init_quote_config` on a launch. Returns the attempt rather than
 * throwing, so a spec can name the refusal as well as assert the success.
 *
 * ⚠️ BEFORE ANY FUNDS, OR NOT AT ALL — which is why this is called straight
 * after a deploy and never after a buy. `init_quote_config` require!s
 * `real_sol_reserves == 0` and three other accumulators at zero, because
 * switching denomination mid-curve would reinterpret 30_000_000_000 lamports
 * as 30_000_000_000 quote base units: a 100,000x revaluation of a live market.
 * That gate is one of SEVEN in this handler that a BAGWORK market can no longer
 * reach at all — see below.
 *
 * ⚠️ ON A BAGWORK MARKET THIS ALWAYS FAILS, AND IT FAILS IN THE SYSTEM PROGRAM
 *    RATHER THAN IN A LAUNCHPAD BRANCH. `create_launch_bagwork` creates a
 * `NativeQuoteLock` at ["quote_vault", mint] — the address the `quoteVault`
 * slot below is Anchor `init` on — so the generated `init` reaches
 * `system_program::allocate` on an account that already holds DATA under a
 * NON-SYSTEM OWNER and is refused `AccountAlreadyInUse` (custom program error
 * 0x0, logged "Allocate: account … already in use") during `try_accounts`.
 * None of the handler's own gates runs, so none of their errors can be
 * asserted on a Bagwork market any more. The specs below pin what the chain
 * ACTUALLY returns and say where the enforcement lives.
 *
 * ⚠️ `opts.nameLaunchMint` PUTS THE LAUNCH MINT IN THE REMAINING ACCOUNTS. It
 * is how `refuse_unfloored_bagwork_quote` — the launchpad's LAYER 3,
 * belt-and-braces clause — would read "is this a Bagwork launch" at all, since
 * `InitQuoteConfig` does not name the launch mint and cannot be made to (that
 * instruction is live at the deployed commit, so verify-deployed-idl-parity §B
 * freezes its account list). It is kept as an OPTION rather than deleted
 * precisely so the specs can prove the refusal is identical with the mint named
 * and with it omitted: an omitting caller used to slip through, and that is the
 * defect this round closed. The same route `refuse_gold_mint_if_passed` takes
 * in this very instruction, and the one tests/gold.ts uses to drive
 * `GoldQuoteMarketUnsupported` on a plain market.
 */
async function initQuoteConfigError(
  quoteMint: PublicKey,
  opts: { launchMint?: PublicKey; creator?: Keypair; nameLaunchMint?: boolean } = {}
): Promise<Attempt> {
  const m = opts.launchMint ?? mint;
  const creator = opts.creator ?? CREATOR;
  try {
    await (launchpad.methods as any)
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(m),
        quoteMint,
        quoteConfig: quoteConfigPda(m),
        quoteVault: quoteVaultPda(m),
        bigRedQuoteVault: bigRedQuoteVaultPda(m),
        bigRedVault: bigRedVaultPda(m),
        creator: creator.publicKey,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(
        opts.nameLaunchMint ? [{ pubkey: m, isSigner: false, isWritable: false }] : []
      )
      .signers([creator])
      .rpc();
    return { ok: true, err: "" };
  } catch (e: any) {
    return { ok: false, err: errText(e) };
  }
}

/**
 * A PLAIN, NON-BAGWORK launch — a legacy-SPL mint with no transfer hook and no
 * transfer fee, created through `create_launch`.
 *
 * ⚠️ IT EXISTS FOR THE SPECS THAT ARE THE POINT OF THE WHOLE DESIGN.
 * The founder's decision was to refuse a BAGWORK launch on an unfloored quote,
 * NOT to blanket-refuse `init_quote_config`: §4.6's floor only matters where
 * there is a 20% hard wall to lift, and a plain quote market has no wall at
 * all. A blanket refusal — or a native-SOL quote lock funded for every launch
 * rather than only for Bagwork ones — would have deleted the quote-market
 * feature and taken the twenty passing quote-market specs in tests/big-red.ts,
 * tests/launch-referral.ts and tests/gold.ts with it. This helper lets three
 * specs here prove the scoping ON CHAIN, in this file, rather than relying on
 * those files still being green somewhere else: the plain market that still
 * gets a QuoteConfig, the scale gate that still names the scale where it is
 * reachable, and the absence of a quote lock at a plain launch's own
 * ["quote_vault", mint].
 */
async function createPlainLaunch(creator: Keypair): Promise<PublicKey> {
  const mintKp = Keypair.generate();
  await (launchpad.methods as any)
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0), 0)
    .accountsPartial({
      config: lpConfig(),
      market: marketPda(mintKp.publicKey),
      mint: mintKp.publicKey,
      vaultToken: vaultTokenPda(mintKp.publicKey),
      vault: vaultAuthPda(mintKp.publicKey),
      creator: creator.publicKey,
      bigRedState: bigRedStatePda(mintKp.publicKey),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([creator, mintKp])
    .rpc();
  return mintKp.publicKey;
}

/** `create_launch_bagwork` on an EXISTING market — the attempt, so a spec can name the refusal. */
async function createLaunchBagworkOnExistingMarket(m: PublicKey, taxBps: number): Promise<Attempt> {
  try {
    await (launchpad.methods as any)
      .createLaunchBagwork({ fairLaunch: {} }, Array(32).fill(0), 0, taxBps)
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(m),
        mint: m,
        vaultToken: vaultTokenPda(m),
        vault: vaultAuthPda(m),
        creator: CREATOR.publicKey,
        bigRedState: bigRedStatePda(m),
        bagworkConfig: bagworkConfigPda(m),
        extraAccountMetaList: extraMetasPda(m),
        accumulatorAuthority: accumAuthPda(m),
        accumulatorVault: ata(m, accumAuthPda(m)),
        bagworkProgram: bagwork.programId,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([CREATOR])
      .rpc();
    return { ok: true, err: "" };
  } catch (e: any) {
    return { ok: false, err: errText(e) };
  }
}
/**
 * A FRESH QUOTE ASSET of `quoteDecimals`, with the creator's receiving account
 * already open.
 *
 * ⚠️ WHAT THIS USED TO BE PART OF, AND WHY THE REST OF IT IS GONE. This was the
 * tail of `deployQuoted`, which deployed a Bagwork launch and then ASSERTED the
 * launchpad admitted a 9-decimal quote for it. That assertion is now a false
 * statement about the program: a Bagwork launch cannot be given a quote asset at
 * any scale (the native-SOL quote lock). The mint-building half survives because
 * the refusal specs still need a real, non-hazardous, launchpad-plausible quote
 * asset to be refused WITH — one the chain would genuinely have accepted on any
 * other launch, so the refusal is measured against a live counterfactual rather
 * than a malformed account.
 *
 * The creator's ATA is opened here for the same reason `init_quote_config`
 * opens the curve's and Big Red's quote vaults itself: the creator's fee leg is
 * paid in the PAIR ASSET, and theirs is the one account that instruction cannot
 * create. A refusal does not need it — but the PLAIN-market spec, which must
 * genuinely succeed, does, and both go through this helper so the two attempts
 * differ in nothing but the launch they name.
 */
async function freshQuoteAsset(quoteDecimals: number, creator: PublicKey = CREATOR.publicKey): Promise<PublicKey> {
  const quoteMint = await createMint(
    connection, (provider.wallet as any).payer, provider.wallet.publicKey, null,
    quoteDecimals, undefined, { commitment: "confirmed" }, TOKEN_PROGRAM_ID
  );
  await createAssociatedTokenAccountIdempotent(
    connection, (provider.wallet as any).payer, quoteMint, creator,
    { commitment: "confirmed" }, TOKEN_PROGRAM_ID
  );
  return quoteMint;
}

/**
 * `create_launch` — the PLAIN launch instruction — on a Token-2022 mint that is
 * ALREADY INITIALIZED WITH SIGMA-BAGWORK'S TRANSFER HOOK. Returns the attempt.
 *
 * ⚠️ THIS EXISTS TO MEASURE THE ONE CONFIGURATION THE LAUNCHPAD'S OWN DOCBLOCK
 *    CLAIMS ITS LAYER-3 CLAUSE COVERS, AND THE ANSWER IS THAT THE
 *    CONFIGURATION CANNOT EXIST. `refuse_unfloored_bagwork_quote` says it is
 * kept for "a Bagwork-HOOKED mint launched through plain `create_launch`",
 * which would be a market with a Bagwork hook and NO quote lock. But
 * `CreateLaunch.mint` is Anchor `init`, so the mint must be brought into
 * existence BY that instruction — and a mint already carrying extensions has
 * data under Token-2022, which is exactly what `system_program::allocate`
 * refuses. The launch mint is created and initialized in its own transaction
 * first, so the refusal that comes back is attributable to `create_launch`
 * alone and not to an ordering accident inside one transaction.
 */
async function createPlainLaunchOnABagworkHookedMint(taxBps: number): Promise<Attempt> {
  const mintKp = Keypair.generate();
  const m = mintKp.publicKey;
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen);
  // Transaction 1: the hooked mint, exactly as `deploy` builds one. NOT wrapped
  // — a throw here is a fixture fault and should fail the spec with the
  // fixture's own error, so the refusal returned below can only ever be
  // `create_launch`'s.
  await send(
    [
      SystemProgram.createAccount({
        fromPubkey: CREATOR.publicKey,
        newAccountPubkey: m,
        space: mintLen,
        lamports,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      createInitializeTransferFeeConfigInstruction(
        m, null, bagworkConfigPda(m), taxBps, BigInt("18446744073709551615"), TOKEN_2022_PROGRAM_ID
      ),
      createInitializeTransferHookInstruction(m, PublicKey.default, bagwork.programId, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(m, DECIMALS, marketPda(m), null, TOKEN_2022_PROGRAM_ID),
    ],
    [CREATOR, mintKp],
    "hooked_mint_for_plain_launch"
  );
  // Transaction 2: the plain launch on it. The mint keypair signs because
  // Anchor's `init` on a non-PDA account needs the new account's signature for
  // the system program's `allocate`/`create_account` — so the refusal below is
  // the account model's and not a missing-signature artefact.
  try {
    await (launchpad.methods as any)
      .createLaunch({ fairLaunch: {} }, Array(32).fill(0), 0)
      .accountsPartial({
        config: lpConfig(),
        market: marketPda(m),
        mint: m,
        vaultToken: vaultTokenPda(m),
        vault: vaultAuthPda(m),
        creator: CREATOR.publicKey,
        bigRedState: bigRedStatePda(m),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([CREATOR, mintKp])
      .rpc();
    return { ok: true, err: "" };
  } catch (e: any) {
    return { ok: false, err: errText(e) };
  }
}

/**
 * Create the wallet's token account and its holder row, once.
 *
 * The options exist for the enrollment specs and nothing else; every ordinary
 * caller below takes the default, which is the only shape the program accepts:
 * the wallet signs for its own row and brings its own token account.
 *   · `noRow`         — the ATA only. A funded wallet with no ledger row at all.
 *   · `noOwnerToken`  — enrol at zero while already holding: the one remaining
 *                       way to a desynced row, and the wallet's own doing.
 *   · `by`            — somebody ELSE pays and signs. The wallet does not sign,
 *                       which is what `Enroll.owner: Signer` refuses, so the
 *                       transaction is sent unsigned-for-`owner` and the RUNTIME
 *                       is what turns it down (see `sendUnsignedBy`).
 */
async function enroll(
  wallet: Keypair,
  o: { noRow?: boolean; noOwnerToken?: boolean; by?: Keypair } = {}
) {
  const holder = holderPda(mint, wallet.publicKey);
  const payer = o.by ?? wallet;
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      payer.publicKey, ata(mint, wallet.publicKey), wallet.publicKey, mint, TOKEN_2022_PROGRAM_ID
    ),
  ];
  if (!o.noRow && !(await exists(holder))) {
    ixs.push(
      await (bagwork.methods as any)
        .enroll()
        .accountsPartial({
          payer: payer.publicKey,
          owner: wallet.publicKey,
          mint,
          config: bagworkConfigPda(mint),
          holder,
          ownerToken: o.noOwnerToken ? null : ata(mint, wallet.publicKey),
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    );
  }
  const label = ixs.length > 1 ? "enroll" : "create_ata";
  if (o.by) return sendUnsignedBy(ixs, o.by, label);
  await send(ixs, [wallet], label);
}

/**
 * Send `ixs` signed ONLY by `by` — deliberately missing a signature the
 * instruction requires, and serialized past the client's own check so the
 * VALIDATOR is what refuses.
 *
 * ⚠️ WHY NOT JUST LET `sendAndConfirmTransaction` THROW. It does throw — web3.js
 * refuses to send a transaction whose required signatures it cannot collect —
 * but that is the client's refusal, and a client is not the program. A spec that
 * accepted it would pass against a program that had dropped the signer bit
 * entirely. This reaches the chain.
 */
async function sendUnsignedBy(ixs: TransactionInstruction[], by: Keypair, label = "other") {
  const tx = new Transaction().add(cuLimit(), ...ixs);
  tx.feePayer = by.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  // `sign` would throw here: web3.js verifies that every required signature is
  // present and refuses locally. `partialSign` signs what it can and leaves the
  // missing slot null, which `serialize` below then fills with zeros — so the
  // refusal we assert on comes from the validator.
  tx.partialSign(by);
  const sig = await connection.sendRawTransaction(
    tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
    { skipPreflight: false }
  );
  await connection.confirmTransaction(sig, "confirmed");
  // No compute figure is recorded: a refused transaction consumed nothing, and
  // a 0 in the report would read as a measurement.
  void label;
  return sig;
}

/** The wallet puts its own row back on the balance its token account shows. */
async function resync(wallet: Keypair) {
  const ix = await (bagwork.methods as any)
    .resync()
    .accountsPartial({
      owner: wallet.publicKey,
      mint,
      config: bagworkConfigPda(mint),
      holder: holderPda(mint, wallet.publicKey),
      ownerToken: ata(mint, wallet.publicKey),
    })
    .instruction();
  await send([ix], [wallet], "resync");
}

/** Append the hook's accounts for the transfer an instruction will make. */
async function withHook(ix: TransactionInstruction, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  await addExtraAccountMetasForExecute(connection, ix, bagwork.programId, source, mint, destination, owner, 0n, "confirmed");
  return ix;
}

/** `wallet` buys with `lamports` through the live venue: the curve, or the pool after graduation. */
async function buy(wallet: Keypair, lamports: bigint, o: { noRow?: boolean } = {}) {
  await enroll(wallet, o);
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

/**
 * The same two attempts, but KEEPING THE ERROR.
 *
 * ⚠️ `trySell` / `tryTransfer` SWALLOW THE REASON, AND THREE SPECS CANNOT
 * AFFORD THAT. §4.6 gives the wall FOUR distinct refusals — `HardWall` when
 * the bag genuinely is at or above its floor, and `FloorNoVenueReserves`,
 * `FloorQuoteHasNoFloor`, `FloorQuoteDecimalsMismatch` when the floor could not
 * be read at all. A spec that only asks "did it revert?" passes identically
 * against a program whose floor silently stopped working, which is the exact
 * defect this round removed. These two return the logs so the refusal can be
 * named, and asserted NOT to be one of the others.
 */
type Attempt = { ok: boolean; err: string };
const errText = (e: any) => JSON.stringify(e?.logs ?? []) + String(e?.message ?? e);
async function sellError(wallet: Keypair, tokens: bigint): Promise<Attempt> {
  try {
    await sell(wallet, tokens);
    return { ok: true, err: "" };
  } catch (e: any) {
    return { ok: false, err: errText(e) };
  }
}
async function enrollError(
  wallet: Keypair,
  o: { noRow?: boolean; noOwnerToken?: boolean; by?: Keypair } = {}
): Promise<Attempt> {
  try {
    await enroll(wallet, o);
    return { ok: true, err: "" };
  } catch (e: any) {
    return { ok: false, err: errText(e) };
  }
}
async function transferError(from: Keypair, to: Keypair, tokens: bigint): Promise<Attempt> {
  try {
    await transfer(from, to, tokens);
    return { ok: true, err: "" };
  } catch (e: any) {
    return { ok: false, err: errText(e) };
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
/**
 * The contract's OWN reading of a bag — value, THE FLOOR IT WAS MEASURED
 * AGAINST, the unit both are in, and why the reading is or is not usable.
 *
 * ⚠️ FIVE ACCOUNTS, NOT SIX, AND THE MISSING ONE IS THE DESIGN. `usd_stables`
 * — the single global, authority-written account this path used to read — went
 * with the registry. Every account named here is a PDA of THIS LAUNCH'S MINT
 * under the venue's own program ids, so there is nothing left for a creator OR
 * for the venue's own authority to substitute, and nothing to set up first.
 */
async function floorReadingFor(balance: bigint, override?: PublicKey) {
  const m = override ?? mint;
  return (bagwork.methods as any)
    .quoteHoldings(new BN(balance.toString()))
    .accountsPartial({
      config: bagworkConfigPda(m),
      market: marketPda(m),
      pool: poolPda(m),
      quoteConfig: pda([seed("quote"), m.toBuffer()], launchpad.programId),
      poolQuote: pda([seed("pool_quote"), m.toBuffer()], dex.programId),
    })
    .view();
}
/**
 * The same reading for a wallet's CURRENT bag.
 *
 * ⚠️ THE BALANCE IS AN ARGUMENT TO THE INSTRUCTION, NOT AN ACCOUNT IT READS —
 * which is what lets `floorReadingFor` above ask the program what an ARBITRARY
 * balance would be worth against the live reserves, with no wallet holding it.
 * The boundary spec uses exactly that to find the edge to the lamport before
 * building a wallet that sits on it.
 */
async function floorReading(wallet: Keypair, override?: PublicKey) {
  const m = override ?? mint;
  return floorReadingFor(await bal(m, wallet.publicKey), override);
}
/** The single variant name of an IDL enum, e.g. "priced" / "nativeSol". */
const variantOf = (e: any) => Object.keys(e ?? {})[0] ?? "unknown";
/**
 * The bag's value in its OWN unit, with the status checked rather than discarded.
 *
 * ⚠️ A NON-`Priced` STATUS IS THROWN, NEVER READ AS ZERO. `FloorQuote` carries
 * four fields precisely so a caller cannot mistake "the bag is worth nothing"
 * for "the floor could not be computed" — the collapse the old bare-`u64`
 * signature allowed. `EmptyBag` is the one benign zero and is let through.
 */
async function holdings(wallet: Keypair): Promise<bigint> {
  const q = await floorReading(wallet);
  const status = variantOf(q.status);
  if (status !== "priced" && status !== "emptyBag") {
    throw new Error(`the floor could not value this bag: FloorStatus::${status}`);
  }
  return big(q.value);
}
/**
 * THE FLOOR THIS BAG IS JUDGED BY, TAKEN FROM THE PROGRAM'S OWN ANSWER.
 *
 * ⚠️ RE-READ PER ASSERTION, AND CHECKED FOR AGREEMENT WITH THE LAUNCH'S OWN
 * READING. A floor that varied between two readings of one launch — or between
 * the curve and the AMM — would make every comparison below meaningless, so the
 * equality is asserted rather than assumed. The UNIT is asserted too: the two
 * legs differ by a factor of a thousand, and a reading in the wrong one would
 * still be a plausible-looking number.
 */
async function floorOf(wallet: Keypair): Promise<bigint> {
  const q = await floorReading(wallet);
  assert.equal(variantOf(q.status), "priced", `binding: the bag must be priceable, got ${variantOf(q.status)}`);
  assert.equal(variantOf(q.unit), "nativeSol", "this fixture is SOL-quoted: the floor must be the native-SOL one");
  assert.equal(big(q.floor), floorLamports, "the floor must not move between readings of one launch");
  return big(q.floor);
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

/**
 * Size a buy so the wallet's bag lands close to `targetLamports`, on the
 * venue's own arithmetic.
 *
 * ⚠️ THERE IS NO CONVERSION FACTOR LEFT ANYWHERE IN HERE, AND THAT IS THE
 * SETTLED RULE WORKING. This used to read a SEPARATE venue dollar-stable pool
 * to turn lamports into dollars — the account a creator could name, which is
 * why it went — and then, briefly, to assume the quote base unit WAS the
 * micro-dollar. A SOL-quoted launch needs neither: `virtual_sol / virtual_token`
 * is a price in LAMPORTS, which is the unit `FLOOR_SOL` is already written in,
 * so the bag's value is one multiply and one divide with nothing in between.
 *
 * The model is for SIZING ONLY and is allowed to be approximate — fee legs and
 * the extension's ceiling rounding are not reproduced to the unit. Every caller
 * then asserts the OUTCOME against the program's own valuation, so an
 * approximation that drifts too far fails as a binding rather than as a spec.
 */
async function buyWorth(wallet: Keypair, targetLamports: bigint, o: { noRow?: boolean } = {}) {
  if (!whaleSeeded) {
    whaleSeeded = true;
    await buy(WHALE, WHALE_BUY);
  }
  const have = await bal(mint, wallet.publicKey);
  const [q0, t0] = await spotLamportsPerToken();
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
    // Lamports: the quote side of this launch's own reserves, which is exactly
    // what the hook divides by `token_reserves` to value the bag.
    return ((have + net) * qq) / tt;
  };
  let lo = 0n;
  let hi = 60n * BigInt(LAMPORTS_PER_SOL);
  for (let i = 0; i < 64 && hi - lo > 1n; i++) {
    const mid = (lo + hi) / 2n;
    if (worthAfter(mid) < targetLamports) lo = mid;
    else hi = mid;
  }
  await buy(wallet, hi, o);
}
/**
 * Top the named actors up before a spec spends.
 *
 * ⚠️ A SPEC AT THE END OF THIS FILE CANNOT ASSUME THE OPENING BUDGET, AND THIS
 * IS MEASURED RATHER THAN REASONED. `fixture` airdrops each actor ONCE; the
 * file then deploys a fresh launch per spec, and every launch that needs a
 * priced bag re-seeds the whale (`buyWorth`) and spends tens of SOL on the
 * wallet being funded, none of it refunded — the lamports sit in a curve the
 * next spec abandons. Added after both enrolment specs below failed on
 * `Transfer: insufficient lamports 37.5 SOL, need 39.8 SOL` while funding a
 * 1.2-floor bag, which is a fixture budget and not anything they assert; with
 * the top-up they pass. The creation specs already airdrop their own fresh
 * creators for the same kind of reason.
 */
async function topUp(...wallets: Keypair[]) {
  for (const w of wallets) await airdrop(w.publicKey, 200);
}
/** Fund `wallet` to about `targetLamports` and PROVE it landed at or above the program's floor. */
async function fundAbove(wallet: Keypair, targetLamports: bigint, o: { noRow?: boolean } = {}) {
  await buyWorth(wallet, targetLamports, o);
  const floor = await floorOf(wallet);
  const worth = await holdings(wallet);
  assert.isTrue(worth >= floor, `binding: expected holdings at or above the floor (worth ${worth}, floor ${floor})`);
}
/** Fund `wallet` to about `targetLamports` and PROVE it landed below the program's floor. */
async function fundBelow(wallet: Keypair, targetLamports: bigint) {
  await buyWorth(wallet, targetLamports);
  const floor = await floorOf(wallet);
  const worth = await holdings(wallet);
  assert.isTrue(worth < floor, `binding: expected holdings below the floor (worth ${worth}, floor ${floor})`);
}
/**
 * A bag SIZE stated in TENTHS OF THE FLOOR — `floors(12n)` is 1.2 floors.
 *
 * ⚠️ THE ONLY FLOOR FIGURE ANYWHERE BELOW, AND IT CAME FROM THE PROGRAM.
 * `deploy` read `floorLamports` out of `quote_holdings`'s own `floor` field for
 * this launch, so a spec asking for "1.2 floors" or "0.6 floors" says what it
 * means about §4.6 and carries no lamport literal of its own. Move the floor in
 * the program and every size here moves with it.
 */
function floors(tenths: bigint): bigint {
  assert.isTrue(floorLamports > 0n, "binding: deploy() must have read the floor off the program first");
  return (floorLamports * tenths) / 10n;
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

/**
 * THE PERMISSIONLESS HARVEST CRANK, in its two legs: Token-2022's own harvest
 * into the mint, then the program's withdraw into the accumulator vault (it is
 * the mint's withdraw authority and the vault is its only destination).
 *
 * ⚠️ EXTRACTED FROM `claim` SO A SPEC CAN LOOK AT THE VAULT BETWEEN THE CRANK
 * AND THE CLAIM. Calling it twice is harmless — `withdraw_withheld_tokens_from_mint`
 * with nothing withheld is a no-op, not an error — which is what lets a spec
 * sweep, read the pot, and then call `claim` (which sweeps again) unchanged.
 */
async function sweepToVault() {
  const candidates = [
    ...ACTORS.map((a) => ata(mint, a.publicKey)),
    vaultTokenPda(mint),
    ata(mint, poolPda(mint)),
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
}

/**
 * What the accumulator vault can actually SPEND — the base `amount`, never the
 * withheld slice, which `transfer_checked` cannot touch. Distinct from
 * `accumulator()` above, which reads the config's `total_tax_collected`
 * COUNTER: the two are equal only on a fully-harvested vault that has paid no
 * claims, and the difference between them is the whole of the harvest lag.
 */
async function accumulatorVaultSpendable(): Promise<bigint> {
  return bal(mint, accumAuthPda(mint));
}
/**
 * The hold-back's three stored figures, and what the index was actually given.
 *
 * `credited = total_tax_collected − retained_float − undistributed_tax` is the
 * auditable identity `take_income`'s docblock states: the whole fee is counted
 * as collected, the tax-on-the-tax is held back as permanent gross-up float,
 * and only the remainder ever reaches `acc_per_share`.
 */
async function bagworkAccounting(): Promise<{ collected: bigint; float: bigint; waiting: bigint; credited: bigint }> {
  const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
  const collected = big(c.totalTaxCollected);
  const float = big(c.retainedFloat);
  const waiting = big(c.undistributedTax);
  return { collected, float, waiting, credited: collected - float - waiting };
}
/**
 * The smallest gross whose net is at least `due`, on the mint's LIVE schedule —
 * `claim_reflections`' closed form plus its bounded correction, mirrored. The
 * correction is not decoration: the closed form can land a unit short through
 * the extension's own ceiling rounding.
 */
async function grossUpFor(due: bigint): Promise<bigint> {
  const info = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
  const cfg = getTransferFeeConfig(info);
  assert.isNotNull(cfg, "the launch mint must carry a TransferFeeConfig");
  const { epoch } = await connection.getEpochInfo();
  const bps = BigInt(cfg!.newerTransferFee.transferFeeBasisPoints);
  assert.isTrue(bps < BPS, "a 100% rate has no finite gross-up");
  const denom = BPS - bps;
  let g = (due * BPS + denom - 1n) / denom;
  for (let i = 0; i < 64; i++) {
    if (g - calculateEpochFee(cfg!, BigInt(epoch), g) >= due) return g;
    g += 1n;
  }
  throw new Error("binding: the gross-up correction did not converge");
}

/** Harvest every withheld fee into the accumulator vault, then pay the wallet. Returns what it netted. */
async function claim(wallet: Keypair): Promise<bigint> {
  await sweepToVault();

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
    })
    .instruction();
  // ⚠️ NO NAMED BAGWORK SLOTS ON `migrate`, BY DESIGN.
  // `migrate` is a DEPLOYED instruction and sigma-launchpad dropped
  // `allow-missing-optionals`, so a trailing `Option<>` is NOT optional on the
  // wire — appending two would break every deployed caller on a PLAIN launch
  // and fail verify-deployed-idl-parity §B. The program reads the sigma-bagwork
  // program and this launch's ['bagwork', mint] config out of the REMAINING
  // accounts instead (`find_bagwork_route`), and `withHook` below is what puts
  // them there: the token movement in `migrate` is a hooked transfer, so
  // Token-2022 already requires the hook program, its validation account and
  // every resolved extra to be present or the transfer itself fails. Nothing
  // extra is passed for Bagwork that a Bagwork transfer did not already need.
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

/**
 * A fresh market at `taxBps` with ALICE holding a window-sized balance ABOVE
 * the floor — the precondition nearly every wall and line spec below needs,
 * because the 20% wall only binds on a bag at or above its quote's floor.
 *
 * ⚠️ THIS IS THE HELPER THAT COULD NOT BE SATISFIED AT ALL. Under the registry
 * a SOL-quoted launch had no floor, so this assertion was unmeetable and the
 * thirty-eight specs were pending behind it. It is a plain buy now.
 */
async function aliceFunded(taxBps: number): Promise<bigint> {
  await deploy(taxBps);
  await buy(ALICE, FLOOR_BUY);
  const base = await bal(mint, ALICE.publicKey);
  assert.isTrue(base > BPS, "binding: ALICE's balance must be > 10_000 units");
  const floor = await floorOf(ALICE);
  const worth = await holdings(ALICE);
  assert.isTrue(
    worth >= floor,
    `binding: FLOOR_BUY must land ALICE at or above the floor (worth ${worth}, floor ${floor})`
  );
  return base;
}

const venue = () => (graduated ? poolPda(mint) : vaultAuthPda(mint));
async function venueIsUntouched() {
  // A counterparty has no holder row and no eligibility; it never accrues.
  assert.isFalse(await exists(holderPda(mint, venue())), "the venue's reserve is not a holder: it has no row");
}

/* ── one-time program config ─────────────────────────────────────────────── */
/**
 * ⚠️ NOT A ROOT HOOK, AND THAT IS A BUG FIX, NOT A STYLE CHANGE.
 * This was a top-level `before`, which mocha runs before the FIRST TEST OF THE
 * WHOLE RUN — so when it threw (and it always threw: the fixture could not be
 * built), it did not fail this file, it failed `"before all" hook in "{root}"`
 * and SKIPPED EVERY SPEC IN EVERY FILE. Measured on this branch: 0 passing, 1
 * failing for the entire localnet suite. That is also why
 * scripts/localnet-validated.json still records a 7-program run with no
 * sigma_bagwork — no full run has been able to complete since this file landed.
 *
 * It is this suite's OWN `before` hook, and it stays one now that the suite is
 * no longer skipped: a throw in here must fail THIS file and nobody else's.
 */
async function fixture() {
  for (const a of [provider.wallet.publicKey, keeper.publicKey, ...ACTORS.map((a) => a.publicKey)]) {
    await airdrop(a, 500);
  }
  // The singleton is claimed only when nobody has — the same guard
  // tests/gold.ts, tests/launch-referral.ts and tests/bagwork-reflections.ts
  // use so the files can share one validator in a full run.
  if (!(await exists(lpConfig()))) {
    await (launchpad.methods as any)
      .initializeConfig(keeper.publicKey, treasury, TRADE_FEE_BPS, 0)
      .accountsPartial({ config: lpConfig(), payer: provider.wallet.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
  }
  if (!(await exists(dexConfig()))) {
    await (dex.methods as any)
      .initializeConfig(provider.wallet.publicKey, dexTreasury, TRADE_FEE_BPS)
      .accountsPartial({ config: dexConfig(), payer: provider.wallet.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
  }
  // ⚠️ FOLLOW WHOEVER OWNS THE SINGLETONS — DO NOT ASSUME IT WAS US.
  // Both fee recipients are address-pinned to the live config (see the
  // declarations of `treasury` / `dexTreasury`), so these two reads are what
  // let this file share a validator with every other suite. The trade fee is
  // read back too: `buyWorth`'s sizing and several specs' arithmetic are stated
  // against TRADE_FEE_BPS, and a config carrying a different one would make
  // them wrong in a way no assertion here would name.
  const lpCfg = await lpAccount.config.fetch(lpConfig());
  assert.equal(lpCfg.tradeFeeBps, TRADE_FEE_BPS, "the live launchpad fee must be the 130 bps this file's numbers assume");
  assert.isFalse(lpCfg.paused, "a paused launchpad cannot create a launch");
  treasury = new PublicKey(lpCfg.platformTreasury);
  const dexCfg = await dexAccount.config.fetch(dexConfig());
  dexTreasury = new PublicKey(dexCfg.treasury);

  // ⚠️ THE FIXTURE ENDS HERE, AND WHAT IS ABSENT IS THE WHOLE STORY.
  // Three things used to stand below this line and all three are gone:
  //   · a VENUE dollar-stable POOL — a 6-decimal mint, a DEX `init_pool`, and
  //     sigma-dex's unported `seed_venue_pool` to price it — deleted when §4.6's
  //     floor moved onto THIS LAUNCH'S OWN reserves. Not a dependency; must not
  //     be ported for this file.
  //   · the `["usd_stables"]` REGISTRY and its two authority instructions,
  //     deleted when the floor became a compiled constant — and nothing replaced
  //     them when the dollar leg itself went, because there is only one floor
  //     now and native SOL needs no registry to be recognised. There is no
  //     authority-written account anywhere on the floor's path, so there is
  //     nothing here to claim, register or own — which also means no spec below
  //     can be skipped for losing a race over the config singleton.
  //   · a `throw` that refused to build the fixture at all, because a SOL-quoted
  //     launch had no floor and `fundAbove`/`fundBelow` were unsatisfiable.
  //     `FLOOR_SOL` is the floor that was missing.
  //
  // What is left is two program configs and some airdropped SOL. The launches
  // themselves are built per-spec by `deploy`.
}

/* ═══════════════════════════════════════════════════════════════════════════
   THE THIRTY-EIGHT, BY NAME
   ═══════════════════════════════════════════════════════════════════════════ */
/**
 * ⚠️ NO LONGER GATED, AND THE GATE'S REMOVAL IS THE DELIVERABLE.
 * These specs used to be wrapped in `describe.skip` behind a
 * `BAGWORK_QUOTE_FIXTURE=1` env flag, reporting PENDING with the reason in the
 * suite title, because the floor they read could not exist on any launch the
 * chain would create. §4.6's rule is settled and `FLOOR_SOL` is that floor, so
 * the flag and the skip are deleted rather than left switched on: a suite that
 * runs only under an env var nobody sets is a suite that does not run.
 *
 * The specs that remain PENDING are the handful a validator cannot reach at
 * all: the clock-dependent window rules, each one titled with its reason and
 * pinned in the hook program's own unit tests against the very functions the
 * hook runs, with `now` supplied. NOTHING ABOUT THE FLOOR IS PENDING ANY MORE —
 * the second floor whose boundary no launch could reach is deleted, and the one
 * that remains is driven on chain on both sides and at its inclusive edge.
 */
describe("Bagwork on Solana — BAGWORK_CONTRACT_SPEC.md, mirrored by name", () => {
  before(fixture);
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
    await fundBelow(BOB, floors(6n));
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
    // BOB needs a FLOOR-SIZED bag, not an accrual-sized one: the 20% wall only
    // binds at or above the floor, so a 1 SOL buy here would make the spec pass
    // for the wrong reason (or fail for one).
    await buy(BOB, FLOOR_BUY);
    assert.isTrue(
      (await holdings(BOB)) >= (await floorOf(BOB)),
      "binding: BOB must be at or above the floor for the wall to apply"
    );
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

  it("test_floor_wallHoldsAtOrAboveTheFloor_25pctReverts", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, floors(40n));
    const bag = await bal(mint, ALICE.publicKey);
    assert.isFalse(await trySell(ALICE, pct(bag, 2_500n)), "25% must revert at or above the floor");
    assert.equal(await bal(mint, ALICE.publicKey), bag, "a reverted sell must move nothing");
  });

  it("test_floor_belowTheFloor_clipsOutInOneSell", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, floors(6n));
    const bag = await bal(mint, BOB.publicKey);
    assert.isTrue(await trySell(BOB, bag), "100% of a sub-floor bag must be allowed, in one sell");
    assert.equal(await bal(mint, BOB.publicKey), 0n, "the whole bag must leave");
  });

  it("test_floor_belowTheFloor_sellIsTaxed_platformFeeToo", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, floors(6n));
    const accBefore = await accumulator();
    const feeBefore = await platformFeeCollected();
    await sell(BOB, await bal(mint, BOB.publicKey));
    assert.isTrue((await accumulator()) > accBefore, "a sub-floor sell must still route tax to the accumulator");
    assert.isTrue((await platformFeeCollected()) > feeBefore, "and the platform fee is the venue's, unaffected by the floor");
  });

  it("test_floor_belowTheFloor_lineStillMeasures_100pctExitDisqualifies", async () => {
    await deploy(MAX_TAX_BPS);
    await fundBelow(BOB, floors(6n));
    assert.isTrue(await trySell(BOB, await bal(mint, BOB.publicKey)), "100% of a sub-floor bag: no wall");
    assert.isTrue(await disqualified(BOB), "but 100% is over the 5% line: a sub-floor exit disqualifies");
    await fundBelow(BOB, floors(6n));
    assert.isTrue(await trySell(BOB, await bal(mint, BOB.publicKey)), "a second sub-floor exit in the same 24 h: still no wall");
    assert.isTrue(await disqualified(BOB), "and still disqualified");
  });

  it("test_floor_theWallLandsBelowIt_thenTheRemainderClipsOut", async () => {
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, floors(12n));
    const bag = await bal(mint, ALICE.publicKey);
    assert.isTrue(await trySell(ALICE, pct(bag, HARD_WALL_BPS)), "20% at 1.2 floors is inside the wall");
    assert.isTrue(await disqualified(ALICE), "and over the line: a measured sell");
    // 0.8 × 1.2 floors is 0.96 floors on quantity alone, and the sale moves the
    // spot down as well — so the remainder is sub-floor inside the SAME window,
    // with no clock to roll over. That is the shape this spec exists to pin.
    assert.isTrue(
      (await holdings(ALICE)) < (await floorOf(ALICE)),
      "binding: 20% off 1.2 floors lands below the floor without a second window"
    );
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
    await fundBelow(BOB, floors(6n));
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
    await fundAbove(ALICE, floors(40n));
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
    await fundAbove(ALICE, floors(40n));
    const slice = pct(await bal(mint, ALICE.publicKey), 1_000n);
    const acc0 = await accumulator();
    const transferTax = await transferTaxPaid(ALICE, CAROL, slice);
    assert.equal(transferTax, ceilPct(slice, BigInt(MAX_TAX_BPS)), "the transfer to the fresh wallet is taxed");
    const acc1 = await accumulator();
    assert.equal(acc1 - acc0, transferTax, "and the accumulator grew by exactly it");
    assert.isTrue(
      (await holdings(CAROL)) < (await floorOf(CAROL)),
      "precondition: the fresh wallet is below the floor"
    );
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
    await fundAbove(ALICE, floors(12n));
    const bag = await bal(mint, ALICE.publicKey);
    assert.isFalse(await trySell(ALICE, pct(bag, 2_500n)), "precondition: at 1.2 floors the wall holds");
    const worthBefore = await holdings(ALICE);
    await crashTokenPrice(3_000n);
    assert.equal(await bal(mint, ALICE.publicKey), bag, "precondition: the bag is untouched");
    assert.isTrue((await holdings(ALICE)) < worthBefore, "the contract's valuation must follow the pool down");
    assert.isTrue(
      (await holdings(ALICE)) < (await floorOf(ALICE)),
      "binding: a 30% drop from 1.2 floors must land below the floor"
    );
    assert.isTrue(await trySell(ALICE, bag), "below the floor, read live, the whole bag clips out in one sell");
    assert.equal(await bal(mint, ALICE.publicKey), 0n);
  });

  /* ═════════════════════════════════════════════════════════════════════════
     §4.6 WHICH FLOOR APPLIED — the settled rule, one spec per branch
     ═════════════════════════════════════════════════════════════════════════
     The specs above read the floor through `fundAbove`/`fundBelow` and care only
     which side of it a bag is on. These four ask the questions those cannot:
     WHICH floor the program applied, whether the line it draws is inclusive to
     the lamport, and what happens on the ONE branch that is not native SOL —
     which is every other quote asset there is, approached from both ends: the
     scale the launchpad admits (and the hook then walls) and the scales it
     refuses outright. */

  it("test_floor_solQuoted_theProgramNamesTheFloorAndItsUnit_andTheWallTurnsOnThatLine", async () => {
    // ⚠️ THE FLOOR AND THE UNIT ARE READ OUT OF THE PROGRAM'S OWN ANSWER.
    // `FloorQuote` carries `floor` and `unit` precisely so a caller need not
    // know which constant applied — and so that a redeploy which moved a floor
    // is visible in the answer instead of silently shifting every wall. Both
    // are asserted here, and so is the value the founder settled on: this spec
    // is the one place in the file that would fail if 10 SOL stopped being 10.
    await deploy(MAX_TAX_BPS);
    await fundAbove(ALICE, floors(40n));
    const above = await floorReading(ALICE);
    assert.equal(variantOf(above.status), "priced", "a SOL-quoted launch with reserves is priceable");
    assert.equal(variantOf(above.unit), "nativeSol", "and the unit is lamports — the only priced unit there is");
    // ⚠️ THE PRODUCT DECISION ITSELF, DRIVEN ON CHAIN HERE AND NOWHERE ELSE IN
    // THIS FILE. Every other spec compares against whatever floor the program
    // reports, so this is the one assertion that would fail if the floor stopped
    // being 10 SOL — and it is the RUN-TIME half of `FLOOR_SOL`'s two bindings
    // (see its docblock). The build-time half proves this literal still equals
    // the Rust constant; this one proves the deployed floor path actually
    // applies it, which no source comparison can.
    assert.equal(
      big(above.floor),
      BigInt(FLOOR_SOL),
      `§4.6's SOL floor must be exactly ${FLOOR_SOL_IN_WHOLE_SOL} SOL (${FLOOR_SOL} lamports) — the program reports ${above.floor}`
    );
    assert.equal(big(above.floor), floorLamports, "and it is the same floor deploy() read off the launch");
    assert.isTrue(big(above.value) >= big(above.floor), "precondition: ALICE is at or above it");

    // THE WALL ENGAGES ABOVE THE FLOOR — and refuses as an ORDINARY WALL HIT.
    // `HardWall` means the bag really is at or above its floor; the three
    // Floor* errors mean the floor could not be read. A spec that accepted any
    // revert would pass against a program whose floor had stopped working.
    const refusal = await sellError(ALICE, pct(await bal(mint, ALICE.publicKey), 2_500n));
    assert.isFalse(refusal.ok, "25% must revert while the bag is at or above the floor");
    assert.match(refusal.err, /HardWall/, `expected HardWall, got: ${refusal.err.slice(0, 800)}`);
    assert.notMatch(refusal.err, /FloorQuoteHasNoFloor|FloorNoVenueReserves|FloorQuoteDecimalsMismatch/,
      "an ordinary wall hit must not report a floor that could not be read");

    // AND NOT BELOW IT — same launch, same floor, a smaller bag, no wall.
    await fundBelow(BOB, floors(6n));
    const below = await floorReading(BOB);
    assert.equal(variantOf(below.status), "priced", "the sub-floor bag is priced too: it is small, not unpriceable");
    assert.equal(big(below.floor), floorLamports, "measured against the same floor as the bag above it");
    assert.isTrue(big(below.value) < big(below.floor), "precondition: BOB is below it");
    const bobBag = await bal(mint, BOB.publicKey);
    assert.isTrue(await trySell(BOB, bobBag), "100% of a sub-floor bag leaves in ONE movement: the wall does not bind");
    assert.equal(await bal(mint, BOB.publicKey), 0n);
  });

  it("test_floor_solQuoted_theBoundaryIsInclusive_atTheExactLamport", async () => {
    // ⚠️ §4.6's FIGURE IS INCLUSIVE — "at or above the floor" — AND THIS IS THAT
    // LINE DRIVEN ON CHAIN, NOT APPROXIMATED. Every other floor spec in this file
    // puts a bag comfortably on one side (`fundAbove` / `fundBelow`); none of them
    // would notice if `walled()` were `value > floor` instead of `>=`. This one
    // builds a wallet whose bag the program values at PRECISELY the floor it
    // reports, and then shows the same wallet, ONE TOKEN BASE UNIT lighter,
    // escaping the identical outflow. Only a SOL-quoted launch makes this
    // expressible at all — it is the only quote asset with a floor, and its
    // reserve ratio is already in the floor's own unit.
    //
    // ⚠️ THE EDGE IS FOUND BY ASKING THE PROGRAM, AND THE ARITHMETIC BELOW IS
    // ONLY A CANDIDATE. `quote_holdings` takes the balance to value as an
    // ARGUMENT, so the exact crossing can be located without anyone holding it:
    // the hook computes `value = balance · quote_reserves / token_reserves` in
    // integer arithmetic, so the smallest balance that reaches a floor F is
    // ceil(F · T / Q) — and both readings are then CHECKED against the program
    // rather than trusted.
    //
    // ⚠️ 0 bps, DELIBERATELY: at a nonzero tax Token-2022 carves a ceiling-rounded
    // fee out of every transfer, so a top-up could not land on an exact balance.
    // Zero tax is reflections off with the throttle still ON (the founder's rule),
    // which is exactly the regime this spec needs.
    await deploy(0);
    // CAROL first, then BOB: each buy moves the spot, so the SUBJECT buys last
    // and nothing after it touches the venue. CAROL is the donor — sub-floor, so
    // the wall never binds on her and she can send any size in one movement.
    await buyWorth(CAROL, floors(5n));
    await buyWorth(BOB, floors(6n));
    const floor = await floorOf(BOB);
    const [q0, t0] = await spotLamportsPerToken();
    assert.isTrue(
      q0 < t0,
      `binding: one token base unit must be worth under a lamport (quote ${q0}, token ${t0}), or the ` +
        `valuation steps by more than 1 and there is no single-lamport crossing to sit on`
    );
    assert.isTrue((await holdings(BOB)) < floor, "binding: the subject must start below the floor");
    assert.isTrue((await holdings(CAROL)) < floor, "binding: the donor must be sub-floor so it can send any size");

    // The candidate edge, then the program's own verdict on both sides of it.
    const atFloor = (floor * t0 + q0 - 1n) / q0;
    const onTheLine = await floorReadingFor(atFloor);
    assert.equal(variantOf(onTheLine.status), "priced", "the edge balance is priceable");
    assert.equal(
      big(onTheLine.value), floor,
      `the program must value ${atFloor} base units at EXACTLY the floor (got ${onTheLine.value}, floor ${floor})`
    );
    const oneUnitLighter = await floorReadingFor(atFloor - 1n);
    assert.isTrue(
      big(oneUnitLighter.value) < floor,
      `one base unit lighter must fall below the floor (got ${oneUnitLighter.value}, floor ${floor})`
    );
    assert.equal(big(oneUnitLighter.value), floor - 1n, "and by exactly one lamport: the crossing is a single step");

    // Put BOB ON the line. A 0 bps transfer moves exactly what it says, which is
    // the only reason an exact balance is constructible here.
    const bobBefore = await bal(mint, BOB.publicKey);
    const delta = atFloor - bobBefore;
    assert.isTrue(delta > 0n, `binding: the subject must sit below the edge (${bobBefore} vs ${atFloor})`);
    assert.isTrue(
      delta <= (await bal(mint, CAROL.publicKey)),
      `binding: the donor must hold the ${delta} base units the top-up needs`
    );
    await transfer(CAROL, BOB, delta);
    assert.equal(await bal(mint, BOB.publicKey), atFloor, "the top-up was untaxed and exact: the subject is on the line");
    // And the HOOK'S OWN LEDGER agrees — `throttle_core` judges `tracked_balance`,
    // not the token account, so an exact token balance would prove nothing alone.
    const row = await bwAccount.holderState.fetch(holderPda(mint, BOB.publicKey));
    assert.equal(big(row.trackedBalance), atFloor, "and the hook's tracked balance is the same number");
    const onLine = await floorReading(BOB);
    assert.equal(big(onLine.value), big(onLine.floor), "the program values the bag at EXACTLY its own floor");
    assert.equal(big(onLine.floor), floorLamports, "the same floor every other spec here is measured against");

    // AT THE FLOOR: WALLED. And as an ORDINARY wall hit — `HardWall`, not a
    // floor that could not be read. This assertion is what "inclusive" means.
    const atEdge = await transferError(BOB, ALICE, pct(atFloor, HARD_WALL_BPS) + 1n);
    assert.isFalse(atEdge.ok, "20% + 1 unit must revert while the bag is worth EXACTLY the floor: the figure is inclusive");
    assert.match(atEdge.err, /HardWall/, `expected HardWall, got: ${atEdge.err.slice(0, 800)}`);
    assert.notMatch(atEdge.err, /FloorQuoteHasNoFloor|FloorNoVenueReserves|FloorQuoteDecimalsMismatch/,
      "the bag really is at its floor: this is the wall binding, not the floor failing");
    assert.equal(await bal(mint, BOB.publicKey), atFloor, "a refused outflow moves nothing");

    // ONE BASE UNIT LIGHTER: THE SAME OUTFLOW IS ALLOWED. A single unit out is
    // far under the 20% wall, so the floor is not even consulted for it — and it
    // leaves the window base at the edge balance, so the retry below is the
    // identical cumulative crossing, judged against a bag now worth floor − 1.
    const nudge = await transferError(BOB, ALICE, 1n);
    assert.isTrue(nudge.ok, `one base unit out is under the wall and must land: ${nudge.err.slice(0, 600)}`);
    assert.equal(await bal(mint, BOB.publicKey), atFloor - 1n, "the subject is now one base unit below the line");
    const belowEdge = await transferError(BOB, ALICE, pct(atFloor, HARD_WALL_BPS) + 1n);
    assert.isTrue(
      belowEdge.ok,
      `the identical outflow must be ALLOWED one base unit below the floor — the wall lifts: ${belowEdge.err.slice(0, 800)}`
    );

    // And the reason is recorded, not only acted on: a successful outflow commits
    // the stamp the refusal above rolled back.
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    assert.equal(
      c.floorStatus,
      floorStatusCode("Priced"),
      "FloorStatus::Priced — the floor was consulted, the reading was usable, and it lifted the wall"
    );
  });

  /* ═══════════════════════════════════════════════════════════════════════════
     THE SPEC THAT STOOD HERE DROVE THE TRAP, AND THE TRAP NO LONGER EXISTS
     ═══════════════════════════════════════════════════════════════════════════
     ⚠️ `test_floor_nonNativeQuote_hasNoFloorAtAll_soTheWallStandsAtEverySize_
     withItsOwnNamedError` DEPLOYED a Bagwork launch quoted in a plain 9-decimal
     mint and measured `FloorStatus::QuoteHasNoFloor` on the reading, then
     `FloorQuoteHasNoFloor` on refusals at 25%, 50% and 100% of the bag, the
     `Unconsulted` stamp rolling back with the refusal, a 10% movement still
     landing, and a cumulative 25% inside one window refused again. It was an
     honest and valuable spec while the configuration was creatable.

     It is not deletable-and-forgettable, and it is not quietly gone: the
     configuration it needed — a Bagwork launch with a `QuoteConfig` — can no
     longer be brought into existence by any sequence of this program's
     instructions, which the five `test_creation_…` specs below prove rather
     than assume. Keeping the spec would mean faking the state; keeping the
     state would mean keeping the trap. So the coverage MOVES, and this block
     says exactly what moved and to where, because a silently reduced test
     surface is how the original trap survived review in the first place. */

  it(
    "test_floor_nonNativeQuote_hasNoFloorAtAll_soTheWallStandsAtEverySize_withItsOwnNamedError — " +
      "PENDING, and NOT on a clock: the state is now UNCONSTRUCTIBLE (a Bagwork launch cannot be " +
      "given a QuoteConfig at all — see test_creation_bagworkOnAnUnflooredQuote_cannotBeCreated" +
      "AtAll_namedOrOmitted). Pinned against floor_decide itself in programs/sigma-bagwork/src/" +
      "lib.rs mod tests: a_non_sol_quote_asset_can_never_lift_the_wall_at_any_size (every " +
      "descriptor scale 0/6/8/9/18/255 x four bag sizes up to u64::MAX/4, each asserting " +
      "QuoteHasNoFloor + FloorUnit::None + floor 0 + walled(), and the FloorQuoteHasNoFloor name), " +
      "every_path_without_a_usable_floor_is_named_and_leaves_the_wall_standing, and " +
      "native_sol_is_the_only_quote_asset_with_a_floor"
  );

  // ⚠️ THE NAME CHANGED WITH THE PROGRAM, AND THE OLD NAME WOULD NOW BE A LIE.
  // This spec was `test_floor_aNon9DecimalQuoteCannotBeCreatedAtAll_…` and
  // asserted `QuoteScaleUnsupported` for a 6- and an 8-decimal quote on a
  // BAGWORK launch. Both halves of that have moved:
  //   · the SCALE is no longer what refuses. The native-SOL quote lock refuses
  //     every scale, 9 decimals included, so there is nothing special about 6
  //     and 8 any more — which is strictly stronger and is what the founder
  //     asked for ("the unfloored configuration cannot exist on chain").
  //   · `QuoteScaleUnsupported` is therefore UNREACHABLE on a Bagwork market.
  //     Its error map is still live and still worth pinning, so it moved to
  //     `test_creation_theScaleGateKeepsItsErrorWhereItIsStillReachable_…`
  //     below, on a PLAIN market, rather than being dropped.
  // What survives unchanged is the tail, and it is the half that matters most
  // to a holder: a launch whose quote attempts were refused is UNHARMED and is
  // still priced in native SOL against the one floor there is.
  it("test_floor_noQuoteOfAnyScaleCanBeCreatedOnABagworkLaunch_soItStaysSolQuotedAndPriced", async () => {
    await deploy(MAX_TAX_BPS);
    // All three scales the founder's pool-type matrix names, in one loop,
    // because the lock does not distinguish between them:
    //   · 6 decimals — every dollar stable's scale, USDC's included.
    //   · 8 decimals — tokenised equity's scale, the "stock-paired" case.
    //   · 9 decimals — the ONE scale `init_quote_config` ever admitted, and so
    //     the only one that used to get through. This is the trap's own scale.
    // `QUOTE_DECIMALS_SUPPORTED` is a MIRRORED constant, so the third entry
    // tracks the program rather than restating a number typed here.
    for (const decimals of [DOLLAR_STABLE_DECIMALS, EQUITY_QUOTE_DECIMALS, QUOTE_DECIMALS_SUPPORTED]) {
      const quoteMint = await freshQuoteAsset(decimals);
      const refusal = await initQuoteConfigError(quoteMint);
      assert.isFalse(
        refusal.ok,
        `a ${decimals}-decimal quote asset must be refused on a Bagwork launch, at every scale`
      );
      // ⚠️ ASSERTED AGAINST WHAT THE CHAIN ACTUALLY RETURNS, WHICH IS NOT ONE
      //    OF OURS. The lock makes Anchor's `init` on ["quote_vault", mint]
      //    reach `system_program::allocate` on an account that already holds
      //    data under a non-system owner. Enforcement is the RUNTIME ACCOUNT
      //    MODEL, so there is no `LaunchpadError` to name and deliberately
      //    cannot be — that is what makes it unskippable. The mechanism itself
      //    is proven in `test_creation_theRefusalIsTheAccountModel_…`.
      assert.match(
        refusal.err, /already in use/,
        `expected the system program's "Allocate: account … already in use" at ${decimals} dp, ` +
          `got: ${refusal.err.slice(0, 900)}`
      );
      assert.match(
        refusal.err, /custom program error: 0x0/,
        `and SystemError::AccountAlreadyInUse is custom error 0x0 at ${decimals} dp, ` +
          `got: ${refusal.err.slice(0, 900)}`
      );
      assert.isFalse(await exists(quoteConfigPda(mint)), "and no QuoteConfig exists afterwards");
    }

    // So THIS launch is still SOL-quoted — it was never given a QuoteConfig,
    // and every attempt to give it one was refused — and `FLOOR_SOL` is the
    // floor that governs it. Unlike the version of this assertion that stood
    // here before, it is now a claim about EVERY Bagwork launch and not only
    // about this one: there is no admitted quote scale left for a counterexample
    // to be built from.
    await buy(ALICE, FLOOR_BUY);
    const q = await floorReading(ALICE);
    assert.equal(variantOf(q.status), "priced", "the launch is unharmed by the refusals: it is still priceable");
    assert.equal(variantOf(q.unit), "nativeSol", "no QuoteConfig means SOL, the launchpad's own convention");
    assert.equal(big(q.floor), floorLamports, "and the floor that applies is the native-SOL one, unchanged by the refusals");
  });

  /* ═══════════════════════════════════════════════════════════════════════════
     THE CREATION-TIME REFUSAL — AN UNFLOORED QUOTE ON A BAGWORK LAUNCH
     ═══════════════════════════════════════════════════════════════════════════
     ⚠️ THE DEFECT THESE SPECS CLOSE, AND WHAT THEY USED TO SAY INSTEAD. A
     Bagwork launch quoted in a 9-decimal mint answered
     `FloorStatus::QuoteHasNoFloor` on every floor reading, so §4.6's sub-floor
     relief was shut and the 20% hard wall stood at every bag size, for every
     holder, for the life of the launch. Nothing said so at creation; holders
     found out on their first attempted exit. This file DROVE that launch and
     measured the wall standing — and one spec here, named
     `test_creation_theGuardIsOmittable_andThatLIMITisRecorded_notHidden`,
     PASSED BY ASSERTING THE UNFLOORED QUOTE WAS STILL ADMITTED. It was honest
     at the time and it is deleted now, because the thing it certified is gone.

     ── THE FOUNDER'S REQUIREMENT, AND THE THREE LAYERS BUILT FOR IT ──
     "The quote trap must be impossible to hit — no discovery by founder,
     creator, or trader. The unfloored configuration cannot exist on chain."
     Not discouraged, not refused by a branch a caller can route around:

       LAYER 1 — CREATION. `create_launch_bagwork` creates a `NativeQuoteLock`
       at ["quote_vault", mint], which is the exact address
       `InitQuoteConfig.quote_vault` is Anchor `init` on. The generated `init`
       reaches `system_program::allocate` on an account that already holds DATA
       under a NON-SYSTEM OWNER and is refused, inside `try_accounts`, before
       any launchpad handler runs. Not a branch — the runtime account model.

       LAYER 2 — TRADE TIME. `refuse_unfloored_bagwork_trade` on `buy_v2` and
       `sell_v2`, where the launch mint is a REQUIRED slot so the fact cannot
       be omitted. Defence in depth for a state layer 1 makes unreachable;
       `test_creation_theLayer2TradeGateHasNoReachableState_…` measures that.

       LAYER 3 — `refuse_unfloored_bagwork_quote`, in the `init_quote_config`
       handler, reading the launch mint from the REMAINING accounts. It is
       belt-and-braces and NOT what refuses: the specs below show the refusal
       is identical whether that mint is named or omitted, which is precisely
       the difference that used to decide whether the trap was open.

     ── AND WHAT IS DELIBERATELY *NOT* REFUSED ──
     A PLAIN quote market. §4.6's floor only matters where there is a 20% hard
     wall to lift, and a plain launch has no wall at all — so a blanket refusal
     on `init_quote_config` would have deleted the quote-market feature and the
     thirteen specs across tests/big-red.ts, tests/launch-referral.ts and
     tests/gold.ts that drive it. That scoping is driven on chain below, in both
     directions, rather than inferred from other files staying green. */

  it("test_creation_bagworkOnAnUnflooredQuote_cannotBeCreatedAtAll_namedOrOmitted", async () => {
    await deploy(MAX_TAX_BPS);
    // The quote asset the launchpad genuinely USED to admit — a plain
    // 9-decimal SPL mint with no hazardous extension. Nothing is wrong with it
    // except that sigma-bagwork has no §4.6 floor for it, which was the whole
    // trap. It is still accepted on a plain launch, which is what makes this a
    // measurement of the BAGWORK refusal and not of a malformed mint.
    const quoteMint = await freshQuoteAsset(QUOTE_DECIMALS_SUPPORTED);

    // ⚠️ BOTH CALLERS, AND THE EQUALITY OF THE TWO IS THE POINT OF THIS SPEC.
    // `nameLaunchMint: true` is the only shape in which layer 3 can read the
    // mint at all; `false` is what every caller in this repo actually sends,
    // and the omitting caller is the one the deleted spec proved got through.
    // Now they are refused identically, by something neither of them passes.
    for (const nameLaunchMint of [true, false]) {
      const who = nameLaunchMint ? "with the launch mint named" : "with the launch mint OMITTED";
      const refusal = await initQuoteConfigError(quoteMint, { nameLaunchMint });
      assert.isFalse(
        refusal.ok,
        `${who}: a Bagwork launch must not be denominated in an asset with no §4.6 floor`
      );
      // WHAT THE CHAIN ACTUALLY RETURNS. The system program's `allocate`
      // refuses with SystemError::AccountAlreadyInUse — custom error 0x0 —
      // after logging "Allocate: account … already in use".
      assert.match(
        refusal.err, /already in use/,
        `${who}: expected the system program's allocate refusal, got: ${refusal.err.slice(0, 900)}`
      );
      assert.match(
        refusal.err, /custom program error: 0x0/,
        `${who}: SystemError::AccountAlreadyInUse is custom error 0x0, got: ${refusal.err.slice(0, 900)}`
      );

      // ⚠️ THE ERROR MAP, AND IT IS A MAP OF WHAT *CANNOT* FIRE. Each of these
      // names a launchpad gate in `init_quote_config`'s HANDLER. None of them
      // can be reached on a Bagwork market any more, because `try_accounts`
      // fails first — so asserting any of them here would be asserting an
      // error that cannot fire, which is worse than asserting nothing. They
      // are asserted ABSENT instead, which is a real statement: it proves the
      // refusal happened EARLIER than the handler rather than inside it.
      assert.notMatch(
        refusal.err, /BagworkQuoteHasNoFloor/,
        `${who}: layer 3 is NOT what refuses — if this error appears, the lock did not fire and ` +
          `the refusal has silently become a skippable handler branch again`
      );
      assert.notMatch(refusal.err, /QuoteScaleUnsupported/,
        `${who}: the scale is the admitted one, and in any case the scale gate is now unreachable here`);
      assert.notMatch(refusal.err, /GoldQuoteMarketUnsupported/,
        `${who}: this is a Bagwork mint, not a Gold one`);
      assert.notMatch(refusal.err, /HazardousQuoteMint|QuoteMintHazard/,
        `${who}: a plain SPL mint carries no hazardous extension`);

      assert.isFalse(await exists(quoteConfigPda(mint)), `${who}: and no QuoteConfig exists afterwards`);
    }

    // AND THE ERROR IS DECLARED EVEN THOUGH IT CANNOT FIRE HERE, WHICH IS WHY
    // THE `notMatch` ABOVE IS NOT VACUOUS. A `notMatch` against a string the
    // program no longer contains would pass for the wrong reason forever. The
    // launchpad still declares `BagworkQuoteHasNoFloor` — layers 2 and 3 raise
    // it — so the assertions above are testing placement, not spelling.
    const declared = (idlOf("sigma_launchpad").errors as any[]).map((e) => e.name as string);
    assert.include(
      declared, "BagworkQuoteHasNoFloor",
      "binding: the launchpad must still declare BagworkQuoteHasNoFloor, or the notMatch assertions above " +
        "are vacuous and layers 2 and 3 have lost their error"
    );

    // THE LAUNCH IS UNHARMED BY THE REFUSALS: it was never given a QuoteConfig,
    // so it is still SOL-quoted and still priced against the one floor there is.
    await buy(ALICE, FLOOR_BUY);
    const q = await floorReading(ALICE);
    assert.equal(variantOf(q.status), "priced", "the refused launch is still priceable");
    assert.equal(variantOf(q.unit), "nativeSol", "no QuoteConfig means SOL, the launchpad's own convention");
    assert.equal(big(q.floor), floorLamports, "and the floor that applies is the native-SOL one");
  });

  it("test_creation_theRefusalIsTheAccountModel_notABranch_andTheLockIsWhereItLives", async () => {
    // ⚠️ THE SPEC ABOVE PROVES THE REFUSAL HAPPENS. THIS ONE PROVES WHY, SO
    //    THAT A FUTURE CHANGE WHICH WEAKENS THE MECHANISM FAILS HERE EVEN IF
    //    THE REFUSAL ABOVE STILL HAPPENS FOR SOME OTHER REASON.
    // `system_program::allocate` refuses an account on exactly two conditions:
    // non-empty DATA, or a NON-SYSTEM OWNER. Both are asserted below against
    // the live account, because a lock that is merely funded — a lamport-only,
    // system-owned, dataless PDA, which is the shape BIG_RED_SEED and
    // GOLD_VAULT_SEED use elsewhere in this program — would be BYPASSED:
    // Anchor 0.31's generated `init` tops such an account up to rent exemption
    // and then calls `allocate` + `assign`, converting the squat into the very
    // account it was meant to block.
    await deploy(MAX_TAX_BPS);
    const lockAddr = quoteVaultPda(mint);
    const info = await connection.getAccountInfo(lockAddr, "confirmed");
    assert.isNotNull(info, "the lock must exist the moment the Bagwork launch does");
    assert.isTrue(
      info!.data.length > 0,
      "CONDITION 1: non-empty data — a dataless squat is converted by Anchor's init into the account it blocks"
    );
    assert.isTrue(
      info!.owner.equals(launchpad.programId),
      `CONDITION 2: a non-system owner — got ${info!.owner.toBase58()}, expected the launchpad`
    );
    // And it is the typed account the program says it is, carrying the mint it
    // locks — so whoever finds an unexpected account at a "quote_vault" address
    // can decode it and see what it is.
    const lock = await (launchpad.account as any).nativeQuoteLock.fetch(lockAddr);
    assert.isTrue(
      new PublicKey(lock.mint).equals(mint),
      "and it is a NativeQuoteLock naming this launch's mint, not an opaque blob"
    );

    // ⚠️ AND IT IS AT ["quote_vault", mint] AND EMPHATICALLY *NOT* AT
    //    ["quote", mint] — WHICH IS THE CHOICE THE WHOLE VENUE DEPENDS ON, AND
    //    THE ONE A FUTURE "TIDY-UP" WOULD GET WRONG.
    // Squatting the QuoteConfig address itself reads better and is
    // catastrophic: "QuoteConfig is absent" is this program's DEFINITION of
    // "this market is lamport-denominated", tested as
    // `quote_config.data_is_empty()` at six sites (`buy`, `sell`, `migrate`,
    // `top_up_big_red`, `execute_big_red`, `reclaim_big_red`), each of which
    // then unwraps Option quote accounts a SOL launch does not have. So a
    // Bagwork launch must have NO ACCOUNT AT ALL at ["quote", mint] —
    assert.isFalse(lockAddr.equals(quoteConfigPda(mint)), "the lock is not the QuoteConfig address");
    assert.isFalse(
      await exists(quoteConfigPda(mint)),
      "and NOTHING occupies ['quote', mint] on a Bagwork launch: its emptiness is how six call sites " +
        "read this market as lamport-denominated"
    );
    // — and the consequence is driven rather than argued: the LAMPORT path
    // still works. `buy` require!s `quote_config.data_is_empty()` and answers
    // `QuoteMarketUseV2` otherwise, so a lock at the wrong address would brick
    // this launch at creation and fail exactly here, which is strictly worse
    // than the trap it would have closed.
    await buy(ALICE, FLOOR_BUY);
    assert.isTrue(
      (await bal(mint, ALICE.publicKey)) > 0n,
      "the curve still trades in lamports: occupying ['quote_vault', mint] changed no reading of the " +
        "market's denomination"
    );

    // ⚠️ AND NOTHING ELSE CREATES IT, MEASURED RATHER THAN READ OFF THE SOURCE.
    // A PLAIN launch has no lock at its own ["quote_vault", mint], which is
    // exactly why `init_quote_config` still works there — the scoping of the
    // whole refusal is this one account's presence or absence.
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const plainMint = await createPlainLaunch(creator);
    assert.isFalse(
      await exists(quoteVaultPda(plainMint)),
      "a plain launch has NO lock: create_launch_bagwork is the only instruction that creates one"
    );
  });

  it("test_creation_theScaleGateKeepsItsErrorWhereItIsStillReachable_onAPlainMarket", async () => {
    // ⚠️ THIS SPEC MOVED RATHER THAN PASSED, AND THE MOVE IS THE HONEST PART.
    // It was `test_creation_theScaleGateStillRunsFirst_soAWrongScaleQuote
    // KeepsItsOwnError` and it drove a BAGWORK market, asserting that
    // `QuoteScaleUnsupported` won over the new Bagwork clause for a 6- and an
    // 8-decimal quote. On a Bagwork market neither error is reachable now:
    // `try_accounts` fails on the native-SOL quote lock before the handler
    // runs, so every one of this instruction's seven handler gates is dead
    // there. Asserting the old mapping would have been asserting an error that
    // cannot fire; deleting the spec would have dropped the only coverage of
    // the founder's 6-dp and 8-dp refusals. So it runs where the gate is still
    // REACHABLE — a plain launch — and says that it moved.
    //
    // ⚠️ AND ONE CLAIM IS GONE, NOT RELOCATED: THE *ORDERING* BETWEEN THE SCALE
    //    GATE AND THE BAGWORK CLAUSE IS NO LONGER OBSERVABLE ON CHAIN. The only
    // market where the two could ever compete was a Bagwork market with the
    // launch mint named, and that configuration is refused before either gate.
    // The ordering survives in the program only as a source-level comment, and
    // it no longer has a behavioural consequence to pin — which is what makes
    // it safe to lose rather than something hidden here.
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const plainMint = await createPlainLaunch(creator);

    // The founder's pool-type matrix, on the surface that can still answer it:
    //   · 6 decimals — every dollar stable's scale, USDC's included.
    //   · 8 decimals — tokenised equity's, the "stock-paired" case: "explicit
    //     refusal at init_quote_config, same gate as 6 dp".
    // Each refusal is atomic, so the same market takes both attempts and then
    // the admitted scale below.
    for (const decimals of [DOLLAR_STABLE_DECIMALS, EQUITY_QUOTE_DECIMALS]) {
      assert.notEqual(
        decimals, QUOTE_DECIMALS_SUPPORTED,
        `binding: ${decimals} decimals must differ from the admitted scale, or this is not a refusal case`
      );
      const quoteMint = await freshQuoteAsset(decimals, creator.publicKey);
      const refusal = await initQuoteConfigError(quoteMint, {
        launchMint: plainMint,
        creator,
        nameLaunchMint: true,
      });
      assert.isFalse(refusal.ok, `a ${decimals}-decimal quote must be refused`);
      assert.match(refusal.err, /QuoteScaleUnsupported/,
        `the scale gate must name the scale at ${decimals} decimals, got: ${refusal.err.slice(0, 900)}`);
      assert.notMatch(refusal.err, /BagworkQuoteHasNoFloor/,
        `a plain mint is not hooked by sigma-bagwork, so layer 3 must not claim this refusal (${decimals} dp)`);
      assert.isFalse(await exists(quoteConfigPda(plainMint)), "and no QuoteConfig exists afterwards");
    }

    // AND THE ADMITTED SCALE IS ADMITTED, ON THE SAME MARKET THAT JUST REFUSED
    // TWO OTHERS — so the two refusals above are shown to be about the SCALE
    // and not about anything else this fixture happened to get wrong.
    const good = await freshQuoteAsset(QUOTE_DECIMALS_SUPPORTED, creator.publicKey);
    const attempt = await initQuoteConfigError(good, {
      launchMint: plainMint,
      creator,
      nameLaunchMint: true,
    });
    assert.isTrue(
      attempt.ok,
      `the admitted scale must still be admitted on a plain market: ${attempt.err.slice(0, 900)}`
    );
    const qc = await (launchpad.account as any).quoteConfig.fetch(quoteConfigPda(plainMint));
    assert.equal(qc.quoteDecimals, QUOTE_DECIMALS_SUPPORTED, "and the descriptor records the scale it admitted");
  });

  it("test_creation_theRefusalIsScopedToBagwork_aPlainQuoteMarketStillWorks", async () => {
    // ⚠️ THIS IS THE SPEC THE WHOLE DESIGN EXISTS FOR, AND IT IS THE ONE THAT
    //    WOULD CATCH AN OVER-BROAD FIX. The alternative on the table was a
    // blanket refusal on `init_quote_config`, and a quote lock funded for EVERY
    // launch rather than only for Bagwork ones is the same mistake in a new
    // shape: either would make this attempt fail, deleting the quote-market
    // feature and breaking the twenty specs across tests/big-red.ts (10),
    // tests/launch-referral.ts (2 configs driving 8 quote trades) and
    // tests/gold.ts (1) that drive it. A plain launch has no 20% wall, so no
    // floor to miss, so nothing to refuse. If this spec ever fails, the
    // launchpad change is too broad — the fix belongs there, NOT here.
    //
    // AND IT PASSES THE LAUNCH MINT IN THE REMAINING ACCOUNTS, WHICH IS THE
    // STRONGER STATEMENT. Layer 3 is therefore shown to be scoped on the
    // MINT'S HOOK — `mint_hooked_by(mint, BAGWORK_PROGRAM_ID)` — and not merely
    // on whether a mint happens to be present. A legacy-SPL mint is not even
    // owned by Token-2022, so the guard returns on its first line.
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 20);
    const plainMint = await createPlainLaunch(creator);
    const quoteMint = await freshQuoteAsset(QUOTE_DECIMALS_SUPPORTED, creator.publicKey);
    const attempt = await initQuoteConfigError(quoteMint, {
      launchMint: plainMint,
      creator,
      nameLaunchMint: true,
    });
    assert.isTrue(
      attempt.ok,
      `a plain launch's quote market must still be created, even with its own mint named: ${attempt.err.slice(0, 900)}`
    );
    assert.isTrue(await exists(quoteConfigPda(plainMint)), "the QuoteConfig exists: the feature is intact");
    const qc = await (launchpad.account as any).quoteConfig.fetch(quoteConfigPda(plainMint));
    assert.isTrue(new PublicKey(qc.quoteMint).equals(quoteMint), "and it names the quote asset it was given");

    // ── AND THE OTHER ORDERING IS UNREACHABLE, MEASURED RATHER THAN ASSERTED
    //    IN A COMMENT. This market now HAS a QuoteConfig, which is one of the
    //    two states an unfloored Bagwork launch could be reached through — and
    //    it is the half the quote lock does NOT close, because the lock is
    //    created by `create_launch_bagwork` and this market never called it.
    //    What closes this half is older and simpler:
    //    `CreateLaunchBagwork.market` is `init` on ["market", mint], so a Market
    //    that already exists refuses outright — and a QuoteConfig cannot exist
    //    without a Market, because `InitQuoteConfig.market` deserializes one.
    //    Add that no account in the program carries a `close =` constraint and
    //    both existences are monotone: QuoteConfig ⟹ Market ⟹ this refuses.
    //    So `create_launch_bagwork` always runs FIRST, and the quote lock it
    //    creates therefore always precedes any `init_quote_config` on the same
    //    mint. The two closures together are what make the unfloored state
    //    unconstructible; `test_creation_theLayer2TradeGateHasNoReachableState_…`
    //    drives the third door (a pre-hooked mint through `create_launch`).
    //    The identical instruction on a FRESH mint is what every other spec in
    //    this file runs through `deploy`, so the only difference here is that
    //    the Market exists — which is what makes this a measurement of the
    //    ordering rather than of some unrelated account mismatch. Driven on
    //    BOTH markets: the plain one that now carries a QuoteConfig, and the
    //    live Bagwork launch, whose accounts otherwise line up exactly.
    for (const [label, m] of [["the quote-configured plain market", plainMint], ["the live Bagwork market", mint]] as const) {
      const reorder = await createLaunchBagworkOnExistingMarket(m, MAX_TAX_BPS);
      assert.isFalse(
        reorder.ok,
        `${label}: a Bagwork launch cannot be created on a market that already exists`
      );
    }
    assert.isFalse(
      await exists(bagworkConfigPda(plainMint)),
      "and no BagworkConfig was created for the plain launch: it stays plain"
    );
  });

  it("test_creation_theLayer2TradeGateHasNoReachableState_soTheWholeTrapIsClosedAtLayer1", async () => {
    // ⚠️ THIS SPEC STANDS WHERE `test_creation_theGuardIsOmittable_andThat
    //    LIMITisRecorded_notHidden` STOOD, AND IT ASSERTS THE OPPOSITE.
    // That spec PASSED by asserting an unfloored QuoteConfig was still CREATED
    // when the launch mint was omitted, and that the launch landed on
    // `FloorStatus::QuoteHasNoFloor` — "the trap is still open to an omitting
    // caller", in its own words. It was an honest record of a known gap. The
    // gap is closed, so the record is replaced by its inverse: there is no
    // caller, omitting or otherwise, who can produce that state.
    //
    // ── WHAT THIS SPEC IS FOR ──
    // Layer 2 — `refuse_unfloored_bagwork_trade` on `buy_v2` and `sell_v2` —
    // is defence in depth for a configuration layer 1 makes unreachable. It
    // CANNOT be driven from here, and that is the POINT rather than a gap in
    // this file: an unfloored Bagwork launch is a market whose mint carries
    // sigma-bagwork's hook AND which has a `QuoteConfig`, and no sequence of
    // this program's instructions produces one. Rather than fake the state or
    // weaken layer 1 to make layer 2 testable, this spec drives the two
    // closures that make the state unreachable and asserts the one half of
    // layer 2 that IS checkable without it — that the fact it reads cannot be
    // omitted from the wire.
    //
    // ⚠️ SO EXACTLY ONE OF LAYER 2'S BRANCHES HAS NO ON-CHAIN COVERAGE, AND
    //    WHICH ONE IS STATED RATHER THAN LEFT TO BE DISCOVERED.
    //   · THE PASS-THROUGH IS COVERED, heavily and by accident of being on the
    //     money path: `refuse_unfloored_bagwork_trade` runs on EVERY `buy_v2`
    //     and `sell_v2`, so the sixteen quote-trade call sites across
    //     tests/big-red.ts (8) and tests/launch-referral.ts (8) drive its
    //     `Ok(())` arm on an unhooked mint every time. A gate that refused too
    //     broadly would fail there, which is the regression that matters most
    //     to a live market.
    //   · THE REFUSING BRANCH IS COVERED IN RUST, NOT HERE, AND THAT GAP IS NOW
    //     CLOSED. It used to be covered nowhere at all. It now lives in
    //     `mod unfloored_bagwork_trade_tests` at the foot of
    //     programs/sigma-launchpad/src/lib.rs, which drives
    //     `refuse_unfloored_bagwork_trade` directly off synthetic Token-2022
    //     mint bytes — the one thing a localnet suite cannot do once layer 1
    //     makes the state unconstructible. Eight units
    //     (`npm run verify:rust-units`): a BAGWORK_PROGRAM_ID-hooked mint on a
    //     non-native quote is refused `BagworkQuoteHasNoFloor`; the same mint on
    //     `NATIVE_QUOTE` passes; a plain mint, a legacy SPL mint, and a mint
    //     hooked by sigma_gold / sigma_paperhands / an unrelated id all pass on
    //     a non-native quote (the clauses that keep the refusal narrow); a
    //     Bagwork hook whose authority is NOT burned does not count as a
    //     Bagwork launch; and the floored quote returns before the mint is ever
    //     unpacked, proved by handing the function unpackable bytes.
    //   · WHAT STILL HAS NO COVERAGE IN EITHER PLACE, said plainly: nothing
    //     anywhere drives `BagworkQuoteHasNoFloor` out of `buy_v2` or `sell_v2`
    //     AS INSTRUCTIONS, because that needs the unconstructible state. The
    //     wiring between the two — that both handlers call the function at all,
    //     and off a slot no caller can omit — is asserted instead, by
    //     scripts/verify-quote-registry.ts §13c against the source and by the
    //     IDL loop at the foot of this spec. Units + wiring, not an end-to-end
    //     refusal.

    // ── CLOSURE 1: A BAGWORK LAUNCH CANNOT ACQUIRE A QUOTECONFIG ──
    await deploy(MAX_TAX_BPS);
    const quoteMint = await freshQuoteAsset(QUOTE_DECIMALS_SUPPORTED);
    const locked = await initQuoteConfigError(quoteMint, { nameLaunchMint: false });
    assert.isFalse(locked.ok, "CLOSURE 1: the native-SOL quote lock refuses the QuoteConfig");
    assert.match(locked.err, /already in use/, `CLOSURE 1 refusal: ${locked.err.slice(0, 900)}`);
    assert.isFalse(await exists(quoteConfigPda(mint)), "CLOSURE 1: so the market has no quote descriptor");

    // ── CLOSURE 2: A MARKET WITH A QUOTECONFIG CANNOT ACQUIRE A BAGWORK MINT ──
    // The complementary ordering, which is where the launchpad's own layer-3
    // docblock says its residual case lives: "a Bagwork-HOOKED mint launched
    // through plain `create_launch`". It cannot be. `CreateLaunch.mint` is
    // Anchor `init`, so the mint must be brought into existence BY that
    // instruction, and a mint already carrying a TransferHook extension holds
    // data under Token-2022 — the same two conditions
    // `system_program::allocate` refuses on that make the quote lock work.
    const hooked = await createPlainLaunchOnABagworkHookedMint(MAX_TAX_BPS);
    assert.isFalse(
      hooked.ok,
      "CLOSURE 2: create_launch must not be able to open a market on a mint that already carries " +
        "sigma-bagwork's hook — if it can, there is a market with a Bagwork mint and no quote lock, " +
        "and the trap is open again through that door"
    );
    assert.match(
      hooked.err, /already in use/,
      `CLOSURE 2: expected the account model's refusal on the init'd mint, got: ${hooked.err.slice(0, 900)}`
    );

    // ⚠️ AND THE OTHER TWO CREATION INSTRUCTIONS ARE *NOT* DRIVEN HERE, SAID
    //    PLAINLY. `create_launch_gold` and `create_launch_marketing` take a
    // pre-initialized Token-2022 mint (`#[account(mut)]`, not `init`) and each
    // pins its hook to its OWN program — `hook.program_id == Some(sigma_gold::ID)`
    // under `GoldMintExtensions`, `== Some(sigma_paperhands::ID)` under
    // `MarketingMintExtensions`, both with `types.len() == 1` — so a
    // sigma-bagwork hook is refused by them too. Those two instructions need
    // their own fixtures (a Gold config and vault, a paperhands period) and
    // live in tests/gold.ts and tests/marketing-allocation.test.ts; this file
    // does not reach into them, and the claim above is a reading of the
    // program rather than a measurement made here.

    // ── THE HALF OF LAYER 2 THAT IS CHECKABLE WITHOUT THE STATE ──
    // The gate reads "is this a Bagwork launch" off the launch MINT. That fact
    // is non-omittable only because the mint is a REQUIRED slot on both
    // instructions — this crate dropped `allow-missing-optionals`, so a
    // trailing `Option<>` account would NOT be optional on the wire either,
    // but an account marked optional in the IDL invites a client to send None
    // and is a different contract. Read off the IDL the build just wrote, so a
    // future edit that makes either slot optional fails here.
    const idl = idlOf("sigma_launchpad");
    for (const name of ["buy_v2", "sell_v2"]) {
      const ix = (idl.instructions as any[]).find((i) => i.name === name);
      assert.isDefined(ix, `binding: the IDL must declare ${name}`);
      const slot = (ix.accounts as any[]).find((a) => a.name === "mint");
      assert.isDefined(slot, `${name} must name the launch mint, or layer 2 has nothing to read`);
      assert.notEqual(
        slot.optional, true,
        `${name}.mint must be REQUIRED: an optional slot is a fact a caller can decline to supply`
      );
    }
  });

  /* ═══════════════════════════════════════════════════════════════════════════
     §4.1 WHOSE ROW IT IS — the window base is a ledger row, and only the wallet
     may open one

     ⚠️ THESE TWO SPECS EXIST BECAUSE THE DEFECT THEY PIN WAS REAL AND SHIPPED
     IN THIS CRATE, AND BECAUSE §4.1 SAYS SOMETHING THE PROGRAM CAN ONLY MEAN
     IF THE ROW IS HONEST. The spec's base is "the wallet's balance at the
     moment the window opens"; the program's base is `HolderState.tracked_balance`
     at that moment. Those are the same number only while the row agrees with the
     chain — and `enroll` used to take `owner: UncheckedAccount` under the comment
     "Anyone may enroll any wallet", with an OPTIONAL token account. So a stranger
     could write a row tracking zero for a wallet that already held tokens, and
     20% of zero is zero: the victim's next movement out, of any size, hit the
     wall and refused with `FloorEmptyBag` — for the price of the rent, for the
     life of the mint, with no instruction anywhere that re-read the chain.

     The first spec pins the gate (nobody else's row) and that the wallet it was
     aimed at is unharmed. The second pins the repair, because the wallet can
     still reach that state ON ITS OWN and `FloorEmptyBag`'s message now promises
     a way back by name.
     ═══════════════════════════════════════════════════════════════════════════ */

  it("test_enroll_aStrangerCannotOpenARowOnAFundedWallet_andTheWalletItWouldHaveWalledSellsItsTwentyPercent", async () => {
    await topUp(WHALE, VICTIM, STRANGER);
    await deploy(MAX_TAX_BPS);
    // A funded wallet with NO ledger row — the attack's precondition, and a
    // state the chain reaches on its own: the hook requires an enrolled SOURCE,
    // never an enrolled destination, so a wallet can buy before it ever enrols.
    await fundAbove(VICTIM, floors(12n), { noRow: true });
    const holder = holderPda(mint, VICTIM.publicKey);
    assert.isFalse(await exists(holder), "precondition: the victim holds tokens and has no row");
    const bag = await bal(mint, VICTIM.publicKey);
    assert.isTrue(bag > BPS, "precondition: a bag big enough for 20% to be a real number");

    // ── THE GRIEF, ATTEMPTED FOR REAL ──
    // STRANGER pays the rent and signs, names VICTIM as the owner, and omits
    // VICTIM's token account — the three things that used to be allowed
    // together. The transaction carries no signature for VICTIM, because VICTIM
    // never agreed to anything, and that is exactly what `Enroll.owner: Signer`
    // now requires.
    const grief = await enrollError(VICTIM, { noOwnerToken: true, by: STRANGER });
    assert.isFalse(grief.ok, "a stranger must not be able to open a row on another wallet");
    assert.match(
      grief.err,
      /signature verification|missing signature|Signature verification failed/i,
      `expected the runtime to refuse an unsigned owner, got: ${grief.err.slice(0, 800)}`
    );
    // AND IT WROTE NOTHING. A refused transaction persists no state, so there is
    // no row at all — not a row tracking zero, which is the whole difference.
    assert.isFalse(await exists(holder), "the refused grief left no row behind");

    // ── AND THE WALLET IT WAS AIMED AT IS UNHARMED ──
    // VICTIM enrols itself, with its own token account, and takes the whole 20%
    // its real bag entitles it to. Under the old shape this sale refused at one
    // unit with `FloorEmptyBag`.
    await enroll(VICTIM);
    const row = await bwAccount.holderState.fetch(holder);
    assert.equal(big(row.trackedBalance), bag, "its own enrolment tracks the bag it actually holds");
    const refusal = await sellError(VICTIM, pct(bag, HARD_WALL_BPS));
    assert.isTrue(refusal.ok, `the griefed wallet must sell its 20%: ${refusal.err.slice(0, 800)}`);
    assert.isFalse(await trySell(VICTIM, 1n), "and the wall is still a wall one unit past it");
  });

  it("test_enroll_aWalletThatDesyncsItsOwnRowIsWalledByItsOwnName_andResyncIsTheWayBack", async () => {
    await topUp(WHALE, CAROL);
    await deploy(MAX_TAX_BPS);
    await fundAbove(CAROL, floors(12n), { noRow: true });
    const bag = await bal(mint, CAROL.publicKey);

    // THE ONE REMAINING WAY IN, AND IT IS THE WALLET'S OWN: enrol while already
    // holding, without passing the token account. `owner_token` is an `Option`
    // and `.unwrap_or(0)` is what it means — which is right for a wallet holding
    // nothing yet, and a desynced row for this one.
    await enroll(CAROL, { noOwnerToken: true });
    const holder = holderPda(mint, CAROL.publicKey);
    assert.equal(
      big((await bwAccount.holderState.fetch(holder)).trackedBalance), 0n,
      "the row tracks zero while the wallet holds a bag above the floor"
    );

    // ── WALLED AT ONE UNIT, AND BY ITS OWN NAME ──
    // Not `HardWall`: the row says there is no bag, and `HardWall`'s message
    // ("while the bag is worth 10 SOL or more") would be false about it.
    const walled = await sellError(CAROL, 1n);
    assert.isFalse(walled.ok, "a row tracking zero is over 20% of zero at one unit");
    assert.match(walled.err, /FloorEmptyBag/, `expected FloorEmptyBag, got: ${walled.err.slice(0, 800)}`);
    assert.notMatch(walled.err, /HardWall/, "and it must not borrow the 10 SOL message");

    // ── THE WAY BACK, WHICH THE MESSAGE NAMES ──
    await resync(CAROL);
    assert.equal(
      big((await bwAccount.holderState.fetch(holder)).trackedBalance), bag,
      "resync puts the row on the balance the token account shows"
    );
    assert.isTrue(await trySell(CAROL, pct(bag, HARD_WALL_BPS)), "and the window opens on the real bag");
    assert.isFalse(await trySell(CAROL, 1n), "with the wall where §4.2 puts it, not removed");
  });

  /* §3 The reward asset is the launch token */

  it("test_claim_paysLaunchTokens_untaxed", async () => {
    await aliceFunded(MAX_TAX_BPS);
    // ⚠️ THIS DOCBLOCK RECORDED A DEFECT. IT NOW RECORDS THE FIX, AND THE
    //    ASSERTION IT USED TO JUSTIFY IS GONE.
    //
    // WHAT IT SAID. `claim_reflections` pays the SMALLEST GROSS whose net is at
    // least what is owed (A10 (d)) — the payout is itself a taxed transfer, so
    // it withdraws `owed/(1 − rate)` and Token-2022 withholds the difference in
    // the claimant's own account. `take_income` used to credit the WHOLE
    // withheld fee to `acc_per_share`, so a harvested vault held EXACTLY the
    // sum of what it owed: the gross-up could only be funded out of tax the
    // claimant was NOT entitled to. That made holder concentration a
    // precondition of the claim path, and this spec said so in a line that
    // began `precondition:` —
    //     assert.isTrue(pot > owed, "the accumulator must hold more than
    //                                ALICE is owed … the fixture needs a
    //                                second holder large enough …")
    // — which DOCUMENTED the defect and then depended on it. A floor-sized BOB
    // put ALICE at ~64% of the eligible supply, safely under `1 − rate`, so the
    // spec passed and the trap stayed invisible. A sole holder failed every
    // time, on the first claim, with nobody else's accrual to borrow from.
    //
    // WHAT IS TRUE NOW. The founder's hold-back (2026-10-05): `take_income`
    // credits `fee − fee_on_fee` and leaves `fee_on_fee` in the vault as
    // `BagworkConfig.retained_float` — permanent working float, named on chain.
    // So `vault >= grossup(everything owed)` is an invariant of the ACCOUNTING,
    // not a fact about who holds what, and BOB IS NO LONGER LOAD-BEARING FOR
    // THIS CLAIM. He stays because a two-holder claim is the ordinary case
    // worth driving here — but his irrelevance is ASSERTED rather than claimed:
    // the sole-holder worst case is checked below against this launch's own
    // live numbers, and driven end to end on a launch with exactly one holder
    // in tests/bagwork-reflections.ts ("the hold-back" describe).
    await buy(BOB, FLOOR_BUY);
    const owed = await claimable(ALICE);
    assert.isTrue(owed > 0n, "precondition: ALICE accrued reflections");

    // ── THE HOLD-BACK, MEASURED ON THIS LAUNCH BEFORE THE CLAIM IS SENT ──
    await sweepToVault();
    const vault = await accumulatorVaultSpendable();
    const acct = await bagworkAccounting();
    assert.isTrue(acct.float > 0n, "the tax-on-the-tax was held back, and the config says how much");
    assert.equal(vault, acct.collected, "a harvested vault that has paid nothing holds every unit ever withheld");
    // AND THE WORST CASE THERE IS, ON THIS LAUNCH'S OWN FIGURES: if ONE wallet
    // were owed everything the index was ever given, the gross-up would still
    // fit. That is what makes BOB's size irrelevant, and it is the assertion
    // that would have failed before the hold-back.
    assert.isTrue(
      (await grossUpFor(acct.credited)) <= vault,
      `the sole-holder worst case must fit: a claim of the whole credited pot ${acct.credited} needs ` +
        `${await grossUpFor(acct.credited)} and the vault holds ${vault} (retained_float ${acct.float})`
    );
    // And the old credit would NOT have fitted — reconstructed from this
    // launch's own accounts, so the spec is seen to cover the defect rather
    // than merely to pass. Under the whole-fee credit the index would have been
    // given `collected` instead of `credited`.
    assert.isTrue(
      (await grossUpFor(acct.collected)) > vault,
      `the old whole-fee credit owed ${acct.collected}, which needs ${await grossUpFor(acct.collected)} of ${vault}`
    );
    assert.isTrue(owed <= acct.credited, `nobody is owed more than was credited (owed ${owed}, credited ${acct.credited})`);

    const bal0 = await bal(mint, ALICE.publicKey);
    const acc0 = await accumulator();
    const paid = await claim(ALICE);
    assert.isTrue(paid >= owed && paid <= owed + 1n, `a claim pays everything claimable: netted ${paid} for ${owed} owed`);
    assert.equal((await bal(mint, ALICE.publicKey)) - bal0, paid, "in LAUNCH TOKENS: the balance grows by exactly the amount netted");
    assert.equal(await accumulator(), acc0, "a payout is the tax's destination, not a taxed movement");
    assert.equal(await claimable(ALICE), 0n, "and drains the balance");
    assert.isFalse(await disqualified(ALICE), "claiming is not a sell");
    // The float is working float: paying a claim does not spend it.
    assert.equal((await bagworkAccounting()).float, acct.float, "the hold-back survives the claim it funded");
  });
});
