import type { FeeChain } from "@/lib/launchpad/fees";

/**
 * Bonding-curve progress, computed against the LAUNCH'S OWN CHAIN.
 *
 * ⚠️ THE GRADUATION POINT IS PER CHAIN. THEY ARE NOT CONVERTIBLE.
 *     Solana    85 SOL   — Pump.fun's point. programs/sigma-launchpad
 *                          constants.rs GRADUATION_SOL_THRESHOLD.
 *     Robinhood 4.2 ETH  — Pons's point. scripts/evm/deploy-launchpad.ts
 *                          GRADUATION_TARGET_WEI.
 * They differ because the reference venues differ; neither is derived from the
 * other or from a dollar figure. See docs/dual-chain-curve.md.
 *
 * ⚠️ AND WHY THIS IS ONE MODULE RATHER THAN A CONSTANT PER FILE.
 * Six surfaces each carried their own `85` and their own
 * `Number(raisedLamports) / 1e9`, so every Robinhood market was rendered as a
 * fraction of Solana's threshold, in Solana's unit, from a column no EVM writer
 * populated. A creator saw a bar that could not move. Four of those six copies
 * also disagreed with each other — two said 116, which is a value neither chain
 * has ever used.
 *
 * `raisedRaw` is TokenLaunch.raisedLamports, whose real meaning is "the raise in
 * the RAW NATIVE UNITS OF THE LAUNCH'S OWN CHAIN" — lamports on Solana, wei on
 * Robinhood. The column name predates the second chain. Never divide it by 1e9
 * without knowing the chain; verify-indexer §6 fails the build if any file does.
 */
export const GRADUATION_TARGET_RAW: Record<FeeChain, bigint> = {
  solana: 85_000_000_000n, // 85 SOL in lamports
  robinhood: 4_200_000_000_000_000_000n, // 4.2 ETH in wei
};

/** Raw units per whole native coin, for the rare place that needs the scale. */
export const NATIVE_RAW_PER_UNIT: Record<FeeChain, bigint> = {
  solana: 1_000_000_000n,
  robinhood: 1_000_000_000_000_000_000n,
};

/**
 * Percent of the way to graduation, 0–100 — or NULL when it cannot be measured.
 *
 * Null, never 0. A launch that has genuinely raised nothing is 0%; one whose
 * raise was never indexed is unknown, and rendering unknown as 0% is the same
 * confident-wrong-number the USD-first rule forbids everywhere else.
 */
export function bondingProgressPct(
  chain: FeeChain,
  raisedRaw: bigint | null | undefined,
  opts?: { graduated?: boolean; targetRawOverride?: bigint | null }
): number | null {
  if (opts?.graduated) return 100;
  if (raisedRaw === null || raisedRaw === undefined) return null;
  const target = opts?.targetRawOverride ?? GRADUATION_TARGET_RAW[chain];
  if (!target || target <= 0n) return null;
  const raised = raisedRaw < 0n ? 0n : raisedRaw;
  // bigint throughout: wei against a wei target overflows a double's integer
  // range long before it overflows this.
  const bps = (raised * 10_000n) / target;
  const pct = Number(bps) / 100;
  return Math.max(0, Math.min(100, pct));
}

/**
 * The raise in whole native units.
 *
 * ⚠️ NOT FOR A USER SURFACE. Every price, balance and listing a user sees is
 * USD — this exists for the two internal call sites that still speak in the
 * PUMP_MAX presale's own SOL-denominated target, and for logs.
 */
export function raisedNativeWhole(chain: FeeChain, raisedRaw: bigint | null | undefined): number | null {
  if (raisedRaw === null || raisedRaw === undefined) return null;
  return Number(raisedRaw) / Number(NATIVE_RAW_PER_UNIT[chain]);
}
