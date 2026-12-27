// The chain graphic at the bottom right corner of a token's picture: a small
// rounded square, a little over the edge. lib/marketTokens/chainSign says which
// chain it is, and which pictures wear none. The picture's box must be
// `relative` and must not clip (its tile clips instead).
//
// A coin that has a liquidity pool with us wears Sigma's sign there instead
// (founder, 2026-12-26: "Make sure the sigma symbol is overlayed on the bottom
// right of each token that has a liquidity pool with us").

import type { ReactNode } from "react";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";

function Corner({ size, className, children }: { size: number; className?: string; children: ReactNode }) {
  const over = -Math.round(size * 0.215);
  return (
    <span
      className={cn("absolute z-[1] inline-flex overflow-hidden", className)}
      style={{
        right: over,
        bottom: over,
        width: size,
        height: size,
        borderRadius: Math.round(size / 4),
        boxShadow: "0 0 0 1px rgba(0,0,0,0.7), 0 1px 4px rgba(0,0,0,0.6)",
      }}
    >
      {children}
    </span>
  );
}

export function ChainCorner({ chain, size, className }: { chain: DexChain | null; size: number; className?: string }) {
  if (!chain || size <= 0) return null;
  return (
    <Corner size={size} className={className}>
      <ChainPlate chain={chain} size={size} className="rounded-none" />
    </Corner>
  );
}

export function SigmaCorner({ size, className }: { size: number; className?: string }) {
  if (size <= 0) return null;
  return (
    <Corner size={size} className={className}>
      <span aria-hidden="true" className="inline-flex h-full w-full items-center justify-center bg-[#050605]">
        <SigmaMark size={size} title="" />
      </span>
    </Corner>
  );
}
