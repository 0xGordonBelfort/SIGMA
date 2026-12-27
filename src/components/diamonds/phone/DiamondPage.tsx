"use client";

// A diamond's own page: its clip turning where a token's chart is, what it is sold for
// against the others of its kind, and Buy; the reader's own has Sell there, or Take
// down once it is for sale. A listing has one price for good: another one is a new
// listing.

import { useCallback, useState } from "react";
import { Facts, DASH } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { PLATFORM_FEE_PCT, platformFee, sellerProceeds } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import { Confirm, PricePad } from "./Confirm";
import { DiamondRow, lowestOf, rarityText, starOf } from "./Diamonds";
import { Hero, ItemPage } from "./ItemPage";
import m from "./market.module.css";
import { GemClip, GemTile, Stage } from "./parts";
import type { MarketDesk } from "./samplesDesk";
import type { Diamond } from "./types";

const feeText = `${Math.round(PLATFORM_FEE_PCT * 100)}%`;

export type DiamondDrawer = "buy" | "sell" | "down";

export function DiamondPage({ one, forSale, desk, first = null, onOpen, onClose }: { one: Diamond; forSale: readonly Diamond[]; desk: MarketDesk; first?: DiamondDrawer | null; onOpen: (one: Diamond) => void; onClose: () => void }) {
  const [open, setOpen] = useState<DiamondDrawer | null>(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(null), []);
  const { label, short, rgb } = TIERS[one.tier];
  const kind = short.toLowerCase();
  const own = one.seller === null;
  const same = forSale.filter((other) => other.tier === one.tier && other.usd !== null).sort((a, b) => (a.usd ?? 0) - (b.usd ?? 0));
  const lowest = lowestOf(forSale, one.tier);
  const usd = one.usd ?? lowest;
  const over = one.usd !== null && lowest !== null && lowest > 0 ? (one.usd / lowest - 1) * 100 : 0;
  const name = `${label} ${serialTag(one.serial)}`;
  const run = async (what: () => Promise<boolean>) => {
    setBusy(true);
    const done = await what();
    setBusy(false);
    if (done) setOpen(null);
  };
  const more = same.filter((other) => other.id !== one.id);
  return (
    <ItemPage
      id={starOf(one)}
      path={`/diamonds/${one.id}`}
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
            @{one.seller.username}
            {one.seller.badges?.length ? <BadgeRow badges={one.seller.badges} size={13} max={2} /> : null}
          </>
        ) : (
          "Yours"
        )
      }
      under={open !== null}
      onClose={onClose}
      foot={
        own ? (
          <button type="button" className={t.sell} onClick={() => setOpen(one.usd === null ? "sell" : "down")}>
            {one.usd === null ? "Sell" : "Take down"}
          </button>
        ) : (
          <button type="button" className={s.buy} onClick={() => setOpen("buy")}>
            Buy
          </button>
        )
      }
      over={
        open === "buy" && one.usd !== null ? (
          <Confirm
            title={`Buy ${name}`}
            art={<GemTile tier={one.tier} size={72} />}
            figure={usdFull(one.usd)}
            lines={[
              [`@${one.seller?.username} gets`, usdFull(sellerProceeds(one.usd))],
              [`Sigma fee, ${feeText}`, usdFull(platformFee(one.usd))],
            ]}
            available={usdFull(desk.cashUsd)}
            slide={one.usd > desk.cashUsd ? "Not enough funds" : "Slide to buy"}
            side="buy"
            ready={one.usd <= desk.cashUsd}
            busy={busy}
            onConfirm={() => void run(() => desk.buy(one))}
            onClose={shut}
          />
        ) : open === "down" ? (
          <Confirm title={`Take down ${name}`} art={<GemTile tier={one.tier} size={72} />} figure={usdFull(one.usd ?? 0)} under="It comes back to your wallet" slide="Slide to take down" side="sell" busy={busy} onConfirm={() => void run(() => desk.takeDown(one))} onClose={shut} />
        ) : open === "sell" ? (
          <PricePad
            art={<GemTile tier={one.tier} size={48} />}
            title={`Sell ${label}`}
            sub={serialTag(one.serial)}
            figure={lowest === null ? DASH : usdFull(lowest)}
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
            slide="Slide to list for sale"
            side="sell"
            busy={busy}
            onConfirm={(asked) => void run(() => desk.sell(one, asked))}
            onClose={shut}
          />
        ) : null
      }
    >
      <Hero
        figure={usd === null ? DASH : usdFull(usd)}
        under={
          one.usd === null ? (
            <span className={s.flat}>Lowest {kind} for sale</span>
          ) : own ? (
            <span className={s.up}>For sale</span>
          ) : over < 0.05 ? (
            <span className={s.up}>Lowest {kind} for sale</span>
          ) : (
            <span className={s.flat}>{over.toFixed(over >= 10 ? 0 : 1)}% over the lowest</span>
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
            { name: `Lowest ${kind}`, value: lowest === null ? DASH : usdFull(lowest) },
            { name: `Highest ${kind}`, value: same.length > 0 ? usdFull(same[same.length - 1].usd ?? 0) : DASH },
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
