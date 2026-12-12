/**
 * Thesis markets' order book — localnet integration tests.
 * Program under test: programs/prediction-escrow (thesis.rs over book.rs;
 * docs/platform-audit-2026-12-08/THESIS-BOOK-SPEC.md, "Solana prediction-escrow").
 *
 * Runs in the full localnet suite (scripts/test-localnet.sh), or alone:
 *   scripts/test-localnet.sh tests/thesis-book.test.ts
 *
 * Covers: config gating and bounds (the $1 min_trade floor, R12's rate_max and
 * rate_window); the feed allowlist (a feed not on it, a disabled one, the
 * null author refused); create posting the seed as order #1, an ordinary
 * order whose amount includes its fee; the spec's worked example on chain, to
 * the unit; makers credited from remaining accounts found by owner in any
 * order, and MakerAccountMismatch when one is missing; no key carved out (the
 * author buys NO); SelfTrade; cancel and R8's refusals, for a key with no
 * position too; eviction crediting the victim, the seed included; the feed
 * halt (every buy FeedHalted; a sell, a full exit, a cancel and the crank go
 * on); R3.6's full exits under $1; R12 (RateLimited for a placement and for a
 * cancel, after the other refusals, and the window's reset); cancel_market
 * (void reason 3), the close crank, refunds that empty the vault, payees paid
 * only at their associated accounts, the void's legs distributed; rent back
 * from the book, every position and the market and vault, and a stray
 * transfer swept to the treasury; compute for place_order with 0, 1, 4 and 8
 * fills and for the new instructions (printed as CU-READING lines).
 *
 * NOT covered here: resolve and advance_anchor need a Pyth receiver-owned
 * PriceUpdateV2 whose publish times follow this run's deadline, which a shared
 * validator cannot preload; their rules are host-tested in thesis.rs
 * (evidence, the retry ladder, the exact threshold compare). admin_void needs
 * 24 hours, so a void WITH legs (any void after a fill) cannot happen here:
 * the void below is cancel_market's, whose legs are 0, and distribute runs on
 * it. The close crank on an OPEN market needs its closes_at to pass
 * (4 minutes): set THESIS_SLOW=1 to run that spec.
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import {
  PublicKey,
  Keypair,
  SystemProgram,
  LAMPORTS_PER_SOL,
  ComputeBudgetProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  createAccount,
  createAssociatedTokenAccountIdempotent,
  getAccount,
  mintTo,
  transfer,
} from "@solana/spl-token";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";

const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;

const idl = JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", "prediction_escrow.json"), "utf8"));
const program = new anchor.Program(idl as anchor.Idl, provider);
const PROGRAM_ID = new PublicKey(idl.address);
const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const SLOW = process.env.THESIS_SLOW === "1";

/* ── units ── */
const USD = 1_000_000;
const SHARE = 1_000_000;
const usd = (x: number) => Math.round(x * USD);
const shares = (n: number) => new BN(Math.round(n * 100) * 10_000);

/* ── PDAs ── */
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const configPda = pda([Buffer.from("thesis_config")]);
const marketPda = (id: number | BN) => pda([Buffer.from("thesis_market"), new BN(id).toArrayLike(Buffer, "le", 8)]);
const bookPda = (m: PublicKey) => pda([Buffer.from("thesis_book"), m.toBuffer()]);
const vaultPda = (m: PublicKey) => pda([Buffer.from("thesis_vault"), m.toBuffer()]);
const positionPda = (m: PublicKey, owner: PublicKey) => pda([Buffer.from("thesis_position"), m.toBuffer(), owner.toBuffer()]);
const feedPda = (id: Buffer) => pda([Buffer.from("thesis_feed"), id]);
const programDataPda = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], UPGRADEABLE_LOADER)[0];

/* ── settlement feeds ── */
const FEED = Buffer.alloc(32, 7); // on the allowlist: most markets settle on it
const HALT_FEED = Buffer.alloc(32, 9); // on the allowlist, then halted by the halt spec
const STRAY_FEED = Buffer.alloc(32, 8); // never enabled
const feedOf = new Map<string, Buffer>();

const KIND = {
  BUY_YES: { buyYes: {} },
  BUY_NO: { buyNo: {} },
  SELL_YES: { sellYes: {} },
  SELL_NO: { sellNo: {} },
} as const;
type KindName = keyof typeof KIND;
type Leg = "sigma" | "author" | "creator";

let usdcMint: PublicKey;
const ata = new Map<string, PublicKey>();

async function fund(kp: Keypair, dollars = 0) {
  const sig = await connection.requestAirdrop(kp.publicKey, 10 * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
  const a = await createAssociatedTokenAccountIdempotent(connection, wallet, usdcMint, kp.publicKey);
  ata.set(kp.publicKey.toBase58(), a);
  if (dollars > 0) await mintTo(connection, wallet, usdcMint, a, wallet, BigInt(usd(dollars)));
}
const tokenOf = (k: PublicKey) => ata.get(k.toBase58())!;
const balance = async (a: PublicKey) => Number((await getAccount(connection, a)).amount);
const lamports = async (k: PublicKey) => (await connection.getAccountInfo(k))?.lamports ?? 0;

async function expectFail(p: Promise<unknown>, needle: string) {
  try {
    await p;
  } catch (e: unknown) {
    const err = e as { logs?: string[]; error?: unknown };
    const s = `${e}${err.logs ? err.logs.join("\n") : ""}${err.error ? JSON.stringify(err.error) : ""}`;
    assert.include(s, needle, `expected failure containing "${needle}", got: ${s.slice(0, 600)}`);
    return;
  }
  assert.fail(`expected failure containing "${needle}", but the transaction succeeded`);
}

/** Compute used by a confirmed transaction. */
async function cuOf(sig: string): Promise<number> {
  await connection.confirmTransaction(sig, "confirmed");
  for (let i = 0; i < 20; i++) {
    const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (tx) return tx.meta?.computeUnitsConsumed ?? -1;
    await new Promise((r) => setTimeout(r, 250));
  }
  return -1;
}

/** Send a built instruction with another key paying the fee, so the rent a
 *  close returns to the provider wallet is all the wallet's change. */
async function sendAs(builder: { transaction(): Promise<Transaction> }, feePayer: Keypair): Promise<string> {
  const tx = await builder.transaction();
  tx.feePayer = feePayer.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
  return sendAndConfirmTransaction(connection, tx, [feePayer], { commitment: "confirmed" });
}

/** What one confirmed transaction did to an account's lamports, from its own
 *  metadata: nothing else that lands meanwhile can move it. */
async function lamportsMoved(sig: string, key: PublicKey): Promise<number> {
  await connection.confirmTransaction(sig, "confirmed");
  for (let i = 0; i < 20; i++) {
    const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (tx?.meta) {
      const keys = tx.transaction.message.getAccountKeys().staticAccountKeys;
      const j = keys.findIndex((k) => k.equals(key));
      assert.isAtLeast(j, 0, `${key.toBase58()} is not in the transaction`);
      return tx.meta.postBalances[j] - tx.meta.preBalances[j];
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no metadata for ${sig}`);
}

/** Wait until the chain's clock reads at least `t` (unix seconds). */
async function waitForClock(t: number) {
  for (;;) {
    const now = (await connection.getBlockTime(await connection.getSlot("confirmed"))) ?? 0;
    if (now >= t) return;
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

/* ── the book, read raw: BookHead after the market key, then 72-byte slots ── */
type Order = { id: number; owner: string; kind: number; price: number; left: number; lock: number };
async function readBook(market: PublicKey): Promise<Order[]> {
  const info = await connection.getAccountInfo(bookPda(market));
  const d = info!.data;
  const sideCap = d.readUInt16LE(8 + 32);
  const out: Order[] = [];
  for (let i = 0; i < 2 * sideCap; i++) {
    const o = 8 + 840 + i * 72;
    const kind = d[o + 68];
    if (kind === 0) continue;
    out.push({
      id: Number(d.readBigUInt64LE(o + 32)),
      owner: new PublicKey(d.subarray(o, o + 32)).toBase58(),
      kind,
      price: d[o + 69],
      left: Number(d.readBigUInt64LE(o + 40)),
      lock: Number(d.readBigUInt64LE(o + 56)),
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

/* ── typed reads of the program's accounts (the IDL is loaded untyped) ── */
interface ConfigAcct { marketCount: BN; sideCap: number; fillCap: number; minTrade: BN; rateMax: number; rateWindow: number }
interface MarketAcct {
  rakeBps: number; authorBps: number; creatorBps: number; nextId: BN; closesAt: BN; resolvesAt: BN;
  sets: BN; legSigma: BN; legAuthor: BN; legCreator: BN; anyFill: boolean; anyTransfer: boolean; voidReason: number;
  paidSigma: boolean; paidAuthor: boolean; paidCreator: boolean; rateMax: number; rateWindow: number; openPositions: number;
  rentPayer: PublicKey;
}
interface PositionAcct {
  yes: BN; no: BN; paidValue: BN; rakePaid: BN; credit: BN; windowStart: BN; windowCount: number; rentPayer: PublicKey;
}
interface FeedAcct { feedId: number[]; enabled: boolean; session: boolean }
const client = <T,>(name: string) =>
  (program.account as unknown as Record<string, { fetch(k: PublicKey): Promise<T> }>)[name];
const fetchConfig = () => client<ConfigAcct>("thesisConfig").fetch(configPda);
const fetchMarket = (m: PublicKey) => client<MarketAcct>("thesisMarket").fetch(m);
const fetchPosition = (m: PublicKey, owner: PublicKey) => client<PositionAcct>("thesisPosition").fetch(positionPda(m, owner));
const fetchFeed = (id: Buffer) => client<FeedAcct>("thesisFeed").fetch(feedPda(id));
const windowOf = async (m: PublicKey, owner: PublicKey) => {
  const p = await fetchPosition(m, owner);
  return [p.windowStart.toNumber(), p.windowCount];
};

/* ── instruction builders ── */
function setFeedIx(id: Buffer, enabled: boolean, authority: Keypair = wallet) {
  return program.methods
    .setThesisFeed(Array.from(id), enabled, false)
    .accountsPartial({
      config: configPda,
      authority: authority.publicKey,
      feed: feedPda(id),
      payer: wallet.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers(authority === wallet ? [] : [authority]);
}

type ConfigUpdate = {
  sideCap?: number;
  rateMax?: number;
  rateWindow?: number;
};
function updateConfig(u: ConfigUpdate) {
  return program.methods
    .updateThesisConfig({
      treasury: null,
      sigmaBps: null,
      authorBps: null,
      creatorBps: null,
      minSeed: null,
      maxSeed: null,
      minTrade: null,
      sideCap: u.sideCap ?? null,
      fillCap: null,
      sells: null,
      paused: null,
      rateMax: u.rateMax ?? null,
      rateWindow: u.rateWindow ?? null,
    })
    .accountsPartial({ config: configPda, authority: wallet.publicKey })
    .rpc();
}

async function createMarket(o: {
  creator: Keypair;
  author: PublicKey;
  seed: number;
  seedPrice?: number;
  windowSecs?: number;
  feed?: Buffer;
  /** Pays the rent; the provider wallet by default. */
  payer?: Keypair;
}): Promise<PublicKey> {
  const cfg = await fetchConfig();
  const market = marketPda(cfg.marketCount);
  const feed = o.feed ?? FEED;
  const payer = o.payer ?? wallet;
  await program.methods
    .createThesisMarket({
      author: o.author,
      feedId: Array.from(feed),
      comparator: { gte: {} },
      thresholdE18: new BN("150000000000000000000"),
      entryE18: new BN("140000000000000000000"),
      windowSecs: new BN(o.windowSecs ?? 7 * 86_400),
      seedAmount: new BN(usd(o.seed)),
      seedPrice: o.seedPrice ?? 50,
    })
    .accountsPartial({
      config: configPda,
      market,
      book: bookPda(market),
      vault: vaultPda(market),
      creatorPosition: positionPda(market, o.creator.publicKey),
      creator: o.creator.publicKey,
      payer: payer.publicKey,
      creatorToken: tokenOf(o.creator.publicKey),
      usdcMint,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      feed: feedPda(feed),
    })
    .signers(payer === wallet ? [o.creator] : [o.creator, payer])
    .rpc();
  feedOf.set(market.toBase58(), feed);
  return market;
}

function placeIx(
  market: PublicKey,
  owner: Keypair,
  kind: KindName,
  price: number,
  qty: BN,
  makers: PublicKey[],
  ioc = false,
  payer: Keypair = wallet // pays a new position's rent
) {
  return program.methods
    .placeOrder(KIND[kind], price, qty, ioc ? { ioc: {} } : { gtc: {} })
    .accountsPartial({
      config: configPda,
      market,
      book: bookPda(market),
      vault: vaultPda(market),
      position: positionPda(market, owner.publicKey),
      owner: owner.publicKey,
      payer: payer.publicKey,
      ownerToken: tokenOf(owner.publicKey),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      feed: feedPda(feedOf.get(market.toBase58()) ?? FEED),
    })
    .remainingAccounts(makers.map((k) => ({ pubkey: positionPda(market, k), isSigner: false, isWritable: true })))
    .signers(payer === wallet ? [owner] : [owner, payer]);
}

/** Place an order; returns what it pulled from (or, negative, paid to) the owner, and the CU it used. */
async function place(
  market: PublicKey,
  owner: Keypair,
  kind: KindName,
  price: number,
  n: number,
  makers: Keypair[] = [],
  ioc = false,
  payer: Keypair = wallet
) {
  const before = await balance(tokenOf(owner.publicKey));
  const sig = await placeIx(market, owner, kind, price, shares(n), makers.map((m) => m.publicKey), ioc, payer)
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })])
    .rpc();
  const after = await balance(tokenOf(owner.publicKey));
  return { pulled: before - after, cu: await cuOf(sig) };
}

function cancelIx(market: PublicKey, who: Keypair, id: number) {
  return program.methods
    .cancelOrder(new BN(id))
    .accountsPartial({
      market,
      book: bookPda(market),
      vault: vaultPda(market),
      position: positionPda(market, who.publicKey),
      owner: who.publicKey,
      ownerToken: tokenOf(who.publicKey),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([who]);
}

function cancelMarketIx(market: PublicKey, who: Keypair) {
  return program.methods.cancelThesisMarket().accountsPartial({ market, creator: who.publicKey }).signers([who]);
}

function payIx(kind: "withdrawCredit" | "claimThesis", market: PublicKey, owner: PublicKey, to = tokenOf(owner)) {
  if (kind === "withdrawCredit") {
    return program.methods.withdrawCredit().accountsPartial({
      market,
      vault: vaultPda(market),
      position: positionPda(market, owner),
      to,
      tokenProgram: TOKEN_PROGRAM_ID,
    });
  }
  return program.methods.claimThesis().accountsPartial({
    market,
    vault: vaultPda(market),
    position: positionPda(market, owner),
    to,
    tokenProgram: TOKEN_PROGRAM_ID,
  });
}

function distributeIx(market: PublicKey, leg: Leg, to: PublicKey) {
  return program.methods.distributeThesisFee({ [leg]: {} }).accountsPartial({
    config: configPda,
    market,
    vault: vaultPda(market),
    to,
    tokenProgram: TOKEN_PROGRAM_ID,
  });
}

function closeBookIx(market: PublicKey, rentPayer = wallet.publicKey) {
  return program.methods.closeThesisBook().accountsPartial({ market, book: bookPda(market), rentPayer });
}

function closePositionIx(market: PublicKey, owner: PublicKey, rentPayer = wallet.publicKey) {
  return program.methods.closeThesisPosition().accountsPartial({
    market,
    book: bookPda(market),
    position: positionPda(market, owner),
    rentPayer,
  });
}

function closeMarketIx(market: PublicKey, treasury: PublicKey, rentPayer = wallet.publicKey) {
  return program.methods.closeThesisMarket().accountsPartial({
    config: configPda,
    market,
    book: bookPda(market),
    vault: vaultPda(market),
    treasury,
    rentPayer,
    tokenProgram: TOKEN_PROGRAM_ID,
  });
}

async function crank(market: PublicKey, max: number) {
  // The crank's order: bids (BUY_YES, SELL_NO) best x first, oldest first; then asks.
  const orders = await readBook(market);
  const axis = (o: Order) => (o.kind === 1 || o.kind === 3 ? o.price : 100 - o.price);
  const bid = (o: Order) => o.kind === 1 || o.kind === 4;
  const bids = orders.filter(bid).sort((a, b) => axis(b) - axis(a) || a.id - b.id);
  const asks = orders.filter((o) => !bid(o)).sort((a, b) => axis(a) - axis(b) || a.id - b.id);
  const owners = [...bids, ...asks].slice(0, max).map((o) => new PublicKey(o.owner));
  await program.methods
    .closeOrders(max)
    .accountsPartial({ market, book: bookPda(market) })
    .remainingAccounts(owners.map((k) => ({ pubkey: positionPda(market, k), isSigner: false, isWritable: true })))
    .rpc();
}

/* ── actors ── */
const author = Keypair.generate();
const creator = Keypair.generate();
const override = Keypair.generate();
const sigma = Keypair.generate(); // owns the treasury account
const stranger = Keypair.generate(); // never places an order anywhere
const feeKey = Keypair.generate(); // pays fees where a rent refund is measured
// Pays market B's rent and its positions'. The provider wallet is the genesis
// mint, about 5 × 10^17 lamports: past 2^53, so a JavaScript number rounds its
// balance to 64 lamports and cannot show a refund to the unit.
const sponsor = Keypair.generate();
const t = Array.from({ length: 7 }, () => Keypair.generate()); // t[1]..t[6]
const makers = Array.from({ length: 8 }, () => Keypair.generate());
const takers = Array.from({ length: 3 }, () => Keypair.generate());
const halters = Array.from({ length: 3 }, () => Keypair.generate());
const exiters = Array.from({ length: 5 }, () => Keypair.generate());
const limited = Array.from({ length: 2 }, () => Keypair.generate());
const cu: Record<string, number> = {};

describe("thesis book (prediction-escrow)", () => {
  before(async () => {
    usdcMint = await createMint(connection, wallet, wallet.publicKey, null, 6);
    for (const k of [author, creator, ...t, ...makers, ...takers, ...halters, ...exiters, ...limited]) await fund(k, 5_000);
    for (const k of [sigma, stranger, feeKey, sponsor]) await fund(k);
    const existing = await connection.getAccountInfo(configPda);
    if (existing) {
      // A rerun on a kept ledger: point the config at this run's mint is not
      // possible (usdc_mint is fixed), so this suite needs a fresh ledger.
      throw new Error("thesis_config already exists: run on a fresh ledger (scripts/test-localnet.sh resets it)");
    }
  });

  after(() => {
    for (const [k, v] of Object.entries(cu)) console.log(`      CU-READING ${k}: ${v}`);
  });

  it("init_thesis_config: only the upgrade authority, within the bounds ($1 min_trade floor and R12's included)", async () => {
    const args = {
      authority: wallet.publicKey,
      overrideAuthority: override.publicKey,
      treasury: tokenOf(sigma.publicKey),
      usdcMint,
      sigmaBps: 300,
      authorBps: 100,
      creatorBps: 100,
      minSeed: new BN(usd(100)),
      maxSeed: new BN(usd(10_000)),
      minTrade: new BN(usd(1)),
      sideCap: 64,
      fillCap: 8,
      sells: true,
      rateMax: 30,
      rateWindow: 60,
    };
    const ix = (a: typeof args, payer: Keypair) =>
      program.methods
        .initThesisConfig(a)
        .accountsPartial({ config: configPda, payer: payer.publicKey, programData: programDataPda, systemProgram: SystemProgram.programId })
        .signers([payer]);
    await expectFail(ix(args, author).rpc(), "Unauthorized");
    // 65 a side would not fit one allocation; under $1; R12 outside 1–1,000 and 1–3,600 s.
    const bad = [
      { sideCap: 65 },
      { minTrade: new BN(usd(1) - 1) },
      { rateMax: 0 },
      { rateMax: 1_001 },
      { rateWindow: 0 },
      { rateWindow: 3_601 },
    ];
    for (const b of bad) await expectFail(ix({ ...args, ...b }, wallet).rpc(), "BadThesisConfig");
    await ix(args, wallet).rpc();
    const cfg = await fetchConfig();
    assert.deepEqual([cfg.sideCap, cfg.fillCap, cfg.minTrade.toNumber(), cfg.rateMax, cfg.rateWindow], [64, 8, usd(1), 30, 60]);
    // The same bounds hold on every update.
    await expectFail(updateConfig({ rateMax: 1_001 }), "BadThesisConfig");
    await expectFail(updateConfig({ rateWindow: 3_601 }), "BadThesisConfig");
  });

  it("set_thesis_feed: the authority's allowlist; create refuses a feed not on it, a disabled one, and the null author", async () => {
    await expectFail(setFeedIx(FEED, true, t[6]).rpc(), "Unauthorized");
    // Never set: there is no entry at all.
    await expectFail(createMarket({ creator: author, author: author.publicKey, seed: 105, feed: STRAY_FEED }), "FeedNotAllowed");
    // Set, but disabled.
    await setFeedIx(STRAY_FEED, false).rpc();
    await expectFail(createMarket({ creator: author, author: author.publicKey, seed: 105, feed: STRAY_FEED }), "FeedNotAllowed");
    await setFeedIx(FEED, true).rpc();
    await setFeedIx(HALT_FEED, true).rpc();
    assert.isTrue((await fetchFeed(FEED)).enabled);
    assert.isFalse((await fetchFeed(STRAY_FEED)).enabled);
    // Nobody can sign for the null key, so its leg could never be spent.
    await expectFail(createMarket({ creator: author, author: PublicKey.default, seed: 105 }), "NullAuthor");
    assert.equal((await fetchConfig()).marketCount.toNumber(), 0);
  });

  let A: PublicKey;
  it("create: the seed is order #1, an ordinary YES bid whose amount includes its fee; the market copies R12", async () => {
    // $1,000 at 50¢ is 1,904.76 shares, locking $999.999 ($952.38 and its 5%).
    const odd = await createMarket({ creator: author, author: author.publicKey, seed: 1_000 });
    assert.equal(await balance(vaultPda(odd)), 999_999_000);
    assert.equal((await readBook(odd))[0].left, 190_476 * 10_000);
    const before = await balance(tokenOf(author.publicKey));
    A = await createMarket({ creator: author, author: author.publicKey, seed: 1_050 });
    assert.equal(before - (await balance(tokenOf(author.publicKey))), usd(1_050));
    assert.equal(await balance(vaultPda(A)), usd(1_050));
    const [seed] = await readBook(A);
    assert.deepEqual(seed, { id: 1, owner: author.publicKey.toBase58(), kind: 1, price: 50, left: 2_000 * SHARE, lock: usd(1_050) });
    const m = await fetchMarket(A);
    assert.deepEqual([m.rakeBps, m.authorBps, m.creatorBps], [500, 200, 0]); // the author creates: 3% + 2%
    assert.equal(m.nextId.toNumber(), 2);
    assert.isTrue(m.closesAt.toNumber() < m.resolvesAt.toNumber());
    assert.deepEqual([m.rateMax, m.rateWindow, m.openPositions], [30, 60, 1]);
    // The creator's position: its rent payer recorded, and the seed counted for nobody (R12).
    const p = await fetchPosition(A, author.publicKey);
    assert.equal(p.rentPayer.toBase58(), wallet.publicKey.toBase58());
    assert.deepEqual(await windowOf(A, author.publicKey), [0, 0]);
  });

  it("the spec's worked example, to the unit, with makers found by owner in the remaining accounts", async () => {
    const [, t1, t2, t3, t4, t5] = t;
    assert.equal((await place(A, t1, "BUY_YES", 55, 400)).pulled, usd(231));
    // T2's NO fills T1 first (the better price), then the seed: two makers.
    // The seed's owner missing from the remaining accounts: the book moved.
    await expectFail(place(A, t2, "BUY_NO", 50, 600, [t1]), "MakerAccountMismatch");
    // Found by owner, in any order: here the reverse of the fill order.
    assert.equal((await place(A, t2, "BUY_NO", 50, 600, [author, t1])).pulled, usd(294));
    assert.equal((await place(A, t3, "BUY_YES", 60, 500)).pulled, usd(315));
    assert.equal((await place(A, t4, "BUY_NO", 45, 1_000, [t3])).pulled, usd(446.25));
    assert.equal((await place(A, t5, "BUY_YES", 56, 300, [t4])).pulled, usd(173.25));

    const m = await fetchMarket(A);
    assert.equal(m.sets.toNumber(), 1_400 * SHARE);
    assert.deepEqual([m.legSigma.toNumber(), m.legAuthor.toNumber(), m.legCreator.toNumber()], [usd(42), usd(28), 0]);
    assert.isTrue(m.anyFill);
    assert.isFalse(m.anyTransfer);
    assert.equal(m.openPositions, 6); // the author's and T1–T5's
    assert.equal(await balance(vaultPda(A)), usd(2_509.5));
    const pos = async (k: Keypair) => {
      const p = await fetchPosition(A, k.publicKey);
      return [p.yes, p.no, p.paidValue, p.rakePaid, p.credit].map((x: BN) => x.toNumber());
    };
    assert.deepEqual(await pos(author), [200 * SHARE, 0, usd(100), usd(5), 0]); // the seed pays its rake
    assert.deepEqual(await pos(t1), [400 * SHARE, 0, usd(220), usd(11), 0]);
    assert.deepEqual(await pos(t2), [0, 600 * SHARE, usd(280), usd(14), 0]);
    assert.deepEqual(await pos(t3), [500 * SHARE, 0, usd(300), usd(15), 0]);
    assert.deepEqual(await pos(t4), [0, 800 * SHARE, usd(335), usd(16.75), 0]);
    assert.deepEqual(await pos(t5), [300 * SHARE, 0, usd(165), usd(8.25), 0]);
    // R12: one accepted placement each (T2's refused try counted nothing); a
    // fill counts for no maker (the seed's owner has still made no action).
    for (const k of [t1, t2, t3, t4, t5]) assert.equal((await windowOf(A, k.publicKey))[1], 1);
    assert.equal((await windowOf(A, author.publicKey))[1], 0);
    // Resting: the seed's 1,800 at 50 ($900 and its unused $45 fee) and T4's 200 NO at 45.
    const book = await readBook(A);
    assert.deepEqual(book.map((o) => [o.id, o.left, o.lock]), [[1, 1_800 * SHARE, usd(945)], [5, 200 * SHARE, usd(94.5)]]);
  });

  it("no key is carved out: the author buys NO; a sell needs free shares (sells on)", async () => {
    // Its NO at 50¢ would fill its own seed: SelfTrade. At 40¢ (x 60) it rests.
    await expectFail(place(A, author, "BUY_NO", 50, 10, [author]), "SelfTrade");
    assert.equal((await place(A, author, "BUY_NO", 40, 10)).pulled, usd(4.2));
    await expectFail(place(A, t[6], "SELL_YES", 54, 100), "NotEnoughShares");
    // The sells continuation: T1 lists 100 YES at 54; T6 takes them (NORMAL_YES).
    assert.equal((await place(A, t[1], "SELL_YES", 54, 100)).pulled, 0);
    assert.equal((await place(A, t[6], "BUY_YES", 54, 100, [t[1]])).pulled, usd(56.7));
    const p1 = await fetchPosition(A, t[1].publicKey);
    assert.deepEqual([p1.yes.toNumber(), p1.credit.toNumber()], [300 * SHARE, usd(54)]);
    const m = await fetchMarket(A);
    assert.isTrue(m.anyTransfer);
    assert.deepEqual([m.legSigma.toNumber(), m.legAuthor.toNumber()], [usd(43.62), usd(29.08)]);
    // Credit can be withdrawn at any time, by anyone, to the owner only.
    const before = await balance(tokenOf(t[1].publicKey));
    await payIx("withdrawCredit", A, t[1].publicKey).rpc();
    assert.equal((await balance(tokenOf(t[1].publicKey))) - before, usd(54));
  });

  it("SelfTrade fails the whole order; cancel pays a lock back, the seed's too; R8 refuses in order, for a key with no position too", async () => {
    const [m1] = makers;
    await place(A, m1, "BUY_NO", 46, 10); // ask at x = 54, ahead of T4's 55
    await expectFail(place(A, m1, "BUY_YES", 60, 10, [m1]), "SelfTrade");
    const book = await readBook(A);
    const mine = book.find((o) => o.owner === m1.publicKey.toBase58())!;
    await expectFail(cancelIx(A, m1, 999).rpc(), "NotResting");
    await expectFail(cancelIx(A, t[2], mine.id).rpc(), "NotOrderOwner");
    await expectFail(cancelIx(A, t[2], 1).rpc(), "NotOrderOwner");
    // A key that never placed an order here: the same refusals, in R8's
    // order, before its (missing) position is read.
    await expectFail(cancelIx(A, stranger, 999).rpc(), "NotResting");
    await expectFail(cancelIx(A, stranger, mine.id).rpc(), "NotOrderOwner");
    assert.isNull(await connection.getAccountInfo(positionPda(A, stranger.publicKey)));
    const before = await balance(tokenOf(m1.publicKey));
    const sig = await cancelIx(A, m1, mine.id).rpc();
    cu["cancel_order (R12 counted)"] = await cuOf(sig);
    assert.equal((await balance(tokenOf(m1.publicKey))) - before, mine.lock);
    await expectFail(cancelIx(A, m1, mine.id).rpc(), "NotResting");
    // R12: its placement and its cancel; the refused tries counted nothing.
    assert.equal((await windowOf(A, m1.publicKey))[1], 2);
    // The seed is an ordinary order: its owner cancels its 1,800 and gets $945 back.
    const b0 = await balance(tokenOf(author.publicKey));
    await cancelIx(A, author, 1).rpc();
    assert.equal((await balance(tokenOf(author.publicKey))) - b0, usd(945));
  });

  it("CU-READING: place_order with 0, 1, 4 and 8 fills; the 8-fill transaction's size", async () => {
    const C = await createMarket({ creator: author, author: author.publicKey, seed: 105 });
    for (const m of makers) {
      const r = await place(C, m, "BUY_NO", 45, 10); // asks at x = 55
      cu["place_order 0 fills, first order (creates the position)"] ??= r.cu;
    }
    cu["place_order 1 fill"] = (await place(C, takers[0], "BUY_YES", 55, 10, makers.slice(0, 1))).cu;
    cu["place_order 4 fills"] = (await place(C, takers[1], "BUY_YES", 55, 40, makers.slice(1, 5))).cu;
    for (const m of makers.slice(0, 5)) {
      const r = await place(C, m, "BUY_NO", 45, 10);
      cu["place_order 0 fills, existing position"] ??= r.cu;
    }
    // Resting now: makers 5–7, then 0–4: eight asks at 55. Named in the
    // reverse of the fill order: found by owner, any order fills.
    const reversed = [...makers.slice(5), ...makers.slice(0, 5)].reverse();
    const ix8 = placeIx(C, takers[2], "BUY_YES", 55, shares(80), reversed.map((m) => m.publicKey)).preInstructions([
      ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    ]);
    const tx = await ix8.transaction();
    tx.feePayer = wallet.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.sign(wallet, takers[2]);
    cu["place_order 8 fills: transaction bytes (limit 1,232)"] = tx.serialize().length;
    assert.isAtMost(tx.serialize().length, 1_232);
    const r8 = await place(C, takers[2], "BUY_YES", 55, 80, reversed);
    cu["place_order 8 fills"] = r8.cu;
    assert.equal(r8.pulled, usd(44) + usd(2.2));
    assert.isBelow(r8.cu, 1_400_000);
  });

  it("eviction takes the newest order at the worst level, the seed included (side_cap 2)", async () => {
    await updateConfig({ sideCap: 2 });
    const D = await createMarket({ creator: author, author: author.publicKey, seed: 105 });
    await updateConfig({ sideCap: 64 });
    const [, t1, t2] = t;
    const a = await place(D, t1, "BUY_YES", 52, 10);
    // Full: the worst level is the seed's 50, and an equal price is not better.
    assert.equal((await place(D, t2, "BUY_YES", 50, 10)).pulled, 0);
    // 51 is: the seed is evicted and its $105 credited; its owner's position is named.
    await expectFail(place(D, t2, "BUY_YES", 51, 10), "MakerAccountMismatch");
    await place(D, t2, "BUY_YES", 51, 10, [author]);
    assert.equal((await fetchPosition(D, author.publicKey)).credit.toNumber(), usd(105));
    // Then T2 evicts its own 51 with 53, and T1's 52 is next for 54.
    await place(D, t2, "BUY_YES", 53, 10, [t2]);
    await place(D, t[3], "BUY_YES", 54, 10, [t1]);
    assert.equal((await fetchPosition(D, t1.publicKey)).credit.toNumber(), a.pulled);
    assert.deepEqual((await readBook(D)).map((o) => o.id), [5, 6]);
    // R12 counts the evicting placements for their owner, never for a victim:
    // T2 placed three times (the book_full one too), T1 once.
    assert.equal((await windowOf(D, t2.publicKey))[1], 3);
    assert.equal((await windowOf(D, t1.publicKey))[1], 1);
    assert.equal((await windowOf(D, author.publicKey))[1], 0);
    const b0 = await balance(tokenOf(author.publicKey));
    await payIx("withdrawCredit", D, author.publicKey).rpc();
    assert.equal((await balance(tokenOf(author.publicKey))) - b0, usd(105));
    // A withdrawal is not counted either.
    assert.deepEqual(await windowOf(D, author.publicKey), [0, 0]);
  });

  it("the feed halt: every buy is FeedHalted; a sell, a full exit and a cancel go on, and the crank", async () => {
    const H = await createMarket({ creator: author, author: author.publicKey, seed: 105, feed: HALT_FEED });
    const H2 = await createMarket({ creator: author, author: author.publicKey, seed: 105, feed: HALT_FEED });
    const [h1, h2, h3] = halters;
    // Before the halt: h1's NO at 50 fills the seed (a MINT), so it holds 10
    // NO; h2 rests a 45¢ NO bid for 10 (an ask at x = 55); in H2, h3 rests a
    // YES bid at 40.
    await place(H, h1, "BUY_NO", 50, 10, [author]);
    await place(H, h2, "BUY_NO", 45, 10);
    const h3Bid = await place(H2, h3, "BUY_YES", 40, 10);
    await setFeedIx(HALT_FEED, false).rpc();
    assert.isFalse((await fetchFeed(HALT_FEED)).enabled);
    // No new market on it, and every buy on its live markets is refused,
    // of each kind, before the price is looked at (R3.2 before R3.3).
    await expectFail(createMarket({ creator: author, author: author.publicKey, seed: 105, feed: HALT_FEED }), "FeedNotAllowed");
    await expectFail(place(H, h3, "BUY_YES", 60, 10), "FeedHalted");
    await expectFail(place(H, h3, "BUY_NO", 60, 10), "FeedHalted");
    await expectFail(place(H, h3, "BUY_YES", 0, 10), "FeedHalted");
    await expectFail(place(H, h3, "BUY_NO", 100, 10), "FeedHalted");
    // A market on another feed is not halted.
    assert.equal((await place(A, h3, "BUY_YES", 30, 10)).pulled, usd(3.15));
    // A sell fills against the resting NO bid (NORMAL_NO): 5 NO at 45¢.
    assert.equal((await place(H, h1, "SELL_NO", 45, 5, [h2])).pulled, -usd(2.25));
    // A part of the rest under $1 is BelowMinimum; all of it is a full exit,
    // worth $0.50 at its own 10¢ limit, and it fills at h2's 45¢.
    await expectFail(place(H, h1, "SELL_NO", 10, 1, [h2]), "BelowMinimum");
    assert.equal((await place(H, h1, "SELL_NO", 10, 5, [h2])).pulled, -usd(2.25));
    const p1 = await fetchPosition(H, h1.publicKey);
    assert.deepEqual([p1.no.toNumber(), p1.credit.toNumber()], [0, 0]);
    assert.equal((await fetchPosition(H, h2.publicKey)).no.toNumber(), 10 * SHARE);
    assert.isTrue((await fetchMarket(H)).anyTransfer);
    // A cancel goes on: the seed's owner takes its remaining 190 back.
    const seed = (await readBook(H)).find((o) => o.id === 1)!;
    assert.equal(seed.left, 190 * SHARE);
    const b0 = await balance(tokenOf(author.publicKey));
    await cancelIx(H, author, 1).rpc();
    assert.equal((await balance(tokenOf(author.publicKey))) - b0, seed.lock);
    // The crank goes on: H2 never traded, so its creator cancels it, and the
    // crank gives the seed and h3's bid back. TradingClosed comes before
    // FeedHalted (R3.1 before R3.2).
    await cancelMarketIx(H2, author).rpc();
    await expectFail(place(H2, h3, "BUY_YES", 0, 10), "TradingClosed");
    await crank(H2, 5);
    assert.lengthOf(await readBook(H2), 0);
    assert.equal((await fetchPosition(H2, h3.publicKey)).credit.toNumber(), h3Bid.pulled);
    // The crank counts for no key: h3 still has only its one placement.
    assert.equal((await windowOf(H2, h3.publicKey))[1], 1);
  });

  it("R3.6: a full exit sells a whole free balance under $1, IOC filling or GTC resting; a part of it is BelowMinimum", async () => {
    // The seed is a YES bid at 10¢, below every exit here.
    const F = await createMarket({ creator: author, author: author.publicKey, seed: 105, seedPrice: 10 });
    const [x1, x2, x3, x4, x5] = exiters;
    await place(F, x1, "BUY_NO", 45, 10); // rests: an ask at x = 55
    await place(F, x2, "BUY_YES", 55, 2, [x1]); // 2 YES (a MINT): $1.10
    await place(F, x3, "BUY_YES", 55, 4, [x1]); // 4 YES
    // 1 of x2's 2 YES at 45¢ is $0.45: under $1 and not the whole balance.
    await expectFail(place(F, x2, "SELL_YES", 45, 1), "BelowMinimum");
    // All of it, $0.90 at 45¢, GTC: nothing crosses, so it rests.
    assert.equal((await place(F, x2, "SELL_YES", 45, 2)).pulled, 0);
    const rest = (await readBook(F)).find((o) => o.owner === x2.publicKey.toBase58())!;
    assert.deepEqual([rest.kind, rest.price, rest.left], [3, 45, 2 * SHARE]);
    // It fills later like any order: x4 buys the 2 at 45¢ (NORMAL_YES).
    assert.equal((await place(F, x4, "BUY_YES", 50, 2, [x2])).pulled, usd(0.9) + usd(0.045));
    // Only the free part counts: x3 rests 2 of its 4 YES at 60¢ ($1.20), and
    // its other 2 are then a full exit. IOC, it fills against x5's 50¢ bid.
    await place(F, x3, "SELL_YES", 60, 2);
    await place(F, x5, "BUY_YES", 50, 4); // rests: a bid at x = 50
    await expectFail(place(F, x3, "SELL_YES", 45, 1, [x5], true), "BelowMinimum");
    assert.equal((await place(F, x3, "SELL_YES", 45, 2, [x5], true)).pulled, -usd(1));
    assert.equal((await fetchPosition(F, x3.publicKey)).yes.toNumber(), 0);
    // A SELL_NO full exit: x1's 6 NO at 15¢ ($0.90), IOC, merges with x3's
    // resting 60¢ YES (x1 gets 40¢ a share), once x1 has cancelled its own bid.
    await cancelIx(F, x1, 2).rpc();
    assert.equal((await place(F, x1, "SELL_NO", 15, 6, [x3], true)).pulled, -usd(0.8));
    assert.equal((await fetchPosition(F, x1.publicKey)).no.toNumber(), 4 * SHARE);
  });

  it("R12: placements and cancels per key per window; RateLimited for both, after R3's and R8's other refusals", async () => {
    await updateConfig({ rateMax: 3, rateWindow: 3_600 });
    const R = await createMarket({ creator: author, author: author.publicKey, seed: 105 });
    await updateConfig({ rateMax: 30, rateWindow: 60 });
    const m = await fetchMarket(R);
    assert.deepEqual([m.rateMax, m.rateWindow], [3, 3_600]);
    const [r1, r2] = limited;
    await place(R, r1, "BUY_YES", 40, 10);
    // Refused instructions are never counted.
    await expectFail(place(R, r1, "BUY_YES", 40, 1), "BelowMinimum");
    await expectFail(place(R, r1, "SELL_YES", 40, 10), "NotEnoughShares");
    await place(R, r1, "BUY_YES", 41, 10);
    await place(R, r1, "BUY_YES", 42, 10, [], true); // an IOC that fills nothing counts too
    const [start, count] = await windowOf(R, r1.publicKey);
    assert.equal(count, 3);
    // The fourth placement is refused; R3's earlier refusals still come first.
    await expectFail(place(R, r1, "BUY_YES", 45, 10), "RateLimited");
    await expectFail(place(R, r1, "SELL_YES", 40, 10), "NotEnoughShares");
    await expectFail(place(R, r1, "BUY_YES", 45, 1), "BelowMinimum");
    // A cancel counts like a placement: R8's first three refusals come first.
    const mine = (await readBook(R)).find((o) => o.owner === r1.publicKey.toBase58())!;
    await expectFail(cancelIx(R, r1, 999).rpc(), "NotResting");
    await expectFail(cancelIx(R, r1, 1).rpc(), "NotOrderOwner"); // the seed is the author's
    await expectFail(cancelIx(R, r1, mine.id).rpc(), "RateLimited");
    assert.deepEqual(await windowOf(R, r1.publicKey), [start, 3]);
    // Per key: r2 is not limited by r1's count; the seed counted for nobody,
    // so the author's cancel of it is its first action.
    await place(R, r2, "BUY_YES", 40, 10);
    await cancelIx(R, author, 1).rpc();
    assert.equal((await windowOf(R, author.publicKey))[1], 1);
  });

  it("R12: the window resets once rate_window seconds have passed since it started", async () => {
    await updateConfig({ rateMax: 1, rateWindow: 10 });
    const R2 = await createMarket({ creator: author, author: author.publicKey, seed: 105 });
    await updateConfig({ rateMax: 30, rateWindow: 60 });
    const [r1] = limited;
    await placeIx(R2, r1, "BUY_YES", 40, shares(10), []).rpc();
    const [start, count] = await windowOf(R2, r1.publicKey);
    assert.equal(count, 1);
    await expectFail(placeIx(R2, r1, "BUY_YES", 41, shares(10), []).rpc(), "RateLimited");
    await waitForClock(start + 10);
    await placeIx(R2, r1, "BUY_YES", 41, shares(10), []).rpc();
    const [start2, count2] = await windowOf(R2, r1.publicKey);
    assert.isAtLeast(start2, start + 10);
    assert.equal(count2, 1);
  });

  let B: PublicKey;
  it("cancel_market voids before any fill (reason 3); the crank gives back; refunds pay the owners' associated accounts only; the void's legs are distributed", async () => {
    // The sponsor pays every rent in this market (the next spec gets it back).
    B = await createMarket({ creator, author: author.publicKey, seed: 105, payer: sponsor });
    const m0 = await fetchMarket(B);
    assert.deepEqual([m0.rakeBps, m0.authorBps, m0.creatorBps], [500, 100, 100]);
    const [, t1, t2] = t;
    const a = await place(B, t1, "BUY_YES", 45, 10, [], false, sponsor);
    const b = await place(B, t2, "BUY_NO", 40, 10, [], false, sponsor); // ask at x = 60: no cross with the seed
    await expectFail(cancelMarketIx(B, author).rpc(), "NotCreator");
    await cancelMarketIx(B, creator).rpc();
    await expectFail(cancelMarketIx(B, creator).rpc(), "MarketNotOpen");
    const m = await fetchMarket(B);
    assert.equal(m.voidReason, 3);
    await expectFail(place(B, t1, "BUY_YES", 50, 10), "TradingClosed");
    // R8's first refusal for every key, one with no position included.
    await expectFail(cancelIx(B, stranger, 2).rpc(), "TradingClosed");
    await expectFail(cancelIx(B, t1, 2).rpc(), "TradingClosed");
    // t1 holds nothing yet, but its bid still rests, and the crank gives it
    // back to this account: it cannot close.
    await expectFail(closePositionIx(B, t1.publicKey, sponsor.publicKey).rpc(), "BookNotEmpty");
    // Close crank in two batches; a wrong owner account fails it.
    await expectFail(
      program.methods
        .closeOrders(1)
        .accountsPartial({ market: B, book: bookPda(B) })
        .remainingAccounts([{ pubkey: positionPda(B, t1.publicKey), isSigner: false, isWritable: true }])
        .rpc(),
      "MakerAccountMismatch"
    );
    await crank(B, 2);
    await crank(B, 5);
    assert.lengthOf(await readBook(B), 0);
    // Now t1 holds credit: it closes only once paid.
    await expectFail(closePositionIx(B, t1.publicKey, sponsor.publicKey).rpc(), "PositionNotEmpty");
    // Permissionless pays go to the payee's associated account and no other,
    // even one the payee owns.
    const other = await createAccount(connection, wallet, usdcMint, t1.publicKey, Keypair.generate());
    await expectFail(payIx("withdrawCredit", B, t1.publicKey, other).rpc(), "WrongTokenAccounts");
    await expectFail(payIx("claimThesis", B, t1.publicKey, other).rpc(), "WrongTokenAccounts");
    // Refunds: each key gets exactly what it put in.
    for (const [k, want] of [[creator, usd(105)], [t1, a.pulled], [t2, b.pulled]] as [Keypair, number][]) {
      const before = await balance(tokenOf(k.publicKey));
      await payIx("claimThesis", B, k.publicKey).rpc();
      assert.equal((await balance(tokenOf(k.publicKey))) - before, want);
    }
    assert.equal(await balance(vaultPda(B)), 0);
    // The void pays the legs as a resolution does. No fill, so they are 0
    // here, but distribute runs on a void (it took only resolved markets).
    const authorOther = await createAccount(connection, wallet, usdcMint, author.publicKey, Keypair.generate());
    await expectFail(distributeIx(B, "author", authorOther).rpc(), "WrongFeeRecipient");
    await expectFail(distributeIx(B, "sigma", tokenOf(author.publicKey)).rpc(), "WrongFeeRecipient");
    const legs: [Leg, PublicKey][] = [
      ["sigma", tokenOf(sigma.publicKey)],
      ["author", tokenOf(author.publicKey)],
      ["creator", tokenOf(creator.publicKey)],
    ];
    for (const [leg, to] of legs) {
      await distributeIx(B, leg, to).rpc();
      await expectFail(distributeIx(B, leg, to).rpc(), "LegAlreadyPaid");
    }
    const after = await fetchMarket(B);
    assert.deepEqual([after.paidSigma, after.paidAuthor, after.paidCreator], [true, true, true]);
    assert.deepEqual([after.legSigma.toNumber(), after.legAuthor.toNumber(), after.legCreator.toNumber()], [0, 0, 0]);
  });

  it("rent back to whoever paid it: the book, then each position, then the market and its vault, sweeping a stray transfer to the treasury", async () => {
    const [, t1, t2] = t;
    const payer = sponsor.publicKey;
    /** The sponsor's whole balance moved by `sig`, and nothing else meanwhile. */
    const refunded = async (sig: string, before: number) => {
      const moved = await lamportsMoved(sig, payer);
      assert.equal((await connection.getBalance(payer, "confirmed")) - before, moved);
      return moved;
    };
    // A position cannot close while its market is open.
    await expectFail(closePositionIx(A, t[6].publicKey).rpc(), "NotResolved");
    // The market waits for its book...
    await expectFail(closeMarketIx(B, tokenOf(sigma.publicKey), payer).rpc(), "BookOpen");
    // The book's rent goes back to whoever paid it, and to nobody else.
    assert.equal((await fetchMarket(B)).rentPayer.toBase58(), payer.toBase58());
    await expectFail(closeBookIx(B).rpc(), "Unauthorized");
    const bookRent = await lamports(bookPda(B));
    let before = await connection.getBalance(payer, "confirmed");
    const bookSig = await sendAs(closeBookIx(B, payer), feeKey);
    assert.isNull(await connection.getAccountInfo(bookPda(B)));
    assert.equal(await refunded(bookSig, before), bookRent);
    // ... and for every position.
    await expectFail(closeMarketIx(B, tokenOf(sigma.publicKey), payer).rpc(), "PositionsOpen");
    await expectFail(closePositionIx(B, t1.publicKey, t2.publicKey).rpc(), "Unauthorized");
    await expectFail(closePositionIx(B, t1.publicKey, wallet.publicKey).rpc(), "Unauthorized");
    assert.equal((await fetchMarket(B)).openPositions, 3);
    for (const k of [creator, t1, t2]) {
      const p = await fetchPosition(B, k.publicKey);
      assert.equal(p.rentPayer.toBase58(), payer.toBase58());
      const rent = await lamports(positionPda(B, k.publicKey));
      before = await connection.getBalance(payer, "confirmed");
      const sig = await sendAs(closePositionIx(B, k.publicKey, payer), feeKey);
      cu["close_thesis_position"] ??= await cuOf(sig);
      assert.isNull(await connection.getAccountInfo(positionPda(B, k.publicKey)));
      assert.equal(await refunded(sig, before), rent);
    }
    assert.equal((await fetchMarket(B)).openPositions, 0);
    // USDC sent straight to the vault is owed to nobody.
    await transfer(connection, wallet, tokenOf(t[3].publicKey), vaultPda(B), t[3], usd(3));
    await expectFail(closeMarketIx(B, tokenOf(author.publicKey), payer).rpc(), "WrongFeeRecipient");
    await expectFail(closeMarketIx(B, tokenOf(sigma.publicKey), t1.publicKey).rpc(), "Unauthorized");
    await expectFail(closeMarketIx(B, tokenOf(sigma.publicKey), wallet.publicKey).rpc(), "Unauthorized");
    const rents = (await lamports(vaultPda(B))) + (await lamports(B));
    const treasury0 = await balance(tokenOf(sigma.publicKey));
    before = await connection.getBalance(payer, "confirmed");
    const sig = await sendAs(closeMarketIx(B, tokenOf(sigma.publicKey), payer), feeKey);
    cu["close_thesis_market (sweeping $3)"] = await cuOf(sig);
    assert.equal((await balance(tokenOf(sigma.publicKey))) - treasury0, usd(3));
    assert.isNull(await connection.getAccountInfo(vaultPda(B)));
    assert.isNull(await connection.getAccountInfo(B));
    assert.equal(await refunded(sig, before), rents);
  });

  (SLOW ? it : it.skip)("the close crank on an open market from closes_at; then R8's TradingClosed for every key (slow: 4 minutes)", async () => {
    const E = await createMarket({ creator: author, author: author.publicKey, seed: 105, windowSecs: 300 });
    const [, t1] = t;
    const a = await place(E, t1, "BUY_YES", 45, 10);
    await expectFail(crank(E, 5), "TradingOpen");
    const m = await fetchMarket(E);
    await waitForClock(m.closesAt.toNumber());
    await expectFail(place(E, t1, "BUY_YES", 45, 10), "TradingClosed");
    // After the close a cancel is TradingClosed, for the order's owner and
    // for a key with no position alike.
    await expectFail(cancelIx(E, t1, 2).rpc(), "TradingClosed");
    await expectFail(cancelIx(E, stranger, 2).rpc(), "TradingClosed");
    await crank(E, 5);
    const p = await fetchPosition(E, t1.publicKey);
    assert.equal(p.credit.toNumber(), a.pulled);
  });
});
