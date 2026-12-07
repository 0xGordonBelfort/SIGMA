"use client";
// THE POST-TRADE PROMPT (founder, 2026-12-07: "The post-trade prompt widget
// fires on every fill offering to pair the trade with a thesis or attach a
// market, independent of the diamond animation").
//
// A card at the page's top right, on every fill the venue reports for the
// account (useFillEvents, its OWN reader: nothing here is shared with
// FillDiamondFx, so either works without the other). It says what filled, in
// the History list's own words, and offers the two create doors.
//
// WHERE: over the top of the right-hand column, on the market search and the
// first rows of the list, at the column's own width and the page's factor.
// That is the top right of the page's content, and it is the part of it
// nobody needs in the seconds after their own fill. It is NOT the window's
// corner under the top bar: the header strip ends there with Available and
// Position, which a fill has just changed and which stay in view "at all
// times" (founder, 2026-12-06).
// NEVER OVER A SEND CONTROL. The ticket's order button, bolt and size chips
// each send an order on one press (`[data-senders]`), and the column they
// are in scrolls (the Account card opening brings the ticket up to where the
// list was). A card over them could leave as a press lands and hand the
// press to the button under it. So the card takes the column's corner only
// while no sender is within 16px of where it would be; otherwise the
// window's top right under the top bar, by the same test; and with a sender
// at both it is not drawn for that fill at all. The place is worked out
// again whenever the window is resized or anything on the page scrolls. The
// card also stays while the pointer or the keyboard is on it, so it does not
// leave from under a press of its own.
//
// WHAT THE TWO DOORS ARE, TODAY. They are the Create menu's own two rows
// (LeftSidebar CREATE_OPTIONS), by their own names, to the same addresses:
//   • Create Callout → /launchpad?create=callout, the callout composer, whose
//     text field is the thesis;
//   • Create Thesis Market → /launchpad?create=thesis, the Thesis tab's
//     market drawer.
// NEITHER CAN CARRY THE TRADE YET. A callout's subject is a launchpad token
// or a prediction market (prisma CalloutSubjectKind) and a thesis market is
// posted against a token's mint, so there is no perps subject for a fill to
// be paired with (api/perps/theses says the same of the chart's bubbles).
// Until there is one, these are doors and not a pairing, and they are named
// as the doors they are: a button that said "pair" would promise what the
// composer cannot do. Both leave the Perps tab, as the Create menu's rows do.
// When a thesis can take a perps subject, the fill this card holds (market,
// side, size, price, dollars, time, the venue's ids) is what to hand it.
//
// No figure here is made up: every one is the venue's row. No diamond figure
// is shown here: the animation carries the one the server recorded, when
// there is one (FillDiamondFx.tsx). The copy never names the venue, and no
// line of text sits under a control.
//
// This file must never send an order, and never post a thesis or a market
// itself.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Megaphone, TrendingUp, X } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { fmtPrice } from "@/features/max-ai/format";
import { CARD } from "@/features/max-ai/tokens";
import { fillVerb, type PerpsFillEvent } from "./fillEvents";
import { tickerOf } from "./marketNames";
import { usd } from "./PositionCards";
import { COLUMN_BUTTON, FOCUS_RING } from "./SidebarSection";
import { useFillEvents } from "./useFillEvents";
import type { TestnetAccount } from "./useTestnet";

/** How long the card stays when nobody is on it. */
export const PROMPT_MS = 20_000;

/** The Create menu's two rows that are not a token launch: same names, same
 *  icons, same addresses (LeftSidebar CREATE_OPTIONS; LaunchpadPageLayout
 *  reads ?create=). */
const DOORS = [
  { key: "callout", label: "Create Callout", href: "/launchpad?create=callout", icon: Megaphone },
  { key: "thesis", label: "Create Thesis Market", href: "/launchpad?create=thesis", icon: TrendingUp },
] as const;

/** How close a send control may come to the card, in the window's px. */
const SENDER_CLEARANCE = 16;

interface Spot {
  top: number;
  right: number;
}

/** The page's scale factor (pageScale.ts `--perps-k`; absent means 1). */
const pageFactor = () => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--perps-k")) || 1;

/** The right-hand column's top right corner, in the window's own px (its
 *  frame is never zoomed: PerpsTab `data-perps-column-frame`). Null under the
 *  grid's breakpoint, where the column is a block in the page's flow, and
 *  where there is no such column. */
function columnCorner(): Spot | null {
  if (!window.matchMedia("(min-width: 1024px)").matches) return null;
  const frame = document.querySelector<HTMLElement>("[data-perps-column-frame]");
  if (!frame) return null;
  const box = frame.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  return { top: Math.round(box.top), right: Math.max(0, Math.round(window.innerWidth - box.right)) };
}

/** Where a card `width` by `height` (as drawn, in the window's px) may go:
 *  the column's corner, else the window's top right under the app's 60px top
 *  bar and inside the page's 16px edge (both at the page's factor, as the
 *  shell draws them), whichever first has no send control within
 *  SENDER_CLEARANCE of it. Null: nowhere, and the card is not drawn. */
function safeSpot(width: number, height: number): Spot | null {
  const k = pageFactor();
  const senders = [...document.querySelectorAll<HTMLElement>("[data-senders]")]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const column = columnCorner();
  const spots: Spot[] = [...(column ? [column] : []), { top: Math.round(68 * k), right: Math.round(16 * k) }];
  for (const spot of spots) {
    const right = window.innerWidth - spot.right;
    const left = right - width;
    const bottom = spot.top + height;
    const near = senders.some(
      (r) =>
        r.left < right + SENDER_CLEARANCE &&
        r.right > left - SENDER_CLEARANCE &&
        r.top < bottom + SENDER_CLEARANCE &&
        r.bottom > spot.top - SENDER_CLEARANCE
    );
    if (!near) return spot;
  }
  return null;
}

/** A size in coin as the venue wrote it: no float tail on a sum of rows. */
const coinSize = (n: number) => String(Number(n.toFixed(8)));

/** The fill, as the History list words one: "0.0123 BTC at $43,885.00". */
export function fillLine(e: Pick<PerpsFillEvent, "coin" | "size" | "price">): string {
  return `${coinSize(e.size)} ${tickerOf(e.coin)} at ${fmtPrice(e.price)}`;
}

export function PostTradePrompt({ account }: { account: TestnetAccount | null }) {
  const [fill, setFill] = useState<PerpsFillEvent | null>(null);
  // The pointer or the keyboard is on the card: it stays.
  const [held, setHeld] = useState(false);
  // Every fill fires it: the newest takes the card and starts its time again
  // (the card it replaces is gone, and with it whatever was holding it).
  const onFill = useCallback((event: PerpsFillEvent) => {
    setFill(event);
    setHeld(false);
  }, []);
  useFillEvents(account, onFill);
  const skip = useCallback(() => {
    setFill(null);
    setHeld(false);
  }, []);
  const fillId = fill?.id ?? null;
  useEffect(() => {
    if (fillId === null || held) return;
    const timer = setTimeout(skip, PROMPT_MS);
    return () => clearTimeout(timer);
  }, [fillId, held, skip]);
  // Where it may go, worked out as the card comes up (before it is painted)
  // and again when the window changes size or anything scrolls (a scroll
  // does not bubble: captured at the document).
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  useLayoutEffect(() => {
    if (fillId === null) return;
    const place = () => {
      const card = cardRef.current?.getBoundingClientRect();
      const next = card ? safeSpot(card.width, card.height) : null;
      setSpot((was) => (was && next && was.top === next.top && was.right === next.right ? was : next));
    };
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [fillId]);
  // A portal: the card is the window's, not a column's, and must not be
  // clipped by one. `fill` is only ever set after mount, so there is a body.
  if (!fill) return null;
  return createPortal(
    <div
      // With nowhere to go the card is laid out (it is measured) and not
      // drawn, and takes no press.
      className="pointer-events-none fixed z-[250]"
      style={spot ? { top: spot.top, right: spot.right } : { top: 0, right: 0, visibility: "hidden" }}
    >
      <div
        // Keyed on the fill, so a new one is announced and pops in again.
        key={fill.id}
        ref={cardRef}
        role="status"
        aria-live="polite"
        data-perps-post-trade={fill.coin}
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        className={cn(
          CARD,
          "animate-sigma-pop-in pointer-events-auto w-[328px] p-3 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] [zoom:var(--perps-k,1)]"
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-extrabold leading-[18px] text-white">
              {fillVerb(fill)} · {tickerOf(fill.coin)}
            </p>
            <p className="truncate text-[12px] tabular-nums leading-[18px] text-[#c9d1c9]">
              {fillLine(fill)}
              <span className="text-[#8b938b]"> · {usd(fill.notionalUsd)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={skip}
            aria-label="Skip"
            title="Skip"
            className={cn("-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8b938b] hover:text-white", FOCUS_RING)}
          >
            <X size={14} />
          </button>
        </div>
        <div className="mt-2.5 flex gap-2">
          {DOORS.map((door) => {
            const Icon = door.icon;
            return (
              <Link
                key={door.key}
                href={door.href}
                onClick={skip}
                data-perps-post-trade-door={door.key}
                className={cn(
                  COLUMN_BUTTON,
                  "inline-flex h-8 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12px] font-bold",
                  FOCUS_RING
                )}
              >
                <Icon size={14} className="shrink-0 text-green-400" />
                {door.label}
              </Link>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
