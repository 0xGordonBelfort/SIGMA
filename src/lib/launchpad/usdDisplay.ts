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
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import type { FeeChain } from "@/lib/launchpad/fees";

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

/** native amount → compact USD, or null when that chain's oracle is silent.
 *  The RATE decides the chain; pass the rate for the amount's own chain. */
export function usdFromNative(
  amount: number | null | undefined,
  nativeUsd: number | null | undefined
): string | null {
  if (amount == null || !Number.isFinite(amount) || nativeUsd == null) return null;
  return usdCompact(amount * nativeUsd);
}

/** native amount → precise USD. See usdFromNative. */
export function usdFromNativePrecise(
  amount: number | null | undefined,
  nativeUsd: number | null | undefined
): string | null {
  if (amount == null || !Number.isFinite(amount) || nativeUsd == null) return null;
  return usdPrecise(amount * nativeUsd);
}

/** The withheld figure — what renders when the oracle is down. */
export const USD_WITHHELD = "—";

/** Hook form: `const usd = useUsdDisplay(chain)` →
 *    usd.compact(amount)  "$1.23K" | "—"
 *    usd.precise(amount)  "$1,234.56" | "—"
 *    usd.maybe(amount)    "$1.23K" | null   (for callers that omit the node)
 *    usd.ready            that chain's oracle has answered
 *  All of them speak USD or withhold — never a native unit.
 *
 * ⚠️ `chain` IS REQUIRED, AND THAT IS THE WHOLE POINT OF THIS SIGNATURE.
 * This hook used to call `useSolUsd()` unconditionally, so every one of its
 * consumers multiplied by the SOLANA rate no matter which chain the amount
 * came from. That is not an approximation, it is a fabricated number on a
 * money surface, and solUsdOracle.ts records what it looked like in practice:
 * a 4.2 ETH raise rendered as "$840,000,000,000 in bonding curve".
 *
 * A DEFAULT WOULD HAVE PRESERVED THE BUG. `chain: FeeChain = "solana"` would
 * compile every existing call site unchanged and keep every existing wrong
 * conversion wrong — the change would look done and fix nothing. Required
 * means the type checker names every site that has to be considered, and a
 * new multi-chain surface cannot forget to pass it.
 *
 * Pass the amount's OWN chain, not the page's, not the viewer's. A row whose
 * chain is a data field must pass that field.
 */
export function useUsdDisplay(chain: FeeChain) {
  const { price: nativeUsd } = useNativeUsd(chain);
  const compact = useCallback(
    (amount: number | null | undefined) => usdFromNative(amount, nativeUsd) ?? USD_WITHHELD,
    [nativeUsd]
  );
  const precise = useCallback(
    (amount: number | null | undefined) =>
      usdFromNativePrecise(amount, nativeUsd) ?? USD_WITHHELD,
    [nativeUsd]
  );
  const maybe = useCallback(
    (amount: number | null | undefined) => usdFromNative(amount, nativeUsd),
    [nativeUsd]
  );
  return {
    nativeUsd: nativeUsd ?? null,
    /** @deprecated reads the CHAIN'S rate, not necessarily SOL's. Use nativeUsd. */
    solUsd: nativeUsd ?? null,
    ready: nativeUsd != null,
    compact,
    precise,
    maybe,
  };
}
