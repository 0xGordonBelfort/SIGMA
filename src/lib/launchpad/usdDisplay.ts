"use client";

// usdDisplay — THE conversion layer for the USD-first UI (founder
// 2026-08-23: "everything in the UI should be denominated in USD; no SOL
// values shown to users anywhere — SOL only in the backend where the Solana
// programs require it").
//
// Rules every caller inherits:
//   • Convert through the LIVE SOL/USD oracle (useSolUsd) — never a stale or
//     hardcoded rate.
//   • Oracle down → the figure is WITHHELD ("—" / null), NEVER shown in SOL
//     and never fabricated. A money figure derived from a guessed price is a
//     made-up number on a money surface.
//   • SOL keeps flowing underneath: program calls, lamports math and stored
//     amounts are untouched — this module is presentation only.

import { useCallback } from "react";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

/** Compact USD: $1.23K / $45.6M — the house compact grammar. */
export function usdCompact(usd: number): string {
  return `$${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(usd)}`;
}

/** Precise USD: $1,234.56 (two decimals; sub-cent figures keep 4). */
export function usdPrecise(usd: number): string {
  const abs = Math.abs(usd);
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: abs > 0 && abs < 0.01 ? 4 : 2,
  })}`;
}

/** SOL → compact USD, or null when the oracle hasn't answered. */
export function usdFromSol(
  sol: number | null | undefined,
  solUsd: number | null | undefined
): string | null {
  if (sol == null || !Number.isFinite(sol) || solUsd == null) return null;
  return usdCompact(sol * solUsd);
}

/** SOL → precise USD, or null when the oracle hasn't answered. */
export function usdFromSolPrecise(
  sol: number | null | undefined,
  solUsd: number | null | undefined
): string | null {
  if (sol == null || !Number.isFinite(sol) || solUsd == null) return null;
  return usdPrecise(sol * solUsd);
}

/** The withheld figure — what renders when the oracle is down. */
export const USD_WITHHELD = "—";

/** Hook form: `const usd = useUsdDisplay()` →
 *    usd.compact(sol)  "$1.23K" | "—"
 *    usd.precise(sol)  "$1,234.56" | "—"
 *    usd.maybe(sol)    "$1.23K" | null   (for callers that omit the node)
 *    usd.ready         the oracle has answered
 *  All of them speak USD or withhold — never SOL. */
export function useUsdDisplay() {
  const { price: solUsd } = useSolUsd();
  const compact = useCallback(
    (sol: number | null | undefined) => usdFromSol(sol, solUsd) ?? USD_WITHHELD,
    [solUsd]
  );
  const precise = useCallback(
    (sol: number | null | undefined) =>
      usdFromSolPrecise(sol, solUsd) ?? USD_WITHHELD,
    [solUsd]
  );
  const maybe = useCallback(
    (sol: number | null | undefined) => usdFromSol(sol, solUsd),
    [solUsd]
  );
  return { solUsd: solUsd ?? null, ready: solUsd != null, compact, precise, maybe };
}
