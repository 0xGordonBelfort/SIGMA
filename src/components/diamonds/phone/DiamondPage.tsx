"use client";

// A diamond's own page: its clip turning where a token's chart is, what it is sold for
// against the others of its kind, and Buy with its lightning bolt (Buying.tsx); the
// reader's own has Sell there, or Take down once it is for sale. A listing has one price
// for good: another one is a new listing.

import { useCallback, useState } from "react";
import { DASH, Facts, MOST_USD } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { PLATFORM_FEE_PCT, sellerProceeds } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import type { BoughtNow } from "./Bought";
import { BuyRow, Buying, useQuickOne, type BuyWay, type ForSale } from "./Buying";
import { Confirm, PricePad } from "./Confirm";
import type { MarketDesk } from "./desk";
import { DiamondRow, lowestOf, rarityText, starOf } from "./Diamonds";
import { Hero, ItemPage, SHUT } from "./ItemPage";
import m from "./market.module.css";
import { GemClip, GemTile, Stage, nameOf } from "./parts";
import type { Diamond } from "./types";

const feeText = `${Math.round(PLATFORM_FEE_PCT * 100)}%`;
const said = (usd: number | null) => (usd === null ? DASH : usdFull(usd));

export type DiamondDrawer = BuyWay | "sell" | "down";

export function DiamondPage({
  one,
  desk,
  first = null,
  onOpen,
  onBought,
  onClose,
}: {
  one: Diamond;
  desk: MarketDesk;
  first?: DiamondDrawer | null;
  onOpen: (one: Diamond) => void;
  onBought: (now: BoughtNow) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<DiamondDrawer | null>(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(null), []);
  const { label, short, rgb } = TIERS[one.tier];
  const kind = short.toLowerCase();
  const own = one.seller === null;
  const drawer = own === (open === "sell" || open === "down") ? open : null;
  const sells = desk.sells(one);
  const money = desk.money(one);
  const forSale = desk.forSale.rows;
  const same = forSale.filter((other) => other.tier === one.tier && other.usd !== null).sort((a, b) => (a.usd ?? 0) - (b.usd ?? 0));
  const lowest = lowestOf(forSale, one.tier);
  const usd = one.usd ?? lowest;
  const over = one.usd !== null && lowest !== null && lowest > 0 ? (one.usd / lowest - 1) * 100 : 0;
  const name = `${label} ${serialTag(one.serial)}`;
  const lead = over < 0.05 ? null : `${over.toFixed(over >= 10 ? 0 : 1)}% over the lowest`;
  const run = async (what: () => Promise<boolean>) => {
    setBusy(true);
    const done = await what();
    setBusy(false);
    if (done) setOpen(null);
  };
  const buy = async () => {
    const got = await desk.buy(one);
    if (got) onBought({ ...got, one, usd: one.usd ?? 0 });
    return got !== null;
  };
  const what: ForSale = { name: label, sub: serialTag(one.serial), beside: lead ?? `Lowest ${kind}`, art: <GemTile tier={one.tier} size={48} />, each: one.usd, most: 1, money, buy };
  const quick = useQuickOne(what, setOpen);
  const more = same.filter((other) => other.id !== one.id);
  return (
    <ItemPage
      id={starOf(one)}
      path={one.listed ? `/diamonds/${one.id}` : "/diamonds"}
      name={name}
      art={<GemTile tier={one.tier} size={48} />}
      title={
        <>
          {label} <i>{serialTag(one.serial)}</i>
        </>
      }
      sub={
        one.seller ? (
          <>
            {nameOf(one.seller)}
            {one.seller.badges?.length ? <BadgeRow badges={one.seller.badges} size={13} max={2} /> : null}
          </>
        ) : (
          "Yours"
        )
      }
      under={drawer !== null}
      onClose={onClose}
      foot={
        own ? (
          <button type="button" className={t.sell} disabled={!sells} style={sells ? undefined : SHUT} onClick={() => setOpen(one.listed ? "down" : "sell")}>
            {one.listed ? "Take down" : "Sell"}
          </button>
        ) : (
          <BuyRow one={quick} onOpen={setOpen} />
        )
      }
      over={
        drawer === "pad" || drawer === "quick" ? (
          <Buying way={drawer} what={what} one={quick} onClose={shut} />
        ) : drawer === "down" ? (
          <Confirm title={`Take down ${name}`} art={<GemTile tier={one.tier} size={72} />} figure={said(one.usd)} under="It stays in your wallet" money={money} slide="Slide to take down" doing={"Taking it down\u2026"} side="sell" busy={busy} onConfirm={() => void run(() => desk.takeDown(one))} onClose={shut} />
        ) : drawer === "sell" ? (
          <PricePad
            art={<GemTile tier={one.tier} size={48} />}
            title={`Sell ${label}`}
            sub={serialTag(one.serial)}
            figure={said(lowest)}
            figureSays={`Lowest ${kind}`}
            chips={
              lowest === null
                ? []
                : [
                    { label: "Lowest", amount: lowest },
                    { label: "+5%", amount: lowest * 1.05 },
                    { label: "+10%", amount: lowest * 1.1 },
                    { label: "+25%", amount: lowest * 1.25 },
                  ]
            }
            said={(asked) => (asked > 0 ? `You get ${usdFull(sellerProceeds(asked))} after the ${feeText} fee` : `You get ${100 - PLATFORM_FEE_PCT * 100}% of it`)}
            money={money}
            // Nothing is paid: only the rate it is asked at has to be known.
            most={money.cashUsd === null ? null : MOST_USD}
            slide="Slide to list for sale"
            doing={"Putting it up for sale\u2026"}
            side="sell"
            busy={busy}
            onConfirm={(asked) => void run(() => desk.sell(one, asked))}
            onClose={shut}
          />
        ) : null
      }
    >
      <Hero
        figure={said(usd)}
        under={
          !one.listed ? (
            <span className={s.flat}>Lowest {kind} for sale</span>
          ) : own ? (
            <span className={s.up}>For sale</span>
          ) : lead === null ? (
            <span className={s.up}>Lowest {kind} for sale</span>
          ) : (
            <span className={s.flat}>{lead}</span>
          )
        }
        stat={rarityText(one.tier)}
        label="Rarity"
      >
        <Stage glow={rgb}>
          <GemClip tier={one.tier} size={276} />
        </Stage>
      </Hero>
      <div className={p.poolBody} style={{ paddingTop: 6 }}>
        <Facts
          facts={[
            { name: `Lowest ${kind}`, value: said(lowest) },
            { name: `Highest ${kind}`, value: said(same[same.length - 1]?.usd ?? null) },
            { name: "For sale", value: same.length },
          ]}
        />
        {more.length > 0 ? (
          <div>
            <p className={m.label}>{own ? `${short} diamonds for sale` : `More ${kind} diamonds`}</p>
            <div className={p.rows} style={{ marginTop: 6 }}>
              {more.map((other) => (
                <DiamondRow key={other.id} one={other} usd={other.usd} says={`Rarity ${rarityText(other.tier)}`} onOpen={onOpen} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </ItemPage>
  );
}
