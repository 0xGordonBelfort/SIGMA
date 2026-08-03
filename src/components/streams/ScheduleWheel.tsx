"use client";

/* ─────────────────────────────────────────────────────────────────────────
   ScheduleWheel — the iOS / X-style carousel wheel for picking a date + time.

   PURELY PRESENTATIONAL AND CONTROLLED. It owns no modal, no popover, no
   confirm button, knows nothing about streams, and never fetches. The
   surface that mounts it supplies the chrome and decides when the value is
   committed; this file only ever answers "which local date and time is the
   wheel parked on".

   SHAPE — four side-by-side snap columns under one fixed centre band:

        ┌──────────────┬──────┬──────┬──────┐
        │   Thu, Aug 6 │   8  │  25  │  AM  │   ← dimmed / scaled down
     ═══│▸  Tomorrow   │   9  │  30  │  PM  │═══  ← the centre band = selected
        │   Today      │  10  │  35  │      │   ← dimmed / scaled down
        └──────────────┴──────┴──────┴──────┘

   Each column is its own `overflow-y:auto` scroller with
   `scroll-snap-type: y mandatory` and `scroll-snap-align: center` on every
   row. Half-height spacers top and bottom mean row *i* sits under the band
   at exactly `scrollTop === i * ITEM_H`, which is what makes the settle math
   below a rounding operation rather than a geometry problem.

   12-HOUR + AM/PM, NOT 24H. Deliberate: this is the shape iOS's UIDatePicker
   and X's own scheduler use, so the four-column silhouette is the thing the
   founder asked to match — and a separate meridiem column is what keeps the
   hour column at 12 rows instead of 24 (a 24-row hour column and a 60-row
   minute column side by side is a scroll marathon, not a wheel). Everything
   crossing the props boundary is still unambiguous 24-hour "HH:mm".

   SELECTION FOLLOWS THE SCROLL. A `scroll` listener updates the dim/scale
   ramp immediately (so the wheel reads live under the finger) and arms a
   SETTLE_MS debounce; when that fires, the resting `scrollTop` is rounded to
   the nearest row and that row is reported. No animation callback, no
   `scrollend` dependency, and no second tap to confirm a column.
   ───────────────────────────────────────────────────────────────────────── */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { cn } from "@/lib/utils";

/* ── Geometry ────────────────────────────────────────────────────────────
   VISIBLE_ROWS must stay ODD so there IS a centre row. 5 × 30px = a 150px
   wheel, which is the whole point of the compact numbers: the Go Live
   composer's dock column has ~15px of slack in its default state, so this
   thing has to be small enough to live in a popover over that column
   rather than a full-height sheet. */
const ITEM_H = 30;
const VISIBLE_ROWS = 5;
const PAD_ROWS = (VISIBLE_ROWS - 1) / 2;
const WHEEL_H = ITEM_H * VISIBLE_ROWS;
const SETTLE_MS = 120;

/* ── Local-time string helpers ───────────────────────────────────────────
   NEVER toISOString() — it converts to UTC, so anyone west of Greenwich
   evening-side gets handed the previous day. Every string below is built
   from the local getters. Exported because the wiring surface needs the
   same conversions to seed and read back state. */

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

/** Local calendar day of `d` as "YYYY-MM-DD". */
export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local wall-clock time of `d` as 24-hour "HH:mm". */
export function toTimeKey(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** "YYYY-MM-DD" + "HH:mm" → a real local Date.
 *  Uses the numeric Date constructor on purpose: `new Date("2026-08-09")`
 *  is parsed as UTC midnight by spec, `new Date(2026, 7, 9)` is local. */
export function fromKeys(date: string, time: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!dm || !tm) return null;
  const d = new Date(
    Number(dm[1]),
    Number(dm[2]) - 1,
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2]),
    0,
    0
  );
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Earliest selectable slot at or after `min`, rounded UP to the next
 *  `minuteStep` boundary. Rolls hours, months and years correctly because
 *  it goes through Date arithmetic rather than a fixed table. */
export function firstValidSlot(
  min: Date,
  minuteStep = 5
): { date: string; time: string } {
  const hourBase = new Date(
    min.getFullYear(),
    min.getMonth(),
    min.getDate(),
    min.getHours(),
    0,
    0,
    0
  ).getTime();
  const stepMs = minuteStep * 60_000;
  const steps = Math.ceil((min.getTime() - hourBase) / stepMs);
  const slot = new Date(hourBase + steps * stepMs);
  return { date: toDateKey(slot), time: toTimeKey(slot) };
}

/** Convenience seed for a caller that has no value yet: the first slot at
 *  least `leadMinutes` from now. Call it in an effect or a lazy state
 *  initialiser on the client — it reads the clock, so calling it during a
 *  server render would hand the client a different answer. */
export function defaultScheduleValue(
  leadMinutes = 15,
  minuteStep = 5
): { date: string; time: string } {
  return firstValidSlot(new Date(Date.now() + leadMinutes * 60_000), minuteStep);
}

const startOfDay = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate());

const addDays = (d: Date, n: number) =>
  // Month length and year rollover come free from the Date constructor —
  // `new Date(2026, 11, 32)` is 1 Jan 2027. No 30/31 table anywhere.
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/* ── Public API ──────────────────────────────────────────────────────── */

export interface ScheduleWheelValue {
  /** Local calendar day, "YYYY-MM-DD". */
  date: string;
  /** Local wall clock, 24-hour "HH:mm". */
  time: string;
}

export interface ScheduleWheelProps {
  /** Controlled selection. A value that is empty, malformed, past, or off
   *  the end of the day list is displayed as its corrected equivalent and
   *  reported back through `onChange`. */
  value: ScheduleWheelValue;
  /** Fired whenever the wheel settles on a new, VALID moment. Never fires
   *  with a value earlier than `minDate`. Also fires once, shortly after
   *  the wheel receives a `value` it cannot honour, with the correction. */
  onChange: (next: ScheduleWheelValue) => void;
  /** Earliest selectable moment. Defaults to "now", read ONCE when the
   *  wheel mounts (a clock read during render would break hydration). A
   *  wheel left open across the current minute therefore keeps its
   *  original floor — pass an explicit `minDate`, or remount the wheel
   *  each time the surface opens, if that matters to the host. */
  minDate?: Date;
  /** How many days the date column offers, starting at the first valid
   *  day. Default 60. */
  dayCount?: number;
  /** Minute granularity. Default 5 (12 rows). 60 must be divisible by it.
   *  An incoming `value` whose minute is off-step is inserted into the
   *  list so nothing is lost. */
  minuteStep?: number;
  className?: string;
}

/** Fixed height of the wheel, in px — handy for the host surface's layout
 *  budget (the component renders a same-size placeholder before mount, so
 *  it never shifts). */
export const SCHEDULE_WHEEL_HEIGHT = WHEEL_H;

/* ── Component ───────────────────────────────────────────────────────────
   Split in two so `now` can be captured ONCE on mount without a hydration
   mismatch: a client component is still server-rendered by Next, and a
   date read during that render disagrees with the client's ("Today" would
   be a different row). The outer shell renders an identically sized inert
   placeholder until the mount effect lands, then the body renders with a
   frozen `now`. */
export function ScheduleWheel(props: ScheduleWheelProps) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
  }, []);

  if (!now) {
    return (
      <div
        className={cn(
          // border-box (preflight default) → this is 150px tall in total,
          // exactly what the mounted wheel occupies. No layout shift.
          "w-full rounded-xl border border-ink-700 bg-ink-900/60",
          props.className
        )}
        style={{ height: WHEEL_H }}
        aria-hidden="true"
      />
    );
  }
  return <ScheduleWheelBody {...props} now={now} />;
}

function ScheduleWheelBody({
  value,
  onChange,
  minDate,
  dayCount = 60,
  minuteStep = 5,
  className,
  now,
}: ScheduleWheelProps & { now: Date }) {
  const uid = useId();

  // Numbers, not the Date object: a parent that writes `minDate={new Date()}`
  // inline hands us a new identity every render, which would thrash every
  // memo and effect below.
  const minTs = (minDate ?? now).getTime();
  const nowTs = now.getTime();

  /* ── Row sets ──────────────────────────────────────────────────────── */

  // The day list starts at the first day that HAS a valid slot. At 23:58
  // with a 5-minute step that is tomorrow, not today — which is why this
  // reads the rounded slot rather than startOfDay(min).
  const firstSlot = useMemo(
    () => firstValidSlot(new Date(minTs), minuteStep),
    [minTs, minuteStep]
  );

  const days = useMemo(() => {
    const base = startOfDay(fromKeys(firstSlot.date, "00:00") ?? new Date(minTs));
    const relFmt = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    const todayKey = toDateKey(new Date(nowTs));
    const tomorrowKey = toDateKey(addDays(new Date(nowTs), 1));
    return Array.from({ length: Math.max(1, dayCount) }, (_, i) => {
      const d = addDays(base, i);
      const key = toDateKey(d);
      return {
        value: key,
        label:
          key === todayKey
            ? "Today"
            : key === tomorrowKey
              ? "Tomorrow"
              : relFmt.format(d),
      };
    });
  }, [firstSlot.date, minTs, nowTs, dayCount]);

  /* ── Selection, derived from the controlled value ──────────────────── */

  // The effective selection: the prop where it is usable, the earliest
  // valid slot where it is not. Rendering NEVER trusts the raw prop.
  const effective = useMemo(() => {
    const parsed = fromKeys(value?.date ?? "", value?.time ?? "");
    if (!parsed) return firstSlot;
    if (parsed.getTime() < minTs) return firstSlot;
    // Past the end of the offered day list → park on the last day, same
    // time of day.
    const lastKey = days[days.length - 1].value;
    if (value.date > lastKey) return { date: lastKey, time: toTimeKey(parsed) };
    if (value.date < days[0].value) return firstSlot;
    return { date: value.date, time: toTimeKey(parsed) };
  }, [value?.date, value?.time, minTs, firstSlot, days]);

  const selDate = effective.date;
  const selH24 = Number(effective.time.slice(0, 2));
  const selMin = Number(effective.time.slice(3, 5));
  const selMeridiem: "AM" | "PM" = selH24 < 12 ? "AM" : "PM";
  const selH12 = selH24 % 12 === 0 ? 12 : selH24 % 12;

  const minutes = useMemo(() => {
    const step = 60 % minuteStep === 0 ? minuteStep : 5;
    const list: number[] = [];
    for (let m = 0; m < 60; m += step) list.push(m);
    // Keep an off-step incoming minute selectable instead of silently
    // rewriting the caller's value.
    if (!list.includes(selMin)) {
      list.push(selMin);
      list.sort((a, b) => a - b);
    }
    return list;
  }, [minuteStep, selMin]);

  const maxMinute = minutes[minutes.length - 1];

  /* ── Validity ──────────────────────────────────────────────────────────
     Only the FIRST offered day can hold invalid rows, but the checks are
     written generally so a caller-supplied `minDate` far in the future
     behaves the same way. A row is dead when even its most generous
     completion still lands before `minDate`. */

  const isBefore = useCallback(
    (date: string, h24: number, m: number) => {
      const d = fromKeys(date, `${pad2(h24)}:${pad2(m)}`);
      return !d || d.getTime() < minTs;
    },
    [minTs]
  );

  const hourOptions = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => {
        const h12 = i + 1;
        const h24 = to24(h12, selMeridiem);
        return {
          value: String(h12),
          label: String(h12),
          disabled: isBefore(selDate, h24, maxMinute),
        };
      }),
    [selDate, selMeridiem, maxMinute, isBefore]
  );

  const minuteOptions = useMemo(
    () =>
      minutes.map((m) => ({
        value: String(m),
        label: pad2(m),
        disabled: isBefore(selDate, selH24, m),
      })),
    [minutes, selDate, selH24, isBefore]
  );

  const meridiemOptions = useMemo(
    () =>
      (["AM", "PM"] as const).map((mer) => ({
        value: mer,
        label: mer,
        // The best case inside a meridiem is its last hour, last minute.
        disabled: isBefore(selDate, mer === "AM" ? 11 : 23, maxMinute),
      })),
    [selDate, maxMinute, isBefore]
  );

  const dayIndex = Math.max(
    0,
    days.findIndex((d) => d.value === selDate)
  );
  const hourIndex = selH12 - 1;
  const minuteIndex = Math.max(0, minutes.indexOf(selMin));
  const meridiemIndex = selMeridiem === "AM" ? 0 : 1;

  /* ── Commit ────────────────────────────────────────────────────────────
     One funnel for every input path (settle, click, keyboard). Anything
     landing before `minDate` is CLAMPED FORWARD to the earliest valid slot
     rather than accepted — combined with the dimmed/disabled rows, a past
     moment cannot be produced by any interaction.

     `syncNonce` exists for the clamp case: when the clamp lands back on the
     value we already hold, `onChange` must not fire, yet the column the
     user dragged is still parked on the dead row. Bumping the nonce
     re-runs each column's position effect and pulls it back. */
  const [syncNonce, setSyncNonce] = useState(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const commit = useCallback(
    (part: Partial<{ date: string; h12: number; minute: number; mer: "AM" | "PM" }>) => {
      const date = part.date ?? selDate;
      const h12 = part.h12 ?? selH12;
      const mer = part.mer ?? selMeridiem;
      const minute = part.minute ?? selMin;
      const wanted = { date, time: `${pad2(to24(h12, mer))}:${pad2(minute)}` };
      const parsed = fromKeys(wanted.date, wanted.time);
      const next =
        !parsed || parsed.getTime() < minTs ? firstValidSlot(new Date(minTs), minuteStep) : wanted;
      if (next.date === selDate && next.time === effective.time) {
        setSyncNonce((n) => n + 1);
        return;
      }
      onChangeRef.current(next);
    },
    [selDate, selH12, selMeridiem, selMin, effective.time, minTs, minuteStep]
  );

  /* Normalise a value the caller handed us that we could not honour —
     empty, malformed, in the past, or off the end of the day list. The
     wheel already RENDERS the corrected moment; without this the parent
     would keep the bad one and submit it.

     Guarded on the incoming→corrected PAIR, not on the incoming value
     alone. Pair-keyed because both halves matter:
       • a parent that ignores onChange and re-renders the same bad value
         gets the same pair back, so this fires once and stops — no loop;
       • but the same bad value arriving again LATER (a re-opened picker,
         a bumped minDate) corrects to a different moment, which is a new
         pair, so it is not swallowed as a duplicate. Keying on the
         incoming value alone silently dropped exactly that case. */
  const normalisedPair = useRef<string | null>(null);
  const incomingKey = `${value?.date ?? ""}T${value?.time ?? ""}`;
  const effectiveKey = `${effective.date}T${effective.time}`;
  useEffect(() => {
    if (incomingKey === effectiveKey) return;
    const pair = `${incomingKey}=>${effectiveKey}`;
    if (normalisedPair.current === pair) return;
    normalisedPair.current = pair;
    onChangeRef.current({ date: effective.date, time: effective.time });
  }, [incomingKey, effectiveKey, effective.date, effective.time]);

  /* ── Announcement ──────────────────────────────────────────────────── */
  const summary = useMemo(() => {
    const d = fromKeys(effective.date, effective.time);
    if (!d) return "";
    return new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  }, [effective.date, effective.time]);

  return (
    <div
      role="group"
      aria-label="Scheduled date and time"
      data-testid="schedule-wheel"
      data-value={`${effective.date}T${effective.time}`}
      className={cn(
        "relative w-full select-none overflow-hidden rounded-xl bg-ink-900/60",
        className
      )}
      style={{ height: WHEEL_H }}
    >
      {/* The frame is an inset ring, NOT a border on this box. Preflight puts
          everything in border-box, so a 1px border would eat 2px out of the
          150px and leave every row's snap point half a pixel off its own
          centre band. Overlay ring → the columns are exactly VISIBLE_ROWS ×
          ITEM_H and `scrollTop === i * ITEM_H` stays exact. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 rounded-xl border border-ink-700"
      />

      {/* The fixed centre selection band. Sits above the columns, takes no
          pointer events, and is the only "selected" affordance the wheel
          needs — the rows themselves just dim away from it. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-1 z-10 rounded-lg border-y border-white/20 bg-white/[0.06]"
        style={{ top: PAD_ROWS * ITEM_H, height: ITEM_H }}
      />

      {/* The columns are a CENTRED CLUSTER, not a stretched row. Given the
          full 492px of the Go Live dock column an unbounded date column
          would leave ~200px of dead air between "Tomorrow" and the hour,
          and the four columns would stop reading as one wheel. The band
          behind them still spans the whole box, as it does on iOS. */}
      <div className="mx-auto flex h-full w-full max-w-[300px] items-stretch">
        <WheelColumn
          id={`${uid}-date`}
          label="Date"
          options={days}
          index={dayIndex}
          syncNonce={syncNonce}
          onIndex={(i) => commit({ date: days[i].value })}
          className="flex-1 min-w-0"
        />
        <WheelColumn
          id={`${uid}-hour`}
          label="Hour"
          options={hourOptions}
          index={hourIndex}
          syncNonce={syncNonce}
          onIndex={(i) => commit({ h12: i + 1 })}
          className="w-[52px] shrink-0"
        />
        <WheelColumn
          id={`${uid}-minute`}
          label="Minute"
          options={minuteOptions}
          index={minuteIndex}
          syncNonce={syncNonce}
          onIndex={(i) => commit({ minute: minutes[i] })}
          className="w-[52px] shrink-0"
        />
        <WheelColumn
          id={`${uid}-meridiem`}
          label="AM or PM"
          options={meridiemOptions}
          index={meridiemIndex}
          syncNonce={syncNonce}
          onIndex={(i) => commit({ mer: i === 0 ? "AM" : "PM" })}
          className="w-[54px] shrink-0"
        />
      </div>

      <span className="sr-only" aria-live="polite">
        {summary}
      </span>
    </div>
  );
}

function to24(h12: number, mer: "AM" | "PM"): number {
  if (mer === "AM") return h12 === 12 ? 0 : h12;
  return h12 === 12 ? 12 : h12 + 12;
}

/* ── One column ──────────────────────────────────────────────────────── */

interface WheelOption {
  value: string;
  label: string;
  disabled?: boolean;
}

function WheelColumn({
  id,
  label,
  options,
  index,
  onIndex,
  syncNonce,
  className,
}: {
  id: string;
  label: string;
  options: WheelOption[];
  index: number;
  onIndex: (i: number) => void;
  syncNonce: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Until WHEN our own scrolling should be ignored, so a programmatic
   *  reposition does not come back as a user selection.
   *
   *  A TIMESTAMP, not a boolean, and this matters. The boolean version could
   *  only ever be cleared from inside the settle callback — which needs a
   *  scroll event to run. But the mount reposition assigns `scrollTop`
   *  directly, and when that lands in a hidden/inert surface (or lands on a
   *  value the browser considers unchanged) NO scroll event follows, so the
   *  flag stayed true forever. The user's first real gesture then armed the
   *  settle, which consumed the stale flag and returned WITHOUT reporting:
   *  the column moved under the finger and the wheel kept displaying the new
   *  row while still committing the old value. Picking 2 PM and getting
   *  11 PM is a silent, wrong-by-9-hours schedule.
   *
   *  A deadline cannot get stuck: it expires on its own whether or not a
   *  scroll event ever arrives, and it is never consumed, so the settle logic
   *  has no state to corrupt. Columns already parked on their row were immune
   *  before only because scrollToIndex early-returns without arming — which
   *  is exactly why the bug read as intermittent. */
  const programmaticUntil = useRef(0);
  /** Drives the dim/scale ramp. Tracks the scroll live (not the settle) so
   *  the wheel reads under the finger; the reported value still waits for
   *  the debounce. */
  const [visual, setVisual] = useState(index);

  const scrollToIndex = useCallback((i: number, animate: boolean) => {
    const el = ref.current;
    if (!el) return;
    const top = i * ITEM_H;
    if (Math.abs(el.scrollTop - top) < 0.5) return;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // A smooth scroll is a no-op in a hidden document (background tab, or a
    // collapsed surface), which would strand the column off its value — so
    // anything not actually on screen is repositioned instantly.
    const smooth = animate && !reduce && !document.hidden;
    // Cover the move, then expire. An instant assignment is done by the next
    // frame; a smooth scroll needs long enough for the animation's own scroll
    // events to finish arriving. Both windows are far shorter than the gap
    // before a human's next gesture, so a real interaction is never swallowed.
    programmaticUntil.current = Date.now() + (smooth ? 500 : 80);
    if (smooth) el.scrollTo({ top, behavior: "smooth" });
    else el.scrollTop = top;
  }, []);

  // Park on the selected row: on mount, whenever the controlled index
  // changes, and whenever the parent asks for a re-sync after a clamp.
  // Layout effect so the first paint is already in position — the body only
  // renders client-side, so this never runs during an SSR pass.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    scrollToIndex(index, mounted.current);
    setVisual(index);
    mounted.current = true;
  }, [index, syncNonce, scrollToIndex]);

  const handleScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const raw = el.scrollTop / ITEM_H;
    const nearest = Math.max(0, Math.min(options.length - 1, Math.round(raw)));
    setVisual((v) => (v === nearest ? v : nearest));
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      // Read, never consume — the deadline expires by itself, so a missing
      // scroll event cannot leave the next real gesture unreported.
      if (Date.now() < programmaticUntil.current) return;
      const settled = Math.max(
        0,
        Math.min(options.length - 1, Math.round(el.scrollTop / ITEM_H))
      );
      onIndex(settled);
    }, SETTLE_MS);
  }, [options.length, onIndex]);

  useEffect(
    () => () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    []
  );

  /** Next selectable row in `dir`, or -1. Disabled rows keep their place in
   *  the list (so the column's geometry never jumps) but are skipped. */
  const step = useCallback(
    (from: number, dir: 1 | -1) => {
      for (let i = from + dir; i >= 0 && i < options.length; i += dir) {
        if (!options[i].disabled) return i;
      }
      return -1;
    },
    [options]
  );

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    let target = -1;
    if (e.key === "ArrowDown") target = step(index, 1);
    else if (e.key === "ArrowUp") target = step(index, -1);
    else if (e.key === "PageDown") {
      target = index;
      for (let n = 0; n < 5; n++) {
        const t = step(target, 1);
        if (t === -1) break;
        target = t;
      }
      if (target === index) target = -1;
    } else if (e.key === "PageUp") {
      target = index;
      for (let n = 0; n < 5; n++) {
        const t = step(target, -1);
        if (t === -1) break;
        target = t;
      }
      if (target === index) target = -1;
    } else if (e.key === "Home") {
      target = options.findIndex((o) => !o.disabled);
    } else if (e.key === "End") {
      for (let i = options.length - 1; i >= 0; i--)
        if (!options[i].disabled) {
          target = i;
          break;
        }
    } else return;
    e.preventDefault();
    if (target >= 0 && target !== index) onIndex(target);
  };

  return (
    <div
      ref={ref}
      id={id}
      role="listbox"
      aria-label={label}
      aria-orientation="vertical"
      aria-activedescendant={`${id}-opt-${index}`}
      tabIndex={0}
      onScroll={handleScroll}
      onKeyDown={onKeyDown}
      className={cn(
        "no-scrollbar h-full overflow-y-auto outline-none",
        "focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-inset",
        className
      )}
      style={{
        scrollSnapType: "y mandatory",
        // Never hand the scroll on to the dock column / page behind us.
        overscrollBehavior: "contain",
        touchAction: "pan-y",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
        // The rows fade toward the edges; the centre band stays crisp.
        WebkitMaskImage:
          "linear-gradient(to bottom, transparent 0, #000 22%, #000 78%, transparent 100%)",
        maskImage:
          "linear-gradient(to bottom, transparent 0, #000 22%, #000 78%, transparent 100%)",
      }}
    >
      <div aria-hidden="true" style={{ height: PAD_ROWS * ITEM_H }} />
      {options.map((o, i) => {
        const d = Math.abs(i - visual);
        const selected = i === index;
        return (
          <div
            key={o.value}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={selected}
            aria-disabled={o.disabled || undefined}
            data-selected={selected || undefined}
            data-disabled={o.disabled || undefined}
            onClick={() => {
              if (o.disabled) return;
              onIndex(i);
            }}
            className={cn(
              "flex items-center justify-center whitespace-nowrap px-1.5 text-[13px] font-semibold tabular-nums",
              "transition-[opacity,transform,color] duration-150 motion-reduce:transition-none",
              o.disabled
                ? "cursor-not-allowed text-ink-500 line-through decoration-ink-500/70"
                : "cursor-pointer text-white",
              d === 0 && !o.disabled && "text-white"
            )}
            style={{
              height: ITEM_H,
              scrollSnapAlign: "center",
              opacity: o.disabled ? 0.3 : d === 0 ? 1 : d === 1 ? 0.55 : d === 2 ? 0.28 : 0.14,
              transform: `scale(${d === 0 ? 1 : d === 1 ? 0.9 : 0.82})`,
            }}
            title={o.disabled ? "Earlier than the earliest allowed time" : undefined}
          >
            <span className="min-w-0 truncate">{o.label}</span>
          </div>
        );
      })}
      <div aria-hidden="true" style={{ height: PAD_ROWS * ITEM_H }} />
    </div>
  );
}

export default ScheduleWheel;
