/**
 * Per-chain DEPLOY targets for the Sigma EVM launchpad: chain ids, RPC env
 * names, explorers, and the NATIVE graduation target each chain's curve is
 * built for. Review 2026-11-01 (EVM fixes): the graduation point is a deploy
 * parameter (the constructor's `initVirtualQuote_`, derived from the target by
 * the 85/30 curve shape), so one contract serves every chain and only this map
 * differs.
 *
 * Selected with `--chain <key>` (see `selectDeployTarget`). With no `--chain`
 * the scripts behave EXACTLY as before: Robinhood mainnet, or the Robinhood
 * testnet with `--testnet` (robinhoodTarget.ts is still the source of truth
 * for those two Chain objects).
 *
 * ⚠️ NO NON-ROBINHOOD CHAIN HAS BEEN DEPLOYED TO. Ethereum, Base and BNB were
 * "external" chains (traded via deBridge, no Sigma contracts) at ea096293.
 * These entries are scaffolding for a future deploy: nothing in src/ reads
 * them, and every script still asks the node its chain id and refuses a
 * mismatch before signing anything.
 *
 * ── Graduation targets ──
 *   Robinhood / Ethereum / Base   4.2 ETH  (fixed; ≈ 85 SOL, mirrors Pons)
 *   BNB Smart Chain              12.6 BNB  (fixed)
 * These are NATIVE amounts and do not move with the USD price. The minimum
 * buy is the only USD-denominated deploy input (`--eth-usd`, read as the
 * NATIVE asset's USD price — BNB/USD on BSC).
 *
 * ── Timing (snipe tax, stall clock, TWAP, timelock) ──
 * Every time rule in the contracts reads `block.timestamp`, which is whole
 * SECONDS on every chain here. The snipe tax (SNIPE_TAX_OPENING_BPS 99%,
 * halving per tier, zero after three tiers) uses a per-chain TIER LENGTH,
 * `snipeTaxStepSeconds` (review 2026-11-04): 1 s on sub-second chains (the
 * Solana schedule), one block on Ethereum (12 s) and Base (2 s), with a
 * delayed open rounded up to a whole tier so it lands on a block. See
 * `snipeTaxNote` on each entry. The 30-minute TWAP, 48 h
 * timelock, 24 h Bagwork window and 90-day stall period are long enough that
 * block-time differences do not matter for them.
 *
 * ── WBNB ──
 * Not needed. The curve and pool are quoted in the NATIVE asset through
 * msg.value; nothing wraps it. On BSC that native asset is BNB.
 */
import { defineChain, type Chain } from "viem";
import { robinhoodChain } from "../../src/lib/wallets/robinhoodChain";
import { robinhoodTestnetChain } from "./robinhoodTarget";

const ETH_4_2 = 4_200_000_000_000_000_000n; // 4.2 ETH
const BNB_12_6 = 12_600_000_000_000_000_000n; // 12.6 BNB

export type DeployTargetKey =
  | "robinhood"
  | "robinhood-testnet"
  | "ethereum"
  | "sepolia"
  | "base"
  | "base-sepolia"
  | "bsc"
  | "bsc-testnet";

export interface DeployTarget {
  key: DeployTargetKey;
  chainId: number;
  name: string;
  nativeSymbol: "ETH" | "BNB";
  /** Native wei the curve raises at sellout (graduation). */
  graduationTargetWei: bigint;
  /** Env var that overrides the RPC URL for this chain. */
  rpcEnv: string;
  /** Public fallback RPC when the env var is unset (rate-limited; use your own). */
  defaultRpc: string;
  explorer: string;
  testnet: boolean;
  blockTimeNote: string;
  snipeTaxNote: string;
  /** Seconds per snipe-tax tier the curve derives from this chain id
   *  (SigmaBondingCurve `_snipeStepFor` → `snipeTaxStep()`; review 2026-11-04,
   *  parity E1). One block per tier on Ethereum (12) and Base (2); 1 — the
   *  Solana schedule — on every sub-second chain. deploy-launchpad.ts refuses a
   *  deploy whose read-back differs; verify-curve-parity pins the two together. */
  snipeTaxStepSeconds: number;
}

export const DEPLOY_TARGETS: Record<DeployTargetKey, DeployTarget> = {
  robinhood: {
    key: "robinhood",
    chainId: 4663,
    name: "Robinhood Chain",
    nativeSymbol: "ETH",
    graduationTargetWei: ETH_4_2, // the existing value, unchanged
    rpcEnv: "ROBINHOOD_RPC_URL",
    defaultRpc: "(src/lib/wallets/robinhoodChain.ts)",
    explorer: "(src/lib/wallets/robinhoodChain.ts)",
    testnet: false,
    blockTimeNote: "Arbitrum Orbit: ~0.25 s blocks; timestamps are the sequencer's, whole seconds, may lag L1.",
    snipeTaxNote: "Many blocks share each second: the 3 s window spans ~12 blocks, and every block in the opening second pays 99%.",
    snipeTaxStepSeconds: 1,
  },
  "robinhood-testnet": {
    key: "robinhood-testnet",
    chainId: 46630,
    name: "Robinhood Chain Testnet",
    nativeSymbol: "ETH",
    graduationTargetWei: ETH_4_2,
    rpcEnv: "ROBINHOOD_TESTNET_RPC_URL",
    defaultRpc: "https://rpc.testnet.chain.robinhood.com",
    explorer: "https://explorer.testnet.chain.robinhood.com",
    testnet: true,
    blockTimeNote: "As mainnet (Arbitrum Orbit).",
    snipeTaxNote: "As mainnet.",
    snipeTaxStepSeconds: 1,
  },
  ethereum: {
    key: "ethereum",
    chainId: 1,
    name: "Ethereum",
    nativeSymbol: "ETH",
    graduationTargetWei: ETH_4_2,
    rpcEnv: "ETHEREUM_RPC_URL",
    defaultRpc: "https://ethereum-rpc.publicnode.com",
    explorer: "https://etherscan.io",
    testnet: false,
    blockTimeNote: "12 s slots (missed slots stretch it); public mempool, builder/PBS ordering.",
    snipeTaxNote:
      "One tier per 12 s slot (snipeTaxStep 12): the opening block pays 99%, +12 s 49.5%, +24 s 24.75%, none from +36 s. A delayed open is rounded UP to a slot multiple at creation, so the first tradable block is always at the open.",
    snipeTaxStepSeconds: 12,
  },
  sepolia: {
    key: "sepolia",
    chainId: 11155111,
    name: "Sepolia",
    nativeSymbol: "ETH",
    graduationTargetWei: ETH_4_2,
    rpcEnv: "ETHEREUM_SEPOLIA_RPC_URL",
    defaultRpc: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    testnet: true,
    blockTimeNote: "12 s slots.",
    snipeTaxNote: "As Ethereum.",
    snipeTaxStepSeconds: 12,
  },
  base: {
    key: "base",
    chainId: 8453,
    name: "Base",
    nativeSymbol: "ETH",
    graduationTargetWei: ETH_4_2,
    rpcEnv: "BASE_RPC_URL",
    defaultRpc: "https://mainnet.base.org",
    explorer: "https://basescan.org",
    testnet: false,
    blockTimeNote: "OP Stack: 2 s blocks (Flashblocks preconfirm at ~200 ms but the block timestamp is still the 2 s block's); single sequencer, private mempool.",
    snipeTaxNote: "One tier per 2 s block (snipeTaxStep 2): 99%, 49.5%, 24.75%, none from +6 s. A delayed open is rounded up to an even second.",
    snipeTaxStepSeconds: 2,
  },
  "base-sepolia": {
    key: "base-sepolia",
    chainId: 84532,
    name: "Base Sepolia",
    nativeSymbol: "ETH",
    graduationTargetWei: ETH_4_2,
    rpcEnv: "BASE_SEPOLIA_RPC_URL",
    defaultRpc: "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    testnet: true,
    blockTimeNote: "As Base.",
    snipeTaxNote: "As Base.",
    snipeTaxStepSeconds: 2,
  },
  bsc: {
    key: "bsc",
    chainId: 56,
    name: "BNB Smart Chain",
    nativeSymbol: "BNB",
    graduationTargetWei: BNB_12_6,
    rpcEnv: "BSC_RPC_URL",
    defaultRpc: "https://bsc-dataseed.bnbchain.org",
    explorer: "https://bscscan.com",
    testnet: false,
    blockTimeNote:
      "0.45 s blocks since the Fermi hard fork (2026-01-14, BEP-619); validators produce 16 consecutive blocks per turn. block.timestamp is still whole seconds, so ~2 blocks share each second.",
    snipeTaxNote:
      "The 3 s window spans ~6–7 blocks; every block in the opening second pays 99%. A single validator's 7.2 s turn covers the whole window, so ordering inside it is that validator's.",
    snipeTaxStepSeconds: 1,
  },
  "bsc-testnet": {
    key: "bsc-testnet",
    chainId: 97,
    name: "BNB Smart Chain Testnet",
    nativeSymbol: "BNB",
    graduationTargetWei: BNB_12_6,
    rpcEnv: "BSC_TESTNET_RPC_URL",
    defaultRpc: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    explorer: "https://testnet.bscscan.com",
    testnet: true,
    blockTimeNote: "0.45 s since Fermi (testnet 2025-11-10).",
    snipeTaxNote: "As BSC.",
    snipeTaxStepSeconds: 1,
  },
};

function chainFor(t: DeployTarget): Chain {
  if (t.key === "robinhood") return robinhoodChain;
  if (t.key === "robinhood-testnet") return robinhoodTestnetChain;
  return defineChain({
    id: t.chainId,
    name: t.name,
    nativeCurrency: { name: t.nativeSymbol === "BNB" ? "BNB" : "Ether", symbol: t.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: [process.env[t.rpcEnv] ?? t.defaultRpc] } },
    blockExplorers: { default: { name: `${t.name} explorer`, url: t.explorer } },
    testnet: t.testnet,
  });
}

/** `--chain <key>`; without it, Robinhood (or its testnet with `--testnet`),
 *  exactly as robinhoodTarget.targetChain() always chose. */
export function selectDeployTarget(argv: string[] = process.argv): { target: DeployTarget; chain: Chain } {
  const i = argv.indexOf("--chain");
  const raw = i === -1 ? undefined : argv[i + 1];
  let key: DeployTargetKey;
  if (raw === undefined) {
    key = argv.includes("--testnet") ? "robinhood-testnet" : "robinhood";
  } else {
    if (!(raw in DEPLOY_TARGETS)) {
      throw new Error(`--chain ${raw} is not one of: ${Object.keys(DEPLOY_TARGETS).join(", ")}`);
    }
    key = raw as DeployTargetKey;
  }
  const target = DEPLOY_TARGETS[key];
  // Robinhood keeps its registry chain (which honours NEXT_PUBLIC_ROBINHOOD_NETWORK).
  const chain = chainFor(target);
  return { target, chain };
}
