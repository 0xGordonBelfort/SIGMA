"use client";

// The account's cash, with its two doors: put some in, or take some out. Only
// ever drawn on the reader's own profile.

import { Ellipsis, Plus } from "lucide-react";
import s from "./profile.module.css";
import { splitUsd } from "./worthMath";

export function CashCard({ usd, onAdd, onMore }: { usd: number | null; onAdd: () => void; onMore: () => void }) {
  const figure = usd === null ? null : splitUsd(usd);
  return (
    <section className={s.cash} aria-label="Cash balance">
      <span className={s.cashMark} aria-hidden="true">
        $
      </span>
      <span className={s.cashWords}>
        <span className={s.cashName}>Cash balance</span>
        <span className={s.cashFigure}>{figure ? `${figure.whole}${figure.cents}` : "—"}</span>
      </span>
      <button type="button" className={s.square} aria-label="Add cash" aria-haspopup="dialog" onClick={onAdd}>
        <Plus size={20} strokeWidth={2.4} />
      </button>
      <button type="button" className={s.square} aria-label="More for your cash" aria-haspopup="dialog" onClick={onMore}>
        <Ellipsis size={20} strokeWidth={2.6} />
      </button>
    </section>
  );
}
