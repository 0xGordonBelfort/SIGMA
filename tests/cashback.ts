/**
 * Cashback — docs/TOKEN_CONTRACTS_SPEC.md §1.1, the Solana launchpad half.
 *
 * A binary fork locked at creation: the creator either keeps their leg or
 * redirects it to traders. On a Cashback market the CREATOR leg — the whole
 * 50 bps, or the 40 beside a named partner's 10 (§1.6: the slice is taken
 * first) — is paid back to the trader who paid it. PUSH shape, the Gold-hour
 * precedent: on a buy the leg is simply never charged, on a sell it rides out
 * with the proceeds. Sigma's 60 and the LP's 20 are a plain market's to the
 * lamport, held in protocol_fee_reserve / lp_fee_reserve exactly as before.
 *
 * The kind is the EXISTENCE of ["cashback", mint] on the launchpad, read from
 * the REMAINING accounts of buy / sell / buy_v2 / sell_v2 (no named slot moved
 * — the program is deployed and append-only). Omission is the omitter's own
 * loss: a trade sent without the config pays the creator as a plain market
 * would, and this file pins that contract too, so it cannot be mistaken for a
 * leak later.
 *
 * Run alone:  LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/cashback.ts
 * (or inside the full `npm run test:anchor`). Uses the gold.ts shape: IDLs are
 * loaded from target/idl, never anchor.workspace, and the Config singleton is
 * claimed only if nobody has, so the file runs first, last or alone.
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
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  mintTo,
} from "@solana/spl-token";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";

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

// The id is read out of the IDL the build wrote — never pasted.
const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const launchpadIdl = loadIdl("sigma_launchpad");
const dexIdl = loadIdl("sigma_dex");
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const dex = new anchor.Program(dexIdl as anchor.Idl, provider);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const DEX_ID = new PublicKey(dexIdl.address);
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;
const dexAccount = dex.account as unknown as Fetchable;

/* ── program constants (scripts/verify-test-constants.ts pins each to its source) ── */
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const REFERRAL_FEE_BPS = 10; // mirrors sigma-launchpad::REFERRAL_FEE_BPS
const LP_FEE_BPS = 20; // mirrors sigma-launchpad::LP_FEE_BPS
const TREASURY_FEE_BPS = 60; // mirrors sigma-launchpad::TREASURY_FEE_BPS
const BPS = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const QUOTE_DECIMALS = 9; // mirrors sigma-launchpad::QUOTE_DECIMALS_SUPPORTED
const DEFAULT_DEX_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
const STD_CREATOR_FEE_BPS = 40; // mirrors sigma-dex::STD_CREATOR_FEE_BPS
const STD_REFERRAL_FEE_BPS = 10; // mirrors sigma-dex::STD_REFERRAL_FEE_BPS
const STD_HOUSE_FEE_BPS = 60; // mirrors sigma-dex::STD_HOUSE_FEE_BPS

/* ── fixture numbers ── */
const SOL_IN = 10_000_000_000n; // local — 10 SOL: a 130,000,000-lamport fee that divides by every leg
const QUOTE_IN = 100_000_000n; // local — 0.1 units at 9dp: fee 1,300,000 → 500,000 · 100,000 · 200,000 · 600,000
const CU_LIMIT = 400_000; // local — comfortably above the plain-SPL buy/sell paths
const GRADUATION_BUY_LAMPORTS = 10_000_000_000n; // local — 10 SOL per step toward the graduation threshold
const GRADUATION_STEPS = 9; // local — 9 × ~9.87 SOL net clears the 85 SOL threshold with room
const AMM_SWAP_LAMPORTS = 1_000_000_000n; // local — 1 SOL: fee 13,000,000 → creator 5,000,000 · house 6,000,000 · lp 2,000,000

/* ── PDA helpers (mirror the program's seeds and src/lib/solana/programs.ts) ── */
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, LAUNCHPAD_ID)[0];
const lpConfig = pda([seed("config")]);
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()]);
const vaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()]);
const vaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")]);
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()]);
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()]);
const bigRedQuoteVaultPda = (mint: PublicKey) => pda([seed("bigred_vault"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()]);
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) =>
  pda([seed("contribution"), market.toBuffer(), user.toBuffer()]);
const referralPda = (mint: PublicKey) => pda([seed("referral"), mint.toBuffer()]);
/** ["cashback", mint] — the whole flag. Its EXISTENCE is "this launch is Cashback". */
const cashbackConfigPda = (mint: PublicKey) => pda([seed("cashback"), mint.toBuffer()]);
// sigma-dex
const dexPda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, DEX_ID)[0];
const dexConfig = dexPda([seed("config")]);
const poolPda = (mint: PublicKey) => dexPda([seed("pool"), mint.toBuffer()]);
const lpMintPda = (mint: PublicKey) => dexPda([seed("lp_mint"), mint.toBuffer()]);
const poolQuotePda = (mint: PublicKey) => dexPda([seed("pool_quote"), mint.toBuffer()]);

/* ── actors ── */
const authority = Keypair.generate(); // Config.authority when this file claims the singleton
let platformTreasury = Keypair.generate().publicKey; // reconciled against the config in before()
let dexTreasury = Keypair.generate().publicKey; // likewise, against the DEX config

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
const big = (v: BN | number | bigint) => BigInt(v.toString());
const lamportsOf = async (addr: PublicKey) => BigInt(await connection.getBalance(addr, "confirmed"));
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const ataOf = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
async function tokenBal(addr: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed")).amount;
  } catch {
    return 0n;
  }
}

/** One transaction, signers[0] paying the fee. Returns the fee the validator
 *  charged and the log lines, so balance assertions are exact and events are
 *  decoded from what the program REPORTED, not only what it moved. */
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
/** Anchor's EventParser has reported names in both spellings across versions. */
const named = (evs: { name: string; data: any }[], snake: string, camel: string) =>
  evs.filter((e) => e.name === snake || e.name === camel);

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

/* ── fee math, mirrored from split_trade_fee / curve::fee_cut ── */
const feeOf = (amount: bigint) => (amount * BigInt(TRADE_FEE_BPS)) / BigInt(BPS);
function legsOf(fee: bigint) {
  const leg = (bps: number) => (fee * BigInt(bps)) / BigInt(TRADE_FEE_BPS);
  const creator = leg(CREATOR_FEE_BPS);
  const referral = leg(REFERRAL_FEE_BPS);
  const lp = leg(LP_FEE_BPS);
  return { creator, referral, lp, treasury: fee - creator - lp };
}

/* ── launches ── */
function createLaunchCashbackIx(mint: PublicKey, launcher: PublicKey, mode: any = { fairLaunch: {} }, delaySeconds = 0) {
  return launchpad.methods
    .createLaunchCashback(mode, Array(32).fill(0), delaySeconds)
    .accountsPartial({
      config: lpConfig,
      market: marketPda(mint),
      mint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      creator: launcher,
      bigRedState: bigRedStatePda(mint),
      cashbackConfig: cashbackConfigPda(mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .instruction() as Promise<TransactionInstruction>;
}
async function createLaunchCashback(creator: Keypair) {
  const mintKp = Keypair.generate();
  const ix = await createLaunchCashbackIx(mintKp.publicKey, creator.publicKey);
  const { logs } = await send([ix], [creator, mintKp]);
  return { mint: mintKp.publicKey, logs };
}
/** The plain control: `create_launch`, byte-for-byte what every client sent before this file. */
async function createLaunch(creator: Keypair) {
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0), 0)
    .accountsPartial({
      config: lpConfig,
      market: marketPda(mint),
      mint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      creator: creator.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([creator, mintKp])
    .rpc(TX);
  return mint;
}
async function setLaunchReferral(creator: Keypair, mint: PublicKey, partner: PublicKey) {
  return launchpad.methods
    .setLaunchReferral(partner)
    .accountsPartial({
      market: marketPda(mint),
      launchReferral: referralPda(mint),
      creator: creator.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([creator])
    .rpc(TX);
}
async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) < opensAt + SNIPE_FEE_WINDOW_SECONDS + 1) {
    await new Promise((r) => setTimeout(r, 250));
  }
}

/* ── the remaining accounts a trade appends ── */
type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
/** What a Cashback trade appends, mirroring programs.ts `cashbackKeys`: the
 *  config, read-only — and, unless the referral pair is already on the wire,
 *  the canonical ["referral", mint] address, the referral STATE the program
 *  pays the cashback against (hidden → a plain trade, never a refusal). */
const cashbackRemaining = (mint: PublicKey, referralPresented = false): Meta[] => [
  { pubkey: cashbackConfigPda(mint), isSigner: false, isWritable: false },
  ...(referralPresented ? [] : [{ pubkey: referralPda(mint), isSigner: false, isWritable: false }]),
];
/** The referral address alone — the state without the config. */
const referralProofOnly = (mint: PublicKey): Meta[] => [{ pubkey: referralPda(mint), isSigner: false, isWritable: false }];
const referralRemaining = (mint: PublicKey, dest: PublicKey): Meta[] => [
  { pubkey: referralPda(mint), isSigner: false, isWritable: false },
  { pubkey: dest, isSigner: false, isWritable: true },
];

/* ── trades (SOL market) ── */
async function ensureAta(owner: Keypair, mint: PublicKey) {
  return createAssociatedTokenAccountIdempotent(connection, owner, mint, owner.publicKey, TX);
}
async function buy(buyer: Keypair, mint: PublicKey, solIn: bigint, remaining: Meta[] = [], o: { bigRedVault?: PublicKey | null } = {}) {
  const market = marketPda(mint);
  const { creator } = await lpAccount.market.fetch(market, "confirmed");
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(solIn.toString()), new BN(0), [])
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      user: buyer.publicKey,
      userToken: ataOf(mint, buyer.publicKey),
      treasury: platformTreasury,
      creator,
      contribution: contributionPda(market, buyer.publicKey),
      bigRedVault: o.bigRedVault === undefined ? bigRedVaultPda(mint) : o.bigRedVault,
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .remainingAccounts(remaining)
    .instruction();
  return send([ix], [buyer]);
}
async function sell(seller: Keypair, mint: PublicKey, tokensIn: bigint, remaining: Meta[] = [], o: { bigRedVault?: PublicKey | null } = {}) {
  const market = marketPda(mint);
  const { creator } = await lpAccount.market.fetch(market, "confirmed");
  const ix: TransactionInstruction = await launchpad.methods
    .sell(new BN(tokensIn.toString()), new BN(0))
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      user: seller.publicKey,
      userToken: ataOf(mint, seller.publicKey),
      treasury: platformTreasury,
      creator,
      bigRedVault: o.bigRedVault === undefined ? bigRedVaultPda(mint) : o.bigRedVault,
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .remainingAccounts(remaining)
    .instruction();
  return send([ix], [seller]);
}
/** Sigma's and the LP legs are HELD during bonding — observable only here. */
async function reserves(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  return { protocol: big(m.protocolFeeReserve), lp: big(m.lpFeeReserve), realSol: big(m.realSolReserves) };
}

/* ── one-time program config ── */
before(async () => {
  await Promise.all([fund(wallet.publicKey, 100), fund(authority.publicKey, 5)]);
  if (!(await exists(lpConfig))) {
    await launchpad.methods
      .initializeConfig(authority.publicKey, platformTreasury, TRADE_FEE_BPS, 0)
      .accountsPartial({ config: lpConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
      .rpc(TX);
  }
  const cfg = await lpAccount.config.fetch(lpConfig, "confirmed");
  assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps the legs are stated against");
  platformTreasury = cfg.platformTreasury;
  if (!(await exists(dexConfig))) {
    await dex.methods
      .initializeConfig(authority.publicKey, dexTreasury, DEFAULT_DEX_FEE_BPS)
      .accountsPartial({ config: dexConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
      .rpc(TX);
  }
  dexTreasury = (await dexAccount.config.fetch(dexConfig, "confirmed")).treasury;
});

describe("cashback — the creator leg, paid back to the trader who paid it (SOL market)", () => {
  const creator = Keypair.generate();
  const buyer = Keypair.generate();
  let mint: PublicKey;
  let launchLogs: string[];

  before(async () => {
    await Promise.all([fund(creator.publicKey, 5), fund(buyer.publicKey, 80)]);
    ({ mint, logs: launchLogs } = await createLaunchCashback(creator));
    await ensureAta(buyer, mint); // its own transaction, BEFORE any balance is read
    await waitPastSnipeWindow(mint);
  });

  it("create_launch_cashback opens a plain market plus the ['cashback', mint] config, and says so", async () => {
    const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
    assert.equal(m.creator.toBase58(), creator.publicKey.toBase58());
    assert.equal(m.mint.toBase58(), mint.toBase58());
    const cfg = await lpAccount.cashbackConfig.fetch(cashbackConfigPda(mint), "confirmed");
    assert.equal(cfg.mint.toBase58(), mint.toBase58(), "the config names its mint");
    const [, bump] = PublicKey.findProgramAddressSync([seed("cashback"), mint.toBuffer()], LAUNCHPAD_ID);
    assert.equal(cfg.bump, bump, "and stores the bump the trade path re-derives from");
    assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed")).enabled, "Big Red is off");
    const evs = events(launchLogs);
    assert.lengthOf(named(evs, "MarketCreated", "marketCreated"), 1, "the indexer's one source of truth for a new market");
    const launched = named(evs, "CashbackLaunched", "cashbackLaunched");
    assert.lengthOf(launched, 1, "and the kind, as its own event");
    assert.equal(launched[0].data.mint.toBase58(), mint.toBase58());
    assert.equal(launched[0].data.creator.toBase58(), creator.publicKey.toBase58());
  });

  it("a BUY with the config: the buyer is never charged the creator leg; creator 0; Sigma 60 and LP 20 held exactly", async () => {
    const creator0 = await lamportsOf(creator.publicKey);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const contribution0 = await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey));
    const r0 = await reserves(mint);

    const { fee: txFee, logs } = await buy(buyer, mint, SOL_IN, cashbackRemaining(mint));

    const fee = feeOf(SOL_IN);
    const legs = legsOf(fee);
    const r1 = await reserves(mint);
    // ⚠️ LITERAL LAMPORTS on the one trade size that divides exactly: the
    // published figures, not the mirror's.
    assert.equal(legs.creator.toString(), "50000000", "fixture: the creator leg of a 10 SOL trade");
    assert.equal((r1.realSol - r0.realSol).toString(), (SOL_IN - fee).toString(), "the curve received sol_in minus the whole 1.30% — the fill is priced on the FULL fee");
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60%, untouched by the kind");
    assert.equal((r1.lp - r0.lp).toString(), "20000000", "the liquidity leg's 0.20%, untouched");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator was paid nothing");
    const contributionRent = (await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey))) - contribution0;
    assert.isTrue(contributionRent > 0n, "the first buy created the Contribution row");
    assert.equal(
      buyer0 - (await lamportsOf(buyer.publicKey)),
      SOL_IN - legs.creator + txFee + contributionRent,
      "the buyer was debited sol_in MINUS the creator leg: the leg never left their wallet"
    );
    const evs = events(logs);
    const accrued = named(evs, "CashbackAccrued", "cashbackAccrued");
    assert.lengthOf(accrued, 1);
    assert.equal(accrued[0].data.trader.toBase58(), buyer.publicKey.toBase58());
    assert.equal(big(accrued[0].data.amount).toString(), "50000000", "the event carries the leg itself");
    const trade = named(evs, "TradeEvent", "tradeEvent");
    assert.lengthOf(trade, 1);
    assert.equal(big(trade[0].data.solAmount).toString(), (SOL_IN - legs.creator).toString(), "TradeEvent.sol_amount is what was ACTUALLY taken");
  });

  it("a SELL with the config: the seller receives gross − fee + the creator leg; creator 0; Sigma and LP held", async () => {
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    assert.isTrue(held > 0n, "the trader must hold tokens to sell");
    const creator0 = await lamportsOf(creator.publicKey);
    const seller0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);

    const { fee: txFee, logs } = await sell(buyer, mint, held / 2n, cashbackRemaining(mint));

    const r1 = await reserves(mint);
    // The gross is the program's own counter — see tests/launch-referral.ts.
    const gross = r0.realSol - r1.realSol;
    assert.isTrue(gross > 0n, "the sell must have consumed reserves");
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator was paid nothing on the exit either");
    assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + txFee, gross - fee + legs.creator, "gross − fee + the leg, to the lamport");
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString(), "Sigma's leg on the exit, untouched");
    assert.equal((r1.lp - r0.lp).toString(), legs.lp.toString(), "the LP leg on the exit, untouched");
    const evs = events(logs);
    const accrued = named(evs, "CashbackAccrued", "cashbackAccrued");
    assert.lengthOf(accrued, 1);
    assert.equal(big(accrued[0].data.amount).toString(), legs.creator.toString());
    const trade = named(evs, "TradeEvent", "tradeEvent");
    assert.lengthOf(trade, 1);
    assert.equal(big(trade[0].data.solAmount).toString(), (gross - fee + legs.creator).toString(), "TradeEvent.sol_amount is what the seller ACTUALLY received — the leg included");
  });

  it("the config WITHOUT the referral state is a PLAIN trade, never a refusal: the creator is paid the whole 50, no rebate — buy and sell; the state alone is plain too", async () => {
    // The referral is optional (founder): hiding its state costs the trader the
    // rebate and nobody else anything — the creator is paid as on any market
    // whose partner was left out. A trader cannot gain by hiding it.
    const legs = legsOf(feeOf(SOL_IN));
    let creator0 = await lamportsOf(creator.publicKey);
    let buyer0 = await lamportsOf(buyer.publicKey);
    const b = await buy(buyer, mint, SOL_IN, cashbackRemaining(mint, true));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), legs.creator.toString(), "buy, config alone: the creator received the whole 50");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN + b.fee, "and the buyer paid sol_in in full — no rebate");
    assert.lengthOf(named(events(b.logs), "CashbackAccrued", "cashbackAccrued"), 0, "nothing reported as paid back");
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    assert.isTrue(held > 0n);
    creator0 = await lamportsOf(creator.publicKey);
    const seller0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);
    const s = await sell(buyer, mint, held / 4n, cashbackRemaining(mint, true));
    const gross = r0.realSol - (await reserves(mint)).realSol;
    const sLegs = legsOf(feeOf(gross));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), sLegs.creator.toString(), "sell, config alone: the creator received the exit leg");
    assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + s.fee, gross - feeOf(gross), "the seller received gross − the whole fee — no rebate");
    assert.lengthOf(named(events(s.logs), "CashbackAccrued", "cashbackAccrued"), 0);
    // The state without the config: the probe sees no config — plain as well.
    creator0 = await lamportsOf(creator.publicKey);
    const { logs } = await buy(buyer, mint, SOL_IN, referralProofOnly(mint));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), legs.creator.toString(), "the state alone buys nothing: the creator received the whole 50");
    assert.lengthOf(named(events(logs), "CashbackAccrued", "cashbackAccrued"), 0);
  });

  it("OMISSION is the omitter's own loss: a buy WITHOUT the config pays the creator the leg, exactly as a plain market", async () => {
    const creator0 = await lamportsOf(creator.publicKey);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const { fee: txFee, logs } = await buy(buyer, mint, SOL_IN); // no remaining accounts
    const legs = legsOf(feeOf(SOL_IN));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), legs.creator.toString(), "the creator received the whole 50");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN + txFee, "the buyer paid sol_in in full (the Contribution row already existed)");
    assert.lengthOf(named(events(logs), "CashbackAccrued", "cashbackAccrued"), 0, "and nothing was reported as paid back");
  });

  it("a config that belongs to ANOTHER Cashback market is ignored (stored mint mismatch): plain behaviour, not a leak", async () => {
    const other = Keypair.generate();
    await fund(other.publicKey, 5);
    const { mint: otherMint } = await createLaunchCashback(other);
    const creator0 = await lamportsOf(creator.publicKey);
    await buy(buyer, mint, SOL_IN, cashbackRemaining(otherMint));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), legsOf(feeOf(SOL_IN)).creator.toString(), "the stranger's config bought nothing");
  });

  it("configure_big_red(enabled) with the config passed is refused CashbackMarket (D1); without it the flag is inert — the next buy still pays the trader", async () => {
    const configureBigRedIx = () =>
      launchpad.methods
        .configureBigRed(true, 5_000, new BN(0))
        .accountsPartial({
          market: marketPda(mint),
          bigRedVault: bigRedVaultPda(mint),
          bigRedState: bigRedStatePda(mint),
          creator: creator.publicKey,
          systemProgram: SystemProgram.programId,
        });
    await expectFail(
      configureBigRedIx().remainingAccounts(cashbackRemaining(mint)).signers([creator]).rpc(TX),
      "CashbackMarket"
    );
    assert.isFalse((await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed")).enabled);

    await configureBigRedIx().signers([creator]).rpc(TX);
    assert.isTrue((await lpAccount.bigRedState.fetch(bigRedStatePda(mint), "confirmed")).enabled, "the flag is on — the struct cannot see the config without a wire change");
    const br0 = await lamportsOf(bigRedVaultPda(mint));
    const creator0 = await lamportsOf(creator.publicKey);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const { fee: txFee } = await buy(buyer, mint, SOL_IN, cashbackRemaining(mint));
    const legs = legsOf(feeOf(SOL_IN));
    assert.equal(await lamportsOf(bigRedVaultPda(mint)), br0, "Big Red's vault did not accrue: the kind took the leg first (D1)");
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)), SOL_IN - legs.creator + txFee, "the trader still kept the leg");
    // The flag flipped on by omission demands NO vault on a Cashback trade:
    // the kind decides the leg BEFORE the creator's destination is resolved,
    // so a trade that passes no Big Red vault at all is not bricked
    // (BigRedVaultMissing) — it simply keeps the leg, buy and sell alike.
    const buyer1 = await lamportsOf(buyer.publicKey);
    const { fee: f2 } = await buy(buyer, mint, SOL_IN, cashbackRemaining(mint), { bigRedVault: null });
    assert.equal(buyer1 - (await lamportsOf(buyer.publicKey)), SOL_IN - legs.creator + f2, "a buy with NO vault passed succeeds and keeps the leg");
    const held = await tokenBal(ataOf(mint, buyer.publicKey));
    const r0 = await reserves(mint);
    const seller0 = await lamportsOf(buyer.publicKey);
    const { fee: f3 } = await sell(buyer, mint, held / 4n, cashbackRemaining(mint), { bigRedVault: null });
    const gross = r0.realSol - (await reserves(mint)).realSol;
    assert.equal((await lamportsOf(buyer.publicKey)) - seller0 + f3, gross - feeOf(gross) + legsOf(feeOf(gross)).creator, "a sell with NO vault passed: gross − fee + the leg");
    assert.equal(await lamportsOf(bigRedVaultPda(mint)), br0, "and Big Red's vault still saw nothing");
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    await launchpad.methods
      .configureBigRed(false, 0, new BN(0))
      .accountsPartial({ market: marketPda(mint), bigRedVault: bigRedVaultPda(mint), bigRedState: bigRedStatePda(mint), creator: creator.publicKey, systemProgram: SystemProgram.programId })
      .signers([creator])
      .rpc(TX);
  });

  it("a fixed-raise presale cannot be a Cashback launch", async () => {
    const mintKp = Keypair.generate();
    const ix = await createLaunchCashbackIx(mintKp.publicKey, creator.publicKey, { presaleFixed: {} });
    await expectFail(send([ix], [creator, mintKp]), "CashbackPresaleFixedUnsupported");
  });
});

describe("cashback — with a launch referral the partner's 10 is taken first, the trader gets the 40 (§1.6)", () => {
  const creator = Keypair.generate();
  const partner = Keypair.generate();
  const trader = Keypair.generate();
  let mint: PublicKey;

  before(async () => {
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(trader.publicKey, 40)]);
    ({ mint } = await createLaunchCashback(creator));
    await setLaunchReferral(creator, mint, partner.publicKey);
    await ensureAta(trader, mint);
    await waitPastSnipeWindow(mint);
  });

  it("a referred BUY: partner 10,000,000 · trader keeps 40,000,000 · creator 0 · Sigma 60,000,000 · LP 20,000,000", async () => {
    const creator0 = await lamportsOf(creator.publicKey);
    const partner0 = await lamportsOf(partner.publicKey);
    const trader0 = await lamportsOf(trader.publicKey);
    const contribution0 = await lamportsOf(contributionPda(marketPda(mint), trader.publicKey));
    const r0 = await reserves(mint);
    const { fee: txFee, logs } = await buy(trader, mint, SOL_IN, [...referralRemaining(mint, partner.publicKey), ...cashbackRemaining(mint, true)]);
    const r1 = await reserves(mint);
    const contributionRent = (await lamportsOf(contributionPda(marketPda(mint), trader.publicKey))) - contribution0;
    assert.equal(((await lamportsOf(partner.publicKey)) - partner0).toString(), "10000000", "the partner's 0.10%, taken first");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator: nothing");
    assert.equal(trader0 - (await lamportsOf(trader.publicKey)), SOL_IN - 40_000_000n + txFee + contributionRent, "the trader kept the remaining 0.40%");
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000");
    assert.equal((r1.lp - r0.lp).toString(), "20000000");
    const accrued = named(events(logs), "CashbackAccrued", "cashbackAccrued");
    assert.equal(big(accrued[0].data.amount).toString(), "40000000", "the event carries the 40, not the 50");
  });

  it("a referred SELL: partner 10 bps of the exit fee · trader gets gross − fee + 40 bps · creator 0", async () => {
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    const creator0 = await lamportsOf(creator.publicKey);
    const partner0 = await lamportsOf(partner.publicKey);
    const trader0 = await lamportsOf(trader.publicKey);
    const r0 = await reserves(mint);
    const { fee: txFee } = await sell(trader, mint, held / 2n, [...referralRemaining(mint, partner.publicKey), ...cashbackRemaining(mint, true)]);
    const r1 = await reserves(mint);
    const gross = r0.realSol - r1.realSol;
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    assert.equal(((await lamportsOf(partner.publicKey)) - partner0).toString(), legs.referral.toString());
    assert.equal(await lamportsOf(creator.publicKey), creator0);
    assert.equal((await lamportsOf(trader.publicKey)) - trader0 + txFee, gross - fee + (legs.creator - legs.referral), "gross − fee + the 40");
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString());
  });
});

describe("cashback — with a partner on the curve: the slice can reach nobody but the partner, and hiding the state is a plain trade", () => {
  const creator = Keypair.generate();
  const partner = Keypair.generate();
  const trader = Keypair.generate();
  let mint: PublicKey;

  before(async () => {
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(trader.publicKey, 40)]);
    ({ mint } = await createLaunchCashback(creator));
    await setLaunchReferral(creator, mint, partner.publicKey);
    await ensureAta(trader, mint);
    await waitPastSnipeWindow(mint);
  });

  it("the PDA without the partner's wallet is ReferralWalletMismatch (§1.6, as on any kind); the config without the PDA is a PLAIN trade — creator 50, trader no rebate; the full pair pays partner 10 / trader 40", async () => {
    const legs = legsOf(feeOf(SOL_IN));
    const partner0 = await lamportsOf(partner.publicKey);
    let creator0 = await lamportsOf(creator.publicKey);
    await expectFail(buy(trader, mint, SOL_IN, [...referralProofOnly(mint), ...cashbackRemaining(mint, true)]), "ReferralWalletMismatch", "PDA, no wallet");
    assert.equal(await lamportsOf(partner.publicKey), partner0, "nothing reached the partner on the refusal");
    const trader0 = await lamportsOf(trader.publicKey);
    const contribution0 = await lamportsOf(contributionPda(marketPda(mint), trader.publicKey));
    const { fee: txFee, logs } = await buy(trader, mint, SOL_IN, cashbackRemaining(mint, true));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), legs.creator.toString(), "config, no PDA: the creator received the whole 50 — the trader hid the partner and gained nothing");
    assert.equal(await lamportsOf(partner.publicKey), partner0, "the partner was not paid (the §1.6 omission every kind has)");
    // The trader's FIRST buy on this market also funds their Contribution row.
    const contributionRent = (await lamportsOf(contributionPda(marketPda(mint), trader.publicKey))) - contribution0;
    assert.isTrue(contributionRent > 0n, "fixture: the first buy created the Contribution row");
    assert.equal(trader0 - (await lamportsOf(trader.publicKey)), SOL_IN + txFee + contributionRent, "and the trader paid sol_in in full (plus the row's rent) — no rebate");
    assert.lengthOf(named(events(logs), "CashbackAccrued", "cashbackAccrued"), 0);
    creator0 = await lamportsOf(creator.publicKey);
    const t1 = await lamportsOf(trader.publicKey);
    const full = await buy(trader, mint, SOL_IN, [...referralRemaining(mint, partner.publicKey), ...cashbackRemaining(mint, true)]);
    assert.equal(((await lamportsOf(partner.publicKey)) - partner0).toString(), legs.referral.toString(), "the pair presented: the partner's 10");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "creator 0");
    assert.equal(t1 - (await lamportsOf(trader.publicKey)), SOL_IN - (legs.creator - legs.referral) + full.fee, "the trader kept the 40");
  });
});

describe("cashback — a plain market is unaffected, even when a client passes the would-be config address", () => {
  it("the PDA does not exist, so the probe sees nothing and the creator is paid", async () => {
    const creator = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(buyer.publicKey, 20)]);
    const mint = await createLaunch(creator);
    await ensureAta(buyer, mint);
    await waitPastSnipeWindow(mint);
    assert.isFalse(await exists(cashbackConfigPda(mint)), "fixture: no config was ever created for a plain launch");
    const creator0 = await lamportsOf(creator.publicKey);
    const { logs } = await buy(buyer, mint, SOL_IN, cashbackRemaining(mint));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), legsOf(feeOf(SOL_IN)).creator.toString());
    assert.lengthOf(named(events(logs), "CashbackAccrued", "cashbackAccrued"), 0);
  });
});

describe("cashback — a pair-asset market pays the trader back in the pair asset (buy_v2 / sell_v2)", () => {
  const creator = Keypair.generate();
  const trader = Keypair.generate();
  let mint: PublicKey;
  let quoteMint: PublicKey;
  let traderQuote: PublicKey;
  let creatorQuote: PublicKey;

  async function quoteAta(owner: PublicKey) {
    return createAssociatedTokenAccountIdempotent(connection, wallet, quoteMint, owner, TX);
  }
  function v2Accounts(user: PublicKey, userQuote: PublicKey) {
    return {
      config: lpConfig,
      market: marketPda(mint),
      quoteConfig: quoteConfigPda(mint),
      mint,
      quoteMint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      quoteVault: quoteVaultPda(mint),
      bigRedQuoteVault: bigRedQuoteVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      user,
      userToken: ataOf(mint, user),
      userQuote,
      creator: creator.publicKey,
      creatorQuote,
      tokenProgram: TOKEN_PROGRAM_ID,
      quoteTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    };
  }

  before(async () => {
    await Promise.all([fund(creator.publicKey, 20), fund(trader.publicKey, 20)]);
    quoteMint = await createMint(connection, wallet, wallet.publicKey, null, QUOTE_DECIMALS, undefined, TX);
    ({ mint } = await createLaunchCashback(creator));
    // Named as the market's quote asset before any trade — a Cashback market
    // takes a pair asset exactly as a plain one does.
    await launchpad.methods
      .initQuoteConfig()
      .accountsPartial({
        market: marketPda(mint),
        quoteMint,
        quoteConfig: quoteConfigPda(mint),
        quoteVault: quoteVaultPda(mint),
        bigRedQuoteVault: bigRedQuoteVaultPda(mint),
        bigRedVault: bigRedVaultPda(mint),
        creator: creator.publicKey,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc(TX);
    traderQuote = await quoteAta(trader.publicKey);
    creatorQuote = await quoteAta(creator.publicKey);
    await createAssociatedTokenAccountIdempotent(connection, wallet, mint, trader.publicKey, TX);
    await mintTo(connection, wallet, quoteMint, traderQuote, wallet.publicKey, 10_000_000_000, [], TX);
    await waitPastSnipeWindow(mint);
  });

  it("buy_v2 with the config: the trader's quote account is debited quote_in minus the leg; creator_quote unchanged; Sigma and LP held", async () => {
    const t0 = await tokenBal(traderQuote);
    const c0 = await tokenBal(creatorQuote);
    const r0 = await reserves(mint);
    const ix: TransactionInstruction = await launchpad.methods
      .buyV2(new BN(QUOTE_IN.toString()), new BN(0))
      .accountsPartial(v2Accounts(trader.publicKey, traderQuote))
      .remainingAccounts(cashbackRemaining(mint))
      .instruction();
    const { logs } = await send([ix], [trader]);
    const legs = legsOf(feeOf(QUOTE_IN));
    assert.equal(legs.creator, 500_000n, "fixture: the published 0.50% of 100,000,000 raw");
    assert.equal(t0 - (await tokenBal(traderQuote)), QUOTE_IN - legs.creator, "quote_in minus the creator leg — the units never left the trader");
    assert.equal(await tokenBal(creatorQuote), c0, "the creator's quote account did not move");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString(), "Sigma's 0.60% of the pair asset, untouched");
    assert.equal((r1.lp - r0.lp).toString(), legs.lp.toString());
    const evs = events(logs);
    const accrued = named(evs, "CashbackAccrued", "cashbackAccrued");
    assert.equal(big(accrued[0].data.amount), legs.creator);
    const trade = named(evs, "TradeEvent", "tradeEvent");
    assert.equal(big(trade[0].data.solAmount), QUOTE_IN - legs.creator, "TradeEvent.sol_amount is net of the leg never charged");
  });

  it("sell_v2 with the config: the trader's quote account is credited quote_out PLUS the leg; creator_quote unchanged", async () => {
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(held > 0n);
    const t0 = await tokenBal(traderQuote);
    const c0 = await tokenBal(creatorQuote);
    const r0 = await reserves(mint);
    const ix: TransactionInstruction = await launchpad.methods
      .sellV2(new BN((held / 2n).toString()), new BN(0))
      .accountsPartial(v2Accounts(trader.publicKey, traderQuote))
      .remainingAccounts(cashbackRemaining(mint))
      .instruction();
    const { logs } = await send([ix], [trader]);
    const r1 = await reserves(mint);
    const gross = r0.realSol - r1.realSol;
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    assert.equal((await tokenBal(traderQuote)) - t0, gross - fee + legs.creator, "gross − fee + the leg, in the pair asset");
    assert.equal(await tokenBal(creatorQuote), c0, "the creator's quote account did not move on the exit either");
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString());
    assert.equal(big(named(events(logs), "CashbackAccrued", "cashbackAccrued")[0].data.amount), legs.creator);
  });
});

/* ── the DEX, after graduation ── */
/** graduate → init_pool → migrate on a legacy-SPL SOL market — tests/big-red.ts's path. */
async function graduateAndMigrate(payer: Keypair, m: PublicKey) {
  const market = marketPda(m);
  await launchpad.methods
    .graduate()
    .accountsPartial({
      config: lpConfig, market, treasury: platformTreasury, signer: payer.publicKey,
      marketQuoteVault: null, treasuryQuote: null, quoteMint: null, quoteTokenProgram: null,
    })
    .signers([payer])
    .rpc(TX);
  const p = poolPda(m);
  const poolToken = getAssociatedTokenAddressSync(m, p, true);
  await dex.methods
    .initPool()
    .accountsPartial({
      config: dexConfig, pool: p, tokenMint: m, lpMint: lpMintPda(m), poolToken,
      payer: payer.publicKey, tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([payer])
    .rpc(TX);
  await launchpad.methods
    .migrate()
    .accountsPartial({
      config: lpConfig, market, mint: m, vault: vaultAuthPda(m), vaultToken: vaultTokenPda(m),
      dexProgram: DEX_ID, dexConfig, pool: p, poolToken, tokenProgram: TOKEN_PROGRAM_ID,
      marketQuoteVault: null, poolQuoteVault: null, quoteMint: null, quoteTokenProgram: null,
      payer: wallet.publicKey, systemProgram: SystemProgram.programId,
    })
    .rpc(TX);
  return p;
}
/** One graduated pool's identity, for the AMM helpers below. `referrer` is the
 *  NAMED `Swap::referrer` slot — null unless a spec fills it. */
type DexCtx = { mint: PublicKey; pool: PublicKey; creator: PublicKey; referrer: PublicKey | null };
function swapAccountsFor(c: DexCtx, user: PublicKey) {
  const { mint, pool } = c;
  return {
    config: dexConfig,
    pool,
    tokenMint: mint,
    poolToken: getAssociatedTokenAddressSync(mint, pool, true),
    user,
    userToken: ataOf(mint, user),
    treasury: dexTreasury,
    creator: c.creator,
    referrer: c.referrer,
    tokenProgram: TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
    poolQuote: poolQuotePda(mint),
    poolQuoteVault: null,
    quoteMint: null,
    userQuote: null,
    treasuryQuote: null,
    creatorQuote: null,
    referrerQuote: null,
    quoteTokenProgram: null,
  };
}
async function ammSwapOn(c: DexCtx, user: Keypair, amountIn: bigint, solToToken: boolean, remaining: Meta[] = []) {
  const ix: TransactionInstruction = await dex.methods
    .swap(new BN(amountIn.toString()), new BN(0), solToToken)
    .accountsPartial(swapAccountsFor(c, user.publicKey))
    .remainingAccounts(remaining)
    .instruction();
  return send([ix], [user]);
}
function dexEvents(logs: string[]): { name: string; data: any }[] {
  return logs
    .filter((l) => l.startsWith("Program data: "))
    .map((l) => dex.coder.events.decode(l.slice("Program data: ".length)))
    .filter((e): e is NonNullable<typeof e> => !!e)
    .map((e) => ({ name: e.name, data: e.data }));
}
const dexField = (d: any, snake: string): bigint => big(d[snake] ?? d[snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase())]);
/** compute_fees on a creator-bearing STD pool with NO payable team wallet: the
 *  10 bps slice folds back into the creator leg, so creator = 40 + 10. */
function dexLegsOf(amount: bigint) {
  const bps = (b: number) => (amount * BigInt(b)) / BigInt(BPS);
  const total = bps(DEFAULT_DEX_FEE_BPS);
  const creator = bps(STD_CREATOR_FEE_BPS) + bps(STD_REFERRAL_FEE_BPS);
  const house = bps(STD_HOUSE_FEE_BPS);
  return { total, creator, house, lp: total - creator - house };
}

describe("cashback — after graduation the DEX pays the trader back the same leg (sigma_dex append)", () => {
  const creator = Keypair.generate();
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  let mint: PublicKey;
  let pool: PublicKey;

  const ammSwap = (user: Keypair, amountIn: bigint, solToToken: boolean, remaining: Meta[] = []) =>
    ammSwapOn({ mint, pool, creator: creator.publicKey, referrer: null }, user, amountIn, solToToken, remaining);

  before(async () => {
    await Promise.all([fund(creator.publicKey, 5), fund(graduator.publicKey, 120), fund(trader.publicKey, 20)]);
    ({ mint } = await createLaunchCashback(creator));
    await ensureAta(graduator, mint);
    await ensureAta(trader, mint);
    await waitPastSnipeWindow(mint);
    // Carry the curve to its threshold with the config passed on every step —
    // the graduator is paid back the leg each time, which is the point.
    for (let i = 0; i < GRADUATION_STEPS; i++) await buy(graduator, mint, GRADUATION_BUY_LAMPORTS, cashbackRemaining(mint));
    pool = await graduateAndMigrate(graduator, mint);
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    assert.isTrue(p.graduated, "fixture: the pool was seeded by the launchpad");
    assert.equal(p.creator.toBase58(), creator.publicKey.toBase58(), "fixture: a creator-bearing (Tier 1) pool");
    // The graduator sells a slice to the trader indirectly: the trader buys below.
  });

  it("an AMM BUY with the config: the buyer is never charged the creator leg; creator 0; house 60 and LP 20 as on a plain pool", async () => {
    const trader0 = await lamportsOf(trader.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    const house0 = await lamportsOf(dexTreasury);
    const p0 = await dexAccount.pool.fetch(pool, "confirmed");
    const { fee: txFee, logs } = await ammSwap(trader, AMM_SWAP_LAMPORTS, true, cashbackRemaining(mint));
    const legs = dexLegsOf(AMM_SWAP_LAMPORTS);
    assert.equal(legs.creator.toString(), "5000000", "fixture: the creator leg of a 1 SOL swap — 40 + the folded 10");
    assert.equal(trader0 - (await lamportsOf(trader.publicKey)), AMM_SWAP_LAMPORTS - legs.creator + txFee, "debited amount_in MINUS the creator leg");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator was paid nothing");
    assert.equal(((await lamportsOf(dexTreasury)) - house0).toString(), legs.house.toString(), "House's 60, untouched by the kind");
    const p1 = await dexAccount.pool.fetch(pool, "confirmed");
    assert.equal((big(p1.solReserves) - big(p0.solReserves)).toString(), (AMM_SWAP_LAMPORTS - legs.creator - legs.house).toString(), "the pool kept principal + LP, exactly as on a plain pool");
    const evs = dexEvents(logs);
    const swap = evs.find((e) => e.name.toLowerCase() === "swapevent");
    assert.ok(swap, "SwapEvent emitted");
    assert.equal(dexField(swap!.data, "amount_in").toString(), (AMM_SWAP_LAMPORTS - legs.creator).toString(), "SwapEvent.amount_in is what the buyer actually moved");
    assert.equal(dexField(swap!.data, "creator_fee").toString(), "0", "SwapEvent.creator_fee reads 0 — nothing reached the creator");
    assert.equal(dexField(swap!.data, "house_fee").toString(), legs.house.toString());
    const accrued = evs.find((e) => e.name.toLowerCase() === "cashbackaccrued");
    assert.ok(accrued, "CashbackAccrued emitted on the AMM");
    assert.equal(dexField(accrued!.data, "amount").toString(), legs.creator.toString(), "and it carries the leg");
    assert.equal(accrued!.data.trader.toBase58(), trader.publicKey.toBase58());
  });

  it("an AMM SELL with the config: the seller receives trader_net + the creator leg; creator 0; the total leaving the pool is unchanged", async () => {
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(held > 0n, "the trader must hold tokens to sell");
    const trader0 = await lamportsOf(trader.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    const house0 = await lamportsOf(dexTreasury);
    const p0 = await dexAccount.pool.fetch(pool, "confirmed");
    const { fee: txFee, logs } = await ammSwap(trader, held / 2n, false, cashbackRemaining(mint));
    const p1 = await dexAccount.pool.fetch(pool, "confirmed");
    const evs = dexEvents(logs);
    const swap = evs.find((e) => e.name.toLowerCase() === "swapevent")!;
    const houseFee = (await lamportsOf(dexTreasury)) - house0;
    const amountOut = dexField(swap.data, "amount_out");
    // The gross is the program's own figure: house is 60/130 of it, so gross = house × 130 / 60 — but
    // floors differ; assert the identities the program guarantees instead of re-deriving the curve.
    assert.isTrue(houseFee > 0n, "fixture: a non-zero exit fee");
    assert.equal(((await lamportsOf(trader.publicKey)) - trader0 + txFee).toString(), amountOut.toString(), "the seller received exactly SwapEvent.amount_out");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator was paid nothing on the exit either");
    assert.equal(dexField(swap.data, "creator_fee").toString(), "0");
    const accrued = evs.find((e) => e.name.toLowerCase() === "cashbackaccrued");
    assert.ok(accrued, "CashbackAccrued emitted on the sell");
    const rebate = dexField(accrued!.data, "amount");
    assert.isTrue(rebate > 0n);
    // Conservation: what left the pool == trader payout (incl. the leg) + house; LP stayed.
    const left = big(p0.solReserves) - big(p1.solReserves);
    assert.equal(left.toString(), (amountOut + houseFee).toString(), "sol leaving the pool = seller (net + leg) + house: the leg changed hands, not the total");
    const lpFee = dexField(swap.data, "lp_fee");
    // trader_net = amount_out − rebate; gross = trader_net + creator(=rebate) + house + lp.
    const gross = amountOut + houseFee + lpFee;
    const legs = dexLegsOf(gross);
    assert.equal(rebate.toString(), legs.creator.toString(), "the rebate is the creator leg of the gross, 40 + the folded 10");
    assert.equal(houseFee.toString(), legs.house.toString());
  });

  it("OMISSION on the AMM pays the creator, as a plain pool would", async () => {
    const creator0 = await lamportsOf(creator.publicKey);
    const { logs } = await ammSwap(trader, AMM_SWAP_LAMPORTS, true);
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), dexLegsOf(AMM_SWAP_LAMPORTS).creator.toString());
    assert.isUndefined(dexEvents(logs).find((e) => e.name.toLowerCase() === "cashbackaccrued"));
  });

  it("the config WITHOUT the referral state is a PLAIN swap on the AMM too: the creator is paid, no rebate, nothing refused — buy and sell", async () => {
    let creator0 = await lamportsOf(creator.publicKey);
    const b = await ammSwap(trader, AMM_SWAP_LAMPORTS, true, cashbackRemaining(mint, true));
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), dexLegsOf(AMM_SWAP_LAMPORTS).creator.toString(), "buy, config alone: the creator received 40 + the folded 10");
    assert.isUndefined(dexEvents(b.logs).find((e) => e.name.toLowerCase() === "cashbackaccrued"), "no rebate");
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    creator0 = await lamportsOf(creator.publicKey);
    const s = await ammSwap(trader, held / 4n, false, cashbackRemaining(mint, true));
    assert.isTrue((await lamportsOf(creator.publicKey)) > creator0, "sell, config alone: the creator was paid the exit leg");
    const swap = dexEvents(s.logs).find((e) => e.name.toLowerCase() === "swapevent")!;
    assert.isTrue(dexField(swap.data, "creator_fee") > 0n, "SwapEvent.creator_fee reports it");
    assert.isUndefined(dexEvents(s.logs).find((e) => e.name.toLowerCase() === "cashbackaccrued"));
  });
});

describe("cashback — a partnered pool on the DEX: the partner's 10 first, the trader's 40, and a half-presented partner makes the swap plain", () => {
  const creator = Keypair.generate();
  const partner = Keypair.generate();
  const graduator = Keypair.generate();
  const trader = Keypair.generate();
  let mint: PublicKey;
  let pool: PublicKey;
  const ctx = (referrer: PublicKey | null = null): DexCtx => ({ mint, pool, creator: creator.publicKey, referrer });
  const bpsOfIn = (b: number) => (AMM_SWAP_LAMPORTS * BigInt(b)) / BigInt(BPS);

  before(async () => {
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(graduator.publicKey, 120), fund(trader.publicKey, 20)]);
    ({ mint } = await createLaunchCashback(creator));
    await setLaunchReferral(creator, mint, partner.publicKey);
    await ensureAta(graduator, mint);
    await ensureAta(trader, mint);
    await waitPastSnipeWindow(mint);
    const rem = [...referralRemaining(mint, partner.publicKey), ...cashbackRemaining(mint, true)];
    for (let i = 0; i < GRADUATION_STEPS; i++) await buy(graduator, mint, GRADUATION_BUY_LAMPORTS, rem);
    pool = await graduateAndMigrate(graduator, mint);
    assert.isTrue(await exists(referralPda(mint)), "fixture: ['referral', mint] survived graduation");
  });

  it("a referred AMM BUY (pair in the remaining accounts): partner 10 bps · trader's rebate 40 bps · creator 0 · house 60 · SwapEvent agrees", async () => {
    const partner0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    const house0 = await lamportsOf(dexTreasury);
    const trader0 = await lamportsOf(trader.publicKey);
    const { fee: txFee, logs } = await ammSwapOn(ctx(), trader, AMM_SWAP_LAMPORTS, true, [...referralRemaining(mint, partner.publicKey), ...cashbackRemaining(mint, true)]);
    assert.equal(((await lamportsOf(partner.publicKey)) - partner0).toString(), bpsOfIn(STD_REFERRAL_FEE_BPS).toString(), "the partner's 10, taken first (§1.6)");
    assert.equal(await lamportsOf(creator.publicKey), creator0, "the creator was paid nothing");
    assert.equal(((await lamportsOf(dexTreasury)) - house0).toString(), bpsOfIn(STD_HOUSE_FEE_BPS).toString(), "Sigma's 60, untouched");
    const evs = dexEvents(logs);
    const accrued = evs.find((e) => e.name.toLowerCase() === "cashbackaccrued");
    assert.ok(accrued, "CashbackAccrued emitted");
    assert.equal(dexField(accrued!.data, "amount").toString(), bpsOfIn(STD_CREATOR_FEE_BPS).toString(), "the trader's rebate is the 40 — the partner's slice is not theirs");
    assert.equal((trader0 - (await lamportsOf(trader.publicKey))).toString(), (AMM_SWAP_LAMPORTS - bpsOfIn(STD_CREATOR_FEE_BPS) + txFee).toString(), "the buyer was charged amount_in minus the 40");
    const swap = evs.find((e) => e.name.toLowerCase() === "swapevent")!;
    assert.equal(dexField(swap.data, "referral_fee").toString(), bpsOfIn(STD_REFERRAL_FEE_BPS).toString());
    assert.equal(dexField(swap.data, "creator_fee").toString(), "0");
  });

  it("the app's shape: the wallet in the NAMED referrer slot, the PDA and config in the remaining accounts — the partner is paid, the trader rebated", async () => {
    const partner0 = await lamportsOf(partner.publicKey);
    const { logs } = await ammSwapOn(ctx(partner.publicKey), trader, AMM_SWAP_LAMPORTS, true, [...referralProofOnly(mint), ...cashbackRemaining(mint, true)]);
    assert.equal(((await lamportsOf(partner.publicKey)) - partner0).toString(), bpsOfIn(STD_REFERRAL_FEE_BPS).toString(), "paid through the named slot");
    const accrued = dexEvents(logs).find((e) => e.name.toLowerCase() === "cashbackaccrued");
    assert.equal(dexField(accrued!.data, "amount").toString(), bpsOfIn(STD_CREATOR_FEE_BPS).toString());
  });

  it("HALF-PRESENTED is a PLAIN swap, never a refusal and never a trader's gain: the PDA without the wallet, and the config without the PDA — the creator is paid the whole 50, the trader gets no rebate", async () => {
    const plainCreator = bpsOfIn(STD_CREATOR_FEE_BPS) + bpsOfIn(STD_REFERRAL_FEE_BPS);
    for (const [label, rem] of [
      ["PDA, no wallet", [...referralProofOnly(mint), ...cashbackRemaining(mint, true)]],
      ["config, no PDA", cashbackRemaining(mint, true)],
    ] as const) {
      const partner0 = await lamportsOf(partner.publicKey);
      const creator0 = await lamportsOf(creator.publicKey);
      const trader0 = await lamportsOf(trader.publicKey);
      const { fee: txFee, logs } = await ammSwapOn(ctx(), trader, AMM_SWAP_LAMPORTS, true, [...rem]);
      assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), plainCreator.toString(), `${label}: the creator received 40 + the folded 10 — the hidden partner's slice went to the creator, not the trader`);
      assert.equal(await lamportsOf(partner.publicKey), partner0, `${label}: the partner was not paid (the §1.6 omission every kind has)`);
      assert.equal((trader0 - (await lamportsOf(trader.publicKey))).toString(), (AMM_SWAP_LAMPORTS + txFee).toString(), `${label}: the buyer paid amount_in in full — no rebate`);
      assert.isUndefined(dexEvents(logs).find((e) => e.name.toLowerCase() === "cashbackaccrued"), `${label}: nothing reported as paid back`);
    }
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    const creator0 = await lamportsOf(creator.publicKey);
    const s = await ammSwapOn(ctx(), trader, held / 4n, false, [...referralProofOnly(mint), ...cashbackRemaining(mint, true)]);
    assert.isTrue((await lamportsOf(creator.publicKey)) > creator0, "sell, PDA without wallet: the creator was paid the exit leg");
    assert.isUndefined(dexEvents(s.logs).find((e) => e.name.toLowerCase() === "cashbackaccrued"));
  });

  it("a plain swap on the partnered pool (no config): the partner's 10 and the creator's 40 — the omission contract §1.6 pins, unchanged", async () => {
    const partner0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    await ammSwapOn(ctx(), trader, AMM_SWAP_LAMPORTS, true, referralRemaining(mint, partner.publicKey));
    assert.equal(((await lamportsOf(partner.publicKey)) - partner0).toString(), bpsOfIn(STD_REFERRAL_FEE_BPS).toString());
    assert.equal(((await lamportsOf(creator.publicKey)) - creator0).toString(), bpsOfIn(STD_CREATOR_FEE_BPS).toString(), "without the config the creator keeps the 40 — the config's omission is the trader's loss, never the partner's");
  });
});
