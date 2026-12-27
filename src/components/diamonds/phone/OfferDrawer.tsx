"use client";

// An offer: what the reader would pay for one NFT, or for any of a collection's, how many
// times, and for how long it stands.
//
// The founder, 2026-10-08, of the desktop's: "a collection offer is one offer that applies
// to all NFTs in the collection, not a specific item"; a quantity, and "a duration, default
// thirty days, max six months"; "The drawer should default to a suggested price below the
// floor, let the user adjust it, show the floor price as a reference point". And, of its
// money: "Everything on Sigma is denominated in USD".
//
// On the phone it is the limit order's own drawer, part for part (OrderDrawers): a level
// set by a bar and never typed, so nobody offers ten times what they meant to; and, once it
// stands, what it says with its pencil and its X.

import { useState } from "react";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { CancelSlide, LimitLevel, OrderTools } from "@/components/token/phone/OrderDrawers";
import { LEVEL_START, LEVEL_STEPS, levelAt, nearestPlace } from "@/components/token/phone/orderMath";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { SWEEP_MOST, marksFor } from "./buyMath";
import { Slide } from "./Confirm";
import type { Money } from "./desk";

export interface Offer {
  /** The one it is for; null for any of them. */
  n: number | null;
  usd: number;
  count: number;
  days: number;
}

/** How long one can stand, and what it opens on: the founder's thirty, and six months at
 *  the most. */
const DAYS = [1, 3, 7, 14, 30, 60, 90, 180] as const;
const START_DAYS = 30;
const STEPS = LEVEL_STEPS["limit-buy"];

const nothing = () => {};
const nfts = (n: number) => (n === 1 ? "NFT" : "NFTs");
const cents = (usd: number) => Math.round(usd * 100) / 100;

/** A bar with its name over it and its value in the box beside it, as the drawer's others. */
function Bar({ name, count, index, onChange, ticks, figure, word }: { name: string; count: number; index: number; onChange: (index: number) => void; ticks: readonly number[]; figure: string; word: string }) {
  return (
    <div className={s.orderSet}>
      <div className={s.orderHead}>
        <span className={s.orderFieldName}>{name}</span>
      </div>
      <div className={s.orderSlide}>
        <SlideBar label={name} count={count} index={index} onChange={onChange} valueText={`${figure} ${word}`} ticks={ticks} />
        <div className={s.orderPct} aria-hidden="true">
          <span className={s.orderPctNumber}>{figure}</span>
          <span className={s.orderPctWord}>{word}</span>
        </div>
      </div>
    </div>
  );
}

export function OfferDrawer({
  name,
  n,
  baseUsd,
  floorUsd,
  topUsd,
  money,
  standing,
  onSet,
  onCancel,
  onClose,
}: {
  /** What it is on: "Trenchers", "#0522". */
  name: string;
  n: number | null;
  /** What it is counted down from: the floor, or what that one is for sale at. */
  baseUsd: number;
  floorUsd: number;
  topUsd: number;
  money: Money;
  /** The offer the reader has here already. */
  standing: Offer | null;
  onSet: (offer: Offer) => Promise<void>;
  onCancel: () => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [ending, setEnding] = useState(false);
  const form = editing || standing === null;
  return (
    <ChartSheet title={standing === null ? `Offer on ${name}` : editing ? "Edit your offer" : "Your offer"} onClose={onClose} wide>
      <div className={s.orderNow}>
        <div>
          <span>
            <em>Floor</em>
            {usdFull(floorUsd)}
          </span>
          <span>
            <em>Top offer</em>
            {usdFull(topUsd)}
          </span>
        </div>
        <div>
          <span>
            <em>Available</em>
            {money.cashUsd === null ? "\u2014" : usdFull(money.cashUsd)}
          </span>
        </div>
      </div>
      {form ? (
        <OfferForm n={n} baseUsd={baseUsd} floorUsd={floorUsd} money={money} from={standing} onSet={onSet} />
      ) : (
        <div className={s.limitTrade}>
          <div className={s.limitTradeRow}>
            <span className={s.limitTradeWords}>
              {standing.n === null ? `${standing.count} ${nfts(standing.count)} at ${usdFull(standing.usd)}${standing.count > 1 ? " each" : ""}` : `This one at ${usdFull(standing.usd)}`}
            </span>
            <OrderTools words="Your offer" ending={ending} onEnding={setEnding} onEdit={() => setEditing(true)} />
          </div>
          <div className={s.limitTradeExits}>
            <span>
              Stands for {standing.days} {standing.days === 1 ? "day" : "days"}
            </span>
          </div>
          {ending ? <CancelSlide onCancel={onCancel} /> : null}
        </div>
      )}
    </ChartSheet>
  );
}

function OfferForm({ n, baseUsd, floorUsd, money, from, onSet }: { n: number | null; baseUsd: number; floorUsd: number; money: Money; from: Offer | null; onSet: (offer: Offer) => Promise<void> }) {
  // The bar is laid out once: a floor that moves while the drawer is open does not move the
  // figure under the thumb. It opens under the floor, whatever that one is for sale at.
  const [open] = useState(() => {
    const under = Math.max(LEVEL_START["limit-buy"], (1 - floorUsd / baseUsd) * 100);
    const place = from ? nearestPlace(STEPS, (1 - from.usd / baseUsd) * 100) : STEPS.findIndex((pct) => pct >= under);
    return { base: baseUsd, place: place === null || place < 0 ? STEPS.length - 1 : place };
  });
  const [place, setPlace] = useState(open.place);
  const [count, setCount] = useState(from?.count ?? 1);
  const [days, setDays] = useState(() => DAYS.findIndex((d) => d === (from?.days ?? START_DAYS)));
  const [busy, setBusy] = useState(false);
  const kept = from && place === open.place ? from.usd : null;
  const usd = kept ?? cents(levelAt("limit-buy", open.base, STEPS[place]));
  const total = cents(usd * count);
  const cash = money.cashUsd;
  // What stands already is held back for it, and comes free when this takes its place.
  const enough = cash !== null && total <= cash + (from ? from.usd * from.count : 0);
  const label = cash === null ? "Loading\u2026" : enough ? (from ? "Slide to update offer" : "Slide to make offer") : "Not enough funds";
  return (
    <>
      <LimitLevel kind="limit-buy" name={n === null ? "Offer for each" : "Offer"} place={place} onPlace={setPlace} kept={kept} priceNow={open.base} capNow={null} unit="usd" onUnit={nothing} say={usdFull} />
      {n === null ? (
        <Bar name="How many" count={SWEEP_MOST} index={count - 1} onChange={(at) => setCount(at + 1)} ticks={marksFor(SWEEP_MOST).map((at) => at - 1)} figure={`${count}`} word={nfts(count)} />
      ) : null}
      <Bar name="Stands for" count={DAYS.length} index={days} onChange={setDays} ticks={[2, 4, 6]} figure={`${DAYS[days]}`} word={DAYS[days] === 1 ? "day" : "days"} />
      {n === null ? (
        <div className={s.orderHead}>
          <span className={s.orderFieldName}>Total</span>
          <span className={s.orderPctNumber}>{usdFull(total)}</span>
        </div>
      ) : null}
      <div className={s.orderFoot}>
        <div className={s.orderSlideTo}>
          <Slide
            gate={money.gate}
            label={label}
            doing={"Making your offer\u2026"}
            side="buy"
            ready={busy || enough}
            busy={busy}
            onConfirm={() => {
              setBusy(true);
              void onSet({ n, usd, count, days: DAYS[days] }).finally(() => setBusy(false));
            }}
          />
        </div>
      </div>
    </>
  );
}
