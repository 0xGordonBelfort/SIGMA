"use client";

// An action, as it stands in the conversation: what he read back, and its time running down. There
// is no button that says yes. Founder, 2026-12-30: "No confirmation taps. Confirmation is by
// voice." A tap only calls it off.

import { useState } from "react";
import Image from "next/image";
import { Check, Loader2 } from "lucide-react";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import { APP_LOGO } from "@/lib/connected-apps/providers";
import { cn } from "@/lib/utils";
import { chartOn, collectionOf } from "./chartOn";
import { CoinArt } from "./CoinArt";
import m from "./max.module.css";
import { TimeLine } from "./RunDown";
import { BUSY, isOver, outcomeOf, type ActionLine } from "./turn";
import { cancel } from "./useMax";

/** Longer than this it is no figure but a sentence, as a post is, and stands under its name. */
const LONG = 34;

export function ActionView({ line, onChart, onCollection }: { line: ActionLine; onChart: (on: ChartOf) => void; onCollection: (slug: string) => void }) {
  const { action } = line;
  const [calling, setCalling] = useState(false);
  const on = action.coin ? chartOn({ ...action.coin, name: action.coin.symbol }) : null;
  const collection = action.coin && collectionOf(action.coin);
  const logo = APP_LOGO[action.model];
  const outcome = outcomeOf(action);
  const head = (
    <>
      {on ? (
        <CoinArt on={on} collection={collection} size={40} />
      ) : (
        <span className={cn(m.cardArt, m.cardModel)} aria-hidden="true">
          <Image src={logo.src} alt="" width={logo.w} height={logo.h} unoptimized />
        </span>
      )}
      <span className={m.cardTitle}>{action.title}</span>
    </>
  );
  const callOff = async () => {
    setCalling(true);
    await cancel(line);
    setCalling(false);
  };
  return (
    <section className={cn(m.card, action.state === "waiting" && m.cardWaits, isOver(action.state) && action.state !== "done" && m.cardPast)} aria-label={action.title}>
      {on && (collection || on.marketMint) ? (
        <button type="button" className={cn(m.cardHead, m.cardDoor)} aria-label={`${action.title}. Open ${collection ? "its page" : "the chart"}`} onClick={() => (collection ? onCollection(collection) : onChart(on))}>
          {head}
        </button>
      ) : (
        <div className={m.cardHead}>{head}</div>
      )}
      <dl className={m.facts}>
        {action.lines.map((l) => (
          <div key={l.name} className={cn(m.fact, l.value.length > LONG && m.factLong)}>
            <dt>{l.name}</dt>
            <dd>{l.value}</dd>
          </div>
        ))}
      </dl>
      {action.state === "waiting" ? (
        <TimeLine line={line} className={m.time} />
      ) : (
        <div className={cn(m.time, isOver(action.state) && m.timeOver)} aria-hidden="true">
          {action.state === "working" ? <i className={m.passing} /> : null}
        </div>
      )}
      <div className={m.cardFoot}>
        {action.state === "waiting" ? (
          <>
            <span className={m.cardAsk}>Say &ldquo;confirm&rdquo;</span>
            <button type="button" className={m.cancel} disabled={calling} onClick={() => void callOff()}>
              Cancel
            </button>
          </>
        ) : action.state === "working" ? (
          <span className={m.cardBusy}>
            <Loader2 size={16} strokeWidth={2.6} className="animate-spin" aria-hidden="true" />
            {BUSY[action.kind]}
          </span>
        ) : action.state === "done" ? (
          <span className={m.cardDone}>
            <Check size={17} strokeWidth={2.8} aria-hidden="true" />
            Done
            {outcome ? <span>{outcome}</span> : null}
          </span>
        ) : (
          <span className={m.cardOver}>{outcome}</span>
        )}
      </div>
    </section>
  );
}
