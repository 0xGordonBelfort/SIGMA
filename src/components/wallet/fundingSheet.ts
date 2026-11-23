// The ONE funding entry point. Every Deposit / Fund / Buy-crypto / top-up
// control in the app calls openFundingSheet(); FundingSheetHost (mounted once
// in the (app) layout) renders the existing Deposit / Withdraw sheet
// (features/perps/FundsSheet.tsx) with its Solana · Arbitrum · Robinhood row.
// No surface mounts its own funding modal.
//
// Pure and isomorphic apart from the tiny subscribe store, so the chain rules
// below are checked by fundingSheet.check.ts.
//
// WHICH CHAINS TAKE A CARD (Apple Pay rides inside the card checkout: Privy has
// no separate Apple Pay method, its card providers offer it on Apple devices):
//   - solana    — Privy's Solana on-ramp into the Sigma Wallet. Open whenever
//                 the wallet has an address; Privy's dashboard switch decides
//                 whether the checkout actually opens (tryFundWallet toasts
//                 and the sheet stays on the address when it does not).
//   - arbitrum  — the perps deposit's source chain (hl/onramp.ts). Card only
//                 when the perps network is mainnet: Privy lists no testnet
//                 chain, and PERPS_NETWORK is pinned to "testnet" today.
//   - robinhood — NEVER a card. Privy's on-ramp does not list chain 4663 and
//                 falls back silently to Ethereum mainnet for chains it does
//                 not know (PrivySdkHost's bsc / Robinhood caveat), so this is
//                 refused here, not left to Privy. Send-crypto only.

export type FundingChain = "solana" | "arbitrum" | "robinhood";
/** Shown in the chain row, greyed out with a "Coming soon" badge. */
export type FundingSoonChain = "base" | "bnb" | "ethereum";

/** The active chains, in the row's order (founder 2026-11-23: active first). */
export const FUNDING_CHAINS: readonly FundingChain[] = ["solana", "arbitrum", "robinhood"];
/** Visible but disabled until each has a funding path. */
export const FUNDING_SOON_CHAINS: readonly FundingSoonChain[] = ["base", "bnb", "ethereum"];

export const FUNDING_CHAIN_LABEL: Record<FundingChain | FundingSoonChain, string> = {
  solana: "Solana",
  // Labelled Arbitrum, never "Hyperliquid": Arbitrum is where the perps
  // deposit sources from. The row draws the Hyperliquid mark beside it so
  // traders know that is where perps live (founder 2026-11-23).
  arbitrum: "Arbitrum",
  robinhood: "Robinhood",
  base: "Base",
  bnb: "BNB",
  ethereum: "Ethereum",
};

/** The square plate each chain wears (components/filters ChainMark). The
 *  Arbitrum tab wears the Hyperliquid mark, by the founder's call above. */
export const FUNDING_CHAIN_PLATE: Record<FundingChain | FundingSoonChain, "solana" | "hyperevm" | "robinhood" | "base" | "bnb" | "ethereum"> = {
  solana: "solana",
  arbitrum: "hyperevm",
  robinhood: "robinhood",
  base: "base",
  bnb: "bnb",
  ethereum: "ethereum",
};

/** Which address a chain funds: the Solana wallet or the embedded EVM one. */
export function fundingAddressKind(chain: FundingChain): "solana" | "evm" {
  return chain === "solana" ? "solana" : "evm";
}

/** Whether the Apple Pay / Card buttons are live for `chain`. */
export function cardOpenOn(
  chain: FundingChain,
  ctx: { hasAddress: boolean; perpsMainnet: boolean },
): boolean {
  if (!ctx.hasAddress) return false;
  if (chain === "solana") return true;
  if (chain === "arbitrum") return ctx.perpsMainnet;
  return false;
}

/** The chain a fresh open lands on when the caller names none. */
export const DEFAULT_FUNDING_CHAIN: FundingChain = "solana";

export type FundingMode = "deposit" | "withdraw";

export interface FundingSheetState {
  open: boolean;
  chain: FundingChain;
  mode: FundingMode;
}

let state: FundingSheetState = { open: false, chain: DEFAULT_FUNDING_CHAIN, mode: "deposit" };
const listeners = new Set<() => void>();

function set(next: FundingSheetState): void {
  state = next;
  listeners.forEach((l) => l());
}

/** Open the funding sheet, optionally on a chain and side (Deposit default). */
export function openFundingSheet(opts?: { chain?: FundingChain; mode?: FundingMode }): void {
  const chain = opts?.chain && FUNDING_CHAINS.includes(opts.chain) ? opts.chain : DEFAULT_FUNDING_CHAIN;
  const mode: FundingMode = opts?.mode === "withdraw" ? "withdraw" : "deposit";
  set({ open: true, chain, mode });
}

export function closeFundingSheet(): void {
  if (state.open) set({ ...state, open: false });
}

export function setFundingChain(chain: FundingChain): void {
  if (FUNDING_CHAINS.includes(chain) && chain !== state.chain) set({ ...state, chain });
}

export function subscribeFundingSheet(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getFundingSheetState(): FundingSheetState {
  return state;
}

const SERVER_STATE: FundingSheetState = { open: false, chain: DEFAULT_FUNDING_CHAIN, mode: "deposit" };
export function getFundingSheetServerState(): FundingSheetState {
  return SERVER_STATE;
}
