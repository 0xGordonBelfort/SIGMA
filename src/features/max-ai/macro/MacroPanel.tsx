"use client";
// The "Scheduled catalysts" panel: upcoming Fed events with a live countdown,
// the latest rate statement, ETF and tech share prices read on-chain (via
// Chainlink) and the geopolitical slot.
// Detection, not advice — every line here describes; it must never instruct,
// never show a number the feed did not carry, and never hide that a source
// is not connected.
import { useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, CalendarClock, Minus } from "lucide-react";
import { cn } from "../host";
// The right column's warm charcoal surfaces, not the house green-black: this
// panel sits in that column.
import { COLUMN_CARD as CARD, COLUMN_WELL as WELL } from "../../perps/columnTheme";
import { COLOR, MICRO } from "../tokens";
import type { IndexQuote, MacroEvent, MacroFeed } from "../core/analysisTypes";
import type { MacroState } from "./useMacro";
import { Freshness } from "../core/Freshness";

const MAX_EVENTS = 5;
const TICK_MS = 30_000;
const DAY_MS = 86_400_000;

// The clock as an external store: the server snapshot is null, so no time or
// locale-formatted date is rendered until the browser has mounted (the
// server's locale and clock would not match the viewer's).
const subscribeClock = (onTick: () => void) => {
  const id = setInterval(onTick, TICK_MS);
  return () => clearInterval(id);
};
// Quantised so the snapshot is stable between ticks, as the hook requires.
const clockNow = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;
const clockOnServer = () => null;

/** "in 18d 14h", "in 5h 12m", "in 40m". */
export function countdown(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `in ${d}d ${h}h`;
  if (h > 0) return `in ${h}h ${m}m`;
  return m > 0 ? `in ${m}m` : "now";
}

const WHEN: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
};
const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
// A statement is identified by its Eastern date. In the viewer's zone the bare
// date can read a day late (UTC+6 and east), naming a day with no statement.
const STATEMENT_DAY: Intl.DateTimeFormatOptions = { ...DAY, timeZone: "America/New_York" };

// One decimal: the feeds only write on 0.5% moves, so a second decimal on
// the change would claim a precision the source does not have.
const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)}%`;
// A fixed locale so the server and the browser print the same string.
const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function EventRow({ e, now }: { e: MacroEvent; now: number }) {
  const left = e.at - now;
  const soon = left <= DAY_MS;
  return (
    <li className="flex items-start gap-2 px-2.5 py-2" title={e.note}>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[12px] font-bold text-white">{e.title}</span>
          {e.impact === "major" && (
            <span
              className="shrink-0 rounded border px-1 text-[10px] font-extrabold uppercase tracking-wider"
              style={{ color: COLOR.warn, borderColor: `${COLOR.warn}55` }}
            >
              Major
            </span>
          )}
          {/* Visible, not only in the tooltip: a tentative date must not
              read like a confirmed one on a touch screen. */}
          {e.note?.includes("tentative") && (
            <span className="shrink-0 rounded border border-[#232723] px-1 text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              Tentative
            </span>
          )}
        </span>
        <span className="block text-[10px] tabular-nums text-[#8b938b]">
          {new Date(e.at).toLocaleString(undefined, WHEN)}
        </span>
      </span>
      <span
        className="shrink-0 text-[11px] font-semibold tabular-nums"
        style={{ color: soon ? COLOR.warn : COLOR.soft }}
      >
        {countdown(left)}
      </span>
    </li>
  );
}

function IndexRow({ q }: { q: IndexQuote }) {
  // Direction is read from the rounded figure, so "0.0%" never carries an
  // arrow. It is told three ways (arrow, sign, a word for screen readers);
  // colour only repeats it.
  const shown = Math.round(q.changePct * 10) / 10;
  const dir = shown > 0 ? "up" : shown < 0 ? "down" : "flat";
  const color = dir === "up" ? COLOR.up : dir === "down" ? COLOR.rose : COLOR.muted;
  const Arrow = dir === "up" ? ArrowUp : dir === "down" ? ArrowDown : Minus;
  // Labels are "TICKER · what it is": the ticker leads and the rest sits
  // under it, so a 280px column never has to truncate a price.
  const [ticker, ...rest] = q.label.split(" · ");
  const what = rest.join(" · ");
  return (
    <li className="flex items-center gap-2 px-2.5 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-bold text-white">{ticker}</span>
        {what && <span className="block truncate text-[10px] text-[#8b938b]">{what}</span>}
      </span>
      <span className="shrink-0 text-[12px] tabular-nums text-white">{usd(q.price)}</span>
      <span
        className="flex w-[58px] shrink-0 items-center justify-end gap-0.5 text-[11px] font-bold tabular-nums"
        style={{ color }}
      >
        <Arrow className="h-3 w-3 shrink-0" aria-hidden />
        <span className="sr-only">{dir === "flat" ? "flat, " : `${dir} `}</span>
        {pct(shown)}
      </span>
    </li>
  );
}

const NOTE = "text-[11px] leading-snug text-[#8b938b]";

/** True when the events listed are a kept copy: the calendar's own refresh
 *  failed, or the feed did not answer the latest request. One rule for the
 *  freshness line and for the closed row's mark on the Signals card. */
export function catalystsStale(feed: MacroFeed | null, state: MacroState): boolean {
  return feed !== null && (feed.freshness?.calendar?.stale === true || state === "error");
}

/** When the scheduled events were last read from the Fed's calendar, and
 *  whether what is listed is a kept copy: the calendar's own refresh failed,
 *  or the feed itself did not answer the latest request. With no time (the
 *  calendar has never answered on this server) the dates are the ones
 *  compiled into the build, which is "Stale" with no clock. */
export function CatalystsFreshness({
  feed,
  state,
  announce,
  className,
}: {
  feed: MacroFeed | null;
  state: MacroState;
  announce?: boolean;
  className?: string;
}) {
  const calendar = feed?.freshness?.calendar;
  return (
    <Freshness
      asOf={calendar?.asOf}
      // With its day: the calendar is re-read every six hours and a kept
      // copy has no age limit, so a bare clock time could be yesterday's.
      withDate
      stale={catalystsStale(feed, state)}
      loading={feed === null && state === "loading"}
      announce={announce}
      name="Scheduled catalysts"
      className={className}
    />
  );
}

export function MacroPanel({
  feed,
  state,
  brief = false,
  flat = false,
  className,
}: {
  feed: MacroFeed | null;
  state: MacroState;
  /** True on a surface that already says what this panel is (the Signals
   *  card's "Scheduled catalysts" row): the two explanatory paragraphs under
   *  the header are not printed. The events, their dates and every source
   *  line stay. */
  brief?: boolean;
  /** True where the panel is a block of a card and not a card in it (the
   *  Signals card: one background throughout, no two-tone wells): the event
   *  and price lists are drawn directly on that card, flush with its text
   *  column, separated by hairlines only. */
  flat?: boolean;
  className?: string;
}) {
  const now = useSyncExternalStore(subscribeClock, clockNow, clockOnServer);
  const upcoming = feed && now !== null ? feed.events.filter((e) => e.at > now).slice(0, MAX_EVENTS) : [];
  // One list surface for both lists: the column's well, or nothing at all.
  const list = flat ? "divide-y divide-[#232723] [&>li]:px-0" : cn(WELL, "divide-y divide-[#232723] bg-[#0e100e]");
  const within24h = now !== null && upcoming.some((e) => e.impact === "major" && e.at - now <= DAY_MS);

  return (
    <section className={cn(CARD, "w-full max-w-[300px] p-3", className)}>
      {/* The freshness line is the header's second line, always: beside the
          title a dated "Stale · …" does not fit this panel's 250px, and a
          line that wraps only when a read fails would move the panel. It
          stays INSIDE the header so a surface that hides the header (the
          Signals card's row prints its own) hides it too. */}
      <header className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <CalendarClock className="h-3.5 w-3.5 text-[#8b938b]" aria-hidden />
        <h3 className={MICRO}>Scheduled catalysts</h3>
        <span className="flex basis-full">
          <CatalystsFreshness feed={feed} state={state} />
        </span>
      </header>
      {!brief && (
        <>
          <p className={cn(NOTE, "mt-1.5")}>
            The &ldquo;buy the rumor, sell the news&rdquo; pattern: markets often move ahead of a
            scheduled event and can reverse once it lands. Past behaviour does not predict this one.
          </p>
          <p className={cn(NOTE, "mt-1.5")}>
            Scheduled events come from the Federal Reserve&rsquo;s calendar. Sigma reads no news or
            event feed from an oracle; the prices below are read on-chain.
          </p>
        </>
      )}

      {!feed ? (
        <p className={cn(NOTE, brief ? "animate-sigma-overlay-in" : "mt-3 animate-sigma-overlay-in")}>
          {state === "error"
            ? "The macro feed could not be reached. No events are shown."
            : "Loading scheduled events."}
        </p>
      ) : (
        <div className={cn("animate-sigma-overlay-in space-y-3", !brief && "mt-3")}>
          {within24h && (
            <p className="text-[11px] leading-snug" style={{ color: COLOR.warn }}>
              Major macro event within 24h. Volatility and spreads have historically widened
              around this release.
            </p>
          )}

          {now === null ? null : upcoming.length === 0 ? (
            <p className={NOTE}>No upcoming scheduled events in the feed.</p>
          ) : (
            <ul className={list}>
              {upcoming.map((e) => (
                <EventRow key={e.id} e={e} now={now} />
              ))}
            </ul>
          )}

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <p className={MICRO}>Policy rate</p>
              {/* When the Fed's statement feed was last read; "Stale" when
                  its latest read failed and the line is the one kept. */}
              <Freshness
                asOf={feed.freshness?.rate?.asOf}
                // Re-read every six hours, like the calendar: with its day.
                withDate
                stale={feed.rate !== null && (feed.freshness?.rate?.stale === true || state === "error")}
                name="Policy rate"
              />
            </div>
            {feed.rate ? (
              <p className="mt-1 text-[11px] leading-snug tabular-nums text-[#c9d1c9]">
                {feed.rate.label}
                <span className="text-[#8b938b]">
                  {" "}
                  · FOMC statement of{" "}
                  {now === null ? "" : new Date(feed.rate.asOf).toLocaleDateString(undefined, STATEMENT_DAY)}
                </span>
              </p>
            ) : (
              <p className={cn(NOTE, "mt-1")}>Not available. The latest Fed statement could not be read.</p>
            )}
          </div>

          <div>
            <p className={MICRO}>ETF and tech share prices</p>
            {/* The newest on-chain update among the feeds, with its day:
                share prices stand still over a weekend. On its own line,
                always: this label, the source and a dated time do not fit
                one line of a 274px column, and a row that wraps only in
                some states would move everything under it. */}
            <div className="mt-0.5 flex">
              <Freshness
                source="via Chainlink"
                asOf={feed.freshness?.indices?.asOf}
                withDate
                stale={feed.indices !== null && state === "error"}
                name="Share prices"
              />
            </div>
            {feed.indices && feed.indices.length > 0 && (
              <ul
                aria-label="ETF and share prices with approximate 24-hour change"
                className={cn(list, "mt-1.5")}
              >
                {feed.indices.map((q) => (
                  <IndexRow key={q.symbol} q={q} />
                ))}
              </ul>
            )}
            <p className={cn(feed.indices ? "text-[10px] leading-snug text-[#8b938b]" : NOTE, "mt-1.5")}>
              {feed.indicesNote}
            </p>
          </div>

          <div>
            <p className={MICRO}>Geopolitical</p>
            {feed.geopolitical.connected && feed.geopolitical.items.length > 0 && now !== null && (
              <ul className="mt-1 space-y-0.5">
                {feed.geopolitical.items.map((it) => (
                  <li key={`${it.at}:${it.title}`} className="text-[11px] text-[#c9d1c9]">
                    {it.title}
                    <span className="tabular-nums text-[#8b938b]">
                      {" "}
                      · {new Date(it.at).toLocaleDateString(undefined, DAY)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className={cn(NOTE, "mt-1")}>{feed.geopolitical.note}</p>
          </div>

          {(feed.errors.length > 0 || state === "error") && (
            <div className="space-y-0.5 text-[11px] leading-snug text-[#8b938b]">
              {state === "error" && <p>The last refresh failed. Showing the previous read.</p>}
              {feed.errors.map((err) => (
                <p key={err}>{err}</p>
              ))}
            </div>
          )}
        </div>
      )}

      <p className="mt-3 text-[10px] text-[#646c64]">Detection, not advice.</p>
    </section>
  );
}
