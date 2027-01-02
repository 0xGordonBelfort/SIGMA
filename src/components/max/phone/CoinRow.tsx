"use client";

// A row with a coin in it: what a model holds, what it did, and what he brings up. The drawers' own
// row (rewards/phone/parts, SheetRow), with the coin's picture as it is, without a tile round it.

import type { ReactNode } from "react";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import c from "@/components/rewards/phone/controls.module.css";
import s from "@/components/rewards/phone/rewards.module.css";
import type { Held, Waits } from "@/lib/max/agent/types";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { chartOn, collectionOf } from "./chartOn";
import { CoinArt } from "./CoinArt";
import m from "./max.module.css";

export function CoinRow({
  on,
  collection = null,
  mark,
  name,
  under,
  right,
  onChart,
  onCollection,
}: {
  /** The coin it is about. */
  on: ChartOf | null;
  /** A collection, which has a page and no chart. */
  collection?: string | null;
  /** What stands in its place where there is none. */
  mark?: ReactNode;
  name: string;
  under: ReactNode;
  right: ReactNode;
  onChart: (on: ChartOf) => void;
  onCollection?: (slug: string) => void;
}) {
  const inside = (
    <>
      {on ? <CoinArt on={on} collection={collection} size={42} /> : <span className={s.sheetMark}>{mark}</span>}
      <span className={s.sheetWords}>
        <span className={cn(s.sheetName, "block truncate")}>{name}</span>
        <span className={cn(s.sheetUnder, "block truncate")}>{under}</span>
      </span>
      {right}
    </>
  );
  const open = collection ? onCollection && (() => onCollection(collection)) : on?.marketMint ? () => onChart(on) : undefined;
  return open ? (
    <button type="button" className={s.sheetRow} aria-haspopup={collection ? undefined : "dialog"} onClick={open}>
      {inside}
    </button>
  ) : (
    <div className={s.sheetRow}>{inside}</div>
  );
}

/** Something a wallet holds, with what it came to since it was bought. */
export function Holding({ held, onChart }: { held: Held; onChart: (on: ChartOf) => void }) {
  const on = chartOn(held);
  const { units, usd, gainUsd, perp } = held;
  return (
    <CoinRow
      on={on}
      name={on.name}
      under={perp ? <span className={perp.side === "long" ? c.good : c.bad}>{`${perp.leverage}x ${perp.side}`}</span> : `${units.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: units < 10 ? 3 : 1 })} ${on.ticker}`}
      right={
        <span className={s.sheetRight}>
          {usd === null ? "—" : money(usd)}
          {gainUsd === null ? null : <span className={cn(m.gain, gainUsd < 0 ? c.bad : c.good)}>{`${gainUsd < 0 ? "-" : "+"}${money(Math.abs(gainUsd))}`}</span>}
        </span>
      }
      onChart={onChart}
    />
  );
}

/** "At $161.16 or $120.87": where that is too long for one line, the second starts with "or". */
const inTwo = (when: string): string => when.replace(/^At /, "At\u00a0").replace(" or ", " or\u00a0");

/** An order that waits for its price. */
export const Waiting = ({ waits, onChart, onCollection }: { waits: Waits; onChart: (on: ChartOf) => void; onCollection?: (slug: string) => void }) => (
  <CoinRow
    on={chartOn(waits.coin)}
    collection={collectionOf(waits.coin)}
    name={waits.coin.name}
    under={waits.what}
    right={<span className={m.when}>{inTwo(waits.when)}</span>}
    onChart={onChart}
    onCollection={onCollection}
  />
);
