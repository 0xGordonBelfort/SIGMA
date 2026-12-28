"use client";

// Super Chat on the phone, from a listener's diamond over the chat (ChatTools): a sum
// for the host with words to go with it. The five amounts, and a diamond a dollar for
// both sides, are the desktop's (money/SuperChatModal); the drawer, its chips, its box
// to write in and the slide that sends it are the phone's.
//
// Founder, 2026-12-27: "They should be able to send as much as they want in a super chat
// and or any type of token", and Diamond Points. So a tap on the figure brings the buy
// screen's own keys and shares up in place of the words, and the row under it opens on
// the reader's wallet (wallet/phone).

import { useState } from "react";
import { ChevronDown, Delete, Pencil } from "lucide-react";
import { KEYS, MOST_USD } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountOf, shareOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { CHIP } from "@/components/token/phone/SeedMarket";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { PANE } from "@/components/token/phone/TargetField";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { WordsField } from "@/components/token/phone/WordsField";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { coinsOf, figureOf, hasText, isCounted, payName, refusal, type Counted } from "@/components/wallet/phone/purse";
import ps from "@/components/wallet/phone/purse.module.css";
import { PayArt, PurseRows } from "@/components/wallet/phone/PurseRows";
import { useSamplePurse } from "@/components/wallet/phone/purseSamples";
import { cn } from "@/lib/utils";
import s from "./phoneRoom.module.css";

const USD = { first: "20", chips: [5, 10, 20, 50, 100] } as const;
const POINTS = { first: "100", chips: [50, 100, 250, 500, 1_000] } as const;
const WORDS_MAX = 200;

/** One that was sent, as the chat has it. */
export interface Paid {
  /** "$20", or how many Diamond Points. */
  figure: string;
  points: boolean;
  /** What it was sent in, where that was not cash. */
  under?: string;
}

export function SuperChatSheet({ host, reader, onSend, onClose }: { host: string; /** Null until it is known who reads. */ reader: string | null; onSend: (paid: Paid, words: string) => void; onClose: () => void }) {
  const purse = useSamplePurse(reader).filter(isCounted);
  const [payKey, setPayKey] = useState("cash");
  const pay: Counted = purse.find((one) => one.key === payKey) ?? purse[0];
  const points = pay.kind === "points";
  const typing = useTyping(USD.first, { given: true, most: MOST_USD });
  const [share, setShare] = useState<number | null>(null);
  const [words, setWords] = useState("");
  // The keys are up, and what to pay with is being picked.
  const [keys, setKeys] = useState(false);
  const [picking, setPicking] = useState(false);
  const keyboard = useKeyboardRoom();
  const write = (text: string, pct: number | null) => {
    typing.write(text);
    setShare(pct);
  };

  if (picking) {
    return (
      <ChartSheet title="Pay with" onBack={() => setPicking(false)} onClose={onClose}>
        <PurseRows
          purse={purse}
          onPick={(one) => {
            // Dollars are not points: another count starts at its own first amount.
            if ((one.kind === "points") !== points) write((one.kind === "points" ? POINTS : USD).first, null);
            setPayKey(one.key);
            setShare(null);
            setPicking(false);
          }}
        />
      </ChartSheet>
    );
  }

  const amount = amountOf(typing.text);
  const figure = figureOf(pay, typing.text);
  const has = pay.has ?? 0;
  const no = refusal(pay, amount);
  const coins = pay.kind === "token" ? coinsOf(amount, pay) : undefined;
  return (
    <ChartSheet title="Super Chat" under={`To @${host}`} onBack={keys ? () => setKeys(false) : undefined} onClose={onClose} wide>
      <div className={cn(ps.figure, s.figure)}>
        {points ? <DiamondGlyph size={30} className={ps.gem} /> : null}
        {keys ? (
          <PadAmount figure={figure} typing={typing} className={typing.text !== "" && t.padAmountOn} />
        ) : (
          <button
            type="button"
            className={cn(t.padAmount, t.padAmountOn, figure.length > 9 && t.padAmountLong, s.figureShut)}
            aria-label={`${figure}, change the amount`}
            onClick={() => {
              // What stands there is picked out: the next key takes its place.
              if (typing.text !== "" && !typing.picked) typing.tap();
              setKeys(true);
            }}
          >
            {figure}
          </button>
        )}
        {keys ? null : <Pencil size={17} strokeWidth={2.2} className={s.pencil} aria-hidden="true" />}
      </div>
      <div className={cn(s.sums, keys && s.shares)} role="group" aria-label={keys ? "Share of what you have" : "Amount"}>
        {keys
          ? SHARES.map((pct) => (
              <button
                key={pct}
                type="button"
                aria-pressed={share === pct}
                className={cn(CHIP, "px-0 text-[15px] tracking-normal text-white", PANE, share === pct && "!bg-white/[0.16]")}
                onClick={() => {
                  const part = shareOf(has, pct) ?? 0;
                  write(points ? String(Math.floor(part)) : textOf(part, MOST_USD), pct);
                }}
              >
                {pct}%
              </button>
            ))
          : (points ? POINTS : USD).chips.map((v) => (
              <button key={v} type="button" aria-pressed={amount === v} className={cn(CHIP, "px-0 text-[15px] tracking-normal", amount === v ? "bg-[#4ade80] text-[#052e16]" : cn(PANE, "text-white"))} onClick={() => write(String(v), null)}>
                {figureOf(pay, String(v))}
              </button>
            ))}
      </div>
      <button type="button" className={cn(s.payWith, PANE)} aria-haspopup="dialog" aria-label={`Pay with ${payName(pay)}, change it`} onClick={() => setPicking(true)}>
        <PayArt of={pay} size={36} />
        <span className={p.rowWords}>
          <span className={p.rowName}>{coins ?? payName(pay)}</span>
          <span className={p.rowUnder}>{hasText(pay)} available</span>
        </span>
        <ChevronDown size={18} strokeWidth={2.4} className={s.payMore} aria-hidden="true" />
      </button>
      {keys ? (
        <div className={cn(t.padKeys, s.keys)}>
          {KEYS.map((key) => (
            <button
              key={key}
              type="button"
              className={cn(t.padKey, s.key)}
              aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
              // There is no half a Diamond Point.
              disabled={points && key === "."}
              onClick={() => {
                typing.press(key);
                setShare(null);
              }}
            >
              {key === "back" ? <Delete size={28} strokeWidth={2} /> : key}
            </button>
          ))}
        </div>
      ) : (
        <>
          <WordsField label="Your message" suggestion="Add a message" value={words} maxLength={WORDS_MAX} rows={2} onChange={setWords} />
          {points ? null : (
            <p className={s.gems}>
              <DiamondGlyph size={15} glow={false} />
              <b>+{Math.floor(amount).toLocaleString("en-US")}</b> for you and @{host}
            </p>
          )}
        </>
      )}
      <SlideToConfirm label={no ?? "Slide to send"} side="buy" ready={!no} busy={false} onConfirm={() => onSend({ figure, points, under: points ? "diamond pts" : coins }, words.trim())} />
      {keyboard > 0 ? <div style={{ height: keyboard }} aria-hidden="true" /> : null}
    </ChartSheet>
  );
}
