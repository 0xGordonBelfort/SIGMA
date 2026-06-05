// Tokenized Agent — the creator-opt-in autonomous buyback/burn agent
// attached to a launch (tokenizedAgent = true). This module owns the
// off-chain pieces: deposit-address generation, control-state validation,
// the dashboard payload shape, and the NON-EXECUTING control seams.
//
// ⚠️ CUSTODY / EXECUTION BOUNDARY — read before trusting this for value:
//
//   • Deposit address: generateAgentDepositAddress() returns a real,
//     unique Solana pubkey. It can RECEIVE funds. We deliberately do NOT
//     custody the matching secret key in this repo / the shared DB —
//     spend authority belongs in a KMS/HSM, not a Prisma row. So the
//     address is display-real but the funds are not yet programmatically
//     spendable from here.
//
//   • Controls: pause/resume + buyback% are real, persisted, authoritative
//     state. But the FUND-MOVING actions — triggerBuyback, burn, and the
//     creator WITHDRAW — are NON-EXECUTING stubs (agentControlSeams).
//     They move no funds and touch no chain; they return {executed:false}
//     plus a human-readable note. A real implementation needs the custody
//     key above + an on-chain spend/burn path the deployed program doesn't
//     expose today.
//
// The creator-only gating (isAgentCreator) is enforced on BOTH sides: the
// frontend hides the Agent bubble for non-creators, and every agent API
// route re-checks it server-side so the UI gate is not the security
// boundary.

import { Keypair } from "@solana/web3.js";
import type { TokenLaunch, User } from "@prisma/client";

const LAMPORTS_PER_SOL = 1_000_000_000;

/** Default share of received funds routed to buyback (the rest is the
 *  creator-withdrawable balance in the dashboard's framing). */
export const DEFAULT_AGENT_BUYBACK_PCT = 50;

/** Generate a fresh, unique deposit address for an agent. Returns the
 *  base58 PUBLIC key only — the secret is intentionally discarded here
 *  (see the custody boundary at the top of this file): a spendable key
 *  must not live in the shared DB. The address is unique by construction
 *  (a fresh keypair) and is further guarded by the column's unique index. */
export function generateAgentDepositAddress(): string {
  return Keypair.generate().publicKey.toBase58();
}

/** Clamp a user-supplied buyback percentage to a whole number in 0..100.
 *  Returns null for non-numeric / non-finite input so callers can reject. */
export function clampBuybackPct(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Is `user` the creator of `launch`? The authoritative server-side check
 *  behind every agent route. Matches on the internal createdById first
 *  (the strong link), falling back to a case-insensitive wallet-address
 *  match against the user's embedded/external wallet so a creator whose
 *  row predates createdById population is still recognized. */
export function isAgentCreator(
  launch: Pick<TokenLaunch, "createdById" | "creatorAddress">,
  user: Pick<User, "id" | "walletAddress" | "embeddedWalletAddress">
): boolean {
  if (launch.createdById && launch.createdById === user.id) return true;
  if (!launch.creatorAddress) return false;
  const creator = launch.creatorAddress.toLowerCase();
  return (
    creator === (user.walletAddress ?? "").toLowerCase() ||
    creator === (user.embeddedWalletAddress ?? "").toLowerCase()
  );
}

export interface AgentDashboard {
  mint: string;
  /** Live control state. */
  status: "active" | "paused";
  depositAddress: string | null;
  buybackPct: number;
  /** Stats — read-only ledger values surfaced to the creator. Numbers in
   *  whole SOL / whole tokens for display (the wire keeps raw too). */
  stats: {
    receivedSol: number;
    receivedLamports: string;
    burnedTokens: number;
    burnedRaw: string;
    lastRunAt: string | null;
  };
  /** Mirrors the schema boundary so the UI can flag that fund-moving
   *  controls are not wired to chain yet. */
  executionEnabled: false;
}

/** Build the dashboard payload for a launch's agent. BigInts → strings so
 *  the response is JSON-serializable. */
export function serializeAgentDashboard(
  launch: Pick<
    TokenLaunch,
    | "mint"
    | "agentPaused"
    | "agentDepositAddress"
    | "agentBuybackPct"
    | "agentReceivedLamports"
    | "agentBurnedRaw"
    | "agentLastRunAt"
  >
): AgentDashboard {
  const receivedLamports = launch.agentReceivedLamports;
  const burnedRaw = launch.agentBurnedRaw;
  return {
    mint: launch.mint,
    status: launch.agentPaused ? "paused" : "active",
    depositAddress: launch.agentDepositAddress,
    buybackPct: launch.agentBuybackPct,
    stats: {
      receivedSol: Number(receivedLamports) / LAMPORTS_PER_SOL,
      receivedLamports: receivedLamports.toString(),
      burnedTokens: Number(burnedRaw),
      burnedRaw: burnedRaw.toString(),
      lastRunAt: launch.agentLastRunAt?.toISOString() ?? null,
    },
    executionEnabled: false,
  };
}

export interface AgentSeamResult {
  ok: true;
  /** Always false today — these seams record intent but move no funds. */
  executed: false;
  note: string;
}

/** Fund-moving controls — NON-EXECUTING by design (see the custody
 *  boundary up top). Each returns a uniform {executed:false} result with a
 *  note explaining what a real implementation would do. The config route
 *  uses these for withdraw / manual buyback; pause/resume + buyback% are
 *  ordinary persisted state and do NOT go through here. */
export const agentControlSeams = {
  triggerBuyback(launch: Pick<TokenLaunch, "mint" | "ticker">): AgentSeamResult {
    return {
      ok: true,
      executed: false,
      note: `Buyback for $${launch.ticker} (${launch.mint}) recorded as intent only — autonomous spend of the agent deposit balance requires a custody key + on-chain buyback path not present in this repo.`,
    };
  },
  withdraw(
    launch: Pick<TokenLaunch, "mint" | "ticker">,
    toAddress: string
  ): AgentSeamResult {
    return {
      ok: true,
      executed: false,
      note: `Withdraw of $${launch.ticker} agent funds to ${toAddress} recorded as intent only — moving funds out of the agent deposit address requires the custody key (deliberately not held here). No transfer was made.`,
    };
  },
} as const;
