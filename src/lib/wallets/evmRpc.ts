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

import { ETHEREUM_IS_TESTNET, ROBINHOOD_IS_TESTNET, type SigmaChain } from "@/lib/wallets/chains";

/** Operator overrides. Set these in production — the fallbacks are public. */
const ENV_RPC: Partial<Record<SigmaChain, string | undefined>> = {
  base: process.env.BASE_RPC_URL,
  bsc: process.env.BSC_RPC_URL,
  robinhood: process.env.ROBINHOOD_RPC_URL,
  // Follows NEXT_PUBLIC_ETHEREUM_NETWORK (chains.ts). A mainnet
  // ETHEREUM_RPC_URL must never serve a Sepolia-pointed registry (or the
  // reverse), so each network reads its OWN variable.
  ethereum: ETHEREUM_IS_TESTNET ? process.env.ETHEREUM_SEPOLIA_RPC_URL : process.env.ETHEREUM_RPC_URL,
  hyperevm: process.env.HYPEREVM_RPC_URL,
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
  // Follows NEXT_PUBLIC_ROBINHOOD_NETWORK (chains.ts): the testnet node when
  // the registry's robinhood entry IS the testnet, mainnet otherwise. Both
  // verified by eth_chainId (4663 / 46630). ROBINHOOD_RPC_URL still overrides
  // either — and must then serve the network the registry names, which every
  // EVM deploy script checks and the app's chain id probe would also catch.
  robinhood: ROBINHOOD_IS_TESTNET
    ? "https://rpc.testnet.chain.robinhood.com"
    : "https://rpc.mainnet.chain.robinhood.com",
  // Verified the way this file's header demands — a FILTERED eth_getLogs over
  // an OLD range, not just eth_chainId: 1,391 logs in 240ms, ~2 days back.
  // drpc is also the one endpoint that passed BOTH workloads for Base.
  //
  // ⚠️ A 400-block window of mainnet USDC Transfers times this out (HTTP 408).
  // That is result-set size, not an endpoint defect — mainnet USDC is the
  // busiest contract there is. The watcher scans narrow windows, and a narrow
  // window is what was probed.
  //
  // Sepolia (NEXT_PUBLIC_ETHEREUM_NETWORK=sepolia): publicnode, the same
  // fallback scripts/evm/chainTargets.ts uses for its `sepolia` target. It is
  // used for NFT deploy/mint reads only — no deposit watcher runs on Sepolia
  // (depositsWatched false), so the getLogs archive trap above does not apply.
  ethereum: ETHEREUM_IS_TESTNET ? "https://ethereum-sepolia-rpc.publicnode.com" : "https://eth.drpc.org",
  // ⚠️⚠️ NOT PRODUCTION-GRADE — SET HYPEREVM_RPC_URL BEFORE ENABLING DEPOSITS.
  //
  // This public endpoint caps filtered eth_getLogs at 1,000 blocks
  // ("query exceeds max block range 1000") and rate-limits. HyperEVM produces
  // a block every 0.984s measured, so 1,000 blocks is ~16 MINUTES of history:
  // fall further behind than that and the watcher CANNOT catch up. That is
  // Base's 14.6-hour trap above, with a much shorter fuse.
  //
  // It is here so reads, quotes and balances work today. Deposits must not be
  // enabled against it — which is enforced by DEPOSIT_CHAINS (the env list the
  // deposit watcher reads; it defaults to
  // "solana,base,bsc,robinhood,ethereum", with hyperevm deliberately absent),
  // NOT by moneyEnabled.
  //
  // ⚠️ This used to read "CHAINS.hyperevm.moneyEnabled is false". That is no
  // longer true — hyperevm was money-enabled on 2026-08-28 (founder) once the
  // quoter, router and WHYPE were proven on chain, so withdrawals and
  // cross-chain buys DO run against it. Reading the old sentence, a maintainer
  // would conclude the chain was entirely switched off and that deposits were
  // therefore already impossible. They are prevented by a different mechanism,
  // and that mechanism is an env var with a default — so anyone adding
  // "hyperevm" to DEPOSIT_CHAINS re-opens the catch-up trap described above.
  hyperevm: "https://rpc.hyperliquid.xyz/evm",
};

export function evmRpcUrl(chain: SigmaChain): string {
  const url = ENV_RPC[chain] ?? DEFAULT_RPC[chain];
  if (!url) throw new Error(`no RPC configured for ${chain}`);
  return url;
}

/**
 * A second node, for one question only: the receipt of a transaction whose id is known.
 *
 * BNB's usual one has thrown that away after 75 minutes. This is the network's own: on
 * 2027-01-02 it had all twenty that it was asked for, from an hour up to 180 days old, and null
 * for an id that doesn't exist. bsc.drpc.org says null for many that do. Like all of its
 * family it refuses eth_getLogs, and it has no old counts either.
 */
const RECEIPTS_RPC: Partial<Record<SigmaChain, string>> = { bsc: "https://bsc-dataseed.bnbchain.org" };

export const evmReceiptsUrl = (chain: SigmaChain): string | null => RECEIPTS_RPC[chain] ?? null;
