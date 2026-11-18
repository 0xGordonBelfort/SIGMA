"use client";

// Composer step 4, "Liquidity pair": the asset a launch is priced and traded
// against. Written into the launch once and never set again.
//
// ── LISTING IS NOT ENABLEMENT, AND THE UI MUST NOT PRETEND OTHERWISE ──
// Every listed pair is shown — on Solana the 155-row pump.fun catalogue, on
// Robinhood the registry's own entries — and only the rows the caller's
// `availabilityFor` passes can be picked. Why a row is grey is DERIVED
// (pairAvailability.ts, in the registry's own sentences) and only DISPLAYED
// here. A picker that offers a pair the chain will reject is the same defect as
// a status page asserting its own health: it looks complete and is lying.
//
// As of 2026-10-17 that means 1 of 155 on Solana (SOL). The other 154 lead with
// "pair markets aren't switched on yet": the f294aa37 launchpad HAS the quote
// vault, but the app cannot trade a pair market (F216) and trade accounting is
// SOL-only (F217); 82 of them are also Token-2022, and the program admits only
// 9-decimal pair assets. On Robinhood, ETH is selectable and USDG is not — the
// EVM curve takes only ETH. (This header said "93 pairs … 92 … 67" against a
// 155/82 catalogue until 2026-10-17.) When those facts move, rows light up with
// no change to this file.
//
// ── THE PICKER OWNS NO POLICY ──
// It never reads the transport flags or calls the availability derivation
// itself — both arrive through `availabilityFor`, and verify-pump-pairs §6c
// fails if this file imports either. The tabs and rows come from pairTabs.ts,
// which that gate reads too, so the tab map it proves is the one rendered here.

import * as React from "react";
import { PUMP_PAIRS_SOURCE } from "@/lib/launchpad/pumpPairs";
import type { QuoteChain } from "@/lib/launchpad/quoteAssets";
import {
  PAIR_TABS,
  dominantFirstReason,
  pairPlacementOf,
  pairRowsFor,
  type PairAvailability,
  type PairRow,
  type PairTabId,
} from "@/lib/launchpad/pairTabs";
import { TileAvatar } from "@/components/brand/TileAvatar";

export type { PairAvailability, PairRow } from "@/lib/launchpad/pairTabs";

const CHAIN_NAME: Record<QuoteChain, string> = { solana: "Solana", robinhood: "Robinhood" };

type Scored = { readonly row: PairRow; readonly a: PairAvailability };

/** A derived reason, made safe to splice into a sentence: some end in a full
 *  stop (the holders sentence does), most do not. */
const asClause = (r: string) => r.replace(/\.\s*$/, "");

// ── THE SCALE RULE (founder, app-wide): the same design at a smaller size ──
// The whole picker is ONE block with ONE factor k = the section's own border
// box ÷ the width its composition needs, clamped 0.5..1, and every dimension
// inside it is `design × k` — the header, the search field, the class tabs,
// the rows, the copy, padding, gaps, the avatar tile and the list's max
// height. One k for the lot, so nothing in the section sits at full size
// beside a part that was shrunk (mobile review 2026-11-18, round 2). At k = 1
// no inline style is emitted at all, so the desktop picker is byte-for-byte
// the classes below.
//  · Below `sm` (one column of rows) the design is SECTION_DESIGN_W: a 300 px
//    row cell — the narrowest that holds "Advanced liquidity options"
//    untruncated beside its icon and hint — plus the section's 2 × 16 px
//    padding.
//  · From `sm` (two columns) it is two such cells, the 6 px gap and padding.
// Type never goes under 9 px (the picker's smallest design size, the T22 /
// tab-label pills). The class-tab sub-line wraps at its spaces ("0 /
// available / · 65 / listed", the number glued to its dot) instead of
// ellipsizing, so every count stays on screen at every width.
// The 1 → 2 column hop of the row grid at `sm` is a breakpoint hop the
// founder has not yet ruled on (mobile survey Q9) and is left as it is.
const ROW_DESIGN_W = 300;
const SECTION_PAD = 16;
const SECTION_DESIGN_W = ROW_DESIGN_W + 2 * SECTION_PAD;
const SECTION_DESIGN_W_SM = 2 * ROW_DESIGN_W + 6 + 2 * SECTION_PAD;
const MIN_TEXT_PX = 9;
const clampK = (raw: number) => (!Number.isFinite(raw) || raw <= 0 ? 1 : Math.min(1, Math.max(0.5, raw)));

/** Scaled type: `design × k` with its line height (design leading × k), never
 *  under MIN_TEXT_PX. Undefined at k = 1 so the classes alone style desktop. */
function scaledType(k: number, size: number, leading: number): React.CSSProperties | undefined {
  if (k >= 1) return undefined;
  const fs = Math.max(MIN_TEXT_PX, size * k);
  return { fontSize: `${fs.toFixed(2)}px`, lineHeight: `${((fs * leading) / size).toFixed(2)}px` };
}
const scaledPx = (k: number, n: number) => `${(n * k).toFixed(2)}px`;
/** `style` for a block at k: undefined at k = 1, else the given dimensions. */
const at = (k: number, css: () => React.CSSProperties): React.CSSProperties | undefined => (k < 1 ? css() : undefined);

/** [ref, k] for the section: its border-box width (set by its parent, so the
 *  scaled padding inside it cannot feed back) against the design width of the
 *  column count Tailwind's `sm` gives the row grid. k = 1 until the first
 *  measurement, so the first paint is the design. */
function useSectionScale<T extends HTMLElement>() {
  const ref = React.useRef<T>(null);
  const [k, setK] = React.useState(1);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sm = window.matchMedia("(min-width: 640px)");
    const compute = () => {
      const w = el.getBoundingClientRect().width;
      if (w <= 0) return;
      const next = clampK(w / (sm.matches ? SECTION_DESIGN_W_SM : SECTION_DESIGN_W));
      setK((prev) => (Math.abs(prev - next) > 0.002 ? next : prev));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    sm.addEventListener("change", compute);
    return () => {
      ro.disconnect();
      sm.removeEventListener("change", compute);
    };
  }, []);
  return [ref, k] as const;
}

export function PairPicker({
  value,
  onChange,
  availabilityFor,
  chain,
  collapsibleAdvanced = false,
}: {
  value: string;
  onChange: (key: string) => void;
  /** Injected so this component owns no policy — the caller derives it
   *  (availabilityForPair, with the launch's split as context). A picker that
   *  decides its own gating is a second source of truth about what the chain
   *  accepts. */
  availabilityFor: (p: PairRow) => PairAvailability;
  /** Which chain's pairs to list. Required: before it existed, a Robinhood
   *  launch was shown 155 Solana mints and its pick was silently ignored. */
  chain: QuoteChain;
  /** The create console's shape (founder 2026-11-08): the chain's coin and,
   *  beside it, an "Advanced liquidity options" bubble of the same size,
   *  collapsed by default. Opening it reveals the search and the class tabs
   *  — nothing about WHAT can be picked changes, only how much of the page
   *  the list takes before someone asks for it. The composer keeps the
   *  always-open layout. */
  collapsibleAdvanced?: boolean;
}) {
  const uid = React.useId();
  const [q, setQ] = React.useState("");
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  // Remembered per chain, so switching chains and back keeps the creator's tab.
  const [tabByChain, setTabByChain] = React.useState<Partial<Record<QuoteChain, PairTabId>>>({});
  const tabRefs = React.useRef<Partial<Record<PairTabId, HTMLButtonElement | null>>>({});
  const [sectionRef, k] = useSectionScale<HTMLElement>();

  const scored = React.useMemo<Scored[]>(
    () => pairRowsFor(chain).map((row) => ({ row, a: availabilityFor(row) })),
    [chain, availabilityFor]
  );
  const pinned = scored.filter((s) => pairPlacementOf(s.row.class) === "pinned");
  const tabs = PAIR_TABS.map((tab) => {
    const rows = scored.filter((s) => pairPlacementOf(s.row.class) === tab.id);
    return { tab, rows, available: rows.filter((s) => s.a.selectable).length };
  });
  const selectableCount = scored.filter((s) => s.a.selectable).length;

  const defaultTab = (tabs.find((t) => t.rows.length > 0) ?? tabs[0]).tab.id;
  const active = tabs.find((t) => t.tab.id === (tabByChain[chain] ?? defaultTab)) ?? tabs[0];
  const tabLabelOf = (row: PairRow) => {
    const place = pairPlacementOf(row.class);
    return place === "pinned" ? "Native" : PAIR_TABS.find((t) => t.id === place)?.label ?? "";
  };

  // Search spans every tab. The pinned row is always on screen, so it is left
  // out of the results rather than shown twice.
  const needle = q.trim().toLowerCase();
  const matches = needle
    ? scored.filter(
        ({ row }) =>
          pairPlacementOf(row.class) !== "pinned" &&
          (row.symbol.toLowerCase().includes(needle) ||
            row.name.toLowerCase().includes(needle) ||
            row.issuer.toLowerCase().includes(needle) ||
            (row.address ?? "").toLowerCase().startsWith(needle))
      )
    : [];

  const picked = scored.find((s) => s.row.key === value) ?? null;
  // A non-native pick lives in the list, so the list stays open while it is
  // the pick — collapsing it would hide the selected row.
  const pickedInList = picked !== null && pairPlacementOf(picked.row.class) !== "pinned";
  const showAdvanced = !collapsibleAdvanced || advancedOpen || pickedInList;

  const selectTab = (id: PairTabId) => setTabByChain((m) => ({ ...m, [chain]: id }));
  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = tabs.length;
    const j =
      e.key === "ArrowRight" ? (i + 1) % n
      : e.key === "ArrowLeft" ? (i - 1 + n) % n
      : e.key === "Home" ? 0
      : e.key === "End" ? n - 1
      : null;
    if (j === null) return;
    e.preventDefault();
    const id = tabs[j].tab.id;
    selectTab(id);
    tabRefs.current[id]?.focus();
  };

  // ⚠️ grid-cols-[minmax(0,1fr)], NOT the implicit track: below sm an
  // implicit `auto` column sizes to the rows' min-content — the full nowrap
  // width of a greyed row's reason line — so `truncate` never engaged and the
  // list pushed the page to 646–756 px at 390 (e2e sweep 2026-11-17).
  const renderRows = (list: readonly Scored[], withTabLabel: boolean) => (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5 sm:grid-cols-2" style={at(k, () => ({ gap: scaledPx(k, 6) }))}>
      {list.map(({ row, a }) => (
        <li key={row.key} className="min-w-0">
          <PairRowButton
            row={row}
            a={a}
            selected={value === row.key}
            onPick={onChange}
            tabLabel={withTabLabel ? tabLabelOf(row) : null}
            k={k}
          />
        </li>
      ))}
    </ul>
  );

  const allGrey = active.rows.length > 0 && active.available === 0;
  const dominant = allGrey ? dominantFirstReason(active.rows.map((s) => s.a)) : null;

  return (
    <section
      ref={sectionRef}
      className="rounded-xl border border-ink-700 bg-ink-800 p-4"
      style={at(k, () => ({ padding: scaledPx(k, SECTION_PAD), borderRadius: scaledPx(k, 12) }))}
      aria-labelledby={`${uid}-h`}
    >
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2" style={at(k, () => ({ marginBottom: scaledPx(k, 12), gap: scaledPx(k, 8) }))}>
        <h3 id={`${uid}-h`} className="text-sm font-semibold text-white" style={scaledType(k, 14, 20)}>
          Liquidity pair
        </h3>
        <span className="font-mono text-xs text-ink-500" style={scaledType(k, 12, 16)}>
          {selectableCount} of {scored.length} available on {CHAIN_NAME[chain]} today
        </span>
      </header>

      {value && !picked ? (
        <p role="status" className="mb-3 rounded-avatar border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200" style={at(k, () => ({ marginBottom: scaledPx(k, 12), padding: `${scaledPx(k, 8)} ${scaledPx(k, 12)}`, ...scaledType(k, 12, 16) }))}>
          Your current pick isn&apos;t a {CHAIN_NAME[chain]} pair — choose one below.
        </p>
      ) : picked && !picked.a.selectable ? (
        <p role="status" className="mb-3 rounded-avatar border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200" style={at(k, () => ({ marginBottom: scaledPx(k, 12), padding: `${scaledPx(k, 8)} ${scaledPx(k, 12)}`, ...scaledType(k, 12, 16) }))}>
          {picked.row.symbol} can&apos;t be the pair right now: {asClause(picked.a.reasons[0] ?? "")}.
        </p>
      ) : null}

      {/* The chain's own coin, above the tabs: the default, and today the one
          row a launch can pick. */}
      {pinned.length > 0 ? (
        <div className="mb-3" style={at(k, () => ({ marginBottom: scaledPx(k, 12) }))}>
          <p className="mb-1.5 text-[11px] font-medium text-ink-500" style={at(k, () => ({ marginBottom: scaledPx(k, 6), ...scaledType(k, 11, 16.5) }))}>{CHAIN_NAME[chain]}&apos;s own coin</p>
          {collapsibleAdvanced ? (
            // The SOL bubble as-is, and the Advanced bubble beside it in the
            // same grid cell size (the two-column grid renderRows uses).
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 sm:grid-cols-2" style={at(k, () => ({ gap: scaledPx(k, 6) }))}>
              {pinned.map(({ row, a }) => (
                <PairRowButton key={row.key} row={row} a={a} selected={value === row.key} onPick={onChange} tabLabel={null} k={k} />
              ))}
              <button
                type="button"
                aria-expanded={showAdvanced}
                aria-controls={`${uid}-advanced`}
                // While the pick lives in the list the list cannot close (it
                // would hide the selected row), so the toggle is inert rather
                // than a dead click that flips hidden state — pick the chain's
                // coin again to collapse it.
                disabled={pickedInList}
                title={pickedInList ? `${picked?.row.symbol} is picked from this list — pick ${pinned[0]?.row.symbol ?? "the chain's coin"} to collapse it.` : undefined}
                onClick={() => setAdvancedOpen((v) => !v)}
                style={k < 1 ? { gap: scaledPx(k, 10), padding: `${scaledPx(k, 8)} ${scaledPx(k, 10)}` } : undefined}
                className={`flex w-full items-center gap-2.5 rounded-avatar border px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 ${
                  pickedInList
                    ? "cursor-default border-ink-500 bg-ink-900"
                    : showAdvanced
                      ? "border-ink-500 bg-ink-900"
                      : "border-ink-600 bg-ink-900 hover:border-ink-500"
                }`}
              >
                <span
                  aria-hidden
                  style={k < 1 ? { width: scaledPx(k, 32), height: scaledPx(k, 32), ...scaledType(k, 11, 16.5) } : undefined}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-avatar border border-ink-600 bg-ink-800 font-mono text-[11px] font-semibold text-ink-300"
                >
                  {showAdvanced ? "−" : "+"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-white" style={scaledType(k, 14, 20)}>Advanced liquidity options</span>
                  <span className="block truncate text-[11px] text-ink-500" style={scaledType(k, 11, 16.5)}>
                    {PAIR_TABS.map((t) => t.label).join(" · ")} — {scored.length - pinned.length} listed
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-500" style={scaledType(k, 10, 15)}>{pickedInList ? "Picked" : showAdvanced ? "Hide" : "Open"}</span>
              </button>
            </div>
          ) : (
            renderRows(pinned, false)
          )}
        </div>
      ) : null}

      <div id={`${uid}-advanced`} hidden={!showAdvanced}>
      <div className="mb-3 flex gap-2" style={at(k, () => ({ marginBottom: scaledPx(k, 12), gap: scaledPx(k, 8) }))}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && q) {
              e.preventDefault();
              setQ("");
            }
          }}
          placeholder="Search every tab — symbol, name, issuer or address"
          style={at(k, () => ({ padding: `${scaledPx(k, 8)} ${scaledPx(k, 12)}`, ...scaledType(k, 14, 20) }))}
          className="min-w-0 flex-1 rounded-avatar border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white placeholder:text-ink-500 focus:border-ink-500 focus:outline-none"
          aria-label="Search pairs in every tab"
        />
        {q ? (
          <button
            type="button"
            onClick={() => setQ("")}
            style={at(k, () => ({ padding: `0 ${scaledPx(k, 12)}`, ...scaledType(k, 12, 16) }))}
            className="shrink-0 rounded-avatar border border-ink-600 bg-ink-900 px-3 text-xs text-ink-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
          >
            Clear
          </button>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {needle ? `${matches.length} ${matches.length === 1 ? "pair matches" : "pairs match"} across every tab` : ""}
      </p>

      {needle ? (
        <div role="region" aria-label="Search results across every tab">
          {matches.length > 0 ? (
            <div className="max-h-[420px] overflow-y-auto pr-1" style={at(k, () => ({ maxHeight: scaledPx(k, 420), paddingRight: scaledPx(k, 4) }))}>{renderRows(matches, true)}</div>
          ) : (
            <p className="py-6 text-center text-sm text-ink-400" style={at(k, () => ({ padding: `${scaledPx(k, 24)} 0`, ...scaledType(k, 14, 20) }))}>No pair matches “{q.trim()}”.</p>
          )}
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Pair classes"
            style={at(k, () => ({ gap: scaledPx(k, 4), padding: scaledPx(k, 4), marginBottom: scaledPx(k, 12) }))}
            className="mb-3 grid grid-cols-4 gap-1 rounded-avatar bg-ink-900 p-1"
          >
            {tabs.map(({ tab, rows, available }, i) => {
              const on = tab.id === active.tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${uid}-tab-${tab.id}`}
                  aria-selected={on}
                  aria-controls={`${uid}-panel`}
                  tabIndex={on ? 0 : -1}
                  onClick={() => selectTab(tab.id)}
                  onKeyDown={(e) => onTabKey(e, i)}
                  style={at(k, () => ({ padding: scaledPx(k, 6) }))}
                  className={`min-w-0 rounded-avatar px-1.5 py-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 ${
                    on ? "bg-white/10 text-white" : "text-ink-400 hover:text-white"
                  }`}
                >
                  <span className="block truncate text-xs font-medium" style={scaledType(k, 12, 16)}>{tab.label}</span>
                  {/* Wraps at its spaces in a narrow tab, never ellipsized:
                      the number is glued to its dot (no-break space), and a
                      word wider than the tab breaks inside itself only as a
                      last resort, so every count stays readable. */}
                  <span className="block font-mono text-[10px] leading-tight text-ink-500 hyphens-auto [overflow-wrap:anywhere]" style={scaledType(k, 10, 12.5)}>
                    {available} available ·{"\u00a0"}{rows.length} listed
                  </span>
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            id={`${uid}-panel`}
            aria-labelledby={`${uid}-tab-${active.tab.id}`}
            tabIndex={0}
            className="rounded-avatar focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
          >
            {active.rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-400" style={at(k, () => ({ padding: `${scaledPx(k, 24)} 0`, ...scaledType(k, 14, 20) }))}>
                Nothing is listed under {active.tab.label} on {CHAIN_NAME[chain]} yet.
              </p>
            ) : (
              <>
                {dominant ? (
                  <p className="mb-2 text-[11px] leading-relaxed text-ink-400" style={at(k, () => ({ marginBottom: scaledPx(k, 8), ...scaledType(k, 11, 17.875) }))}>
                    None of these can be picked: {asClause(dominant.reason)}
                    {dominant.count < active.rows.length
                      ? ` (the first reason on ${dominant.count} of ${active.rows.length} — hover a row for its own)`
                      : ""}
                    .
                  </p>
                ) : null}
                <div className="max-h-[420px] overflow-y-auto pr-1" style={at(k, () => ({ maxHeight: scaledPx(k, 420), paddingRight: scaledPx(k, 4) }))}>{renderRows(active.rows, false)}</div>
              </>
            )}
          </div>
        </>
      )}

      </div>

      <p className="mt-3 text-[11px] leading-relaxed text-ink-500" style={at(k, () => ({ marginTop: scaledPx(k, 12), ...scaledType(k, 11, 17.875) }))}>
        {chain === "solana" ? (
          <>
            Decimals and token program for every row were read from the mint account on chain, not
            from{" "}
            <a href={PUMP_PAIRS_SOURCE} className="underline hover:text-ink-300">
              the published list
            </a>
            .{" "}
          </>
        ) : (
          <>Robinhood rows come from Sigma&apos;s quote registry. </>
        )}
        A greyed row is listed but can&apos;t be picked yet — its first reason is on the row; hover
        it for all of them. The pair is written into the launch once and never set again.
      </p>
    </section>
  );
}

function PairRowButton({
  row,
  a,
  selected,
  onPick,
  tabLabel,
  k = 1,
}: {
  row: PairRow;
  a: PairAvailability;
  selected: boolean;
  onPick: (key: string) => void;
  tabLabel: string | null;
  /** The row block's scale factor (see the scale rule above PairPicker). */
  k?: number;
}) {
  const scaled = k < 1;
  return (
    <button
      type="button"
      // `disabled` keeps grey rows out of the tab order (a 65-row Stocks tab
      // would otherwise be 65 tab stops); screen readers still read them, the
      // first reason as part of the name and every reason through `title`.
      disabled={!a.selectable}
      aria-pressed={selected}
      onClick={() => a.selectable && onPick(row.key)}
      title={a.selectable ? undefined : a.reasons.join(" · ")}
      style={scaled ? { gap: scaledPx(k, 10), padding: `${scaledPx(k, 8)} ${scaledPx(k, 10)}` } : undefined}
      className={`flex w-full items-center gap-2.5 rounded-avatar border px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 ${
        selected
          ? "border-emerald-500/60 bg-emerald-500/10"
          : a.selectable
            ? "border-ink-600 bg-ink-900 hover:border-ink-500"
            : "cursor-not-allowed border-ink-700/60 bg-ink-900/40 opacity-55"
      }`}
    >
      {scaled ? (
        // The 32 px tile drawn at k: a box of 32k holding the tile scaled
        // from its own centre, so its glyph, radius and border shrink with it.
        <span aria-hidden className="relative shrink-0" style={{ width: scaledPx(k, 32), height: scaledPx(k, 32) }}>
          <span className="absolute left-1/2 top-1/2 flex" style={{ transform: `translate(-50%, -50%) scale(${k.toFixed(4)})` }}>
            <TileAvatar seed={row.address ?? row.symbol} alt="" size="sm" />
          </span>
        </span>
      ) : (
        <TileAvatar seed={row.address ?? row.symbol} alt="" size="sm" />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5" style={scaled ? { gap: scaledPx(k, 6) } : undefined}>
          <span className="truncate text-sm font-medium text-white" style={scaledType(k, 14, 20)}>{row.symbol}</span>
          {row.tokenProgram === "token-2022" ? (
            <span className="rounded-avatar bg-amber-500/15 px-1 py-px text-[9px] font-semibold text-amber-300" title="Token-2022 mint">
              <span aria-hidden>T22</span>
              <span className="sr-only">Token-2022</span>
            </span>
          ) : null}
          {tabLabel ? (
            <span className="rounded-avatar bg-white/5 px-1 py-px text-[9px] font-medium text-ink-400">{tabLabel}</span>
          ) : null}
          <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-500" style={scaledType(k, 10, 15)}>
            <span aria-hidden>{row.decimals}dp</span>
            <span className="sr-only">{row.decimals} decimals</span>
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-ink-400" style={scaled ? { ...scaledType(k, 11, 16.5), marginTop: scaledPx(k, 2) } : undefined}>{row.name}</span>
        {!a.selectable && a.reasons[0] ? (
          <span className="mt-0.5 block truncate text-[10px] text-ink-500" style={scaled ? { ...scaledType(k, 10, 15), marginTop: scaledPx(k, 2) } : undefined}>{a.reasons[0]}</span>
        ) : null}
      </span>
    </button>
  );
}
