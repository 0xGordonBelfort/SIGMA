// A linked wallet's own stock buy: what the server needs to build it, bind it
// and relay it — and nothing that touches the USD ledger.
//
// Founder, 2026-12-11 (relayed by the audit session): "own funds, external
// wallet pays its own USDC and gas, fee collected on-chain in the same
// transaction. Build the fee collection module first, then the
// external-wallet buy route." The fee module is src/lib/execution/feeLeg.ts;
// this is the route's pure half (the routes are src/app/api/wallets/linked-buy).
//
// ══════════════════════════════════════════════════════════════════════════
//  NO LEDGER, ON PURPOSE
// ══════════════════════════════════════════════════════════════════════════
// The USD balance is a claim on USDC held in the Sigma (embedded) wallets. A
// linked wallet's USDC is the person's own and is never credited:
// LEDGER_WALLET_WHERE (custody.ts) keeps EXTERNAL rows out of the deposit
// watcher, reconcile, /api/ledger/custody, /api/positions, resolveWallet and
// both submit routes. So this buy locks nothing, posts nothing and settles
// nothing: the wallet spends its own USDC and pays its own SOL, and the stock
// lands in it. Reconcile is unaffected because the wallet was never custody —
// its USDC falling is not custody falling.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE FEE RIDES, OR THE BUY IS REFUSED
// ══════════════════════════════════════════════════════════════════════════
// Sigma's fee is collected inside the buy's own transaction by the stock
// rail's fee leg — one USDC TransferChecked, wallet → fee treasury, appended
// LAST by RelayProvider.build({ feeLeg }), simulated and spend-bounded with
// the swap. The ledger rail BOOKS the fee when the leg cannot ride; a linked
// wallet has no balance to book against, so here the buy is refused instead
// (linkedBuyFeeRefusal). Never fee-free. Proposed by the stocks session and
// the audit session as the default; the founder's confirmation is asked in
// the wallet session's window.
//
// ⚠️ ENFORCED BY WHAT SIGMA BUILDS AND RELAYS, NOT BY A SECOND SIGNATURE. The
// linked wallet is the only signer (it pays its own gas), so nothing stops the
// owner of that key from rebuilding the swap without the leg and sending it
// through any RPC — exactly as they could use the venue directly. What Sigma
// guarantees is that every buy IT builds carries the leg, and that its relay
// broadcasts only those bytes (the binding below).
//
// ══════════════════════════════════════════════════════════════════════════
//  ITS OWN BINDING, NOTHING STORED
// ══════════════════════════════════════════════════════════════════════════
// The ledger rail binds bytes to a CrossChainIntent row (builtMessageHash) and
// its /submit refuses without a ledger lock. This route has neither, and needs
// no table: the quote hands back a MAC'd binding — user, wallet, mint, the
// notional and fee, the SHA-256 of the exact message built (fee leg included)
// and an expiry — and /submit relays only a transaction whose message hashes
// to it, carrying that wallet's valid ed25519 signature. The bytes themselves
// die with their blockhash (~60–90 s); the binding's clock is only the outer
// bound. The MAC key is a purpose-bound subkey of PRIVY_APP_SECRET, the same
// pattern as the creator-subscription quote (creator-subs checkout route).
//
// ── NOT `import "server-only"`, AND NO IO ──
// scripts/verify-wallet-link.ts drives every function here under plain tsx.
// The env is read only when a function is CALLED.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import nacl from "tweetnacl";
import { PublicKey, type VersionedTransaction } from "@solana/web3.js";
import type { FeeLegBookedReason, FeeLegRecord } from "@/lib/execution/feeLeg";

/** The binding's outer clock. The bytes die with their blockhash first; this
 *  only covers read + approve in the wallet's own window. */
export const LINKED_BUY_TTL_MS = 120_000;

/** SOL a linked wallet must hold before a stock buy is built: the network fee
 *  and the stock's own token account (Relay's same-chain estimate in the
 *  intents quote route). The route's spend bound caps what it may take. */
export const LINKED_BUY_MIN_LAMPORTS = 5_000_000n;

type Env = Record<string, string | undefined>;

/** Purpose-bound MAC key, or null when the server secret is absent (then no
 *  binding is issued and no buy is built). */
export function linkedBuyKey(env: Env = process.env): Buffer | null {
  const secret = env.PRIVY_APP_SECRET?.trim();
  if (!secret) return null;
  return createHmac("sha256", secret).update("sigma:linked-buy-binding:v1").digest();
}

/** What the quote binds and /submit checks. Short keys: it rides in a URL-safe
 *  token the client hands back verbatim. Amounts are decimal strings (no
 *  bigint in JSON). */
export type LinkedBuyBinding = {
  v: 1;
  /** Sigma user id. */
  u: string;
  /** The linked wallet: fee payer, signer, sender and recipient. */
  a: string;
  /** The stock's mint. */
  m: string;
  /** SHA-256 (hex) of the exact message built — the fee leg included. */
  h: string;
  /** Notional, micro-USD. */
  n: string;
  /** Sigma's fee, micro-USD — moved by the leg in these bytes. */
  f: string;
  /** Expiry, ms since epoch. */
  x: number;
};

const HEX64 = /^[0-9a-f]{64}$/;
const DIGITS = /^[0-9]{1,20}$/;

export function signLinkedBuyBinding(b: LinkedBuyBinding, key: Buffer): string {
  const body = Buffer.from(JSON.stringify(b)).toString("base64url");
  const mac = createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${mac}`;
}

/** The binding, or null for anything forged, malformed or truncated. Expiry
 *  and the user are the CALLER's checks (they answer differently). */
export function readLinkedBuyBinding(token: unknown, key: Buffer): LinkedBuyBinding | null {
  if (typeof token !== "string" || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, mac] = parts;
  const want = createHmac("sha256", key).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  if (
    o.v !== 1 ||
    typeof o.u !== "string" ||
    !o.u ||
    typeof o.a !== "string" ||
    typeof o.m !== "string" ||
    typeof o.h !== "string" ||
    !HEX64.test(o.h) ||
    typeof o.n !== "string" ||
    !DIGITS.test(o.n) ||
    typeof o.f !== "string" ||
    !DIGITS.test(o.f) ||
    typeof o.x !== "number" ||
    !Number.isFinite(o.x)
  ) {
    return null;
  }
  return { v: 1, u: o.u, a: o.a, m: o.m, h: o.h, n: o.n, f: o.f, x: o.x };
}

/** SHA-256 hex of a Solana message's bytes (signatures excluded, so signing
 *  does not change it) — the same digest the intents rail binds. */
export function messageHashHex(messageBytes: Uint8Array): string {
  return createHash("sha256").update(Buffer.from(messageBytes)).digest("hex");
}

/** A base58 Solana address in canonical form, or null. */
export function canonicalSolanaAddress(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length < 32 || raw.length > 44) return null;
  try {
    const k = new PublicKey(raw);
    return k.toBase58() === raw ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Is `tx` signed by `address` alone, as its fee payer, with a signature that
 * verifies over its own message? Returns why not, or null.
 *
 * The buy's only signer is the linked wallet (sender, fee payer and the fee
 * leg's authority), so exactly one signature is required and it must be the
 * first account's. Verified here with ed25519 rather than left to the RPC's
 * preflight, so a bad signature is refused before anything is broadcast.
 */
export function linkedSignatureProblem(tx: VersionedTransaction, address: string): string | null {
  const required = tx.message.header.numRequiredSignatures;
  if (required !== 1) return `${required} signatures are required, not 1`;
  const payer = tx.message.staticAccountKeys[0];
  if (!payer || payer.toBase58() !== address) return "the fee payer is not the linked wallet";
  const sig = tx.signatures[0];
  if (!sig || sig.length !== 64 || sig.every((b) => b === 0)) return "the transaction is not signed";
  if (!nacl.sign.detached.verify(tx.message.serialize(), sig, payer.toBytes())) {
    return "the signature does not verify";
  }
  return null;
}

/** Why the fee leg could not ride, in words a ticket can show. */
const LEG_REASON_SENTENCE: Partial<Record<FeeLegBookedReason, string>> = {
  payer_short_of_fee: "this wallet's USDC covers the order but not Sigma's fee",
  tx_too_large: "this route is too large to carry Sigma's fee in the same transaction",
  leg_failed_simulation: "the order did not simulate with Sigma's fee in it",
  treasury_account_missing: "Sigma's fee account isn't ready",
  treasury_account_invalid: "Sigma's fee account isn't ready",
  unsupported_sell_token: "this order doesn't spend USDC",
  provider_cannot_pair: "this route can't carry Sigma's fee in the same transaction",
};

/**
 * The founder's rule as a gate: a linked-wallet buy is built only when its
 * bytes carry Sigma's fee ("embedded"). Anything else — no record, a booked
 * record for any reason — is a refusal, never a fee-free buy. Returns the
 * refusal, or null when the leg rides.
 */
export function linkedBuyFeeRefusal(
  record: FeeLegRecord | null | undefined,
  symbol: string
): { code: "FEE_LEG_UNAVAILABLE"; reason: string; detail: string } | null {
  if (record && record.status === "embedded") return null;
  const reason = record && record.status === "booked" ? record.reason : "no_record";
  const why =
    record && record.status === "booked" ? LEG_REASON_SENTENCE[record.reason] ?? null : null;
  return {
    code: "FEE_LEG_UNAVAILABLE",
    reason,
    detail:
      `${symbol} can't be bought from this wallet right now` +
      (why ? ` — ${why}` : "") +
      `. Switch to your Sigma wallet to buy it from your balance. Nothing was charged.`,
  };
}

/** The refusal when Sigma's fee cannot be collected from ANY linked wallet
 *  right now (no fee treasury named, or it is not ready) — said before
 *  anything is priced or built. */
export function linkedBuyClosedDetail(symbol: string): string {
  return `${symbol} can't be bought from a connected wallet yet. Switch to your Sigma wallet to buy it from your balance. Nothing was charged.`;
}
