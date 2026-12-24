"use client";

// The small sheets the token page's tabs open, each on the page's own card
// (ChartSheets.ChartSheet) with that card's own rows:
//   the open tab, tapped again   how its list is ordered or what it shows
//   a thesis's "..."             its post, a market on it, a link to it
//   About's Concentration        how much of the token its holders have

import type { ReactNode } from "react";
import { Check, MessageCircle, Share } from "lucide-react";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import { MARKET_SIGN } from "@/components/thesis/ThesisBubble";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { cn } from "@/lib/utils";
import { ChartSheet } from "./ChartSheets";
import p from "./phoneToken.module.css";
import x from "./tokenTabs.module.css";

/** One choice of a few. Picking one closes the sheet. */
export function PickSheet<K extends string>({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: readonly { key: K; label: string }[];
  value: K;
  onPick: (key: K) => void;
  onClose: () => void;
}) {
  return (
    <ChartSheet title={title} onClose={onClose}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={o.key === value}
          className={p.cardRow}
          onClick={() => {
            onPick(o.key);
            onClose();
          }}
        >
          <span className={p.rowLabel} style={{ marginLeft: 0 }}>
            {o.label}
          </span>
          <span className={cn(p.box, o.key === value && p.boxOn)} aria-hidden="true">
            {o.key === value ? <Check size={14} strokeWidth={3} /> : null}
          </span>
        </button>
      ))}
    </ChartSheet>
  );
}

function Act({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" className={p.cardRow} onClick={onClick}>
      <span className={p.rowIcon}>{icon}</span>
      <span className={p.rowLabel}>{label}</span>
    </button>
  );
}

/** What a thesis's "..." offers. A row it has nothing for is not there: a call
 *  without a post has none to open, and a market is seeded once. */
export function ThesisSheet({
  thesis,
  onPost,
  onSeed,
  onShare,
  onClose,
}: {
  thesis: TokenThesis;
  onPost?: () => void;
  onSeed?: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const then = (act: () => void) => () => {
    onClose();
    act();
  };
  return (
    <ChartSheet title={`@${thesis.author.handle.replace(/^@/, "")}'s thesis`} onClose={onClose}>
      {onSeed ? (
        <Act
          icon={
            <span style={{ color: MARKET_SIGN.none.color }}>
              <HollowDollarIcon size={22} />
            </span>
          }
          label="Seed a market"
          onClick={then(onSeed)}
        />
      ) : null}
      {onPost ? <Act icon={<MessageCircle size={19} strokeWidth={2} />} label="View post" onClick={then(onPost)} /> : null}
      <Act icon={<Share size={18} strokeWidth={2} />} label="Share" onClick={then(onShare)} />
    </ChartSheet>
  );
}

/** What part of the token its largest holders have, as the feed counts them. */
export function SplitSheet({ split, onClose }: { split: readonly { label: string; pct: number }[]; onClose: () => void }) {
  return (
    <ChartSheet title="Concentration" onClose={onClose}>
      <div className={x.lines} style={{ padding: "0 4px 6px" }}>
        {split.map((o) => (
          <div key={o.label} className={x.line}>
            <span className={x.lineName}>{o.label}</span>
            <span className={x.lineDots} aria-hidden="true" />
            <span className={cn(x.lineValue, "tabular-nums")}>{o.pct.toFixed(2)}%</span>
          </div>
        ))}
      </div>
    </ChartSheet>
  );
}
