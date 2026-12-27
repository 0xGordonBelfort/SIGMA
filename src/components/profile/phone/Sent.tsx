"use client";

// It has gone: how much, and to whom.

import { Check } from "lucide-react";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { cn } from "@/lib/utils";
import f from "./funds.module.css";

export function Sent({ title, figure, name = false, words, onDone }: { title: string; figure: string; /** The figure is a name, not a sum. */ name?: boolean; words: string; onDone: () => void }) {
  return (
    <ChartSheet title={title} onClose={onDone} wide>
      <div className={f.sent}>
        <span className={f.sentMark} aria-hidden="true">
          <Check size={34} strokeWidth={3} />
        </span>
        <p className={cn(f.sentFigure, name && f.sentName)}>{figure}</p>
        <p className={f.sentWords}>{words}</p>
        <button type="button" className={f.copy} onClick={onDone}>
          Done
        </button>
      </div>
    </ChartSheet>
  );
}
