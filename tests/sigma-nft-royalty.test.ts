/**
 * Sigma NFT Royalty — localnet integration tests.
 * Program under test: programs/sigma-nft-royalty (the exact split behind a
 * basic mpl-core collection's Royalties plugin).
 *
 * ✅ RUN 2026-10-18: the three steps below are done and this file passes 9/9
 * against the program loaded at EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V
 * by scripts/test-localnet.sh (which now loads sigma_nft_royalty). Step 1's
 * keypair is the one `anchor build` generated on 2026-10-17, kept in
 * ~/.sigma-keys/ and ~/Desktop/sigma-keypairs-private/ — never in git; the
 * first declared id, EsTt8fNz…, had no keypair anywhere. Deployed to devnet
 * 2026-10-18; not on mainnet. The steps, as they were reserved — in this order,
 * because `anchor keys sync` rewrites `declare_id!` FROM Anchor.toml and
 * `anchor build` GENERATES a keypair as a side effect:
 *
 *   1. solana-keygen new -o target/deploy/sigma_nft_royalty-keypair.json
 *   2. add `sigma_nft_royalty = "<that pubkey>"` under [programs.localnet]
 *      in Anchor.toml, then `anchor keys sync` so declare_id! matches
 *   3. anchor build   (now produces target/idl/sigma_nft_royalty.json and
 *                      target/deploy/sigma_nft_royalty.so)
 *
 * Until then `anchor.workspace.SigmaNftRoyalty` has nothing to resolve. The
 * arithmetic this program exists for IS already pinned, without any of that,
 * by the `#[cfg(test)]` module in programs/sigma-nft-royalty/src/lib.rs
 * (`cargo test -p sigma-nft-royalty --lib`, 11 tests). What this file adds is
 * the account layer those unit tests cannot reach: the PDA seeds, who may
 * claim, the rent-exemption floor, and that `split` is callable by anyone and
 * pays nobody.
 *
 * ── HOW TO RUN (after the three steps above) ───────────────────────────────
 *   solana-test-validator --reset --quiet \
 *     --bpf-program <program id> target/deploy/sigma_nft_royalty.so
 *
 *   ANCHOR_PROVIDER_URL=http://127.0.0.1:8899 ANCHOR_WALLET=~/.config/solana/id.json \
 *     npx mocha --require tsx/cjs -t 1000000 tests/sigma-nft-royalty.test.ts
 *
 * Covers: initialize pins royalty_bps and refuses >500; the PDA is
 * [b"royalty", collection]; lamports sent to the PDA sit unattributed until a
 * permissionless `split`; split at 0 and at 500 bps (the §10.5 pair — same
 * lamports, different division, so a compiled denominator fails one of them);
 * claim pays only the recorded treasury or creator and refuses a stranger;
 * claim never takes the PDA below rent exemption; a second split finds nothing;
 * and (audit #9) initialize refuses a non-mpl-core collection and a signer who
 * is not the collection's update authority. Needs mpl-core loaded on the
 * validator — see the note above `requireMplCore`.
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import { PublicKey, Keypair, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";

const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = (provider.wallet as anchor.Wallet).payer;

// The house pattern (tests/bounty-escrow.test.ts:48-52): load the IDL JSON that
// `anchor build` writes and construct an untyped Program from it. That build is
// the user's step — see the header — so until it runs this file cannot load
// the program. ⚠️ IT MUST NOT THROW AT MODULE LOAD: mocha imports every file
// under tests/**/*.ts before it runs ANY of them, so a throw here aborts the
// whole `npm run test:anchor` — which is exactly what it did on 2026-10-11,
// taking the Cashback suite down with it. The suite skips itself, visibly,
// until the IDL exists.
const IDL_PATH = path.join(process.cwd(), "target", "idl", "sigma_nft_royalty.json");
const HAS_IDL = fs.existsSync(IDL_PATH);
let program: anchor.Program;
// `Program<Idl>` does not know this program's account names until a generated
// type exists in target/types/, which arrives with the same build. Cast once,
// here, rather than six times below.
let accounts: any;
if (HAS_IDL) {
  const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8"));
  program = new anchor.Program(idl as anchor.Idl, provider);
  accounts = program.account as any;
}

const SIGMA_TRADE_FEE_BPS = 100; // must equal the Rust constant — pinned there by fee_constants_are_pinned
const MAX_ROYALTY_BPS = 500;
const ROYALTY_SEED = Buffer.from("royalty");

async function airdrop(pk: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

function configPda(collection: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [ROYALTY_SEED, collection.toBuffer()],
    program.programId,
  )[0];
}

async function rentReserve(): Promise<number> {
  // 8 (discriminator) + RoyaltyConfig::INIT_SPACE. The space is read off the
  // live account rather than hardcoded, so a layout change here cannot make
  // this test lie about the floor.
  const anyConfig = await accounts.royaltyConfig.all();
  const size = anyConfig.length
    ? (await connection.getAccountInfo(anyConfig[0].publicKey))!.data.length
    : 8 + 32 * 3 + 2 + 8 + 8 + 1;
  return connection.getMinimumBalanceForRentExemption(size);
}

// Audit #9: `initialize` now requires a live mpl-core CollectionV1 whose update
// authority is the signing creator, so a random keypair's address can no
// longer stand in for the collection. The fixture builds the collection the
// way the APP does — src/lib/solana/nftCore.ts `buildCreateCollectionTx`:
// createCollectionV1 (updateAuthority = creator) then `initialize`, one
// transaction — so this suite also proves the guard passes on the app's path.
//
// That needs the mpl-core program (CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d)
// loaded on the validator: scripts/test-localnet.sh loads it from
// tests/fixtures/mpl_core.so (a devnet dump, added for the auction suite).
// Without it the specs below FAIL loudly (they do not skip — a skipped suite
// has hidden specs here before).
//
// Loaded on first use, NEVER at file load: nftCore imports
// src/lib/solana/programs, which reads its program ids from env once, and mocha
// loads every file under tests/ before any hook runs. A top-level require here
// fixed the app client's launchpad id before big-red.ts's CLIENT PATH hook could
// set it — on the 2026-12-11 localnet run that suite's "before all" failed on
// exactly this.
type NftCore = { buildCreateCollectionTx(args: object): Promise<unknown> };
let nftCoreModule: NftCore | undefined;
function nftCore(): NftCore {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (nftCoreModule ??= require("../src/lib/solana/nftCore") as NftCore);
}
const MPL_CORE = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

async function requireMplCore() {
  const info = await connection.getAccountInfo(MPL_CORE);
  if (!info?.executable) {
    throw new Error(
      "mpl-core is not loaded on this validator — initialize now requires a real CollectionV1 " +
        "(audit #9). Load CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d in scripts/test-localnet.sh.",
    );
  }
}

/** The app's create transaction, split so a caller can send only the mpl-core half. */
async function buildAppCreate(creator: PublicKey, treasury: PublicKey, royaltyBps: number) {
  await requireMplCore();
  return nftCore().buildCreateCollectionTx({
    connection,
    creator,
    name: "Sigma test",
    uri: "https://example.invalid/collection.json",
    royaltyBps,
    treasury,
  }) as Promise<{
    tx: anchor.web3.Transaction;
    collectionKeypair: Keypair;
    collection: PublicKey;
    royaltyConfig: PublicKey;
  }>;
}

/** One collection with its own creator and treasury, initialised at `royaltyBps`
 *  through the app's own one-transaction create. */
async function fixture(royaltyBps: number) {
  const creator = Keypair.generate();
  const treasury = Keypair.generate();
  await airdrop(creator.publicKey, 2);
  await airdrop(treasury.publicKey, 1);
  const b = await buildAppCreate(creator.publicKey, treasury.publicKey, royaltyBps);
  assert.equal(b.royaltyConfig.toBase58(), configPda(b.collection).toBase58(), "app and test derive the same PDA");
  // The app's transaction is the creator's own: the creator pays and signs
  // (nftCore sets feePayer = creator). provider.sendAndConfirm always adds the
  // provider wallet's signature, which this transaction never asks for
  // ("unknown signer"), so it goes out exactly as the app would send it.
  await anchor.web3.sendAndConfirmTransaction(connection, b.tx, [creator, b.collectionKeypair], provider.opts);
  return { creator, treasury, collection: b.collection, config: b.royaltyConfig };
}

/** Pay royalty into the PDA the way a marketplace would: a plain transfer. */
async function payRoyalty(config: PublicKey, lamports: number) {
  const tx = new anchor.web3.Transaction().add(
    SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: config, lamports }),
  );
  await provider.sendAndConfirm(tx, [wallet]);
}

(HAS_IDL ? describe : describe.skip)("sigma-nft-royalty (skipped until target/idl/sigma_nft_royalty.json exists — the three reserved steps in the header)", () => {
  it("initialize pins royalty_bps, the parties, and the seeds", async () => {
    const f = await fixture(250);
    const c = await accounts.royaltyConfig.fetch(f.config);
    assert.equal(c.royaltyBps, 250);
    assert.equal(c.creator.toBase58(), f.creator.publicKey.toBase58());
    assert.equal(c.treasury.toBase58(), f.treasury.publicKey.toBase58());
    assert.equal(c.collection.toBase58(), f.collection.toBase58());
    assert.equal(c.claimableTreasury.toNumber(), 0);
    assert.equal(c.claimableCreator.toNumber(), 0);
    // The PDA is [b"royalty", collection] and nothing else.
    assert.equal(f.config.toBase58(), configPda(f.collection).toBase58());
  });

  it("initialize refuses a royalty above the 500 bps ceiling, by name", async () => {
    const creator = Keypair.generate();
    await airdrop(creator.publicKey, 1);
    // A real collection, so the ceiling (checked first) is what refuses.
    const b = await buildAppCreate(creator.publicKey, Keypair.generate().publicKey, 0);
    const createOnly = new anchor.web3.Transaction().add(...b.tx.instructions.slice(0, -1));
    await provider.sendAndConfirm(createOnly, [creator, b.collectionKeypair]);
    const collection = b.collection;
    try {
      await program.methods
        .initialize(MAX_ROYALTY_BPS + 1)
        .accounts({
          creator: creator.publicKey,
          collection,
          treasury: Keypair.generate().publicKey,
          config: configPda(collection),
          systemProgram: SystemProgram.programId,
        })
        .signers([creator])
        .rpc();
      assert.fail("501 bps must be refused");
    } catch (e: any) {
      assert.include(String(e), "RoyaltyTooHigh");
    }
  });

  it("initialize refuses a collection that is not an mpl-core account (audit #9)", async () => {
    const squatter = Keypair.generate();
    await airdrop(squatter.publicKey, 1);
    const collection = Keypair.generate().publicKey; // what the old fixture passed
    try {
      await program.methods
        .initialize(0)
        .accounts({
          creator: squatter.publicKey,
          collection,
          treasury: squatter.publicKey,
          config: configPda(collection),
          systemProgram: SystemProgram.programId,
        })
        .signers([squatter])
        .rpc();
      assert.fail("a non-mpl-core collection must be refused");
    } catch (e: any) {
      assert.include(String(e), "CollectionNotMplCore");
    }
  });

  it("initialize refuses a squatter on someone else's collection (audit #9)", async () => {
    const creator = Keypair.generate();
    const squatter = Keypair.generate();
    await airdrop(creator.publicKey, 1);
    await airdrop(squatter.publicKey, 1);
    const b = await buildAppCreate(creator.publicKey, Keypair.generate().publicKey, 250);
    const createOnly = new anchor.web3.Transaction().add(...b.tx.instructions.slice(0, -1));
    await provider.sendAndConfirm(createOnly, [creator, b.collectionKeypair]);
    try {
      await program.methods
        .initialize(0)
        .accounts({
          creator: squatter.publicKey,
          collection: b.collection,
          treasury: squatter.publicKey,
          config: configPda(b.collection),
          systemProgram: SystemProgram.programId,
        })
        .signers([squatter])
        .rpc();
      assert.fail("only the collection's update authority may initialize");
    } catch (e: any) {
      assert.include(String(e), "NotCollectionUpdateAuthority");
    }
    // ...and the real creator still can, afterwards.
    await program.methods
      .initialize(250)
      .accounts({
        creator: creator.publicKey,
        collection: b.collection,
        treasury: Keypair.generate().publicKey,
        config: configPda(b.collection),
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc();
    const c = await accounts.royaltyConfig.fetch(configPda(b.collection));
    assert.equal(c.creator.toBase58(), creator.publicKey.toBase58());
  });

  it("lamports sent to the PDA sit unattributed until split", async () => {
    const f = await fixture(0);
    await payRoyalty(f.config, 1 * LAMPORTS_PER_SOL);
    const c = await accounts.royaltyConfig.fetch(f.config);
    assert.equal(c.claimableTreasury.toNumber(), 0, "receiving attributes nothing");
    assert.equal(c.claimableCreator.toNumber(), 0);
  });

  it("split at 0 bps attributes everything above rent to Sigma", async () => {
    const f = await fixture(0);
    const paid = 1 * LAMPORTS_PER_SOL;
    await payRoyalty(f.config, paid);
    const reserve = await rentReserve();

    // Permissionless: a stranger cranks it.
    const stranger = Keypair.generate();
    await airdrop(stranger.publicKey, 1);
    await program.methods
      .split()
      .accounts({ cranker: stranger.publicKey, config: f.config })
      .signers([stranger])
      .rpc();

    const c = await accounts.royaltyConfig.fetch(f.config);
    assert.equal(c.claimableTreasury.toNumber(), paid, "royalty 0: Sigma's leg is 100/100");
    assert.equal(c.claimableCreator.toNumber(), 0);
    const bal = await connection.getBalance(f.config);
    assert.isAtLeast(bal, reserve + paid, "the reserve is never attributed");
  });

  it("split at 500 bps gives Sigma one sixth — the §10.5 pair with the test above", async () => {
    const f = await fixture(500);
    const paid = 6 * LAMPORTS_PER_SOL; // divisible so the exact figure is checkable
    await payRoyalty(f.config, paid);
    await program.methods
      .split()
      .accounts({ cranker: wallet.publicKey, config: f.config })
      .rpc();
    const c = await accounts.royaltyConfig.fetch(f.config);
    // total = 100 + 500 = 600; Sigma = 100/600 = paid / 6.
    assert.equal(c.claimableTreasury.toNumber(), 1 * LAMPORTS_PER_SOL, "Sigma's leg is 100/600");
    assert.equal(c.claimableCreator.toNumber(), 5 * LAMPORTS_PER_SOL, "creator takes the remainder");
  });

  it("a second split finds nothing", async () => {
    const f = await fixture(100);
    await payRoyalty(f.config, LAMPORTS_PER_SOL);
    await program.methods.split().accounts({ cranker: wallet.publicKey, config: f.config }).rpc();
    try {
      await program.methods.split().accounts({ cranker: wallet.publicKey, config: f.config }).rpc();
      assert.fail("nothing to split");
    } catch (e: any) {
      assert.include(String(e), "NothingToSplit");
    }
  });

  it("claim pays the treasury its ledger, then refuses a second claim", async () => {
    const f = await fixture(500);
    await payRoyalty(f.config, 6 * LAMPORTS_PER_SOL);
    await program.methods.split().accounts({ cranker: wallet.publicKey, config: f.config }).rpc();

    const before = await connection.getBalance(f.treasury.publicKey);
    await program.methods
      .claim()
      .accounts({ claimant: f.treasury.publicKey, config: f.config })
      .signers([f.treasury])
      .rpc();
    const after = await connection.getBalance(f.treasury.publicKey);
    // Minus the claim transaction's fee, the treasury received exactly its ledger.
    assert.isAtLeast(after - before, 1 * LAMPORTS_PER_SOL - 10_000);
    const c = await accounts.royaltyConfig.fetch(f.config);
    assert.equal(c.claimableTreasury.toNumber(), 0, "ledger zeroed");
    assert.equal(c.claimableCreator.toNumber(), 5 * LAMPORTS_PER_SOL, "the other ledger untouched");

    try {
      await program.methods
        .claim()
        .accounts({ claimant: f.treasury.publicKey, config: f.config })
        .signers([f.treasury])
        .rpc();
      assert.fail("empty ledger");
    } catch (e: any) {
      assert.include(String(e), "NothingToClaim");
    }
  });

  it("claim refuses a stranger, by name", async () => {
    const f = await fixture(100);
    await payRoyalty(f.config, LAMPORTS_PER_SOL);
    await program.methods.split().accounts({ cranker: wallet.publicKey, config: f.config }).rpc();
    const stranger = Keypair.generate();
    await airdrop(stranger.publicKey, 1);
    try {
      await program.methods
        .claim()
        .accounts({ claimant: stranger.publicKey, config: f.config })
        .signers([stranger])
        .rpc();
      assert.fail("a stranger has no ledger");
    } catch (e: any) {
      assert.include(String(e), "NotAParty");
    }
  });

  it("claims never take the PDA below rent exemption", async () => {
    const f = await fixture(0);
    await payRoyalty(f.config, LAMPORTS_PER_SOL);
    await program.methods.split().accounts({ cranker: wallet.publicKey, config: f.config }).rpc();
    await program.methods
      .claim()
      .accounts({ claimant: f.treasury.publicKey, config: f.config })
      .signers([f.treasury])
      .rpc();
    const bal = await connection.getBalance(f.config);
    const reserve = await rentReserve();
    assert.isAtLeast(bal, reserve, "the account survives every claim");
    const info = await connection.getAccountInfo(f.config);
    assert.isNotNull(info, "and is not closed out from under a future ledger");
  });
});
