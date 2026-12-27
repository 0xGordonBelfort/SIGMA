"use client";

// The two drawers the marketplace asks for a yes in.
//
// CONFIRM is for a price that is already set: buying a diamond, minting a piece, taking
// a listing down. PRICE PAD is the buy screen's keypad, for a price of the reader's own:
// what a diamond is listed at, or a bid.

import { useState, type ReactNode } from "react";
import { CirclePlus, Delete } from "lucide-react";
import { DASH, Foot, KEYS, MOST_USD } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { amountLabel, amountOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import type { Money } from "./desk";
import m from "./market.module.css";

/** The slide, or what has to be done before there is anything to slide. */
function Slide({ gate, label, doing, side, ready, busy, onConfirm }: { gate: TradeGate | null; label: string; doing: string; side: "buy" | "sell"; ready: boolean; busy: boolean; onConfirm: () => void }) {
  const notice = gate?.notice;
  return (
    <Foot gate={busy ? null : gate}>
      <SlideToConfirm label={busy ? doing : (gate?.label ?? label)} side={side} ready={ready && gate === null} busy={busy} onConfirm={onConfirm} onBlockedTap={notice ? () => toast(notice) : undefined} />
    </Foot>
  );
}

function AddFunds({ deposit }: { deposit: Money["deposit"] }) {
  if (!deposit) return null;
  return (
    <button type="button" className={t.padAvailAdd} aria-label="Add funds" onClick={deposit}>
      <CirclePlus size={16} strokeWidth={2} />
    </button>
  );
}

export function Confirm({
  title,
  art,
  figure,
  under,
  lines = [],
  money,
  needs,
  slide,
  doing,
  side,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  art: ReactNode;
  figure: ReactNode;
  under?: ReactNode;
  lines?: readonly (readonly [name: string, value: string])[];
  money?: Money;
  /** What it takes, in dollars: null until it is known, and left out where nothing is
   *  paid. */
  needs?: number | null;
  slide: string;
  /** What the slide says while it is at it. */
  doing: string;
  side: "buy" | "sell";
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const cash = money?.cashUsd ?? null;
  const pays = needs !== undefined;
  const label = !pays ? slide : needs === null || cash === null ? "Loading\u2026" : needs > cash ? "Not enough funds" : slide;
  return (
    <ChartSheet title={title} onClose={onClose} wide>
      <div className={m.pays}>
        <div className={m.lineup}>{art}</div>
        <div className={p.outFigure} style={{ marginTop: 14 }}>
          {figure}
        </div>
        {under ? <div className={m.payUnder}>{under}</div> : null}
      </div>
      {lines.length > 0 ? (
        <dl className={p.lines}>
          {lines.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {pays ? (
        <div className={t.padAvail} style={{ margin: "0 2px" }}>
          <span>{cash === null ? DASH : usdFull(cash)} available</span>
          <AddFunds deposit={money?.deposit ?? null} />
        </div>
      ) : null}
      <div className={s.orderFoot}>
        <div className={s.orderSlideTo}>
          <Slide gate={money?.gate ?? null} label={label} doing={doing} side={side} ready={busy || label === slide} busy={busy} onConfirm={onConfirm} />
        </div>
      </div>
    </ChartSheet>
  );
}

export interface PadChip {
  label: string;
  amount: number;
}

export function PricePad({
  art,
  title,
  sub,
  figure,
  figureSays,
  chips,
  said,
  available,
  money,
  slide,
  doing,
  side,
  least = 0,
  short,
  most = MOST_USD,
  inDiamonds = false,
  busy,
  onConfirm,
  onClose,
}: {
  art: ReactNode;
  title: string;
  sub: string;
  /** What it is measured against, at the right of the name. */
  figure: ReactNode;
  figureSays: string;
  chips: readonly PadChip[];
  /** The line under what is typed. */
  said: (usd: number) => ReactNode;
  available?: string;
  /** Left out where no money is needed. */
  money?: Money;
  slide: string;
  /** What the slide says while it is at it. */
  doing: string;
  side: "buy" | "sell";
  least?: number;
  /** What the slide says of an amount under `least`. */
  short?: string;
  /** What there is to pay it with; null until it is known. */
  most?: number | null;
  /** Typed in Green Diamonds, not dollars. */
  inDiamonds?: boolean;
  busy: boolean;
  onConfirm: (usd: number) => void;
  onClose: () => void;
}) {
  const typing = useTyping("", { most: MOST_USD });
  const [chip, setChip] = useState<string | null>(null);
  const usd = amountOf(typing.text);
  // A typed price is to the cent: one a hair under the least one is that one.
  const enough = usd + 0.005 >= least;
  const ready = usd > 0 && enough && most !== null && usd <= most;
  const label = usd <= 0 ? "Enter a price" : !enough ? (short ?? slide) : most === null ? "Loading\u2026" : usd > most ? (inDiamonds ? "Not enough diamonds" : "Not enough funds") : slide;
  return (
    <div className={t.pad} role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className={t.padGrab} aria-label="Close" onClick={onClose} />
      <div className={t.padHead}>
        {art}
        <div className={t.padNames}>
          <div className={t.padTitleRow}>
            <span className={t.padTitle}>{title}</span>
          </div>
          <div className={t.padSub}>{sub}</div>
        </div>
        <div className={t.padRight}>
          <div className={t.padPrice}>{figure}</div>
          <div className={cn(t.padMove, t.flat)}>{figureSays}</div>
        </div>
      </div>
      <div className={t.padAmountArea}>
        <PadAmount figure={inDiamonds ? amountLabel(typing.text).slice(1) : amountLabel(typing.text)} typing={typing} className={usd > 0 || typing.text !== "" ? t.padAmountOn : null} disabled={busy} />
        <div className={cn(t.padTpsl, t.padLimit)} style={{ marginTop: 12 }} aria-live="polite">
          {said(usd)}
        </div>
      </div>
      <div className={t.padShares} style={{ gap: 10, padding: "0 16px" }}>
        {chips.map((one) => (
          <button
            key={one.label}
            type="button"
            className={cn(t.padShare, chip === one.label && t.padShareOn)}
            aria-pressed={chip === one.label}
            disabled={busy}
            onClick={() => {
              typing.write(textOf(one.amount, MOST_USD));
              setChip(one.label);
            }}
          >
            {one.label}
          </button>
        ))}
      </div>
      <div className={t.padKeys}>
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={t.padKey}
            aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
            disabled={busy}
            onClick={() => {
              if (inDiamonds && key === ".") return; // They come whole.
              typing.press(key);
              setChip(null);
            }}
          >
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>
      <div className={t.padAvail}>
        {available ? (
          <>
            <span>{available} available</span>
            <AddFunds deposit={money?.deposit ?? null} />
          </>
        ) : null}
      </div>
      <div className={t.padFoot}>
        <Slide gate={money?.gate ?? null} label={label} doing={doing} side={side} ready={busy || ready} busy={busy} onConfirm={() => onConfirm(usd)} />
      </div>
    </div>
  );
}
