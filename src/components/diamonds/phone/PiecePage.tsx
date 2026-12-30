"use client";

// One NFT of a collection that trades, tapped in the grid (founder, 2026-12-27: "you can
// click into whatever one you want in that two wide grid, you can scroll down and find the
// one you want and click on that and proceed"). The marketplace's page of one item
// (ItemPage, as a diamond's), with its picture where the collection's page has the chart.
//
// Somebody else's is bought here, by the token's own two ways, or offered for. The
// reader's own is put up for sale, or sold at once to whoever offers the most.

import { useCallback, useState } from "react";
import { Facts, MOST_USD } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { collectionHref } from "@/lib/collections/href";
import { BuyRow, Buying, useQuickOne, type BuyWay, type ForSale } from "./Buying";
import { Confirm, PricePad } from "./Confirm";
import type { Money } from "./desk";
import { MoreForSale } from "./FloorTabs";
import type { Listing } from "./floorSamples";
import { Hero, ItemPage } from "./ItemPage";
import m from "./market.module.css";
import { OfferDrawer, type Offer } from "./OfferDrawer";
import { Art, ArtTile, Stage } from "./parts";
import { pieceFace, pieceNo } from "./pieceFace";
import type { Collection } from "./types";

type Drawer = BuyWay | "sell" | "down" | "accept" | "offer";

/** "8% over the floor"; null for one that is the floor. */
export const overFloor = (usd: number, floorUsd: number): string | null => {
  const over = floorUsd > 0 ? (usd / floorUsd - 1) * 100 : 0;
  return Math.abs(over) < 0.05 ? null : `${Math.abs(over).toFixed(Math.abs(over) >= 10 ? 0 : 1)}% ${over > 0 ? "over" : "under"} the floor`;
};

export function PiecePage({
  one,
  n,
  by,
  usd,
  floorUsd,
  lastUsd,
  topUsd,
  money,
  more,
  offer,
  first = null,
  onBuy,
  onAsk,
  onAccept,
  onOffer,
  onOpen,
  onClose,
}: {
  one: Collection;
  n: number;
  /** Whose it is; null for the reader's own. */
  by: string | null;
  /** What it is for sale at; null while it is not. */
  usd: number | null;
  floorUsd: number;
  lastUsd: number;
  topUsd: number;
  money: Money;
  more: readonly Listing[];
  /** The reader's own offer for it. */
  offer: Offer | null;
  first?: Drawer | null;
  onBuy: () => Promise<boolean>;
  /** Puts it up for sale, or takes it down again. */
  onAsk: (usd: number | null) => Promise<void>;
  /** Sells it for the top offer. */
  onAccept: () => Promise<void>;
  onOffer: (offer: Offer | null) => Promise<void>;
  onOpen: (n: number) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<Drawer | null>(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(null), []);
  const own = by === null;
  const face = pieceFace(one.face, n);
  const name = `${one.name} ${pieceNo(n)}`;
  const tile = (size: number) => <ArtTile face={face} chain={one.chain} size={size} />;
  const lead = usd === null ? null : overFloor(usd, floorUsd);
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    await what();
    setBusy(false);
    setOpen(null);
  };
  const what: ForSale = { name: one.name, sub: pieceNo(n), beside: lead ?? "The floor", art: tile(48), each: usd, most: 1, money, buy: onBuy };
  const quick = useQuickOne(what, setOpen);
  const drawer =
    open === "pad" || open === "quick" ? (
      <Buying way={open} what={what} one={quick} onClose={shut} />
    ) : open === "offer" ? (
      <OfferDrawer
        name={pieceNo(n)}
        n={n}
        baseUsd={usd ?? floorUsd}
        floorUsd={floorUsd}
        topUsd={topUsd}
        money={money}
        standing={offer}
        onSet={async (next) => {
          await onOffer(next);
          shut();
        }}
        onCancel={() => {
          void onOffer(null);
          shut();
        }}
        onClose={shut}
      />
    ) : open === "accept" ? (
      <Confirm title={`Sell ${name}`} art={tile(72)} figure={usdFull(topUsd)} under="The top offer" money={money} slide="Slide to sell" doing={"Selling\u2026"} side="sell" busy={busy} onConfirm={() => void run(onAccept)} onClose={shut} />
    ) : open === "down" ? (
      <Confirm title={`Take down ${name}`} art={tile(72)} figure={usd === null ? "" : usdFull(usd)} under="It stays in your wallet" money={money} slide="Slide to take down" doing={"Taking it down\u2026"} side="sell" busy={busy} onConfirm={() => void run(() => onAsk(null))} onClose={shut} />
    ) : open === "sell" ? (
      <PricePad
        art={tile(48)}
        title={`Sell ${one.name}`}
        sub={pieceNo(n)}
        figure={usdFull(floorUsd)}
        figureSays="Floor"
        chips={[
          { label: "Floor", amount: floorUsd },
          { label: "+5%", amount: floorUsd * 1.05 },
          { label: "+10%", amount: floorUsd * 1.1 },
          { label: "+25%", amount: floorUsd * 1.25 },
        ]}
        said={(asked) => (asked > 0 ? (overFloor(asked, floorUsd) ?? "At the floor") : "\u00a0")}
        money={money}
        most={MOST_USD}
        slide="Slide to list for sale"
        doing={"Putting it up for sale\u2026"}
        side="sell"
        busy={busy}
        onConfirm={(asked) => void run(() => onAsk(asked))}
        onClose={shut}
      />
    ) : null;
  return (
    <ItemPage
      id={`nft:${one.slug}:${n}`}
      path={collectionHref(one.slug)}
      name={name}
      art={tile(48)}
      title={
        <>
          {one.name} <i>{pieceNo(n)}</i>
        </>
      }
      sub={own ? "Yours" : `@${by}`}
      under={open !== null}
      onClose={onClose}
      foot={
        !own ? (
          <>
            <button type="button" className={m.offer} onClick={() => setOpen("offer")}>
              {offer ? "Your offer" : "Offer"}
            </button>
            <BuyRow one={quick} onOpen={setOpen} />
          </>
        ) : usd !== null ? (
          <button type="button" className={t.sell} onClick={() => setOpen("down")}>
            Take down
          </button>
        ) : (
          <>
            <button type="button" className={m.offer} onClick={() => setOpen("accept")}>
              Accept {usdFull(topUsd)}
            </button>
            <button type="button" className={t.sell} onClick={() => setOpen("sell")}>
              Sell
            </button>
          </>
        )
      }
      over={drawer}
    >
      <Hero
        figure={usdFull(usd ?? floorUsd)}
        under={usd === null ? <span className={s.flat}>Floor price</span> : own ? <span className={s.up}>For sale</span> : lead === null ? <span className={s.up}>The floor</span> : <span className={s.flat}>{lead}</span>}
        stat={usdFull(topUsd)}
        label="Top offer"
      >
        <Stage glow="74, 222, 128">
          <span className={m.picture}>
            <Art face={face} />
          </span>
        </Stage>
      </Hero>
      <div className={p.poolBody} style={{ paddingTop: 6 }}>
        <Facts
          facts={[
            { name: "Floor", value: usdFull(floorUsd) },
            { name: "Last sold", value: usdFull(lastUsd) },
            { name: "Owner", value: own ? "You" : `@${by}` },
          ]}
        />
        <MoreForSale one={one} more={more} onOpen={onOpen} />
      </div>
    </ItemPage>
  );
}
