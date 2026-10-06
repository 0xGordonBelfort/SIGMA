/**
 * Sigma Marketing Allocation v2 — localnet integration tests.
 * Programs under test: sigma-launchpad (`create_launch_marketing`, hook-aware
 * curve), sigma-marketing (the bucket), sigma-paperhands (the Token-2022
 * transfer hook), and — under MARKETING_GRADUATION=1 — sigma-dex (hook
 * admission and remaining-account forwarding on the AMM).
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 * `initialize_config` on every program is gated on the BPF upgrade authority,
 * so the binaries have to be loaded `--upgradeable-program` with the provider
 * wallet as authority. scripts/test-localnet.sh does that for every program in
 * PROGRAM_NAMES:
 *
 *   SKIP_BUILD=1 ./scripts/test-localnet.sh tests/marketing-allocation.test.ts
 *   SKIP_BUILD=1 MARKETING_GRADUATION=1 ./scripts/test-localnet.sh tests/marketing-allocation.test.ts
 *
 * The second form adds the graduate → migrate → AMM describe (≈90 SOL of
 * curve buys), gated exactly as tests/big-red.ts gates its firing suite.
 *
 * ── WHAT IS PROVEN HERE AND NOWHERE ELSE ───────────────────────────────────
 * The hook is live on the real value path. Every transfer of the launch mint
 * — a curve buy, a curve sell, a claim, a tax payment, a sweep, a plain
 * wallet transfer, a migrate, an AMM swap — is judged by sigma-paperhands,
 * and the proof is two-sided: the same curve buy that passes WITH the hook's
 * accounts appended fails WITHOUT them, with the transfer-hook interface's
 * missing-account error, so no spec below can pass against a mint whose hook
 * silently never ran. The tax itself is proven to the unit: exactly 20% of a
 * claim moves free, the 20%+1st unit is refused by name (`PaperHandsTaxDue`),
 * the locally mirrored quote prepays exactly what the hook then admits, and
 * the allowance is spent to the unit.
 *
 * ── WHAT THE VALIDATOR CANNOT DO ────────────────────────────────────────────
 * solana-test-validator cannot move its clock and no clock-controllable
 * runtime is installed, so every spec that needs `claim_end`, `tax_end` or a
 * lapsed 24 h window is PENDING here, named with the reason, and pinned
 * instead in the pure-function unit tests that the handlers feed
 * (`cargo test -p sigma-marketing -p sigma-paperhands --lib`):
 *   - sigma-marketing math.rs `claim_timeline_opens_and_closes_on_the_second`
 *     — SnapshotClosed at claim_end, ClaimWindowClosed at the grace's end,
 *     and both sweep windows (threshold unmet: at claim_end; met: after the
 *     grace), on the predicates `publish_snapshot`, `claim` and `sweep` call;
 *   - sigma-paperhands math.rs `window_resets_at_24h_and_not_at_23h59m` and
 *     `period_end_is_inclusive` — the rolling window and the tax period's end.
 *
 * Merkle trees are built HERE with node:crypto rather than imported from
 * src/lib/marketing/merkle.ts: tests/ is outside the app tsconfig, and an
 * independent builder is the point — the Rust fixture root is asserted below,
 * so a drift in either convention shows up as a red spec.
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import {
  type AccountMeta,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  AuthorityType,
  ExtensionType,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAccount as createTokenAccount,
  createAssociatedTokenAccountIdempotent,
  createInitializeAccount3Instruction,
  createInitializeImmutableOwnerInstruction,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createTransferCheckedInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAccountLen,
  getAssociatedTokenAddressSync,
  getExtraAccountMetas,
  getMint,
  getMintLen,
  mintTo,
  setAuthority,
} from "@solana/spl-token";
import { assert } from "chai";
import { createHash } from "node:crypto";
import * as fs from "fs";
import * as path from "path";

// ⚠️ ONE COMMITMENT FOR EVERY READ, WRITE AND PREFLIGHT. AnchorProvider.env()
// confirms at "processed" while a later account read at "confirmed" may not
// see the write yet — measured in tests/bagwork.ts as a pool that "did not
// exist" one instruction after init_pool created it. The hook resolver below
// (`addExtraAccountMetasForExecute`) reads the SOURCE token account's data to
// derive the row PDA, so a read that lags one write is a wrong account, not a
// flaky one.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;

// Every id is read out of the IDL the build wrote — never pasted. Tests run
// from the repo root (ESM scope — no __dirname).
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const marketingIdl = loadIdl("sigma_marketing");
const paperhandsIdl = loadIdl("sigma_paperhands");
const launchpadIdl = loadIdl("sigma_launchpad");
const dexIdl = loadIdl("sigma_dex");
const marketing = new anchor.Program(marketingIdl as anchor.Idl, provider);
const paperhands = new anchor.Program(paperhandsIdl as anchor.Idl, provider);
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const dex = new anchor.Program(dexIdl as anchor.Idl, provider);
const MARKETING_ID = new PublicKey(marketingIdl.address);
const PAPERHANDS_ID = new PublicKey(paperhandsIdl.address);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);
const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

// Anchor's `AccountNamespace<any>` is not indexable by name; route decoded
// reads through one narrow cast.
type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const mkAccount = marketing.account as unknown as Fetchable;
const phAccount = paperhands.account as unknown as Fetchable;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;

const RUN_GRADUATION = process.env.MARKETING_GRADUATION === "1";
const graduationDescribe = RUN_GRADUATION ? describe : describe.skip;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const MAX_ALLOCATION_BPS = 2_000; // mirrors sigma-marketing::MAX_ALLOCATION_BPS
const CLAIM_WINDOW_SECONDS = 604_800; // mirrors sigma-marketing::CLAIM_WINDOW_SECONDS
const TAX_PERIOD_SECONDS = 604_800; // mirrors sigma-paperhands::TAX_PERIOD_SECONDS
const DEFAULT_WALLET_CAP_BPS = 500; // mirrors sigma-marketing::DEFAULT_WALLET_CAP_BPS
const DEFAULT_THRESHOLD_WALLETS = 100; // mirrors sigma-marketing::DEFAULT_THRESHOLD_WALLETS
const FREE_BPS = 2_000; // mirrors sigma-paperhands::FREE_BPS
const TAX_BPS = 3_300; // mirrors sigma-paperhands::TAX_BPS
const BPS = 10_000; // mirrors sigma-paperhands::BPS
// Big Red, for the fire on the hooked pool (MARKETING_GRADUATION=1)
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const MIN_BUY_LAMPORTS = 1_000_000; // mirrors sigma-launchpad::MIN_BUY_LAMPORTS
const MAX_BIGRED_POOL_FRACTION_BPS = 50; // mirrors sigma-launchpad::MAX_BIGRED_POOL_FRACTION_BPS
const MIN_BIGRED_MANUAL_REFIRE_LAMPORTS = 100_000_000; // mirrors sigma-launchpad::MIN_BIGRED_MANUAL_REFIRE_LAMPORTS

/* ── fixture numbers — product values, not restated formulas (see math.rs) ── */
const RESERVED = 200_000_000_000_000; // local — the 20% slider: 2e14 base units minted into the vault
const CAP = 10_000_000_000_000; // local — 5% of RESERVED, the per-wallet ceiling under the default cap
const C1_FIRST = 2_000_000_000_000; // local — 1% of RESERVED: c1's 10-of-1000-point share under tree B
const C1_TOTAL = 6_000_000_000_000; // local — 3% of RESERVED: c1's 30-of-1000-point share under tree C
const C1_FREE = 1_200_000_000_000; // local — 20% of C1_TOTAL: what c1 may move out per day untaxed
const C2_TOTAL = 4_000_000_000_000; // local — 2% of RESERVED: c2's 20-of-1000-point share under tree C
const C2_FREE = 800_000_000_000; // local — 20% of C2_TOTAL
const TAXED_SELL = 1_000_000_000; // local — 1,000 tokens sold past the free 20%: the whole amount is excess
const TAXED_SELL_TAX = 330_000_000; // local — 33% of TAXED_SELL, exact so no rounding hides in the assertion
const CAP_FREE = 2_000_000_000_000; // local — 20% of CAP: the daily free move of a capped claimant (c3)
const FOUNDER_POINTS = 1_000n; // local — the creator's leaf under tree E: half of a 2,000-point total — a 50% share the cap would bind to CAP, if the founder could claim at all
const GRADUATION_BPS = 1_000; // local — the graduation launch's slider: a different bps than the main suite
const GRADUATION_RESERVED = 100_000_000_000_000; // local — 10% of the curve supply
const GRADUATION_CAP = 5_000_000_000_000; // local — 5% of GRADUATION_RESERVED: a 100%-share leaf is bound to this
const GRADUATION_FREE = 1_000_000_000_000; // local — 20% of GRADUATION_CAP
const AMM_OVER_SELL = 1_000_000; // local — one whole token past the free 20% on the AMM: enough for a non-zero quote, so the hook (not the DEX's ZeroOutput) is what refuses
const BUY_LAMPORTS = 50_000_000; // local — 0.05 SOL on a fresh curve buys ~1.7e12 base units
const BIG_RED_SPLIT_BPS = 7_000; // local — the 70/30 buyback/liquidity split tests/big-red.ts fires most; here it is what makes LEG B — and the fire's third hooked transfer — run
const BIG_RED_TOP_UP_LAMPORTS = 1_000_000_000; // local — 1 SOL: refills the pot past the MANUAL floor after the first fire drained it to the depth cap's residue
const CU_LIMIT = 800_000; // local — a hooked transfer inside a CPI chain (launchpad → marketing → paperhands, Token-2022 → paperhands) is past the 200k default

/* ── PDA helpers (must mirror src/lib/marketing/pda.ts and the programs' seeds) ── */
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, programId);
const configPda = pda([seed("config")], MARKETING_ID)[0];
const allocationPdaWithBump = (mint: PublicKey) => pda([seed("allocation"), mint.toBuffer()], MARKETING_ID);
const allocationPda = (mint: PublicKey) => allocationPdaWithBump(mint)[0];
const vaultPdaWithBump = (mint: PublicKey) => pda([seed("marketing_vault"), mint.toBuffer()], MARKETING_ID);
const vaultPda = (mint: PublicKey) => vaultPdaWithBump(mint)[0];
const claimPdaWithBump = (allocation: PublicKey, claimant: PublicKey) =>
  pda([seed("claim"), allocation.toBuffer(), claimant.toBuffer()], MARKETING_ID);
const claimPda = (allocation: PublicKey, claimant: PublicKey) => claimPdaWithBump(allocation, claimant)[0];
const programDataPda = pda([MARKETING_ID.toBuffer()], UPGRADEABLE_LOADER)[0];
// sigma-paperhands
const extraMetasPda = (mint: PublicKey) => pda([seed("extra-account-metas"), mint.toBuffer()], PAPERHANDS_ID)[0];
const rowPdaWithBump = (mint: PublicKey, owner: PublicKey) =>
  pda([seed("ph"), mint.toBuffer(), owner.toBuffer()], PAPERHANDS_ID);
const rowPda = (mint: PublicKey, owner: PublicKey) => rowPdaWithBump(mint, owner)[0];
// sigma-launchpad — same seeds as tests/big-red.ts
const lpConfigPda = pda([seed("config")], LAUNCHPAD_ID)[0];
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const lpVaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const lpVaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")], LAUNCHPAD_ID)[0];
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], LAUNCHPAD_ID)[0];
const contributionPda = (market: PublicKey, user: PublicKey) =>
  pda([seed("contribution"), market.toBuffer(), user.toBuffer()], LAUNCHPAD_ID)[0];
// sigma-dex
const dexConfigPda = pda([seed("config")], DEX_ID)[0];
const poolPda = (mint: PublicKey) => pda([seed("pool"), mint.toBuffer()], DEX_ID)[0];
const lpMintPda = (mint: PublicKey) => pda([seed("lp_mint"), mint.toBuffer()], DEX_ID)[0];
const poolQuotePda = (mint: PublicKey) => pda([seed("pool_quote"), mint.toBuffer()], DEX_ID)[0];

/* ── merkle, exactly the program's convention: SHA-256, 0x00 leaf / 0x01 node tags, sorted pairs, odd promotion ── */
const sha256 = (...parts: Uint8Array[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};
/** Points are little-endian because that is how borsh puts the `claim` arg on the wire. */
const leaf = (owner: PublicKey, points: bigint) => {
  const pts = Buffer.alloc(8);
  pts.writeBigUInt64LE(points);
  return sha256(Buffer.from([0x00]), owner.toBuffer(), pts);
};
const node = (a: Buffer, b: Buffer) =>
  Buffer.compare(a, b) <= 0 ? sha256(Buffer.from([0x01]), a, b) : sha256(Buffer.from([0x01]), b, a);

/** Bottom-up by position; the odd node is promoted with no sibling — the same
 *  reference shape as the Rust unit tests' `build`, so the two agree by
 *  construction, not by import. */
function buildTree(leaves: Buffer[]): { root: Buffer; proofs: Buffer[][] } {
  assert.isAbove(leaves.length, 0, "a tree needs at least one leaf");
  const proofs: Buffer[][] = leaves.map(() => []);
  let level: { hash: Buffer; under: number[] }[] = leaves.map((l, i) => ({ hash: l, under: [i] }));
  while (level.length > 1) {
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += 2) {
      const a = level[i];
      const b = level[i + 1];
      if (!b) {
        next.push(a);
        continue;
      }
      for (const idx of a.under) proofs[idx].push(b.hash);
      for (const idx of b.under) proofs[idx].push(a.hash);
      next.push({ hash: node(a.hash, b.hash), under: [...a.under, ...b.under] });
    }
    level = next;
  }
  return { root: level[0].hash, proofs };
}
const bytes = (b: Buffer) => Array.from(b);
const bytesOf = (proof: Buffer[]) => proof.map(bytes);

/* ── actors ── */
const authority = Keypair.generate(); // marketing Config.authority — the poll keeper's key; also the launchpad/DEX keeper when this file inits those configs
const creator = Keypair.generate(); // launches the coin; becomes Allocation.founder, the tax's only destination — on the board under tree E, never a claimant
const c1 = Keypair.generate(); // claimant: the curve-sell paper-hands sequence
const c2 = Keypair.generate(); // claimant: the plain-transfer and self-transfer specs
const c3 = Keypair.generate(); // claimant: the capped 95% share; the mutable-owner self-transfer spec
const c4 = Keypair.generate(); // in the inconsistent snapshot only
const rando = Keypair.generate(); // buys on the curve, never claims: never measured

/* ── utilities ── */
async function fund(pk: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

/** The clock the programs read (`Clock::get`), not the host's — unix_timestamp
 *  sits at byte 32 of the sysvar. */
async function chainNow(): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  assert.ok(info, "clock sysvar missing");
  return Number(info!.data.readBigInt64LE(32));
}

const ata = (mint: PublicKey, owner: PublicKey, programId = TOKEN_2022_PROGRAM_ID) =>
  getAssociatedTokenAddressSync(mint, owner, true, programId);
async function bal(addr: PublicKey, programId = TOKEN_2022_PROGRAM_ID): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", programId)).amount;
  } catch {
    return 0n;
  }
}
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const big = (v: BN | number | bigint) => BigInt(v.toString());

/** One transaction, compute budget raised, signers[0] paying the fee. */
async function send(ixs: TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  return sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
}

/** Everything an error can tell us, in one string: web3's message (which
 *  quotes the last logs), the full simulation logs when attached, Anchor's
 *  parsed error, and — for a transaction that landed and failed — the logs
 *  fetched after the fact. */
async function errText(e: any): Promise<string> {
  let logs: unknown = e?.transactionLogs ?? e?.logs;
  if (!Array.isArray(logs) && typeof e?.getLogs === "function") {
    try {
      logs = await e.getLogs(connection);
    } catch {
      logs = undefined;
    }
  }
  return `${e?.message ?? e}\n${Array.isArray(logs) ? logs.join("\n") : ""}\n${e?.error ? JSON.stringify(e.error) : ""}`;
}

async function expectFail(p: Promise<unknown>, needle: string, why = "") {
  let text: string;
  try {
    await p;
  } catch (e: any) {
    text = await errText(e);
    assert.include(text, needle, `expected a failure naming "${needle}"${why ? ` (${why})` : ""}, got: ${text.slice(0, 900)}`);
    return;
  }
  assert.fail(`expected a failure naming "${needle}"${why ? ` (${why})` : ""}, but the tx succeeded`);
}

/** Append the hook's accounts for the transfer `ix` will make of `mint`: the
 *  resolver reads the mint's validation account and the SOURCE token account
 *  (the row PDA is seeded on its owner bytes), then pushes the two extras, the
 *  hook program and the validation account. What the app client does in
 *  src/lib/marketing/client/hookAccounts.ts. */
async function withHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  await addExtraAccountMetasForExecute(connection, ix, PAPERHANDS_ID, source, mint, destination, owner, 0n, "confirmed");
  return ix;
}

/* ── the paper-hands quote, mirrored locally (spec §2.1's worked check) ── */
type RowLike = { claimed: bigint; lastOutflowAt: number; windowOutflow: bigint; prepaidExcess: bigint };
const WINDOW_SECONDS = 86_400; // mirrors sigma-paperhands::WINDOW_SECONDS
const freeAmount = (claimed: bigint) => (claimed * BigInt(FREE_BPS)) / BigInt(BPS);
const taxFor = (excess: bigint) => (excess * BigInt(TAX_BPS) + BigInt(BPS) - 1n) / BigInt(BPS);
/** excess = max(0, outflow + amount − free − prepaid) on the effective window; tax = ceil(33%). */
function quotePaperHandsTax(row: RowLike, amount: bigint, now: number) {
  const expired = row.lastOutflowAt === 0 || now - row.lastOutflowAt >= WINDOW_SECONDS;
  const outflow = expired ? 0n : row.windowOutflow;
  const prepaid = expired ? 0n : row.prepaidExcess;
  const free = freeAmount(row.claimed);
  const over = outflow + amount - free - prepaid;
  const excess = over > 0n ? over : 0n;
  return { free, excess, tax: taxFor(excess) };
}
async function fetchRow(mint: PublicKey, owner: PublicKey): Promise<RowLike & { mint: PublicKey; wallet: PublicKey; bump: number }> {
  const r = await phAccount.paperHandsRow.fetch(rowPda(mint, owner));
  return {
    mint: r.mint,
    wallet: r.wallet,
    claimed: big(r.claimed),
    lastOutflowAt: Number(r.lastOutflowAt.toString()),
    windowOutflow: big(r.windowOutflow),
    prepaidExcess: big(r.prepaidExcess),
    bump: r.bump,
  };
}
const fetchAllocation = (mint: PublicKey) => mkAccount.allocation.fetch(allocationPda(mint));
const fetchClaim = (mint: PublicKey, claimant: PublicKey) => mkAccount.claim.fetch(claimPda(allocationPda(mint), claimant));

/* ── the launch mint: Token-2022 with the paper-hands hook, initialised client-side in the launch transaction ── */

/** The three instructions the launch pipeline prepends (spec §7.1). `hook`
 *  may point elsewhere or be omitted to build the refused shapes. */
async function hookedMintIxs(payer: PublicKey, mint: PublicKey, mintAuthority: PublicKey, o: { hook?: PublicKey | null } = {}) {
  const hook = o.hook === undefined ? PAPERHANDS_ID : o.hook;
  const space = getMintLen(hook ? [ExtensionType.TransferHook] : []);
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  const ixs: TransactionInstruction[] = [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space, lamports, programId: TOKEN_2022_PROGRAM_ID }),
  ];
  // Authority None (the zero key encodes it): nobody can ever repoint the hook.
  if (hook) ixs.push(createInitializeTransferHookInstruction(mint, PublicKey.default, hook, TOKEN_2022_PROGRAM_ID));
  ixs.push(createInitializeMintInstruction(mint, DECIMALS, mintAuthority, null, TOKEN_2022_PROGRAM_ID));
  return ixs;
}

function createLaunchMarketingIx(mint: PublicKey, launcher: PublicKey, bps: number, tokenProgram = TOKEN_2022_PROGRAM_ID) {
  return launchpad.methods
    .createLaunchMarketing({ fairLaunch: {} }, Array(32).fill(0), 0, bps)
    .accountsPartial({
      config: lpConfigPda,
      market: marketPda(mint),
      mint,
      vaultToken: lpVaultTokenPda(mint),
      vault: lpVaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      marketingConfig: configPda,
      marketingAllocation: allocationPda(mint),
      marketingVault: vaultPda(mint),
      extraAccountMetaList: extraMetasPda(mint),
      marketingProgram: MARKETING_ID,
      paperhandsProgram: PAPERHANDS_ID,
      tokenProgram,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}

/** The whole launch transaction: mint account, hook, mint init, then
 *  `create_launch_marketing`. Returns the mint. */
async function createLaunchMarketing(launcher: Keypair, bps: number): Promise<PublicKey> {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(launcher.publicKey, mint, marketPda(mint));
  ixs.push(await createLaunchMarketingIx(mint, launcher.publicKey, bps));
  await send(ixs, [launcher, mintKp]);
  return mint;
}

/** Legacy FairLaunch on the untouched instruction: the program mints and
 *  revokes on a mint it creates itself. */
async function createLaunchLegacy(launcher: Keypair): Promise<PublicKey> {
  const mint = Keypair.generate();
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0), 0)
    .accountsPartial({
      config: lpConfigPda,
      market: marketPda(mint.publicKey),
      mint: mint.publicKey,
      vaultToken: lpVaultTokenPda(mint.publicKey),
      vault: lpVaultAuthPda(mint.publicKey),
      creator: launcher.publicKey,
      bigRedState: bigRedStatePda(mint.publicKey),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([launcher, mint])
    .rpc();
  return mint.publicKey;
}

/** The snipe fee opens at 99% and halves every second for SNIPE_FEE_WINDOW_SECONDS
 *  after `trading_starts_at`; buys wait it out on the clock the PROGRAM reads. */
async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint));
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** One curve buy. `creator` is a pinned address the client cannot derive, so
 *  it is read off the Market; `treasury` off the Config. `hook: false` sends
 *  the instruction WITHOUT the hook's accounts — the negative half of the
 *  "hook is live" proof. */
async function curveBuy(buyer: Keypair, mint: PublicKey, lamports: number, o: { hook?: boolean; tokenProgram?: PublicKey } = {}) {
  const tokenProgram = o.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const userToken = await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey, { commitment: "confirmed" }, tokenProgram);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(lamports), new BN(0), [])
    .accountsPartial({
      config: lpConfigPda,
      market,
      vaultToken: lpVaultTokenPda(mint),
      vault: lpVaultAuthPda(mint),
      user: buyer.publicKey,
      userToken,
      treasury: platformTreasury,
      creator: mktCreator,
      contribution: contributionPda(market, buyer.publicKey),
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  if (o.hook !== false) await withHook(ix, mint, lpVaultTokenPda(mint), userToken, lpVaultAuthPda(mint));
  await send([ix], [buyer]);
  return userToken;
}

/** One curve sell of `tokens` base units, hook accounts appended: the seller's
 *  ATA is the source, so the hook judges the SELLER's row. */
async function curveSell(seller: Keypair, mint: PublicKey, tokens: bigint, o: { hook?: boolean; tokenProgram?: PublicKey } = {}) {
  const tokenProgram = o.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const userToken = ata(mint, seller.publicKey, tokenProgram);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .sell(new BN(tokens.toString()), new BN(0))
    .accountsPartial({
      config: lpConfigPda,
      market,
      vaultToken: lpVaultTokenPda(mint),
      user: seller.publicKey,
      userToken,
      treasury: platformTreasury,
      creator: mktCreator,
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  if (o.hook !== false) await withHook(ix, mint, userToken, lpVaultTokenPda(mint), seller.publicKey);
  await send([ix], [seller]);
}

/** A plain Token-2022 transfer — NOT through any venue. spl-token resolves
 *  the hook's accounts itself here, so this is also an independent check on
 *  the validation list `initialize_extra_account_metas` wrote. */
async function plainTransfer(mint: PublicKey, from: Keypair, source: PublicKey, destination: PublicKey, tokens: bigint) {
  const ix = await createTransferCheckedWithTransferHookInstruction(
    connection, source, mint, destination, from.publicKey, tokens, DECIMALS, [], "confirmed", TOKEN_2022_PROGRAM_ID
  );
  await send([ix], [from]);
}

/* ── marketing-program builders: account order per §2.2.3 / the IDL ── */

function publishIx(o: { mint: PublicKey; root: Buffer; totalPoints: bigint; participantCount: number; signer?: Keypair }) {
  const signer = o.signer ?? authority;
  return marketing.methods
    .publishSnapshot(bytes(o.root), new BN(o.totalPoints.toString()), o.participantCount)
    .accountsPartial({
      config: configPda,
      authority: signer.publicKey,
      allocation: allocationPda(o.mint),
    })
    .signers([signer]);
}

/** `claim`, hook accounts appended: the vault is the source, its owner the
 *  Allocation PDA, so the row the hook resolves is PDA(["ph", mint,
 *  allocation]) — an account that never exists, which is how a payout from
 *  the vault is never measured. */
async function claimTx(o: { mint: PublicKey; claimant: Keypair; points: bigint; proof: Buffer[]; mintOverride?: PublicKey }) {
  const mint = o.mint;
  const allocation = allocationPda(mint);
  const claimantToken = ata(o.mintOverride ?? mint, o.claimant.publicKey);
  const ix: TransactionInstruction = await marketing.methods
    .claim(new BN(o.points.toString()), bytesOf(o.proof))
    .accountsPartial({
      allocation,
      claim: claimPda(allocation, o.claimant.publicKey),
      mint: o.mintOverride ?? mint,
      vault: vaultPda(mint),
      claimant: o.claimant.publicKey,
      claimantToken,
      row: rowPda(mint, o.claimant.publicKey),
      paperhandsProgram: PAPERHANDS_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  // With a foreign `mint` the instruction carries no account the resolver can
  // read the hook for, and the on-chain address pin refuses before any
  // transfer — so that shape goes out bare.
  if (!o.mintOverride) await withHook(ix, mint, vaultPda(mint), claimantToken, allocation);
  return send([ix], [o.claimant]);
}

async function sweepTx(o: { mint: PublicKey; founder: PublicKey; caller: Keypair }) {
  const founderToken = ata(o.mint, o.founder);
  const ix: TransactionInstruction = await marketing.methods
    .sweep()
    .accountsPartial({
      allocation: allocationPda(o.mint),
      mint: o.mint,
      vault: vaultPda(o.mint),
      founder: o.founder,
      founderToken,
      caller: o.caller.publicKey,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  await withHook(ix, o.mint, vaultPda(o.mint), founderToken, allocationPda(o.mint));
  return send([ix], [o.caller]);
}

/** `pay_paper_hands_tax(excess)`: the payer's ATA is the source of the tax
 *  transfer, so the hook judges the PAYER's row — freshly granted. */
async function payTaxTx(o: { mint: PublicKey; payer: Keypair; excess: bigint }) {
  const a = await fetchAllocation(o.mint);
  const founder: PublicKey = a.founder;
  const allocation = allocationPda(o.mint);
  const payerToken = ata(o.mint, o.payer.publicKey);
  const founderToken = ata(o.mint, founder);
  const ix: TransactionInstruction = await marketing.methods
    .payPaperHandsTax(new BN(o.excess.toString()))
    .accountsPartial({
      allocation,
      mint: o.mint,
      claim: claimPda(allocation, o.payer.publicKey),
      payer: o.payer.publicKey,
      payerToken,
      founder,
      founderToken,
      row: rowPda(o.mint, o.payer.publicKey),
      paperhandsProgram: PAPERHANDS_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  await withHook(ix, o.mint, payerToken, founderToken, o.payer.publicKey);
  return send([ix], [o.payer]);
}

const setPaused = (paused: boolean, signer: Keypair = authority) =>
  marketing.methods
    .setPaused(paused)
    .accountsPartial({ config: configPda, authority: signer.publicKey })
    .signers([signer]);

/* ═══════════════════════════════════════════════════════════════════════════ */

describe("sigma-marketing v2 — minted allocation, paper-hands hook", () => {
  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(authority.publicKey, 10),
      fund(creator.publicKey, 20),
      fund(c1.publicKey, 10),
      fund(c2.publicKey, 10),
      fund(c3.publicKey, 10),
      fund(c4.publicKey, 5),
      fund(rando.publicKey, 10),
    ]);
    // The launchpad and DEX Configs are singletons gated on the upgrade
    // authority (the provider wallet — test-localnet.sh loads every program
    // that way). tests/big-red.ts initialises both from a ROOT hook, which in
    // a full run fires before this file's specs, so claim each only when
    // nobody has. Idempotent by construction: a second init would fail
    // "already in use".
    if (!(await exists(lpConfigPda))) {
      await launchpad.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
    }
    if (!(await exists(dexConfigPda))) {
      await dex.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, DEFAULT_DEX_FEE_BPS)
        .accountsPartial({ config: dexConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc();
    }
  });

  /* ── merkle convention, off-chain ─────────────────────────────────────── */

  describe("merkle convention (pure)", () => {
    it("reproduces the Rust fixture root byte-for-byte", () => {
      // The vector merkle.rs pins: wallets [1u8;32], [2u8;32], [3u8;32] with
      // points 100, 200, 300. If this drifts, every InvalidProof spec below
      // would still pass — against a convention the program does not share.
      const leaves = [1, 2, 3].map((fill, i) => leaf(new PublicKey(Buffer.alloc(32, fill)), BigInt((i + 1) * 100)));
      const { root, proofs } = buildTree(leaves);
      assert.equal(root.toString("hex"), "da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e");
      assert.equal(proofs[2].length, 1, "odd promotion: the third leaf's proof is the single level-1 node");
      assert.equal(proofs[0].length, 2);
      assert.isTrue(proofs[2][0].equals(node(leaves[0], leaves[1])));
    });

    it("the local paper-hands quote reproduces the spec's worked vectors", () => {
      // §2.1: claimed 1,000, free 200; 150 sold, then 100 more → excess 50, tax 17.
      const row: RowLike = { claimed: 1_000n, lastOutflowAt: 1_700_000_000, windowOutflow: 150n, prepaidExcess: 0n };
      const q = quotePaperHandsTax(row, 100n, 1_700_003_600);
      assert.equal(q.free, 200n);
      assert.equal(q.excess, 50n);
      assert.equal(q.tax, 17n, "16.5 rounds up");
      assert.equal(taxFor(1n), 1n, "a one-unit excess still pays");
      assert.equal(taxFor(3n), 1n);
      assert.equal(taxFor(100n), 33n);
      assert.equal(quotePaperHandsTax(row, 50n, 1_700_003_600).excess, 0n, "inside the free amount: nothing owed");
      // 24 quiet hours later the window has lapsed and the 150 is forgotten.
      assert.equal(quotePaperHandsTax(row, 200n, 1_700_000_000 + WINDOW_SECONDS).excess, 0n);
      assert.equal(quotePaperHandsTax(row, 200n, 1_700_000_000 + WINDOW_SECONDS - 1).excess, 150n, "one second short: still live");
    });
  });

  /* ── config ─────────────────────────────────────────────────────────── */

  describe("config", () => {
    it("initialize_config rejects a non-upgrade-authority payer", async () => {
      await expectFail(
        marketing.methods
          .initializeConfig(authority.publicKey)
          .accountsPartial({
            config: configPda,
            payer: rando.publicKey,
            program: MARKETING_ID,
            programData: programDataPda,
            systemProgram: SystemProgram.programId,
          })
          .signers([rando])
          .rpc(),
        "Unauthorized"
      );
    });

    it("initialize_config succeeds for the upgrade authority, once", async () => {
      await marketing.methods
        .initializeConfig(authority.publicKey)
        .accountsPartial({
          config: configPda,
          payer: wallet.publicKey,
          program: MARKETING_ID,
          programData: programDataPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      const cfg = await mkAccount.config.fetch(configPda);
      assert.equal(cfg.authority.toBase58(), authority.publicKey.toBase58());
      assert.isFalse(cfg.paused);
      await expectFail(
        marketing.methods
          .initializeConfig(rando.publicKey)
          .accountsPartial({
            config: configPda,
            payer: wallet.publicKey,
            program: MARKETING_ID,
            programData: programDataPda,
            systemProgram: SystemProgram.programId,
          })
          .rpc(),
        "already in use"
      );
    });

    it("set_paused and set_authority are authority-only", async () => {
      await expectFail(setPaused(true, rando).rpc(), "Unauthorized");
      await expectFail(
        marketing.methods
          .setAuthority(rando.publicKey)
          .accountsPartial({ config: configPda, authority: rando.publicKey })
          .signers([rando])
          .rpc(),
        "Unauthorized"
      );
    });
  });

  /* ── create_launch_marketing ─────────────────────────────────────────── */

  // The coin the rest of the file trades: created in the happy-path spec
  // below, then bought, snapshotted, claimed and taxed.
  let mint: PublicKey;

  describe("create_launch_marketing", () => {
    /** A hooked, fresh mint whose authority is the market PDA, ready for the
     *  launch instruction — the refusal specs vary one thing each. */
    async function freshHooked(o: { hook?: PublicKey | null; mintAuthority?: PublicKey } = {}) {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, o.mintAuthority ?? marketPda(kp.publicKey), { hook: o.hook });
      await send(ixs, [creator, kp]);
      return kp.publicKey;
    }

    it("a paused marketing program fails the launch at its CPI (Paused) and leaves no Market behind", async () => {
      await setPaused(true).rpc();
      try {
        const kp = Keypair.generate();
        const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
        ixs.push(await createLaunchMarketingIx(kp.publicKey, creator.publicKey, MAX_ALLOCATION_BPS));
        await expectFail(send(ixs, [creator, kp]), "Paused", "the create form must surface this");
        assert.isFalse(await exists(marketPda(kp.publicKey)), "the whole transaction reverted: no Market");
        assert.isFalse(await exists(allocationPda(kp.publicKey)), "no Allocation");
      } finally {
        await setPaused(false).rpc();
      }
    });

    it("refuses marketing_bps 0 and 2001 (MarketingBpsOutOfRange)", async () => {
      for (const bps of [0, MAX_ALLOCATION_BPS + 1]) {
        const kp = Keypair.generate();
        const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
        ixs.push(await createLaunchMarketingIx(kp.publicKey, creator.publicKey, bps));
        await expectFail(send(ixs, [creator, kp]), "MarketingBpsOutOfRange", `bps ${bps}`);
        assert.isFalse(await exists(marketPda(kp.publicKey)));
      }
    });

    it("refuses a legacy-program mint: the hook is a Token-2022 extension (MarketingMintExtensions)", async () => {
      const kp = Keypair.generate();
      const lamports = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
      const ixs = [
        SystemProgram.createAccount({ fromPubkey: creator.publicKey, newAccountPubkey: kp.publicKey, space: MINT_SIZE, lamports, programId: TOKEN_PROGRAM_ID }),
        createInitializeMintInstruction(kp.publicKey, DECIMALS, marketPda(kp.publicKey), null, TOKEN_PROGRAM_ID),
        await createLaunchMarketingIx(kp.publicKey, creator.publicKey, MAX_ALLOCATION_BPS, TOKEN_PROGRAM_ID),
      ];
      await expectFail(send(ixs, [creator, kp]), "MarketingMintExtensions");
      assert.isFalse(await exists(marketPda(kp.publicKey)));
    });

    it("refuses a Token-2022 mint with no hook (MarketingMintExtensions)", async () => {
      const bare = await freshHooked({ hook: null });
      await expectFail(send([await createLaunchMarketingIx(bare, creator.publicKey, MAX_ALLOCATION_BPS)], [creator]), "MarketingMintExtensions");
      assert.isFalse(await exists(marketPda(bare)));
    });

    it("refuses a mint whose hook points at another program (MarketingMintExtensions)", async () => {
      // The marketing program itself, as the hook: a real program, the wrong one.
      const elsewhere = await freshHooked({ hook: MARKETING_ID });
      await expectFail(send([await createLaunchMarketingIx(elsewhere, creator.publicKey, MAX_ALLOCATION_BPS)], [creator]), "MarketingMintExtensions");
      assert.isFalse(await exists(marketPda(elsewhere)));
    });

    it("refuses a stale mint: supply already issued, or an authority that is not the market (MarketingMintNotFresh)", async () => {
      // Hooked and correctly shaped, but a unit was minted before the
      // authority was handed to the market — the curve would price a supply
      // that is not the one it received.
      const stale = await freshHooked({ mintAuthority: wallet.publicKey });
      const strayAta = await createAssociatedTokenAccountIdempotent(connection, wallet, stale, rando.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      await mintTo(connection, wallet, stale, strayAta, wallet, 1n, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      await setAuthority(connection, wallet, stale, wallet, AuthorityType.MintTokens, marketPda(stale), [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      await expectFail(send([await createLaunchMarketingIx(stale, creator.publicKey, MAX_ALLOCATION_BPS)], [creator]), "MarketingMintNotFresh", "supply != 0");
      assert.isFalse(await exists(marketPda(stale)));

      // Fresh, hooked, but the program could not mint into the curve.
      const foreign = await freshHooked({ mintAuthority: wallet.publicKey });
      await expectFail(send([await createLaunchMarketingIx(foreign, creator.publicKey, MAX_ALLOCATION_BPS)], [creator]), "MarketingMintNotFresh", "authority != market");
      assert.isFalse(await exists(marketPda(foreign)));
    });

    it("HAPPY PATH at 20%: 1e15 to the curve, 2e14 to the vault, authority revoked, every Allocation field, the hook's validation list", async () => {
      mint = await createLaunchMarketing(creator, MAX_ALLOCATION_BPS);
      const now = await chainNow();

      // The curve received its full supply; the bucket sits on top of it.
      assert.equal(await bal(lpVaultTokenPda(mint)), BigInt(TOTAL_SUPPLY), "vault_token == TOTAL_SUPPLY");
      assert.equal(await bal(vaultPda(mint)), BigInt(RESERVED), "marketing vault == TOTAL_SUPPLY × bps / 10_000");
      const m2022 = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.isNull(m2022.mintAuthority, "mint authority revoked after both mints");
      assert.isNull(m2022.freezeAuthority);
      assert.equal(m2022.supply, BigInt(TOTAL_SUPPLY) + BigInt(RESERVED), "supply == curve + bucket");
      assert.equal(m2022.decimals, DECIMALS);

      const vault = await getAccount(connection, vaultPda(mint), "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.equal(vault.owner.toBase58(), allocationPda(mint).toBase58(), "the Allocation PDA controls the vault");

      const market = await lpAccount.market.fetch(marketPda(mint));
      assert.equal(market.mint.toBase58(), mint.toBase58());
      assert.equal(market.creator.toBase58(), creator.publicKey.toBase58());
      assert.isTrue(await exists(bigRedStatePda(mint)), "open_market wrote BigRedState like create_launch does");

      const a = await fetchAllocation(mint);
      const [, allocBump] = allocationPdaWithBump(mint);
      const [, vBump] = vaultPdaWithBump(mint);
      assert.equal(a.mint.toBase58(), mint.toBase58());
      assert.equal(a.founder.toBase58(), creator.publicKey.toBase58(), "the launch creator is the founder of record");
      assert.equal(a.allocationBps, MAX_ALLOCATION_BPS);
      assert.equal(a.reserved.toString(), String(RESERVED));
      assert.closeTo(a.launchAt.toNumber(), now, 30, "launch_at is the creation clock");
      assert.equal(a.claimEnd.toString(), a.launchAt.addn(CLAIM_WINDOW_SECONDS).toString());
      assert.equal(a.taxEnd.toString(), a.launchAt.addn(TAX_PERIOD_SECONDS).toString());
      assert.equal(a.walletCapBps, DEFAULT_WALLET_CAP_BPS);
      assert.equal(a.thresholdWallets, DEFAULT_THRESHOLD_WALLETS);
      assert.isFalse(a.thresholdMet);
      assert.deepEqual(a.snapshotRoot, new Array(32).fill(0));
      assert.equal(a.totalPoints.toNumber(), 0);
      assert.equal(a.participantCount, 0);
      assert.equal(a.snapshotVersion, 0);
      assert.equal(a.snapshotAt.toNumber(), 0);
      assert.equal(a.totalClaimed.toNumber(), 0);
      assert.equal(a.claimantCount, 0);
      assert.isFalse(a.swept);
      assert.equal(a.vaultBump, vBump);
      assert.equal(a.bump, allocBump);

      // The hook's validation account: exactly two extras. 5 is the
      // Allocation by literal key; 6 is the source owner's row, a PDA of the
      // hook program, writable (the hook writes the window into it).
      const listInfo = await connection.getAccountInfo(extraMetasPda(mint), "confirmed");
      assert.ok(listInfo, "extra-account-metas exists");
      assert.equal(listInfo!.owner.toBase58(), PAPERHANDS_ID.toBase58());
      const metas = getExtraAccountMetas(listInfo!);
      assert.equal(metas.length, 2);
      assert.equal(metas[0].discriminator, 0, "extra 5: a literal pubkey");
      assert.equal(new PublicKey(metas[0].addressConfig).toBase58(), allocationPda(mint).toBase58());
      assert.isFalse(metas[0].isWritable);
      assert.isFalse(metas[0].isSigner);
      assert.equal(metas[1].discriminator, 1, "extra 6: a PDA of the hook program");
      assert.isTrue(metas[1].isWritable);
      assert.isFalse(metas[1].isSigner);

      // And spl-token's resolver, given the vault as source, lands on the row
      // of the vault's OWNER — the same derivation every builder below relies
      // on. The probe is a real transfer_checked (the resolver insists the
      // four fixed accounts are present before it appends), never sent.
      const probe = createTransferCheckedInstruction(
        vaultPda(mint), mint, ata(mint, c1.publicKey), allocationPda(mint), 0n, DECIMALS, [], TOKEN_2022_PROGRAM_ID
      );
      const fixed = probe.keys.length;
      await withHook(probe, mint, vaultPda(mint), ata(mint, c1.publicKey), allocationPda(mint));
      const appended = probe.keys.slice(fixed);
      const keys = appended.map((k) => k.pubkey.toBase58());
      assert.deepEqual(keys.slice(0, 2), [allocationPda(mint).toBase58(), rowPda(mint, allocationPda(mint)).toBase58()]);
      assert.isTrue(appended[1].isWritable, "the resolved row is writable");
      assert.include(keys, PAPERHANDS_ID.toBase58(), "the hook program rides along");
      assert.include(keys, extraMetasPda(mint).toBase58(), "so does the validation account");
    });

    it("a second launch on the same mint is impossible (the Market PDA is unique)", async () => {
      await expectFail(send([await createLaunchMarketingIx(mint, creator.publicKey, MAX_ALLOCATION_BPS)], [creator]), "already in use");
    });

    it("legacy create_launch still works on the same validator, and its buy needs no hook accounts", async () => {
      const legacy = await createLaunchLegacy(creator);
      const m = await lpAccount.market.fetch(marketPda(legacy));
      assert.equal(m.mint.toBase58(), legacy.toBase58());
      assert.equal(m.creator.toBase58(), creator.publicKey.toBase58());
      assert.equal(await bal(lpVaultTokenPda(legacy), TOKEN_PROGRAM_ID), BigInt(TOTAL_SUPPLY));
      assert.isFalse(await exists(allocationPda(legacy)), "a plain launch has no allocation");
      // The remaining-account plumbing is inert on a legacy mint: the same
      // client that sends nothing extra keeps working.
      await waitPastSnipeWindow(legacy);
      const tok = await curveBuy(rando, legacy, BUY_LAMPORTS, { hook: false, tokenProgram: TOKEN_PROGRAM_ID });
      assert.isTrue((await bal(tok, TOKEN_PROGRAM_ID)) > 0n, "a legacy buy without hook accounts paid out");
    });
  });

  /* ── the curve on the hooked mint ────────────────────────────────────── */

  describe("curve trading on the hooked mint", () => {
    before(async () => {
      await waitPastSnipeWindow(mint);
    });

    it("a buy WITHOUT the hook's accounts fails inside Token-2022's transfer: the hook is live", async () => {
      // The launchpad forwards its remaining accounts to invoke_transfer_checked,
      // which must find the hook program and the validation account among
      // them. With nothing forwarded it returns the transfer-hook interface's
      // IncorrectAccount (0x7dc8348c). A mint whose hook never ran could not
      // fail here — which is what makes every passing spec below meaningful.
      await expectFail(curveBuy(c1, mint, BUY_LAMPORTS, { hook: false }), "0x7dc8348c", "TransferHookError::IncorrectAccount");
      assert.equal(await bal(ata(mint, c1.publicKey)), 0n, "nothing was paid out");
    });

    it("buys WITH the hook's accounts pay out; the buyers have no row", async () => {
      for (const buyer of [c1, c2, c3, rando]) {
        const tok = await curveBuy(buyer, mint, BUY_LAMPORTS);
        assert.isTrue((await bal(tok)) > 0n, `${buyer.publicKey.toBase58().slice(0, 6)} received tokens`);
        assert.isFalse(await exists(rowPda(mint, buyer.publicKey)), "a buyer is not a claimant: no row, never measured");
      }
      assert.isFalse(await exists(rowPda(mint, lpVaultAuthPda(mint))), "nor is the curve's vault");
    });
  });

  /* ── snapshot + claim ─────────────────────────────────────────────────── */

  // B: the first latched tree; C raises c1's share so the delta path is
  // exercised; D is deliberately inconsistent (a leaf over the total).
  let treeA: ReturnType<typeof buildTree>; // [c1:100, c2:200] — published below the threshold
  let treeB: ReturnType<typeof buildTree>; // [c1:10, c2:20, c3:970] / 1000
  let treeC: ReturnType<typeof buildTree>; // [c1:30, c2:20, c3:950] / 1000
  const B_POINTS = [10n, 20n, 970n];
  const C_POINTS = [30n, 20n, 950n];
  const POINTS_TOTAL = 1000n;

  describe("snapshot and claim", () => {
    before(() => {
      treeA = buildTree([leaf(c1.publicKey, 100n), leaf(c2.publicKey, 200n)]);
      treeB = buildTree([leaf(c1.publicKey, B_POINTS[0]), leaf(c2.publicKey, B_POINTS[1]), leaf(c3.publicKey, B_POINTS[2])]);
      treeC = buildTree([leaf(c1.publicKey, C_POINTS[0]), leaf(c2.publicKey, C_POINTS[1]), leaf(c3.publicKey, C_POINTS[2])]);
    });

    it("claim before any snapshot → NoSnapshot; sweep before claim_end → SweepNotYetAllowed", async () => {
      await expectFail(claimTx({ mint, claimant: c1, points: 100n, proof: treeA.proofs[0] }), "NoSnapshot");
      await expectFail(sweepTx({ mint, founder: creator.publicKey, caller: rando }), "SweepNotYetAllowed");
    });

    it("publish_snapshot is authority-only and refuses a zero root, total or count", async () => {
      const ok = { mint, root: treeA.root, totalPoints: 300n, participantCount: 2 };
      await expectFail(publishIx({ ...ok, signer: rando }).rpc(), "Unauthorized");
      await expectFail(publishIx({ ...ok, root: Buffer.alloc(32, 0) }).rpc(), "InvalidSnapshot");
      await expectFail(publishIx({ ...ok, totalPoints: 0n }).rpc(), "InvalidSnapshot");
      await expectFail(publishIx({ ...ok, participantCount: 0 }).rpc(), "InvalidSnapshot");
      assert.equal((await fetchAllocation(mint)).snapshotVersion, 0, "nothing landed");
    });

    it("v1 with 99 wallets stores the root but does not latch; a claim sees ThresholdNotMet", async () => {
      await publishIx({ mint, root: treeA.root, totalPoints: 300n, participantCount: DEFAULT_THRESHOLD_WALLETS - 1 }).rpc();
      const now = await chainNow();
      const a = await fetchAllocation(mint);
      assert.isTrue(Buffer.from(a.snapshotRoot).equals(treeA.root));
      assert.equal(a.totalPoints.toNumber(), 300);
      assert.equal(a.participantCount, DEFAULT_THRESHOLD_WALLETS - 1);
      assert.equal(a.snapshotVersion, 1);
      assert.closeTo(a.snapshotAt.toNumber(), now, 30);
      assert.isFalse(a.thresholdMet);
      await expectFail(claimTx({ mint, claimant: c1, points: 100n, proof: treeA.proofs[0] }), "ThresholdNotMet");
    });

    it("v2 with exactly 100 wallets latches threshold_met", async () => {
      await publishIx({ mint, root: treeB.root, totalPoints: POINTS_TOTAL, participantCount: DEFAULT_THRESHOLD_WALLETS }).rpc();
      const a = await fetchAllocation(mint);
      assert.isTrue(Buffer.from(a.snapshotRoot).equals(treeB.root));
      assert.equal(a.snapshotVersion, 2);
      assert.isTrue(a.thresholdMet);
    });

    it("claim refuses a tampered proof, wrong points, a neighbour's proof, an empty proof, a stranger, and zero points", async () => {
      const tampered = treeB.proofs[0].map((b) => Buffer.from(b));
      tampered[0][0] ^= 0x01;
      await expectFail(claimTx({ mint, claimant: c1, points: B_POINTS[0], proof: tampered }), "InvalidProof");
      await expectFail(claimTx({ mint, claimant: c1, points: B_POINTS[0] + 1n, proof: treeB.proofs[0] }), "InvalidProof");
      await expectFail(claimTx({ mint, claimant: c1, points: B_POINTS[0], proof: treeB.proofs[1] }), "InvalidProof");
      await expectFail(claimTx({ mint, claimant: c1, points: B_POINTS[0], proof: [] }), "InvalidProof");
      await expectFail(claimTx({ mint, claimant: rando, points: B_POINTS[0], proof: treeB.proofs[0] }), "InvalidProof");
      await expectFail(claimTx({ mint, claimant: c1, points: 0n, proof: treeB.proofs[0] }), "InvalidPoints");
      assert.isFalse(await exists(rowPda(mint, c1.publicKey)), "a refused claim enrolls nobody");
    });

    it("c1 claims the WHOLE entitlement at once: payout == min(share, cap), a row with claimed == payout, claimant_count 1", async () => {
      const tok = ata(mint, c1.publicKey);
      const held = await bal(tok);
      const vaultBefore = await bal(vaultPda(mint));
      await claimTx({ mint, claimant: c1, points: B_POINTS[0], proof: treeB.proofs[0] });

      const a = await fetchAllocation(mint);
      const c = await fetchClaim(mint, c1.publicKey);
      const payout = big(c.claimed);
      assert.equal(payout, BigInt(C1_FIRST), "1% of the bucket, under the 5% cap, paid in full — no vesting");
      assert.equal((await bal(tok)) - held, payout, "the ATA grew by exactly the payout");
      assert.equal(vaultBefore - (await bal(vaultPda(mint))), payout);
      assert.equal(big(a.totalClaimed), payout);
      assert.equal(a.claimantCount, 1);
      assert.equal(c.allocation.toBase58(), allocationPda(mint).toBase58());
      assert.equal(c.claimant.toBase58(), c1.publicKey.toBase58());
      assert.equal(c.bump, claimPdaWithBump(allocationPda(mint), c1.publicKey)[1]);

      const row = await fetchRow(mint, c1.publicKey);
      assert.equal(row.mint.toBase58(), mint.toBase58());
      assert.equal(row.wallet.toBase58(), c1.publicKey.toBase58());
      assert.equal(row.claimed, payout, "the hook's base is the claimed amount");
      assert.equal(row.lastOutflowAt, 0, "no window yet");
      assert.equal(row.windowOutflow, 0n);
      assert.equal(row.prepaidExcess, 0n);
      assert.equal(row.bump, rowPdaWithBump(mint, c1.publicKey)[1]);
    });

    it("an immediate re-claim pays nothing more (NothingToClaim) — deterministic now that nothing vests", async () => {
      await expectFail(claimTx({ mint, claimant: c1, points: B_POINTS[0], proof: treeB.proofs[0] }), "NothingToClaim");
      assert.equal(big((await fetchClaim(mint, c1.publicKey)).claimed), BigInt(C1_FIRST));
      assert.equal((await fetchAllocation(mint)).claimantCount, 1);
    });

    it("v3 raises c1's share to 3%: the delta claim pays 4e12 and re-enrolls the row at the new total", async () => {
      await publishIx({ mint, root: treeC.root, totalPoints: POINTS_TOTAL, participantCount: DEFAULT_THRESHOLD_WALLETS }).rpc();
      assert.equal((await fetchAllocation(mint)).snapshotVersion, 3);
      const tok = ata(mint, c1.publicKey);
      const held = await bal(tok);
      await claimTx({ mint, claimant: c1, points: C_POINTS[0], proof: treeC.proofs[0] });
      const delta = (await bal(tok)) - held;
      assert.equal(delta, BigInt(C1_TOTAL) - BigInt(C1_FIRST), "only the delta moved");
      const a = await fetchAllocation(mint);
      const c = await fetchClaim(mint, c1.publicKey);
      assert.equal(big(c.claimed), BigInt(C1_TOTAL));
      assert.equal(a.claimantCount, 1, "a re-claim is not a new claimant");
      assert.equal(big(a.totalClaimed), BigInt(C1_TOTAL));
      const row = await fetchRow(mint, c1.publicKey);
      assert.equal(row.claimed, BigInt(C1_TOTAL), "the free 20% is now measured against the raised total");
      assert.equal(row.lastOutflowAt, 0, "re-enrolling leaves the window fields alone");
    });

    it("c2 claims 2%; c3's 95% share is bound by the 5% wallet cap", async () => {
      await claimTx({ mint, claimant: c2, points: C_POINTS[1], proof: treeC.proofs[1] });
      assert.equal(big((await fetchClaim(mint, c2.publicKey)).claimed), BigInt(C2_TOTAL));
      assert.equal((await fetchRow(mint, c2.publicKey)).claimed, BigInt(C2_TOTAL));

      const tok = ata(mint, c3.publicKey);
      const held = await bal(tok);
      await claimTx({ mint, claimant: c3, points: C_POINTS[2], proof: treeC.proofs[2] });
      assert.equal((await bal(tok)) - held, BigInt(CAP), "95% of the points, 5% of the bucket");
      const a = await fetchAllocation(mint);
      assert.equal(a.claimantCount, 3);
      assert.equal(big(a.totalClaimed), BigInt(C1_TOTAL) + BigInt(C2_TOTAL) + BigInt(CAP));
      assert.equal(await bal(vaultPda(mint)), BigInt(RESERVED) - big(a.totalClaimed));
    });

    it("points above the published total are refused with InvalidPoints even under a valid proof", async () => {
      // v4: a deliberately inconsistent snapshot — c4's leaf claims more points
      // than the published total. The proof verifies; the math refuses.
      //
      // ⚠️ THE INCONSISTENCY IS BUILT BY GROWING THE LEAF, NOT BY SHRINKING THE
      // TOTAL, and that is deliberate. This spec used to publish total 500
      // against an 800-point leaf, which is a SHRINK from POINTS_TOTAL and is
      // now refused by `math::snapshot_monotonic` — a smaller denominator
      // enlarges every surviving leaf's share, so replacements may not shrink
      // it. The property under test is unchanged: a leaf whose points exceed
      // the published total is refused by `entitlement` with InvalidPoints even
      // though its merkle proof is valid. Only the machinery moved.
      const treeD = buildTree([leaf(c4.publicKey, POINTS_TOTAL + 1n), leaf(c1.publicKey, 30n)]);
      await publishIx({ mint, root: treeD.root, totalPoints: POINTS_TOTAL, participantCount: DEFAULT_THRESHOLD_WALLETS }).rpc();
      await expectFail(claimTx({ mint, claimant: c4, points: POINTS_TOTAL + 1n, proof: treeD.proofs[0] }), "InvalidPoints");
      const a = await fetchAllocation(mint);
      assert.equal(a.snapshotVersion, 4);
      assert.equal(a.claimantCount, 3, "nothing was paid");
      assert.isFalse(await exists(rowPda(mint, c4.publicKey)));
      // Restore tree C so the rest of the file reads the shares it was built on.
      await publishIx({ mint, root: treeC.root, totalPoints: POINTS_TOTAL, participantCount: DEFAULT_THRESHOLD_WALLETS }).rpc();
      assert.equal((await fetchAllocation(mint)).snapshotVersion, 5);
    });

    it("a thinner later count keeps threshold_met latched", async () => {
      await publishIx({ mint, root: treeC.root, totalPoints: POINTS_TOTAL, participantCount: 1 }).rpc();
      const a = await fetchAllocation(mint);
      assert.equal(a.participantCount, 1);
      assert.isTrue(a.thresholdMet, "latched — a later thinner snapshot cannot turn claims off");
    });

    /**
     * total_points is the DENOMINATOR of every entitlement, and nothing on
     * chain can verify it against the tree, so a replacement that SHRINKS it
     * enlarges every surviving leaf's share and re-cuts a pie wallets have
     * already claimed against. Refused from version 1 onward.
     *
     * ⚠️ Placed LAST in the snapshot sequence on purpose: a successful publish
     * increments snapshot_version, and the specs above assert versions 2, 3, 4
     * and 5 exactly. A spec inserted earlier that published anything would
     * shift all four.
     *
     * ⚠️ participant_count is NOT gated, and the spec immediately above is why:
     * it publishes a count of 1 over a latched 100 deliberately, because the
     * count feeds only `threshold_met |= …` and is never read by claim, sweep
     * or entitlement. Gating it would have made that passing spec fail and
     * deleted a real capability. The refusal below therefore holds the count
     * CONSTANT and moves only the total, so it cannot pass for the wrong reason.
     */
    it("a replacement snapshot cannot shrink total_points, but may grow it", async () => {
      const before = await fetchAllocation(mint);
      const v0 = before.snapshotVersion;
      const total0 = BigInt(before.totalPoints.toString());
      const count0 = before.participantCount;
      assert.isAbove(v0, 0, "precondition: a snapshot already exists, so this is a REPLACEMENT");
      assert.isAbove(Number(total0), 1, "precondition: there is room to shrink");

      // One point smaller, count held constant, same root — only the
      // denominator moves, so nothing else can explain a refusal.
      await expectFail(
        publishIx({ mint, root: treeC.root, totalPoints: total0 - 1n, participantCount: count0 }).rpc(),
        "SnapshotNotMonotonic",
      );
      const after = await fetchAllocation(mint);
      assert.equal(after.snapshotVersion, v0, "a refused publish must not bump the version");
      assert.equal(after.totalPoints.toString(), total0.toString(), "nor move the stored total");

      // Equal is allowed: republishing the same total under a corrected root is
      // a real operation.
      await publishIx({ mint, root: treeC.root, totalPoints: total0, participantCount: count0 }).rpc();
      assert.equal((await fetchAllocation(mint)).snapshotVersion, v0 + 1, "equal accepted");

      // And larger is allowed, which is the ordinary case: the board grows as
      // marketers join, and `claim` pays the delta.
      await publishIx({ mint, root: treeC.root, totalPoints: total0 + 1n, participantCount: count0 }).rpc();
      const grown = await fetchAllocation(mint);
      assert.equal(grown.snapshotVersion, v0 + 2, "larger accepted");
      assert.equal(grown.totalPoints.toString(), (total0 + 1n).toString());

      // ⚠️ THE GROWN TOTAL IS LEFT IN PLACE, and it has to be: restoring it
      // would mean publishing a SMALLER total, which is precisely what this
      // spec just proved is refused. A spec cannot tidy up through a door it
      // closed. That is safe here for two checked reasons — the next publish on
      // this allocation is tree E's POINTS_TOTAL + FOUNDER_POINTS, which is
      // larger still and so passes; and nothing between here and there claims
      // against `total_points` (the paper-hands specs read rows that are
      // already claimed). One extra point out of a thousand also moves no
      // assertion: every downstream figure is a claimed balance, not an
      // entitlement recomputed now.
    });

    it("claim pins `mint` to the allocation's mint", async () => {
      // A Token-2022 mint, so the claimant ATA Anchor initialises FIRST (init
      // constraints run before the address checks) can be created and the
      // refusal is the pin itself, not a token-program mismatch on the ATA.
      const kp = Keypair.generate();
      await send(await hookedMintIxs(creator.publicKey, kp.publicKey, wallet.publicKey, { hook: null }), [creator, kp]);
      await expectFail(claimTx({ mint, claimant: c1, points: C_POINTS[0], proof: treeC.proofs[0], mintOverride: kp.publicKey }), "ConstraintAddress");
      assert.isFalse(await exists(ata(kp.publicKey, c1.publicKey)), "the whole transaction reverted");
    });

    it("SnapshotClosed at claim_end, ClaimWindowClosed after the grace — PENDING: the validator cannot move its clock; pinned in sigma-marketing math.rs `claim_timeline_opens_and_closes_on_the_second`, on the predicates publish_snapshot and claim call");
  });

  /* ── paper-hands ──────────────────────────────────────────────────────── */

  describe("paper-hands tax (the hook on the value path)", () => {
    it("c1 sells exactly 20% of its claim through the curve: passes, the window opens", async () => {
      const row0 = await fetchRow(mint, c1.publicKey);
      assert.equal(row0.claimed, BigInt(C1_TOTAL));
      assert.equal(freeAmount(row0.claimed), BigInt(C1_FREE));
      assert.isTrue((await bal(ata(mint, c1.publicKey))) > BigInt(C1_FREE), "c1 holds its claim plus its curve buy");

      await curveSell(c1, mint, BigInt(C1_FREE));
      const now = await chainNow();
      const row = await fetchRow(mint, c1.publicKey);
      assert.equal(row.windowOutflow, BigInt(C1_FREE));
      assert.closeTo(row.lastOutflowAt, now, 30, "the outflow anchored the window");
      assert.equal(row.prepaidExcess, 0n);
    });

    it("one more base unit is refused by the hook with PaperHandsTaxDue, named in the program log", async () => {
      const before = await fetchRow(mint, c1.publicKey);
      const held = await bal(ata(mint, c1.publicKey));
      let text = "";
      try {
        await curveSell(c1, mint, 1n);
      } catch (e: any) {
        text = await errText(e);
      }
      assert.include(text, "PaperHandsTaxDue", `the sell should have been refused by the hook, got: ${text.slice(0, 900)}`);
      assert.include(text, `Program ${PAPERHANDS_ID.toBase58()}`, "the refusal came from sigma-paperhands, invoked by Token-2022");
      assert.equal(await bal(ata(mint, c1.publicKey)), held, "a refused outflow moves nothing");
      const after = await fetchRow(mint, c1.publicKey);
      assert.equal(after.windowOutflow, before.windowOutflow, "a refused outflow writes nothing");
      assert.equal(after.lastOutflowAt, before.lastOutflowAt, "and does not touch the clock");
    });

    it("quote → pay_paper_hands_tax(excess) → the founder is paid the tax → the sell passes, the allowance spent to the unit", async () => {
      const amount = BigInt(TAXED_SELL);
      const row0 = await fetchRow(mint, c1.publicKey);
      const q = quotePaperHandsTax(row0, amount, await chainNow());
      assert.equal(q.excess, amount, "the free 20% is spent: the whole sell is excess");
      assert.equal(q.tax, BigInt(TAXED_SELL_TAX));

      const founderToken = ata(mint, creator.publicKey);
      const founderBefore = await bal(founderToken);
      const payerBefore = await bal(ata(mint, c1.publicKey));
      await payTaxTx({ mint, payer: c1, excess: q.excess });
      assert.equal((await bal(founderToken)) - founderBefore, q.tax, "the founder's ATA grew by exactly the tax");
      assert.equal(payerBefore - (await bal(ata(mint, c1.publicKey))), q.tax, "paid in the launch token, from the claimant");
      const row1 = await fetchRow(mint, c1.publicKey);
      assert.equal(row1.prepaidExcess, q.excess + q.tax, "the grant covers the excess AND the tax that just left");
      assert.equal(row1.windowOutflow, BigInt(C1_FREE) + q.tax, "the tax transfer itself was measured as an outflow");

      await curveSell(c1, mint, amount);
      const row2 = await fetchRow(mint, c1.publicKey);
      assert.equal(row2.windowOutflow, BigInt(C1_FREE) + q.tax + amount);
      assert.equal(row2.prepaidExcess, q.excess + q.tax, "needed (tax + amount) == prepaid: spent exactly");

      // Nothing left over: the next unit is excess again, and the mirror says so.
      const q2 = quotePaperHandsTax(row2, 1n, await chainNow());
      assert.equal(q2.excess, 1n);
      assert.equal(q2.tax, 1n);
      await expectFail(curveSell(c1, mint, 1n), "PaperHandsTaxDue");
    });

    it("a plain transfer_checked over the free amount is refused; exactly the free amount passes; the window is shared", async () => {
      // c2 has claimed and never moved anything out: a fresh window.
      const row0 = await fetchRow(mint, c2.publicKey);
      assert.equal(row0.lastOutflowAt, 0);
      assert.equal(freeAmount(row0.claimed), BigInt(C2_FREE));
      const src = ata(mint, c2.publicKey);
      const dst = ata(mint, rando.publicKey);
      const held = await bal(src);
      await expectFail(plainTransfer(mint, c2, src, dst, BigInt(C2_FREE) + 1n), "PaperHandsTaxDue", "the hook asks no venue");
      assert.equal(await bal(src), held, "a refused transfer moves nothing");
      await plainTransfer(mint, c2, src, dst, BigInt(C2_FREE));
      assert.equal(held - (await bal(src)), BigInt(C2_FREE));
      const row = await fetchRow(mint, c2.publicKey);
      assert.equal(row.windowOutflow, BigInt(C2_FREE), "a plain transfer is measured exactly as a sell");
      await expectFail(plainTransfer(mint, c2, src, dst, 1n), "PaperHandsTaxDue", "one window, every path");
      await expectFail(curveSell(c2, mint, 1n), "PaperHandsTaxDue", "and the curve shares it");
    });

    it("a self-transfer into the claimant's own ImmutableOwner account passes, whatever the window holds — and that account can never change hands", async () => {
      // A second, non-associated account owned by c2, built WITH
      // ImmutableOwner (what every ATA carries) and sized for the account
      // extension the hook requires. c2's window is already spent, so this
      // is the exemption and nothing else letting the whole balance through.
      const secondKp = Keypair.generate();
      const second = secondKp.publicKey;
      const space = getAccountLen([ExtensionType.ImmutableOwner, ExtensionType.TransferHookAccount]);
      const lamports = await connection.getMinimumBalanceForRentExemption(space);
      await send(
        [
          SystemProgram.createAccount({ fromPubkey: c2.publicKey, newAccountPubkey: second, space, lamports, programId: TOKEN_2022_PROGRAM_ID }),
          createInitializeImmutableOwnerInstruction(second, TOKEN_2022_PROGRAM_ID),
          createInitializeAccount3Instruction(second, mint, c2.publicKey, TOKEN_2022_PROGRAM_ID),
        ],
        [c2, secondKp]
      );
      const src = ata(mint, c2.publicKey);
      const before = await fetchRow(mint, c2.publicKey);
      assert.equal(before.windowOutflow, BigInt(C2_FREE), "the window is spent: any outflow would be refused");
      const whole = await bal(src);
      assert.isTrue(whole > BigInt(C2_FREE), "far more than any free amount");
      await plainTransfer(mint, c2, src, second, whole);
      assert.equal(await bal(second), whole);
      assert.equal(await bal(src), 0n);
      const after = await fetchRow(mint, c2.publicKey);
      assert.equal(after.windowOutflow, before.windowOutflow, "nothing left the wallet: not an outflow");
      assert.equal(after.lastOutflowAt, before.lastOutflowAt);

      // The perimeter the exemption rests on: Token-2022 will not re-own it.
      await expectFail(
        setAuthority(connection, c2, second, c2, AuthorityType.AccountOwner, rando.publicKey, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID),
        "The owner authority cannot be changed",
        "TokenError::ImmutableOwner"
      );
      assert.equal((await getAccount(connection, second, "confirmed", TOKEN_2022_PROGRAM_ID)).owner.toBase58(), c2.publicKey.toBase58());
    });

    it("a self-transfer into a mutable-owner account is measured, so a SetAuthority hand-off cannot launder a claim", async () => {
      // c3 claimed the cap and has moved nothing out: a fresh window.
      const row0 = await fetchRow(mint, c3.publicKey);
      assert.equal(row0.lastOutflowAt, 0);
      const free = freeAmount(row0.claimed);
      assert.equal(free, BigInt(CAP_FREE));
      // spl-token's plain createAccount: sized for the hook's account
      // extension and nothing else — its owner can be reassigned.
      const plain = await createTokenAccount(connection, c3, mint, c3.publicKey, Keypair.generate(), { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      const src = ata(mint, c3.publicKey);
      const whole = await bal(src);
      assert.isTrue(whole > free);

      // Step one of the hand-off — park the claim where the owner can change
      // — is judged like any outflow: the destination is still c3's, but it
      // could stop being c3's with no transfer and no hook.
      await expectFail(plainTransfer(mint, c3, src, plain, whole), "PaperHandsTaxDue", "the whole claim does not leave unmeasured");
      await expectFail(plainTransfer(mint, c3, src, plain, free + 1n), "PaperHandsTaxDue");
      await plainTransfer(mint, c3, src, plain, free);
      const row1 = await fetchRow(mint, c3.publicKey);
      assert.equal(row1.windowOutflow, free, "the self-move was counted against the window");
      assert.isAbove(row1.lastOutflowAt, 0, "and opened it");
      await expectFail(plainTransfer(mint, c3, src, plain, 1n), "PaperHandsTaxDue", "the window is spent on it");

      // Step two: Token-2022 does hand the account over — no transfer, no hook...
      const fresh = Keypair.generate();
      await fund(fresh.publicKey, 1);
      await setAuthority(connection, c3, plain, c3, AuthorityType.AccountOwner, fresh.publicKey, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      assert.equal((await getAccount(connection, plain, "confirmed", TOKEN_2022_PROGRAM_ID)).owner.toBase58(), fresh.publicKey.toBase58());

      // ...and the rowless new owner moves everything it was given: exactly
      // what c3's window already paid for, not a unit more.
      const dst = ata(mint, rando.publicKey);
      const dstBefore = await bal(dst);
      await plainTransfer(mint, fresh, plain, dst, free);
      assert.equal((await bal(dst)) - dstBefore, free);
      assert.equal(await bal(plain), 0n);
      assert.isFalse(await exists(rowPda(mint, fresh.publicKey)), "the fresh wallet never claimed: no row, never measured");
      assert.equal((await fetchRow(mint, c3.publicKey)).windowOutflow, free, "c3's window carries the whole leak");
    });

    it("pay_paper_hands_tax by a wallet that never claimed → NotAClaimant", async () => {
      assert.isTrue((await bal(ata(mint, rando.publicKey))) > 0n, "rando holds tokens (a buy, c2's transfer, the handed-over account's) but has no Claim");
      await expectFail(payTaxTx({ mint, payer: rando, excess: 1n }), "NotAClaimant");
      assert.isFalse(await exists(rowPda(mint, rando.publicKey)));
    });

    it("pay_paper_hands_tax refuses excess 0 (NothingDue)", async () => {
      await expectFail(payTaxTx({ mint, payer: c1, excess: 0n }), "NothingDue");
    });

    it("the founder cannot claim from its own vault (FounderCannotClaim): on the board under tree E, never a claimant, never a row; its tax path is NotAClaimant; its share waits for sweep", async () => {
      // Tree E puts the creator on the board with half the points — a 50%
      // share the 5% cap would bind to CAP, if it could be claimed. Its posts
      // are real marketing and count toward the threshold; the tokens do not
      // move. Everyone else's share shrinks under the larger total, which pays
      // them nothing more and costs them nothing.
      const treeE = buildTree([
        leaf(c1.publicKey, C_POINTS[0]),
        leaf(c2.publicKey, C_POINTS[1]),
        leaf(c3.publicKey, C_POINTS[2]),
        leaf(creator.publicKey, FOUNDER_POINTS),
      ]);
      await publishIx({ mint, root: treeE.root, totalPoints: POINTS_TOTAL + FOUNDER_POINTS, participantCount: DEFAULT_THRESHOLD_WALLETS }).rpc();
      const founderToken = ata(mint, creator.publicKey);
      const held = await bal(founderToken); // the tax c1 paid above
      assert.isTrue(held > 0n, "the founder's ATA exists and holds c1's tax, so a refusal below is the founder gate and not a missing account");
      const before = await fetchAllocation(mint);
      assert.isTrue(before.thresholdMet, "the window is open and the threshold met: nothing but identity stands in the way");

      // A real leaf, a valid proof, and the claim is refused on the
      // claimant's identity alone — before the proof is read.
      await expectFail(claimTx({ mint, claimant: creator, points: FOUNDER_POINTS, proof: treeE.proofs[3] }), "FounderCannotClaim");
      const after = await fetchAllocation(mint);
      assert.equal(after.claimantCount, before.claimantCount, "not a claimant");
      assert.equal(big(after.totalClaimed), big(before.totalClaimed), "nothing left the book");
      assert.equal(await bal(founderToken), held, "the founder's ATA is unchanged");
      assert.isFalse(await exists(claimPda(allocationPda(mint), creator.publicKey)), "no Claim account: the whole transaction reverted, the init included");
      assert.isFalse(await exists(rowPda(mint, creator.publicKey)), "no row: the hook never measures the founder");

      // With no Claim there is nothing to owe. The tax path answers as it
      // does for any stranger, and the void tax-to-self edge no longer exists
      // — `pay_paper_hands_tax` has one arithmetic and one real transfer.
      await expectFail(payTaxTx({ mint, payer: creator, excess: 1n }), "NotAClaimant");
      assert.isFalse(await exists(rowPda(mint, creator.publicKey)), "a refused tax opens no row");
      assert.equal(await bal(founderToken), held, "and moves nothing");

      // The founder's unclaimed share is part of the vault's remainder — the
      // figure `sweep` pays whole, as `vault.amount`, to this same ATA once
      // its gate opens (pinned on the clock in math.rs; the sweep spec below
      // reads the remainder).
      const vault = await bal(vaultPda(mint));
      assert.equal(vault, BigInt(RESERVED) - big(after.totalClaimed), "the vault holds the whole unclaimed remainder");
      assert.isTrue(vault >= BigInt(CAP), "which still contains at least what the founder's leaf would have been worth");

      // No row means never measured: the founder sells what it holds — tax
      // receipts, not a claim — through the curve with no window and no tax.
      await curveSell(creator, mint, held);
      assert.equal(await bal(founderToken), 0n, "100% out in one sell");
      assert.isFalse(await exists(rowPda(mint, creator.publicKey)), "and still no row");
    });

    it("a wallet that never claimed sells its whole bag freely", async () => {
      const src = ata(mint, rando.publicKey);
      const whole = await bal(src);
      assert.isTrue(whole > 0n);
      await curveSell(rando, mint, whole);
      assert.equal(await bal(src), 0n, "100% out in one sell: never measured");
      assert.isFalse(await exists(rowPda(mint, rando.publicKey)), "and still no row");
    });

    it("sweep pins `founder` and stays closed before claim_end with the threshold met; the remainder it will pay includes the founder's own share", async () => {
      await expectFail(sweepTx({ mint, founder: rando.publicKey, caller: rando }), "Unauthorized");
      await expectFail(sweepTx({ mint, founder: creator.publicKey, caller: rando }), "SweepNotYetAllowed");
      const a = await fetchAllocation(mint);
      assert.isFalse(a.swept);
      const remainder = await bal(vaultPda(mint));
      assert.equal(remainder, BigInt(RESERVED) - big(a.totalClaimed), "the vault holds exactly the unclaimed remainder");
      // Three claimants took c1 3% + c2 2% + c3 the 5% cap; the founder's leaf
      // under tree E — the cap again — was refused, so it is still in here.
      // `sweep` moves `vault.amount` to `founder_token` and nothing else, so
      // this whole figure, the founder's share included, is what it returns.
      assert.equal(a.claimantCount, 3, "the founder never became the fourth claimant");
      assert.isFalse(await exists(claimPda(allocationPda(mint), creator.publicKey)));
      assert.equal(big(a.totalClaimed), BigInt(C1_TOTAL) + BigInt(C2_TOTAL) + BigInt(CAP));
      assert.isTrue(remainder >= BigInt(CAP), "at least the founder's unclaimed cap is waiting for it");
    });

    it("the 24 h window reset, the tax period's end and both sweep windows (sweep paying the WHOLE remainder, the founder's unclaimed share included, to the founder's ATA) — PENDING: the validator cannot move its clock; pinned in sigma-paperhands math.rs (`window_resets_at_24h_and_not_at_23h59m`, `period_end_is_inclusive`) and sigma-marketing math.rs (`claim_timeline_opens_and_closes_on_the_second`, the predicate sweep calls)");
  });

  /* ── graduation: the DEX admits the hook and forwards its accounts ───── */

  graduationDescribe("graduation → migrate → AMM (MARKETING_GRADUATION=1)", () => {
    const graduator = Keypair.generate();
    const g1 = Keypair.generate(); // the AMM-era claimant
    let gMint: PublicKey;

    /** DEX swap, hook accounts appended per direction. */
    async function ammSwap(user: Keypair, amountIn: bigint, solToToken: boolean) {
      const pool = poolPda(gMint);
      const poolToken = ata(gMint, pool);
      const userToken = ata(gMint, user.publicKey);
      const { treasury } = await dexAccount.config.fetch(dexConfigPda);
      const { creator: poolCreator } = await dexAccount.pool.fetch(pool);
      const ix: TransactionInstruction = await dex.methods
        .swap(new BN(amountIn.toString()), new BN(0), solToToken)
        .accountsPartial({
          config: dexConfigPda,
          pool,
          tokenMint: gMint,
          poolToken,
          user: user.publicKey,
          userToken,
          treasury,
          creator: poolCreator,
          referrer: null,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          poolQuote: poolQuotePda(gMint),
          poolQuoteVault: null,
          quoteMint: null,
          userQuote: null,
          treasuryQuote: null,
          creatorQuote: null,
          referrerQuote: null,
          quoteTokenProgram: null,
        })
        .instruction();
      if (solToToken) await withHook(ix, gMint, poolToken, userToken, pool);
      else await withHook(ix, gMint, userToken, poolToken, user.publicKey);
      await send([ix], [user]);
    }

    before(async () => {
      await fund(graduator.publicKey, 200);
      await fund(g1.publicKey, 10);
      gMint = await createLaunchMarketing(creator, GRADUATION_BPS);
      assert.equal(await bal(vaultPda(gMint)), BigInt(GRADUATION_RESERVED));
      await waitPastSnipeWindow(gMint);
      await curveBuy(g1, gMint, BUY_LAMPORTS);
      // g1 alone on the board: a 100% share, bound to the 5% cap.
      const single = buildTree([leaf(g1.publicKey, 1n)]);
      await publishIx({ mint: gMint, root: single.root, totalPoints: 1n, participantCount: DEFAULT_THRESHOLD_WALLETS }).rpc();
      await claimTx({ mint: gMint, claimant: g1, points: 1n, proof: [] });
      assert.equal((await fetchRow(gMint, g1.publicKey)).claimed, BigInt(GRADUATION_CAP));
    });

    it("hooked buys carry the curve to the graduation threshold", async () => {
      const cfg = await lpAccount.config.fetch(lpConfigPda);
      const threshold = big(cfg.graduationSolThreshold);
      for (let i = 0; i < 12; i++) {
        const m = await lpAccount.market.fetch(marketPda(gMint));
        if (big(m.realSolReserves) >= threshold) break;
        await curveBuy(graduator, gMint, 10 * LAMPORTS_PER_SOL);
      }
      const m = await lpAccount.market.fetch(marketPda(gMint));
      assert.isTrue(big(m.realSolReserves) >= threshold, "graduatable");
    });

    it("graduate → init_pool → migrate: the DEX guard admits Sigma's hook and seed_pool receives every reserved token", async () => {
      const market = marketPda(gMint);
      const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
      await launchpad.methods
        .graduate()
        .accountsPartial({
          config: lpConfigPda,
          market,
          treasury: platformTreasury,
          signer: wallet.publicKey,
          quoteConfig: quoteConfigPda(gMint),
          marketQuoteVault: null,
          treasuryQuote: null,
          quoteMint: null,
          quoteTokenProgram: null,
        })
        .rpc();
      const graduated = await lpAccount.market.fetch(market);
      const lpTokens = big(graduated.lpReservedTokens);
      assert.isTrue(lpTokens > 0n);

      const pool = poolPda(gMint);
      const poolToken = ata(gMint, pool);
      // init_pool creates the pool's ATA under Token-2022, so it carries the
      // account extension the hook requires; reject_hazardous_mint_extensions
      // runs in seed_pool, reached through migrate below.
      await dex.methods
        .initPool()
        .accountsPartial({
          config: dexConfigPda,
          pool,
          tokenMint: gMint,
          lpMint: lpMintPda(gMint),
          poolToken,
          payer: wallet.publicKey,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .rpc();

      // migrate moves vault_token → pool_token (the venue's own tokens; the
      // vault authority has no row) and CPIs seed_pool with the same remaining
      // accounts, which is where the DEX inspects the mint's extensions.
      const ix: TransactionInstruction = await launchpad.methods
        .migrate()
        .accountsPartial({
          config: lpConfigPda,
          market,
          mint: gMint,
          vault: lpVaultAuthPda(gMint),
          vaultToken: lpVaultTokenPda(gMint),
          dexProgram: DEX_ID,
          dexConfig: dexConfigPda,
          pool,
          poolToken,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          quoteConfig: quoteConfigPda(gMint),
          marketQuoteVault: null,
          poolQuote: poolQuotePda(gMint),
          poolQuoteVault: null,
          quoteMint: null,
          quoteTokenProgram: null,
          payer: wallet.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .instruction();
      await withHook(ix, gMint, lpVaultTokenPda(gMint), poolToken, lpVaultAuthPda(gMint));
      await send([ix], [wallet]);

      const p = await dexAccount.pool.fetch(pool);
      assert.isTrue(p.graduated, "the pool is live");
      assert.equal(big(p.tokenReserves), lpTokens, "the seed was made whole: every reserved token reached the pool");
      assert.equal(await bal(poolToken), lpTokens);
      assert.equal(p.creator.toBase58(), creator.publicKey.toBase58(), "seed_pool recorded the launch creator");
      assert.isTrue((await lpAccount.market.fetch(market)).migrated);
    });

    it("an AMM buy with hook accounts passes (the pool has no row)", async () => {
      const tok = ata(gMint, rando.publicKey);
      await createAssociatedTokenAccountIdempotent(connection, rando, gMint, rando.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      const before = await bal(tok);
      await ammSwap(rando, BigInt(LAMPORTS_PER_SOL), true);
      assert.isTrue((await bal(tok)) > before, "the pool forwarded the hook's accounts on its outflow");
    });

    it("a claimant sells exactly the free 20% on the AMM: passes; one token more is refused — the rule follows the wallet, not the venue", async () => {
      const row0 = await fetchRow(gMint, g1.publicKey);
      assert.equal(row0.lastOutflowAt, 0, "g1 has moved nothing out yet");
      assert.equal(freeAmount(row0.claimed), BigInt(GRADUATION_FREE));
      const tok = ata(gMint, g1.publicKey);
      const held = await bal(tok);
      const lamportsBefore = await connection.getBalance(g1.publicKey, "confirmed");
      await ammSwap(g1, BigInt(GRADUATION_FREE), false);
      assert.equal(held - (await bal(tok)), BigInt(GRADUATION_FREE));
      assert.isTrue((await connection.getBalance(g1.publicKey, "confirmed")) > lamportsBefore, "SOL came back from the pool");
      const row = await fetchRow(gMint, g1.publicKey);
      assert.equal(row.windowOutflow, BigInt(GRADUATION_FREE), "the AMM sell was measured");
      // A whole token, not one base unit: the DEX refuses a swap whose output
      // rounds to zero (`ZeroOutput`) before any transfer, so a 1-unit probe
      // would never reach the hook.
      await expectFail(ammSwap(g1, BigInt(AMM_OVER_SELL), false), "PaperHandsTaxDue", "the wall holds on the AMM");
      assert.equal((await fetchRow(gMint, g1.publicKey)).windowOutflow, BigInt(GRADUATION_FREE), "a refused swap writes nothing");
    });

    /* ── Big Red on the hooked pool: the flagship fires through the hook ── */

    // Big Red must fire on every pool, a marketing launch's included. A fire
    // is up to three DEX CPIs — LEG A's swap, LEG B's swap, LEG B's
    // add_liquidity — and each one moves the launch mint, so on a hooked mint
    // each one needs the paper-hands accounts in the instruction that does
    // the transfer. execute_big_red forwards its REMAINING accounts whole into
    // every CPI (`.with_remaining_accounts`), and the Token-2022 resolver
    // finds what each transfer needs BY KEY in that list, so one deduplicated
    // union serves every leg. Two rows are in play: both swaps move
    // pool_token → (creator_token | vault_token), whose source owner is the
    // POOL; the deposit moves vault_token → pool_token, whose source owner is
    // the BIG RED VAULT. Neither ever claimed, so the hook passes both through
    // — the "no row ⇒ never measured" exit in sigma-paperhands `execute`, the
    // same one every curve buy and AMM buy takes. Until this describe that
    // path was asserted by source only; here it runs, on a second hooked
    // launch so the AMM specs above keep their exact preconditions.
    describe("Big Red fires on the hooked pool — the forwarded remaining accounts carry the hook", () => {
      const brCreator = Keypair.generate(); // launches, opts in, and is the MANUAL cranker (the creator is always a keeper)
      const brGraduator = Keypair.generate();
      let brMint: PublicKey;
      const creatorSlices: bigint[] = []; // the 0.50% leg of each curve buy, in order

      /** split_trade_fee, mirrored: fee = lamports × TRADE_FEE_BPS / BPS, the
       *  creator leg fee × CREATOR_FEE_BPS / TRADE_FEE_BPS, both floored. */
      const creatorSliceOf = (lamports: bigint) => {
        const fee = (lamports * BigInt(TRADE_FEE_BPS)) / BigInt(BPS);
        return (fee * BigInt(CREATOR_FEE_BPS)) / BigInt(TRADE_FEE_BPS);
      };
      /** The DEX BUY as `swap` computes it on a graduated STANDARD pool: the
       *  whole tier fee is skimmed off the input (how it is split among
       *  creator / house / lp does not move the principal), the curve runs
       *  fee-free. What LEG A must deliver, to the unit. */
      const dexBuyOut = (solIn: bigint, solRes: bigint, tokenRes: bigint) => {
        const principal = solIn - (solIn * BigInt(DEFAULT_DEX_FEE_BPS)) / BigInt(BPS);
        return (tokenRes * principal) / (solRes + principal);
      };
      /** What execute_big_red will spend: the lamports above the vault's rent
       *  floor, clamped to MAX_BIGRED_POOL_FRACTION_BPS of pool depth. */
      async function potOf() {
        const rentMin = BigInt(await connection.getMinimumBalanceForRentExemption(0));
        const held = BigInt(await connection.getBalance(bigRedVaultPda(brMint), "confirmed"));
        const raw = held > rentMin ? held - rentMin : 0n;
        const { solReserves } = await dexAccount.pool.fetch(poolPda(brMint));
        const depthCap = (big(solReserves) * BigInt(MAX_BIGRED_POOL_FRACTION_BPS)) / BigInt(BPS);
        return { raw, depthCap, pot: raw < depthCap ? raw : depthCap };
      }
      const vaultLamports = async () => BigInt(await connection.getBalance(bigRedVaultPda(brMint), "confirmed"));
      const noRows = async (why: string) => {
        for (const [who, key] of [
          ["the pool", poolPda(brMint)],
          ["the Big Red vault", bigRedVaultPda(brMint)],
          ["the creator", brCreator.publicKey],
        ] as [string, PublicKey][]) {
          assert.isFalse(await exists(rowPda(brMint, key)), `${who} never claimed: no row, never measured — ${why}`);
        }
      };

      /** The same three calls the spec above makes on gMint, on `mint`. */
      async function graduateAndMigrateHooked(mint: PublicKey) {
        const market = marketPda(mint);
        const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
        await launchpad.methods
          .graduate()
          .accountsPartial({
            config: lpConfigPda,
            market,
            treasury: platformTreasury,
            signer: wallet.publicKey,
            quoteConfig: quoteConfigPda(mint),
            marketQuoteVault: null,
            treasuryQuote: null,
            quoteMint: null,
            quoteTokenProgram: null,
          })
          .rpc();
        const pool = poolPda(mint);
        const poolToken = ata(mint, pool);
        await dex.methods
          .initPool()
          .accountsPartial({
            config: dexConfigPda,
            pool,
            tokenMint: mint,
            lpMint: lpMintPda(mint),
            poolToken,
            payer: wallet.publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            rent: SYSVAR_RENT_PUBKEY,
          })
          .rpc();
        const ix: TransactionInstruction = await launchpad.methods
          .migrate()
          .accountsPartial({
            config: lpConfigPda,
            market,
            mint,
            vault: lpVaultAuthPda(mint),
            vaultToken: lpVaultTokenPda(mint),
            dexProgram: DEX_ID,
            dexConfig: dexConfigPda,
            pool,
            poolToken,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            quoteConfig: quoteConfigPda(mint),
            marketQuoteVault: null,
            poolQuote: poolQuotePda(mint),
            poolQuoteVault: null,
            quoteMint: null,
            quoteTokenProgram: null,
            payer: wallet.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .instruction();
        await withHook(ix, mint, lpVaultTokenPda(mint), poolToken, lpVaultAuthPda(mint));
        await send([ix], [wallet]);
      }

      /** configure_big_red with the arguments tests/big-red.ts passes. target
       *  0 keeps AUTO disarmed, so every fire is MANUAL and the test's. */
      const configureBigRed = (buybackBps: number) =>
        launchpad.methods
          .configureBigRed(true, buybackBps, new BN(0))
          .accountsPartial({
            market: marketPda(brMint),
            bigRedVault: bigRedVaultPda(brMint),
            bigRedState: bigRedStatePda(brMint),
            creator: brCreator.publicKey,
            systemProgram: SystemProgram.programId,
          })
          .signers([brCreator])
          .rpc();

      /** execute_big_red's full account set under Token-2022 — tests/big-red.ts's
       *  execAccounts with the hooked mint's token program and ATAs. The
       *  creator cranks: MANUAL admits the creator or the config authority. */
      async function executeBigRedIx(): Promise<TransactionInstruction> {
        const pool = poolPda(brMint);
        const vault = bigRedVaultPda(brMint);
        const lpMint = lpMintPda(brMint);
        const { treasury } = await dexAccount.config.fetch(dexConfigPda);
        return launchpad.methods
          .executeBigRed()
          .accountsPartial({
            config: lpConfigPda,
            market: marketPda(brMint),
            mint: brMint,
            creator: brCreator.publicKey,
            bigRedVault: vault,
            bigRedState: bigRedStatePda(brMint),
            cranker: brCreator.publicKey,
            dexProgram: DEX_ID,
            dexConfig: dexConfigPda,
            pool,
            poolToken: ata(brMint, pool),
            lpMint,
            dexTreasury: treasury,
            creatorToken: ata(brMint, brCreator.publicKey),
            vaultToken: ata(brMint, vault),
            vaultLp: ata(lpMint, vault),
            creatorLp: ata(lpMint, brCreator.publicKey),
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            poolQuote: poolQuotePda(brMint),
            quoteConfig: quoteConfigPda(brMint),
            // Phase I quote accounts — null on a SOL market, and STATED:
            // Anchor's client derives an omitted optional instead of sending None.
            bigRedQuoteVault: null,
            poolQuoteVault: null,
            quoteMint: null,
            dexTreasuryQuote: null,
            creatorQuote: null,
            referrerQuote: null,
            quoteTokenProgram: null,
          })
          .instruction();
      }

      /** Append the hook's accounts for the fire's hooked transfers, once each.
       *    "swaps"   — pool_token → creator_token, source owner the POOL (LEG A;
       *                LEG B's buy into vault_token shares the row).
       *    "deposit" — vault_token → pool_token, source owner the BIG RED VAULT
       *                (LEG B's add_liquidity).
       *  Each leg goes through spl-token's resolver like every other hooked
       *  transfer in this file, so the row address is read off the real source
       *  account, never derived here. The on-chain resolver looks accounts up
       *  by key, so the hook program, the validation account and the
       *  Allocation appear once whichever legs asked for them. */
      async function withFireHooks(ix: TransactionInstruction, legs: ("swaps" | "deposit")[]) {
        const pool = poolPda(brMint);
        const vault = bigRedVaultPda(brMint);
        const named = ix.keys.length;
        if (legs.includes("swaps")) await withHook(ix, brMint, ata(brMint, pool), ata(brMint, brCreator.publicKey), pool);
        if (legs.includes("deposit")) await withHook(ix, brMint, ata(brMint, vault), ata(brMint, pool), vault);
        const seen = new Map<string, AccountMeta>();
        const extras: AccountMeta[] = [];
        for (const k of ix.keys.slice(named)) {
          const prev = seen.get(k.pubkey.toBase58());
          if (prev) {
            prev.isWritable = prev.isWritable || k.isWritable;
            continue;
          }
          seen.set(k.pubkey.toBase58(), k);
          extras.push(k);
        }
        ix.keys = [...ix.keys.slice(0, named), ...extras];
        return ix;
      }

      /** Send a fire; return its logs, the BigRedFired event, and how many
       *  times Token-2022 invoked the paper-hands program inside it — one per
       *  hooked transfer, the direct evidence the hook saw each leg. */
      async function fire(ix: TransactionInstruction) {
        const sig = await send([ix], [brCreator]);
        let logs: string[] | null = null;
        for (let i = 0; i < 5 && !logs; i++) {
          const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
          logs = tx?.meta?.logMessages ?? null;
          if (!logs) await new Promise((r) => setTimeout(r, 200));
        }
        assert.ok(logs, "the fire's logs are readable");
        // Every `Program data:` line, decoded with the launchpad's coder: the
        // DEX's events in the same transaction carry discriminators this coder
        // does not know and decode to null, so the match is by discriminator,
        // not by which program a log scanner believes was executing. The name
        // is matched case-insensitively because `Program` camel-cases the IDL
        // before building its coder (this one says `bigRedFired`) while a bare
        // `BorshCoder(idl)` keeps `BigRedFired` — measured, both ways.
        const fired = logs!
          .filter((l) => l.startsWith("Program data: "))
          .map((l) => launchpad.coder.events.decode(l.slice("Program data: ".length)))
          .find((e) => e?.name.toLowerCase() === "bigredfired");
        assert.ok(
          fired,
          `BigRedFired was emitted — ${logs!.length} log lines, truncated: ${logs!.some((l) => l.includes("Log truncated"))}, tail:\n${logs!.slice(-6).join("\n")}`
        );
        const hookRuns = logs!.filter((l) => l.startsWith(`Program ${PAPERHANDS_ID.toBase58()} invoke`)).length;
        return { logs: logs!, event: fired!.data as any, hookRuns };
      }
      /** Field names follow the coder's IDL: camel-cased here (`potSpent`),
       *  snake_case under a bare coder (`pot_spent`) — read either spelling. */
      const ev = (e: any, snake: string): any => e[snake] ?? e[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];

      before(async () => {
        await Promise.all([fund(brCreator.publicKey, 10), fund(brGraduator.publicKey, 200)]);
        brMint = await createLaunchMarketing(brCreator, GRADUATION_BPS);
        assert.equal(await bal(vaultPda(brMint)), BigInt(GRADUATION_RESERVED), "a marketing launch like the one above");
      });

      it("the creator opts in before the first trade (MANUAL, buyback 10000): the first hooked buy's 0.50% creator leg lands in the Big Red vault to the unit, and the creator's wallet sees none of it", async () => {
        await configureBigRed(BPS);
        const brs0 = await lpAccount.bigRedState.fetch(bigRedStatePda(brMint));
        assert.isTrue(brs0.enabled);
        assert.equal(brs0.buybackBps, BPS);
        assert.equal(brs0.targetSol.toNumber(), 0, "AUTO disarmed: the test owns every fire");
        assert.isFalse(brs0.autoFired);

        // configure made the vault rent-exempt and nothing more; every
        // lamport above that floor from here on is a creator leg.
        const rentMin = BigInt(await connection.getMinimumBalanceForRentExemption(0));
        assert.equal(await vaultLamports(), rentMin);

        await waitPastSnipeWindow(brMint);
        const creatorBefore = await connection.getBalance(brCreator.publicKey, "confirmed");
        await curveBuy(brGraduator, brMint, BUY_LAMPORTS);
        const slice = creatorSliceOf(BigInt(BUY_LAMPORTS));
        creatorSlices.push(slice);
        assert.equal(slice, 250_000n, "0.05 SOL × 1.30% = 650,000, of which 50/130 is the creator's — exact, no rounding to hide in");
        assert.equal((await vaultLamports()) - rentMin, slice, "redirected into the vault, to the unit (the accrual tests/big-red.ts pins, on a hooked buy)");
        assert.equal(await connection.getBalance(brCreator.publicKey, "confirmed"), creatorBefore, "a redirect, not an extra fee: the creator's wallet is unchanged");
      });

      it("hooked buys carry the curve to graduation with Big Red on; the pot is the creator legs and nothing else", async () => {
        const cfg = await lpAccount.config.fetch(lpConfigPda);
        const threshold = big(cfg.graduationSolThreshold);
        for (let i = 0; i < 12; i++) {
          const m = await lpAccount.market.fetch(marketPda(brMint));
          if (big(m.realSolReserves) >= threshold) break;
          await curveBuy(brGraduator, brMint, 10 * LAMPORTS_PER_SOL);
          creatorSlices.push(creatorSliceOf(BigInt(10 * LAMPORTS_PER_SOL)));
        }
        const m = await lpAccount.market.fetch(marketPda(brMint));
        assert.isTrue(big(m.realSolReserves) >= threshold, "graduatable");
        // The graduating buy is clamped to the curve's remainder and charged
        // on the clamped amount, so its leg may be smaller than its sol_in
        // says; every earlier buy's leg is exact.
        const rentMin = BigInt(await connection.getMinimumBalanceForRentExemption(0));
        const raw = (await vaultLamports()) - rentMin;
        const allButLast = creatorSlices.slice(0, -1).reduce((a, b) => a + b, 0n);
        const all = allButLast + creatorSlices[creatorSlices.length - 1];
        assert.isTrue(raw >= allButLast && raw <= all, `pot ${raw} within [${allButLast}, ${all}]`);
        assert.isTrue(raw >= BigInt(MIN_BIGRED_MANUAL_REFIRE_LAMPORTS), "well past the MANUAL floor before any clamp");
      });

      it("graduate → init_pool → migrate with the hook's accounts leaves Big Red armed on a live STANDARD pool", async () => {
        await graduateAndMigrateHooked(brMint);
        const p = await dexAccount.pool.fetch(poolPda(brMint));
        assert.isTrue(p.graduated, "the pool is live");
        assert.isFalse(p.largeCap, "STANDARD tier: the fee the depth cap is sized against");
        assert.equal(p.creator.toBase58(), brCreator.publicKey.toBase58(), "the DEX pays its creator leg to the launch creator");
        assert.isTrue((await lpAccount.market.fetch(marketPda(brMint))).migrated);
        const brs = await lpAccount.bigRedState.fetch(bigRedStatePda(brMint));
        assert.isTrue(brs.enabled && !brs.autoFired, "migration touched nothing of Big Red's");
        const { raw, depthCap, pot } = await potOf();
        assert.isTrue(depthCap > 0n);
        const floor = depthCap < BigInt(MIN_BIGRED_MANUAL_REFIRE_LAMPORTS) ? depthCap : BigInt(MIN_BIGRED_MANUAL_REFIRE_LAMPORTS);
        assert.isTrue(pot >= floor, `a MANUAL fire is admissible: pot ${pot} (raw ${raw}, cap ${depthCap}) ≥ floor ${floor}`);
        assert.isTrue(pot >= BigInt(MIN_BUY_LAMPORTS), "and LEG A will run");
      });

      it("execute_big_red WITHOUT the hook's accounts is refused by the DEX while building LEG A's transfer (0x7dc8348c), and moves nothing", async () => {
        // The same IncorrectAccount the hook-less curve buy pins above, now
        // raised one CPI deeper: the launchpad forwarded nothing, so the DEX's
        // transfer_pool_token found no hook program among its remaining
        // accounts. The whole fire reverts — pot, latch and ATAs untouched.
        const { pot } = await potOf();
        let text = "";
        try {
          await send([await executeBigRedIx()], [brCreator]);
        } catch (e: any) {
          text = await errText(e);
        }
        assert.include(text, "0x7dc8348c", `TransferHookError::IncorrectAccount — got: ${text.slice(0, 900)}`);
        assert.include(text, `Program ${DEX_ID.toBase58()} failed`, "raised by the DEX, inside the swap CPI");
        assert.equal((await potOf()).pot, pot, "the pot is intact");
        assert.equal(await bal(ata(brMint, brCreator.publicKey)), 0n, "nothing reached the creator (the ATA's init rolled back with the rest)");
        assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(brMint))).autoFired);
      });

      it("MANUAL fire at buyback 10000 WITH the hook's accounts: the pot buys tokens straight to the creator, to the unit the DEX quotes; the hook ran once on a rowless source and taxed nothing", async () => {
        const pool = poolPda(brMint);
        const vault = bigRedVaultPda(brMint);
        const p0 = await dexAccount.pool.fetch(pool);
        const { raw, depthCap, pot } = await potOf();
        assert.isTrue(raw > depthCap, "the curve accrued more than one fire may deploy: the fire is cap-sized and a residue carries forward");
        const expectedOut = dexBuyOut(pot, big(p0.solReserves), big(p0.tokenReserves));
        assert.isTrue(expectedOut > 0n);
        const vaultBefore = await vaultLamports();
        const poolTokBefore = await bal(ata(brMint, pool));

        const { event, hookRuns } = await fire(await withFireHooks(await executeBigRedIx(), ["swaps"]));

        // LEG A, exactly: what left the pool is what the creator holds. A
        // hook can only refuse, never skim — and this one had no row to judge.
        assert.equal(await bal(ata(brMint, brCreator.publicKey)), expectedOut, "the creator holds LEG A's whole quote");
        assert.equal(poolTokBefore - (await bal(ata(brMint, pool))), expectedOut, "exactly what left the pool's token account");
        assert.equal(big(p0.tokenReserves) - big((await dexAccount.pool.fetch(pool)).tokenReserves), expectedOut, "and what the pool's books say left");
        assert.equal(vaultBefore - (await vaultLamports()), pot, "the fire spent exactly the depth-capped pot");
        assert.equal((await potOf()).raw, raw - pot, "the residue carried forward");
        // The event agrees with the balances.
        assert.isTrue(ev(event, "manual"), "MANUAL");
        assert.equal(big(ev(event, "pot_spent")), pot);
        assert.equal(big(ev(event, "buyback_sol")), pot);
        assert.equal(big(ev(event, "liquidity_sol")), 0n);
        assert.equal(big(ev(event, "lp_to_creator")), 0n);
        assert.equal(await bal(ata(lpMintPda(brMint), brCreator.publicKey)), 0n, "no LP at 100% buyback");
        assert.equal(await bal(ata(brMint, vault)), 0n, "LEG B's working account was created by the cranker and holds nothing");
        // The hook saw the transfer: Token-2022 invoked sigma-paperhands once,
        // for the one hooked transfer the fire made (pool → creator). It found
        // no row at ["ph", mint, pool] and returned — the creator, the
        // destination, is never consulted — so no row was written for anyone
        // and nothing was taxed.
        assert.equal(hookRuns, 1, "sigma-paperhands ran exactly once: LEG A's pool → creator transfer");
        await noRows("the fire passed through the hook's no-row exit");
        assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(brMint))).autoFired, "MANUAL leaves the AUTO latch alone");
      });

      it("MANUAL re-fire at buyback 7000 after a top-up: forwarding only the swaps' accounts fails LEG B's deposit on the vault's row (0xa261c2c0); forwarding both rows passes all three hooked transfers and the LP lands with the creator", async () => {
        const pool = poolPda(brMint);
        const vault = bigRedVaultPda(brMint);
        const lpMint = lpMintPda(brMint);
        // The first fire left the residue, under the MANUAL floor; nothing
        // accrues from the curve after graduation, so the refill is
        // top_up_big_red — what tests/big-red.ts does before its re-fire.
        assert.isTrue((await potOf()).pot < BigInt(MIN_BIGRED_MANUAL_REFIRE_LAMPORTS), "the residue alone cannot re-fire");
        await launchpad.methods
          .topUpBigRed(new BN(BIG_RED_TOP_UP_LAMPORTS))
          .accountsPartial({
            market: marketPda(brMint),
            bigRedVault: vault,
            payer: brCreator.publicKey,
            systemProgram: SystemProgram.programId,
            quoteConfig: quoteConfigPda(brMint),
            bigRedQuoteVault: null,
            payerQuote: null,
            quoteMint: null,
            quoteTokenProgram: null,
          })
          .signers([brCreator])
          .rpc();
        // The split is the creator's to change at any time; target stays 0.
        await configureBigRed(BIG_RED_SPLIT_BPS);
        assert.equal((await lpAccount.bigRedState.fetch(bigRedStatePda(brMint))).buybackBps, BIG_RED_SPLIT_BPS);

        const { pot, depthCap } = await potOf();
        assert.equal(pot, depthCap, "the top-up put the pot over the cap again: cap-sized fire");
        const buybackSol = (pot * BigInt(BIG_RED_SPLIT_BPS)) / BigInt(BPS);
        const liquiditySol = pot - buybackSol;
        const lpBuySol = liquiditySol / 2n;
        assert.isTrue(lpBuySol >= BigInt(MIN_BUY_LAMPORTS) && liquiditySol - lpBuySol > 0n, "LEG B runs both halves: the buy and the deposit");
        const vaultBefore = await vaultLamports();
        const creatorTok = ata(brMint, brCreator.publicKey);
        const creatorTokBefore = await bal(creatorTok);

        // NEGATIVE — the natural port of an AMM buy appends LEG A's accounts
        // and stops, which forwards the POOL's row only. Both swaps pass on
        // it; add_liquidity's transfer is sourced from vault_token, whose
        // owner is the Big Red vault, and the resolver finds no account at
        // that row's address. A different error from the hook-less fire —
        // the resolver's IncorrectAccount, not the interface's — because the
        // hook program and validation account WERE there. The client that
        // builds a split fire must append the vault's row too.
        const partial = await withFireHooks(await executeBigRedIx(), ["swaps"]);
        let text = "";
        try {
          await send([partial], [brCreator]);
        } catch (e: any) {
          text = await errText(e);
        }
        assert.include(text, "0xa261c2c0", `AccountResolutionError::IncorrectAccount — got: ${text.slice(0, 900)}`);
        assert.include(text, `Program ${DEX_ID.toBase58()} failed`, "raised by the DEX, inside the add_liquidity CPI");
        assert.equal(await vaultLamports(), vaultBefore, "the two swaps that passed were rolled back with the deposit: the pot is intact");
        assert.equal(await bal(creatorTok), creatorTokBefore, "and the creator received nothing");

        // POSITIVE — both rows forwarded.
        const p0 = await dexAccount.pool.fetch(pool);
        const expectedA = dexBuyOut(buybackSol, big(p0.solReserves), big(p0.tokenReserves));
        const { event, hookRuns } = await fire(await withFireHooks(await executeBigRedIx(), ["swaps", "deposit"]));

        assert.equal((await bal(creatorTok)) - creatorTokBefore, expectedA, "LEG A paid the creator its quote exactly, again (LEG B's buy went to the vault's working account)");
        const lp = await bal(ata(lpMint, brCreator.publicKey));
        assert.isTrue(lp > 0n, "LEG B's LP reached the creator");
        assert.equal(big(ev(event, "lp_to_creator")), lp, "the event's LP figure is what the creator holds");
        assert.equal(await bal(ata(lpMint, vault)), 0n, "the vault's LP was swept whole");
        assert.isTrue(ev(event, "manual"));
        assert.equal(big(ev(event, "buyback_sol")), buybackSol);
        assert.equal(big(ev(event, "liquidity_sol")), liquiditySol);
        const spent = vaultBefore - (await vaultLamports());
        assert.equal(big(ev(event, "pot_spent")), spent, "the event's spend is the vault's debit");
        assert.isTrue(spent >= buybackSol + lpBuySol && spent <= pot, `both buys deployed and the deposit's SOL side was sized to the tokens bought: spent ${spent} in [${buybackSol + lpBuySol}, ${pot}]`);
        // One hook run per hooked transfer: LEG A's swap, LEG B's swap, LEG
        // B's deposit. The LP sweep (vault_lp → creator_lp) is a plain
        // Token-2022 mint with no hook and does not count.
        assert.equal(hookRuns, 3, "sigma-paperhands ran exactly three times — once for each transfer of the hooked mint");
        await noRows("the pool's row for the swaps and the vault's row for the deposit are both empty, both passed");
        assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(brMint))).autoFired, "two MANUAL fires, latch untouched");
      });
    });
  });
});
