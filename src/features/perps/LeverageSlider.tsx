"use client";
// The order ticket's leverage control: 1× to the selected market's own maximum
// (never above MAX_LEVERAGE).
// IT IS A DROPDOWN (the perps mockup's Round 7, item 2, built 2026-12-06; it
// was a slider always open above the order button from 2026-11-21). The
// label on the ticket shows the multiple in use, as in "10× Leverage".
// Pointing at it, focusing it or pressing it opens a panel with the slider
// and three quick picks — a quarter, a half and the whole of the market's
// top leverage (Round 16). The slider is the same real control it always
// was; a quick pick is the same change, released at once. The panel is an
// overlay: it takes no height on the ticket, so opening it moves nothing.
// IT OPENS ABOVE THE LABEL, over the margin fields — the mockup draws it
// under the label, over the order button. That one thing is not followed,
// on purpose: the panel closes when the pointer leaves it, and under the
// label its quick picks would sit a few pixels above the order button, so a
// pointer that slipped past a pick would press the button the panel had
// just uncovered. Above the label, a slip lands on a field (the rule the
// high-risk notice's panel already keeps: PerpsTicket.tsx).
// IT REALLY SETS THE ACCOUNT'S LEVERAGE for this market, on the test network,
// through testnet.setLeverage — and only there. What it must keep true:
//   • It never lies about the account. With execution on (or not yet known
//     to be off) the pill reads "—" and the thumb is grey until the account's
//     own leverage for this coin is known — an open position's, else the
//     venue's figure, read again on every status poll until it answers. The
//     default and the value stored for this coin are only ever shown as THE
//     value when execution is off, or once the user's own hand has chosen.
//   • A read never overwrites something newer than itself: every user change
//     and every send bumps a per-coin counter, and a reply that started
//     before the bump is dropped. The counter lives outside the component
//     because a send can outlive it (the ticket remounts per market).
//   • It sends ONLY after the user lets go: a pointer release, a key coming
//     up or the browser's own change-commit, then DEBOUNCE_MS of quiet. Never
//     per step of a drag, never on mount, never on a market switch (the
//     ticket remounts this component per market, and a remount sends nothing).
//   • One call at a time. A value chosen while a call is out is sent when
//     that call returns, and only the latest one.
//   • A refused change snaps the slider back to the last value that was not
//     an unsent change, and says why in the tick row for a moment. A change
//     with NO answer is not called refused: the account's figure becomes
//     unknown again and is re-read.
//   • With execution not enabled it still moves and is remembered, and
//     nothing is sent.
//   • ITS HEIGHT IS THE SAME IN EVERY STATE: the label is one line, the
//     panel is laid over the ticket, and a refusal takes the max tick's place
//     in the panel (and the label's tooltip) instead of adding a line.
// WHAT IT PUBLISHES (leverageStore.ts): the multiple it shows and whether
// that multiple is known. The ticket's amount is a margin, and the ticket
// turns it into a position size with this multiple (PerpsTicket.tsx,
// ticketSizeUsd) — so, since 2026-12-06, an order sized by its margin DOES
// follow the leverage; one sized by a quick-size chip does not. This file
// still never gates, delays or sends an order itself.
// The <input type="range"> is the real control (keyboard, pointer, assistive
// technology) and is transparent; the track, fill and thumb are drawn over
// it so the look is the house one in every browser.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { publishTicketLeverage } from "./leverageStore";
import { FOCUS_RING } from "./SidebarSection";
import { DEFAULT_LEVERAGE, MAX_LEVERAGE, type Testnet } from "./useTestnet";

/** `{ [coin]: multiple }`. Versioned so a later shape does not read this one. */
const LEVERAGE_KEY = "sigma:perps:leverage:v1";
/** Quiet time after a release before the value is sent: arrow-key steps and a
 *  quick second nudge collapse into one call. */
const DEBOUNCE_MS = 400;
/** How long a refusal stays in the max tick's place. */
const FAILURE_MS = 4000;
/** The drawn thumb, and the width the transparent native thumb is given so
 *  the pointer maps to the same place the drawing shows. */
const THUMB_PX = 16;

/** TIERED WEIGHT (founder, 2026-11-23). Below 10× the multiple is neutral;
 *  from 10× it is green, stepping up to 40×. Since the control became a
 *  dropdown (2026-12-06) the ticket's own label is green type at every
 *  multiple, as the mockup draws it, and the tier colours the multiple in
 *  the panel's heading; `fontPx` is the size the old pill grew to and is no
 *  longer drawn. */
export const LEVERAGE_GREEN_AT = 10;
export const LEVERAGE_FULL_AT = 40;
export function leverageTier(value: number): { green: boolean; fontPx: number } {
  if (!Number.isFinite(value) || value < LEVERAGE_GREEN_AT) return { green: false, fontPx: 12 };
  const t = Math.min(1, (value - LEVERAGE_GREEN_AT) / (LEVERAGE_FULL_AT - LEVERAGE_GREEN_AT));
  // 13px at 10×, rising to 15px at 40×, in half-pixel steps.
  return { green: true, fontPx: Math.round((13 + 2 * t) * 2) / 2 };
}

/** What is on the wire for one coin, shared by every mount of the slider:
 *  `out` counts sends that have not returned, `epoch` moves whenever what the
 *  account holds may have changed or the user has chosen something newer. */
const wires = new Map<string, { out: number; epoch: number }>();
function wireFor(coin: string) {
  let w = wires.get(coin);
  if (!w) {
    w = { out: 0, epoch: 0 };
    wires.set(coin, w);
  }
  return w;
}

/** Server and venue messages can name the venue; user-facing copy must not. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

function readStored(coin: string): number | null {
  try {
    const map = JSON.parse(window.localStorage.getItem(LEVERAGE_KEY) ?? "{}") as Record<string, unknown>;
    const v = map?.[coin];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  } catch {
    // Storage blocked or not JSON: there is simply nothing remembered.
    return null;
  }
}

function remember(coin: string, value: number) {
  try {
    let map: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(window.localStorage.getItem(LEVERAGE_KEY) ?? "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) map = parsed as Record<string, unknown>;
    } catch {
      // Not JSON: start the map again rather than fail to remember.
    }
    window.localStorage.setItem(LEVERAGE_KEY, JSON.stringify({ ...map, [coin]: value }));
  } catch {
    // Storage blocked: the slider still works for this view.
  }
}

export function LeverageSlider({
  coin,
  maxLeverage,
  testnet,
  className,
}: {
  coin: string;
  /** The selected market's own maximum (the header pair's top leverage). */
  maxLeverage: number;
  testnet: Testnet;
  className?: string;
}) {
  const id = useId();
  const panelId = useId();
  const cap = Math.max(1, Math.min(Math.floor(maxLeverage) || 1, MAX_LEVERAGE));
  const clamp = useCallback((n: number) => Math.min(cap, Math.max(1, Math.round(n))), [cap]);
  // The three quick picks: a quarter, a half and the whole of the market's
  // top leverage (the mockup's Round 16), each a whole multiple, none twice.
  const picks = Array.from(new Set([clamp(cap / 4), clamp(cap / 2), cap]));
  // THE PANEL IS OPEN while the pointer is on the control, while focus is in
  // it, or after a press on the label (pinned: a hover-only panel cannot be
  // reached on a touch screen). A press anywhere else, or Escape, closes it.
  const rootRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hover || focus || pinned;
  useEffect(() => {
    if (!pinned) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node | null)) return;
      setPinned(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [pinned]);

  // The first paint is the default on the server and the client alike; the
  // stored and the account's values arrive in effects.
  const [value, setValue] = useState(() => clamp(DEFAULT_LEVERAGE));
  const [failure, setFailure] = useState<string | null>(null);
  /** The shown value is the account's own, or the user's hand put it there.
   *  False is "a default or a remembered number the account may not hold". */
  const [sure, setSure] = useState(false);

  /** What the slider shows, readable from timers and replies. */
  const shown = useRef(value);
  /** The last value that was not an unsent change: where a refusal snaps to. */
  const settled = useRef(value);
  /** The account's leverage for this coin when it is known, else null. */
  const account = useRef<number | null>(null);
  /** The user has moved the slider and that move has not been dealt with. */
  const touched = useRef(false);
  /** Set synchronously, so a second commit cannot start beside the first. */
  const inFlight = useRef(false);
  /** An account read is out; a second one beside it would only race it. */
  const reading = useRef(false);
  /** A pointer is down on the slider: its value is not final yet. */
  const dragging = useRef(false);
  const alive = useRef(true);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // useTestnet hands back new functions each render; the latest is read from
  // here so a timer or a reply never calls a stale one.
  const testnetRef = useRef(testnet);
  useEffect(() => {
    testnetRef.current = testnet;
  });

  const show = useCallback((v: number) => {
    shown.current = v;
    setValue(v);
  }, []);
  /** Adopt a value that did not come from the user's hand. Dropped while the
   *  user has a move pending: their choice is newer than what was read. */
  const adopt = useCallback(
    (raw: number, fromAccount: boolean) => {
      if (touched.current || inFlight.current) return;
      const v = clamp(raw);
      settled.current = v;
      show(v);
      if (fromAccount) {
        account.current = v;
        setSure(true);
        remember(coin, v);
      }
    },
    [clamp, coin, show]
  );

  useEffect(() => {
    alive.current = true;
    const stored = readStored(coin);
    if (stored != null) adopt(stored, false);
    return () => {
      alive.current = false;
      if (debounce.current) clearTimeout(debounce.current);
      if (failureTimer.current) clearTimeout(failureTimer.current);
    };
  }, [coin, adopt]);

  // The account's own figure. An open position carries it in every status
  // reply. A flat account's has to be asked for, and one failed ask must not
  // leave the slider on a number the account does not hold: while it is
  // unknown it is asked again on every status poll (`testnet.state` is a new
  // object per poll), one read at a time.
  const { enabled, flagged, loaded } = testnet.state;
  const polled = testnet.state;
  const positionLeverage =
    testnet.state.account?.positions.find((p) => p.coin === coin)?.leverage.value ?? null;
  useEffect(() => {
    if (positionLeverage != null && positionLeverage > 0) adopt(positionLeverage, true);
  }, [positionLeverage, adopt]);
  const resync = useCallback(async () => {
    const w = wireFor(coin);
    // A send is out (possibly from a mount that is gone): what a read says
    // now may be the value from before it. The next poll asks again.
    if (reading.current || touched.current || inFlight.current || w.out > 0) return;
    const at = w.epoch;
    reading.current = true;
    let v: number | null = null;
    try {
      v = await testnetRef.current.readLeverage(coin);
    } finally {
      reading.current = false;
    }
    // Something newer than this read happened while it was out.
    if (!alive.current || w.epoch !== at) return;
    if (v != null && v > 0) adopt(v, true);
  }, [coin, adopt]);
  useEffect(() => {
    if (enabled && account.current == null) void resync();
  }, [enabled, polled, resync]);

  const fail = useCallback((text: string) => {
    setFailure(text);
    if (failureTimer.current) clearTimeout(failureTimer.current);
    failureTimer.current = setTimeout(() => {
      failureTimer.current = null;
      setFailure(null);
    }, FAILURE_MS);
  }, []);

  const commit = useCallback(async () => {
    debounce.current = null;
    // A call is out: when it returns it sees `touched` and sends the latest.
    if (!touched.current || inFlight.current || dragging.current) return;
    const t = testnetRef.current;
    const target = shown.current;
    touched.current = false;
    // Execution not enabled: the choice is kept locally and nothing is sent.
    // Already the account's value: there is nothing to change.
    if (!t.state.enabled || account.current === target) {
      settled.current = target;
      return;
    }
    const w = wireFor(coin);
    inFlight.current = true;
    w.out += 1;
    w.epoch += 1;
    let r: { ok: boolean; error?: string; unknown?: boolean } = { ok: false, unknown: true };
    try {
      r = await t.setLeverage(coin, target);
    } catch {
      // No answer either way: stays unknown.
    }
    inFlight.current = false;
    w.out -= 1;
    w.epoch += 1;
    if (!alive.current) return;
    if (r.ok) {
      account.current = target;
      settled.current = target;
    } else if (r.unknown) {
      // It may or may not have landed: neither the old figure nor the new
      // one can be called the account's until it is read again.
      account.current = null;
    }
    if (touched.current) {
      // The user moved on while this was out; that newer value is what
      // matters now. If its own release already came and went, send it.
      if (!debounce.current && !dragging.current) void commit();
      return;
    }
    if (r.ok) return;
    show(settled.current);
    remember(coin, settled.current);
    setSure(account.current != null);
    fail(r.unknown ? "No reply from Sigma" : `Not set: ${withoutVenueName(r.error ?? "no reason given")}`);
    // Even a plain refusal can come from a call whose fate the server could
    // not see (a timeout between it and the venue): show what the account says.
    void resync();
  }, [coin, fail, resync, show]);

  /** The user has finished a change (released, or a key came up). */
  const release = useCallback(() => {
    dragging.current = false;
    if (!touched.current) return;
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void commit(), DEBOUNCE_MS);
  }, [commit]);

  // The browser's own `change` fires once per committed change — a mouse let
  // go anywhere on the page, a touch lifted, a key step — which React's
  // onChange (the `input` event) does not tell apart from a drag in progress.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.addEventListener("change", release);
    return () => el.removeEventListener("change", release);
  }, [release]);

  /** A change by the user's hand: the slider's own, or a quick pick. */
  const choose = useCallback(
    (v: number) => {
      touched.current = true;
      // Any account read still out is older than this choice.
      wireFor(coin).epoch += 1;
      setSure(true);
      // A send waiting on the previous release must not fire with a value
      // the user is still moving; the next release re-arms it.
      if (debounce.current) {
        clearTimeout(debounce.current);
        debounce.current = null;
      }
      show(v);
      remember(coin, v);
    },
    [coin, show]
  );

  const pct = cap > 1 ? (value - 1) / (cap - 1) : 0;
  // Where the native thumb's centre is: it travels the track's width less
  // its own, so the drawing and the pointer agree at both ends.
  // Execution is on, or not yet known to be off, and the number on screen is
  // neither the account's nor the user's choice: it is drawn as not known.
  const unsure = flagged && (!loaded || enabled) && !sure;
  const centre = `calc(${THUMB_PX / 2}px + ${pct} * (100% - ${THUMB_PX}px))`;
  const tier = leverageTier(value);
  const green = !unsure && tier.green;
  // What the ticket reads (leverageStore.ts). Before the paint, so the
  // ticket never draws a margin against the multiple of the frame before.
  useLayoutEffect(() => {
    publishTicketLeverage(coin, { value, known: !unsure });
  }, [coin, value, unsure]);

  return (
    <div
      ref={rootRef}
      data-leverage-slider
      className={cn("relative min-w-0", className)}
      // Mouse only: a touch also fires an enter, and opening there would
      // make the click that follows close it again.
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHover(true);
      }}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        setPinned(false);
        setHover(false);
        setFocus(false);
        (document.activeElement as HTMLElement | null)?.blur?.();
      }}
    >
      {/* The label on the ticket: the multiple in use, in green type. A
          refusal is in its tooltip as well as in the panel. */}
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        title={failure ?? undefined}
        onClick={() => setPinned((p) => !p)}
        className={cn(
          "flex h-6 items-center gap-1 rounded-md text-[12px] font-bold leading-[18px]",
          unsure ? "text-[#8b938b]" : "text-[#4ade80]",
          FOCUS_RING
        )}
      >
        <span data-leverage-label data-leverage-tier={unsure ? "unknown" : green ? "green" : "neutral"} className="tabular-nums">
          {unsure ? "—" : `${value}×`}
        </span>
        <span>Leverage</span>
        <ChevronDown size={12} aria-hidden className={cn("shrink-0 transition-transform duration-150", open && "rotate-180")} />
      </button>
      {/* The panel. Always in the tree (the slider's own state and its sends
          must not depend on it being open); not displayed while closed.
          Above the label (see the file's head). The padding, not a margin,
          is the gap to the label: the pointer crossing a margin would close
          it. */}
      <div id={panelId} data-leverage-panel className={cn("absolute bottom-full left-0 z-20 w-[294px] pb-1.5", !open && "hidden")}>
        <div
          role="group"
          aria-label="Leverage"
          className="rounded-xl border border-[#2c322c] bg-[#151815] px-3 pb-3 pt-2.5 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]"
        >
          <div className="grid h-5 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-[11px] font-semibold leading-[17px] tabular-nums text-[#8b938b]">
            {/* A refusal gets the row's two ends (the min tick steps aside)
                so as much of the reason as fits is on screen. */}
            <span>{failure ? "" : "1×"}</span>
            <label htmlFor={id} className="flex items-center gap-1.5">
              <span>Leverage</span>
              <span
                aria-hidden
                className={cn(
                  "flex h-[18px] items-center rounded px-1.5 font-bold leading-none",
                  green ? "bg-[#4ade80]/10 text-[#4ade80]" : "bg-[#1e221e] text-white"
                )}
              >
                {unsure ? "—" : `${value}×`}
              </span>
            </label>
            {/* The max tick; for a moment after a refusal, the refusal
                instead — in the same row, so nothing in the panel moves. */}
            <span
              role="status"
              data-leverage-max
              title={failure ?? undefined}
              className={cn("min-w-0 truncate text-right", failure && "text-[#fb7185]")}
            >
              {failure ?? `${cap}×`}
            </span>
          </div>
          <div className="relative mt-2 h-7 rounded-lg border border-[#232723] bg-[#1e221e]">
            <input
              ref={inputRef}
              id={id}
              type="range"
              min={1}
              max={cap}
              step={1}
              value={value}
              aria-valuetext={unsure ? "not known" : `${value} time${value === 1 ? "" : "s"}`}
              onChange={(e) => choose(clamp(Number(e.target.value)))}
              onPointerDown={() => {
                dragging.current = true;
                if (debounce.current) {
                  clearTimeout(debounce.current);
                  debounce.current = null;
                }
              }}
              onPointerUp={release}
              onPointerCancel={release}
              onKeyUp={release}
              onBlur={release}
              className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer touch-pan-y appearance-none bg-transparent opacity-0 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none"
            />
            <span
              aria-hidden
              className={cn("pointer-events-none absolute inset-y-0 left-0 rounded-l-[4px]", unsure ? "bg-white/[0.06]" : "bg-[#4ade80]/[0.14]")}
              style={{ width: centre }}
            />
            {[25, 50, 75].map((t) => (
              <span
                key={t}
                aria-hidden
                className="pointer-events-none absolute top-1/2 -mt-[3px] h-1.5 w-px bg-[#3a413a]"
                style={{ left: `${t}%` }}
              />
            ))}
            <span
              aria-hidden
              data-leverage-thumb
              className={cn(
                "pointer-events-none absolute top-[5px] -ml-0.5 h-4 w-1 rounded-sm peer-focus-visible:ring-2 peer-focus-visible:ring-white",
                unsure ? "bg-[#8b938b]" : "bg-[#4ade80]"
              )}
              style={{ left: centre }}
            />
          </div>
          <div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${picks.length}, minmax(0, 1fr))` }}>
            {picks.map((x) => {
              const on = !unsure && value === x;
              return (
                <button
                  key={x}
                  type="button"
                  aria-pressed={on}
                  // The slider's own change, released at once: the same send,
                  // after the same quiet time.
                  onClick={() => {
                    choose(x);
                    release();
                  }}
                  className={cn(
                    "h-7 rounded-lg text-[12px] font-bold tabular-nums transition-colors duration-150",
                    FOCUS_RING,
                    on ? "bg-[#2c322c] text-white" : "bg-[#1e221e] text-[#c9d1c9] hover:text-white"
                  )}
                >
                  {x}×
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
