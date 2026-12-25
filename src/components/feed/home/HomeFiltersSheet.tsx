"use client";

// HomeFiltersSheet — the phone homepage's Filters sheet.
//
// Founder 2026-12-22: "the three-line filter icon next to the category row
// should open the Sigma Filters sheet — reference screenshot of that filter UI
// is coming, match it exactly when it lands." The screenshot came with the
// insert (FOMO's Filters sheet), and this is that sheet: the title with Reset,
// Sort by with its two pills, Age with one, a hairline, then Network,
// Launchpad, Market cap, Liquidity and Volume, and Save. The measures are in
// filtersSheet.module.css.
//
// ── IT EDITS SIGMA FILTERS, NOT A COPY ──
// Launchpad, Age, Market cap, Liquidity and Volume are fields of the preset's
// MIGRATED set — the set the DEX board reads, and the one this homepage's
// market lists read (homeFilters.ts). The sheet works
// on a DRAFT of the preset in use, as the desktop modal does, and Save is the
// store's own apply: it writes the preset and turns the filters on. Closing
// the sheet any other way throws the draft away.
//
// What the sheet does NOT show is still in force: a keyword or a socials
// filter set in the desktop modal narrows this list too. Reset clears the
// whole set back to the baseline for that reason (homeFilters resetDraft).
//
// Sort by and Network are the sheet's own: Sigma Filters has no sort, and its
// chain setting is a scope, not "show this network" (homeFilters.ts says why
// that matters). Sort by's first choice is named after the pill in view, since
// it is that pill's own order.
//
// ── THE ROWS' OWN PAGES ARE NOT IN THE REFERENCE ──
// The screenshot shows the sheet, not what a row opens. Each row opens a page
// inside the same card, in the same type: a list to pick from (Network,
// Launchpad) or a min and a max to type, with a few common floors to tap
// (Market cap, Liquidity, Volume). Bounds are Sigma Filters' own text bounds
// ("3K", "1.5m"), checked by its own rule (predicate rangeError).
//
// Rendered through a portal, above the bottom bar: the page's sideways swipe
// (FeedTabs) is a listener on the page's own tree and never hears a touch in
// here.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { CHAIN_SCOPES, DEX_BOARD_TAB, type ProtocolKey, type RangeFieldKey } from "@/lib/filters/fields";
import { withRange, type FilterConfig, type FilterSet, type Range } from "@/lib/filters/model";
import { rangeError } from "@/lib/filters/predicate";
import { applyConfig, useSigmaFilters } from "@/lib/filters/sigmaFilters";
import { cn } from "@/lib/utils";
import s from "./filtersSheet.module.css";
import { LaunchpadLogo, warmLaunchpadLogos } from "./LaunchpadLogo";
import {
  AGE_PRESETS,
  DEFAULT_SORT,
  LAUNCHPADS,
  SORT_OPTIONS,
  SORT_WINDOWS,
  ageLabel,
  draftOf,
  isBaseline,
  launchpadLabel,
  networkLabel,
  rangeLabel,
  resetDraft,
  setHomeSort,
  useHomeSort,
  type HomeSort,
  type SortBy,
} from "./homeFilters";

type RangePage = "mcap" | "liquidity" | "volume";
type Page = "root" | "network" | "launchpad" | RangePage;
type MenuKey = "sort" | "window" | "age" | null;

/** The three dollar rows: the Sigma Filters field each one is, and a few
 *  common floors to tap. */
const RANGES: Record<RangePage, { key: RangeFieldKey; label: string; floors: readonly string[] }> = {
  mcap: { key: "metrics.mcap", label: "Market cap", floors: ["10K", "100K", "1M", "10M"] },
  liquidity: { key: "metrics.liquidity", label: "Liquidity", floors: ["5K", "25K", "100K", "1M"] },
  volume: { key: "metrics.volume24h", label: "Volume", floors: ["10K", "100K", "1M", "10M"] },
};

const PAGE_TITLE: Record<Page, string> = {
  root: "Filters",
  network: "Network",
  launchpad: "Launchpad",
  mcap: RANGES.mcap.label,
  liquidity: RANGES.liquidity.label,
  volume: RANGES.volume.label,
};

const rangeOf = (set: FilterSet, page: RangePage): Range =>
  page === "mcap" ? set.metrics.mcap : page === "liquidity" ? set.metrics.liquidity : set.metrics.volume24h;

export function HomeFiltersSheet({
  pillLabel,
  onClose,
}: {
  /** The pill in view ("Trending", "Top Gainers"): the name of its own order. */
  pillLabel: string;
  onClose: () => void;
}) {
  const state = useSigmaFilters();
  const savedSort = useHomeSort();
  // The draft: the preset in use and the saved order, copied once, as the
  // sheet opens (it is mounted only while open).
  const [draft, setDraft] = useState<FilterConfig>(() => draftOf(state));
  const [order, setOrder] = useState<HomeSort>(savedSort);
  const [page, setPage] = useState<Page>("root");
  const [menu, setMenu] = useState<MenuKey>(null);
  useEffect(warmLaunchpadLogos, []);
  const sheetRef = useRef<HTMLDivElement>(null);

  const set = draft.sets[DEX_BOARD_TAB];
  const editSet = useCallback((next: FilterSet) => {
    setDraft((d) => ({ ...d, sets: { ...d.sets, [DEX_BOARD_TAB]: next } }));
  }, []);

  // The page behind does not scroll while the sheet is up.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    sheetRef.current?.focus();
    return () => {
      root.style.overflow = before;
    };
  }, []);

  // Escape steps back one layer at a time: a menu, a row's page, the sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (menu) setMenu(null);
      else if (page !== "root") setPage("root");
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, page, onClose]);

  const invalid = (["mcap", "liquidity", "volume"] as const).some(
    (p) => rangeError(rangeOf(set, p), "$") !== null
  );
  const pristine =
    isBaseline(draft) &&
    order.by === DEFAULT_SORT.by &&
    order.window === DEFAULT_SORT.window &&
    order.network === DEFAULT_SORT.network;

  const save = () => {
    // The store's own apply: writes the preset in use and turns the filters on.
    applyConfig(state.active, draft);
    setHomeSort(order);
    onClose();
  };

  const reset = () => {
    setDraft((d) => resetDraft(d));
    setOrder(DEFAULT_SORT);
  };

  const sortLabel =
    order.by === "auto" ? pillLabel : (SORT_OPTIONS.find((o) => o.key === order.by)?.label ?? pillLabel);

  const body =
    page === "root" ? (
      <>
        <div className={s.pickRow}>
          <span className={s.label}>Sort by</span>
          <div className={s.pills}>
            <button
              type="button"
              className={s.pill}
              aria-haspopup="menu"
              aria-expanded={menu === "sort"}
              onClick={() => setMenu(menu === "sort" ? null : "sort")}
            >
              {sortLabel}
              <ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={s.pill}
              aria-haspopup="menu"
              aria-expanded={menu === "window"}
              aria-label={`Over ${order.window}`}
              onClick={() => setMenu(menu === "window" ? null : "window")}
            >
              {order.window}
              <ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
          {menu === "sort" ? (
            <Menu
              label="Sort by"
              options={[{ key: "auto", label: pillLabel }, ...SORT_OPTIONS]}
              value={order.by}
              onPick={(by) => {
                setOrder((o) => ({ ...o, by: by as SortBy }));
                setMenu(null);
              }}
              onClose={() => setMenu(null)}
            />
          ) : null}
          {menu === "window" ? (
            <Menu
              label="Over"
              options={SORT_WINDOWS.map((w) => ({ key: w, label: w }))}
              value={order.window}
              onPick={(w) => {
                setOrder((o) => ({ ...o, window: w as HomeSort["window"] }));
                setMenu(null);
              }}
              onClose={() => setMenu(null)}
            />
          ) : null}
        </div>

        <div className={s.pickRow}>
          <span className={s.label}>Age</span>
          <button
            type="button"
            className={s.pill}
            aria-haspopup="menu"
            aria-expanded={menu === "age"}
            onClick={() => setMenu(menu === "age" ? null : "age")}
          >
            {ageLabel(set.audit.age)}
            <ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
          {menu === "age" ? (
            <Menu
              label="Age"
              options={AGE_PRESETS.map((p) => ({ key: p.label, label: p.label }))}
              value={ageLabel(set.audit.age)}
              onPick={(label) => {
                const preset = AGE_PRESETS.find((p) => p.label === label);
                if (preset) editSet(withRange(set, "audit.age", preset.range));
                setMenu(null);
              }}
              onClose={() => setMenu(null)}
            />
          ) : null}
        </div>

        <div className={s.divider} />

        <div className={s.rows}>
          <Row label="Network" value={networkLabel(order.network)} isSet={order.network !== "all"} onOpen={() => setPage("network")} />
          <Row
            label="Launchpad"
            value={launchpadLabel(set.protocols)}
            mark={set.protocols !== "all" && set.protocols.length === 1 ? <LaunchpadLogo launchpad={set.protocols[0]} size={18} /> : null}
            isSet={set.protocols !== "all"}
            onOpen={() => setPage("launchpad")}
          />
          {(["mcap", "liquidity", "volume"] as const).map((p) => {
            const text = rangeLabel(rangeOf(set, p));
            return (
              <Row key={p} label={RANGES[p].label} value={text} isSet={text !== "All"} onOpen={() => setPage(p)} />
            );
          })}
        </div>

        <div className={s.spacer} />
        <button type="button" className={s.save} onClick={save} disabled={invalid}>
          Save
        </button>
      </>
    ) : page === "network" ? (
      <div className={s.options} role="radiogroup" aria-label="Network">
        {CHAIN_SCOPES.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={order.network === key}
            className={s.option}
            onClick={() => {
              setOrder((o) => ({ ...o, network: key }));
              setPage("root");
            }}
          >
            {label}
            {order.network === key ? <Check size={18} strokeWidth={2.4} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    ) : page === "launchpad" ? (
      <>
        <div className={s.options} role="group" aria-label="Launchpad">
          <button
            type="button"
            role="checkbox"
            aria-checked={set.protocols === "all"}
            className={s.option}
            onClick={() => editSet({ ...set, protocols: "all" })}
          >
            All
            {set.protocols === "all" ? <Check size={18} strokeWidth={2.4} aria-hidden="true" /> : null}
          </button>
          {LAUNCHPADS.map(({ key, label }) => {
            const on = set.protocols !== "all" && set.protocols.includes(key);
            return (
              <button
                key={key}
                type="button"
                role="checkbox"
                aria-checked={on}
                className={s.option}
                onClick={() => editSet({ ...set, protocols: pickLaunchpad(set.protocols, key) })}
              >
                <span className={s.named}>
                  <LaunchpadLogo launchpad={key} size={22} />
                  {label}
                </span>
                {on ? <Check size={18} strokeWidth={2.4} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
        <div className={s.spacer} />
        <button type="button" className={s.save} onClick={() => setPage("root")}>
          Done
        </button>
      </>
    ) : (
      <RangeBody
        range={rangeOf(set, page)}
        floors={RANGES[page].floors}
        onChange={(patch) => editSet(withRange(set, RANGES[page].key, patch))}
        onDone={() => setPage("root")}
      />
    );

  // What a row's page clears: that row alone.
  const clearPage = () => {
    if (page === "network") setOrder((o) => ({ ...o, network: "all" }));
    else if (page === "launchpad") editSet({ ...set, protocols: "all" });
    else if (page !== "root") editSet(withRange(set, RANGES[page].key, { min: "", max: "" }));
  };
  const pageIsSet =
    page === "network"
      ? order.network !== "all"
      : page === "launchpad"
        ? set.protocols !== "all"
        : page !== "root" && rangeLabel(rangeOf(set, page)) !== "All";

  return createPortal(
    <>
      {/* With a menu down, a tap out here closes the menu alone. (Its own
          catcher reaches no further than the drawer: a box that blurs what is
          behind it holds the fixed boxes inside it.) */}
      <div className={s.scrim} aria-hidden="true" onClick={() => (menu ? setMenu(null) : onClose())} />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="home-filters-title"
        tabIndex={-1}
        className={s.sheet}
      >
        <span aria-hidden="true" className={s.handle} />
        <div className={s.head}>
          {page !== "root" ? (
            <button type="button" className={s.headStart} aria-label="Back to filters" onClick={() => setPage("root")}>
              <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
          <h2 id="home-filters-title" className={s.title}>
            {PAGE_TITLE[page]}
          </h2>
          {page === "root" ? (
            <button type="button" className={s.headEnd} onClick={reset} disabled={pristine}>
              Reset
            </button>
          ) : (
            <button type="button" className={s.headEnd} onClick={clearPage} disabled={!pageIsSet}>
              Clear
            </button>
          )}
        </div>
        {body}
      </div>
    </>,
    document.body
  );
}

/** Launchpad is "All", or the ones ticked. Ticking one while All is on picks
 *  that one alone; unticking the last one, or ticking them all, is All. */
function pickLaunchpad(current: FilterSet["protocols"], key: ProtocolKey): FilterSet["protocols"] {
  if (current === "all") return [key];
  if (current.includes(key)) {
    const rest = current.filter((k) => k !== key);
    return rest.length > 0 ? rest : "all";
  }
  const next = [...current, key];
  return LAUNCHPADS.every((l) => next.includes(l.key)) ? "all" : next;
}

function Row({
  label,
  value,
  mark = null,
  isSet,
  onOpen,
}: {
  label: string;
  value: string;
  /** The value's own logo, before it. */
  mark?: ReactNode;
  isSet: boolean;
  onOpen: () => void;
}) {
  return (
    <button type="button" className={s.row} onClick={onOpen}>
      <span className={s.label}>{label}</span>
      <span className={cn(s.value, isSet && s.valueSet)}>
        {mark}
        {value}
        <ChevronRight size={17} strokeWidth={2} aria-hidden="true" />
      </span>
    </button>
  );
}

function Menu({
  label,
  options,
  value,
  onPick,
  onClose,
}: {
  label: string;
  options: readonly { key: string; label: string }[];
  value: string;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  return (
    <>
      <button type="button" className={s.menuCatch} aria-label={`Close ${label}`} onClick={onClose} />
      <div role="menu" aria-label={label} className={s.menu}>
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            role="menuitemradio"
            aria-checked={o.key === value}
            className={s.menuItem}
            onClick={() => onPick(o.key)}
          >
            {o.label}
            {o.key === value ? <Check size={16} strokeWidth={2.4} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </>
  );
}

function RangeBody({
  range,
  floors,
  onChange,
  onDone,
}: {
  range: Range;
  floors: readonly string[];
  onChange: (patch: Partial<Range>) => void;
  onDone: () => void;
}) {
  const error = rangeError(range, "$");
  return (
    <>
      <div className={s.bounds}>
        <label className={s.bound}>
          Min
          <input
            className={s.input}
            value={range.min}
            onChange={(e) => onChange({ min: e.target.value })}
            placeholder="No min"
            inputMode="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-invalid={error !== null}
          />
        </label>
        <label className={s.bound}>
          Max
          <input
            className={s.input}
            value={range.max}
            onChange={(e) => onChange({ max: e.target.value })}
            placeholder="No max"
            inputMode="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-invalid={error !== null}
          />
        </label>
      </div>
      {error ? (
        <p className={s.error} role="alert">
          {error}
        </p>
      ) : null}
      <div className={s.quicks}>
        {floors.map((floor) => (
          <button
            key={floor}
            type="button"
            className={s.quick}
            aria-pressed={range.min.trim().toLowerCase() === floor.toLowerCase() && range.max.trim() === ""}
            onClick={() => onChange({ min: floor, max: "" })}
          >
            ${floor}+
          </button>
        ))}
      </div>
      <div className={s.spacer} />
      <button type="button" className={s.save} onClick={onDone} disabled={error !== null}>
        Done
      </button>
    </>
  );
}
