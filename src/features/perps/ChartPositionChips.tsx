"use client";
// The chart's two POSITION CHIPS, right of the P&L chip on the chart's corner
// row (founder, 2026-11-23). Context-aware like the P&L: drawn ONLY while the
// market on screen has an open (non-zero) position; flat there, nothing.
//   - TP / SL: a button with the position's current levels and a pencil.
//     It opens a small editor under the chip — the SAME editor as the
//     position card's (TpslEditor: one validation, one save, one wording).
//     Not openable while trading is off or halted, as the card's pencil.
//   - CLOSE: an X, square at rest, that widens to "Close trade" on hover and
//     keyboard focus. Close All's two-press pattern: the first press arms
//     (Place Order's green, "Confirm close", auto-disarm after ARMED_MS), the
//     second sends a close for THIS market only (reduce-only, size and side
//     read at send time). Works while halted — a close only takes risk off.
// Both go through the ONE send lock every position control shares
// (sendGuard.ts). The chips' own height, border and backdrop are the P&L
// chip's. No captions, no helper text, and the venue is never named.
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Pencil, X } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { useChartRowRoom } from "@/features/max-ai/standalone/chartRowRoom";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { FOCUS_RING } from "./SidebarSection";
import { PLACE_ORDER_GREEN } from "./columnTheme";
import { ARMED_MS, currentTpsl, positionMark, tpslChipText } from "./PositionCards";
import { useSendGuard } from "./sendGuard";
import { TpslForm, TpslResultLine, useTpslEditor, withoutVenueName } from "./TpslEditor";
import { CHIPS_FIT_LEAST, closeChipKey, closeChipPress, nextChipsFit, type ChipsFit } from "./closeChip";
import type { Testnet, TestnetPosition } from "./useTestnet";

/** The chart row's chip shape (ChartPnlChip's), for a control. */
const CHIP =
  "flex h-7 items-center whitespace-nowrap rounded-lg border border-[#232723] bg-[#151815]/90 backdrop-blur-sm transition";
/** How long "Close failed" stays on the close chip. */
const FAILED_MS = 4000;

/** The width the two chips add to the corner row, with the gaps before them,
 *  until ChartStage has measured the row: TP / SL with two prices (~150px)
 *  and the square close chip (28px). */
export const CHART_POSITION_CHIPS_W = 4 + 150 + 4 + 28;

export function ChartPositionChips({
  testnet,
  coin,
  liveMark,
}: {
  testnet: Testnet;
  /** The market on screen. */
  coin: string | null;
  /** That market's live mark (the tab's single feed); null until it speaks. */
  liveMark: number | null;
}) {
  const position = coin ? (testnet.state.account?.positions.find((p) => p.coin === coin && p.size !== 0) ?? null) : null;
  if (!coin || !position) return null;
  // Keyed by market: a market change starts both chips fresh (disarmed,
  // editor closed).
  return <Chips key={coin} p={position} testnet={testnet} liveMark={liveMark} />;
}

function Chips({ p, testnet, liveMark }: { p: TestnetPosition; testnet: Testnet; liveMark: number | null }) {
  // The row (ChartStage) is capped short of the price scale; the slot it
  // gives this group and the P&L chip is whatever the cap leaves. Nothing
  // here may lay out past it: the group never shrinks below its content and,
  // instead, steps down (nextChipsFit) — before paint — until the slot
  // holds it. The P&L's label gives way first on its own (it truncates).
  const groupRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<ChipsFit>(0);
  const text = tpslChipText(currentTpsl(testnet.state.account?.orders ?? [], p));
  // Start again from "everything" whenever the room can have changed: the
  // chart stage resized, the TP / SL figures changed, or the row's own chrome
  // after this group came or went (the liquidation-label pin).
  const room = useChartRowRoom();
  const [seen, setSeen] = useState({ text, room });
  if (text !== seen.text || room !== seen.room) {
    setSeen({ text, room });
    setFit(0);
  }
  useEffect(() => {
    const slot = groupRef.current?.parentElement;
    const stage = slot?.parentElement?.parentElement;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setFit(0));
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);
  // Runs after every render (the P&L beside it ticks with the price): one
  // step down per pass while the slot overflows, all before the frame paints.
  // Bounded: it only ever steps down, and stops at the last level.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately after every render
  useLayoutEffect(() => {
    const slot = groupRef.current?.parentElement;
    if (!slot) return;
    const next = nextChipsFit(fit, slot.scrollWidth > slot.clientWidth + 0.5);
    if (next !== fit) setFit(next);
  });
  return (
    <div
      ref={groupRef}
      data-chart-position-chips
      data-fit={fit}
      className={cn("pointer-events-auto ml-1 shrink-0 items-start gap-1", fit === CHIPS_FIT_LEAST ? "hidden" : "flex")}
    >
      {fit !== CHIPS_FIT_LEAST && (
        <>
          <TpslChip p={p} testnet={testnet} liveMark={liveMark} fit={fit} />
          <CloseChip p={p} testnet={testnet} />
        </>
      )}
    </div>
  );
}

function TpslChip({
  p,
  testnet,
  liveMark,
  fit,
}: {
  p: TestnetPosition;
  testnet: Testnet;
  liveMark: number | null;
  fit: ChipsFit;
}) {
  const guard = useSendGuard();
  const levels = currentTpsl(testnet.state.account?.orders ?? [], p);
  const mark = positionMark(p, liveMark);
  const editor = useTpslEditor({ p, mark, levels, testnet, guard, owner: `chip-tpsl:${p.coin}` });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // Open while editing, and after a refusal (so its reason is read); a
  // success closes it — the new levels show on the chip at the next poll.
  const open = editor.editing || editor.result?.ok === false;
  const dismiss = (refocus: boolean) => {
    if (editor.sending) return;
    editor.setEditing(false);
    editor.setResult(null);
    if (refocus) buttonRef.current?.focus();
  };
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  // An outside press closes it. Escape and focus leaving are handled on the
  // chip's own wrapper (below): an Escape meant for another control on the
  // page is never taken, and focus is never pulled back from elsewhere.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) dismissRef.current(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (open && e.key === "Escape") {
      e.stopPropagation();
      dismiss(true);
    }
  };
  // Tabbing (or any focus move) out of the chip and its editor closes it.
  // A null target (a press on the editor's own padding, the window losing
  // focus) is not "leaving": the outside-press handler covers real exits.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    const to = e.relatedTarget as Node | null;
    if (open && to && !e.currentTarget.contains(to)) dismiss(false);
  };
  // Trading lost while open: nothing here can be saved, so it closes.
  if (editor.editing && !editor.canEdit) editor.setEditing(false);

  const text = tpslChipText(levels);
  return (
    <div ref={wrapRef} onKeyDown={onKeyDown} onBlur={onBlur} className="relative flex shrink-0">
      <button
        ref={buttonRef}
        type="button"
        disabled={!editor.canEdit}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Edit ${p.coin} take profit and stop loss, now ${text === "—" ? "none" : text}`}
        title={`TP/SL ${text}`}
        onClick={() => (open ? dismiss(false) : editor.open())}
        data-chart-tpsl
        className={cn(
          CHIP,
          "shrink-0 gap-1.5 disabled:cursor-default",
          fit >= 2 ? "w-7 justify-center px-0" : "px-2",
          FOCUS_RING,
          editor.canEdit ? "hover:border-[#3a403a]" : "opacity-60"
        )}
      >
        {fit < 2 && <span className={cn(MICRO, "shrink-0")}>TP/SL</span>}
        {fit < 1 && <span className="shrink-0 text-[12px] font-bold leading-4 tabular-nums text-white">{text}</span>}
        <Pencil className="h-3 w-3 shrink-0 text-[#8b938b]" aria-hidden />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={`${p.coin} take profit and stop loss`}
          data-chart-tpsl-editor
          className={cn(
            CARD,
            "absolute right-0 top-full z-30 mt-1 w-[264px] select-text p-3 shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
          )}
        >
          {editor.editing && <TpslForm editor={editor} onCancel={() => dismiss(true)} autoFocus />}
          <TpslResultLine result={editor.result} className={editor.editing ? "mt-2" : undefined} />
        </div>
      )}
    </div>
  );
}

function CloseChip({ p, testnet }: { p: TestnetPosition; testnet: Testnet }) {
  const { state, close } = testnet;
  const guard = useSendGuard();
  const owner = `chip-close:${p.coin}`;
  const [armed, setArmed] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (armTimer.current) clearTimeout(armTimer.current);
      if (failTimer.current) clearTimeout(failTimer.current);
    },
    []
  );
  const disarm = () => {
    if (armTimer.current) clearTimeout(armTimer.current);
    armTimer.current = null;
    setArmed(false);
  };

  // WHAT the second press would close: this market's position at this size.
  // Any change disarms — while rendering, so no frame shows a stale armed
  // chip (PositionCards does the same for Close All).
  const key = closeChipKey(p.coin, p.size);
  const [seenKey, setSeenKey] = useState(key);
  if (key !== seenKey) {
    setSeenKey(key);
    if (armed) setArmed(false);
  }
  // A halt does NOT disable this (a close only takes risk off); trading not
  // enabled does, and a disabled chip is never drawn armed.
  const canClose = state.enabled;
  if (armed && !canClose) setArmed(false);
  const sending = guard.owner === owner;

  const press = async (detail: number) => {
    const step = closeChipPress({ armed, locked: guard.locked(), canClose, detail });
    if (step === "drop") return;
    if (step === "arm") {
      // First press: arm only. Nothing is sent.
      if (failTimer.current) clearTimeout(failTimer.current);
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
    await guard.run(owner, async () => {
      let why: string | null = null;
      try {
        const r = await close(p.coin);
        if (!r.ok) why = withoutVenueName(r.error ?? "no reason given");
      } catch {
        // No answer either way, so "failed" would be a guess.
        why = "No reply from Sigma";
      }
      if (why) {
        setFailure(why);
        if (failTimer.current) clearTimeout(failTimer.current);
        failTimer.current = setTimeout(() => {
          failTimer.current = null;
          setFailure(null);
        }, FAILED_MS);
      }
    });
  };

  const word = sending ? "Closing…" : armed ? "Confirm close" : failure ? "Close failed" : "Close trade";
  // The words are always shown except at rest, where hover / keyboard focus
  // reveals them.
  const shown = sending || armed || !!failure;
  const label = failure
    ? `Close failed: ${failure}`
    : armed
      ? `Confirm close of the ${p.coin} position, press again to close`
      : `Close the ${p.coin} position`;
  return (
    // The row lays out a fixed 28px square for this chip, whatever it says.
    // The button inside is pinned to the square's right edge and its words
    // (hover, focus, armed, failed) grow LEFTWARD over the TP/SL chip as an
    // overlay: the row's width never changes, so revealing "Close trade"
    // cannot make the row overflow and step the chips down (it did: a hover
    // at a narrow width hid the whole group until the window resized).
    <div className="relative h-7 w-7 shrink-0">
    <button
      type="button"
      disabled={!canClose || guard.busy}
      aria-label={label}
      title={failure ? `Close failed: ${failure}` : undefined}
      // Only single, separate presses count (closeChipPress): a double
      // click's tail neither arms nor confirms; a keyboard press reports 0.
      onClick={(e) => void press(e.detail)}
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
      data-chart-close
      data-armed={armed || undefined}
      className={cn(
        CHIP,
        "group absolute right-0 top-0 z-10 px-[7px] text-[11px] font-bold disabled:cursor-default",
        FOCUS_RING,
        // Disabled first: a disabled chip is never drawn armed.
        !canClose
          ? "text-[#646c64]"
          : armed
            ? cn("border-transparent", PLACE_ORDER_GREEN)
            : failure
              ? "text-[#fb7185]"
              : guard.busy
                ? "text-[#8b938b]"
                : "text-[#c9d1c9] hover:border-[#3a403a] hover:text-white"
      )}
    >
      <X className="h-3 w-3 shrink-0" aria-hidden strokeWidth={2.75} />
      <span
        aria-hidden
        className={cn(
          "overflow-hidden transition-[max-width,margin] duration-150",
          shown
            ? "ml-1.5 max-w-[96px]"
            : "ml-0 max-w-0 group-hover:ml-1.5 group-hover:max-w-[96px] group-focus-visible:ml-1.5 group-focus-visible:max-w-[96px]"
        )}
      >
        {word}
      </span>
    </button>
    </div>
  );
}
