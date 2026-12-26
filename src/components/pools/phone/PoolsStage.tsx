"use client";

// Swap and the pools as one page of the Sigma button (the drawing: app/
// pools-preview). Three tabs in the front page's own look: Swap, Pools, My pools.
//
// `?look=2` draws the second look of Swap and of the list; `?tab=` opens on a
// tab; `?pool=PONS` on that pool, with `&open=add` or `out`.

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { BottomMobileNav } from "@/components/nav/BottomMobileNav";
import { MyPools, PoolsList } from "./PoolLists";
import { PoolPage } from "./PoolPage";
import { SwapBubbles, SwapKeypad } from "./Swap";
import type { Side } from "./parts";
import p from "./pools.module.css";
import { CASH_USD, readPools, type Pool } from "./samples";

const TABS = [
  ["swap", "Swap"],
  ["pools", "Pools"],
  ["mine", "My pools"],
] as const;
type Tab = (typeof TABS)[number][0];
const nothing = () => {};

export function PoolsStage() {
  const params = useSearchParams();
  const look = params.get("look") === "2" ? 2 : 1;
  const [tab, setTab] = useState<Tab>(TABS.find(([key]) => key === params.get("tab"))?.[0] ?? "swap");
  const [pools, setPools] = useState<readonly Pool[]>([]);
  const [shown, setShown] = useState<Pool | null>(null);
  const [pair, setPair] = useState<{ from: Side; to: Side } | null>(null);
  const asked = params.get("pool");
  useEffect(() => {
    let alive = true;
    void readPools().then((read) => {
      if (!alive) return;
      setPools(read);
      setShown(read.find((one) => one.coin.ticker === asked) ?? null);
      const coin = (ticker: string): Side | undefined => {
        const found = read.find((one) => one.coin.ticker === ticker);
        return found && { kind: "coin", coin: found.coin };
      };
      const from = coin("CASHCAT");
      const to = coin("PONS");
      if (from && to) setPair({ from, to });
    });
    return () => {
      alive = false;
    };
  }, [asked]);
  const sides = useMemo<readonly Side[]>(() => [{ kind: "cash", heldUsd: CASH_USD }, ...pools.map((one): Side => ({ kind: "coin", coin: one.coin }))], [pools]);
  const Swap = look === 2 ? SwapBubbles : SwapKeypad;
  return (
    <div className={p.root}>
      <PhoneGround />
      <div className={p.head} role="tablist" aria-label="Swap and pools">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={h.view} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "swap" ? (
        pair ? (
          <Swap from={pair.from} to={pair.to} sides={sides} onSides={(from, to) => setPair({ from, to })} />
        ) : null
      ) : (
        <div className={p.scroll}>
          {pools.length === 0 ? null : tab === "pools" ? <PoolsList pools={pools} look={look} onOpen={setShown} /> : <MyPools pools={pools} onOpen={setShown} />}
        </div>
      )}
      <BottomMobileNav username="max" onCompose={nothing} />
      {shown ? <PoolPage key={shown.coin.key} pool={shown} first={params.get("open") === "add" ? "add" : params.get("open") === "out" ? "out" : null} onClose={() => setShown(null)} /> : null}
    </div>
  );
}
