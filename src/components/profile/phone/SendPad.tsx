"use client";

// How much leaves: the buy screen's own look (token/phone/BuyKeypad, the
// founder's reference of 2026-12-23), with where it goes in the token's place.
// To somebody, the slide at its foot sends it (founder, 2026-12-25: a slide for
// whatever moves money, "that way no one accidentally" does). Cash out asks for
// the address after the amount, so there the foot goes on to that.

import { useState, type ReactNode } from "react";
import { ChevronLeft, Delete } from "lucide-react";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import { SHARES, amountLabel, amountOf, shareOf, textOf, type Key } from "@/components/token/phone/phoneTradeMath";
import s from "@/components/token/phone/phoneTrade.module.css";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { cn } from "@/lib/utils";
import { amountProblem } from "./cashOut";
import f from "./funds.module.css";

const KEYS: readonly Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
/** The keypad's own ceiling is a trade's; a balance may be more. */
export const MOST = 9_999_999;

/** Who or where it goes to, where the token stands on the buy screen. */
export function PadHead({ picture, name, under, busy, onBack }: { picture: ReactNode; name: string; under: string; busy: boolean; onBack: () => void }) {
  return (
    <>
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
    </>
  );
}

export function PadShares({ on, off, onShare }: { on: number | null; off: boolean; onShare: (pct: number) => void }) {
  return (
    <div className={s.padShares}>
      {SHARES.map((pct) => (
        <button key={pct} type="button" className={cn(s.padShare, on === pct && s.padShareOn)} aria-pressed={on === pct} disabled={off} onClick={() => onShare(pct)}>
          {pct}%
        </button>
      ))}
    </div>
  );
}

export function PadKeys({ whole = false, onPress }: { /** What is counted has no half. */ whole?: boolean; onPress: (key: Key) => void }) {
  return (
    <div className={s.padKeys}>
      {KEYS.map((key) => (
        <button key={key} type="button" className={cn(s.padKey, f.key)} aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key} disabled={whole && key === "."} onClick={() => onPress(key)}>
          {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
        </button>
      ))}
    </div>
  );
}

/** The slide that sends it, with the words for one that did not go and null for one that did; or the
 *  button to what is asked next. */
type Foot = { onSend: (usd: number) => Promise<string | null>; onNext?: undefined } | { onNext: (usd: number) => void; onSend?: undefined };

export function SendPad({
  picture,
  name,
  under,
  first = 0,
  availableUsd,
  there,
  onBack,
  onSend,
  onNext,
}: {
  picture: ReactNode;
  name: string;
  under: string;
  /** The amount it opens on: back from the address. */
  first?: number;
  availableUsd: number | null;
  /** The network that much is on, when the balance is more than that. */
  there?: string;
  onBack: () => void;
} & Foot) {
  const typing = useTyping(first > 0 ? textOf(first, MOST) : "", { most: MOST });
  const { text } = typing;
  const [share, setShare] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const usd = amountOf(text);
  const no = amountProblem(usd, availableUsd);
  const figure = amountLabel(text);
  const press = (key: Key) => {
    if (busy) return;
    typing.press(key);
    setShare(null);
    setSaid(null);
  };
  const go = async () => {
    if (busy || no || !onSend) return;
    setBusy(true);
    setSaid(null);
    const words = await onSend(usd);
    // Sent: the caller has put another screen in this one's place.
    if (words === null) return;
    setBusy(false);
    setSaid(words);
  };
  return (
    <div className={s.pad} role="dialog" aria-modal="true" aria-label={onNext ? name : `Send to ${name}`}>
      <PadHead picture={picture} name={name} under={under} busy={busy} onBack={onBack} />
      <div className={s.padAmountArea}>
        <PadAmount figure={figure} typing={typing} disabled={busy} className={text !== "" && s.padAmountOn} />
        <div role="status" className={cn(s.padTpsl, s.padLimit, said && f.padSaid)}>
          {said ?? "From your cash balance"}
        </div>
      </div>
      <PadShares
        on={share}
        off={busy || !availableUsd}
        onShare={(pct) => {
          const of = shareOf(availableUsd, pct);
          if (of === null) return;
          typing.write(textOf(of, MOST));
          setShare(pct);
          setSaid(null);
        }}
      />
      <PadKeys onPress={press} />
      <div className={s.padAvail}>
        <span>
          {availableUsd === null ? "—" : usdFull(availableUsd)} available{there ? ` on ${there}` : ""}
        </span>
      </div>
      <div className={s.padFoot}>
        {onNext ? (
          <button type="button" className={cn(f.copy, f.next)} disabled={no !== null} onClick={() => onNext(usd)}>
            {no ?? "Next"}
          </button>
        ) : (
          <SlideToConfirm label={busy ? "Sending…" : (no ?? "Slide to send")} side="buy" ready={!no && !busy} busy={busy} onConfirm={() => void go()} />
        )}
      </div>
    </div>
  );
}
