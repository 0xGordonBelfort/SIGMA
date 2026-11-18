// What every fee sharing surface reads before it renders or asks for a
// signature — one batched RPC round trip, decoded, with the reasons a create
// would be refused attached.
//
// ISOMORPHIC (`@solana/web3.js` only): the hook (useSigma.readFeeSharing), a
// per-mint read route and the localnet suite read through this one function
// so they cannot disagree about whether a market is shared, whether its list
// is locked, or what a distribution would pay.
//
// THE HOUSE RULE THIS SERVES: nothing is paid for a dead end. Every refusal
// the three programs would raise AFTER a signature — the market is a pair
// market, Big Red is on, the config already exists, the list is locked, a
// shareholder wallet is unfunded — is decided here, from the chain, BEFORE
// the wallet prompt. RPC failures THROW (the caller decides whether that is
// a 503 or a TxError); everything else is a result the screen renders.

import { PublicKey, SystemProgram, type Connection } from "@solana/web3.js";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import {
  CREATOR_HANDOFF_ACCOUNT_SIZE,
  NATIVE_QUOTE_LOCK_ACCOUNT_SIZE,
  SIGMA_PROGRAM_ID,
  decodeBigRedStateAccount,
  decodeLaunchSplitAccount,
  deriveBigRedState,
  deriveLaunchSplit,
  deriveSigmaMarket,
  deriveSigmaQuoteConfig,
  isSigmaConfigured,
} from "@/lib/solana/programs";
import { FEE_SHARING_UNAVAILABLE_COPY, SHARE_BPS_TOTAL, SHARING_CONFIG_SPACE } from "./constants";
import { decodeSharingConfigAccount, type SharingConfigSnapshot } from "./decode";
import {
  SIGMA_FEE_SHARING_PROGRAM_ID,
  feeSharingAddresses,
  isFeeSharingProgramConfigured,
  type FeeSharingAddresses,
} from "./pda";
import type { ValidShareholder } from "./validate";

/** Why `create_fee_sharing_config` cannot be sent for this market — each one
 *  a refusal some program would raise after the signature, read off the chain
 *  before it. In the order they are checked. */
export type FeeSharingCreateBlocker =
  /** The fee program id is unset for this cluster. */
  | "NOT_CONFIGURED"
  /** The launchpad or DEX program id is unset; the create names both. */
  | "VENUES_NOT_CONFIGURED"
  /** The fee program id is set but no executable program lives there. */
  | "PROGRAM_NOT_DEPLOYED"
  | "MARKET_NOT_FOUND"
  /** A config already exists for this mint: the create is one-shot. Decided
   *  by WHO OWNS the account at the config's address (the fee program), never
   *  by whether the address merely holds lamports. */
  | "ALREADY_CREATED"
  /** The market predates Big Red's state account, which carries the flag. */
  | "BIG_RED_STATE_MISSING"
  /** A legacy market with no split record: the handover requires one. */
  | "NO_SPLIT"
  /** A pair (quote-asset) market: its creator leg is paid in the pair asset,
   *  which a lamport config cannot hold (HandoffQuoteMarket, 6118). */
  | "PAIR_MARKET"
  /** Big Red is enabled: it redirects the dev share, and the handover takes
   *  the whole leg (HandoffBigRedEnabled, 6117). Disable it first. */
  | "BIG_RED_ENABLED";

/** The sentence for a blocker — shared by the hook's refusals and the share
 *  screen's disabled state so both say the same thing. */
export function describeFeeSharingCreateBlocker(b: FeeSharingCreateBlocker): string {
  switch (b) {
    case "NOT_CONFIGURED":
      // Plain on purpose: this sentence reaches creators, and an env-var name
      // tells them nothing they can act on.
      return FEE_SHARING_UNAVAILABLE_COPY;
    case "VENUES_NOT_CONFIGURED":
      return "The Sigma launchpad and DEX program ids are not both configured in this environment, so creator fees cannot be shared here.";
    case "PROGRAM_NOT_DEPLOYED":
      return "The fee sharing program is not deployed on this cluster yet, so creator fees cannot be shared here.";
    case "MARKET_NOT_FOUND":
      return "No on-chain market exists for this mint.";
    case "ALREADY_CREATED":
      return "This launch already has a fee sharing config.";
    case "BIG_RED_STATE_MISSING":
      return "This launch predates the account fee sharing is recorded in, so its creator fees cannot be shared.";
    case "NO_SPLIT":
      return "This launch has no fee split record on chain, so its creator fees cannot be shared.";
    case "PAIR_MARKET":
      return "This launch trades against a pair asset and pays its creator fees in that asset, so they cannot be shared through a fee sharing config.";
    case "BIG_RED_ENABLED":
      return "Big Red is enabled on this launch. Disable it first — fee sharing takes the whole creator fee, and Big Red cannot be turned on again afterwards.";
  }
}

/** The chain's view of one market's fee sharing. */
export interface FeeSharingView {
  mint: PublicKey;
  /** Null only when the fee program id is unset (nothing can be derived). */
  addresses: FeeSharingAddresses | null;
  /** `Market.creator` — the only wallet that may create the config. Null
   *  when the market could not be read. */
  marketCreator: PublicKey | null;
  /** The decoded config, or null when none exists yet. */
  config: SharingConfigSnapshot | null;
  /** The launchpad's flag (BigRedState's sentinel): the market's whole
   *  creator leg is paid to the config. True from the create onwards. */
  handedOver: boolean;
  /** The share list has been written and can never change. */
  locked: boolean;
  /** Empty ⇔ the market's creator can send the create right now. */
  createBlockers: FeeSharingCreateBlocker[];
  /** Lamports the creator pays for the create beyond the network fee: the
   *  config's rent, the handoff record's, the SOL lock's (unless the launch
   *  already has one) and whatever tops both venue vaults up to their rent
   *  floor. 0n when it cannot be computed. */
  createCostLamports: bigint;
  /** What a distribution would work with, in lamports. Null until a config
   *  exists. */
  balances: {
    /** Above the rent floor of the launchpad's ["fee_vault", config]. */
    launchpadVault: bigint;
    /** Above the rent floor of the DEX's ["fee_vault", config]. */
    dexVault: bigint;
    /** Already swept into the config: above its own rent floor and earmarks. */
    config: bigint;
    /** The sum of the three — what `distribute_creator_fees_v2` would divide. */
    distributable: bigint;
    /** True when `distributable` is rounding dust: every shareholder's floored
     *  share of it is 0 lamports (`splitsToNothing`), so a distribution would
     *  divide it into nothing and leave it where it is. A round always leaves
     *  up to (shareholders − 1) such lamports in the config. */
    belowSplit: boolean;
    /** Earmarked for shareholders a past distribution could not pay; paid to
     *  them, and only them, the first time they can be. */
    owed: bigint;
  } | null;
  /** Rent-exempt minimum of a dataless account (a venue fee vault, a wallet). */
  walletRentFloor: bigint;
}

const above = (lamports: number | undefined, floor: bigint): bigint => {
  const l = BigInt(lamports ?? 0);
  return l > floor ? l - floor : 0n;
};

/**
 * Read one market's fee sharing state. One `getMultipleAccountsInfo` plus two
 * rent lookups; throws on an RPC failure.
 */
export async function readFeeSharingView(connection: Connection, mint: PublicKey): Promise<FeeSharingView> {
  const empty: FeeSharingView = {
    mint,
    addresses: null,
    marketCreator: null,
    config: null,
    handedOver: false,
    locked: false,
    createBlockers: ["NOT_CONFIGURED"],
    createCostLamports: 0n,
    balances: null,
    walletRentFloor: 0n,
  };
  if (!isFeeSharingProgramConfigured()) return empty;
  if (!isSigmaConfigured() || !isDexConfigured()) {
    return { ...empty, createBlockers: ["VENUES_NOT_CONFIGURED"] };
  }

  const addresses = feeSharingAddresses(mint);
  const [infos, rent0, rentConfig] = await Promise.all([
    connection.getMultipleAccountsInfo(
      [
        addresses.config,
        deriveSigmaMarket(mint)[0],
        deriveBigRedState(mint)[0],
        deriveLaunchSplit(mint)[0],
        deriveSigmaQuoteConfig(mint)[0],
        addresses.launchpadFeeVault,
        addresses.dexFeeVault,
        SIGMA_FEE_SHARING_PROGRAM_ID,
        addresses.quoteLock,
      ],
      "confirmed"
    ),
    connection.getMinimumBalanceForRentExemption(0, "confirmed").then(BigInt),
    connection.getMinimumBalanceForRentExemption(SHARING_CONFIG_SPACE, "confirmed").then(BigInt),
  ]);
  const [configAcc, marketAcc, stateAcc, splitAcc, quoteAcc, lpVaultAcc, dexVaultAcc, programAcc, lockAcc] = infos;

  // Owner checks before every decode: a same-sized stranger at a derived
  // address cannot exist, but a decode that does not ask is one refactor away
  // from trusting bytes it should not.
  const config =
    configAcc && configAcc.owner.equals(SIGMA_FEE_SHARING_PROGRAM_ID) ? decodeSharingConfigAccount(configAcc.data) : null;
  const market = marketAcc && marketAcc.owner.equals(SIGMA_PROGRAM_ID) ? decodeMarketAccount(marketAcc.data) : null;
  const state = stateAcc && stateAcc.owner.equals(SIGMA_PROGRAM_ID) ? decodeBigRedStateAccount(stateAcc.data) : null;
  const split = splitAcc && splitAcc.owner.equals(SIGMA_PROGRAM_ID) ? decodeLaunchSplitAccount(splitAcc.data) : null;

  const createBlockers: FeeSharingCreateBlocker[] = [];
  if (!programAcc || !programAcc.executable) createBlockers.push("PROGRAM_NOT_DEPLOYED");
  if (!market) createBlockers.push("MARKET_NOT_FOUND");
  // "Already created" is a fact about OWNERSHIP, not about lamports. The
  // config's address is public (["sharing-config", mint]), so anyone can send
  // SOL to it before the creator acts; that leaves a System-owned, dataless
  // account, which Anchor's `init` accepts — it tops the balance up to rent,
  // then allocates and assigns. Reading that as a config would let a stranger
  // lock a launch out of fee sharing in this client for the price of a rent
  // deposit. Only an account the FEE PROGRAM owns blocks a second create: one
  // that decodes (its discriminator) is the config, and one that does not
  // still blocks, because `init` cannot take an account it already owns.
  const configOwned = !!configAcc && configAcc.owner.equals(SIGMA_FEE_SHARING_PROGRAM_ID);
  if (configOwned || state?.handedOver) createBlockers.push("ALREADY_CREATED");
  if (market && !state) createBlockers.push("BIG_RED_STATE_MISSING");
  if (market && !split) createBlockers.push("NO_SPLIT");
  // ABSENCE of the QuoteConfig is a SOL market — the program's own probe.
  if (quoteAcc && quoteAcc.data.length > 0) createBlockers.push("PAIR_MARKET");
  if (state && !state.handedOver && state.enabled) createBlockers.push("BIG_RED_ENABLED");

  // Rent is linear in the account's size, so the record's follows from the
  // two figures already fetched — no third lookup.
  const perByte = (rentConfig - rent0) / BigInt(SHARING_CONFIG_SPACE);
  const handoffRent = rent0 + perByte * BigInt(CREATOR_HANDOFF_ACCOUNT_SIZE);
  const topUp = (acc: { lamports: number } | null | undefined): bigint => {
    const l = BigInt(acc?.lamports ?? 0);
    return l < rent0 ? rent0 - l : 0n;
  };
  // Lamports already sitting at a not-yet-created config address count
  // towards its rent: `init` transfers only the shortfall.
  const prefunded = configAcc && !configOwned ? BigInt(configAcc.lamports) : 0n;
  const configRentDue = rentConfig > prefunded ? rentConfig - prefunded : 0n;
  // The SOL lock at ["quote_vault", mint]. A launch that already has one (a
  // Zero Capital launch is born with it) pays nothing: the handover accepts
  // it as it stands. Otherwise the creator pays its rent, less anything a
  // stranger already sent to that public address — the program keeps a gift
  // as part of the rent and transfers only the shortfall.
  const lockRent = rent0 + perByte * BigInt(NATIVE_QUOTE_LOCK_ACCOUNT_SIZE);
  const lockExists = !!lockAcc && lockAcc.owner.equals(SIGMA_PROGRAM_ID);
  const lockGift = lockAcc ? BigInt(lockAcc.lamports) : 0n;
  const lockRentDue = lockExists || lockGift >= lockRent ? 0n : lockRent - lockGift;
  const createCostLamports = configRentDue + handoffRent + lockRentDue + topUp(lpVaultAcc) + topUp(dexVaultAcc);

  let balances: FeeSharingView["balances"] = null;
  if (config && configAcc) {
    const owed = config.owed.reduce((a, b) => a + b, 0n);
    const held = above(configAcc.lamports, rentConfig);
    const inConfig = held > owed ? held - owed : 0n;
    const launchpadVault = above(lpVaultAcc?.lamports, rent0);
    const dexVault = above(dexVaultAcc?.lamports, rent0);
    balances = {
      launchpadVault,
      dexVault,
      config: inConfig,
      distributable: launchpadVault + dexVault + inConfig,
      belowSplit: splitsToNothing(launchpadVault + dexVault + inConfig, config.shareholders),
      owed,
    };
  }

  return {
    mint,
    addresses,
    marketCreator: market ? new PublicKey(market.creator) : null,
    config,
    handedOver: !!state?.handedOver,
    locked: !!config?.adminRevoked,
    createBlockers,
    createCostLamports,
    balances,
    walletRentFloor: rent0,
  };
}

/**
 * True when a distribution of `distributable` would give EVERY shareholder 0
 * lamports of new money — math.rs `share_of` (`distributable × share_bps /
 * 10_000`, floored) is 0 for each share, so `dues` adds nothing to any
 * earmark and all of it stays in the config as dust. Zero counts as nothing
 * too. Pure: the panel and the hook judge "too small to split" with it, and
 * never as a fault of any wallet.
 */
export function splitsToNothing(distributable: bigint, shareholders: readonly { shareBps: number }[]): boolean {
  return shareholders.every((s) => (distributable * BigInt(s.shareBps)) / BigInt(SHARE_BPS_TOTAL) === 0n);
}

/** The smallest amount `formatFeeSol` prints with the usual four decimals. */
const FEE_SOL_FOUR_DECIMALS = 100_000n; // 0.0001 SOL

/**
 * Lamports as SOL for the fee sharing figures. From 0.0001 SOL up it reads
 * exactly like `formatSol` (four decimals, truncated, trailing zeros
 * dropped). Below that — a real payout of a few tens of thousands of
 * lamports, or rounding dust — it keeps three significant digits instead of
 * collapsing to "<0.0001 SOL": 66,782 lamports → "0.0000668 SOL", 1 lamport →
 * "0.000000001 SOL".
 */
export function formatFeeSol(lamports: bigint): string {
  const negative = lamports < 0n;
  const abs = negative ? -lamports : lamports;
  const sign = negative ? "-" : "";
  if (abs === 0n) return "0 SOL";
  if (abs < FEE_SOL_FOUR_DECIMALS) {
    const digits = abs.toString().length; // 1..5
    const step = digits > 3 ? 10n ** BigInt(digits - 3) : 1n;
    const rounded = ((abs + step / 2n) / step) * step;
    if (rounded < FEE_SOL_FOUR_DECIMALS) {
      const decimals = 9 - (digits - 3 > 0 ? digits - 3 : 0);
      const frac = rounded.toString().padStart(9, "0").slice(0, decimals).replace(/0+$/, "");
      return `${sign}0.${frac} SOL`;
    }
    // 99,950+ lamports round up to the four-decimal floor itself.
    return `${sign}0.0001 SOL`;
  }
  const whole = abs / 1_000_000_000n;
  const frac = (abs % 1_000_000_000n).toString().padStart(9, "0").slice(0, 4).replace(/0+$/, "");
  return `${sign}${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""} SOL`;
}

/** One shareholder the lock would be refused for, and why. */
export interface ShareholderWalletRefusal {
  /** Row in the list. */
  index: number;
  address: string;
  reason: "MISSING" | "NOT_SYSTEM_OWNED" | "EXECUTABLE" | "BELOW_RENT";
  message: string;
}

/**
 * The lock's on-chain account rule, read before the prompt: every new
 * shareholder must ALREADY be a funded wallet — System-owned, not executable,
 * holding at least the rent-exempt minimum for its size
 * (ShareholderNotFundedWallet, 6009). Empty ⇔ every wallet qualifies.
 *
 * It is a rule about the wallet's state when the lock lands, so a wallet can
 * still be emptied between this read and the transaction; the program then
 * refuses the whole lock and nothing is written.
 */
export async function findUnfundedShareholders(
  connection: Connection,
  shareholders: readonly ValidShareholder[]
): Promise<ShareholderWalletRefusal[]> {
  const infos = await connection.getMultipleAccountsInfo(
    shareholders.map((s) => s.address),
    "confirmed"
  );
  // Almost every wallet is dataless; the odd System-owned account that carries
  // data (a nonce account) needs its own, larger, minimum.
  const rentBySize = new Map<number, bigint>();
  for (const info of infos) {
    const size = info?.data.length ?? 0;
    if (!rentBySize.has(size)) {
      rentBySize.set(size, BigInt(await connection.getMinimumBalanceForRentExemption(size, "confirmed")));
    }
  }
  const refusals: ShareholderWalletRefusal[] = [];
  shareholders.forEach((s, index) => {
    const info = infos[index];
    const address = s.address.toBase58();
    const n = index + 1;
    const refuse = (reason: ShareholderWalletRefusal["reason"], message: string) =>
      refusals.push({ index, address, reason, message });
    if (!info) {
      refuse(
        "MISSING",
        `Shareholder ${n} (${address}) is a wallet that does not exist on chain yet. It needs a first deposit before it can be given a share.`
      );
    } else if (info.executable) {
      refuse("EXECUTABLE", `Shareholder ${n} (${address}) is a program, not a wallet.`);
    } else if (!info.owner.equals(SystemProgram.programId)) {
      refuse(
        "NOT_SYSTEM_OWNED",
        `Shareholder ${n} (${address}) is an account owned by a program (a token account, for example), not a wallet. Use the recipient's main wallet address.`
      );
    } else if (BigInt(info.lamports) < (rentBySize.get(info.data.length) ?? 0n)) {
      refuse(
        "BELOW_RENT",
        `Shareholder ${n} (${address}) holds less than the network's minimum balance. It needs a small deposit before it can be given a share.`
      );
    }
  });
  return refusals;
}

/* ── What a distribution WOULD do, and what one DID ───────────────────── */

/** One shareholder in a distribution preview, in the config's order. */
export interface DistributionPreviewEntry {
  address: PublicKey;
  /** Its earmark plus its floored share of what is distributable. */
  due: bigint;
  /** The program's `is_payable`, on the wallet as it reads right now. */
  payable: boolean;
}

/** What `distribute_creator_fees_v2` would do if it landed now. */
export interface DistributionPreview {
  entries: DistributionPreviewEntry[];
  /** Lamports that would leave the config, and to how many wallets. */
  wouldPay: bigint;
  wouldPayWallets: number;
  /** Lamports that would stay earmarked for wallets that cannot be paid. */
  wouldHold: bigint;
  /** The new money is rounding dust (`splitsToNothing`): no shareholder's
   *  share of it reaches 1 lamport, so a round adds nothing to anyone. When
   *  nothing is held either, "nothing payable" means "too small to split",
   *  never "the wallets cannot receive it". */
  belowSplit: boolean;
}

/**
 * Mirror of the distribution's ledger (math.rs `dues` / `is_payable` /
 * `ledger_step`), read before the prompt so a press that would pay NOBODY is
 * refused rather than sent: the program does not fail such a call — it
 * earmarks every cut and returns Ok — so without this the caller pays a
 * network fee for nothing and is told it worked.
 *
 * A wallet is payable when it is System-owned, not executable, and would hold
 * at least the rent-exempt minimum for its size after the credit; an address
 * with no account reads as System-owned and empty, exactly as the program
 * sees it. One `getMultipleAccountsInfo`; throws on an RPC failure. Null when
 * the view has no config.
 */
export async function previewDistribution(connection: Connection, view: FeeSharingView): Promise<DistributionPreview | null> {
  if (!view.config || !view.balances) return null;
  const { shareholders, owed } = view.config;
  const infos = await connection.getMultipleAccountsInfo(
    shareholders.map((s) => s.address),
    "confirmed"
  );
  const rentBySize = new Map<number, bigint>([[0, view.walletRentFloor]]);
  for (const info of infos) {
    const size = info?.data.length ?? 0;
    if (!rentBySize.has(size)) {
      rentBySize.set(size, BigInt(await connection.getMinimumBalanceForRentExemption(size, "confirmed")));
    }
  }
  const distributable = view.balances.distributable;
  const entries: DistributionPreviewEntry[] = shareholders.map((s, i) => {
    const info = infos[i];
    const due = (owed[i] ?? 0n) + (distributable * BigInt(s.shareBps)) / BigInt(SHARE_BPS_TOTAL);
    const systemOwned = !info || info.owner.equals(SystemProgram.programId);
    const lamports = BigInt(info?.lamports ?? 0);
    const rentMin = rentBySize.get(info?.data.length ?? 0) ?? view.walletRentFloor;
    const payable = systemOwned && !info?.executable && lamports + due >= rentMin;
    return { address: s.address, due, payable };
  });
  const paid = entries.filter((e) => e.payable && e.due > 0n);
  return {
    entries,
    wouldPay: paid.reduce((a, e) => a + e.due, 0n),
    wouldPayWallets: paid.length,
    wouldHold: entries.filter((e) => !e.payable).reduce((a, e) => a + e.due, 0n),
    belowSplit: splitsToNothing(distributable, shareholders),
  };
}

/** What a CONFIRMED distribution moved, read off the transaction itself. */
export interface DistributionOutcome {
  /** Lamports that left the config for shareholder wallets. */
  paid: bigint;
  /** How many shareholder wallets were credited, of `wallets`. */
  paidWallets: number;
  wallets: number;
}

/**
 * The confirmed transaction's own balance changes — never a prediction. What
 * was paid is what left the config and its two venue vaults together (the
 * sweep moves vault → config and nets out; only a payment leaves all three).
 * A wallet was paid when its balance rose; the fee payer's balance also
 * carries the network fee and any tip, so when the payer is a shareholder its
 * credit is the total less everyone else's.
 *
 * Null when the node does not serve the transaction yet (the caller then says
 * only what the config reads back) — never a guess. Throws nothing.
 */
export async function readDistributionOutcome(
  connection: Connection,
  signature: string,
  view: FeeSharingView,
  payer: PublicKey
): Promise<DistributionOutcome | null> {
  if (!view.config || !view.addresses) return null;
  try {
    let tx: Awaited<ReturnType<Connection["getTransaction"]>> = null;
    for (let attempt = 0; attempt < 3 && !tx; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
      tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    }
    if (!tx?.meta || tx.meta.err) return null;
    const keys = tx.transaction.message.staticAccountKeys;
    const { preBalances, postBalances } = tx.meta;
    const delta = (key: PublicKey): bigint | null => {
      const i = keys.findIndex((k) => k.equals(key));
      if (i < 0 || preBalances[i] === undefined || postBalances[i] === undefined) return null;
      return BigInt(postBalances[i]!) - BigInt(preBalances[i]!);
    };
    const pool = [view.addresses.config, view.addresses.launchpadFeeVault, view.addresses.dexFeeVault].map(delta);
    if (pool.some((d) => d === null)) return null;
    const paid = -pool.reduce<bigint>((a, d) => a + (d ?? 0n), 0n);
    if (paid < 0n) return null;
    let paidWallets = 0;
    let toOthers = 0n;
    let payerIsShareholder = false;
    for (const s of view.config.shareholders) {
      if (s.address.equals(payer)) {
        payerIsShareholder = true;
        continue;
      }
      const d = delta(s.address);
      if (d === null) return null;
      if (d > 0n) {
        paidWallets += 1;
        toOthers += d;
      }
    }
    if (payerIsShareholder && paid - toOthers > 0n) paidWallets += 1;
    return { paid, paidWallets, wallets: view.config.shareholders.length };
  } catch {
    return null;
  }
}
