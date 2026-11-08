/**
 * The launch timer and the creator's bundled first buy — founder 2026-11-06,
 * docs/pre-mainnet-decisions-2026-11-06.md item 6.
 *
 * The rule is about TRANSACTION SHAPE. Before `Market.trading_starts_at` the
 * curve admits exactly one buy: the one that is the instruction IMMEDIATELY
 * AFTER this market's `create_launch_split_v3`, in the SAME transaction, signed
 * by the market's creator (programs/sigma-launchpad/src/lib.rs
 * `is_bundled_creator_first_buy`). Every other buy during the delay — a
 * separate transaction from the creator or from anyone else, with or without
 * the Instructions sysvar attached — is `TradingNotOpen`. Nothing trades,
 * charts or shows until the delay expires.
 *
 * Pinned here:
 *   · a delayed v3 create with the creator's buy bundled right after it lands,
 *     and the creator holds the tokens while the market is still closed;
 *   · a separate buy transaction during the delay fails for the creator and for
 *     another signer — and attaching the sysvar does not change that;
 *   · in the bundled position, a buyer who is NOT the creator still fails;
 *   · anything placed between the create and the buy breaks the shape.
 *
 * Run alone:  LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/launch-delay.ts
 * Uses the gold.ts shape: IDLs from target/idl, never anchor.workspace; the
 * Config singletons claimed only if nobody has, with the shared authority.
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
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { pushFeeVaults } from "./lib/fee-vaults";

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

const loadIdl = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "target", "idl", `${name}.json`), "utf8"));
const launchpadIdl = loadIdl("sigma_launchpad");
const goldIdl = loadIdl("sigma_gold");
const launchpad = new anchor.Program(launchpadIdl as anchor.Idl, provider);
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);
const GOLD_ID = new PublicKey(goldIdl.address);
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;

/* ── program constants ── */
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
const NO_GOLD_HOUR = 255; // mirrors sigma-launchpad::NO_GOLD_HOUR

/* ── fixture numbers ── */
const DELAY_SECONDS = 3_600; // local — one hour: the suite finishes long before the open
const FIRST_BUY_LAMPORTS = 500_000_000n; // local — 0.5 SOL, the creator's opening buy
const LATER_BUY_LAMPORTS = 100_000_000n; // local — 0.1 SOL, the refused buys
const CU_LIMIT = 450_000; // local — the app's ATOMIC_CREATE_BUY_COMPUTE_UNITS

/* ── PDAs ── */
const seed = (s: string) => Buffer.from(s);
const lp = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, LAUNCHPAD_ID)[0];
const gd = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, GOLD_ID)[0];
const lpConfig = lp([seed("config")]);
const marketPda = (mint: PublicKey) => lp([seed("market"), mint.toBuffer()]);
const vaultTokenPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer()]);
const vaultAuthPda = (mint: PublicKey) => lp([seed("vault"), mint.toBuffer(), seed("auth")]);
const bigRedStatePda = (mint: PublicKey) => lp([seed("bigred_state"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => lp([seed("quote"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) => lp([seed("contribution"), market.toBuffer(), user.toBuffer()]);
const splitPda = (mint: PublicKey) => lp([seed("split"), mint.toBuffer()]);
const goldConfigPda = (mint: PublicKey) => gd([seed("gold"), mint.toBuffer()]);
const goldVaultPda = (mint: PublicKey) => gd([seed("gold_vault"), mint.toBuffer()]);
const goldExtraMetasPda = (mint: PublicKey) => gd([seed("extra-account-metas"), mint.toBuffer()]);
const ataOf = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);

const authority = LAUNCHPAD_CONFIG_AUTHORITY;
let platformTreasury = Keypair.generate().publicKey; // reconciled against the config in before()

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
async function tokenBal(addr: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  } catch {
    return 0n;
  }
}
/** See tests/fee-split.ts — probe at processed, tolerate a lost race, wait for confirmed. */
async function claimSingleton(addr: PublicKey, init: () => Promise<unknown>, what: string) {
  const seen = async (c: "processed" | "confirmed") => (await connection.getAccountInfo(addr, c)) !== null;
  if (!(await seen("processed"))) {
    try {
      await init();
    } catch (e) {
      if (!(await seen("processed"))) throw e;
    }
  }
  for (let i = 0; i < 50 && !(await seen("confirmed")); i++) await new Promise((r) => setTimeout(r, 200));
  assert.isTrue(await seen("confirmed"), `${what} (${addr.toBase58()}) never confirmed`);
}
async function send(ixs: TransactionInstruction[], signers: Keypair[], o: { cuLimit?: boolean } = {}) {
  // `cuLimit: false` drops the compute-budget instruction (40 B) for the one
  // three-signer case that would not otherwise fit a legacy 1,232-B packet;
  // the default per-instruction allowance covers a create plus a buy refused
  // at the open gate.
  const tx = new Transaction();
  if (o.cuLimit !== false) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }));
  tx.add(...ixs);
  return sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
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
  return `${e?.message ?? e}\n${Array.isArray(logs) ? logs.join("\n") : ""}`;
}
async function expectFail(p: Promise<unknown>, needle: string, why: string) {
  try {
    await p;
  } catch (e: any) {
    const text = await errText(e);
    assert.include(text, needle, `expected "${needle}" (${why}), got: ${text.slice(0, 900)}`);
    return;
  }
  assert.fail(`expected "${needle}" (${why}), but the tx succeeded`);
}

/* ── instructions ── */
/** `create_launch_split_v3` with a timer: dev takes the whole leg (no team
 *  wallet, no holders, no Golden Hour), no marketing — the fewest accounts. */
function createV3Ix(mint: PublicKey, creator: PublicKey, delaySeconds: number) {
  return launchpad.methods
    .createLaunchSplitV3({ fairLaunch: {} }, Array(32).fill(0), delaySeconds, NO_GOLD_HOUR, PublicKey.default, 0, LEG_BPS, 0, 0, 0, 0)
    .accountsPartial({
      config: lpConfig,
      market: marketPda(mint),
      mint,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      creator,
      bigRedState: bigRedStatePda(mint),
      goldConfig: goldConfigPda(mint),
      goldVault: goldVaultPda(mint),
      extraAccountMetaList: goldExtraMetasPda(mint),
      launchSplit: splitPda(mint),
      marketingAllocation: null,
      marketingVault: null,
      goldProgram: GOLD_ID,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction() as Promise<TransactionInstruction>;
}

/** A curve `buy` exactly as the app builds it for a split market: the Gold
 *  hook's accounts, the split, the creator's fee vault, and — only when `withIxSysvar` — the
 *  Instructions sysvar the bundled-first-buy check reads. */
async function buyIx(buyer: PublicKey, mint: PublicKey, creator: PublicKey, solIn: bigint, o: { withIxSysvar: boolean }) {
  const market = marketPda(mint);
  const userToken = ataOf(mint, buyer);
  const ix: TransactionInstruction = await launchpad.methods
    .buy(new BN(solIn.toString()), new BN(1), [])
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      user: buyer,
      userToken,
      treasury: platformTreasury,
      creator,
      contribution: contributionPda(market, buyer),
      bigRedVault: null,
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    })
    .instruction();
  // The composite hook's list, in the order sigma_gold `initialize` writes it
  // (src/lib/gold/hookAccounts.ts goldHookAccountMetas): gold config, gold
  // vault, holder[source owner], holder[dest owner], ph[source owner], then the
  // hook program and its validation account. Built by hand rather than with
  // spl-token's resolver, which reads the destination ATA — absent for a
  // first-time buyer and for a mint created in this same transaction.
  const holder = (owner: PublicKey) => gd([seed("holder"), mint.toBuffer(), owner.toBuffer()]);
  const ph = (owner: PublicKey) => gd([seed("ph"), mint.toBuffer(), owner.toBuffer()]);
  const src = vaultAuthPda(mint);
  for (const k of [goldConfigPda(mint), goldVaultPda(mint), holder(src), holder(buyer), ph(src)]) {
    ix.keys.push({ pubkey: k, isSigner: false, isWritable: true });
  }
  ix.keys.push({ pubkey: GOLD_ID, isSigner: false, isWritable: false });
  ix.keys.push({ pubkey: goldExtraMetasPda(mint), isSigner: false, isWritable: false });
  ix.keys.push({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
  pushFeeVaults(ix, LAUNCHPAD_ID, creator);
  if (o.withIxSysvar) ix.keys.push({ pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false });
  return ix;
}

before(async () => {
  await Promise.all([fund(wallet.publicKey, 20), fund(authority.publicKey, 5)]);
  await claimSingleton(
    lpConfig,
    () =>
      launchpad.methods
        .initializeConfig(authority.publicKey, platformTreasury, TRADE_FEE_BPS, 0)
        .accountsPartial({ config: lpConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc(TX),
    "the launchpad Config"
  );
  platformTreasury = (await lpAccount.config.fetch(lpConfig, "confirmed")).platformTreasury;
});

describe("launch-delay — the creator's first buy bundled with a delayed create (founder 2026-11-06)", () => {
  const creator = Keypair.generate();
  const other = Keypair.generate();
  let mint: PublicKey;

  before(async () => {
    await Promise.all([fund(creator.publicKey, 10), fund(other.publicKey, 10)]);
  });

  it("a delayed create_launch_split_v3 with the creator's buy IMMEDIATELY after it, same transaction, lands — the creator holds tokens, the market stays closed", async () => {
    const mintKp = Keypair.generate();
    mint = mintKp.publicKey;
    const create = await createV3Ix(mint, creator.publicKey, DELAY_SECONDS);
    const buy = await buyIx(creator.publicKey, mint, creator.publicKey, FIRST_BUY_LAMPORTS, { withIxSysvar: true });
    await send([create, buy], [creator, mintKp]);

    const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
    const now = await chainNow();
    assert.isAbove(Number(m.tradingStartsAt.toString()), now, "the market is still before its open");
    assert.isAbove(Number(m.tradingStartsAt.toString()) - now, DELAY_SECONDS - 120, "the timer is the hour asked for");
    assert.isTrue((await tokenBal(ataOf(mint, creator.publicKey))) > 0n, "the creator's ATA holds the first buy");
  });

  it("a SEPARATE buy transaction during the delay fails for the CREATOR — TradingNotOpen, with or without the Instructions sysvar", async () => {
    const before = await tokenBal(ataOf(mint, creator.publicKey));
    for (const withIxSysvar of [false, true]) {
      const ix = await buyIx(creator.publicKey, mint, creator.publicKey, LATER_BUY_LAMPORTS, { withIxSysvar });
      await expectFail(send([ix], [creator]), "TradingNotOpen", `creator, own transaction, sysvar ${withIxSysvar}`);
    }
    assert.equal(await tokenBal(ataOf(mint, creator.publicKey)), before, "nothing moved");
  });

  it("a SEPARATE buy transaction during the delay fails for ANOTHER signer — TradingNotOpen, with or without the Instructions sysvar", async () => {
    for (const withIxSysvar of [false, true]) {
      const ix = await buyIx(other.publicKey, mint, creator.publicKey, LATER_BUY_LAMPORTS, { withIxSysvar });
      await expectFail(send([ix], [other]), "TradingNotOpen", `other signer, sysvar ${withIxSysvar}`);
    }
    assert.equal(await tokenBal(ataOf(mint, other.publicKey)), 0n, "the other signer holds nothing");
  });

  it("in the bundled position, a buyer who is NOT the creator fails — TradingNotOpen, and the create rolls back with it", async () => {
    const mintKp = Keypair.generate();
    const create = await createV3Ix(mintKp.publicKey, creator.publicKey, DELAY_SECONDS);
    const buy = await buyIx(other.publicKey, mintKp.publicKey, creator.publicKey, FIRST_BUY_LAMPORTS, { withIxSysvar: true });
    await expectFail(send([create, buy], [creator, other, mintKp], { cuLimit: false }), "TradingNotOpen", "non-creator right after create");
    assert.isNull(await connection.getAccountInfo(marketPda(mintKp.publicKey), "confirmed"), "no market was created");
  });

  it("an instruction BETWEEN the create and the creator's buy breaks the shape — TradingNotOpen", async () => {
    const mintKp = Keypair.generate();
    const create = await createV3Ix(mintKp.publicKey, creator.publicKey, DELAY_SECONDS);
    const between = SystemProgram.transfer({ fromPubkey: creator.publicKey, toPubkey: other.publicKey, lamports: 1 });
    const buy = await buyIx(creator.publicKey, mintKp.publicKey, creator.publicKey, FIRST_BUY_LAMPORTS, { withIxSysvar: true });
    await expectFail(send([create, between, buy], [creator, mintKp]), "TradingNotOpen", "create · transfer · buy");
    assert.isNull(await connection.getAccountInfo(marketPda(mintKp.publicKey), "confirmed"), "no market was created");
  });
});
