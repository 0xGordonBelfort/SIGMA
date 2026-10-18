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
 * claim never takes the PDA below rent exemption; a second split finds nothing.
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

/** One collection with its own creator and treasury, initialised at `royaltyBps`. */
async function fixture(royaltyBps: number) {
  const creator = Keypair.generate();
  const treasury = Keypair.generate();
  const collection = Keypair.generate().publicKey; // only used as a seed
  await airdrop(creator.publicKey, 2);
  await airdrop(treasury.publicKey, 1);
  const config = configPda(collection);
  await program.methods
    .initialize(royaltyBps)
    .accounts({
      creator: creator.publicKey,
      collection,
      treasury: treasury.publicKey,
      config,
      systemProgram: SystemProgram.programId,
    })
    .signers([creator])
    .rpc();
  return { creator, treasury, collection, config };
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
    const collection = Keypair.generate().publicKey;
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
