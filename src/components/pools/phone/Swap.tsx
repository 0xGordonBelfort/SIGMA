"use client";

// Swap, drawn two ways (app/pools-preview). Nothing here is sent anywhere.
//
//   1  THE BUY SCREEN'S KEYPAD under the two coins side by side. Founder,
//      2026-08-17, of the pool's own form: "the two token inputs side by side
//      with a plus sign in the middle", and "get everything on one screen
//      without scrolling". Adding to a pool is the same screen (PoolPads).
//   2  TWO BUBBLES, one over the other, with the order drawers' bar for how much.
//
// Either way a side is a coin or the reader's cash, the amount is dollars, and
// the arrow between the two turns them round.

import { useState } from "react";
import { ArrowDown, ArrowRight, ChevronDown, CirclePlus, Delete } from "lucide-react";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull, usdPrice } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountLabel, amountOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { KEYS, MOST_USD, SideArt, SideCard, coinsText, sideHeld, sideTicker, type Side } from "./parts";
import p from "./pools.module.css";


const keyOf = (side: Side) => (side.kind === "cash" ? "cash" : side.coin.key);
/** What one of it costs. */
const priced = (side: Side) => (side.kind === "cash" ? "Dollars" : usdPrice(side.coin.priceUsd));
const amountIn = (side: Side, usd: number) => (side.kind === "cash" ? usdFull(usd) : `${coinsText(usd / side.coin.priceUsd)} ${side.coin.ticker}`);

const worth = (side: Side) => (side.kind === "cash" ? 1 : side.coin.priceUsd);
/** "1 CASHCAT = 0.373 PONS". */
const rateOf = (from: Side, to: Side) =>
  from.kind === "cash" ? `1 ${sideTicker(to)} = ${priced(to)}` : `1 ${sideTicker(from)} = ${to.kind === "cash" ? priced(from) : `${coinsText(worth(from) / worth(to))} ${sideTicker(to)}`}`;

export interface SwapProps {
  from: Side;
  to: Side;
  /** What a side can be. */
  sides: readonly Side[];
  onSides: (from: Side, to: Side) => void;
}

/** What a side can be, as rows: the ones held first. */
function PickSide({ title, sides, onPick, onClose }: { title: string; sides: readonly Side[]; onPick: (side: Side) => void; onClose: () => void }) {
  return (
    <ChartSheet title={title} onClose={onClose}>
      <div>
        {sides.map((side) => (
          <button
            key={keyOf(side)}
            type="button"
            className={cn(p.row, "!px-0")}
            onClick={() => {
              onPick(side);
              onClose();
            }}
          >
            <SideArt side={side} size={42} />
            <span className={p.rowWords}>
              <span className={p.rowName}>{sideTicker(side)}</span>
              <span className={p.rowUnder}>{side.kind === "cash" ? "Dollars" : side.coin.name}</span>
            </span>
            <span className={p.rowRight}>
              <span className={p.rowFigure}>{sideHeld(side) > 0 ? usdFull(sideHeld(side)) : priced(side)}</span>
            </span>
          </button>
        ))}
      </div>
    </ChartSheet>
  );
}

function usePicking({ from, to, sides, onSides }: SwapProps) {
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const held = [...sides].sort((a, b) => sideHeld(b) - sideHeld(a));
  const pick = (side: Side) => {
    const other = picking === "from" ? to : from;
    // The other side's own coin: the two change places.
    if (keyOf(side) === keyOf(other)) onSides(to, from);
    else if (picking === "from") onSides(side, to);
    else onSides(from, side);
  };
  const sheet = picking ? (
    <PickSide
      title={picking === "from" ? "You swap" : "You get"}
      sides={picking === "from" ? held.filter((x) => sideHeld(x) > 0) : sides}
      onPick={pick}
      onClose={() => setPicking(null)}
    />
  ) : null;
  return { setPicking, sheet };
}

const drawnOnly = () => toast("This is the drawing: nothing is swapped");

export function SwapKeypad(props: SwapProps) {
  const { from, to, onSides } = props;
  const { setPicking, sheet } = usePicking(props);
  const typing = useTyping("", { most: MOST_USD });
  const [share, setShare] = useState<number | null>(null);
  const usd = amountOf(typing.text);
  const held = sideHeld(from);
  const label = usd <= 0 ? "Enter an amount" : usd > held * 1.0005 ? `Not enough ${sideTicker(from)}` : "Slide to swap";
  return (
    <div className={p.padIn}>
      <div className={p.duo}>
        <SideCard says="You swap" art={<SideArt side={from} size={36} />} name={sideTicker(from)} under={priced(from)} onPick={() => setPicking("from")} />
        <SideCard says="You get" art={<SideArt side={to} size={36} />} name={sideTicker(to)} under={priced(to)} onPick={() => setPicking("to")} />
        <button type="button" className={p.join} aria-label="Turn the swap round" onClick={() => onSides(to, from)}>
          <ArrowRight size={18} strokeWidth={2.6} />
        </button>
      </div>
      <div className={t.padAmountArea}>
        <PadAmount figure={amountLabel(typing.text)} typing={typing} className={usd > 0 || typing.text !== "" ? t.padAmountOn : null} />
        <div className={cn(t.padTpsl, t.padLimit)} style={{ marginTop: 10 }} aria-live="polite">
          {usd > 0 ? amountIn(to, usd) : "\u00a0"}
        </div>
      </div>
      <div className={t.padShares}>
        {SHARES.map((pct) => (
          <button
            key={pct}
            type="button"
            className={cn(t.padShare, share === pct && t.padShareOn)}
            aria-pressed={share === pct}
            disabled={held <= 0}
            onClick={() => {
              typing.write(textOf((held * pct) / 100, MOST_USD));
              setShare(pct);
            }}
          >
            {pct}%
          </button>
        ))}
      </div>
      <div className={t.padKeys} data-keys>
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={t.padKey}
            aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
            onClick={() => {
              typing.press(key);
              setShare(null);
            }}
          >
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>
      <div className={t.padAvail}>
        <span>{usdFull(held)} available</span>
        {from.kind === "cash" ? (
          <span className={t.padAvailAdd} aria-hidden="true">
            <CirclePlus size={16} strokeWidth={2} />
          </span>
        ) : null}
      </div>
      <div data-foot>
        <SlideToConfirm label={label} side="buy" blue ready={label === "Slide to swap"} busy={false} onConfirm={drawnOnly} />
      </div>
      {sheet}
    </div>
  );
}

/** Dollars that keep to their line beside the coin's button, however many. */
function Figure({ usd }: { usd: number }) {
  const text = usdFull(usd);
  const size = Math.min(34, 280 / text.length);
  return (
    <span className={p.legFigure} style={{ fontSize: `min(${size}px, ${size / 3.95}vw)` }}>
      {text}
    </span>
  );
}

export function SwapBubbles(props: SwapProps) {
  const { from, to, onSides } = props;
  const { setPicking, sheet } = usePicking(props);
  const [pct, setPct] = useState(25);
  const held = sideHeld(from);
  const usd = (held * pct) / 100;
  const coin = (side: Side, which: "from" | "to") => (
    <button type="button" className={p.legCoin} aria-haspopup="dialog" onClick={() => setPicking(which)}>
      <SideArt side={side} size={32} />
      {sideTicker(side)}
      <ChevronDown size={16} strokeWidth={2.4} aria-hidden="true" />
    </button>
  );
  return (
    <div className={p.padIn}>
      <div className={p.leg} style={{ marginTop: 16 }}>
        <div className={p.legTop}>
          <span>You swap</span>
          <span>{usdFull(held)} available</span>
        </div>
        <div className={p.legRow}>
          <Figure usd={usd} />
          {coin(from, "from")}
        </div>
        <div className={p.legUnder}>
          <span>{from.kind === "cash" ? "\u00a0" : amountIn(from, usd)}</span>
        </div>
        <div className={cn(s.orderSlide, p.legBar)}>
          <SlideBar label="How much" count={101} index={pct} onChange={setPct} valueText={`${pct}%`} ticks={[25, 50, 75]} />
          <span className={s.orderPct}>
            <span className={s.orderPctNumber}>{pct}%</span>
          </span>
        </div>
      </div>
      <button type="button" className={cn(p.join, p.joinDown)} aria-label="Turn the swap round" onClick={() => onSides(to, from)}>
        <ArrowDown size={18} strokeWidth={2.6} />
      </button>
      <div className={p.leg}>
        <div className={p.legTop}>
          <span>You get</span>
          <span>{to.kind === "cash" ? "" : usdPrice(to.coin.priceUsd)}</span>
        </div>
        <div className={p.legRow}>
          <Figure usd={usd} />
          {coin(to, "to")}
        </div>
        <div className={p.legUnder}>
          <span>{to.kind === "cash" ? "\u00a0" : amountIn(to, usd)}</span>
        </div>
      </div>
      <p className={p.rate}>{rateOf(from, to)}</p>
      <div className={p.yours}>
        <p>Your coins</p>
        <div>
          {props.sides
            .filter((side) => sideHeld(side) > 0 && keyOf(side) !== keyOf(to))
            .map((side) => (
              <button key={keyOf(side)} type="button" className={cn(p.yourCoin, keyOf(side) === keyOf(from) && p.yourCoinOn)} aria-pressed={keyOf(side) === keyOf(from)} onClick={() => onSides(side, to)}>
                <SideArt side={side} size={34} />
                <span>{sideTicker(side)}</span>
                <small>{usdFull(sideHeld(side))}</small>
              </button>
            ))}
        </div>
      </div>
      <div data-foot>
        <SlideToConfirm label={usd > 0 ? "Slide to swap" : "Pick how much"} side="buy" blue ready={usd > 0} busy={false} onConfirm={drawnOnly} />
      </div>
      {sheet}
    </div>
  );
}
