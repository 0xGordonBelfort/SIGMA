"use client";

// The amount over a keypad: the buy screen's, the Perps one's, the send
// screen's. The keys write it. A tap picks it out, as a tap on a number in a
// field does, and the next key takes its place (founder, 2026-12-26, of the $5
// on the buy screen: it "doesn't do anything when you tap on it").

import { useCallback, useState } from "react";
import { cn } from "@/lib/utils";
import s from "./phoneTrade.module.css";
import { typeKey, type Key, type Typed } from "./phoneTradeMath";

export interface PadTyping extends Typed {
  press: (key: Key) => void;
  /** An amount the screen writes itself. */
  write: (text: string) => void;
  tap: () => void;
}

export function useTyping(first = "", { given = false, most }: { given?: boolean; most?: number } = {}): PadTyping {
  const [typed, setTyped] = useState<Typed>({ text: first, picked: false, given });
  const press = useCallback((key: Key) => setTyped((was) => typeKey(was, key, most)), [most]);
  const write = useCallback((text: string) => setTyped({ text, picked: false, given: true }), []);
  const tap = useCallback(() => setTyped((was) => ({ ...was, picked: !was.picked })), []);
  return { ...typed, press, write, tap };
}

export function PadAmount({
  figure,
  typing,
  className,
  disabled,
}: {
  figure: string;
  typing: PadTyping;
  /** What it reads as: an amount, or none yet. */
  className?: string | null | false;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(s.padAmount, className, figure.length > 9 && s.padAmountLong, typing.picked && s.padAmountPicked)}
      aria-live="polite"
      aria-pressed={typing.picked}
      disabled={disabled}
      onClick={typing.tap}
    >
      {figure}
    </button>
  );
}
