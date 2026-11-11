import "server-only";

// EVM NFT deploy READINESS — split out of evmNftServer.ts so the mint adapter
// (and the gate that imports it, scripts/verify-robinhood-nft.ts) can ask
// "is the EVM deploy offered here?" without pulling Prisma into its graph.

import { getAddress, isAddress } from "viem";

import { toSigmaChain } from "@/lib/mint/chains";
import type { EvmMintChain } from "@/lib/wallets/evmChains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";

/** The env var that names Sigma's EVM treasury — the address every
 *  collection's `treasury` immutable is set to (1% of every mint, Sigma's
 *  leg of every split royalty). One address for both EVM chains: an EOA or a
 *  multisig deployed at the same address on each. */
export const EVM_TREASURY_ENV = "NEXT_PUBLIC_PLATFORM_TREASURY_EVM";

/** Sigma's EVM treasury, checksummed — or null when unset/invalid. Null is
 *  FAIL CLOSED: no collection can be offered for deploy without it, because
 *  `treasury` is immutable and a wrong one is permanent. */
export function expectedEvmTreasury(): `0x${string}` | null {
  const raw = process.env[EVM_TREASURY_ENV]?.trim();
  if (!raw || !isAddress(raw)) return null;
  const a = getAddress(raw);
  return a === "0x0000000000000000000000000000000000000000" ? null : a;
}

/** The env var that names the app's public origin. The EVM path reads it
 *  for ONE thing: the metadata root written into a collection's contract. */
export const EVM_APP_URL_ENV = "NEXT_PUBLIC_APP_URL";

/**
 * The origin written into a collection's on-chain baseURI — or null when this
 * deployment has no usable one. Null is FAIL CLOSED, the same way a missing
 * treasury is: the deploy is not offered.
 *
 * WHY THIS NEVER READS THE REQUEST (review 2026-11-15, launch blocker). The
 * baseURI is permanent in practice: the app has no setBaseURI surface, so a
 * creator cannot repair a wrong one from Sigma. It used to fall back to the
 * request's own origin whenever the variable was unset or a dev value, which
 * baked in whichever host the creator happened to be browsing — a
 * per-deployment preview URL that is later removed or sits behind a login, or
 * http://localhost:3000 from a dev server pointed at mainnet. Every wallet
 * and marketplace would then read tokenURI from a host that does not answer,
 * for every token of that collection, for good. A redirect target can follow
 * the request (src/lib/appOrigin.ts does, rightly); a value that is written
 * to a chain cannot.
 *
 * Usable means: an https origin with nothing after the host, whose host is a
 * public name — not localhost / *.localhost / *.local / *.test, not a bare IP
 * address — and is not THIS deployment's own per-deployment or per-branch
 * host (VERCEL_URL / VERCEL_BRANCH_URL, which Vercel sets on every build) nor
 * a `-git-` branch alias. A stable alias on the same platform (the beta's own
 * address is one) is accepted: what is refused is a host that exists only as
 * long as one build or one branch does.
 */
export function evmNftCanonicalOrigin(): string | null {
  const configured = process.env[EVM_APP_URL_ENV]?.trim().replace(/\/+$/, "") ?? "";
  if (!/^https:\/\/[^/?#@\s]+$/.test(configured)) return null;
  let host: string;
  try {
    const u = new URL(configured);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    host = u.hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "localhost" || /\.(localhost|local|test)$/.test(host)) return null;
  // A bare address (IPv4, or IPv6 in brackets) is a machine, not a public name.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) return null;
  if (!host.includes(".")) return null;
  const ownHosts = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]
    .map((h) => h?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter((h): h is string => !!h);
  if (ownHosts.includes(host)) return null;
  if (/-git-[^.]*\.vercel\.app$/.test(host)) return null;
  return configured;
}

export type EvmNftReadiness = { ready: true } | { ready: false; reason: string };

// The three refusals, as VIEWER COPY: `reason` is served to the browser (GET
// /api/mint/chains, POST /api/collections, /evm/deploy-args), and no raw
// internals reach the client (founder 2026-11-12). The mint adapter's
// logReadinessRefusal() maps each back to what is actually missing and writes
// that to the server log — which is why the three sentences must stay
// DISTINCT: the log is keyed on them.
//
// Old developer wording: "NEXT_PUBLIC_PLATFORM_TREASURY_EVM is not set, so
// this deployment has no EVM treasury to write into a collection …".
export const EVM_NFT_TREASURY_REASON = "Creating collections on this chain isn't available yet.";
// Developer wording: "NEXT_PUBLIC_APP_URL is not a usable public https origin,
// so there is no permanent metadata address to write into a collection."
export const EVM_NFT_ORIGIN_REASON = "Creating collections on this chain isn't switched on here yet.";
// Old developer wording: "No RPC configured for <chain>: <the thrown message>".
export const EVM_NFT_RPC_REASON =
  "Creating collections on this chain isn't available right now — try again shortly.";

/** Can this deployment offer an EVM collection deploy on `chain`? True only
 *  when the treasury is configured, the app has a permanent public origin to
 *  write into the contract, and an RPC is resolvable for the chain (the
 *  server must be able to re-read the deploy). */
export function evmNftReady(chain: EvmMintChain): EvmNftReadiness {
  if (!expectedEvmTreasury()) {
    return { ready: false, reason: EVM_NFT_TREASURY_REASON };
  }
  if (!evmNftCanonicalOrigin()) {
    return { ready: false, reason: EVM_NFT_ORIGIN_REASON };
  }
  try {
    evmRpcUrl(toSigmaChain(chain));
  } catch {
    return { ready: false, reason: EVM_NFT_RPC_REASON };
  }
  return { ready: true };
}
