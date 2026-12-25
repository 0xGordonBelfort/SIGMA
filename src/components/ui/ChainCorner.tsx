// The chain graphic at the bottom right corner of a token's picture: a small
// rounded square, a little over the edge. lib/marketTokens/chainSign says which
// chain it is, and which pictures wear none. The picture's box must be
// `relative` and must not clip (its tile clips instead).

import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { cn } from "@/lib/utils";

export function ChainCorner({ chain, size, className }: { chain: DexChain | null; size: number; className?: string }) {
  if (!chain || size <= 0) return null;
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
      <ChainPlate chain={chain} size={size} className="rounded-none" />
    </span>
  );
}
