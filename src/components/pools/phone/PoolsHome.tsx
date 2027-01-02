"use client";

// Swap, Pools and My pools on a phone, one page of the Sigma button.
//
// Founder, 2026-12-26, of the drawing: "[P]ut the trending [carousel] above swap
// pools and my pools, just like we have it on the front dex page with tokens
// perps and thesis"; and that night, with that page's header over it as well:
// "Swap should be full page. Pools and my pools the [carousel] can [come] back
// into view. Make them land on pools in the middle by default" (PageTop.tsx).
//
// `?tab=` opens on a tab; `?pool=` on that pool (its address, or a sample's
// ticker), with `&open=add` or `out`, or on one that holds a stock (its network and its
// address: "robinhood:0x…"); `?from=` and `?to=` set the two sides of a swap, and open
// on it.

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { DEX_VIEW_EVENT, type DexView } from "@/components/nav/dexView";
import { usePhonePages } from "@/components/token/phone/usePhonePages";
import type { PoolPart, StockPool } from "@/lib/stocks/stockPools";
import { PageTop } from "./PageTop";
import { MyPools, PoolsList } from "./PoolLists";
import { PoolPage } from "./PoolPage";
import { stockKey, stockLaunch } from "./stockLaunch";
import { StockPoolPage } from "./StockPoolPage";
import { Swap } from "./Swap";
import p from "./pools.module.css";
import { isNamed, type Pool } from "./types";
import { usePools } from "./usePools";
import { isStockPool, useStockPools } from "./useStockPools";

const TABS = [
  ["swap", "Swap"],
  ["pools", "Pools"],
  ["mine", "My pools"],
] as const;
type Tab = (typeof TABS)[number][0];

/** The address keeps the tab and the pool that are open. */
function keep(changes: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  window.history.replaceState(null, "", url);
}

/** `samples`: the preview page's own, with the Demo switch off as well.
 *  `maxUnlocked`: the server's answer for the header's orb. */
export function PoolsHome({ samples = false, maxUnlocked }: { samples?: boolean; maxUnlocked: boolean }) {
  const params = useSearchParams();
  const market = usePools(samples);
  const pair = params.get("from") !== null || params.get("to") !== null;
  const [tab, setTab] = useState<Tab>(TABS.find(([key]) => key === params.get("tab"))?.[0] ?? (pair ? "swap" : "pools"));
  // What Swap opens on. Another turn of it is a new swap.
  const [sides, setSides] = useState({ turn: 0, from: params.get("from"), to: params.get("to") });
  // Once it has been opened, Swap stays as it was behind the other two.
  const [swapped, setSwapped] = useState(tab === "swap");
  if (tab === "swap" && !swapped) setSwapped(true);
  // The bottom bar's door, with this page up already: it lands where it always does.
  useEffect(() => {
    const onDoor = (e: Event) => {
      if ((e as CustomEvent<DexView>).detail === "swap") setTab("pools");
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
  // One that holds a stock, as it was opened: it stays up, whatever the list drops since.
  const [stock, setStock] = useState<StockPool | null>(null);
  const venues = useStockPools(stock !== null || (asked !== null && isStockPool(asked))).data?.pools;
  const named = asked === null ? undefined : venues?.find((one) => one.id === asked);
  if (named) {
    setAsked(null);
    setStock(named);
  }
  const showStock = useCallback((pool: StockPool) => {
    setStock(pool);
    keep({ pool: pool.id, open: null });
  }, []);
  const close = useCallback(() => {
    setShown(null);
    setStock(null);
    keep({ pool: null, open: null });
  }, []);
  const { openToken, portal } = usePhonePages();
  const chartOf = ({ chain }: StockPool, part: PoolPart) => openToken(stockLaunch(chain, part), { favoriteKey: stockKey(chain, part.address), aggregated: true });
  const swapFor = ({ stock: { address } }: StockPool) => {
    close();
    setSides(({ turn }) => ({ turn: turn + 1, from: null, to: address }));
    setTab("swap");
    keep({ tab: "swap" });
    // The list it was opened from may have been far down.
    window.scrollTo(0, 0);
  };
  const pool = shown ? market.pools.find((one) => one.coin.key === shown.key) : undefined;
  const { pools, waiting, failed, mine } = market;
  const list = { pools, onAgain: market.reload, onOpen: show };
  return (
    <>
      <PhoneGround />
      <div className={p.page}>
        <PageTop banners={tab !== "swap"} maxUnlocked={maxUnlocked} />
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
        {swapped ? <Swap key={sides.turn} market={market} from={sides.from} to={sides.to} hidden={tab !== "swap"} samples={samples} /> : null}
        {tab === "pools" ? <PoolsList {...list} waiting={waiting} failed={failed} onStock={showStock} /> : null}
        {tab === "mine" ? <MyPools {...list} waiting={waiting || mine.waiting} failed={failed || mine.failed} /> : null}
      </div>
      {pool ? <PoolPage key={pool.coin.key} pool={pool} market={market} first={shown?.first} onClose={close} /> : null}
      {stock ? (
        <StockPoolPage key={stock.id} pool={venues?.find((one) => one.id === stock.id) ?? stock} onChart={(part) => chartOf(stock, part)} onSwap={() => swapFor(stock)} onClose={close} />
      ) : null}
      {portal}
    </>
  );
}
