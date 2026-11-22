"use client";
// The open positions: a COLLAPSED SECTION at the bottom of the middle column,
// under the chart, that works like the right column's Max AI Signals card
// (founder, 2026-11-22: "Positions should work like Max AI Signals ... Chart
// never shrinks, positions never squish it"). The HEADER BOX — "Positions"
// and the count (the show/hide button), Close All, the chevron — is the last
// thing in the column, on the shared baseline. It is CLOSED until the reader
// opens it, and the choice is remembered (POSITIONS_OPEN_KEY). The BODY,
// ONE CARD PER POSITION, hangs under the header: from `lg` it takes no height
// in the column and extends DOWNWARD past the baseline, and the column
// scrolls to it (PerpsTab, `data-perps-middle`) — so opening it moves
// nothing above. Under `lg` header and cards are in the flow. Each card is
// two rows of label-over-value cells:
//   1. Market (coin, LONG / SHORT, leverage tag) · Size · Position value ·
//      Entry · Mark
//   2. PNL · ROE · Liq. price · Margin · Funding · TP / SL
// The cells WRAP where the column is narrow — no sideways scrolling, nothing
// cut. It renders NOTHING — no header, no body — while the account is flat
// or could not be read, and the chart then has the column to the baseline.
// Every figure is the venue's own; the only thing worked out here is the
// SELECTED market's mark, value, PNL and ROE, which follow the tab's single
// live price (handed in — this file must never open a subscription of its
// own). Unknown is "—", never a made-up number.
// TWO CONTROLS SEND:
//   - CLOSE ALL takes two separate presses (the first only arms it) and
//     carries the same guards as the ticket's Trade: a synchronous lock while
//     the request is out, a short cool-down after the reply, burst clicks and
//     key auto-repeat dropped. It sends no size, side or market — the
//     positions are read at send time and closed reduce-only
//     (hl/exec.ts closeAllPositions).
//   - A card's TP / SL Save, with the same guards. It sends the market, the
//     two prices and the ids of the triggers the card showed (only those are
//     replaced); the position's size and side are read at send time and the
//     levels are placed reduce-only for the whole position
//     (hl/exec.ts setPositionTpsl).
//   ONE LOCK for the whole section: while Close All or any card's Save is out
//   (or cooling), every other send here is dropped, so a Save can never race
//   a Close All into placing levels for a position that just went flat.
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import { COLUMN_BUTTON, COLUMN_INPUT, FOCUS_RING, SECTION_TITLE, usePersistedOpen } from "./SidebarSection";
import { COLUMN_WELL, PLACE_ORDER_GREEN } from "./columnTheme";
import type { Testnet, TestnetAccount, TestnetPosition, TpslLevels } from "./useTestnet";

/** How long an armed Close All waits for its second press. */
const ARMED_MS = 4000;
/** The lock outlives the reply by this long, as Trade's does (PerpsTicket
 *  REARM_MS): the tail of a late double press must not send a second time. */
const REARM_MS = 800;
/** How long "TP/SL set." stays on a card. A refusal stays until the next try. */
const DONE_MS = 4000;
/** A level further than this from the mark is a typing slip (the core's own
 *  MAX_TPSL_DISTANCE, hl/exec.ts, which refuses it again at send time). */
const MAX_TPSL_DISTANCE = 0.9;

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
    : "—";
/** Entry, mark, liquidation and trigger prices. From $10,000 up the cents
 *  are dropped: they are under a thousandth of a percent of the price there. */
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

/** A trigger price as the TP / SL cell writes it: the price, no "$". */
const bare = (n: number) => price(n).replace(/^\$/, "");

/** A level as the text a field holds: plain decimals, never an exponent. */
const levelText = (n: number | null) => (known(n) && n > 0 ? n.toFixed(8).replace(/\.?0+$/, "") : "");
const digitsAndPoint = (raw: string) => raw.replace(/[^0-9.]/g, "");

type Order = TestnetAccount["orders"][number];

/** The position's current Take Profit and Stop Loss, read from the open
 *  orders: triggers on its market, reduce-only, on the side that closes it —
 *  the same set the core replaces (hl/exec.ts positionTriggers). Where more
 *  than one of a kind rests, the position-level one is shown, then the
 *  newest, and `more` counts the others so none is hidden. `ids` is every
 *  one shown or counted: a Save replaces exactly those. */
export function currentTpsl(
  orders: readonly Order[],
  p: TestnetPosition
): { tp: number | null; sl: number | null; moreTp: number; moreSl: number; ids: number[] } {
  const closeSide = p.size > 0 ? "sell" : "buy";
  const mine = orders.filter((o) => o.coin === p.coin && o.trigger && o.reduceOnly === true && o.side === closeSide);
  const pick = (kind: "tp" | "sl") => {
    const of = mine.filter((o) => o.trigger?.kind === kind);
    of.sort((a, b) => Number(b.positionTpsl === true) - Number(a.positionTpsl === true) || b.at - a.at);
    return { price: of[0]?.trigger?.price ?? null, more: Math.max(0, of.length - 1) };
  };
  const tp = pick("tp");
  const sl = pick("sl");
  return { tp: tp.price, sl: sl.price, moreTp: tp.more, moreSl: sl.more, ids: mine.map((o) => o.oid) };
}

/** What is wrong with one typed level, or null when it can stand (or is
 *  empty: an empty field means none). Same rules as the core: a number above
 *  zero, Take Profit above / Stop Loss below the mark for a long (reversed
 *  for a short), and not absurdly far. */
function levelProblem(kind: "tp" | "sl", text: string, long: boolean, mark: number | null): string | null {
  if (text.trim() === "") return null;
  const name = kind === "tp" ? "Take Profit" : "Stop Loss";
  const n = Number(text);
  if (!Number.isFinite(n) || !(n > 0)) return `${name} must be a price above zero.`;
  if (!known(mark) || !(mark > 0)) return "No mark price yet.";
  const above = (kind === "tp") === long;
  if (above ? !(n > mark) : !(n < mark)) {
    return `${name} must be ${above ? "above" : "below"} the mark for a ${long ? "long" : "short"}.`;
  }
  if (Math.abs(n - mark) / mark > MAX_TPSL_DISTANCE) return `${name} is too far from the mark.`;
  return null;
}

/** The guard shared by EVERY send on this block — Close All and each card's
 *  Save hold the same lock: a ref set synchronously (state lands too late to
 *  stop a queued second press), held for REARM_MS after the reply. `owner`
 *  says which control the send in flight belongs to. */
function useSendGuard() {
  const lock = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [cooling, setCooling] = useState(false);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  /** Runs `fn` unless a send is out or cooling; false when it was dropped. */
  const run = async (who: string, fn: () => Promise<void>): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true;
    setOwner(who);
    try {
      await fn();
    } finally {
      setOwner(null);
      setCooling(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        lock.current = false;
        setCooling(false);
      }, REARM_MS);
    }
    return true;
  };
  return { run, owner, busy: owner !== null || cooling, locked: () => lock.current };
}
type SendGuard = ReturnType<typeof useSendGuard>;
/** The Close All button's name in the shared guard (cards use their coin, and no market name has a space). */
const CLOSE_ALL = "close all";

/** One label-over-value cell. As wide as its own label and figure (never
 *  narrower, so nothing is cut), growing to share the row; a row whose cells
 *  do not fit the card wraps onto a second line instead of scrolling. */
function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="flex-[1_0_auto]">
      <dt className={MICRO}>{label}</dt>
      <dd className={cn("mt-0.5 whitespace-nowrap text-[11px] font-bold leading-4 tabular-nums text-white", className)}>
        {children}
      </dd>
    </div>
  );
}

function PositionCard({
  p,
  liveMark,
  testnet,
  guard,
}: {
  p: TestnetPosition;
  liveMark: number | null;
  testnet: Testnet;
  guard: SendGuard;
}) {
  const { state, setTpsl } = testnet;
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
  const roe = live != null && base > 0 && known(pnl) ? pnl / base : p.returnOnEquity;
  // The venue counts funding PAID as positive; from the holder's side a
  // payment is a minus.
  const funding = known(p.cumFundingSinceOpen) ? -p.cumFundingSinceOpen : null;
  const mode = p.leverage.type ? p.leverage.type.charAt(0).toUpperCase() + p.leverage.type.slice(1) : "";
  const leverage = p.leverage.value > 0 ? `${p.leverage.value}×${mode ? ` ${mode}` : ""}` : mode;

  const levels = currentTpsl(state.account?.orders ?? [], p);
  const levelsText = [
    levels.tp != null ? `TP ${bare(levels.tp)}${levels.moreTp ? ` +${levels.moreTp}` : ""}` : null,
    levels.sl != null ? `SL ${bare(levels.sl)}${levels.moreSl ? ` +${levels.moreSl}` : ""}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // ── TP / SL editor ────────────────────────────────────────────────────
  const [editing, setEditing] = useState(false);
  const [tpText, setTpText] = useState("");
  const [slText, setSlText] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (doneTimer.current) clearTimeout(doneTimer.current);
    },
    []
  );
  const sending = guard.owner === p.coin;
  // From `lg` the cards are reached by the middle column's own scroll
  // (PerpsTab, `data-perps-middle`), so an editor opened on a lower card is
  // brought into view rather than left under the column's bottom edge. Only
  // that scroller moves (scrollIntoView would scroll the page too, sliding
  // everything under the pointer); under `lg` the column does not scroll
  // and nothing is done here.
  const formRef = useRef<HTMLFormElement | null>(null);
  useEffect(() => {
    const form = formRef.current;
    const column = form?.closest<HTMLElement>("[data-perps-middle]");
    if (!editing || !form || !column || getComputedStyle(column).overflowY === "visible") return;
    const below = form.getBoundingClientRect().bottom - column.getBoundingClientRect().bottom;
    if (below > 0) column.scrollTop += below;
  }, [editing]);
  // Setting a stop is new orders, so a halt or a not-enabled account (the
  // tester's eligibility included) stops it, as it stops Trade.
  const canEdit = state.enabled && !state.halted;

  const tpProblem = levelProblem("tp", tpText, long, mark);
  const slProblem = levelProblem("sl", slText, long, mark);
  const problem = tpProblem ?? slProblem;

  const open = () => {
    setTpText(levelText(levels.tp));
    setSlText(levelText(levels.sl));
    setResult(null);
    setEditing(true);
  };

  const save = async () => {
    if (guard.locked() || !canEdit || problem) return;
    const want: TpslLevels = {
      takeProfit: tpText.trim() === "" ? null : Number(tpText),
      stopLoss: slText.trim() === "" ? null : Number(slText),
    };
    // What the card showed when Save was pressed: only these are replaced.
    const shown = levels.ids;
    if (doneTimer.current) clearTimeout(doneTimer.current);
    await guard.run(p.coin, async () => {
      try {
        const r = await setTpsl(p.coin, want, shown);
        const out = r.tpsl as
          | { cancelled?: number; set?: { kind: "tp" | "sl"; ok: boolean; error?: string }[]; cancelError?: string }
          | undefined;
        const placed = out?.set ?? [];
        const failed = placed.filter((x) => !x.ok);
        if (r.ok && failed.length === 0 && out?.cancelError) {
          // The new levels stand; an earlier one could not be removed.
          setResult({ ok: false, text: `Set. ${withoutVenueName(out.cancelError)}` });
          setEditing(false);
        } else if (r.ok && failed.length === 0) {
          setResult({
            ok: true,
            text: placed.length ? "TP/SL set." : (out?.cancelled ?? 0) > 0 ? "TP/SL removed." : "Nothing to change.",
          });
          setEditing(false);
          doneTimer.current = setTimeout(() => {
            doneTimer.current = null;
            setResult(null);
          }, DONE_MS);
        } else {
          const why = r.ok
            ? [
                ...failed.map((x) => `${x.kind === "tp" ? "Take Profit" : "Stop Loss"}: ${x.error ?? "not accepted"}`),
                ...(out?.cancelError ? [out.cancelError] : []),
              ].join(" ")
            : (r.error ?? "no reason given");
          setResult({ ok: false, text: `Not set: ${withoutVenueName(why)}` });
        }
      } catch {
        // No answer either way, so "not set" would be a guess.
        setResult({ ok: false, text: "No reply from Sigma" });
      }
    });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save();
  };
  // A held Enter auto-repeats; only the first press submits.
  const noRepeat = (e: KeyboardEvent) => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
    if (e.key === "Escape") {
      e.stopPropagation();
      setEditing(false);
    }
  };

  return (
    <article
      data-position-card={p.coin}
      aria-label={`${p.coin} ${long ? "long" : "short"}`}
      className={cn(COLUMN_WELL, "min-w-0 p-3")}
    >
      <dl className="flex flex-wrap gap-x-3 gap-y-2">
        <Cell label="Market">
          <span className="inline-flex items-center gap-1.5">
            <span>{p.coin}</span>
            <span className={cn("font-extrabold uppercase", long ? "text-[#4ade80]" : "text-[#fb7185]")}>
              {long ? "Long" : "Short"}
            </span>
            {leverage && (
              <span className="rounded border border-[#232723] bg-[#1e221e] px-1 text-[10px] font-bold leading-[14px] text-[#c9d1c9]">
                {leverage}
              </span>
            )}
          </span>
        </Cell>
        <Cell label="Size">
          {abs.toLocaleString("en-US", { maximumFractionDigits: 8 })} {p.coin}
        </Cell>
        <Cell label="Position value">{usd(value)}</Cell>
        <Cell label="Entry">{price(p.entryPx)}</Cell>
        <Cell label="Mark">{price(mark)}</Cell>
      </dl>
      <div aria-hidden className="my-2.5 h-px bg-[#232723]" />
      <dl className="flex flex-wrap gap-x-3 gap-y-2">
        <Cell label="PNL" className={tone(pnl)}>
          {signedUsd(pnl)}
        </Cell>
        <Cell label="ROE" className={tone(roe)}>
          {signedPct(roe)}
        </Cell>
        <Cell label="Liq. price">{price(p.liquidationPx)}</Cell>
        <Cell label="Margin">{usd(p.marginUsed)}</Cell>
        <Cell label="Funding" className={tone(funding)}>
          {signedUsd(funding)}
        </Cell>
        <Cell label="TP / SL">
          <span className="inline-flex items-center gap-1.5">
            <span data-tpsl-levels>{levelsText || "—"}</span>
            <button
              type="button"
              aria-label={`Edit ${p.coin} take profit and stop loss`}
              aria-expanded={editing}
              disabled={!canEdit}
              onClick={() => (editing ? setEditing(false) : open())}
              data-tpsl-edit
              className={cn(
                "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md",
                FOCUS_RING,
                canEdit ? COLUMN_BUTTON : "border border-[#232723] bg-[#1e221e] text-[#646c64]"
              )}
            >
              <Pencil className="h-3 w-3" aria-hidden />
            </button>
          </span>
        </Cell>
      </dl>

      {editing && (
        <form ref={formRef} onSubmit={onSubmit} data-tpsl-editor className="mt-3 flex flex-wrap items-end gap-2">
          <label className="block min-w-0 flex-[1_1_110px]">
            <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              Take Profit
            </span>
            <input
              inputMode="decimal"
              value={tpText}
              placeholder="—"
              aria-invalid={!!tpProblem || undefined}
              onChange={(e) => setTpText(digitsAndPoint(e.target.value))}
              onKeyDown={noRepeat}
              data-tpsl-tp
              className={cn(COLUMN_INPUT, "h-8", tpProblem && "border-[#fb7185]/70 focus:border-[#fb7185]")}
            />
          </label>
          <label className="block min-w-0 flex-[1_1_110px]">
            <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              Stop Loss
            </span>
            <input
              inputMode="decimal"
              value={slText}
              placeholder="—"
              aria-invalid={!!slProblem || undefined}
              onChange={(e) => setSlText(digitsAndPoint(e.target.value))}
              onKeyDown={noRepeat}
              data-tpsl-sl
              className={cn(COLUMN_INPUT, "h-8", slProblem && "border-[#fb7185]/70 focus:border-[#fb7185]")}
            />
          </label>
          <div className="flex shrink-0 gap-2">
            <button
              type="submit"
              disabled={!canEdit || guard.busy || !!problem}
              // Only single, separate presses count: `detail` > 1 is the tail
              // of a double click (a keyboard press reports 0).
              onClick={(e) => {
                if (e.detail > 1) e.preventDefault();
              }}
              data-tpsl-save
              className={cn(
                "h-8 w-[64px] rounded-lg border text-[11px] font-bold transition",
                FOCUS_RING,
                !canEdit || guard.busy || problem
                  ? "border-[#232723] bg-[#1e221e] text-[#8b938b]"
                  : "border-[#4ade80]/60 bg-[#4ade80]/10 text-[#4ade80] hover:border-[#4ade80]"
              )}
            >
              {sending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => setEditing(false)}
              className={cn("h-8 w-[64px] rounded-lg text-[11px] font-bold", FOCUS_RING, COLUMN_BUTTON)}
            >
              Cancel
            </button>
          </div>
          {problem && (
            <p role="alert" className="w-full text-[11px] font-semibold text-[#fb7185]">
              {problem}
            </p>
          )}
        </form>
      )}
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          data-tpsl-result
          className={cn("mt-2 text-[11px] font-semibold", result.ok ? "text-[#4ade80]" : "text-[#fb7185]")}
        >
          {result.text}
        </p>
      )}
    </article>
  );
}

/** Remembers whether the reader left the Positions section open. */
export const POSITIONS_OPEN_KEY = "sigma:perps:positions-open:v1";
/** The header box while the body hangs under it (SignalsCard's HEADER_JOINED):
 *  square bottom corners and a transparent bottom line, so the two read as one
 *  card and the header keeps its height when the section opens. */
const HEADER_JOINED = "rounded-b-none border-b-transparent";
/** The body box (SignalsCard's BODY_BOX): the card's frame without its top,
 *  pulled up over the header box's transparent line and 2px of its padding. */
const BODY_BOX = "relative -mt-[3px] min-w-0 rounded-b-2xl border border-t-0 border-[#232723] bg-[#151815] px-3 pb-3";

export function PositionCards({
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
  const [open, setOpen] = usePersistedOpen(POSITIONS_OPEN_KEY, false);
  const bodyId = useId();
  const [armed, setArmed] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const guard = useSendGuard();
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (armTimer.current) clearTimeout(armTimer.current);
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
  // positions they were about: a header that vanished for one failed poll
  // would come back still armed, a fill in another market would be closed
  // by a press armed before it was on screen, and an old "Close failed"
  // would sit beside a later, unrelated position. So any change in the set
  // of positions (or losing the state) disarms, and going flat drops the
  // failure. Done while rendering, not in an effect, so no frame is painted
  // with the stale button.
  const signature = state.account ? positions.map((p) => `${p.coin}:${p.size}`).join("|") : "unavailable";
  const [seenSignature, setSeenSignature] = useState(signature);
  if (signature !== seenSignature) {
    setSeenSignature(signature);
    if (armed) setArmed(false);
    if (failure && signature === "") setFailure(null);
  }
  // Trading lost while armed (the agent expired, the region fence refused):
  // the button is disabled, and a disabled button is never drawn armed.
  if (armed && !state.enabled) setArmed(false);
  // Flat, or no readable state: nothing at all.
  if (!state.account || positions.length === 0) return null;

  // A halt does NOT disable this: closing only takes risk off.
  const canClose = state.enabled;

  const press = async () => {
    if (guard.locked() || !canClose) return;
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
    await guard.run(CLOSE_ALL, async () => {
      try {
        const r = await closeAll();
        setFailure(r.ok ? null : `Close failed: ${withoutVenueName(r.error ?? "no reason given")}`);
      } catch {
        // No answer either way, so "failed" would be a guess.
        setFailure("No reply from Sigma");
      }
    });
  };

  return (
    <>
      {/* THE HEADER BOX: "Positions" and the count (that is the show/hide
          button, stretched over the whole line), Close All, the chevron —
          the Signals header's layout. `relative`: the containing block of
          the stretched press area. */}
      <section
        aria-label="Open positions"
        data-positions
        className={cn(CARD, "relative min-w-0 shrink-0 p-3", open && HEADER_JOINED, className)}
      >
        <div data-positions-header className="relative flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={open}
              // Only while the body exists (see SignalsCard).
              aria-controls={open ? bodyId : undefined}
              onClick={() => setOpen(!open)}
              data-positions-toggle
              className={cn(
                "flex w-full min-w-0 items-center gap-1.5 rounded-md text-left leading-[18px] after:absolute after:inset-0",
                FOCUS_RING
              )}
            >
              <span className={SECTION_TITLE}>Positions</span>
              <span className="text-[12px] font-bold tabular-nums text-[#8b938b]">{positions.length}</span>
            </button>
          </h2>
          {failure && (
            <span
              role="alert"
              className="relative z-10 min-w-0 shrink truncate text-right text-[11px] font-semibold text-[#fb7185]"
              title={failure}
            >
              {failure}
            </span>
          )}
          {/* CLOSE ALL: two separate presses. At rest the column's quiet
              charcoal button; the first press turns it Place Order's green
              (nothing is sent); the second sends. The label is "Close All"
              in every state — the armed state is in its name for a screen
              reader — and its box never changes size, so it cannot move
              under the pointer between the two presses. */}
          <button
            type="button"
            disabled={!canClose || guard.busy}
            aria-label={armed ? "Close All, press again to confirm" : undefined}
            // Only single, separate presses count: `detail` > 1 is the tail of
            // a double click, which must neither arm nor confirm (a keyboard
            // press reports 0 and goes through).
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
              // Drawn above the header's stretched toggle, so a press here is
              // Close All's alone. `-my-[5px]`: the header line stays 18px, the Signals header's.
              "relative z-10 -my-[5px] h-7 shrink-0 rounded-lg border px-3 text-[11px] font-bold transition disabled:cursor-default",
              FOCUS_RING,
              // Disabled first: a disabled button is never drawn armed.
              !canClose
                ? "border-[#232723] bg-[#1e221e] text-[#8b938b]"
                : armed
                  ? cn("border-transparent", PLACE_ORDER_GREEN)
                  : guard.busy
                    ? "border-[#232723] bg-[#1e221e] text-[#c9d1c9]"
                    : COLUMN_BUTTON
            )}
          >
            Close All
          </button>
          <ChevronDown
            size={14}
            aria-hidden
            className={cn("pointer-events-none shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
          />
        </div>
      </section>
      {/* What hangs under the header box (SignalsCard's arrangement). The
          negative margin cancels the column's gap, so closed it adds nothing
          and the header box's bottom edge is the column's. From `lg` it has
          NO HEIGHT in the column whatever it holds: the cards overflow it
          downward, past the baseline, where the column's own scroll reaches
          them — so the chart and the header do not move when it opens.
          Under `lg` it is in the flow, under the header. `data-positions-
          spacer` is the column's scroll-holding spacer (PerpsTab), always
          the last thing it scrolls. */}
      <div className="-mt-3 min-w-0 shrink-0 lg:h-0">
        {open && (
          <div id={bodyId} data-positions-body className={BODY_BOX}>
            <div data-position-list className="flex min-w-0 animate-sigma-overlay-in flex-col gap-2">
              {positions.map((p) => (
                <PositionCard
                  key={p.coin}
                  p={p}
                  liveMark={p.coin === coin ? liveMark : null}
                  testnet={testnet}
                  guard={guard}
                />
              ))}
            </div>
          </div>
        )}
        <div data-positions-spacer aria-hidden />
      </div>
    </>
  );
}
