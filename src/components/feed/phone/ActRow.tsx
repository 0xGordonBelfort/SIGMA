"use client";

// What somebody did with their money, as a row of the phone's home page: a trade, or a round
// sum they are up by. The founder's pictures of 2026-12-28:
//
//   [picture]  Name ✓ [Increased] [x10 LONG] 10m
//      (1)     [token] ANT  $5.9K at $154.51
//
// A perp and a stock have the price they were traded at, and any other token its market cap,
// as everywhere on a phone. One that ended has what it made at the end of the line.
//
// The picture and the name go to whose they are. A tap anywhere else opens the chart.

import Link from "next/link";
import type { ReactNode } from "react";
import { TrendingUp } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { onThePost } from "@/components/post/phone/PhonePost";
import type { Held } from "@/components/profile/phone/book";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import x from "@/components/token/phone/tokenTabs.module.css";
import { Avatar } from "@/components/ui/Avatar";
import { LaurelStar } from "@/components/ui/LaurelStar";
import { LiveFace } from "@/components/ui/LiveFace";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { SideChip } from "@/features/perps/phone/PerpParts";
import { useLiveAt } from "@/lib/streams/useLiveAt";
import { cn } from "@/lib/utils";
import type { FeedMilestone, FeedTrade, Trader } from "./feedRows";
import { priced } from "./recapWords";
import s from "./homeFeed.module.css";

/** Whoever leads the board has a 1 in the laurel, in gold. The rest of the first hundred have
 *  the star the bottom bar has. */
function Place({ place }: { place: number | null }) {
  if (place === null || place > 100) return null;
  return (
    <span className={cn(s.place, place === 1 && s.first)} role="img" aria-label={place === 1 ? "First on the leaderboard" : "In the top 100"}>
      <LaurelStar first={place === 1} />
    </span>
  );
}

function By({ who, at, chips, children, onOpen }: { who: Trader; at: number; chips: ReactNode; children: ReactNode; onOpen?: () => void }) {
  const live = useLiveAt(who.id);
  return (
    <article className={cn(x.post, s.act)} onClick={onOpen ? (e) => onThePost(e) && onOpen() : undefined}>
      <span className={cn(x.postPic, s.pic)}>
        <LiveFace at={live}>
          <Avatar src={who.avatarUrl} alt={who.displayName ?? who.username} size={28} profileHandle={who.username} />
        </LiveFace>
        {/* Whoever hosts a room has LIVE in that corner. */}
        {live?.host ? null : <Place place={who.place} />}
      </span>
      <div className={x.postBody}>
        <div className={s.top}>
          <Link href={`/profile/${who.username}`} className={s.name}>
            {who.displayName || `@${who.username}`}
          </Link>
          {who.badges.length > 0 ? (
            <span className={s.marks}>
              <BadgeRow badges={[...who.badges]} size={14} />
            </span>
          ) : null}
          {chips}
          <RelativeTime date={new Date(at).toISOString()} className={cn(x.tickWhen, s.when, "tabular-nums")} />
        </div>
        {children}
      </div>
    </article>
  );
}

const DID = { opened: "Opened", increased: "Increased", closed: "Closed", bought: "Buy", sold: "Sell" } as const;
const TONE = { bought: x.tickBuy, sold: x.tickSell, opened: s.deed, increased: s.deed, closed: s.deed } as const;

export function TradeRow({ trade, onChart }: { trade: FeedTrade; onChart: (on: Held) => void }) {
  const { who, did, on, perp, usd, priceUsd, capUsd, gainUsd, at } = trade;
  const byPrice = on.assetClass === "PERP" || on.assetClass === "STOCK";
  const level = byPrice ? priceUsd : capUsd;
  const open = () => onChart(on);
  return (
    <By
      who={who}
      at={at}
      onOpen={open}
      chips={
        <>
          <span className={cn(x.tickSide, TONE[did])}>{DID[did]}</span>
          {perp ? <SideChip side={perp.side} leverage={perp.leverage} /> : null}
        </>
      }
    >
      <button type="button" className={s.line} aria-label={`Open the chart of ${on.ticker}`} onClick={open}>
        <ThesisAssetArt name={on.name} ticker={on.ticker} imageUrl={on.imageUrl} chain={on.chain} assetClass={on.assetClass} size={32} plate={15} radius={7} />
        <span className={s.ticker}>{on.ticker}</span>
        <span className={s.figures}>
          <b>{usd !== null ? usdCompact(usd) : "—"}</b>
          {level !== null ? (
            <>
              {" at "}
              <b>{byPrice ? priced(level) : usdCompact(level)}</b>
              {byPrice ? null : " MC"}
            </>
          ) : null}
        </span>
        {gainUsd !== null ? <span className={cn(s.gain, gainUsd < 0 && s.loss)}>{`${gainUsd < 0 ? "\u2212" : "+"}${usdCompact(Math.abs(gainUsd))}`}</span> : null}
      </button>
    </By>
  );
}

export function MilestoneRow({ milestone: { who, usd, over, at } }: { milestone: FeedMilestone }) {
  return (
    <By who={who} at={at} chips={<span className={cn(x.tickSide, x.tickBuy)}>Milestone</span>}>
      <Link href={`/profile/${who.username}`} className={s.line}>
        <span className={s.rise}>
          <TrendingUp size={18} strokeWidth={2.2} aria-hidden="true" />
        </span>
        <span className={cn(s.figures, s.sum)}>
          Up <b>{usdCompact(usd)}</b> {over}
        </span>
      </Link>
    </By>
  );
}
