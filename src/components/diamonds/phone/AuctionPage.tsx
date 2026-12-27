"use client";

// An auction's own page: what is sold where a token's chart is, the highest bid and the
// time left, who has bid, and Bid; Claim on one the reader has won.

import { useCallback, useState } from "react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DASH, Facts } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { Avatar } from "@/components/ui/Avatar";
import { TIERS } from "@/lib/diamonds/tiers";
import { cn } from "@/lib/utils";
import { AuctionArt, BidText, count, starOfAuction, topBid } from "./Collections";
import { Confirm, PricePad } from "./Confirm";
import type { MarketDesk } from "./desk";
import { Hero, ItemPage, SHUT } from "./ItemPage";
import m from "./market.module.css";
import { Art, GemClip, LootBox, Stage, agoText, nameOf, untilText } from "./parts";
import { useBids } from "./realAuctions";
import type { Auction } from "./types";

const HOUR = 3_600_000;

export function AuctionPage({ one, now, desk, first = false, onClose }: { one: Auction; now: number; desk: MarketDesk; first?: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(false), []);
  const { bids, again } = useBids(one);
  const own = one.real?.own ?? false;
  const claim = one.real?.claim ?? null;
  const ended = now > 0 && now >= one.ends;
  const until = claim ? claim.until : one.ends;
  // There is something left for the reader to do here.
  const acts = claim !== null || (!ended && !own);
  const asking = open && (acts || busy);
  const top = topBid(one);
  const least = one.top === null ? one.opened : top + one.step;
  const amount = (n: number) => (one.inDiamonds ? `${count(Math.round(n))} Green Diamonds` : usdFull(n));
  // Diamonds come whole.
  const raised = (by: number) => Math.max(least, one.inDiamonds ? Math.ceil(top * by) : top * by);
  const money = desk.money(one);
  // A new bid hands back the one of theirs that it replaces.
  const has = !one.inDiamonds ? money.cashUsd : desk.greens === null ? null : desk.greens + (one.real && one.yours ? top : 0);
  const run = async (what: () => Promise<boolean>) => {
    setBusy(true);
    const done = await what();
    setBusy(false);
    again();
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
        one.by ? (
          <>
            {nameOf(one.by)}
            {one.by.badges?.length ? <BadgeRow badges={one.by.badges} size={13} max={2} /> : null}
          </>
        ) : (
          "Yours"
        )
      }
      under={asking}
      onClose={onClose}
      foot={
        <button type="button" className={s.buy} disabled={!acts} style={acts ? undefined : SHUT} onClick={() => setOpen(true)}>
          {claim ? "Claim" : ended ? "Ended" : own ? "Your auction" : "Bid"}
        </button>
      }
      over={
        !asking ? null : claim ? (
          <Confirm
            title={`Claim ${one.name}`}
            art={<AuctionArt one={one} size={72} />}
            figure={<BidText one={one} amount={top} />}
            under="Your winning bid"
            slide="Slide to claim"
            doing={"Claiming\u2026"}
            side="buy"
            busy={busy}
            onConfirm={() => void run(() => desk.claim(one))}
            onClose={shut}
          />
        ) : (
          <PricePad
            art={<AuctionArt one={one} size={48} />}
            title={one.name}
            sub={`${untilText(one.ends, now)} left`}
            figure={<BidText one={one} amount={top} />}
            figureSays="Highest bid"
            inDiamonds={one.inDiamonds}
            chips={[
              { label: "Next", amount: least },
              { label: "+5%", amount: raised(1.05) },
              { label: "+10%", amount: raised(1.1) },
              { label: "+25%", amount: raised(1.25) },
            ]}
            said={() => `At least ${amount(least)}`}
            available={one.inDiamonds ? `${has === null ? DASH : count(has)} Green Diamonds` : has === null ? DASH : usdFull(has)}
            money={one.inDiamonds ? undefined : money}
            slide="Slide to bid"
            doing={"Bidding\u2026"}
            side="buy"
            least={least}
            short="Bid more"
            most={has}
            busy={busy}
            onConfirm={(typed) => void run(() => desk.bid(one, typed))}
            onClose={shut}
          />
        )
      }
    >
      <Hero
        figure={<BidText one={one} amount={top} />}
        under={<span className={one.yours ? s.up : s.flat}>{claim ? "You won it" : one.yours ? "Your bid is the highest" : one.top !== null ? "Highest bid" : "First bid"}</span>}
        stat={until === null ? "Won" : untilText(until, now)}
        label={claim ? "Left to claim" : "Left"}
        statTone={now > 0 && until !== null && until - now < HOUR ? "down" : undefined}
      >
        <Stage glow={one.tier ? TIERS[one.tier].rgb : "74, 222, 128"}>
          {one.tier ? (
            <GemClip tier={one.tier} size={276} />
          ) : one.box ? (
            <LootBox size={124} />
          ) : (
            <span className={m.picture}>
              <Art face={one.face} imageUrl={one.imageUrl} />
            </span>
          )}
        </Stage>
      </Hero>
      <div className={p.poolBody} style={{ paddingTop: 6 }}>
        {claim ? null : (
          <Facts
            facts={[
              { name: "Next bid", value: <BidText one={one} amount={least} /> },
              { name: "Opened at", value: <BidText one={one} amount={one.opened} /> },
              { name: "Bids", value: one.count },
            ]}
          />
        )}
        {bids.length > 0 ? (
          <div>
            <p className={m.label}>Bids</p>
            <div className={p.rows} style={{ marginTop: 6 }}>
              {bids.map((bid, i) => (
                <div key={bid.id} className={p.row}>
                  <Avatar src={bid.by.avatarUrl} alt={bid.by.username} size={38} />
                  <span className={p.rowWords}>
                    <span className={p.rowName}>
                      {nameOf(bid.by)}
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
