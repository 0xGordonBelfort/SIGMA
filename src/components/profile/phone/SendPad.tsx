"use client";

// How much leaves, and the slide that sends it: the buy screen's own look
// (token/phone/BuyKeypad, the founder's reference of 2026-12-23), with where it
// goes in the token's place. Founder, 2026-12-25: a slide for whatever moves
// money, "that way no one accidentally" does.

import { useState, type ReactNode } from "react";
import { ChevronLeft, Delete } from "lucide-react";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import { SHARES, amountLabel, amountOf, shareOf, textOf, type Key } from "@/components/token/phone/phoneTradeMath";
import s from "@/components/token/phone/phoneTrade.module.css";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { cn } from "@/lib/utils";
import { outLabel, type Verb } from "./cashOut";
import f from "./funds.module.css";

const KEYS: readonly Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
/** The keypad's own ceiling is a trade's; a balance may be more. */
const MOST = 9_999_999;

export function SendPad({
  verb,
  picture,
  name,
  under,
  money,
  availableUsd,
  there,
  onBack,
  onSend,
}: {
  verb: Verb;
  picture: ReactNode;
  name: string;
  under: string;
  /** The line under the figure. */
  money: string;
  availableUsd: number | null;
  /** The network that much is on, when the balance is more than that. */
  there?: string;
  onBack: () => void;
  /** The words for one that did not go; null for one that did. */
  onSend: (usd: number) => Promise<string | null>;
}) {
  const typing = useTyping("", { most: MOST });
  const { text } = typing;
  const [share, setShare] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const usd = amountOf(text);
  const { label, ready } = outLabel(verb, usd, availableUsd, busy);
  const figure = amountLabel(text);
  const press = (key: Key) => {
    if (busy) return;
    typing.press(key);
    setShare(null);
    setSaid(null);
  };
  const go = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setSaid(null);
    const words = await onSend(usd);
    // Sent: the caller has put another screen in this one's place.
    if (words === null) return;
    setBusy(false);
    setSaid(words);
  };
  return (
    <div className={s.pad} role="dialog" aria-modal="true" aria-label={verb === "send" ? `Send to ${name}` : `Withdraw to ${name}`}>
      <div className={f.padTop} />
      <div className={s.padHead}>
        <button type="button" className={f.padBack} aria-label="Back" disabled={busy} onClick={onBack}>
          <ChevronLeft size={22} strokeWidth={2.3} />
        </button>
        <div className={s.padLogo}>{picture}</div>
        <div className={s.padNames}>
          <div className={s.padTitleRow}>
            <span className={s.padTitle}>{name}</span>
          </div>
          <div className={s.padSub}>{under}</div>
        </div>
      </div>
      <div className={s.padAmountArea}>
        <PadAmount figure={figure} typing={typing} disabled={busy} className={text !== "" && s.padAmountOn} />
        <div role="status" className={cn(s.padTpsl, s.padLimit, said && f.padSaid)}>
          {said ?? money}
        </div>
      </div>
      <div className={s.padShares}>
        {SHARES.map((pct) => (
          <button
            key={pct}
            type="button"
            className={cn(s.padShare, share === pct && s.padShareOn)}
            aria-pressed={share === pct}
            disabled={busy || !availableUsd}
            onClick={() => {
              const of = shareOf(availableUsd, pct);
              if (of === null) return;
              typing.write(textOf(of, MOST));
              setShare(pct);
              setSaid(null);
            }}
          >
            {pct}%
          </button>
        ))}
      </div>
      <div className={s.padKeys}>
        {KEYS.map((key) => (
          <button key={key} type="button" className={s.padKey} aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key} onClick={() => press(key)}>
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>
      <div className={s.padAvail}>
        <span>
          {availableUsd === null ? "—" : usdFull(availableUsd)} available{there ? ` on ${there}` : ""}
        </span>
      </div>
      <div className={s.padFoot}>
        <SlideToConfirm label={label} side="buy" ready={ready && !busy} busy={busy} onConfirm={() => void go()} />
      </div>
    </div>
  );
}
