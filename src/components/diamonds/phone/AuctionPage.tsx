"use client";

// An auction's own page: what is sold where a token's chart is, the highest bid and the
// time left, who has bid, and Bid.

import { useCallback, useState } from "react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { Facts } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { Avatar } from "@/components/ui/Avatar";
import { TIERS } from "@/lib/diamonds/tiers";
import { cn } from "@/lib/utils";
import { AuctionArt, BidText, starOfAuction, topBid } from "./Collectibles";
import { PricePad } from "./Confirm";
import { Hero, ItemPage } from "./ItemPage";
import m from "./market.module.css";
import { Art, GemClip, LootBox, Stage, agoText, untilText } from "./parts";
import type { MarketDesk } from "./samplesDesk";
import type { Auction } from "./types";

const HOUR = 3_600_000;

export function AuctionPage({ one, now, desk, first = false, onClose }: { one: Auction; now: number; desk: MarketDesk; first?: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(false), []);
  const top = topBid(one);
  const least = one.bids.length > 0 ? top + one.step : one.opened;
  const over = now > 0 && now >= one.ends;
  const yours = one.bids[0]?.id === "you";
  const amount = (n: number) => (one.inDiamonds ? `${Math.round(n).toLocaleString("en-US")} Green Diamonds` : usdFull(n));
  const bid = async (typed: number) => {
    setBusy(true);
    const done = await desk.bid(one, typed);
    setBusy(false);
    if (done) setOpen(false);
  };
  return (
    <ItemPage
      id={starOfAuction(one)}
      path={`/diamonds/auctions/${one.id}`}
      name={one.name}
      art={<AuctionArt one={one} size={48} />}
      title={one.name}
      sub={
        <>
          @{one.by.username}
          {one.by.badges?.length ? <BadgeRow badges={one.by.badges} size={13} max={2} /> : null}
        </>
      }
      under={open}
      onClose={onClose}
      foot={
        <button type="button" className={s.buy} disabled={over} style={over ? { background: "#151815", color: "#6b6c76" } : undefined} onClick={() => setOpen(true)}>
          {over ? "Ended" : "Bid"}
        </button>
      }
      over={
        open ? (
          <PricePad
            art={<AuctionArt one={one} size={48} />}
            title={one.name}
            sub={`${untilText(one.ends, now)} left`}
            figure={<BidText one={one} amount={top} />}
            figureSays="Highest bid"
            inDiamonds={one.inDiamonds}
            chips={[
              { label: "Next", amount: least },
              { label: "+5%", amount: Math.max(least, top * 1.05) },
              { label: "+10%", amount: Math.max(least, top * 1.1) },
              { label: "+25%", amount: Math.max(least, top * 1.25) },
            ]}
            said={() => `At least ${amount(least)}`}
            available={one.inDiamonds ? `${desk.greens.toLocaleString("en-US")} Green Diamonds` : usdFull(desk.cashUsd)}
            slide="Slide to bid"
            side="buy"
            least={least}
            short="Bid more"
            most={one.inDiamonds ? desk.greens : desk.cashUsd}
            busy={busy}
            onConfirm={(typed) => void bid(typed)}
            onClose={shut}
          />
        ) : null
      }
    >
      <Hero
        figure={<BidText one={one} amount={top} />}
        under={<span className={yours ? s.up : s.flat}>{yours ? "Your bid is the highest" : one.bids.length > 0 ? "Highest bid" : "First bid"}</span>}
        stat={untilText(one.ends, now)}
        label="Left"
        statTone={now > 0 && one.ends - now < HOUR ? "down" : undefined}
      >
        <Stage glow={one.tier ? TIERS[one.tier].rgb : "74, 222, 128"}>
          {one.tier ? (
            <GemClip tier={one.tier} size={276} />
          ) : one.box ? (
            <LootBox size={124} />
          ) : (
            <span className={m.picture}>
              <Art face={one.face} />
            </span>
          )}
        </Stage>
      </Hero>
      <div className={p.poolBody} style={{ paddingTop: 6 }}>
        <Facts
          facts={[
            { name: "Next bid", value: <BidText one={one} amount={least} /> },
            { name: "Opened at", value: <BidText one={one} amount={one.opened} /> },
            { name: "Bids", value: one.count },
          ]}
        />
        {one.bids.length > 0 ? (
          <div>
            <p className={m.label}>Bids</p>
            <div className={p.rows} style={{ marginTop: 6 }}>
              {one.bids.map((bid, i) => (
                <div key={bid.id} className={p.row}>
                  <Avatar src={bid.by.avatarUrl} alt={bid.by.username} size={38} />
                  <span className={p.rowWords}>
                    <span className={p.rowName}>
                      @{bid.by.username}
                      {bid.by.badges?.length ? <BadgeRow badges={bid.by.badges} size={13} max={2} /> : null}
                    </span>
                    <span className={p.rowUnder}>{agoText(bid.at, now)}</span>
                  </span>
                  <span className={p.rowRight}>
                    <span className={cn(p.rowFigure, i === 0 && p.up)}>
                      <BidText one={one} amount={bid.amount} />
                    </span>
                    <span className={p.rowUnder}>{i === 0 ? "Highest" : "\u00a0"}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </ItemPage>
  );
}
