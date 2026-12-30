"use client";

// One line of a profile's list: a picture, two lines about it, two on the
// right. A position, open or closed, and a trade are all this row.

import { useEffect, useRef, type ReactNode } from "react";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { pctAbs } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain } from "@/components/token/phone/TabParts";
import { cn } from "@/lib/utils";
import type { Held } from "./book";
import t from "./lists.module.css";

export function Moved({ pct }: { pct: number }) {
  const up = pct >= 0;
  return (
    <>
      <span className={cn(t.tri, up ? t.triUp : t.triDown)} role="img" aria-label={up ? "Up" : "Down"} />
      {pctAbs(pct)}
    </>
  );
}

export function Row({
  on,
  name,
  beside,
  under,
  value,
  tone,
  move,
  small,
  onOpen,
}: {
  on: Held;
  name: ReactNode;
  beside?: ReactNode;
  under: ReactNode;
  value: ReactNode;
  tone?: "up" | "down";
  move?: ReactNode;
  /** As the drawer has it (PersonDrawer). */
  small?: boolean;
  onOpen?: () => void;
}) {
  const inside = (
    <>
      <ThesisAssetArt name={on.name} ticker={on.ticker} imageUrl={on.imageUrl} chain={on.chain} assetClass={on.assetClass} size={small ? 40 : 48} plate={small ? 16 : 19} radius={small ? 9 : 11} />
      <span className={t.rowWords}>
        <span className={t.rowTop}>
          <span className={t.rowName}>{name}</span>
          {beside}
        </span>
        <span className={t.rowSub}>{under}</span>
      </span>
      <span className={t.rowRight}>
        <span className={cn(t.rowValue, tone === "up" && t.up, tone === "down" && t.down)}>{value}</span>
        {move ? <span className={t.rowMove}>{move}</span> : null}
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" className={cn(t.row, small && t.rowSmall)} onClick={onOpen}>
      {inside}
    </button>
  ) : (
    <div className={cn(t.row, small && t.rowSmall)}>{inside}</div>
  );
}

export function WaitRows({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={t.wait} style={{ opacity: 1 - i * 0.17 }}>
          <span className={t.waitPic} />
          <span className={t.waitLines}>
            <span className={t.waitLine} style={{ width: `${34 - (i % 3) * 6}%` }} />
            <span className={t.waitLine} style={{ width: `${46 - (i % 2) * 11}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** What of a list is not here yet. */
export interface Older {
  more: boolean;
  /** The last page asked for did not come. */
  failed: boolean;
  load: () => void;
}

/** The end of a list that goes on: the next page is asked for as it comes near. */
export function OlderRows({ of }: { of: Older | undefined }) {
  const end = useRef<HTMLDivElement>(null);
  const { more = false, failed = false, load } = of ?? {};
  useEffect(() => {
    const node = end.current;
    if (!node || !load || failed) return;
    const io = new IntersectionObserver((entries) => entries.some((x) => x.isIntersecting) && load(), { rootMargin: "600px 0px" });
    io.observe(node);
    return () => io.disconnect();
  }, [more, failed, load]);
  if (!more || !load) return null;
  return (
    <div ref={end} className={t.narrow}>
      {failed ? <ReadAgain onAgain={load} /> : <WaitRows rows={2} />}
    </div>
  );
}
