"use client";

// ChainMark — the scope chain's mark for the modal's header chain icon, its
// scope menu and the Apply pill ("Apply to ◎ only").
//
// The same marks the DEX rows wear (DexScreener DexChainBadge, founder
// 2026-10-24): the founder-uploaded plate under public/chains when there is
// one, Ethereum's inline logo, and the vendor's chain icon for Hyperliquid —
// always a SQUARE tile (rounded-[4px]), never a letter and never a circle
// (scripts/verify-square-branding.ts). "hyperevm" is the slug; "Hyperliquid"
// is only its label.
//
// All chains draws three plates stacked, so "every chain" reads as a set
// rather than as any one of them.

import { DEX_CHAIN_META, type DexChain } from "@/components/launchpad/dexScreenerData";
import { EthereumChainLogo } from "@/components/wallet/ChainLogos";
import { CHAIN_SCOPE_LABEL } from "@/lib/filters/fields";
import type { ChainScope } from "@/lib/filters/sigmaFilters";
import { cn } from "@/lib/utils";

/** Hyperliquid has no uploaded plate yet; the DEX rows use the vendor's
 *  chain icon (the same vendor every token logo on that board comes from). */
const VENDOR_CHAIN_ICON: Partial<Record<DexChain, string>> = {
  hyperevm: "https://dd.dexscreener.com/ds-data/chains/hyperevm.png",
};

/** One chain's square plate. Exported for the funding sheet's chain row. */
export function ChainPlate({ chain, size, className }: { chain: DexChain; size: number; className?: string }) {
  const src = DEX_CHAIN_META[chain].src || VENDOR_CHAIN_ICON[chain] || null;
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-[#0e100e] text-white",
        className
      )}
      style={{ width: size, height: size }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : chain === "ethereum" ? (
        <EthereumChainLogo size={Math.max(8, size - 4)} />
      ) : (
        <span className="h-full w-full bg-[#1e221e]" />
      )}
    </span>
  );
}

export function ChainMark({ scope, size = 16, className }: { scope: ChainScope; size?: number; className?: string }) {
  if (scope !== "all") return <ChainPlate chain={scope} size={size} className={className} />;
  // Stacked: three plates overlapping left to right, like an avatar stack,
  // each separated from the next by a plate-coloured halo.
  const s = Math.round(size * 0.8);
  const step = Math.round(s * 0.45);
  const chains = ["solana", "ethereum", "bnb"] as const;
  return (
    <span
      aria-hidden
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: s + step * (chains.length - 1), height: s }}
    >
      {chains.map((c, i) => (
        <span key={c} className="absolute top-0" style={{ left: step * i, zIndex: chains.length - i }}>
          <ChainPlate chain={c} size={s} className="ring-[1.5px] ring-[#151815]" />
        </span>
      ))}
    </span>
  );
}

/** The scope's spoken name: "All chains", "Solana", … "Hyperliquid". */
export function chainScopeName(scope: ChainScope): string {
  return CHAIN_SCOPE_LABEL[scope];
}
