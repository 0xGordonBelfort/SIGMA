"use client";

// What the controls' drawers are built from: the figure a drawer opens on, the
// panes under it, and the slide at its foot.
//
// NOTHING IN THEM IS SENT BY A TAP. Founder, 2026-12-25: "We should be using
// the slide buttons more. That way no one accidentally saves changes they
// don't want". So a tap picks, and the slide sends.

import { useEffect, useReducer, useState, type MutableRefObject, type ReactNode } from "react";
import { Check } from "lucide-react";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { cn } from "@/lib/utils";
import c from "./controls.module.css";

/** What a slide came back with. */
export interface Said {
  kind: "ok" | "err" | "info";
  text: string;
}

export function Lead({ name, note, figure, of, children }: { name: string; note?: ReactNode; figure: ReactNode; of?: string; children?: ReactNode }) {
  return (
    <div>
      <div className={c.leadName}>
        <span>{name}</span>
        {note ? <span className={c.note}>{note}</span> : null}
      </div>
      <p className={c.figure}>
        {figure}
        {of ? <span className={c.of}>{of}</span> : null}
      </p>
      {children}
    </div>
  );
}

export function Pane({ name, figure, under, tone }: { name: string; figure: ReactNode; under?: ReactNode; tone?: string }) {
  return (
    <div className={c.pane}>
      <div className={c.paneName}>{name}</div>
      <div className={cn(c.paneFigure, tone)}>{figure}</div>
      {under ? <div className={c.paneUnder}>{under}</div> : null}
    </div>
  );
}

/** One mark for each there is room for, lit up to `n`; past forty, one bar. */
export function Pips({ n, of, met }: { n: number; of: number; met: boolean }) {
  const inside = Math.min(n, of);
  if (of > 40) {
    return (
      <div className={c.fill} aria-hidden="true">
        <i className={cn(met && c.pipMet)} style={{ width: `${met ? 100 : (inside / of) * 100}%` }} />
      </div>
    );
  }
  return (
    <div className={c.pips} aria-hidden="true">
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={cn(met ? c.pipMet : i < inside && c.pipIn)} />
      ))}
    </div>
  );
}

/** An amount: typed, or one tap on a round figure. In dollars, or in the coin
 *  it is kept in. */
export function Amount({
  typed,
  onType,
  quick,
  coin = null,
  label = "Amount in dollars",
}: {
  typed: string;
  onType: (v: string) => void;
  quick: readonly number[];
  coin?: string | null;
  label?: string;
}) {
  return (
    <div className={cn(c.amount, coin && c.amountOnly)}>
      <label className={c.box}>
        {coin ? null : "$"}
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-label={coin ? `Amount in ${coin}` : label}
          value={typed}
          onChange={(e) => onType(e.target.value.replace(/[^\d.]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        {coin}
      </label>
      {coin
        ? null
        : quick.map((n) => (
            <button key={n} type="button" className={cn(c.quiet, Number(typed) === n && c.choiceOn)} onClick={() => onType(String(n))}>
              ${n}
            </button>
          ))}
    </div>
  );
}

export interface Slide {
  /** Two slides that must never be one: what stands under a thumb halfway
   *  along must not turn into something else. */
  id: string;
  /** One that is off says why on itself, so nothing has to be explained around
   *  it. */
  label: string;
  /** Green saves and pays in, rose undoes, red fires Big Red. */
  tone?: "green" | "rose" | "red";
  ready: boolean;
  /** It is on its way. */
  busy?: boolean;
  go: () => void;
}

/** The way back from what the slide would do. It sends nothing. */
export interface Other {
  label: string;
  ready: boolean;
  go: () => void;
}

export function Foot({ said, slide, other, over = false }: { said?: Said | null; slide: Slide | null; other?: Other | null; /** A list runs under it. */ over?: boolean }) {
  if (!slide && !said) return null;
  return (
    <div className={cn(c.foot, over && c.footOver)}>
      {said ? (
        <p role="status" className={cn(c.said, said.kind === "ok" && c.good, said.kind === "err" && c.bad)}>
          {said.kind === "ok" ? <Check size={15} strokeWidth={2.8} aria-hidden="true" /> : null}
          {said.text}
        </p>
      ) : null}
      {slide ? (
        <div className={cn(c.slide, !slide.ready && !slide.busy && c.slideOff)}>
          <SlideToConfirm
            key={slide.id}
            label={slide.label}
            side={slide.tone === "rose" ? "sell" : "buy"}
            red={slide.tone === "red"}
            ready={slide.ready && !slide.busy}
            busy={slide.busy === true}
            onConfirm={slide.go}
          />
        </div>
      ) : null}
      {other ? (
        <button type="button" className={c.other} disabled={!other.ready} onClick={other.go}>
          {other.label}
        </button>
      ) : null}
    </div>
  );
}

/** What else can be done here. Its button brings out its own slide and a second
 *  tap puts it away, as the X of a waiting order does (OrderDrawers). */
export interface Act {
  /** What it is known by too: its slide may change with what it asks. */
  name: string;
  slide: Slide;
  /** What it asks for first. */
  ask?: ReactNode;
}

export function ActsFoot({
  acts,
  slide,
  other,
  said,
  sent,
}: {
  acts: readonly Act[];
  /** The drawer's own slide, while none of the others is out. */
  slide: Slide | null;
  /** The way back from something picked and not saved yet. It takes the others'
   *  place until it is one or the other: a drawer that grew instead would put
   *  another button under the finger that picked. */
  other?: Other | null;
  said: Said | null;
  /** A new one each time something went through: its slide goes away then. */
  sent: unknown;
}) {
  const [out, setOut] = useState<string | null>(null);
  useEffect(() => setOut(null), [sent]);
  const act = other ? null : (acts.find((a) => a.name === out) ?? null);
  const busy = slide?.busy === true || acts.some((a) => a.slide.busy);
  return (
    <>
      {other ? (
        <div className={c.acts}>
          <button type="button" className={c.quiet} disabled={!other.ready} onClick={other.go}>
            {other.label}
          </button>
        </div>
      ) : acts.length > 0 ? (
        <div className={cn(c.acts, acts.length > 3 && c.actsMany)}>
          {acts.map((a) => (
            <button
              key={a.name}
              type="button"
              aria-expanded={a === act}
              disabled={busy}
              className={cn(c.quiet, a === act && c.choiceOn)}
              onClick={() => setOut(a === act ? null : a.name)}
            >
              {a.name}
            </button>
          ))}
        </div>
      ) : null}
      {act?.ask}
      <Foot said={act && said?.kind === "ok" ? null : said} slide={act ? act.slide : slide} />
    </>
  );
}

/** Draws again every `ms`, for a drawer that counts down to something. */
export function useTick(ms: number) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const id = window.setInterval(again, ms);
    return () => window.clearInterval(id);
  }, [ms]);
}

/** "4d 2h", "5h 12m", "1h", "12m": how long until then. */
export function untilWords(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  const d = Math.floor(mins / 1_440);
  const h = Math.floor((mins % 1_440) / 60);
  const m = mins % 60;
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** What the drawer's own close asks first: true when it only closed something
 *  standing over the drawer. */
export type Back = MutableRefObject<(() => boolean) | null>;

/** The search is open: the drawer's close closes it first. */
export function useAdding(back: Back) {
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!adding) return;
    back.current = () => {
      setAdding(false);
      return true;
    };
    return () => {
      back.current = null;
    };
  }, [adding, back]);
  return [adding, setAdding] as const;
}
