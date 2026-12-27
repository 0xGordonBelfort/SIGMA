"use client";

// A collection that trades, on a phone. Founder, 2026-12-27: "when you click on a
// collection that's when you see the chart and token graphic and floor price metrics just
// like the token trading page and you scroll down and the first tab is NFTs that display a
// grid two wide of NFTs for sale. Next tab over is holders and that looks just like the
// tokens holders tab, next is thesis then activity". And: "Quick buy snatched one from the
// floor, otherwise you can click into whatever one you want in that two wide grid, you can
// scroll down and find the one you want and click on that and proceed".
//
// It is the token's page (PhoneTokenPage; PhonePerpPage is the other one like it), element
// for element and on its own styles: the back arrow and the clock, the tools and the orb,
// the picture and the name, the chart with its windows, candles, drawings and indicators,
// the tabs, the two order drawers, the thesis market. The floor stands where a token has
// its price, and what it has traded is in a drawer off the bars beside it (VolumeDrawer).
//   Buy          the dollar screen: its slider goes up the floor, the cheapest first.
//   the bolt     one from the floor, for an amount that covers it.
//   Offer        what the reader would pay for any of them (OfferDrawer).
//   the clock    a limit buy of the floor: so many, once it is that low.
//   a tile       that NFT's own page (PiecePage).
//
// A SAMPLE'S ALONE, with the Demo switch on. No network has yet what it stands on: NFTs for
// sale from one person to another and offers with money behind them, and so no floor
// (floorSamples.floorOf). A real collection has CollectionPage. In the preview and on a
// practice run what is done here is done, and kept until the page is loaded again; anywhere
// else a slide says that this is a demo, and its limit orders are a sample token's.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Activity, ArrowUp, ChartLine, ChevronLeft, ChevronsUpDown, History, Maximize2, Minimize2, Pencil, Share, Star, Trash2, X } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { entryToTv2Token } from "@/components/launchpad/entryToTv2Token";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { Tv2TokenProvider } from "@/components/launchpad/tradeViewV2/tokenContext";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { BarsMark } from "@/components/profile/phone/marks";
import { BuyKeypad } from "@/components/token/phone/BuyKeypad";
import { CandleButton, CandleSheet } from "@/components/token/phone/CandleSheet";
import { toolOf, type Drawing, type DrawingKind } from "@/components/token/phone/chartDrawings";
import { DisplaysSheet, DrawingsSheet, IndicatorsSheet } from "@/components/token/phone/ChartSheets";
import { LimitOrderDrawer, TakeProfitStopDrawer, type ExitLevels, type LimitPlan } from "@/components/token/phone/OrderDrawers";
import { OrderFilled } from "@/components/token/phone/OrderFilled";
import { drawnOrders, gainLevel, isLimit, orderLevels, orderNotes, ordersOnChart, type TokenOrder } from "@/components/token/phone/orderMath";
import { OrderButtons, OrderClock, OrderMenu, type OrderKind } from "@/components/token/phone/OrderMenu";
import { OrderNotes } from "@/components/token/phone/OrderNotes";
import { CandlesIcon, MarksIcon, Tri, restAt, tone } from "@/components/token/phone/pageParts";
import s from "@/components/token/phone/phoneToken.module.css";
import { RANGES, movePct, pctAbs, usdCompact3, usdFull, usdPrice } from "@/components/token/phone/phoneTokenMath";
import { SEED_AMOUNTS, SEED_MAX_USD, SEED_MIN_USD } from "@/components/token/phone/phoneTradeMath";
import { practiceOn } from "@/components/token/phone/practice";
import type { SeedPad } from "@/components/token/phone/SeedMarket";
import { shareLink } from "@/components/token/phone/shareLink";
import { FilterGlyph } from "@/components/token/phone/TabParts";
import type { TabToken } from "@/components/token/phone/tabToken";
import { TargetChart } from "@/components/token/phone/TargetChart";
import type { TargetPad } from "@/components/token/phone/TargetField";
import { TokenChart, type TradeMark } from "@/components/token/phone/TokenChart";
import { TokenMaxOrb } from "@/components/token/phone/TokenMaxOrb";
import { MARKET_MAX_USD, useTokenTabs, type TokenTab } from "@/components/token/phone/TokenTabs";
import x from "@/components/token/phone/tokenTabs.module.css";
import type { TradeDoneProps } from "@/components/token/phone/TradeDone";
import { useChartPrefs } from "@/components/token/phone/useChartPrefs";
import { practiceTrade, usePhoneTrade } from "@/components/token/phone/usePhoneTrade";
import { useOrderLines, useTokenOrders } from "@/components/token/phone/useTokenOrders";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { axisPrice } from "@/features/perps/phone/perpMath";
import { collectionHref } from "@/lib/collections/href";
import { windowOf, type CandleSize } from "@/lib/marketTokens/candleSizes";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { nftTrade } from "@/lib/thesis/postTradeAssets";
import { holdPostTradePrompt } from "@/lib/thesis/postTradePrompt";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import type { BoughtNow } from "./Bought";
import { SWEEP_MOST } from "./buyMath";
import { BuyRow, Buying, TOO_DEAR, type BuyWay, type ForSale } from "./Buying";
import { count, stageOf, starOfCollection } from "./Collections";
import type { MarketDesk } from "./desk";
import { FLOOR_AGE_MS, type Floor, type Listing } from "./floorSamples";
import { FloorAbout, FloorHolders, ForSaleGrid } from "./FloorTabs";
import { useMarketStars } from "./marketStars";
import m from "./market.module.css";
import { OfferDrawer, type Offer } from "./OfferDrawer";
import { Art, ArtTile, nameOf } from "./parts";
import { PiecePage } from "./PiecePage";
import { pieceNo } from "./pieceFace";
import { useDrop } from "./realCollections";
import { pieceOf } from "./samples";
import type { Collection } from "./types";
import { useFloorChart } from "./useFloorChart";
import { VolumeDrawer, type VolumeAt } from "./VolumeDrawer";

const tradeDone = warmableLazy<typeof import("@/components/token/phone/TradeDone"), TradeDoneProps>(
  () => import("@/components/token/phone/TradeDone"),
  (it) => it.TradeDone
);
const TradeDoneScreen = tradeDone.Component;

const nothing = () => {};
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const NO_TRADES: readonly TradeMark[] = [];
/** How long a sample takes to go through, and a sample limit order to fill: a sample
 *  token's own (PhoneTokenPage). */
const GOES_MS = 900;
const FILLS_MS = 30_000;

type FloorTab = "nfts" | Exclude<TokenTab, "activity">;
const TABS: readonly { key: FloorTab; label: string }[] = [
  { key: "nfts", label: "NFTs" },
  { key: "holders", label: "Holders" },
  { key: "thesis", label: "Thesis" },
  { key: "about", label: "About" },
];

/** What the reader has done on one of them. */
interface Visit {
  /** Bought from somebody, at what was paid. */
  taken: readonly Listing[];
  /** Their own, sold. */
  gone: readonly number[];
  /** Their own, up for sale. */
  asks: Readonly<Record<number, number>>;
  /** Paid, less what came in. */
  spent: number;
  offers: readonly Offer[];
}

const FRESH: Visit = { taken: [], gone: [], asks: {}, spent: 0, offers: [] };
const visits = new Map<string, Visit>();
/** What an offer is for is held back while it stands. */
const outOf = ({ spent, offers }: Visit) => offers.reduce((sum, { usd, count: many }) => sum + usd * many, spent);

function useVisit(key: string) {
  const [visit, setVisit] = useState(() => visits.get(key) ?? FRESH);
  const change = useCallback((next: (was: Visit) => Partial<Visit>) => setVisit((was) => ({ ...was, ...next(was) })), []);
  useEffect(() => void visits.set(key, visit), [key, visit]);
  const elsewhere = [...visits].reduce((sum, [at, one]) => (at === key ? sum : sum + outOf(one)), 0);
  return { visit, change, out: elsewhere + outOf(visit) };
}

/** How many NFTs a limit order is for: it is kept, as a token's is, by its dollars. */
const piecesIn = (order: Pick<TokenOrder, "usd" | "priceUsd">) => Math.max(1, Math.round((order.usd ?? 0) / order.priceUsd));
const limitWords = (order: Pick<TokenOrder, "kind" | "usd" | "priceUsd">) => `${order.kind === "limit-sell" ? "Sell" : "Buy"} ${piecesIn(order)} at ${usdFull(order.priceUsd)}`;

export interface FloorPageProps {
  one: Collection;
  floor: Floor;
  now: number;
  desk: MarketDesk;
  /** What it opens with, already up: "buy", "quick", "mint", "offer", "clock", "limit",
   *  "volume", "activity", a tab, or the number of one. */
  first?: string | null;
  onBought: (now: BoughtNow) => void;
  onClose: () => void;
}

export function FloorPage(props: FloorPageProps) {
  const { one, floor } = props;
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  // The token page's own screens take a picture by its address. A sample has none, so it is
  // given one: the figure it is drawn as.
  const [picture, setPicture] = useState(one.imageUrl);
  const drawn = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const svg = drawn.current?.innerHTML;
    if (svg) setPicture(`data:image/svg+xml,${encodeURIComponent(svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"'))}`);
  }, []);
  // What the tabs and the after-trade screen know it by: the token page's own context.
  const token = useMemo(
    () => ({
      ...entryToTv2Token(
        terminalEntryFromLaunch(
          {
            mint: floor.key,
            ticker: one.symbol ?? one.name,
            name: one.name,
            emoji: "",
            imageUrl: picture,
            logoUrl: picture,
            chain: one.chain,
            tagline: "",
            creator: "",
            kind: "fair",
            phase: "live",
            priceUsd: floor.usd,
            change24h: floor.move,
            marketCapUsd: 0,
            volumeUsd24h: floor.volumeUsd,
            athUsd: 0,
            holders: floor.holders,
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
    [floor, one.symbol, one.name, one.chain, picture]
  );
  if (picture === null) {
    return (
      <span ref={drawn} hidden>
        <Art face={one.face} />
      </span>
    );
  }
  if (!host) return null;
  return createPortal(
    <Tv2TokenProvider value={token}>
      <Page {...props} picture={picture} />
    </Tv2TokenProvider>,
    host
  );
}

function Page({ one, floor, now, desk, first = null, picture, onBought, onClose }: FloorPageProps & { picture: string }) {
  const { visit, change, out } = useVisit(floor.key);
  const forSale = useMemo(() => floor.forSale.filter(({ n }) => !visit.taken.some((at) => at.n === n)), [floor, visit.taken]);
  const own = useMemo(() => [...visit.taken.map(({ n }) => pieceOf(n)), ...one.mine].filter(({ n }) => n !== null && !visit.gone.includes(n)), [visit.taken, visit.gone, one.mine]);
  /** Theirs, and not up for sale. */
  const free = own.filter(({ n }) => n !== null && visit.asks[n] === undefined);
  const priceNow = forSale[0]?.usd ?? floor.usd;
  const [priceAtOpen] = useState(priceNow);
  const topUsd = Math.max(floor.topOfferUsd, ...visit.offers.map(({ usd }) => usd));
  // What was paid for the ones that are theirs: the mint price where they minted it.
  const paid = own.map(({ n }) => visit.taken.find((at) => at.n === n)?.usd ?? one.mintUsd ?? priceNow);
  const entryUsd = paid.length > 0 ? paid.reduce((sum, usd) => sum + usd, 0) / paid.length : null;
  const { pretends } = desk;
  /** Said in place of doing it, where a sample is not acted on. */
  const still = (words: string) => {
    if (!pretends) toast(words);
    return !pretends;
  };
  const purse = desk.money(one);
  const money = { ...purse, cashUsd: purse.cashUsd === null ? null : Math.max(0, purse.cashUsd - out) };

  const [practice] = useState(practiceOn);
  const prefs = useChartPrefs(floor.key);
  const chart = useFloorChart(floor, priceNow, prefs.sizes);
  const { range, setRange } = chart;
  const quick = useQuickBuy();
  // What a thesis market on it is bought and seeded with.
  const cash = usePhoneTrade(null, priceNow);
  const trade = { ...practiceTrade(cash, 0), availableUsd: money.cashUsd };
  const { isStarred, toggle } = useMarketStars();
  const star = starOfCollection(one);
  const starred = isStarred(star);

  const [tab, setTab] = useState<FloorTab>(() => TABS.find(({ key }) => key === first)?.key ?? "nfts");
  const [traded, setTraded] = useState<VolumeAt | null>(first === "volume" || first === "activity" ? first : null);
  const [opened] = useState(() => Date.now());
  const [stat, setStat] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [sheet, setSheet] = useState<"displays" | "indicators" | "drawings" | "candles" | null>(null);
  const [tool, setTool] = useState<DrawingKind | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [orderSheet, setOrderSheet] = useState<OrderKind | "choose" | null>(first === "clock" ? "choose" : first === "limit" ? "limit" : null);
  // A limit order that still has to be given how many it is for, and one that filled.
  const [sizing, setSizing] = useState<LimitPlan | null>(null);
  const [filled, setFilled] = useState<{ id: string; words: string } | null>(null);
  const [lineTurn, setLineTurn] = useState(0);
  const [buying, setBuying] = useState<{ way: BuyWay; of: "floor" | "mint" } | null>(first === "buy" ? { way: "pad", of: "floor" } : first === "quick" ? { way: "quick", of: "floor" } : first === "mint" ? { way: "pad", of: "mint" } : null);
  const [offering, setOffering] = useState(first === "offer");
  const [piece, setPiece] = useState<number | null>(() => (first && /^\d+$/.test(first) ? Number(first) : null));
  const orders = useTokenOrders(floor.key, true);
  const [orderLines, setOrderLine] = useOrderLines();
  const drop = useDrop(one, buying?.of === "mint");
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
  // Escape steps back one thing at a time. The page of one NFT and the volume's drawer have
  // their own.
  useEffect(() => {
    if (piece !== null || traded !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (buying) setBuying(null);
      else if (sizing) setSizing(null);
      else if (tool) setTool(null);
      else if (expanded) setExpanded(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, piece, traded, buying, sizing, tool, expanded]);
  // Once the big price has scrolled under the name's row, that row carries it.
  useEffect(() => {
    const root = scroller.current;
    const target = priceRow.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(([entry]) => setPinned(!entry.isIntersecting), { root, rootMargin: "-111px 0px 0px 0px" });
    io.observe(target);
    return () => io.disconnect();
  }, [expanded]);

  const showTab = useCallback((next: FloorTab, jump: boolean) => {
    setTab(next);
    const root = scroller.current;
    if (!root) return;
    const top = restAt(root, hero.current);
    if (jump || root.scrollTop > top) root.scrollTo({ top });
  }, []);
  const share = useCallback(() => shareLink(`${one.name} on Sigma`, collectionHref(one.slug)), [one.name, one.slug]);

  const move = movePct(chart.points);
  const pickCandle = (size: CandleSize) => {
    const to = windowOf(size, range, FLOOR_AGE_MS);
    if (to === null) return;
    prefs.pickSize(to, size);
    if (to !== range) setRange(to);
  };

  // ── buying ──
  const take = async (which: readonly Listing[]): Promise<boolean> => {
    if (which.length === 0) return false;
    const usd = which.reduce((sum, at) => sum + at.usd, 0);
    if (pretends) {
      await wait(GOES_MS);
      change((was) => ({ taken: [...which, ...was.taken], spent: was.spent + usd }));
    }
    onBought({ count: which.length, n: which.length === 1 ? which[0].n : null, sample: !pretends, one, usd });
    return true;
  };
  const art = <ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={48} />;
  const fromFloor: ForSale = {
    name: one.name,
    sub: `${count(forSale.length)} for sale`,
    beside: "Floor",
    art,
    each: priceNow,
    prices: forSale.map(({ usd }) => usd),
    // The bolt takes one: "Quick buy snatched one from the floor".
    most: Math.min(buying?.way === "quick" ? 1 : SWEEP_MOST, forSale.length),
    money,
    buy: (many) => take(forSale.slice(0, many)),
  };
  const { price } = drop;
  const mintEach = price && (one.chain === "solana" ? price.usd + price.feeUsd : price.usd);
  const left = Math.max(0, one.supply - drop.minted);
  const mints = stageOf({ ...one, minted: drop.minted }, now) === "live" && (one.real?.mintable ?? true);
  const fromMint: ForSale = {
    name: one.name,
    sub: `${count(left)} left to mint`,
    beside: "each",
    art,
    each: mintEach,
    extra: drop.extraUsd,
    most: Math.min(buying?.way === "quick" ? 1 : SWEEP_MOST, left),
    money,
    buy: async (many, next) => {
      const got = await desk.mint(one, many, next);
      if (got === null) return false;
      drop.again();
      onBought({ ...got, one, usd: got.count * (mintEach ?? 0) });
      return true;
    },
  };

  // ── the clock's two ──
  const limitOrders = orders.orders.filter(isLimit);
  const takeProfit = orders.orders.find(({ kind }) => kind === "take-profit") ?? null;
  const stopLoss = orders.orders.find(({ kind }) => kind === "stop-loss") ?? null;
  const setPair = ({ takeProfit: tp, stopLoss: sl }: ExitLevels) => {
    if (tp === null) orders.clear("take-profit");
    else if (tp !== undefined) orders.place({ kind: "take-profit", priceUsd: tp, usd: null, pct: null });
    if (sl === null) orders.clear("stop-loss");
    else if (sl !== undefined) orders.place({ kind: "stop-loss", priceUsd: sl, usd: null, pct: null });
  };
  const placeLimit = ({ kind, priceUsd, tpPct, slPct }: LimitPlan, many: number) => {
    const order = { kind, priceUsd, tpPct, slPct, usd: many * priceUsd, pct: null };
    orders.place(order);
    setSizing(null);
    setOrderSheet(null);
    return order;
  };
  // As on a token: with the bolt on it is set at once, here for one; with it off the dollar
  // screen asks how many. An edit keeps the number it has.
  const setLimit = (plan: LimitPlan) => {
    if (!quick.on) {
      setSizing(plan);
      return;
    }
    if (!plan.was && plan.kind === "limit-buy" && quick.amountUsd < plan.priceUsd) {
      toast(TOO_DEAR);
      return;
    }
    const words = limitWords(placeLimit(plan, plan.was ? piecesIn(plan.was) : 1));
    toast(`Limit order ${plan.was ? "updated" : "set"}: ${words.charAt(0).toLowerCase()}${words.slice(1)}`);
  };
  // Theirs that went to somebody: with none left, what was to sell them goes too.
  const sold = (which: readonly number[], usd: number) => {
    change((was) => ({ gone: [...was.gone, ...which], spent: was.spent - which.length * usd }));
    if (which.length >= own.length) setPair({ takeProfit: null, stopLoss: null });
  };
  // A sample's fills by itself, as a sample token's does. While its drawer is open it waits.
  const waits = limitOrders[0] ?? null;
  const fill = useRef(nothing);
  useEffect(() => {
    fill.current = () => {
      if (!waits) return;
      const { id, kind, priceUsd, tpPct, slPct } = waits;
      const many = piecesIn(waits);
      orders.cancel(id);
      if (kind === "limit-sell") {
        const which = free.slice(0, many).flatMap(({ n }) => (n === null ? [] : [n]));
        sold(which, priceUsd);
        setFilled({ id, words: `Sold ${which.length} ${one.name} at ${usdFull(priceUsd)}` });
        return;
      }
      // Somebody came down to it: the floor above them stands where it stood.
      const which = forSale.slice(-many).map((at) => ({ ...at, usd: priceUsd }));
      change((was) => ({ taken: [...which, ...was.taken], spent: was.spent + which.length * priceUsd }));
      setPair({ takeProfit: tpPct == null ? undefined : gainLevel(priceUsd, tpPct), stopLoss: slPct == null ? undefined : gainLevel(priceUsd, slPct) });
      setFilled({ id, words: `Bought ${which.length} ${one.name} at ${usdFull(priceUsd)}` });
    };
  });
  const waitsId = orderSheet === "limit" ? null : (waits?.id ?? null);
  const waitsSince = waits?.at ?? 0;
  useEffect(() => {
    if (waitsId === null) return;
    const timer = window.setTimeout(() => fill.current(), Math.max(1_200, waitsSince + FILLS_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [waitsId, waitsSince]);
  const ordersSet = { limit: limitOrders.length > 0, tpsl: takeProfit !== null || stopLoss !== null };

  // ── offers ──
  const offerOn = (n: number | null) => visit.offers.find((at) => at.n === n) ?? null;
  const setOffer = async (n: number | null, offer: Offer | null) => {
    if (still("This is a demo collection. No offer was made.")) return;
    const had = offerOn(n);
    if (offer) await wait(GOES_MS);
    change((was) => ({ offers: [...(offer ? [offer] : []), ...was.offers.filter((at) => at.n !== n)] }));
    const what = offer && (n !== null ? `${usdFull(offer.usd)} for ${pieceNo(n)}` : `${offer.count} ${one.name} at ${usdFull(offer.usd)}${offer.count > 1 ? " each" : ""}`);
    toast(what ? `Offer ${had ? "updated" : "made"}: ${what}` : "Offer cancelled");
  };

  // ── the chart ──
  const drawnNow = drawnOrders(ordersOnChart(orders.orders, orderLines));
  const levels = orderLevels(drawnNow, priceNow, priceNow).map((level) => ({ ...level, quiet: true }));
  const notesLine = <OrderNotes {...orderNotes(drawnNow, priceNow, null, "usd", lineTurn)} onNext={() => setLineTurn((was) => was + 1)} unit="usd" onUnit={nothing} canCap={false} />;
  const chartProps = {
    points: chart.points,
    history: undefined,
    candles: prefs.candles,
    spanMs: chart.spanMs,
    live: false,
    emptyText: "",
    show: prefs.show,
    indicators: prefs.indicators,
    trades: NO_TRADES,
    avgEntry: entryUsd,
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
    tagText: usdPrice,
  };
  const rangeButtons = RANGES.map(({ key, label }) => (
    <button key={key} type="button" className={cn(s.range, key === range && s.rangeOn)} aria-pressed={key === range} onClick={() => setRange(key)}>
      {label}
      {key === "live" ? <span className={s.liveDot} aria-hidden="true" /> : null}
    </button>
  ));
  const chartTypeButton = (
    <button type="button" className={s.chartTool} aria-label={prefs.candles ? "Show line chart" : "Show candlestick chart"} onClick={() => prefs.setCandles(!prefs.candles)}>
      {prefs.candles ? <Activity size={19} strokeWidth={2.4} color="#4ade80" /> : <CandlesIcon />}
    </button>
  );
  const candleButton = <CandleButton size={chart.candle} onOpen={() => setSheet("candles")} />;

  // ── who it is ──
  const corner = <ChainCorner chain={one.chain} size={18} />;
  const plainArt = <Art face={one.face} imageUrl={one.imageUrl} />;
  const logo = (
    <div className={s.logo}>
      <div className={s.logoTile}>{plainArt}</div>
      {corner}
    </div>
  );
  const names = (
    <div className={s.names}>
      <div className={s.titleRow}>
        <span className={s.title}>{one.name}</span>
        {one.verified ? <VerifiedCheck size={16} /> : null}
      </div>
      <div className={s.subRow}>
        <span className={s.sub}>{nameOf(one.by)}</span>
        {one.by.badges?.length ? <BadgeRow badges={one.by.badges} size={13} max={2} /> : null}
      </div>
    </div>
  );
  const priceAndMove = (
    <>
      <div className={s.pinnedCap}>{usdFull(priceNow)}</div>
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
      {names}
      <div className={cn(s.pinned, s.pinnedOn)}>{priceAndMove}</div>
    </div>
  );
  const lastUsd = visit.taken[0]?.usd ?? floor.lastUsd;
  const stats: readonly (readonly [label: string, value: string])[] = [
    ["Top offer", usdFull(topUsd)],
    ["Last sold", usdFull(lastUsd)],
    ["24h volume", usdCompact3(floor.volumeUsd)],
    ["Holders", count(floor.holders)],
  ];
  const [statLabel, statValue] = stats[stat % stats.length];

  // ── a thesis market on it ──
  // While a target is set the chart shows its widest window, and then the one it had.
  const targetPad: TargetPad = (ask) => (
    <TargetChart
      {...ask}
      head={chartHead(ask.onClose, "Close")}
      ranges={
        <div className={cn(s.ranges, s.expRanges)}>
          {rangeButtons}
          <span className={s.divider} aria-hidden="true" />
          {chartTypeButton}
        </div>
      }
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
  const buyScreen = { side: "buy", trade, title: one.name, logo: plainArt, plate: corner, capUsd: null, priceUsd: priceNow, move, onDone: nothing } as const;
  const seedPad: SeedPad = ({ onClose: closeSeed, confirm }) => <BuyKeypad {...buyScreen} onClose={closeSeed} seed={{ min: SEED_MIN_USD, max: SEED_MAX_USD, amounts: SEED_AMOUNTS, confirm }} />;
  const tabToken = useMemo<TabToken>(() => ({ kind: "demo", chain: one.chain, address: floor.key }), [one.chain, floor.key]);
  const { asset } = useMemo(() => nftTrade({ collectionId: floor.key, name: one.name, symbol: one.symbol, chain: one.chain, imageUrl: picture, id: "" }), [floor.key, one.name, one.symbol, one.chain, picture]);
  const tokenTabs = useTokenTabs({
    tab: tab === "nfts" ? "holders" : tab,
    token: tabToken,
    asset,
    priceNow,
    // Everything about it is read by its floor.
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
    marketOrders: process.env.NODE_ENV === "development",
    onHolder: nothing,
    onTheses: () => showTab("thesis", true),
    onClose,
    renderBuy: ({ market: on, confirm }, close) => <BuyKeypad {...buyScreen} onClose={close} market={{ question: on.question, sides: on.sides, min: 1, max: MARKET_MAX_USD, amounts: [5, 25, 100, 500], confirm }} />,
    seedPad,
    targetPad,
    renderSeeded: (seeded, close) => <TradeDoneScreen done={{ side: "buy", usd: seeded.usd, id: "", sample: false, diamonds: null }} title={one.name} asset={null} imageUrl={null} marketMint={null} seededAs={seeded} onClose={close} />,
    // Its activity is in the drawer.
    bodies: (tools) => ({
      holders: <FloorHolders floor={floor} priceNow={priceNow} priceAtOpen={priceAtOpen} tools={tools} />,
      activity: null,
      about: <FloorAbout one={one} floor={floor} priceNow={priceNow} topUsd={topUsd} lastUsd={lastUsd} forSale={forSale.length} />,
    }),
  });
  const body =
    tab === "nfts" ? <ForSaleGrid one={one} own={own} forSale={forSale} asks={visit.asks} mintUsd={mints ? (price?.usd ?? one.mintUsd) : null} onOpen={setPiece} onMint={() => setBuying({ way: quick.on ? "quick" : "pad", of: "mint" })} /> : tokenTabs.body;

  const listed = piece === null ? undefined : forSale.find(({ n }) => n === piece);
  const ours = piece !== null && own.some(({ n }) => n === piece);
  const sheets = (
    <>
      {sheet === "displays" ? <DisplaysSheet show={prefs.show} onToggle={prefs.toggleShow} onClose={() => setSheet(null)} /> : null}
      {sheet === "indicators" ? <IndicatorsSheet picked={prefs.indicators} onToggle={prefs.pickIndicator} onClose={() => setSheet(null)} /> : null}
      {sheet === "candles" ? <CandleSheet size={chart.candle} can={(size) => windowOf(size, range, FLOOR_AGE_MS) !== null} seconds={false} onPick={pickCandle} onClose={() => setSheet(null)} /> : null}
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
      {orderSheet === "choose" ? <OrderMenu set={ordersSet} onPick={setOrderSheet} onClose={() => setOrderSheet(null)} /> : null}
      {orderSheet === "limit" ? (
        <LimitOrderDrawer
          priceNow={priceNow}
          capNow={null}
          unit="usd"
          onUnit={nothing}
          heldUsd={own.length * priceNow}
          entryUsd={entryUsd}
          drawn={orderLines.limit}
          onDrawn={(on) => setOrderLine("limit", on)}
          canSell={free.length > 0}
          orders={limitOrders}
          quickOn={quick.on}
          onQuick={(on) => writeQuickBuy({ ...quick, on })}
          onSet={setLimit}
          onCancel={(id) => {
            orders.cancel(id);
            setOrderSheet(null);
            toast("Limit order cancelled");
          }}
          onSell={async () => {}}
          say={limitWords}
          priceName="Floor"
          // The dollar screen is over it, and goes first.
          onClose={() => (sizing ? setSizing(null) : setOrderSheet(null))}
        />
      ) : null}
      {orderSheet === "tpsl" ? (
        <TakeProfitStopDrawer
          priceNow={priceNow}
          capNow={null}
          heldUsd={own.length * priceNow}
          entryUsd={entryUsd}
          priceName="Floor"
          drawn={orderLines.exit}
          onDrawn={(on) => setOrderLine("exit", on)}
          takeProfit={takeProfit?.priceUsd ?? null}
          stopLoss={stopLoss?.priceUsd ?? null}
          onSave={setPair}
          onCancel={() => {
            setPair({ takeProfit: null, stopLoss: null });
            setOrderSheet(null);
            toast("TP / SL cancelled");
          }}
          onClose={() => setOrderSheet(null)}
        />
      ) : null}
      {sizing ? (
        <Buying
          way="pad"
          what={{
            ...fromFloor,
            each: sizing.priceUsd,
            prices: undefined,
            beside: "each",
            most: SWEEP_MOST,
            start: sizing.was ? piecesIn(sizing.was) : undefined,
            ...(sizing.kind === "limit-sell"
              ? { side: "sell" as const, sub: `${free.length} of yours`, most: free.length, money: { ...money, cashUsd: free.length * sizing.priceUsd, deposit: null } }
              : {}),
            limit: `Limit ${sizing.kind === "limit-sell" ? "sell" : "buy"} at ${usdFull(sizing.priceUsd)}`,
            buy: async (many) => {
              placeLimit(sizing, many);
              return true;
            },
          }}
          onClose={() => setSizing(null)}
        />
      ) : null}
      {offering ? (
        <OfferDrawer
          name={one.name}
          n={null}
          baseUsd={priceNow}
          floorUsd={priceNow}
          topUsd={topUsd}
          money={money}
          standing={offerOn(null)}
          onSet={async (offer) => {
            await setOffer(null, offer);
            setOffering(false);
          }}
          onCancel={() => {
            void setOffer(null, null);
            setOffering(false);
          }}
          onClose={() => setOffering(false)}
        />
      ) : null}
      {traded ? <VolumeDrawer one={one} floor={floor} at={traded} opened={opened} now={now} onClose={() => setTraded(null)} /> : null}
      {buying ? <Buying way={buying.way} what={buying.of === "mint" ? fromMint : fromFloor} onClose={() => setBuying(null)} /> : null}
      {filled ? <OrderFilled key={filled.id} words={filled.words} onGone={() => setFilled(null)} /> : null}
      {piece !== null && (listed || ours) ? (
        <PiecePage
          key={piece}
          one={one}
          n={piece}
          by={listed?.handle ?? null}
          usd={listed?.usd ?? visit.asks[piece] ?? null}
          floorUsd={priceNow}
          lastUsd={lastUsd}
          topUsd={topUsd}
          money={money}
          more={forSale.filter(({ n }) => n !== piece).slice(0, 6)}
          offer={offerOn(piece)}
          onBuy={() => take(listed ? [listed] : [])}
          onAsk={async (usd) => {
            if (still("This is a demo NFT. Nothing was put up for sale.")) return;
            await wait(GOES_MS);
            change((was) => {
              const asks = { ...was.asks };
              if (usd === null) delete asks[piece];
              else asks[piece] = usd;
              return { asks };
            });
            toast(usd === null ? `${pieceNo(piece)} is not for sale any more` : `${pieceNo(piece)} is for sale at ${usdFull(usd)}`);
          }}
          onAccept={async () => {
            if (still("This is a demo NFT. Nothing was sold.")) return;
            await wait(GOES_MS);
            sold([piece], topUsd);
            toast(`Sold ${pieceNo(piece)} for ${usdFull(topUsd)}`);
            setPiece(null);
          }}
          onOffer={(offer) => setOffer(piece, offer)}
          onOpen={setPiece}
          onClose={() => setPiece(null)}
        />
      ) : null}
    </>
  );
  const bar = (
    <div className={s.buyRow}>
      <button type="button" className={m.offer} onClick={() => setOffering(true)}>
        {offerOn(null) ? "Your offer" : "Offer"}
      </button>
      <BuyRow onOpen={(way) => setBuying({ way, of: "floor" })} />
    </div>
  );

  if (expanded) {
    return (
      <div className={s.root} role="dialog" aria-modal="true" aria-label={`${one.name} chart`}>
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
            <OrderButtons set={ordersSet} onPick={setOrderSheet} />
            <button type="button" className={s.expTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setSheet("displays")}>
              <MarksIcon />
            </button>
            <button type="button" className={cn(s.expTool, tool && s.expToolOn)} aria-label="Drawings" aria-haspopup="dialog" onClick={() => setSheet("drawings")}>
              <Pencil size={20} strokeWidth={2.2} />
            </button>
            <button type="button" className={s.expTool} aria-label="Indicators" aria-haspopup="dialog" onClick={() => setSheet("indicators")}>
              <ChartLine size={21} strokeWidth={2.2} />
            </button>
          </div>
          <div className={s.expFoot}>{bar}</div>
        </div>
        {sheets}
      </div>
    );
  }

  return (
    <div className={s.root} role="dialog" aria-modal="true" aria-label={one.name}>
      <div className={s.scroll} ref={scroller}>
        <header className={s.top}>
          <div className={s.bar}>
            <div className={s.barLeft}>
              <button type="button" className={s.back} aria-label="Back" onClick={onClose}>
                <ChevronLeft size={22} strokeWidth={2.6} />
              </button>
              <OrderClock set={ordersSet} onOpen={() => setOrderSheet("choose")} />
            </div>
            <div className={s.barRight}>
              <div className={s.tools}>
                <button type="button" className={s.tool} aria-label="Activity" aria-haspopup="dialog" onClick={() => setTraded("activity")}>
                  <History size={20} strokeWidth={2.2} />
                </button>
                <button type="button" className={cn(s.tool, starred && s.toolOn)} aria-label={starred ? "Remove from watchlist" : "Add to watchlist"} aria-pressed={starred} onClick={() => toggle(star)}>
                  <Star size={20} strokeWidth={2.2} fill={starred ? "currentColor" : "none"} />
                </button>
                <button type="button" className={s.tool} aria-label="Share" onClick={() => void share()}>
                  <Share size={20} strokeWidth={2.2} />
                </button>
              </div>
              <TokenMaxOrb />
            </div>
          </div>
          <div className={s.identity}>
            {logo}
            {names}
            <div className={cn(s.pinned, pinned && s.pinnedOn)} aria-hidden={!pinned}>
              {priceAndMove}
            </div>
          </div>
        </header>

        <section className={s.hero} ref={hero} aria-label="Floor price">
          <div className={s.priceRow} ref={priceRow}>
            <div className={m.floorAt}>
              <button type="button" className={m.barsButton} aria-label="Volume" aria-haspopup="dialog" onClick={() => setTraded("volume")}>
                <BarsMark />
              </button>
              <div>
                <div className={s.price}>{usdFull(priceNow)}</div>
                <div className={cn(s.move, tone(move))}>
                  <Tri n={move} />
                  {pctAbs(move)}
                  <span className={s.moveWindow}>{chart.named}</span>
                </div>
              </div>
            </div>
            <button type="button" className={s.stat} aria-label={`Show ${stats[(stat + 1) % stats.length][0].toLowerCase()}`} onClick={() => setStat((was) => was + 1)}>
              <span className={s.statValue}>
                <ChevronsUpDown size={14} strokeWidth={2.4} />
                {statValue}
              </span>
              <span className={s.statLabel}>{statLabel}</span>
            </button>
          </div>
          <div className={s.chart}>
            <TokenChart {...chartProps} height={281} tool={null} editable={false} />
            {notesLine}
          </div>
          <div className={s.handle} aria-hidden="true" />
        </section>

        <div className={s.bar2}>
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
          <div className={s.tabs} role="tablist">
            {TABS.map(({ key, label }) => {
              // The open tab, where there is something to set: a tap opens it.
              const set = key === tab && key !== "nfts" ? tokenTabs.filterOn(key) : undefined;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={key === tab}
                  aria-haspopup={set !== undefined ? "dialog" : undefined}
                  className={cn(s.tab, key === tab && s.tabOn)}
                  onClick={() => (set !== undefined && key !== "nfts" ? tokenTabs.openFilter(key) : showTab(key, false))}
                >
                  {label}
                  {set !== undefined ? <FilterGlyph on={set} /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className={s.tabHeld}>{body}</div>
      </div>

      <div className={s.buyBar}>{bar}</div>
      {tab === "about" && pinned ? (
        <button type="button" className={x.toTop} aria-label="Back to the top" onClick={() => scroller.current?.scrollTo({ top: 0, behavior: "smooth" })}>
          <ArrowUp size={19} strokeWidth={2.4} />
        </button>
      ) : null}
      {sheets}
      {tokenTabs.sheets}
    </div>
  );
}
