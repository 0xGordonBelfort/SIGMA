"use client";

// The diamond NFT marketplace and the Vault on a phone (/diamonds).
//
// Founder, 2026-12-26: "we are [going to] use this same design look for the diamond nft
// marketplace and vault", under three options: Diamonds, Collections and Vault. So it is
// Swap's page: the front page's header and carousel, three equal tabs, and under each the
// DEX page's row of pills and its rows. The Vault takes the page, as Swap does, and has no
// carousel.
//
// `?tab=` opens on a tab, by the desktop's names for them too; `?one=` on that thing's
// own page, with `&open=` its drawer.

import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useSearchParams } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { DEX_VIEW_EVENT, type DexView } from "@/components/nav/dexView";
import { practiceOn } from "@/components/token/phone/practice";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { AuctionPage } from "./AuctionPage";
import { BoughtScreen, type BoughtNow } from "./Bought";
import type { BuyWay } from "./Buying";
import { CollectionPage } from "./CollectionPage";
import { Collections } from "./Collections";
import { tabOf, type MarketDesk, type MarketStart, type MarketTab } from "./desk";
import { DiamondPage, type DiamondDrawer } from "./DiamondPage";
import { Diamonds } from "./Diamonds";
import type { FloorPageProps } from "./FloorPage";
import type { Floor } from "./floorSamples";
import { MarketFrame } from "./MarketFrame";
import { useNow } from "./parts";
import { useSampleDesk } from "./samplesDesk";
import type { Collection } from "./types";
import { useRealDesk, withSamples } from "./useRealDesk";
import { Vault } from "./Vault";

/** The address keeps the tab and what is open. */
function keep(changes: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  window.history.replaceState(null, "", url);
}

/** The collections that trade: a floor, a page like a token's, and a carousel of their
 *  own. The preview's alone for now, which hands it in: it loads nothing here. */
export interface Trading {
  floorOf: (one: Collection) => Floor | null;
  Page: ComponentType<FloorPageProps>;
  Banners: ComponentType<{ now: number; onOpen: (slug: string) => void }>;
}

interface Page {
  tab: MarketTab;
  now: number;
  params: URLSearchParams;
  /** What is open over the lists: its id, or a collection's slug. */
  shown: { id: string; first: string | null } | null;
  show: (id: string, first?: string) => void;
  close: () => void;
  /** Come from the Vault to sell what it found. */
  toSell: boolean;
  onSell: () => void;
  trading?: Trading;
}

/** `start`: what the server has of the real one. The preview has none, and stands on the
 *  samples alone. */
export function MarketHome({ maxUnlocked, start = null, trading }: { maxUnlocked: boolean; start?: MarketStart | null; trading?: Trading }) {
  const params = useSearchParams();
  const now = useNow();
  const asked = params.get("tab");
  const [tab, setTab] = useState(tabOf(asked));
  const [was, setWas] = useState(asked);
  if (asked !== was) {
    setWas(asked);
    setTab(tabOf(asked));
  }
  // The bottom bar's door, with this page up already: at once, and the address follows.
  useEffect(() => {
    const onDoor = (e: Event) => {
      if ((e as CustomEvent<DexView>).detail === "market") setTab("diamonds");
    };
    window.addEventListener(DEX_VIEW_EVENT, onDoor);
    return () => window.removeEventListener(DEX_VIEW_EVENT, onDoor);
  }, []);
  // The Vault folds the carousel away as it was.
  const [over, setOver] = useState(tab);
  if (tab !== "vault" && tab !== over) setOver(tab);
  const [toSell, setToSell] = useState(false);
  const open = (next: MarketTab, sell = false) => {
    setTab(next);
    setToSell(sell);
    keep({ tab: next });
  };
  const [shown, setShown] = useState<Page["shown"]>(() => {
    const id = params.get("one");
    return id ? { id, first: params.get("open") } : null;
  });
  const show = useCallback((id: string, first: string | null = null) => {
    setShown({ id, first });
    keep({ one: id, open: null });
  }, []);
  const close = useCallback(() => {
    setShown(null);
    keep({ one: null, open: null });
  }, []);
  const page: Page = { tab, now, params, shown, show, close, toSell, onSell: () => open("diamonds", true), trading };
  return (
    <MarketFrame tab={tab} onTab={open} maxUnlocked={maxUnlocked} carousel={trading && over === "collections" ? <trading.Banners now={now} onOpen={show} /> : undefined}>
      {now === 0 ? <WaitingRows rows={7} /> : start && !practiceOn() ? <Real start={start} page={page} /> : <Drawn page={page} />}
    </MarketFrame>
  );
}

function Real({ start, page }: { start: MarketStart; page: Page }) {
  const real = useRealDesk(start, page.tab, page.shown?.id ?? null);
  return useDemoMode() ? <Among real={real} page={page} /> : <Market desk={real} page={page} />;
}

const NOTHING_ASKED = {};

function Among({ real, page }: { real: MarketDesk; page: Page }) {
  return <Market desk={withSamples(useSampleDesk(page.now, NOTHING_ASKED, false), real)} page={page} />;
}

function Drawn({ page }: { page: Page }) {
  const { params } = page;
  return <Market desk={useSampleDesk(page.now, { greens: params.get("greens"), finds: params.get("finds"), plan: params.get("plan") }, true)} page={page} />;
}

/** The drawer a page opens with. `buy` and `mint` are the dollar screen. */
const buyWay = (first: string | null | undefined): BuyWay | null => (first === "quick" ? "quick" : first === "buy" || first === "mint" ? "pad" : null);
const diamondDrawer = (first: string | null | undefined): DiamondDrawer | null => (first === "sell" || first === "down" ? first : buyWay(first));

function Market({ desk, page: { tab, now, params, shown, show, close, toSell, onSell, trading } }: { desk: MarketDesk; page: Page }) {
  // Held here: a diamond that is bought has left the ones for sale, and its page with it.
  const [bought, setBought] = useState<BoughtNow | null>(null);
  const { forSale, mine, collections, auctions } = desk;
  const diamond = shown ? [...forSale.rows, ...mine.rows].find((one) => one.id === shown.id) : undefined;
  const collection = shown ? collections.rows.find((one) => one.slug === shown.id) : undefined;
  const floor = (collection && trading?.floorOf(collection)) ?? null;
  const auction = shown ? auctions.rows.find((one) => one.id === shown.id) : undefined;
  const tiles = params.get("look") === "tiles";
  return (
    <>
      {tab === "diamonds" ? <Diamonds forSale={forSale} mine={mine} first={toSell ? "mine" : null} tiles={tiles} onOpen={(one) => show(one.id)} /> : null}
      {tab === "collections" ? <Collections collections={collections} auctions={auctions} now={now} first={params.get("tab") === "auctions" ? "auctions" : null} tiles={tiles} floorOf={trading?.floorOf} onOpen={(one) => show(one.slug)} onAuction={(one) => show(one.id)} /> : null}
      {tab === "vault" ? <Vault desk={desk} now={now} onSell={onSell} /> : null}
      {diamond ? <DiamondPage key={`${diamond.id} ${shown?.first}`} one={diamond} desk={desk} first={diamondDrawer(shown?.first)} onOpen={(one) => show(one.id)} onBought={setBought} onClose={close} /> : null}
      {collection && trading && floor ? <trading.Page key={collection.slug} one={collection} floor={floor} now={now} desk={desk} first={shown?.first} onBought={setBought} onClose={close} /> : null}
      {collection && !floor ? <CollectionPage key={collection.slug} one={collection} now={now} desk={desk} first={buyWay(shown?.first)} onBought={setBought} onClose={close} /> : null}
      {auction ? <AuctionPage key={auction.id} one={auction} now={now} desk={desk} first={shown?.first === "bid"} onClose={close} /> : null}
      {bought ? (
        <BoughtScreen
          now={bought}
          onSell={() => {
            setBought(null);
            if ("tier" in bought.one) show(bought.one.id, "sell");
          }}
          onClose={() => setBought(null)}
        />
      ) : null}
    </>
  );
}
