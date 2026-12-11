// External wallet linking: the message a wallet signs, and the check the
// server runs on that signature before any Wallet row is written.
//
// ── WHY THE SERVER CHECKS THE SIGNATURE ITSELF ──
// The link route used to accept an address array from the browser, and that
// was a live money-fabrication path (see src/app/api/wallets/link/route.ts).
// Embedded wallets are now attested by Privy's identity token. An EXTERNAL
// wallet (Phantom, Backpack, MetaMask) has no Privy record, so the only proof
// that the person holding this Sigma session controls it is a signature from
// its key over a message that names THIS account. The server rebuilds that
// message from its own session and its own clock and verifies the signature
// against it. Nothing the client says about the address is trusted, and no
// key is ever imported.
//
// ── THE MESSAGE ──
// EIP-4361 (Sign-In with Ethereum) for EVM and its Solana twin (Sign In With
// Solana) for Phantom and Backpack. Using the standard shape buys one real
// protection: those wallets parse it and warn the user when the domain in the
// message is not the site asking, so a lookalike site cannot quietly collect
// a link signature for sigmadex.io. The account binding is the Request ID
// (the Sigma user id) and the statement (the @handle).
//
// Replays: a signed message is bound to one user id, one address, one domain
// and a ten-minute window, so a replay can only re-link the same wallet to the
// same account, which is already the end state. No nonce store is needed.
//
// Pure on purpose: no database, no env, no network. scripts/verify-wallet-link.ts
// runs every case offline.

import nacl from "tweetnacl";
import bs58 from "bs58";
import { getAddress, isAddress, recoverMessageAddress } from "viem";
import { isValidSolana } from "@/lib/wallets";

export const LINK_CHAIN_TYPES = ["solana", "ethereum"] as const;
export type LinkChainType = (typeof LINK_CHAIN_TYPES)[number];

/** How long a challenge stays signable. */
export const LINK_TTL_MS = 10 * 60_000;
/** Tolerance for an Issued At slightly ahead of this server's clock (another
 *  instance issued it). */
export const LINK_SKEW_MS = 60_000;

/** Server-generated: 16 random bytes as lowercase hex. EIP-4361 wants at least
 *  eight alphanumeric characters. */
const NONCE_RE = /^[0-9a-f]{32}$/;
/** Handles go into a signed line, so anything that could break the line or the
 *  EIP-4361 grammar is left out and the statement falls back to the plain form. */
const HANDLE_RE = /^[A-Za-z0-9_]{1,32}$/;
/** Request IDs are Sigma user ids (cuid): EIP-4361 `pchar` only. */
const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type LinkMessageInput = {
  chainType: LinkChainType;
  /** The wallet's address. Base58 for Solana; any case for EVM (the message
   *  carries the EIP-55 form, which EIP-4361 requires). */
  address: string;
  /** EIP-155 chain id the EVM wallet reported. EIP-4361 requires one; it does
   *  not limit the link, since an EOA is the same account on every EVM chain.
   *  Ignored for Solana. */
  chainId: number;
  /** host[:port] the page was served from. */
  domain: string;
  /** The page's origin. */
  uri: string;
  userId: string;
  handle: string | null;
  nonce: string;
  /** ISO-8601, exactly as Date#toISOString() prints it. */
  issuedAt: string;
};

export function isLinkChainType(v: unknown): v is LinkChainType {
  return v === "solana" || v === "ethereum";
}

export function isLinkNonce(v: unknown): v is string {
  return typeof v === "string" && NONCE_RE.test(v);
}

/** A chain id the message can carry: a positive safe integer. */
export function isLinkChainId(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

/**
 * The stored form of an address, or null when it is not one. Lowercase for
 * EVM (the Wallet table's CHECK constraint), verbatim base58 for Solana, and a
 * Solana address must decode to 32 bytes, not merely look like base58.
 */
export function normalizeLinkAddress(
  chainType: LinkChainType,
  address: unknown
): string | null {
  if (typeof address !== "string") return null;
  const a = address.trim();
  if (chainType === "ethereum") {
    return isAddress(a, { strict: false }) ? a.toLowerCase() : null;
  }
  return isValidSolana(a) ? a : null;
}

export function linkExpiresAt(issuedAt: string): string {
  return new Date(Date.parse(issuedAt) + LINK_TTL_MS).toISOString();
}

/**
 * The exact text the wallet signs. The server calls this twice: once to hand
 * the challenge out, once to rebuild it from its own session when the
 * signature comes back. The client never sends the text back to be trusted.
 */
export function buildLinkMessage(input: LinkMessageInput): string {
  const { chainType, domain, uri, userId, handle, nonce, issuedAt } = input;
  const ethereum = chainType === "ethereum";
  const address = ethereum ? getAddress(input.address) : input.address;
  const statement =
    handle && HANDLE_RE.test(handle)
      ? `Link this wallet to Sigma account @${handle}.`
      : "Link this wallet to your Sigma account.";
  const lines = [
    `${domain} wants you to sign in with your ${ethereum ? "Ethereum" : "Solana"} account:`,
    address,
    "",
    statement,
    "",
    `URI: ${uri}`,
    "Version: 1",
  ];
  if (ethereum) lines.push(`Chain ID: ${input.chainId}`);
  lines.push(
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    `Expiration Time: ${linkExpiresAt(issuedAt)}`,
    `Request ID: ${userId}`
  );
  return lines.join("\n");
}

/** Whether every field the message is built from is well formed. A route
 *  that gets `false` answers 400 before it verifies anything. */
export function linkInputIsWellFormed(input: LinkMessageInput): boolean {
  if (!isLinkChainType(input.chainType)) return false;
  if (normalizeLinkAddress(input.chainType, input.address) === null) return false;
  if (input.chainType === "ethereum" && !isLinkChainId(input.chainId)) return false;
  if (!isLinkNonce(input.nonce)) return false;
  if (!USER_ID_RE.test(input.userId)) return false;
  if (!input.domain || /[\s/]/.test(input.domain)) return false;
  if (!/^https?:\/\/[^\s/]+$/.test(input.uri)) return false;
  return linkWindow(input.issuedAt, Date.parse(input.issuedAt)) !== "malformed";
}

export type LinkWindow = "ok" | "expired" | "early" | "malformed";

/**
 * Is a challenge issued at `issuedAt` still signable at `nowMs`? Only the
 * canonical toISOString() form is accepted, so the same instant cannot be
 * spelled two ways in a signed line.
 */
export function linkWindow(issuedAt: unknown, nowMs: number): LinkWindow {
  if (typeof issuedAt !== "string") return "malformed";
  const t = Date.parse(issuedAt);
  if (!Number.isFinite(t) || new Date(t).toISOString() !== issuedAt) return "malformed";
  if (t > nowMs + LINK_SKEW_MS) return "early";
  if (nowMs > t + LINK_TTL_MS) return "expired";
  return "ok";
}

/**
 * Did `address`'s key sign exactly `message`?
 *
 * Solana: an ed25519 signature (base64, 64 bytes) over the message's UTF-8
 * bytes, as Phantom's and Backpack's signMessage produce it.
 * EVM: an EIP-191 personal_sign signature (0x + 65 bytes) that recovers to the
 * address. EOAs only; a contract wallet (EIP-1271) is not a MetaMask account
 * and is refused.
 *
 * Never throws: anything malformed is simply not a valid signature.
 */
export async function verifyLinkSignature(args: {
  chainType: LinkChainType;
  address: string;
  message: string;
  signature: string;
}): Promise<boolean> {
  const { chainType, address, message, signature } = args;
  try {
    if (chainType === "solana") {
      if (normalizeLinkAddress("solana", address) === null) return false;
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return false;
      const sig = Uint8Array.from(Buffer.from(signature, "base64"));
      const pub = bs58.decode(address);
      if (sig.length !== nacl.sign.signatureLength) return false;
      if (pub.length !== nacl.sign.publicKeyLength) return false;
      return nacl.sign.detached.verify(new TextEncoder().encode(message), sig, pub);
    }
    const expected = normalizeLinkAddress("ethereum", address);
    if (expected === null) return false;
    if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
    const recovered = await recoverMessageAddress({
      message,
      signature: signature as `0x${string}`,
    });
    return recovered.toLowerCase() === expected;
  } catch {
    return false;
  }
}
