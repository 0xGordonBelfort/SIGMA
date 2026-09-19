// Sigma DEX first. External venues only when there is no native pool.
//
// ── THE PRECEDENCE RULE ──
// Founder 2026-08-28: "Do not treat external venues like PumpSwap or Raydium
// as our execution path. Route through Sigma DEX when the pool exists."
//
// This module is the single place that decision is made, so it cannot drift
// into a dozen call sites — the same shape router.ts uses for its own dispatch
// rule. Callers ask routeSolanaSwap() and are TOLD which venue to use; nothing
// downstream may reach for an external adapter on its own.
//
// ── WHY THE CHECK IS STRUCTURAL, NOT A CONVENTION ──
// The external adapters in ./venues.ts are perfectly capable of pricing a mint
// that also has a Sigma pool. If precedence lived in a comment, the first
// caller in a hurry would quote the external pool and we would be paying
// somebody else's LPs to trade a token we make a market in ourselves. So the
// native probe runs FIRST and its result gates whether external code is
// consulted at all.
//
// ── AN HONEST NOTE ON WHAT THIS RETURNS TODAY ──
// sigma-dex is deployed to DEVNET ONLY. A live getAccountInfo for the program
// on mainnet-beta returns null, and exactly one pool exists anywhere (on
// devnet). So for every token on the Live Tokens board — all of which are
// mainnet — this correctly returns "no native pool", every time.
//
// That is not a reason to weaken the rule. The rule is now enforced in code,
// so the day a Sigma pool exists on the cluster being traded, routing switches
// to it with no further work. What must NOT happen is anyone reading the
// all-external outcome as evidence that the native branch is decorative.

import { PublicKey } from "@solana/web3.js";
import { decodePoolAccount, type DexPoolSnapshot } from "@/lib/solana/dexPoolDecode";
import { pickProgramId } from "@/lib/solana/programIds";
import { bestQuote, type PoolState, type Priced, type Quote } from "./venues";
import { poolsForMint } from "./discovery";

/* ── Which sigma-dex are we talking to ───────────────────────── */

/**
 * The DEX program id, or null when unconfigured.
 *
 * Resolved per call rather than at module scope on purpose: dexPrograms.ts
 * resolves at import time and falls back to a PublicKey.default sentinel with
 * a console warning, which is right for a browser hook and wrong here — a
 * server module that silently derived PDAs under the all-zero program would
 * probe an address that can never exist and report "no native pool" for a
 * configuration problem. Null is the honest answer to "which program?".
 */
function dexProgramId(): PublicKey | null {
  const raw = pickProgramId(
    "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET
  );
  if (!raw) return null;
  try {
    const pk = new PublicKey(raw);
    return pk.equals(PublicKey.default) ? null : pk;
  } catch {
    return null;
  }
}

/** Pool PDA — ["pool", token_mint]. Mirrors deriveDexPool in dexPrograms.ts,
 *  but takes the program id explicitly so it is not bound to import-time env. */
function derivePool(programId: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool"), mint.toBuffer()],
    programId
  )[0];
}

/* ── The native probe ────────────────────────────────────────── */

export type NativePool = {
  address: string;
  snapshot: DexPoolSnapshot;
};

export type NativeLookup =
  | { found: true; pool: NativePool }
  | { found: false; reason: string };

type RpcFn = <T>(method: string, params: unknown[]) => Promise<T>;

/**
 * Is there a Sigma DEX pool for this mint on the cluster `rpc` talks to?
 *
 * `rpc` is injected rather than imported so the caller controls the cluster.
 * That matters: the aggregator reads mainnet while sigma-dex currently lives
 * on devnet, and a native pool is only meaningful on the SAME chain as the
 * token being traded. Probing the wrong cluster would answer a different
 * question than the one asked.
 */
export async function findNativePool(
  mint: string,
  rpc: RpcFn
): Promise<NativeLookup> {
  const programId = dexProgramId();
  if (!programId) {
    return {
      found: false,
      reason:
        "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID is not configured — cannot tell whether " +
        "a native pool exists, so external routing is NOT justified by this result",
    };
  }

  let mintPk: PublicKey;
  try {
    mintPk = new PublicKey(mint);
  } catch {
    return { found: false, reason: `${mint} is not a Solana mint` };
  }

  const pool = derivePool(programId, mintPk);
  const res = await rpc<{ value: { owner: string; data: [string, string] } | null }>(
    "getAccountInfo",
    [pool.toBase58(), { encoding: "base64" }]
  );
  const acc = res?.value;
  if (!acc) return { found: false, reason: "no Sigma DEX pool for this mint on this cluster" };

  // OWNER CHECK, NOT OPTIONAL. dexPoolDecode's own header warns that the
  // launchpad Config shares a discriminator with the DEX Config because both
  // accounts are named `Config`; the same collision class applies to any
  // program whose account is named `Pool` (PumpSwap's is — verified: its
  // discriminator f19a6d0411b16dbc is byte-identical to ours). Decoding by
  // discriminator alone would happily read a foreign account as a Sigma pool.
  if (acc.owner !== programId.toBase58()) {
    return {
      found: false,
      reason: `account at the pool PDA is owned by ${acc.owner}, not sigma-dex`,
    };
  }

  const snapshot = decodePoolAccount(Buffer.from(acc.data[0], "base64"));
  if (!snapshot) return { found: false, reason: "pool account failed to decode" };
  if (snapshot.tokenMint !== mint) {
    return { found: false, reason: "pool decodes to a different mint" };
  }
  if (snapshot.solReserves <= 0n || snapshot.tokenReserves <= 0n) {
    return { found: false, reason: "native pool exists but is empty" };
  }

  return { found: true, pool: { address: pool.toBase58(), snapshot } };
}

/* ── The router ──────────────────────────────────────────────── */

export type SolanaRoute =
  | { venue: "sigma-dex"; pool: NativePool }
  | { venue: "external"; quote: Quote; pools: PoolState[]; nativeMiss: string };

/**
 * Pick the venue for a Solana swap. Native first, always.
 *
 * The external branch carries `nativeMiss` — the reason the native probe came
 * back empty — so that a log or a support ticket can always answer "why did
 * this trade leave our own DEX?" without re-deriving anything. An external
 * fill with no recorded reason is exactly how a routing rule quietly rots.
 */
export async function routeSolanaSwap(
  args: {
    /** The token being bought or sold. */
    mint: string;
    /** What the user is paying in, for the external branch (usually WSOL). */
    inputMint: string;
    amountIn: bigint;
  },
  rpc: RpcFn
): Promise<Priced<SolanaRoute>> {
  const native = await findNativePool(args.mint, rpc);
  if (native.found) {
    return { ok: true, value: { venue: "sigma-dex", pool: native.pool } };
  }

  // Only now may external adapters be consulted.
  const { states, skipped } = await poolsForMint(args.mint, { max: 8 });
  if (states.length === 0) {
    const why = skipped.length
      ? skipped.map((s) => `${s.dexId}: ${s.reason}`).join("; ")
      : "no pools found";
    return {
      ok: false,
      reason: `no Sigma DEX pool (${native.reason}) and no priceable external pool (${why})`,
    };
  }

  const quote = bestQuote(states, args.inputMint, args.amountIn, args.mint);
  if (!quote.ok) {
    return {
      ok: false,
      reason: `no Sigma DEX pool (${native.reason}) and external quote failed: ${quote.reason}`,
    };
  }

  return {
    ok: true,
    value: {
      venue: "external",
      quote: quote.value,
      pools: states,
      nativeMiss: native.reason,
    },
  };
}
