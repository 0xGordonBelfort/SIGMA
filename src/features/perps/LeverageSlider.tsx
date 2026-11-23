"use client";
// The order ticket's leverage slider: 1× to the selected market's own maximum
// (never above MAX_LEVERAGE), with the chosen multiple on a pill that rides
// above the thumb.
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
//   • ITS HEIGHT IS THE SAME IN EVERY STATE: Trade sits below it, and nothing
//     above Trade may move while the user is acting (see PerpsTicket.tsx).
//     The result text takes the max tick's place instead of adding a line.
// It has nothing to do with trade(): it does not gate, delay or change an
// order, and an order's size in USD is the same at any leverage.
// The <input type="range"> is the real control (keyboard, pointer, assistive
// technology) and is transparent; the track, fill, thumb and pill are drawn
// over it so the look is the house one in every browser.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/features/max-ai/host";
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

/** TIERED WEIGHT (founder, 2026-11-23). Below 10× the slider is neutral
 *  charcoal; from 10× the value turns green and steps up in size, and above
 *  10× it stays green and keeps growing until 40×. The value is the slider's
 *  most prominent element at every tier (12px against the 10px label and
 *  ticks). Only the NUMBER grows: the pill is one fixed box sized for the
 *  largest, so the slider's height and the pill's footprint never change. */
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
  /** The selected market's own maximum (the title row's "Up to N×"). */
  maxLeverage: number;
  testnet: Testnet;
  className?: string;
}) {
  const id = useId();
  const cap = Math.max(1, Math.min(Math.floor(maxLeverage) || 1, MAX_LEVERAGE));
  const clamp = useCallback((n: number) => Math.min(cap, Math.max(1, Math.round(n))), [cap]);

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

  const pct = cap > 1 ? (value - 1) / (cap - 1) : 0;
  // Where the native thumb's centre is: it travels the track's width less
  // its own, so the drawing and the pointer agree at both ends.
  // Execution is on, or not yet known to be off, and the number on screen is
  // neither the account's nor the user's choice: it is drawn as not known.
  const unsure = flagged && (!loaded || enabled) && !sure;
  const centre = `calc(${THUMB_PX / 2}px + ${pct} * (100% - ${THUMB_PX}px))`;
  // While the number is not known it is drawn as before: grey, "—".
  const tier = leverageTier(value);
  const green = !unsure && tier.green;

  return (
    <div data-leverage-slider className={cn("min-w-0", className)}>
      <label
        htmlFor={id}
        className="block truncate text-[10px] font-bold uppercase tracking-wide text-[#8b938b] lg:[@media(max-height:860px)]:leading-3"
      >
        Leverage
      </label>
      {/* Pill row (16px), a 2px gap, thumb row (16px). The input covers both,
          so the whole 34px is the target. */}
      <div className="relative mt-1 h-[34px] lg:[@media(max-height:860px)]:mt-0.5">
        <input
          ref={inputRef}
          id={id}
          type="range"
          min={1}
          max={cap}
          step={1}
          value={value}
          aria-valuetext={unsure ? "not known" : `${value} time${value === 1 ? "" : "s"}`}
          onChange={(e) => {
            const v = clamp(Number(e.target.value));
            touched.current = true;
            // Any account read still out is older than this choice.
            wireFor(coin).epoch += 1;
            setSure(true);
            // A send waiting on the previous release must not fire with a
            // value the user is still moving; the next release re-arms it.
            if (debounce.current) {
              clearTimeout(debounce.current);
              debounce.current = null;
            }
            show(v);
            remember(coin, v);
          }}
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
          className="peer absolute inset-0 m-0 h-full w-full cursor-pointer touch-pan-y appearance-none bg-transparent opacity-0 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-[6px] h-1 rounded-full bg-[#232723]"
        />
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute bottom-[6px] left-0 h-1 rounded-full",
            unsure ? "bg-[#8b938b]" : green ? "bg-[#4ade80]" : "bg-[#4a524a]"
          )}
          style={{ width: centre }}
        />
        <span
          aria-hidden
          data-leverage-thumb
          className={cn(
            "pointer-events-none absolute bottom-0 h-4 w-4 -translate-x-1/2 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white",
            unsure ? "bg-[#8b938b]" : green ? "bg-[#4ade80]" : "bg-[#c9d1c9]"
          )}
          style={{ left: centre }}
        />
        {/* The selected multiple, riding above the thumb: the slider's most
            prominent element, weighted by tier (leverageTier). One fixed box
            (sized for "40×" at its largest), held inside the track's ends, so
            it never pokes out of the card and never changes the row's height.
            Hidden from assistive technology: the input's value text says it. */}
        <span
          aria-hidden
          data-leverage-label
          data-leverage-tier={unsure ? "unknown" : green ? "green" : "neutral"}
          className={cn(
            "pointer-events-none absolute top-0 flex h-4 w-10 -translate-x-1/2 items-center justify-center rounded-md border font-extrabold leading-none tabular-nums transition-[font-size,color] duration-150",
            green ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-[#4ade80]" : "border-[#232723] bg-[#1e221e] text-[#c9d1c9]"
          )}
          style={{ left: `clamp(20px, ${centre}, calc(100% - 20px))`, fontSize: `${unsure ? 12 : tier.fontPx}px` }}
        >
          {unsure ? "—" : `${value}×`}
        </span>
      </div>
      <div className="mt-0.5 flex h-4 items-center justify-between gap-2 text-[10px] font-semibold leading-4 tabular-nums text-[#8b938b] lg:[@media(max-height:860px)]:h-3 lg:[@media(max-height:860px)]:leading-3">
        {/* A refusal gets the whole row (the min tick steps aside) so as much
            of the reason as fits is on screen, not only in the title. */}
        {!failure && <span className="shrink-0">1×</span>}
        {/* The max tick; for a moment after a refusal, the refusal instead —
            in the same row, so nothing under the slider moves. */}
        <span
          role="status"
          data-leverage-max
          title={failure ?? undefined}
          className={cn("min-w-0 truncate", failure && "text-[#fb7185]")}
        >
          {failure ?? `${cap}×`}
        </span>
      </div>
    </div>
  );
}
