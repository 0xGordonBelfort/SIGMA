"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import f from "./funds.module.css";

/** A row of a drawer that leads somewhere: into or out of the cash balance, to what can be done
 *  about somebody, to a page (nav/NavDrawers). */
export function Way({ mark, name, tag, under, open, onClick }: { mark: ReactNode; name: string; tag?: string; under?: string; /** Undefined for one that goes on to another screen. */ open?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={f.way} aria-expanded={open} onClick={onClick}>
      <span className={f.tile} aria-hidden="true">
        {mark}
      </span>
      <span className={f.words}>
        <span className={f.name}>
          {name}
          {tag ? <span className={f.tag}>{tag}</span> : null}
        </span>
        {under ? <span className={f.under}>{under}</span> : null}
      </span>
      {open ? <ChevronDown className={f.arrow} size={18} aria-hidden="true" /> : <ChevronRight className={f.arrow} size={18} aria-hidden="true" />}
    </button>
  );
}
