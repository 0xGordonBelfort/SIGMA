/**
 * Bounty Escrow — localnet integration tests.
 * Program under test: programs/bounty-escrow (Bag Work custody).
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 * The initialize_config gate requires the program deployed UPGRADEABLE with
 * the provider wallet as upgrade authority, so start the validator with:
 *
 *   solana-test-validator --reset --quiet \
 *     --upgradeable-program j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma \
 *       target/deploy/bounty_escrow.so $(solana-keygen pubkey ~/.config/solana/id.json)
 *
 *   ANCHOR_PROVIDER_URL=http://127.0.0.1:8899 ANCHOR_WALLET=~/.config/solana/id.json \
 *     npx ts-mocha -p ./tsconfig.test.json -t 600000 tests/bounty-escrow.test.ts
 *
 * Covers: config gating + pause; SOL and SPL create→approve→redeem happy
 * paths (multi-winner share/dust accounting, auto-ATA); refund (poster,
 * permissionless-after-deadline, blocked-by-unpaid-approval, partial after
 * payouts); the deadline trust boundary (authority pre/post); revoke guards;
 * and the Option-account safety set (mixed SOL/SPL accounts, wrong mint,
 * wrong ATA, wrong claimer) — the spec's "#1 thing to unit-test".
 *
 * NOT covered here (needs clock warp): revoke_claim SUCCESS (7-day grace) —
 * guard-side is covered; success path is exercised on devnet instead.
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import { PublicKey, Keypair, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  createAssociatedTokenAccountIdempotent,
  getAssociatedTokenAddressSync,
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

// Tests run from the repo root (ESM scope — no __dirname).
const idl = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "target", "idl", "bounty_escrow.json"), "utf8")
);
const program = new anchor.Program(idl as anchor.Idl, provider);
const PROGRAM_ID = new PublicKey(idl.address);
const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

/* ── PDA helpers (must mirror src/lib/bagwork/escrow.ts) ── */
const configPda = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID)[0];
const bountyPda = (id: string) =>
  PublicKey.findProgramAddressSync([Buffer.from("bounty"), Buffer.from(id)], PROGRAM_ID)[0];
const vaultPda = (bounty: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("vault"), bounty.toBuffer()], PROGRAM_ID)[0];
const ticketPda = (bounty: PublicKey, claimer: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("claim"), bounty.toBuffer(), claimer.toBuffer()],
    PROGRAM_ID
  )[0];
const programDataPda = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], UPGRADEABLE_LOADER)[0];

/* ── actors ── */
const authority = Keypair.generate(); // Config.authority (Squads stand-in)
const poster = Keypair.generate();
const w1 = Keypair.generate();
const w2 = Keypair.generate();
const w3 = Keypair.generate();
const rando = Keypair.generate();

async function fund(pk: PublicKey, sol = 20) {
  const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function expectFail(p: Promise<unknown>, needle: string) {
  try {
    await p;
  } catch (e: any) {
    const s = `${e}${e.logs ? e.logs.join("\n") : ""}${e.error ? JSON.stringify(e.error) : ""}`;
    assert.include(s, needle, `expected failure containing "${needle}", got: ${s.slice(0, 600)}`);
    return;
  }
  assert.fail(`expected failure containing "${needle}", but the tx succeeded`);
}

/* Shared ix builders (all optionals explicit; None = null) */
function createBountyIx(opts: {
  id: string;
  amount: BN;
  winners: number;
  refundAfter: number;
  signer: Keypair;
  mint?: PublicKey;
  posterToken?: PublicKey;
}) {
  const b = bountyPda(opts.id);
  return program.methods
    .createBounty(opts.id, opts.amount, opts.winners, new BN(opts.refundAfter))
    .accountsPartial({
      config: configPda,
      bounty: b,
      poster: opts.signer.publicKey,
      mint: opts.mint ?? null,
      posterToken: opts.posterToken ?? null,
      vaultToken: opts.mint ? vaultPda(b) : null,
      tokenProgram: opts.mint ? TOKEN_PROGRAM_ID : null,
      systemProgram: SystemProgram.programId,
    })
    .signers([opts.signer]);
}

function approveIx(id: string, claimer: PublicKey, approver: Keypair) {
  const b = bountyPda(id);
  return program.methods
    .approveClaim()
    .accountsPartial({
      config: configPda,
      bounty: b,
      claimer,
      ticket: ticketPda(b, claimer),
      approver: approver.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([approver]);
}

function redeemIx(opts: {
  id: string;
  claimer: PublicKey;
  posterPk: PublicKey;
  payer: Keypair;
  mint?: PublicKey;
  claimerTokenOverride?: PublicKey;
  vaultOverride?: PublicKey;
  claimerOverride?: PublicKey;
  mintOverride?: PublicKey;
  forceSplAccountsOnSol?: boolean;
}) {
  const b = bountyPda(opts.id);
  const spl = !!opts.mint || opts.forceSplAccountsOnSol;
  const effMint = opts.mintOverride ?? opts.mint ?? null;
  return program.methods
    .redeem()
    .accountsPartial({
      bounty: b,
      ticket: ticketPda(b, opts.claimer),
      poster: opts.posterPk,
      claimer: opts.claimerOverride ?? opts.claimer,
      payer: opts.payer.publicKey,
      mint: spl ? effMint : null,
      vaultToken: spl ? (opts.vaultOverride ?? vaultPda(b)) : null,
      claimerToken: spl
        ? (opts.claimerTokenOverride ??
          getAssociatedTokenAddressSync(effMint!, opts.claimerOverride ?? opts.claimer, true))
        : null,
      tokenProgram: spl ? TOKEN_PROGRAM_ID : null,
      associatedTokenProgram: spl ? ASSOCIATED_TOKEN_PROGRAM_ID : null,
      systemProgram: SystemProgram.programId,
    })
    .signers([opts.payer]);
}

function refundIx(opts: {
  id: string;
  caller: Keypair;
  posterPk: PublicKey;
  mint?: PublicKey;
  posterToken?: PublicKey;
}) {
  const b = bountyPda(opts.id);
  return program.methods
    .refund()
    .accountsPartial({
      bounty: b,
      caller: opts.caller.publicKey,
      poster: opts.posterPk,
      vaultToken: opts.mint ? vaultPda(b) : null,
      posterToken: opts.posterToken ?? null,
      tokenProgram: opts.mint ? TOKEN_PROGRAM_ID : null,
    })
    .signers([opts.caller]);
}

const fetchBounty = (id: string) => (program.account as any).bounty.fetch(bountyPda(id));

describe("bounty-escrow", () => {
  before(async () => {
    await Promise.all([
      fund(wallet.publicKey, 50),
      fund(authority.publicKey),
      fund(poster.publicKey, 50),
      fund(w1.publicKey, 2),
      fund(w2.publicKey, 2),
      fund(w3.publicKey, 2),
      fund(rando.publicKey, 2),
    ]);
  });

  /* ── config ─────────────────────────────────────────────────────────── */

  it("initialize_config rejects a non-upgrade-authority payer", async () => {
    await expectFail(
      program.methods
        .initializeConfig(authority.publicKey)
        .accountsPartial({
          config: configPda,
          payer: rando.publicKey,
          program: PROGRAM_ID,
          programData: programDataPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([rando])
        .rpc(),
      "Unauthorized"
    );
  });

  it("initialize_config succeeds for the upgrade authority (once)", async () => {
    await program.methods
      .initializeConfig(authority.publicKey)
      .accountsPartial({
        config: configPda,
        payer: wallet.publicKey,
        program: PROGRAM_ID,
        programData: programDataPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    const cfg = await (program.account as any).config.fetch(configPda);
    assert.equal(cfg.authority.toBase58(), authority.publicKey.toBase58());
    assert.isFalse(cfg.paused);
    // singleton: second init fails
    await expectFail(
      program.methods
        .initializeConfig(rando.publicKey)
        .accountsPartial({
          config: configPda,
          payer: wallet.publicKey,
          program: PROGRAM_ID,
          programData: programDataPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc(),
      "already in use"
    );
  });

  it("set_paused gates create_bounty; only the authority may flip it", async () => {
    await expectFail(
      program.methods
        .setPaused(true)
        .accountsPartial({ config: configPda, authority: rando.publicKey })
        .signers([rando])
        .rpc(),
      "Unauthorized"
    );
    await program.methods
      .setPaused(true)
      .accountsPartial({ config: configPda, authority: authority.publicKey })
      .signers([authority])
      .rpc();
    await expectFail(
      createBountyIx({ id: "paused-test", amount: new BN(LAMPORTS_PER_SOL), winners: 1, refundAfter: now() + 3600, signer: poster }).rpc(),
      "Paused"
    );
    await program.methods
      .setPaused(false)
      .accountsPartial({ config: configPda, authority: authority.publicKey })
      .signers([authority])
      .rpc();
  });

  /* ── SOL happy path: multi-winner create → approve → redeem → close ──── */

  describe("SOL bounty (2 winners)", () => {
    const ID = "sol-happy-1";
    const AMOUNT = new BN(2 * LAMPORTS_PER_SOL);

    it("create_bounty funds the PDA atomically and pins the share", async () => {
      await createBountyIx({ id: ID, amount: AMOUNT, winners: 2, refundAfter: now() + 3600, signer: poster }).rpc();
      const b = await fetchBounty(ID);
      assert.equal(b.amount.toString(), AMOUNT.toString());
      assert.equal(b.share.toString(), String(LAMPORTS_PER_SOL));
      assert.equal(b.winners, 2);
      assert.isNull(b.mint);
      assert.deepEqual(b.state, { funded: {} });
      const lamports = await connection.getBalance(bountyPda(ID));
      assert.isAtLeast(lamports, 2 * LAMPORTS_PER_SOL + Number(b.rentReserve));
    });

    it("only the poster can approve before the deadline; no self-award", async () => {
      await expectFail(approveIx(ID, w1.publicKey, rando).rpc(), "Unauthorized");
      await expectFail(approveIx(ID, w1.publicKey, authority).rpc(), "AuthorityTooEarly");
      await expectFail(approveIx(ID, poster.publicKey, poster).rpc(), "SelfAward");
      await approveIx(ID, w1.publicKey, poster).rpc();
      const t = await (program.account as any).claimTicket.fetch(ticketPda(bountyPda(ID), w1.publicKey));
      assert.equal(t.claimer.toBase58(), w1.publicKey.toBase58());
      assert.equal(t.share.toString(), String(LAMPORTS_PER_SOL));
    });

    it("double-approving the same claimer fails (ticket PDA is unique)", async () => {
      await expectFail(approveIx(ID, w1.publicKey, poster).rpc(), "already in use");
    });

    it("redeem pays EXACTLY the share to the ticket's claimer", async () => {
      const beforeBal = await connection.getBalance(w1.publicKey);
      await redeemIx({ id: ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1 }).rpc();
      const afterBal = await connection.getBalance(w1.publicKey);
      // +1 SOL share, minus the tx fee w1 paid
      assert.isAtLeast(afterBal - beforeBal, LAMPORTS_PER_SOL - 10_000);
      const b = await fetchBounty(ID);
      assert.equal(b.paid, 1);
      assert.deepEqual(b.state, { funded: {} });
    });

    it("a ticket pays once — second redeem fails (account closed)", async () => {
      await expectFail(
        redeemIx({ id: ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1 }).rpc(),
        "AccountNotInitialized"
      );
    });

    it("redeem cannot pay anyone but the recorded claimer", async () => {
      await approveIx(ID, w2.publicKey, poster).rpc();
      await expectFail(
        redeemIx({ id: ID, claimer: w2.publicKey, posterPk: poster.publicKey, payer: rando, claimerOverride: rando.publicKey }).rpc(),
        "Unauthorized" // the `address = ticket.claimer` pin rejects a swapped destination
      );
    });

    it("last redeem flips the bounty to Released; close_bounty reclaims rent + dust", async () => {
      await redeemIx({ id: ID, claimer: w2.publicKey, posterPk: poster.publicKey, payer: w2 }).rpc();
      let b = await fetchBounty(ID);
      assert.equal(b.paid, 2);
      assert.deepEqual(b.state, { released: {} });

      const beforeBal = await connection.getBalance(poster.publicKey);
      await program.methods
        .closeBounty()
        .accountsPartial({
          config: configPda,
          bounty: bountyPda(ID),
          caller: poster.publicKey,
          poster: poster.publicKey,
          vaultToken: null,
          posterToken: null,
          tokenProgram: null,
        })
        .signers([poster])
        .rpc();
      const afterBal = await connection.getBalance(poster.publicKey);
      assert.isAbove(afterBal, beforeBal); // rent came back
      assert.isNull(await connection.getAccountInfo(bountyPda(ID)));
    });
  });

  /* ── SPL happy path: 3 winners, dust, auto-ATA ───────────────────────── */

  describe("SPL bounty (meme coin, 3 winners, dust)", () => {
    const ID = "spl-happy-1";
    const AMOUNT = new BN(10_000_000); // 10.000000 tokens (6 dec)
    const SHARE = 3_333_333;
    const DUST = 1;
    let mint: PublicKey;
    let posterAta: PublicKey;

    before(async () => {
      mint = await createMint(connection, wallet, wallet.publicKey, null, 6);
      posterAta = await createAssociatedTokenAccountIdempotent(connection, wallet, mint, poster.publicKey);
      await mintTo(connection, wallet, mint, posterAta, wallet, 100_000_000);
    });

    it("create_bounty moves the pool into the PDA vault", async () => {
      await createBountyIx({
        id: ID, amount: AMOUNT, winners: 3, refundAfter: now() + 3600,
        signer: poster, mint, posterToken: posterAta,
      }).rpc();
      const b = await fetchBounty(ID);
      assert.equal(b.mint.toBase58(), mint.toBase58());
      assert.equal(b.share.toNumber(), SHARE);
      const vault = await getAccount(connection, vaultPda(bountyPda(ID)));
      assert.equal(Number(vault.amount), AMOUNT.toNumber());
      const posterAcc = await getAccount(connection, posterAta);
      assert.equal(Number(posterAcc.amount), 100_000_000 - AMOUNT.toNumber());
    });

    it("redeem auto-creates a first-time claimer's ATA and pays the exact share", async () => {
      await approveIx(ID, w1.publicKey, poster).rpc();
      const ata = getAssociatedTokenAddressSync(mint, w1.publicKey);
      assert.isNull(await connection.getAccountInfo(ata)); // no ATA yet — the point
      await redeemIx({ id: ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1, mint }).rpc();
      const acc = await getAccount(connection, ata);
      assert.equal(Number(acc.amount), SHARE);
    });

    it("all three shares settle; exactly the dust remains; close sweeps it", async () => {
      for (const w of [w2, w3]) {
        await approveIx(ID, w.publicKey, poster).rpc();
        await redeemIx({ id: ID, claimer: w.publicKey, posterPk: poster.publicKey, payer: w, mint }).rpc();
      }
      const b = await fetchBounty(ID);
      assert.deepEqual(b.state, { released: {} });
      const vault = await getAccount(connection, vaultPda(bountyPda(ID)));
      assert.equal(Number(vault.amount), DUST);

      const posterBefore = Number((await getAccount(connection, posterAta)).amount);
      await program.methods
        .closeBounty()
        .accountsPartial({
          config: configPda,
          bounty: bountyPda(ID),
          caller: poster.publicKey,
          poster: poster.publicKey,
          vaultToken: vaultPda(bountyPda(ID)),
          posterToken: posterAta,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([poster])
        .rpc();
      const posterAfter = Number((await getAccount(connection, posterAta)).amount);
      assert.equal(posterAfter - posterBefore, DUST);
      assert.isNull(await connection.getAccountInfo(vaultPda(bountyPda(ID))));
      assert.isNull(await connection.getAccountInfo(bountyPda(ID)));
    });
  });

  /* ── refunds + the deadline trust boundary ───────────────────────────── */

  describe("refund + deadline boundary", () => {
    it("poster can refund a Funded SOL bounty anytime; funds return in full", async () => {
      const ID = "sol-refund-1";
      await createBountyIx({ id: ID, amount: new BN(LAMPORTS_PER_SOL), winners: 1, refundAfter: now() + 3600, signer: poster }).rpc();
      const beforeBal = await connection.getBalance(poster.publicKey);
      await refundIx({ id: ID, caller: poster, posterPk: poster.publicKey }).rpc();
      const afterBal = await connection.getBalance(poster.publicKey);
      assert.isAtLeast(afterBal - beforeBal, LAMPORTS_PER_SOL - 10_000);
      const b = await fetchBounty(ID);
      assert.deepEqual(b.state, { refunded: {} });
    });

    it("permissionless refund only after the deadline — and only to the poster", async () => {
      const ID = "sol-refund-2";
      await createBountyIx({ id: ID, amount: new BN(LAMPORTS_PER_SOL), winners: 1, refundAfter: now() + 4, signer: poster }).rpc();
      await expectFail(refundIx({ id: ID, caller: rando, posterPk: poster.publicKey }).rpc(), "RefundLocked");
      // destination can't be swapped even by the permissionless caller
      await sleep(6000);
      await expectFail(refundIx({ id: ID, caller: rando, posterPk: rando.publicKey }).rpc(), "Unauthorized");
      const beforeBal = await connection.getBalance(poster.publicKey);
      await refundIx({ id: ID, caller: rando, posterPk: poster.publicKey }).rpc();
      const afterBal = await connection.getBalance(poster.publicKey);
      assert.isAtLeast(afterBal - beforeBal, LAMPORTS_PER_SOL);
    });

    it("an approved-but-unpaid ticket blocks refund (no stiffing); paid shares unblock it", async () => {
      const ID = "sol-refund-3";
      await createBountyIx({ id: ID, amount: new BN(2 * LAMPORTS_PER_SOL), winners: 2, refundAfter: now() + 3600, signer: poster }).rpc();
      await approveIx(ID, w1.publicKey, poster).rpc();
      await expectFail(refundIx({ id: ID, caller: poster, posterPk: poster.publicKey }).rpc(), "UnpaidApprovals");
      await redeemIx({ id: ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1 }).rpc();
      // 1 of 2 shares paid → poster reclaims the remaining share
      const beforeBal = await connection.getBalance(poster.publicKey);
      await refundIx({ id: ID, caller: poster, posterPk: poster.publicKey }).rpc();
      const afterBal = await connection.getBalance(poster.publicKey);
      assert.isAtLeast(afterBal - beforeBal, LAMPORTS_PER_SOL - 10_000);
      assert.deepEqual((await fetchBounty(ID)).state, { refunded: {} });
    });

    it("SPL refund returns the pool + closes the vault", async () => {
      const ID = "spl-refund-1";
      const mint = await createMint(connection, wallet, wallet.publicKey, null, 6);
      const posterAta = await createAssociatedTokenAccountIdempotent(connection, wallet, mint, poster.publicKey);
      await mintTo(connection, wallet, mint, posterAta, wallet, 5_000_000);
      await createBountyIx({ id: ID, amount: new BN(5_000_000), winners: 2, refundAfter: now() + 3600, signer: poster, mint, posterToken: posterAta }).rpc();
      await refundIx({ id: ID, caller: poster, posterPk: poster.publicKey, mint, posterToken: posterAta }).rpc();
      assert.equal(Number((await getAccount(connection, posterAta)).amount), 5_000_000);
      assert.isNull(await connection.getAccountInfo(vaultPda(bountyPda(ID))));
    });

    it("after the deadline the authority can arbitrate approvals (never itself)", async () => {
      const ID = "sol-authority-1";
      await createBountyIx({ id: ID, amount: new BN(LAMPORTS_PER_SOL), winners: 1, refundAfter: now() + 4, signer: poster }).rpc();
      await sleep(6000);
      await expectFail(approveIx(ID, authority.publicKey, authority).rpc(), "SelfAward");
      await approveIx(ID, w3.publicKey, authority).rpc(); // vanished-poster arbitration
      await redeemIx({ id: ID, claimer: w3.publicKey, posterPk: poster.publicKey, payer: w3 }).rpc();
      assert.deepEqual((await fetchBounty(ID)).state, { released: {} });
    });
  });

  /* ── create guards ───────────────────────────────────────────────────── */

  describe("create guards", () => {
    const base = { winners: 1, refundAfter: now() + 3600, signer: poster };
    it("rejects zero amount / bad winners / bad deadline / dusty share / dup id", async () => {
      await expectFail(createBountyIx({ ...base, id: "g1", amount: new BN(0) }).rpc(), "InvalidAmount");
      await expectFail(createBountyIx({ ...base, id: "g2", amount: new BN(1000), winners: 0 }).rpc(), "InvalidWinners");
      await expectFail(createBountyIx({ ...base, id: "g3", amount: new BN(1000), winners: 51 }).rpc(), "InvalidWinners");
      await expectFail(createBountyIx({ ...base, id: "g4", amount: new BN(1000), refundAfter: now() - 10 }).rpc(), "InvalidDeadline");
      await expectFail(createBountyIx({ ...base, id: "g5", amount: new BN(1000), refundAfter: now() + 2 * 365 * 24 * 3600 }).rpc(), "InvalidDeadline");
      await expectFail(createBountyIx({ ...base, id: "g6", amount: new BN(5), winners: 10 }).rpc(), "ShareTooSmall");
      await createBountyIx({ ...base, id: "g7", amount: new BN(LAMPORTS_PER_SOL) }).rpc();
      await expectFail(createBountyIx({ ...base, id: "g7", amount: new BN(LAMPORTS_PER_SOL) }).rpc(), "already in use");
    });
    it("refuses a SOL share below the rent-exempt minimum for an empty wallet (ShareBelowRentFloor)", async () => {
      const floor = await connection.getMinimumBalanceForRentExemption(0);
      // 0.01 SOL across 50 winners is 200_000 lamports each — below the floor,
      // so a fresh claimer wallet could never be credited and redeem would fail.
      await expectFail(createBountyIx({ ...base, id: "g8", amount: new BN(10_000_000), winners: 50 }).rpc(), "ShareBelowRentFloor");
      await expectFail(createBountyIx({ ...base, id: "g9", amount: new BN(floor - 1) }).rpc(), "ShareBelowRentFloor");
      // Exactly the floor is accepted.
      await createBountyIx({ ...base, id: "g10", amount: new BN(floor) }).rpc();
    });
  });

  /* ── Option-account safety (the spec's "#1 thing to unit-test") ─────── */

  describe("SOL/SPL account-set safety", () => {
    let mint: PublicKey;
    let posterAta: PublicKey;
    let attackerAta: PublicKey;
    const SOL_ID = "safety-sol";
    const SPL_ID = "safety-spl";

    before(async () => {
      mint = await createMint(connection, wallet, wallet.publicKey, null, 6);
      posterAta = await createAssociatedTokenAccountIdempotent(connection, wallet, mint, poster.publicKey);
      attackerAta = await createAssociatedTokenAccountIdempotent(connection, wallet, mint, rando.publicKey);
      await mintTo(connection, wallet, mint, posterAta, wallet, 50_000_000);
      await createBountyIx({ id: SOL_ID, amount: new BN(LAMPORTS_PER_SOL), winners: 1, refundAfter: now() + 3600, signer: poster }).rpc();
      await createBountyIx({ id: SPL_ID, amount: new BN(6_000_000), winners: 2, refundAfter: now() + 3600, signer: poster, mint, posterToken: posterAta }).rpc();
      await approveIx(SOL_ID, w1.publicKey, poster).rpc();
      await approveIx(SPL_ID, w1.publicKey, poster).rpc();
      // A LIVE decoy bounty — its (open) vault is the substitution payload below.
      await createBountyIx({ id: "safety-decoy", amount: new BN(2_000_000), winners: 1, refundAfter: now() + 3600, signer: poster, mint, posterToken: posterAta }).rpc();
    });

    it("SPL create without its token accounts is rejected", async () => {
      await expectFail(
        createBountyIx({ id: "safety-x1", amount: new BN(1_000_000), winners: 1, refundAfter: now() + 3600, signer: poster, mint }).rpc(),
        "WrongCurrencyAccounts"
      );
    });

    it("SPL create from a token account of the WRONG mint is rejected", async () => {
      const otherMint = await createMint(connection, wallet, wallet.publicKey, null, 6);
      const otherAta = await createAssociatedTokenAccountIdempotent(connection, wallet, otherMint, poster.publicKey);
      await mintTo(connection, wallet, otherMint, otherAta, wallet, 10_000_000);
      await expectFail(
        createBountyIx({ id: "safety-x2", amount: new BN(1_000_000), winners: 1, refundAfter: now() + 3600, signer: poster, mint, posterToken: otherAta }).rpc(),
        "WrongTokenAccounts"
      );
    });

    it("SOL redeem with SPL accounts smuggled in is rejected", async () => {
      // A live foreign vault fails the [VAULT, bounty] seeds constraint before
      // the handler's WrongCurrencyAccounts backstop is even reached.
      await expectFail(
        redeemIx({
          id: SOL_ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1,
          forceSplAccountsOnSol: true, mintOverride: mint,
          vaultOverride: vaultPda(bountyPda("safety-decoy")),
        }).rpc(),
        "ConstraintSeeds"
      );
      // And the SOL bounty's own (never-created) vault address can't be conjured:
      await expectFail(
        redeemIx({
          id: SOL_ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1,
          forceSplAccountsOnSol: true, mintOverride: mint,
        }).rpc(),
        "AccountNotInitialized"
      );
    });

    it("SPL redeem with the WRONG mint account is rejected", async () => {
      const otherMint = await createMint(connection, wallet, wallet.publicKey, null, 6);
      await expectFail(
        redeemIx({ id: SPL_ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1, mint, mintOverride: otherMint }).rpc(),
        "WrongTokenAccounts"
      );
    });

    it("SPL redeem into a NON-claimer token account is rejected", async () => {
      await expectFail(
        redeemIx({ id: SPL_ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: rando, mint, claimerTokenOverride: attackerAta }).rpc(),
        "Constraint" // associated_token::authority binds the ATA to the ticket's claimer
      );
    });

    it("SPL redeem from ANOTHER bounty's vault is rejected (seeds bind the vault)", async () => {
      const otherVault = vaultPda(bountyPda("safety-decoy")); // live + funded
      await expectFail(
        redeemIx({ id: SPL_ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1, mint, vaultOverride: otherVault }).rpc(),
        "ConstraintSeeds"
      );
    });

    it("refund to a token account NOT owned by the poster is rejected", async () => {
      await expectFail(
        refundIx({ id: SPL_ID, caller: poster, posterPk: poster.publicKey, mint, posterToken: attackerAta }).rpc(),
        "UnpaidApprovals" // approved w1 first blocks — clear it, then hit the token check
      );
      // revoke isn't possible inside the grace window, so settle w1 legitimately…
      await redeemIx({ id: SPL_ID, claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1, mint }).rpc();
      // …now the wrong-owner destination is what must reject:
      await expectFail(
        refundIx({ id: SPL_ID, caller: poster, posterPk: poster.publicKey, mint, posterToken: attackerAta }).rpc(),
        "WrongTokenAccounts"
      );
    });

    it("wire format matches the src/lib/bagwork/escrow.ts encoders (disc + args + None placeholder)", async () => {
      // escrow.ts hand-encodes: disc ++ borsh-string(bounty_id) ++ u64le(amount)
      // ++ u16le(winners) ++ i64le(refund_after), with omitted optionals passed
      // as the PROGRAM ID (readonly). Pin that recipe against the anchor client.
      const id = "wire-check";
      const amount = new BN(123_456_789);
      const refundAfter = now() + 3600;
      const ix = await createBountyIx({ id, amount, winners: 7, refundAfter, signer: poster }).instruction();

      const idBytes = Buffer.from(id, "utf8");
      const expect = Buffer.alloc(8 + 4 + idBytes.length + 8 + 2 + 8);
      Buffer.from([122, 90, 14, 143, 8, 125, 200, 2]).copy(expect, 0); // create_bounty disc
      expect.writeUInt32LE(idBytes.length, 8);
      idBytes.copy(expect, 12);
      expect.writeBigUInt64LE(BigInt(amount.toString()), 12 + idBytes.length);
      expect.writeUInt16LE(7, 20 + idBytes.length);
      expect.writeBigInt64LE(BigInt(refundAfter), 22 + idBytes.length);
      assert.equal(Buffer.from(ix.data).toString("hex"), expect.toString("hex"));

      // Account order + None placeholder (= the program id, readonly):
      const keys = ix.keys.map((k) => k.pubkey.toBase58());
      assert.deepEqual(keys, [
        configPda.toBase58(),
        bountyPda(id).toBase58(),
        poster.publicKey.toBase58(),
        PROGRAM_ID.toBase58(), // mint: None
        PROGRAM_ID.toBase58(), // poster_token: None
        PROGRAM_ID.toBase58(), // vault_token: None
        PROGRAM_ID.toBase58(), // token_program: None
        SystemProgram.programId.toBase58(),
      ]);
      assert.isTrue(ix.keys[2].isSigner && ix.keys[2].isWritable); // poster
      assert.isFalse(ix.keys[3].isSigner || ix.keys[3].isWritable); // None slots ro

      // redeem/refund carry no args — data is exactly the discriminator:
      const redeem = await redeemIx({ id: "safety-sol", claimer: w1.publicKey, posterPk: poster.publicKey, payer: w1 }).instruction();
      assert.equal(Buffer.from(redeem.data).toString("hex"), Buffer.from([184, 12, 86, 149, 70, 196, 97, 225]).toString("hex"));
      const refund = await refundIx({ id: "safety-sol", caller: poster, posterPk: poster.publicKey }).instruction();
      assert.equal(Buffer.from(refund.data).toString("hex"), Buffer.from([2, 96, 183, 251, 63, 208, 46, 46]).toString("hex"));
      const approve = await approveIx("safety-sol", w2.publicKey, poster).instruction();
      assert.equal(Buffer.from(approve.data).toString("hex"), Buffer.from([74, 228, 211, 63, 140, 255, 69, 210]).toString("hex"));
    });

    it("revoke_claim: grace window blocks an instant un-approve; randos can't call it", async () => {
      const ID = "safety-revoke";
      await createBountyIx({ id: ID, amount: new BN(LAMPORTS_PER_SOL), winners: 1, refundAfter: now() + 3600, signer: poster }).rpc();
      await approveIx(ID, w2.publicKey, poster).rpc();
      const revoke = (caller: Keypair) =>
        program.methods
          .revokeClaim()
          .accountsPartial({
            config: configPda,
            bounty: bountyPda(ID),
            ticket: ticketPda(bountyPda(ID), w2.publicKey),
            poster: poster.publicKey,
            caller: caller.publicKey,
          })
          .signers([caller])
          .rpc();
      await expectFail(revoke(rando), "Unauthorized");
      await expectFail(revoke(poster), "RevokeTooSoon");
    });
  });
});
