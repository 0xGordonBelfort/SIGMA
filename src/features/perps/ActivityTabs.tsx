"use client";
// THE TAB STRIP UNDER THE CHART and the panel of the tab in use (the perps
// mockup's Round 10, with Round 13's filter bar and Round 15's green type;
// built 2026-12-06). It replaces the Positions section of 2026-11-22, which
// was drawn only while a position was open.
// THE STRIP is the middle column's last box, on the page's baseline, at
// every width and for every account: six tabs — Holders, Thesis, TWAPs,
// Positions, Orders, History — and Close All at its right end. THE TAB IN
// USE IS IN GREEN TYPE with nothing behind it, as the ticket's leverage
// label is; a count beside a name is the same green, dimmer. Holders is the
// one in use on load, as in the mockup; the choice is not stored.
// THE PANEL of the tab in use hangs UNDER the strip, 12px below it: from the
// grid's breakpoint up its wrapper takes no height in the column, so it is
// below the page's baseline and the column scrolls down to it (PerpsTab,
// `data-perps-middle`) — the chart and the strip never move when the tab
// changes. Under the breakpoint strip and panel are in the flow.
// WHAT EACH PANEL SHOWS, and only real things:
//   • Holders — there is NO SOURCE in the app for who holds a position in a
//     market. The mockup's table is Pump.fun's own, from a screenshot, with
//     real people's handles: it is not here. With the viewer's demo switch
//     ON (admins, design review) the panel is the mockup's layout — one
//     filter bar, then the table — over made-up sample rows marked as
//     sample (holdersDemo.ts). With the switch OFF it is one plain line and
//     no table, and the tab carries no count.
//   • Thesis — the theses posted about this market (GET /api/perps/theses,
//     the chart's thesis bubbles' own read), newest first, each a link to
//     its market. Real, so its count is real.
//   • TWAPs — the app cannot place a TWAP, so there are none to list, and
//     the panel says so.
//   • Positions — one card per open position (PositionCards.tsx), with each
//     card's TP / SL editor.
//   • Orders — the open orders, EACH WITH ITS CANCEL (TestnetOrders.tsx):
//     the only Cancel for a resting order in the app.
//   • History — the recent fills.
// CLOSE ALL shares one send lock with every card's Save (sendGuard.ts).
// This file itself sends nothing; the two things in it that do are
// PositionCards' and TestnetOrders' own.
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn, formatCompactUsd } from "@/features/max-ai/host";
import { CARD, MICRO } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import { demoHolders, type DemoHolder } from "./holdersDemo";
import { PERPS_ZOOM } from "./pageScale";
import { tickerOf } from "./marketNames";
import { CloseAllButton, PositionList } from "./PositionCards";
import { FOCUS_RING } from "./SidebarSection";
import { useSendGuard } from "./sendGuard";
import { FillsList, OpenOrdersList } from "./TestnetOrders";
import { postedAgo, type PerpThesis } from "./thesisBubbles";
import { useThesesRead } from "./useTheses";
import type { Testnet } from "./useTestnet";

type TabId = "holders" | "thesis" | "twaps" | "positions" | "orders" | "history";
const TABS: readonly { id: TabId; label: string }[] = [
  { id: "holders", label: "Holders" },
  { id: "thesis", label: "Thesis" },
  { id: "twaps", label: "TWAPs" },
  { id: "positions", label: "Positions" },
  { id: "orders", label: "Orders" },
  { id: "history", label: "History" },
];

/** A panel's one plain line: an empty or unavailable state. */
function Line({ children }: { children: ReactNode }) {
  return <p className="px-0.5 text-[12px] text-[#8b938b]">{children}</p>;
}

export function ActivityTabs({
  testnet,
  coin,
  liveMark,
  demo,
}: {
  testnet: Testnet;
  /** The market on screen. */
  coin: string | null;
  /** That market's live mark from the tab's single price feed. */
  liveMark: number | null;
  /** The viewer's demo switch (useDemoMode), from the tab. */
  demo: boolean;
}) {
  const [tab, setTab] = useState<TabId>("holders");
  const guard = useSendGuard();
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const { state } = testnet;
  const account = state.account;
  // The theses are read whichever tab is in use: the tab's count is theirs.
  const theses = useThesesRead(coin);

  // A count is shown only where it is a real one, and only above zero.
  const counts: Partial<Record<TabId, number>> = {
    holders: demo ? demoHolders(demo, 1).length : 0,
    thesis: theses.items.length,
    positions: account?.positions.length ?? 0,
    orders: account?.orders.length ?? 0,
  };

  // The tablist's own keys: the arrows move between tabs and take the tab.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const at = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? TABS.length - 1
          : (at + (e.key === "ArrowLeft" ? -1 : 1) + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    tabRefs.current[TABS[next].id]?.focus();
  };

  // What the account-backed panels say while there is no account to read.
  const noAccount = !state.flagged
    ? null
    : state.error
      ? "The test wallet could not be read."
      : "Loading the test wallet…";

  let panel: ReactNode;
  if (tab === "holders") panel = <HoldersPanel demo={demo} coin={coin} markPx={liveMark} />;
  else if (tab === "thesis") panel = <ThesisPanel read={theses} />;
  else if (tab === "twaps") panel = <Line>No TWAP orders. TWAP orders aren&apos;t available here yet.</Line>;
  else if (tab === "positions")
    panel = account ? (
      <PositionList testnet={testnet} coin={coin} liveMark={liveMark} guard={guard} />
    ) : (
      <Line>{noAccount ?? "No open positions."}</Line>
    );
  else if (tab === "orders") panel = account ? <OpenOrdersList testnet={testnet} /> : <Line>{noAccount ?? "No open orders."}</Line>;
  else panel = account ? <FillsList testnet={testnet} /> : <Line>{noAccount ?? "No fills yet."}</Line>;

  return (
    <>
      {/* THE STRIP. 44px, on the baseline. `data-activity`: the card the
          panel hangs under (the seam arrow never scrolls its top past the
          column's). */}
      <section
        aria-label="Activity"
        data-activity
        // Drawn at the page's factor (pageScale.ts), as the panel under it
        // is; the column that scrolls them is not.
        className={cn(CARD, "flex h-11 min-w-0 shrink-0 items-center justify-between gap-2 pl-3 pr-[22px]", PERPS_ZOOM)}
      >
        <div
          role="tablist"
          aria-label="Activity"
          onKeyDown={onKeyDown}
          className="flex h-7 min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map((t) => {
            const on = tab === t.id;
            const count = counts[t.id] ?? 0;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${t.id}`}
                aria-selected={on}
                aria-controls={`${baseId}-panel`}
                tabIndex={on ? 0 : -1}
                data-activity-tab={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "h-7 shrink-0 whitespace-nowrap rounded-xl px-2.5 text-[13px] font-bold leading-5 transition-colors duration-150",
                  FOCUS_RING,
                  on ? "text-[#4ade80]" : "text-[#8b938b] hover:text-white"
                )}
              >
                {t.label}
                {count > 0 && (
                  <span className={cn("ml-1.5 tabular-nums", on ? "text-[#4ade80]/65" : "text-[#646c64]")}>{count}</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <CloseAllButton testnet={testnet} guard={guard} />
        </div>
      </section>
      {/* What hangs under the strip. The negative margin cancels the
          column's 12px gap and the padding puts it back, so the panel is 12px
          under the strip (both times the page's factor, as the column's gap
          is: with the margin left at 12px the strip came up 2.4px under the
          baseline on a page drawn at 0.8); from `lg` the wrapper has NO HEIGHT in the column
          whatever it holds, and the panel overflows it downward, past the
          baseline, where the column's own scroll reaches it. `data-activity-
          spacer` is the column's scroll-holding spacer (PerpsTab), always
          the last thing it scrolls. */}
      <div className="-mt-[calc(0.75rem*var(--perps-k,1))] min-w-0 shrink-0 lg:h-0">
        <div className="pt-[calc(0.75rem*var(--perps-k,1))]">
          <section
            id={`${baseId}-panel`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${tab}`}
            data-activity-body={tab}
            className={cn(CARD, "min-w-0 px-2.5 py-3", PERPS_ZOOM)}
          >
            {panel}
          </section>
        </div>
        <div data-activity-spacer aria-hidden />
      </div>
    </>
  );
}

// ── Thesis ───────────────────────────────────────────────────────────────────
function ThesisPanel({ read }: { read: { items: PerpThesis[]; loaded: boolean } }) {
  // "5m ago" is worked out once, when the list arrives, not on every render.
  const stamped = useMemo(() => {
    const now = Date.now();
    return [...read.items]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .map((t) => ({ t, ago: postedAgo(t.at, now) }));
  }, [read.items]);
  if (!read.loaded) return <Line>Loading theses…</Line>;
  if (stamped.length === 0) return <Line>No theses on this market yet.</Line>;
  return (
    <div className="min-w-0">
      {stamped.map(({ t, ago }) => (
        <a
          key={t.id}
          href={`/launchpad?tab=thesis&market=${encodeURIComponent(t.market.slug)}`}
          data-thesis-row
          className={cn(
            "flex min-h-[44px] min-w-0 items-center gap-2.5 border-t border-[#232723] px-0.5 py-1.5 text-[12px] leading-[18px] transition-colors duration-150 first:border-t-0 hover:bg-white/[0.03]",
            FOCUS_RING
          )}
        >
          {/* The square profile picture, Sigma's own shape; the first letter
              where there is no picture. */}
          {t.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a remote avatar, as the chart's bubble draws it
            <img src={t.avatarUrl} alt="" className="h-7 w-7 shrink-0 rounded-lg object-cover" />
          ) : (
            <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1e221e] text-[11px] font-bold text-white">
              {t.handle.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="truncate text-[13px] font-bold text-white">@{t.handle}</span>
              {t.side && (
                <span className={cn("shrink-0 text-[11px] font-bold", t.side === "YES" ? "text-[#4ade80]" : "text-[#fb7185]")}>
                  {t.side}
                  {t.priceCents != null && ` at ${t.priceCents}¢`}
                </span>
              )}
              <span className="shrink-0 text-[11px] text-[#646c64]">{ago}</span>
            </span>
            <span className="block truncate font-medium text-[#c9d1c9]">{t.quote ?? t.market.question}</span>
          </span>
        </a>
      ))}
    </div>
  );
}

// ── Holders ──────────────────────────────────────────────────────────────────
type SideFilter = "all" | "long" | "short";
type PnlFilter = "all" | "profit" | "loss";

const money2 = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** The table's seven columns, in the mockup's proportions. */
const HOLDER_GRID =
  "grid grid-cols-[minmax(0,212fr)_minmax(0,75fr)_minmax(0,66fr)_minmax(0,53fr)_minmax(0,77fr)_minmax(0,48fr)_minmax(0,164fr)] items-center gap-x-[5px] whitespace-nowrap";

/** One filter of the bar: its name, the option picked in a see-through green
 *  bubble (the Long button's own treatment), and its list, a tick beside the
 *  one in use. */
function FilterMenu<T extends string>({
  name,
  value,
  options,
  onPick,
}: {
  name: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onPick: (id: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const picked = options.find((o) => o.id === value) ?? options[0];
  return (
    <div
      ref={rootRef}
      className="relative shrink-0"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        aria-label={`${name}: ${picked.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn("flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md pl-2 pr-1.5 text-[12px] font-bold leading-[18px] text-[#8b938b]", FOCUS_RING)}
      >
        {name}
        <span className="flex h-[22px] items-center rounded-md bg-[#4ade80]/[0.14] px-2 text-[#4ade80]">{picked.label}</span>
        <ChevronDown size={14} aria-hidden className={cn("shrink-0 transition-transform duration-150", open && "rotate-180")} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={name}
          className="absolute left-0 top-[calc(100%+6px)] z-20 min-w-full animate-sigma-overlay-in rounded-xl border border-[#2c322c] bg-[#151815] p-1 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]"
        >
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.id === value}
              onClick={() => {
                onPick(o.id);
                setOpen(false);
              }}
              className={cn(
                "flex h-8 w-full items-center justify-between gap-3 whitespace-nowrap rounded-lg px-2.5 text-[12px] font-semibold text-[#c9d1c9] hover:bg-[#1e221e] hover:text-white",
                FOCUS_RING
              )}
            >
              {o.label}
              <Check size={14} aria-hidden className={cn("shrink-0 text-[#4ade80]", o.id !== value && "invisible")} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A hairline between two controls of the bar. */
const Rule = () => <span aria-hidden className="mx-0.5 block h-4 w-px shrink-0 bg-[#2c322c]" />;

function HoldersPanel({ demo, coin, markPx }: { demo: boolean; coin: string | null; markPx: number | null }) {
  const [side, setSide] = useState<SideFilter>("all");
  const [pnl, setPnl] = useState<PnlFilter>("all");
  const [query, setQuery] = useState("");
  // The sample rows follow the price on screen; with the switch off there
  // are none (holdersDemo.ts).
  const rows = demoHolders(demo, markPx);
  if (!demo)
    // No source for holders, and no fixture without the switch: one line.
    return <Line>Holder data isn&apos;t available for this market yet.</Line>;
  const q = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (side === "all" || r.side === side) &&
      (pnl === "all" || (pnl === "profit" ? r.pnl > 0 : r.pnl < 0)) &&
      (q === "" || r.name.toLowerCase().includes(q))
  );
  const unit = coin ? tickerOf(coin) : "";
  return (
    <div className="min-w-0">
      {/* THE FILTERS AND THE SEARCH FIELD, as one control group: one bar,
          hairlines between them (the mockup's Round 13, item 3). */}
      <div className="flex h-9 min-w-0 items-center rounded-xl border border-[#232723] bg-[#1e221e] px-1">
        <FilterMenu name="Show" value="all" options={[{ id: "all", label: `All (${rows.length})` }]} onPick={() => {}} />
        <Rule />
        <FilterMenu
          name="Side"
          value={side}
          options={[
            { id: "all", label: "All" },
            { id: "long", label: "Long" },
            { id: "short", label: "Short" },
          ]}
          onPick={setSide}
        />
        <Rule />
        <FilterMenu
          name="PnL"
          value={pnl}
          options={[
            { id: "all", label: "All" },
            { id: "profit", label: "In profit" },
            { id: "loss", label: "At a loss" },
          ]}
          onPick={setPnl}
        />
        <Rule />
        <label className="relative block h-7 min-w-0 flex-1">
          <Search size={13} aria-hidden className="pointer-events-none absolute left-2 top-[7px] text-[#646c64]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search holders"
            placeholder="Search holder"
            className="h-7 w-full border-0 bg-transparent pl-7 pr-2 text-[12px] font-medium text-white outline-none placeholder:text-[#646c64]"
          />
        </label>
        {/* What these rows are, in the bar itself: the app's own mark for
            fixture content. */}
        <span className="mx-1.5 shrink-0 text-[10px] font-bold uppercase tracking-wide text-[#646c64]">Demo data</span>
      </div>
      <div role="table" aria-label="Holders, sample rows" className="mt-2.5">
        <div role="row" className={cn(HOLDER_GRID, MICRO, "h-[26px]")}>
          <span role="columnheader">Holder</span>
          <span role="columnheader" className="text-right">
            Notional ↓
          </span>
          <span role="columnheader" className="text-right">
            Size
          </span>
          <span role="columnheader" className="text-right">
            Entry
          </span>
          <span role="columnheader" className="text-right">
            Liquidation
          </span>
          <span role="columnheader" className="text-right">
            Margin
          </span>
          <span role="columnheader" className="text-right">
            PnL
          </span>
        </div>
        {shown.map((r) => (
          <HolderRow key={r.name} r={r} unit={unit} />
        ))}
        {shown.length === 0 && (
          <p className="h-11 border-t border-[#232723] text-center text-[12px] font-semibold leading-[44px] text-[#8b938b]">No holders match.</p>
        )}
      </div>
    </div>
  );
}

/** A whole-dollar price ("$44,295"), or the market's own decimals under $10. */
const wholePrice = (n: number) => (n >= 10 ? `$${Math.round(n).toLocaleString("en-US")}` : fmtPrice(n));

function HolderRow({ r, unit }: { r: DemoHolder; unit: string }) {
  const long = r.side === "long";
  return (
    <div
      role="row"
      data-holder-row
      className={cn(
        HOLDER_GRID,
        "h-11 border-t border-[#232723] text-[12px] font-semibold leading-[18px] tabular-nums text-[#c9d1c9] hover:bg-white/[0.03]"
      )}
    >
      <span role="cell" className="flex min-w-0 items-center gap-2">
        {/* A square profile picture with rounded corners, Sigma's own shape. */}
        <span
          aria-hidden
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold leading-none text-white"
          style={{ background: r.tint }}
        >
          {r.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 truncate text-[13px] font-bold leading-5 text-white">{r.name}</span>
        {/* The sign is a word; the colour only repeats it. */}
        <span
          className={cn(
            "flex h-[18px] shrink-0 items-center rounded px-1.5 text-[11px] font-bold",
            long ? "bg-[#4ade80]/[0.14] text-[#4ade80]" : "bg-[#fb7185]/[0.14] text-[#fb7185]"
          )}
        >
          {r.leverage}× {long ? "Long" : "Short"}
        </span>
      </span>
      <span role="cell" className="text-right">
        {formatCompactUsd(r.notional)}
      </span>
      <span role="cell" className="truncate text-right">
        {r.size.toLocaleString("en-US", { maximumSignificantDigits: 4 })} {unit}
      </span>
      <span role="cell" className="text-right">
        {wholePrice(r.entry)}
      </span>
      <span role="cell" className="text-right">
        {wholePrice(r.liquidation)}
      </span>
      <span role="cell" className="text-right">
        {formatCompactUsd(r.margin)}
      </span>
      <span role="cell" className={cn("truncate text-right font-bold", r.pnl >= 0 ? "text-[#4ade80]" : "text-[#fb7185]")}>
        {r.pnl >= 0 ? "+" : "−"}
        {money2(r.pnl)} ({r.pnlPct.toFixed(2)}%)
      </span>
    </div>
  );
}
