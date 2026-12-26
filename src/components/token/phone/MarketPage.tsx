"use client";

// A thesis's market as a page of its own: what a tap on the market under a
// thesis opens.
//
// Founder, 2026-12-24: "show me a version of the chart that is full page like
// the token trading page with holders and theses below. Same exact set of the
// token charts but with the thesis style chart in its charted area". And: "So
// no outer glow. And as of clicking on the market button opens a whole trading
// page". (It was a sheet over the thesis list, with a lit edge; the sheet, its
// light and the wheel at its head are gone.)
//
// IT IS THE TOKEN PAGE, PIECE FOR PIECE: that page's own classes
// (phoneToken.module.css), its measurements, its buttons in their places, its
// lists. What stands in each place is the market's:
//   the token's name        the question
//   the price and its move  Yes's percent and how far it has come, No's beside it
//   the market cap          time left, volume or traders, one tap apart
//   the chart               Yes and No as two lines (MarketChart)
//   the range row           the same windows and tools
//   Holders                 who holds Yes and who holds No, and the token
//                           page's two controls
//   Thesis                  the thesis it stands on, then the token's others
//   Activity, About         its trades, and how it is decided
//   the Buy bar             the same bar and bolt; while the bolt glows, the two
//                           sides stand in Buy's place (MarketBuy)
//
// What it shows is one market's own record, and its star, its buys and who the
// reader follows are the reader's own (useMarketBook).
//
// ⚠️ The limit order clock and TP/SL hold their places in a development build
// only (`orders`): their drawers count in percent of a token's price, and a
// share never costs more than 99¢, so a market's need steps of their own. A
// button with nothing behind it is not shown to anybody.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, AlarmClock, ChartColumn, Check, ChevronLeft, ChevronsUpDown, History, Maximize2, Minimize2, Share, Star, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import type { ClosedHolder } from "@/lib/holders/types";
import type { TapeKey } from "@/lib/marketTokens/tokenFeed";
import { writeQuickBuy, type QuickBuyState } from "@/lib/quickbuy";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { Line, Versus, WindowSwitch, type AboutLine } from "./AboutTab";
import { ChartSheet } from "./ChartSheets";
import { ClosedList, HoldersControls, type HolderBook } from "./HoldersParts";
import { HolderRow, ThesisBlock } from "./HolderRow";
import { fillWhen } from "./holderPosition";
import { MarketBar, MarketQuick, useQuickSides } from "./MarketBuy";
import { MarketChart, type MarketShow } from "./MarketChart";
import { SIDE_COLOUR } from "./OddsWheel";
import { CandlesIcon, MarksIcon, Tri, restAt, tone } from "./pageParts";
import { usdCompact, usdFull } from "./phoneTokenMath";
import {
  MARKET_RANGES,
  age,
  cents,
  countShort,
  holdFigures,
  oddsMove,
  orderTheses,
  sideTally,
  timeLeft,
  yesPrice,
  type MarketRange,
  type MarketSide,
  type MarketTrade,
  type ThesisOrder,
  type TradeFilter,
} from "./tabMath";
import { EmptyList, FilterGlyph, ReadAgain, WaitingRows } from "./TabParts";
import { PickSheet } from "./TabSheets";
import { THESIS_ORDERS, TRADE_FILTERS } from "./tabToken";
import { ThesisList, type ThesisActions } from "./ThesisTab";
import { TokenMaxOrb } from "./TokenMaxOrb";
import type { MarketView } from "./useMarketBook";
import p from "./phoneToken.module.css";
import x from "./tokenTabs.module.css";

type Tab = "holders" | "thesis" | "activity" | "about";

/** The question's size where it stands: whole wherever it can be, on two lines
 *  or, when it is a long one or its place is small, on three. */
function askSize(question: string, place: "page" | "pinned" | "expanded"): string | undefined {
  if (place === "page") return question.length > 62 ? x.askLong : undefined;
  return question.length > (place === "pinned" ? 54 : 36) ? x.askTiny : x.askSmall;
}

/** "Yes" or "No" beside a name, as Activity's Buy and Sell stand there. */
function SideChip({ side }: { side: MarketSide }) {
  return <span className={cn(x.tickSide, side === "Yes" ? x.chipYes : x.chipNo)}>{side}</span>;
}

/** The mark of a line in the displays sheet: a piece of it. */
const LineMark = ({ side }: { side: MarketSide }) => (
  <span style={{ width: 18, height: 3, borderRadius: 2, background: SIDE_COLOUR[side] }} aria-hidden="true" />
);

export function MarketPage({
  view,
  thesis,
  theses,
  art,
  priceUsd,
  capUsd,
  on,
  quick,
  cash,
  maxUsd,
  orders,
  covered,
  onBuy,
  onShare,
  onClose,
}: {
  /** The market: its odds, its book, and what its buttons do. */
  view: MarketView;
  /** The thesis it stands on, and every thesis on the token. */
  thesis: TokenThesis;
  theses: readonly TokenThesis[];
  /** The token's picture as its own page's head has it: the rounded tile, and
   *  the chain on its corner. */
  art: ReactNode;
  priceUsd: number | null;
  capUsd: number | null;
  on: ThesisActions;
  /** The app's Quick Buy switch and its preset amount. */
  quick: QuickBuyState;
  /** The dollars there are to spend. Null while that is not known. */
  cash: number | null;
  /** The most one buy may be. */
  maxUsd: number;
  /** Show the clock and TP/SL, which open nothing yet. */
  orders: boolean;
  /** Another screen, or a sheet, stands over it. */
  covered: boolean;
  /** The amount screen, where a side is picked. */
  onBuy: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const { market, history, starred } = view;
  const [range, setRange] = useState<MarketRange>("all");
  const [candles, setCandles] = useState(false);
  const [show, setShow] = useState<MarketShow>({ yes: true, no: true, volume: false });
  const [displays, setDisplays] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<Tab>("holders");
  const [pinned, setPinned] = useState(false);
  const [stat, setStat] = useState(0);
  const [following, setFollowing] = useState(false);
  const [which, setWhich] = useState<HolderBook>("open");
  const [order, setOrder] = useState<ThesisOrder>("newest");
  const [trades, setTrades] = useState<TradeFilter>("all");
  const [filter, setFilter] = useState<"thesis" | "activity" | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const quickSides = useQuickSides(view.buy);

  // Its clock: every second on LIVE, whose window ends now.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), range === "live" ? 1_000 : 15_000);
    return () => window.clearInterval(id);
  }, [range]);

  const scroller = useRef<HTMLDivElement | null>(null);
  const hero = useRef<HTMLElement | null>(null);
  const figures = useRef<HTMLDivElement | null>(null);
  // As on the token page: once the big figures have scrolled under the head,
  // the head carries the one in front.
  useEffect(() => {
    const root = scroller.current;
    const target = figures.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(([entry]) => setPinned(!entry.isIntersecting), { root, rootMargin: "-111px 0px 0px 0px" });
    io.observe(target);
    return () => io.disconnect();
  }, [expanded]);
  const showTab = useCallback((next: Tab, jump: boolean) => {
    setTab(next);
    const root = scroller.current;
    if (!root) return;
    const top = restAt(root, hero.current);
    if (jump || root.scrollTop > top) root.scrollTo({ top });
  }, []);

  useEffect(() => {
    if (covered || displays || filter !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (quickOpen) setQuickOpen(false);
      else if (expanded) setExpanded(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [covered, displays, filter, expanded, quickOpen, onClose]);

  const yesNow = yesPrice(market) ?? 0.5;
  const yesPct = Math.round(yesNow * 100);
  const front: MarketSide = yesNow >= 0.5 ? "Yes" : "No";
  const pct = { Yes: yesPct, No: 100 - yesPct };
  // How far it has come is not known until its history is read.
  const move = useMemo(() => (history.length > 0 ? oddsMove(history, range, now, yesNow) : null), [history, range, now, yesNow]);
  const window_ = MARKET_RANGES.find((r) => r.key === range)?.label.toLowerCase();
  const holds = useMemo(
    () =>
      view.holds
        .filter((h) => h.sold === null)
        .map((h) => ({ h, ...holdFigures(h, yesNow) }))
        .sort((a, b) => b.valueUsd - a.valueUsd),
    [view.holds, yesNow]
  );
  const { follows } = view;
  // Who sold out, in the token page's own closed rows: a share's price in
  // dollars stands where a token's ratio does.
  const closed = useMemo(
    () =>
      view.holds
        .flatMap((h): ClosedHolder[] =>
          h.sold
            ? [
                {
                  key: h.key,
                  owner: null,
                  handle: h.handle,
                  name: null,
                  avatarUrl: h.avatarUrl,
                  tokens: h.shares,
                  entryRatio: h.entry,
                  exitRatio: h.sold.price,
                  closedAt: h.sold.at,
                },
              ]
            : []
        )
        .sort((a, b) => b.tokens * (b.exitRatio - b.entryRatio) - a.tokens * (a.exitRatio - a.entryRatio)),
    [view.holds]
  );
  const sideOf = useMemo(() => new Map(view.holds.map((h) => [h.key, h.side])), [view.holds]);
  // The thesis it stands on, then the rest of the token's.
  const said = useMemo(() => {
    const rows = [thesis, ...theses.filter((t) => t.id !== thesis.id)];
    return order === "newest" ? rows : orderTheses(rows, order);
  }, [thesis, theses, order]);
  const heldNow = following ? holds.filter(({ h }) => follows(h.handle)) : holds;
  const heldThen = following ? closed.filter((r) => r.handle !== null && follows(r.handle)) : closed;
  const taped = trades === "all" ? view.trades : view.trades.filter((o) => o.act === trades);
  const actions = useMemo<ThesisActions>(
    () => ({
      ...on,
      // This market, tapped on its own page: back up to its chart.
      onMarket: (t) => (t.id === thesis.id ? scroller.current?.scrollTo({ top: 0, behavior: "smooth" }) : on.onMarket(t)),
    }),
    [on, thesis.id]
  );

  const left = timeLeft(market.closesAt, now);
  const shut = left === "Closed";
  const quickly = quickOpen && !shut;
  const stats: { label: string; value: string }[] = [
    shut ? { label: "Market", value: left } : { label: "Time left", value: left },
    { label: "Volume", value: usdCompact(market.volumeUsd, 1) },
    { label: "Traders", value: countShort(market.traders) },
  ];
  const tabs: { key: Tab; label: string }[] = [
    { key: "holders", label: view.loading || view.failed ? "Holders" : `Holders (${countShort(holds.length)})` },
    { key: "thesis", label: "Thesis" },
    { key: "activity", label: "Activity" },
    { key: "about", label: "About" },
  ];

  const chart = (whole: boolean) =>
    // Nothing is drawn before its history is read: a level line would be a
    // claim about it.
    history.length === 0 ? (
      <div style={{ height: whole ? "100%" : 281 }} />
    ) : (
      <MarketChart
        market={market}
        history={history}
        trades={view.trades}
        now={now}
        range={range}
        show={show}
        candles={candles}
        height={whole ? undefined : 281}
        whole={whole}
      />
    );
  const rangeButtons = MARKET_RANGES.map((r) => (
    <button key={r.key} type="button" className={cn(p.range, r.key === range && p.rangeOn)} aria-pressed={r.key === range} onClick={() => setRange(r.key)}>
      {r.label}
      {r.key === "live" ? <span className={p.liveDot} aria-hidden="true" /> : null}
    </button>
  ));
  const typeButton = (
    <button type="button" className={p.chartTool} aria-label={candles ? "Show the two lines" : "Show candlestick chart"} onClick={() => setCandles(!candles)}>
      {candles ? <Activity size={19} strokeWidth={2.4} color="#4ade80" /> : <CandlesIcon />}
    </button>
  );
  const bar = (
    <MarketBar
      market={market}
      quick={quick}
      usd={Math.min(maxUsd, quick.amountUsd)}
      sides={quickSides}
      closed={shut}
      onBuy={onBuy}
      onBolt={() => {
        if (!quick.on) writeQuickBuy({ ...quick, on: true });
        setQuickOpen(true);
      }}
    />
  );
  const drawer = quickly && !covered ? <MarketQuick market={market} sides={quickSides} cash={cash} onClose={() => setQuickOpen(false)} /> : null;
  /** The side in front and its move, at the right of the head. */
  const ahead = (
    <div className={cn(p.pinned, p.pinnedOn)}>
      <div className={p.pinnedCap}>
        {pct[front]}%
        <span className={x.pinnedSide} style={{ color: SIDE_COLOUR[front] }}>
          {front}
        </span>
      </div>
      <Move points={move === null || front === "Yes" ? move : -move} className={p.pinnedMove} />
    </div>
  );
  const sheet = filter === "thesis" ? (
    <PickSheet title="Sort theses" options={THESIS_ORDERS} value={order} onPick={setOrder} onClose={() => setFilter(null)} />
  ) : filter === "activity" ? (
    <PickSheet title="Show" options={TRADE_FILTERS} value={trades} onPick={setTrades} onClose={() => setFilter(null)} />
  ) : displays ? (
    <ChartSheet title="Toggle displays" onClose={() => setDisplays(false)}>
      {(
        [
          { key: "yes", label: "Yes", icon: <LineMark side="Yes" /> },
          { key: "no", label: "No", icon: <LineMark side="No" /> },
          { key: "volume", label: "Volume", icon: <ChartColumn size={20} strokeWidth={2} /> },
        ] as const
      ).map((row) => (
        <button
          key={row.key}
          type="button"
          role="checkbox"
          aria-checked={show[row.key]}
          className={p.cardRow}
          onClick={() => setShow((was) => ({ ...was, [row.key]: !was[row.key] }))}
        >
          <span className={p.rowIcon}>{row.icon}</span>
          <span className={p.rowLabel}>{row.label}</span>
          <span className={cn(p.box, show[row.key] && p.boxOn)} aria-hidden="true">
            {show[row.key] ? <Check size={14} strokeWidth={3} /> : null}
          </span>
        </button>
      ))}
    </ChartSheet>
  ) : null;

  // The expanded chart, as the token page's is.
  if (expanded) {
    return (
      <div className={p.root} role="dialog" aria-modal="true" aria-label={`${market.question} Chart`}>
        <div className={p.exp}>
          <div className={p.expHead}>
            <button type="button" className={cn(p.back, p.expClose)} aria-label="Close the expanded chart" onClick={() => setExpanded(false)}>
              <X size={20} strokeWidth={2.4} />
            </button>
            {art}
            <div className={p.names}>
              <h1 className={cn(x.ask, askSize(market.question, "expanded"))}>{market.question}</h1>
            </div>
            {ahead}
          </div>
          <div className={p.expChart}>{chart(true)}</div>
          <div className={cn(p.ranges, p.expRanges)}>
            {rangeButtons}
            <span className={p.divider} aria-hidden="true" />
            {typeButton}
            <button type="button" className={p.chartTool} aria-label="Close the expanded chart" onClick={() => setExpanded(false)}>
              <Minimize2 size={16} strokeWidth={2.2} />
            </button>
          </div>
          <div className={p.expRule} aria-hidden="true" />
          <div className={p.expTools}>
            <button type="button" className={p.expTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setDisplays(true)}>
              <MarksIcon />
            </button>
          </div>
          <div className={p.expFoot}>{bar}</div>
        </div>
        {drawer}
        {sheet}
      </div>
    );
  }

  return (
    <div className={p.root} role="dialog" aria-modal="true" aria-label={market.question}>
      <div className={p.scroll} ref={scroller}>
        <header className={p.top}>
          <div className={p.bar}>
            <div className={p.barLeft}>
              <button type="button" className={p.back} aria-label="Back" onClick={onClose}>
                <ChevronLeft size={22} strokeWidth={2.6} />
              </button>
              {orders ? (
                <>
                  <button type="button" className={p.headTool} aria-label="Limit order" onClick={() => toast("Limit order opens here")}>
                    <AlarmClock size={20} strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    className={cn(p.headTool, p.headWords)}
                    aria-label="TP/SL, take profit and stop loss"
                    onClick={() => toast("TP / SL opens here")}
                  >
                    TP/SL
                  </button>
                </>
              ) : null}
            </div>
            <div className={p.barRight}>
              <div className={p.tools}>
                <button type="button" className={p.tool} aria-label="Activity" onClick={() => showTab("activity", true)}>
                  <History size={20} strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  className={cn(p.tool, starred && p.toolOn)}
                  aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
                  aria-pressed={starred}
                  onClick={view.star}
                >
                  <Star size={20} strokeWidth={2.2} fill={starred ? "currentColor" : "none"} />
                </button>
                <button type="button" className={p.tool} aria-label="Share" onClick={onShare}>
                  <Share size={20} strokeWidth={2.2} />
                </button>
              </div>
              <TokenMaxOrb />
            </div>
          </div>
          <div className={p.identity}>
            {art}
            <div className={p.names}>
              <h1 className={cn(x.ask, askSize(market.question, pinned ? "pinned" : "page"))}>{market.question}</h1>
            </div>
            {pinned ? ahead : null}
          </div>
        </header>

        <section className={p.hero} ref={hero} aria-label="Odds">
          <div className={p.priceRow} ref={figures}>
            <div>
              <div className={x.pair2}>
                {(["Yes", "No"] as const).map((side) => (
                  <span key={side} className={cn(x.figure, side !== front && yesPct !== 50 && x.figureBack)}>
                    <span className={p.price}>{pct[side]}%</span>
                    <span className={x.figureSide} style={{ color: SIDE_COLOUR[side] }}>
                      {side}
                    </span>
                  </span>
                ))}
              </div>
              <Move points={move} className={p.move} window={window_} />
            </div>
            <button
              type="button"
              className={p.stat}
              aria-label={`${stats[stat].label}, ${stats[stat].value}. Show ${stats[(stat + 1) % stats.length].label.toLowerCase()}`}
              onClick={() => setStat((stat + 1) % stats.length)}
            >
              <span className={p.statValue}>
                <ChevronsUpDown size={14} strokeWidth={2.4} />
                {stats[stat].value}
              </span>
              <span className={p.statLabel}>{stats[stat].label}</span>
            </button>
          </div>
          <div className={p.chart}>{chart(false)}</div>
          <div className={p.handle} aria-hidden="true" />
        </section>

        <div className={p.bar2}>
          <div className={p.ranges}>
            {rangeButtons}
            <span className={p.divider} aria-hidden="true" />
            {typeButton}
            <button type="button" className={p.chartTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setDisplays(true)}>
              <MarksIcon />
            </button>
            <button type="button" className={p.chartTool} aria-label="Expand the chart" onClick={() => setExpanded(true)}>
              <Maximize2 size={16} strokeWidth={2.2} />
            </button>
          </div>
          <div className={p.tabs} role="tablist">
            {tabs.map((t) => {
              const open = t.key === tab;
              // The open tab, where there is something to set: a tap opens it.
              const set = open && (t.key === "thesis" || t.key === "activity") ? t.key : null;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={open}
                  aria-haspopup={set ? "dialog" : undefined}
                  className={cn(p.tab, open && p.tabOn)}
                  onClick={() => (set ? setFilter(set) : showTab(t.key, false))}
                >
                  {t.label}
                  {set ? <FilterGlyph on={set === "thesis" ? order !== "newest" : trades !== "all"} /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className={p.tabHeld}>
          {tab === "holders" ? (
            <>
              <HoldersControls following={following} onFollowing={setFollowing} book={which} onBook={setWhich} />
              {view.failed ? (
                <ReadAgain onAgain={view.reload} />
              ) : view.loading ? (
                <WaitingRows />
              ) : which === "closed" ? (
                heldThen.length > 0 ? (
                  <ClosedList rows={heldThen} priceAtRead={1} chip={(r) => <SideChip side={sideOf.get(r.key) ?? "Yes"} />} />
                ) : (
                  <EmptyList words={following ? "No one you follow has closed a trade" : "No closed trades yet"} />
                )
              ) : heldNow.length > 0 ? (
                <div className={p.list}>
                  {heldNow.map(({ h, valueUsd, pct: gain }) => {
                    const own = theses.find((t) => t.text !== "" && t.author.handle === h.handle);
                    return (
                      <HolderRow
                        key={h.key}
                        name={`@${h.handle}`}
                        handle={view.sample ? null : h.handle}
                        avatarUrl={h.avatarUrl}
                        chip={<SideChip side={h.side} />}
                        entry={cents(h.entry)}
                        valueUsd={valueUsd}
                        movePct={gain}
                      >
                        {own ? <ThesisBlock t={own} now={now} on={actions} /> : null}
                      </HolderRow>
                    );
                  })}
                </div>
              ) : (
                <EmptyList words={following ? "No one you follow is holding" : "No holders yet"} />
              )}
            </>
          ) : null}
          {tab === "thesis" ? (
            order === "following" && said.length === 0 ? (
              <EmptyList words="No one you follow has posted a thesis" />
            ) : (
              <ThesisList theses={said} now={now} priceUsd={priceUsd} capUsd={capUsd} on={actions} />
            )
          ) : null}
          {tab === "activity" ? (
            view.failed ? (
              <ReadAgain onAgain={view.reload} />
            ) : view.loading ? (
              <WaitingRows />
            ) : taped.length > 0 ? (
              <MarketTape trades={taped} sample={view.sample} now={now} />
            ) : (
              <EmptyList words={view.trades.length === 0 ? "No trades yet" : trades === "buy" ? "No buys yet" : "No sells yet"} />
            )
          ) : null}
          {tab === "about" ? <MarketAbout view={view} thesis={thesis} now={now} /> : null}
        </div>
      </div>

      {quickly ? null : <div className={p.buyBar}>{bar}</div>}
      {drawer}
      {sheet}
    </div>
  );
}

/** How far a side has come, in points, as the token page writes a move. */
function Move({ points, className, window: over }: { points: number | null; className: string; window?: string }) {
  if (points === null) return <div className={cn(className, p.flat)}>—</div>;
  return (
    <div className={cn(className, points === 0 ? p.flat : tone(points))}>
      {points === 0 ? null : <Tri n={points} />}
      {Math.abs(points)}%{over ? <span className={p.moveWindow}>{over}</span> : null}
    </div>
  );
}

/** Its trades, newest first, in the token page's own rows: who, which way, how
 *  long ago, and under it what of which side and at what price. */
function MarketTape({ trades, sample, now }: { trades: readonly MarketTrade[]; sample: boolean; now: number }) {
  return (
    <div className={x.tape}>
      {trades.map((t) => (
        <div key={t.key} className={x.tick}>
          <span className={x.tickPic}>
            <Avatar src={t.avatarUrl} alt={t.handle} size={32} profileHandle={sample ? undefined : t.handle} />
          </span>
          <div className="min-w-0 flex-1">
            <div className={x.tickTop}>
              <span className={x.tickName}>@{t.handle}</span>
              <span className={cn(x.tickSide, t.act === "buy" ? x.tickBuy : x.tickSell)}>{t.act === "buy" ? "Buy" : "Sell"}</span>
              <span className={cn(x.tickWhen, "tabular-nums")}>{age(t.at, now)}</span>
            </div>
            <div className={cn(x.tickLine, "tabular-nums")}>
              <b>{usdFull(t.usd)}</b> of <b style={{ color: SIDE_COLOUR[t.side] }}>{t.side}</b> at <b>{cents(t.price)}</b>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

const SPAN: Record<TapeKey, number> = { "5m": 5 * 60_000, "1h": 60 * 60_000, "24h": 24 * 60 * 60_000 };

/** How it is decided, its two sides against each other, and its figures: the
 *  token page's About, section for section. */
function MarketAbout({ view, thesis, now }: { view: MarketView; thesis: TokenThesis; now: number }) {
  const { market, rule, openedAt } = view;
  const [over, setOver] = useState<TapeKey>("24h");
  const yes = sideTally(view.trades, "Yes", now - SPAN[over]);
  const no = sideTally(view.trades, "No", now - SPAN[over]);
  const held = (side: MarketSide) =>
    view.loading || view.failed ? "—" : view.holds.filter((h) => h.side === side && h.sold === null).length.toLocaleString("en-US");
  const holders: AboutLine[] = [
    { name: "Yes holders", value: held("Yes") },
    { name: "No holders", value: held("No") },
  ];
  const lines: AboutLine[] = [
    { name: "Volume", value: usdCompact(market.volumeUsd, 1) },
    { name: "Traders", value: market.traders.toLocaleString("en-US") },
    ...(openedAt !== null ? [{ name: "Opened", value: fillWhen(openedAt) }] : []),
    { name: "Closes", value: fillWhen(market.closesAt) },
    { name: "Thesis by", value: `@${thesis.author.handle}` },
    { name: "Token", value: thesis.ticker },
  ];
  return (
    <div className={x.about}>
      <div className={x.aboutHead}>
        <h2 className={x.aboutTitle}>Description</h2>
      </div>
      <p className={cn(x.aboutWords, x.aboutAsk)}>{market.question}</p>
      {rule ? <p className={x.aboutWords}>{rule}</p> : null}
      <section className={x.part}>
        <div className={x.aboutHead}>
          <h2 className={x.aboutTitle}>Transactions</h2>
          <WindowSwitch value={over} onPick={setOver} />
        </div>
        <Versus left={yes.buys} right={no.buys} words={["Yes buys", "No buys"]} sides />
        <Versus left={yes.usd} right={no.usd} words={["Yes vol.", "No vol."]} money sides />
        <Versus left={yes.buyers} right={no.buyers} words={["Yes buyers", "No buyers"]} sides />
      </section>
      <section className={x.part}>
        <h2 className={x.aboutTitle}>Holders</h2>
        <div className={x.lines}>
          {holders.map((line) => (
            <Line key={line.name} line={line} />
          ))}
        </div>
      </section>
      <section className={x.part}>
        <h2 className={x.aboutTitle}>Stats</h2>
        <div className={x.lines}>
          {lines.map((line) => (
            <Line key={line.name} line={line} />
          ))}
        </div>
      </section>
    </div>
  );
}
