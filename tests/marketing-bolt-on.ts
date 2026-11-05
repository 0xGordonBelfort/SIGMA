/**
 * The marketing bolt-on — docs/fee-split-pivot-2026-10-11.md §6.2 (module
 * programs/sigma-launchpad/src/marketing/), on the composite hook (§6.3).
 *
 * Replaces tests/marketing-allocation.test.ts: `create_launch_marketing` and
 * the sigma-marketing / sigma-paperhands pair are RETIRED. The allocation now
 * rides `create_launch_split(…, marketing_bps, marketing_window_seconds)` on
 * the ONE mint shape every launch has — Token-2022 hooked by sigma_gold, whose
 * `execute` does Gold's holder tracking AND the paper-hands rule when the
 * source owner has a `["ph", mint, owner]` row. The ledger, vault, claim rows
 * and the five instructions are the LAUNCHPAD's; the row and the rule are
 * sigma_gold's, reached by CPI with the market PDA signing.
 *
 * Pinned here, on a 10/20/20 split with marketing_bps 1000 (10%) and a 7-day
 * window: the allocation row (178 B, threshold 50 wallets = 5 per percent,
 * reserved 1e14 base units = 100,000,000 tokens minted ON TOP of the curve's
 * 1e9 × 1e6 and held in a vault the MARKET PDA controls); the slider and
 * window refusals; the retired create's refusal; the marketing authority
 * (set once by the launchpad Config.authority); snapshot publication and the
 * threshold latch (claims refused below it); a claim paying min(reserved ×
 * points / total, 5% of reserved) into the claimant's ATA and opening BOTH
 * rows (["mclaim"] here, ["ph"] under sigma_gold, first_claim_at set); the
 * founder's refusal; the paper-hands rule on the value path — the free 20%
 * passes, one unit more is refused by the HOOK, `pay_paper_hands_tax` moves
 * 33% of the excess three ways by the split (team ATA 10/50, founder ATA
 * 20/50, the holders' 20/50 BURNED — supply drops), grants the row exactly
 * what the hook will measure (excess + team + dev — the burn is never an
 * outflow), the same sell then passes and nothing of the allowance survives
 * it; `settle_marketing` before `claim_end`.
 *
 * ── PRE-LAUNCH MARKETING'S MODES (founder, 2026-10-17;
 *    docs/pre-launch-marketing-2026-10-17.md §3.3) ──
 * Every claim here is `claim_marketing_v2` — v1's accounts plus the
 * allocation's ["mgate"] and the claimant's ["mmember"] — and v1 is pinned
 * RETIRED (MarketingClaimUseV2, before any write). Two describes follow the
 * farmed suite: Founder-curated (create_launch_split_v2 with marketing_mode 1:
 * threshold 0, cap 10,000, the founder's own publish_curated_snapshot, a 60%
 * slice paid exactly, a claim landing mid-publish refused by the publish's
 * compare-and-swap (MarketingCuratedClaimsMoved), a republish raising a
 * slice, the founder still refused,
 * the paper-hands rule unchanged, the settle refusal), and the founder's list
 * (set_marketing_mode compare-and-swap, set_marketing_member with an exact
 * approved_count, whitelist enforced at claim, an Open-mode removal immediate,
 * CLEARED as the undo, and a removed claimant still able to pay its tax).
 *
 * ── WHAT THE VALIDATOR CANNOT DO ──
 * It cannot move its clock, and nothing here is shorter than 24 hours: the
 * window reset (24 h), the tax period's end (7 d from the first claim), and
 * every settle path (claim_end ≥ 24 h away; + 7 d grace when the threshold
 * is met). Those are PENDING below, each naming the unit test that pins it —
 * programs/sigma-gold/src/paperhands.rs (`window_resets_at_24h_and_not_at_23h59m`,
 * `period_end_is_inclusive`) and programs/sigma-launchpad/src/marketing/math.rs
 * (`claim_timeline_opens_and_closes_on_the_second`,
 * `the_timeline_holds_at_both_window_ends`) — the same shape the replaced
 * suite used for the same reason.
 *
 * ── THE REMAINING-ACCOUNTS CONTRACT (the client's) ──
 * Every hooked transfer carries the composite hook's accounts: sigma_gold,
 * ["extra-account-metas", mint], ["gold", mint] (w), ["gold_vault", mint] (w),
 * ["holder", mint, source owner] (w), ["holder", mint, destination owner] (w),
 * ["ph", mint, source owner] (w). `claim_marketing`: the transfer is vault →
 * claimant, source owner = the MARKET PDA. `pay_paper_hands_tax`: two
 * transfers from the payer (to the founder's ATA and, when team_bps > 0, the
 * team's) — the UNION of their extras; `team_token` is a NAMED optional, the
 * program id (`null`) on a launch with no team share. Curve trades on the
 * marketing launch are split-market trades: the hook's accounts + ["split",
 * mint] + the team wallet (see tests/fee-split.ts). `settle_marketing` burns —
 * no transfer, no hook, no remaining accounts, no signer.
 *
 * Run alone:  LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/marketing-bolt-on.ts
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
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  createAssociatedTokenAccountIdempotent,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
} from "@solana/spl-token";
import { assert } from "chai";
import { createHash } from "node:crypto";
import * as fs from "fs";
import * as path from "path";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultPda, pushFeeVaults } from "./lib/fee-vaults";

// One commitment for every read, write and preflight — see tests/gold.ts.
const envProvider = anchor.AnchorProvider.env();
const provider = new anchor.AnchorProvider(
  new Connection(envProvider.connection.rpcEndpoint, "confirmed"),
  envProvider.wallet,
  { commitment: "confirmed", preflightCommitment: "confirmed" }
);
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;
const TX = { commitment: "confirmed" as const, preflightCommitment: "confirmed" as const };

// Every id is read out of the IDL the build wrote — never pasted.
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const launchpadIdl = loadIdl("sigma_launchpad");
const goldIdl = loadIdl("sigma_gold");
const marketingIdl = loadIdl("sigma_marketing"); // the RETIRED program — only its ids, for the refusal spec
const paperhandsIdl = loadIdl("sigma_paperhands");
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const gold = new anchor.Program(goldIdl as anchor.Idl, provider);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const GOLD_ID = new PublicKey(goldIdl.address);
const MARKETING_ID = new PublicKey(marketingIdl.address);
const PAPERHANDS_ID = new PublicKey(paperhandsIdl.address);
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const goldAccount = gold.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TOTAL_SUPPLY = 1_000_000_000_000_000; // mirrors sigma-launchpad::TOTAL_SUPPLY
const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
const NO_GOLD_HOUR = 255; // mirrors sigma-launchpad::NO_GOLD_HOUR
const MARKETING_MIN_BPS = 100; // mirrors sigma-launchpad::MARKETING_MIN_BPS
const MARKETING_MAX_BPS = 2_000; // mirrors sigma-launchpad::MARKETING_MAX_BPS
const MARKETING_WALLETS_PER_PERCENT = 5; // mirrors sigma-launchpad::MARKETING_WALLETS_PER_PERCENT
const MARKETING_MIN_WINDOW_SECONDS = 86_400; // mirrors sigma-launchpad::MARKETING_MIN_WINDOW_SECONDS
const MARKETING_MAX_WINDOW_SECONDS = 1_814_400; // mirrors sigma-launchpad::MARKETING_MAX_WINDOW_SECONDS
const MARKETING_CLAIM_GRACE_SECONDS = 604_800; // mirrors sigma-launchpad::MARKETING_CLAIM_GRACE_SECONDS
const MARKETING_WALLET_CAP_BPS = 500; // mirrors sigma-launchpad::MARKETING_WALLET_CAP_BPS
const PAPER_HANDS_TAX_BPS = 3_300; // mirrors sigma-launchpad::PAPER_HANDS_TAX_BPS
// Pre-launch marketing's modes (founder, 2026-10-17; docs/pre-launch-marketing-2026-10-17.md §3.3).
const MARKETING_MODE_FARMED = 0; // mirrors sigma-launchpad::MARKETING_MODE_FARMED
const MARKETING_MODE_CURATED = 1; // mirrors sigma-launchpad::MARKETING_MODE_CURATED
const MARKETING_CURATED_WALLET_CAP_BPS = 10_000; // mirrors sigma-launchpad::MARKETING_CURATED_WALLET_CAP_BPS
const MARKETING_GATE_OPEN = 0; // mirrors sigma-launchpad::MARKETING_GATE_OPEN
const MARKETING_GATE_WHITELIST = 1; // mirrors sigma-launchpad::MARKETING_GATE_WHITELIST
const MARKETING_MEMBER_CLEARED = 0; // mirrors sigma-launchpad::MARKETING_MEMBER_CLEARED
const MARKETING_MEMBER_APPROVED = 1; // mirrors sigma-launchpad::MARKETING_MEMBER_APPROVED
const MARKETING_MEMBER_REMOVED = 2; // mirrors sigma-launchpad::MARKETING_MEMBER_REMOVED
const BPS = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const FREE_BPS = 2_000; // mirrors sigma-gold::FREE_BPS
const TAX_BPS = 3_300; // mirrors sigma-gold::TAX_BPS
const WINDOW_SECONDS = 86_400; // mirrors sigma-gold::WINDOW_SECONDS
const TAX_PERIOD_SECONDS = 604_800; // mirrors sigma-gold::TAX_PERIOD_SECONDS
const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR

/* ── fixture numbers — product values, not restated formulas ── */
const MARKETING_BPS = 1_000; // local — the 10% slider
const CAMPAIGN_WINDOW_SECONDS = 604_800; // local — the 7-day window the creation flow defaults to
const RESERVED = 100_000_000_000_000; // local — 10% of the curve supply: 1e14 base units minted into the vault
const VAULT_TOKENS = 100_000_000; // local — the same figure in whole tokens (6 dp): what the creation copy promises
const THRESHOLD_WALLETS = 50; // local — five wallets per percent at 10%
const CAP = 5_000_000_000_000; // local — 5% of RESERVED, the per-wallet ceiling
const POINTS_TOTAL = 1_000n; // local — tree C's total
const C1_POINTS = 10n; // local — 1% of the points → 1% of the reserve
const C2_POINTS = 20n; // local — 2%
const C3_POINTS = 970n; // local — 97%: a share the cap binds to CAP
const C1_TOTAL = 1_000_000_000_000; // local — 1% of RESERVED: c1's entitlement
const C1_FREE = 200_000_000_000; // local — 20% of C1_TOTAL: what c1 may move out per day untaxed
const C3_FREE = 1_000_000_000_000; // local — 20% of CAP: the daily free move of a capped claimant
const TAXED_SELL = 1_000_000_000; // local — 1,000 tokens sold past the free 20%: the whole amount is excess
const TAXED_SELL_TAX = 330_000_000; // local — 33% of TAXED_SELL, exact so no rounding hides in the assertion
const TAX_TEAM = 66_000_000; // local — the team's 10/50 of the tax
const TAX_DEV = 132_000_000; // local — the founder's 20/50 of the tax
const TAX_BURNED = 132_000_000; // local — the holders' 20/50 of the tax, burned
const FOUNDER_POINTS = 1_000n; // local — the founder's leaf under tree E: half the board, if it could claim at all
const BUY_LAMPORTS = 1_000_000_000; // local — 1 SOL on the curve, so the curve has SOL for the claimants' sells
const CU_LIMIT = 1_000_000; // local — launchpad → sigma_gold CPI + Token-2022 → the composite hook, twice on the tax
// The founder-curated fixture: a 10% allocation, slices in bps of SUPPLY over total_points = allocation_bps.
const CURATED_WINDOW_SECONDS = 1_814_400; // local — the 21-day default the composer gives a curated launch
const K1_SLICE = 600n; // local — 6% of supply = 60% of the 10% allocation, paid whole (the 5% cap would have burned most of it)
const K2_SLICE = 250n; // local — 2.5% of supply
const K2_RAISED = 300n; // local — the republish raises k2 to 3%
const K3_SLICE = 100n; // local — 1% of supply
const K3_CUT = 50n; // local — the third publish trims k3 to 0.5% to seat the founder's leaf
const FOUNDER_SLICE = 50n; // local — the founder on its own slice list: refused on identity all the same
const BP_OF_SUPPLY = 100_000_000_000; // local — one bp of the billion at 6 dp: 1e11 base units
const K1_PAID = 60_000_000_000_000; // local — K1_SLICE × BP_OF_SUPPLY: 6e13, exactly the slice
const K1_FREE = 12_000_000_000_000; // local — 20% of K1_PAID: k1's untaxed daily move
// The membership fixture: a 1% allocation (threshold 5), three wallets on the board.
const W_POINTS = 100n; // local — each of w1 / w2 / w3's points under tree W
const W_COUNT = 5; // local — the server-asserted participant count that latches 1%'s threshold of five
const W_PAID = 500_000_000_000; // local — 5% of the 1% bucket (1e13): the per-wallet cap binds a third-of-the-board share
const MEMBER_EXCESS = 1_000_000n; // local — the excess a removed claimant prepays tax on (it must stay able to)

/* ── PDA helpers (mirror the programs' seeds) ── */
const seed = (s: string) => Buffer.from(s);
const pdaOf = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const lp = (seeds: (Buffer | Uint8Array)[]) => pdaOf(seeds, LAUNCHPAD_ID);
const lpConfig = lp([seed("config")]);
const marketPda = (mint: PublicKey) => lp([seed("market"), mint.toBuffer()]);
const vaultTokenPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer()]);
const vaultAuthPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer(), seed("auth")]);
const bigRedVaultPda = (mint: PublicKey) => lp([seed("bigred"), mint.toBuffer()]);
const bigRedStatePda = (mint: PublicKey) => lp([seed("bigred_state"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => lp([seed("quote"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) => lp([seed("contribution"), market.toBuffer(), user.toBuffer()]);
const splitPda = (mint: PublicKey) => lp([seed("split"), mint.toBuffer()]);
/** The bolt-on's own rows — launchpad-owned, launchpad seeds. */
const allocationPda = (mint: PublicKey) => lp([seed("allocation"), mint.toBuffer()]);
const marketingVaultPda = (mint: PublicKey) => lp([seed("marketing_vault"), mint.toBuffer()]);
/** ["mclaim", allocation, claimant] — NOT sigma-marketing's "claim". */
const claimPda = (mint: PublicKey, claimant: PublicKey) => lp([seed("mclaim"), allocationPda(mint).toBuffer(), claimant.toBuffer()]);
const marketingAuthorityPda = lp([seed("marketing_authority")]);
/** ["mgate", allocation] / ["mmember", allocation, wallet] — the founder's switch and list (2026-10-17). */
const gatePda = (mint: PublicKey) => lp([seed("mgate"), allocationPda(mint).toBuffer()]);
const memberPda = (mint: PublicKey, wallet: PublicKey) => lp([seed("mmember"), allocationPda(mint).toBuffer(), wallet.toBuffer()]);
// sigma-gold (the composite hook)
const goldConfigPda = (mint: PublicKey) => pdaOf([seed("gold"), mint.toBuffer()], GOLD_ID);
const goldVaultPda = (mint: PublicKey) => pdaOf([seed("gold_vault"), mint.toBuffer()], GOLD_ID);
const goldExtraMetasPda = (mint: PublicKey) => pdaOf([seed("extra-account-metas"), mint.toBuffer()], GOLD_ID);
const holderPda = (mint: PublicKey, owner: PublicKey) => pdaOf([seed("holder"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);
/** ["ph", mint, wallet] — the paper-hands row, now a sigma_gold account. */
const phRowPda = (mint: PublicKey, owner: PublicKey) => pdaOf([seed("ph"), mint.toBuffer(), owner.toBuffer()], GOLD_ID);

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
 *  reference shape as the Rust unit tests' `build` (marketing/merkle.rs), so
 *  the two agree by construction, not by import. */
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
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // the launchpad Config.authority — shared across suites, see tests/lib
const snapshotter = Keypair.generate(); // the marketing authority: the server key that publishes snapshots
const creator = Keypair.generate(); // the founder: MarketingAllocation.founder, the tax's dev leg, never a claimant
const team = Keypair.generate(); // the split's team wallet: the tax's team leg
const c1 = Keypair.generate(); // claimant: the 1% share, the curve-sell paper-hands sequence
const c2 = Keypair.generate(); // claimant: the 2% share (receives the slack transfer)
const c3 = Keypair.generate(); // claimant: the capped 97% share, the plain-transfer spec
const rando = Keypair.generate(); // buys on the curve, never claims: never measured
const stranger = Keypair.generate(); // signs nothing it may
const k1 = Keypair.generate(); // curated slice: 6% of supply
const k2 = Keypair.generate(); // curated slice: 2.5%, raised to 3% by a republish
const k3 = Keypair.generate(); // curated slice: 1%, trimmed to 0.5%
const w1 = Keypair.generate(); // membership: approved, claims in whitelist mode, later removed — still pays its tax
const w2 = Keypair.generate(); // membership: approved, then removed (refused in both modes), then cleared (claims)
const w3 = Keypair.generate(); // membership: never listed — refused in whitelist, claims in open

/* ── utilities ── */
async function fund(pk: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
async function chainNow(): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  assert.ok(info, "clock sysvar missing");
  return Number(info!.data.readBigInt64LE(32));
}
const hourOf = (unix: number) => Math.floor((((unix % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
const farHour = (now: number) => (hourOf(now) + 12) % 24;
const big = (v: BN | number | bigint) => BigInt(v.toString());
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);
async function bal(addr: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
const supplyOf = async (mint: PublicKey) => (await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID)).supply;

async function send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<{ sig: string; fee: bigint; logs: string[] }> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  let fee: bigint | null = null;
  let logs: string[] = [];
  for (let i = 0; i < 10 && fee === null; i++) {
    const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t?.meta) {
      fee = BigInt(t.meta.fee);
      logs = t.meta.logMessages ?? [];
    } else await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(fee !== null, "the transaction's fee is readable");
  return { sig, fee: fee!, logs };
}
function events(logs: string[]): { name: string; data: any }[] {
  const parser = new anchor.EventParser(launchpad.programId, launchpad.coder);
  return [...parser.parseLogs(logs)].map((e) => ({ name: e.name, data: e.data }));
}
const named = (evs: { name: string; data: any }[], snake: string, camel: string) =>
  evs.filter((e) => e.name === snake || e.name === camel);
const oneEvent = (logs: string[], snake: string, camel: string) => {
  const found = named(events(logs), snake, camel);
  assert.lengthOf(found, 1, `exactly one ${snake}`);
  return found[0].data;
};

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
    return text;
  }
  assert.fail(`expected a failure naming "${needle}"${why ? ` (${why})` : ""}, but the tx succeeded`);
}

/* ── the paper-hands quote, mirrored locally from sigma-gold/src/paperhands.rs ── */
type RowLike = { claimed: bigint; lastOutflowAt: number; windowOutflow: bigint; prepaidExcess: bigint };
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
/** `split_tax`: team and holders floor as a ratio of the leg, the dev takes the remainder. */
function splitTax(tax: bigint, teamBps: number, holdersBps: number) {
  const teamCut = (tax * BigInt(teamBps)) / BigInt(LEG_BPS);
  const holdersCut = (tax * BigInt(holdersBps)) / BigInt(LEG_BPS);
  return { team: teamCut, holders: holdersCut, dev: tax - teamCut - holdersCut };
}
async function fetchRow(mint: PublicKey, owner: PublicKey) {
  const r = await goldAccount.paperHandsRow.fetch(phRowPda(mint, owner), "confirmed");
  return {
    mint: r.mint as PublicKey,
    wallet: r.wallet as PublicKey,
    claimed: big(r.claimed),
    firstClaimAt: Number(r.firstClaimAt.toString()),
    lastOutflowAt: Number(r.lastOutflowAt.toString()),
    windowOutflow: big(r.windowOutflow),
    prepaidExcess: big(r.prepaidExcess),
    bump: r.bump as number,
  };
}
const fetchAllocation = (mint: PublicKey) => lpAccount.marketingAllocation.fetch(allocationPda(mint), "confirmed");
const fetchClaim = (mint: PublicKey, claimant: PublicKey) => lpAccount.marketingClaim.fetch(claimPda(mint, claimant), "confirmed");

/* ── the launch mint: Token-2022 with the composite gold hook, initialised client-side in the launch transaction ── */
async function hookedMintIxs(payer: PublicKey, mint: PublicKey, mintAuthority: PublicKey) {
  const space = getMintLen([ExtensionType.TransferHook]);
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  return [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space, lamports, programId: TOKEN_2022_PROGRAM_ID }),
    createInitializeTransferHookInstruction(mint, PublicKey.default, GOLD_ID, TOKEN_2022_PROGRAM_ID),
    createInitializeMintInstruction(mint, DECIMALS, mintAuthority, null, TOKEN_2022_PROGRAM_ID),
  ];
}
type CreateArgs = { marketingBps: number; windowSeconds: number; hourUtc?: number; team?: number; dev?: number; holders?: number; teamWallet?: PublicKey; mode?: number };
/** `create_launch_split` with the marketing arm: the allocation and its vault
 *  are OPTIONAL accounts — passed when marketing_bps > 0, `null` (Anchor's
 *  None, the program id) otherwise. `withAccounts` lets a spec send the wrong
 *  pairing to drive `MarketingAllocationMissing`. With `mode` set the same
 *  accounts and ten args go to `create_launch_split_v2` with the mode byte
 *  appended (0 farmed, 1 founder-curated — 2026-10-17).
 *
 *  ⚠️ TWO LITERAL CALL SITES, ON PURPOSE (review fix, 2026-10-17). This was
 *  one site through `const m = launchpad.methods as any`, and that alias hid
 *  BOTH creates from verify-caller-accounts: an edit dropping
 *  `marketingAllocation: … : null` (Anchor then derives the PDA and sends
 *  Some where None was meant) would not have moved the gate. Each branch is
 *  now `launchpad.methods.<ix>(…).accountsPartial({…})` the scanner reads,
 *  and the gate fails on a `.methods` alias. Keep the two literals equal. */
function createIx(mint: PublicKey, launcher: PublicKey, a: CreateArgs, withAccounts: boolean) {
  const args = [
    { fairLaunch: {} },
    Array(32).fill(0),
    0,
    a.hourUtc ?? 0,
    a.teamWallet ?? team.publicKey,
    a.team ?? 10,
    a.dev ?? 20,
    a.holders ?? 20,
    a.marketingBps,
    a.windowSeconds,
  ] as const;
  if (a.mode === undefined) {
    return launchpad.methods
      .createLaunchSplit(...args)
      .accountsPartial({
        config: lpConfig,
        market: marketPda(mint),
        mint,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        creator: launcher,
        bigRedState: bigRedStatePda(mint),
        goldConfig: goldConfigPda(mint),
        goldVault: goldVaultPda(mint),
        extraAccountMetaList: goldExtraMetasPda(mint),
        launchSplit: splitPda(mint),
        marketingAllocation: withAccounts ? allocationPda(mint) : null,
        marketingVault: withAccounts ? marketingVaultPda(mint) : null,
        goldProgram: GOLD_ID,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .instruction() as Promise<TransactionInstruction>;
  }
  return launchpad.methods
    .createLaunchSplitV2(...args, a.mode)
    .accountsPartial({
      config: lpConfig,
      market: marketPda(mint),
      mint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      goldConfig: goldConfigPda(mint),
      goldVault: goldVaultPda(mint),
      extraAccountMetaList: goldExtraMetasPda(mint),
      launchSplit: splitPda(mint),
      marketingAllocation: withAccounts ? allocationPda(mint) : null,
      marketingVault: withAccounts ? marketingVaultPda(mint) : null,
      goldProgram: GOLD_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}
async function createTx(launcher: Keypair, a: CreateArgs, withAccounts = a.marketingBps > 0) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const ixs = await hookedMintIxs(launcher.publicKey, mint, marketPda(mint));
  ixs.push(await createIx(mint, launcher.publicKey, { hourUtc: farHour(await chainNow()), ...a }, withAccounts));
  const { logs } = await send(ixs, [launcher, mintKp]);
  return { mint, logs };
}
async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}

/* ── the composite hook's accounts ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const rw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
/** The hook's accounts for a transfer of `mint` whose source owner is `source`
 *  and whose destination owner(s) are `dests`, derived locally (no RPC, no
 *  need for the destination ATA to exist yet): the hook program, its
 *  validation account, gold config + vault, the holder rows, the SOURCE
 *  owner's paper-hands row. Order is irrelevant — Token-2022 finds each by key. */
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
/** The STANDARD resolver, for a transfer whose accounts already exist — an
 *  independent check that the list `initialize` wrote has FIVE extras. */
async function withGoldHook(ix: TransactionInstruction, mint: PublicKey, source: PublicKey, destination: PublicKey, owner: PublicKey) {
  const before = ix.keys.length;
  await addExtraAccountMetasForExecute(connection, ix, GOLD_ID, source, mint, destination, owner, 0n, "confirmed");
  assert.equal(ix.keys.length, before + 7, "five extras + the hook program + the validation account");
  return ix;
}
/** What a trade on this split market appends after the hook's accounts. */
// Review 2026-11-01: the team leg is credited to ["fee_vault", team] under the
// launchpad id, never to the wallet (FeeVaultMissing without it).
const splitAndTeam = (mint: PublicKey): Meta[] => [ro(splitPda(mint)), rw(feeVaultPda(team.publicKey, LAUNCHPAD_ID))];

/* ── curve trades on the marketing launch (a 10/20/20 split market) ── */
async function curveBuy(buyer: Keypair, mint: PublicKey, lamports: number) {
  const userToken = await createAssociatedTokenAccountIdempotent(connection, buyer, mint, buyer.publicKey, TX, TOKEN_2022_PROGRAM_ID);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market, "confirmed");
  const { platformTreasury } = await lpAccount.config.fetch(lpConfig, "confirmed");
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(lamports), new BN(1), [])
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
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
  await withGoldHook(ix, mint, vaultTokenPda(mint), userToken, vaultAuthPda(mint));
  for (const k of splitAndTeam(mint)) ix.keys.push(k);
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator); // the dev leg's vault
  return send([ix], [buyer]);
}
async function curveSell(seller: Keypair, mint: PublicKey, tokens: bigint) {
  const userToken = ata(mint, seller.publicKey);
  const market = marketPda(mint);
  const { creator: mktCreator } = await lpAccount.market.fetch(market, "confirmed");
  const { platformTreasury } = await lpAccount.config.fetch(lpConfig, "confirmed");
  const ix: TransactionInstruction = await launchpad.methods
    .sell(new BN(tokens.toString()), new BN(0))
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      user: seller.publicKey,
      userToken,
      treasury: platformTreasury,
      creator: mktCreator,
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  await withGoldHook(ix, mint, userToken, vaultTokenPda(mint), seller.publicKey);
  for (const k of splitAndTeam(mint)) ix.keys.push(k);
  pushFeeVaults(ix, LAUNCHPAD_ID, mktCreator); // the dev leg's vault
  return send([ix], [seller]);
}
/** A plain Token-2022 transfer — NOT through any venue; spl-token resolves the hook's accounts itself. */
async function plainTransfer(mint: PublicKey, from: Keypair, destination: PublicKey, tokens: bigint) {
  const ix = await createTransferCheckedWithTransferHookInstruction(
    connection, ata(mint, from.publicKey), mint, destination, from.publicKey, tokens, DECIMALS, [], "confirmed", TOKEN_2022_PROGRAM_ID
  );
  return send([ix], [from]);
}

/* ── the bolt-on's instructions ── */
const setMarketingAuthority = (signer: Keypair, newAuthority: PublicKey) =>
  launchpad.methods
    .setMarketingAuthority(newAuthority)
    .accountsPartial({
      config: lpConfig,
      authority: signer.publicKey,
      marketingAuthority: marketingAuthorityPda,
      systemProgram: SystemProgram.programId,
    })
    .signers([signer])
    .rpc(TX);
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
/** THE claim since 2026-10-17: `claim_marketing_v2` — v1's twelve accounts
 *  plus the allocation's ["mgate"] and the claimant's ["mmember"] (both may
 *  be absent: open, cleared). Every account named explicitly —
 *  verify-caller-accounts reads the literal, and a spread cannot prove one. */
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
/** The RETIRED v1 door — used only by the spec that pins its refusal. */
async function claimV1Tx(o: { mint: PublicKey; claimant: Keypair; points: bigint; proof: Buffer[] }) {
  const ix: TransactionInstruction = await launchpad.methods
    .claimMarketing(new BN(o.points.toString()), bytesOf(o.proof))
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
    })
    .remainingAccounts(goldHookMetas(o.mint, marketPda(o.mint), [o.claimant.publicKey]))
    .instruction();
  return send([ix], [o.claimant]);
}
/** The founder's switch: set_marketing_mode(expected_version, mode). */
async function setModeTx(signer: Keypair, mint: PublicKey, expectedVersion: number, mode: number) {
  const ix: TransactionInstruction = await launchpad.methods
    .setMarketingMode(expectedVersion, mode)
    .accountsPartial({
      allocation: allocationPda(mint),
      marketingGate: gatePda(mint),
      founder: signer.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return send([ix], [signer]);
}
/** The founder's list: one set_marketing_member per entry, all in ONE
 *  transaction (the dashboard chunks; the gate is created on first use). */
async function setMembersTx(signer: Keypair, mint: PublicKey, entries: { wallet: PublicKey; status: number }[]) {
  const ixs: TransactionInstruction[] = [];
  for (const e of entries) {
    ixs.push(
      await launchpad.methods
        .setMarketingMember(e.wallet, e.status)
        .accountsPartial({
          allocation: allocationPda(mint),
          marketingGate: gatePda(mint),
          marketingMember: memberPda(mint, e.wallet),
          founder: signer.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    );
  }
  return send(ixs, [signer]);
}
/** The founder's own curated publish: publish_curated_snapshot(root, count,
 *  expected_total_claimed). The last arg is the compare-and-swap on the
 *  allocation's total_claimed (review fix, 2026-10-17): omitted, it is read
 *  fresh right before the send — the honest client's figure; a spec passes a
 *  stale one to drive MarketingCuratedClaimsMoved. */
async function publishCuratedTx(signer: Keypair, mint: PublicKey, root: Buffer, participantCount: number, expectedTotalClaimed?: bigint) {
  const expected = expectedTotalClaimed ?? big((await fetchAllocation(mint)).totalClaimed);
  const ix: TransactionInstruction = await launchpad.methods
    .publishCuratedSnapshot(bytes(root), participantCount, new BN(expected.toString()))
    .accountsPartial({ allocation: allocationPda(mint), founder: signer.publicKey })
    .instruction();
  return send([ix], [signer]);
}
const fetchGate = (mint: PublicKey) => lpAccount.marketingGate.fetch(gatePda(mint), "confirmed");
const fetchMember = (mint: PublicKey, wallet: PublicKey) => lpAccount.marketingMember.fetch(memberPda(mint, wallet), "confirmed");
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
    .rpc(TX);
async function payTaxTx(o: { mint: PublicKey; payer: Keypair; excess: bigint; teamToken?: PublicKey | null }) {
  const teamToken = o.teamToken === undefined ? ata(o.mint, team.publicKey) : o.teamToken;
  const ix: TransactionInstruction = await launchpad.methods
    .payPaperHandsTax(new BN(o.excess.toString()))
    .accountsPartial({
      allocation: allocationPda(o.mint),
      market: marketPda(o.mint),
      split: splitPda(o.mint),
      mint: o.mint,
      claim: claimPda(o.mint, o.payer.publicKey),
      payer: o.payer.publicKey,
      payerToken: ata(o.mint, o.payer.publicKey),
      founder: creator.publicKey,
      founderToken: ata(o.mint, creator.publicKey),
      teamToken,
      row: phRowPda(o.mint, o.payer.publicKey),
      goldProgram: GOLD_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(goldHookMetas(o.mint, o.payer.publicKey, [creator.publicKey, team.publicKey]))
    .instruction();
  return send([ix], [o.payer]);
}

/* ═══════════════════════════════════════════════════════════════════════════ */

describe("marketing bolt-on — the airdrop allocation on create_launch_split, the paper-hands rule on the composite hook", () => {
  let mint: PublicKey;
  let launchLogs: string[];
  let launchedAt: number;
  // Trees over the three claimants; C is the one claims are paid against.
  let treeA: ReturnType<typeof buildTree>; // [c1:100, c2:200] — published below the threshold
  let treeC: ReturnType<typeof buildTree>; // [c1:10, c2:20, c3:970] / 1000

  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(authority.publicKey, 10),
      fund(snapshotter.publicKey, 5),
      fund(creator.publicKey, 20),
      fund(team.publicKey, 1),
      fund(c1.publicKey, 10),
      fund(c2.publicKey, 10),
      fund(c3.publicKey, 10),
      fund(rando.publicKey, 10),
      fund(stranger.publicKey, 5),
      ...[k1, k2, k3, w1, w2, w3].map((k) => fund(k.publicKey, 5)),
    ]);
    // The singleton is claimed only when nobody has, with the SHARED authority
    // every suite uses — `set_marketing_authority` is the one instruction in
    // the localnet suite gated on Config.authority (see tests/lib).
    if (!(await exists(lpConfig))) {
      await launchpad.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc(TX);
    }
    const cfg = await lpAccount.config.fetch(lpConfig, "confirmed");
    assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS);
    assert.equal(
      cfg.authority.toBase58(),
      authority.publicKey.toBase58(),
      "the launchpad Config.authority must be the shared localnet key (tests/lib/launchpad-authority.ts): another suite claimed it with a key this file cannot sign for"
    );
    treeA = buildTree([leaf(c1.publicKey, 100n), leaf(c2.publicKey, 200n)]);
    treeC = buildTree([leaf(c1.publicKey, C1_POINTS), leaf(c2.publicKey, C2_POINTS), leaf(c3.publicKey, C3_POINTS)]);
  });

  /* ── merkle convention, off-chain ─────────────────────────────────────── */
  describe("merkle convention (pure)", () => {
    it("reproduces the Rust fixture root byte-for-byte (marketing/merkle.rs)", () => {
      // wallets [1u8;32], [2u8;32], [3u8;32] with 100, 200, 300 points.
      const leaves = [1, 2, 3].map((fill, i) => leaf(new PublicKey(Buffer.alloc(32, fill)), BigInt((i + 1) * 100)));
      const { root, proofs } = buildTree(leaves);
      assert.equal(root.toString("hex"), "da7b734a4f72d188356c8db0ee3ab07671f48fd2e901fc4599be9c9572fddb6e");
      assert.equal(proofs[2].length, 1, "odd promotion: the third leaf's proof is the single level-1 node");
    });
    it("the local paper-hands quote reproduces the spec's worked vectors (free 200 of 1,000; tax 17 on 50 over)", () => {
      const row = { claimed: 1_000n, lastOutflowAt: 0, windowOutflow: 0n, prepaidExcess: 0n };
      assert.equal(quotePaperHandsTax(row, 200n, 1_000).excess, 0n);
      const q = quotePaperHandsTax(row, 250n, 1_000);
      assert.equal(q.excess, 50n);
      assert.equal(q.tax, 17n, "ceil(50 × 0.33) = 17");
      assert.deepEqual(splitTax(1_000n, 10, 20), { team: 200n, holders: 400n, dev: 400n }, "a 10/20/20 split divides a 1,000 tax 200 / 400 / 400");
      assert.deepEqual(splitTax(17n, 10, 20), { team: 3n, holders: 6n, dev: 8n }, "dust to the dev");
      assert.equal(PAPER_HANDS_TAX_BPS, TAX_BPS, "the launchpad's tax rate is the hook's");
    });
  });

  /* ── creation ─────────────────────────────────────────────────────────── */
  describe("create_launch_split with marketing_bps 1000 and a 7-day window", () => {
    it("HAPPY PATH at 10%: the allocation row (178 B, every field), the vault holds 100,000,000 tokens, the curve vault 1e9 × 1e6, authority revoked, MarketingAllocated + LaunchSplitSet", async () => {
      const t0 = await chainNow();
      ({ mint, logs: launchLogs } = await createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: CAMPAIGN_WINDOW_SECONDS }));
      const t1 = await chainNow();
      const info = await connection.getAccountInfo(allocationPda(mint), "confirmed");
      assert.equal(info!.data.length, 178, "MarketingAllocation is 178 bytes");
      assert.ok(info!.owner.equals(LAUNCHPAD_ID), "launchpad-owned: the ledger moved off sigma-marketing");
      const a = await fetchAllocation(mint);
      assert.equal(a.mint.toBase58(), mint.toBase58());
      assert.equal(a.founder.toBase58(), creator.publicKey.toBase58());
      assert.equal(a.allocationBps, MARKETING_BPS);
      assert.equal(big(a.reserved), BigInt(RESERVED));
      launchedAt = Number(a.launchAt.toString());
      assert.isTrue(launchedAt >= t0 && launchedAt <= t1, "launch_at is the create's clock");
      assert.equal(Number(a.claimEnd.toString()), launchedAt + CAMPAIGN_WINDOW_SECONDS, "claim_end = now + the window");
      assert.equal(a.windowSeconds, CAMPAIGN_WINDOW_SECONDS);
      assert.equal(a.walletCapBps, MARKETING_WALLET_CAP_BPS);
      assert.equal(a.thresholdWallets, THRESHOLD_WALLETS);
      assert.equal(a.thresholdWallets, (MARKETING_BPS / 100) * MARKETING_WALLETS_PER_PERCENT, "five wallets per percent");
      assert.isFalse(a.thresholdMet);
      assert.deepEqual(a.snapshotRoot, Array(32).fill(0));
      assert.equal(big(a.totalPoints), 0n);
      assert.equal(a.participantCount, 0);
      assert.equal(a.snapshotVersion, 0);
      assert.equal(big(a.snapshotAt), 0n);
      assert.equal(big(a.totalClaimed), 0n);
      assert.equal(a.claimantCount, 0);
      assert.isFalse(a.settled);
      const [, vaultBump] = PublicKey.findProgramAddressSync([seed("marketing_vault"), mint.toBuffer()], LAUNCHPAD_ID);
      assert.equal(a.vaultBump, vaultBump);
      // The vault: a Token-2022 account the MARKET PDA controls, holding the reserve.
      const vault = await getAccount(connection, marketingVaultPda(mint), "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.equal(vault.owner.toBase58(), marketPda(mint).toBase58(), "the vault's authority is the market PDA — one signer for the CPIs and the moves");
      assert.equal(vault.amount, BigInt(RESERVED));
      assert.equal(vault.amount, BigInt(VAULT_TOKENS) * 10n ** BigInt(DECIMALS), "100,000,000 whole tokens");
      assert.equal(await bal(vaultTokenPda(mint)), BigInt(TOTAL_SUPPLY), "the curve's supply is untouched: the reserve is minted ON TOP");
      const m = await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
      assert.equal(m.supply, BigInt(TOTAL_SUPPLY) + BigInt(RESERVED));
      assert.isNull(m.mintAuthority, "fixed supply forever");
      const s = await lpAccount.launchSplit.fetch(splitPda(mint), "confirmed");
      assert.deepEqual([s.teamBps, s.devBps, s.holdersBps], [10, 20, 20]);
      const ev = oneEvent(launchLogs, "MarketingAllocated", "marketingAllocated");
      assert.equal(ev.mint.toBase58(), mint.toBase58());
      assert.equal(ev.allocationBps, MARKETING_BPS);
      assert.equal(big(ev.reserved), BigInt(RESERVED));
      assert.equal(ev.windowSeconds, CAMPAIGN_WINDOW_SECONDS);
      assert.equal(ev.thresholdWallets, THRESHOLD_WALLETS);
      assert.equal(Number(ev.claimEnd.toString()), launchedAt + CAMPAIGN_WINDOW_SECONDS);
      assert.lengthOf(named(events(launchLogs), "LaunchSplitSet", "launchSplitSet"), 1);
      assert.lengthOf(named(events(launchLogs), "MarketCreated", "marketCreated"), 1);
    });

    it("refuses the slider off its grid: bps 150 (half percents), 2100 (over 20%), 50 (under 1%) → MarketingBpsOutOfRange", async () => {
      for (const marketingBps of [150, 2_100, 50]) {
        await expectFail(createTx(creator, { marketingBps, windowSeconds: CAMPAIGN_WINDOW_SECONDS }), "MarketingBpsOutOfRange", `bps ${marketingBps}`);
      }
      assert.isTrue(MARKETING_MIN_BPS === 100 && MARKETING_MAX_BPS === 2_000, "the grid the refusals are stated against");
    });

    it("refuses a window off its bounds: 86,399 and 1,814,401 → MarketingWindowOutOfRange (24 h and 21 d are the bounds)", async () => {
      await expectFail(createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: MARKETING_MIN_WINDOW_SECONDS - 1 }), "MarketingWindowOutOfRange");
      await expectFail(createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: MARKETING_MAX_WINDOW_SECONDS + 1 }), "MarketingWindowOutOfRange");
    });

    it("the arguments and the accounts agree, or nothing: marketing_bps > 0 with the program id in the allocation slot, and 0 with the accounts passed → MarketingAllocationMissing", async () => {
      await expectFail(createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: CAMPAIGN_WINDOW_SECONDS }, false), "MarketingAllocationMissing", "bps > 0, no accounts");
      await expectFail(createTx(creator, { marketingBps: 0, windowSeconds: 0 }, true), "MarketingAllocationMissing", "bps 0, accounts passed");
    });

    it("create_launch_marketing — the old instruction — is RETIRED: MarketingRetiredUseSplit, before any account is written", async () => {
      const kp = Keypair.generate();
      const ixs = await hookedMintIxs(creator.publicKey, kp.publicKey, marketPda(kp.publicKey));
      ixs.push(
        await launchpad.methods
          .createLaunchMarketing({ fairLaunch: {} }, Array(32).fill(0), 0, MARKETING_BPS)
          .accountsPartial({
            config: lpConfig,
            market: marketPda(kp.publicKey),
            mint: kp.publicKey,
            vaultToken: vaultTokenPda(kp.publicKey),
            vault: vaultAuthPda(kp.publicKey),
            creator: creator.publicKey,
            bigRedState: bigRedStatePda(kp.publicKey),
            marketingConfig: pdaOf([seed("config")], MARKETING_ID),
            marketingAllocation: pdaOf([seed("allocation"), kp.publicKey.toBuffer()], MARKETING_ID),
            marketingVault: pdaOf([seed("marketing_vault"), kp.publicKey.toBuffer()], MARKETING_ID),
            extraAccountMetaList: pdaOf([seed("extra-account-metas"), kp.publicKey.toBuffer()], PAPERHANDS_ID),
            marketingProgram: MARKETING_ID,
            paperhandsProgram: PAPERHANDS_ID,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
            rent: SYSVAR_RENT_PUBKEY,
          })
          .instruction()
      );
      await expectFail(send(ixs, [creator, kp]), "MarketingRetiredUseSplit");
      assert.isFalse(await exists(marketPda(kp.publicKey)), "no market was opened");
    });
  });

  /* ── the curve has to hold SOL before a claimant can sell ─────────────── */
  describe("curve trading on the marketing launch", () => {
    it("a buy with the hook's accounts, the split and the team wallet pays out; the buyer has no paper-hands row", async () => {
      await waitPastSnipeWindow(mint);
      await curveBuy(rando, mint, BUY_LAMPORTS);
      assert.isTrue((await bal(ata(mint, rando.publicKey))) > 0n);
      assert.isFalse(await exists(phRowPda(mint, rando.publicKey)), "a buyer is never measured");
    });
  });

  /* ── authority, snapshot, threshold, claim ────────────────────────────── */
  describe("set_marketing_authority → publish_marketing_snapshot → the threshold → claim_marketing", () => {
    it("set_marketing_authority: a stranger → MarketingUnauthorized; the launchpad Config.authority sets it (41 B row, MarketingAuthoritySet)", async () => {
      await expectFail(setMarketingAuthority(stranger, snapshotter.publicKey), "MarketingUnauthorized");
      assert.isFalse(await exists(marketingAuthorityPda));
      await setMarketingAuthority(authority, snapshotter.publicKey);
      const info = await connection.getAccountInfo(marketingAuthorityPda, "confirmed");
      assert.equal(info!.data.length, 41, "MarketingAuthority is 41 bytes");
      const ma = await lpAccount.marketingAuthority.fetch(marketingAuthorityPda, "confirmed");
      assert.equal(ma.authority.toBase58(), snapshotter.publicKey.toBase58());
    });

    it("claim before any snapshot → MarketingNoSnapshot; settle before claim_end → MarketingSettleNotYetAllowed", async () => {
      await expectFail(claimTx({ mint, claimant: c1, points: 100n, proof: treeA.proofs[0] }), "MarketingNoSnapshot");
      await expectFail(settleTx(mint), "MarketingSettleNotYetAllowed");
    });

    it("publish_marketing_snapshot is the marketing authority's alone (a stranger, and the Config authority itself → MarketingUnauthorized) and refuses a zero root / total / count (MarketingInvalidSnapshot)", async () => {
      await expectFail(publishSnapshot(stranger, mint, treeA.root, 300n, 10), "MarketingUnauthorized");
      await expectFail(publishSnapshot(authority, mint, treeA.root, 300n, 10), "MarketingUnauthorized", "the Config authority delegated; it does not publish");
      await expectFail(publishSnapshot(snapshotter, mint, Buffer.alloc(32, 0), 300n, 10), "MarketingInvalidSnapshot");
      await expectFail(publishSnapshot(snapshotter, mint, treeA.root, 0n, 10), "MarketingInvalidSnapshot");
      await expectFail(publishSnapshot(snapshotter, mint, treeA.root, 300n, 0), "MarketingInvalidSnapshot");
    });

    it("v1 with 49 wallets stores the root but does not latch (threshold_met false); a claim with a valid proof sees MarketingThresholdNotMet", async () => {
      const { logs } = await publishSnapshot(snapshotter, mint, treeA.root, 300n, THRESHOLD_WALLETS - 1);
      const a = await fetchAllocation(mint);
      assert.deepEqual(a.snapshotRoot, bytes(treeA.root));
      assert.equal(big(a.totalPoints), 300n);
      assert.equal(a.participantCount, THRESHOLD_WALLETS - 1);
      assert.equal(a.snapshotVersion, 1);
      assert.isFalse(a.thresholdMet, "49 < 50");
      const ev = oneEvent(logs, "MarketingSnapshotPublished", "marketingSnapshotPublished");
      assert.equal(ev.version, 1);
      assert.isFalse(ev.thresholdMet);
      await expectFail(claimTx({ mint, claimant: c1, points: 100n, proof: treeA.proofs[0] }), "MarketingThresholdNotMet");
      assert.isFalse(await exists(claimPda(mint, c1.publicKey)), "nothing was written");
    });

    it("v2 (tree C, total 1000) with exactly 50 wallets latches threshold_met; a smaller total afterwards → MarketingSnapshotNotMonotonic", async () => {
      const { logs } = await publishSnapshot(snapshotter, mint, treeC.root, POINTS_TOTAL, THRESHOLD_WALLETS);
      const a = await fetchAllocation(mint);
      assert.isTrue(a.thresholdMet, "50 ≥ 50");
      assert.equal(a.snapshotVersion, 2);
      assert.equal(big(a.totalPoints), POINTS_TOTAL);
      assert.isTrue(oneEvent(logs, "MarketingSnapshotPublished", "marketingSnapshotPublished").thresholdMet);
      await expectFail(publishSnapshot(snapshotter, mint, treeC.root, POINTS_TOTAL - 1n, THRESHOLD_WALLETS), "MarketingSnapshotNotMonotonic");
    });

    it("claim_marketing (v1) is RETIRED: c1's valid leaf under the latched tree → MarketingClaimUseV2, before any write (no ['mclaim'], no ['ph'] row, no ATA)", async () => {
      await expectFail(claimV1Tx({ mint, claimant: c1, points: C1_POINTS, proof: treeC.proofs[0] }), "MarketingClaimUseV2");
      assert.isFalse(await exists(claimPda(mint, c1.publicKey)), "the init_if_needed claim row rolled back with the refusal");
      assert.isFalse(await exists(phRowPda(mint, c1.publicKey)));
      assert.isFalse(await exists(ata(mint, c1.publicKey)));
    });

    it("claim refuses a tampered proof, a neighbour's proof, wrong points (MarketingInvalidProof) and zero points (MarketingInvalidPoints)", async () => {
      const good = treeC.proofs[0];
      const tampered = [Buffer.from(good[0].map((b, i) => (i === 0 ? b ^ 1 : b))), ...good.slice(1)];
      await expectFail(claimTx({ mint, claimant: c1, points: C1_POINTS, proof: tampered }), "MarketingInvalidProof");
      await expectFail(claimTx({ mint, claimant: c1, points: C1_POINTS, proof: treeC.proofs[1] }), "MarketingInvalidProof", "c2's proof");
      await expectFail(claimTx({ mint, claimant: c1, points: C1_POINTS + 1n, proof: good }), "MarketingInvalidProof", "the leaf is (wallet, points)");
      await expectFail(claimTx({ mint, claimant: c1, points: 0n, proof: good }), "MarketingInvalidPoints");
      await expectFail(claimTx({ mint, claimant: stranger, points: C1_POINTS, proof: good }), "MarketingInvalidProof", "a wallet not on the board");
    });

    it("c1 claims its 1%: 1e12 into its ATA from the vault; ['mclaim'] (81 B, claimed) and sigma_gold's ['ph', mint, c1] (113 B, claimed, first_claim_at set) both open; claimant_count 1; MarketingClaimed", async () => {
      const vault0 = await bal(marketingVaultPda(mint));
      assert.isFalse(await exists(ata(mint, c1.publicKey)), "fixture: the claimant has never held the coin — the claim creates its ATA");
      const t0 = await chainNow();
      const { logs } = await claimTx({ mint, claimant: c1, points: C1_POINTS, proof: treeC.proofs[0] });
      const t1 = await chainNow();
      assert.equal(await bal(ata(mint, c1.publicKey)), BigInt(C1_TOTAL), "min(1e14 × 10 / 1000, cap 5e12) = 1e12");
      assert.equal(vault0 - (await bal(marketingVaultPda(mint))), BigInt(C1_TOTAL), "the vault debited exactly the claim");
      const claimInfo = await connection.getAccountInfo(claimPda(mint, c1.publicKey), "confirmed");
      assert.equal(claimInfo!.data.length, 81, "MarketingClaim is 81 bytes");
      assert.ok(claimInfo!.owner.equals(LAUNCHPAD_ID));
      const c = await fetchClaim(mint, c1.publicKey);
      assert.equal(c.allocation.toBase58(), allocationPda(mint).toBase58());
      assert.equal(c.claimant.toBase58(), c1.publicKey.toBase58());
      assert.equal(big(c.claimed), BigInt(C1_TOTAL));
      const rowInfo = await connection.getAccountInfo(phRowPda(mint, c1.publicKey), "confirmed");
      assert.equal(rowInfo!.data.length, 113, "PaperHandsRow is 113 bytes");
      assert.ok(rowInfo!.owner.equals(GOLD_ID), "the row is sigma_gold's — the hook's own account");
      const row = await fetchRow(mint, c1.publicKey);
      assert.equal(row.mint.toBase58(), mint.toBase58());
      assert.equal(row.wallet.toBase58(), c1.publicKey.toBase58());
      assert.equal(row.claimed, BigInt(C1_TOTAL), "the hook measures against the claimed total");
      assert.isTrue(row.firstClaimAt >= t0 && row.firstClaimAt <= t1, "first_claim_at is the claim's clock — the 7-day tax period anchors here (O11)");
      assert.isTrue(row.firstClaimAt + TAX_PERIOD_SECONDS > t1, "and the period is running");
      assert.equal(row.lastOutflowAt, 0, "the claim is an inflow: no window opened");
      assert.equal(row.windowOutflow, 0n);
      assert.equal(row.prepaidExcess, 0n);
      const a = await fetchAllocation(mint);
      assert.equal(a.claimantCount, 1);
      assert.equal(big(a.totalClaimed), BigInt(C1_TOTAL));
      const ev = oneEvent(logs, "MarketingClaimed", "marketingClaimed");
      assert.equal(ev.claimant.toBase58(), c1.publicKey.toBase58());
      assert.equal(big(ev.amount), BigInt(C1_TOTAL));
      assert.equal(big(ev.claimedTotal), BigInt(C1_TOTAL), "the WALLET's cumulative — what enroll_allocation received");
      await expectFail(claimTx({ mint, claimant: c1, points: C1_POINTS, proof: treeC.proofs[0] }), "MarketingNothingToClaim", "an immediate re-claim pays nothing more");
    });

    it("c3's 97% share is bound by the 5% wallet cap: 5e12; c2 claims its 2%; claimant_count 3", async () => {
      await claimTx({ mint, claimant: c3, points: C3_POINTS, proof: treeC.proofs[2] });
      assert.equal(await bal(ata(mint, c3.publicKey)), BigInt(CAP), "min(9.7e13, 5e12)");
      assert.equal((await fetchRow(mint, c3.publicKey)).claimed, BigInt(CAP));
      await claimTx({ mint, claimant: c2, points: C2_POINTS, proof: treeC.proofs[1] });
      assert.equal(await bal(ata(mint, c2.publicKey)), 2n * BigInt(C1_TOTAL));
      const a = await fetchAllocation(mint);
      assert.equal(a.claimantCount, 3);
      assert.equal(big(a.totalClaimed), 3n * BigInt(C1_TOTAL) + BigInt(CAP));
    });

    it("the founder cannot claim (MarketingFounderCannotClaim): on the board under tree E with a valid proof, refused on identity before the proof is read; no row", async () => {
      const treeE = buildTree([
        leaf(c1.publicKey, C1_POINTS),
        leaf(c2.publicKey, C2_POINTS),
        leaf(c3.publicKey, C3_POINTS),
        leaf(creator.publicKey, FOUNDER_POINTS),
      ]);
      await publishSnapshot(snapshotter, mint, treeE.root, POINTS_TOTAL + FOUNDER_POINTS, THRESHOLD_WALLETS);
      await expectFail(claimTx({ mint, claimant: creator, points: FOUNDER_POINTS, proof: treeE.proofs[3] }), "MarketingFounderCannotClaim");
      assert.isFalse(await exists(claimPda(mint, creator.publicKey)));
      assert.isFalse(await exists(phRowPda(mint, creator.publicKey)));
      assert.equal((await fetchAllocation(mint)).claimantCount, 3, "still three");
    });

    it("PENDING: SnapshotClosed at claim_end, ClaimsClosed at claim_end + 7 d — the validator cannot move its clock; pinned in marketing/math.rs `claim_timeline_opens_and_closes_on_the_second`");
  });

  /* ── the paper-hands rule, through sigma_gold's execute ───────────────── */
  describe("the paper-hands rule through the composite hook (the value path)", () => {
    it("c1 sells exactly 20% of its claim (2e11) through the curve: passes; the window opens on the row", async () => {
      const row0 = await fetchRow(mint, c1.publicKey);
      assert.equal(freeAmount(row0.claimed), BigInt(C1_FREE));
      await curveSell(c1, mint, BigInt(C1_FREE));
      const now = await chainNow();
      const row = await fetchRow(mint, c1.publicKey);
      assert.equal(row.windowOutflow, BigInt(C1_FREE));
      assert.closeTo(row.lastOutflowAt, now, 30, "the outflow anchored the 24-hour window");
      assert.equal(row.prepaidExcess, 0n);
      assert.equal(await bal(ata(mint, c1.publicKey)), BigInt(C1_TOTAL) - BigInt(C1_FREE));
    });

    it("one more base unit is refused by the HOOK with PaperHandsTaxDue, named in sigma_gold's log; nothing moved, nothing written", async () => {
      const before = await fetchRow(mint, c1.publicKey);
      const held = await bal(ata(mint, c1.publicKey));
      const text = (await expectFail(curveSell(c1, mint, BigInt(TAXED_SELL)), "PaperHandsTaxDue"))!;
      assert.include(text, `Program ${GOLD_ID.toBase58()}`, "the refusal came from sigma_gold, invoked by Token-2022");
      assert.equal(await bal(ata(mint, c1.publicKey)), held, "a refused outflow moves nothing");
      const after = await fetchRow(mint, c1.publicKey);
      assert.equal(after.windowOutflow, before.windowOutflow, "a refused outflow writes nothing");
      assert.equal(after.lastOutflowAt, before.lastOutflowAt, "and does not touch the clock");
    });

    it("quote → pay_paper_hands_tax(excess 1e9): tax 330,000,000 three ways by the split — team ATA +66,000,000, founder ATA +132,000,000, 132,000,000 BURNED (supply drops); the row is granted excess + tax; PaperHandsTaxPaid; then the same sell passes", async () => {
      const amount = BigInt(TAXED_SELL);
      const row0 = await fetchRow(mint, c1.publicKey);
      const q = quotePaperHandsTax(row0, amount, await chainNow());
      assert.equal(q.excess, amount, "the free 20% is spent: the whole sell is excess");
      assert.equal(q.tax, BigInt(TAXED_SELL_TAX));
      const cuts = splitTax(q.tax, 10, 20);
      assert.deepEqual([cuts.team, cuts.dev, cuts.holders], [BigInt(TAX_TEAM), BigInt(TAX_DEV), BigInt(TAX_BURNED)]);
      // The team's token account must exist (any account of the mint the team
      // wallet owns — its ATA); the founder's is created by the payer if needed.
      await createAssociatedTokenAccountIdempotent(connection, wallet, mint, team.publicKey, TX, TOKEN_2022_PROGRAM_ID);
      assert.isFalse(await exists(ata(mint, creator.publicKey)), "fixture: the founder has never held the coin");
      const teamToken = ata(mint, team.publicKey);
      const founderToken = ata(mint, creator.publicKey);
      const team0 = await bal(teamToken);
      const payer0 = await bal(ata(mint, c1.publicKey));
      const supply0 = await supplyOf(mint);
      const { logs } = await payTaxTx({ mint, payer: c1, excess: q.excess });
      assert.equal((await bal(teamToken)) - team0, BigInt(TAX_TEAM), "the team wallet's 10/50 of the tax, in the launch token");
      assert.equal(await bal(founderToken), BigInt(TAX_DEV), "the founder's 20/50");
      assert.equal(supply0 - (await supplyOf(mint)), BigInt(TAX_BURNED), "the holders' 20/50 is BURNED: every holder's share of supply rises");
      assert.equal(payer0 - (await bal(ata(mint, c1.publicKey))), q.tax, "the whole tax left the claimant");
      const ev = oneEvent(logs, "PaperHandsTaxPaid", "paperHandsTaxPaid");
      assert.equal(ev.wallet.toBase58(), c1.publicKey.toBase58());
      assert.deepEqual([big(ev.excess), big(ev.tax), big(ev.team), big(ev.dev), big(ev.burned)], [q.excess, q.tax, BigInt(TAX_TEAM), BigInt(TAX_DEV), BigInt(TAX_BURNED)]);
      const row1 = await fetchRow(mint, c1.publicKey);
      // ⚠️ THE GRANT PREPAYS WHAT THE HOOK WILL MEASURE: the excess plus the
      // two legs that leave the payer by TRANSFER (team, dev). The holders'
      // leg leaves by BURN, which the hook never sees — a grant of
      // `excess + tax` left `tax × holders / 50` of untaxed allowance on the
      // row after every payment (found by this suite, 2026-10-11, fixed).
      assert.equal(row1.prepaidExcess, q.excess + BigInt(TAX_TEAM) + BigInt(TAX_DEV), "the grant covers the excess AND the two measured legs — not the burn");
      assert.equal(row1.windowOutflow, BigInt(C1_FREE) + BigInt(TAX_TEAM) + BigInt(TAX_DEV), "the team and dev legs were measured as outflows; the burned leg was not");

      await curveSell(c1, mint, amount);
      const row2 = await fetchRow(mint, c1.publicKey);
      assert.equal(row2.windowOutflow, BigInt(C1_FREE) + BigInt(TAX_TEAM) + BigInt(TAX_DEV) + amount);
      assert.equal(row2.prepaidExcess, q.excess + BigInt(TAX_TEAM) + BigInt(TAX_DEV), "needed == prepaid: spent exactly");
    });

    it("after the taxed sell the row has NO slack: one more unit is refused by the hook (PaperHandsTaxDue), and the mirror quotes it as excess 1 / tax 1", async () => {
      const row = await fetchRow(mint, c1.publicKey);
      const slack = row.prepaidExcess - (row.windowOutflow - freeAmount(row.claimed));
      assert.equal(slack, 0n, "the allowance was spent to the unit: nothing of the burned leg survives");
      const now = await chainNow();
      const q = quotePaperHandsTax(row, 1n, now);
      assert.equal(q.excess, 1n);
      assert.equal(q.tax, 1n);
      // c2 has an ATA already (its claim created it): a plain transfer there.
      await expectFail(plainTransfer(mint, c1, ata(mint, c2.publicKey), 1n), "PaperHandsTaxDue");
      await expectFail(curveSell(c1, mint, 1n), "PaperHandsTaxDue", "the venue path says the same");
    });

    it("c3 (capped at 5e12, free 1e12): a plain transfer_checked of the free amount + 1 is refused; exactly the free amount passes; a second unit is refused — the rule follows the wallet, not the venue", async () => {
      const dest = ata(mint, c2.publicKey);
      await expectFail(plainTransfer(mint, c3, dest, BigInt(C3_FREE) + 1n), "PaperHandsTaxDue");
      await plainTransfer(mint, c3, dest, BigInt(C3_FREE));
      const row = await fetchRow(mint, c3.publicKey);
      assert.equal(row.windowOutflow, BigInt(C3_FREE));
      await expectFail(plainTransfer(mint, c3, dest, 1n), "PaperHandsTaxDue");
    });

    it("pay_paper_hands_tax: a wallet that never claimed → MarketingNotAClaimant; the founder likewise; excess 0 → MarketingNothingDue; without the team's token account → TeamWalletMissing", async () => {
      await createAssociatedTokenAccountIdempotent(connection, wallet, mint, rando.publicKey, TX, TOKEN_2022_PROGRAM_ID);
      await expectFail(payTaxTx({ mint, payer: rando, excess: 1_000n }), "MarketingNotAClaimant");
      await expectFail(payTaxTx({ mint, payer: creator, excess: 1_000n }), "MarketingNotAClaimant", "the founder never holds a claim");
      await expectFail(payTaxTx({ mint, payer: c2, excess: 0n }), "MarketingNothingDue");
      await expectFail(payTaxTx({ mint, payer: c2, excess: 1_000n, teamToken: null }), "TeamWalletMissing", "team_bps > 0: the team's account is required whatever this tax floors to");
    });

    it("a wallet that never claimed sells half its bag at once, freely (no row, nothing measured)", async () => {
      // Half, not all: the claimants' tokens were minted ON TOP of the curve's
      // supply, so the curve's SOL cannot pay out every token ever issued —
      // the last seller out is short by what the claimants extracted. Half is
      // well past the 20% a measured wallet would be held to.
      const held = await bal(ata(mint, rando.publicKey));
      assert.isTrue(held > 0n);
      await curveSell(rando, mint, held / 2n);
      assert.equal(await bal(ata(mint, rando.publicKey)), held - held / 2n);
      assert.isFalse(await exists(phRowPda(mint, rando.publicKey)));
    });

    it("PENDING: the 24 h window reset (a sell 24 h after the last outflow is free again) and the tax period's end 7 d after first_claim_at — the validator cannot move its clock; pinned in sigma-gold paperhands.rs `window_resets_at_24h_and_not_at_23h59m`, `the_window_runs_from_the_last_outflow_not_the_first`, `period_end_is_inclusive`");
  });

  /* ── settle ───────────────────────────────────────────────────────────── */
  describe("settle_marketing", () => {
    it("with the threshold met, before claim_end + 7 d → MarketingSettleNotYetAllowed (claim_end itself is 7 d away)", async () => {
      const a = await fetchAllocation(mint);
      assert.isTrue(a.thresholdMet);
      assert.isTrue(Number(a.claimEnd.toString()) > (await chainNow()), "fixture: claim_end is in the future");
      assert.equal(MARKETING_CLAIM_GRACE_SECONDS, 7 * 86_400, "the grace the met path waits out");
      await expectFail(settleTx(mint), "MarketingSettleNotYetAllowed");
      assert.isFalse((await fetchAllocation(mint)).settled);
    });

    it("a second fixture with the threshold UNMET, before claim_end → MarketingSettleNotYetAllowed too (the unmet burn waits for claim_end, which is ≥ 24 h away)", async () => {
      const second = await createTx(creator, { marketingBps: 100, windowSeconds: MARKETING_MIN_WINDOW_SECONDS });
      const a0 = await fetchAllocation(second.mint);
      assert.equal(a0.thresholdWallets, 5, "1% → five wallets");
      await publishSnapshot(snapshotter, second.mint, treeA.root, 300n, 4);
      const a = await fetchAllocation(second.mint);
      assert.isFalse(a.thresholdMet, "4 < 5");
      await expectFail(settleTx(second.mint), "MarketingSettleNotYetAllowed");
      assert.equal(await bal(marketingVaultPda(second.mint)), BigInt(RESERVED) / 10n, "1% of the supply still in the vault");
    });

    it("PENDING: after claim_end with the threshold unmet the WHOLE vault burns and settled = true; after claim_end + 7 d with it met the remainder burns; a second settle → MarketingAlreadySettled — the validator cannot move its clock; pinned in marketing/math.rs `claim_timeline_opens_and_closes_on_the_second`, `the_timeline_holds_at_both_window_ends` (the predicate `settle_allowed` calls)");
  });

  /* ── founder-curated (founder, 2026-10-17) ─────────────────────────────── */
  // "you assign specific wallets slices of the percentage directly, no
  // farming, no points, no threshold". create_launch_split_v2 with
  // marketing_mode 1: threshold 0, cap 10,000; the founder publishes its own
  // slices (bps of SUPPLY over total_points = allocation_bps), so every
  // entitlement is exactly the slice of the billion.
  describe("founder-curated — create_launch_split_v2 with marketing_mode 1, publish_curated_snapshot", () => {
    let curated: PublicKey;
    let treeK1: ReturnType<typeof buildTree>; // [k1 600, k2 250, k3 100]
    let treeK2: ReturnType<typeof buildTree>; // [k1 600, k2 300, k3 100] — k2 raised
    let treeK3: ReturnType<typeof buildTree>; // [k1 600, k2 300, k3 50, founder 50]

    before(() => {
      treeK1 = buildTree([leaf(k1.publicKey, K1_SLICE), leaf(k2.publicKey, K2_SLICE), leaf(k3.publicKey, K3_SLICE)]);
      treeK2 = buildTree([leaf(k1.publicKey, K1_SLICE), leaf(k2.publicKey, K2_RAISED), leaf(k3.publicKey, K3_SLICE)]);
      treeK3 = buildTree([leaf(k1.publicKey, K1_SLICE), leaf(k2.publicKey, K2_RAISED), leaf(k3.publicKey, K3_CUT), leaf(creator.publicKey, FOUNDER_SLICE)]);
    });

    it("HAPPY PATH CURATED at 10%: threshold_wallets 0, wallet_cap_bps 10,000, MarketingAllocated.threshold_wallets 0; the same 1e14 bucket, vault and supply as the farmed row", async () => {
      const created = await createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: CURATED_WINDOW_SECONDS, mode: MARKETING_MODE_CURATED });
      curated = created.mint;
      const info = await connection.getAccountInfo(allocationPda(curated), "confirmed");
      assert.equal(info!.data.length, 178, "the layout did not move: curated ⇔ threshold 0");
      const a = await fetchAllocation(curated);
      assert.equal(a.thresholdWallets, 0, "no threshold");
      assert.equal(a.walletCapBps, MARKETING_CURATED_WALLET_CAP_BPS, "a slice is paid whole");
      assert.equal(big(a.reserved), BigInt(RESERVED));
      assert.equal(a.windowSeconds, CURATED_WINDOW_SECONDS);
      assert.isFalse(a.thresholdMet, "the latch is the first publish's");
      assert.equal(await bal(marketingVaultPda(curated)), BigInt(RESERVED));
      assert.equal(await supplyOf(curated), BigInt(TOTAL_SUPPLY) + BigInt(RESERVED));
      const ev = oneEvent(created.logs, "MarketingAllocated", "marketingAllocated");
      assert.equal(ev.thresholdWallets, 0, "the event carries the curated threshold — the fill set it before the emit");
    });

    it("the mode byte: 2 → MarketingModeInvalid; curated with marketing_bps 0 → MarketingModeInvalid; v2 with mode 0 is the farmed fill (50 / 500)", async () => {
      await expectFail(createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: CAMPAIGN_WINDOW_SECONDS, mode: 2 }), "MarketingModeInvalid", "a mode off the roster");
      await expectFail(createTx(creator, { marketingBps: 0, windowSeconds: 0, mode: MARKETING_MODE_CURATED }), "MarketingModeInvalid", "nothing to curate");
      const farmed = await createTx(creator, { marketingBps: MARKETING_BPS, windowSeconds: CAMPAIGN_WINDOW_SECONDS, mode: MARKETING_MODE_FARMED });
      const a = await fetchAllocation(farmed.mint);
      assert.deepEqual([a.thresholdWallets, a.walletCapBps], [THRESHOLD_WALLETS, MARKETING_WALLET_CAP_BPS]);
    });

    it("the marketing authority cannot publish a curated allocation (MarketingCuratedFounderPublish); a stranger cannot publish its slices (MarketingUnauthorized); a zero root or count → MarketingInvalidSnapshot; a claim before the founder publishes → MarketingNoSnapshot", async () => {
      await expectFail(publishSnapshot(snapshotter, curated, treeK1.root, BigInt(MARKETING_BPS), 3), "MarketingCuratedFounderPublish");
      await expectFail(publishCuratedTx(stranger, curated, treeK1.root, 3), "MarketingUnauthorized");
      await expectFail(publishCuratedTx(creator, curated, Buffer.alloc(32, 0), 3), "MarketingInvalidSnapshot");
      await expectFail(publishCuratedTx(creator, curated, treeK1.root, 0), "MarketingInvalidSnapshot");
      await expectFail(claimTx({ mint: curated, claimant: k1, points: K1_SLICE, proof: treeK1.proofs[0] }), "MarketingNoSnapshot");
    });

    it("publish_curated_snapshot on a FARMED allocation → MarketingNotCurated", async () => {
      await expectFail(publishCuratedTx(creator, mint, treeC.root, 3), "MarketingNotCurated");
    });

    it("the founder publishes its slices: total_points = allocation_bps (1,000), the threshold (0) latches on the first publish, version 1", async () => {
      const { logs } = await publishCuratedTx(creator, curated, treeK1.root, 3);
      const a = await fetchAllocation(curated);
      assert.deepEqual(a.snapshotRoot, bytes(treeK1.root));
      assert.equal(big(a.totalPoints), BigInt(MARKETING_BPS), "the denominator is the allocation's bps, fixed");
      assert.equal(a.participantCount, 3);
      assert.equal(a.snapshotVersion, 1);
      assert.isTrue(a.thresholdMet, "no threshold: 3 ≥ 0");
      assert.isTrue(oneEvent(logs, "MarketingSnapshotPublished", "marketingSnapshotPublished").thresholdMet);
    });

    it("k1's 60%-of-the-allocation slice is paid EXACTLY: 6e13 = 6% of supply — the 5% cap does not bind; claimant_count 1", async () => {
      await claimTx({ mint: curated, claimant: k1, points: K1_SLICE, proof: treeK1.proofs[0] });
      assert.equal(await bal(ata(curated, k1.publicKey)), BigInt(K1_PAID));
      assert.equal(BigInt(K1_PAID), K1_SLICE * BigInt(BP_OF_SUPPLY), "the slice of the billion, no dust");
      const a = await fetchAllocation(curated);
      assert.equal(a.claimantCount, 1);
      assert.equal(big(a.totalClaimed), BigInt(K1_PAID));
      assert.equal((await fetchRow(curated, k1.publicKey)).claimed, BigInt(K1_PAID), "the hook measures k1 at its whole slice");
    });

    // THE COMPARE-AND-SWAP (review fix, 2026-10-17). The founder's plan reads
    // the claims and total_claimed in one pass; a claim landing under the
    // still-live root before the publish lands makes that plan stale (the
    // "never undercut a claim" rule was checked without it), so the program
    // refuses it rather than publish slices the last claims could not be paid
    // from. The client re-reads and re-plans (useSigma: CURATED_CLAIMS_MOVED).
    it("a claim that lands between the founder's read and the publish → MarketingCuratedClaimsMoved (6102): nothing written; the slices stay at v1", async () => {
      const read = big((await fetchAllocation(curated)).totalClaimed);
      assert.equal(read, BigInt(K1_PAID), "the founder's plan read k1's 6e13");
      // k2 claims its 2.5% under v1 while the founder's wallet prompt is open.
      await claimTx({ mint: curated, claimant: k2, points: K2_SLICE, proof: treeK1.proofs[1] });
      assert.equal(await bal(ata(curated, k2.publicKey)), K2_SLICE * BigInt(BP_OF_SUPPLY));
      await expectFail(publishCuratedTx(creator, curated, treeK2.root, 3, read), "MarketingCuratedClaimsMoved", "planned before k2's claim");
      const a = await fetchAllocation(curated);
      assert.equal(a.snapshotVersion, 1, "the refused publish wrote nothing");
      assert.deepEqual(a.snapshotRoot, bytes(treeK1.root));
      assert.equal(big(a.totalClaimed), read + K2_SLICE * BigInt(BP_OF_SUPPLY), "total_claimed only grows — which is what makes equality a proof");
      // A figure AHEAD of the chain is refused too: the check is equality.
      await expectFail(publishCuratedTx(creator, curated, treeK2.root, 3, big(a.totalClaimed) + 1n), "MarketingCuratedClaimsMoved");
    });

    it("the re-read figure publishes: a republish raises k2's slice (250 → 300): the denominator stays 1,000, k2 (paid 2.5e13 above) is paid the 5e12 delta; k1's re-claim pays nothing more", async () => {
      await publishCuratedTx(creator, curated, treeK2.root, 3);
      const a = await fetchAllocation(curated);
      assert.equal(a.snapshotVersion, 2);
      assert.equal(big(a.totalPoints), BigInt(MARKETING_BPS), "monotonic on equality — every curated publish has the same denominator");
      await claimTx({ mint: curated, claimant: k2, points: K2_RAISED, proof: treeK2.proofs[1] });
      assert.equal(await bal(ata(curated, k2.publicKey)), K2_RAISED * BigInt(BP_OF_SUPPLY), "the raised slice, whole");
      await expectFail(claimTx({ mint: curated, claimant: k1, points: K1_SLICE, proof: treeK2.proofs[0] }), "MarketingNothingToClaim");
    });

    it("the founder on its own slice list is still refused (MarketingFounderCannotClaim), on identity, with a valid proof", async () => {
      await publishCuratedTx(creator, curated, treeK3.root, 4);
      await expectFail(claimTx({ mint: curated, claimant: creator, points: FOUNDER_SLICE, proof: treeK3.proofs[3] }), "MarketingFounderCannotClaim");
      assert.isFalse(await exists(claimPda(curated, creator.publicKey)));
    });

    it("the paper-hands rule is unchanged for a curated claimant: k1 moves exactly its free 20% (1.2e13); one unit more is refused by the hook (PaperHandsTaxDue)", async () => {
      const dest = ata(curated, k2.publicKey);
      await plainTransfer(curated, k1, dest, BigInt(K1_FREE));
      assert.equal((await fetchRow(curated, k1.publicKey)).windowOutflow, BigInt(K1_FREE));
      await expectFail(plainTransfer(curated, k1, dest, 1n), "PaperHandsTaxDue");
    });

    it("settle with a published (latched) snapshot before claim_end + 7 d → MarketingSettleNotYetAllowed: the publish put it on the met path", async () => {
      await expectFail(settleTx(curated), "MarketingSettleNotYetAllowed");
      assert.isFalse((await fetchAllocation(curated)).settled);
    });

    it("a curated allocation has no switch and no list: set_marketing_mode and set_marketing_member → MarketingGateCurated, nothing created", async () => {
      await expectFail(setModeTx(creator, curated, 0, MARKETING_GATE_WHITELIST), "MarketingGateCurated");
      await expectFail(setMembersTx(creator, curated, [{ wallet: k1.publicKey, status: MARKETING_MEMBER_REMOVED }]), "MarketingGateCurated");
      assert.isFalse(await exists(gatePda(curated)));
      assert.isFalse(await exists(memberPda(curated, k1.publicKey)));
    });

    it("PENDING: a curated allocation never published burns whole at claim_end — the validator cannot move its clock; pinned in marketing/math.rs `claim_timeline_opens_and_closes_on_the_second` (settle_allowed's unmet arm)");
  });

  /* ── the founder's list on chain (founder, 2026-10-17) ─────────────────── */
  // "only dashboard-approved wallets participate; the dashboard manages the
  // list and the contract enforces it on-chain". A 1% farmed allocation
  // (threshold 5), the board [w1, w2, w3] at 100 points each.
  describe("Open ↔ Whitelist — set_marketing_mode, set_marketing_member, enforced by claim_marketing_v2", () => {
    let wm: PublicKey;
    let treeW: ReturnType<typeof buildTree>;

    before(async () => {
      ({ mint: wm } = await createTx(creator, { marketingBps: MARKETING_MIN_BPS, windowSeconds: CAMPAIGN_WINDOW_SECONDS }));
      treeW = buildTree([leaf(w1.publicKey, W_POINTS), leaf(w2.publicKey, W_POINTS), leaf(w3.publicKey, W_POINTS)]);
      await publishSnapshot(snapshotter, wm, treeW.root, 3n * W_POINTS, W_COUNT);
      assert.isTrue((await fetchAllocation(wm)).thresholdMet, "fixture: 5 ≥ 5 at 1%");
      await createAssociatedTokenAccountIdempotent(connection, wallet, wm, team.publicKey, TX, TOKEN_2022_PROGRAM_ID);
    });

    it("only the allocation's founder writes the switch or the list: a stranger → MarketingUnauthorized; nothing created", async () => {
      await expectFail(setModeTx(stranger, wm, 0, MARKETING_GATE_WHITELIST), "MarketingUnauthorized");
      await expectFail(setMembersTx(stranger, wm, [{ wallet: w1.publicKey, status: MARKETING_MEMBER_APPROVED }]), "MarketingUnauthorized");
      assert.isFalse(await exists(gatePda(wm)), "absent ⇔ open, version 0");
    });

    it("set_marketing_mode is compare-and-swap (expected 1 on an absent gate → MarketingGateStale); a mode off the roster → MarketingModeInvalid; whitelist with zero approved → MarketingWhitelistEmpty", async () => {
      await expectFail(setModeTx(creator, wm, 1, MARKETING_GATE_WHITELIST), "MarketingGateStale");
      await expectFail(setModeTx(creator, wm, 0, 2), "MarketingModeInvalid");
      await expectFail(setModeTx(creator, wm, 0, MARKETING_GATE_WHITELIST), "MarketingWhitelistEmpty");
      assert.isFalse(await exists(gatePda(wm)), "every refusal rolled the init_if_needed back");
    });

    it("set_marketing_member refuses the founder's own key (MarketingFounderCannotClaim) and a status off the roster (MarketingModeInvalid)", async () => {
      await expectFail(setMembersTx(creator, wm, [{ wallet: creator.publicKey, status: MARKETING_MEMBER_APPROVED }]), "MarketingFounderCannotClaim");
      await expectFail(setMembersTx(creator, wm, [{ wallet: w1.publicKey, status: 3 }]), "MarketingModeInvalid");
    });

    it("the founder approves w1 and w2 in ONE transaction: the gate is created OPEN at version 0 with approved_count 2; each member is 82 B, approved; two MarketingMemberSet", async () => {
      const { logs } = await setMembersTx(creator, wm, [
        { wallet: w1.publicKey, status: MARKETING_MEMBER_APPROVED },
        { wallet: w2.publicKey, status: MARKETING_MEMBER_APPROVED },
      ]);
      const gInfo = await connection.getAccountInfo(gatePda(wm), "confirmed");
      assert.equal(gInfo!.data.length, 58, "MarketingGate is 58 bytes");
      const g = await fetchGate(wm);
      assert.equal(g.allocation.toBase58(), allocationPda(wm).toBase58());
      assert.deepEqual([g.mode, g.approvedCount, g.version], [MARKETING_GATE_OPEN, 2, 0], "a member write never bumps the version");
      const mInfo = await connection.getAccountInfo(memberPda(wm, w1.publicKey), "confirmed");
      assert.equal(mInfo!.data.length, 82, "MarketingMember is 82 bytes");
      const m = await fetchMember(wm, w1.publicKey);
      assert.equal(m.wallet.toBase58(), w1.publicKey.toBase58());
      assert.equal(m.status, MARKETING_MEMBER_APPROVED);
      assert.lengthOf(named(events(logs), "MarketingMemberSet", "marketingMemberSet"), 2);
    });

    it("whitelist (expected 0 → version 1, MarketingModeSet); a second flip naming version 0 → MarketingGateStale; w1 claims; w3 (never listed) → MarketingNotWhitelisted", async () => {
      const { logs } = await setModeTx(creator, wm, 0, MARKETING_GATE_WHITELIST);
      const ev = oneEvent(logs, "MarketingModeSet", "marketingModeSet");
      assert.deepEqual([ev.mode, ev.version, ev.approvedCount], [MARKETING_GATE_WHITELIST, 1, 2]);
      assert.deepEqual([(await fetchGate(wm)).mode, (await fetchGate(wm)).version], [MARKETING_GATE_WHITELIST, 1]);
      await expectFail(setModeTx(creator, wm, 0, MARKETING_GATE_OPEN), "MarketingGateStale", "two tabs cannot both land a flip");
      await claimTx({ mint: wm, claimant: w1, points: W_POINTS, proof: treeW.proofs[0] });
      assert.equal(await bal(ata(wm, w1.publicKey)), BigInt(W_PAID));
      await expectFail(claimTx({ mint: wm, claimant: w3, points: W_POINTS, proof: treeW.proofs[2] }), "MarketingNotWhitelisted");
      assert.isFalse(await exists(claimPda(wm, w3.publicKey)));
    });

    it("w2 removed in whitelist mode → MarketingMemberRemoved (named as a removal); approved_count 1", async () => {
      await setMembersTx(creator, wm, [{ wallet: w2.publicKey, status: MARKETING_MEMBER_REMOVED }]);
      assert.equal((await fetchGate(wm)).approvedCount, 1);
      await expectFail(claimTx({ mint: wm, claimant: w2, points: W_POINTS, proof: treeW.proofs[1] }), "MarketingMemberRemoved");
    });

    it("back to Open (expected 1 → version 2): w2, still REMOVED, is refused in Open too (MarketingMemberRemoved — the prune is on chain and immediate); w3 (cleared) claims", async () => {
      await setModeTx(creator, wm, 1, MARKETING_GATE_OPEN);
      assert.deepEqual([(await fetchGate(wm)).mode, (await fetchGate(wm)).version], [MARKETING_GATE_OPEN, 2]);
      await expectFail(claimTx({ mint: wm, claimant: w2, points: W_POINTS, proof: treeW.proofs[1] }), "MarketingMemberRemoved");
      await claimTx({ mint: wm, claimant: w3, points: W_POINTS, proof: treeW.proofs[2] });
      assert.equal(await bal(ata(wm, w3.publicKey)), BigInt(W_PAID));
    });

    it("CLEARED restores (the Open-mode undo): w2 claims; approved_count stays exact (removed → cleared moves nothing)", async () => {
      await setMembersTx(creator, wm, [{ wallet: w2.publicKey, status: MARKETING_MEMBER_CLEARED }]);
      assert.equal((await fetchMember(wm, w2.publicKey)).status, MARKETING_MEMBER_CLEARED);
      assert.equal((await fetchGate(wm)).approvedCount, 1);
      await claimTx({ mint: wm, claimant: w2, points: W_POINTS, proof: treeW.proofs[1] });
      assert.equal(await bal(ata(wm, w2.publicKey)), BigInt(W_PAID));
      assert.equal((await fetchAllocation(wm)).claimantCount, 3);
    });

    it("approved_count is exact through approve / re-approve / remove / clear: w3 approved → 2, re-approved → 2, w1 removed → 1, w3 cleared → 0", async () => {
      await setMembersTx(creator, wm, [{ wallet: w3.publicKey, status: MARKETING_MEMBER_APPROVED }]);
      assert.equal((await fetchGate(wm)).approvedCount, 2);
      await setMembersTx(creator, wm, [{ wallet: w3.publicKey, status: MARKETING_MEMBER_APPROVED }]);
      assert.equal((await fetchGate(wm)).approvedCount, 2, "a rewrite does not double-count");
      await setMembersTx(creator, wm, [{ wallet: w1.publicKey, status: MARKETING_MEMBER_REMOVED }]);
      assert.equal((await fetchGate(wm)).approvedCount, 1);
      await setMembersTx(creator, wm, [{ wallet: w3.publicKey, status: MARKETING_MEMBER_CLEARED }]);
      assert.equal((await fetchGate(wm)).approvedCount, 0);
      assert.equal((await fetchGate(wm)).version, 2, "member writes never moved the version");
    });

    it("a REMOVED wallet that claimed earlier keeps what it claimed and can still pay its paper-hands tax (pay_paper_hands_tax never reads the gate or the member)", async () => {
      assert.equal((await fetchMember(wm, w1.publicKey)).status, MARKETING_MEMBER_REMOVED, "fixture: w1 is removed");
      const held = await bal(ata(wm, w1.publicKey));
      const tax = taxFor(MEMBER_EXCESS);
      const { logs } = await payTaxTx({ mint: wm, payer: w1, excess: MEMBER_EXCESS });
      assert.equal(held - (await bal(ata(wm, w1.publicKey))), tax, "the whole tax left the removed claimant");
      assert.equal(big(oneEvent(logs, "PaperHandsTaxPaid", "paperHandsTaxPaid").tax), tax);
      assert.equal((await fetchClaim(wm, w1.publicKey)).claimed.toString(), String(W_PAID), "its claim stands: no clawback exists");
    });

    it("PENDING: both writes refuse MarketingSnapshotClosed from claim_end (the list freezes with the snapshot) — the validator cannot move its clock; the predicate is marketing/math.rs `snapshot_open`, pinned by `claim_timeline_opens_and_closes_on_the_second`");
  });
});
