"use client";

// DockListRow — THE DOCK'S LIST-ROW GRAMMAR, defined once.
//
// WHY THIS FILE EXISTS. The founder's instruction for the docking station
// (2026-10-09) was that Live Tokens must "render like the MIDDLE COLUMN: a
// simple token icon with metrics beside it, NOT terminal rectangles", and
// that Collections must sit in "the same card style as Live Tokens". Four
// dock views now draw that row — Live Tokens, Top Gainers, Leaderboards and
// the 404s entry — and four hand-rolled copies of a row is how two of them
// end up a pixel apart. So the geometry lives here and the views pass content.
//
// WHERE THE GEOMETRY COMES FROM. It is CollectionsModule's row, measured off
// it, not re-designed: art 42.5px / rounded-xl, name 15.5px bold, sub 12.5px
// ink-500, the right-hand figure 15.5px extrabold over a 13px change line, a
// `minmax(0,1fr) 125px` template shared with the column header so the figures
// stack down one track, px-4 py-[10px], and no rules between rows. That row
// is already the middle column's grammar at dock scale (founder 2026-10-07
// set the 1.2x, 2026-10-08 the art's further +12%), which is exactly what
// made it the right reference rather than a fifth opinion.
//
// ⚠️ CollectionsModule STILL HOLDS ITS OWN COPY of these constants. It was
// outside the file ownership of this pass, so it could not be migrated onto
// this module. It is the SOURCE of the numbers below, so the two agree today;
// if either moves, move both. Collapsing Collections onto this file is a
// one-import change and should happen the next time that file is open.
//
// ⚠️ NO CHAIN BADGE — AND THAT IS A STANDING DECISION, NOT AN OVERSIGHT.
// The middle column's TokenRow carries the note at
// src/components/feed/creators/TokenRow.tsx:43: "NO CHAIN BADGE, BY FOUNDER
// DECISION (2026-08-28) ... the whole point is FOMO-style trading where you
// don't care what chain the token is on. No full words, no icons." Adopting
// that card's style therefore means adopting its ABSENCES too. This row has
// no slot for a chain mark, deliberately, even though the token rows feeding
// it do carry a chain. The tension was FLAGGED to the founder rather than
// resolved here: if the chain is ever wanted back on a card, it is TokenRow's
// decision to reverse first, and this file follows it.
//
// NO FABRICATED FIGURES. Every money/percent string handed to this row must
// come from src/lib/marketplace/money.ts (money / compactMoney / pct / count),
// which withhold an em dash for null and non-finite input. This file renders
// strings; it never formats a number, so there is no second place for a zero
// to be invented.

import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, FlaskConical, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── geometry ──────────────────────────────────────────────────── */

/** The row template, shared by the column header and every row so the
 *  right-hand figures line up down one track instead of each row sizing
 *  its own column. */
export const DOCK_ROW_COLS =
  "grid grid-cols-[minmax(0,1fr)_125px] items-center gap-x-3";

/** Row padding. `px-4` is the DOCK PANEL'S GUTTER — shared with the swaps
 *  tape and the collections list — and is deliberately not part of the
 *  per-row scale, so it does not move when the row's content scale does. */
export const DOCK_ROW_PAD = "px-4 py-[10px]";

/** The art box, as one string so a skeleton and a real tile cannot drift. */
export const DOCK_ROW_ART = "h-[42.5px] w-[42.5px] shrink-0 rounded-xl";

/* ── art ───────────────────────────────────────────────────────── */

/** Square token/collection art.
 *
 *  AVATARS ARE SQUARE app-wide (CircleAvatar was deleted) and the radius
 *  scale was sharpened — `rounded-xl` is 8px, which is the same corner
 *  Collections' tile uses. Never `rounded-full` here.
 *
 *  A missing or broken image falls back to the row's own initials rather
 *  than a broken <img> or somebody else's logo. */
export function DockRowArt({
  src,
  initials,
  glyph,
}: {
  src?: string | null;
  /** 1–3 characters — the ticker or name, uppercased by the caller's data. */
  initials: string;
  /** Optional emoji/glyph preferred over initials when there is no image. */
  glyph?: string | null;
}) {
  // An image that 404s must degrade to the initials tile, not to a browser
  // placeholder: these rows are a shopping surface and a broken box reads as
  // a broken product.
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);

  if (src && !broken) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={src}
        alt=""
        aria-hidden
        loading="lazy"
        onError={() => setBroken(true)}
        className={cn(DOCK_ROW_ART, "object-cover ring-1 ring-inset ring-ink-700")}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        DOCK_ROW_ART,
        "grid place-items-center bg-ink-700/60 text-[13px] font-extrabold text-ink-300 ring-1 ring-inset ring-ink-700"
      )}
    >
      {glyph ? <span className="text-[19px] leading-none">{glyph}</span> : initials.slice(0, 3)}
    </span>
  );
}

/* ── the row ───────────────────────────────────────────────────── */

export interface DockListRowProps {
  /** Left-most cell — normally <DockRowArt />. */
  art: ReactNode;
  /** Line 1 of the identity (ticker, collection name, @handle). */
  name: string;
  /** Rendered immediately after the name on the same baseline — a seal, a
   *  rank mark, a LIVE pill. Nothing chain-related (see the header note). */
  nameTrail?: ReactNode;
  /** Line 2 of the identity, muted. */
  sub?: ReactNode;
  /** The row's primary figure — ALREADY FORMATTED by money.ts. */
  value: string;
  /** Tone for the primary figure. White ("neutral") is the default and the
   *  right answer whenever the figure is a SIZE (a market cap, a floor). Pass
   *  up/down only when the figure is itself the DIRECTIONAL one the view ranks
   *  on — Top Gainers leads with the change, so there the colour belongs on
   *  the top line. A withheld figure must stay neutral: a coloured em dash
   *  reads as a gain nobody measured. */
  valueTone?: "up" | "down" | "neutral";
  /** Small muted suffix drawn inside the figure, e.g. "MC". */
  valueUnit?: string;
  /** The line under the figure — a change percent, a count, or an em dash. */
  valueSub?: string;
  /** Tone for the sub-line. "up"/"down" colour it; "muted" is the resting
   *  state AND the only correct tone for a withheld figure — a grey em dash
   *  can never be misread as a gain. */
  valueSubTone?: "up" | "down" | "muted";
  /** Tooltip for the sub-line — use it to carry the REASON a figure is
   *  withheld, so an em dash is explainable rather than mysterious. */
  valueSubTitle?: string;
  /** Click handler. Omit it ONLY together with `refusal`: a row that is not
   *  a button must say why it is inert (no dead controls). */
  onOpen?: () => void;
  /** Why this row cannot be opened. Renders the row inert with a title and
   *  aria-disabled instead of a silent no-op. */
  refusal?: string;
  ariaLabel?: string;
}

export function DockListRow({
  art,
  name,
  nameTrail,
  sub,
  value,
  valueTone = "neutral",
  valueUnit,
  valueSub,
  valueSubTone = "muted",
  valueSubTitle,
  onOpen,
  refusal,
  ariaLabel,
}: DockListRowProps) {
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-3">
        {art}
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5 text-[15.5px] font-bold text-white">
            <span className="truncate">{name}</span>
            {nameTrail}
          </span>
          {sub != null && (
            <span className="block truncate text-[12.5px] tabular-nums text-ink-500">
              {sub}
            </span>
          )}
        </span>
      </span>
      <span className="text-right">
        <span
          className={cn(
            "block text-[15.5px] font-extrabold tabular-nums",
            valueTone === "up"
              ? "text-green-400"
              : valueTone === "down"
                ? "text-rose-400"
                : "text-white"
          )}
        >
          {value}
          {valueUnit && (
            <span className="ml-1 text-[11px] font-bold text-ink-500">{valueUnit}</span>
          )}
        </span>
        {valueSub != null && (
          <span
            title={valueSubTitle}
            className={cn(
              "block text-[13px] font-bold tabular-nums",
              valueSubTone === "up"
                ? "text-green-400"
                : valueSubTone === "down"
                  ? "text-rose-400"
                  : "text-ink-500"
            )}
          >
            {valueSub}
          </span>
        )}
      </span>
    </>
  );

  // REFUSES OUT LOUD. A row with nothing behind it is drawn inert with the
  // reason on hover — the Collections list's rule for its sample rows, which
  // exists because a click that opens the wrong thing under this row's name
  // is worse than a click that does not happen.
  if (refusal || !onOpen) {
    return (
      <div
        aria-disabled="true"
        title={refusal ?? "Nothing to open behind this row."}
        className={cn(DOCK_ROW_COLS, DOCK_ROW_PAD, "w-full cursor-not-allowed text-left opacity-60")}
      >
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={ariaLabel ?? `Open ${name}`}
      className={cn(
        DOCK_ROW_COLS,
        DOCK_ROW_PAD,
        "w-full text-left transition-colors hover:bg-white/[0.04]",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      )}
    >
      {body}
    </button>
  );
}

/** The row's own geometry, drained of content. A spinner on a surface that
 *  already has a shape throws away the one thing the reader can use while
 *  the fetch is in flight — how many rows are coming and where they sit. */
export function DockRowSkeleton() {
  return (
    <div className={cn(DOCK_ROW_COLS, DOCK_ROW_PAD, "w-full")} aria-hidden>
      <span className="flex min-w-0 items-center gap-3">
        <span className={cn(DOCK_ROW_ART, "animate-pulse bg-ink-700")} />
        <span className="min-w-0">
          <span className="mb-[5px] block h-[13px] w-[128px] animate-pulse rounded-sm bg-ink-700" />
          <span className="block h-[11px] w-[64px] animate-pulse rounded-sm bg-ink-700" />
        </span>
      </span>
      <span className="flex flex-col items-end">
        <span className="mb-[5px] block h-[13px] w-[70px] animate-pulse rounded-sm bg-ink-700" />
        <span className="block h-[11px] w-[40px] animate-pulse rounded-sm bg-ink-700" />
      </span>
    </div>
  );
}

/* ── the three states, never conflated ─────────────────────────── */

/** THE COLUMN HEADER. Names the left track and the figure track, so the
 *  right-hand numbers are labelled rather than guessed at. */
export function DockListHeader({
  left,
  right,
  rightTitle,
  asterisk,
}: {
  left: ReactNode;
  right: ReactNode;
  /** Carries the reason behind an asterisked column. */
  rightTitle?: string;
  /** Marks the figure as synthesized or partial — never decoration; pass it
   *  only with `rightTitle` saying what is missing. */
  asterisk?: boolean;
}) {
  return (
    <div
      className={cn(
        DOCK_ROW_COLS,
        "px-4 pb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500"
      )}
    >
      <span>{left}</span>
      <span className="text-right" title={rightTitle}>
        {right}
        {asterisk && <span className="ml-0.5 text-ink-600">*</span>}
      </span>
    </div>
  );
}

/** FIXTURE ROWS, VISIBLY MARKED. The founder's rule: sample data must be
 *  labelled on the surface that renders it, and whether a list IS sample
 *  data must be DERIVED from the array that was actually rendered rather
 *  than tracked in a boolean beside it — a separate flag is how a label
 *  drifts out of step with the screen. */
export function DockSampleBanner({
  text,
  onRetry,
}: {
  text: string;
  onRetry?: () => void;
}) {
  return (
    <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-1.5">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-amber-200">
        <FlaskConical size={11} className="shrink-0" />
        <span className="truncate">{text}</span>
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-amber-200 transition hover:text-white focus:outline-none focus-visible:underline"
        >
          <RotateCw size={11} />
          Retry
        </button>
      )}
    </div>
  );
}

/** A FAILED FETCH, SAID OUT LOUD — and NEVER a fixture. A read error that
 *  fell through to sample rows would put fabricated figures on a surface
 *  whose rows are the way into a trade. */
export function DockErrorBanner({
  text,
  onRetry,
}: {
  text: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="mx-4 my-3 flex items-center justify-between gap-2 rounded-lg border border-rose-400/30 bg-rose-400/[0.07] px-2.5 py-2"
    >
      <span className="min-w-0 text-[11.5px] font-semibold text-rose-200">{text}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-rose-100 transition hover:text-white focus:outline-none focus-visible:underline"
        >
          <RotateCw size={11} />
          Retry
        </button>
      )}
    </div>
  );
}

/** A TRUE ANSWER ABOUT AN EMPTY LIST. `body` carries WHY it is empty —
 *  a missing data source, a filter that correctly matches nothing — because
 *  a founder reading a blank panel otherwise reads working code as broken. */
export function DockEmptyState({
  title,
  body,
  children,
}: {
  title: string;
  body?: ReactNode;
  /** An optional control that puts the list back. */
  children?: ReactNode;
}) {
  return (
    <div className="px-4 py-8 text-center">
      <p className="text-[12.5px] font-semibold text-ink-300">{title}</p>
      {body && (
        <p className="mx-auto mt-1.5 max-w-[320px] text-[11.5px] leading-relaxed text-ink-500">
          {body}
        </p>
      )}
      {children}
    </div>
  );
}

/* ── the strip selector ────────────────────────────────────────── */

/** THE DOCK STRIP'S RIGHT-HAND SELECTOR — the control a view publishes into
 *  DockStation's strip through useDockStripControls().
 *
 *  ⚠️ `ml-auto` IS THE WHOLE POSITIONING MECHANISM, and it belongs here
 *  rather than in DockStation. The strip is one flex row — the view name on
 *  the left, then whatever the view published — and the founder asked for
 *  these selectors in the TOP-RIGHT eyeline while the swaps Buys/Sells pair
 *  was deliberately placed "just to the right of the name" (2026-10-06). One
 *  flex row serves both: a published node that sets `ml-auto` parks itself at
 *  the right edge, one that does not stays beside the name. So DockStation
 *  needed no alignment prop and the swaps control is untouched.
 *
 *  The menu opens RIGHT-ALIGNED (`right-0`) for the same reason — a left-
 *  aligned panel on a right-parked trigger would hang off the column. */
export function DockStripSelect<T extends string>({
  value,
  options,
  onChange,
  icon,
  label,
}: {
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (next: T) => void;
  /** Small lucide glyph drawn before the current label. */
  icon?: ReactNode;
  /** Accessible name — what the selector selects ("Leaderboard", "Bucket"). */
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === value) ?? options[0];
  // Close on Escape: the trigger sits on the strip's eye line and a menu left
  // hanging over the first row is in the way of the content it filters.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="relative ml-auto flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ""}`}
        title={label}
        className="inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-ink-300 transition-colors hover:border-white/20 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        {icon && <span className="inline-flex shrink-0 text-green-400">{icon}</span>}
        {current?.label}
        <ChevronDown
          className={cn("h-3 w-3 shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <>
          {/* Click-away beneath the menu, matching DockViewMenu's own. */}
          <button
            type="button"
            aria-label={`Close ${label.toLowerCase()} menu`}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[90] cursor-default"
          />
          <div
            role="menu"
            className="absolute right-0 top-full z-[100] mt-1.5 w-48 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl"
          >
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={o.id === value}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-bold transition-colors",
                  o.id === value
                    ? "bg-white/[0.06] text-white"
                    : "text-ink-300 hover:bg-white/[0.04] hover:text-white"
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
