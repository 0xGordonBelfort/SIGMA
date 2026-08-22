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
  // ── THIS ENDPOINT HAS NOW FAILED TWICE, DIFFERENTLY. READ BOTH. ──
  // mainnet.base.org answers single reads fine but rate-limits bursts —
  // measured 5/12 concurrent reads succeeding — and a swap quote consequently
  // reported "no liquidity" for a pair with two healthy pools.
  //
  // So this was moved to base-rpc.publicnode.com, which does 12/12. That fixed
  // the burst and broke the deposit watcher: publicnode refuses eth_getLogs
  // over anything but a recent window with "Archive requests require a personal
  // token". Base deposits stopped being credited for 14.6 hours (cursor stuck
  // 26,195 blocks back) before anyone noticed.
  //
  // The trap is the shape of that failure, not the failure itself: publicnode
  // serves the query fine WHILE the watcher is current, and refuses exactly the
  // deep range needed to catch up. Once you fall behind you cannot recover.
  //
  // drpc.org is the only candidate that passes BOTH workloads. Verified against
  // the founder's real Base deposit rather than an empty range:
  //   burst              12/12 concurrent reads
  //   filtered getLogs   FOUND the deposit — 5.104766 USDC — over a range
  //                      publicnode refused outright
  //
  // TO REPLACE THIS: probe a FILTERED eth_getLogs over an OLD range, and check
  // it returns a log you already know exists. An unfiltered probe just measures
  // result-set limits and tells you nothing (it misled me twice today).
  base: "https://base.drpc.org",
  // NOT a dataseed node. See the header. Still publicnode: BSC is CURRENT and
  // serving filtered getLogs today. But it is one outage away from Base's trap
  // above — if this cursor ever falls behind, expect the same archive refusal
  // and move it to bsc.drpc.org.
  bsc: "https://bsc-rpc.publicnode.com",
  robinhood: "https://rpc.mainnet.chain.robinhood.com",
};

export function evmRpcUrl(chain: SigmaChain): string {
  const url = ENV_RPC[chain] ?? DEFAULT_RPC[chain];
  if (!url) throw new Error(`no RPC configured for ${chain}`);
  return url;
}
