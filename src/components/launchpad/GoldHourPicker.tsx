"use client";

// GoldHourPicker — the Golden Hour, chosen at creation.
//
// Since the fee-split pivot (docs/fee-split-pivot-2026-10-11.md §6.1, O4) the
// hour waives the HOLDERS share only: the creator picks ONE UTC hour a day in
// which the trader pays the total minus the holders' share, and the team
// wallet and the dev are still paid theirs. It exists only for a launch whose
// split gives holders a share — at holders 0 the create carries NO_GOLD_HOUR
// (255) and this picker is not shown. The hour is stored and enforced in UTC
// (`hour_utc` on Solana, `hourUtc` on the EVM token and `goldHourUtc` in the
// database) because the program reads the cluster clock and the EVM twin
// reads block.timestamp — neither knows where the creator lives.
//
// Why every option shows TWO clocks: a creator thinks in their own wall clock
// ("the 3 PM lull"), the chain thinks in UTC, and a picker that showed only
// one of them would make the creator do the conversion in their head — the
// one step that produces an hour they did not mean. So each option reads
// "3:00 PM your time · 15:00 UTC". The local half is rendered only AFTER
// mount (`localReady`): formatting it during SSR would use the server's zone
// and then hydrate with the browser's — the wrong hour for one frame and a
// React hydration warning forever. Until then the option is UTC-only, which is
// true on every machine.
//
// Default = the next whole UTC hour, so a creator who never opens the picker
// gets a window that starts within the hour rather than one that already
// passed today. The dashboard's "Save window" reuses this component to change
// the hour later (`set_gold_hour` / `setGoldHour`).

import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";

/** The 24 legal values of `goldHourUtc`, in order. */
export const GOLD_HOURS_UTC: readonly number[] = Array.from({ length: 24 }, (_, h) => h);

/** The program's own bound (`hour_utc <= 23` else BadHour), as a type guard. */
export function isGoldHourUtc(h: unknown): h is number {
  return typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= 23;
}

/** The next whole UTC hour after `now` — the picker's default. */
export function defaultGoldHourUtc(now: Date = new Date()): number {
  return (now.getUTCHours() + 1) % 24;
}

export function utcHourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00 UTC`;
}

/** The creator's wall-clock reading of UTC hour `h` on today's date, e.g.
 *  "3:00 PM". Anchored to today so a daylight-saving offset is the one in
 *  force now — the window is a daily recurrence, and the UTC hour is what the
 *  chain enforces; the local label can shift by an hour across a DST change,
 *  which is the honest reading of a fixed UTC window. */
export function localHourLabel(h: number, now: Date = new Date()): string {
  const d = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, 0, 0)
  );
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function GoldHourPicker({
  value,
  onChange,
  disabled = false,
  /** What a trader pays in the hour — the total minus the HOLDERS share of
   *  this launch's split on THIS chain (`goldHourTradeFeeLabelFor`). Passed
   *  in rather than computed here so the picker never carries a fee constant
   *  of its own. */
  traderFeeInHourLabel,
  /** The chain's total, e.g. "1.30%". */
  totalFeeLabel,
  /** Whether these creator fees can ever be handed over to a share list, which
   *  freezes the hour. Solana only. */
  canHandOver = true,
  className,
}: {
  value: number;
  onChange: (hourUtc: number) => void;
  disabled?: boolean;
  traderFeeInHourLabel: string;
  totalFeeLabel: string;
  canHandOver?: boolean;
  className?: string;
}) {
  // One id per MOUNT. The create form renders its contracts tree twice (the
  // xl rail and the sub-xl Step 4, one of them display:none), so a fixed id
  // would be duplicated in the DOM and the label would point at whichever
  // input the browser found first.
  const id = useId();
  const [localReady, setLocalReady] = useState(false);
  useEffect(() => setLocalReady(true), []);

  const labelFor = (h: number) =>
    localReady ? `${localHourLabel(h)} your time · ${utcHourLabel(h)}` : utcHourLabel(h);
  const safeValue = isGoldHourUtc(value) ? value : 0;
  const end = (safeValue + 1) % 24;

  return (
    <div className={cn("space-y-2", className)}>
      <label
        htmlFor={id}
        className="block text-[11px] font-bold uppercase tracking-wide text-ink-400"
      >
        Golden Hour
      </label>
      <select
        id={id}
        value={safeValue}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className={cn(
          "w-full h-11 rounded-xl bg-ink-950/60 border border-ink-700/80 px-3 text-[13px] text-white",
          "outline-none transition-colors focus:border-ink-500 [color-scheme:dark]",
          disabled && "cursor-not-allowed opacity-60"
        )}
      >
        {GOLD_HOURS_UTC.map((h) => (
          <option key={h} value={h}>
            {labelFor(h)}
          </option>
        ))}
      </select>
      <p className="text-[11px] leading-snug text-ink-500">
        Every day from {labelFor(safeValue)} to {labelFor(end)}, the holders&apos; share
        isn&apos;t charged: traders pay {traderFeeInHourLabel} instead of {totalFeeLabel},
        and your team wallet and dev share are still paid. Sigma&apos;s and the liquidity
        legs are unchanged. You can move the hour later from your dashboard
        {canHandOver ? ", until you hand your creator fees over to a share list" : ""}.
      </p>
    </div>
  );
}
