"use client";

// Swap, Pools and My pools on a phone, one page of the Sigma button.
//
// Founder, 2026-12-26, of the drawing: "I like the ui designs I would just edit
// one thing. [P]ut the trending [carousel] above swap pools and my pools, just
// like we have it on the front dex page with tokens perps and thesis". So the
// carousel is that page's own, at its own size, and the page scrolls as that one
// does. The room it takes comes off the keypad: "Just like we do the main dex
// screen and the drawer can open to cover all the tokens if needed" (Swap.tsx).
//
// `?tab=` opens on a tab; `?pool=` on that pool (its address, or a sample's
// ticker), with `&open=add` or `out`; `?from=` and `?to=` set the two sides of a
// swap.

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { TrendingBanners } from "@/components/feed/home/TrendingBanners";
import { DEX_VIEW_EVENT, type DexView } from "@/components/nav/dexView";
import { MyPools, PoolsList } from "./PoolLists";
import { PoolPage } from "./PoolPage";
import { Swap } from "./Swap";
import p from "./pools.module.css";
import { isNamed, type Pool } from "./types";
import { usePools } from "./usePools";

const TABS = [
  ["swap", "Swap"],
  ["pools", "Pools"],
  ["mine", "My pools"],
] as const;
type Tab = (typeof TABS)[number][0];

/** The homepage's carousel, as a profile has it: it starts on the phone, whose
 *  list the server does not have. Its place is kept until that list is here, so
 *  the tabs under it stay where they are. */
function Carousel() {
  const [up, setUp] = useState(false);
  useEffect(() => setUp(true), []);
  return <div className={p.bannerSpot}>{up ? <TrendingBanners /> : null}</div>;
}

/** The address keeps the tab and the pool that are open. */
function keep(changes: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  window.history.replaceState(null, "", url);
}

/** `samples`: the preview page's own, with the Demo switch off as well. */
export function PoolsHome({ samples = false }: { samples?: boolean }) {
  const params = useSearchParams();
  const market = usePools(samples);
  const [tab, setTab] = useState<Tab>(TABS.find(([key]) => key === params.get("tab"))?.[0] ?? "swap");
  // Once it has been opened, Swap stays as it was behind the other two.
  const [swapped, setSwapped] = useState(tab === "swap");
  if (tab === "swap" && !swapped) setSwapped(true);
  // The bottom bar's Swap, with this page up already.
  useEffect(() => {
    const onDoor = (e: Event) => {
      if ((e as CustomEvent<DexView>).detail === "swap") setTab("swap");
    };
    window.addEventListener(DEX_VIEW_EVENT, onDoor);
    return () => window.removeEventListener(DEX_VIEW_EVENT, onDoor);
  }, []);
  const [shown, setShown] = useState<{ key: string; first: "add" | "out" | null } | null>(null);
  // The pool the address names, once, as soon as there is one of that name.
  const [asked, setAsked] = useState(params.get("pool"));
  const found = asked === null ? undefined : market.pools.find((one) => isNamed(one.coin, asked));
  if (found) {
    const open = params.get("open");
    setAsked(null);
    setShown({ key: found.coin.key, first: open === "add" || open === "out" ? open : null });
  }
  const show = useCallback((pool: Pool) => {
    setShown({ key: pool.coin.key, first: null });
    keep({ pool: pool.coin.key, open: null });
  }, []);
  const close = useCallback(() => {
    setShown(null);
    keep({ pool: null, open: null });
  }, []);
  const pool = shown ? market.pools.find((one) => one.coin.key === shown.key) : undefined;
  const { pools, waiting, failed, mine } = market;
  const list = { pools, onAgain: market.reload, onOpen: show };
  return (
    <>
      <PhoneGround />
      <div className={p.page}>
        <Carousel />
        <div className={p.head} role="tablist" aria-label="Swap and pools">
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
        {swapped ? <Swap market={market} from={params.get("from")} to={params.get("to")} hidden={tab !== "swap"} /> : null}
        {tab === "pools" ? <PoolsList {...list} waiting={waiting} failed={failed} /> : null}
        {tab === "mine" ? <MyPools {...list} waiting={waiting || mine.waiting} failed={failed || mine.failed} /> : null}
      </div>
      {pool ? <PoolPage key={pool.coin.key} pool={pool} market={market} first={shown?.first} onClose={close} /> : null}
    </>
  );
}
