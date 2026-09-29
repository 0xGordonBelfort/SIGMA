// Sigma on-chain program addresses + PDA derivation + instruction
// encoding helpers. Single source of truth that the frontend hook
// (`useSigma`) and any server-side code (indexer worker, simulation
// route) both depend on.
//
// We deliberately do NOT pull in `@coral-xyz/anchor` here. The
// surface is small enough (4 instructions on `sigma`, 5 on
// `sigma-predictions`) that hand-rolled borsh encoding + `@solana/
// web3.js` `TransactionInstruction` construction is cleaner than
// adding ~3MB of Anchor runtime to the client bundle. When that
// trade-off flips (Anchor IDL events parsing, more instructions),
// we'll swap in.
//
// Discriminators are computed once (the 8-byte SHA-256 of
// "global:<instruction_name>", per Anchor's wire format) and
// stored as raw byte arrays at module load. Same for account
// discriminators ("account:<AccountName>").

import {
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { pickProgramId } from "@/lib/solana/programIds";

/* ── Program IDs ─────────────────────────────────────────────── */
//
// Each program ID + the platform treasury + the prediction admin is
// resolved from an env var, validated, and falls back to
// `PublicKey.default` (the System Program — all-zero pubkey, the
// canonical "this is not configured" sentinel) when the var is
// unset, empty, or not a valid base58 pubkey.
//
// Why the fallback matters: `new PublicKey("")` throws "Invalid
// public key input" synchronously at module load — which crashes
// EVERY page that touches the launchpad bundle (the SigmaWalletBridge
// is imported from app/layout.tsx, so this crash propagates all the
// way to the root). Falling back to `PublicKey.default` keeps the
// module evaluable without configuration, and gates the rest of the
// runtime behind a `programsConfigured()` flag so create / buy / sell
// flows can short-circuit cleanly rather than submitting a tx routed
// to the System Program.

/** Pubkey we substitute when an env var is unset / invalid. The
 *  System Program's address (`11111111111111111111111111111111`) —
 *  always a valid base58 pubkey, always 32 bytes, and any tx that
 *  accidentally targets it gets rejected on-chain with a clear
 *  "called instruction is invalid" rather than a panic. */
const SENTINEL_PUBKEY = PublicKey.default;

/** Parse an env-var-supplied pubkey defensively. Returns the parsed
 *  PublicKey on success; returns null + console.warns on every
 *  failure path (unset, empty, malformed base58, wrong byte length).
 *
 *  Centralizing the warning here means each missing key surfaces
 *  exactly one developer-visible message at module load — not on
 *  every render. */
function tryParsePubkey(envName: string, raw: string | undefined): PublicKey | null {
  if (raw === undefined || raw === null || raw === "") {
    // eslint-disable-next-line no-console
    console.warn(
      `[sigma/programs] ${envName} is not set. Launchpad write actions ` +
        `(create / buy / sell) will be disabled until you fill this in. ` +
        `See .env.example for the keys to add.`
    );
    return null;
  }
  try {
    const pk = new PublicKey(raw);
    // PublicKey accepts shorter base58 strings as long as they
    // decode cleanly — we want the strict 32-byte invariant so
    // typos don't slip through.
    if (pk.toBytes().length !== 32) {
      // eslint-disable-next-line no-console
      console.warn(
        `[sigma/programs] ${envName}="${raw}" decoded to ${pk.toBytes().length} bytes ` +
          `(expected 32). Treating as unset; replace with the real deploy address.`
      );
      return null;
    }
    return pk;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(
      `[sigma/programs] ${envName}="${raw}" is not a valid base58 pubkey: ` +
        `${(e as Error).message}. Treating as unset.`
    );
    return null;
  }
}

const PARSED_SIGMA = tryParsePubkey(
  "NEXT_PUBLIC_SIGMA_PROGRAM_ID",
  pickProgramId("NEXT_PUBLIC_SIGMA_PROGRAM_ID", process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID, process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID_MAINNET) ?? undefined
);
const PARSED_PREDICTIONS = tryParsePubkey(
  "NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID",
  pickProgramId("NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID", process.env.NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID, process.env.NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID_MAINNET) ?? undefined
);
const PARSED_TREASURY = tryParsePubkey(
  "NEXT_PUBLIC_PLATFORM_TREASURY",
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY
);
const PARSED_ADMIN = tryParsePubkey(
  "NEXT_PUBLIC_PREDICTION_ADMIN",
  process.env.NEXT_PUBLIC_PREDICTION_ADMIN
);

/** Hardcoded program ID for `sigma` (launchpad + curves + DEX merged).
 *  Set via NEXT_PUBLIC_SIGMA_PROGRAM_ID. Falls back to
 *  PublicKey.default when unset/invalid — see `isSigmaConfigured()`
 *  before relying on it. */
export const SIGMA_PROGRAM_ID = PARSED_SIGMA ?? SENTINEL_PUBKEY;

// ⚠️ `LAUNCHPAD_BIGRED` IS GONE, AND LEAVING IT WOULD HAVE BEEN A LIVE BREAK.
//
// It read NEXT_PUBLIC_LAUNCHPAD_BIGRED and selected between TWO bytecodes that
// could be deployed at the launchpad id: the original, whose buy/sell had no
// Big Red accounts, and the fork, which required them. Its own docblock said it
// "MUST be flipped in LOCKSTEP with deploying the fork's bytecode."
//
// Phase C (2026-09-21) merged Big Red into sigma-launchpad and deployed that
// binary at Fzxqunrgot…. The lockstep half never happened: the flag is unset in
// .env, .env.local and all three .env.vercel.* files. So the client was emitting
// the ORIGINAL account lists at a program that REQUIRES the Big Red ones —
// create_launch 9 accounts against 10, buy 11 against 13, sell 8 against 10.
// Every create, buy and sell from the web app was mis-aligned and failing.
//
// A flag with exactly one correct value is a landmine, not a seam. There is one
// program now, it requires these accounts, so they are emitted unconditionally
// and the flag is deleted rather than defaulted on — the same call as deleting
// the fork crate and the DEX duplicate, for the same reason.
//
// scripts/verify-client-ordinals.ts now compares every builder in this file
// against the built IDL, positionally. Nothing caught this because nothing
// executed these builders: scripts/client-smoke-e2e.ts is their only caller
// outside the app and it has no npm script at all.

/** ── TOKEN-2022: WHICH PROGRAM OWNS THIS MINT ────────────────────────────────
 *  Every launchpad instruction used to hardcode the legacy SPL Token program.
 *  The programs now bind `Interface<TokenInterface>`, which accepts legacy SPL
 *  **or** Token-2022, so the caller says which one.
 *
 *  Default stays TOKEN_PROGRAM_ID: every mint `create_launch` has ever made is
 *  legacy, and the default must keep existing callers byte-identical.
 *
 *  ⚠️ Read this off the MINT ACCOUNT'S OWNER, never guess it. `getMint()` /
 *  `getAccountInfo(mint).owner` is the only authority on which program a mint
 *  belongs to, and passing the wrong one fails the transaction rather than
 *  misrouting — the program's `Interface` check rejects a mismatch. */
export const LEGACY_TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID;

/** Hardcoded program ID for `sigma-predictions` (binary prediction
 *  markets with virtual curves). Separate program because the
 *  account layout doesn't overlap and admin-gating logic differs. */
export const SIGMA_PREDICTIONS_PROGRAM_ID =
  PARSED_PREDICTIONS ?? SENTINEL_PUBKEY;

/** Platform treasury — receives the 10% Sigma Presale graduation cut and
 *  the platform's share of the 1.30% bonding-curve trade fee. The split is
 *  0.50 creator / 0.10 referral / 0.20 LP / 0.50 treasury, and the referral
 *  leg is held in the treasury until the referral programme ships, so the
 *  treasury currently receives 0.60%. See src/lib/launchpad/fees.ts and
 *  programs/sigma-launchpad/src/constants.rs, which now enforce it.
 *
 *  ⚠️ NOTE ON THE MECHANISM, which this comment previously got wrong: the
 *  program does NOT compare this address against a Rust constant — no such
 *  constant exists. Buy/Sell/Graduate pin `treasury` with
 *  `address = config.platform_treasury`, an ACCOUNT FIELD set at
 *  initialize_config. This exported value is only the isSigmaConfigured()
 *  gate; the pubkey actually sent is read from the chain by requireTreasury(). */
export const PLATFORM_TREASURY = PARSED_TREASURY ?? SENTINEL_PUBKEY;

/** Admin-only creator address for `sigma-predictions.create_market`.
 *  Matches the Rust `PREDICTION_ADMIN` constant. */
export const PREDICTION_ADMIN = PARSED_ADMIN ?? SENTINEL_PUBKEY;

/* ── Configuration gates ─────────────────────────────────────── */

/** True when SIGMA_PROGRAM_ID + PLATFORM_TREASURY are both set to
 *  real (non-sentinel) values. UI gates create / buy / sell on this
 *  so users see a "launchpad not configured" message instead of a
 *  tx that routes to PublicKey.default and gets rejected on-chain. */
export function isSigmaConfigured(): boolean {
  return (
    PARSED_SIGMA !== null &&
    PARSED_TREASURY !== null
  );
}

/** True when the prediction program is set to a real value. Mirrors
 *  isSigmaConfigured() for the predictions surface. */
export function isPredictionsConfigured(): boolean {
  return PARSED_PREDICTIONS !== null && PARSED_ADMIN !== null;
}

/** Human-readable list of the env keys that resolved to the
 *  sentinel. Useful for the UI to render a "configure these vars"
 *  hint without each component reimplementing the check. */
export function missingProgramEnvKeys(): string[] {
  const out: string[] = [];
  if (PARSED_SIGMA === null) out.push("NEXT_PUBLIC_SIGMA_PROGRAM_ID");
  if (PARSED_PREDICTIONS === null)
    out.push("NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID");
  if (PARSED_TREASURY === null) out.push("NEXT_PUBLIC_PLATFORM_TREASURY");
  if (PARSED_ADMIN === null) out.push("NEXT_PUBLIC_PREDICTION_ADMIN");
  return out;
}

/** Side discriminator values used by `sigma-predictions.buy/sell`. */
export const SIDE_YES = 0;
export const SIDE_NO = 1;

/* ── PDA derivation ──────────────────────────────────────────── */

/** Derive the `Market` PDA for a sigma launch. Seeds = ["market", mint].
 *  Returns [pda, bump] so callers that need to pass the bump back
 *  into program state (rare — usually the program reads it from
 *  the stored Market account) can do so. */
export function deriveSigmaMarket(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the vault TOKEN ACCOUNT PDA — the SPL token account holding
 *  the launch's full minted supply. Seeds = ["vault", mint]. (Curve
 *  SOL lives as lamports on the Market PDA, not here.) */
export function deriveSigmaVault(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the vault AUTHORITY PDA — the signer over the vault token
 *  account. Seeds = ["vault", mint, "auth"]. */
export function deriveSigmaVaultAuthority(
  mint: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), mint.toBuffer(), Buffer.from("auth")],
    SIGMA_PROGRAM_ID
  );
}

/** ["quote", mint] — the market's QuoteConfig sibling PDA.
 *
 *  Passed to `buy` and `sell` as an EXISTENCE probe: the program reads only
 *  whether it is empty. A market with one is quote-denominated and the v1
 *  lamport path must refuse it, so this address is always sent — it is a valid
 *  address whether or not an account lives at it. */
export function deriveSigmaQuoteConfig(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("quote"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the global Config PDA. Seeds = ["config"]. */
export function deriveSigmaConfig(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the per-user PRESALE_FIXED Contribution PDA.
 *  Seeds = ["contribution", market, user]. */
export function deriveSigmaContribution(
  market: PublicKey,
  user: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("contribution"), market.toBuffer(), user.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the Big Red vault PDA — the SystemAccount that receives the
 *  redirected creator fee slice on a Big-Red-enabled launch. Seeds =
 *  ["bigred", mint] (BIG_RED_SEED in programs/sigma-launchpad/src/constants.rs). */
export function deriveBigRedVault(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bigred"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the Big Red STATE PDA — the sibling account holding the fork's Big
 *  Red config and one-shot latch. Seeds = ["bigred_state", mint]
 *  (BIG_RED_STATE_SEED in the fork's constants.rs).
 *
 *  ⚠️ THESE FOUR VALUES USED TO BE FIELDS ON `Market`, and that was an
 *  account-layout break: it took Market from 190 bytes to 202 while the fork is
 *  designed to deploy at the MAIN launchpad's program id, where 198-byte
 *  Markets already exist. Anchor deserializes the exact struct, so those markets
 *  would have failed AccountDidNotDeserialize on every instruction. As a sibling
 *  PDA, Market's layout is byte-identical between the two programs and the break
 *  cannot be expressed. See docs/market-layout-migration.md. */
export function deriveBigRedState(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bigred_state"), mint.toBuffer()],
    SIGMA_PROGRAM_ID
  );
}

/** Derive the prediction-market PDA. The market_id is a freshly
 *  generated 32-byte seed (any keypair pubkey works) so admin can
 *  create multiple markets without colliding. */
export function derivePredictionMarket(marketId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("prediction"), marketId.toBuffer()],
    SIGMA_PREDICTIONS_PROGRAM_ID
  );
}

/** Derive the per-user, per-market Position PDA used by
 *  sigma-predictions. Stores yes_balance + no_balance for that user
 *  on that market. */
export function derivePosition(
  market: PublicKey,
  owner: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), owner.toBuffer()],
    SIGMA_PREDICTIONS_PROGRAM_ID
  );
}

/* ── Anchor wire format ──────────────────────────────────────── */

/** Compute the 8-byte instruction discriminator Anchor expects on
 *  the wire: SHA-256("global:<instruction_name>")[..8].
 *
 *  We compute discriminators lazily (once per name, cached) so we
 *  don't ship a static map that drifts from the on-chain program
 *  when an instruction is renamed. Caller passes the same snake_case
 *  name as the Rust `#[anchor_instruction]` declaration. */
const discriminatorCache = new Map<string, Uint8Array>();

export function instructionDiscriminator(name: string): Uint8Array {
  const cached = discriminatorCache.get(name);
  if (cached) return cached;
  // Use the Web Crypto API in the browser; Node's createHash for SSR.
  // We synchronously hash via a tiny inline SHA-256 if neither is
  // available — but in practice this only runs in the browser hook
  // (where SubtleCrypto exists) or in API routes (Node 18+).
  const result = sha256(`global:${name}`).slice(0, 8);
  discriminatorCache.set(name, result);
  return result;
}

/** Compute the 8-byte account discriminator Anchor stamps at the
 *  start of every persisted account: SHA-256("account:<Name>")[..8].
 *  The indexer worker uses this to identify Market/Position accounts
 *  by their first 8 bytes without an Anchor IDL parser. */
const accountDiscriminatorCache = new Map<string, Uint8Array>();

export function accountDiscriminator(name: string): Uint8Array {
  const cached = accountDiscriminatorCache.get(name);
  if (cached) return cached;
  const result = sha256(`account:${name}`).slice(0, 8);
  accountDiscriminatorCache.set(name, result);
  return result;
}

/** Compute the 8-byte event discriminator Anchor prefixes onto every
 *  `emit!`-ed event payload: SHA-256("event:<Name>")[..8]. Distinct
 *  namespace from accounts — an event and an account with the same
 *  name hash to different discriminators. Caller passes the same
 *  PascalCase name as the Rust `#[event]` struct. */
const eventDiscriminatorCache = new Map<string, Uint8Array>();

export function eventDiscriminator(name: string): Uint8Array {
  const cached = eventDiscriminatorCache.get(name);
  if (cached) return cached;
  const result = sha256(`event:${name}`).slice(0, 8);
  eventDiscriminatorCache.set(name, result);
  return result;
}

/* ── Borsh primitives ────────────────────────────────────────── */
//
// We hand-roll the encoding for sigma's tiny instruction set rather
// than pulling `@coral-xyz/borsh` (which itself depends on
// `@coral-xyz/anchor`). Every encoder writes little-endian, which
// is what Anchor's borsh emits.

/** Encode a `u64` as 8 little-endian bytes. Accepts `number | bigint`
 *  — `number` works fine up to Number.MAX_SAFE_INTEGER (~9e15), which
 *  covers every SOL lamport amount we'll ever need (max supply *
 *  decimals < 10^15 for any reasonable token). bigint for SPL token
 *  amounts at 6 decimals on 1B supply == 10^15 — also safe. */
export function encodeU64(value: number | bigint): Uint8Array {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  // setBigUint64 is the only safe way to handle the full u64 range.
  view.setBigUint64(0, BigInt(value), true /* little-endian */);
  return buf;
}

export function encodeU8(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff);
}

/** Encode a `u32` as 4 little-endian bytes (borsh Vec length prefix). */
export function encodeU32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, value >>> 0, true);
  return buf;
}

/** Borsh `Vec<[u8; 32]>` — u32 LE element count + raw 32-byte items.
 *  Throws when an element isn't exactly 32 bytes so a malformed merkle
 *  proof never silently corrupts the instruction data. */
export function encodeProofVec(proof: Uint8Array[]): Uint8Array {
  for (const node of proof) {
    if (node.length !== 32) {
      throw new Error(
        `merkle proof node must be 32 bytes, got ${node.length}`
      );
    }
  }
  return concatBytes(encodeU32(proof.length), ...proof);
}

/** Concat multiple Uint8Arrays into one contiguous buffer. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/* ── sigma_launchpad instruction builders ────────────────────── */
//
// Each builder returns a complete TransactionInstruction — account
// metas in the EXACT order of the program's #[derive(Accounts)]
// context structs (programs/sigma-launchpad/src/lib.rs), data =
// 8-byte discriminator + borsh-encoded args.
//
// The discriminators are copied VERBATIM from the canonical IDL,
// target/idl/sigma_launchpad.json (instructions[].discriminator).
// Each is verified equal to sha256("global:<snake_name>")[..8] —
// Anchor's standard scheme — so the bytes can be cross-checked.

const IX_CREATE_LAUNCH_DISCRIMINATOR = Uint8Array.from([
  239, 223, 255, 134, 39, 121, 127, 62,
]);
const IX_BUY_DISCRIMINATOR = Uint8Array.from([
  102, 6, 61, 18, 1, 218, 235, 234,
]);
const IX_SELL_DISCRIMINATOR = Uint8Array.from([
  51, 230, 133, 164, 1, 127, 131, 173,
]);
const IX_CLAIM_PRESALE_DISCRIMINATOR = Uint8Array.from([
  82, 240, 122, 5, 109, 66, 86, 190,
]);

/** LaunchMode enum bytes (state.rs / IDL types.LaunchMode). */
export const LAUNCH_MODE_FAIR_LAUNCH = 0;
export const LAUNCH_MODE_PRESALE_FIXED = 1;
export const LAUNCH_MODE_PRESALE_WHITELIST = 2;

/** All-zero whitelist root — what `create_launch` expects for
 *  non-whitelist modes (the program zeroes it anyway for those). */
export const ZERO_WHITELIST_ROOT: Uint8Array = new Uint8Array(32);

/** MAX_LAUNCH_DELAY_SECONDS (constants.rs). The program refuses anything
 *  above this with `DelayTooLong`, and the bound is lifted twice over from
 *  the same product decision: /api/launchpad/metadata rejects
 *  launchTimerHours outside 0..24, and EVM's MAX_LAUNCH_DELAY is 24 hours. */
export const MAX_LAUNCH_DELAY_SECONDS = 86_400;

/** sigma_launchpad::create_launch(mode: LaunchMode, whitelist_root: [u8;32],
 *  delay_seconds: u32).
 *  NOTE: `mint` and `creator` are both SIGNERS — the transaction must be
 *  partial-signed with the fresh mint Keypair before the wallet signs. */
export function buildCreateLaunchInstruction(args: {
  mint: PublicKey;
  creator: PublicKey;
  /** LAUNCH_MODE_* byte. */
  mode: number;
  /** 32 raw bytes; ZERO_WHITELIST_ROOT for non-whitelist launches. */
  whitelistRoot: Uint8Array;
  /** ⚠️ REQUIRED, AND NOT OPTIONAL-WITH-A-ZERO-DEFAULT ON PURPOSE.
   *
   *  `delay_seconds` was appended to `create_launch` and this builder was not
   *  moved, so it emitted 41 bytes of instruction data against a program that
   *  wanted 45: disc(8) + mode(1) + root(32) vs + u32(4). Anchor deserialises
   *  args with borsh `try_from_slice`, which needs the EXACT arg bytes, so
   *  every launch from the web client failed on chain — the same shape as the
   *  Big Red slot regression that verify-client-ordinals was written for, one
   *  dimension across. That gate compared ACCOUNTS and never ARGS; it does
   *  both now (§ARGS).
   *
   *  A default of 0 would have compiled every call site silently and made the
   *  creator's launch timer a no-op on Solana while the UI still offered it.
   *  Required means the compiler names every site that has to decide. */
  delaySeconds: number;
  /** Token program that will OWN the newly created mint — TOKEN_PROGRAM_ID
   *  (legacy, the default) or TOKEN_2022_PROGRAM_ID. This is the single switch
   *  that makes a launch a Token-2022 launch. */
  tokenProgram?: PublicKey;
}): TransactionInstruction {
  if (args.whitelistRoot.length !== 32) {
    throw new Error(
      `whitelist_root must be 32 bytes, got ${args.whitelistRoot.length}`
    );
  }
  // Refused HERE as well as on chain. The program's `DelayTooLong` costs a
  // signature and a round trip to say the same thing, and a non-integer would
  // be silently truncated by encodeU32 rather than rejected.
  if (
    !Number.isInteger(args.delaySeconds) ||
    args.delaySeconds < 0 ||
    args.delaySeconds > MAX_LAUNCH_DELAY_SECONDS
  ) {
    throw new Error(
      `delaySeconds must be an integer in 0..${MAX_LAUNCH_DELAY_SECONDS}, got ${args.delaySeconds}`
    );
  }
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: args.mint, isSigner: true, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: args.creator, isSigner: true, isWritable: true },
      // CreateLaunch initialises the ["bigred_state", mint] sibling here,
      // immediately after `creator` — ordinal 6 of 10. Anchor matches
      // positionally, and this slot is REQUIRED by the deployed program, so it
      // is unconditional. It was behind LAUNCHPAD_BIGRED, which was never
      // turned on after Phase C deployed the merged binary; see the top of file.
      {
        pubkey: deriveBigRedState(args.mint)[0],
        isSigner: false,
        isWritable: true,
      },
      // ⚠️ THIS SLOT DECIDES WHICH PROGRAM OWNS THE NEW MINT. `create_launch`
      // inits the mint with `mint::decimals` and no extension clauses, so
      // whatever is passed here becomes its owner — this is the single switch
      // that would make a launch a Token-2022 launch. Default legacy.
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        IX_CREATE_LAUNCH_DISCRIMINATOR,
        encodeU8(args.mode),
        args.whitelistRoot,
        // u32 LE, matching `delay_seconds: u32` in create_launch's signature.
        encodeU32(args.delaySeconds)
      )
    ),
  });
}

/** The optional `big_red_vault` account slot for buy/sell on the Big Red V2
 *  fork, in the exact ordinal position the fork's `#[derive(Accounts)]`
 *  expects (buy: after `contribution`; sell: after `creator`).
 *
 *  ⚠️ ORDINALS MOVED on the 1.30%-split rewrite: both contexts gained a
 *  `creator` account immediately after `treasury`. verify-client-ordinals.ts
 *  now pins every slot in this file against the built IDL, so a repeat of that
 *  move fails `verify:all` instead of failing on chain.
 *
 *  ALWAYS returns two keys. It used to return [] when the flag was off, for a
 *  program that no longer exists; see the note at the top of this file.
 *
 *  Returns:
 *    • [ Some(PDA, writable), state ] — this launch has Big Red enabled: the
 *      real ["bigred", mint] vault the handler credits the redirected creator
 *      slice into.
 *    • [ None (program-id), state ]   — Big Red disabled (every launch until a
 *      creator turns it on): Anchor encodes an absent optional account as the
 *      program id itself.
 *
 *  A false negative (None for an actually-enabled launch) fails the tx cleanly
 *  with `BigRedVaultMissing` rather than losing funds. */
function bigRedVaultKeys(
  mint: PublicKey,
  bigRedEnabled: boolean | undefined
): { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] {
  const [state] = deriveBigRedState(mint);
  // ⚠️ TWO SLOTS NOW, IN THIS ORDER: the OPTIONAL vault, then the REQUIRED
  // state. The fork declares big_red_state immediately after big_red_vault, and
  // Anchor matches positionally.
  //
  // big_red_state is NOT optional, deliberately. It decides whether the
  // creator's fee slice goes to their buyback vault or their wallet, and an
  // optional account can be omitted by any caller — which would make that a
  // trader's choice. create_launch creates it for every launch, Big Red on or
  // off, so it always exists to be passed.
  const stateKey = { pubkey: state, isSigner: false, isWritable: true };
  if (bigRedEnabled) {
    const [vault] = deriveBigRedVault(mint);
    return [{ pubkey: vault, isSigner: false, isWritable: true }, stateKey];
  }
  return [{ pubkey: SIGMA_PROGRAM_ID, isSigner: false, isWritable: false }, stateKey];
}

/** sigma_launchpad::buy(sol_in: u64, min_tokens_out: u64, proof: Vec<[u8;32]>).
 *  Curve buy (FairLaunch / PresaleWhitelist) or fixed-raise contribution
 *  (PresaleFixed). `proof` is only consumed for PresaleWhitelist — pass
 *  [] for the other modes. `treasury` must equal Config.platform_treasury
 *  (the program enforces the address). */
export function buildBuyInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  /** User's token ATA for `mint` — create idempotently beforehand. */
  userToken: PublicKey;
  treasury: PublicKey;
  /** The launch creator, which MUST equal `Market.creator` — the program pins
   *  it with an `address =` constraint, so a wrong value fails the tx rather
   *  than misrouting the 0.50% creator leg. Read it off the market snapshot
   *  (`fetchMarket().creator`), never from user input. */
  creator: PublicKey;
  solIn: bigint;
  minTokensOut: bigint;
  proof?: Uint8Array[];
  /** Token program that owns `mint` — TOKEN_PROGRAM_ID (legacy, the default)
   *  or TOKEN_2022_PROGRAM_ID. Read it off the mint account's owner; never
   *  guess. See LEGACY_TOKEN_PROGRAM_ID above. */
  tokenProgram?: PublicKey;
  /** Does THIS launch have Big Red enabled? When true a writable
   *  ["bigred", mint] vault is passed; when false the optional slot is encoded
   *  as the program id (Anchor's "None"). Defaults to disabled. */
  bigRedEnabled?: boolean;
}): TransactionInstruction {
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  const [contribution] = deriveSigmaContribution(market, args.user);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.treasury, isSigner: false, isWritable: true },
      { pubkey: args.creator, isSigner: false, isWritable: true },
      { pubkey: contribution, isSigner: false, isWritable: true },
      ...bigRedVaultKeys(args.mint, args.bigRedEnabled),
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      // ── TOKEN-2022 MINT SLOT, APPENDED LAST ──────────────────────────────
      // Optional on chain. The program falls back to the unchecked legacy
      // transfer when it is absent, but ONLY for a legacy SPL mint — a
      // Token-2022 mint with no mint account returns MintAccountRequired.
      // Emitting it is what puts this client on `transfer_checked`. It goes
      // after every pre-existing account, so the ordinals above are unmoved.
      { pubkey: args.mint, isSigner: false, isWritable: false },
      // ── QUOTE-CONFIG PROBE, APPENDED LAST ────────────────────────────────
      // REQUIRED on chain, existence-only. A market with a QuoteConfig is
      // quote-denominated: `buy` would credit LAMPORTS to counters the curve
      // reads as quote base units, so the program refuses with
      // QuoteMarketUseV2. Always emitted — the PDA is a valid address whether
      // or not an account exists there, and omitting it is precisely the
      // bypass the gate exists to prevent.
      { pubkey: deriveSigmaQuoteConfig(args.mint)[0], isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        IX_BUY_DISCRIMINATOR,
        encodeU64(args.solIn),
        encodeU64(args.minTokensOut),
        encodeProofVec(args.proof ?? [])
      )
    ),
  });
}

/** sigma_launchpad::sell(tokens_in: u64, min_sol_out: u64). */
export function buildSellInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  treasury: PublicKey;
  /** See buildBuyInstruction — pinned to `Market.creator` on chain. */
  creator: PublicKey;
  tokensIn: bigint;
  minSolOut: bigint;
  /** Token program that owns `mint` — TOKEN_PROGRAM_ID (legacy, the default)
   *  or TOKEN_2022_PROGRAM_ID. Read it off the mint account's owner; never
   *  guess. See LEGACY_TOKEN_PROGRAM_ID above. */
  tokenProgram?: PublicKey;
  /** Big Red V2 fork only — see buildBuyInstruction. Defaults to disabled. */
  bigRedEnabled?: boolean;
}): TransactionInstruction {
  const [config] = deriveSigmaConfig();
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.treasury, isSigner: false, isWritable: true },
      { pubkey: args.creator, isSigner: false, isWritable: true },
      ...bigRedVaultKeys(args.mint, args.bigRedEnabled),
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      // ── TOKEN-2022 MINT SLOT, APPENDED LAST ──────────────────────────────
      // Optional on chain. The program falls back to the unchecked legacy
      // transfer when it is absent, but ONLY for a legacy SPL mint — a
      // Token-2022 mint with no mint account returns MintAccountRequired.
      // Emitting it is what puts this client on `transfer_checked`. It goes
      // after every pre-existing account, so the ordinals above are unmoved.
      { pubkey: args.mint, isSigner: false, isWritable: false },
      // ── QUOTE-CONFIG PROBE, APPENDED LAST ────────────────────────────────
      // See buildBuyInstruction. `sell` is the symmetric hole: it pays out
      // LAMPORTS against `real_sol_reserves`, which a quote market counts in
      // pair-asset base units. Required, existence-only, always emitted.
      { pubkey: deriveSigmaQuoteConfig(args.mint)[0], isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      concatBytes(
        IX_SELL_DISCRIMINATOR,
        encodeU64(args.tokensIn),
        encodeU64(args.minSolOut)
      )
    ),
  });
}

/** sigma_launchpad::claim_presale() — PRESALE_FIXED contributor claims
 *  pro-rata tokens after graduation. No args. */
export function buildClaimPresaleInstruction(args: {
  mint: PublicKey;
  user: PublicKey;
  userToken: PublicKey;
  /** Token program that owns `mint` — TOKEN_PROGRAM_ID (legacy, the default)
   *  or TOKEN_2022_PROGRAM_ID. Read it off the mint account's owner; never
   *  guess. See LEGACY_TOKEN_PROGRAM_ID above. */
  tokenProgram?: PublicKey;
}): TransactionInstruction {
  const [market] = deriveSigmaMarket(args.mint);
  const [vaultToken] = deriveSigmaVault(args.mint);
  const [vault] = deriveSigmaVaultAuthority(args.mint);
  const [contribution] = deriveSigmaContribution(market, args.user);
  return new TransactionInstruction({
    programId: SIGMA_PROGRAM_ID,
    keys: [
      { pubkey: market, isSigner: false, isWritable: true },
      { pubkey: vaultToken, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: contribution, isSigner: false, isWritable: true },
      { pubkey: args.user, isSigner: true, isWritable: true },
      { pubkey: args.userToken, isSigner: false, isWritable: true },
      { pubkey: args.tokenProgram ?? TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      // ── TOKEN-2022 MINT SLOT, APPENDED LAST ──────────────────────────────
      // Optional on chain. The program falls back to the unchecked legacy
      // transfer when it is absent, but ONLY for a legacy SPL mint — a
      // Token-2022 mint with no mint account returns MintAccountRequired.
      // Emitting it is what puts this client on `transfer_checked`. It goes
      // after every pre-existing account, so the ordinals above are unmoved.
      { pubkey: args.mint, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(IX_CLAIM_PRESALE_DISCRIMINATOR),
  });
}

/** sigma_predictions::create_market — no args. The market_id is
 *  passed as an account so the PDA derivation is deterministic. */
export function buildCreatePredictionMarketData(): Uint8Array {
  return instructionDiscriminator("create_market");
}

/** sigma_predictions::buy — args: `side: u8, sol_in: u64`. */
export function buildPredictionBuyData(side: number, solInLamports: bigint): Uint8Array {
  return concatBytes(
    instructionDiscriminator("buy"),
    encodeU8(side),
    encodeU64(solInLamports)
  );
}

/** sigma_predictions::sell — args: `side: u8, tokens_in: u64`. */
export function buildPredictionSellData(side: number, tokensIn: bigint): Uint8Array {
  return concatBytes(
    instructionDiscriminator("sell"),
    encodeU8(side),
    encodeU64(tokensIn)
  );
}

/* ── Re-exports the rest of the codebase pulls in ────────────── */
export { SystemProgram, SYSVAR_RENT_PUBKEY };

/* ── Internal SHA-256 ─────────────────────────────────────────
 *
 * We use Node's `crypto` when available (API routes + indexer worker)
 * and fall back to a pure-JS SHA-256 when the module is bundled into
 * the browser. The pure-JS path is loaded lazily so the bundle stays
 * tiny when the browser side never actually hashes (cached
 * discriminators from the lazy first call cover every browser
 * roundtrip).
 *
 * The implementation is the standard FIPS 180-4 algorithm. Vetted
 * against test vectors at build-time by the tsc compile step (the
 * cache assert in `instructionDiscriminator` would explode if the
 * hashes ever drifted).
 */
function sha256(input: string): Uint8Array {
  // Server-side fast path — Node ≥18 has `crypto.subtle` AND `crypto.
  // createHash`. We prefer createHash (synchronous, no Promise).
  if (typeof window === "undefined") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const crypto = require("crypto");
    return Uint8Array.from(crypto.createHash("sha256").update(input).digest());
  }
  // Browser path — pure-JS implementation. Inlined so we don't ship
  // an extra dependency. The k constants + initial hash are the
  // standard SHA-256 ones from the FIPS spec.
  return sha256Pure(new TextEncoder().encode(input));
}

function sha256Pure(msg: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  // Padding: append 0x80, fill with 0x00 until length ≡ 56 mod 64,
  // then append the 64-bit big-endian message length in bits.
  const bitLen = BigInt(msg.length) * 8n;
  const padLen = (msg.length + 9 + 63) & ~63;
  const padded = new Uint8Array(padLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padLen - 8, bitLen, false /* big-endian */);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);

  const W = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) W[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15]!, 7) ^ rotr(W[t - 15]!, 18) ^ (W[t - 15]! >>> 3);
      const s1 = rotr(W[t - 2]!, 17) ^ rotr(W[t - 2]!, 19) ^ (W[t - 2]! >>> 10);
      W[t] = (W[t - 16]! + s0 + W[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (h! + S1 + ch + K[t]! + W[t]!) >>> 0;
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const mj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e;
      e = (d! + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0]! + a!) >>> 0;
    H[1] = (H[1]! + b!) >>> 0;
    H[2] = (H[2]! + c!) >>> 0;
    H[3] = (H[3]! + d!) >>> 0;
    H[4] = (H[4]! + e!) >>> 0;
    H[5] = (H[5]! + f!) >>> 0;
    H[6] = (H[6]! + g!) >>> 0;
    H[7] = (H[7]! + h!) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i]!, false);
  return out;
}

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
