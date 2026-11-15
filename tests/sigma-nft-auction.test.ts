/**
 * Sigma NFT auction — localnet integration tests.
 * Program under test: programs/sigma-nft-auction (scope:
 * docs/auction-settlement-scope-2026-11-14.md, founder decisions §8/§8a/§8b).
 *
 * Runs on the validator scripts/test-localnet.sh starts, which loads this
 * program (upgradeable, authority = the provider wallet, so the config gate
 * can be satisfied), sigma_nft_royalty, and Metaplex Core from
 * tests/fixtures/mpl_core.so at its real id.
 *
 *   ./scripts/test-localnet.sh tests/sigma-nft-auction.test.ts
 *
 * Localnet cannot warp its clock, so `before` lowers the config's listing
 * floor to 2 s and the anti-snipe window to 3 s (both config values with
 * compiled bounds; the defaults are 3_600 and 120). The auctions here run a
 * few seconds and the suite sleeps through them. The D6 unwind delay stays at
 * its 24 h default for every listing except the unwind specs, which lower it
 * for their own listings only (it is snapshotted at listing).
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import { PublicKey, Keypair, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { assert } from "chai";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, generateSigner, publicKey as umiPk, type Umi, type TransactionBuilder } from "@metaplex-foundation/umi";
import { base58 } from "@metaplex-foundation/umi/serializers";
import { fromWeb3JsKeypair, toWeb3JsPublicKey } from "@metaplex-foundation/umi-web3js-adapters";
import {
  mplCore,
  createCollectionV1,
  createV1,
  pluginAuthorityPair,
  updateV2,
  baseUpdateAuthority,
  updateCollectionPlugin,
} from "@metaplex-foundation/mpl-core";

const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);
const connection = provider.connection;

// ── CONFIRM BY POLLING, NOT THE WEBSOCKET ──
// The localnet signatureSubscribe can go silent and every confirm then times
// out after 30 s even though the transaction landed (memory: localnet confirm
// flake; it hit this suite's second run 13/15). Anchor's sendAndConfirm and
// requestAirdrop both go through connection.confirmTransaction, so polling
// signature status here covers every send in the file.
const pollConfirm = async (sig: string) => {
  for (let i = 0; i < 120; i++) {
    const st = (await connection.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw Object.assign(new Error(`transaction ${sig} failed: ${JSON.stringify(st.err)}`), { logs: [] });
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`transaction ${sig} not confirmed in 30 s (polled)`);
};
(connection as any).confirmTransaction = async (arg: any) => {
  await pollConfirm(typeof arg === "string" ? arg : arg.signature);
  return { context: { slot: 0 }, value: { err: null } };
};
const wallet = (provider.wallet as anchor.Wallet).payer;

const IDL_PATH = path.join(process.cwd(), "target", "idl", "sigma_nft_auction.json");
const ROYALTY_IDL_PATH = path.join(process.cwd(), "target", "idl", "sigma_nft_royalty.json");
const HAS_IDL = fs.existsSync(IDL_PATH) && fs.existsSync(ROYALTY_IDL_PATH);
let program: anchor.Program;
let royalty: anchor.Program;
let acc: any;
if (HAS_IDL) {
  program = new anchor.Program(JSON.parse(fs.readFileSync(IDL_PATH, "utf8")) as anchor.Idl, provider);
  royalty = new anchor.Program(JSON.parse(fs.readFileSync(ROYALTY_IDL_PATH, "utf8")) as anchor.Idl, provider);
  acc = program.account as any;
}

const MPL_CORE = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
const BPF_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const SIGMA_FEE_BPS = 100;
const START = 10_000_000; // 0.01 SOL
const INCREMENT = 1_000_000;
const DURATION = 4; // seconds; the before() hook lowers the config floor to 2
const ANTI_SNIPE = 3;

const configAuthority = Keypair.generate();
const treasury = Keypair.generate();

// ── helpers ──────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function airdrop(pk: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

async function funded(sol = 5): Promise<Keypair> {
  const k = Keypair.generate();
  await airdrop(k.publicKey, sol);
  return k;
}

function umiFor(k: Keypair): Umi {
  return createUmi(connection.rpcEndpoint, "confirmed").use(mplCore()).use(keypairIdentity(fromWeb3JsKeypair(k)));
}

/** umi send, confirmed by the same polling as everything else. */
async function umiSend(b: TransactionBuilder, umi: Umi) {
  const sig = await b.send(umi, { skipPreflight: false });
  await pollConfirm(base58.deserialize(sig)[0]);
}

/** ImmutableMetadata that nobody can ever remove (§8.6 requires authority None). */
const lockedMetadata = () => pluginAuthorityPair({ type: "ImmutableMetadata", authority: { __kind: "None" } });

const pda = (seeds: (Buffer | Uint8Array)[], pid = program.programId) =>
  PublicKey.findProgramAddressSync(seeds, pid)[0];
const configPda = () => pda([Buffer.from("config")]);
const creditPda = (owner: PublicKey) => pda([Buffer.from("credit"), owner.toBuffer()]);
const auctionPda = (asset: PublicKey, nonce: number) =>
  pda([Buffer.from("auction"), asset.toBuffer(), new BN(nonce).toArrayLike(Buffer, "le", 8)]);
const royaltyPda = (collection: PublicKey) =>
  pda([Buffer.from("royalty"), collection.toBuffer()], royalty.programId);

async function expectErr(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e: any) {
    const got = e?.error?.errorCode?.code ?? "";
    const text = `${got} ${e?.message ?? ""} ${(e?.logs ?? []).join(" ")}`;
    assert.include(text, code, `expected ${code}, got: ${text.slice(0, 600)}`);
    return;
  }
  assert.fail(`expected ${code}, but it succeeded`);
}

/** Chain time, not wall time: the validator's clock is what settle checks. */
async function chainNow(): Promise<number> {
  const slot = await connection.getSlot("confirmed");
  return (await connection.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
}
async function waitPast(ts: number) {
  for (let i = 0; i < 120; i++) {
    if ((await chainNow()) > ts) return;
    await sleep(500);
  }
  throw new Error(`chain clock never passed ${ts}`);
}

type CollectionOpts = {
  royaltyBps?: number;
  immutable?: boolean;
  royaltyTreasury?: PublicKey;
  royaltiesCreator?: PublicKey; // override the plugin's creator (foreign wiring)
  extraPlugins?: any[];
  initRoyalty?: boolean;
};

/** A Sigma-shaped collection: Royalties → the royalty PDA at 100%, plus
 *  ImmutableMetadata unless told otherwise, and its royalty config. */
async function makeCollection(creator: Keypair, o: CollectionOpts = {}) {
  const umi = umiFor(creator);
  const signer = generateSigner(umi);
  const collection = toWeb3JsPublicKey(signer.publicKey);
  const rc = royaltyPda(collection);
  const r = o.royaltyBps ?? 250;
  const plugins: any[] = [
    pluginAuthorityPair({
      type: "Royalties",
      data: {
        basisPoints: SIGMA_FEE_BPS + r,
        creators: [{ address: umiPk((o.royaltiesCreator ?? rc).toBase58()), percentage: 100 }],
        ruleSet: { __kind: "None" },
      },
    }),
    ...(o.immutable === false ? [] : [lockedMetadata()]),
    ...(o.extraPlugins ?? []),
  ];
  await umiSend(createCollectionV1(umi, { collection: signer, name: "Sigma Test", uri: "https://sigma.test/c.json", plugins }), umi);
  if (o.initRoyalty !== false) {
    await royalty.methods
      .initialize(r)
      .accounts({
        creator: creator.publicKey,
        collection,
        treasury: o.royaltyTreasury ?? treasury.publicKey,
        config: rc,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
  }
  return { collection, royaltyConfig: rc, royaltyBps: r };
}

async function mintAsset(creator: Keypair, collection: PublicKey, owner: PublicKey, plugins: any[] = []) {
  const umi = umiFor(creator);
  const signer = generateSigner(umi);
  await umiSend(
    createV1(umi, {
      asset: signer,
      collection: umiPk(collection.toBase58()),
      owner: umiPk(owner.toBase58()),
      name: "Sigma #1",
      uri: "https://sigma.test/1.json",
      plugins,
    }),
    umi,
  );
  return toWeb3JsPublicKey(signer.publicKey);
}

/** The asset's owner, read at the provider's own commitment. An umi fetch
 *  reads at `confirmed` and can trail a transaction the provider just saw at
 *  `processed`. AssetV1 layout: key (1 byte), then owner (32). */
async function ownerOf(asset: PublicKey): Promise<string> {
  const info = await connection.getAccountInfo(asset, provider.opts.commitment ?? "processed");
  assert.isNotNull(info, "asset account exists");
  assert.equal(info!.data[0], 1, "Key::AssetV1");
  return new PublicKey(info!.data.subarray(1, 33)).toBase58();
}

const metaHash = (s = "final metadata") => Array.from(crypto.createHash("sha256").update(s).digest());

async function list(
  seller: Keypair,
  asset: PublicKey,
  c: { collection: PublicKey; royaltyConfig: PublicKey },
  over: Partial<{ nonce: number; start: number; inc: number; reserve: number; duration: number; hash: number[] }> = {},
) {
  const nonce = over.nonce ?? 0;
  const auction = auctionPda(asset, nonce);
  await program.methods
    .createAuction(
      new BN(nonce),
      new BN(over.start ?? START),
      new BN(over.inc ?? INCREMENT),
      new BN(over.reserve ?? 0),
      new BN(over.duration ?? DURATION),
      over.hash ?? metaHash(),
    )
    .accounts({
      seller: seller.publicKey,
      config: configPda(),
      asset,
      collection: c.collection,
      royaltyConfig: c.royaltyConfig,
      auction,
      sellerCredit: creditPda(seller.publicKey),
      mplCoreProgram: MPL_CORE,
      systemProgram: SystemProgram.programId,
    })
    .signers([seller])
    .rpc();
  return auction;
}

async function bid(bidder: Keypair, auction: PublicKey, amount: number) {
  const a = await acc.auction.fetch(auction);
  const prev = a.bidCount > 0 ? creditPda(a.topBidder) : null;
  return program.methods
    .bid(new BN(amount))
    .accounts({
      bidder: bidder.publicKey,
      auction,
      bidderCredit: creditPda(bidder.publicKey),
      previousBidderCredit: prev,
      systemProgram: SystemProgram.programId,
    })
    .signers([bidder])
    .rpc();
}

async function settle(
  auction: PublicKey,
  cranker: Keypair = wallet,
  recipientOverride?: PublicKey,
  topBidderCreditOverride?: PublicKey | null,
) {
  const a = await acc.auction.fetch(auction);
  // Mirrors the program's is_sale: unwind (D6) turns a sale off.
  const sold = !a.unwound && a.bidCount > 0 && a.topBid.gte(a.reservePrice);
  const recipient = recipientOverride ?? (sold ? a.topBidder : a.seller);
  const refund =
    topBidderCreditOverride !== undefined ? topBidderCreditOverride : !sold && a.topBid.gtn(0) ? creditPda(a.topBidder) : null;
  return program.methods
    .settle()
    .accounts({
      cranker: cranker.publicKey,
      auction,
      seller: a.seller,
      asset: a.asset,
      collection: a.collection,
      recipient,
      royaltyConfig: a.royaltyConfig,
      sellerCredit: creditPda(a.seller),
      topBidderCredit: refund,
      mplCoreProgram: MPL_CORE,
      systemProgram: SystemProgram.programId,
    })
    .signers(cranker === wallet ? [] : [cranker])
    .rpc();
}

async function credit(owner: PublicKey): Promise<number> {
  const c = await acc.credit.fetchNullable(creditPda(owner));
  return c ? c.amount.toNumber() : 0;
}

// ── suite ────────────────────────────────────────────────────────────────────

(HAS_IDL ? describe : describe.skip)("sigma-nft-auction", () => {
  before(async () => {
    await airdrop(configAuthority.publicKey, 1);
    const programData = pda([program.programId.toBuffer()], BPF_UPGRADEABLE);
    const stranger = await funded(1);
    // Only the upgrade authority may claim the config.
    await expectErr(
      program.methods
        .initializeConfig(configAuthority.publicKey, treasury.publicKey)
        .accounts({ payer: stranger.publicKey, config: configPda(), program: program.programId, programData, systemProgram: SystemProgram.programId })
        .signers([stranger])
        .rpc(),
      "Unauthorized",
    );
    await program.methods
      .initializeConfig(configAuthority.publicKey, treasury.publicKey)
      .accounts({ payer: wallet.publicKey, config: configPda(), program: program.programId, programData, systemProgram: SystemProgram.programId })
      .rpc();
    const c = await acc.auctionConfig.fetch(configPda());
    assert.equal(c.configAuthority.toBase58(), configAuthority.publicKey.toBase58(), "config authority is the dedicated key, not the deployer");
    assert.equal(c.minDurationSecs.toNumber(), 3600);
    assert.equal(c.antiSnipeSecs.toNumber(), 120);
    assert.equal(c.unwindDelaySecs.toNumber(), 86_400, "D6: a sale may retry delivery for 24 h by default");
    // The upgrade authority is NOT the config authority.
    await expectErr(
      program.methods.updateConfig(null, null, true, null, null, null).accounts({ configAuthority: wallet.publicKey, config: configPda() }).rpc(),
      "Unauthorized",
    );
    // Localnet-only tuning (no clock warp).
    await program.methods
      .updateConfig(null, null, null, new BN(2), new BN(ANTI_SNIPE), null)
      .accounts({ configAuthority: configAuthority.publicKey, config: configPda() })
      .signers([configAuthority])
      .rpc();
  });

  it("full sale: custody at listing, outbid credited, anti-snipe, settle pays fee+royalty, seller, winner", async () => {
    const creator = await funded();
    const seller = await funded();
    const alice = await funded();
    const bob = await funded();
    const c = await makeCollection(creator, { royaltyBps: 250 });
    const asset = await mintAsset(creator, c.collection, seller.publicKey);
    const auction = await list(seller, asset, c);
    assert.equal(await ownerOf(asset), auction.toBase58(), "asset is in the auction PDA's custody");

    await expectErr(bid(alice, auction, START - 1), "BidTooLow");
    await expectErr(bid(seller, auction, START), "SellerCannotBid");
    await bid(alice, auction, START);
    await expectErr(bid(alice, auction, START + INCREMENT), "AlreadyTopBidder");
    await expectErr(bid(bob, auction, START + INCREMENT - 1), "BidTooLow");
    const before = await acc.auction.fetch(auction);
    await bid(bob, auction, START + INCREMENT);
    const after = await acc.auction.fetch(auction);
    assert.equal(await credit(alice.publicKey), START, "alice's beaten bid sits in her pull ledger");
    assert.isAtLeast(after.endTs.toNumber(), before.endTs.toNumber(), "the end never moves backwards");
    assert.isAtMost(after.endTs.toNumber(), after.hardEndTs.toNumber());
    assert.equal(after.hardEndTs.toNumber() - (before.startTs.toNumber() + DURATION), 86_400, "hard end = original end + 24 h (§8.8)");

    await expectErr(settle(auction), "AuctionNotEnded");
    await waitPast(after.endTs.toNumber());
    await expectErr(bid(alice, auction, START + 10 * INCREMENT), "AuctionEnded");

    const price = START + INCREMENT;
    const rcBefore = await connection.getBalance(c.royaltyConfig);
    await expectErr(settle(auction, wallet, alice.publicKey), "WrongRecipient");
    // Adversarial review 2026-11-14 (critical): the seller's ledger passed a
    // second time as top_bidder_credit on a SALE must be refused, or its stale
    // copy erases the proceeds from the ledger.
    await expectErr(settle(auction, wallet, undefined, creditPda(seller.publicKey)), "ConstraintSeeds");
    await expectErr(settle(auction, wallet, undefined, creditPda(bob.publicKey)), "WrongCreditAccount");
    const stranger = await funded(1);
    await settle(auction, stranger); // permissionless
    const cut = Math.floor((price * (SIGMA_FEE_BPS + c.royaltyBps)) / 10_000);
    assert.equal(await ownerOf(asset), bob.publicKey.toBase58(), "winner holds the asset");
    assert.equal((await connection.getBalance(c.royaltyConfig)) - rcBefore, cut, "1% + royalty, out of the price, to the royalty PDA");
    assert.equal(await credit(seller.publicKey), price - cut, "seller credited the remainder");
    assert.isNull(await connection.getAccountInfo(auction), "auction account closed");

    // The royalty PDA's own permissionless split attributes exactly that cut.
    await royalty.methods.split().accounts({ cranker: wallet.publicKey, config: c.royaltyConfig }).rpc();
    const rc = await (royalty.account as any).royaltyConfig.fetch(c.royaltyConfig);
    assert.equal(rc.claimableTreasury.toNumber() + rc.claimableCreator.toNumber(), cut);

    // Withdraw: only the owner, to themselves.
    await expectErr(
      program.methods.withdraw().accounts({ owner: bob.publicKey, credit: creditPda(seller.publicKey) }).signers([bob]).rpc(),
      "ConstraintSeeds",
    );
    const sBal = await connection.getBalance(seller.publicKey);
    await program.methods.withdraw().accounts({ owner: seller.publicKey, credit: creditPda(seller.publicKey) }).signers([seller]).rpc();
    assert.isAbove(await connection.getBalance(seller.publicKey), sBal + price - cut - 10_000);
    assert.equal(await credit(seller.publicKey), 0);
    await expectErr(
      program.methods.withdraw().accounts({ owner: seller.publicKey, credit: creditPda(seller.publicKey) }).signers([seller]).rpc(),
      "NothingToWithdraw",
    );
    await program.methods.withdraw().accounts({ owner: alice.publicKey, credit: creditPda(alice.publicKey) }).signers([alice]).rpc();
    assert.equal(await credit(alice.publicKey), 0);
  });

  it("anti-snipe: a bid inside the window pushes the end to now + window, never past the hard end", async () => {
    const creator = await funded();
    const seller = await funded();
    const a1 = await funded();
    const c = await makeCollection(creator);
    const asset = await mintAsset(creator, c.collection, seller.publicKey);
    const auction = await list(seller, asset, c, { duration: 2 });
    await bid(a1, auction, START);
    const a = await acc.auction.fetch(auction);
    const now = await chainNow();
    assert.isAtLeast(a.endTs.toNumber(), now + ANTI_SNIPE - 2, "end pushed out by the window");
    assert.equal(a.antiSnipeSecs.toNumber(), ANTI_SNIPE, "window snapshotted at listing");
    await waitPast(a.endTs.toNumber());
    await settle(auction);
  });

  it("fee exactness at royalty 0 and 500 bps", async () => {
    for (const r of [0, 500]) {
      const creator = await funded();
      const seller = await funded();
      const b = await funded();
      const c = await makeCollection(creator, { royaltyBps: r });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      const auction = await list(seller, asset, c);
      const price = 123_456_789;
      await bid(b, auction, price);
      const a = await acc.auction.fetch(auction);
      await waitPast(a.endTs.toNumber());
      await expectErr(
        program.methods.refundUnsold().accounts({ auction, topBidderCredit: creditPda(b.publicKey) }).rpc(),
        "ReserveMet",
      );
      const rc0 = await connection.getBalance(c.royaltyConfig);
      const s0 = await credit(seller.publicKey);
      await settle(auction);
      const cut = Math.floor((price * (SIGMA_FEE_BPS + r)) / 10_000);
      assert.equal((await connection.getBalance(c.royaltyConfig)) - rc0, cut, `cut at ${r} bps`);
      assert.equal((await credit(seller.publicKey)) - s0, price - cut, `seller at ${r} bps`);
    }
  });

  it("reserve not met: asset back to the seller, top bid back to its bidder's ledger", async () => {
    const creator = await funded();
    const seller = await funded();
    const b = await funded();
    const c = await makeCollection(creator);
    const asset = await mintAsset(creator, c.collection, seller.publicKey);
    const auction = await list(seller, asset, c, { reserve: 5 * START });
    await bid(b, auction, START);
    const a = await acc.auction.fetch(auction);
    await waitPast(a.endTs.toNumber());
    const rc0 = await connection.getBalance(c.royaltyConfig);
    // refund_unsold: the losing bid comes back with NO asset transfer.
    const refund = () =>
      program.methods.refundUnsold().accounts({ auction, topBidderCredit: creditPda(b.publicKey) }).rpc();
    await refund();
    assert.equal(await credit(b.publicKey), START);
    assert.equal(await ownerOf(asset), auction.toBase58(), "asset untouched by the refund");
    await expectErr(refund(), "NothingToWithdraw");
    // settle then returns the asset, with nothing left to refund.
    await expectErr(settle(auction, wallet, undefined, creditPda(b.publicKey)), "WrongCreditAccount");
    await settle(auction);
    assert.equal(await ownerOf(asset), seller.publicKey.toBase58());
    assert.equal(await credit(b.publicKey), START, "refunded once, not twice");
    assert.equal(await connection.getBalance(c.royaltyConfig), rc0, "no fee on a no-sale");
  });

  it("no bids: settle returns the asset; cancel works before a bid and is refused after one", async () => {
    const creator = await funded();
    const seller = await funded();
    const b = await funded();
    const c = await makeCollection(creator);
    const a1 = await mintAsset(creator, c.collection, seller.publicKey);
    const auc1 = await list(seller, a1, c);
    const x = await acc.auction.fetch(auc1);
    await waitPast(x.endTs.toNumber());
    await settle(auc1);
    assert.equal(await ownerOf(a1), seller.publicKey.toBase58());

    const a2 = await mintAsset(creator, c.collection, seller.publicKey);
    const auc2 = await list(seller, a2, c, { duration: 60 });
    const cancelIx = (s: Keypair, auc: PublicKey, asset: PublicKey) =>
      program.methods
        .cancel()
        .accounts({ seller: s.publicKey, auction: auc, asset, collection: c.collection, mplCoreProgram: MPL_CORE, systemProgram: SystemProgram.programId })
        .signers([s])
        .rpc();
    await expectErr(cancelIx(b, auc2, a2), "Unauthorized");
    await cancelIx(seller, auc2, a2);
    assert.equal(await ownerOf(a2), seller.publicKey.toBase58());
    assert.isNull(await connection.getAccountInfo(auc2));

    const a3 = await mintAsset(creator, c.collection, seller.publicKey);
    const auc3 = await list(seller, a3, c, { duration: 60 });
    await bid(b, auc3, START);
    await expectErr(cancelIx(seller, auc3, a3), "HasBids");
  });

  it("the same asset can be re-auctioned under a new nonce by its new owner", async () => {
    const creator = await funded();
    const seller = await funded();
    const b = await funded();
    const c2 = await funded();
    const c = await makeCollection(creator);
    const asset = await mintAsset(creator, c.collection, seller.publicKey);
    const auc = await list(seller, asset, c, { nonce: 0 });
    await bid(b, auc, START);
    await waitPast((await acc.auction.fetch(auc)).endTs.toNumber());
    await settle(auc);
    const auc2 = await list(b, asset, c, { nonce: 1 });
    await bid(c2, auc2, START);
    await waitPast((await acc.auction.fetch(auc2)).endTs.toNumber());
    await settle(auc2);
    assert.equal(await ownerOf(asset), c2.publicKey.toBase58());
  });

  describe("listing gates", () => {
    it("refuses an asset without ImmutableMetadata (§8.6)", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator, { immutable: false });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      await expectErr(list(seller, asset, c), "MetadataNotImmutable");
    });

    it("accepts ImmutableMetadata on the asset instead of the collection", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator, { immutable: false });
      const asset = await mintAsset(creator, c.collection, seller.publicKey, [lockedMetadata()]);
      const auc = await list(seller, asset, c, { duration: 60 });
      assert.equal(await ownerOf(asset), auc.toBase58());
    });

    it("refuses ImmutableMetadata its authority could still remove (authority must be None)", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator, {
        immutable: false,
        extraPlugins: [pluginAuthorityPair({ type: "ImmutableMetadata" })], // default authority: UpdateAuthority
      });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      await expectErr(list(seller, asset, c), "MetadataNotImmutable");
    });

    it("refuses a royalty config that names another treasury (self-treasury squat)", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator, { royaltyTreasury: creator.publicKey });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      await expectErr(list(seller, asset, c), "WrongTreasury");
    });

    it("refuses a collection whose Royalties do not name the royalty PDA", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator, { royaltiesCreator: creator.publicKey });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      await expectErr(list(seller, asset, c), "RoyaltiesNotSigma");
    });

    it("refuses a collection with a permanent delegate", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator, {
        extraPlugins: [pluginAuthorityPair({ type: "PermanentTransferDelegate" })],
      });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      await expectErr(list(seller, asset, c), "ForbiddenPlugin");
    });

    it("refuses an asset carrying an owner-managed delegate", async () => {
      const creator = await funded();
      const seller = await funded();
      const c = await makeCollection(creator);
      const asset = await mintAsset(creator, c.collection, seller.publicKey, [
        pluginAuthorityPair({ type: "FreezeDelegate", data: { frozen: false } }),
      ]);
      await expectErr(list(seller, asset, c), "ForbiddenPlugin");
    });

    it("refuses a seller who does not own the asset, a missing hash, and paused listings", async () => {
      const creator = await funded();
      const seller = await funded();
      const other = await funded();
      const c = await makeCollection(creator);
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      await expectErr(list(other, asset, c), "NotAssetOwner");
      await expectErr(list(seller, asset, c, { hash: new Array(32).fill(0) }), "MissingMetadataHash");
      await program.methods.updateConfig(null, null, true, null, null, null).accounts({ configAuthority: configAuthority.publicKey, config: configPda() }).signers([configAuthority]).rpc();
      try {
        await expectErr(list(seller, asset, c), "ListingsPaused");
      } finally {
        await program.methods.updateConfig(null, null, false, null, null, null).accounts({ configAuthority: configAuthority.publicKey, config: configPda() }).signers([configAuthority]).rpc();
      }
    });

    it("pausing never blocks a live auction: bid and settle still land", async () => {
      const creator = await funded();
      const seller = await funded();
      const b = await funded();
      const c = await makeCollection(creator);
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      const auc = await list(seller, asset, c);
      await program.methods.updateConfig(null, null, true, null, null, null).accounts({ configAuthority: configAuthority.publicKey, config: configPda() }).signers([configAuthority]).rpc();
      try {
        await bid(b, auc, START);
        await waitPast((await acc.auction.fetch(auc)).endTs.toNumber());
        await settle(auc);
        assert.equal(await ownerOf(asset), b.publicKey.toBase58());
      } finally {
        await program.methods.updateConfig(null, null, false, null, null, null).accounts({ configAuthority: configAuthority.publicKey, config: configPda() }).signers([configAuthority]).rpc();
      }
    });
  });

  describe("D6 unwind: a sale that has not delivered by end + delay reverts", () => {
    const UNWIND = 8; // seconds, for these listings only (default 86_400)
    const setUnwind = (secs: number) =>
      program.methods
        .updateConfig(null, null, null, null, null, new BN(secs))
        .accounts({ configAuthority: configAuthority.publicKey, config: configPda() })
        .signers([configAuthority])
        .rpc();
    const unwind = (auction: PublicKey, credit: PublicKey) =>
      program.methods.unwind().accounts({ auction, topBidderCredit: credit }).rpc();

    it("config bounds: the delay is [2 s, 7 d], and only the config authority sets it", async () => {
      await expectErr(setUnwind(1), "BadUnwindDelay");
      await expectErr(setUnwind(7 * 86_400 + 1), "BadUnwindDelay");
      await expectErr(
        program.methods.updateConfig(null, null, null, null, null, new BN(60)).accounts({ configAuthority: wallet.publicKey, config: configPda() }).rpc(),
        "Unauthorized",
      );
      let c = await acc.auctionConfig.fetch(configPda());
      assert.equal(c.unwindDelaySecs.toNumber(), 86_400, "a refused update changed nothing");
      // Both endpoints are inclusive.
      try {
        await setUnwind(2);
        assert.equal((await acc.auctionConfig.fetch(configPda())).unwindDelaySecs.toNumber(), 2);
        await setUnwind(7 * 86_400);
        assert.equal((await acc.auctionConfig.fetch(configPda())).unwindDelaySecs.toNumber(), 7 * 86_400);
      } finally {
        await setUnwind(86_400);
      }
      c = await acc.auctionConfig.fetch(configPda());
      assert.equal(c.unwindDelaySecs.toNumber(), 86_400);
    });

    it("bid back to the bidder, asset back to the seller; the sale path closes the second unwind opens", async () => {
      const creator = await funded();
      const seller = await funded();
      const b = await funded();
      const loser = await funded();
      const c = await makeCollection(creator, { royaltyBps: 250 });
      const assetSold = await mintAsset(creator, c.collection, seller.publicKey);
      const assetReserve = await mintAsset(creator, c.collection, seller.publicKey);
      const assetLate = await mintAsset(creator, c.collection, seller.publicKey);
      let aucSold: PublicKey, aucReserve: PublicKey;
      // Each listing is bid on in the very next transaction: a 4 s auction
      // leaves no room for other confirmed sends before its first bid.
      await setUnwind(UNWIND);
      try {
        aucSold = await list(seller, assetSold, c);
        await bid(b, aucSold, START);
        aucReserve = await list(seller, assetReserve, c, { reserve: 5 * START });
        await bid(loser, aucReserve, START);
      } finally {
        await setUnwind(86_400);
      }
      // Listed after the config went back: keeps 24 h, so it never unwinds here.
      const aucLate = await list(seller, assetLate, c);
      await bid(b, aucLate, START);
      const snap = await acc.auction.fetch(aucSold);
      assert.equal(snap.unwindDelaySecs.toNumber(), UNWIND, "delay snapshotted at listing");
      assert.isFalse(snap.unwound);
      assert.equal((await acc.auction.fetch(aucLate)).unwindDelaySecs.toNumber(), 86_400, "a config change never reaches an earlier listing");

      const end = Math.max(
        (await acc.auction.fetch(aucSold)).endTs.toNumber(),
        (await acc.auction.fetch(aucReserve)).endTs.toNumber(),
        (await acc.auction.fetch(aucLate)).endTs.toNumber(),
      );
      const soldEnd = (await acc.auction.fetch(aucSold)).endTs.toNumber();
      await waitPast(end);

      // Inside the window: no unwind (the sale may still settle).
      await expectErr(unwind(aucSold, creditPda(b.publicKey)), "UnwindNotOpen");

      await waitPast(soldEnd + UNWIND);
      // From end + delay on, the SALE path of settle is refused...
      await expectErr(settle(aucSold), "SettleWindowClosed");
      // ...but not the no-sale path: a reserve-not-met auction still refunds
      // and returns its asset after the same second.
      await expectErr(unwind(aucReserve, creditPda(loser.publicKey)), "ReserveNotMet");
      await program.methods.refundUnsold().accounts({ auction: aucReserve, topBidderCredit: creditPda(loser.publicKey) }).rpc();
      await settle(aucReserve);
      assert.equal(await ownerOf(assetReserve), seller.publicKey.toBase58());
      assert.equal(await credit(loser.publicKey), START);

      // Only the top bidder's ledger can receive the unwind.
      await expectErr(unwind(aucSold, creditPda(seller.publicKey)), "ConstraintSeeds");

      const lamports0 = await connection.getBalance(aucSold);
      const rc0 = await connection.getBalance(c.royaltyConfig);
      const s0 = await credit(seller.publicKey);
      // Permissionless: the provider wallet (neither seller nor bidder) sends it.
      await unwind(aucSold, creditPda(b.publicKey));
      const after = await acc.auction.fetch(aucSold);
      assert.isTrue(after.unwound, "marked unwound");
      assert.equal(after.topBid.toNumber(), 0, "nothing left to refund");
      assert.equal(after.bidCount, 1, "bid_count stays, so cancel stays closed");
      assert.equal(await credit(b.publicKey), START, "the whole bid is back in the bidder's ledger");
      assert.equal(lamports0 - (await connection.getBalance(aucSold)), START, "exactly the top bid left the escrow");
      assert.equal(await ownerOf(assetSold), aucSold.toBase58(), "the money leg moves no asset");

      await expectErr(unwind(aucSold, creditPda(b.publicKey)), "AlreadyUnwound");
      await expectErr(
        program.methods.refundUnsold().accounts({ auction: aucSold, topBidderCredit: creditPda(b.publicKey) }).rpc(),
        "NothingToWithdraw",
      );
      await expectErr(bid(loser, aucSold, 10 * START), "AuctionEnded");

      // settle now runs the no-sale path: asset to the seller, no fee, no
      // proceeds, and no second refund.
      await expectErr(settle(aucSold, wallet, b.publicKey), "WrongRecipient");
      await expectErr(settle(aucSold, wallet, undefined, creditPda(b.publicKey)), "WrongCreditAccount");
      await settle(aucSold);
      assert.equal(await ownerOf(assetSold), seller.publicKey.toBase58(), "each side keeps its own: asset to the seller");
      assert.equal(await connection.getBalance(c.royaltyConfig), rc0, "no fee or royalty on an unwound sale");
      assert.equal(await credit(seller.publicKey), s0, "no proceeds on an unwound sale");
      assert.isNull(await connection.getAccountInfo(aucSold), "auction account closed");

      // The 24 h listing is untouched by all of this: it still settles as a sale.
      await expectErr(unwind(aucLate, creditPda(b.publicKey)), "UnwindNotOpen");
      await settle(aucLate);
      assert.equal(await ownerOf(assetLate), b.publicKey.toBase58());
      assert.equal(await credit(b.publicKey), START, "the unwound bid only, nothing from the sale");

      const bBal = await connection.getBalance(b.publicKey);
      await program.methods.withdraw().accounts({ owner: b.publicKey, credit: creditPda(b.publicKey) }).signers([b]).rpc();
      assert.isAbove(await connection.getBalance(b.publicKey), bBal + START - 10_000);
    });
    it("split legs (§8a B): under a transfer veto the bidder is refunded anyway; the asset follows once the veto lifts", async () => {
      const creator = await funded();
      const seller = await funded();
      const b = await funded();
      const c = await makeCollection(creator, { royaltyBps: 250 });
      const asset = await mintAsset(creator, c.collection, seller.publicKey);
      let auc: PublicKey;
      await setUnwind(UNWIND);
      try {
        auc = await list(seller, asset, c);
        await bid(b, auc, START);
      } finally {
        await setUnwind(86_400);
      }

      // The collection authority vetoes every transfer this program signs:
      // Royalties is authority-managed, so its rule set can change after
      // listing (the listing gate saw RuleSet::None).
      const umi = umiFor(creator);
      const setRuleSet = (ruleSet: any) =>
        umiSend(
          updateCollectionPlugin(umi, {
            collection: umiPk(c.collection.toBase58()),
            plugin: {
              type: "Royalties",
              basisPoints: SIGMA_FEE_BPS + c.royaltyBps,
              creators: [{ address: umiPk(c.royaltyConfig.toBase58()), percentage: 100 }],
              ruleSet,
            },
          }),
          umi,
        );
      await setRuleSet({ type: "ProgramDenyList", addresses: [umiPk(program.programId.toBase58())] });

      const a = await acc.auction.fetch(auc);
      await waitPast(a.endTs.toNumber());
      // Delivery is blocked: the sale reverts whole and nothing moves.
      const escrow0 = await connection.getBalance(auc);
      await expectErr(settle(auc), "Error");
      assert.equal(await connection.getBalance(auc), escrow0, "a vetoed settle moves nothing");
      assert.equal(await ownerOf(asset), auc.toBase58());

      // Past end + delay the money leg lands even though the veto stands.
      await waitPast(a.endTs.toNumber() + UNWIND);
      await program.methods.unwind().accounts({ auction: auc, topBidderCredit: creditPda(b.publicKey) }).rpc();
      assert.equal(await credit(b.publicKey), START, "refunded under the veto");
      const bBal = await connection.getBalance(b.publicKey);
      await program.methods.withdraw().accounts({ owner: b.publicKey, credit: creditPda(b.publicKey) }).signers([b]).rpc();
      assert.isAbove(await connection.getBalance(b.publicKey), bBal + START - 10_000, "and withdrawable");

      // The asset leg waits on the veto: the return to the seller is blocked too.
      await expectErr(settle(auc), "Error");
      assert.equal(await ownerOf(asset), auc.toBase58(), "asset still escrowed while vetoed");
      assert.isNotNull(await connection.getAccountInfo(auc), "auction stays open for the retry");

      // Veto lifted: the retry lands and the asset goes home.
      await setRuleSet({ type: "None" });
      await settle(auc);
      assert.equal(await ownerOf(asset), seller.publicKey.toBase58(), "asset back to the seller");
      assert.equal(await credit(seller.publicKey), 0, "no proceeds on an unwound sale");
      assert.isNull(await connection.getAccountInfo(auc));
    });
  });

  it("§8a B: the collection authority cannot pull the escrowed asset out of its collection (mpl-core refuses; if that ever changes, settle must revert whole, keep the bid escrowed, and land on retry)", async () => {
    const creator = await funded();
    const seller = await funded();
    const b = await funded();
    const c = await makeCollection(creator);
    const asset = await mintAsset(creator, c.collection, seller.publicKey);
    const auc = await list(seller, asset, c);
    await bid(b, auc, START);
    await waitPast((await acc.auction.fetch(auc)).endTs.toNumber());

    // The collection authority tries to move the escrowed asset out of its
    // collection. If mpl-core allows it, settle (which passes the listing's
    // collection) must fail WHOLE and stay retryable. If mpl-core refuses it,
    // this vector is closed and settle simply lands.
    const umi = umiFor(creator);
    let moved = false;
    try {
      await umiSend(
        updateV2(umi, {
          asset: umiPk(asset.toBase58()),
          collection: umiPk(c.collection.toBase58()),
          newUpdateAuthority: baseUpdateAuthority("Address", [umiPk(creator.publicKey.toBase58())]),
        }),
        umi,
      );
      moved = true;
    } catch {
      moved = false;
    }
    if (moved) {
      const lamports = await connection.getBalance(auc);
      await expectErr(settle(auc), "Error");
      assert.equal(await connection.getBalance(auc), lamports, "nothing moved: the bid is still escrowed");
      assert.equal(await credit(seller.publicKey), 0, "seller unpaid while delivery is blocked");
      // Unblock: put it back in the collection, then the retry lands.
      await umiSend(
        updateV2(umi, {
          asset: umiPk(asset.toBase58()),
          newCollection: umiPk(c.collection.toBase58()),
          newUpdateAuthority: baseUpdateAuthority("Collection", [umiPk(c.collection.toBase58())]),
        }),
        umi,
      );
    }
    await settle(auc);
    assert.equal(await ownerOf(asset), b.publicKey.toBase58());
    console.log(`      (collection authority could move the escrowed asset out of its collection: ${moved})`);
  });
});
