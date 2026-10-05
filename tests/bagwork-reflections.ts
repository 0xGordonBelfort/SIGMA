/**
 * claim_reflections, on chain — THE CORE BAGWORK MECHANIC, AND THE ONE PART OF
 * THE PORT THAT HAD NO RUNTIME COVERAGE.
 *
 * ── WHY THIS FILE EXISTS SEPARATELY FROM tests/bagwork.ts ────────────────────
 * tests/bagwork.ts mirrors all thirty-eight of BAGWORK_CONTRACT_SPEC.md's
 * specs, and almost every one of them reads §4.6's $1,000 floor. After the
 * oracle fix the floor is derived from THE LAUNCH'S OWN POOL RESERVES, so it is
 * only computable when the launch's quote asset is itself a registered dollar
 * stable — a SOL-quoted launch answers `FloorQuoteNotStable` and stays walled
 * at 20%/day (the safe, loud direction, by design). MEASURED, NOT ASSUMED: the
 * last describe below is that finding, on chain. Those thirty-eight specs
 * therefore need a quote-denominated fixture, which is a larger change than
 * closing this gap and is the lead's call (see tests/bagwork.ts's own header).
 *
 * `claim_reflections` needs NONE of that. It is an INFLOW to the claimant, the
 * floor is consulted only on an outflow past the 20% wall (`throttle_core`), and
 * so this file exercises the whole claim path on a plain SOL-quoted fair launch:
 * no dollar-stable mint, no `init_pool`, and no `seed_venue_pool` — the
 * authority-only, one-shot instruction that was deliberately NOT ported and that
 * used to gate tests/bagwork.ts's `before` hook.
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
 *  9. THE FLOOR IS LOUD ON A SOL-QUOTED LAUNCH, IN TWO DISTINCT WAYS (the last
 *     describe). With no `["usd_stables"]` at all the status is `NoStableSet`
 *     and a wall hit refuses `FloorNoStableSet`; once the authority creates the
 *     set and registers a real 6-decimal stable, the SAME launch answers
 *     `QuoteNotStable` and refuses `FloorQuoteNotStable`. A different missing
 *     input gives a different named error — never a bare `HardWall`, never
 *     silence, and never a lifted wall. This is §4.6 requirement 3 observed
 *     rather than argued, and it is the measurement that says what
 *     tests/bagwork.ts's fixture must become.
 * 10. And the counterpart: a 10% outflow never consults the floor at all, so an
 *     unvaluable launch still trades below the wall. That is why a claim — an
 *     inflow — needs no dollar price, and why this file needs no venue pool.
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
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  calculateEpochFee,
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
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

const BPS = 10_000n;
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const DECIMALS = 6; // mirrors TOKEN_DECIMALS
const ACC_PRECISION = 1n << 64n; // mirrors sigma-bagwork::ACC_PRECISION
const TAX_BPS = 250; // local — a chosen creator tax inside the 300 bps ceiling, not a mirror of any program constant
const QUOTE_IN = BigInt(LAMPORTS_PER_SOL);

const keeper = Keypair.generate();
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
const ACTORS = [CREATOR, ALICE, BOB, DAVE];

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

/**
 * Whether THIS file claimed the launchpad config. The usd-stables registry is
 * gated on `Config.authority`, so the registry spec can only run when the
 * authority is a key this file can sign for (see the guard below).
 */
let weOwnTheConfig = false;

/* ── the fixture: one SOL-quoted Bagwork launch, two taxed buys ───────────── */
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
    weOwnTheConfig = true;
  }
  // Whoever claimed it, the trade fee has to be the constant the arithmetic
  // below is stated against. Read, don't assume.
  const cfg = await (launchpad.account as any).config.fetch(lpConfig());
  assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps this file's numbers assume");
  assert.isFalse(cfg.paused, "a paused launchpad cannot create a launch");
  // Follow whoever owns it (see the declaration), and only claim authority
  // powers when the authority really is a key this file can sign for.
  treasury = new PublicKey(cfg.platformTreasury);
  weOwnTheConfig = weOwnTheConfig && new PublicKey(cfg.authority).equals(keeper.publicKey);

  // ⚠️ NO DOLLAR-STABLE MINT, NO `init_pool`, NO `seed_venue_pool`.
  // That block is what gated tests/bagwork.ts, and the whole claim path needs
  // none of it: the floor is read only on an OUTFLOW past the 20% wall, and a
  // claim is an inflow. Nothing below touches sigma-dex at all.
  const mintKp = Keypair.generate();
  const m = mintKp.publicKey;
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen);
  const create = (launchpad.methods as any)
    // Four arguments: `stable_decimals` is GONE (the oracle fix dropped the
    // creator-supplied u8 — decimals are read off the quote mint on chain).
    .createLaunchBagwork({ fairLaunch: {} }, Array(32).fill(0), 0, TAX_BPS)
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
        m, null, bagworkConfigPda(m), TAX_BPS, BigInt("18446744073709551615"), TOKEN_2022_PROGRAM_ID
      ),
      createInitializeTransferHookInstruction(m, PublicKey.default, bagwork.programId, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(m, DECIMALS, marketPda(m), null, TOKEN_2022_PROGRAM_ID),
      await create,
    ],
    [CREATOR, mintKp]
  );
  mint = m;

  // Two taxed buys, both well under the 20% wall on the outflow side (they are
  // inflows to the buyers; the curve vault is a counterparty and never throttled).
  await buy(ALICE, QUOTE_IN);
  await buy(BOB, QUOTE_IN);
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
    assert.isTrue(vaultBefore >= gross, "binding: the accumulator vault must hold the gross");
    // And it really is a gross-up, not a no-op: a nonzero tax withholds.
    assert.isTrue(fee > 0n, "binding: at 250 bps the payout is taxed, so the gross exceeds the net");
    assert.isTrue(gross > due, "the gross strictly exceeds the net at a nonzero rate");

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
   WHY THIS FILE IS SOL-QUOTED, MEASURED RATHER THAN ASSUMED
   ═══════════════════════════════════════════════════════════════════════════ */
describe("the floor on a SOL-quoted launch — loud, not silent (the reason tests/bagwork.ts needs a new fixture)", () => {
  /** The floor's own view instruction, over the seeds-bound accounts only. */
  async function floorQuote(wallet: Keypair) {
    const balance = await bal(mint, wallet.publicKey);
    assert.isTrue(balance > 0n, "binding: the wallet must hold a bag to value");
    return (bagwork.methods as any)
      .quoteHoldingsUsd(new BN(balance.toString()))
      .accountsPartial({
        config: bagworkConfigPda(mint),
        market: marketPda(mint),
        pool: pda([seed("pool"), mint.toBuffer()], DEX_PROGRAM_ID),
        quoteConfig: pda([seed("quote"), mint.toBuffer()], launchpad.programId),
        poolQuote: pda([seed("pool_quote"), mint.toBuffer()], DEX_PROGRAM_ID),
        usdStables: pda([seed("usd_stables")], bagwork.programId),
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

  it("with no dollar-stable set at all: NoStableSet, and a wall hit refuses FloorNoStableSet", async () => {
    // ⚠️ ZERO DOLLARS WITH A NAMED STATUS IS NOT "WORTH NOTHING".
    // The old signature returned a bare u64 and collapsed the two, which is the
    // shape of the defect the oracle fix removed. Both halves are read here.
    const q = await floorQuote(ALICE);
    assert.equal(big(q.usdE6), 0n, "an unvaluable bag reports zero dollars");
    assert.property(q.status, "noStableSet", `expected NoStableSet, got ${JSON.stringify(q.status)}`);
    const c = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    assert.equal(c.floorStatus, 6, "FloorStatus::Unconsulted (6) until the first outflow reaches the wall");

    await enroll(BOB);
    const r = await tryOutflow(2_500n);
    assert.isFalse(r.ok, "25% of the bag in one window must be refused");
    assert.match(r.err, /FloorNoStableSet/, `expected FloorNoStableSet, got: ${r.err.slice(0, 800)}`);
    assert.notMatch(r.err, /HardWall/, "an unpriceable floor must not masquerade as an ordinary wall hit");
    assert.equal(await bal(mint, ALICE.publicKey), r.before, "a refused outflow moves nothing");
    // The refusal is atomic, so the config stamp inside it rolls back with the
    // rest — the LOUDNESS on a refusal is the named error, not the stamp.
    const after = await bwAccount.bagworkConfig.fetch(bagworkConfigPda(mint));
    assert.equal(after.floorStatus, 6, "the reverted stamp rolls back with the transaction, as it must");
  });

  it("with the set created and a real stable registered: QuoteNotStable — a DIFFERENT input, a DIFFERENT error", async function () {
    // `init_usd_stables` is gated on the launchpad's `Config.authority`. In a
    // full run another file may have claimed that singleton with ITS authority,
    // which this file cannot sign for — so this spec reports PENDING rather
    // than failing on somebody else's config. Run this file alone to get it.
    if (!weOwnTheConfig) {
      this.skip();
      return;
    }
    // THE WHOLE POINT OF THE ORACLE FIX, OBSERVED TWICE OVER. A floor that
    // cannot be computed leaves the wall standing and names WHICH input was
    // missing — so a caller never has to guess whether the wall bound, the
    // registry was empty, or the launch simply is not dollar-quoted.
    //
    // ⚠️ THE REGISTRY IS NOT THE REMOVED VENUE POOL. What is created here is a
    // MINT and a registry row — no DEX pool, no `init_pool`, no
    // `seed_venue_pool`. The floor reads this launch's OWN reserves for the
    // price; the registry only says which asset is a dollar.
    const authority = keeper; // the launchpad Config.authority, set in `before`
    const stable = await createMint(
      connection, (provider.wallet as any).payer, authority.publicKey, null, 6, undefined,
      { commitment: "confirmed" }, TOKEN_PROGRAM_ID
    );
    await (bagwork.methods as any)
      .initUsdStables()
      .accountsPartial({
        authority: authority.publicKey,
        launchpadConfig: lpConfig(),
        usdStables: pda([seed("usd_stables")], bagwork.programId),
        systemProgram: SystemProgram.programId,
      })
      .signers([authority])
      .rpc();
    await (bagwork.methods as any)
      .setUsdStable(false)
      .accountsPartial({
        authority: authority.publicKey,
        launchpadConfig: lpConfig(),
        usdStables: pda([seed("usd_stables")], bagwork.programId),
        stableMint: stable,
      })
      .signers([authority])
      .rpc();
    const set = await bwAccount.usdStableSet.fetch(pda([seed("usd_stables")], bagwork.programId));
    assert.equal(set.count, 1, "one stable registered");
    assert.equal(set.decimals[0], 6, "its decimals were READ OFF THE MINT, not supplied");

    // This launch is SOL-quoted, so there is still no dollar to convert into —
    // and the status now says exactly that instead of blaming the registry.
    const q = await floorQuote(ALICE);
    assert.equal(big(q.usdE6), 0n);
    assert.property(q.status, "quoteNotStable", `expected QuoteNotStable, got ${JSON.stringify(q.status)}`);

    const r = await tryOutflow(2_500n);
    assert.isFalse(r.ok, "25% must still be refused: the wall never lifts on an unpriceable floor");
    assert.match(r.err, /FloorQuoteNotStable/, `expected FloorQuoteNotStable, got: ${r.err.slice(0, 800)}`);
    assert.notMatch(r.err, /FloorNoStableSet/, "the stale reason must not survive a registration");
    assert.equal(await bal(mint, ALICE.publicKey), r.before, "a refused outflow moves nothing");
  });

  it("a 10% outflow is under the wall, so the floor is never consulted and the launch still trades", async () => {
    // The floor is the ESCAPE HATCH, not a precondition: an unvaluable launch is
    // perfectly tradeable below 20%. This is why claim_reflections — an inflow —
    // needs no dollar price, and why this file can exist without a venue pool.
    const r = await tryOutflow(1_000n);
    assert.isTrue(r.ok, `10% is under the wall and must land: ${r.err.slice(0, 600)}`);
    assert.equal(await bal(mint, ALICE.publicKey), r.before - r.amount, "the sender parted with the gross");
    const row = await bwAccount.holderState.fetch(holderPda(mint, ALICE.publicKey));
    assert.isTrue(row.disqualified, "10% is over the 5% soft line: eligibility is struck (§3)");
  });
});
});
