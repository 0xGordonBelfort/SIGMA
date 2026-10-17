// What the deployed Robinhood curve can do RIGHT NOW — read from the chain,
// never assumed from an env var.
//
// SigmaBondingCurve binds its factories after (or at) deploy: `goldFactory` is
// a one-shot setter, `bigRedFactory` an immutable constructor argument, and
// `paused` an authority switch. With a factory unset the curve REFUSES the
// launch kind that needs it (`ZeroAddress`, SigmaBondingCurve.sol:880 / :903)
// — after the creator has signed and paid gas. Audit 2026-10-17, high #1.
//
// ISOMORPHIC: no React, no Privy. Used by the create hook before it signs
// (useEvmLaunch.createSplitLaunch) and by GET /api/launchpad/chains so the
// form can disable the Holders slider and the Big Red card with a reason
// before the creator fills anything in.
import { createPublicClient, http, type PublicClient } from "viem";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";

/** The three getters, spelled exactly as the Solidity declares them
 *  (`bool public paused`, `address public goldFactory`,
 *  `address public immutable bigRedFactory`) — scripts/evm/verify-curve-parity.mjs
 *  §7 compares each against the contract. */
export const CURVE_CAPABILITY_ABI = [
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "goldFactory", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "bigRedFactory", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
] as const;

const ZERO = "0x0000000000000000000000000000000000000000";

export interface CurveCapabilities {
  paused: boolean;
  /** A holders share (Gold) can be created: `goldFactory` is bound. */
  gold: boolean;
  /** Big Red can be armed at creation: `bigRedFactory` is bound. */
  bigRed: boolean;
  goldFactory: `0x${string}`;
  bigRedFactory: `0x${string}`;
}

/** Read the curve's live capabilities. Throws when the chain cannot be read —
 *  callers that are about to SIGN must treat that as a refusal, never as
 *  "probably fine". */
export async function readCurveCapabilities(
  launchpad: `0x${string}`,
  client: PublicClient = createPublicClient({ chain: robinhoodChain, transport: http() })
): Promise<CurveCapabilities> {
  const [paused, goldFactory, bigRedFactory] = await Promise.all([
    client.readContract({ address: launchpad, abi: CURVE_CAPABILITY_ABI, functionName: "paused" }),
    client.readContract({ address: launchpad, abi: CURVE_CAPABILITY_ABI, functionName: "goldFactory" }),
    client.readContract({ address: launchpad, abi: CURVE_CAPABILITY_ABI, functionName: "bigRedFactory" }),
  ]);
  return {
    paused,
    goldFactory,
    bigRedFactory,
    gold: goldFactory.toLowerCase() !== ZERO,
    bigRed: bigRedFactory.toLowerCase() !== ZERO,
  };
}

/** The sentences the hook refuses with and the form disables with — one copy. */
export const CURVE_CAPABILITY_COPY = {
  paused: "The Robinhood launchpad is paused right now — no launch can be created until the authority resumes it.",
  goldUnavailable:
    "Gold isn't available on Robinhood yet — the launchpad has no Gold factory bound, so a holders share would be refused on chain. Holders is held at 0; give that share to you or your team, or launch on Solana.",
  bigRedUnavailable:
    "Big Red isn't available on Robinhood yet — the launchpad has no Big Red factory bound, so arming it would be refused on chain. Leave it off, or launch on Solana.",
} as const;
