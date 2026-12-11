/**
 * Thesis markets' order book — localnet integration tests.
 * Program under test: programs/prediction-escrow (thesis.rs over book.rs;
 * docs/platform-audit-2026-12-08/THESIS-BOOK-SPEC.md, "Solana prediction-escrow").
 *
 * Runs in the full localnet suite (scripts/test-localnet.sh), or alone:
 *   scripts/test-localnet.sh tests/thesis-book.test.ts
 *
 * Covers: config gating; create posting the seed as order #1, an ordinary
 * order whose amount includes its fee; the spec's worked example on chain, to
 * the unit; makers credited from remaining accounts and MakerAccountMismatch
 * when they do not match the book; no key carved out (the author buys NO);
 * SelfTrade; cancel and its refusals, the seed cancelled by its owner;
 * eviction crediting the victim, the seed included;
 * cancel_market (void reason 3), the close crank, refunds that empty the vault,
 * and the book's rent coming back; compute for place_order with 0, 1, 4 and 8
 * fills (printed as CU-READING lines).
 *
 * NOT covered here: resolve and advance_anchor need a Pyth receiver-owned
 * PriceUpdateV2 whose publish times follow this run's deadline, which a shared
 * validator cannot preload; their rules are host-tested in thesis.rs
 * (evidence, the retry ladder, the exact threshold compare). admin_void needs
 * 24 hours. The close crank on an OPEN market needs its closes_at to pass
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
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  createAssociatedTokenAccountIdempotent,
  getAccount,
  mintTo,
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
const programDataPda = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], UPGRADEABLE_LOADER)[0];

const KIND = {
  BUY_YES: { buyYes: {} },
  BUY_NO: { buyNo: {} },
  SELL_YES: { sellYes: {} },
  SELL_NO: { sellNo: {} },
} as const;
type KindName = keyof typeof KIND;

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
interface ConfigAcct { marketCount: BN; sideCap: number; fillCap: number }
interface MarketAcct {
  rakeBps: number; authorBps: number; creatorBps: number; nextId: BN; closesAt: BN; resolvesAt: BN;
  sets: BN; legSigma: BN; legAuthor: BN; legCreator: BN; anyFill: boolean; anyTransfer: boolean; voidReason: number;
}
interface PositionAcct { yes: BN; no: BN; paidValue: BN; rakePaid: BN; credit: BN }
const client = <T,>(name: string) =>
  (program.account as unknown as Record<string, { fetch(k: PublicKey): Promise<T> }>)[name];
const fetchConfig = () => client<ConfigAcct>("thesisConfig").fetch(configPda);
const fetchMarket = (m: PublicKey) => client<MarketAcct>("thesisMarket").fetch(m);
const fetchPosition = (m: PublicKey, owner: PublicKey) => client<PositionAcct>("thesisPosition").fetch(positionPda(m, owner));

/* ── instruction builders ── */
async function createMarket(o: {
  creator: Keypair;
  author: PublicKey;
  seed: number;
  seedPrice?: number;
  windowSecs?: number;
}): Promise<PublicKey> {
  const cfg = await fetchConfig();
  const market = marketPda(cfg.marketCount);
  await program.methods
    .createThesisMarket({
      author: o.author,
      feedId: Array.from(Buffer.alloc(32, 7)),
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
      payer: wallet.publicKey,
      creatorToken: tokenOf(o.creator.publicKey),
      usdcMint,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .signers([o.creator])
    .rpc();
  return market;
}

function placeIx(market: PublicKey, owner: Keypair, kind: KindName, price: number, qty: BN, makers: PublicKey[], ioc = false) {
  return program.methods
    .placeOrder(KIND[kind], price, qty, ioc ? { ioc: {} } : { gtc: {} })
    .accountsPartial({
      config: configPda,
      market,
      book: bookPda(market),
      vault: vaultPda(market),
      position: positionPda(market, owner.publicKey),
      owner: owner.publicKey,
      payer: wallet.publicKey,
      ownerToken: tokenOf(owner.publicKey),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(makers.map((k) => ({ pubkey: positionPda(market, k), isSigner: false, isWritable: true })))
    .signers([owner]);
}

/** Place an order; returns what it pulled from (or paid to) the owner, and the CU it used. */
async function place(market: PublicKey, owner: Keypair, kind: KindName, price: number, n: number, makers: Keypair[] = [], ioc = false) {
  const before = await balance(tokenOf(owner.publicKey));
  const sig = await placeIx(market, owner, kind, price, shares(n), makers.map((m) => m.publicKey), ioc)
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })])
    .rpc();
  const after = await balance(tokenOf(owner.publicKey));
  await connection.confirmTransaction(sig, "confirmed");
  let tx = null;
  for (let i = 0; i < 20 && !tx; i++) {
    tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx) await new Promise((r) => setTimeout(r, 250));
  }
  return { pulled: before - after, cu: tx?.meta?.computeUnitsConsumed ?? -1 };
}

function payIx(kind: "withdrawCredit" | "claimThesis", market: PublicKey, owner: PublicKey) {
  if (kind === "withdrawCredit") {
    return program.methods.withdrawCredit().accountsPartial({
      market,
      vault: vaultPda(market),
      position: positionPda(market, owner),
      to: tokenOf(owner),
      tokenProgram: TOKEN_PROGRAM_ID,
    });
  }
  return program.methods.claimThesis().accountsPartial({
    market,
    vault: vaultPda(market),
    position: positionPda(market, owner),
    to: tokenOf(owner),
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
const t = Array.from({ length: 7 }, () => Keypair.generate()); // t[1]..t[6]
const makers = Array.from({ length: 8 }, () => Keypair.generate());
const takers = Array.from({ length: 3 }, () => Keypair.generate());

describe("thesis book (prediction-escrow)", () => {
  before(async () => {
    usdcMint = await createMint(connection, wallet, wallet.publicKey, null, 6);
    for (const k of [author, creator, ...t, ...makers, ...takers]) await fund(k, 5_000);
    const existing = await connection.getAccountInfo(configPda);
    if (existing) {
      // A rerun on a kept ledger: point the config at this run's mint is not
      // possible (usdc_mint is fixed), so this suite needs a fresh ledger.
      throw new Error("thesis_config already exists: run on a fresh ledger (scripts/test-localnet.sh resets it)");
    }
  });

  it("init_thesis_config: only the upgrade authority, within the bounds", async () => {
    const args = {
      authority: wallet.publicKey,
      overrideAuthority: override.publicKey,
      treasury: tokenOf(author.publicKey),
      usdcMint,
      sigmaBps: 300,
      authorBps: 100,
      creatorBps: 100,
      minSeed: new BN(usd(100)),
      maxSeed: new BN(usd(10_000)),
      minTrade: new BN(usd(1)),
      sideCap: 65,
      fillCap: 8,
      sells: true,
    };
    const ix = (a: typeof args, payer: Keypair) =>
      program.methods
        .initThesisConfig(a)
        .accountsPartial({ config: configPda, payer: payer.publicKey, programData: programDataPda, systemProgram: SystemProgram.programId })
        .signers([payer]);
    await expectFail(ix({ ...args, sideCap: 64 }, author).rpc(), "Unauthorized");
    await expectFail(ix(args, wallet).rpc(), "BadThesisConfig"); // 65 a side would not fit one allocation
    await ix({ ...args, sideCap: 64 }, wallet).rpc();
    const cfg = await fetchConfig();
    assert.equal(cfg.sideCap, 64);
    assert.equal(cfg.fillCap, 8);
  });

  let A: PublicKey;
  it("create: the seed is order #1, an ordinary YES bid whose amount includes its fee", async () => {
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
  });

  it("the spec's worked example, to the unit, with makers named in the remaining accounts", async () => {
    const [, t1, t2, t3, t4, t5] = t;
    assert.equal((await place(A, t1, "BUY_YES", 55, 400)).pulled, usd(231));
    // T2's NO fills T1 first (the better price), then the seed: two makers.
    await expectFail(place(A, t2, "BUY_NO", 50, 600, [t1]), "MakerAccountMismatch");
    await expectFail(place(A, t2, "BUY_NO", 50, 600, [author, t1]), "MakerAccountMismatch");
    assert.equal((await place(A, t2, "BUY_NO", 50, 600, [t1, author])).pulled, usd(294));
    assert.equal((await place(A, t3, "BUY_YES", 60, 500)).pulled, usd(315));
    assert.equal((await place(A, t4, "BUY_NO", 45, 1_000, [t3])).pulled, usd(446.25));
    assert.equal((await place(A, t5, "BUY_YES", 56, 300, [t4])).pulled, usd(173.25));

    const m = await fetchMarket(A);
    assert.equal(m.sets.toNumber(), 1_400 * SHARE);
    assert.deepEqual([m.legSigma.toNumber(), m.legAuthor.toNumber(), m.legCreator.toNumber()], [usd(42), usd(28), 0]);
    assert.isTrue(m.anyFill);
    assert.isFalse(m.anyTransfer);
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

  it("SelfTrade fails the whole order; cancel pays a lock back, the seed's too; cancel refuses in order", async () => {
    const [m1] = makers;
    await place(A, m1, "BUY_NO", 46, 10); // ask at x = 54, ahead of T4's 55
    await expectFail(place(A, m1, "BUY_YES", 60, 10, [m1]), "SelfTrade");
    const book = await readBook(A);
    const mine = book.find((o) => o.owner === m1.publicKey.toBase58())!;
    const cancel = (who: Keypair, id: number) =>
      program.methods
        .cancelOrder(new BN(id))
        .accountsPartial({
          market: A,
          book: bookPda(A),
          vault: vaultPda(A),
          position: positionPda(A, who.publicKey),
          owner: who.publicKey,
          ownerToken: tokenOf(who.publicKey),
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([who])
        .rpc();
    await expectFail(cancel(m1, 999), "NotResting");
    await expectFail(cancel(t[2], mine.id), "NotOrderOwner");
    await expectFail(cancel(t[2], 1), "NotOrderOwner");
    const before = await balance(tokenOf(m1.publicKey));
    await cancel(m1, mine.id);
    assert.equal((await balance(tokenOf(m1.publicKey))) - before, mine.lock);
    await expectFail(cancel(m1, mine.id), "NotResting");
    // The seed is an ordinary order: its owner cancels its 1,800 and gets $945 back.
    const b0 = await balance(tokenOf(author.publicKey));
    await cancel(author, 1);
    assert.equal((await balance(tokenOf(author.publicKey))) - b0, usd(945));
  });

  it("CU-READING: place_order with 0, 1, 4 and 8 fills", async () => {
    const C = await createMarket({ creator: author, author: author.publicKey, seed: 105 });
    const readings: Record<string, number> = {};
    for (const m of makers) {
      const r = await place(C, m, "BUY_NO", 45, 10); // asks at x = 55
      readings["0 fills, first order (creates the position)"] ??= r.cu;
    }
    readings["1 fill"] = (await place(C, takers[0], "BUY_YES", 55, 10, makers.slice(0, 1))).cu;
    readings["4 fills"] = (await place(C, takers[1], "BUY_YES", 55, 40, makers.slice(1, 5))).cu;
    for (const m of makers.slice(0, 5)) {
      const r = await place(C, m, "BUY_NO", 45, 10);
      readings["0 fills, existing position"] ??= r.cu;
    }
    // Resting now: makers 5–7, then 0–4: eight asks at 55.
    const eight = [...makers.slice(5), ...makers.slice(0, 5)];
    const r8 = await place(C, takers[2], "BUY_YES", 55, 80, eight);
    readings["8 fills"] = r8.cu;
    assert.equal(r8.pulled, usd(44) + usd(2.2));
    for (const [k, v] of Object.entries(readings)) console.log(`      CU-READING place_order ${k}: ${v}`);
    assert.isBelow(readings["8 fills"], 1_400_000);
  });

  it("eviction takes the newest order at the worst level, the seed included (side_cap 2)", async () => {
    const upd = (sideCap: number) =>
      program.methods
        .updateThesisConfig({
          treasury: null, sigmaBps: null, authorBps: null, creatorBps: null, minSeed: null, maxSeed: null,
          minTrade: null, sideCap, fillCap: null, sells: null, paused: null,
        })
        .accountsPartial({ config: configPda, authority: wallet.publicKey })
        .rpc();
    await upd(2);
    const D = await createMarket({ creator: author, author: author.publicKey, seed: 105 });
    await upd(64);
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
    const b0 = await balance(tokenOf(author.publicKey));
    await payIx("withdrawCredit", D, author.publicKey).rpc();
    assert.equal((await balance(tokenOf(author.publicKey))) - b0, usd(105));
  });

  it("cancel_market voids before any fill (reason 3); the crank gives back; refunds empty the vault", async () => {
    const B = await createMarket({ creator, author: author.publicKey, seed: 105 });
    const m0 = await fetchMarket(B);
    assert.deepEqual([m0.rakeBps, m0.authorBps, m0.creatorBps], [500, 100, 100]);
    const [, t1, t2] = t;
    const a = await place(B, t1, "BUY_YES", 45, 10);
    const b = await place(B, t2, "BUY_NO", 40, 10); // ask at x = 60: no cross with the seed
    const cancelMarket = (who: Keypair) =>
      program.methods.cancelThesisMarket().accountsPartial({ market: B, creator: who.publicKey }).signers([who]).rpc();
    await expectFail(cancelMarket(author), "NotCreator");
    await cancelMarket(creator);
    await expectFail(cancelMarket(creator), "MarketNotOpen");
    const m = await fetchMarket(B);
    assert.equal(m.voidReason, 3);
    await expectFail(place(B, t1, "BUY_YES", 50, 10), "TradingClosed");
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
    // Refunds: each key gets exactly what it put in.
    const paid: Record<string, number> = {};
    for (const [k, want] of [[creator, usd(105)], [t1, a.pulled], [t2, b.pulled]] as [Keypair, number][]) {
      const before = await balance(tokenOf(k.publicKey));
      await payIx("claimThesis", B, k.publicKey).rpc();
      paid[k.publicKey.toBase58()] = (await balance(tokenOf(k.publicKey))) - before;
      assert.equal(paid[k.publicKey.toBase58()], want);
    }
    assert.equal(await balance(vaultPda(B)), 0);
    // The book's rent goes back to whoever paid it.
    const rent = (await connection.getAccountInfo(bookPda(B)))!.lamports;
    const before = await connection.getBalance(wallet.publicKey);
    await program.methods.closeThesisBook().accountsPartial({ market: B, book: bookPda(B), rentPayer: wallet.publicKey }).rpc();
    assert.isNull(await connection.getAccountInfo(bookPda(B)));
    assert.isAbove((await connection.getBalance(wallet.publicKey)) - before, rent - 10_000);
  });

  (process.env.THESIS_SLOW === "1" ? it : it.skip)("the close crank on an open market from closes_at (slow: 4 minutes)", async () => {
    const E = await createMarket({ creator: author, author: author.publicKey, seed: 105, windowSecs: 300 });
    const [, t1] = t;
    const a = await place(E, t1, "BUY_YES", 45, 10);
    await expectFail(crank(E, 5), "TradingOpen");
    const m = await fetchMarket(E);
    while (((await connection.getBlockTime(await connection.getSlot())) ?? 0) < m.closesAt.toNumber()) {
      await new Promise((r) => setTimeout(r, 5_000));
    }
    await expectFail(place(E, t1, "BUY_YES", 45, 10), "TradingClosed");
    await crank(E, 5);
    const p = await fetchPosition(E, t1.publicKey);
    assert.equal(p.credit.toNumber(), a.pulled);
  });
});
