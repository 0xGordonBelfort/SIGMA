"use client";

// The page of one thing for sale, in the token page's frame: its picture and name at
// the top, its price, something to look at where the chart stands, and its button at
// the foot.

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ChevronLeft, Share, Star } from "lucide-react";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { shareLink } from "@/components/token/phone/shareLink";
import { TokenMaxOrb } from "@/components/token/phone/TokenMaxOrb";
import { cn } from "@/lib/utils";
import { useMarketStars } from "./marketStars";
import m from "./market.module.css";

/** A button at the foot with nothing to do now. */
export const SHUT = { background: "#151815", color: "#6b6c76" } as const;

export interface ItemPageProps {
  /** What it is starred by, and where a link to it goes. */
  id: string;
  path: string;
  name: string;
  art: ReactNode;
  title: ReactNode;
  sub: ReactNode;
  /** Whose name `sub` is, where they are somebody here: it opens them. */
  by?: string;
  /** A drawer is open over it: Escape is the drawer's. */
  under: boolean;
  onClose: () => void;
  children: ReactNode;
  /** The buttons at the foot. */
  foot: ReactNode;
  /** What is open over it. */
  over: ReactNode;
}

export function ItemPage({ id, path, name, art, title, sub, by, under, onClose, children, foot, over }: ItemPageProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const { isStarred, toggle } = useMarketStars();
  const starred = isStarred(id);
  useEffect(() => setHost(document.body), []);
  useEffect(() => {
    if (under) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [under, onClose]);
  if (!host) return null;
  return createPortal(
    <div className={s.root} role="dialog" aria-modal="true" aria-label={name}>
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
                <button type="button" className={cn(s.tool, starred && s.toolOn)} aria-label={starred ? "Remove from watchlist" : "Add to watchlist"} aria-pressed={starred} onClick={() => toggle(id)}>
                  <Star size={20} strokeWidth={2.2} fill={starred ? "currentColor" : "none"} />
                </button>
                <button type="button" className={s.tool} aria-label="Share" onClick={() => void shareLink(`${name} on Sigma`, path)}>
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
                  {title}
                </span>
              </div>
              <div className={s.subRow}>
                {by ? (
                  <Link href={`/profile/${encodeURIComponent(by)}`} className={m.by}>
                    <span className={s.sub}>{sub}</span>
                  </Link>
                ) : (
                  <span className={s.sub}>{sub}</span>
                )}
              </div>
            </div>
          </div>
        </header>
        {children}
      </div>
      <div className={s.buyBar}>
        <div className={s.buyRow}>{foot}</div>
      </div>
      {over}
      <ScrollLock />
    </div>,
    host
  );
}

/** The price at the left and one more figure at the right, over what is shown. */
export function Hero({ figure, under, stat, label, statTone, children }: { figure: ReactNode; under: ReactNode; stat: ReactNode; label: string; statTone?: "up" | "down"; children: ReactNode }) {
  return (
    <section className={s.hero}>
      <div className={s.priceRow}>
        <div>
          <div className={s.price}>{figure}</div>
          <div className={s.move}>{under}</div>
        </div>
        <div className={s.stat}>
          <span className={cn(s.statValue, statTone && s[statTone])}>{stat}</span>
          <span className={s.statLabel}>{label}</span>
        </div>
      </div>
      {children}
    </section>
  );
}
