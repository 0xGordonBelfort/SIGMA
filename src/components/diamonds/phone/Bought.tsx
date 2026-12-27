"use client";

// The screen after an NFT is bought: the token's own celebration (TradeDone), in an NFT's
// words. A collection takes a thesis, as a token does. A diamond is no collection's, so
// there is none to write about it: it has the two buttons of one the Vault has found
// (ScanScreen).

import { createPortal } from "react-dom";
import { PRIMARY_CLASS } from "@/components/signin/tokens";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { shareLink } from "@/components/token/phone/shareLink";
import { subjectThesesUrl } from "@/components/token/phone/tabToken";
import { SECOND_CLASS, TradeDone } from "@/components/token/phone/TradeDone";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import { nftTrade } from "@/lib/thesis/postTradeAssets";
import type { Bought } from "./desk";
import { pieceNo } from "./pieceFace";
import type { Collection, Diamond } from "./types";

export interface BoughtNow extends Bought {
  one: Diamond | Collection;
  /** What was paid for all of it. */
  usd: number;
}

export function BoughtScreen({ now: { one, count, n, usd, sample }, onSell, onClose }: { now: BoughtNow; onSell: () => void; onClose: () => void }) {
  const diamond = "tier" in one ? `${TIERS[one.tier].label} ${serialTag(one.serial)}` : null;
  const collection = "tier" in one ? null : one;
  const name = diamond ?? (count > 1 ? `${count} ${collection?.name}` : `${collection?.name}${n === null ? "" : ` ${pieceNo(n)}`}`);
  const asset = collection && nftTrade({ collectionId: collection.real?.id ?? collection.slug, name: collection.name, symbol: collection.symbol, chain: collection.chain, imageUrl: collection.imageUrl, id: "" }).asset;
  return createPortal(
    <>
      <TradeDone
        done={{ side: "buy", usd, id: "", sample, diamonds: null }}
        title={name}
        asset={asset}
        imageUrl={collection?.imageUrl ?? null}
        marketMint={null}
        thesesFrom={asset && one.real ? subjectThesesUrl(asset) : null}
        practice={!one.real}
        words={
          sample
            ? { heading: "Sample buy", line: `${collection ? `${collection.name} is a demo collection` : "This is a demo diamond"}. Nothing was bought and nothing was charged.` }
            : { heading: `You bought ${name}`, line: `${count > 1 ? "They\u2019re" : "It\u2019s"} in your wallet${usd > 0 ? ` for ${usdFull(usd)}` : ""}.` }
        }
        actions={
          diamond && !sample ? (
            <>
              <button type="button" className={PRIMARY_CLASS} onClick={() => void shareLink(`I bought ${diamond} on Sigma`, "/diamonds")}>
                Post it
              </button>
              <button type="button" className={SECOND_CLASS} onClick={onSell}>
                Sell it
              </button>
            </>
          ) : undefined
        }
        onClose={onClose}
      />
      <ScrollLock />
    </>,
    document.body
  );
}
