/**
 * The launch referral — docs/TOKEN_CONTRACTS_SPEC.md §1.6, on a real validator.
 * Program under test: programs/sigma-launchpad (set_launch_referral + the four
 * trade handlers' creator-leg branch).
 *
 * ── WHAT THIS SUITE IS FOR ──────────────────────────────────────────────────
 * §1.6 moves 10 bps of the 130 bps trade fee from one pocket to another, and
 * the ONE thing that must not have happened is Sigma's leg moving with it.
 * Before this pass TREASURY_FEE_BPS was 50 and every trade handler credited the
 * treasury `legs.referral + legs.treasury` — Sigma collected 60 while the
 * constants said 50 and promised the other 10 to a referral programme that did
 * not exist. The pass spells Sigma's share once (60) and gives the 10 a real
 * destination out of the CREATOR'S 50. So the headline spec here is not "the
 * partner got paid": it is that the treasury and LP legs are BYTE-IDENTICAL on
 * two markets that differ only in whether a partner was named, measured on the
 * same trade size, to the lamport. The money moved sideways inside the
 * creator's leg or it did not move at all.
 *
 * Everything else the file proves follows §1.6's own list: set → buy and sell
 * pay 10 bps to the partner and 40 to the creator, an unset market pays the
 * creator the whole 50, self-referral is refused, a stranger cannot set, and
 * the quote-market path pays the partner in the PAIR ASSET through their token
 * account.
 *
 * ── WHY THE REFERRAL ACCOUNTS RIDE IN `remainingAccounts` ───────────────────
 * §1.6 sketches `launch_referral` and `referral_wallet` as two optional slots
 * on buy/sell/buy_v2/sell_v2. They are not slots at all: the crate dropped
 * `allow-missing-optionals`, so a trailing `Option<T>` is AccountNotEnoughKeys
 * on an exhausted slice rather than `Ok(None)`, and all four instructions are
 * live on devnet — two appended Option slots would fail every deployed client
 * on its next trade. The program reads them out of the REMAINING accounts
 * instead, the pattern Gold already uses (§10a), which is why the specs below
 * call the four instructions with their account lists completely unchanged and
 * append two keys. That is also what makes the "unset market" spec meaningful:
 * the ABSENCE of the two keys is the no-partner case, on the same bytecode.
 *
 * ── WHERE THE LEGS LAND (security review 2026-11-01, H-1 / M-1) ─────────────
 * No SOL fee leg is credited to a WALLET any more. On the curve the partner's
 * 10 bps goes to ["fee_vault", partner] and the creator's 40 (or 50) to
 * ["fee_vault", creator], both system-owned PDAs under the LAUNCHPAD id, found
 * BY KEY in the remaining accounts and drained with `claim_fee_vault`; on the
 * AMM the same two legs go to ["fee_vault", recipient] under the DEX id. The
 * FIRST credit of a fresh vault is topped up to the 0-byte rent-exempt floor
 * (`vault_rent_top_up`): a buyer pays it on top of sol_in, a seller out of
 * their proceeds (`TradeEvent.sol_amount` nets it). Every figure below is
 * therefore asserted against the VAULT — cut plus the computed one-time top-up
 * — and every wallet is asserted NOT to move. A referred curve trade whose
 * partner vault is absent, read-only or someone else's is `FeeVaultMissing`
 * (6103; the DEX's is 6030, but its legacy partner leg FOLDS to the creator
 * instead — `resolve_referral`). The pair-asset path is untouched: a quote
 * market pays in the pair asset through token accounts, no vault, and its
 * quote mint must have NO live mint or freeze authority (`QuoteMintHasAuthority`,
 * 6110 — `reject_hazardous_quote_mint`), so the fixtures mint the supply first
 * and burn the authority after. The curve's fee is CEILED (`curve::fee_cut`,
 * review L-2) — `feeOf` below mirrors that.
 *
 * ── WHY A LOCALNET SUITE AND NOT MORE RUST UNITS ────────────────────────────
 * `cargo test -p sigma-launchpad --lib` already sweeps `split_trade_fee` over
 * every fee 0..20,000 and proves the ARITHMETIC. It cannot prove that the
 * lamports went where the arithmetic says, that the PDA is found among
 * remaining accounts a real client appends, that `init` is genuinely one-shot,
 * or that a quote market's partner is credited in the pair asset. Those need a
 * validator and a transaction, which is this file.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────
 *   LOCALNET_PORT=18899 SKIP_BUILD=1 ./scripts/test-localnet.sh tests/launch-referral.ts
 *
 * NOT `anchor test`: it loads programs with no upgrade authority and
 * `initialize_config` is gated on it, so every suite dies in its before hook.
 * scripts/test-localnet.sh uses `--upgradeable-program` and asserts the
 * authority landed. See the header of tests/big-red.ts.
 */
import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  PublicKey,
  Keypair,
  SystemProgram,
  LAMPORTS_PER_SOL,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_CLOCK_PUBKEY,
  Transaction,
  TransactionInstruction,
  ComputeBudgetProgram,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  getMintLen,
  getAssociatedTokenAddressSync,
  getAccount,
  createAssociatedTokenAccountIdempotent,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  addExtraAccountMetasForExecute,
  createMint,
  createAccount,
  mintTo,
  setAuthority,
  AuthorityType,
} from "@solana/spl-token";
import { assert } from "chai";
import { LAUNCHPAD_CONFIG_AUTHORITY } from "./lib/launchpad-authority";
import { feeVaultMeta, feeVaultPda } from "./lib/fee-vaults";
import * as fs from "fs";
import * as path from "path";

const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);
const connection = provider.connection;
const wallet = provider.wallet;

const launchpad = anchor.workspace.SigmaLaunchpad as Program<any>;
// An `any` IDL gives TS nothing to map over, so `launchpad.account.market` is a
// type error that resolves fine at runtime. One narrow cast instead of `as any`
// at every read — the same shape tests/big-red.ts uses.
type Fetchable = Record<string, { fetch(addr: PublicKey, commitment?: any): Promise<any> }>;
const lpAccount = launchpad.account as unknown as Fetchable;

// ── constants mirrored from the program ─────────────────────────────────────
// scripts/verify-test-constants.ts pins each of these to its Rust declaration
// and fails verify:all if either side moves. BPS_DENOMINATOR is declared by
// four crates, so that one is qualified: an unqualified mirror of a shared name
// would resolve to whichever file was walked last.
const TRADE_FEE_BPS = 130; // mirrors sigma-launchpad::TRADE_FEE_BPS
const CREATOR_FEE_BPS = 50; // mirrors sigma-launchpad::CREATOR_FEE_BPS
const REFERRAL_FEE_BPS = 10; // mirrors sigma-launchpad::REFERRAL_FEE_BPS
const LP_FEE_BPS = 20; // mirrors sigma-launchpad::LP_FEE_BPS
const TREASURY_FEE_BPS = 60; // mirrors sigma-launchpad::TREASURY_FEE_BPS
const BPS = 10_000; // mirrors sigma-launchpad::BPS_DENOMINATOR
const SNIPE_FEE_WINDOW_SECONDS = 3; // mirrors sigma-launchpad::SNIPE_FEE_WINDOW_SECONDS
const QUOTE_DECIMALS = 9; // mirrors sigma-launchpad::QUOTE_DECIMALS_SUPPORTED

// ── actors ──────────────────────────────────────────────────────────────────
const authority = LAUNCHPAD_CONFIG_AUTHORITY; // launchpad Config.authority when this file claims the singleton — the ONE key every suite shares (tests/lib/launchpad-authority.ts)
/** Sigma's wallet. `let`, not `const`: the `treasury` slot on buy/sell is pinned
 *  by `address = config.platform_treasury`, and in a FULL-SUITE run another file
 *  may have claimed the Config singleton first — so this is reconciled against
 *  the config in `before` rather than assumed. It receives nothing during
 *  bonding either way (Sigma's leg is HELD in protocol_fee_reserve until
 *  graduation), so which address it is only has to be the PINNED one. */
let platformTreasury = Keypair.generate().publicKey;

// ── PDA helpers ─────────────────────────────────────────────────────────────
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[]) =>
  PublicKey.findProgramAddressSync(seeds, launchpad.programId)[0];

const lpConfig = pda([seed("config")]);
const marketPda = (mint: PublicKey) => pda([seed("market"), mint.toBuffer()]);
const vaultTokenPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer()]);
const vaultAuthPda = (mint: PublicKey) => pda([seed("vault"), mint.toBuffer(), seed("auth")]);
const bigRedVaultPda = (mint: PublicKey) => pda([seed("bigred"), mint.toBuffer()]);
const bigRedStatePda = (mint: PublicKey) => pda([seed("bigred_state"), mint.toBuffer()]);
/** ["creator_handoff", mint] — `migrate`'s 20th account; holds a record only once the creator leg is handed to fee sharing. */
const creatorHandoffPda = (mint: PublicKey) => pda([seed("creator_handoff"), mint.toBuffer()]);
const bigRedQuoteVaultPda = (mint: PublicKey) => pda([seed("bigred_vault"), mint.toBuffer()]);
const quoteConfigPda = (mint: PublicKey) => pda([seed("quote"), mint.toBuffer()]);
const quoteVaultPda = (mint: PublicKey) => pda([seed("quote_vault"), mint.toBuffer()]);
const contributionPda = (market: PublicKey, user: PublicKey) =>
  pda([seed("contribution"), market.toBuffer(), user.toBuffer()]);
/** ["referral", mint] — the whole flag. Its EXISTENCE is "this launch is referred". */
const referralPda = (mint: PublicKey) => pda([seed("referral"), mint.toBuffer()]);

// ── utilities ───────────────────────────────────────────────────────────────
/** ⚠️ `preflightCommitment` IS LOAD-BEARING, NOT TIDINESS.
 *  AnchorProvider.env() builds its Connection at the default `processed`
 *  commitment, and `sendAndConfirm` takes the transaction's blockhash from
 *  `getLatestBlockhash(opts.preflightCommitment)`. Left unset, that is a
 *  PROCESSED blockhash — a slot the simulation bank may not have yet — and the
 *  send fails with "Blockhash not found" from a layer below this file, on a
 *  race that moves around between runs. Measured here: two of seventeen specs
 *  died that way on the first run, both in `create_launch`, neither having
 *  anything to do with the referral. Pinning both to `confirmed` asks for a
 *  blockhash the validator has definitely banked. */
const TX = { commitment: "confirmed" as const, preflightCommitment: "confirmed" as const };

const sol = (n: number) => new BN(n * LAMPORTS_PER_SOL);
const big = (v: BN | number | bigint) => BigInt(v.toString());
const lamportsOf = async (addr: PublicKey) => BigInt(await connection.getBalance(addr, "confirmed"));
/** The rent-exempt floor of a 0-byte account — what a fresh fee vault's FIRST
 *  credit is topped up to (review 2026-11-01, M-1). */
const rentFloor = async () => BigInt(await connection.getMinimumBalanceForRentExemption(0));
/** `vault_rent_top_up`: what a credit of `amount` into a vault holding `before`
 *  must add so it ends rent-exempt — non-zero only on a fresh vault's first
 *  small credits; `claim_fee_vault` always leaves the floor. */
const topUpOf = (floor: bigint, before: bigint, amount: bigint) => (amount > 0n && floor > before + amount ? floor - before - amount : 0n);
/** A recipient's ["fee_vault", recipient] — the launchpad's by default, the DEX's for a swap. */
const vaultOf = (recipient: PublicKey, programId: PublicKey = launchpad.programId) => feeVaultPda(recipient, programId);
const exists = async (addr: PublicKey) => (await connection.getAccountInfo(addr, "confirmed")) !== null;
const ataOf = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

/** ⚠️ THE PROGRAM ID IS NOT OPTIONAL FOR A TOKEN-2022 ACCOUNT, IT IS THE WHOLE
 *  READ. `getAccount` validates the account's OWNER against the programId it is
 *  given and throws TokenInvalidAccountOwnerError when they differ — so reading
 *  a Token-2022 balance with the legacy default lands in the `catch` and
 *  returns 0n. Every Token-2022 assertion in §6 would then be comparing two
 *  zeroes and passing with the partner paid nothing. Defaulted to the legacy
 *  program so the SOL and legacy-SPL specs above are unchanged. */
async function tokenBal(addr: PublicKey, programId = TOKEN_PROGRAM_ID): Promise<bigint> {
  try {
    return (await getAccount(connection, addr, "confirmed", programId)).amount;
  } catch {
    return 0n;
  }
}

/** ⚠️ EVERY ACTOR THAT RECEIVES A LEG IS FUNDED FIRST, AND NOT FOR CONVENIENCE.
 *  A lamport credit that leaves a system account holding less than the 0-data
 *  rent-exempt minimum is refused by the RUNTIME (InsufficientFundsForRent),
 *  not by this program — so an unfunded partner would make a referred trade
 *  fail for a reason that has nothing to do with the referral, and an
 *  `expectFail` spec would read as proof of a gate that is not there.
 *  Since the 2026-11-01 review the legs land in fee VAULTS (topped up to rent
 *  on first credit), so the wallet's balance no longer decides payability —
 *  but a funded wallet with a KNOWN balance is what lets the specs assert it
 *  did not move by a lamport. */
async function fund(pk: PublicKey, amountSol: number) {
  const sig = await connection.requestAirdrop(pk, amountSol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

/** The clock the program reads (`Clock::get`), not the host's. */
async function chainNow(): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  assert.ok(info, "clock sysvar missing");
  return Number(info!.data.readBigInt64LE(32));
}

/** ⚠️ WAIT, OR EVERY FIGURE BELOW IS WRONG BY THE SNIPE TIER.
 *  S1 charges a decaying tax on the first SNIPE_FEE_WINDOW_SECONDS of a market,
 *  cut from the gross BEFORE the trade fee — so inside the window the creator's
 *  0.50% is 0.50% of what survives the tax, not of `sol_in`. tests/big-red.ts
 *  records measuring 25,250,000 against an expected 50,000,000, which is the
 *  4,950 bps tier exactly. These specs measure the SPLIT, not the schedule
 *  (curve.rs's own unit tests pin the tiers, where `elapsed` is an argument). */
async function waitPastSnipeWindow(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  const opensAt = Number(m.tradingStartsAt.toString());
  while ((await chainNow()) <= opensAt + SNIPE_FEE_WINDOW_SECONDS) {
    await new Promise((r) => setTimeout(r, 250));
  }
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
  return `${e?.message ?? e}\n${Array.isArray(logs) ? logs.join("\n") : ""}\n${
    e?.error ? JSON.stringify(e.error) : ""
  }`;
}

/** Assert a failure NAMES the refusal. "it threw" is not proof of a gate: a
 *  missing account, an empty balance or a rent shortfall reads identically, and
 *  a spec that accepts any throw would stay green with the gate deleted. */
async function expectFail(p: Promise<unknown>, needle: string, why = "") {
  try {
    await p;
  } catch (e: any) {
    const text = await errText(e);
    assert.include(text, needle, `expected a failure naming "${needle}"${why ? ` — ${why}` : ""}, got: ${text.slice(0, 900)}`);
    return;
  }
  assert.fail(`expected a failure naming "${needle}"${why ? ` — ${why}` : ""}, but the transaction SUCCEEDED`);
}

// ── the fee split, in TypeScript ────────────────────────────────────────────
/** `split_trade_fee`, mirrored. The three legs are floored from the same `fee`
 *  by the same formula and the TREASURY takes the remainder, which is how up to
 *  2 lamports of rounding land on the house rather than being unassigned.
 *
 *  ⚠️ A MIRROR OF THE IMPLEMENTATION AGREES WITH THE IMPLEMENTATION BY
 *  CONSTRUCTION, so it cannot be the only check. `the published figures` spec
 *  below pins 0.50 / 0.10 / 0.20 / 0.60 of a 10 SOL trade as literal lamports,
 *  and `the house absorbs the rounding` pins the remainder's direction and
 *  size against TREASURY_FEE_BPS. Those two anchor this function to §1.6's
 *  prose; everything else is allowed to derive from it. */
function legsOf(fee: bigint) {
  const leg = (bps: number) => (fee * BigInt(bps)) / BigInt(TRADE_FEE_BPS);
  const creator = leg(CREATOR_FEE_BPS);
  const referral = leg(REFERRAL_FEE_BPS);
  const lp = leg(LP_FEE_BPS);
  return { creator, referral, lp, treasury: fee - creator - lp };
}
/** The trade fee itself: ceil(amount * 130 / 10_000) — `curve::fee_cut`, CEILED
 *  since the 2026-11-01 review (L-2): no non-zero trade is fee-free. On the
 *  10 SOL and 0.1-unit fixtures it divides exactly; on a sell, whose gross is
 *  read off the market's reserve counter, this rounding decides the lamport. */
const feeOf = (amount: bigint) => (amount * BigInt(TRADE_FEE_BPS) + BigInt(BPS) - 1n) / BigInt(BPS);

// ── flow helpers ────────────────────────────────────────────────────────────

/** A fresh FairLaunch market. Open immediately (delay 0), so the snipe window
 *  starts now and `waitPastSnipeWindow` is the only clock dependency. */
async function createLaunch(creator: Keypair) {
  const mint = Keypair.generate();
  await launchpad.methods
    .createLaunch({ fairLaunch: {} }, Array(32).fill(0), 0)
    .accountsPartial({
      config: lpConfig,
      market: marketPda(mint.publicKey),
      mint: mint.publicKey,
      vaultToken: vaultTokenPda(mint.publicKey),
      vault: vaultAuthPda(mint.publicKey),
      creator: creator.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([creator, mint])
    .rpc(TX);
  return mint.publicKey;
}

/** `set_launch_referral` — four accounts, creator-signed, one shot. The partner
 *  is an ARGUMENT, not an account: they never sign, and may not exist on chain
 *  at all when the launch names them. */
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

/** `configure_big_red` — creator-signed, `has_one = creator`. `big_red_state` is
 *  deliberately left to Anchor: it IS a PDA over ["bigred_state", market.mint]
 *  and resolves from the market's own data, exactly as tests/big-red.ts has it.
 *
 *  Enabling it TOPS THE VAULT UP to the rent-exempt minimum out of the
 *  creator's pocket, so every §5 snapshot of the vault is taken AFTER this call
 *  — a balance read before it would see the rent arrive and report it as a fee. */
async function configureBigRed(
  creator: Keypair,
  mint: PublicKey,
  enabled: boolean,
  buybackBps: number,
  targetSol: BN
) {
  return launchpad.methods
    .configureBigRed(enabled, buybackBps, targetSol)
    .accountsPartial({
      market: marketPda(mint),
      bigRedVault: bigRedVaultPda(mint),
      creator: creator.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .signers([creator])
    .rpc(TX);
}

/** The two keys a referred SOL trade appends: the config, then the partner's
 *  own address. Both in REMAINING accounts — no named slot moved, which is what
 *  let this ship to a deployed program. The config is read-only (a trade never
 *  writes it); the destination MUST be writable or `find_launch_referral`
 *  refuses rather than letting the CPI fail with someone else's error. */
// Review 2026-11-01: the partner's leg is credited to ["fee_vault", partner]
// under the VENUE's id (the launchpad's on the curve, the DEX's on the AMM),
// never to the wallet itself.
const referralRemaining = (mint: PublicKey, partner: PublicKey, programId: PublicKey = launchpad.programId) => [
  { pubkey: referralPda(mint), isSigner: false, isWritable: false },
  { pubkey: feeVaultPda(partner, programId), isSigner: false, isWritable: true },
];

/** One curve buy. `referral` omitted = the unreferred call, byte-for-byte what
 *  a client that has never heard of §1.6 sends. */
async function buy(
  buyer: Keypair,
  mint: PublicKey,
  solIn: BN,
  opts: { remaining?: any[] } = {}
) {
  const userToken = await createAssociatedTokenAccountIdempotent(
    connection, buyer, mint, buyer.publicKey, TX
  );
  await (await buildBuy(buyer, mint, solIn, userToken, opts.remaining ?? [])).signers([buyer]).rpc(TX);
  return userToken;
}

/** The `buy` call, built but not sent; `buy` and `buyMeasured` both send it. */
async function buildBuy(buyer: Keypair, mint: PublicKey, solIn: BN, userToken: PublicKey, remaining: any[]) {
  const market = marketPda(mint);
  const { creator } = await lpAccount.market.fetch(market, "confirmed");
  const b = launchpad.methods
    .buy(solIn, new BN(1), [])
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      vault: vaultAuthPda(mint),
      user: buyer.publicKey,
      userToken,
      treasury: platformTreasury,
      creator,
      contribution: contributionPda(market, buyer.publicKey),
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      mint,
      quoteConfig: quoteConfigPda(mint),
    });
  // The creator's ["fee_vault", creator] rides on every trade (review 2026-11-01).
  return b.remainingAccounts([...remaining, feeVaultMeta(creator, launchpad.programId)]);
}

/** `buy`, with what the BUYER paid measured exactly: the buy transaction's
 *  own fee (read back off the ledger, so a lamport assertion on the buyer is
 *  exact rather than "about 5,000") and whatever the separate ATA-creation
 *  step cost them (its rent plus its own signature fee; a few thousand lamports
 *  of fee alone when the ATA already existed). A buyer's FIRST buy also funds
 *  the `contribution` PDA — the caller measures that one, as fee-split.ts does. */
async function buyMeasured(
  buyer: Keypair,
  mint: PublicKey,
  solIn: BN,
  opts: { remaining?: any[] } = {}
) {
  const b0 = await lamportsOf(buyer.publicKey);
  const userToken = await createAssociatedTokenAccountIdempotent(
    connection, buyer, mint, buyer.publicKey, TX
  );
  const ataRent = b0 - (await lamportsOf(buyer.publicKey));
  const sig = await (await buildBuy(buyer, mint, solIn, userToken, opts.remaining ?? [])).signers([buyer]).rpc(TX);
  const { fee, logs } = await feePaidBy(sig, buyer.publicKey);
  return { userToken, txFee: fee, ataRent, logs };
}

/** The transaction fee THIS account paid: `meta.fee` when it is the fee payer
 *  (account 0), 0 otherwise. ⚠️ `.rpc()` makes the PROVIDER wallet the fee
 *  payer even when the trader is the only `.signers([..])` entry, so a trader's
 *  lamport delta carries no fee at all — adding `meta.fee` to it over-states
 *  the charge by two signatures (measured: 10,000 lamports, on the buy and on
 *  the sell). Read off the ledger rather than assumed either way. */
async function feePaidBy(sig: string, who: PublicKey): Promise<{ fee: bigint; logs: string[] }> {
  for (let i = 0; i < 12; i++) {
    const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t?.meta) {
      const payer = t.transaction.message.getAccountKeys().get(0);
      return { fee: payer && payer.equals(who) ? BigInt(t.meta.fee) : 0n, logs: t.meta.logMessages ?? [] };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("the transaction's fee never became readable");
}

async function sell(
  seller: Keypair,
  mint: PublicKey,
  tokensIn: bigint,
  opts: { remaining?: any[] } = {}
) {
  const market = marketPda(mint);
  const { creator } = await lpAccount.market.fetch(market, "confirmed");
  let b = launchpad.methods
    .sell(new BN(tokensIn.toString()), new BN(0))
    .accountsPartial({
      config: lpConfig,
      market,
      vaultToken: vaultTokenPda(mint),
      user: seller.publicKey,
      userToken: ataOf(mint, seller.publicKey),
      treasury: platformTreasury,
      creator,
      bigRedVault: bigRedVaultPda(mint),
      bigRedState: bigRedStatePda(mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      mint,
      quoteConfig: quoteConfigPda(mint),
    });
  b = b.remainingAccounts([...(opts.remaining ?? []), feeVaultMeta(creator, launchpad.programId)]);
  return b.signers([seller]).rpc(TX);
}

/** `sell`, with the fee the SELLER paid read back (see `feePaidBy`) so their
 *  proceeds can be asserted to the lamport. */
async function sellMeasured(seller: Keypair, mint: PublicKey, tokensIn: bigint, opts: { remaining?: any[] } = {}) {
  const sig = await sell(seller, mint, tokensIn, opts);
  const { fee, logs } = await feePaidBy(sig, seller.publicKey);
  return { txFee: fee, logs };
}

/** Everything a market's fee accounting exposes after a trade. The treasury and
 *  LP legs are HELD during bonding — they ride into the Market PDA's lamports
 *  and accrue in these two counters until graduation — so `protocolFeeReserve`
 *  is where Sigma's leg is observable, not the treasury wallet's balance. */
async function reserves(mint: PublicKey) {
  const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
  return {
    protocol: big(m.protocolFeeReserve),
    lp: big(m.lpFeeReserve),
    realSol: big(m.realSolReserves),
  };
}

// ── one-time program config ─────────────────────────────────────────────────
before(async () => {
  await fund(wallet.publicKey, 100);
  // The singleton is gated on the BPF upgrade authority and claimed only when
  // nobody has — tests/gold.ts and tests/marketing-allocation.test.ts do the
  // same, so the three files can share one validator in a full run.
  if (!(await exists(lpConfig))) {
    await launchpad.methods
      .initializeConfig(authority.publicKey, platformTreasury, TRADE_FEE_BPS, 0)
      .accountsPartial({ config: lpConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
      .rpc(TX);
  }
  // Whoever claimed it, the trade fee has to be the constant: every leg below
  // is an ABSOLUTE bps figure against a fee taken at the CONFIG rate, and the
  // program itself refuses a mismatch (FeeTooHigh). Read, don't assume.
  const cfg = await lpAccount.config.fetch(lpConfig, "confirmed");
  assert.equal(cfg.tradeFeeBps, TRADE_FEE_BPS, "config trade fee must be the 130 bps the legs are stated against");
  // Follow whoever owns the config rather than failing on it — see the note on
  // the declaration. The helpers read this variable at call time.
  platformTreasury = cfg.platformTreasury;
});

/* ════════════════════════════════════════════════════════════════════════════
 * 1 · The split, on a SOL market
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — the creator's 0.10%, on a SOL market", () => {
  it("set_launch_referral writes ['referral', mint] and emits LaunchReferralSet", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    await fund(creator.publicKey, 5);
    const mint = await createLaunch(creator);

    const sig = await setLaunchReferral(creator, mint, partner.publicKey);

    const r = await lpAccount.launchReferral.fetch(referralPda(mint), "confirmed");
    assert.equal(r.mint.toBase58(), mint.toBase58(), "the stored mint is this launch's");
    assert.equal(r.wallet.toBase58(), partner.publicKey.toBase58(), "the stored wallet is the partner");

    // The indexer has nothing else to go on: TokenLaunch.referralWallet is
    // written by the API from the form, so this event is the chain's own record
    // that the launch really delegated the slice.
    const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const parsed = new anchor.EventParser(launchpad.programId, launchpad.coder).parseLogs(tx!.meta!.logMessages ?? []);
    const ev = [...parsed].find((e) => e.name === "LaunchReferralSet" || e.name === "launchReferralSet");
    assert.ok(ev, "LaunchReferralSet must be emitted");
    assert.equal(ev!.data.wallet.toBase58(), partner.publicKey.toBase58());
    assert.equal(ev!.data.creator.toBase58(), creator.publicKey.toBase58());
    assert.equal(ev!.data.mint.toBase58(), mint.toBase58());
  });

  it("a referred BUY pays the partner 0.10% and the creator 0.40% — the published figures, to the lamport, into their ['fee_vault', recipient] PDAs (plus each fresh vault's one-time rent top-up, paid by the buyer — review 2026-11-01); neither wallet moves", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 30)]);

    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    const SOL_IN = sol(10);
    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const partnerVault = vaultOf(partner.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const partner0 = await lamportsOf(partnerVault);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const contribution0 = await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey));
    const r0 = await reserves(mint);

    const { txFee, ataRent } = await buyMeasured(buyer, mint, SOL_IN, { remaining: referralRemaining(mint, partner.publicKey) });

    // A fresh vault's first credit is topped up to the rent floor out of the
    // buyer's pocket (vault_rent_top_up); a cut already past the floor needs
    // none — computed, never assumed, so the published figure stays exact.
    const creatorTop = topUpOf(floor, creator0, 40_000_000n);
    const partnerTop = topUpOf(floor, partner0, 10_000_000n);
    const paidCreator = (await lamportsOf(creatorVault)) - creator0 - creatorTop;
    const paidPartner = (await lamportsOf(partnerVault)) - partner0 - partnerTop;
    const r1 = await reserves(mint);

    // ⚠️ LITERAL LAMPORTS, NOT A FORMULA. 10 SOL at 1.30% is a 130,000,000
    // lamport fee that divides exactly by every leg, so §1.6's prose figures
    // are expressible with no rounding — which makes this the one spec that
    // can anchor `legsOf` to the SPEC rather than to the implementation.
    assert.equal(paidPartner.toString(), "10000000", "the partner's 0.10% of a 10 SOL trade, into ['fee_vault', partner]");
    assert.equal(paidCreator.toString(), "40000000", "the creator's remaining 0.40%, into ['fee_vault', creator]");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "the partner's WALLET is not credited: the slice waits in the vault for claim_fee_vault (review H-1)");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "nor is the creator's");
    const contributionRent = (await lamportsOf(contributionPda(marketPda(mint), buyer.publicKey))) - contribution0;
    assert.isTrue(contributionRent > 0n, "the first buy created the Contribution row");
    assert.equal(
      buyer0 - (await lamportsOf(buyer.publicKey)),
      big(SOL_IN) + txFee + ataRent + contributionRent + creatorTop + partnerTop,
      "the buyer paid sol_in in full plus the two vaults' one-time rent top-ups (and their own ATA and Contribution rent) — nothing else"
    );
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60%, untouched by the referral");
    assert.equal((r1.lp - r0.lp).toString(), "20000000", "the liquidity leg's 0.20%");
    assert.equal(
      (paidPartner + paidCreator).toString(),
      "50000000",
      "creator + partner is the CREATOR LEG, not the leg plus 10 bps — the referral comes out of the 0.50%, never on top of it"
    );

    // And the same figures from the shared mirror, so the helper the rest of
    // the file leans on is known to agree here.
    const legs = legsOf(feeOf(big(SOL_IN)));
    assert.equal(paidPartner.toString(), legs.referral.toString());
    assert.equal(paidCreator.toString(), (legs.creator - legs.referral).toString());
  });

  it("an UNSET market pays the creator's fee vault the whole 0.50% and no partner is paid — not a wallet, not a vault", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate(); // named nowhere; exists only to be measured
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 30)]);

    const mint = await createLaunch(creator);
    assert.isFalse(await exists(referralPda(mint)), "no ['referral', mint] account: this launch named nobody");
    await waitPastSnipeWindow(mint);

    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const partner0 = await lamportsOf(vaultOf(partner.publicKey));
    const r0 = await reserves(mint);

    // No referral accounts at all — the call a client that predates §1.6 makes
    // (the creator's own vault rides on every trade since the review).
    await buy(buyer, mint, sol(10), {});

    assert.equal(
      ((await lamportsOf(creatorVault)) - creator0 - topUpOf(floor, creator0, 50_000_000n)).toString(),
      "50000000",
      "with nobody named the creator's vault takes the whole 0.50%"
    );
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "the creator's wallet is not credited");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "and the wallet nobody named receives nothing");
    assert.equal(await lamportsOf(vaultOf(partner.publicKey)), partner0, "nor does its vault");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60% is the same figure as on a referred market");
    assert.equal((r1.lp - r0.lp).toString(), "20000000");
  });

  it("SIGMA'S LEG IS BYTE-IDENTICAL WITH AND WITHOUT A PARTNER — the whole point of the pass", async () => {
    // Two markets, identical in every way except that one named a partner, and
    // the SAME trade size on each. If the treasury deltas differ by one lamport
    // the referral is coming out of Sigma's cut somewhere, which is the exact
    // defect §1.6 corrects (TREASURY_FEE_BPS was 50 with the handlers crediting
    // `legs.referral + legs.treasury`).
    const [cA, cB] = [Keypair.generate(), Keypair.generate()];
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([
      fund(cA.publicKey, 5), fund(cB.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 60),
    ]);

    const referredMint = await createLaunch(cA);
    const soloMint = await createLaunch(cB);
    await setLaunchReferral(cA, referredMint, partner.publicKey);
    await waitPastSnipeWindow(referredMint);
    await waitPastSnipeWindow(soloMint);

    // Deliberately NOT a round number. 3.333333333 SOL makes every leg floor
    // and leaves the house 1 extra lamport, which is the case a "both sides
    // computed 50/10/20/60 of a tidy figure" spec cannot see.
    const AMOUNT = new BN(3_333_333_333);

    // Review 2026-11-01: the legs are read off the recipients' fee VAULTS,
    // net of each fresh vault's one-time rent top-up (computed from the
    // balance before and the leg the mirror says is owed — every leg here is
    // far above the ~0.0009 SOL floor, so each top-up is 0, but it is derived,
    // not assumed). The wallets are read too, to be shown unmoved.
    const floor = await rentFloor();
    const fee = feeOf(big(AMOUNT));
    const legs = legsOf(fee);
    const snap = async (mint: PublicKey, creator: PublicKey) => ({
      creator: await lamportsOf(vaultOf(creator)),
      partner: await lamportsOf(vaultOf(partner.publicKey)),
      creatorWallet: await lamportsOf(creator),
      partnerWallet: await lamportsOf(partner.publicKey),
      ...(await reserves(mint)),
    });

    const a0 = await snap(referredMint, cA.publicKey);
    await buy(buyer, referredMint, AMOUNT, { remaining: referralRemaining(referredMint, partner.publicKey) });
    const a1 = await snap(referredMint, cA.publicKey);

    const b0 = await snap(soloMint, cB.publicKey);
    await buy(buyer, soloMint, AMOUNT, {});
    const b1 = await snap(soloMint, cB.publicKey);

    const referredTreasury = a1.protocol - a0.protocol;
    const soloTreasury = b1.protocol - b0.protocol;
    assert.equal(referredTreasury.toString(), soloTreasury.toString(), "Sigma's leg moved with the referral");
    assert.equal((a1.lp - a0.lp).toString(), (b1.lp - b0.lp).toString(), "the liquidity leg moved with the referral");

    // The 10 bps went SIDEWAYS: what the referred creator gave up is exactly
    // what the partner received, and the unreferred creator's leg is the sum.
    const referredCreator = a1.creator - a0.creator - topUpOf(floor, a0.creator, legs.creator - legs.referral);
    const referredPartner = a1.partner - a0.partner - topUpOf(floor, a0.partner, legs.referral);
    const soloCreator = b1.creator - b0.creator - topUpOf(floor, b0.creator, legs.creator);
    assert.equal((b1.partner - b0.partner).toString(), "0", "the unreferred trade paid the partner's vault nothing");
    assert.equal(a1.creatorWallet, a0.creatorWallet, "no wallet moved on either market (review H-1)");
    assert.equal(b1.creatorWallet, b0.creatorWallet);
    assert.equal(a1.partnerWallet, a0.partnerWallet);
    assert.equal(b1.partnerWallet, b0.partnerWallet);
    assert.equal(
      (referredCreator + referredPartner).toString(),
      soloCreator.toString(),
      "creator + partner on a referred market is the unreferred creator's own leg — the slice is carved OUT of it"
    );
    assert.equal((soloCreator - referredCreator).toString(), referredPartner.toString());

    // And the trader paid the same 1.30% either way: every leg sums to the fee
    // on both markets, so nothing was added to the trade and nothing dropped.
    assert.equal((referredCreator + referredPartner + (a1.lp - a0.lp) + referredTreasury).toString(), fee.toString());
    assert.equal((soloCreator + (b1.lp - b0.lp) + soloTreasury).toString(), fee.toString());
  });

  it("the house absorbs the flooring, and the referral did not change which pocket it lands in", async () => {
    // Three floored legs leave up to 2 lamports of a fee unassigned, and
    // `split_trade_fee` gives the remainder to the treasury on purpose. Pinned
    // because the obvious "tidy" refactor — deriving the treasury from
    // TREASURY_FEE_BPS like the other three — silently drops those lamports.
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 20)]);
    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    const AMOUNT = new BN(3_333_333_333);
    const r0 = await reserves(mint);
    await buy(buyer, mint, AMOUNT, { remaining: referralRemaining(mint, partner.publicKey) });
    const r1 = await reserves(mint);

    const fee = feeOf(big(AMOUNT));
    const flat = (fee * BigInt(TREASURY_FEE_BPS)) / BigInt(TRADE_FEE_BPS); // what a fourth leg() would have paid
    const got = r1.protocol - r0.protocol;
    assert.isTrue(got >= flat, `the treasury must never receive LESS than its own ${TREASURY_FEE_BPS} bps (${got} < ${flat})`);
    assert.isTrue(got - flat <= 2n, `and never more than the two lamports three floors can strand (${got} vs ${flat})`);
    // Review 2026-11-01 (L-2, curve.rs `fee_cut`): the fee is CEILED, so this
    // trade's fee is 43,333,334 (it was 43,333,333), and the three floors of
    // THAT figure strand two lamports, not one: 43,333,334 − 16,666,666 −
    // 6,666,666 = 20,000,002 against a flat 60/130 of 20,000,000.
    assert.equal(fee.toString(), "43333334", "fixture: the ceiled fee on 3,333,333,333");
    assert.equal(got.toString(), "20000002", "measured: 20,000,000 plus the two lamports this (ceiled) fee strands");
  });

  it("a referred SELL pays the partner 0.10% of the exit fee and the creator 0.40% — from the curve into their fee vaults (the fee CEILED — review L-2); the seller receives gross − fee less any one-time vault top-up; the wallets do not move", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(trader.publicKey, 30)]);

    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    const userToken = await buy(trader, mint, sol(10), { remaining: referralRemaining(mint, partner.publicKey) });
    const held = await tokenBal(userToken);
    assert.isTrue(held > 0n, "the trader must hold tokens to sell");

    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const partnerVault = vaultOf(partner.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const partner0 = await lamportsOf(partnerVault);
    const seller0 = await lamportsOf(trader.publicKey);
    const r0 = await reserves(mint);

    const { txFee } = await sellMeasured(trader, mint, held / 2n, { remaining: referralRemaining(mint, partner.publicKey) });

    const r1 = await reserves(mint);

    // ⚠️ THE GROSS COMES FROM THE PROGRAM'S OWN COUNTER, NOT FROM A SECOND
    // COPY OF THE CURVE. `sell` reduces real_sol_reserves by exactly the gross
    // it charged the fee on (clamped, if the curve could not pay the full
    // quote), so reading the delta pins the fee to what the program actually
    // did — re-implementing `curve::sell_sol_out` here would be a second source
    // of truth about the hardest arithmetic in the file.
    const gross = r0.realSol - r1.realSol;
    assert.isTrue(gross > 0n, "the sell must have consumed reserves");
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    assert.isTrue(legs.referral > 0n, "the trade must be large enough for a non-zero 10 bps slice");

    // On a sell a fresh vault's one-time rent top-up comes out of the SELLER's
    // proceeds (credit_vault_from_market); both vaults were funded by the buy
    // above, so these are 0 here — computed, not assumed.
    const creatorTop = topUpOf(floor, creator0, legs.creator - legs.referral);
    const partnerTop = topUpOf(floor, partner0, legs.referral);
    const paidCreator = (await lamportsOf(creatorVault)) - creator0 - creatorTop;
    const paidPartner = (await lamportsOf(partnerVault)) - partner0 - partnerTop;
    assert.equal(paidPartner.toString(), legs.referral.toString(), "the partner's 0.10% of the exit fee, to the lamport, into the partner's vault");
    assert.equal(paidCreator.toString(), (legs.creator - legs.referral).toString(), "the creator's remaining 0.40%, into the creator's vault");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "the partner's wallet did not move");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "nor the creator's");
    assert.equal((await lamportsOf(trader.publicKey)) - seller0 + txFee, gross - fee - creatorTop - partnerTop, "the seller received gross − the whole (ceiled) fee, less any vault top-up, to the lamport");
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString(), "Sigma's leg on the exit, untouched");
    assert.equal((r1.lp - r0.lp).toString(), legs.lp.toString());
    assert.equal(
      (paidPartner + paidCreator).toString(),
      legs.creator.toString(),
      "and again the two together are the creator leg, not the leg plus the slice"
    );
  });

  it("an unset market's SELL pays the creator's fee vault the whole 0.50%; no wallet moves", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(trader.publicKey, 30)]);

    const mint = await createLaunch(creator);
    await waitPastSnipeWindow(mint);
    const userToken = await buy(trader, mint, sol(10), {});
    const held = await tokenBal(userToken);

    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const partner0 = await lamportsOf(vaultOf(partner.publicKey));
    const r0 = await reserves(mint);
    await sell(trader, mint, held / 2n, {});
    const r1 = await reserves(mint);

    const legs = legsOf(feeOf(r0.realSol - r1.realSol));
    assert.equal(((await lamportsOf(creatorVault)) - creator0 - topUpOf(floor, creator0, legs.creator)).toString(), legs.creator.toString(), "the whole leg, into the creator's vault");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0);
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0);
    assert.equal(await lamportsOf(vaultOf(partner.publicKey)), partner0);
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString());
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 2 · Who may set it, and how little a caller can bend it
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — refusals", () => {
  it("refuses the creator's own wallet: SelfReferral", async () => {
    const creator = Keypair.generate();
    await fund(creator.publicKey, 5);
    const mint = await createLaunch(creator);
    // Delegating your own cut to yourself is a no-op that reads on chain — and
    // on every surface built off the event — as a partnership.
    await expectFail(setLaunchReferral(creator, mint, creator.publicKey), "SelfReferral");
    assert.isFalse(await exists(referralPda(mint)), "and nothing was written");
  });

  it("refuses the default pubkey, which is unspendable and irreversible", async () => {
    const creator = Keypair.generate();
    await fund(creator.publicKey, 5);
    const mint = await createLaunch(creator);
    // Beyond §1.6's two errors, and deliberately: the instruction is one-shot
    // with no setter, so an uninitialised client field would route 10 bps of
    // every trade to the system program's own address for the life of the curve.
    await expectFail(setLaunchReferral(creator, mint, PublicKey.default), "ReferralWalletMismatch");
  });

  it("a stranger cannot name a partner on someone else's launch", async () => {
    const creator = Keypair.generate();
    const stranger = Keypair.generate();
    const partner = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(stranger.publicKey, 5)]);
    const mint = await createLaunch(creator);

    // `has_one = creator` on a seeds-bound Market: the signer must BE this
    // market's creator. The slice being delegated is the creator's own, so
    // nobody else gets to give it away.
    await expectFail(
      setLaunchReferral(stranger, mint, partner.publicKey),
      "ConstraintHasOne",
      "a stranger signed and the market's creator field did not match"
    );
    assert.isFalse(await exists(referralPda(mint)), "and no partner was recorded");
  });

  it("is ONE SHOT: a second set_launch_referral fails and the first partner stands", async () => {
    const creator = Keypair.generate();
    const [first, second] = [Keypair.generate(), Keypair.generate()];
    await fund(creator.publicKey, 5);
    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, first.publicKey);

    // `init`, not `init_if_needed` — the runtime refuses on the account already
    // existing, before the handler runs. That is the product rule: a referral
    // the creator could revoke after the partner has promoted the token is not
    // a partnership. The error is the runtime's "already in use", not ours.
    await expectFail(setLaunchReferral(creator, mint, second.publicKey), "already in use");
    const r = await lpAccount.launchReferral.fetch(referralPda(mint), "confirmed");
    assert.equal(r.wallet.toBase58(), first.publicKey.toBase58(), "the original partner is still the partner");
  });

  it("half-present is REFUSED: the config without the destination cannot quietly keep the slice", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 20)]);
    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    // Omitting BOTH keys is the unreferred call and is allowed (§1.6: absent
    // means the creator receives the full leg). Passing the config and NOT the
    // destination is a caller asking to be told the launch is referred and then
    // paying nobody, which is refused. Review 2026-11-01: the destination is
    // the partner's ["fee_vault", partner], so the refusal is `FeeVaultMissing`
    // (6103) — `find_fee_vault`, reached from `find_launch_referral`'s SOL arm.
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const partnerVault0 = await lamportsOf(vaultOf(partner.publicKey));
    await expectFail(
      buy(buyer, mint, sol(1), {
        remaining: [{ pubkey: referralPda(mint), isSigner: false, isWritable: false }],
      }),
      "FeeVaultMissing",
      "the ['referral', mint] config was passed without the partner's fee vault"
    );
    await expectFail(
      buy(buyer, mint, sol(1), { remaining: [{ pubkey: referralPda(mint), isSigner: false, isWritable: false }] }),
      "6103"
    );
    // The partner's WALLET on the wire, writable, is not the vault: the vault
    // is found BY KEY, so the pre-review account satisfies nothing.
    await expectFail(
      buy(buyer, mint, sol(1), {
        remaining: [
          { pubkey: referralPda(mint), isSigner: false, isWritable: false },
          { pubkey: partner.publicKey, isSigner: false, isWritable: true },
        ],
      }),
      "FeeVaultMissing",
      "the wallet itself is not its vault"
    );
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0, "a refusal moves nothing");
    assert.equal(await lamportsOf(vaultOf(partner.publicKey)), partnerVault0);
    assert.equal(await lamportsOf(partner.publicKey), BigInt(1 * LAMPORTS_PER_SOL));
  });

  it("refuses a destination that is not the stored wallet", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const impostor = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([
      fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(impostor.publicKey, 1), fund(buyer.publicKey, 20),
    ]);
    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    // The destination is derived from LaunchReferral.wallet — ["fee_vault",
    // wallet] — and matched by KEY, so the slice cannot be redirected by a
    // trader who would rather pay themselves: a stranger's vault is simply not
    // the partner's, and the partner's is not on the wire (FeeVaultMissing).
    const impostorVault0 = await lamportsOf(vaultOf(impostor.publicKey));
    await expectFail(
      buy(buyer, mint, sol(1), { remaining: referralRemaining(mint, impostor.publicKey) }),
      "FeeVaultMissing",
      "the passed vault is not the one derived from the wallet the launch named"
    );
    assert.equal(await lamportsOf(impostor.publicKey), BigInt(1 * LAMPORTS_PER_SOL), "and the impostor was paid nothing");
    assert.equal(await lamportsOf(vaultOf(impostor.publicKey)), impostorVault0, "nor was the impostor's vault");
  });

  it("a read-only destination is refused rather than failing inside the transfer", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 5), fund(partner.publicKey, 1), fund(buyer.publicKey, 20)]);
    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    // Caught by the program so the trade NAMES the referral, instead of the
    // system program reporting a read-only violation about an account the
    // trader never chose.
    await expectFail(
      buy(buyer, mint, sol(1), {
        remaining: [
          { pubkey: referralPda(mint), isSigner: false, isWritable: false },
          { pubkey: feeVaultPda(partner.publicKey, launchpad.programId), isSigner: false, isWritable: false },
        ],
      }),
      "FeeVaultMissing",
      "the partner's fee vault was passed read-only"
    );
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 3 · The quote market: the partner is paid in the PAIR ASSET
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — a quote market pays the partner in the pair asset", () => {
  /** A pair market: a plain SPL mint standing in for a tokenised stock, named
   *  as the market's quote asset before any trade (init_quote_config refuses a
   *  market that has already taken SOL — QuoteConfigTooLate).
   *
   *  Review 2026-11-01 (`reject_hazardous_quote_mint`): a pair asset whose
   *  issuer can still mint or freeze is refused (QuoteMintHasAuthority, 6110),
   *  so the mint is created with NO freeze authority, the trader's supply is
   *  minted FIRST, and the mint authority is burned before `init_quote_config`
   *  ever sees it. The trader's quote ATA is returned, already funded. */
  async function createQuoteLaunch(creator: Keypair, trader: PublicKey) {
    const quoteMint = await createMint(
      connection, (wallet as any).payer, wallet.publicKey, null, QUOTE_DECIMALS, undefined, TX
    );
    const traderQuote = await quoteAta(quoteMint, trader);
    await mintTo(connection, (wallet as any).payer, quoteMint, traderQuote, wallet.publicKey, 10_000_000_000, [], TX);
    await setAuthority(connection, (wallet as any).payer, quoteMint, wallet.publicKey, AuthorityType.MintTokens, null, [], TX);
    const mint = await createLaunch(creator);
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
    return { mint, quoteMint, traderQuote };
  }

  const quoteAta = async (quoteMint: PublicKey, owner: PublicKey) =>
    createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, quoteMint, owner, TX
    );

  it("init_quote_config REFUSES a quote mint whose mint authority is still live — QuoteMintHasAuthority (6110, review 2026-11-01): the pair asset's issuer must not be able to dilute the vault", async () => {
    const creator = Keypair.generate();
    await fund(creator.publicKey, 20);
    const liveMint = await createMint(
      connection, (wallet as any).payer, wallet.publicKey, null, QUOTE_DECIMALS, undefined, TX
    );
    const mint = await createLaunch(creator);
    await expectFail(
      launchpad.methods
        .initQuoteConfig()
        .accountsPartial({
          market: marketPda(mint),
          quoteMint: liveMint,
          quoteConfig: quoteConfigPda(mint),
          quoteVault: quoteVaultPda(mint),
          bigRedQuoteVault: bigRedQuoteVaultPda(mint),
          bigRedVault: bigRedVaultPda(mint),
          creator: creator.publicKey,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([creator])
        .rpc(TX),
      "QuoteMintHasAuthority",
      "a live mint authority on the quote side"
    );
    assert.isFalse(await exists(quoteConfigPda(mint)), "and no quote config was written");
  });

  /** On a pair market the destination is a token account of the MARKET'S quote
   *  mint whose AUTHORITY is the stored wallet — checked by mint + authority,
   *  the same rule the `creator_quote` slot uses, so a partner whose quote
   *  account is not the canonical ATA still works. */
  const quoteRemaining = (mint: PublicKey, partnerQuote: PublicKey) => [
    { pubkey: referralPda(mint), isSigner: false, isWritable: false },
    { pubkey: partnerQuote, isSigner: false, isWritable: true },
  ];

  function v2Accounts(mint: PublicKey, quoteMint: PublicKey, creator: PublicKey, user: PublicKey, userQuote: PublicKey, creatorQuote: PublicKey) {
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
      creator,
      creatorQuote,
      tokenProgram: TOKEN_PROGRAM_ID,
      quoteTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    };
  }

  it("buy_v2 and sell_v2 pay the partner's quote account 0.10% and the creator 0.40%, in the pair asset", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 20), fund(partner.publicKey, 1), fund(trader.publicKey, 20)]);

    const { mint, quoteMint, traderQuote } = await createQuoteLaunch(creator, trader.publicKey);
    await setLaunchReferral(creator, mint, partner.publicKey);

    const creatorQuote = await quoteAta(quoteMint, creator.publicKey);
    const partnerQuote = await quoteAta(quoteMint, partner.publicKey);
    await createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, mint, trader.publicKey, TX
    );
    await waitPastSnipeWindow(mint);

    // ── buy_v2 ──
    // 0.1 units at 9dp. The RAW value is what the fee maths uses, and it
    // divides exactly: fee 1,300,000 → creator 500,000 · partner 100,000 ·
    // LP 200,000 · Sigma 600,000.
    const QUOTE_IN = 100_000_000n;
    const c0 = await tokenBal(creatorQuote);
    const p0 = await tokenBal(partnerQuote);
    const r0 = await reserves(mint);

    await launchpad.methods
      .buyV2(new BN(QUOTE_IN.toString()), new BN(1))
      .accountsPartial(v2Accounts(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
      .remainingAccounts(quoteRemaining(mint, partnerQuote))
      .signers([trader])
      .rpc(TX);

    const buyLegs = legsOf(feeOf(QUOTE_IN));
    assert.equal((await tokenBal(partnerQuote)) - p0, buyLegs.referral, "the partner's 0.10%, denominated in the pair asset");
    assert.equal((await tokenBal(creatorQuote)) - c0, buyLegs.creator - buyLegs.referral, "the creator's remaining 0.40%");
    assert.equal(((await reserves(mint)).protocol - r0.protocol).toString(), buyLegs.treasury.toString(), "Sigma's 0.60% of the pair asset, untouched");
    assert.equal((await tokenBal(partnerQuote)) - p0, 100_000n, "sanity: the published 0.10% of 100,000,000 raw");

    // ⚠️ AND NOT A SINGLE LAMPORT MOVED. The half of this that would still pass
    // if the leg had been routed the old way and the token account happened to
    // be credited by something else.
    assert.equal(await lamportsOf(partner.publicKey), BigInt(1 * LAMPORTS_PER_SOL), "the partner's lamport balance is untouched on a pair market");

    // ── sell_v2 ──
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(held > 0n, "the trader must hold launch tokens to sell");
    const c1 = await tokenBal(creatorQuote);
    const p1 = await tokenBal(partnerQuote);
    const s0 = await reserves(mint);

    await launchpad.methods
      .sellV2(new BN((held / 2n).toString()), new BN(0))
      .accountsPartial(v2Accounts(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
      .remainingAccounts(quoteRemaining(mint, partnerQuote))
      .signers([trader])
      .rpc(TX);

    const s1 = await reserves(mint);
    // Same reasoning as the SOL sell: the gross is the program's own counter.
    const sellLegs = legsOf(feeOf(s0.realSol - s1.realSol));
    assert.isTrue(sellLegs.referral > 0n, "the exit must be large enough for a non-zero slice");
    assert.equal((await tokenBal(partnerQuote)) - p1, sellLegs.referral, "the partner's 0.10% of the exit fee");
    assert.equal((await tokenBal(creatorQuote)) - c1, sellLegs.creator - sellLegs.referral, "the creator's 0.40%");
    assert.equal((s1.protocol - s0.protocol).toString(), sellLegs.treasury.toString(), "Sigma's leg on the quote exit");
  });

  it("an unset quote market pays the creator the whole 0.50% and Sigma the same 0.60%", async () => {
    const creator = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 20), fund(trader.publicKey, 20)]);

    const { mint, quoteMint, traderQuote } = await createQuoteLaunch(creator, trader.publicKey);
    const creatorQuote = await quoteAta(quoteMint, creator.publicKey);
    await createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, mint, trader.publicKey, TX
    );
    await waitPastSnipeWindow(mint);

    const QUOTE_IN = 100_000_000n;
    const c0 = await tokenBal(creatorQuote);
    const r0 = await reserves(mint);
    await launchpad.methods
      .buyV2(new BN(QUOTE_IN.toString()), new BN(1))
      .accountsPartial(v2Accounts(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
      .signers([trader])
      .rpc(TX);

    const legs = legsOf(feeOf(QUOTE_IN));
    assert.equal((await tokenBal(creatorQuote)) - c0, legs.creator, "the whole 0.50% in the pair asset");
    assert.equal((await tokenBal(creatorQuote)) - c0, 500_000n, "sanity: the published 0.50% of 100,000,000 raw");
    // The same figure the REFERRED pair market credited — Sigma's leg is a
    // function of the fee and of nothing else, on this path too.
    assert.equal(((await reserves(mint)).protocol - r0.protocol).toString(), legs.treasury.toString());
    assert.equal(((await reserves(mint)).protocol - r0.protocol).toString(), "600000");
  });

  it("refuses a quote destination the partner does not own", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const impostor = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 20), fund(trader.publicKey, 20)]);

    const { mint, quoteMint, traderQuote } = await createQuoteLaunch(creator, trader.publicKey);
    await setLaunchReferral(creator, mint, partner.publicKey);
    const creatorQuote = await quoteAta(quoteMint, creator.publicKey);
    const impostorQuote = await quoteAta(quoteMint, impostor.publicKey);
    await createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, mint, trader.publicKey, TX
    );
    await waitPastSnipeWindow(mint);

    // The authority is what is checked, not the address: a token account of the
    // right mint owned by the wrong wallet is not the partner's custody.
    await expectFail(
      launchpad.methods
        .buyV2(new BN("100000000"), new BN(1))
        .accountsPartial(v2Accounts(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
        .remainingAccounts(quoteRemaining(mint, impostorQuote))
        .signers([trader])
        .rpc(TX),
      "ReferralWalletMismatch",
      "the quote account's authority is not the named partner"
    );
    assert.equal(await tokenBal(impostorQuote), 0n, "and the impostor's account stayed empty");
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 4 · A split market with a TEAM share and a HOLDERS share — 10/0/40
 *
 * The fee-split pivot (docs/fee-split-pivot-2026-10-11.md §6) retired
 * `create_launch_gold`, and the referral-on-a-Gold-market this section used to
 * measure went with it: every Gold-hooked mint is a `create_launch_split`, its
 * TEAM WALLET is the partner — at the ratio the creator locked, not a fixed 10
 * — and ["referral", mint] is NEVER consulted on a split market (`buy` reads
 * `find_launch_referral` only when the split is None). So "a partner on a Gold
 * market" is a 10/0/40 split: team 10/50 of the creator leg, holders 40/50,
 * the dev nothing. Two things this section pinned have moved, deliberately:
 *   · OUTSIDE the hour the lamports are the legacy figures (10,000,000 to the
 *     team and 40,000,000 to the vault on 10 SOL) — RECOMPUTED from the ratio
 *     here, never retyped, and the literal checked against the recomputation;
 *   · INSIDE the hour the TEAM IS PAID. O4: the Golden Hour waives the HOLDERS
 *     share only — "nobody is paid the creator leg" was the legacy Gold path's
 *     rule, gone with the create that produced it. The buyer keeps the 40/50
 *     and the team's 10/50 is charged in the hour exactly as outside it.
 *
 * It still exercises the thing the remaining-accounts design makes
 * load-bearing: the split and the team wallet share one account slice with
 * the Token-2022 hook's rows AND with gold_config/gold_vault, which is where
 * the launchpad already looks for Gold (§10a). If the extra entries confused
 * any reader, this is where it would show — and the last spec adds the dead
 * ["referral", mint] pair to that slice to prove it is inert.
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — a split market: the team wallet beside the holders (10/0/40)", () => {
  // Read out of the IDL the build wrote, never pasted: tests/big-red.ts records
  // a declare_id! move that a hardcoded list could not see and that took out a
  // whole suite's before hook.
  const goldIdl = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "target", "idl", "sigma_gold.json"), "utf8")
  );
  const GOLD_ID = new PublicKey(goldIdl.address);
  const goldPda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, GOLD_ID)[0];
  const goldConfigPda = (mint: PublicKey) => goldPda([seed("gold"), mint.toBuffer()]);
  const goldVaultPda = (mint: PublicKey) => goldPda([seed("gold_vault"), mint.toBuffer()]);
  const goldMetasPda = (mint: PublicKey) => goldPda([seed("extra-account-metas"), mint.toBuffer()]);
  /** ["split", mint] — the launch's locked three-way division of the creator leg. */
  const splitPda = (mint: PublicKey) => pda([seed("split"), mint.toBuffer()]);

  const DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
  const LEG_BPS = 50; // mirrors sigma-launchpad::LEG_BPS
  const SECONDS_PER_HOUR = 3_600; // mirrors sigma-gold::SECONDS_PER_HOUR
  const SECONDS_PER_DAY = 86_400; // mirrors sigma-gold::SECONDS_PER_DAY
  const CU_LIMIT = 800_000; // local — launchpad → Token-2022 → the composite gold hook is far past the 200k default
  const HOUR_MARGIN_SECONDS = 90; // local — never start an "inside the hour" spec this close to the top of the hour
  /** The ratio under test: the team's 10, the holders' 40, the dev nothing. */
  const SPLIT = { team: 10, dev: 0, holders: 40 }; // local — the "partner on a Gold market" of the pre-pivot section, as a split
  /** `split_cuts`: team and holders floor as a ratio of the leg, the dev takes the remainder. */
  const cutsOf = (creatorSlice: bigint) => {
    const team = (creatorSlice * BigInt(SPLIT.team)) / BigInt(LEG_BPS);
    const holders = (creatorSlice * BigInt(SPLIT.holders)) / BigInt(LEG_BPS);
    return { team, holders, dev: creatorSlice - team - holders };
  };

  const hourOf = (unix: number) =>
    Math.floor((((unix % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  /** An hour this suite's clock cannot reach, so "outside the hour" stays outside. */
  const farHour = (now: number) => (hourOf(now) + 12) % 24;
  /** Wait until the clock is far enough inside an hour that a spec can set that
   *  hour, buy, and still be in it — otherwise the hour rolls mid-spec and the
   *  waive stops applying for a reason the assertion cannot name. */
  async function settledHour(): Promise<number> {
    for (;;) {
      const now = await chainNow();
      if (now % SECONDS_PER_HOUR < SECONDS_PER_HOUR - HOUR_MARGIN_SECONDS) return hourOf(now);
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }

  /** One transaction, compute budget raised, signers[0] paying. Returns the fee
   *  the validator charged so a lamport assertion on the BUYER can be exact
   *  rather than "about 5,000". */
  async function send(ixs: TransactionInstruction[], signers: Keypair[]) {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }), ...ixs);
    const sig = await sendAndConfirmTransaction(connection, tx, signers, TX);
    for (let i = 0; i < 12; i++) {
      const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (t?.meta) return { sig, fee: BigInt(t.meta.fee) };
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("the transaction's fee never became readable");
  }

  /** A 10/0/40 split launch: a Token-2022 mint carrying the sigma-gold hook,
   *  initialised client-side in the same transaction as `create_launch_split`
   *  — the ONE create for every new launch (`create_launch_gold` is retired).
   *  The team wallet is an ARGUMENT, recorded in ["split", mint] for the life
   *  of the market; no `set_launch_referral`. The two marketing accounts are
   *  `null` (Anchor's None = the program id): marketing_bps 0. */
  async function createLaunchSplit(creator: Keypair, hourUtc: number, teamWallet: PublicKey): Promise<PublicKey> {
    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    const space = getMintLen([ExtensionType.TransferHook]);
    const lamports = await connection.getMinimumBalanceForRentExemption(space);
    const ixs: TransactionInstruction[] = [
      SystemProgram.createAccount({
        fromPubkey: creator.publicKey,
        newAccountPubkey: mint,
        space,
        lamports,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      createInitializeTransferHookInstruction(mint, PublicKey.default, GOLD_ID, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(mint, DECIMALS, marketPda(mint), null, TOKEN_2022_PROGRAM_ID),
      await (launchpad.methods
        .createLaunchSplit({ fairLaunch: {} }, Array(32).fill(0), 0, hourUtc, teamWallet, SPLIT.team, SPLIT.dev, SPLIT.holders, 0, 0)
        .accountsPartial({
          config: lpConfig,
          market: marketPda(mint),
          mint,
          vaultToken: vaultTokenPda(mint),
          vault: vaultAuthPda(mint),
          creator: creator.publicKey,
          bigRedState: bigRedStatePda(mint),
          goldConfig: goldConfigPda(mint),
          goldVault: goldVaultPda(mint),
          extraAccountMetaList: goldMetasPda(mint),
          launchSplit: splitPda(mint),
          marketingAllocation: null,
          marketingVault: null,
          goldProgram: GOLD_ID,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .instruction() as Promise<TransactionInstruction>),
    ];
    await send(ixs, [creator, mintKp]);
    const s = await lpAccount.launchSplit.fetch(splitPda(mint), "confirmed");
    assert.deepEqual([s.teamBps, s.devBps, s.holdersBps], [SPLIT.team, SPLIT.dev, SPLIT.holders], "fixture: the ratio the market was created with");
    assert.equal(s.teamWallet.toBase58(), teamWallet.toBase58(), "fixture: the team wallet is the one the create named");
    return mint;
  }

  /** A buy on a split market. The hook's own validation list supplies
   *  gold_config and gold_vault among the rows spl-token resolves, so the
   *  launchpad finds Gold in exactly the slice this file then appends
   *  ["split", mint] (read-only), the team's ["fee_vault", team] (WRITABLE —
   *  keyed on team_bps > 0, O2; review 2026-11-01: the vault, never the wallet)
   *  and the creator's vault to — in that order, deliberately: if the split had
   *  to come first, or the hook's resolver tripped over it, this is the spec
   *  that would fail. `extra` rides after all three. */
  async function splitBuy(
    buyer: Keypair,
    mint: PublicKey,
    solIn: BN,
    opts: { team: PublicKey; extra?: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] }
  ) {
    // ⚠️ "Idempotent" IS NOT "FREE". The helper still SENDS a transaction when
    // the account is already there, and the buyer pays its 5,000 lamport fee —
    // which the measured-buyer assertions below would read as an over-charge.
    // So the ATA is created at most once, by asking first.
    const userToken = getAssociatedTokenAddressSync(mint, buyer.publicKey, true, TOKEN_2022_PROGRAM_ID);
    if (!(await exists(userToken))) {
      await createAssociatedTokenAccountIdempotent(
        connection, buyer, mint, buyer.publicKey, TX, TOKEN_2022_PROGRAM_ID
      );
    }
    const market = marketPda(mint);
    const { creator } = await lpAccount.market.fetch(market, "confirmed");
    const ix: TransactionInstruction = await launchpad.methods
      .buy(solIn, new BN(1), [])
      .accountsPartial({
        config: lpConfig,
        market,
        vaultToken: vaultTokenPda(mint),
        vault: vaultAuthPda(mint),
        user: buyer.publicKey,
        userToken,
        treasury: platformTreasury,
        creator,
        contribution: contributionPda(market, buyer.publicKey),
        bigRedVault: bigRedVaultPda(mint),
        bigRedState: bigRedStatePda(mint),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        mint,
        quoteConfig: quoteConfigPda(mint),
      })
      .instruction();
    const before = ix.keys.length;
    await addExtraAccountMetasForExecute(
      connection, ix, GOLD_ID, vaultTokenPda(mint), mint, userToken, vaultAuthPda(mint), 0n, "confirmed"
    );
    assert.equal(ix.keys.length, before + 7, "the composite hook's FIVE extras plus the hook program and its validation account");
    ix.keys.push({ pubkey: splitPda(mint), isSigner: false, isWritable: false });
    // The team's and the creator's fee vaults (review 2026-11-01).
    ix.keys.push(feeVaultMeta(opts.team, launchpad.programId));
    ix.keys.push(feeVaultMeta(creator, launchpad.programId));
    for (const k of opts.extra ?? []) ix.keys.push(k);
    const { fee } = await send([ix], [buyer]);
    return { userToken, txFee: fee };
  }

  it("OUTSIDE the hour: the team's FEE VAULT is paid 10/50 of the creator leg and the GOLD VAULT 40/50 — the creator nothing, no wallet moves; the legacy 10,000,000 / 40,000,000, recomputed from the ratio", async () => {
    const creator = Keypair.generate();
    const team = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 10), fund(team.publicKey, 1), fund(buyer.publicKey, 30)]);

    const mint = await createLaunchSplit(creator, farHour(await chainNow()), team.publicKey);
    assert.isFalse(await exists(referralPda(mint)), "no ['referral', mint]: the team wallet lives in the split");
    await waitPastSnipeWindow(mint);

    // ⚠️ A WARM-UP BUY, BECAUSE THE BUYER'S OWN LAMPORTS ARE BEING MEASURED.
    // A buyer's FIRST buy also funds two rent-exempt accounts out of their
    // pocket — the Token-2022 ATA and the `contribution` PDA that `buy` creates
    // on every launch mode — which is 3,535,680 lamports of rent that is not a
    // fee and not refundable. Measured on the first run as a 3,570,480 lamport
    // excess that looked exactly like an over-charge. The second buy creates
    // nothing, so its delta is the trade and the tx fee alone. Since the
    // 2026-11-01 review it ALSO gives the team's fresh fee vault its first
    // credit (100,000 lamports, topped up to the rent floor out of the buyer's
    // pocket), so the measured buy below owes no top-up — computed, not assumed.
    await splitBuy(buyer, mint, sol(0.1), { team: team.publicKey });

    const SOL_IN = sol(10);
    const floor = await rentFloor();
    const vault = goldVaultPda(mint);
    const teamVault = vaultOf(team.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(vault);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);

    const { txFee } = await splitBuy(buyer, mint, SOL_IN, { team: team.publicKey });

    // Each cut is a RATIO of the creator leg, computed as `split_cuts` does —
    // and on the one trade size that divides exactly they are the legacy
    // section's literals, which is checked rather than assumed.
    const legs = legsOf(feeOf(big(SOL_IN)));
    const cuts = cutsOf(legs.creator);
    assert.deepEqual([cuts.team, cuts.holders, cuts.dev].map(String), ["10000000", "40000000", "0"], "fixture: 10/50 and 40/50 of the 50,000,000 leg — the pre-pivot figures");
    const teamTop = topUpOf(floor, team0, cuts.team);
    assert.equal((await lamportsOf(teamVault)) - team0, cuts.team + teamTop, "the team's 10/50 of the creator leg, into ['fee_vault', team]");
    assert.equal((await lamportsOf(vault)) - vault0, cuts.holders, "the holders' 40/50, into the Gold vault");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creator0, "a dev share of 0: the creator's vault is credited nothing, team or not");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "the creator's wallet did not move");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "nor the team's: the cut waits in the vault for claim_fee_vault (review H-1)");
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60%, same figure as every other market");
    assert.equal((r1.lp - r0.lp).toString(), "20000000");
    // And the trader paid the whole 1.30%: outside the hour nothing is waived.
    assert.equal(
      (buyer0 - (await lamportsOf(buyer.publicKey)) - txFee).toString(),
      (big(SOL_IN) + teamTop).toString(),
      "outside the hour the buyer is charged the full amount they offered (plus any one-time vault rent top-up)"
    );
  });

  it("INSIDE the hour: the TEAM'S VAULT IS PAID its 10/50 — O4 waives the HOLDERS share only; the gold vault and the creator receive nothing; the buyer keeps the 40/50; no wallet moves", async () => {
    const creator = Keypair.generate();
    const team = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 10), fund(team.publicKey, 1), fund(buyer.publicKey, 30)]);

    // Set the market's hour to the one the clock is already in, with enough of
    // it left to launch, clear the snipe window and buy.
    const mint = await createLaunchSplit(creator, await settledHour(), team.publicKey);
    await waitPastSnipeWindow(mint);
    // Rent-once accounts out of the way first — see the note in the spec above.
    await splitBuy(buyer, mint, sol(0.1), { team: team.publicKey });

    const SOL_IN = sol(10);
    const floor = await rentFloor();
    const vault = goldVaultPda(mint);
    const teamVault = vaultOf(team.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const creator0 = await lamportsOf(vaultOf(creator.publicKey));
    const team0 = await lamportsOf(teamVault);
    const vault0 = await lamportsOf(vault);
    const buyer0 = await lamportsOf(buyer.publicKey);
    const r0 = await reserves(mint);

    const { txFee } = await splitBuy(buyer, mint, SOL_IN, { team: team.publicKey });

    const cuts = cutsOf(legsOf(feeOf(big(SOL_IN))).creator);
    assert.isTrue(cuts.team > 0n && cuts.holders > 0n, "fixture: both a team cut to pay and a holders cut to waive");
    const teamTop = topUpOf(floor, team0, cuts.team);
    assert.equal((await lamportsOf(teamVault)) - team0, cuts.team + teamTop, "⚠️ THE TEAM IS PAID INSIDE THE HOUR — into its vault; its share is the partner's by contract, not Gold's to waive");
    assert.equal((await lamportsOf(vault)) - vault0, 0n, "the holders are not paid: their share is what the hour waives");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creator0, "and the creator has no dev share");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "the creator's wallet did not move");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "nor the team's");

    // The holders' cut was never CHARGED, not charged and then burnt: the buyer
    // keeps it. 1.30% − 0.40% = 0.90% on this ratio — the published 0.80% of
    // the legacy Gold hour was the whole leg, which only a 0/0/50 split waives.
    assert.equal(
      (buyer0 - (await lamportsOf(buyer.publicKey)) - txFee).toString(),
      (big(SOL_IN) - cuts.holders + teamTop).toString(),
      "the buyer paid 1.30% minus the HOLDERS' cut — the team's 10/50 stays charged (plus any one-time vault rent top-up)"
    );

    // ⚠️ AND THE OTHER TWO LEGS ARE UNCHANGED. Without this the spec above is
    // also satisfied by a market that charged nothing at all.
    const r1 = await reserves(mint);
    assert.equal((r1.protocol - r0.protocol).toString(), "60000000", "Sigma's 0.60% is charged in the hour too");
    assert.equal((r1.lp - r0.lp).toString(), "20000000", "and so is the liquidity leg's 0.20%");
  });

  it("['referral', mint] is NOT consulted on a split market: set_launch_referral names a second wallet, a buy carrying that pair (config + the nominee's fee vault) beside the split still pays the recorded TEAM's vault 10/50 and the named wallet nothing — not its wallet, not its vault", async () => {
    const creator = Keypair.generate();
    const team = Keypair.generate();
    const nominee = Keypair.generate(); // named by set_launch_referral, never paid
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 10), fund(team.publicKey, 1), fund(nominee.publicKey, 1), fund(buyer.publicKey, 30)]);

    const mint = await createLaunchSplit(creator, farHour(await chainNow()), team.publicKey);
    // The instruction itself still writes the row (it is one-shot and knows
    // nothing of the split) — the money path is what ignores it.
    await setLaunchReferral(creator, mint, nominee.publicKey);
    assert.isTrue(await exists(referralPda(mint)), "fixture: the referral row exists beside the split");
    await waitPastSnipeWindow(mint);
    await splitBuy(buyer, mint, sol(0.1), { team: team.publicKey, extra: referralRemaining(mint, nominee.publicKey) });

    const SOL_IN = sol(10);
    const floor = await rentFloor();
    const teamVault = vaultOf(team.publicKey);
    const team0 = await lamportsOf(teamVault);
    const teamWallet0 = await lamportsOf(team.publicKey);
    const nominee0 = await lamportsOf(nominee.publicKey);
    const nomineeVault0 = await lamportsOf(vaultOf(nominee.publicKey));
    const vault0 = await lamportsOf(goldVaultPda(mint));
    const buyer0 = await lamportsOf(buyer.publicKey);
    const { txFee } = await splitBuy(buyer, mint, SOL_IN, { team: team.publicKey, extra: referralRemaining(mint, nominee.publicKey) });

    const cuts = cutsOf(legsOf(feeOf(big(SOL_IN))).creator);
    const teamTop = topUpOf(floor, team0, cuts.team);
    assert.equal((await lamportsOf(teamVault)) - team0, cuts.team + teamTop, "the split's team vault, at the split's rate");
    assert.equal(await lamportsOf(team.publicKey), teamWallet0, "the team wallet itself did not move");
    assert.equal((await lamportsOf(nominee.publicKey)) - nominee0, 0n, "the referral's wallet received nothing: the row is dead on a split market");
    assert.equal(await lamportsOf(vaultOf(nominee.publicKey)), nomineeVault0, "and its fee vault — on the wire, writable — received nothing either");
    assert.equal((await lamportsOf(goldVaultPda(mint))) - vault0, cuts.holders, "the holders' 40/50, undisturbed by the extra pair in the slice");
    assert.equal(buyer0 - (await lamportsOf(buyer.publicKey)) - txFee, big(SOL_IN) + teamTop, "and the trader paid the same 1.30%: nothing was charged twice");
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 5 · BIG RED + a referral on the SAME market
 *
 * The highest-value combination in the file, because the partner's slice and
 * the Big Red redirect are not two features that merely coexist — they are ONE
 * code path. `buy` and `sell` carve `referral_cut` out of `creator_slice` and
 * then choose a destination for what is LEFT, and Big Red is one of the three
 * destinations that choice can land on. So the order is load-bearing: slice
 * first, redirect second. Get it the other way round and the vault receives the
 * whole 50 while the partner receives nothing, or the slice is taken twice.
 *
 * Neither §1 above nor tests/big-red.ts can see that. §1 measures a market with
 * Big Red OFF, where the remainder goes to the creator's wallet; big-red.ts
 * measures a market with no partner, where `referral_cut` is 0 and the branch is
 * byte-for-byte the pre-§1.6 behaviour. The interaction was unproven until here.
 *
 * ⚠️ AND SIGMA'S LEG IS COMPARED, NOT INFERRED. §1.6's headline claim is that
 * the 10 bps moves sideways inside the creator's leg, so these specs run TWO
 * Big Red markets — identical but for the partner — at the same trade size and
 * assert the treasury and LP deltas match each other. A spec that only checked
 * "the vault got 40" would stay green if Big Red were quietly funded out of the
 * house's 60.
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — Big Red and a partner on one market", () => {
  const BUYBACK_BPS = 7_000; // local — any non-zero config; the buyback itself fires post-graduation
  const NO_AUTO = new BN(0); // target_sol 0 = the AUTO trigger is off, so bonding is undisturbed

  it("a referred BUY splits the creator leg 10 to the partner's FEE VAULT and 40 to the BIG RED VAULT — the creator's wallet AND fee vault untouched — and Sigma's 60 is the same figure as on a Big Red market with no partner", async () => {
    const [cA, cB] = [Keypair.generate(), Keypair.generate()];
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([
      fund(cA.publicKey, 10), fund(cB.publicKey, 10), fund(partner.publicKey, 1), fund(buyer.publicKey, 60),
    ]);

    const referredMint = await createLaunch(cA);
    const soloMint = await createLaunch(cB);
    // Big Red ON on BOTH, so the only difference between the two markets is
    // whether a partner was named. Otherwise the comparison below would be
    // measuring the redirect and the referral at once.
    await configureBigRed(cA, referredMint, true, BUYBACK_BPS, NO_AUTO);
    await configureBigRed(cB, soloMint, true, BUYBACK_BPS, NO_AUTO);
    await setLaunchReferral(cA, referredMint, partner.publicKey);
    await waitPastSnipeWindow(referredMint);
    await waitPastSnipeWindow(soloMint);

    // 10 SOL: a 130,000,000 lamport fee that divides exactly by every leg, so
    // every figure below is §1.6's published prose and not a formula.
    const SOL_IN = sol(10);
    const vaultA = bigRedVaultPda(referredMint);
    const vaultB = bigRedVaultPda(soloMint);

    // ⚠️ SNAPSHOT AFTER `configureBigRed`, NOT BEFORE. Enabling Big Red makes
    // the system-owned vault rent-exempt out of the CREATOR'S pocket — a
    // balance read before that call would see the rent land and report
    // 40,000,000 + 890,880 as the creator leg.
    const floor = await rentFloor();
    const partnerVault = vaultOf(partner.publicKey);
    const creatorA0 = await lamportsOf(cA.publicKey);
    const creatorB0 = await lamportsOf(cB.publicKey);
    const creatorVaultA0 = await lamportsOf(vaultOf(cA.publicKey));
    const creatorVaultB0 = await lamportsOf(vaultOf(cB.publicKey));
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const partner0 = await lamportsOf(partnerVault);
    const vaultA0 = await lamportsOf(vaultA);
    const vaultB0 = await lamportsOf(vaultB);
    const a0 = await reserves(referredMint);
    const b0 = await reserves(soloMint);

    await buy(buyer, referredMint, SOL_IN, { remaining: referralRemaining(referredMint, partner.publicKey) });
    await buy(buyer, soloMint, SOL_IN, {});

    // Review 2026-11-01: the partner's slice lands in ["fee_vault", partner],
    // net of the fresh vault's one-time rent top-up (0 here — 10,000,000 clears
    // the floor — but derived, not assumed). Big Red's vault is a program PDA
    // rent-funded at enable, so its figure needs no such adjustment.
    const paidPartner = (await lamportsOf(partnerVault)) - partner0 - topUpOf(floor, partner0, 10_000_000n);
    const toVaultA = (await lamportsOf(vaultA)) - vaultA0;
    const toVaultB = (await lamportsOf(vaultB)) - vaultB0;
    const a1 = await reserves(referredMint);
    const b1 = await reserves(soloMint);

    // ── the creator leg, split ──
    assert.equal(paidPartner.toString(), "10000000", "the partner's 0.10%, carved out of the creator's 0.50% first, into the partner's vault");
    assert.equal(toVaultA.toString(), "40000000", "and the Big Red vault receives the REMAINING 0.40%, not the whole leg");
    assert.equal(
      (paidPartner + toVaultA).toString(),
      "50000000",
      "partner + vault is the creator leg itself — the redirect applies to what the slice left behind"
    );
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "the partner's wallet is not credited (review H-1)");
    assert.equal((await lamportsOf(cA.publicKey)) - creatorA0, 0n, "a Big Red creator's wallet is paid nothing, partner or not");
    assert.equal(await lamportsOf(vaultOf(cA.publicKey)), creatorVaultA0, "nor is their fee vault: Big Red took the dev leg instead");

    // ── the control: Big Red, no partner ──
    assert.equal(toVaultB.toString(), "50000000", "with nobody named the vault receives the whole 0.50%");
    assert.equal((await lamportsOf(cB.publicKey)) - creatorB0, 0n);
    assert.equal(await lamportsOf(vaultOf(cB.publicKey)), creatorVaultB0);

    // ── ⚠️ THE PAIRING §1.6 IS ABOUT, asserted and not inferred ──
    const sigmaA = a1.protocol - a0.protocol;
    const sigmaB = b1.protocol - b0.protocol;
    const lpA = a1.lp - a0.lp;
    const lpB = b1.lp - b0.lp;
    assert.equal(sigmaA.toString(), sigmaB.toString(), "Sigma's leg moved with the referral on a Big Red market");
    assert.equal(lpA.toString(), lpB.toString(), "the liquidity leg moved with the referral on a Big Red market");
    assert.equal(sigmaA.toString(), "60000000", "Sigma's 0.60% — the same figure §1 and §4 measure, Big Red or not");
    assert.equal(lpA.toString(), "20000000", "the liquidity leg's 0.20%");

    // And the trader paid the same 1.30% on both: every leg sums to the fee, so
    // the partner's slice was not added to the trade on the Big Red path either.
    const fee = feeOf(big(SOL_IN));
    assert.equal((paidPartner + toVaultA + lpA + sigmaA).toString(), fee.toString(), "the referred Big Red trade's four legs are the whole fee");
    assert.equal((toVaultB + lpB + sigmaB).toString(), fee.toString(), "and so are the unreferred market's three");
  });

  it("a referred SELL splits the same way: the partner's fee vault is paid 0.10% and the Big Red vault the remaining 0.40%; the wallets do not move", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 10), fund(partner.publicKey, 1), fund(trader.publicKey, 30)]);

    const mint = await createLaunch(creator);
    await configureBigRed(creator, mint, true, BUYBACK_BPS, NO_AUTO);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    const userToken = await buy(trader, mint, sol(10), { remaining: referralRemaining(mint, partner.publicKey) });
    const held = await tokenBal(userToken);
    assert.isTrue(held > 0n, "the trader must hold tokens to sell");

    // ⚠️ THE EXIT PAYS THE PARTNER FROM THE CURVE, NOT FROM THE SELLER. On a
    // sell both halves of the creator leg are `debit_market` calls against the
    // Market PDA, where the buy's are system transfers from the trader — a
    // different payer on the same split, which is why the sell is specified
    // separately rather than assumed from the buy.
    const vault = bigRedVaultPda(mint);
    const floor = await rentFloor();
    const partnerVault = vaultOf(partner.publicKey);
    const creator0 = await lamportsOf(creator.publicKey);
    const creatorVault0 = await lamportsOf(vaultOf(creator.publicKey));
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const partner0 = await lamportsOf(partnerVault);
    const vault0 = await lamportsOf(vault);
    const seller0 = await lamportsOf(trader.publicKey);
    const r0 = await reserves(mint);

    const { txFee } = await sellMeasured(trader, mint, held / 2n, { remaining: referralRemaining(mint, partner.publicKey) });

    const r1 = await reserves(mint);
    // The gross is the program's own counter — see the note on the §1 sell.
    const gross = r0.realSol - r1.realSol;
    assert.isTrue(gross > 0n, "the sell must have consumed reserves");
    const fee = feeOf(gross);
    const legs = legsOf(fee);
    assert.isTrue(legs.referral > 0n, "the exit must be large enough for a non-zero 10 bps slice");

    // The partner's vault was funded by the buy above, so no top-up is owed
    // here (computed); Big Red's vault is rent-funded at enable.
    const partnerTop = topUpOf(floor, partner0, legs.referral);
    const paidPartner = (await lamportsOf(partnerVault)) - partner0 - partnerTop;
    const toVault = (await lamportsOf(vault)) - vault0;
    assert.equal(paidPartner.toString(), legs.referral.toString(), "the partner's 0.10% of the exit fee, to the lamport, into the partner's vault");
    assert.equal(toVault.toString(), (legs.creator - legs.referral).toString(), "the vault's remaining 0.40%");
    assert.equal((paidPartner + toVault).toString(), legs.creator.toString(), "and together they are the creator leg");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "the partner's wallet did not move");
    assert.equal((await lamportsOf(creator.publicKey)) - creator0, 0n, "the creator's wallet is still paid nothing");
    assert.equal(await lamportsOf(vaultOf(creator.publicKey)), creatorVault0, "and neither is their fee vault");
    assert.equal((await lamportsOf(trader.publicKey)) - seller0 + txFee, gross - fee - partnerTop, "the seller received gross − the whole (ceiled) fee, less any vault top-up");
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString(), "Sigma's leg on a Big Red exit, untouched");
    assert.equal((r1.lp - r0.lp).toString(), legs.lp.toString());
  });

  it("enabling Big Red AFTER a partner is named changes only where the remaining 0.40% goes", async () => {
    // The two instructions are independent and one-shot in different ways:
    // `set_launch_referral` is `init` and permanent, `configure_big_red` can be
    // flipped by the creator at any time. So the ORDER a creator happens to use
    // must not matter, and the slice must survive a later redirect — this is the
    // sequence a real creator is most likely to produce (referral at launch, Big
    // Red decided later) and the one §5's first spec does not exercise.
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const buyer = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 10), fund(partner.publicKey, 1), fund(buyer.publicKey, 60)]);

    const mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);

    // ── Big Red OFF: the remainder goes to the creator's FEE VAULT (review
    // 2026-11-01 — never the wallet), the slice to the partner's ──
    const floor = await rentFloor();
    const creatorVault = vaultOf(creator.publicKey);
    const partnerVault = vaultOf(partner.publicKey);
    const creatorWallet0 = await lamportsOf(creator.publicKey);
    const partnerWallet0 = await lamportsOf(partner.publicKey);
    const creator0 = await lamportsOf(creatorVault);
    const partner0 = await lamportsOf(partnerVault);
    await buy(buyer, mint, sol(10), { remaining: referralRemaining(mint, partner.publicKey) });
    assert.equal(((await lamportsOf(creatorVault)) - creator0 - topUpOf(floor, creator0, 40_000_000n)).toString(), "40000000", "off: the creator's own 0.40%, into the creator's vault");
    assert.equal(((await lamportsOf(partnerVault)) - partner0 - topUpOf(floor, partner0, 10_000_000n)).toString(), "10000000", "and the partner's 0.10%, into the partner's");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet0, "the creator's wallet is not credited");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0, "nor the partner's");

    // ── now ON, same market, same partner, same trade size ──
    await configureBigRed(creator, mint, true, BUYBACK_BPS, NO_AUTO);
    const vault = bigRedVaultPda(mint);
    // configure_big_red is paid by the creator (rent + fee), so the wallet is
    // re-read AFTER it; the vaults were funded by the buy above (no top-up).
    const creatorWallet1 = await lamportsOf(creator.publicKey);
    const creator1 = await lamportsOf(creatorVault);
    const partner1 = await lamportsOf(partnerVault);
    const vault1 = await lamportsOf(vault);
    const r1 = await reserves(mint);

    await buy(buyer, mint, sol(10), { remaining: referralRemaining(mint, partner.publicKey) });

    const r2 = await reserves(mint);
    assert.equal(((await lamportsOf(partnerVault)) - partner1).toString(), "10000000", "the partner's slice is unchanged by the redirect");
    assert.equal(((await lamportsOf(vault)) - vault1).toString(), "40000000", "and the 0.40% now goes to the Big Red vault instead");
    assert.equal(await lamportsOf(creatorVault), creator1, "the creator's fee vault stops being paid");
    assert.equal(await lamportsOf(creator.publicKey), creatorWallet1, "and the wallet never was");
    assert.equal(await lamportsOf(partner.publicKey), partnerWallet0);
    assert.equal((r2.protocol - r1.protocol).toString(), "60000000", "Sigma's 0.60% is the same on both sides of the flip");
    assert.equal((r2.lp - r1.lp).toString(), "20000000");
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 6 · A TOKEN-2022 quote market
 *
 * §3 above proves the pair-asset path with a LEGACY SPL quote mint. That is one
 * of the two token programs `init_quote_config` will record: the slot is an
 * `Interface<TokenInterface>` with no allowlist, `quote_decimals` and
 * `quote_token_program` are read off the accounts and stored, and every quote
 * transfer is a `transfer_checked` dispatched at whatever the market recorded.
 * So Token-2022 is a LIVE configuration a creator can produce today and the
 * referral had never been exercised on it.
 *
 * ⚠️ AND IT IS NOT THE SAME CODE AT RUNTIME. `find_launch_referral`'s pair-asset
 * branch locates the partner's destination by scanning the remaining accounts
 * for one whose OWNER is `quote_token_program` and whose deserialized mint and
 * authority match — so a Token-2022 market makes it look for a Token-2022-owned
 * account, past rows that the legacy specs never produce. The §3 specs would
 * all still pass with that owner comparison hardcoded to the legacy program;
 * these do not.
 *
 * The partner's account here is DELIBERATELY NOT their canonical ATA, because
 * the program checks mint + authority rather than re-deriving an address (the
 * same rule the `creator_quote` slot uses). A partner whose quote custody is a
 * plain token account must be payable, and an ATA-derivation regression would
 * be invisible to a spec that passed the canonical address.
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — the quote market's Token-2022 path", () => {
  const T22 = TOKEN_2022_PROGRAM_ID;

  /** A pair market whose QUOTE asset is a Token-2022 mint. The launch mint
   *  itself stays legacy SPL — `token_program` and `quote_token_program` are
   *  separate slots, and this is the asymmetric wiring a tokenised-stock pair
   *  actually produces.
   *
   *  The quote mint carries NO extensions on purpose: `reject_hazardous_quote_mint`
   *  refuses TransferFeeConfig and TransferHook on the quote side (a fee makes
   *  the stored reserve disagree with the vault on every transfer), so a hooked
   *  or fee-bearing quote mint is a market that cannot be created rather than a
   *  referral case. 9 decimals because QUOTE_DECIMALS_SUPPORTED is the only
   *  scale the program's two lamport literals can express.
   *
   *  Review 2026-11-01: the same guard refuses a live mint or freeze authority
   *  (QuoteMintHasAuthority), on this token program too — so the trader's
   *  supply is minted first and the Token-2022 mint authority burned before
   *  `init_quote_config`. The trader's funded quote ATA is returned. */
  async function createQuote22Launch(creator: Keypair, trader: PublicKey) {
    const quoteMint = await createMint(
      connection, (wallet as any).payer, wallet.publicKey, null, QUOTE_DECIMALS, undefined, TX, T22
    );
    const traderQuote = await ata22(quoteMint, trader);
    await mintTo(
      connection, (wallet as any).payer, quoteMint, traderQuote, wallet.publicKey, 10_000_000_000, [], TX, T22
    );
    await setAuthority(connection, (wallet as any).payer, quoteMint, wallet.publicKey, AuthorityType.MintTokens, null, [], TX, T22);
    const mint = await createLaunch(creator);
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
        quoteTokenProgram: T22,
        systemProgram: SystemProgram.programId,
      })
      .signers([creator])
      .rpc(TX);
    // The market recorded Token-2022 as its dispatch target — read it back,
    // because everything below is only a Token-2022 spec if this is true.
    const qc = await lpAccount.quoteConfig.fetch(quoteConfigPda(mint), "confirmed");
    assert.equal(qc.quoteTokenProgram.toBase58(), T22.toBase58(), "the market's quote token program must be Token-2022");
    assert.equal(qc.quoteDecimals, QUOTE_DECIMALS);
    return { mint, quoteMint, traderQuote };
  }

  const ata22 = async (quoteMint: PublicKey, owner: PublicKey) =>
    createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, quoteMint, owner, TX, T22
    );

  /** A NON-canonical Token-2022 token account for `owner` — a plain keypair
   *  account, not the ATA. See the §6 header: this is what makes the spec a
   *  test of the mint + authority rule rather than of an address derivation. */
  const loose22 = async (quoteMint: PublicKey, owner: PublicKey) =>
    createAccount(
      connection, (wallet as any).payer, quoteMint, owner, Keypair.generate(), TX, T22
    );

  function v2Accounts22(
    mint: PublicKey, quoteMint: PublicKey, creator: PublicKey,
    user: PublicKey, userQuote: PublicKey, creatorQuote: PublicKey
  ) {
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
      creator,
      creatorQuote,
      tokenProgram: TOKEN_PROGRAM_ID, // the LAUNCH token is legacy SPL
      quoteTokenProgram: T22, // the PAIR asset is not
      systemProgram: SystemProgram.programId,
    };
  }

  const quoteRemaining = (mint: PublicKey, partnerQuote: PublicKey) => [
    { pubkey: referralPda(mint), isSigner: false, isWritable: false },
    { pubkey: partnerQuote, isSigner: false, isWritable: true },
  ];

  it("buy_v2 and sell_v2 pay a Token-2022 partner account 0.10% and the creator 0.40%, in the pair asset", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 20), fund(partner.publicKey, 1), fund(trader.publicKey, 20)]);

    const { mint, quoteMint, traderQuote } = await createQuote22Launch(creator, trader.publicKey);
    await setLaunchReferral(creator, mint, partner.publicKey);

    const creatorQuote = await ata22(quoteMint, creator.publicKey);
    const partnerQuote = await loose22(quoteMint, partner.publicKey);
    assert.notEqual(
      partnerQuote.toBase58(),
      getAssociatedTokenAddressSync(quoteMint, partner.publicKey, true, T22).toBase58(),
      "the partner's destination must NOT be their canonical ATA, or this spec proves nothing about the mint+authority rule"
    );
    await createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, mint, trader.publicKey, TX
    );
    await waitPastSnipeWindow(mint);

    // ── buy_v2 ──
    // The same 0.1 units at 9dp §3 uses, so the figures are directly comparable
    // across the two token programs: fee 1,300,000 → creator 500,000 ·
    // partner 100,000 · LP 200,000 · Sigma 600,000.
    const QUOTE_IN = 100_000_000n;
    const c0 = await tokenBal(creatorQuote, T22);
    const p0 = await tokenBal(partnerQuote, T22);
    const r0 = await reserves(mint);

    await launchpad.methods
      .buyV2(new BN(QUOTE_IN.toString()), new BN(1))
      .accountsPartial(v2Accounts22(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
      .remainingAccounts(quoteRemaining(mint, partnerQuote))
      .signers([trader])
      .rpc(TX);

    const buyLegs = legsOf(feeOf(QUOTE_IN));
    const r1 = await reserves(mint);
    assert.equal((await tokenBal(partnerQuote, T22)) - p0, buyLegs.referral, "the partner's 0.10% in Token-2022 units");
    assert.equal((await tokenBal(partnerQuote, T22)) - p0, 100_000n, "the published 0.10% of 100,000,000 raw, as a literal");
    assert.equal((await tokenBal(creatorQuote, T22)) - c0, buyLegs.creator - buyLegs.referral, "the creator's remaining 0.40%");
    assert.equal((await tokenBal(creatorQuote, T22)) - c0, 400_000n, "the published 0.40%, as a literal");
    assert.equal(
      ((await tokenBal(partnerQuote, T22)) - p0 + (await tokenBal(creatorQuote, T22)) - c0).toString(),
      buyLegs.creator.toString(),
      "partner + creator is the creator leg — carved out of the 0.50%, not added to it"
    );
    assert.equal((r1.protocol - r0.protocol).toString(), buyLegs.treasury.toString(), "Sigma's quote leg, untouched by the referral");
    assert.equal((r1.protocol - r0.protocol).toString(), "600000", "and it is the SAME 600,000 the legacy-SPL quote market records in §3 — the token program is nothing to do with Sigma's leg");
    assert.equal((r1.lp - r0.lp).toString(), "200000", "the liquidity leg's 0.20%");

    // ⚠️ AND NOT A SINGLE LAMPORT MOVED. A pair market's fee is denominated in
    // the pair asset; a partner credited in SOL here would mean the SOL branch
    // of `find_launch_referral` had been taken on a quote market.
    assert.equal(await lamportsOf(partner.publicKey), BigInt(1 * LAMPORTS_PER_SOL), "the partner's lamport balance is untouched");

    // ── sell_v2 ──
    const held = await tokenBal(ataOf(mint, trader.publicKey));
    assert.isTrue(held > 0n, "the trader must hold launch tokens to sell");
    const c1 = await tokenBal(creatorQuote, T22);
    const p1 = await tokenBal(partnerQuote, T22);
    const s0 = await reserves(mint);

    await launchpad.methods
      .sellV2(new BN((held / 2n).toString()), new BN(0))
      .accountsPartial(v2Accounts22(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
      .remainingAccounts(quoteRemaining(mint, partnerQuote))
      .signers([trader])
      .rpc(TX);

    const s1 = await reserves(mint);
    // The gross is the program's own counter — see the note on the §1 sell.
    const sellLegs = legsOf(feeOf(s0.realSol - s1.realSol));
    assert.isTrue(sellLegs.referral > 0n, "the exit must be large enough for a non-zero slice");
    assert.equal((await tokenBal(partnerQuote, T22)) - p1, sellLegs.referral, "the partner's 0.10% of the exit fee");
    assert.equal((await tokenBal(creatorQuote, T22)) - c1, sellLegs.creator - sellLegs.referral, "the creator's 0.40%");
    assert.equal((s1.protocol - s0.protocol).toString(), sellLegs.treasury.toString(), "Sigma's leg on a Token-2022 exit");
    assert.equal((s1.lp - s0.lp).toString(), sellLegs.lp.toString());
    assert.equal(await lamportsOf(partner.publicKey), BigInt(1 * LAMPORTS_PER_SOL), "still no lamports on the exit either");
  });

  it("an UNSET Token-2022 quote market pays the creator the whole 0.50% and Sigma the same 0.60%", async () => {
    const creator = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 20), fund(trader.publicKey, 20)]);

    const { mint, quoteMint, traderQuote } = await createQuote22Launch(creator, trader.publicKey);
    const creatorQuote = await ata22(quoteMint, creator.publicKey);
    await createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, mint, trader.publicKey, TX
    );
    await waitPastSnipeWindow(mint);

    const QUOTE_IN = 100_000_000n;
    const c0 = await tokenBal(creatorQuote, T22);
    const r0 = await reserves(mint);
    await launchpad.methods
      .buyV2(new BN(QUOTE_IN.toString()), new BN(1))
      .accountsPartial(v2Accounts22(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
      .signers([trader])
      .rpc(TX);

    const legs = legsOf(feeOf(QUOTE_IN));
    const r1 = await reserves(mint);
    assert.equal((await tokenBal(creatorQuote, T22)) - c0, legs.creator, "the whole 0.50% in Token-2022 units");
    assert.equal((await tokenBal(creatorQuote, T22)) - c0, 500_000n, "the published 0.50% of 100,000,000 raw");
    // The pairing, on this token program too: Sigma's leg is a function of the
    // fee and of nothing else — not of the partner, not of the quote program.
    assert.equal((r1.protocol - r0.protocol).toString(), legs.treasury.toString());
    assert.equal((r1.protocol - r0.protocol).toString(), "600000", "the identical figure the REFERRED Token-2022 market credited");
    assert.equal((r1.lp - r0.lp).toString(), "200000");
  });

  it("refuses a Token-2022 quote destination the partner does not own", async () => {
    const creator = Keypair.generate();
    const partner = Keypair.generate();
    const impostor = Keypair.generate();
    const trader = Keypair.generate();
    await Promise.all([fund(creator.publicKey, 20), fund(trader.publicKey, 20)]);

    const { mint, quoteMint, traderQuote } = await createQuote22Launch(creator, trader.publicKey);
    await setLaunchReferral(creator, mint, partner.publicKey);
    const creatorQuote = await ata22(quoteMint, creator.publicKey);
    const impostorQuote = await ata22(quoteMint, impostor.publicKey);
    await createAssociatedTokenAccountIdempotent(
      connection, (wallet as any).payer, mint, trader.publicKey, TX
    );
    await waitPastSnipeWindow(mint);

    // Authority, not address — and the Token-2022 scan must apply the same rule
    // the legacy one does. A right-mint, right-program, wrong-owner account is
    // the nearest miss there is.
    await expectFail(
      launchpad.methods
        .buyV2(new BN("100000000"), new BN(1))
        .accountsPartial(v2Accounts22(mint, quoteMint, creator.publicKey, trader.publicKey, traderQuote, creatorQuote))
        .remainingAccounts(quoteRemaining(mint, impostorQuote))
        .signers([trader])
        .rpc(TX),
      "ReferralWalletMismatch",
      "the Token-2022 quote account's authority is not the named partner"
    );
    assert.equal(await tokenBal(impostorQuote, T22), 0n, "and the impostor's account stayed empty");
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 7 · THE TEAM WALLET SURVIVES GRADUATION — the founder's required spec
 *
 * ── THE RESIDUAL THIS PROVES CLOSED (spec §1.6 D8) ──────────────────────────
 * Sections 1–6 prove the launchpad pays the recorded partner 10 bps on the
 * BONDING CURVE. They say nothing about what happens after the curve ends, and
 * what happened was this: the AMM honoured a referrer supplied by whoever SENT
 * the swap. It never read ["referral", mint] at all. So a team wallet a creator
 * recorded at creation did NOT survive graduation — the moment a market
 * migrated, any trader's referrer word won, and 10 bps of the CREATOR's leg
 * could be pointed at an arbitrary wallet with no badge check anywhere on the
 * path. `sigma-dex`'s own docblock recorded it as an accepted boundary.
 *
 * `resolve_referral` closes it: on a market that HAS a creator — which is
 * exactly "Sigma launched this" — the ONLY referrer the AMM honours is the
 * wallet `LaunchReferral` records, and the `referrer` account slot is not read.
 *
 * ── WHY THIS FILE AND NOT tests/big-red.ts OR A NEW ONE ─────────────────────
 * The claim is about ONE OBJECT'S LIFECYCLE: the wallet set at creation is the
 * wallet still paid after graduation. Its first half is already proven here, by
 * these fixtures — `createLaunch`, `setLaunchReferral`, `buy`, `legsOf`,
 * `referralRemaining`. Proving the second half anywhere else would mean the
 * word "SAME" in the founder's spec spans two files, two launch fixtures and
 * two partner keypairs, which makes it a claim about two wallets that happen to
 * be built alike rather than about one wallet that persisted. The spec below
 * therefore carries ONE partner keypair from `set_launch_referral` through a
 * curve buy, graduation, migration and an AMM swap, and asserts the figure
 * against the same `legsOf`/`feeOf` helpers section 1 uses.
 *
 * tests/big-red.ts owns the DEX's UNREFERRED split (creator 50 / LP 20 / Sigma
 * 60) and has no `set_launch_referral` plumbing; tests/gold.ts owns the hook.
 * Neither can state this claim without importing this file's half of it.
 *
 * ── WHY A LOCALNET SPEC AND NOT MORE RUST UNITS ─────────────────────────────
 * `cargo test -p sigma-dex --lib` sweeps every branch of `resolve_referral`
 * over hand-built `AccountInfo`s and pins the seeds check, the owner guards and
 * the fold destinations. It cannot prove that `seed_pool` carried the creator
 * across migration, that the launchpad's PDA is still found and still decodes
 * from the DEX's by-offset reader against the REAL account the launchpad wrote,
 * or that the lamports landed in the partner's DEX fee vault. Those need a
 * validator.
 *
 * ── WHERE THE AMM'S LEGS LAND (review 2026-11-01, DEX H-2) ──────────────────
 * The DEX credits ["fee_vault", recipient] under ITS OWN program id — the
 * partner's for the 10 bps, the creator's for the rest — never a wallet, with
 * the same one-time rent top-up on a fresh vault's first credit. One thing the
 * AMM does NOT share with the curve: a referred pool whose partner VAULT is not
 * on the wire FOLDS the slice to the creator (`resolve_referral` →
 * `find_dex_fee_vault` → None → nobody), where the curve REFUSES
 * (`FeeVaultMissing`). The DEX's `FeeVaultMissing` (6030) is for the creator's
 * own vault, required whenever a non-zero creator cut is owed. The last spec
 * below pins the fold.
 * ══════════════════════════════════════════════════════════════════════════ */
describe("launch referral — the team wallet SURVIVES GRADUATION", () => {
  // ── constants mirrored from programs/sigma-dex/src/constants.rs ───────────
  // The AMM's STANDARD tier. These are the NET numbers: the creator's 50 bps
  // leg already has the 10 bps team-wallet slice carved out of it, so
  // 40 + 10 is the leg and 40 + 10 + 60 + 20 is the whole 1.30% the trader pays.
  const STD_CREATOR_FEE_BPS = 40n; // mirrors sigma-dex::STD_CREATOR_FEE_BPS
  const STD_REFERRAL_FEE_BPS = 10n; // mirrors sigma-dex::STD_REFERRAL_FEE_BPS
  const STD_HOUSE_FEE_BPS = 60n; // mirrors sigma-dex::STD_HOUSE_FEE_BPS
  const STD_LP_FEE_BPS = 20n; // mirrors sigma-dex::STD_LP_FEE_BPS
  const DEX_TOTAL_FEE_BPS = 130n; // mirrors sigma-dex::DEFAULT_FEE_BPS
  const DEX_CONFIG_FEE_BPS = 130; // mirrors sigma-dex::DEFAULT_FEE_BPS
  // local — the creator's WHOLE leg, derived from the two constants above so
  // the identity "kept + delegated == the leg" cannot drift into a third
  // hardcoded number that agrees with neither.
  const CREATOR_LEG_BPS = STD_CREATOR_FEE_BPS + STD_REFERRAL_FEE_BPS;
  // local — one AMM trade, large enough that every leg clears the ~890,880
  // lamport rent floor `fold_sub_rent_fees` tests against. Below it the RENT
  // path, not the fee model, would decide where the slice landed.
  const AMM_IN = BigInt(LAMPORTS_PER_SOL);

  const dex = anchor.workspace.SigmaDex as Program<any>;
  const dexAccount = dex.account as unknown as Fetchable;
  const dexPda = (seeds: (Buffer | Uint8Array)[]) =>
    PublicKey.findProgramAddressSync(seeds, dex.programId)[0];
  const dexConfig = dexPda([seed("config")]);
  const poolPda = (mint: PublicKey) => dexPda([seed("pool"), mint.toBuffer()]);
  const lpMintPda = (mint: PublicKey) => dexPda([seed("lp_mint"), mint.toBuffer()]);
  /** `pool_quote` is REQUIRED and seeds-bound on `swap`; absent means SOL. */
  const poolQuotePda = (mint: PublicKey) => dexPda([seed("pool_quote"), mint.toBuffer()]);

  const bpsOfIn = (b: bigint) => (AMM_IN * b) / BigInt(BPS);

  /** Sigma's DEX treasury, reconciled against whoever owns the singleton. */
  let dexTreasury: PublicKey;

  /** The DEX's `SwapEvent`, decoded with the DEX's own coder. Other programs'
   *  `Program data:` lines in the same transaction carry discriminators this
   *  coder does not know, so the match is by name on whatever decoded. Each
   *  field is read by either spelling: `Program` camel-cases the IDL. */
  function swapEventOf(logs: string[]) {
    const found = logs
      .filter((l) => l.startsWith("Program data: "))
      .map((l) => {
        try {
          return dex.coder.events.decode(l.slice("Program data: ".length));
        } catch {
          return null;
        }
      })
      .find((e) => e?.name?.toLowerCase() === "swapevent");
    assert.ok(found, `SwapEvent was emitted — tail of ${logs.length} log lines:\n${logs.slice(-8).join("\n")}`);
    const d = found!.data as any;
    const f = (snake: string): bigint =>
      big(d[snake] ?? d[snake.replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase())]);
    return {
      creatorFee: f("creator_fee"),
      referralFee: f("referral_fee"),
      houseFee: f("house_fee"),
      lpFee: f("lp_fee"),
    };
  }

  /** graduate → init_pool → migrate, leaving a live Tier-1 pool. Mirrors
   *  tests/big-red.ts's `graduateAndMigrate`; the four Optional quote accounts
   *  are NULL on a SOL market and Anchor's client needs them stated. */
  async function graduateAndMigrate(payer: Keypair, mint: PublicKey) {
    const market = marketPda(mint);
    await launchpad.methods
      .graduate()
      .accountsPartial({
        config: lpConfig,
        market,
        treasury: platformTreasury,
        signer: payer.publicKey,
        marketQuoteVault: null,
        treasuryQuote: null,
        quoteMint: null,
        quoteTokenProgram: null,
      })
      .signers([payer])
      .rpc(TX);

    const pool = poolPda(mint);
    const poolToken = ataOf(mint, pool);
    await dex.methods
      .initPool()
      .accountsPartial({
        config: dexConfig,
        pool,
        tokenMint: mint,
        lpMint: lpMintPda(mint),
        poolToken,
        payer: payer.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([payer])
      .rpc(TX);

    await launchpad.methods
      .migrate()
      .accountsPartial({
        config: lpConfig,
        market,
        mint,
        vault: vaultAuthPda(mint),
        vaultToken: vaultTokenPda(mint),
        dexProgram: dex.programId,
        dexConfig,
        pool,
        poolToken,
        tokenProgram: TOKEN_PROGRAM_ID,
        marketQuoteVault: null,
        poolQuoteVault: null,
        quoteMint: null,
        quoteTokenProgram: null,
        payer: wallet.publicKey,
        systemProgram: SystemProgram.programId,
        treasury: platformTreasury, // Migrate::treasury, appended last (review 2026-11-01)
        // Migrate::creator_handoff, APPENDED LAST (fee sharing, 2026-11-15): the
        // ["creator_handoff", mint] slot — empty unless the creator leg was handed over.
        creatorHandoff: creatorHandoffPda(mint),
      })
      .rpc(TX);
  }

  /** One AMM BUY.
   *
   *  `referrer` is the caller-supplied `referrer` SLOT — the thing a trader
   *  used to be able to choose. `remaining` is where the launchpad's
   *  ["referral", mint] account rides (`referralRemaining`), exactly as it does
   *  on the curve: `swap` gained NO account slot, which is what keeps
   *  `verify:deployed-idl-parity` §B green and every deployed client working. */
  async function ammBuy(
    trader: Keypair,
    mint: PublicKey,
    amountIn: bigint,
    o: { referrer?: PublicKey | null; remaining?: any[] } = {}
  ) {
    const pool = poolPda(mint);
    const userToken = await createAssociatedTokenAccountIdempotent(
      connection, trader, mint, trader.publicKey, TX
    );
    const { creator } = await dexAccount.pool.fetch(pool, "confirmed");
    let b = dex.methods
      .swap(new BN(amountIn.toString()), new BN(0), true)
      .accountsPartial({
        config: dexConfig,
        pool,
        tokenMint: mint,
        poolToken: ataOf(mint, pool),
        user: trader.publicKey,
        userToken,
        treasury: dexTreasury,
        creator,
        referrer: o.referrer ?? null,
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
      });
    // The creator's ["fee_vault", creator] under the DEX id (review 2026-11-01).
    b = b.remainingAccounts([...(o.remaining ?? []), feeVaultMeta(creator, dex.programId)]);
    const sig = await b.signers([trader]).rpc(TX);
    const tx = await connection.getTransaction(sig, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    return { logs: tx?.meta?.logMessages ?? [] };
  }

  /** Every lamport figure one AMM buy moves, measured as DELTAS — the creator's
   *  and the partner's as their DEX FEE VAULTS (review 2026-11-01), net of the
   *  one-time rent top-up a fresh vault's first credit carries (computed from
   *  the balance before and the leg the model says is owed — `creatorOwed` /
   *  `partnerOwed` — so the figure compared is the CUT, exactly). The wallets
   *  are read too, as deltas, to be asserted 0.
   *
   *  ⚠️ THE TRADER'S OWN BALANCE IS DELIBERATELY NOT MEASURED. It moves by the
   *  trade AND by the transaction fee, and mixing the two is how a 5,000-lamport
   *  signature fee gets read as a fee-model difference. Every claim below is
   *  about a RECIPIENT, so every reading is of a recipient. */
  async function measureAmmBuy(
    trader: Keypair,
    mint: PublicKey,
    creator: PublicKey,
    partner: PublicKey,
    o: { referrer?: PublicKey | null; remaining?: any[]; creatorOwed?: bigint; partnerOwed?: bigint } = {}
  ) {
    const pool = poolPda(mint);
    const floor = await rentFloor();
    const creatorVault = vaultOf(creator, dex.programId);
    const partnerVault = vaultOf(partner, dex.programId);
    const snap = async () => ({
      creator: await lamportsOf(creatorVault),
      partner: await lamportsOf(partnerVault),
      creatorWallet: await lamportsOf(creator),
      partnerWallet: await lamportsOf(partner),
      house: await lamportsOf(dexTreasury),
      reserves: big((await dexAccount.pool.fetch(pool, "confirmed")).solReserves),
    });
    const a = await snap();
    const { logs } = await ammBuy(trader, mint, AMM_IN, o);
    const b = await snap();
    const creatorTop = topUpOf(floor, a.creator, o.creatorOwed ?? 0n);
    const partnerTop = topUpOf(floor, a.partner, o.partnerOwed ?? 0n);
    return {
      creator: b.creator - a.creator - creatorTop,
      partner: b.partner - a.partner - partnerTop,
      creatorWallet: b.creatorWallet - a.creatorWallet,
      partnerWallet: b.partnerWallet - a.partnerWallet,
      creatorTop,
      partnerTop,
      house: b.house - a.house,
      reserves: b.reserves - a.reserves,
      event: swapEventOf(logs),
    };
  }

  // ── ONE market, ONE partner keypair, carried end to end ──────────────────
  const creator = Keypair.generate();
  const buyer = Keypair.generate();
  const trader = Keypair.generate();
  /** THE team wallet. Set once, at creation, by `set_launch_referral`, and
   *  never passed to the DEX as a choice — only ever read back out of the PDA. */
  const partner = Keypair.generate();
  /** A wallet the TRADER controls, to nominate on the AMM. This is the attack
   *  the residual allowed: before the fix, this wallet was paid the 10 bps. */
  const attacker = Keypair.generate();
  let mint: PublicKey;
  /** What the curve credited the partner's LAUNCHPAD fee vault — the proof the
   *  curve paid them, and the half the post-graduation readings continue. */
  let curvePaid: bigint;

  before(async () => {
    // The DEX config is a singleton gated on the BPF upgrade authority, claimed
    // only when nobody has — the same shape this file's launchpad `before` uses
    // so several suites can share one validator in a full run.
    if (!(await exists(dexConfig))) {
      await dex.methods
        .initializeConfig(authority.publicKey, Keypair.generate().publicKey, DEX_CONFIG_FEE_BPS)
        .accountsPartial({ config: dexConfig, payer: wallet.publicKey, systemProgram: SystemProgram.programId })
        .rpc(TX);
    }
    // Follow whoever owns it. Every house figure below is a delta on THIS
    // address, so reading it is not optional.
    dexTreasury = (await dexAccount.config.fetch(dexConfig, "confirmed")).treasury;

    await fund(creator.publicKey, 5);
    await fund(buyer.publicKey, 400);
    await fund(trader.publicKey, 20);
    // Both wallets funded to a KNOWN balance so "not one lamport reached it"
    // is a figure, not an inference. (Payability no longer depends on it: the
    // legs go to fee vaults, topped up to rent on first credit — the sub-rent
    // fold to House, `fold_sub_rent_fees`, now applies only to a Tier 2 pool's
    // per-trade referrer, which this Sigma-launched pool never has.)
    await fund(partner.publicKey, 1);
    await fund(attacker.publicKey, 1);

    mint = await createLaunch(creator);
    await setLaunchReferral(creator, mint, partner.publicKey);
    await waitPastSnipeWindow(mint);
  });

  it("the CURVE pays the recorded team wallet's LAUNCHPAD fee vault 0.10% — the half this spec starts from; the wallet itself does not move", async () => {
    const floor = await rentFloor();
    const partnerVault = vaultOf(partner.publicKey);
    const wallet0 = await lamportsOf(partner.publicKey);
    const before = await lamportsOf(partnerVault);
    const solIn = sol(10);
    await buy(buyer, mint, solIn, { remaining: referralRemaining(mint, partner.publicKey) });
    const legs = legsOf(feeOf(big(solIn)));
    curvePaid = (await lamportsOf(partnerVault)) - before - topUpOf(floor, before, legs.referral);
    assert.equal(curvePaid, legs.referral, "the launchpad paid the partner's vault the 0.10% slice of the creator's leg");
    assert.isTrue(curvePaid > 0n, "a zero reading would make every 'SAME wallet' claim below vacuous");
    assert.equal(await lamportsOf(partner.publicKey), wallet0, "the wallet is not credited: the slice waits in ['fee_vault', partner] under the LAUNCHPAD id");
  });

  it("graduate → init_pool → migrate: the pool records the creator, and the ['referral', mint] account OUTLIVES the curve", async () => {
    for (let i = 0; i < 40; i++) {
      const m = await lpAccount.market.fetch(marketPda(mint), "confirmed");
      if (big(m.realSolReserves) >= big((await lpAccount.config.fetch(lpConfig, "confirmed")).graduationSolThreshold)) break;
      await buy(buyer, mint, sol(10), { remaining: referralRemaining(mint, partner.publicKey) });
    }
    await graduateAndMigrate(buyer, mint);

    const p = await dexAccount.pool.fetch(poolPda(mint), "confirmed");
    assert.isTrue(p.graduated, "the pool is live, so it prices at TIER 1");
    assert.isFalse(p.largeCap, "the stored flag is inert and never set; the tier is computed from the reserves, and a fresh pool (≈411 SOL of cap against a 170,455 SOL line) is STANDARD — the LARGE tier's referral is 0 bps");
    assert.equal(
      p.creator.toBase58(), creator.publicKey.toBase58(),
      "seed_pool recorded the real creator — which is what makes this a SIGMA-LAUNCHED market, " +
        "the only kind whose referrer the AMM pins"
    );
    // ⚠️ THE WHOLE MECHANISM RESTS ON THIS ACCOUNT STILL EXISTING. The
    // launchpad has no close and no setter for it, and graduation does not
    // touch it — so the AMM can keep reading the same bytes the curve read.
    assert.isTrue(await exists(referralPda(mint)), "['referral', mint] survived graduation");
  });

  it("THE FOUNDER'S SPEC: the SAME wallet is paid 0.10% on the AMM after graduation — into its DEX fee vault ['fee_vault', partner] under the DEX id (review 2026-11-01); the wallet itself does not move", async () => {
    const m = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      remaining: referralRemaining(mint, partner.publicKey, dex.programId),
      creatorOwed: bpsOfIn(STD_CREATOR_FEE_BPS),
      partnerOwed: bpsOfIn(STD_REFERRAL_FEE_BPS),
    });
    assert.equal(
      m.partner, bpsOfIn(STD_REFERRAL_FEE_BPS),
      `the team wallet's DEX vault was paid ${m.partner} on the AMM where its slice is ${bpsOfIn(STD_REFERRAL_FEE_BPS)}. ` +
        "This is the same keypair set_launch_referral recorded at creation and the curve paid above — " +
        "the delegation survived graduation or it did not."
    );
    assert.equal(m.partnerWallet, 0n, "the partner's WALLET is not credited on the AMM either (DEX review H-2)");
    assert.equal(m.creatorWallet, 0n, "nor the creator's");
    assert.equal(m.event.referralFee, bpsOfIn(STD_REFERRAL_FEE_BPS), "SwapEvent.referral_fee reports it");
    assert.equal(m.creator, bpsOfIn(STD_CREATOR_FEE_BPS), "the delegating creator nets 0.40%, into the creator's DEX fee vault");
    // The identity the model rests on, measured from three independent readings.
    assert.equal(
      m.creator + m.partner, bpsOfIn(CREATOR_LEG_BPS),
      "the creator's leg is CONSERVED across the AMM: kept + delegated == the whole 0.50%"
    );
    // Sigma's leg never moves with a delegation, in either direction.
    assert.equal(m.house, bpsOfIn(STD_HOUSE_FEE_BPS), "Sigma takes exactly its own 0.60%, not 0.70%");
    assert.equal(m.event.lpFee, bpsOfIn(STD_LP_FEE_BPS), "the LPs keep exactly 0.20%");
    const e = m.event;
    assert.equal(
      e.creatorFee + e.referralFee + e.houseFee + e.lpFee, bpsOfIn(DEX_TOTAL_FEE_BPS),
      "the four legs are the WHOLE 1.30% — the slice is carved out of it, never charged on top"
    );
  });

  it("THE FOUNDER'S SPEC: a swap supplying a DIFFERENT referrer still pays the ORIGINAL team wallet", async () => {
    // THE RESIDUAL, AS A MEASUREMENT. The trader nominates a wallet they
    // control in the `referrer` slot — the exact move that used to capture the
    // creator's 10 bps on every post-graduation trade. The slot is no longer
    // read on a market that has a creator.
    const atk0 = await lamportsOf(attacker.publicKey);
    const atkVault0 = await lamportsOf(vaultOf(attacker.publicKey, dex.programId));
    const m = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      referrer: attacker.publicKey,
      remaining: referralRemaining(mint, partner.publicKey, dex.programId),
      creatorOwed: bpsOfIn(STD_CREATOR_FEE_BPS),
      partnerOwed: bpsOfIn(STD_REFERRAL_FEE_BPS),
    });
    assert.equal(
      await lamportsOf(attacker.publicKey), atk0,
      "the caller's nominee was paid NOTHING — not one lamport reached the wallet the trader named"
    );
    assert.equal(await lamportsOf(vaultOf(attacker.publicKey, dex.programId)), atkVault0, "nor the nominee's own fee vault");
    assert.equal(
      m.partner, bpsOfIn(STD_REFERRAL_FEE_BPS),
      "and the ORIGINAL team wallet's vault was paid its 0.10% anyway: the AMM honours the wallet " +
        "LaunchReferral records, not the wallet the caller nominates"
    );
    assert.equal(m.partnerWallet, 0n, "the partner's wallet itself untouched");
    assert.equal(m.creator, bpsOfIn(STD_CREATOR_FEE_BPS), "the creator still nets 0.40%");
    assert.equal(m.house, bpsOfIn(STD_HOUSE_FEE_BPS), "and Sigma still exactly 0.60%");
  });

  it("the nominee's own DEX fee vault in the `referrer` slot is not the team's either: the slot may CARRY the recorded wallet's vault, never CHOOSE one — the partner's vault is paid, the nominee's untouched", async () => {
    // `resolve_referral` reads the slot as one of two places the RECORDED
    // wallet's ["fee_vault", team] may ride (`find_dex_fee_vault`'s `.filter`
    // on the key). A different vault there fails that one test and the
    // remaining accounts are searched for the right key instead.
    const atkVault = vaultOf(attacker.publicKey, dex.programId);
    const atkVault0 = await lamportsOf(atkVault);
    const m = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      referrer: atkVault,
      remaining: referralRemaining(mint, partner.publicKey, dex.programId),
      creatorOwed: bpsOfIn(STD_CREATOR_FEE_BPS),
      partnerOwed: bpsOfIn(STD_REFERRAL_FEE_BPS),
    });
    assert.equal(await lamportsOf(atkVault), atkVault0, "a stranger's vault in the slot is not paid");
    assert.equal(m.partner, bpsOfIn(STD_REFERRAL_FEE_BPS), "the recorded wallet's vault, found in the remaining accounts, is");
    assert.equal(m.creator, bpsOfIn(STD_CREATOR_FEE_BPS));
  });

  it("the app's shape: the recorded wallet's DEX vault in the NAMED `referrer` slot, ['referral', mint] in the remaining accounts — the same figures", async () => {
    const m = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      referrer: vaultOf(partner.publicKey, dex.programId),
      remaining: [{ pubkey: referralPda(mint), isSigner: false, isWritable: false }],
      creatorOwed: bpsOfIn(STD_CREATOR_FEE_BPS),
      partnerOwed: bpsOfIn(STD_REFERRAL_FEE_BPS),
    });
    assert.equal(m.partner, bpsOfIn(STD_REFERRAL_FEE_BPS), "paid through the named slot");
    assert.equal(m.partnerWallet, 0n);
    assert.equal(m.creator, bpsOfIn(STD_CREATOR_FEE_BPS));
    assert.equal(m.event.referralFee, bpsOfIn(STD_REFERRAL_FEE_BPS));
  });

  it("a nominee passed with NO ['referral', mint] account pays the CREATOR's vault, never the caller", async () => {
    // The other half of the same claim, and the reason omission is not an
    // attack. A caller CAN force the no-referrer branch by withholding the PDA
    // — the account's existence is the entire flag, so there is no proof of
    // absence to demand. What that buys them is nothing: the 10 bps goes to the
    // CREATOR, the leg it was carved from, and the trader pays the same 1.30%.
    const atk0 = await lamportsOf(attacker.publicKey);
    const m = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      referrer: attacker.publicKey,
      creatorOwed: bpsOfIn(CREATOR_LEG_BPS),
    });
    assert.equal(await lamportsOf(attacker.publicKey), atk0, "the nominee gained nothing");
    assert.equal(m.partner, 0n, "the partner's vault was not paid on this trade");
    assert.equal(m.partnerWallet, 0n, "nor their wallet");
    assert.equal(
      m.creator, bpsOfIn(CREATOR_LEG_BPS),
      "the 10 bps went to the CREATOR's vault — their FULL 0.50% leg. Withholding the account is a " +
        "creator-versus-partner question, not a discount and not a theft."
    );
    assert.equal(m.event.referralFee, 0n, "nobody was paid a referral slice");
    assert.equal(m.house, bpsOfIn(STD_HOUSE_FEE_BPS), "Sigma is untouched by the omission — still exactly 0.60%");
    assert.equal(m.event.lpFee, bpsOfIn(STD_LP_FEE_BPS), "so are the LPs");
    const e = m.event;
    assert.equal(
      e.creatorFee + e.referralFee + e.houseFee + e.lpFee, bpsOfIn(DEX_TOTAL_FEE_BPS),
      "THE TEST THAT MAKES OMISSION SAFE: the trader's total is the same 1.30% either way, so " +
        "forcing this branch can never pay the caller more"
    );
  });

  it("the pool's own share is identical in all three referrer states", async () => {
    // The LP leg and the reserves cannot tell the cases apart — if they could,
    // the slice would be coming from, or going to, somewhere other than the
    // creator's 0.50%.
    const referred = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      remaining: referralRemaining(mint, partner.publicKey, dex.programId),
    });
    const nominated = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      referrer: attacker.publicKey,
      remaining: referralRemaining(mint, partner.publicKey, dex.programId),
    });
    const withheld = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      referrer: attacker.publicKey,
    });
    assert.equal(referred.reserves, nominated.reserves, "a nomination cannot move the pool's share");
    assert.equal(referred.reserves, withheld.reserves, "nor can withholding the config");
    assert.equal(referred.event.lpFee, withheld.event.lpFee, "the LP leg is the 0.20% constant in every state");
    assert.equal(referred.house, withheld.house, "and so is Sigma's 0.60%");
  });

  it("HALF-PRESENT ON THE AMM FOLDS, WHERE THE CURVE REFUSES: ['referral', mint] without the partner's DEX vault pays the creator's vault the whole 0.50% (resolve_referral → find_dex_fee_vault → None → nobody); the partner's launchpad vault is not the DEX's", async () => {
    // On the curve the same half-present call is `FeeVaultMissing` (§2). The
    // DEX keeps the pre-review fold for the LEGACY partner leg: omission pays
    // the creator MORE and the caller nothing, so it cannot pay the caller.
    // The DEX's `FeeVaultMissing` (6030) is reserved for the CREATOR's vault,
    // required whenever a non-zero creator cut is owed — pinned second.
    const configOnly = [{ pubkey: referralPda(mint), isSigner: false, isWritable: false }];
    const m = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      remaining: configOnly,
      creatorOwed: bpsOfIn(CREATOR_LEG_BPS),
    });
    assert.equal(m.partner, 0n, "the partner's DEX vault received nothing");
    assert.equal(m.partnerWallet, 0n, "nor their wallet");
    assert.equal(m.creator, bpsOfIn(CREATOR_LEG_BPS), "the slice folded into the creator's leg — all 0.50% into the creator's DEX vault");
    assert.equal(m.event.referralFee, 0n, "SwapEvent.referral_fee says nobody was paid a slice");
    assert.equal(m.house, bpsOfIn(STD_HOUSE_FEE_BPS), "Sigma untouched by the fold");
    // The partner's LAUNCHPAD vault — the one the curve paid — on the wire is
    // not the DEX's vault: a different program id derives a different key, so
    // this is the same fold, not a payment through the wrong venue's PDA.
    const lpVault0 = await lamportsOf(vaultOf(partner.publicKey));
    const m2 = await measureAmmBuy(trader, mint, creator.publicKey, partner.publicKey, {
      remaining: referralRemaining(mint, partner.publicKey), // the LAUNCHPAD id's vault
      creatorOwed: bpsOfIn(CREATOR_LEG_BPS),
    });
    assert.equal(await lamportsOf(vaultOf(partner.publicKey)), lpVault0, "the launchpad-id vault is not credited by the DEX");
    assert.equal(m2.partner, 0n);
    assert.equal(m2.creator, bpsOfIn(CREATOR_LEG_BPS), "folded again");
    // And the CREATOR's DEX vault is REQUIRED (FeeVaultMissing, 6030): the
    // only remaining account below is the partner's, so the creator cut has
    // nowhere to go and the swap is refused rather than folded.
    const pool = poolPda(mint);
    const userToken = ataOf(mint, trader.publicKey);
    const p = await dexAccount.pool.fetch(pool, "confirmed");
    const bare = () => dex.methods
      .swap(new BN(AMM_IN.toString()), new BN(0), true)
      .accountsPartial({
        config: dexConfig, pool, tokenMint: mint, poolToken: ataOf(mint, pool), user: trader.publicKey, userToken,
        treasury: dexTreasury, creator: p.creator, referrer: null, tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId, poolQuote: poolQuotePda(mint), poolQuoteVault: null, quoteMint: null,
        userQuote: null, treasuryQuote: null, creatorQuote: null, referrerQuote: null, quoteTokenProgram: null,
      })
      .remainingAccounts(referralRemaining(mint, partner.publicKey, dex.programId))
      .signers([trader]);
    await expectFail(bare().rpc(TX), "FeeVaultMissing", "the creator's DEX fee vault is not on the wire");
    await expectFail(bare().rpc(TX), "6030");
  });
});
