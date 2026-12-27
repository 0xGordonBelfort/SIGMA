"use client";

// The diamond NFT marketplace and the Vault on a phone (/diamonds).
//
// Founder, 2026-12-26: "we are [going to] use this same design look for the diamond nft
// marketplace and vault. The three main options below the [carousel] will be: Diamonds,
// Collectibles and Vault". So it is Swap's page: the front page's header and carousel,
// three equal tabs, and under each the DEX page's row of pills and its rows. The Vault
// takes the page, as Swap does, and has no carousel (pools/phone/PageTop.tsx).
//
// `?tab=` opens on a tab, by the desktop's names for them too; `?one=` on that thing's
// own page, with `&open=` its drawer.

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { PageTop } from "@/components/pools/phone/PageTop";
import p from "@/components/pools/phone/pools.module.css";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { AuctionPage } from "./AuctionPage";
import { Collectibles } from "./Collectibles";
import { CollectionPage } from "./CollectionPage";
import { DiamondPage, type DiamondDrawer } from "./DiamondPage";
import { Diamonds } from "./Diamonds";
import { useNow } from "./parts";
import { useSampleDesk } from "./samplesDesk";
import { Vault } from "./Vault";

const TABS = [
  ["diamonds", "Diamonds"],
  ["collectibles", "Collectibles"],
  ["vault", "Vault"],
] as const;
type Tab = (typeof TABS)[number][0];

const tabOf = (asked: string | null): Tab =>
  asked === "vault" ? "vault" : asked === "collectibles" || asked === "collections" || asked === "market" || asked === "auctions" ? "collectibles" : "diamonds";

/** The address keeps the tab and what is open. */
function keep(changes: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  window.history.replaceState(null, "", url);
}

/** `maxUnlocked`: the server's answer for the orb, as on the front page. */
export function MarketHome({ maxUnlocked }: { maxUnlocked: boolean }) {
  const params = useSearchParams();
  const now = useNow();
  const [tab, setTab] = useState<Tab>(tabOf(params.get("tab")));
  return (
    <>
      <PhoneGround />
      <div className={p.page}>
        <PageTop banners={tab !== "vault"} maxUnlocked={maxUnlocked} />
        <div className={p.head} role="tablist" aria-label="Marketplace">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={h.view}
              onClick={() => {
                setTab(key);
                keep({ tab: key });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {now === 0 ? <WaitingRows rows={7} /> : <Body tab={tab} now={now} params={params} toDiamonds={() => setTab("diamonds")} />}
      </div>
    </>
  );
}

function Body({ tab, now, params, toDiamonds }: { tab: Tab; now: number; params: URLSearchParams; toDiamonds: () => void }) {
  const greens = params.get("greens");
  const desk = useSampleDesk(now, { greens: greens === null ? null : Number(greens), finds: params.get("finds") });
  const [shown, setShown] = useState<{ id: string; first: string | null } | null>(params.get("one") ? { id: params.get("one") ?? "", first: params.get("open") } : null);
  const show = useCallback((id: string) => {
    setShown({ id, first: null });
    keep({ one: id, open: null });
  }, []);
  const close = useCallback(() => {
    setShown(null);
    keep({ one: null, open: null });
  }, []);
  const diamond = shown ? [...desk.forSale, ...desk.mine].find((one) => one.id === shown.id) : undefined;
  const collection = shown ? desk.collections.find((one) => one.slug === shown.id) : undefined;
  const auction = shown ? desk.auctions.find((one) => one.id === shown.id) : undefined;
  return (
    <>
      {tab === "diamonds" ? <Diamonds forSale={desk.forSale} mine={desk.mine} tiles={params.get("look") === "tiles"} onOpen={(one) => show(one.id)} /> : null}
      {tab === "collectibles" ? <Collectibles collections={desk.collections} auctions={desk.auctions} now={now} first={params.get("tab") === "auctions"} tiles={params.get("look") === "tiles"} onOpen={(one) => show(one.slug)} onAuction={(one) => show(one.id)} /> : null}
      {tab === "vault" ? <Vault desk={desk} now={now} onSell={toDiamonds} /> : null}
      {diamond ? <DiamondPage key={diamond.id} one={diamond} forSale={desk.forSale} desk={desk} first={shown?.first as DiamondDrawer | null} onOpen={(one) => show(one.id)} onClose={close} /> : null}
      {collection ? <CollectionPage key={collection.slug} one={collection} now={now} desk={desk} first={shown?.first === "mint"} onClose={close} /> : null}
      {auction ? <AuctionPage key={auction.id} one={auction} now={now} desk={desk} first={shown?.first === "bid"} onClose={close} /> : null}
    </>
  );
}
