"use client";

// A PERPS MARKET'S PAGE ON A PHONE: the token page (components/token/phone/
// PhoneTokenPage), part for part, for something that is traded long and short.
//
// Founder, 2026-12-24: "Okay those last two graphics look great. The perps tab
// has [not] been built out on Mobil yet. We will do that next." Eight screens
// were drawn first and approved the same night ("Looks good but make sure all
// token graphics are square with rounded corners"); this is screens 2 and 5,
// and it opens the rest: the amount screen (PerpKeypad), the TP / SL drawer
// (token/phone/OrderDrawers), Quick trades (PerpQuick) and what follows a trade
// (token/phone/TradeDone).
//
// WHAT DIFFERS FROM A TOKEN'S PAGE
//   the chart        in dollars of price, not of market cap
//   beside the name  the most leverage the market allows; there is no contract
//                    to copy and nothing to verify
//   the bar          Long and Short; with a trade open, Close and the way it
//                    goes
//   under the tabs   the open trade's own card, first (PerpTradeCard)
//   over the chart   its take profit, its stop loss and where it would be
//                    closed, with a limit order that waits, in the line a
//                    token's orders stand in (perpNotes)
//   the tabs         the same Thesis tab; its own Holders, Activity and About
//                    (PerpHolders, PerpTabs)
//
// THE PRICE AND THE CHART ARE THE REAL MARKET'S. A trade is made on the network
// Sigma's perps are set to, and everything about it (its entry, its value, its
// levels, how far its leverage goes) is that network's: usePhonePerp has why.
//
// ITS ORDERS ARE REAL. The alarm clock opens the choice a token's page has
// (OrderMenu): TP / SL, on what is open, or a limit order, long or short
// (PerpLimitDrawer), which waits on the venue and is filled there.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowUp,
  ChartLine,
  ChevronLeft,
  ChevronsUpDown,
  History,
  Maximize2,
  Minimize2,
  Pencil,
  Share,
  Star,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { Tv2TokenProvider } from "@/components/launchpad/tradeViewV2/tokenContext";
import { useChartHeight } from "@/components/liveroom/phone/openRoom";
import { BuyKeypad } from "@/components/token/phone/BuyKeypad";
import { CandleButton, CandleSheet } from "@/components/token/phone/CandleSheet";
import { toolOf, type Drawing, type DrawingKind } from "@/components/token/phone/chartDrawings";
import { DisplaysSheet, DrawingsSheet, IndicatorsSheet } from "@/components/token/phone/ChartSheets";
import { OpenMarket } from "@/components/token/phone/MarketSign";
import { TakeProfitStopDrawer } from "@/components/token/phone/OrderDrawers";
import { OrderFilled } from "@/components/token/phone/OrderFilled";
import { OrderButtons, OrderClock, OrderMenu, type OrderKind } from "@/components/token/phone/OrderMenu";
import { OrderNotes } from "@/components/token/phone/OrderNotes";
import { CandlesIcon, LinkedFigure, MarksIcon, ROOM_HEAD, Tri, restAt, tone } from "@/components/token/phone/pageParts";
import s from "@/components/token/phone/phoneToken.module.css";
import { RANGES, movePct, pctAbs, usdCompact, usdCompact3, usdFull, usdPrice } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SEED_AMOUNTS, SEED_MAX_USD, SEED_MIN_USD, dollars } from "@/components/token/phone/phoneTradeMath";
import { practiceOn } from "@/components/token/phone/practice";
import type { LinkTo } from "@/components/token/phone/linkable";
import type { SeedPad } from "@/components/token/phone/SeedMarket";
import { shareLink } from "@/components/token/phone/shareLink";
import { FilterGlyph } from "@/components/token/phone/TabParts";
import { thesesUrl, type TabToken } from "@/components/token/phone/tabToken";
import { TargetChart } from "@/components/token/phone/TargetChart";
import type { TargetPad } from "@/components/token/phone/TargetField";
import { perpUsdText } from "@/components/token/phone/targetPick";
import { TokenChart, type TradeMark } from "@/components/token/phone/TokenChart";
import { TokenMaxOrb } from "@/components/token/phone/TokenMaxOrb";
import { MARKET_MAX_USD, useTokenTabs, type PageOpen, type TokenTab } from "@/components/token/phone/TokenTabs";
import x from "@/components/token/phone/tokenTabs.module.css";
import type { TradeDoneProps } from "@/components/token/phone/TradeDone";
import { useChartPrefs } from "@/components/token/phone/useChartPrefs";
import { practiceTrade, usePhoneTrade } from "@/components/token/phone/usePhoneTrade";
import { useOrderLines } from "@/components/token/phone/useTokenOrders";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { windowOf, type CandleSize } from "@/lib/marketTokens/candleSizes";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { holdPostTradePrompt, type PromptAsset } from "@/lib/thesis/postTradePrompt";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { FillDiamondFx } from "../FillDiamondFx";
import { FundsSheet } from "../FundsSheet";
import type { UniverseMarket } from "../hl/universe";
import { describeCoin, perpLogoUrl, tickerOf, venueIconUrl } from "../marketNames";
import { perpLink } from "../marketLink";
import { setPerpsWatched, usePerpsWatchlist } from "../perpsWatchlist";
import { useLivePrice } from "../useLivePrice";
import { PerpHolders } from "./PerpHolders";
import { PerpKeypad } from "./PerpKeypad";
import { PerpLimitDrawer, type PerpLimitDraft } from "./PerpLimitDrawer";
import { MaxLeverageChip, PerpLogo, SideWords } from "./PerpParts";
import { PerpQuick, useQuickPerp } from "./PerpQuick";
import { PerpAbout, PerpActivity } from "./PerpTabs";
import { PerpTradeCard } from "./PerpTradeCard";
import { perpCap } from "./perpCap";
import { axisPrice, signOf, type PerpSide } from "./perpMath";
import { chartLevels, perpNotes } from "./perpNotes";
import { usePhonePerp, type PerpDone, type PerpExits } from "./usePhonePerp";
import { usePhonePerpChart } from "./usePhonePerpChart";

// Needed only once a trade lands: fetched as the page opens, so the trade finds
// it ready.
const tradeDone = warmableLazy<typeof import("@/components/token/phone/TradeDone"), TradeDoneProps>(
  () => import("@/components/token/phone/TradeDone"),
  (m) => m.TradeDone
);
const TradeDoneScreen = tradeDone.Component;

/** How often the page's price is put on screen at the most. */
const PRICE_EVERY_MS = 400;
const nothing = () => {};
const NO_TRADES: readonly TradeMark[] = [];

export interface PhonePerpPageProps {
  market: UniverseMarket;
  /** What it opens with, already up: the drawer it was linked in, on another
   *  page, or a thesis market tapped in a list, which alone is drawn. */
  open?: PageOpen;
  /** Opens a token's page, or another perp's, in this one's place. */
  onLink?: (to: LinkTo, open: PageOpen) => void;
  /** Back: to the page this one took the place of, where there is one. */
  onClose: () => void;
  /** Leaves for somewhere else in the app, whatever is under this page. */
  onLeave?: () => void;
  /** It is the chart linked to a live room, as a token's page can be
   *  (PhoneTokenPage, which has the founder's words). */
  inRoom?: boolean;
}

export function PhonePerpPage({ market, ...rest }: PhonePerpPageProps) {
  // A page that takes another's place is there at once, as a token's is.
  const [host, setHost] = useState<HTMLElement | null>(() => (rest.open ? document.body : null));
  useEffect(() => setHost(document.body), []);
  const { coin } = market;
  const title = tickerOf(coin);
  const name = market.name ?? describeCoin(coin, null).name ?? title;
  const picture = perpLogoUrl(coin, market.logo);
  // The tabs, the after-trade screen and the amount screen know what they are
  // about by the token page's own context. The figures in it are the ones the
  // page opened with; the page hands them the live ones itself.
  const [first] = useState(market);
  const token = useMemo(
    () => ({
      ...entryToTv2Token(
        terminalEntryFromLaunch(
          {
            mint: coin,
            ticker: title,
            name,
            emoji: "",
            imageUrl: picture,
            logoUrl: picture,
            chain: "hyperevm",
            tagline: "",
            creator: "",
            kind: "fair",
            phase: "live",
            priceUsd: first.markPx,
            change24h: first.change24h ?? 0,
            marketCapUsd: perpCap(first) ?? 0,
            volumeUsd24h: first.volume24h,
            athUsd: 0,
            holders: 0,
            raisedSol: null,
            graduationSol: 0,
            chartSeries: [],
            launchedAt: "",
          },
          false
        )
      ),
      isSigma: false,
    }),
    [coin, title, name, picture, first]
  );
  if (!host) return null;
  return createPortal(
    <Tv2TokenProvider value={token}>
      <Page market={market} title={title} name={name} picture={picture} {...rest} />
    </Tv2TokenProvider>,
    host
  );
}

type Stat = "cap" | "volume" | "interest";
const STAT_LABEL: Record<Stat, string> = { cap: "Market cap", volume: "24h volume", interest: "Open interest" };

function Page({
  market,
  title,
  name,
  picture,
  open,
  onLink,
  onClose,
  onLeave = onClose,
  inRoom = false,
}: PhonePerpPageProps & { title: string; name: string; picture: string | null }) {
  const chartHeight = useChartHeight(inRoom);
  const { coin } = market;
  // What "this" is when somebody asks Max about it.
  const looking = useMemo(() => ({ coin: { chain: "hyperliquid", address: coin, symbol: title } }), [coin, title]);
  const live = useLivePrice(coin, "mainnet", PRICE_EVERY_MS);
  const priceNow = live.price.mid ?? live.ctx?.markPx ?? market.markPx;
  const cap = perpCap(market, priceNow);
  const volume = live.ctx?.dayNtlVlm ?? market.volume24h;
  const interest = live.ctx?.openInterest != null ? live.ctx.openInterest * priceNow : market.openInterest;
  const [priceAtOpen] = useState(priceNow);
  const [practice] = useState(practiceOn);
  const prefs = useChartPrefs(`perp:${coin}`);
  const chart = usePhonePerpChart(coin, priceNow, prefs.sizes);
  const { range, setRange } = chart;
  // The clock's drawers: the choice of the two, or one of them.
  const [orderSheet, setOrderSheet] = useState<OrderKind | "choose" | null>(null);
  const perp = usePhonePerp({ coin, price: priceNow, marketMax: market.maxLeverage, practice, paused: orderSheet === "limit" });
  const { position } = perp;
  const quick = useQuickBuy();
  // What a thesis market on it is bought and seeded with.
  const cash = usePhoneTrade(null, priceNow);
  const trade = practice ? practiceTrade(cash, 0) : cash;

  const [tab, setTab] = useState<TokenTab>("holders");
  const [stat, setStat] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [sheet, setSheet] = useState<"displays" | "indicators" | "drawings" | "candles" | null>(null);
  const [tool, setTool] = useState<DrawingKind | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [pad, setPad] = useState<PerpSide | "close" | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  // A limit order that still has to be given its amount, and one on its way.
  const [sizing, setSizing] = useState<PerpLimitDraft | null>(null);
  const [setting, setSetting] = useState(false);
  const [lineTurn, setLineTurn] = useState(0);
  const [done, setDone] = useState<PerpDone | null>(null);
  const [orderLines, setOrderLine] = useOrderLines();
  const starred = usePerpsWatchlist().includes(coin);
  const scroller = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const priceRow = useRef<HTMLDivElement>(null);
  const rangeBefore = useRef<typeof range | null>(null);

  // The page takes the whole screen, and shows its own after-trade screen.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    void tradeDone.warm();
    const release = holdPostTradePrompt();
    return () => {
      document.body.style.overflow = before;
      release();
    };
  }, []);
  // Escape steps back one thing at a time.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (done) setDone(null);
      else if (pad) setPad(null);
      else if (quickOpen) setQuickOpen(false);
      else if (tool) setTool(null);
      else if (expanded) setExpanded(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, done, pad, quickOpen, tool, expanded]);
  // The levels' drawer goes with the trade it was opened on.
  const flat = position === null;
  useEffect(() => {
    if (flat) setOrderSheet((was) => (was === "tpsl" ? null : was));
  }, [flat]);
  // Once the big price has scrolled under the market's row, that row carries
  // the price and the move.
  useEffect(() => {
    const root = scroller.current;
    const target = priceRow.current ?? hero.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(([entry]) => setPinned(!entry.isIntersecting), { root, rootMargin: `-${inRoom ? ROOM_HEAD : 111}px 0px 0px 0px` });
    io.observe(target);
    return () => io.disconnect();
  }, [expanded, inRoom]);

  const showTab = useCallback((next: TokenTab, jump: boolean) => {
    setTab(next);
    const root = scroller.current;
    if (!root) return;
    const top = restAt(root, hero.current, inRoom ? ROOM_HEAD : undefined);
    if (jump || root.scrollTop > top) root.scrollTo({ top });
  }, [inRoom]);
  const share = useCallback(() => shareLink(`${title} on Sigma`, perpLink(coin)), [title, coin]);

  const chartMove = chart.points && chart.points.length > 0 ? movePct(chart.points) : null;
  const move = chartMove ?? market.change24h;
  const moveWindow = chartMove !== null ? chart.named : "24h";
  const pickCandle = (size: CandleSize) => {
    const to = windowOf(size, range, null);
    if (to === null) return;
    prefs.pickSize(to, size);
    if (to !== range) setRange(to);
  };

  // ── the open trade's levels and the limit order's, over the chart and in the
  //    line along its top ──
  const drawnLevels = chartLevels(position, perp.waiting, orderLines);
  const levels = drawnLevels.map((one) => ({ value: one.at, label: one.name, quiet: true }));
  const notesLine = (
    <OrderNotes
      {...perpNotes(drawnLevels, perp.tradePrice ?? priceNow, lineTurn)}
      onNext={() => setLineTurn((was) => was + 1)}
      unit="usd"
      onUnit={nothing}
      canCap={false}
    />
  );

  const chartProps = {
    points: chart.points,
    history: chart.history,
    candles: prefs.candles,
    spanMs: chart.spanMs,
    live: range === "live" && chart.shown === "live",
    emptyText: "No price history yet",
    show: prefs.show,
    indicators: prefs.indicators,
    trades: NO_TRADES,
    avgEntry: position?.entryUsd ?? null,
    levels,
    drawings: prefs.drawings,
    selected,
    onSelect: setSelected,
    onDrawn: (drawing: Drawing) => {
      prefs.addDrawing(drawing);
      setTool(null);
    },
    onMoved: prefs.moveDrawing,
    axisText: axisPrice,
    tagText: perpUsdText,
  };
  const rangeButtons = RANGES.map((r) => (
    <button
      key={r.key}
      type="button"
      className={cn(s.range, r.key === range && s.rangeOn)}
      aria-pressed={r.key === range}
      onClick={() => setRange(r.key)}
    >
      {r.label}
      {r.key === "live" ? <span className={s.liveDot} aria-hidden="true" /> : null}
    </button>
  ));
  const chartTypeButton = (
    <button
      type="button"
      className={s.chartTool}
      aria-label={prefs.candles ? "Show line chart" : "Show candlestick chart"}
      onClick={() => prefs.setCandles(!prefs.candles)}
    >
      {prefs.candles ? <Activity size={19} strokeWidth={2.4} color="#4ade80" /> : <CandlesIcon />}
    </button>
  );
  const corner = <ChainCorner chain="hyperevm" size={18} />;
  const logo = (
    <div className={s.logo}>
      <div className={s.logoTile}>
        <PerpLogo coin={coin} logo={market.logo} blank={s.logoBlank} />
      </div>
      {corner}
    </div>
  );
  const padLogo = <PerpLogo coin={coin} logo={market.logo} blank={t.padLogoBlank} />;
  const titleRow = (sign: ReactNode = null) => (
    <div className={s.titleRow}>
      <span className={s.title}>{title}</span>
      <MaxLeverageChip max={market.maxLeverage} />
      {sign}
    </div>
  );
  const priceAndMove = (
    <>
      <div className={s.pinnedCap}>{usdPrice(priceNow)}</div>
      <div className={cn(s.pinnedMove, tone(move))}>
        <Tri n={move} />
        {pctAbs(move)}
      </div>
    </>
  );
  const chartHead = (close: () => void, closeLabel: string) => (
    <div className={s.expHead}>
      <button type="button" className={cn(s.back, s.expClose)} aria-label={closeLabel} onClick={close}>
        <X size={20} strokeWidth={2.4} />
      </button>
      {logo}
      <div className={s.names}>
        {titleRow()}
        <div className={s.subRow}>
          <span className={s.sub}>{name}</span>
        </div>
      </div>
      <div className={cn(s.pinned, s.pinnedOn)}>{priceAndMove}</div>
    </div>
  );
  const stats: readonly { key: Stat; value: number | null }[] =
    cap !== null
      ? [
          { key: "cap", value: cap },
          { key: "volume", value: volume },
        ]
      : [
          { key: "volume", value: volume },
          { key: "interest", value: interest },
        ];
  const shownStat = stats[stat % stats.length];
  const nextStat = stats[(stat + 1) % stats.length];
  const statButton = (
    <button type="button" className={s.stat} aria-label={`Show ${STAT_LABEL[nextStat.key].toLowerCase()}`} onClick={() => setStat((was) => was + 1)}>
      <span className={s.statValue}>
        <ChevronsUpDown size={14} strokeWidth={2.4} />
        {usdCompact3(shownStat.value !== null && shownStat.value > 0 ? shownStat.value : null)}
      </span>
      <span className={s.statLabel}>{STAT_LABEL[shownStat.key]}</span>
    </button>
  );
  const ordersSet = { limit: perp.waiting.length > 0, tpsl: position !== null && (position.takeProfitUsd !== null || position.stopLossUsd !== null) };
  const openOrderSheet = (which: OrderKind) => {
    if (which === "tpsl" && !position) toast("Open a long or a short first");
    else if (which === "limit" && perp.tradePrice === null) toast("No price for this market yet");
    else setOrderSheet(which);
  };
  const candleButton = <CandleButton size={chart.candle} onOpen={() => setSheet("candles")} />;
  const pageRanges = (
    <div className={cn(s.ranges, s.rangesLed)}>
      {candleButton}
      {rangeButtons}
      <span className={s.divider} aria-hidden="true" />
      {chartTypeButton}
      <button type="button" className={s.chartTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setSheet("displays")}>
        <MarksIcon />
      </button>
      <button type="button" className={s.chartTool} aria-label="Expand the chart" onClick={() => setExpanded(true)}>
        <Maximize2 size={16} strokeWidth={2.2} />
      </button>
    </div>
  );
  const targetRanges = (
    <div className={cn(s.ranges, s.expRanges)}>
      {rangeButtons}
      <span className={s.divider} aria-hidden="true" />
      {chartTypeButton}
    </div>
  );
  // While a target is set the chart shows its widest window, and then the one
  // it had.
  const targetPad: TargetPad = (ask) => (
    <TargetChart
      {...ask}
      head={chartHead(ask.onClose, "Close")}
      ranges={targetRanges}
      chart={chartProps}
      onOpened={() => {
        if (rangeBefore.current === null) rangeBefore.current = range;
        setRange("all");
      }}
      onGone={() => {
        const was = rangeBefore.current;
        rangeBefore.current = null;
        if (was !== null) setRange(was);
      }}
    />
  );
  // A thesis market on it is bought and seeded on the app's own buy screen, as
  // on every other page.
  const buyScreen = { side: "buy", trade, title, logo: padLogo, plate: corner, capUsd: cap, priceUsd: priceNow, move, onDone: nothing } as const;
  const seedPad: SeedPad = ({ onClose: closeSeed, confirm }) => (
    <BuyKeypad {...buyScreen} onClose={closeSeed} seed={{ min: SEED_MIN_USD, max: SEED_MAX_USD, amounts: SEED_AMOUNTS, confirm }} />
  );
  const tabToken = useMemo<TabToken>(() => ({ kind: "perp", chain: "hyperevm", address: coin, maxLeverage: market.maxLeverage }), [coin, market.maxLeverage]);
  const asset = useMemo<PromptAsset>(
    () => ({ assetClass: "PERP", key: coin, name, ticker: `${title}-PERP`, imageUrl: venueIconUrl(coin), chain: "hyperevm" }),
    [coin, name, title]
  );
  const tokenTabs = useTokenTabs({
    tab,
    token: tabToken,
    asset,
    open,
    onLink,
    priceNow,
    // Everything about a perp is read by its price.
    capNow: null,
    priceAtOpen,
    capAtOpen: null,
    art: logo,
    copied: false,
    onCopy: nothing,
    onShareToken: () => void share(),
    practice,
    quick,
    cash: trade.availableUsd,
    clock: <OrderClock set={ordersSet} onOpen={() => setOrderSheet("choose")} />,
    marketOrders: process.env.NODE_ENV === "development",
    onHolder: nothing,
    onTheses: () => showTab("thesis", true),
    onClose: onLeave,
    renderBuy: ({ market: on, confirm }, close) => (
      <BuyKeypad
        {...buyScreen}
        onClose={close}
        market={{ question: on.question, sides: on.sides, min: 1, max: MARKET_MAX_USD, amounts: [5, 25, 100, 500], confirm }}
      />
    ),
    seedPad,
    targetPad,
    renderSeeded: (seeded, close) => (
      <TradeDoneScreen
        done={{ side: "buy", usd: seeded.usd, id: "", diamonds: null }}
        title={title}
        asset={null}
        imageUrl={null}
        marketMint={null}
        seededAs={seeded}
        onClose={close}
      />
    ),
    bodies: (tools) => ({
      holders: (
        <>
          {position ? <PerpTradeCard title={title} name={name} picture={picture} position={position} tools={tools} /> : null}
          <PerpHolders coin={coin} priceNow={priceNow} priceAtOpen={priceAtOpen} maxLeverage={market.maxLeverage} tools={tools} />
        </>
      ),
      activity: <PerpActivity coin={coin} filter={tools.trades} now={tools.now} />,
      about: (
        <PerpAbout capUsd={cap} volumeUsd={volume} openInterestUsd={interest} funding={live.ctx?.funding ?? null} maxLeverage={market.maxLeverage} />
      ),
    }),
  });

  /** A trade was made: its screen, and nothing else over the page. */
  const land = (next: PerpDone) => {
    setPad(null);
    setQuickOpen(false);
    setSizing(null);
    setOrderSheet(null);
    setDone(next);
    exitKinds.current = next.fill?.takeProfitUsd != null ? ["takeProfit"] : [];
    if (next.missed) toast(next.missed);
  };
  const trading = useQuickPerp(perp, land);
  // The exit set on the after-trade screen's chart is the trade's own: its take
  // profit, or its stop where the level is on the losing side of the price. It
  // is one level: moved across the price, the one it was comes off.
  const exitKinds = useRef<("takeProfit" | "stopLoss")[]>([]);
  const setExit = async (at: number | null): Promise<boolean> => {
    const was = exitKinds.current;
    const losing = at !== null && position !== null && (at - (perp.markPrice ?? priceNow)) * signOf(position.side) < 0;
    const is = at === null ? [] : [losing ? ("stopLoss" as const) : ("takeProfit" as const)];
    if (was.length + is.length === 0) return true;
    const { set, says } = await perp.setLevels(Object.fromEntries([...was.map((kind) => [kind, null]), ...is.map((kind) => [kind, at])]));
    if (says) toast(says);
    // One that would not come off is still this screen's to clear.
    if (set) exitKinds.current = says ? [...was, ...is] : is;
    return set;
  };
  // ── a limit order ──
  /** Sets it, and says what became of it: one whose price is there already trades at
   *  once. `sized`: its amount was slid to set, which says it is set. */
  const sendLimit = async (draft: PerpLimitDraft, usd: number, exits: PerpExits | undefined, sized: boolean) => {
    setSetting(true);
    const out = await perp.placeLimit({ ...draft, usd, exits });
    setSetting(false);
    if (out.status === "done") {
      land(out.perp);
      return;
    }
    if (out.status === "refused") {
      toast(out.message);
      return;
    }
    setSizing(null);
    setOrderSheet(null);
    const { side, leverage, usd: size, priceUsd } = out.order;
    if (out.says) toast(out.says);
    else if (!sized) toast(`Limit order ${draft.was ? "updated" : "set"}: ${leverage}x ${side} ${usdFull(size)} at ${perpUsdText(priceUsd)}`);
  };
  /** With the bolt on it is set at once, for the bolt's amount or its own; with it off
   *  the amount screen asks. */
  const setLimit = (draft: PerpLimitDraft) => {
    if (quick.on && !perp.gate) void sendLimit(draft, draft.was?.usd ?? quick.amountUsd, draft.exits, false);
    else setSizing(draft);
  };
  const account = perp.source?.tester ? perp.source.state.account : null;
  const padScreen = {
    perp,
    title,
    marketMax: market.maxLeverage,
    sub: cap !== null ? `${usdCompact(cap, 1)} MC` : `${usdCompact(volume, 1)} Vol`,
    priceUsd: priceNow,
    move,
    logo: padLogo,
    plate: corner,
    drawn: orderLines.exit,
    onDrawn: (on: boolean) => setOrderLine("exit", on),
    onDone: land,
  };
  const sheets = (
    <>
      {sheet === "displays" ? <DisplaysSheet show={prefs.show} onToggle={prefs.toggleShow} onClose={() => setSheet(null)} /> : null}
      {sheet === "indicators" ? <IndicatorsSheet picked={prefs.indicators} onToggle={prefs.pickIndicator} onClose={() => setSheet(null)} /> : null}
      {sheet === "candles" ? (
        <CandleSheet
          size={chart.candle}
          can={(size) => windowOf(size, range, null) !== null}
          seconds={false}
          onPick={pickCandle}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === "drawings" ? (
        <DrawingsSheet
          onPick={(kind) => {
            prefs.showDrawings();
            setSelected(null);
            setTool(kind);
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {orderSheet === "choose" ? <OrderMenu set={ordersSet} onPick={openOrderSheet} onClose={() => setOrderSheet(null)} /> : null}
      {orderSheet === "limit" ? (
        <PerpLimitDrawer
          perp={perp}
          priceNow={perp.tradePrice ?? priceNow}
          drawn={orderLines.limit}
          onDrawn={(on) => setOrderLine("limit", on)}
          quickOn={quick.on}
          presetUsd={quick.amountUsd}
          onQuick={(on) => writeQuickBuy({ ...quick, on })}
          busy={setting}
          onSet={setLimit}
          // The amount screen is over it, and goes first.
          onClose={() => (sizing ? setSizing(null) : setOrderSheet(null))}
        />
      ) : null}
      {orderSheet === "tpsl" && position ? (
        <TakeProfitStopDrawer
          // Its levels wait for the price on the trade's own network.
          priceNow={perp.markPrice ?? priceNow}
          capNow={null}
          heldUsd={position.valueUsd}
          entryUsd={position.entryUsd}
          terms={{ side: signOf(position.side), leverage: position.leverage, liqUsd: position.liqUsd }}
          drawn={orderLines.exit}
          onDrawn={(on) => setOrderLine("exit", on)}
          takeProfit={position.takeProfitUsd}
          stopLoss={position.stopLossUsd}
          onSave={async (next) => {
            const { set, says } = await perp.setLevels(next);
            if (says) toast(says);
            return set;
          }}
          onCancel={async () => {
            const { set, says } = await perp.setLevels({ takeProfit: null, stopLoss: null });
            if (set) setOrderSheet(null);
            toast(says ?? "TP / SL cancelled");
          }}
          onClose={() => setOrderSheet(null)}
        />
      ) : null}
      {quickOpen && !pad && !done ? <PerpQuick perp={perp} trading={trading} onClose={() => setQuickOpen(false)} /> : null}
      {pad && !done ? <PerpKeypad {...padScreen} mode={pad === "close" ? "close" : "open"} side={pad === "close" ? "long" : pad} onClose={() => setPad(null)} /> : null}
      {sizing && !done ? (
        <PerpKeypad
          {...padScreen}
          mode="open"
          side={sizing.side}
          limit={{ ...sizing, confirm: (usd, exits) => sendLimit(sizing, usd, exits, true) }}
          onClose={() => setSizing(null)}
        />
      ) : null}
      {done ? (
        <TradeDoneScreen
          done={done.done}
          title={title}
          asset={done.asset}
          imageUrl={picture}
          marketMint={done.asset ? `perp:${coin}` : null}
          perp={done.fill}
          closed={done.closed}
          thesesFrom={thesesUrl(tabToken)}
          priceNow={priceNow}
          capNow={null}
          targetPad={targetPad}
          onExit={setExit}
          entryUsd={done.fill?.entryUsd ?? null}
          practice={practice}
          seedPad={seedPad}
          onClose={() => setDone(null)}
        />
      ) : null}
      {perp.depositing && perp.source ? <FundsSheet testnet={perp.source} mode="deposit" onClose={() => perp.setDepositing(false)} /> : null}
      {perp.filled ? (
        <OrderFilled
          key={perp.filled.oid}
          words={
            <>
              <SideWords side={perp.filled.side} leverage={perp.filled.leverage} /> {usdFull(perp.filled.usd)} of {title} at {perpUsdText(perp.filled.priceUsd)}
            </>
          }
          onGone={perp.clearFilled}
        />
      ) : null}
    </>
  );
  /** Long or Short: with the bolt lit its amount at once, else the amount screen. */
  const go = (side: PerpSide, name: string) => {
    const busy = trading.busy?.side === side;
    return {
      "aria-label": quick.on && !busy ? `${name} ${dollars(quick.amountUsd)} at ${perp.leverage} times` : undefined,
      "aria-busy": busy,
      onClick: () => (quick.on ? trading.tap({ side, usd: quick.amountUsd }) : setPad(side)),
      children: busy ? "Opening…" : name,
    };
  };
  const bar = (
    <div className={s.buyRow}>
      {position ? (
        <button type="button" className={t.sell} onClick={() => setPad("close")}>
          Close
        </button>
      ) : null}
      {position?.side !== "short" ? <button type="button" className={s.buy} {...go("long", "Long")} /> : null}
      {position?.side !== "long" ? <button type="button" className={position ? cn(s.buy, s.orderSetSell) : t.sell} {...go("short", "Short")} /> : null}
      <button
        type="button"
        className={cn(s.bolt, quick.on && t.boltOn)}
        aria-label="Quick trades"
        aria-pressed={quick.on}
        onClick={() => {
          if (!quick.on) writeQuickBuy({ ...quick, on: true });
          setQuickOpen(true);
        }}
      >
        <Zap size={20} strokeWidth={0} fill="currentColor" />
      </button>
    </div>
  );

  if (expanded) {
    return (
      <div className={s.root} role="dialog" aria-modal="true" aria-label={`${title} chart`}>
        <div className={s.exp}>
          {chartHead(() => setExpanded(false), "Close the expanded chart")}
          <div className={s.expChart}>
            {tool ? (
              <button type="button" className={s.chip} onClick={() => setTool(null)} aria-label={`Stop drawing: ${toolOf(tool).label}`}>
                {toolOf(tool).label}
                <X size={14} strokeWidth={2.6} />
              </button>
            ) : selected ? (
              <button
                type="button"
                className={s.chip}
                onClick={() => {
                  prefs.removeDrawing(selected);
                  setSelected(null);
                }}
              >
                <Trash2 size={14} strokeWidth={2.2} />
                Delete drawing
              </button>
            ) : null}
            <TokenChart {...chartProps} tool={tool} editable />
            {notesLine}
          </div>
          <div className={cn(s.ranges, s.rangesLed, s.expRanges)}>
            {candleButton}
            {rangeButtons}
            <span className={s.divider} aria-hidden="true" />
            {chartTypeButton}
            <button type="button" className={s.chartTool} aria-label="Close the expanded chart" onClick={() => setExpanded(false)}>
              <Minimize2 size={16} strokeWidth={2.2} />
            </button>
          </div>
          <div className={s.expRule} aria-hidden="true" />
          <div className={s.expTools}>
            <OrderButtons set={ordersSet} onPick={openOrderSheet} />
            <button type="button" className={s.expTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setSheet("displays")}>
              <MarksIcon />
            </button>
            <button
              type="button"
              className={cn(s.expTool, tool && s.expToolOn)}
              aria-label="Drawings"
              aria-haspopup="dialog"
              onClick={() => setSheet("drawings")}
            >
              <Pencil size={20} strokeWidth={2.2} />
            </button>
            <button type="button" className={s.expTool} aria-label="Indicators" aria-haspopup="dialog" onClick={() => setSheet("indicators")}>
              <ChartLine size={21} strokeWidth={2.2} />
            </button>
          </div>
          <div className={s.expFoot}>{bar}</div>
        </div>
        {sheets}
        <FillDiamondFx account={account} />
      </div>
    );
  }

  const tabs: { key: TokenTab; label: string }[] = [
    { key: "holders", label: "Holders" },
    { key: "thesis", label: "Thesis" },
    { key: "activity", label: "Activity" },
    { key: "about", label: "About" },
  ];
  if (open?.kind === "page" || open?.kind === "seed") return tokenTabs.sheets;

  return (
    <div className={cn(s.root, open && s.rootStill, inRoom && s.rootRoom)} role="dialog" aria-modal={!inRoom} aria-label={`${title} market`}>
      <div className={s.scroll} ref={scroller}>
        <header className={s.top}>
          {inRoom ? null : (
            <div className={s.bar}>
              <div className={s.barLeft}>
                <button type="button" className={s.back} aria-label="Back" onClick={onClose}>
                  <ChevronLeft size={22} strokeWidth={2.6} />
                </button>
                <OpenMarket onOpen={tokenTabs.openMarket} />
              </div>
              <div className={s.barRight}>
                <div className={s.tools}>
                  <button type="button" className={s.tool} aria-label="Activity" onClick={() => showTab("activity", true)}>
                    <History size={20} strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    className={cn(s.tool, starred && s.toolOn)}
                    aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
                    aria-pressed={starred}
                    onClick={() => setPerpsWatched(coin, !starred)}
                  >
                    <Star size={20} strokeWidth={2.2} fill={starred ? "currentColor" : "none"} />
                  </button>
                  <button type="button" className={s.tool} aria-label="Share" onClick={() => void share()}>
                    <Share size={20} strokeWidth={2.2} />
                  </button>
                </div>
                <TokenMaxOrb looking={looking} />
              </div>
            </div>
          )}
          <div className={s.identity}>
            {logo}
            <div className={s.names}>
              {titleRow(inRoom ? <OpenMarket small onOpen={tokenTabs.openMarket} /> : null)}
              <div className={s.subRow}>
                <span className={s.sub}>{name}</span>
              </div>
            </div>
            {inRoom ? (
              <LinkedFigure cap={cap} price={priceNow} move={move} moveWindow={moveWindow} />
            ) : (
              <div className={cn(s.pinned, pinned && s.pinnedOn)} aria-hidden={!pinned}>
                {priceAndMove}
              </div>
            )}
          </div>
        </header>

        <section className={s.hero} ref={hero} aria-label="Price">
          {inRoom ? null : (
            <div className={s.priceRow} ref={priceRow}>
              <div>
                <div className={s.price}>{usdPrice(priceNow)}</div>
                <div className={cn(s.move, tone(move))}>
                  <Tri n={move} />
                  {pctAbs(move)}
                  {move != null ? <span className={s.moveWindow}>{moveWindow}</span> : null}
                </div>
              </div>
              {statButton}
            </div>
          )}
          <div className={s.chart}>
            <TokenChart {...chartProps} height={chartHeight} tool={null} editable={false} />
            {notesLine}
          </div>
          <div className={s.handle} aria-hidden="true" />
        </section>

        <div className={s.bar2}>
          {pageRanges}
          <div className={s.tabs} role="tablist">
            {tabs.map(({ key, label }) => {
              // The open tab, where there is something to set: a tap opens it.
              const set = key === tab ? tokenTabs.filterOn(key) : undefined;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={key === tab}
                  aria-haspopup={set !== undefined ? "dialog" : undefined}
                  className={cn(s.tab, key === tab && s.tabOn)}
                  onClick={() => (set !== undefined ? tokenTabs.openFilter(key) : showTab(key, false))}
                >
                  {label}
                  {set !== undefined ? <FilterGlyph on={set} /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className={s.tabHeld}>{tokenTabs.body}</div>
      </div>

      {tab === "about" && pinned ? (
        <button type="button" className={x.toTop} aria-label="Back to the top" onClick={() => scroller.current?.scrollTo({ top: 0, behavior: "smooth" })}>
          <ArrowUp size={19} strokeWidth={2.4} />
        </button>
      ) : null}
      {quickOpen ? null : <div className={s.buyBar}>{bar}</div>}
      {sheets}
      {tokenTabs.sheets}
      {/* Asks the server to credit a real fill's diamonds, and flies them. */}
      <FillDiamondFx account={account} />
    </div>
  );
}
