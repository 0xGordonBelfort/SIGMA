"use client";

// What there is to know of a collection that trades, in a drawer. Founder, 2026-12-27: "Too
// many tabs with activity and about. Let's put an icon just like the one left of rewards on
// profile page, let's insert that to the left of the floor price on the chart and if you
// click that little bars icon a drawer pops up where you can read the about and see the
// activity in volume etc."
//
// What the collection says of itself; its volume, drawn as the page behind that icon on a
// profile draws who followed (Reach); its figures; and who bought, sold and offered.

import { useEffect, useMemo, useRef, useState } from "react";
import people from "@/components/profile/phone/people.module.css";
import { Change, Ranges, StepBars, Tile } from "@/components/profile/phone/Reach";
import r from "@/components/profile/phone/reach.module.css";
import { change, type ReachRange } from "@/components/profile/phone/reachMath";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { Line } from "@/components/token/phone/AboutTab";
import { unitOf, usdCompact, usdCompact3, usdFull } from "@/components/token/phone/phoneTokenMath";
import { EmptyList } from "@/components/token/phone/TabParts";
import { age } from "@/components/token/phone/tabMath";
import { sampleTrades } from "@/components/token/phone/tabSamples";
import x from "@/components/token/phone/tokenTabs.module.css";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { CHAINS, count } from "./Collections";
import { floorVolume, toFive, type Floor } from "./floorSamples";
import m from "./market.module.css";
import { pieceNo } from "./pieceFace";
import type { Collection } from "./types";

/** Under a volume with nothing before it to be set against. */
const OVER: Record<ReachRange, string> = { "24h": "In the past 24 hours", "7d": "In the past 7 days", "30d": "In the past 30 days", all: "Since it opened" };

function Volume({ floor, now }: { floor: Floor; now: number }) {
  const [range, setRange] = useState<ReachRange>("7d");
  const { bars, stepMs, volume } = useMemo(() => floorVolume(floor, range, now), [floor, range, now]);
  const total = usdCompact3(volume.now ?? 0);
  return (
    <section aria-label="Volume">
      <div className={m.infoHead}>
        <h3 className={x.aboutTitle}>Volume</h3>
        <Ranges range={range} onRange={setRange} />
      </div>
      <p className={r.total}>{total}</p>
      <p className={r.since}>
        {change(volume) === null ? (
          OVER[range]
        ) : (
          <>
            <Change of={volume} /> vs. previous period
          </>
        )}
      </p>
      <StepBars key={range} bars={bars} stepMs={stepMs} range={range} label={`Volume: ${total}`} scaleText={(usd) => usdCompact(usd)} reads={(usd) => <b>{usdCompact3(usd)}</b>} />
    </section>
  );
}

type Kind = "buy" | "sell" | "offer";
const KINDS: readonly (readonly [kind: Kind | "all", label: string])[] = [
  ["all", "All"],
  ["buy", "Buys"],
  ["sell", "Sells"],
  ["offer", "Offers"],
];
const SAYS: Record<Kind, string> = { buy: "Buy", sell: "Sell", offer: "Offer" };
/** They sell one at a time, so far slower than a coin trades. */
const SLOWER = 9;

function Activity({ floor, minted, opened, now }: { floor: Floor; minted: number; opened: number; now: number }) {
  const [shown, setShown] = useState<Kind | "all">("all");
  const { key, usd: price } = floor;
  const rows = useMemo(
    () =>
      sampleTrades(key, price, opened).map(({ key: id, handle, side, capUsd, at }, i) => {
        const kind: Kind = i % 6 === 2 ? "offer" : side;
        return {
          id,
          handle,
          kind,
          // An offer is for any of them, or for one.
          n: kind === "offer" && i % 12 === 2 ? null : 1 + Math.floor(unitOf(`${key}:sold${i}`) * minted),
          usd: toFive(kind === "offer" ? capUsd * 0.93 : capUsd * (1 + 0.09 * unitOf(`${key}:over${i}`))),
          at: opened - (opened - at) * SLOWER,
        };
      }),
    [key, price, opened, minted]
  ).filter(({ kind }) => shown === "all" || kind === shown);
  return (
    <>
      <div className={m.infoHead}>
        <h3 className={x.aboutTitle}>Activity</h3>
        <div className={r.ranges} role="radiogroup" aria-label="Show">
          {KINDS.map(([kind, label]) => (
            <button key={kind} type="button" role="radio" aria-checked={kind === shown} className={cn(r.range, kind === shown && r.rangeOn)} onClick={() => setShown(kind)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyList words="Nothing here yet" />
      ) : (
        <div className={m.infoTape}>
          {rows.map(({ id, handle, kind, n, usd, at }) => (
            <div key={id} className={x.tick}>
              <span className={x.tickPic}>
                <Avatar src={null} alt={handle} size={32} />
              </span>
              <div className="min-w-0 flex-1">
                <div className={x.tickTop}>
                  <span className={x.tickName}>@{handle}</span>
                  <span className={cn(x.tickSide, kind === "buy" ? x.tickBuy : kind === "sell" ? x.tickSell : m.tickOffer)}>{SAYS[kind]}</span>
                  <span className={cn(x.tickWhen, "tabular-nums")}>{age(at, now)}</span>
                </div>
                <div className={cn(x.tickLine, "tabular-nums")}>
                  <b>{n === null ? "Any of them" : pieceNo(n)}</b> for <b>{usdFull(usd)}</b>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export type InfoAt = "about" | "activity";

export function FloorInfo({
  one,
  floor,
  topUsd,
  lastUsd,
  forSale,
  at,
  opened,
  now,
  onClose,
}: {
  one: Collection;
  floor: Floor;
  topUsd: number;
  lastUsd: number;
  /** How many are. */
  forSale: number;
  /** What it opens on. */
  at: InfoAt;
  /** When the page was opened: its samples are counted back from then. */
  opened: number;
  now: number;
  onClose: () => void;
}) {
  const activity = useRef<HTMLElement>(null);
  useEffect(() => {
    if (at === "activity") activity.current?.scrollIntoView({ block: "start" });
  }, [at]);
  const lines: readonly (readonly [name: string, value: string])[] = [
    ["Minted", `${count(one.minted)} of ${count(one.supply)}`],
    ["Kind", one.category === "PFPs" ? "PFP" : one.category],
    ["Resale royalty", `${one.royaltyPct}%`],
    ["Network", CHAINS.find(([chain]) => chain === one.chain)?.[1] ?? ""],
  ];
  return (
    <TallSheet label={`About ${one.name}`} onClose={onClose} over={<h2 className={people.title}>About {one.name}</h2>}>
      <div className={m.info}>
        {one.about ? <p className={cn(x.aboutWords, "!mt-0")}>{one.about}</p> : null}
        <Volume floor={floor} now={opened} />
        <div className={cn(r.tiles, m.infoTiles)}>
          <Tile name="Top offer" value={usdFull(topUsd)} />
          <Tile name="Last sold" value={usdFull(lastUsd)} />
          <Tile name="Holders" value={count(floor.holders)} />
          <Tile name="For sale" value={count(forSale)} />
        </div>
        <div className={x.lines}>
          {lines.map(([name, value]) => (
            <Line key={name} line={{ name, value }} />
          ))}
        </div>
        <section aria-label="Activity" ref={activity}>
          <Activity floor={floor} minted={one.minted} opened={opened} now={now} />
        </section>
      </div>
    </TallSheet>
  );
}
