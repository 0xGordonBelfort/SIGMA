"use client";

// A sample wallet to send from: the cash and the tokens are the ones the reader's own
// profile shows with the Demo switch on (lib/profile-demo, profile/phone/book), its NFTs
// the ones that are theirs on the marketplace (diamonds/phone/samples).

import { useMemo, useState } from "react";
import { pieceFace, pieceNo } from "@/components/diamonds/phone/pieceFace";
import { sampleCollections, sampleMine } from "@/components/diamonds/phone/samples";
import { useWorkspaceTokens, type BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { sampleTokens } from "@/components/feed/home/thesisSamples";
import { isPerp, sampleBook } from "@/components/profile/phone/book";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { usePerpUniverse } from "@/features/perps/hooks";
import { demoProfilePortfolio } from "@/lib/profile-demo";
import type { NftPay, Pay, TokenPay } from "./purse";

const POINTS = 6_350;

const TIER_NAMES = { gold: "Gold", blue: "Blue", green: "Green" } as const;

function tokensOf(handle: string, investedUsd: number, board: readonly BoardToken[], perps: readonly UniverseMarket[], now: number): TokenPay[] {
  const { spot, pairs } = sampleTokens(board, perps);
  return sampleBook(handle, investedUsd, spot, pairs, now)
    .open.filter((held) => !isPerp(held) && (held.valueUsd ?? 0) > 0)
    .flatMap((held): TokenPay[] => {
      const token = spot.find((t) => t.mint === held.on.marketMint);
      if (!token) return [];
      const { name, ticker, imageUrl, chain, assetClass } = held.on;
      return [{ kind: "token", key: token.mint, name, ticker, imageUrl, chain, assetClass, priceUsd: token.priceUsd, has: held.valueUsd ?? 0 }];
    })
    .sort((a, b) => b.has - a.has);
}

function nftsOf(now: number): NftPay[] {
  const pieces = sampleCollections(now).flatMap((one) =>
    one.mine.map(
      ({ id, n, imageUrl }): NftPay => ({
        kind: "nft",
        key: `${one.slug}:${id}`,
        name: n === null ? one.name : `${one.name} ${pieceNo(n)}`,
        chain: one.chain,
        imageUrl,
        face: n === null ? one.face : pieceFace(one.face, n),
        tier: null,
        floorUsd: one.mintUsd,
      })
    )
  );
  // One that is up for sale has to be taken down first.
  const gems = sampleMine(0)
    .filter((gem) => !gem.listed)
    .map((gem): NftPay => ({ kind: "nft", key: gem.id, name: `${TIER_NAMES[gem.tier]} Diamond ${pieceNo(gem.serial)}`, chain: "solana", imageUrl: null, face: null, tier: gem.tier, floorUsd: null }));
  return [...pieces, ...gems];
}

/** Points and NFTs at once, the cash when it is known who reads (`handle`), the tokens when
 *  their prices are here too. */
export function useSamplePurse(handle: string | null): readonly Pay[] {
  const { every, loaded, failed } = useWorkspaceTokens();
  const { markets, state } = usePerpUniverse();
  const [now] = useState(() => Date.now());
  const priced = (loaded || failed) && (markets.length > 0 || state === "error");
  return useMemo(() => {
    const own = handle ? demoProfilePortfolio(handle, true) : null;
    return [
      { kind: "cash", key: "cash", has: handle ? (own?.cashUsd ?? 0) : null },
      { kind: "points", key: "points", has: POINTS },
      ...(handle && priced ? tokensOf(handle, own?.investedUsd ?? 0, every, markets, now) : []),
      ...nftsOf(now),
    ];
  }, [handle, priced, every, markets, now]);
}
