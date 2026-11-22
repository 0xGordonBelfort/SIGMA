"use client";
// The open position(s), on one line directly under the chart: position, size,
// entry, mark, PNL, liquidation price, then position value, margin, funding,
// and Close All at the right end. It renders NOTHING — no frame, no reserved
// space — while the test wallet is flat or its state could not be read.
// One line per open position (normally one). The line never wraps: where it
// is wider than the card it scrolls sideways INSIDE the card, and Close All
// stays pinned to the card's right edge, so the strip can never widen the page.
// WIDTH IS THE SCARCE THING: the middle column is about 540px on a laptop, so
// the labels are the short forms, the size carries no coin suffix (the coin
// is the first cell), and the PNL percentage and the leverage ride in the
// LABEL row of their cells rather than widening the figure row.
// Every figure is the venue's own; the only thing worked out here is the
// SELECTED market's mark, value and PNL, which follow the tab's single live
// price (handed in — this file must never open a subscription of its own).
// Unknown is "—", never a made-up number.
// CLOSE ALL is the one control here that sends orders, so it takes two
// separate presses (the first only arms it) and carries the same guards as
// the ticket's Trade: a synchronous lock while the request is out, a short
// cool-down after the reply, burst clicks and key auto-repeat dropped. It
// sends no size, side or market — the server reads the positions itself and
// closes them reduce-only (server/testnet.ts closeAllPositions).
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import { FOCUS_RING } from "./SidebarSection";
import type { Testnet, TestnetPosition } from "./useTestnet";

/** How long the armed "Confirm close" waits for its second press. */
const ARMED_MS = 4000;
/** The lock outlives the reply by this long, as Trade's does (PerpsTicket
 *  REARM_MS): the tail of a late double press must not start a second close. */
const REARM_MS = 800;

/** Server and venue messages can name the venue; user-facing copy must not. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

export const known = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);
const money = (n: number) =>
  `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const usd = (n: number | null | undefined) => (known(n) ? money(n) : "—");
/** A signed amount: the sign is written out, so colour is never the only
 *  thing telling a gain from a loss. Zero carries no sign. */
export const signedUsd = (n: number | null | undefined) =>
  known(n) ? `${n > 0 ? "+" : n < 0 ? "−" : ""}${money(n)}` : "—";
const signedPct = (fraction: number | null | undefined) =>
  known(fraction)
    ? `${fraction > 0 ? "+" : fraction < 0 ? "−" : ""}${Math.abs(fraction * 100).toFixed(2)}%`
    : null;
/** Entry, mark and liquidation prices. From $10,000 up the cents are dropped:
 *  they are under a thousandth of a percent of the price there, and three
 *  such prices side by side are what left Liq. only 8px clear of Close All at
 *  the 541px middle column. */
const price = (n: number | null | undefined) =>
  known(n) && Math.abs(n) >= 10_000 ? `$${Math.round(n).toLocaleString("en-US")}` : fmtPrice(n);
export const tone = (n: number | null | undefined) =>
  !known(n) || n === 0 ? "text-white" : n > 0 ? "text-[#4ade80]" : "text-[#fb7185]";
/** A position's unrealised PNL. With the tab's live mark for its market it is
 *  size × (mark − entry), so it moves with the price; without one it is the
 *  venue's own figure. Exported because the PNL cell at the end of the tab's
 *  top strip shows the same number: one formula, so the two can never
 *  disagree. */
export const positionPnl = (p: TestnetPosition, liveMark: number | null): number =>
  known(liveMark) && liveMark > 0 && known(p.entryPx) ? p.size * (liveMark - p.entryPx) : p.unrealizedPnl;

function Cell({
  label,
  note,
  children,
  className,
}: {
  label: string;
  /** A short second figure beside the label (PNL %, leverage). */
  note?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className={MICRO}>
        {label}
        {note}
      </dt>
      <dd className={cn("mt-0.5 text-[11px] font-bold leading-4 tabular-nums text-white", className)}>{children}</dd>
    </div>
  );
}

function PositionLine({ p, liveMark }: { p: TestnetPosition; liveMark: number | null }) {
  const abs = Math.abs(p.size);
  const long = p.size > 0;
  // The selected market follows the tab's live mark. Any other market has no
  // live price in the tab, so its mark is the one the venue valued the
  // position at: value / size.
  const live = known(liveMark) && liveMark > 0 ? liveMark : null;
  const mark = live ?? (known(p.positionValue) && abs > 0 ? p.positionValue / abs : null);
  const value = live != null ? abs * live : p.positionValue;
  const pnl = positionPnl(p, live);
  // The venue's "return on equity" is PNL over the margin the position was
  // opened with (entry value / leverage); the live figure uses the same base
  // so the percentage does not jump when a market is selected.
  const base = known(p.entryPx) && p.leverage.value > 0 ? (abs * p.entryPx) / p.leverage.value : 0;
  const pct = live != null && base > 0 && known(pnl) ? pnl / base : p.returnOnEquity;
  const pctText = signedPct(pct);
  // The venue counts funding PAID as positive; from the holder's side a
  // payment is a minus.
  const funding = known(p.cumFundingSinceOpen) ? -p.cumFundingSinceOpen : null;
  const mode = p.leverage.type ? p.leverage.type.charAt(0).toUpperCase() + p.leverage.type.slice(1) : "";
  const leverage = p.leverage.value > 0 ? `${p.leverage.value}×${mode ? ` ${mode}` : ""}` : mode;

  return (
    // `contents`: the cells of every line sit in the ONE grid of the strip,
    // so with two positions open the columns line up.
    <dl className="contents" data-position-line={p.coin}>
      <Cell label="Position">
        {p.coin}{" "}
        <span className={cn("font-extrabold uppercase", long ? "text-[#4ade80]" : "text-[#fb7185]")}>
          {long ? "Long" : "Short"}
        </span>
      </Cell>
      <Cell label="Entry">{price(p.entryPx)}</Cell>
      <Cell label="Mark">{price(mark)}</Cell>
      <Cell
        label="PNL"
        note={
          known(pnl) && pctText ? <span className={cn("tabular-nums", tone(pnl))}> {pctText}</span> : undefined
        }
        className={tone(pnl)}
      >
        {signedUsd(pnl)}
      </Cell>
      <Cell label="Liq.">{price(p.liquidationPx)}</Cell>
      {/* What a trader reads first ends here; the three after it are the
          ones that scroll at the 541px middle column. */}
      <Cell label="Value">{usd(value)}</Cell>
      {/* Size after Value: at the narrow middle column the line shows
          Position, Entry, Mark, PNL, Liq. and Value before it scrolls. */}
      <Cell label="Size">{abs.toLocaleString("en-US", { maximumFractionDigits: 8 })}</Cell>
      <Cell
        label="Margin"
        note={leverage ? <span className="tabular-nums text-[#c9d1c9]"> {leverage}</span> : undefined}
      >
        {usd(p.marginUsed)}
      </Cell>
      <Cell label="Funding" className={tone(funding)}>
        {signedUsd(funding)}
      </Cell>
    </dl>
  );
}

export function PositionStrip({
  testnet,
  coin,
  liveMark,
  className,
}: {
  testnet: Testnet;
  /** The market on screen: the one `liveMark` belongs to. */
  coin: string | null;
  /** That market's live mark from the tab's single price feed; null until it
   *  has spoken. */
  liveMark: number | null;
  className?: string;
}) {
  const { state, closeAll } = testnet;
  const [armed, setArmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // State lands too late to stop a second press that is already queued, so
  // the lock is a ref set synchronously in the handler (as in the ticket).
  const sendLock = useRef(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rearmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (armTimer.current) clearTimeout(armTimer.current);
      if (rearmTimer.current) clearTimeout(rearmTimer.current);
    },
    []
  );

  const disarm = () => {
    if (armTimer.current) clearTimeout(armTimer.current);
    armTimer.current = null;
    setArmed(false);
  };

  const positions = state.account?.positions ?? [];
  // WHAT the second press would close. The component stays mounted while it
  // renders nothing, so `armed` and `failure` would otherwise outlive the
  // positions they were about: a strip that vanished for one failed poll
  // would come back still saying "Confirm close", a fill in another market
  // would be closed by a press armed before it was on screen, and an old
  // "Close failed" would sit beside a later, unrelated position. So any
  // change in the set of positions (or losing the state) disarms, and going
  // flat drops the failure. Done while rendering, not in an effect, so no
  // frame is painted with the stale button. A pending arm timer is left to
  // run out: all it does is disarm, and arming again replaces it.
  const signature = state.account ? positions.map((p) => `${p.coin}:${p.size}`).join("|") : "unavailable";
  const [seenSignature, setSeenSignature] = useState(signature);
  if (signature !== seenSignature) {
    setSeenSignature(signature);
    if (armed) setArmed(false);
    if (failure && signature === "") setFailure(null);
  }
  // Flat, or no readable testnet state: nothing at all.
  if (!state.account || positions.length === 0) return null;

  // A halt does NOT disable this: closing only takes risk off.
  const canClose = state.enabled;
  const busy = sending || cooling;

  const press = async () => {
    if (sendLock.current || !canClose) return;
    if (!armed) {
      // First press: arm only. Nothing is sent.
      setFailure(null);
      setArmed(true);
      if (armTimer.current) clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => {
        armTimer.current = null;
        setArmed(false);
      }, ARMED_MS);
      return;
    }
    disarm();
    sendLock.current = true;
    setSending(true);
    try {
      const r = await closeAll();
      setFailure(r.ok ? null : `Close failed: ${withoutVenueName(r.error ?? "no reason given")}`);
    } catch {
      // No answer either way, so "failed" would be a guess.
      setFailure("No reply from Sigma");
    } finally {
      setSending(false);
      setCooling(true);
      rearmTimer.current = setTimeout(() => {
        rearmTimer.current = null;
        sendLock.current = false;
        setCooling(false);
      }, REARM_MS);
    }
  };

  return (
    <section
      aria-label="Open positions"
      data-position-strip
      className={cn(CARD, "min-w-0 animate-sigma-overlay-in overflow-hidden", className)}
    >
      {/* The card's own scroller: the line is as wide as its figures need
          and scrolls here, never in the page. */}
      <div className="overflow-x-auto overscroll-x-contain [scrollbar-width:thin]">
        <div className="flex w-max min-w-full items-stretch">
          {/* Room to read (founder, 2026-11-22): wider column gaps so Entry,
              Mark, PNL, Liq. and Value never touch, more padding round the
              line, and between two positions a hairline with space either
              side of it. */}
          <div className="grid flex-1 grid-cols-[repeat(9,max-content)] items-center gap-x-4 gap-y-2.5 whitespace-nowrap py-3 pl-4 pr-3">
            {positions.map((p, i) => (
              <Fragment key={p.coin}>
                {i > 0 && <div aria-hidden className="col-span-full h-px bg-[#232723]" />}
                <PositionLine p={p} liveMark={p.coin === coin ? liveMark : null} />
              </Fragment>
            ))}
          </div>
          {/* Pinned to the card's right edge with the card's colour behind
              it, so figures scroll under it and not through it. */}
          <div className="sticky right-0 flex shrink-0 items-center gap-2 border-l border-[#232723] bg-[#151815] px-3">
            {/* From `sm` up the result sits here, over the figures' right
                end. On a phone that would leave no figures on screen, so
                there it is the line under the strip instead (below). */}
            {failure && (
              <span
                role="alert"
                title={failure}
                className="hidden max-w-[min(240px,30vw)] truncate text-[11px] font-semibold text-[#fb7185] sm:block"
              >
                {failure}
              </span>
            )}
            <button
              type="button"
              disabled={!canClose || busy}
              // Only single, separate presses count: `detail` > 1 is the tail
              // of a double click, which must neither arm nor confirm (a
              // keyboard press reports 0 and goes through).
              onClick={(e) => {
                if (e.detail > 1) return;
                void press();
              }}
              // A held key auto-repeats; a repeat must not be the second press.
              onKeyDown={(e) => {
                if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
                if (e.key === "Escape" && armed) {
                  e.stopPropagation();
                  disarm();
                }
              }}
              onBlur={() => {
                if (armed) disarm();
              }}
              data-close-all
              data-armed={armed || undefined}
              className={cn(
                // One fixed width for all three labels: the button must not move
                // under the pointer between the first press and the second.
                "h-7 w-[86px] shrink-0 rounded-lg border text-[11px] font-bold transition",
                FOCUS_RING,
                !canClose || busy
                  ? "border-[#232723] bg-[#1e221e] text-[#8b938b]"
                  : armed
                    ? "border-[#fb7185] bg-[#fb7185]/10 text-[#fb7185]"
                    : "border-[#232723] bg-[#1e221e] text-[#c9d1c9] hover:border-white/20 hover:text-white"
              )}
            >
              {sending ? "Closing…" : armed ? "Confirm close" : "Close All"}
            </button>
          </div>
        </div>
      </div>
      {failure && (
        <p
          role="alert"
          className="border-t border-[#232723] px-3 py-1.5 text-[11px] font-semibold text-[#fb7185] sm:hidden"
        >
          {failure}
        </p>
      )}
    </section>
  );
}
