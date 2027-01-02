"use client";

// What every pool's own page stands in, which is the token page's frame: Back, the star
// and Share, the two sides, what is in the pool and what it earns, a chart, and a bar of
// buttons at the foot.

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Share, Star } from "lucide-react";
import { useLiquidityWatchlist } from "@/components/launchpad/liquidityWatchlist";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { shareLink } from "@/components/token/phone/shareLink";
import { TokenMaxOrb } from "@/components/token/phone/TokenMaxOrb";
import { cn } from "@/lib/utils";
import { DASH, aprText } from "./parts";
import p from "./pools.module.css";

export interface PoolFrameProps {
  /** What it is starred by, and what the page's address calls it. */
  id: string;
  path: string;
  /** "GOAT / SOL", in words. */
  says: string;
  art: ReactNode;
  name: ReactNode;
  under: string;
  usd: number | null;
  /** Left out where it can't be known, which a dash would not say. */
  apr?: number | null;
  chart: ReactNode;
  children: ReactNode;
  /** The buttons. None for a pool that is only shown. */
  bar: ReactNode;
  /** Something is open over it, which Escape closes first. */
  covered?: boolean;
  /** What is open over it. */
  over?: ReactNode;
  onClose: () => void;
}

export function PoolFrame({ id, path, says, art, name, under, usd, apr, chart, children, bar, covered = false, over = null, onClose }: PoolFrameProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const { isStarred, toggle } = useLiquidityWatchlist();
  const starred = isStarred(id);
  useEffect(() => setHost(document.body), []);
  useEffect(() => {
    if (covered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered, onClose]);
  if (!host) return null;
  return createPortal(
    <div className={s.root} role="dialog" aria-modal="true" aria-label={`${says} pool`}>
      <div className={s.scroll}>
        <header className={s.top}>
          <div className={s.bar}>
            <div className={s.barLeft}>
              <button type="button" className={s.back} aria-label="Back" onClick={onClose}>
                <ChevronLeft size={22} strokeWidth={2.6} />
              </button>
            </div>
            <div className={s.barRight}>
              <div className={s.tools} style={{ width: 90 }}>
                <button
                  type="button"
                  className={cn(s.tool, starred && s.toolOn)}
                  aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
                  aria-pressed={starred}
                  onClick={() => toggle(id)}
                >
                  <Star size={20} strokeWidth={2.2} fill={starred ? "currentColor" : "none"} />
                </button>
                <button type="button" className={s.tool} aria-label="Share" onClick={() => void shareLink(`${says} on Sigma`, `/swap?tab=pools&pool=${encodeURIComponent(path)}`)}>
                  <Share size={20} strokeWidth={2.2} />
                </button>
              </div>
              <TokenMaxOrb />
            </div>
          </div>
          <div className={s.identity}>
            {art}
            <div className={p.poolNames}>
              <div className={s.titleRow}>
                <span className={cn(s.title, p.rowName)} style={{ fontSize: 18, fontWeight: 600, lineHeight: "22px", letterSpacing: "-0.01em" }}>
                  {name}
                </span>
              </div>
              <div className={s.subRow}>
                <span className={s.sub}>{under}</span>
              </div>
            </div>
          </div>
        </header>
        <section className={s.hero} aria-label="The pool">
          <div className={s.priceRow}>
            <div>
              <div className={s.price}>{usd === null ? DASH : usdCompact(usd, 2)}</div>
              <div className={s.move}>
                <span className={s.flat}>In the pool</span>
              </div>
            </div>
            {apr === undefined ? null : (
              <div className={s.stat}>
                <span className={cn(s.statValue, s.up)}>{aprText(apr)}</span>
                <span className={s.statLabel}>APR</span>
              </div>
            )}
          </div>
          {chart}
        </section>
        <div className={p.poolBody}>{children}</div>
      </div>
      {bar ? (
        <div className={s.buyBar}>
          <div className={s.buyRow}>{bar}</div>
        </div>
      ) : null}
      {over}
      <ScrollLock />
    </div>,
    host
  );
}
