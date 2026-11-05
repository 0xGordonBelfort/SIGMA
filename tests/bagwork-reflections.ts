/**
 * claim_reflections, on chain — THE CORE BAGWORK MECHANIC, AND THE ONE PART OF
 * THE PORT THAT HAD NO RUNTIME COVERAGE.
 *
 * ── WHY THIS FILE EXISTS SEPARATELY FROM tests/bagwork.ts ────────────────────
 * tests/bagwork.ts mirrors all thirty-eight of BAGWORK_CONTRACT_SPEC.md's
 * specs and drives §4.6's floor end to end. This file is the CLAIM path only:
 * `claim_reflections` is an INFLOW to the claimant, the floor is consulted only
 * on an outflow past the 20% wall (`throttle_core`), and so the whole claim
 * path runs here on a plain SOL-quoted fair launch that never touches the DEX.
 *
 * ⚠️ THE LAST DESCRIBE BELOW IS NOT THE FINDING IT USED TO BE, AND THE CHANGE
 * IS THE POINT. It used to measure a SOL-quoted launch having NO FLOOR AT ALL:
 * the floor was one figure in dollars plus an authority-written registry naming
 * which mint counted as a dollar, native SOL could never be registered, and so
 * every SOL-quoted launch answered `QuoteNotStable` and stayed walled at
 * 20%/day — on the only kind of launch the chain admits. §4.6's escape hatch
 * did not exist in practice. The registry is gone, and so is the dollar figure:
 * the floor is now ONE COMPILED CONSTANT, `FLOOR_SOL` (10 SOL in lamports),
 * reached through a `match` on the launch's quote mint that has a single arm.
 * NATIVE SOL IS THE ONLY QUOTE ASSET WITH A FLOOR — every other one answers
 * `QuoteHasNoFloor` and is walled at every size, which is stricter than a floor
 * rather than weaker, since a floor's only power is to LIFT the wall. So a
 * SOL-quoted launch is PRICED, and this fixture is SOL-quoted. The describe
 * below measures that, including the sub-floor bag clipping out in one movement:
 * the case §4.6 exists for, which nothing could reach before this round.
 *
 * ── WHAT IS PINNED HERE, AND WHY EACH ONE ───────────────────────────────────
 *  1. Reflections accrue from the tax on real trades, and the accrual matches
 *     the hook's own arithmetic mirrored in TS (pending + tracked × Δindex/2^64).
 *  2. THE CLAIMANT'S HOLDER ROW IS PASSED TWICE IN ONE INSTRUCTION — once as
 *     ClaimReflections' named `holder` (which the `settle_claim` CPI mutates)
 *     and again as the hook's RESOLVED DESTINATION ROW at extras slot 7 (which
 *     the hook mutates, in the same transaction, after the CPI returned). The
 *     porter reasoned this was safe and could not observe it. It is observed
 *     here: the duplicate is asserted in the built instruction's key list, both
 *     entries writable, and then the transaction is sent and must land.
 *  3. THE GROSS-UP, AGAINST THE MINT'S LIVE FEE SCHEDULE. The payout is a taxed
 *     transfer, so the launchpad pays the smallest gross whose net is at least
 *     what is owed. Read off the mint with the library's own
 *     `calculateEpochFee` — the same function shape the program calls on chain —
 *     never off the `tax_bps` the test asked for.
 *  4. THE CLAIMANT NETS EXACTLY WHAT WAS DUE, TO THE UNIT. Not "at least":
 *     the minimal gross-up makes the net exact, and a one-unit overpay would be
 *     the accumulator leaking.
 *  5. `settle_claim` ZEROES PENDING CORRECTLY — the second thing the porter
 *     could not observe. Pending is zero after the claim, the row's `acc_paid`
 *     is stamped at the live index, the mirror agrees nothing is owed, and a
 *     SECOND claim reverts `BagworkNothingToClaim`. This is not a formality:
 *     the hook checkpoints the SAME ROW again a few instructions later as the
 *     transfer's destination, and a checkpoint that re-folded would silently
 *     resurrect what was just paid.
 *  6. A claim's own withheld fee is NOT income (`is_claim_payout`), so paying a
 *     holder cannot inflate the accumulator it was paid from.
 *  7. A wallet enrolled but never funded is owed nothing and is REFUSED, not
 *     paid zero — no branch in the spec, zero accrual by construction.
 *  8. The holder row's seeds bind it to the signer: BOB naming ALICE's row is
 *     refused and nothing moves for either of them.
 *  9. A SOL-QUOTED LAUNCH IS PRICED, AGAINST THE FLOOR THE PROGRAM ITSELF
 *     REPORTS (the last describe). `quote_holdings` answers `Priced`, in
 *     `NativeSol`, and the floor it names is read out of the program's own
 *     answer rather than retyped here. This fixture's bags are SUB-FLOOR, so
 *     the counterpart is observed too: the whole bag leaves in ONE movement,
 *     which is §4.6's escape hatch working rather than being argued for.
 * 10. And a 10% outflow never consults the floor at all — the floor is the
 *     escape hatch, not a precondition for trading. That is why a claim (an
 *     inflow) needs no price at all, and why this file needs no venue pool.
 * 11. THE HOLD-BACK — the last describe, and the one case every spec above
 *     structurally could not reach. A SOLE HOLDER owning 100% of the eligible
 *     supply claims for the FIRST time, which failed 100% of the time before
 *     the founder's hold-back decision (2026-10-05); the harvest lag now
 *     refuses BY NAME rather than as a bare Token-2022 0x1; and the threshold
 *     walk the reproduction measured is driven again in its INVERTED form —
 *     the gross-up fits at every share, with the band that used to fail
 *     required to have been visited. See that describe's own header for what
 *     was measured, what changed, and what it costs.
 *
 * Run: LOCALNET_PORT=18899 SKIP_BUILD=1 ./scripts/test-localnet.sh tests/bagwork-reflections.ts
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
  addExtraAccountMetasForExecute,
  calculateEpochFee,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMintInstruction,
  createInitializeTransferFeeConfigInstruction,
  createInitializeTransferHookInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
  getTransferFeeAmount,
  getTransferFeeConfig,
  harvestWithheldTokensToMint,
} from "@solana/spl-token";
import { assert } from "chai";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultPda, pushFeeVaults } from "./lib/fee-vaults";
import { readFileSync } from "fs";
import { join } from "path";

// ⚠️ ONE COMMITMENT FOR EVERY READ, WRITE AND PREFLIGHT — the same reason
// tests/bagwork.ts states at length: AnchorProvider.env() confirms writes at
// "processed" while a later read at "confirmed" may not see them yet, which
// shows up as an account that "did not exist" one instruction after it was
// created and as a harvest that reads zero one instruction after it landed.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
const connection = provider.connection;

/**
 * ⚠️ NO `anchor.setProvider`, AND NO `anchor.workspace`. THIS IS A BUG FIX.
 *
 * `anchor.workspace` is a Proxy with a PROCESS-WIDE CACHE (anchor 0.31
 * workspace.js: "Return early if the program is in cache"), and it builds each
 * Program against whatever `anchor.setProvider` left global AT FIRST ACCESS.
 * Mocha loads every test file before running any of them, so a file that sets a
 * custom provider and then touches the workspace hands its own connection to
 * EVERY LATER FILE's Program objects.
 *
 * That is not theoretical. With this file loaded first, big-red.ts sent its
 * transactions through this file's "confirmed" connection while still creating
 * its token accounts through its own default-commitment one — and seventeen of
 * its specs died on `AccountNotInitialized (3012)` for an ATA that had just been
 * created, plus `0x1` on an airdrop the other connection could not see yet.
 * Measured: 171 passing alone, 164 passing with these two files added, the
 * nineteen-spec difference entirely inside big-red.
 *
 * Constructing the Programs directly keeps this file's commitment discipline
 * local to this file. Nothing global is mutated, so the cache is left for
 * whoever legitimately owns it.
 */
const idlOf = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "target", "idl", `${name}.json`), "utf8"));
const launchpad = new Program(idlOf("sigma_launchpad"), provider) as Program<any>;
const bagwork = new Program(idlOf("sigma_bagwork"), provider) as Program<any>;
// The DEX program is referenced for its PDAs ONLY — the pool and pool_quote
// accounts the floor reads, both EMPTY on a pre-graduation launch. Nothing here
// initializes the DEX or calls it, which is the whole point: this fixture needs
// no venue pool and so no `seed_venue_pool`.
const DEX_PROGRAM_ID = new PublicKey(idlOf("sigma_dex").address);
type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const bwAccount = bagwork.account as unknown as Fetchable;

/**
 * `FloorStatus`'s variant names IN DECLARATION ORDER, read out of the IDL — and
 * the stored `u8` for one of them.
 *
 * ⚠️ WHY A NUMBER IS UNAVOIDABLE HERE, AND WHY IT IS STILL NOT TYPED IN.
 * `FloorQuote.status` is typed as the enum in the IDL, so a READING decodes to a
 * named variant and the specs below compare names. `BagworkConfig.floor_status`
 * is a stored `u8`, written with `status as u8`, so the account decoder hands
 * back a plain integer with no name attached. The index is therefore looked up
 * in the IDL the program just built instead of being written into the
 * assertion — the enum has already been renumbered once this round (`NoStableSet`
 * and `QuoteNotStable` were deleted), and a hardcoded 5 would have gone on
 * passing against whatever variant inherited the slot.
 *
 * Sound for the reason state.rs gives: the discriminants are required to stay
 * SEQUENTIAL, because Borsh writes the variant index while `as u8` writes the
 * declared discriminant and the stored byte must mean the same thing as the wire
 * enum — so the IDL's variant ORDER is the discriminant. The Rust unit test
 * `the_stored_floor_status_byte_and_the_borsh_encoding_are_the_same_number`
 * fails first if that ever stops being true.
 *
 * ⚠️ LOOKED UP LAZILY, NOT AT MODULE LOAD. Mocha runs every file's module body
 * before any spec, so a throw out here would fail `"before all" hook in
 * "{root}"` and skip every spec in every file — the exact failure this file's
 * fixture comment already warns about. A missing or renamed type must fail the
 * spec that reads it and nobody else's.
 */
let floorStatusVariantsCache: string[] | null = null;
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

const BPS = 10_000n;
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const DECIMALS = 6; // mirrors TOKEN_DECIMALS
const ACC_PRECISION = 1n << 64n; // mirrors sigma-bagwork::ACC_PRECISION
const TAX_BPS = 250; // local — a chosen creator tax inside the 300 bps ceiling, not a mirror of any program constant
const QUOTE_IN = BigInt(LAMPORTS_PER_SOL);
/**
 * §4.6's SOL floor, IN LAMPORTS — the product decision, stated once.
 *
 * ⚠️ BOUND TWICE, AND BOTH BINDINGS EARN THEIR KEEP.
 *   · BUILD TIME — the `// mirrors` annotation. scripts/verify-test-constants.ts
 *     resolves `sigma-bagwork::FLOOR_SOL` (`10 * LAMPORTS_PER_SOL`, in
 *     programs/sigma-bagwork/src/constants.rs) and fails if this literal has
 *     drifted from it. It needs no validator and no deploy, so a change to the
 *     Rust constant breaks the commit that makes it instead of surviving until
 *     someone next runs a localnet suite.
 *   · RUN TIME — the first spec below, against the floor the program REPORTS in
 *     `FloorQuote.floor`. A source comparison cannot tell you the floor PATH
 *     applies that constant; this can. A wrong `match` arm, a unit mix-up, or a
 *     stale `.so` leaves both source files agreeing and fails only here.
 *
 * Mirrorable only since the gate learned to strip `_` inside numeric literals
 * rather than across the whole expression: while it did the latter,
 * `10 * LAMPORTS_PER_SOL` normalised to `10 * LAMPORTSPERSOL`, resolved to
 * nothing, and the gate failed the ANNOTATION without comparing the numbers —
 * so `// local` was the honest marking then and is not now.
 */
const FLOOR_SOL = 10_000_000_000; // mirrors sigma-bagwork::FLOOR_SOL
/**
 * The same floor in WHOLE SOL, DERIVED — the product figure is typed once,
 * above, where the gate checks it. Message readability only, and not an
 * independent number, so it needs no marking of its own.
 */
const FLOOR_SOL_IN_WHOLE_SOL = FLOOR_SOL / LAMPORTS_PER_SOL;

/** Past SNIPE_FEE_WINDOW_SECONDS (3). See `deployFresh`. */
const SNIPE_WINDOW_WAIT_MS = 4_200; // local — wall-clock, not a program constant
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const keeper = LAUNCHPAD_CONFIG_AUTHORITY; // the launchpad Config.authority this file claims with — the ONE key every suite shares (tests/lib/launchpad-authority.ts)
/**
 * ⚠️ FOLLOW WHOEVER OWNS THE CONFIG, DO NOT ASSUME IT IS US.
 * The launchpad config is a SINGLETON claimed by whichever suite gets there
 * first in a full run, and `Buy.treasury` carries `address =
 * config.platform_treasury` — so a hard-coded treasury makes every buy here
 * fail with a ConstraintAddress whenever another file claimed it. Measured: the
 * whole fixture died in a seven-file run while passing on its own. Overwritten
 * from the live config in `fixture()`; helpers read it at call time.
 */
let treasury = Keypair.generate().publicKey;
const CREATOR = Keypair.generate();
const ALICE = Keypair.generate();
const BOB = Keypair.generate();
const DAVE = Keypair.generate(); // enrolls, never buys
/**
 * THE SOLE HOLDER, AND THE WALLETS THAT WALK ITS SHARE BACK DOWN — the last
 * describe's cast, on a launch of its own. See `THE HOLD-BACK` below for why a
 * second launch is unavoidable: this file's main fixture funds TWO holders, and
 * two holders is precisely the condition that hid the defect.
 */
const SOLO = Keypair.generate();
const DILUTERS = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
const ACTORS = [CREATOR, ALICE, BOB, DAVE, SOLO, ...DILUTERS];

const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, programId)[0];
const lpConfig = () => pda([seed("config")], launchpad.programId);
const marketPda = (m: PublicKey) => pda([seed("market"), m.toBuffer()], launchpad.programId);
const vaultTokenPda = (m: PublicKey) => pda([seed("vault"), m.toBuffer()], launchpad.programId);
const vaultAuthPda = (m: PublicKey) => pda([seed("vault"), m.toBuffer(), seed("auth")], launchpad.programId);
const bigRedVaultPda = (m: PublicKey) => pda([seed("bigred"), m.toBuffer()], launchpad.programId);
const contributionPda = (market: PublicKey, user: PublicKey) =>
  pda([seed("contribution"), market.toBuffer(), user.toBuffer()], launchpad.programId);
const accumAuthPda = (m: PublicKey) => pda([seed("bagwork_vault"), m.toBuffer()], launchpad.programId);
const bagworkConfigPda = (m: PublicKey) => pda([seed("bagwork"), m.toBuffer()], bagwork.programId);
const holderPda = (m: PublicKey, owner: PublicKey) =>
  pda([seed("holder"), m.toBuffer(), owner.toBuffer()], bagwork.programId);
const extraMetasPda = (m: PublicKey) =>
  pda([seed("extra-account-metas"), m.toBuffer()], bagwork.programId);

const ata = (m: PublicKey, owner: PublicKey) =>
  getAssociatedTokenAddressSync(m, owner, true, TOKEN_2022_PROGRAM_ID);
const big = (v: BN | number | bigint) => BigInt(v.toString());
async function bal(m: PublicKey, owner: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, ata(m, owner), "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
/** What Token-2022 is holding back inside `owner`'s account, un-harvested. */
async function withheld(m: PublicKey, owner: PublicKey): Promise<bigint> {
  const acct = await getAccount(connection, ata(m, owner), "confirmed", TOKEN_2022_PROGRAM_ID);
  return getTransferFeeAmount(acct)?.withheldAmount ?? 0n;
}
async function exists(addr: PublicKey) {
  return (await connection.getAccountInfo(addr, "confirmed")) !== null;
}
async function airdrop(pubkey: PublicKey, amountSol: number) {
  const sig = await connection.requestAirdrop(pubkey, amountSol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
async function send(ixs: TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...ixs);
  return sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
}

/** THE MINT'S LIVE FEE SCHEDULE — read off chain, never from TAX_BPS. */
async function liveFee(m: PublicKey, amount: bigint): Promise<bigint> {
  const info = await getMint(connection, m, "confirmed", TOKEN_2022_PROGRAM_ID);
  const cfg = getTransferFeeConfig(info);
  assert.isNotNull(cfg, "the launch mint must carry a TransferFeeConfig");
  const { epoch } = await connection.getEpochInfo();
  return calculateEpochFee(cfg!, BigInt(epoch), amount);
}
/**
 * The smallest gross whose net is at least `due`, on the mint's live schedule —
 * the TS mirror of claim_reflections' closed form PLUS its bounded correction.
 * The correction is not decoration: the closed form can land a unit short
 * through the extension's own ceiling rounding.
 */
async function grossUpFor(m: PublicKey, due: bigint): Promise<bigint> {
  const info = await getMint(connection, m, "confirmed", TOKEN_2022_PROGRAM_ID);
  const cfg = getTransferFeeConfig(info)!;
  const { epoch } = await connection.getEpochInfo();
  const bps = BigInt(cfg.newerTransferFee.transferFeeBasisPoints);
  assert.isTrue(bps < BPS, "a 100% rate has no finite gross-up");
  const denom = BPS - bps;
  let g = (due * BPS + denom - 1n) / denom;
  for (let i = 0; i < 64; i++) {
    const net = g - calculateEpochFee(cfg, BigInt(epoch), g);
    if (net >= due) return g;
    g += 1n;
  }
  throw new Error("binding: the gross-up correction did not converge");
}

/** The mint's LIVE transfer-fee rate in bps — read off chain, never TAX_BPS. */
async function liveFeeBps(m: PublicKey): Promise<bigint> {
  const info = await getMint(connection, m, "confirmed", TOKEN_2022_PROGRAM_ID);
  const cfg = getTransferFeeConfig(info);
  assert.isNotNull(cfg, "the launch mint must carry a TransferFeeConfig");
  const { epoch } = await connection.getEpochInfo();
  // `calculateEpochFee` picks the schedule for `epoch`; the rate has to be read
  // off the SAME leg or a two-schedule mint would be measured against the wrong
  // one. Both legs are the creator's rate on a mint this venue created.
  const fee = cfg!;
  const older = BigInt(fee.olderTransferFee.epoch);
  const newer = BigInt(fee.newerTransferFee.epoch);
  const leg = BigInt(epoch) >= newer ? fee.newerTransferFee : fee.olderTransferFee;
  assert.isTrue(newer >= older, "binding: the newer schedule cannot predate the older one");
  return BigInt(leg.transferFeeBasisPoints);
}

let mint: PublicKey;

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

/** Create the wallet's token account and its holder row, once. */
async function enroll(wallet: Keypair) {
  const holder = holderPda(mint, wallet.publicKey);
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      wallet.publicKey, ata(mint, wallet.publicKey), wallet.publicKey, mint, TOKEN_2022_PROGRAM_ID
    ),
  ];
  if (!(await exists(holder))) {
    ixs.push(
      await (bagwork.methods as any)
        .enroll()
        .accountsPartial({
          payer: wallet.publicKey,
          owner: wallet.publicKey,
          mint,
          config: bagworkConfigPda(mint),
          holder,
          ownerToken: ata(mint, wallet.publicKey),
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    );
  }
  await send(ixs, [wallet]);
}

/** Append the hook's accounts for the transfer an instruction will make. */
async function withHook(ix: TransactionInstruction, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  await addExtraAccountMetasForExecute(
    connection, ix, bagwork.programId, source, mint, destination, owner, 0n, "confirmed"
  );
  return ix;
}

/** A curve buy. The tax is withheld in the BUYER's account and is the accumulator's income. */
async function buy(wallet: Keypair, lamports: bigint) {
  await enroll(wallet);
  const userToken = ata(mint, wallet.publicKey);
  const market = marketPda(mint);
  const ix = await (launchpad.methods as any)
    .buy(new BN(lamports.toString()), new BN(1), [])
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
  // Review 2026-11-01: the creator leg lands in ["fee_vault", creator] (launchpad id).
  pushFeeVaults(ix, launchpad.programId, CREATOR.publicKey);
  await withHook(ix, vaultTokenPda(mint), userToken, vaultAuthPda(mint));
  await send([ix], [wallet]);
}

/**
 * Sweep every withheld fee into the accumulator vault. Permissionless by
 * design: Token-2022's own harvest, then the program's withdraw (it is the
 * mint's withdraw authority and the vault is its only destination).
 */
async function sweepToVault() {
  const candidates = [
    ...ACTORS.map((a) => ata(mint, a.publicKey)),
    vaultTokenPda(mint),
    ata(mint, accumAuthPda(mint)),
  ];
  const sources: PublicKey[] = [];
  for (const c of candidates) if (await exists(c)) sources.push(c);
  await harvestWithheldTokensToMint(
    connection, (provider.wallet as any).payer, mint, sources, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID
  );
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

/** The claim instruction, hook accounts resolved — built but NOT sent. */
async function claimIx(wallet: Keypair): Promise<TransactionInstruction> {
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
  return withHook(ix, ata(mint, accumAuthPda(mint)), ata(mint, wallet.publicKey), accumAuthPda(mint));
}

/* ── the fixture: one SOL-quoted Bagwork launch, two taxed buys ───────────── */
/**
 * ⚠️ `weOwnTheConfig` IS GONE, AND ITS ABSENCE IS A PROPERTY OF THE PROGRAM.
 * It existed so the registry spec could skip itself when another file in a
 * full run had claimed the launchpad `Config` singleton with an authority this
 * file cannot sign for — the usd-stables registry was gated on that authority.
 * sigma-bagwork now has NO account context that takes an authority at all, so
 * no spec in this file depends on who owns the config and none of them can be
 * skipped for that reason.
 */
async function fixture() {
  for (const a of [provider.wallet.publicKey, keeper.publicKey, ...ACTORS.map((x) => x.publicKey)]) {
    await airdrop(a, 200);
  }
  // ⚠️ THE SINGLETON IS CLAIMED ONLY WHEN NOBODY HAS. tests/gold.ts,
  // tests/launch-referral.ts and tests/marketing-allocation.test.ts all do this
  // so the files can share one validator in a full run; an unguarded
  // `initializeConfig` here fails the whole run with "account already in use"
  // whenever another file got there first (measured, not hypothesised).
  if (!(await exists(lpConfig()))) {
    await (launchpad.methods as any)
      .initializeConfig(keeper.publicKey, treasury, TRADE_FEE_BPS, 0)
      .accountsPartial({ config: lpConfig(), payer: provider.wallet.publicKey, systemProgram: SystemProgram.programId })
      .rpc();
  }
  // Whoever claimed it, the trade fee has to be the constant the arithmetic
  // below is stated against. Read, don't assume.
  const cfg = await (launchpad.account as any).config.fetch(lpConfig());
  assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps this file's numbers assume");
  assert.isFalse(cfg.paused, "a paused launchpad cannot create a launch");
  // Follow whoever owns the singleton: `Buy.treasury` carries `address =
  // config.platform_treasury`, so a hard-coded one fails every buy here.
  treasury = new PublicKey(cfg.platformTreasury);

  // ⚠️ NO STABLE MINT, NO REGISTRY, NO `init_pool`. The claim path is an inflow
  // and the floor is read only on an OUTFLOW past the 20% wall, so nothing here
  // touches sigma-dex at all — and with the registry deleted there is no longer
  // an authority-written account anywhere on the floor's path to set up.
  await deployFresh(TAX_BPS);

  // Two taxed buys, both well under the 20% wall on the outflow side (they are
  // inflows to the buyers; the curve vault is a counterparty and never throttled).
  await buy(ALICE, QUOTE_IN);
  await buy(BOB, QUOTE_IN);
}

/**
 * Create a fresh SOL-quoted Bagwork launch at `taxBps` and POINT THIS FILE'S
 * MODULE-LEVEL `mint` AT IT. Returns the new mint.
 *
 * ⚠️ REASSIGNING `mint` IS DELIBERATE AND IS THIS REPO'S OWN PATTERN —
 * tests/bagwork.ts's `deploy` does exactly this, so every helper keeps working
 * on "the live launch" with no threading of a mint through twenty signatures.
 * It is only sound because mocha runs describes in declaration order: the
 * caller below is the `before` of the LAST describe in the file, so nothing
 * that reads the earlier launch runs after it. Add a describe after that one
 * and it inherits this launch, not the fixture's — which is why this note is
 * here rather than in a commit message.
 */
async function deployFresh(taxBps: number): Promise<PublicKey> {
  const mintKp = Keypair.generate();
  const m = mintKp.publicKey;
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen);
  const create = (launchpad.methods as any)
    // Four arguments: `stable_decimals` is GONE (the oracle fix dropped the
    // creator-supplied u8 — decimals are read off the quote mint on chain).
    .createLaunchBagwork({ fairLaunch: {} }, Array(32).fill(0), 0, taxBps)
    .accountsPartial({
      config: lpConfig(),
      market: marketPda(m),
      mint: m,
      vaultToken: vaultTokenPda(m),
      vault: vaultAuthPda(m),
      creator: CREATOR.publicKey,
      bigRedState: pda([seed("bigred_state"), m.toBuffer()], launchpad.programId),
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
      createInitializeTransferFeeConfigInstruction(
        m, null, bagworkConfigPda(m), taxBps, BigInt("18446744073709551615"), TOKEN_2022_PROGRAM_ID
      ),
      createInitializeTransferHookInstruction(m, PublicKey.default, bagwork.programId, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(m, DECIMALS, marketPda(m), null, TOKEN_2022_PROGRAM_ID),
      await create,
    ],
    [CREATOR, mintKp]
  );
  mint = m;
  return m;
}

/* ── the hold-back's three figures, read off chain ─────────────────────────── */
/**
 * What the accumulator vault can actually SPEND — the base `amount`, never the
 * withheld slice.
 *
 * ⚠️ `withheld_amount` IS NOT SPENDABLE AND THAT DISTINCTION IS THE WHOLE OF
 * MODE 1. Until the harvest crank runs, the tax sits inside the
 * `TransferFeeAmount` extension of whichever accounts received the taxed
 * transfers; `transfer_checked` reads only `amount`, so a vault that "holds"
 * the whole tax by one reading holds nothing by the one that matters.
 */
async function vaultSpendable(): Promise<bigint> {
  try {
    const acct = await getAccount(connection, ata(mint, accumAuthPda(mint)), "confirmed", TOKEN_2022_PROGRAM_ID);
    return acct.amount;
  } catch {
    return 0n;
  }
}
/**
 * The three stored figures and the one derived from them.
 *
 * `credited` is what `acc_per_share` was ever given:
 * `total_tax_collected − retained_float − undistributed_tax`. That identity is
 * the auditable one `take_income`'s docblock states, and the Rust unit tests
 * assert it directly; here it is the quantity every assertion below is stated
 * against, so a regression in the hold-back shows up as an arithmetic failure
 * rather than as a mysterious `0x1`.
 */
async function accounting(): Promise<{ collected: bigint; float: bigint; waiting: bigint; credited: bigint }> {
  const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
  const collected = big(c.totalTaxCollected);
  const float = big(c.retainedFloat);
  const waiting = big(c.undistributedTax);
  return { collected, float, waiting, credited: collected - float - waiting };
}
/** Everything every actor is collectively owed right now. */
async function totalOwed(): Promise<bigint> {
  let t = 0n;
  for (const a of ACTORS) t += await claimable(a);
  return t;
}

/* ⚠️ THE FIXTURE IS SCOPED, NOT ROOT-LEVEL. A root `before` that throws aborts
   THE ENTIRE MOCHA RUN — every other file's specs with it, reported as one
   `"before all" hook in "{root}"` failure. Measured on this branch: an
   unguarded root hook here took tests/bagwork.ts's specs down too. Scoped to
   this describe, any failure of mine stays mine. */
describe("sigma-bagwork reflections — on a localnet", () => {
  before(fixture);

describe("claim_reflections — the core Bagwork mechanic, on chain", () => {
  /** Captured by the claim spec and read by the ones after it. */
  let due = 0n;
  let gross = 0n;
  let netted = 0n;
  let taxBefore = 0n;
  let taxAfter = 0n;
  let trackedBefore = 0n;
  let trackedAfter = 0n;

  it("the tax on real trades accrues to an enrolled holder, matching the hook's own arithmetic", async () => {
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    assert.equal(c.taxBps, TAX_BPS, "the launch carries the creator's tax");
    assert.isTrue(big(c.totalTaxCollected) > 0n, "two taxed buys must have been counted as income");
    assert.isTrue(big(c.accPerShare) > 0n, "and distributed: the index moved");
    assert.equal(big(c.undistributedTax), 0n, "with an eligible holder from the first buy, nothing is stranded");

    const owed = await claimable(ALICE);
    assert.isTrue(owed > 0n, "ALICE held through BOB's taxed buy and must be owed something");
    // The mirror against the row's own fields, independently of claimable().
    const row = await bwAccount.holderState.fetch(holderPda(mint, ALICE.publicKey));
    assert.isFalse(row.disqualified, "ALICE made no outflow: she is still eligible");
    const expect = big(row.pending) + (big(row.trackedBalance) * (big(c.accPerShare) - big(row.accPaid))) / ACC_PRECISION;
    assert.equal(owed, expect, "the accrual is pending + tracked × Δindex / 2^64");
    assert.isTrue(owed <= big(c.totalTaxCollected), "nobody can be owed more than was ever collected");
  });

  it("the claimant's holder row is passed TWICE — named `holder` and the hook's resolved destination row — both writable", async () => {
    const ix = await claimIx(ALICE);
    const row = holderPda(mint, ALICE.publicKey);

    // ClaimReflections' own order: 0 owner, 1 mint, 2 bagwork_config, 3 holder.
    assert.isTrue(ix.keys[3].pubkey.equals(row), "slot 3 is the named `holder` account");
    assert.isTrue(ix.keys[3].isWritable, "the named row is written by the settle_claim CPI");

    // Token-2022's Execute appends 5 fixed + 10 extras; the destination row is
    // extras slot 7, i.e. index 2 of the appended extras.
    const hits = ix.keys.filter((k) => k.pubkey.equals(row));
    assert.equal(hits.length, 2, "the row appears exactly twice: the named account and the hook's destination row");
    assert.isTrue(hits.every((k) => k.isWritable), "both entries are writable — the CPI writes one, the hook the other");
    const second = ix.keys.findIndex((k, i) => i > 3 && k.pubkey.equals(row));
    assert.isTrue(second > 3, "the duplicate sits in the appended hook accounts, after the named ones");

    // And the SOURCE row is not resolvable to a holder of its own: the
    // accumulator authority is a counterparty (`is_counterparty`), so the hook
    // never requires a row for it — but Token-2022 resolves the PDA anyway.
    const srcRow = holderPda(mint, accumAuthPda(mint));
    assert.isTrue(ix.keys.some((k) => k.pubkey.equals(srcRow)), "the source row PDA is resolved even though it does not exist");
    assert.isFalse(await exists(srcRow), "the accumulator authority is a counterparty, never a holder");

    // The duplicate is not a runtime conflict: the same transaction lands below.
  });

  it("claim_reflections grosses up on the mint's LIVE fee schedule and the claimant nets exactly what was due, to the unit", async () => {
    await sweepToVault();
    const vault = ata(mint, accumAuthPda(mint));
    const vaultBefore = (await getAccount(connection, vault, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;

    due = await claimable(ALICE);
    assert.isTrue(due > 0n, "binding: nothing to claim");
    gross = await grossUpFor(mint, due);
    const fee = await liveFee(mint, gross);
    assert.equal(gross - fee, due, "the minimal gross-up nets EXACTLY the amount due, never more");
    // And it really is a gross-up, not a no-op: a nonzero tax withholds.
    assert.isTrue(fee > 0n, "binding: at 250 bps the payout is taxed, so the gross exceeds the net");
    assert.isTrue(gross > due, "the gross strictly exceeds the net at a nonzero rate");

    // ⚠️ "THE VAULT HOLDS THE GROSS" IS AN OUTCOME OF THE HOLD-BACK, NOT A
    //    PRECONDITION OF THIS SPEC — AND IT USED TO BE WRITTEN THE OTHER WAY.
    // The line here was `assert.isTrue(vaultBefore >= gross, "binding: …")`,
    // which is a `binding:` marking: "if this fails the FIXTURE is wrong".
    // It was not the fixture. A vault credited the WHOLE withheld fee held
    // EXACTLY what it owed, so `grossup(owed)` overdrew it for any wallet whose
    // share of the pot exceeded `1 − rate`; ALICE is at ~75% here only because
    // this fixture funds TWO holders equally, and the marking turned the
    // concentration that hid the defect into an assumption of the spec. The
    // hold-back makes it a CONSEQUENCE: `take_income` credits the index
    // `fee − fee_on_fee`, so what holders are COLLECTIVELY owed is by
    // construction a net a transfer of the vault's balance can deliver. Stated
    // collectively below, which is strictly stronger than stating it for ALICE.
    const owedAll = await totalOwed();
    const acct = await accounting();
    assert.isTrue(owedAll >= due, "binding: the collective owed must include ALICE's own");
    assert.isTrue(
      vaultBefore >= (await grossUpFor(mint, owedAll)),
      `the hold-back's invariant, collectively: a harvested vault funds the gross-up of EVERYTHING owed ` +
        `(vault ${vaultBefore}, owed ${owedAll}, retained_float ${acct.float})`
    );
    assert.isTrue(acct.float > 0n, "and the reason is named on chain: the tax-on-the-tax was held back");
    assert.isTrue(
      owedAll <= acct.credited,
      `nobody can be owed more than was credited (owed ${owedAll}, credited ${acct.credited})`
    );
    assert.equal(acct.waiting, 0n, "an eligible holder existed from the first buy: nothing is parked");
    // ⚠️ AND THE SURPLUS IS MEASURED, NOT INFERRED — THIS IS THE INVERTED FORM
    //    OF THE REPRODUCTION'S OWN INVARIANT. The scratch reproduction asserted
    //    `pot − totalOwed < 10` on a fully harvested vault: the only slack was
    //    the index's 2^-64 flooring dust, which is exactly why `grossup` had
    //    nothing to draw on. The same difference is now AT LEAST the hold-back.
    assert.equal(
      vaultBefore, acct.collected,
      "a fully harvested vault, before any claim, holds every fee ever withheld"
    );
    assert.isTrue(
      vaultBefore - owedAll >= acct.float,
      `the surplus over what is owed IS the hold-back, not dust ` +
        `(vault ${vaultBefore}, owed ${owedAll}, retained_float ${acct.float})`
    );

    const cfgBefore = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    taxBefore = big(cfgBefore.totalTaxCollected);
    const rowBefore = await bwAccount.holderState.fetch(holderPda(mint, ALICE.publicKey));
    trackedBefore = big(rowBefore.trackedBalance);

    const balBefore = await bal(mint, ALICE.publicKey);
    const withheldBefore = await withheld(mint, ALICE.publicKey);
    await send([await claimIx(ALICE)], [ALICE]);
    netted = (await bal(mint, ALICE.publicKey)) - balBefore;

    assert.equal(netted, due, "ALICE receives the NET to the unit");
    const vaultAfter = (await getAccount(connection, vault, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
    assert.equal(vaultBefore - vaultAfter, gross, "the vault parted with exactly the gross");
    assert.equal(
      (await withheld(mint, ALICE.publicKey)) - withheldBefore,
      gross - due,
      "the difference is withheld inside the claimant's own account, recoverable by the next harvest"
    );

    const cfgAfter = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    taxAfter = big(cfgAfter.totalTaxCollected);
    const rowAfter = await bwAccount.holderState.fetch(holderPda(mint, ALICE.publicKey));
    trackedAfter = big(rowAfter.trackedBalance);
  });

  it("the claim's own withheld fee is NOT income: paying a holder cannot inflate the accumulator", async () => {
    assert.isTrue(taxBefore > 0n, "binding: the claim spec must have run first");
    assert.equal(taxAfter, taxBefore, "total_tax_collected is unchanged by a claim (`is_claim_payout`)");
  });

  it("settle_claim zeroes pending, stamps the index, and the hook's own checkpoint does not resurrect it", async () => {
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    const row = await bwAccount.holderState.fetch(holderPda(mint, ALICE.publicKey));
    assert.equal(big(row.pending), 0n, "pending is zero after the claim");
    assert.equal(big(row.accPaid), big(c.accPerShare), "and acc_paid is stamped at the live index");
    assert.equal(await claimable(ALICE), 0n, "so the mirror agrees nothing is owed");
    // The hook ran on the payout AFTER settle_claim zeroed the row, on the very
    // same account, and credited the net as a normal inflow — and credited it
    // once, not twice.
    assert.equal(trackedAfter - trackedBefore, netted, "the hook credited the claimant's row with exactly the net received");
  });

  it("a SECOND claim reverts BagworkNothingToClaim — nothing is paid twice", async () => {
    let err = "";
    try {
      await send([await claimIx(ALICE)], [ALICE]);
      assert.fail("a second claim with nothing owed must revert");
    } catch (e: any) {
      err = JSON.stringify(e?.logs ?? []) + String(e?.message ?? e);
    }
    assert.match(err, /BagworkNothingToClaim/, `expected BagworkNothingToClaim, got: ${err.slice(0, 600)}`);
    assert.equal(await claimable(ALICE), 0n, "and the row is untouched by the refusal");
  });

  it("an enrolled wallet that never held anything is owed nothing and cannot claim", async () => {
    // DAVE enrolls and buys nothing, so his accrual is zero BY CONSTRUCTION —
    // no branch, no "if he happens to be owed something". The claim must refuse
    // rather than pay zero and burn the gross-up on a no-op transfer.
    await enroll(DAVE);
    assert.equal(await bal(mint, DAVE.publicKey), 0n, "DAVE holds nothing");
    assert.equal(await claimable(DAVE), 0n, "and is owed nothing");
    let err = "";
    try {
      await send([await claimIx(DAVE)], [DAVE]);
      assert.fail("a claim with nothing owed must revert");
    } catch (e: any) {
      err = JSON.stringify(e?.logs ?? []) + String(e?.message ?? e);
    }
    assert.match(err, /BagworkNothingToClaim/, `expected BagworkNothingToClaim, got: ${err.slice(0, 600)}`);
  });

  it("the holder row's seeds bind it to the signer: BOB cannot settle ALICE's row", async () => {
    // The payout can only reach `owner_token`, whose authority is `owner`, and
    // `holder` is seeds-derived from `owner` — so there is no account set in
    // which one wallet claims another's accrual. Asserted, not assumed: BOB
    // signs for himself while naming ALICE's row.
    const ix = await (launchpad.methods as any)
      .claimReflections()
      .accountsPartial({
        owner: BOB.publicKey,
        mint,
        bagworkConfig: bagworkConfigPda(mint),
        holder: holderPda(mint, ALICE.publicKey), // ← not BOB's
        accumulatorAuthority: accumAuthPda(mint),
        accumulatorVault: ata(mint, accumAuthPda(mint)),
        ownerToken: ata(mint, BOB.publicKey),
        bagworkProgram: bagwork.programId,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .instruction();
    await withHook(ix, ata(mint, accumAuthPda(mint)), ata(mint, BOB.publicKey), accumAuthPda(mint));
    const aliceBefore = await bal(mint, ALICE.publicKey);
    const bobBefore = await bal(mint, BOB.publicKey);
    let threw = false;
    try {
      await send([ix], [BOB]);
    } catch {
      threw = true;
    }
    assert.isTrue(threw, "naming another wallet's holder row must be refused by the seeds constraint");
    assert.equal(await bal(mint, ALICE.publicKey), aliceBefore, "nothing moved for ALICE");
    assert.equal(await bal(mint, BOB.publicKey), bobBefore, "and nothing reached BOB");
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   §4.6's FLOOR ON A SOL-QUOTED LAUNCH — PRICED, AND MEASURED RATHER THAN ARGUED
   ═══════════════════════════════════════════════════════════════════════════ */
/**
 * ⚠️ WHAT THIS DESCRIBE USED TO SAY, AND WHY IT COULD NOT STAY.
 * It measured a SOL-quoted launch having no floor at all, twice over: with the
 * `["usd_stables"]` registry absent the status was `NoStableSet`, and with the
 * registry created and a real 6-decimal stable registered the SAME launch
 * answered `QuoteNotStable`. Both refused a 25% outflow by name. That was the
 * honest reading of the former design — and it meant §4.6's 20% wall could
 * never be lifted on ANY launch the chain admits, because native SOL could not
 * be a registered dollar and SOL-quoted is the only kind `init_quote_config`
 * will create. The escape hatch was unreachable on 100% of launches.
 *
 * With the registry deleted the floor is ONE compiled constant, reached by a
 * one-arm `match` on the quote mint, so the same launch is now PRICED. These
 * three specs are the new truth in the same three places: the reading, the
 * sub-floor exit the former design could not reach, and the counterpart that a
 * movement under the wall never asks the floor anything.
 *
 * THE WALL ENGAGING AT OR ABOVE THE FLOOR IS NOT HERE — this fixture's bags are
 * ~1 SOL against a 10 SOL floor, and sizing a bag onto the floor needs the whale
 * and the binary search in tests/bagwork.ts. Both sides of the boundary, and its
 * INCLUSIVE EDGE to the exact lamport, are driven there
 * (test_floor_solQuoted_theBoundaryIsInclusive_atTheExactLamport). The quote
 * assets with NO floor are driven there too; this file never needs one, because
 * a claim is an inflow and inflows never consult the floor.
 */
describe("the floor on a SOL-quoted launch — priced against the program's own FLOOR_SOL", () => {
  /**
   * The floor's own view instruction, over the seeds-bound accounts only.
   *
   * ⚠️ FIVE ACCOUNTS, NOT SIX, AND THE SIXTH IS THE POINT. `usd_stables` — the
   * one global, authority-written account on this path — is gone with the
   * registry. Every account named here is a PDA of THIS LAUNCH'S MINT under the
   * venue's own program ids, so there is nothing left for a creator or for the
   * venue's own authority to substitute.
   */
  async function floorQuote(wallet: Keypair) {
    const balance = await bal(mint, wallet.publicKey);
    assert.isTrue(balance > 0n, "binding: the wallet must hold a bag to value");
    return (bagwork.methods as any)
      .quoteHoldings(new BN(balance.toString()))
      .accountsPartial({
        config: bagworkConfigPda(mint),
        market: marketPda(mint),
        pool: pda([seed("pool"), mint.toBuffer()], DEX_PROGRAM_ID),
        quoteConfig: pda([seed("quote"), mint.toBuffer()], launchpad.programId),
        poolQuote: pda([seed("pool_quote"), mint.toBuffer()], DEX_PROGRAM_ID),
      })
      .view();
  }
  /** ALICE tries to move `bps` of her bag in one window; returns the logs on refusal. */
  async function tryOutflow(bps: bigint): Promise<{ ok: boolean; err: string; before: bigint; amount: bigint }> {
    const before = await bal(mint, ALICE.publicKey);
    const amount = (before * bps) / BPS;
    const ix = await createTransferCheckedWithTransferHookInstruction(
      connection, ata(mint, ALICE.publicKey), mint, ata(mint, BOB.publicKey), ALICE.publicKey,
      amount, DECIMALS, [], "confirmed", TOKEN_2022_PROGRAM_ID
    );
    try {
      await send([ix], [ALICE]);
      return { ok: true, err: "", before, amount };
    } catch (e: any) {
      return { ok: false, err: JSON.stringify(e?.logs ?? []) + String(e?.message ?? e), before, amount };
    }
  }

  it("is Priced, in NativeSol, against a floor the PROGRAM reports — and the reported floor is FLOOR_SOL", async () => {
    const q = await floorQuote(ALICE);
    assert.property(q.status, "priced", `expected Priced, got ${JSON.stringify(q.status)}`);
    assert.property(q.unit, "nativeSol", `expected NativeSol, got ${JSON.stringify(q.unit)}`);
    // ⚠️ THE FLOOR IS READ OUT OF THE ANSWER, NOT RETYPED INTO THE ASSERTION.
    // `FloorQuote.floor` exists so a caller never has to know which constant
    // applied; this is that field used as intended, and then checked against the
    // product decision — 10 SOL. This is the RUN-TIME half of `FLOOR_SOL`'s two
    // bindings: it proves the floor path on the deployed program really applies
    // that constant, where the `// mirrors` annotation on `FLOOR_SOL` proves the
    // literal still matches the Rust source.
    assert.equal(
      big(q.floor),
      BigInt(FLOOR_SOL),
      `§4.6's SOL floor must be exactly ${FLOOR_SOL_IN_WHOLE_SOL} SOL (${FLOOR_SOL} lamports) — the program reports ${q.floor}`
    );
    // A priced reading is a POSITIVE valuation. Zero with a Priced status would
    // be the collapse the former bare-u64 signature allowed.
    assert.isTrue(big(q.value) > 0n, "a priced bag is worth something");
    assert.isTrue(
      big(q.value) < big(q.floor),
      `binding: this fixture's ~1 SOL bag must sit below the floor (value ${q.value}, floor ${q.floor})`
    );
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    // The code comes from the IDL, not from this line: `NoStableSet` and
    // `QuoteNotStable` were deleted this round and everything after them moved
    // down, which is exactly the drift a typed-in number would not notice.
    assert.equal(
      c.floorStatus,
      floorStatusCode("Unconsulted"),
      "FloorStatus::Unconsulted until the first outflow reaches the wall"
    );
  });

  it("a 10% outflow is under the wall, so the floor is never consulted at all", async () => {
    // The floor is the ESCAPE HATCH, not a precondition: a launch trades freely
    // below 20% whether or not it can be valued. This is why claim_reflections
    // — an inflow — needs no price, and why this file needs no venue pool.
    const r = await tryOutflow(1_000n);
    assert.isTrue(r.ok, `10% is under the wall and must land: ${r.err.slice(0, 600)}`);
    assert.equal(await bal(mint, ALICE.publicKey), r.before - r.amount, "the sender parted with the gross");
    const row = await bwAccount.holderState.fetch(holderPda(mint, ALICE.publicKey));
    assert.isTrue(row.disqualified, "10% is over the 5% soft line: eligibility is struck (§3)");
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    assert.equal(
      c.floorStatus,
      floorStatusCode("Unconsulted"),
      "still Unconsulted: a movement under the wall asks the floor nothing"
    );
  });

  it("below the floor the WHOLE bag leaves in one movement, and the config records Priced", async () => {
    // ⚠️ THIS IS THE CASE THE FORMER DESIGN COULD NOT REACH ON ANY LAUNCH.
    // Cumulatively this is 100% of the window base — five times the 20% wall —
    // so the floor IS consulted, and because the bag is worth less than 10 SOL
    // the wall does not bind and the remainder clips out in a single movement.
    // Under the registry this answered QuoteNotStable and was refused.
    const r = await tryOutflow(10_000n);
    assert.isTrue(r.ok, `a sub-floor bag must clip out in one movement: ${r.err.slice(0, 600)}`);
    assert.equal(await bal(mint, ALICE.publicKey), 0n, "the whole bag left");
    // The stamp SURVIVES here, unlike on a refusal: a successful outflow commits
    // it, so the config now carries the reading the wall was judged by.
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    assert.equal(
      c.floorStatus,
      floorStatusCode("Priced"),
      "FloorStatus::Priced — the floor was consulted and the reading was usable"
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   THE HOLD-BACK — THE SOLE HOLDER'S FIRST CLAIM, AND THE THRESHOLD WALK
   ═══════════════════════════════════════════════════════════════════════════
   ⚠️ THESE SPECS WERE A SCRATCH FILE, AND THAT IS WHY THEY ARE HERE.
   The founder asked for the near-100% holder failure to be REPRODUCED before
   anything was fixed. It was — in `.anchor/repro-claim-99pct.ts`, which is
   gitignored, ran once, and would have taken the only evidence of the defect
   with it. This describe is that reproduction promoted into the committed
   suite, with every assertion turned the right way round for the fixed
   program: what the scratch file asserted MUST FAIL, these assert MUST PASS,
   and the figures the old accounting failed at are reconstructed from chain
   data so the band is still visibly covered.

   ── WHAT WAS MEASURED, AND WHAT IT MEANT ──
   The accumulator vault pays reflections IN THE TAXED MINT, so the mint taxes
   its own payouts and `claim_reflections` withdraws `grossup(owed)` to land
   `owed`. `take_income` used to credit the WHOLE withheld fee to
   `acc_per_share`, which made a fully-harvested vault hold EXACTLY the sum of
   what it owed and not one unit more — the scratch file measured
   `pot − totalOwed < 10`, all of it 2^-64 flooring dust. So the withdrawal
   overdrew for any wallet whose share of the pot exceeded `1 − rate`, and
   Token-2022 refused at its own debit check, BEFORE computing the fee and
   BEFORE resolving the hook: a bare `0x1` with no hook frame in the logs,
   which is why the hook was the wrong suspect for as long as it was. At
   300 bps the measured crossing was 97.4032% failing / 96.6696% succeeding,
   and the SOLE HOLDER — share 100% — failed every single time, on the first
   claim, with no second holder to fund the tax on its own tax.

   ── WHAT CHANGED, AND WHAT IT COSTS ──
   `take_income` now credits `fee − fee_on_fee` and leaves `fee_on_fee` in the
   vault as `BagworkConfig.retained_float`. That makes `vault >= grossup(owed)`
   an invariant of the ACCOUNTING rather than a fact about holder
   concentration. The cost is real and chosen: holders receive the tax LESS the
   tax-on-the-tax, which is permanent working float rather than a leak —
   it is what makes every claim payable. ⚠️ NO PERCENTAGE IS TYPED ANYWHERE
   BELOW. The rate is read off the mint's live schedule (`liveFeeBps`) and the
   float is read off the config, because the figure is a CONSEQUENCE of the fee
   schedule and freezing "97%" into a spec would outlive the schedule it
   describes.

   ── WHY A LAUNCH OF ITS OWN ──
   This file's main fixture funds TWO HOLDERS EQUALLY, which puts ALICE at
   ~75% of the pot — comfortably under `1 − rate`, which is exactly why every
   spec above passed against the broken program. Two holders is the condition
   that HID the defect, so reproducing it needs one holder and therefore a
   second launch. `deployFresh` repoints the module-level `mint`; this is the
   LAST describe in the file for that reason. */
describe("the hold-back — a sole holder's first claim, and the gross-up at every share", () => {
  /** sigma-bagwork's ceiling: the worst case for the gross-up, and the rate the scratch reproduction ran at. */
  const WORST_TAX_BPS = 300; // mirrors sigma-bagwork::MAX_TAX_BPS
  /** The sole holder's one buy. A fixture size, not a product number. */
  const SOLO_IN = BigInt(LAMPORTS_PER_SOL); // local — one SOL, a fixture size
  /**
   * The diluters' buys, as FRACTIONS of `SOLO_IN` — chosen so the walk steps
   * across `1 − rate` rather than jumping over it: the first is small enough
   * to leave SOLO above the old crossing, the last large enough to put it well
   * below. Divisors, not lamport figures, so one literal sets the scale.
   */
  const DILUTION_DIVISORS = [50n, 8n, 1n]; // local — fixture sizes, see above

  /** The live rate, and the share above which the OLD accounting could not pay. */
  let rateBps = 0n;
  let thresholdBps = 0n;
  /** The shares the walk actually visited, in bps of total owed. */
  const sharesSeen: bigint[] = [];

  before(async () => {
    await deployFresh(WORST_TAX_BPS);
    // ⚠️ PAST THE SNIPE WINDOW BEFORE THE ONLY BUY. S1 charges a decaying fee
    // on the first SNIPE_FEE_WINDOW_SECONDS of a market — 9,900 bps at the
    // open — cut from the gross BEFORE the curve sees it. A 99% cut buys
    // almost no tokens, so almost no tax, and the specs below would be
    // measuring rounding rather than the hold-back. The fixture above does not
    // wait because nothing in it compares one launch's tax to another's; these
    // specs state the sole holder's share to the basis point, so they do.
    await sleep(SNIPE_WINDOW_WAIT_MS);
    await buy(SOLO, SOLO_IN);
    rateBps = await liveFeeBps(mint);
    assert.equal(rateBps, BigInt(WORST_TAX_BPS), "binding: the launch must carry the rate it was created with");
    // `1 − rate`, in bps. THE OLD CROSSING, DERIVED FROM THE LIVE SCHEDULE —
    // not 97%, not 9_700, and not this file's TAX_BPS.
    thresholdBps = BPS - rateBps;
  });

  /**
   * What SOLO WOULD have been owed under the old whole-fee credit, at the same
   * proportions — a RECONSTRUCTION from chain data, labelled as one.
   *
   * The index is linear in what it is given, so crediting the whole fee instead
   * of `fee − fee_on_fee` scales every holder's entitlement by
   * `collected / credited`. The vault's balance is unaffected by the choice
   * (every fee reaches it either way), so this is the one counterfactual the
   * fixed program's own accounts are enough to compute.
   */
  async function owedUnderTheOldCredit(owed: bigint): Promise<bigint> {
    const { collected, credited } = await accounting();
    assert.isTrue(credited > 0n, "binding: nothing credited, so there is nothing to rescale");
    return (owed * collected) / credited;
  }

  it("MODE 1 — a claim before the harvest crank runs is refused BY NAME, not as a bare Token-2022 0x1", async () => {
    // ⚠️ THE LAG IS MEASURED FIRST, SO THE REFUSAL IS ABOUT SOMETHING.
    // Every unit of tax from SOLO's buy is sitting as `withheld_amount` inside
    // SOLO's own token account; the vault's SPENDABLE balance is zero. Withheld
    // is not spendable — `transfer_checked` reads only the base `amount` — so a
    // vault that "holds" the whole tax by one reading holds nothing by the one
    // that matters.
    const owed = await claimable(SOLO);
    assert.isTrue(owed > 0n, "binding: SOLO's own buy must have accrued to SOLO");
    assert.equal(await vaultSpendable(), 0n, "nothing has been harvested yet: the vault can spend nothing");
    assert.isTrue(
      (await withheld(mint, SOLO.publicKey)) > 0n,
      "and the tax is real, it is just un-harvested: it sits inside the buyer's own account"
    );
    const balBefore = await bal(mint, SOLO.publicKey);

    let err = "";
    try {
      await send([await claimIx(SOLO)], [SOLO]);
      assert.fail("a claim against an un-harvested vault must be refused");
    } catch (e: any) {
      err = JSON.stringify(e?.logs ?? []) + String(e?.message ?? e);
    }
    // THE WHOLE POINT OF THE NEW VARIANT: the failure NAMES the crank. Before
    // it, this was Token-2022's own `insufficient funds` raised one CPI deeper,
    // which told a holder neither which account was short nor what to run.
    assert.match(err, /BagworkAccumulatorShort/, `expected BagworkAccumulatorShort, got: ${err.slice(0, 900)}`);
    // And the refusal is atomic: `settle_claim` zeroes the row BEFORE the pot
    // is checked, so a non-atomic refusal would destroy the entitlement it
    // declined to pay.
    assert.equal(await claimable(SOLO), owed, "the row is untouched: the entitlement survives the refusal");
    assert.equal(await bal(mint, SOLO.publicKey), balBefore, "and nothing moved");
    assert.equal(await vaultSpendable(), 0n, "the vault is still empty: no partial payout was attempted");
  });

  it("the SOLE HOLDER, owning 100% of the eligible supply, claims on the FIRST attempt — the case that failed every time", async () => {
    // ── THE FIXTURE IS THE DEFECT'S OWN CONDITION, ASSERTED NOT ASSUMED ──
    const row = await bwAccount.holderState.fetch(holderPda(mint, SOLO.publicKey));
    assert.equal(
      big(row.trackedBalance),
      big((await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint))).eligibleSupply),
      "SOLO IS the eligible supply: one holder, share exactly 100%"
    );
    assert.isFalse(row.disqualified, "SOLO made no outflow: still eligible");
    for (const other of [ALICE, BOB, DAVE, ...DILUTERS]) {
      assert.equal(await claimable(other), 0n, "binding: nobody else holds a bag on this launch");
    }

    await sweepToVault();
    const vault = await vaultSpendable();
    const acct = await accounting();
    const owed = await claimable(SOLO);
    const all = await totalOwed();
    assert.equal(owed, all, "the sole holder is owed everything there is to be owed");
    assert.isTrue(owed > 0n, "binding: nothing to claim");

    // THE SHARE IS IN THE BAND THE OLD ACCOUNTING COULD NOT PAY. 100% is above
    // `1 − rate` for every non-zero rate, which is why this case failed on all
    // 300 of them and why it is the one the founder asked to see first.
    const share = (owed * BPS) / all;
    assert.equal(share, BPS, "share is exactly 100% of what is owed");
    assert.isTrue(
      share > thresholdBps,
      `binding: 100% must exceed the old crossing 1 − rate (${thresholdBps} bps at ${rateBps} bps of tax)`
    );
    sharesSeen.push(share);

    // ── THE DEFECT, RECONSTRUCTED IN UNITS FROM THIS LAUNCH'S OWN ACCOUNTS ──
    // Under the whole-fee credit SOLO would have been owed the vault's entire
    // balance, and the smallest gross that nets that is strictly larger. This
    // is the arithmetic the scratch reproduction watched fail on chain.
    const oldOwed = await owedUnderTheOldCredit(owed);
    // Every unit collected, bar the index's flooring dust rescaled — this is a
    // RECONSTRUCTION of a credit the deployed program no longer makes, so it is
    // bounded rather than asserted to the unit. The dust is `credited − owed`
    // (units, checked below), and rescaling it by `collected/credited` cannot
    // turn it into a slice.
    assert.isTrue(oldOwed <= acct.collected, "the reconstruction cannot exceed what was collected");
    assert.isTrue(
      acct.collected - oldOwed < 10n,
      `under the old rule the sole holder was owed every unit collected bar dust ` +
        `(reconstructed ${oldOwed}, collected ${acct.collected})`
    );
    assert.isTrue(
      (await grossUpFor(mint, oldOwed)) > vault,
      `the old credit owes ${oldOwed}, needs a gross of ${await grossUpFor(mint, oldOwed)}, and the vault holds ${vault}`
    );

    // ── AND THE FIX, IN THE SAME UNITS ──
    const gross = await grossUpFor(mint, owed);
    assert.isTrue(
      gross <= vault,
      `the gross-up must FIT: owed ${owed} needs ${gross}, vault holds ${vault}, retained_float ${acct.float}`
    );
    assert.isTrue(acct.float > 0n, "and the reason is on chain, in a field, not in a comment");
    // The auditable identity, against a MEASURED vault rather than against
    // itself: a fully-harvested vault with nothing yet claimed holds every unit
    // the hook ever counted, and `collected − float − waiting` is the part of
    // it the index was given. Both halves are read off chain.
    assert.equal(vault, acct.collected, "a harvested, unclaimed vault holds every unit ever withheld");
    assert.equal(acct.waiting, 0n, "SOLO was eligible from its own buy: nothing was ever parked");
    // ⚠️ AND THIS IS THE SCRATCH FILE'S `pot − totalOwed < 10` MOVED TO WHERE IT
    // IS ACTUALLY TRUE. The old rule made that difference the VAULT's entire
    // slack, which is why there was nothing to gross up with. It is a property
    // of the INDEX's 2^-64 flooring, and nothing else — so it belongs between
    // `credited` and `owed`, where it is units, and always in the vault's favour.
    assert.isTrue(acct.credited >= owed, "the index only ever floors: credited is never less than owed");
    assert.isTrue(
      acct.credited - owed < 10n,
      `the flooring dust is units, not a slice (credited ${acct.credited}, owed ${owed})`
    );
    assert.equal(
      vault - owed,
      acct.float + (acct.credited - owed),
      "so the vault's whole surplus over the sole holder is the hold-back plus that dust"
    );

    const balBefore = await bal(mint, SOLO.publicKey);
    await send([await claimIx(SOLO)], [SOLO]);
    const netted = (await bal(mint, SOLO.publicKey)) - balBefore;
    assert.equal(netted, owed, "the sole holder nets EXACTLY what was due, on the first attempt");
    assert.equal(await claimable(SOLO), 0n, "and the row is drained");
    assert.equal(
      vault - (await vaultSpendable()),
      gross,
      "the vault parted with exactly the gross — the hold-back is what funded the difference"
    );
    // The hold-back is NOT spent by paying a claim: it is working float, so it
    // is still there afterwards, and `total_tax_collected` did not move either
    // (a claim's own withheld fee is not income).
    const after = await accounting();
    assert.equal(after.float, acct.float, "the float is not consumed by a claim: it is permanent working float");
    assert.equal(after.collected, acct.collected, "and a payout is the tax's destination, not a taxed movement");
  });

  it("THE THRESHOLD WALK, INVERTED — the gross-up fits at EVERY share, the formerly-failing band included", async () => {
    // ⚠️ WHAT THE SCRATCH FILE ASSERTED, AND WHY THE SIGN FLIPS.
    // It pinned two equalities per round:
    //     assert.equal(threw, gross > pot)
    //     assert.equal(gross > pot, share > 1 − rate)
    // i.e. the claim failed exactly while the gross-up overdrew the pot, and
    // that was exactly while the holder's share of the pot exceeded `1 − rate`
    // (measured at 300 bps: 97.4032% failed, 96.6696% succeeded). Both are
    // statements about a defect, so neither can survive the fix. The inverted
    // form is the one assertion that remains true and is worth having: the
    // gross-up fits at EVERY share, and the walk is required to VISIT the band
    // that used to fail — otherwise it would be green on nothing.
    let failures = 0;
    const log: string[] = [];
    for (const [i, divisor] of DILUTION_DIVISORS.entries()) {
      const d = DILUTERS[i];
      await buy(d, SOLO_IN / divisor);
      await sweepToVault();

      const vault = await vaultSpendable();
      const acct = await accounting();
      const owed = await claimable(SOLO);
      const all = await totalOwed();
      assert.isTrue(owed > 0n, `binding: SOLO must accrue from the 1/${divisor} diluter's tax`);
      const share = (owed * BPS) / all;
      sharesSeen.push(share);

      // THE INVARIANT, ROUND BY ROUND. The surplus over everything owed is at
      // least the hold-back — the inversion of the scratch file's
      // `pot − totalOwed < 10`.
      assert.isTrue(
        vault - all >= acct.float,
        `1/${divisor}: the vault's surplus over all owed must be at least the float ` +
          `(vault ${vault}, owed ${all}, float ${acct.float})`
      );
      const gross = await grossUpFor(mint, owed);
      const fits = gross <= vault;
      assert.isTrue(fits, `1/${divisor}: owed ${owed} at share ${share} bps needs ${gross}, vault holds ${vault}`);

      // THE OLD RULE'S COUNTERFACTUAL, LOGGED RATHER THAN ASSERTED — AND THE
      // REASON IT IS ONLY LOGGED IS WORTH STATING, BECAUSE THE LOG WILL OFTEN
      // SAY "fitted" HERE AND THAT IS NOT THE FIX FAILING TO MATTER.
      // After a claim the vault keeps the float from EVERY earlier round while
      // the pot of outstanding entitlement has been drained, so a later round's
      // small accrual is easy to gross up even at a high share. The decisive
      // counterfactual is the FIRST claim against an undrained pot, which is
      // the sole-holder spec above and is asserted there. What this walk is for
      // is the invariant and the band — that the gross-up fits at every share
      // the walk visits, the formerly-failing ones included.
      const oldOwed = await owedUnderTheOldCredit(owed);
      const oldOverdrew = (await grossUpFor(mint, oldOwed)) > vault;
      const balBefore = await bal(mint, SOLO.publicKey);
      let threw = false;
      try {
        await send([await claimIx(SOLO)], [SOLO]);
      } catch {
        threw = true;
        failures += 1;
      }
      assert.isFalse(threw, `1/${divisor}: the claim must land at share ${share} bps`);
      assert.equal((await bal(mint, SOLO.publicKey)) - balBefore, owed, `1/${divisor}: netted exactly what was due`);
      log.push(
        `      1/${divisor}: share ${share} bps (1−rate = ${thresholdBps})  gross ${gross}  vault ${vault}  ` +
          `FITS, and the old credit would have ${oldOverdrew ? "OVERDRAWN" : "fitted"}`
      );
    }
    console.log(`\n      the walk, inverted — every share pays:\n${log.join("\n")}`);
    assert.equal(failures, 0, "no share fails: that is the whole of the inversion");

    // ── THE TEETH: THE WALK IS REQUIRED TO HAVE CROSSED THE OLD BOUNDARY ──
    // Without these two, a walk that only ever visited safe shares would pass
    // while covering nothing — the green-on-nothing failure the sole-holder
    // spec above exists to rule out and this one has to rule out too.
    const above = sharesSeen.filter((s) => s > thresholdBps);
    const below = sharesSeen.filter((s) => s <= thresholdBps);
    assert.isTrue(
      above.length > 0,
      `binding: the walk visited no share above 1 − rate (${thresholdBps} bps), so it covered none of the defect: ${sharesSeen.join(", ")}`
    );
    assert.isTrue(
      below.length > 0,
      `binding: the walk never came back below 1 − rate (${thresholdBps} bps), so it is a point and not a walk: ${sharesSeen.join(", ")}`
    );
    assert.isTrue(
      sharesSeen.includes(BPS),
      "binding: and 100% — the sole holder, the worst share there is — must be one of the visited points"
    );

    // THE SMALL HOLDER SUCCEEDED EVEN BEFORE THE FIX (the scratch file's spec
    // E), and still does. Asserted so the fix is seen to have changed the
    // failing case WITHOUT changing the one that worked.
    const small = DILUTERS[0];
    const smallOwed = await claimable(small);
    assert.isTrue(
      smallOwed > 0n,
      "binding: the 1/50 diluter held a bag through two later taxed buys and must be owed something"
    );
    const smallBefore = await bal(mint, small.publicKey);
    await send([await claimIx(small)], [small]);
    assert.equal(
      (await bal(mint, small.publicKey)) - smallBefore,
      smallOwed,
      "the smallest holder nets exactly what was due, exactly as it always did"
    );
  });
});
});
