// NOT `import "server-only"` — shared with the plain Node sidecars in
// scripts/, same as the ledger modules.

// ONE EVM RPC table for the whole codebase.
//
// ── WHY THIS IS EXTRACTED ──
// This table lived only in scripts/usdc-deposit-watcher.ts. Its `bsc` entry was
// bsc-dataseed1.defibit.io, which answers eth_chainId and eth_blockNumber
// perfectly and REFUSES eth_getLogs outright — even for a single block. The
// result was silent and total: the eip155:56 cursor was never written once, so
// BNB deposits were never scanned and any USDC sent there would have sat
// uncredited indefinitely.
//
// A second copy of that table anywhere else is a second chance to reintroduce
// exactly that bug, with a different symptom, in a file nobody thinks to check.
// So there is one copy, here, and every caller reads it.
//
// ── HOW TO VERIFY A REPLACEMENT ──
// Probe eth_getLogs, not just eth_chainId. BSC dataseed nodes as a family
// disable getLogs while looking healthy on every other method.

import type { SigmaChain } from "@/lib/wallets/chains";

/** Operator overrides. Set these in production — the fallbacks are public. */
const ENV_RPC: Partial<Record<SigmaChain, string | undefined>> = {
  base: process.env.BASE_RPC_URL,
  bsc: process.env.BSC_RPC_URL,
  robinhood: process.env.ROBINHOOD_RPC_URL,
};

/**
 * Public fallbacks. Every value verified by querying the endpoint directly —
 * including eth_getLogs — never copied from a chain-list site. A wrong RPC is
 * an attack surface, not just a broken link.
 */
const DEFAULT_RPC: Partial<Record<SigmaChain, string>> = {
  base: "https://mainnet.base.org",
  // NOT a dataseed node. See the header.
  bsc: "https://bsc-rpc.publicnode.com",
  robinhood: "https://rpc.mainnet.chain.robinhood.com",
};

export function evmRpcUrl(chain: SigmaChain): string {
  const url = ENV_RPC[chain] ?? DEFAULT_RPC[chain];
  if (!url) throw new Error(`no RPC configured for ${chain}`);
  return url;
}
