// solanaConfig — the SINGLE source of truth for Solana network / RPC / USDC.
//
// Why this exists: RPC + USDC-mint defaults were copy-pasted across ~6 files,
// and every one of them defaulted to MAINNET. On a devnet build a single
// missing env var silently routed reads (and potentially txs) to mainnet, and
// two subsystems disagreed on what "USDC" was. This module fixes that:
//
//   • Everything is NETWORK-AWARE and DEFAULTS TO DEVNET.
//   • Every other module imports RPC / network / USDC from here — no local
//     mainnet fallbacks anywhere else.
//
// Env overrides still win (set NEXT_PUBLIC_SOLANA_NETWORK / _RPC_URL /
// _WS_URL / NEXT_PUBLIC_USDC_MINT to point at any cluster you like).

import { Connection, PublicKey } from "@solana/web3.js";

export type SolanaNetwork = "devnet" | "mainnet-beta" | "testnet";

/** Network — defaults to devnet (NOT mainnet). */
export const SOLANA_NETWORK: SolanaNetwork =
  (process.env.NEXT_PUBLIC_SOLANA_NETWORK as SolanaNetwork) || "devnet";

export const IS_MAINNET = SOLANA_NETWORK === "mainnet-beta";

/** Public RPC/WS endpoints per cluster (used only when no env override). */
const PUBLIC_RPC: Record<SolanaNetwork, string> = {
  devnet: "https://api.devnet.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  testnet: "https://api.testnet.solana.com",
};
const PUBLIC_WS: Record<SolanaNetwork, string> = {
  devnet: "wss://api.devnet.solana.com",
  "mainnet-beta": "wss://api.mainnet-beta.solana.com",
  testnet: "wss://api.testnet.solana.com",
};

/** RPC URL — env override, else the public endpoint for the active network. */
export const SOLANA_RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL || PUBLIC_RPC[SOLANA_NETWORK];

export const SOLANA_WS_URL =
  process.env.NEXT_PUBLIC_SOLANA_WS_URL || PUBLIC_WS[SOLANA_NETWORK];

/** USDC mint per cluster. Circle's devnet USDC vs mainnet USDC. */
const USDC_BY_NETWORK: Record<SolanaNetwork, string> = {
  devnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  "mainnet-beta": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  testnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
};

/** USDC mint — env override, else the active network's mint. */
export const USDC_MINT_ADDRESS =
  process.env.NEXT_PUBLIC_USDC_MINT || USDC_BY_NETWORK[SOLANA_NETWORK];

export const USDC_MINT = new PublicKey(USDC_MINT_ADDRESS);

/** Explorer cluster suffix — append to Solscan/explorer URLs so links resolve
 *  on the active cluster (mainnet links carry no suffix). */
export const EXPLORER_CLUSTER_PARAM = IS_MAINNET ? "" : `?cluster=${SOLANA_NETWORK}`;

/** Build a lazily-instantiated shared Connection (avoids opening an RPC socket
 *  during SSR module-eval). */
let _conn: Connection | null = null;
export function getConnection(): Connection {
  if (!_conn) _conn = new Connection(SOLANA_RPC_URL, "confirmed");
  return _conn;
}
