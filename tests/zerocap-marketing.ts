/**
 * Sigma Zero Capital + the marketing bolt-on at the slider's END — localnet
 * integration tests (docs/zero-capital-launch-2026-11-06.md §8 / §8.1 / §9,
 * docs/fee-split-pivot-2026-10-11.md §6.2). ONE `create_launch_zerocap` with
 * marketing_bps 2_000 (20%, the maximum) and the smallest window the program
 * allows (24 h), on tests/zerocap.ts's 10/20/20 split with a real team wallet.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 *   LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/zerocap-marketing.ts
 *
 * ── THE QUESTION THIS FILE ANSWERS (founder, 2026-11-06) ────────────────────
 * "Zero Capital plus the maximum twenty percent marketing allocation in one
 * create": does the packet still fit, does the accounting still add up, and
 * does the sustained-FDV unlock still arm and claim against the COMBINED
 * supply? Nothing here patches anything — a failing spec is the finding.
 *
 *   · THE PACKET. With marketing ON the two optional slots are DISTINCT PDAs
 *     (["allocation", mint] and ["marketing_vault", mint]) instead of the
 *     program id Anchor sends for None — two more account keys than
 *     tests/zerocap.ts's 22, 64 more bytes than its 1,160. Measured, printed
 *     as ZEROCAP_MKT_CREATE_TX_BYTES / _KEYS / _CU, asserted ≤ 1232 bytes
 *     and ≤ 300_000 CU (the budget the app sets on this create).
 *   · THE MINT MATH, to the base unit: supply 1e15 (curve) + 2e14 (bucket)
 *     + 30_927_835_051_546 (grant) = 1_230_927_835_051_546; the grant is ONE
 *     constant and does not move with the slider (lib.rs
 *     `the_grant_is_three_percent_of_curve_plus_grant_at_every_slider_position`).
 *     ⚠️ The founder's brief says "30,927,835 base units" and "exactly 3e13";
 *     both are loose restatements of the chain constant GRANT_BASE_UNITS =
 *     30_927_835_051_546 base units (30,927,835.051546 tokens; TOTAL_SUPPLY ×
 *     300 / 9_700 floored). This file asserts the chain constant exactly —
 *     3e13 would be off by 927_835_051_546 base units.
 *   · THE HONEST SHARE. The dashboard card (src/components/dashboard/
 *     ZeroCapGrantCard.tsx `formatShare`) divides the grant by mint.supply:
 *     "2.51" at 2_000 bps, not "3.00". `formatShare` is module-private in a
 *     "use client" .tsx that tsconfig.test.json cannot compile, so its
 *     arithmetic is RE-IMPLEMENTED below, verbatim — and GATED: spec (f)
 *     reads the card's source and fails if its line or call site moved.
 *   · THE AIRDROP LANDS BEFORE THE MARKET IS LIVE. The create carries a
 *     delay (trading_starts_at = created_at + 30 s); the snapshot and both
 *     claims land while a buy is still TradingNotOpen; each claim's own block
 *     time proves the order, and a buy is refused. The tree is a REAL
 *     100-leaf tree (three claimants, 97 fillers); m3's share is bound by
 *     the per-wallet cap — the cap branch is exercised, not only stated. Then
 *     the file waits for the open (plus the snipe window) before any trade.
 *   · THE HOLD, AGAINST THE COMBINED SUPPLY. The unlock this file stamps is
 *     the FDV after three 1 SOL buys mirrored off the curve WITH the
 *     1_230_927_835_051_546 supply; the SOL that lifts the chain's FDV across
 *     it is SOLVED in BigInt from the live reserves, never a pasted figure,
 *     and sent in two buys: one minimum-buy short (arm → Locked ON CHAIN),
 *     then the top-up — at which reserves a no-bucket FDV is still below
 *     the unlock, so only an arm that read mint.supply can succeed. It does.
 *     claim → NotArmed · a stranger arms · WindowNotElapsed · one wait on
 *     the validator's clock · claim moves exactly the grant · AlreadyClaimed.
 *
 * ── WHAT THE VALIDATOR CANNOT DO ────────────────────────────────────────────
 * It cannot move its clock, and the marketing window's floor is 24 h: the
 * end-of-window paths (settle's burn, MarketingSnapshotClosed,
 * MarketingClaimsClosed) are PENDING here, pinned by marketing/math.rs
 * `claim_timeline_opens_and_closes_on_the_second` — exactly as
 * tests/marketing-bolt-on.ts pins them. "Distributes correctly" is proven for
 * the pre-launch publish + claims + vault debit, not for the burn.
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import {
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
  sendAndConfirmRawTransaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  createInitializeMint2Instruction,
  createInitializeTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
} from "@solana/spl-token";
import { assert } from "chai";
import { createHash } from "node:crypto";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultPda, pushFeeVaults } from "./lib/fee-vaults";
import * as fs from "fs";
import * as path from "path";

// One commitment for every read, write and preflight — see
// tests/marketing-bolt-on.ts for the measured reason.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;

// Every id is read out of the IDL the build wrote — never pasted.
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const goldIdl = loadIdl("sigma_gold");
const launchpadIdl = loadIdl("sigma_launchpad");
const zerocapIdl = loadIdl("sigma_zerocap");
const gold = new anchor.Program(goldIdl as anchor.Idl, provider);
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const zerocap = new anchor.Program(zerocapIdl as anchor.Idl, provider);
const GOLD_ID = new PublicKey(goldIdl.address);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const ZEROCAP_ID = new PublicKey(zerocapIdl.address);

type Fetchable = Record<string, { fetch(addr: PublicKey): Promise<any> }>;
const goldAccount = gold.account as unknown as Fetchable;
const lpAccount = launchpad.account as unknown as Fetchable;
const zcAccount = zerocap.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const INIT_VIRTUAL_SOL = 30_000_000_000; // mirrors sigma-launchpad::INIT_VIRTUAL_SOL
const INIT_VIRTUAL_TOKEN = 1_073_000_000_000_000; // mirrors sigma-launchpad::INIT_VIRTUAL_TOKEN
const CURVE_TOKENS = 793_100_000_000_000; // mirrors sigma-launchpad::CURVE_TOKENS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const BPS_DENOMINATOR = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const MARKETING_MAX_BPS = 2_000; // mirrors sigma-launchpad::MARKETING_MAX_BPS
const MARKETING_MIN_WINDOW_SECONDS = 86_400; // mirrors sigma-launchpad::MARKETING_MIN_WINDOW_SECONDS
const MARKETING_WALLETS_PER_PERCENT = 5; // mirrors sigma-launchpad::MARKETING_WALLETS_PER_PERCENT
const MARKETING_WALLET_CAP_BPS = 500; // mirrors sigma-launchpad::MARKETING_WALLET_CAP_BPS
const MARKETING_MODE_FARMED = 0; // mirrors sigma-launchpad::MARKETING_MODE_FARMED
const MIN_BUY_LAMPORTS = 1_000_000; // mirrors sigma-launchpad::MIN_BUY_LAMPORTS — the smallest buy the curve accepts (TradeTooSmall below it)
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
const GRANT_BPS = 300; // mirrors sigma-zerocap::GRANT_BPS — of the FINAL supply with no bucket
const ZEROCAP_BPS = 10_000; // mirrors sigma-zerocap::BPS
const MIN_UNLOCK_WINDOW_SECONDS = 2; // mirrors LOCALNET_MIN_UNLOCK_WINDOW_SECONDS (zerocap built --features localnet)
const MAX_CHALLENGE_BAND_BPS = 5_000; // mirrors MAX_CHALLENGE_BAND_BPS

/* ── fixture numbers ── */
/** sigma_zerocap::math::grant_amount(TOTAL_SUPPLY): total × 300 / 9_700, FLOORED. */
const GRANT = (BigInt(TOTAL_SUPPLY) * BigInt(GRANT_BPS)) / BigInt(ZEROCAP_BPS - GRANT_BPS);
const GRANT_BASE_UNITS = 30_927_835_051_546n; // local — THE chain constant (programs doc §8.1, src/lib/zerocap/constants.ts); the founder's "30,927,835 base units" / "3e13" are loose restatements of it
const MARKETING_BPS = 2_000; // local — the slider's END: the maximum the program accepts
const MARKETING_WINDOW_SECONDS = 86_400; // local — the smallest window the program allows (24 h); its end is unreachable on localnet either way
const RESERVED = 200_000_000_000_000n; // local — TOTAL_SUPPLY × 2_000 / 10_000: 200,000,000 tokens minted ON TOP of the curve into the marketing vault
const FINAL_SUPPLY = 1_230_927_835_051_546n; // local — 1e15 + RESERVED + GRANT: the supply lib.rs pins as final_supply(MARKETING_MAX_BPS)
const LAUNCH_FDV_LAMPORTS = 34_415_503_309n; // local — floor(FINAL_SUPPLY × 30e9 / 1.073e15), recomputed in BigInt by spec (g) before it is trusted
const NO_BUCKET_SUPPLY = 1_030_927_835_051_546n; // local — 1e15 + GRANT: the supply tests/zerocap.ts runs on; what `arm` would read if it ignored the bucket — the on-chain discriminator in (h)
const THRESHOLD_WALLETS = 100; // local — five wallets per percent at 20%
const WALLET_CAP = 10_000_000_000_000n; // local — 5% of RESERVED: the farmed per-wallet ceiling, 1e13
const UNLOCK_WINDOW_SECONDS = 3; // local — one above the program's floor: the file's one wait is this long (tests/zerocap.ts's rule)
const CHALLENGE_BAND_BPS = 1_000; // local — the production recommendation (doc §8 F2c)
const MAX_LEGACY_TX_BYTES = 1232; // local — web3.js PACKET_DATA_SIZE, the legacy transaction cap (spec §5.3)
const EXPECTED_CREATE_KEYS = 24; // local — tests/zerocap.ts's 22 slots + the two marketing PDAs that were the program id (None) there
const BUY_LAMPORTS = 1_000_000_000; // local — 1 SOL per mirrored buy: the unlock is the FDV after UNLOCK_BUYS of these
const UNLOCK_BUYS = 3; // local — the unlock is the FDV after this many 1 SOL buys, mirrored off the curve WITH the combined supply
const LAUNCH_DELAY_SECONDS = 30; // local — trading opens this long after the create: room for the snapshot and both claims to land BEFORE the market is live
const CU_LIMIT = 1_000_000; // local — launchpad → Token-2022 → gold hook is past the 200k default; the marketing-on create (Gold CPI + zerocap CPI + THREE mints) runs here too
const ZEROCAP_LAUNCH_COMPUTE_UNITS = 300_000; // local — src/lib/solana/useSigma.ts:785 ZEROCAP_LAUNCH_COMPUTE_UNITS: the budget the APP sets on the create; the measured CU is asserted under it (the file's own CU_LIMIT above is only so the measurement cannot be the limit)
const ZEROCAP_GRANT_LEN = 132; // local — 8 + 32 + 32 + 8 + 8 + 8 + 8 + 1 + 1, then i64 + u16 + i64 + u64 appended after the bumps
const MARKETING_ALLOCATION_LEN = 178; // local — the row tests/marketing-bolt-on.ts measures; the layout does not move with the slider
const GRANT_OFFSET_WINDOW = 106; // local
const GRANT_OFFSET_BAND = 114; // local
const GRANT_OFFSET_ARMED_AT = 116; // local
const GRANT_OFFSET_ARMED_FDV = 124; // local
// The leaderboard: a REAL 100-leaf farmed tree — three members who claim
// (two below the per-wallet cap, one the cap binds) and 97 fillers who never
// do; participant_count on the snapshot is the tree's true leaf count.
const POINTS_TOTAL = 1_000n; // local — the tree's total, the server-asserted denominator
const M1_POINTS = 40n; // local — 4% of the points → 4% of the bucket (below the 5% cap)
const M2_POINTS = 10n; // local — 1% of the points → 1% of the bucket
const M3_POINTS = 100n; // local — 10% of the points → 2e13 by share, which the 5% farmed cap binds to 1e13
const FILLER_LEAVES = 97; // local — THRESHOLD_WALLETS − 3: leaves that exist in the tree and never claim
const FILLER_POINTS_EACH = 8n; // local — 96 fillers × 8 + one filler × 82 = 850 = POINTS_TOTAL − 150
const FILLER_POINTS_LAST = 82n; // local — the remainder on the last filler so the leaves sum to POINTS_TOTAL exactly
const M1_PAID = 8_000_000_000_000n; // local — RESERVED × 40 / 1_000: 8,000,000 tokens
const M2_PAID = 2_000_000_000_000n; // local — RESERVED × 10 / 1_000: 2,000,000 tokens
const M3_SHARE = 20_000_000_000_000n; // local — RESERVED × 100 / 1_000: 20,000,000 tokens by pro-rata — above the cap
const M3_PAID = 10_000_000_000_000n; // local — min(M3_SHARE, WALLET_CAP): the cap branch of marketing/math.rs `entitlement`
const CLAIMED_TOTAL = 20_000_000_000_000n; // local — M1_PAID + M2_PAID + M3_PAID
const VAULT_AFTER_CLAIMS = 180_000_000_000_000n; // local — RESERVED − CLAIMED_TOTAL: what the window's end would burn
/** What the dashboard card renders beside "of supply" for this launch — and what it must NOT render. */
const SHARE_RENDERED = "2.51"; // local — formatShare(GRANT, FINAL_SUPPLY): the honest diluted figure
const SHARE_UNDILUTED = "3.00"; // local — formatShare(GRANT, 1e15 + GRANT): what the card shows with the bucket OFF
const SHARE_E9_GRANT = 2_512_562_814n; // local — grant / final × 1e11 (lib.rs zerocap_grant_share_tests pins (2_000, 2_512_562_814))
const SHARE_E9_CURVE = 81_239_530_988n; // local — curve / final × 1e11
const SHARE_E9_BUCKET = 16_247_906_197n; // local — bucket / final × 1e11
const SHARE_E9_OF_CURVE_PLUS_GRANT = 2_999_999_999n; // local — grant / (curve + grant) × 1e11: 3% to nine decimals, at every slider position
/** The card's source, read at test time so the copy of `formatShare` below is GATED against it, not only commented. */
const CARD_PATH = "src/components/dashboard/ZeroCapGrantCard.tsx";
const CARD_FORMAT_SHARE_LINE = "const hundredths = (amount * 10_000n + supply / 2n) / supply;";
const CARD_CALL_SITE = "formatShare(read!.grant.amount, read!.mintSupply)";

/* ── PDA helpers (must mirror the programs' seeds and src/lib/solana/programs.ts) ── */
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId)[0];
// sigma-gold
const goldConfigPda = (mint: PublicKey) => pda([seed("gold"), mint.toBuffer()], GOLD_ID);
const goldVaultPda = (mint: PublicKey) => pda([seed("gold_vault"), mint.toBuffer()], GOLD_ID);
const holderPda = (mint: PublicKey, owner: PublicKey) => pda([seed("holder"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);
const phRowPda = (mint: PublicKey, owner: PublicKey) => pda([seed("ph"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);
const goldExtraMetasPda = (mint: PublicKey) => pda([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID);
// sigma-launchpad — same seeds as tests/zerocap.ts and tests/marketing-bolt-on.ts
const lpConfigPda = pda([seed("config")], LAUNCHPAD_ID);
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()], LAUNCHPAD_ID);
const lpVaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()], LAUNCHPAD_ID);
const lpVaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")], LAUNCHPAD_ID);
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()], LAUNCHPAD_ID);
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()], LAUNCHPAD_ID);
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()], LAUNCHPAD_ID);
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()], LAUNCHPAD_ID);
const contributionPda = (market: PublicKey, user: PublicKey) => pda([seed("contribution"), market.toBuffer(), user.toBuffer()], LAUNCHPAD_ID);
const splitPda = (mint: PublicKey) => pda([seed("split"), mint.toBuffer()], LAUNCHPAD_ID);
/** The bolt-on's own rows — launchpad-owned, launchpad seeds (tests/marketing-bolt-on.ts). */
const allocationPda = (mint: PublicKey) => pda([seed("allocation"), mint.toBuffer()], LAUNCHPAD_ID);
const marketingVaultPda = (mint: PublicKey) => pda([seed("marketing_vault"), mint.toBuffer()], LAUNCHPAD_ID);
const claimPda = (mint: PublicKey, claimant: PublicKey) => pda([seed("mclaim"), allocationPda(mint).toBuffer(), claimant.toBuffer()], LAUNCHPAD_ID);
const marketingAuthorityPda = pda([seed("marketing_authority")], LAUNCHPAD_ID);
const gatePda = (mint: PublicKey) => pda([seed("mgate"), allocationPda(mint).toBuffer()], LAUNCHPAD_ID);
const memberPda = (mint: PublicKey, owner: PublicKey) => pda([seed("mmember"), allocationPda(mint).toBuffer(), owner.toBuffer()], LAUNCHPAD_ID);
/** The BPF upgradeable loader's ProgramData PDA — what `initialize_config` reads the upgrade authority from. */
const BPF_LOADER_UPGRADEABLE_ID = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const programDataPda = (programId: PublicKey) => pda([programId.toBuffer()], BPF_LOADER_UPGRADEABLE_ID);
// sigma-zerocap (spec §8.1: CONFIG_SEED · GRANT_SEED · VAULT_SEED)
const zerocapConfigPda = pda([seed("zerocap_config")], ZEROCAP_ID);
const grantPda = (mint: PublicKey) => pda([seed("zerocap"), mint.toBuffer()], ZEROCAP_ID);
const zerocapVaultPda = (mint: PublicKey) => pda([seed("zerocap_vault"), mint.toBuffer()], ZEROCAP_ID);

/* ── merkle, exactly the program's convention (tests/marketing-bolt-on.ts): SHA-256, 0x00 leaf / 0x01 node tags, sorted pairs, odd promotion ── */
const sha256 = (...parts: Uint8Array[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};
const leaf = (owner: PublicKey, points: bigint) => {
  const pts = Buffer.alloc(8);
  pts.writeBigUInt64LE(points);
  return sha256(Buffer.from([0x00]), owner.toBuffer(), pts);
};
const node = (a: Buffer, b: Buffer) =>
  Buffer.compare(a, b) <= 0 ? sha256(Buffer.from([0x01]), a, b) : sha256(Buffer.from([0x01]), b, a);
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
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // launchpad Config.authority — the ONE key every suite shares; it points the marketing authority
const snapshotter = Keypair.generate(); // the marketing authority: the server key that publishes the leaderboard snapshot
const creator = Keypair.generate(); // launches the coin, puts no SOL in, claims the grant; MarketingAllocation.founder, never a marketing claimant
const team = Keypair.generate(); // the split's team wallet — a REAL system account
const m1 = Keypair.generate(); // leaderboard member: 40 of 1,000 points
const m2 = Keypair.generate(); // leaderboard member: 10 of 1,000 points
const m3 = Keypair.generate(); // leaderboard member: 100 of 1,000 points — the one the per-wallet cap binds
const fillers = Array.from({ length: FILLER_LEAVES }, () => Keypair.generate()); // the other 97 leaves; never funded, never claim
const h1 = Keypair.generate(); // tries to buy before the market is live; never claims
const h2 = Keypair.generate(); // lifts the FDV across the unlock and arms as a stranger; never claims (a claimant's sell would meet the paper-hands rule)
const stranger = Keypair.generate(); // tries to claim the grant; must be refused

/* ── utilities ── */
async function fund(pk: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
/** The clock the programs read (`Clock::get`), not the host's. */
async function chainNow(): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  assert.ok(info, "clock sysvar missing");
  return Number(info!.data.readBigInt64LE(32));
}
/** Sleep until the VALIDATOR'S clock reaches `t` (tests/zerocap.ts's shape). */
async function waitUntilChain(t: number) {
  for (let i = 0; i < 400; i++) {
    const bt = await connection.getBlockTime(await connection.getSlot("confirmed"));
    if (bt !== null && bt >= t) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the validator's clock never reached ${t}`);
}
const hourOf = (unix: number) => Math.floor((((unix % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
/** An hour the clock cannot reach during this suite. */
const farHour = (now: number) => (hourOf(now) + 12) % 24;
const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);
async function bal(addr: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const big = (v: BN | number | bigint) => BigInt(v.toString());
const supplyOf = async (mint: PublicKey) => (await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID)).supply;

/** The fee the validator charged, the log lines and the BLOCK TIME of a landed
 *  transaction — the chain's own stamp of when it landed (the before-the-open
 *  proof in (e) reads this, not a later Clock). */
async function meta(sig: string): Promise<{ fee: bigint; logs: string[]; blockTime: number }> {
  for (let i = 0; i < 10; i++) {
    const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t?.meta) {
      assert.isNumber(t.blockTime, "the landed transaction carries a block time");
      return { fee: BigInt(t.meta.fee), logs: t.meta.logMessages ?? [], blockTime: t.blockTime! };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail("the transaction's fee is readable");
}
/** One transaction, compute budget raised, signers[0] paying the fee. The
 *  blockhash is fetched at 'confirmed' here, as `createLaunchZerocap` does —
 *  left unset, web3.js polls getLatestBlockhash('finalized') 50 × 200 ms and
 *  a starved validator that finalizes nothing for 10 s times the send out. */
async function send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<{ sig: string; fee: bigint; logs: string[]; blockTime: number }> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.feePayer = signers[0].publicKey;
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  return { sig, ...(await meta(sig)) };
}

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

/* ── events: what the programs REPORTED, decoded with their own coders ── */
function lpEvents(logs: string[]): { name: string; data: any }[] {
  const parser = new anchor.EventParser(launchpad.programId, launchpad.coder);
  return [...parser.parseLogs(logs)].map((e) => ({ name: e.name, data: e.data }));
}
/** Anchor's EventParser has reported names in both spellings across versions. */
const named = (evs: { name: string; data: any }[], snake: string, camel: string) =>
  evs.filter((e) => e.name === snake || e.name === camel);
const oneEvent = (logs: string[], snake: string, camel: string) => {
  const found = named(lpEvents(logs), snake, camel);
  assert.lengthOf(found, 1, `exactly one ${snake}`);
  return found[0].data;
};
/** sigma-zerocap's events, decoded with ITS coder (tests/zerocap.ts `zcEvents`). */
function zcEvents(logs: string[]): { name: string; data: any }[] {
  return logs
    .filter((l) => l.startsWith("Program data: "))
    .map((l) => zerocap.coder.events.decode(l.slice("Program data: ".length)))
    .filter((e): e is NonNullable<typeof e> => !!e)
    .map((e) => ({ name: e.name, data: e.data }));
}
const zcField = (d: any, snake: string): any => d[snake] ?? d[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
function zcEventOf(logs: string[], name: string) {
  const ev = zcEvents(logs).find((e) => e.name.toLowerCase() === name.toLowerCase());
  assert.ok(ev, `${name} was emitted — ${logs.length} log lines, tail:\n${logs.slice(-8).join("\n")}`);
  return ev!.data;
}

/* ── the composite hook's accounts ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const rw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
/** The STANDARD resolver, for a curve trade whose accounts already exist. */
async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 7, "FIVE extras (gold config, gold vault, two holder rows, the source owner's paper-hands row) + the hook program + the validation account");
  return ix;
}
/** The hook's accounts derived locally (tests/marketing-bolt-on.ts `goldHookMetas`) — for the
 *  marketing claim, whose source owner is the MARKET PDA and whose destination ATA may not exist yet. */
function goldHookMetas(mint: PublicKey, source: PublicKey, dests: PublicKey[]): Meta[] {
  return [
    ro(GOLD_ID),
    ro(goldExtraMetasPda(mint)),
    rw(goldConfigPda(mint)),
    rw(goldVaultPda(mint)),
    rw(holderPda(mint, source)),
    ...dests.map((d) => rw(holderPda(mint, d))),
    rw(phRowPda(mint, source)),
  ];
}
/** ["split", mint] read-only and the team's ["fee_vault", team] WRITABLE — what every trade on a team-bearing split market appends (review 2026-11-01). */
const splitAndTeam = (mint: PublicKey): Meta[] => [ro(splitPda(mint)), rw(feeVaultPda(team.publicKey, LAUNCHPAD_ID))];
/** The hook's accounts for the grant CLAIM's vault → creator transfer, by hand (tests/zerocap.ts `claimHookMetas`). */
const claimHookMetas = (mint: PublicKey): Meta[] => [
  ro(GOLD_ID),
  ro(goldExtraMetasPda(mint)),
  rw(goldConfigPda(mint)),
  rw(goldVaultPda(mint)),
  rw(holderPda(mint, grantPda(mint))),
  rw(holderPda(mint, creator.publicKey)),
  rw(phRowPda(mint, grantPda(mint))),
];

/* ── the curve and the FDV, mirrored from curve::buy_tokens_out and sigma_zerocap::math::fdv_lamports — ON THE COMBINED SUPPLY ── */
/** curve::fee_cut — CEILED since the branch's 2026-11-01 review (L-1): no non-zero amount is fee-free. */
const feeOf = (base: bigint) => (base * BigInt(TRADE_FEE_BPS) + BigInt(BPS_DENOMINATOR) - 1n) / BigInt(BPS_DENOMINATOR);
/** curve::ceil_div — the rounding the branch's curve uses on new_vt (buys) and new_vs (sells), so k never shrinks. */
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
/** One buy of `lamportsIn` (fee-inclusive, past the snipe window): the ceiled fee off the top, then new_vt = k/(vs + Δ) CEILED (curve.rs, review L-1). */
function simulateBuy(vs: bigint, vt: bigint, lamportsIn: bigint) {
  const solForCurve = lamportsIn - feeOf(lamportsIn);
  const newVs = vs + solForCurve;
  // CEILING on new_vt (curve.rs buy_tokens_out, review L-1): the fill is floored.
  return { vs: newVs, vt: ceilDiv(vs * vt, newVs) };
}
/** supply × virtual_sol / virtual_token, floored — what `claim`, `arm` and `challenge` compute. */
const fdvOf = (supply: bigint, vs: bigint, vt: bigint) => (supply * vs) / vt;
/** floor(√n) — Newton on bigints. */
function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) break;
    x = y;
  }
  while (x * x > n) x -= 1n;
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  return x;
}
/** THE SOL THAT LIFTS THE FDV TO `target`, solved from the live reserves and
 *  the COMBINED supply — no pasted figure. After a buy of x: vs' = vs + (x −
 *  fee), vt' = k / vs', FDV' = supply × vs'² / k (floors aside), so vs' ≥
 *  √(target × k / supply); x is the gross whose net reaches it, then nudged
 *  until the mirror (with the program's floors) agrees, and trimmed to the
 *  smallest such x. */
function lamportsToReachFdv(vs: bigint, vt: bigint, supply: bigint, target: bigint): bigint {
  const k = vs * vt;
  const vsNeeded = isqrt((target * k) / supply) + 1n;
  const net = vsNeeded > vs ? vsNeeded - vs : 1n;
  let x = (net * BigInt(BPS_DENOMINATOR) + BigInt(BPS_DENOMINATOR - TRADE_FEE_BPS) - 1n) / BigInt(BPS_DENOMINATOR - TRADE_FEE_BPS);
  const after = (lamportsIn: bigint) => {
    const s = simulateBuy(vs, vt, lamportsIn);
    return fdvOf(supply, s.vs, s.vt);
  };
  while (after(x) < target) x += 1n;
  while (x > 1n && after(x - 1n) >= target) x -= 1n;
  return x;
}
/** The unlock this file stamps: the FDV after UNLOCK_BUYS × 1 SOL on a fresh curve, with the COMBINED supply. */
function unlockForThisFile(): bigint {
  let vs = BigInt(INIT_VIRTUAL_SOL);
  let vt = BigInt(INIT_VIRTUAL_TOKEN);
  for (let i = 0; i < UNLOCK_BUYS; i++) ({ vs, vt } = simulateBuy(vs, vt, BigInt(BUY_LAMPORTS)));
  return fdvOf(FINAL_SUPPLY, vs, vt);
}
const UNLOCK_FDV_LAMPORTS = unlockForThisFile();
/** The chain's own FDV for a market, read as `claim` reads it. */
async function chainFdv(mint: PublicKey): Promise<bigint> {
  const m = await lpAccount.market.fetch(marketPda(mint));
  const supply = await supplyOf(mint);
  return fdvOf(supply, big(m.virtualSol), big(m.virtualToken));
}

/** THE DASHBOARD'S SHARE, RE-IMPLEMENTED. src/components/dashboard/ZeroCapGrantCard.tsx:135-137
 *  is module-private (no `export`) in a "use client" .tsx importing `@/lib/...`
 *  aliases that tsconfig.test.json (no `paths`, no `jsx`, `include: tests/**`)
 *  cannot compile — so the arithmetic is copied here VERBATIM:
 *      const hundredths = (amount * 10_000n + supply / 2n) / supply;
 *      (Number(hundredths) / 100).toFixed(2)
 *  Integer arithmetic until the last division, ROUNDED half-up to the
 *  hundredth of a percent (2026-11-06 handoff fix: a floor printed "2.99" for
 *  the 2.999999999% no-bucket grant), so the figure is the chain's ratio and
 *  not a float's. The copy is GATED, not only commented:
 *  `assertCardUnchanged` reads the card's source and fails spec (f) the moment
 *  the card's line or its call site (grant.amount, mint.supply) is edited. */
function formatShare(amount: bigint, supply: bigint): string {
  const hundredths = (amount * 10_000n + supply / 2n) / supply;
  return (Number(hundredths) / 100).toFixed(2);
}
/** The gate on the copy above: the card still computes exactly this line and
 *  still calls it with the grant's amount and the mint's supply. */
function assertCardUnchanged() {
  const src = fs.readFileSync(path.join(process.cwd(), CARD_PATH), "utf8");
  const lines = src.split("\n");
  const at = (needle: string) => lines.findIndex((l) => l.includes(needle)) + 1;
  assert.equal(
    src.split(CARD_FORMAT_SHARE_LINE).length - 1,
    1,
    `${CARD_PATH} no longer contains the one line this file copies as formatShare — the copy has drifted; update it AND the expectations here`
  );
  assert.equal(src.split(CARD_CALL_SITE).length - 1, 1, `${CARD_PATH} no longer calls formatShare(grant.amount, mint.supply) — the dashboard's share is no longer grant / mint.supply`);
  // This file's own SOURCE (not the compiled function — the loader rewrites numeric separators) carries the same line, once in the copy and once in the pin.
  const self = fs.readFileSync(path.join(process.cwd(), "tests", "zerocap-marketing.ts"), "utf8");
  assert.isAtLeast(self.split(CARD_FORMAT_SHARE_LINE).length - 1, 1, "this file's formatShare is the card's line, character for character");
  return { formatShareLine: at(CARD_FORMAT_SHARE_LINE), callSite: at(CARD_CALL_SITE) };
}

/* ── the launch mint: Token-2022 with the gold hook, initialised client-side in the launch transaction ── */
/** EXACTLY the app's three instructions (src/lib/solana/useSigma.ts): createAccount sized for one
 *  extension, the hook with NO authority, `initializeMint2` — the packet is what this file measures. */
async function hookedMintIxs(payer: PublicKey, mint: PublicKey, mintAuthority: PublicKey) {
  const space = getMintLen([ExtensionType.TransferHook]);
  const rent = await connection.getMinimumBalanceForRentExemption(space);
  return [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space, lamports: rent, programId: TOKEN_2022_PROGRAM_ID }),
    createInitializeTransferHookInstruction(mint, PublicKey.default, GOLD_ID, TOKEN_2022_PROGRAM_ID),
    createInitializeMint2Instruction(mint, DECIMALS, mintAuthority, null, TOKEN_2022_PROGRAM_ID),
  ];
}

type Split = { team: number; dev: number; holders: number };
const TEN_TWENTY_TWENTY: Split = { team: 10, dev: 20, holders: 20 };
type CreateArgs = Split & {
  teamWallet: PublicKey;
  hourUtc: number;
  delaySeconds: number;
  marketingBps: number;
  windowSeconds: number;
  mode: number;
};
/** `create_launch_zerocap` WITH the marketing arm: the eleven arguments of
 *  `create_launch_split_v2` (mode, root, delay, hour, team wallet, three
 *  sliders, marketing bps, marketing window, marketing mode) and
 *  `CreateLaunchSplit`'s accounts plus the three zerocap rows, the zerocap
 *  program and the quote lock (spec §8.1). The marketing optionals are the
 *  REAL PDAs here — ["allocation", mint] and ["marketing_vault", mint] —
 *  because marketing is ON (tests/zerocap.ts passes `null` for the same two
 *  slots); stated explicitly so verify-caller-accounts can see both. */
function createLaunchZerocapIx(mint: PublicKey, launcher: PublicKey, a: CreateArgs) {
  return launchpad.methods
    .createLaunchZerocap(
      { fairLaunch: {} },
      Array(32).fill(0),
      a.delaySeconds,
      a.hourUtc,
      a.teamWallet,
      a.team,
      a.dev,
      a.holders,
      a.marketingBps,
      a.windowSeconds,
      a.mode
    )
    .accountsPartial({
      config: lpConfigPda,
      market: marketPda(mint),
      mint,
      vaultToken: lpVaultTokenPda(mint),
      vault: lpVaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      goldConfig: goldConfigPda(mint),
      goldVault: goldVaultPda(mint),
      extraAccountMetaList: goldExtraMetasPda(mint),
      launchSplit: splitPda(mint),
      marketingAllocation: allocationPda(mint),
      marketingVault: marketingVaultPda(mint),
      zerocapConfig: zerocapConfigPda,
      zerocapGrant: grantPda(mint),
      zerocapVault: zerocapVaultPda(mint),
      quoteLock: quoteVaultPda(mint),
      goldProgram: GOLD_ID,
      zerocapProgram: ZEROCAP_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}
/** THE create transaction, built as the app builds it (ComputeBudget · createAccount(mint) ·
 *  initializeTransferHook · initializeMint2 · create_launch_zerocap with both marketing slots
 *  present), MEASURED, then sent as the very bytes that were measured. */
async function createLaunchZerocap(launcher: Keypair, a: CreateArgs) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(launcher.publicKey, mint, marketPda(mint));
  ixs.push(await createLaunchZerocapIx(mint, launcher.publicKey, a));
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.feePayer = launcher.publicKey;
  tx.partialSign(mintKp);
  tx.partialSign(launcher);
  const wire = tx.serialize();
  const keys = tx.compileMessage().accountKeys.length;
  console.log(`ZEROCAP_MKT_CREATE_TX_BYTES=${wire.length}`);
  console.log(`ZEROCAP_MKT_CREATE_TX_KEYS=${keys}`);
  // Over the cap this is the whole finding — the number, not a workaround.
  assert.isAtMost(
    wire.length,
    MAX_LEGACY_TX_BYTES,
    `the Zero Capital + marketing create transaction is ${wire.length} bytes with ${keys} account keys — over the ${MAX_LEGACY_TX_BYTES}-byte legacy cap; a v0 transaction with a lookup table, or blocking the combination at the app layer, is the founder's call, this file does not take it`
  );
  const sig = await sendAndConfirmRawTransaction(connection, wire, { commitment: "confirmed" });
  const { logs } = await meta(sig);
  const consumed = logs.map((l) => l.match(new RegExp(`^Program ${LAUNCHPAD_ID.toBase58()} consumed (\\d+) of`))).find((m) => m);
  assert.ok(consumed, "the launchpad's top-level `consumed N of M` line is in the create's log");
  const cu = Number(consumed![1]);
  console.log(`ZEROCAP_MKT_CREATE_CU=${cu}`);
  // "Fits" in compute too: under the budget the APP sets on this create, not
  // only this file's measuring limit. Over it the app's create fails on
  // mainnet with the bucket on — the whole finding, not a workaround.
  assert.isAtMost(cu, ZEROCAP_LAUNCH_COMPUTE_UNITS, `the Zero Capital + marketing create consumed ${cu} CU — over the ${ZEROCAP_LAUNCH_COMPUTE_UNITS} the app budgets (useSigma.ts ZEROCAP_LAUNCH_COMPUTE_UNITS); raising the app's budget or blocking the combination is the founder's call`);
  assert.isBelow(cu, CU_LIMIT, "and the measurement was not the limit");
  return { mint, bytes: wire.length, keys, logs, cu };
}

async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint));
  const opensAt = Number(m.tradingStartsAt.toString());
  await waitUntilChain(opensAt + SNIPE_FEE_WINDOW_SECONDS + 1);
}
/** The buyer's ATA in its own transaction (paid by the buyer). */
async function ensureAta(owner: Keypair, mint: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
}
/** One curve buy on the fixture: the hook's accounts, then the split and the team wallet. The ATA must already exist. */
async function curveBuy(buyer: Keypair, mint: PublicKey, lamportsIn: bigint) {
  const userToken = ata(mint, buyer.publicKey);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market);
  const { platformTreasury } = await lpAccount.config.fetch(lpConfigPda);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(lamportsIn.toString()), new BN(1), []) // min_tokens_out ≥ 1: MinTokensOutZero (review 2026-11-01)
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
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  await withGoldHook(ix, mint, lpVaultTokenPda(mint), userToken, lpVaultAuthPda(mint));
  ix.keys.push(...splitAndTeam(mint));
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator); // the dev leg's ["fee_vault", creator] (review 2026-11-01)
  return send([ix], [buyer]);
}

/* ── sigma-zerocap builders: account order per spec §8.1 / the IDL ── */
const initializeZerocapConfig = (unlock: bigint, windowSeconds: number, bandBps: number, signer: Keypair = wallet) =>
  zerocap.methods
    .initializeConfig(new BN(unlock.toString()), new BN(windowSeconds), bandBps)
    .accountsPartial({
      authority: signer.publicKey,
      config: zerocapConfigPda,
      systemProgram: SystemProgram.programId,
      programData: programDataPda(ZEROCAP_ID),
    })
    .signers(signer === wallet ? [] : [signer])
    .rpc();
/** `set_unlock` — the three-argument rule (u64 · i64 · u16). */
const setUnlock = (signer: Keypair, unlock: bigint, windowSeconds: number = UNLOCK_WINDOW_SECONDS, bandBps: number = CHALLENGE_BAND_BPS) =>
  zerocap.methods
    .setUnlock(new BN(unlock.toString()), new BN(windowSeconds), bandBps)
    .accountsPartial({ authority: signer.publicKey, config: zerocapConfigPda })
    .signers([signer])
    .rpc();
/** `arm` / `challenge`: caller (a signer, NOT writable), the grant (writable), the mint, the market. Anyone. */
const armIx = (mint: PublicKey, caller: PublicKey) =>
  zerocap.methods
    .arm()
    .accountsPartial({ caller, grant: grantPda(mint), mint, market: marketPda(mint) })
    .instruction() as Promise<TransactionInstruction>;
const challengeIx = (mint: PublicKey, caller: PublicKey) =>
  zerocap.methods
    .challenge()
    .accountsPartial({ caller, grant: grantPda(mint), mint, market: marketPda(mint) })
    .instruction() as Promise<TransactionInstruction>;
const armGrant = async (mint: PublicKey, who: Keypair) => send([await armIx(mint, who.publicKey)], [who]);
const challengeGrant = async (mint: PublicKey, who: Keypair) => send([await challengeIx(mint, who.publicKey)], [who]);
/** The grant row, decoded, with the appended fields read AGAIN from the raw bytes at the offsets the app pins. */
async function grantRow(mint: PublicKey) {
  const g = await zcAccount.zeroCapGrant.fetch(grantPda(mint));
  const raw = (await connection.getAccountInfo(grantPda(mint), "confirmed"))!.data;
  const row = {
    amount: big(g.amount),
    unlock: big(g.unlockFdvLamports),
    grantedAt: big(g.grantedAt),
    claimedAt: big(g.claimedAt),
    window: big(g.unlockWindowSeconds),
    band: Number(g.challengeBandBps),
    armedAt: big(g.armedAt),
    armedFdv: big(g.armedFdvLamports),
  };
  assert.equal(raw.readBigInt64LE(GRANT_OFFSET_WINDOW), row.window, "unlock_window_seconds @106");
  assert.equal(raw.readUInt16LE(GRANT_OFFSET_BAND), row.band, "challenge_band_bps @114");
  assert.equal(raw.readBigInt64LE(GRANT_OFFSET_ARMED_AT), row.armedAt, "armed_at @116");
  assert.equal(raw.readBigUInt64LE(GRANT_OFFSET_ARMED_FDV), row.armedFdv, "armed_fdv_lamports @124");
  return row;
}
/** `claim`, signed by `who` as the grant's creator; the hook's extras as remaining accounts. */
async function claimGrant(mint: PublicKey, who: Keypair) {
  const ix: TransactionInstruction = await zerocap.methods
    .claim()
    .accountsPartial({
      creator: who.publicKey,
      grant: grantPda(mint),
      mint,
      vault: zerocapVaultPda(mint),
      creatorToken: ata(mint, who.publicKey),
      market: marketPda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(claimHookMetas(mint))
    .instruction();
  return send([ix], [who]);
}

/* ── the marketing bolt-on's instructions (tests/marketing-bolt-on.ts, the farmed flow) ── */
const fetchAllocation = (mint: PublicKey) => lpAccount.marketingAllocation.fetch(allocationPda(mint));
const fetchClaim = (mint: PublicKey, claimant: PublicKey) => lpAccount.marketingClaim.fetch(claimPda(mint, claimant));
const fetchRow = (mint: PublicKey, owner: PublicKey) => goldAccount.paperHandsRow.fetch(phRowPda(mint, owner));
/** Gated `has_one = authority` on the launchpad Config; init_if_needed and re-pointable, so a full run's earlier suite does not block this one. */
const setMarketingAuthority = (signer: Keypair, newAuthority: PublicKey) =>
  launchpad.methods
    .setMarketingAuthority(newAuthority)
    .accountsPartial({
      config: lpConfigPda,
      authority: signer.publicKey,
      marketingAuthority: marketingAuthorityPda,
      systemProgram: SystemProgram.programId,
    })
    .signers([signer])
    .rpc();
/** The leaderboard snapshot: root, the server-asserted total and participant count (the threshold latches at ≥ 100 here). */
async function publishSnapshot(signer: Keypair, mint: PublicKey, root: Buffer, totalPoints: bigint, participantCount: number) {
  const ix: TransactionInstruction = await launchpad.methods
    .publishMarketingSnapshot(bytes(root), new BN(totalPoints.toString()), participantCount)
    .accountsPartial({
      marketingAuthority: marketingAuthorityPda,
      authority: signer.publicKey,
      allocation: allocationPda(mint),
    })
    .instruction();
  return send([ix], [signer]);
}
/** THE claim: `claim_marketing_v2` — every account named explicitly, the gate and member rows absent (open, cleared). */
async function claimTx(o: { mint: PublicKey; claimant: Keypair; points: bigint; proof: Buffer[] }) {
  const ix: TransactionInstruction = await launchpad.methods
    .claimMarketingV2(new BN(o.points.toString()), bytesOf(o.proof))
    .accountsPartial({
      allocation: allocationPda(o.mint),
      market: marketPda(o.mint),
      claim: claimPda(o.mint, o.claimant.publicKey),
      mint: o.mint,
      vault: marketingVaultPda(o.mint),
      claimant: o.claimant.publicKey,
      claimantToken: ata(o.mint, o.claimant.publicKey),
      row: phRowPda(o.mint, o.claimant.publicKey),
      goldProgram: GOLD_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      marketingGate: gatePda(o.mint),
      marketingMember: memberPda(o.mint, o.claimant.publicKey),
    })
    .remainingAccounts(goldHookMetas(o.mint, marketPda(o.mint), [o.claimant.publicKey]))
    .instruction();
  return send([ix], [o.claimant]);
}
/** `settle_marketing` burns the remainder — no signer, no hook. */
const settleTx = (mint: PublicKey) =>
  launchpad.methods
    .settleMarketing()
    .accountsPartial({
      allocation: allocationPda(mint),
      market: marketPda(mint),
      mint,
      vault: marketingVaultPda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    })
    .rpc();

/** Claim a program singleton only if nobody has, judged at PROCESSED, and wait for it to confirm. */
async function claimSingleton(addr: PublicKey, init: () => Promise<unknown>, what: string) {
  const seen = async (c: "processed" | "confirmed") => (await connection.getAccountInfo(addr, c)) !== null;
  if (!(await seen("processed"))) {
    try {
      await init();
    } catch (e) {
      if (!(await seen("processed"))) throw e; // a genuine failure, not a lost race
    }
  }
  for (let i = 0; i < 50 && !(await seen("confirmed")); i++) await new Promise((r) => setTimeout(r, 200));
  assert.isTrue(await seen("confirmed"), `${what} (${addr.toBase58()}) never confirmed`);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
describe("sigma-zerocap + marketing at 20% — ONE create: the grant constant does not move, the bucket dilutes it to 2.51%, the packet fits, the airdrop lands before the open, the hold arms and claims against the combined supply", () => {
  let mint: PublicKey;
  let FAR_HOUR: number;
  let createLogs: string[] = [];
  let tradingStartsAt = 0;
  let tree: ReturnType<typeof buildTree>; // [m1:40, m2:10, m3:100, 97 fillers] / 1_000 — 100 leaves
  let createCu = 0;

  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(authority.publicKey, 10),
      fund(snapshotter.publicKey, 5),
      fund(creator.publicKey, 20),
      fund(team.publicKey, 1),
      fund(m1.publicKey, 5),
      fund(m2.publicKey, 5),
      fund(m3.publicKey, 5),
      fund(h1.publicKey, 20),
      fund(h2.publicKey, 20),
      fund(stranger.publicKey, 5),
    ]);
    // The launchpad singleton, gated on the upgrade authority — claimed only
    // when nobody has, with the SHARED authority (tests/lib/launchpad-authority.ts).
    await claimSingleton(
      lpConfigPda,
      () =>
        launchpad.methods
          .initializeConfig(authority.publicKey, Keypair.generate().publicKey, TRADE_FEE_BPS, 0)
          .accountsPartial({ config: lpConfigPda, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
          .rpc(),
      "the launchpad Config"
    );
    const cfg = await lpAccount.config.fetch(lpConfigPda);
    assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps the unlock mirror is stated against");
    assert.equal(
      cfg.authority.toBase58(),
      authority.publicKey.toBase58(),
      "the launchpad Config.authority must be the shared localnet key: set_marketing_authority is gated on it"
    );
    // The leaderboard's publisher: re-pointed to THIS file's snapshotter
    // (init_if_needed; tests/marketing-bolt-on.ts may have set its own in a full run).
    await setMarketingAuthority(authority, snapshotter.publicKey);

    // The fixture's arithmetic, checked before anything is stamped.
    assert.equal(GRANT, GRANT_BASE_UNITS, "the mirror of grant_amount lands on the pinned chain constant");
    assert.equal(MARKETING_BPS, MARKETING_MAX_BPS, "this file runs the slider at its END");
    assert.equal(MARKETING_WINDOW_SECONDS, MARKETING_MIN_WINDOW_SECONDS, "and the smallest window the program allows");
    assert.equal((BigInt(TOTAL_SUPPLY) * BigInt(MARKETING_BPS)) / BigInt(BPS_DENOMINATOR), RESERVED, "reserved_for(2_000)");
    assert.equal(BigInt(TOTAL_SUPPLY) + RESERVED + GRANT, FINAL_SUPPLY, "curve + bucket + grant");
    assert.equal((MARKETING_BPS / 100) * MARKETING_WALLETS_PER_PERCENT, THRESHOLD_WALLETS);
    assert.equal((RESERVED * BigInt(MARKETING_WALLET_CAP_BPS)) / BigInt(BPS_DENOMINATOR), WALLET_CAP);
    assert.equal((RESERVED * M1_POINTS) / POINTS_TOTAL, M1_PAID);
    assert.equal((RESERVED * M2_POINTS) / POINTS_TOTAL, M2_PAID);
    assert.isTrue(M1_PAID < WALLET_CAP && M2_PAID < WALLET_CAP, "m1's and m2's shares are below the cap, so each is paid whole");
    assert.equal((RESERVED * M3_POINTS) / POINTS_TOTAL, M3_SHARE);
    assert.isTrue(M3_SHARE > WALLET_CAP, "m3's pro-rata share is ABOVE the cap — the branch the fixture exercises");
    assert.equal(M3_SHARE < WALLET_CAP ? M3_SHARE : WALLET_CAP, M3_PAID, "min(share, cap) — marketing/math.rs entitlement");
    assert.equal(M3_PAID, WALLET_CAP);
    assert.equal(M1_PAID + M2_PAID + M3_PAID, CLAIMED_TOTAL);
    assert.equal(RESERVED - CLAIMED_TOTAL, VAULT_AFTER_CLAIMS);
    assert.equal(3 + FILLER_LEAVES, THRESHOLD_WALLETS, "the tree has exactly as many leaves as the threshold asks for");
    assert.equal(M1_POINTS + M2_POINTS + M3_POINTS + BigInt(FILLER_LEAVES - 1) * FILLER_POINTS_EACH + FILLER_POINTS_LAST, POINTS_TOTAL, "the leaves sum to the asserted total");
    assert.isTrue(UNLOCK_FDV_LAMPORTS > LAUNCH_FDV_LAMPORTS, `the unlock this file stamps (${UNLOCK_FDV_LAMPORTS}) is above the launch FDV (${LAUNCH_FDV_LAMPORTS}), or the first claim could never be Locked`);
    assert.isTrue(UNLOCK_WINDOW_SECONDS >= MIN_UNLOCK_WINDOW_SECONDS && CHALLENGE_BAND_BPS <= MAX_CHALLENGE_BAND_BPS, "the rule this file stamps is one the program accepts");

    // The zerocap singleton, stamped with THIS file's unlock (derived with the
    // 1.23e15 supply) BEFORE the create — record_grant copies config → grant.
    if (!(await exists(zerocapConfigPda))) {
      await initializeZerocapConfig(UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
    } else {
      const c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
      assert.equal(c.authority.toBase58(), wallet.publicKey.toBase58(), "a config somebody else opened cannot be retuned by this file — reset the validator");
      if (big(c.unlockFdvLamports) !== UNLOCK_FDV_LAMPORTS || Number(c.unlockWindowSeconds) !== UNLOCK_WINDOW_SECONDS || Number(c.challengeBandBps) !== CHALLENGE_BAND_BPS) {
        await setUnlock(wallet, UNLOCK_FDV_LAMPORTS, UNLOCK_WINDOW_SECONDS, CHALLENGE_BAND_BPS);
      }
    }
    const c = await zcAccount.zeroCapConfig.fetch(zerocapConfigPda);
    assert.equal(big(c.unlockFdvLamports), UNLOCK_FDV_LAMPORTS, "the config carries this file's unlock before the create");
    FAR_HOUR = farHour(await chainNow());
    tree = buildTree([
      leaf(m1.publicKey, M1_POINTS),
      leaf(m2.publicKey, M2_POINTS),
      leaf(m3.publicKey, M3_POINTS),
      ...fillers.map((f, i) => leaf(f.publicKey, i === FILLER_LEAVES - 1 ? FILLER_POINTS_LAST : FILLER_POINTS_EACH)),
    ]);
    assert.lengthOf(tree.proofs, THRESHOLD_WALLETS, "a real 100-leaf tree");
    assert.lengthOf(tree.proofs[0], 7, "⌈log2 100⌉ = 7 hashes per proof");
  });

  it("(a) THE PACKET: ComputeBudget · createAccount · initializeTransferHook · initializeMint2 · create_launch_zerocap with BOTH marketing slots present, signed by both, serialized ≤ 1232 bytes — printed as ZEROCAP_MKT_CREATE_TX_BYTES / _KEYS / _CU — 24 account keys, and it lands with MarketingAllocated AND ZeroCapGranted in one transaction", async () => {
    const t0 = await chainNow();
    const r = await createLaunchZerocap(creator, {
      ...TEN_TWENTY_TWENTY,
      teamWallet: team.publicKey,
      hourUtc: FAR_HOUR,
      delaySeconds: LAUNCH_DELAY_SECONDS,
      marketingBps: MARKETING_BPS,
      windowSeconds: MARKETING_WINDOW_SECONDS,
      mode: MARKETING_MODE_FARMED,
    });
    mint = r.mint;
    createLogs = r.logs;
    createCu = r.cu;
    assert.isAtMost(r.bytes, MAX_LEGACY_TX_BYTES);
    assert.isAtMost(createCu, ZEROCAP_LAUNCH_COMPUTE_UNITS, "compute: under the app's 300_000 budget for this create");
    assert.equal(r.keys, EXPECTED_CREATE_KEYS, "tests/zerocap.ts's 22 slots plus the two marketing PDAs that were Anchor's None (the program id, deduplicated) there");
    assert.isTrue(await exists(marketPda(mint)), "the market was opened");
    const m = await lpAccount.market.fetch(marketPda(mint));
    tradingStartsAt = Number(m.tradingStartsAt.toString());
    assert.equal(tradingStartsAt, Number(m.createdAt.toString()) + LAUNCH_DELAY_SECONDS, "trading opens delay_seconds after the create");
    assert.isTrue(tradingStartsAt > t0, "the market is NOT live at the create");
    const ma = oneEvent(createLogs, "MarketingAllocated", "marketingAllocated");
    assert.equal(ma.mint.toBase58(), mint.toBase58());
    assert.equal(ma.allocationBps, MARKETING_BPS);
    assert.equal(big(ma.reserved), RESERVED);
    assert.equal(ma.windowSeconds, MARKETING_WINDOW_SECONDS);
    assert.equal(ma.thresholdWallets, THRESHOLD_WALLETS);
    const zg = zcEventOf(createLogs, "ZeroCapGranted");
    assert.equal((zcField(zg, "mint") as PublicKey).toBase58(), mint.toBase58());
    assert.equal(big(zcField(zg, "amount")), GRANT_BASE_UNITS, "ZeroCapGranted.amount is the chain constant, not 3e13 and not a slider function");
    assert.lengthOf(named(lpEvents(createLogs), "LaunchSplitSet", "launchSplitSet"), 1);
    assert.lengthOf(named(lpEvents(createLogs), "MarketCreated", "marketCreated"), 1);
  });

  it("(b) the mint: supply 1_230_927_835_051_546 = 1e15 (curve) + 2e14 (bucket) + 30_927_835_051_546 (grant), 6 decimals, mint and freeze authority both None", async () => {
    const m = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
    assert.equal(m.supply, FINAL_SUPPLY);
    assert.equal(m.supply, 1_000_000_000n * 10n ** BigInt(DECIMALS) + RESERVED + GRANT_BASE_UNITS);
    assert.equal(m.decimals, DECIMALS);
    assert.isNull(m.mintAuthority, "fixed supply forever — a second grant or a second bucket is impossible");
    assert.isNull(m.freezeAuthority);
  });

  it("(c) the three buckets: the curve vault exactly 1e15, the marketing vault exactly 200_000_000_000_000 under the MARKET PDA, the zerocap vault exactly 30_927_835_051_546 under the GRANT PDA — and they sum to the supply; the allocation row is 178 B with every field at 20%", async () => {
    const curve = await bal(lpVaultTokenPda(mint));
    assert.equal(curve, BigInt(TOTAL_SUPPLY), "the curve holds exactly the supply every create mints");
    const mv = await getAccount(connection, marketingVaultPda(mint), "confirmed", TOKEN_2022_PROGRAM_ID);
    assert.equal(mv.amount, RESERVED, "200,000,000 tokens — the 20% bucket, minted ON TOP of the curve");
    assert.equal(mv.owner.toBase58(), marketPda(mint).toBase58(), "the marketing vault's authority is the market PDA");
    const zv = await getAccount(connection, zerocapVaultPda(mint), "confirmed", TOKEN_2022_PROGRAM_ID);
    assert.equal(zv.amount, GRANT_BASE_UNITS, "30,927,835.051546 tokens — the constant did not move with the slider (and it is NOT 3e13: that would be off by 927_835_051_546)");
    assert.equal(zv.amount, GRANT);
    assert.notEqual(zv.amount, 30_000_000_000_000n);
    assert.equal(zv.owner.toBase58(), grantPda(mint).toBase58(), "only `claim`, signed by the grant's seeds, can move it");
    assert.equal(curve + mv.amount + zv.amount, await supplyOf(mint), "three buckets, nothing else exists");
    assert.equal(await bal(ata(mint, creator.publicKey)), 0n, "nothing reached the creator's wallet at create");
    // The allocation row at the slider's end.
    const info = await connection.getAccountInfo(allocationPda(mint), "confirmed");
    assert.equal(info!.data.length, MARKETING_ALLOCATION_LEN, "MarketingAllocation is 178 bytes at 20% too");
    assert.ok(info!.owner.equals(LAUNCHPAD_ID));
    const a = await fetchAllocation(mint);
    assert.equal(a.mint.toBase58(), mint.toBase58());
    assert.equal(a.founder.toBase58(), creator.publicKey.toBase58());
    assert.equal(a.allocationBps, MARKETING_BPS);
    assert.equal(big(a.reserved), RESERVED);
    assert.equal(a.windowSeconds, MARKETING_WINDOW_SECONDS);
    assert.equal(Number(a.claimEnd.toString()), Number(a.launchAt.toString()) + MARKETING_WINDOW_SECONDS, "claim_end = launch_at + the window");
    assert.equal(a.walletCapBps, MARKETING_WALLET_CAP_BPS, "farmed: 5% per wallet");
    assert.equal(a.thresholdWallets, THRESHOLD_WALLETS, "five wallets per percent: 100 at 20%");
    assert.isFalse(a.thresholdMet);
    assert.equal(a.snapshotVersion, 0);
    assert.equal(big(a.totalClaimed), 0n);
    assert.equal(a.claimantCount, 0);
    assert.isFalse(a.settled);
  });

  it("(d) the grant row: {mint, creator, amount 30_927_835_051_546, unlock / window 3 / band 1_000 stamped from the config, granted_at > 0, claimed_at 0, armed_at 0, armed_fdv 0}; 132 bytes, the appended fields at 106 / 114 / 116 / 124; the market's reserves are a standard launch's", async () => {
    const g = await zcAccount.zeroCapGrant.fetch(grantPda(mint));
    assert.equal(g.mint.toBase58(), mint.toBase58());
    assert.equal(g.creator.toBase58(), creator.publicKey.toBase58());
    const row = await grantRow(mint);
    assert.equal(row.amount, GRANT_BASE_UNITS);
    assert.equal(row.unlock, UNLOCK_FDV_LAMPORTS, "stamped from the config at creation — this file's combined-supply unlock");
    assert.equal(Number(row.window), UNLOCK_WINDOW_SECONDS);
    assert.equal(row.band, CHALLENGE_BAND_BPS);
    assert.isTrue(row.grantedAt > 0n);
    assert.equal(row.claimedAt, 0n, "0 = unclaimed");
    assert.equal(row.armedAt, 0n, "0 = not armed");
    assert.equal(row.armedFdv, 0n);
    const info = await connection.getAccountInfo(grantPda(mint), "confirmed");
    assert.ok(info && info.owner.equals(ZEROCAP_ID));
    assert.equal(info!.data.length, ZEROCAP_GRANT_LEN);
    const ev = zcEventOf(createLogs, "ZeroCapGranted");
    assert.equal(big(zcField(ev, "unlock_fdv_lamports")), UNLOCK_FDV_LAMPORTS);
    assert.equal(Number(zcField(ev, "unlock_window_seconds")), UNLOCK_WINDOW_SECONDS);
    assert.equal(Number(zcField(ev, "challenge_band_bps")), CHALLENGE_BAND_BPS);
    // The curve never sees the bucket or the grant.
    const m = await lpAccount.market.fetch(marketPda(mint));
    assert.equal(big(m.virtualSol), BigInt(INIT_VIRTUAL_SOL));
    assert.equal(big(m.virtualToken), BigInt(INIT_VIRTUAL_TOKEN));
    assert.equal(big(m.realTokenReserves), BigInt(CURVE_TOKENS));
    assert.equal(big(m.lpReservedTokens), BigInt(TOTAL_SUPPLY) - BigInt(CURVE_TOKENS));
    assert.equal(big(m.realSolReserves), 0n);
  });

  it("(e) THE AIRDROP, BEFORE THE OPEN: the snapshotter publishes a REAL 100-leaf leaderboard (total 1_000, 100 participants latch the threshold); m1 claims 4% of the bucket = 8e12, m2 1% = 2e12 — each exactly RESERVED × points / total, below the 1e13 cap; m3's 10% share (2e13) is BOUND by the cap to exactly 1e13; the vault reads 1.8e14; claimant_count 3; MarketingClaimed three times; every claim's block time is before trading_starts_at and a buy is TradingNotOpen", async () => {
    const { logs, blockTime: publishedAt } = await publishSnapshot(snapshotter, mint, tree.root, POINTS_TOTAL, THRESHOLD_WALLETS);
    assert.isBelow(publishedAt, tradingStartsAt, "the snapshot landed before the open");
    const a0 = await fetchAllocation(mint);
    assert.deepEqual(a0.snapshotRoot, bytes(tree.root));
    assert.equal(big(a0.totalPoints), POINTS_TOTAL);
    assert.equal(a0.participantCount, THRESHOLD_WALLETS);
    assert.equal(a0.snapshotVersion, 1);
    assert.isTrue(a0.thresholdMet, "100 ≥ 100: the threshold latched on the first publish");
    assert.isTrue(oneEvent(logs, "MarketingSnapshotPublished", "marketingSnapshotPublished").thresholdMet);

    assert.isFalse(await exists(ata(mint, m1.publicKey)), "fixture: m1 never held the coin — the claim creates its ATA");
    const c1 = await claimTx({ mint, claimant: m1, points: M1_POINTS, proof: tree.proofs[0] });
    const c2 = await claimTx({ mint, claimant: m2, points: M2_POINTS, proof: tree.proofs[1] });
    const c3 = await claimTx({ mint, claimant: m3, points: M3_POINTS, proof: tree.proofs[2] });
    // ORDER: every claim landed before the open — judged by each transaction's
    // own block time (the chain's stamp of the slot it landed in), not by a
    // Clock read made later. The margin is printed so a slow run is visible
    // before it is a failure.
    const lastLanded = Math.max(c1.blockTime, c2.blockTime, c3.blockTime);
    console.log(`ZEROCAP_MKT_PREOPEN_MARGIN_SECONDS=${tradingStartsAt - lastLanded}`);
    assert.isBelow(
      lastLanded,
      tradingStartsAt,
      `the claims must land BEFORE trading_starts_at (${tradingStartsAt}) to prove the order; the last claim's block time is ${lastLanded} — a slow localnet, not a program fault; raise LAUNCH_DELAY_SECONDS and re-run`
    );
    assert.equal(await bal(ata(mint, m1.publicKey)), M1_PAID, "min(2e14 × 40 / 1_000, cap 1e13) = 8e12 — the whole share");
    assert.equal(await bal(ata(mint, m2.publicKey)), M2_PAID, "min(2e14 × 10 / 1_000, cap 1e13) = 2e12");
    assert.equal(await bal(ata(mint, m3.publicKey)), M3_PAID, "min(2e14 × 100 / 1_000 = 2e13, cap 1e13) = 1e13 — THE CAP BRANCH: the share is 2e13, the payout 1e13");
    assert.notEqual(await bal(ata(mint, m3.publicKey)), M3_SHARE, "the pro-rata share was NOT paid whole");
    assert.equal(await bal(marketingVaultPda(mint)), VAULT_AFTER_CLAIMS, "the vault debited exactly the three claims");
    assert.equal(CLAIMED_TOTAL + VAULT_AFTER_CLAIMS, RESERVED, "the bucket is conserved");
    assert.equal(big((await fetchClaim(mint, m1.publicKey)).claimed), M1_PAID);
    assert.equal(big((await fetchClaim(mint, m2.publicKey)).claimed), M2_PAID);
    assert.equal(big((await fetchClaim(mint, m3.publicKey)).claimed), M3_PAID, "the claim row records the capped payout, not the share");
    assert.equal(big((await fetchRow(mint, m1.publicKey)).claimed), M1_PAID, "sigma_gold's paper-hands row measures m1 at its whole share");
    assert.equal(big((await fetchRow(mint, m2.publicKey)).claimed), M2_PAID);
    assert.equal(big((await fetchRow(mint, m3.publicKey)).claimed), M3_PAID);
    const a = await fetchAllocation(mint);
    assert.equal(a.claimantCount, 3);
    assert.equal(big(a.totalClaimed), CLAIMED_TOTAL);
    const e1 = oneEvent(c1.logs, "MarketingClaimed", "marketingClaimed");
    assert.equal(e1.claimant.toBase58(), m1.publicKey.toBase58());
    assert.equal(big(e1.amount), M1_PAID);
    const e2 = oneEvent(c2.logs, "MarketingClaimed", "marketingClaimed");
    assert.equal(e2.claimant.toBase58(), m2.publicKey.toBase58());
    assert.equal(big(e2.amount), M2_PAID);
    const e3 = oneEvent(c3.logs, "MarketingClaimed", "marketingClaimed");
    assert.equal(e3.claimant.toBase58(), m3.publicKey.toBase58());
    assert.equal(big(e3.amount), M3_PAID, "the event reports the capped payout");
    // A filler leaf is IN the tree (its proof verifies) but its wallet never
    // signs: nothing it is owed moves, and it stays in the remainder the
    // window's end would burn. (An unfunded key cannot pay the claim's fee —
    // that is the fixture, not a program rule.)
    // The supply did not move: a claim is a transfer out of the bucket, not a mint.
    assert.equal(await supplyOf(mint), FINAL_SUPPLY);
    // The market is NOT yet tradeable: a buy before trading_starts_at is refused.
    await ensureAta(h1, mint);
    assert.isTrue((await chainNow()) < tradingStartsAt, "still before the open");
    await expectFail(curveBuy(h1, mint, BigInt(BUY_LAMPORTS)), "TradingNotOpen", "the airdrop landed on a market nobody can trade yet");
    assert.equal(await bal(ata(mint, h1.publicKey)), 0n);
    // An immediate re-claim pays nothing more — including the capped one, whose share still exceeds what it was paid.
    await expectFail(claimTx({ mint, claimant: m1, points: M1_POINTS, proof: tree.proofs[0] }), "MarketingNothingToClaim");
    await expectFail(claimTx({ mint, claimant: m3, points: M3_POINTS, proof: tree.proofs[2] }), "MarketingNothingToClaim", "the cap is the entitlement, so a second claim finds nothing");
    assert.equal(await bal(ata(mint, m3.publicKey)), M3_PAID);
  });

  it("(e) settle before claim_end + 7 d → MarketingSettleNotYetAllowed: the remainder is held, not burned, while the window runs", async () => {
    await expectFail(settleTx(mint), "MarketingSettleNotYetAllowed");
    assert.isFalse((await fetchAllocation(mint)).settled);
    assert.equal(await bal(marketingVaultPda(mint)), VAULT_AFTER_CLAIMS);
  });

  it("PENDING: the window's end — settle BURNS the 1.8e14 remainder after claim_end + 7 d (supply drops to 1_050_927_835_051_546), MarketingSnapshotClosed / MarketingClaimsClosed — the validator cannot move its clock and the window's floor is 24 h; pinned in marketing/math.rs `claim_timeline_opens_and_closes_on_the_second`, `the_timeline_holds_at_both_window_ends`");

  it("(f) THE DASHBOARD SHARE: ZeroCapGrantCard's formatShare(grant, mint.supply) — re-implemented here, same arithmetic — renders \"2.51\" off the on-chain supply, NOT \"3.00\"; to nine decimals grant 2.512562814% · curve 81.239530988% · bucket 16.247906197%; of curve + grant the grant is still 2.999999999%", async () => {
    const pinned = assertCardUnchanged();
    console.log(`ZEROCAP_MKT_CARD_FORMAT_SHARE_LINE=${CARD_PATH}:${pinned.formatShareLine} CALL_SITE=${CARD_PATH}:${pinned.callSite}`);
    const supply = await supplyOf(mint);
    const grant = (await grantRow(mint)).amount;
    assert.equal(supply, FINAL_SUPPLY);
    const rendered = formatShare(grant, supply);
    assert.equal(rendered, SHARE_RENDERED, "what the card prints beside \"% of supply\"");
    assert.notEqual(rendered, SHARE_UNDILUTED, "the honest diluted number, not the undiluted 3");
    assert.equal((grant * 10_000n + supply / 2n) / supply, 251n, "the integer the card rounds to before it divides (251.256… → 251: floor and round agree here)");
    assert.equal((grant * 100_000_000_000n) / supply, SHARE_E9_GRANT, "lib.rs zerocap_grant_share_tests: (2_000, 2_512_562_814)");
    assert.equal((BigInt(TOTAL_SUPPLY) * 100_000_000_000n) / supply, SHARE_E9_CURVE);
    assert.equal((RESERVED * 100_000_000_000n) / supply, SHARE_E9_BUCKET);
    assert.equal((grant * 100_000_000_000n) / (BigInt(TOTAL_SUPPLY) + grant), SHARE_E9_OF_CURVE_PLUS_GRANT, "every surface's \"3% of supply\" means 3% of curve + grant");
  });

  // Kept as its OWN spec so the founder's "2.51, not 3" above reports on its
  // own. This one holds the TREE'S claim — ZeroCapGrantCard.tsx says the card
  // reads "3.00" with no marketing bucket, and the programs doc §3 / §8 F5 say
  // the grant is "exactly 3.000% of final supply". The grant is FLOORED at the
  // create (total × 300 / 9_700), so the ratio is 2.999999999…%: a FLOOR to the
  // hundredth printed "2.99" (the 2026-11-06 combined-test finding); the card
  // now ROUNDS half-up, so the hundredths integer is 300 and the no-bucket
  // dashboard prints "3.00% of supply" beside copy that says 3%.
  it("(f) the same card with the bucket OFF: formatShare(grant, 1e15 + grant) reads \"3.00\" — the card's own claim, by rounding (a floor read 299 → \"2.99\"); the dilution to 2.51 is the bucket's, not a rounding artefact", async () => {
    const grant = (await grantRow(mint)).amount;
    const noBucketSupply = BigInt(TOTAL_SUPPLY) + grant;
    const floored = (grant * 10_000n) / noBucketSupply;
    const rounded = (grant * 10_000n + noBucketSupply / 2n) / noBucketSupply;
    assert.equal(floored, 299n, "the floor the old card printed as 2.99");
    assert.equal(rounded, 300n, "the rounded hundredths the card prints now");
    assert.equal(
      formatShare(grant, noBucketSupply),
      SHARE_UNDILUTED,
      `with the bucket OFF the card reads ${SHARE_UNDILUTED} (grant ${grant}, supply ${noBucketSupply}, ratio ${(grant * 100_000_000_000n) / noBucketSupply} e-9 %)`
    );
  });

  it("(g) FDV at launch == floor(1_230_927_835_051_546 × 30e9 / 1.073e15) = 34_415_503_309 lamports, computed in BigInt — above the no-bucket 28_823_704_614 and BELOW this file's unlock; claim is Locked, arm is Locked, challenge is NotArmed", async () => {
    const computed = (FINAL_SUPPLY * BigInt(INIT_VIRTUAL_SOL)) / BigInt(INIT_VIRTUAL_TOKEN);
    assert.equal(computed, LAUNCH_FDV_LAMPORTS, "the pinned literal is the BigInt result");
    const fdv = await chainFdv(mint);
    assert.equal(fdv, computed, "the chain's FDV reads the COMBINED supply off the mint");
    assert.isTrue(fdv > (1_030_927_835_051_546n * BigInt(INIT_VIRTUAL_SOL)) / BigInt(INIT_VIRTUAL_TOKEN), "the bucket raised the FDV at the same price");
    assert.isTrue(fdv < UNLOCK_FDV_LAMPORTS, `${fdv} < ${UNLOCK_FDV_LAMPORTS}`);
    // Locked here does not yet prove WHICH supply the program read: at launch
    // the no-bucket FDV is below the unlock too. (h) separates the two.
    assert.isTrue(fdvOf(NO_BUCKET_SUPPLY, BigInt(INIT_VIRTUAL_SOL), BigInt(INIT_VIRTUAL_TOKEN)) < UNLOCK_FDV_LAMPORTS);
    await expectFail(claimGrant(mint, creator), "Locked");
    await expectFail(armGrant(mint, h2), "Locked", "an arm below the unlock writes nothing");
    await expectFail(challengeGrant(mint, h2), "NotArmed", "nothing to reset");
    assert.equal(await bal(zerocapVaultPda(mint)), GRANT_BASE_UNITS);
    const row = await grantRow(mint);
    assert.deepEqual([row.claimedAt, row.armedAt, row.armedFdv], [0n, 0n, 0n]);
  });

  it("(h) the market opens; the SOL that lifts the FDV to the stamped unlock is SOLVED from the live reserves and the combined supply; a first buy of (lift − MIN_BUY) by a non-claimant leaves the chain's FDV below the unlock and `arm` is Locked ON CHAIN; a second buy crosses it; at those reserves the NO-BUCKET FDV is still below the unlock, so an `arm` that ignored the bucket would be Locked — it arms, and armed_fdv is the combined-supply figure; claim is NotArmed before the arm, WindowNotElapsed after; after the window claim moves exactly 30_927_835_051_546 to the creator's ATA, the vault reads 0, claimed_at > 0, ZeroCapClaimed.amount = the grant", async () => {
    await waitPastSnipeWindow(mint);
    await ensureAta(h2, mint);
    const m0 = await lpAccount.market.fetch(marketPda(mint));
    const vs = big(m0.virtualSol);
    const vt = big(m0.virtualToken);
    const supply = await supplyOf(mint);
    assert.equal(supply, FINAL_SUPPLY);
    const lift = lamportsToReachFdv(vs, vt, supply, UNLOCK_FDV_LAMPORTS);
    const simLift = simulateBuy(vs, vt, lift);
    assert.isTrue(fdvOf(supply, simLift.vs, simLift.vt) >= UNLOCK_FDV_LAMPORTS, `the solved buy (${lift} lamports) lands the mirror at ${fdvOf(supply, simLift.vs, simLift.vt)} ≥ ${UNLOCK_FDV_LAMPORTS}`);
    assert.isTrue(fdvOf(supply, simulateBuy(vs, vt, lift - 1n).vs, simulateBuy(vs, vt, lift - 1n).vt) < UNLOCK_FDV_LAMPORTS, "and one lamport less would not (mirror)");
    assert.isTrue(lift < 20n * BigInt(LAMPORTS_PER_SOL), "fixture: the buyer can afford it");
    console.log(`ZEROCAP_MKT_UNLOCK_LIFT_LAMPORTS=${lift}`);

    // ── THE DIRECT PROBE, ON CHAIN. First buy: the lift SHORT by one minimum
    // buy (the curve refuses anything under MIN_BUY_LAMPORTS, so "lift − 1"
    // cannot be sent as a second buy; the probe is lift − MIN_BUY, then
    // whatever the live reserves need). The chain's FDV lands below the
    // unlock; `arm` on chain is Locked; nothing is written.
    const short = lift - BigInt(MIN_BUY_LAMPORTS);
    assert.isTrue(short >= BigInt(MIN_BUY_LAMPORTS), "the short buy is itself a legal buy");
    const simShort = simulateBuy(vs, vt, short);
    assert.isTrue(fdvOf(supply, simShort.vs, simShort.vt) < UNLOCK_FDV_LAMPORTS, "the mirror says the short buy does not cross");
    await curveBuy(h2, mint, short);
    const mShort = await lpAccount.market.fetch(marketPda(mint));
    assert.equal(big(mShort.virtualSol), simShort.vs, "the short buy's mirror landed on the chain's base unit (vs)");
    assert.equal(big(mShort.virtualToken), simShort.vt, "(vt)");
    const fdvShort = await chainFdv(mint);
    assert.isTrue(fdvShort < UNLOCK_FDV_LAMPORTS, `below the unlock: ${fdvShort} < ${UNLOCK_FDV_LAMPORTS}`);
    await expectFail(armGrant(mint, h2), "Locked", "ON CHAIN: one minimum buy short of the lift, arm is Locked");
    await expectFail(claimGrant(mint, creator), "Locked");
    assert.deepEqual([(await grantRow(mint)).armedAt, (await grantRow(mint)).armedFdv], [0n, 0n], "a Locked arm wrote nothing");

    // Second buy: solved again from the LIVE reserves (the first buy moved
    // them), floored at the curve's minimum.
    const solved = lamportsToReachFdv(simShort.vs, simShort.vt, supply, UNLOCK_FDV_LAMPORTS);
    const top = solved > BigInt(MIN_BUY_LAMPORTS) ? solved : BigInt(MIN_BUY_LAMPORTS);
    const sim = simulateBuy(simShort.vs, simShort.vt, top);
    const expected = fdvOf(supply, sim.vs, sim.vt);
    assert.isTrue(expected >= UNLOCK_FDV_LAMPORTS, `the top-up (${top} lamports) lands the mirror at ${expected} ≥ ${UNLOCK_FDV_LAMPORTS}`);
    console.log(`ZEROCAP_MKT_UNLOCK_LIFT_SPLIT_LAMPORTS=${short}+${top}`);
    await curveBuy(h2, mint, top);

    const m1x = await lpAccount.market.fetch(marketPda(mint));
    assert.equal(big(m1x.virtualSol), sim.vs, "the buy mirror landed on the chain's base unit (vs)");
    assert.equal(big(m1x.virtualToken), sim.vt, "(vt)");
    const fdv = await chainFdv(mint);
    assert.equal(fdv, expected);
    assert.isTrue(fdv >= UNLOCK_FDV_LAMPORTS, `${fdv} ≥ ${UNLOCK_FDV_LAMPORTS}`);
    // THE DISCRIMINATOR: at these very reserves, an FDV computed on the
    // no-bucket supply (1e15 + grant — what tests/zerocap.ts runs on) is
    // still BELOW the unlock. An `arm` that read anything but mint.supply
    // would return Locked here. It arms.
    const fdvNoBucket = fdvOf(NO_BUCKET_SUPPLY, sim.vs, sim.vt);
    assert.isTrue(fdvNoBucket < UNLOCK_FDV_LAMPORTS, `no-bucket FDV ${fdvNoBucket} < unlock ${UNLOCK_FDV_LAMPORTS} < combined FDV ${fdv}: only the combined supply crosses`);
    console.log(`ZEROCAP_MKT_FDV_AT_ARM_COMBINED=${fdv} NO_BUCKET=${fdvNoBucket} UNLOCK=${UNLOCK_FDV_LAMPORTS}`);
    await expectFail(claimGrant(mint, creator), "NotArmed", "the level alone no longer unlocks");
    assert.equal(await bal(zerocapVaultPda(mint)), GRANT_BASE_UNITS, "nothing moved");

    // A STRANGER arms (permissionless).
    const { logs: armLogs } = await armGrant(mint, h2);
    const armed = await grantRow(mint);
    assert.isTrue(armed.armedAt > 0n, "armed — so the program's FDV was ≥ the unlock, which only the combined supply reaches at these reserves");
    assert.equal(armed.armedFdv, fdv, "the FDV the arm read is the COMBINED-supply figure, to the lamport");
    assert.notEqual(armed.armedFdv, fdvNoBucket);
    assert.isTrue(armed.armedFdv >= UNLOCK_FDV_LAMPORTS);
    assert.equal(big(zcField(zcEventOf(armLogs, "ZeroCapArmed"), "armed_at")), armed.armedAt);
    const now = await chainNow();
    assert.isTrue(now < Number(armed.armedAt) + UNLOCK_WINDOW_SECONDS, `the validator ran the ${UNLOCK_WINDOW_SECONDS} s window out before the claim could be sent (armed_at ${armed.armedAt}, now ${now}) — a slow localnet, not a program fault; re-run`);
    await expectFail(claimGrant(mint, creator), "WindowNotElapsed");
    await expectFail(claimGrant(mint, stranger), "NotCreator");
    assert.equal(await bal(zerocapVaultPda(mint)), GRANT_BASE_UNITS, "nothing moved");

    // The file's one wait, on the validator's clock.
    await waitUntilChain(Number(armed.armedAt) + UNLOCK_WINDOW_SECONDS);
    assert.isTrue((await chainFdv(mint)) >= UNLOCK_FDV_LAMPORTS, "nobody traded: the FDV still sustains the unlock");
    const creatorAta = ata(mint, creator.publicKey);
    assert.isFalse(await exists(creatorAta), "the creator never held an ATA: claim creates it (init_if_needed)");

    const { logs } = await claimGrant(mint, creator);

    assert.equal(await bal(creatorAta), GRANT_BASE_UNITS, "the whole grant, to the base unit — 30,927,835.051546 tokens");
    assert.equal(await bal(zerocapVaultPda(mint)), 0n, "the vault is empty");
    const row = await grantRow(mint);
    assert.isTrue(row.claimedAt > 0n);
    assert.isTrue(row.claimedAt >= armed.armedAt + BigInt(UNLOCK_WINDOW_SECONDS), "on the chain's clock, the window had run since the arm");
    assert.equal(row.amount, GRANT_BASE_UNITS, "the record is untouched by the claim");
    assert.equal(row.armedAt, armed.armedAt, "claim never touches the arm");
    const ev = zcEventOf(logs, "ZeroCapClaimed");
    assert.equal((zcField(ev, "creator") as PublicKey).toBase58(), creator.publicKey.toBase58());
    assert.equal(big(zcField(ev, "amount")), GRANT_BASE_UNITS);
    // The accounting after everything: the supply never moved, and every base
    // unit is in one of the places this file names.
    assert.equal(await supplyOf(mint), FINAL_SUPPLY);
    const curve = await bal(lpVaultTokenPda(mint));
    const bought = await bal(ata(mint, h2.publicKey));
    assert.equal(curve + bought, BigInt(TOTAL_SUPPLY), "the curve's 1e15 is the vault plus what h2 bought");
    assert.equal(curve + bought + (await bal(marketingVaultPda(mint))) + CLAIMED_TOTAL + (await bal(creatorAta)), FINAL_SUPPLY, "curve + bucket (vault + three claims) + grant (now the creator's) = the supply");
  });

  it("(i) a second claim is AlreadyClaimed; so are an arm and a challenge; a stranger's claim is still NotCreator; the creator's ATA still holds exactly the grant", async () => {
    await expectFail(claimGrant(mint, creator), "AlreadyClaimed");
    await expectFail(armGrant(mint, h2), "AlreadyClaimed");
    await expectFail(challengeGrant(mint, h2), "AlreadyClaimed");
    await expectFail(claimGrant(mint, stranger), "NotCreator");
    assert.equal(await bal(ata(mint, creator.publicKey)), GRANT_BASE_UNITS, "nothing moved");
    assert.equal(await bal(zerocapVaultPda(mint)), 0n);
  });
});
