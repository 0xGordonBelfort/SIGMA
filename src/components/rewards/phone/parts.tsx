"use client";

// The small pieces the Rewards page and the pages behind it share.

import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { pctAbs } from "@/components/token/phone/phoneTokenMath";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import s from "./rewards.module.css";

/** A figure with its cents a step back: "$17,560" in white, ".40" in grey. A
 *  figure still being read holds its place and says nothing. */
export function Money({ usd, sign = false }: { usd: number | null; sign?: boolean }) {
  if (usd === null) return <span className={s.wait} style={{ width: "4.2em" }} role="status" aria-label="Loading" />;
  const [whole, cents] = money(usd).split(".");
  return (
    <>
      {sign && usd >= 0 ? "+" : ""}
      {whole}
      {cents ? <span className={s.cents}>.{cents}</span> : null}
    </>
  );
}

export function Pills<K extends string>({ label, options, value, onPick }: { label: string; options: readonly { key: K; label: string }[]; value: K; onPick: (key: K) => void }) {
  return (
    <div className={s.pills} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={o.key === value} className={cn(s.pill, o.key === value && s.pillOn)} onClick={() => onPick(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A launch's picture, with the chain it trades on in its corner. */
export function LaunchArt({ launch, size = 48, plate = 19 }: { launch: CreatorLaunchVM; size?: number; plate?: number }) {
  return <ThesisAssetArt name={launch.name} ticker={launch.ticker} imageUrl={launch.logoUrl} chain={launch.chain} assetClass="MEME" size={size} plate={plate} radius={Math.round(size * 0.23)} />;
}

/** "▲ 3.72%", in its own colour. */
export function Move({ pct }: { pct: number | null }) {
  if (pct === null) return <span>—</span>;
  return (
    <span className={pct >= 0 ? s.up : s.down}>
      <span aria-hidden="true">{pct >= 0 ? "▲" : "▼"} </span>
      {pct < 0 ? <span className="sr-only">down </span> : null}
      {pctAbs(pct)}
    </span>
  );
}

/** A small box: a name, its figure, and a grey line under it. */
export function Box({ name, figure, under }: { name: string; figure: ReactNode; under?: ReactNode }) {
  return (
    <div className={cn(s.tile, !under && s.tileShort)}>
      <span className={cn(s.boxName, "block")}>{name}</span>
      <span className={cn(s.tileFigure, "block")}>{figure}</span>
      {under ? <span className={s.tileUnder}>{under}</span> : null}
    </div>
  );
}

/** A row of a page that opens something: an icon in its tile, a name over a
 *  grey line, and an arrow. */
export function DoorRow({
  mark,
  name,
  badge,
  under,
  onClick,
  dialog = false,
  off = false,
}: {
  mark: ReactNode;
  name: string;
  /** A badge beside the name, as it stands beside a person's. */
  badge?: ReactNode;
  under?: ReactNode;
  /** A row without it opens nothing, and has no arrow. */
  onClick?: () => void;
  dialog?: boolean;
  /** Greyed out: not this account's yet. It still opens what it comes with. */
  off?: boolean;
}) {
  const inside = (
    <>
      <span className={s.rowMark} aria-hidden="true">
        {mark}
      </span>
      <span className={s.rowWords}>
        <span className={cn(s.rowName, badge ? "flex items-center gap-[6px]" : "block")}>
          {name}
          {badge}
        </span>
        {under ? <span className={cn(s.rowUnder, "block")}>{under}</span> : null}
      </span>
      {onClick ? <ChevronRight className={s.sheetChevron} size={18} aria-hidden="true" /> : null}
    </>
  );
  if (!onClick) return <div className={cn(s.row, off && s.rowOff)}>{inside}</div>;
  return (
    <button type="button" className={cn(s.row, off && s.rowOff)} onClick={onClick} aria-haspopup={dialog ? "dialog" : undefined}>
      {inside}
    </button>
  );
}

/** A row of a drawer: a picture, a name over a grey line, and what is on its
 *  right (by itself, an arrow: the row opens something). */
export function SheetRow({ mark, name, under, right, onClick }: { mark: ReactNode; name: string; under?: ReactNode; right?: ReactNode; onClick?: () => void }) {
  const inside = (
    <>
      <span className={s.sheetMark} aria-hidden="true">
        {mark}
      </span>
      <span className={s.sheetWords}>
        <span className={s.sheetName}>{name}</span>
        {under ? (
          <>
            <br />
            <span className={s.sheetUnder}>{under}</span>
          </>
        ) : null}
      </span>
      {right ?? <ChevronRight className={s.sheetChevron} size={18} aria-hidden="true" />}
    </>
  );
  return onClick ? (
    <button type="button" className={s.sheetRow} onClick={onClick}>
      {inside}
    </button>
  ) : (
    <div className={s.sheetRow}>{inside}</div>
  );
}
