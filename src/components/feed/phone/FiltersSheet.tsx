"use client";

// The Filters drawer of the phone's For You and Following: the founder's picture of
// 2026-12-28, on the drawer the DEX page's own filters have (feed/home/HomeFiltersSheet, whose
// sheet, title row, pill and menu these are).
//
// It works on a draft. Save puts it to the list and keeps it for the next visit; closing the
// drawer any other way leaves the list as it was. With nothing ticked there would be no list,
// so there is nothing to save.
//
// What nobody can say of a real account yet is not asked: what somebody has in all, and the
// round sums they are up by (`known`).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import d from "@/components/feed/home/filtersSheet.module.css";
import { cn } from "@/lib/utils";
import { ASSETS, EVERYTHING, SIZES, TYPES, WORTHS, boundsError, isEverything, type Bounds, type FeedFilter, type FeedType } from "./feedFilter";
import s from "./homeFeed.module.css";

export interface Known {
  milestones: boolean;
  worth: boolean;
}

function Typed({ of, value, onChange }: { of: string; value: Bounds; onChange: (next: Bounds) => void }) {
  const error = boundsError(value);
  const field = (side: "min" | "max", hint: string) => (
    <input
      value={value[side]}
      onChange={(e) => onChange({ ...value, [side]: e.target.value })}
      placeholder={hint}
      aria-label={`${hint} ${of.toLowerCase()}`}
      inputMode="text"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="done"
      aria-invalid={error !== null}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
  return (
    <>
      <div className={s.typed}>
        {field("min", "Min")}
        {field("max", "Max")}
      </div>
      {error ? (
        <p className={d.error} role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

export function FiltersSheet({ filter, known, onSave, onClose }: { filter: FeedFilter; known: Known; onSave: (next: FeedFilter) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(filter);
  const [menu, setMenu] = useState(false);
  const fits = (typed: string) => (WORTHS as readonly string[]).includes(typed);
  const [custom, setCustom] = useState(() => filter.worth.max !== "" || !fits(filter.worth.min));
  const sheetRef = useRef<HTMLDivElement>(null);
  const edit = (part: Partial<FeedFilter>) => setDraft((f) => ({ ...f, ...part }));

  // The page behind does not scroll while the drawer is up.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    sheetRef.current?.focus();
    return () => {
      root.style.overflow = before;
    };
  }, []);
  // Escape closes the menu, then the drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (menu) setMenu(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, onClose]);

  const types = TYPES.filter(([key]) => key !== "milestones" || known.milestones);
  const isOn = (key: FeedType) => !draft.without.includes(key);
  const none = types.every(([key]) => !isOn(key));
  const invalid = none || boundsError(draft.worth) !== null || boundsError(draft.cap) !== null;
  const tiles = (label: string, values: readonly string[], isPicked: (v: string) => boolean, onPick: (v: string) => void, more?: { open: boolean; onOpen: () => void }) => (
    <div role="radiogroup" aria-label={label} className={s.tiles} style={{ gridTemplateColumns: `repeat(${more ? values.length : 3}, minmax(0, 1fr))` }}>
      {values.map((v) => (
        <button key={v} type="button" role="radio" aria-checked={isPicked(v)} className={s.tile} onClick={() => onPick(v)}>
          {v ? `>$${v}` : "All"}
        </button>
      ))}
      {more ? (
        <button type="button" aria-expanded={more.open} className={cn(s.tile, s.whole)} onClick={more.onOpen}>
          Custom
        </button>
      ) : null}
    </div>
  );

  return createPortal(
    <>
      <div className={d.scrim} aria-hidden="true" onClick={() => (menu ? setMenu(false) : onClose())} />
      <div ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby="feed-filters-title" tabIndex={-1} className={d.sheet}>
        <span aria-hidden="true" className={d.handle} />
        <div className={d.head}>
          <h2 id="feed-filters-title" className={d.title}>
            Filters
          </h2>
          <button
            type="button"
            className={d.headEnd}
            disabled={isEverything(draft)}
            onClick={() => {
              setDraft(EVERYTHING);
              setCustom(false);
            }}
          >
            Reset
          </button>
        </div>

        <div className={d.pickRow}>
          <span className={d.label}>Asset type</span>
          <button type="button" className={d.pill} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {ASSETS.find(([key]) => key === draft.asset)?.[1]}
            <ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
          {menu ? (
            <>
              <button type="button" className={d.menuCatch} aria-label="Close asset type" onClick={() => setMenu(false)} />
              <div role="menu" aria-label="Asset type" className={d.menu}>
                {ASSETS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={key === draft.asset}
                    className={d.menuItem}
                    onClick={() => {
                      edit({ asset: key });
                      setMenu(false);
                    }}
                  >
                    {label}
                    {key === draft.asset ? <Check size={16} strokeWidth={2.4} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
        <div className={d.divider} style={{ marginTop: 16 }} />

        <div className={s.section}>
          <span className={s.quiet}>Feed type</span>
          <button type="button" className={s.allOf} onClick={() => edit({ without: none ? [] : TYPES.map(([key]) => key) })}>
            {none ? "Select all" : "Deselect all"}
          </button>
        </div>
        <div className={s.kinds}>
          {types.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="checkbox"
              aria-checked={isOn(key)}
              className={s.kind}
              onClick={() => edit({ without: isOn(key) ? [...draft.without, key] : draft.without.filter((k) => k !== key) })}
            >
              {label}
              <span className={cn(s.box, isOn(key) && s.boxOn)}>
                <Check size={13} strokeWidth={3.2} aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>

        <h3 className={s.section}>Minimum size</h3>
        {tiles("Minimum size", SIZES, (v) => draft.size === v, (v) => edit({ size: v }))}

        {known.worth ? (
          <>
            <h3 className={s.section}>Portfolio size</h3>
            {tiles(
              "Portfolio size",
              WORTHS,
              (v) => !custom && draft.worth.min === v,
              (v) => {
                setCustom(false);
                edit({ worth: { min: v, max: "" } });
              },
              { open: custom, onOpen: () => setCustom(true) }
            )}
            {custom ? <Typed of="Portfolio size" value={draft.worth} onChange={(worth) => edit({ worth })} /> : null}
          </>
        ) : null}

        <h3 className={s.section}>Market cap</h3>
        <Typed of="Market cap" value={draft.cap} onChange={(cap) => edit({ cap })} />

        <div className={s.foot}>
          <button
            type="button"
            className={d.save}
            disabled={invalid}
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Save
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
