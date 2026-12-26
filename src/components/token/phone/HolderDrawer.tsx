"use client";

// The drawer a holder's row opens on the phone token page.
//
// Founder, 2026-12-23, with FOMO's own drawer for reference: "We now need to
// dive into what it looks like when you click on a holders thesis below the
// chart area. The large drawer that swings upwards and shows the holders buys
// and sells in the chart and avg entry as well as their portfolio/ current
// position. As well as the shareable link for said PNL position and we want
// to mimic these exactly ... All the button[s] and share li[nk]s should work
// as well."
//
// Top to bottom, as the reference has it (holderDrawer.module.css has the
// measurements): the grabber; who they are, the way to their profile, Follow;
// the token and its market cap; the page's own chart with THEIR buys and
// sells lettered on it and their average entry drawn across it; the range
// row; their position; Share; their trades. The page's Buy bar stands over
// the drawer's foot, as it does over the page.
//
// ── WHERE EACH PART GETS ITS NUMBERS ──
//   who            the holders list's own row (handle, picture, wallet)
//   Follow         the app's follow route, by the liveroom's hook
//                  (useHostFollow: the server's answer moves the button,
//                  never the tap). A holder with no Sigma handle is a bare
//                  wallet: nobody to follow, so no button.
//   the chart      the token page's (PhoneTokenPage hands it in, with their
//                  marks and their entry in place of the reader's own)
//   position       holderPosition.ts: what they hold at today's price, and
//                  their average entry from the trade ledger
//   transactions   GET /api/launchpad/[mint]/holders/[owner]
// A wallet with no recorded buy still held (tokens sent in or granted, the
// creator's own allocation) has a value and no entry: its gain, its invested
// and its entry are em dashes, it has no card to share, and no list.
//
// ── WHAT THE REFERENCE'S CONTROLS DO HERE ──
//   the grabber        drag it down, or tap the dimmed page, to close
//   name and arrow     their profile
//   Follow             follows them; "Following" once it has
//   the token, arrow   back to the token's page (this drawer is over it)
//   ⌃⌄ market cap      the page's own switch to 24h volume
//   the range row      the page's own; "Toggle displays" there is this
//                      chart's alone (their buys, their sells, their entry)
//   Share              the Position card (PositionShare.tsx)
//   "3 transactions"   opens and closes the list
//   the filter         every trade, then the buys alone, then the sells
//
// ── NOT DRAWN ──
// The small picture after the reference's name is one of FOMO's badges. The
// holders list knows no badge for a holder, so none is drawn.

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, ChevronUp, ListFilter, Share } from "lucide-react";
import { useHostFollow } from "@/components/liveroom/host/useHostFollow";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyList } from "@/components/ui/EmptyList";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import h from "./holderDrawer.module.css";
import { fillCap, fillUsd, fillWhen, tokensCompact, type HolderFill, type HolderPosition } from "./holderPosition";
import { pctAbs, usdCompact, usdFull, usdPrice } from "./phoneTokenMath";
import { toggleSampleFollow, useSampleFollows } from "./sampleFollows";

/** The holder a drawer is about, as their row had them. */
export interface HolderSubject {
  key: string;
  /** "@rowdy", or their wallet, shortened. */
  name: string;
  /** Their Sigma handle, where they have one: the profile the name leads to
   *  and the account Follow follows. */
  handle: string | null;
  avatarUrl: string | null;
  /** Their wallet. Null for a sample holder. */
  owner: string | null;
  /** A sample holder of the viewer's Demo switch: which one of the book. */
  sample: number | null;
  /** Whole tokens held. */
  tokens: number | null;
  /** Their dollars at today's price. */
  valueUsd: number | null;
  /** Their average entry ÷ today's price. */
  entryRatio: number | null;
}

type Filter = "all" | "buy" | "sell";
const NEXT_FILTER: Record<Filter, Filter> = { all: "buy", buy: "sell", sell: "all" };

/** How far down the grabber must be let go for the drawer to close. */
const CLOSE_AFTER_PX = 96;
const LEAVE_MS = 220;

/** "+$3,008.83", "−$1,204.10". */
const signedUsd = (n: number) => `${n < 0 ? "\u2212" : "+"}${usdFull(Math.abs(n))}`;

export function HolderDrawer({
  subject,
  ticker,
  position,
  fills,
  priceUsd,
  capUsd,
  perShare = false,
  tokenRow,
  chart,
  ranges,
  still,
  onShare,
  onClose,
}: {
  subject: HolderSubject;
  /** "PLAY": the token's ticker, without its dollar sign. */
  ticker: string;
  position: HolderPosition;
  /** Their trades, oldest first. Null while they are being read, and when
   *  they could not be. */
  fills: readonly HolderFill[] | null;
  priceUsd: number | null;
  capUsd: number | null;
  /** A stock: where they came in is a price per share, not a market cap. */
  perShare?: boolean;
  /** The token's row, the chart and its range row, as the page draws them. */
  tokenRow: (close: () => void) => ReactNode;
  chart: ReactNode;
  ranges: ReactNode;
  /** Already up (the reader is back from the expanded chart): do not rise. */
  still: boolean;
  /** Opens the Position card. Left out when there is no gain to show. */
  onShare?: () => void;
  onClose: () => void;
}) {
  // Whether it rose is decided once, as it opens.
  const [calm] = useState(still);
  const [leaving, setLeaving] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const sheet = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ y: number; by: number } | null>(null);
  const leave = useRef<number | null>(null);
  // A drawer closed another way while it was leaving (Escape, another holder
  // opened) must not close whatever is open when its own wait runs out.
  useEffect(
    () => () => {
      if (leave.current != null) window.clearTimeout(leave.current);
    },
    []
  );

  // A sample holder is the Demo switch's furniture: Follow is kept for the
  // visit and sends nothing (their name may be a real stranger's handle). The
  // Holders tab's Following switch lists them (sampleFollows).
  const demo = subject.sample !== null;
  const real = useHostFollow({ handle: demo ? null : subject.handle, active: !demo, demo: false });
  const follows = useSampleFollows();
  const follow = demo ? { following: follows(subject.name), busy: false, toggle: () => toggleSampleFollow(subject.name) } : real;
  useEffect(() => {
    if (real.error) toast(real.error);
  }, [real.error]);

  const close = useCallback(() => {
    if (leaving) return;
    const calm = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (calm) {
      onClose();
      return;
    }
    setLeaving(true);
    leave.current = window.setTimeout(onClose, LEAVE_MS);
  }, [leaving, onClose]);

  // ── The grabber: the drawer follows a downward drag and closes past a point ──
  const onCapDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, by: 0 };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: the drag still follows while the finger stays on it.
    }
  };
  const onCapMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const node = sheet.current;
    if (!d || !node) return;
    d.by = Math.max(0, e.clientY - d.y);
    node.style.transform = d.by > 0 ? `translateY(${d.by}px)` : "";
  };
  const onCapUp = () => {
    const d = drag.current;
    const node = sheet.current;
    drag.current = null;
    if (!d || !node) return;
    if (d.by > CLOSE_AFTER_PX) {
      onClose();
      return;
    }
    node.style.transition = "transform 0.18s ease-out";
    node.style.transform = "";
    window.setTimeout(() => {
      node.style.transition = "";
    }, 200);
  };

  const all = fills ?? [];
  const shown = (filter === "all" ? all : all.filter((f) => f.side === filter)).slice().sort((a, b) => b.at - a.at);
  const count =
    filter === "all"
      ? `${all.length} transaction${all.length === 1 ? "" : "s"}`
      : `${shown.length} ${filter === "buy" ? "buy" : "sell"}${shown.length === 1 ? "" : "s"}`;
  const gain = position.gainUsd;
  const gainTone = gain == null ? h.flat : gain >= 0 ? h.up : h.down;
  const pct = position.gainPct;
  const person = (
    <>
      <Avatar src={subject.avatarUrl} alt={subject.name.replace(/^@/, "")} size={32} />
      <span className={h.personName}>{subject.name}</span>
    </>
  );

  return (
    <>
      <div className={cn(h.scrim, calm && h.still, leaving && h.scrimLeaving)} onClick={close} aria-hidden="true" />
      <div
        ref={sheet}
        className={cn(h.sheet, calm && h.still, leaving && h.leaving)}
        role="dialog"
        aria-modal="true"
        aria-label={`${subject.name}'s position in ${ticker}`}
      >
        <div className={h.lift} onClick={close} aria-hidden="true" />
        <div className={h.panel}>
          <div className={h.cap} onPointerDown={onCapDown} onPointerMove={onCapMove} onPointerUp={onCapUp} onPointerCancel={onCapUp} />

          <div className={h.who}>
            {subject.handle && !demo ? (
              <Link href={`/profile/${subject.handle}`} className={h.person} aria-label={`${subject.name}'s profile`}>
                {person}
                <ChevronRight size={16} strokeWidth={2.6} className={h.chev} aria-hidden="true" />
              </Link>
            ) : (
              <div className={h.person}>{person}</div>
            )}
            {follow.toggle ? (
              <button
                type="button"
                className={cn(h.follow, follow.following && h.following)}
                aria-pressed={follow.following === true}
                disabled={follow.following === null || follow.busy}
                onClick={follow.toggle}
              >
                {follow.following ? "Following" : "Follow"}
              </button>
            ) : null}
          </div>

          {tokenRow(close)}
          <div className={h.chart}>{chart}</div>
          <div className={h.ranges}>{ranges}</div>

          <div className={h.card}>
            <div className={h.pos}>
              <div className={h.posTop}>
                <div>
                  <div className={h.posValue}>{usdFull(position.valueUsd)}</div>
                  <div className={h.posSub}>
                    {tokensCompact(subject.tokens)} {ticker}
                  </div>
                </div>
                <div className={h.posRight}>
                  <div className={cn(h.posValue, gainTone)}>{gain == null ? "—" : signedUsd(gain)}</div>
                  <div className={h.posSub}>
                    {pct != null ? (
                      <span className={pct >= 0 ? h.up : h.down} aria-hidden="true">
                        {pct >= 0 ? "▲" : "▼"}{" "}
                      </span>
                    ) : null}
                    {pctAbs(pct)}
                  </div>
                </div>
              </div>
              <div className={h.posRule} aria-hidden="true" />
              <div className={h.posFoot}>
                <span>
                  <em>Invested</em>
                  {usdFull(position.investedUsd)}
                </span>
                <span>
                  <em>Avg. entry</em>
                  {perShare ? usdPrice(position.entryUsd) : position.entryCapUsd != null ? `${usdCompact(position.entryCapUsd, 1)} MC` : "—"}
                </span>
              </div>
            </div>
            {onShare ? (
              <button type="button" className={h.share} aria-haspopup="dialog" onClick={onShare}>
                <Share size={16} strokeWidth={2.4} aria-hidden="true" />
                Share
              </button>
            ) : null}
          </div>

          {all.length > 0 ? (
            <>
              <div className={h.txHead}>
                <button type="button" className={h.txCount} aria-expanded={listOpen} onClick={() => setListOpen((v) => !v)}>
                  {count}
                  {listOpen ? <ChevronUp size={18} strokeWidth={2.4} /> : <ChevronDown size={18} strokeWidth={2.4} />}
                </button>
                <button
                  type="button"
                  className={cn(h.txFilter, filter !== "all" && h.txFilterOn)}
                  aria-label={
                    filter === "all" ? "Showing every trade. Show the buys" : filter === "buy" ? "Showing the buys. Show the sells" : "Showing the sells. Show every trade"
                  }
                  onClick={() => {
                    setFilter(NEXT_FILTER[filter]);
                    setListOpen(true);
                  }}
                >
                  <ListFilter size={18} strokeWidth={2.2} />
                </button>
              </div>
              {listOpen ? (
                shown.length > 0 ? (
                  <ul className={h.txList}>
                    {shown.map((f) => {
                      const buy = f.side === "buy";
                      const usd = fillUsd(f, priceUsd);
                      const cap = fillCap(f, perShare ? priceUsd : capUsd);
                      return (
                        <li key={f.id} className={h.tx}>
                          <div className={h.txTop}>
                            <span className={buy ? h.up : h.down}>{buy ? "Bought" : "Sold"}</span>
                            <span>
                              {usd != null ? (
                                <>
                                  <span className={buy ? h.up : h.down}>{buy ? "+" : "\u2212"}</span>
                                  {usdFull(usd)}
                                </>
                              ) : (
                                "—"
                              )}
                            </span>
                          </div>
                          <div className={h.txSub}>
                            <span>{fillWhen(f.at)}</span>
                            <span>
                              {tokensCompact(f.tokens)}
                              {cap == null ? "" : perShare ? ` at ${usdPrice(cap)}` : ` at ${usdCompact(cap, 1)} MC`}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <EmptyList words={filter === "buy" ? "No buys on record" : "No sells on record"} />
                )
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}
