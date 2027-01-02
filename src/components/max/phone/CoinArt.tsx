"use client";

// The picture of what he talks about: a coin's, a market's, a collection's.

import dynamic from "next/dynamic";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import { practiceOn } from "@/components/token/phone/practice";

/** The practice run's collections have no pictures: theirs are drawn. */
const Drawn = dynamic(() => import("./SampleFloor").then((x) => x.SampleArt), { ssr: false, loading: () => null });

export function CoinArt({ on, collection, size }: { on: ChartOf; collection?: string | null; size: number }) {
  if (collection && !on.imageUrl && practiceOn())
    return (
      <span style={{ flex: "none", width: size, height: size }} aria-hidden="true">
        <Drawn slug={collection} size={size} />
      </span>
    );
  return <ThesisAssetArt name={on.name} ticker={on.ticker} imageUrl={on.imageUrl} chain={on.chain} assetClass={collection ? null : on.assetClass} size={size} plate={collection ? 0 : Math.round(size * 0.4)} radius={9} />;
}
