"use client";
// 6 · Tabs — the chart on top, then a verdict strip that stays put whichever
// tab is open (small wheel, verdict, reason, reward-to-risk), then one panel
// at a time: Checks · Market · Liquidations · Catalysts. Each tab label
// carries a small status hint, so the reader knows what is behind it before
// opening it. Presentation only: every figure here arrives finished.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { cn } from "../../../host";
import { COLOR, MICRO, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "../../../tokens";
import { MacroPanel, countdown } from "../../../macro/MacroPanel";
import { LiquidationPanel } from "../../LiquidationPanel";
import { MarketReadPanel } from "../../MarketReadPanel";
import type { CheckItem, CheckResult } from "../../riskCheck";
import { verdictLabel } from "../../riskCheck";
import type { CardLayoutProps } from "../layoutTypes";
import {
  CardFooter,
  CheckIcon,
  PassedWeightTip,
  RatioFigure,
  Ring,
  SoftWarnings,
  itemColor,
  statusWord,
  verdictColor,
} from "../parts";

type TabKey = "checks" | "market" | "liquidation" | "macro";
const TAB_KEY = "maxai:layout-tabs:tab";
const TAB_LABEL: Record<TabKey, string> = {
  checks: "Checks",
  market: "Market",
  liquidation: "Liquidations",
  macro: "Catalysts",
};
const isTab = (v: unknown): v is TabKey =>
  v === "checks" || v === "market" || v === "liquidation" || v === "macro";

// The clock for the Catalysts hint. The server snapshot is null, so no
// countdown is rendered until the browser has mounted; there is no timer —
// the figure refreshes whenever the card re-renders with new data.
const MINUTE_MS = 60_000;
const subscribeNever = () => () => {};
const minuteNow = () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
const noClockOnServer = () => null;

const HINT = "text-[10px] font-bold tabular-nums leading-none";

function Badge({ result }: { result: CheckResult }) {
  const pass = result.verdict === "PASS";
  return (
    <span
      className={cn(
        "rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider",
        pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
      )}
    >
      {verdictLabel(result.verdict)}
    </span>
  );
}

/** The strip that stays put whichever tab is open, and pins to the top of the
 *  nearest scrolling ancestor so the verdict stays in view on the long tabs.
 *  Everything sits beside the wheel: the verdict with reward-to-risk at the
 *  right of the same line (it drops under the badge when a 280px card has no
 *  room), the reason at the full width beside the wheel, then the caption
 *  that defines the figure. */
function VerdictStrip({ result, compact }: { result: CheckResult; compact: boolean }) {
  return (
    <div className={cn(WELL, "sticky top-0 z-10 bg-[#0e100e]", compact ? "p-2" : "p-2.5")}>
      <div className="flex items-start gap-2">
        <PassedWeightTip result={result} className="rounded-full">
          <Ring
            result={result}
            size={compact ? 38 : 44}
            stroke={4}
            textClassName={compact ? "text-[10px]" : "text-[11px]"}
          />
        </PassedWeightTip>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-1">
            <Badge result={result} />
            <RatioFigure result={result} className="flex-wrap" />
          </div>
          <p
            className={cn(
              "mt-1 break-words font-semibold leading-snug text-white",
              compact ? "text-[11px]" : "text-[12px]"
            )}
          >
            {result.reason}
          </p>
          <p className="mt-0.5 text-[10px] font-semibold text-[#8b938b]">Checks passed, weighted</p>
        </div>
      </div>
    </div>
  );
}

/** One check: icon, label, status word, points earned, detail under the label.
 *  In a compact host the passed rows fold their detail away behind a tap. */
function CheckRow({
  item,
  compact,
  open,
  onToggle,
}: {
  item: CheckItem;
  compact: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const color = itemColor(item.pass, item.soft);
  const head = (
    <>
      <span className="mt-px shrink-0">
        <CheckIcon pass={item.pass} soft={item.soft} size={14} />
      </span>
      {/* Wraps rather than truncates: the label is always readable in full. */}
      <span className="min-w-0 flex-1 break-words text-[11.5px] font-bold leading-snug text-white">
        {item.label}
      </span>
      <span className="shrink-0 whitespace-nowrap text-[10px] font-bold leading-[16px]" style={{ color }}>
        {statusWord(item)}
      </span>
      <span className="w-9 shrink-0 text-right text-[10px] leading-[16px] tabular-nums text-[#8b938b]">
        {item.pass ? item.weight : 0}/{item.weight}
      </span>
    </>
  );
  const detail = (
    <p className={cn("pl-[22px] leading-snug text-[#8b938b]", compact ? "text-[10.5px]" : "text-[11px]")}>
      {item.detail}
    </p>
  );
  if (!compact) {
    return (
      <li className="py-1.5">
        <div className="flex items-start gap-2">{head}</div>
        <div className="mt-0.5">{detail}</div>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-start gap-2 rounded py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        {head}
        <ChevronDown
          size={12}
          className={cn("mt-0.5 shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open && <div className="animate-sigma-overlay-in pb-1">{detail}</div>}
    </li>
  );
}

function ChecksPanel({ result, compact }: { result: CheckResult; compact: boolean }) {
  // Compact only: what the reader opened or closed by hand. Untouched rows
  // open when they did not pass, so a problem is never folded away.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const passed = result.items.filter((i) => i.pass === true).length;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={MICRO}>Pre-trade check</span>
        <span className="shrink-0 whitespace-nowrap text-[10px] tabular-nums text-[#8b938b]">
          {result.checked === 0 ? "Nothing checked yet" : `${passed} of ${result.items.length} passed`}
        </span>
      </div>
      <ul className={cn("mt-1 divide-y divide-[#232723]", compact && "mt-0.5")}>
        {result.items.map((i) => {
          const open = touched[i.key] ?? i.pass !== true;
          return (
            <CheckRow
              key={i.key}
              item={i}
              compact={compact}
              open={open}
              onToggle={() => setTouched((t) => ({ ...t, [i.key]: !open }))}
            />
          );
        })}
      </ul>
    </div>
  );
}

export function TabsLayout({ result, compact, chart, analysis }: CardLayoutProps) {
  const baseId = useId();
  const [chosen, setChosen] = useState<TabKey>("checks");
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});
  const now = useSyncExternalStore(subscribeNever, minuteNow, noClockOnServer);

  // Read after mount, never during render: the server draws the Checks tab.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(TAB_KEY);
      if (isTab(raw)) setChosen(raw);
    } catch {
      // Storage blocked: the Checks tab stands.
    }
  }, []);

  const macro = analysis?.macro;
  const tabs: TabKey[] = analysis ? ["checks", "market", "liquidation", ...(macro ? (["macro"] as const) : [])] : [];
  const active: TabKey = tabs.includes(chosen) ? chosen : "checks";

  const select = (k: TabKey) => {
    setChosen(k);
    try {
      window.localStorage.setItem(TAB_KEY, k);
    } catch {
      // The choice still applies for this visit.
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = tabs.indexOf(active);
    const to =
      e.key === "ArrowRight"
        ? (at + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (at - 1 + tabs.length) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    select(tabs[to]);
    tabRefs.current[tabs[to]]?.focus();
  };

  // The small status hint under each tab label. A hint is only drawn when
  // the data behind it exists; otherwise it says so in a word or stays empty.
  const hint = (k: TabKey): ReactNode => {
    if (k === "checks") {
      const passed = result.items.filter((i) => i.pass === true).length;
      return (
        <span className={HINT} style={{ color: verdictColor(result) }}>
          {passed}/{result.items.length}
          <span className="sr-only"> checks passed, verdict {verdictLabel(result.verdict)}</span>
        </span>
      );
    }
    if (!analysis) return null;
    if (k === "market") {
      const { read } = analysis;
      if (read.coverage <= 0) return <span className={cn(HINT, "text-[#646c64]")}>no data</span>;
      // A word, not a dash, for a mixed read: a dash would look like no value.
      if (read.lean !== "up" && read.lean !== "down") {
        return (
          <span className={HINT} style={{ color: COLOR.muted }}>
            mixed<span className="sr-only">, not a forecast</span>
          </span>
        );
      }
      const Icon = read.lean === "up" ? ArrowUp : ArrowDown;
      return (
        <span className={HINT} style={{ color: read.lean === "up" ? COLOR.up : COLOR.rose }}>
          <Icon size={11} strokeWidth={3} aria-hidden />
          <span className="sr-only">{read.lean === "up" ? "leans up" : "leans down"}, not a forecast</span>
        </span>
      );
    }
    if (k === "liquidation") {
      const { map, state } = analysis.liquidation;
      if (!map) {
        return (
          <span className={cn(HINT, "text-[#646c64]")}>{state === "loading" ? "loading" : "no data"}</span>
        );
      }
      if (map.heavier !== "long" && map.heavier !== "short") {
        return (
          <span className={cn(HINT, "text-[#c9d1c9]")}>
            even<span className="sr-only">: liquidation pools balanced</span>
          </span>
        );
      }
      const Icon = map.heavier === "long" ? ArrowDown : ArrowUp;
      return (
        <span className={cn(HINT, "inline-flex items-center gap-0.5 text-[#c9d1c9]")}>
          liq
          <Icon size={11} strokeWidth={3} aria-hidden />
          <span className="sr-only">
            {map.heavier === "long" ? "larger liquidation pool below price" : "larger liquidation pool above price"}
          </span>
        </span>
      );
    }
    if (!macro) return null;
    if (!macro.feed) {
      return (
        <span className={cn(HINT, "text-[#646c64]")}>{macro.state === "loading" ? "loading" : "no feed"}</span>
      );
    }
    if (now === null) return null;
    const next = macro.feed.events.find((e) => e.impact === "major" && e.at > now);
    if (!next) return null;
    const left = next.at - now;
    return (
      <span className={HINT} style={{ color: left <= 86_400_000 ? COLOR.warn : COLOR.soft }}>
        <span className="sr-only">next major event </span>
        <span aria-hidden>{countdown(left).replace(/^in /, "")}</span>
        <span className="sr-only">{countdown(left)}</span>
      </span>
    );
  };

  const gap = compact ? "mt-2" : "mt-3";
  const tabId = (k: TabKey) => `${baseId}-tab-${k}`;
  const panelId = (k: TabKey) => `${baseId}-panel-${k}`;

  return (
    <div className="min-w-0">
      {chart != null && <div className={compact ? "mb-2" : "mb-3"}>{chart}</div>}

      <VerdictStrip result={result} compact={compact} />

      {result.warnings.length > 0 && <SoftWarnings result={result} className={gap} />}

      {tabs.length === 0 ? (
        // No market data on this surface: no tab bar, the checks show directly.
        <div className={gap}>
          <ChecksPanel result={result} compact={compact} />
        </div>
      ) : (
        <>
          <div role="tablist" aria-label="Pre-trade card sections" className={cn(PILL_TRACK, "flex w-full", gap)}>
            {tabs.map((k) => {
              const on = k === active;
              return (
                <button
                  key={k}
                  ref={(el) => {
                    tabRefs.current[k] = el;
                  }}
                  type="button"
                  role="tab"
                  id={tabId(k)}
                  aria-selected={on}
                  aria-controls={on ? panelId(k) : undefined}
                  tabIndex={on ? 0 : -1}
                  onClick={() => select(k)}
                  onKeyDown={onKeyDown}
                  className={cn(
                    "flex min-w-0 flex-auto flex-col items-center gap-1 rounded-lg px-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                    compact ? "py-1" : "py-1.5",
                    on ? PILL_ON : PILL_OFF
                  )}
                >
                  <span className="max-w-full truncate text-[10px] font-extrabold leading-none">
                    {TAB_LABEL[k]}
                  </span>
                  {/* Fixed height, so a tab with no hint keeps the row level. */}
                  <span className="flex h-[11px] items-center">{hint(k)}</span>
                </button>
              );
            })}
          </div>

          <div
            key={active}
            role="tabpanel"
            id={panelId(active)}
            aria-labelledby={tabId(active)}
            tabIndex={0}
            className={cn(
              "min-w-0 animate-sigma-overlay-in rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              gap
            )}
          >
            {active === "checks" && <ChecksPanel result={result} compact={compact} />}
            {active === "market" && analysis && <MarketReadPanel read={analysis.read} hideLabel />}
            {active === "liquidation" && analysis && (
              <LiquidationPanel
                map={analysis.liquidation.map}
                positioning={analysis.liquidation.positioning}
                state={analysis.liquidation.state}
              />
            )}
            {active === "macro" && macro && (
              // The panel is a card of its own elsewhere; inside a tab it sits flat,
              // and its own closing "Detection, not advice." line is dropped so
              // the card footer below says it once.
              <MacroPanel
                feed={macro.feed}
                state={macro.state}
                className="max-w-none rounded-none border-0 bg-transparent p-0 [&>p:last-child]:hidden"
              />
            )}
          </div>
        </>
      )}

      <CardFooter />
    </div>
  );
}
