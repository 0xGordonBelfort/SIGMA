// Prediction-escrow on-chain client — PDA derivation, instruction encoding,
// and account decoding for the parimutuel escrow program (programs/prediction-
// escrow). Mirrors the conventions in src/lib/solana/programs.ts: hand-rolled
// borsh + raw @solana/web3.js, no @coral-xyz/anchor on the client.
//
// Discriminators, enum orderings, account layouts, and account ordering are
// copied byte-for-byte from the generated IDL (src/lib/escrow/
// prediction_escrow.json) — keep them in sync if the program changes.

import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SOLANA_NETWORK, USDC_MINT } from "@/lib/solanaConfig";

/* ── Program id + well-known accounts ───────────────────────────────────── */

/** Devnet deploy keypair — devnet is the ONLY cluster this program lives on. */
const DEVNET_PROGRAM_ID = "HFdqwhtv6f4wFqWVyjS6Vx933TCvz1y3MXCZPQrLeLq1";

const ENV_PROGRAM_ID =
  process.env.NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID?.trim();

export const PREDICTION_ESCROW_PROGRAM_ID = new PublicKey(
  ENV_PROGRAM_ID || DEVNET_PROGRAM_ID
);

/** True only where the program is actually deployed: devnet (the default
 *  above), or any cluster that names the id explicitly via env.
 *
 *  Do NOT reduce this back to a bare PublicKey.default comparison. The default
 *  id is a REAL devnet deploy, so that check was true on every cluster — a
 *  mainnet build with no env override presented escrow as live and every
 *  bet/claim failed on-chain against a program that was never deployed there,
 *  instead of the feature being gated off. */
export function isEscrowConfigured(): boolean {
  if (PREDICTION_ESCROW_PROGRAM_ID.equals(PublicKey.default)) return false;
  return !!ENV_PROGRAM_ID || SOLANA_NETWORK === "devnet";
}

/** USDC mint (USDC markets only) — sourced from the centralized solanaConfig
 *  so app payments + escrow always agree on the active cluster's USDC. */
export const ESCROW_USDC_MINT = USDC_MINT;

/* ── Enums (u8, IDL order) ──────────────────────────────────────────────── */

export const Currency = { SOL: 0, USDC: 1 } as const;
export const Resolution = { PRICE_PYTH: 0, HOST: 1, COMMUNITY: 2 } as const;
export const Comparator = { GTE: 0, LTE: 1 } as const;
export const Side = { YES: 0, NO: 1 } as const;
/** Mirrors `MarketStatus` in programs/prediction-escrow/src/state.rs. The
 *  optimistic oracle inserted PROPOSED/DISPUTED, which SHIFTED the values of
 *  RESOLVED and VOIDED — change the two together or the app misreads settled
 *  markets as open. */
export const MarketStatus = {
  OPEN: 0,
  PROPOSED: 1,
  DISPUTED: 2,
  RESOLVED: 3,
  VOIDED: 4,
} as const;

/** `MarketVoided.reason` codes from the program. */
export const VoidReason = { ONE_SIDED: 1, ABANDONED: 2, ADJUDICATED: 3 } as const;

/** Challenge window (seconds) — mirrors CHALLENGE_WINDOW_SECS in constants.rs. */
export const CHALLENGE_WINDOW_SECS = 14_400;
/** Proposer/disputer bond in lamports — mirrors PROPOSAL_BOND_LAMPORTS. */
export const PROPOSAL_BOND_LAMPORTS = 50_000_000;
export const WinningSide = { NONE: 0, YES: 1, NO: 2 } as const;

export type SideStr = "YES" | "NO";
export type CurrencyStr = "SOL" | "USDC";

/* ── Instruction discriminators (from IDL) ──────────────────────────────── */

export const IX = {
  initialize_config: [208, 127, 21, 1, 194, 190, 196, 70],
  update_config: [29, 158, 252, 191, 10, 83, 219, 99],
  create_market: [103, 226, 97, 235, 200, 188, 251, 254],
  place_bet: [222, 62, 67, 220, 63, 166, 126, 33],
  resolve: [246, 150, 236, 206, 108, 63, 58, 10],
  claim: [62, 198, 214, 193, 213, 159, 108, 210],
  claim_refund: [15, 16, 30, 161, 255, 228, 97, 60],
  propose: [93, 253, 82, 168, 118, 33, 102, 90],
  dispute: [216, 92, 128, 146, 202, 85, 135, 73],
  finalize: [171, 61, 218, 56, 127, 115, 12, 217],
  adjudicate: [220, 92, 1, 1, 229, 227, 143, 20],
  void_expired: [179, 175, 239, 30, 9, 24, 238, 223],
  close_market: [88, 154, 248, 186, 48, 14, 123, 244],
} as const;

export const ACCOUNT_DISC = {
  Config: [155, 12, 170, 224, 30, 250, 204, 130],
  Market: [219, 190, 213, 55, 0, 227, 198, 154],
  Position: [170, 188, 143, 228, 122, 64, 247, 208],
} as const;

/* ── PDA seeds ──────────────────────────────────────────────────────────── */

const CONFIG_SEED = Buffer.from("config");
const MARKET_SEED = Buffer.from("market");
const POSITION_SEED = Buffer.from("position");
const VAULT_SEED = Buffer.from("vault");

export function deriveConfig(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [CONFIG_SEED],
    PREDICTION_ESCROW_PROGRAM_ID
  );
}

export function deriveMarket(marketId: number | bigint): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [MARKET_SEED, u64le(marketId)],
    PREDICTION_ESCROW_PROGRAM_ID
  );
}

export function derivePosition(
  market: PublicKey,
  user: PublicKey,
  side: SideStr
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [POSITION_SEED, market.toBuffer(), user.toBuffer(), sideSeed(side)],
    PREDICTION_ESCROW_PROGRAM_ID
  );
}

export function deriveVault(market: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, market.toBuffer()],
    PREDICTION_ESCROW_PROGRAM_ID
  );
}

function sideSeed(side: SideStr): Buffer {
  return Buffer.from(side === "YES" ? "yes" : "no");
}

/* ── Borsh encoders (little-endian, Anchor wire format) ─────────────────── */

function u8(v: number): Buffer {
  return Buffer.from([v & 0xff]);
}
function u16le(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v >>> 0, 0);
  return b;
}
function u64le(v: number | bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
}
function i64le(v: number | bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(v));
  return b;
}
function boolByte(v: boolean): Buffer {
  return Buffer.from([v ? 1 : 0]);
}
function pubkeyBytes(p: PublicKey): Buffer {
  return Buffer.from(p.toBuffer());
}
/** A fixed [u8;32] (Pyth feed id). Accepts a 0x-hex string or 32-byte array. */
export function feedIdBytes(feedId: string | Uint8Array): Buffer {
  if (feedId instanceof Uint8Array) return Buffer.from(feedId.slice(0, 32));
  const hex = feedId.startsWith("0x") ? feedId.slice(2) : feedId;
  const b = Buffer.from(hex.padEnd(64, "0").slice(0, 64), "hex");
  return b;
}
function disc(name: keyof typeof IX): Buffer {
  return Buffer.from(IX[name]);
}
/** Anchor Option<T>: 1 byte present-flag + (T if present). */
function optionU64(v: number | bigint | null | undefined): Buffer {
  return v == null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), u64le(v)]);
}

/** Placeholder for an omitted Anchor optional account = the program id. */
function none(): PublicKey {
  return PREDICTION_ESCROW_PROGRAM_ID;
}

type Key = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const ro = (p: PublicKey): Key => ({ pubkey: p, isSigner: false, isWritable: false });
const mut = (p: PublicKey): Key => ({ pubkey: p, isSigner: false, isWritable: true });
const signer = (p: PublicKey): Key => ({ pubkey: p, isSigner: true, isWritable: false });
const signerMut = (p: PublicKey): Key => ({ pubkey: p, isSigner: true, isWritable: true });

/* ── Instruction builders ───────────────────────────────────────────────── */

export interface InitializeConfigArgs {
  payer: PublicKey;
  authority: PublicKey;
  platformWallet: PublicKey;
  usdcMint: PublicKey;
  platformFeeBps: number;
  creatorFeeBps: number;
  createFeeLamports: number | bigint;
  minBetLamports: number | bigint;
  minBetUsdc: number | bigint;
}

export function ixInitializeConfig(a: InitializeConfigArgs): TransactionInstruction {
  const [config] = deriveConfig();
  const data = Buffer.concat([
    disc("initialize_config"),
    pubkeyBytes(a.authority),
    pubkeyBytes(a.platformWallet),
    pubkeyBytes(a.usdcMint),
    u16le(a.platformFeeBps),
    u16le(a.creatorFeeBps),
    u64le(a.createFeeLamports),
    u64le(a.minBetLamports),
    u64le(a.minBetUsdc),
  ]);
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [mut(config), signerMut(a.payer), ro(SystemProgram.programId)],
    data,
  });
}

export interface CreateMarketArgs {
  creator: PublicKey;
  /** config.market_count at build time — needed to derive the new market PDA. */
  marketCount: number | bigint;
  /** config.platform_wallet — receives the create fee. */
  platformWallet: PublicKey;
  currency: CurrencyStr;
  resolution: "PRICE_PYTH" | "HOST";
  feedId: string | Uint8Array; // 32 bytes (zeroed for host markets)
  comparator: "GTE" | "LTE";
  thresholdE6: number | bigint;
  durationSecs: number;
}

export function ixCreateMarket(a: CreateMarketArgs): {
  ix: TransactionInstruction;
  market: PublicKey;
} {
  const [config] = deriveConfig();
  const [market] = deriveMarket(a.marketCount);
  const data = Buffer.concat([
    disc("create_market"),
    u8(a.currency === "SOL" ? Currency.SOL : Currency.USDC),
    u8(a.resolution === "PRICE_PYTH" ? Resolution.PRICE_PYTH : Resolution.HOST),
    feedIdBytes(a.feedId),
    u8(a.comparator === "GTE" ? Comparator.GTE : Comparator.LTE),
    i64le(a.thresholdE6),
    i64le(a.durationSecs),
  ]);
  const ix = new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [
      mut(config),
      mut(market),
      signerMut(a.creator),
      mut(a.platformWallet),
      ro(SystemProgram.programId),
    ],
    data,
  });
  return { ix, market };
}

export interface PlaceBetArgs {
  user: PublicKey;
  /** Provide either the on-chain market id (derives the PDA) or the PDA. */
  marketId?: number | bigint;
  market?: PublicKey;
  side: SideStr;
  /** Base units: lamports (SOL) or 1e6 (USDC). */
  amount: number | bigint;
  currency: CurrencyStr;
  /** USDC only — the user's USDC token account. */
  userToken?: PublicKey;
}

export function ixPlaceBet(a: PlaceBetArgs): {
  ix: TransactionInstruction;
  market: PublicKey;
  position: PublicKey;
} {
  const [config] = deriveConfig();
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  const [position] = derivePosition(market, a.user, a.side);
  const [vault] = deriveVault(market);
  const isUsdc = a.currency === "USDC";

  const data = Buffer.concat([
    disc("place_bet"),
    u8(a.side === "YES" ? Side.YES : Side.NO),
    u64le(a.amount),
  ]);

  // Optional accounts default to the program id (Anchor None sentinel).
  const keys: Key[] = [
    ro(config),
    mut(market),
    mut(position),
    signerMut(a.user),
    isUsdc ? ro(ESCROW_USDC_MINT) : ro(none()), // usdc_mint
    isUsdc && a.userToken ? mut(a.userToken) : ro(none()), // user_token
    isUsdc ? mut(vault) : ro(none()), // vault_token
    isUsdc ? ro(TOKEN_PROGRAM_ID) : ro(none()), // token_program
    ro(SystemProgram.programId),
  ];
  const ix = new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys,
    data,
  });
  return { ix, market, position };
}

export interface ClaimArgs {
  user: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
  side: SideStr;
  currency: CurrencyStr;
  userToken?: PublicKey;
  refund?: boolean; // true → claim_refund (voided markets)
}

export function ixClaim(a: ClaimArgs): TransactionInstruction {
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  const [position] = derivePosition(market, a.user, a.side);
  const [vault] = deriveVault(market);
  const isUsdc = a.currency === "USDC";
  const data = Buffer.concat([
    disc(a.refund ? "claim_refund" : "claim"),
    u8(a.side === "YES" ? Side.YES : Side.NO),
  ]);
  const keys: Key[] = [
    mut(market),
    mut(position),
    signerMut(a.user),
    isUsdc ? mut(vault) : ro(none()),
    isUsdc && a.userToken ? mut(a.userToken) : ro(none()),
    isUsdc ? ro(TOKEN_PROGRAM_ID) : ro(none()),
  ];
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys,
    data,
  });
}

export interface VoidExpiredArgs {
  /** Anyone — the rescue is permissionless. In practice the cron keypair. */
  signer: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
  /** Required only when the market is DISPUTED — bonds go back to these. */
  proposer?: PublicKey;
  disputer?: PublicKey;
}

/** Void a market nobody rescued: still OPEN past `resolves_at + 72h` (no one
 *  proposed), or DISPUTED past the adjudication grace (the authority never
 *  ruled). Bettors then pull refunds via `claim_refund`. */
export function ixVoidExpired(a: VoidExpiredArgs): TransactionInstruction {
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [
      mut(market),
      signer(a.signer),
      a.proposer ? mut(a.proposer) : ro(none()),
      a.disputer ? mut(a.disputer) : ro(none()),
    ],
    data: disc("void_expired"),
  });
}

/* ── Optimistic oracle ──────────────────────────────────────────────────── */

export interface ProposeArgs {
  /** Anyone, once `resolvesAt` has passed. Posts PROPOSAL_BOND_LAMPORTS. */
  proposer: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
  outcome: SideStr;
}

/** Assert the outcome of a HOST/COMMUNITY market, opening the 4h challenge
 *  window. The bond is forfeited if adjudication finds the assertion wrong. */
export function ixPropose(a: ProposeArgs): TransactionInstruction {
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [mut(market), signerMut(a.proposer), ro(SystemProgram.programId)],
    data: Buffer.concat([
      disc("propose"),
      u8(a.outcome === "YES" ? Side.YES : Side.NO),
    ]),
  });
}

export interface DisputeArgs {
  /** Anyone, inside the challenge window. Matches the proposer's bond. */
  disputer: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
}

/** Challenge a proposed outcome, sending the market to adjudication. */
export function ixDispute(a: DisputeArgs): TransactionInstruction {
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [mut(market), signerMut(a.disputer), ro(SystemProgram.programId)],
    data: disc("dispute"),
  });
}

export interface FinalizeArgs {
  /** Permissionless crank — in practice the cron. */
  signer: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
  currency: CurrencyStr;
  /** Must equal the on-chain `proposer`; gets the bond back. */
  proposer: PublicKey;
  platformWallet?: PublicKey;
  creator?: PublicKey;
  platformToken?: PublicKey;
  creatorToken?: PublicKey;
}

/** Settle an unchallenged proposal once the 4h window closes. */
export function ixFinalize(a: FinalizeArgs): TransactionInstruction {
  const [config] = deriveConfig();
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  const [vault] = deriveVault(market);
  const isUsdc = a.currency === "USDC";
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [
      ro(config),
      mut(market),
      signer(a.signer),
      mut(a.proposer),
      !isUsdc && a.platformWallet ? mut(a.platformWallet) : ro(none()),
      !isUsdc && a.creator ? mut(a.creator) : ro(none()),
      isUsdc ? mut(vault) : ro(none()),
      isUsdc && a.platformToken ? mut(a.platformToken) : ro(none()),
      isUsdc && a.creatorToken ? mut(a.creatorToken) : ro(none()),
      isUsdc ? ro(TOKEN_PROGRAM_ID) : ro(none()),
    ],
    data: disc("finalize"),
  });
}

export interface AdjudicateArgs {
  /** MUST be the Config authority — the only key that can rule on a dispute. */
  authority: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
  currency: CurrencyStr;
  proposer: PublicKey;
  disputer: PublicKey;
  /** `undefined` → void the market and return both bonds. */
  outcome?: SideStr;
  platformWallet?: PublicKey;
  creator?: PublicKey;
  platformToken?: PublicKey;
  creatorToken?: PublicKey;
}

/** Rule on a disputed market. Both bonds go to whichever party was right; an
 *  omitted outcome voids the market and returns both bonds intact. */
export function ixAdjudicate(a: AdjudicateArgs): TransactionInstruction {
  const [config] = deriveConfig();
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  const [vault] = deriveVault(market);
  const isUsdc = a.currency === "USDC";
  // Option<Side>
  const outcomeBytes =
    a.outcome == null
      ? Buffer.from([0])
      : Buffer.concat([
          Buffer.from([1]),
          u8(a.outcome === "YES" ? Side.YES : Side.NO),
        ]);
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys: [
      ro(config),
      mut(market),
      signer(a.authority),
      mut(a.proposer),
      mut(a.disputer),
      !isUsdc && a.platformWallet ? mut(a.platformWallet) : ro(none()),
      !isUsdc && a.creator ? mut(a.creator) : ro(none()),
      isUsdc ? mut(vault) : ro(none()),
      isUsdc && a.platformToken ? mut(a.platformToken) : ro(none()),
      isUsdc && a.creatorToken ? mut(a.creatorToken) : ro(none()),
      isUsdc ? ro(TOKEN_PROGRAM_ID) : ro(none()),
    ],
    data: Buffer.concat([disc("adjudicate"), outcomeBytes]),
  });
}

export interface ResolveArgs {
  signer: PublicKey;
  marketId?: number | bigint;
  market?: PublicKey;
  currency: CurrencyStr;
  /** PRICE_PYTH markets only: the verified PriceUpdateV2 account. */
  priceUpdate?: PublicKey;
  /** Fee recipients (SOL): platform wallet + market creator. */
  platformWallet?: PublicKey;
  creator?: PublicKey;
  /** Fee recipients (USDC): token accounts. */
  platformToken?: PublicKey;
  creatorToken?: PublicKey;
}

export function ixResolve(a: ResolveArgs): TransactionInstruction {
  const [config] = deriveConfig();
  const market = a.market ?? deriveMarket(a.marketId!)[0];
  const [vault] = deriveVault(market);
  const isUsdc = a.currency === "USDC";

  // `resolve` no longer takes an outcome argument: it is the PRICE_PYTH-only
  // path and reads the winner from the oracle. HOST/COMMUNITY markets settle
  // through propose → finalize (or adjudicate) instead.
  const data = disc("resolve");

  const keys: Key[] = [
    ro(config),
    mut(market),
    signer(a.signer),
    a.priceUpdate ? ro(a.priceUpdate) : ro(none()), // price_update
    !isUsdc && a.platformWallet ? mut(a.platformWallet) : ro(none()),
    !isUsdc && a.creator ? mut(a.creator) : ro(none()),
    isUsdc ? mut(vault) : ro(none()),
    isUsdc && a.platformToken ? mut(a.platformToken) : ro(none()),
    isUsdc && a.creatorToken ? mut(a.creatorToken) : ro(none()),
    isUsdc ? ro(TOKEN_PROGRAM_ID) : ro(none()),
  ];
  return new TransactionInstruction({
    programId: PREDICTION_ESCROW_PROGRAM_ID,
    keys,
    data,
  });
}

/* ── Account decoders ───────────────────────────────────────────────────── */

export interface ConfigAccount {
  authority: PublicKey;
  platformWallet: PublicKey;
  usdcMint: PublicKey;
  platformFeeBps: number;
  creatorFeeBps: number;
  createFeeLamports: bigint;
  minBetLamports: bigint;
  minBetUsdc: bigint;
  paused: boolean;
  marketCount: bigint;
  bump: number;
}

export function decodeConfig(data: Buffer | Uint8Array): ConfigAccount | null {
  const b = Buffer.from(data);
  if (b.length < 8 + 32 * 3 + 2 + 2 + 8 * 3 + 1 + 8 + 1) return null;
  if (!discMatches(b, ACCOUNT_DISC.Config)) return null;
  let o = 8;
  const pk = () => {
    const p = new PublicKey(b.subarray(o, o + 32));
    o += 32;
    return p;
  };
  const authority = pk();
  const platformWallet = pk();
  const usdcMint = pk();
  const platformFeeBps = b.readUInt16LE(o);
  o += 2;
  const creatorFeeBps = b.readUInt16LE(o);
  o += 2;
  const createFeeLamports = b.readBigUInt64LE(o);
  o += 8;
  const minBetLamports = b.readBigUInt64LE(o);
  o += 8;
  const minBetUsdc = b.readBigUInt64LE(o);
  o += 8;
  const paused = b[o] === 1;
  o += 1;
  const marketCount = b.readBigUInt64LE(o);
  o += 8;
  const bump = b[o]!;
  return {
    authority,
    platformWallet,
    usdcMint,
    platformFeeBps,
    creatorFeeBps,
    createFeeLamports,
    minBetLamports,
    minBetUsdc,
    paused,
    marketCount,
    bump,
  };
}

export interface MarketAccount {
  marketId: bigint;
  creator: PublicKey;
  currency: number;
  resolution: number;
  feedId: Uint8Array;
  comparator: number;
  thresholdE6: bigint;
  resolver: PublicKey;
  closesAt: bigint;
  resolvesAt: bigint;
  resolvedAt: bigint;
  status: number;
  winningSide: number;
  /** Optimistic oracle. `proposedSide` is WinningSide.NONE until proposed, and
   *  `proposer`/`disputer` are the default pubkey while unset. */
  proposedSide: number;
  proposer: PublicKey;
  proposedAt: bigint;
  disputer: PublicKey;
  bondLamports: bigint;
  poolYes: bigint;
  poolNo: bigint;
  feeTotal: bigint;
  rentReserveLamports: bigint;
  bump: number;
}

export function decodeMarket(data: Buffer | Uint8Array): MarketAccount | null {
  const b = Buffer.from(data);
  if (!discMatches(b, ACCOUNT_DISC.Market)) return null;
  let o = 8;
  const u64 = () => {
    const v = b.readBigUInt64LE(o);
    o += 8;
    return v;
  };
  const i64 = () => {
    const v = b.readBigInt64LE(o);
    o += 8;
    return v;
  };
  const pk = () => {
    const p = new PublicKey(b.subarray(o, o + 32));
    o += 32;
    return p;
  };
  const u8r = () => {
    const v = b[o]!;
    o += 1;
    return v;
  };
  const marketId = u64();
  const creator = pk();
  const currency = u8r();
  const resolution = u8r();
  const feedId = Uint8Array.from(b.subarray(o, o + 32));
  o += 32;
  const comparator = u8r();
  const thresholdE6 = i64();
  const resolver = pk();
  const closesAt = i64();
  const resolvesAt = i64();
  const resolvedAt = i64();
  const status = u8r();
  const winningSide = u8r();
  // Optimistic-oracle block — sits between winning_side and pool_yes in the
  // Rust struct, so it MUST be read here or every field below is garbage.
  const proposedSide = u8r();
  const proposer = pk();
  const proposedAt = i64();
  const disputer = pk();
  const bondLamports = u64();
  const poolYes = u64();
  const poolNo = u64();
  const feeTotal = u64();
  const rentReserveLamports = u64();
  const bump = u8r();
  return {
    marketId,
    creator,
    currency,
    resolution,
    feedId,
    comparator,
    thresholdE6,
    resolver,
    closesAt,
    resolvesAt,
    resolvedAt,
    status,
    winningSide,
    proposedSide,
    proposer,
    proposedAt,
    disputer,
    bondLamports,
    poolYes,
    poolNo,
    feeTotal,
    rentReserveLamports,
    bump,
  };
}

function discMatches(b: Buffer, d: readonly number[]): boolean {
  if (b.length < 8) return false;
  for (let i = 0; i < 8; i++) if (b[i] !== d[i]) return false;
  return true;
}

/* ── Read helpers ───────────────────────────────────────────────────────── */

export async function fetchConfig(
  connection: Connection
): Promise<ConfigAccount | null> {
  const [config] = deriveConfig();
  const acc = await connection.getAccountInfo(config, "confirmed");
  return acc ? decodeConfig(acc.data) : null;
}

export async function fetchMarket(
  connection: Connection,
  marketId: number | bigint
): Promise<MarketAccount | null> {
  const [market] = deriveMarket(marketId);
  const acc = await connection.getAccountInfo(market, "confirmed");
  return acc ? decodeMarket(acc.data) : null;
}

/* ── Position decode ────────────────────────────────────────────────────── */

export interface PositionAccount {
  market: PublicKey;
  user: PublicKey;
  side: number; // 0=YES, 1=NO
  amount: bigint;
  claimed: boolean;
  bump: number;
}

export function decodePosition(
  data: Buffer | Uint8Array
): PositionAccount | null {
  const b = Buffer.from(data);
  if (!discMatches(b, ACCOUNT_DISC.Position)) return null;
  let o = 8;
  const market = new PublicKey(b.subarray(o, o + 32));
  o += 32;
  const user = new PublicKey(b.subarray(o, o + 32));
  o += 32;
  const side = b[o]!;
  o += 1;
  const amount = b.readBigUInt64LE(o);
  o += 8;
  const claimed = b[o] === 1;
  o += 1;
  const bump = b[o]!;
  return { market, user, side, amount, claimed, bump };
}

/** Fetch the user's position for one side of a market (null if they didn't bet
 *  that side). Pass the market PDA directly. */
export async function fetchPositionByMarketPda(
  connection: Connection,
  marketPda: PublicKey,
  user: PublicKey,
  side: SideStr
): Promise<PositionAccount | null> {
  const [position] = derivePosition(marketPda, user, side);
  const acc = await connection.getAccountInfo(position, "confirmed");
  return acc ? decodePosition(acc.data) : null;
}
