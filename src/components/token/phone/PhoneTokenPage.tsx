"use client";

// PhoneTokenPage — the token page a phone opens when a token row or a
// trending banner is tapped. Phones only; from 1024px up the docking station
// is the token view, untouched.
//
// Founder 2026-12-22, with two reference screenshots of FOMO's token screen:
//   "what it should look like as we click on a token row or graphic/banner.
//    And then how the page should look on the token trade page as well as
//    what it should look like when you scroll downward and can see everyone's
//    thesis for that token. Follow these screenshots exactly and we will
//    refine after we establish a base line."
//   "Stick exactly [to] the reference pages."
//   "Only exception is our graphics are square rounded corner … Token profile
//    graphics I'm referring [to]."
//
// So this is a BASELINE drawn to those screenshots, element for element and
// size for size (phoneToken.module.css has the measurements). Top to bottom:
// back and three tools; the token; the price with its move, and market cap;
// the chart with its range row; the tabs; the holders, each with the thesis
// they posted; the Buy bar.
//
// ── WHERE EACH PART GETS ITS NUMBERS ──
// Nothing here is a new source. The token is the launch the opener already
// had (dock/useOpenTokenSemi). The rest are the trade view's own reads:
//   chart      GET /api/launchpad/[mint]/chart        (usePhoneTokenChart)
//              a token that did not launch on Sigma reads the board's
//              market feed instead, GET /api/market-tokens/chart ("Wire a
//              feed", 2026-12-23; lib/marketTokens/priceHistory.ts)
//   holders    GET /api/launchpad/[mint]/holders      (useTv2Holders)
//   thesis     GET /api/callouts/by-mint              (useTv2Callouts)
//   activity   GET /api/launchpad/[mint]/trades       (useTv2Trades)
//   a holder's trades, in the drawer their row opens
//              GET /api/launchpad/[mint]/holders/[owner] (useHolderFills)
//   Buy, Sell  the desktop ticket's own engines (usePhoneTrade), behind the
//              phone's own buy screen (BuyKeypad) and Quick trades drawer
// A holder's dollars are their tokens at today's price. A holder's thesis is
// joined to them by handle, as the trade view's Holders panel does.
//
// ── ⚠️ DRAWN, WITH NOTHING BEHIND IT YET ──
// "Stick exactly" means every element of the reference is on the page. Sigma
// records no source for some of them. Those are drawn in their place and say
// so the only honest way a number can: an em dash. He has the list:
//   • a holder's average entry and their move, for a wallet with no recorded
//     buy on Sigma (tokens sent in or granted, the creator's own allocation),
//     and on a token that did not launch here: "Avg. entry: —", "—". Every
//     other holder's is read from the trade ledger (see below);
//   • a thesis's repost, reply and view counts: only hearts are counted;
//   • the Following switch and the Closed half of Open / Closed: the holders
//     read knows neither who the viewer follows nor who has sold out. They
//     are drawn and are not controls (plain marks, not buttons).
//   • on the chart: Buys / Sells mark a Sigma launch's own trades only (an
//     outside token has no trades here).
// (The chart's "Avg. entry" switch was on this list. It now draws the
// account's own average entry wherever its trades are on record, a Sigma
// launch or a registry stock: lib/portfolio/positionEntry.ts. A HOLDER's
// average entry was on it too: the holders route now replays each listed
// wallet's fills (readHolderEntryRatios) and the rows show the market cap
// they came in at and their move since.)
// The reference's "Long press to see who liked this" bubble is NOT drawn: it
// is a one-time tip for a gesture this page does not have.
// When a source arrives, this is the file to feed. Do not fill any of these
// with invented figures.
//
// ── WHAT THE REFERENCE'S CONTROLS DO HERE ──
//   back            closes the page
//   clock           jumps to the Activity tab (the token's trades)
//   star            the watchlist (lib/launchpad/useLocalFavorites)
//   share           the phone's share sheet, or copies the link
//   copy (by name)  copies the contract address
//   ⌃⌄ market cap   switches that figure between market cap and 24h volume
//   LIVE 1H 4H ALL  the chart's window; the move beside the price is the
//                   chart's own first-to-last move for that window
//   candles         line or candles (the glyph shows the one it switches TO)
//   dots            the "Toggle displays" sheet
//   arrows          the expanded chart: the chart alone, as tall as the
//                   screen allows, with three round buttons under it for
//                   Toggle displays, Drawings and Indicators (ChartSheets,
//                   TokenChart). His second set of reference screenshots,
//                   2026-12-23, drawn the same way: exactly.
//   Buy             the buy screen (BuyKeypad: his reference of 2026-12-23,
//                   the keypad and the slide), or, while Quick Buy is on, the
//                   Quick trades drawer. "the screen that should proceed the
//                   buy button if they do not have quick buy enabled."
//   Sell            beside Buy once something of the token is held: the same
//                   screen, sliding to sell.
//   the bolt        Quick Buy (the app's own switch, lib/quickbuy.ts). "The
//                   lightning bolt next to the buy button lights up green
//                   glowing outline if the user has the quick buy toggled
//                   on." A tap turns it on and opens the Quick trades drawer
//                   (QuickTrades); its gear holds the switch that turns it
//                   off.
//   a holder's row  the drawer about that holder (HolderDrawer: who they are,
//                   their buys and sells on the chart, their average entry,
//                   their position, their trades), and from it the Position
//                   card to share. His third set of reference screenshots,
//                   2026-12-23: "we want to mimic these exactly".
//   the clock       (on sample tokens only, see ORDERS_PREVIEW) beside the
//                   back arrow, drawn as the top bar's own icons are: the
//                   Limit order drawer, one order per chart, a buy under
//                   today's price or a sell over it, read as a price or a
//                   market cap and set by a bar, a buy with its own take
//                   profit and stop. Its bolt is the page's: on, "Set limit
//                   order" takes the preset amount at once; off, it opens
//                   the buy screen for the amount, and the slide sets it.
//                   A fill slides a bubble across the top (OrderFilled).
//   TP/SL           (the same) the words, at the head of the range row, left
//                   of LIVE: the TP / SL drawer, a take profit and a stop
//                   loss, each set by the gain wanted on the position, with
//                   the price and market cap it comes to in small print.
//                   Both are OrderDrawers; orderMath.ts has his words for
//                   them, where he placed them, and what is behind an order
//                   today.
//   after a trade   TradeDone: the confetti screen with the diamonds earned,
//                   and the desktop's Create Thesis in a sheet under it (the
//                   text, the bubble, Long / Short, Target, Post Thesis, the
//                   market square, Skip).
//
// "Unverified token" stands on every token except a registry stock, which is
// the one kind of asset Sigma lists itself. Its (i) opens the About tab.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlarmClock,
  ChartLine,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  Eye,
  Heart,
  History,
  Info,
  Maximize2,
  Minimize2,
  Pencil,
  Repeat2,
  Reply,
  Share,
  Star,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from "lucide-react";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { DEX_CHAIN_META, type DexChain } from "@/components/launchpad/dexScreenerData";
import {
  Tv2TokenProvider,
  useTv2Display,
  useTv2Launch,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import {
  useTv2Callouts,
  useTv2Holders,
  useTv2Trades,
  type Tv2CalloutRow,
} from "@/components/launchpad/tradeViewV2/useTv2Tables";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { ArtImg } from "@/components/ui/ArtImg";
import { calloutHeartVerdict, postCalloutHeart } from "@/lib/hearts/postCalloutHeart";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { launchBuyTrade, stockBuyTrade } from "@/lib/thesis/postTradeAssets";
import { holdPostTradePrompt, type PromptAsset } from "@/lib/thesis/postTradePrompt";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { BuyKeypad } from "./BuyKeypad";
import { toolOf, type Drawing, type DrawingKind } from "./chartDrawings";
import { copyText } from "./copyText";
import { DisplaysSheet, DrawingsSheet, IndicatorsSheet } from "./ChartSheets";
import { HolderDrawer, type HolderSubject } from "./HolderDrawer";
import hd from "./holderDrawer.module.css";
import { holderPosition, sampleFills, windowFor } from "./holderPosition";
import { LimitOrderDrawer, TakeProfitStopDrawer, type LimitPlan } from "./OrderDrawers";
import { OrderFilled } from "./OrderFilled";
import { OrderNotes } from "./OrderNotes";
import {
  ORDER_NAME,
  drawnOrders,
  fillWords,
  isLimit,
  levelText,
  limitSize,
  orderLevels,
  orderNotes,
  orderWords,
  ordersOnChart,
  type TokenOrder,
} from "./orderMath";
import s from "./phoneToken.module.css";
import { PositionShare } from "./PositionShare";
import {
  RANGES,
  SAMPLE_HANDLES,
  countCompact,
  movePct,
  pctAbs,
  holderEntry,
  ratioNow,
  sampleHolding,
  sampleThesis,
  usdCompact,
  usdCompact3,
  usdFull,
  usdPrice,
  type RangeKey,
} from "./phoneTokenMath";
import t from "./phoneTrade.module.css";
import {
  SEED_AMOUNTS,
  SEED_MAX_USD,
  SEED_MIN_USD,
  entryAfterTrade,
  recordedEntryPrice,
  tradeDiamonds,
  type TradeSide,
} from "./phoneTradeMath";
import { QuickTrades } from "./QuickTrades";
import { TokenChart, type ChartShow, type TradeMark } from "./TokenChart";
import { TokenMaxOrb } from "./TokenMaxOrb";
import type { PerpTrade, TradeDoneProps } from "./TradeDone";
import { practiceTrade, tradeKindOf, usePhoneTrade, type TradeDone } from "./usePhoneTrade";
import { usePositionEntry } from "./usePositionEntry";
import { TargetChart } from "./TargetChart";
import { chartLevelName, targetUsdText } from "./targetPick";
import { useStockMark } from "./useStockMark";
import { useLineUnit, useOrderLines, useOrderUnit, useTokenOrders } from "./useTokenOrders";
import { useTokenTargets } from "./useTokenTarget";
import { useChartPrefs, useTradeMarks } from "./useChartPrefs";
import { useHolderFills } from "./useHolderFills";
import { usePhoneTokenChart } from "./usePhoneTokenChart";
import { usePracticePosition } from "./usePracticePosition";

// The after-trade screen is needed only once a trade lands: fetched when the
// page opens, so the trade finds it ready.
const tradeDone = warmableLazy<typeof import("./TradeDone"), TradeDoneProps>(
  () => import("./TradeDone"),
  (m) => m.TradeDone
);
const TradeDoneScreen = tradeDone.Component;

/** `?tradeDone=seeded`: the seeded screen as a real-money seed shows it. */
const SEEDED_PREVIEW = { usd: SEED_MIN_USD, side: "YES", paper: false } as const;

/** Development only: `?buyPad=buy|sell`, `?quick=1` and `?tradeDone=sell|
 *  sample|perp|seeded` open that part of the buy flow as the page mounts, so
 *  each can be looked at without placing an order. With `?tradeDone`, a token
 *  that has no thesis asset (a demo token) borrows a stand-in, so both of the
 *  after-trade actions can be looked at too. Nothing in a production build
 *  reads them. (`?tradeDone=buy` no longer opens anything: see practiceOn.) */
function devPreview(name: string): string | null {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

const PRACTICE_KEY = "sigma:practice";
/** Development only: the `?tradeDone=sell` preview opens the after-sale
 *  screen with no trade behind it, so it has no position to take a profit
 *  from: it stands in one entered at this share of today's price. (A practice
 *  sale needs none: it sells what the practice run bought.) A production
 *  build never reads it. */
const PRACTICE_SALE_ENTRY = 0.8;

/** DEVELOPMENT ONLY: is this a practice run? On one, the whole buy flow is
 *  walked as it is built and nothing is sent at the end of it
 *  (usePhoneTrade.practiceTrade has the founder's words). It is asked for
 *  with `?practice=1` (the old `?tradeDone=buy` link asks too), kept for the
 *  browser so a walk survives moving between pages, and ended with
 *  `?practice=0`. The phone's door (public/phone.html, a local tool) asks for
 *  it. A production build never reads any of it. */
function practiceOn(): boolean {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search);
  const asked = q.get("practice") ?? (q.get("tradeDone") === "buy" ? "1" : null);
  try {
    if (asked === "1") window.localStorage.setItem(PRACTICE_KEY, "1");
    else if (asked === "0") window.localStorage.removeItem(PRACTICE_KEY);
    return window.localStorage.getItem(PRACTICE_KEY) === "1";
  } catch {
    return asked === "1";
  }
}

type TabKey = "holders" | "thesis" | "activity" | "about";

/** THE PAGE'S TWO ORDER BUTTONS ARE NOT ON REAL TOKENS YET. The clock beside
 *  the back arrow (Limit order) and the range row's "TP/SL" keep what is set
 *  in the browser and draw it on the chart, and NOTHING FILLS IT: the app has
 *  no order to place for a spot asset yet (orderMath.ts has the whole of it).
 *  A control that cannot act is hidden until it can, by the founder's own rule
 *  (2026-10-19, verify-honest-actions), and a stop loss that only looks armed
 *  is the worst case of that. So a production build shows them on SAMPLE
 *  tokens alone (the Demo switch's), where every trade is already a sample
 *  that sends nothing and says so (usePhoneTrade): the founder signed the
 *  screens off on 2026-12-24 and asked to see them on beta. A development
 *  build shows them everywhere. When the order system is real, this is the
 *  one switch. */
const ORDERS_PREVIEW = process.env.NODE_ENV === "development";

/** On a practice run (development only) and on a sample token, a limit order
 *  fills by itself this long after it is set, at its own price, so that what
 *  follows a fill can be seen (the bubble across the top, the trade it
 *  becomes). Nothing is sent, and the price does not have to come to it: a
 *  real order waits for that. Long enough to look at it, tap through the line
 *  over the chart, edit it or cancel it first. */
const PRACTICE_FILL_MS = 30_000;

/** A holder's chart carries none of the reader's own levels. */
const NO_LEVELS: readonly { value: number; label: string; text?: string }[] = [];

/** `value` as it stood when `read` last changed: the market cap that a read
 *  of the ledger's ratios was made at (phoneTokenMath.ratioNow). */
function useAtRead(read: unknown, value: number | null): number | null {
  const [kept, setKept] = useState({ read, value });
  if (kept.read !== read || (kept.value === null && value !== null)) {
    setKept({ read, value });
    return value;
  }
  return kept.value;
}

/** "@max". A holder with no Sigma handle is their wallet, shortened. */
const atHandle = (handle: string) => `@${handle.replace(/^@/, "")}`;

/** ▲ or ▼, the reference's sign. Nothing when the move is not known. */
function Tri({ n }: { n: number | null }) {
  if (n == null || !Number.isFinite(n)) return null;
  return <span aria-hidden="true">{n >= 0 ? "▲" : "▼"} </span>;
}

const tone = (n: number | null) => (n == null || !Number.isFinite(n) ? s.flat : n >= 0 ? s.up : s.down);

/** The reference's candle glyph: four bars, two rising and two falling. */
function CandlesIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="1" y="5" width="2.6" height="10" rx="1.3" fill="#4ade80" />
      <rect x="5.6" y="9" width="2.6" height="8" rx="1.3" fill="#fb7185" />
      <rect x="10.2" y="1" width="2.6" height="12" rx="1.3" fill="#4ade80" />
      <rect x="14.8" y="7" width="2.6" height="8" rx="1.3" fill="#fb7185" />
    </svg>
  );
}

/** The reference's marks glyph: two dots, each with a dash. */
function MarksIcon() {
  return (
    <svg width="17" height="14" viewBox="0 0 17 14" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="3" r="2.6" />
      <rect x="9" y="2" width="6" height="2" rx="1" />
      <rect x="1" y="10" width="6" height="2" rx="1" />
      <circle cx="13" cy="11" r="2.6" />
    </svg>
  );
}

export interface PhoneTokenPageProps {
  /** The token, as the opener built it for the ticket. */
  token: Tv2TokenData;
  /** The watchlist's key for it, when that is not the mint (an outside pair
   *  and a stock are kept as `chain:address`). */
  favoriteKey?: string;
  onClose: () => void;
}

export function PhoneTokenPage({ token, favoriteKey, onClose }: PhoneTokenPageProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  if (!host) return null;
  return createPortal(
    <Tv2TokenProvider value={token}>
      <Page favoriteKey={favoriteKey} onClose={onClose} />
    </Tv2TokenProvider>,
    host
  );
}

function Page({ favoriteKey, onClose }: { favoriteKey?: string; onClose: () => void }) {
  const boardLaunch = useTv2Launch();
  const boardMint = boardLaunch.mint.includes(":") ? boardLaunch.mint.slice(boardLaunch.mint.indexOf(":") + 1) : boardLaunch.mint;
  const stock = useMemo(() => stockTokenFor(boardLaunch.chain, boardMint), [boardLaunch.chain, boardMint]);
  // A registry stock comes off the board with no price and no market cap of
  // its own (the Stocks list is a fixture's). The venue it trades on has
  // both, and the app already reads that venue for the portfolio: its mark
  // fills them in here (founder, 2026-12-23: "Every token has a known market
  // cap ... We have access to all the needed info"). Everything below reads
  // `launch`, so the header, the buy screen and the thesis drawer all get it.
  const stockMark = useStockMark(stock);
  const launch = useMemo(
    () =>
      stockMark
        ? {
            ...boardLaunch,
            priceUsd: stockMark.priceUsd,
            marketCapUsd: stockMark.marketCapUsd ?? boardLaunch.marketCapUsd,
            change24h: stockMark.change24hPct ?? boardLaunch.change24h,
          }
        : boardLaunch,
    [boardLaunch, stockMark]
  );
  const d = useTv2Display();
  // The address the token's own routes know it by. A boosted pair off the
  // DEX rail arrives as `chain:address`; the routes take the bare address.
  const mint = launch.mint.includes(":") ? launch.mint.slice(launch.mint.indexOf(":") + 1) : launch.mint;
  const favKey = favoriteKey ?? launch.mint;
  const favorites = useLocalFavorites();
  const starred = favorites.has(favKey);
  const chain = launch.chain in DEX_CHAIN_META ? (launch.chain as DexChain) : null;

  const [range, setRange] = useState<RangeKey>("1h");
  const rangeBefore = useRef<RangeKey | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sheet, setSheet] = useState<"displays" | "indicators" | "drawings" | null>(null);
  const [tool, setTool] = useState<DrawingKind | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("holders");
  const [stat, setStat] = useState<"cap" | "volume">("cap");
  const [pinned, setPinned] = useState(false);
  const [copied, setCopied] = useState(false);
  // The holder whose drawer is open (HolderDrawer), and when it was opened:
  // a sample holder's trades are placed against that moment. `holderShow` is
  // what that drawer's own chart draws, once the reader has changed it.
  // `cap` is the market cap as they were tapped, which their entry's ratio is
  // to (phoneTokenMath.ratioNow).
  const [holder, setHolder] = useState<{ who: HolderSubject; at: number; cap: number | null } | null>(null);
  const [holderShow, setHolderShow] = useState<ChartShow | null>(null);
  // The Position card of the holder whose drawer is open (PositionShare).
  const [sharing, setSharing] = useState(false);
  // The chart's order drawer that is open: Limit order, or TP / SL.
  const [orderSheet, setOrderSheet] = useState<"limit" | "tpsl" | null>(null);
  // The limit order whose amount is being chosen on the buy screen, over the
  // drawer it was drawn up in; and the one that has just filled.
  const [sizing, setSizing] = useState<LimitPlan | null>(null);
  const [filled, setFilled] = useState<TokenOrder | null>(null);
  const filledGone = useCallback(() => setFilled(null), []);
  const rangeBeforeHolder = useRef<RangeKey | null>(null);
  const backFromChart = useRef(false);
  // The buy flow: the keypad screen (and which way it trades), the Quick
  // trades drawer, and the trade that just landed.
  const [pad, setPad] = useState<TradeSide | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [done, setDone] = useState<TradeDone | null>(null);
  // WHAT THE PAGE WAS OPENED WITH: the board row's price and market cap (a
  // marked stock's are its venue's), as they stood when it opened.
  const capAtOpen = launch.marketCapUsd > 0 ? launch.marketCapUsd : null;
  const priceAtOpen = launch.priceUsd > 0 ? launch.priceUsd : null;
  // A token that did not launch on Sigma reads its candles from the board's
  // market feed, under the board's own name for its chain.
  const marketChain = d.isSigma ? null : launch.chain === "bnb" ? "bsc" : (launch.chain ?? null);
  const chart = usePhoneTokenChart(mint, range, capAtOpen, marketChain, priceAtOpen);
  // TODAY'S VALUE IS THE LINE'S END. The chart's series is hung from the
  // figures above once, and every later read moves its end as the source's
  // own latest close moves (usePhoneTokenChart, LIVE): the price and the
  // market cap on this page follow it, so on LIVE they move with the line
  // (founder, 2026-12-23: "It should be moving up and down in real time").
  // A SAMPLE series (the demo switch's stand-in) moves a demo token's
  // figures only. It never moves a real token's or a stock's: a made-up
  // line does not get to set a real price.
  // ⚠️ `cap` AND `priceNow` ARE A PAIR, and every screen this page opens is
  // handed these two and never the row's own: a live market cap beside the
  // price the page opened with turns every figure worked out from both (a
  // target's price as a market cap, what a holding comes to) quietly wrong.
  const demoToken = useMemo(
    () => tradeKindOf(stock, { mint: launch.mint, chain: launch.chain }) === "demo",
    [stock, launch.mint, launch.chain]
  );
  const lineEnd = chart.today && (!chart.today.sample || demoToken) ? chart.today.value : null;
  const cap = lineEnd != null && capAtOpen != null ? lineEnd : capAtOpen;
  const priceNow = priceAtOpen != null && capAtOpen != null && cap != null ? priceAtOpen * (cap / capAtOpen) : priceAtOpen;
  const liveTrade = usePhoneTrade(stock, priceNow);
  // Development only: a practice run walks every step and sends nothing.
  const [practice] = useState(practiceOn);
  // What the practice run itself holds in this token: what it has bought on
  // this run and not sold. Sell shows only with something held, as on a real
  // run (usePhoneTrade.practiceTrade has the founder's words).
  const pretend = usePracticePosition(mint, priceNow, practice);
  const trade = practice ? practiceTrade(liveTrade, pretend.heldUsd) : liveTrade;
  const quick = useQuickBuy();
  // The account's recorded position in this asset, for its average entry: a
  // Sigma launch's trades and a registry stock's filled buys are on record;
  // a demo token and a token that did not launch here have none to read.
  // After a real trade the page names it, so the records' answer and the
  // trade are counted once between them (phoneTradeMath.entryAfterTrade).
  const recorded = usePositionEntry({
    chain: stock ? stock.chain : boardLaunch.chain === "robinhood" ? "robinhood" : "solana",
    address: boardMint,
    enabled: (d.isSigma || stock !== null) && liveTrade.kind !== "demo",
    sig: done && !done.sample && done.id && done.id !== "practice" ? done.id : null,
  });

  const scroller = useRef<HTMLDivElement | null>(null);
  const hero = useRef<HTMLElement | null>(null);
  const priceRow = useRef<HTMLDivElement | null>(null);

  // Where the account's own position was entered, as the chart counts (market
  // cap): the "Avg. entry" line of Toggle displays.
  // A launch's comes as a ratio to its latest trade as it was read: brought
  // to today's price (ratioNow), so the entry stays put while the price moves.
  const recordedCap = useAtRead(recorded, cap);
  const recordedNow = useMemo(
    () => (recorded ? { ...recorded, avgRatio: ratioNow(recorded.avgRatio, recordedCap, cap) } : null),
    [recorded, recordedCap, cap]
  );
  const heldEntry = recordedEntryPrice(recordedNow, priceNow);
  const avgEntryCap = heldEntry != null && priceNow != null && cap != null ? cap * (heldEntry / priceNow) : null;
  // A SELL'S ENTRY IS KEPT AS THE SELL LANDS. Once the records show a position
  // sold out they hold no entry for it any more, and the after-trade screen
  // still needs it: a sale's profit is counted from it.
  const [soldEntry, setSoldEntry] = useState<number | null>(null);
  const land = useCallback(
    (landed: TradeDone) => {
      // On a practice run the position sold from is the run's own, where it
      // has one; its entry is read before the sale is counted.
      const entry = practice ? (pretend.entryUsd ?? heldEntry) : heldEntry;
      setSoldEntry(landed.side === "sell" && !landed.sample ? entry : null);
      if (practice && !landed.sample) pretend.fill(landed.side, landed.usd);
      setDone(landed);
    },
    [heldEntry, practice, pretend]
  );
  const sellEntry = soldEntry ?? (devPreview("tradeDone") === "sell" && priceNow != null ? priceNow * PRACTICE_SALE_ENTRY : null);
  const callouts = useTv2Callouts(mint);
  const spec = RANGES.find((r) => r.key === range) ?? RANGES[1];

  // The move beside the price is the chart's own, for the window picked.
  // With no chart to read it from, it is the launch row's 24h move, and says
  // "24h".
  // A marked stock's move is its venue's own 24h one: with Demo content on,
  // the chart under it is the dock's sample series, and a sample's move does
  // not belong beside a real price.
  const chartMove = chart.points && !(chart.sample && stockMark) ? movePct(chart.points) : null;
  const move = chartMove ?? (cap != null ? launch.change24h : null);
  // Named for the window the candles ON SCREEN were read for: while another
  // range is being read, the move and its name are still the last one's, and
  // they change together when the new candles arrive.
  const shownSpec = RANGES.find((r) => r.key === chart.range) ?? spec;
  const moveWindow = chartMove != null ? shownSpec.label.toLowerCase() : "24h";
  const prefs = useChartPrefs(mint);
  // The levels the reader has set for this token on the target chart (with a
  // thesis or without one): where they would sell and where they would buy
  // back. Drawn on the chart in its own unit, market cap, in grey, under the
  // names the founder gave them there ("Target sell", "Target buy").
  const kept = useTokenTargets(mint);
  // The orders set from the chart's own buttons (the clock and the target):
  // limit orders, and a take profit and a stop loss. Kept in the browser and
  // drawn as levels beside the targets (orderMath.ts says what is behind them).
  // On a sample token they are samples, as its Buy is: kept for the visit, and
  // filled by nobody (PRACTICE_FILL_MS).
  const pretends = practice || demoToken;
  const ordersOn = ORDERS_PREVIEW || demoToken;
  const orders = useTokenOrders(mint, pretends);
  // The unit the Limit order drawer reads a level in, which its small arrows
  // set, and the unit of the line along the top of the chart, which a tap on
  // that line sets. Two choices: neither changes the other.
  const [orderUnit, setOrderUnit] = useOrderUnit();
  const [lineUnit, setLineUnit] = useLineUnit();
  // How many times the count at that line's end has been tapped: each brings
  // the next order's figures.
  const [lineTurn, setLineTurn] = useState(0);
  // Whether each drawer's orders are drawn on the chart: on until its own
  // small switch turns them off. A hidden order is still kept and listed,
  // and its button is still lit.
  const [orderLines, setOrderLine] = useOrderLines();
  // The reader's own average entry (a practice run's is its own, where it
  // has one): the drawers show it, and a take profit's and a stop's gains
  // are counted from it.
  const ownEntry = practice ? (pretend.entryUsd ?? heldEntry) : heldEntry;
  const limitOrders = orders.orders.filter(isLimit);
  const takeProfit = orders.orders.find((o) => o.kind === "take-profit") ?? null;
  const stopLoss = orders.orders.find((o) => o.kind === "stop-loss") ?? null;
  // What the chart draws of them, by each drawer's own switch.
  const drawnNow = drawnOrders(ordersOnChart(orders.orders, orderLines));
  const keptLevels =
    priceNow != null && cap != null
      ? [
          ...kept.targets.map((level) => ({
            value: cap * (level.priceUsd / priceNow),
            label: chartLevelName(level.kind),
            // Written at the plot's edge when the level is out of the chart's view.
            text: targetUsdText(level.priceUsd),
          })),
          // An order's level is drawn as a line while it is in the chart's
          // view. Its words are written along the top of it (OrderNotes).
          ...orderLevels(drawnNow, priceNow, cap).map((level) => ({ ...level, quiet: true })),
        ]
      : [];
  const notesLine = (
    <OrderNotes
      {...orderNotes(drawnNow, priceNow, cap, lineUnit, lineTurn)}
      onNext={() => setLineTurn((n) => n + 1)}
      unit={lineUnit}
      onUnit={setLineUnit}
      canCap={cap != null}
    />
  );
  // A limit order's level, in the unit its drawer reads: "$0.666", "$666M MC".
  const limitLevel = (priceUsd: number) =>
    orderUnit === "mc" && cap != null ? `${levelText(priceUsd, "mc", priceNow, cap)} MC` : levelText(priceUsd, "usd", priceNow, cap);
  // A limit order, at its size. It takes the place of the one before it, so an
  // edit is the same act.
  const placeLimit = ({ kind, priceUsd, tpPct, slPct }: LimitPlan, size: Pick<TokenOrder, "usd" | "pct">) => {
    const order = { kind, priceUsd, tpPct, slPct, usd: size.usd, pct: size.pct };
    orders.place(order);
    setSizing(null);
    setOrderSheet(null);
    return order;
  };
  // "Set limit order". The bolt on: it is set at once, for the preset amount,
  // and the page says what was set, since no amount was on screen. The bolt
  // off: the buy screen asks for the amount. "Update limit order" is the same,
  // with the size the order already has in place of the preset and of an empty
  // screen: an edit never changes a size the reader did not.
  const setLimit = (plan: LimitPlan) => {
    if (!quick.on) {
      setSizing(plan);
      return;
    }
    const order = placeLimit(plan, plan.was ?? limitSize(plan.kind, quick.amountUsd, trade.heldUsd));
    const words = orderWords(order, limitLevel(order.priceUsd));
    toast(`Limit order ${plan.was ? "updated" : "set"}: ${words.charAt(0).toLowerCase()}${words.slice(1)}`);
  };
  // A practice run fills its limit order, and so does a sample token
  // (PRACTICE_FILL_MS); a practice run also forgets a filled one once it holds
  // nothing.
  const practiceWaits = pretends ? limitOrders.find((o) => o.filledAt == null) : undefined;
  const practiceHeld = pretends ? limitOrders.find((o) => o.filledAt != null) : undefined;
  // A sample token has no position of its own: what its filled order bought is
  // the one the drawers show.
  const sampleHeld =
    !practice && practiceHeld?.usd != null && priceNow != null
      ? { usd: practiceHeld.usd * (priceNow / practiceHeld.priceUsd), entryUsd: practiceHeld.priceUsd }
      : null;
  const fillPractice = useRef<() => void>(() => {});
  useEffect(() => {
    fillPractice.current = () => {
      if (!practiceWaits || priceNow == null) return;
      const buys = practiceWaits.kind === "limit-buy";
      const share = ((pretend.heldUsd * (practiceWaits.pct ?? 0)) / 100) * (practiceWaits.priceUsd / priceNow);
      pretend.fill(buys ? "buy" : "sell", practiceWaits.usd ?? share, practiceWaits.priceUsd);
      orders.practiceFill(practiceWaits.id);
      setFilled(practiceWaits);
    };
  });
  // While its drawer is open it waits: there it can be edited, or cancelled.
  const waitsId = orderSheet === "limit" ? null : (practiceWaits?.id ?? null);
  const waitsSince = practiceWaits?.at ?? 0;
  useEffect(() => {
    if (waitsId === null) return;
    const timer = window.setTimeout(() => fillPractice.current(), Math.max(1_200, waitsSince + PRACTICE_FILL_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [waitsId, waitsSince]);
  const forget = orders.cancel;
  const soldOutId = practice && practiceHeld && pretend.heldUsd <= 0 ? practiceHeld.id : null;
  useEffect(() => {
    if (soldOutId !== null) forget(soldOutId);
  }, [soldOutId, forget]);
  // Buy and sell marks are a Sigma launch's own tape. An outside token has
  // no trades here to mark.
  const tradeMarks = useTradeMarks(mint, marketChain == null && (prefs.show.buys || prefs.show.sells));

  // ── The holder whose drawer is open ──
  // A real holder's trades are read from the ledger by wallet. A sample
  // holder's (the Demo switch) are made to agree with their row
  // (holderPosition.sampleFills): the demo library has no trades for a person.
  const holderRead = useHolderFills(mint, holder && holder.who.sample === null ? holder.who.owner : null);
  const fillsRead = useMemo(() => {
    if (!holder) return null;
    const who = holder.who;
    if (who.sample === null) return holderRead.fills;
    return who.tokens != null && who.entryRatio != null ? sampleFills(mint, who.sample, who.tokens, who.entryRatio, holder.at) : [];
  }, [holder, holderRead.fills, mint]);
  const holderMarks = useMemo<TradeMark[]>(() => (fillsRead ?? []).map((f) => ({ t: f.at, side: f.side })), [fillsRead]);
  // What each fill came to and where they came in stay as they were read;
  // what they hold, and their gain on it, follow today's price (ratioNow).
  const fillsCap = useAtRead(fillsRead, cap);
  const holderFills = useMemo(
    () => fillsRead?.map((f) => ({ ...f, ratio: ratioNow(f.ratio, fillsCap, cap) })) ?? null,
    [fillsRead, fillsCap, cap]
  );
  const holderPos = useMemo(
    () =>
      holder
        ? holderPosition(
            holder.who.tokens != null && priceNow != null ? holder.who.tokens * priceNow : holder.who.valueUsd,
            ratioNow(holder.who.entryRatio, holder.cap, cap),
            cap
          )
        : null,
    [holder, priceNow, cap]
  );
  // The drawer's chart always starts with their buys, their sells and their
  // entry drawn; its "Toggle displays" changes this chart alone.
  const drawerShow: ChartShow = holderShow ?? { ...prefs.show, buys: true, sells: true, avgEntry: true };
  // The drawer opens on the shortest window that holds their first trade (the
  // reference stood on 4H over a page on 1H). The page's own window is put
  // back as the drawer goes.
  const holderKey = holder?.who.key ?? null;
  const firstFillAt = fillsRead && fillsRead.length > 0 ? fillsRead[0].at : null;
  useEffect(() => {
    if (!holderKey) return;
    const want = windowFor(firstFillAt, Date.now());
    if (!want) return;
    setRange((now) => {
      if (rangeBeforeHolder.current === null) rangeBeforeHolder.current = now;
      return want;
    });
  }, [holderKey, firstFillAt]);
  const closeHolder = useCallback(() => {
    setHolder(null);
    setHolderShow(null);
    setSharing(false);
    const was = rangeBeforeHolder.current;
    rangeBeforeHolder.current = null;
    if (was !== null) setRange(was);
  }, []);
  useEffect(() => {
    if (!expanded) backFromChart.current = false;
  }, [expanded]);

  // The page behind must not scroll with this one.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    void tradeDone.warm();
    // This page shows a trade's "Add thesis" and "Add market" itself.
    const release = holdPostTradePrompt();
    const side = devPreview("buyPad");
    if (side === "buy" || side === "sell") setPad(side);
    if (devPreview("quick")) setQuickOpen(true);
    const shown = devPreview("tradeDone");
    if (shown === "sell" || shown === "sample" || shown === "perp" || shown === "seeded") {
      const usd = shown === "perp" ? 500 : 100;
      setDone({
        side: shown === "sell" ? "sell" : "buy",
        usd,
        id: "",
        sample: shown === "sample",
        diamonds: shown === "sample" ? null : tradeDiamonds(shown === "sell" ? "sell" : "buy", usd),
      });
    }
    return () => {
      document.body.style.overflow = before;
      release();
    };
  }, []);
  // Escape steps back one thing at a time: the tool in hand, the expanded
  // chart, then the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (done) setDone(null);
      else if (pad) setPad(null);
      else if (quickOpen) setQuickOpen(false);
      else if (tool) setTool(null);
      else if (expanded) setExpanded(false);
      else if (sharing) setSharing(false);
      else if (holder) closeHolder();
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, tool, expanded, done, pad, quickOpen, holder, closeHolder, sharing]);

  // Once the big price has scrolled under the token row, that row carries
  // the market cap and the move (the reference's scrolled state).
  useEffect(() => {
    const root = scroller.current;
    const target = priceRow.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(([entry]) => setPinned(!entry.isIntersecting), {
      root,
      rootMargin: "-111px 0px 0px 0px",
    });
    io.observe(target);
    return () => io.disconnect();
  }, []);

  const showTab = useCallback((next: TabKey, jump: boolean) => {
    setTab(next);
    const root = scroller.current;
    const top = hero.current?.offsetHeight ?? 0;
    if (!root) return;
    // A tab's list starts at the top of the list, not wherever the last
    // one was left; a jump from the tools also pins the tabs.
    if (jump || root.scrollTop > top) root.scrollTo({ top });
  }, []);

  const share = useCallback(async () => {
    const url = `${window.location.origin}${tokenHref(launch.mint)}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: `${d.ticker} on Sigma`, url });
        return;
      } catch {
        // Dismissed, or refused: fall back to the link.
      }
    }
    toast((await copyText(url)) ? "Link copied" : "Couldn't copy the link");
  }, [d.ticker, launch.mint]);

  const copyAddress = useCallback(async () => {
    if (!(await copyText(mint))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }, [mint]);

  const title = launch.ticker.replace(/^\$/, "");
  // What Create Thesis can open about this token: a registry stock, or a
  // Sigma launch (its own rule: a token that did not launch here has no
  // thesis asset, and a demo token has nothing real to post about).
  const thesisAsset = useMemo<PromptAsset | null>(() => {
    if (stock) return stockBuyTrade(stock, "phone").asset;
    if (!d.isSigma || trade.kind === "demo") return null;
    const asset = launchBuyTrade({
      mint,
      ticker: launch.ticker,
      chain: launch.chain === "robinhood" ? "robinhood" : "solana",
      id: "phone",
    }).asset;
    return { ...asset, imageUrl: launch.imageUrl ?? null };
  }, [stock, d.isSigma, trade.kind, mint, launch.ticker, launch.chain, launch.imageUrl]);
  const previewAsset = useMemo<PromptAsset | null>(
    () =>
      practice || devPreview("tradeDone") ? launchBuyTrade({ mint, ticker: launch.ticker, chain: "solana", id: "phone" }).asset : null,
    [practice, mint, launch.ticker]
  );
  // Development only: `?tradeDone=perp` draws the sheet as a perps fill
  // fills it (the perps page is where a real one will come from).
  const perpPreview = useMemo<PerpTrade | null>(
    () =>
      devPreview("tradeDone") === "perp"
        ? {
            fill: {
              venue: "hl-testnet",
              oid: 0,
              coin: title.toUpperCase(),
              side: "LONG",
              entryUsd: launch.priceUsd > 0 ? launch.priceUsd : 1,
              sizeUsd: 500,
            },
            leverage: 5,
          }
        : null,
    [title, launch.priceUsd]
  );
  const doneAsset: PromptAsset | null = perpPreview
    ? { assetClass: "PERP", key: perpPreview.fill.coin, name: launch.name, ticker: perpPreview.fill.coin, imageUrl: launch.imageUrl ?? null, chain: null }
    : (thesisAsset ?? previewAsset);
  const holderCount = launch.holders > 0 ? ` (${countCompact(launch.holders)})` : "";
  const tabs: { key: TabKey; label: string }[] = [
    { key: "holders", label: `Holders${holderCount}` },
    { key: "thesis", label: "Thesis" },
    { key: "activity", label: "Activity" },
    { key: "about", label: "About" },
  ];

  const chartProps = {
    points: chart.loading && !chart.points ? null : chart.points,
    history: chart.history,
    candles: prefs.candles,
    spanMs: shownSpec.ms,
    // LIVE, once its own candles are the ones on screen: the window ends now
    // and the line stops short of the right edge (TokenChart `live`).
    live: range === "live" && chart.range === "live",
    emptyText: "No price history yet",
    show: prefs.show,
    indicators: prefs.indicators,
    trades: tradeMarks,
    // The account's own average entry, where its trades are on record.
    avgEntry: avgEntryCap,
    levels: keptLevels,
    drawings: prefs.drawings,
    selected,
    onSelect: setSelected,
    onDrawn: (drawing: Drawing) => {
      prefs.addDrawing(drawing);
      setTool(null);
    },
    onMoved: prefs.moveDrawing,
  };
  // The same chart about the holder whose drawer is open: their trades,
  // lettered, and their average entry, in place of the reader's own.
  const holderChartProps = {
    ...chartProps,
    show: drawerShow,
    trades: holderMarks,
    avgEntry: holderPos?.entryCapUsd ?? null,
    levels: NO_LEVELS,
    lettered: true,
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
  // The glyph is the chart it switches TO: candles while the line is up, the
  // line while candles are.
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
  const logo = (
    <div className={s.logo}>
      {launch.imageUrl ? (
        <ArtImg src={launch.imageUrl} />
      ) : (
        <span className={s.logoBlank}>{title.slice(0, 1).toUpperCase()}</span>
      )}
    </div>
  );
  // The chart screen's head (the way back, the token's picture, its name, its
  // market cap and move): the expanded chart's, and the target chart's too
  // (founder, 2026-12-23: "The target chart should look really close to a
  // regular chart with token graphic, market cap and everything else").
  const chartHead = (close: () => void, closeLabel: string) => (
    <div className={s.expHead}>
      <button type="button" className={cn(s.back, s.expClose)} aria-label={closeLabel} onClick={close}>
        <X size={20} strokeWidth={2.4} />
      </button>
      {logo}
      <div className={s.names}>
        <div className={s.titleRow}>
          <span className={s.title}>{title}</span>
          {chain ? <ChainPlate chain={chain} size={20} className="rounded-[5px]" /> : null}
        </div>
        <div className={s.subRow}>
          <span className={s.sub}>{cap != null ? `${usdCompact(cap, 1)} MC` : "—"}</span>
        </div>
      </div>
      <div className={cn(s.pinned, s.pinnedOn)}>
        <div className={s.pinnedCap}>{usdCompact(cap, 1)}</div>
        <div className={cn(s.pinnedMove, tone(move))}>
          <Tri n={move} />
          {pctAbs(move)}
        </div>
      </div>
    </div>
  );
  // The market cap at the right of the price row, with its switch to 24h
  // volume. The holder drawer's token row carries the same one.
  const statButton = (flush: boolean) => (
    <button
      type="button"
      className={cn(s.stat, flush && hd.statFlush)}
      aria-label={stat === "cap" ? "Show 24h volume" : "Show market cap"}
      onClick={() => setStat((v) => (v === "cap" ? "volume" : "cap"))}
    >
      <span className={s.statValue}>
        <ChevronsUpDown size={14} strokeWidth={2.4} />
        {stat === "cap" ? usdCompact3(cap) : usdCompact3(launch.volumeUsd24h > 0 ? launch.volumeUsd24h : null)}
      </span>
      <span className={s.statLabel}>{stat === "cap" ? "Market cap" : "24h volume"}</span>
    </button>
  );
  // The token page's range row: the four windows, the chart type, Toggle
  // displays and the expanded chart. The holder drawer's is the same row.
  // `withOrders` puts "TP/SL" at its head, left of LIVE (founder, 2026-12-23:
  // "instead of using the icon I want it to just be the text TP/SL and move
  // it to sit left of the LIVE chart timeframe option"). It is written as the
  // windows are and turns white while a take profit or a stop is kept. It is
  // on the page's own row only, where orders are shown (ORDERS_PREVIEW): a
  // holder's drawer is about THEIR trades, so its row has none.
  const openOrderSheet = (which: "limit" | "tpsl") => {
    if (priceNow == null) toast("No price for this token yet");
    else setOrderSheet(which);
  };
  const pageRanges = (withOrders: boolean) => (
    <div className={cn(s.ranges, withOrders && s.rangesLed)}>
      {withOrders ? (
        <button
          type="button"
          className={cn(s.range, (takeProfit || stopLoss) && s.rangeSet)}
          aria-label={takeProfit || stopLoss ? "TP/SL, take profit and stop loss, set" : "TP/SL, take profit and stop loss"}
          aria-haspopup="dialog"
          onClick={() => openOrderSheet("tpsl")}
        >
          TP/SL
        </button>
      ) : null}
      {rangeButtons}
      <span className={s.divider} aria-hidden="true" />
      {chartTypeButton}
      <button type="button" className={s.chartTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setSheet("displays")}>
        <MarksIcon />
      </button>
      <button
        type="button"
        className={s.chartTool}
        aria-label="Expand the chart"
        onClick={() => {
          // Coming back, an open drawer is already up: it does not rise again.
          backFromChart.current = holder !== null;
          setExpanded(true);
        }}
      >
        <Maximize2 size={16} strokeWidth={2.2} />
      </button>
    </div>
  );
  // The same screen's range row, for the target chart.
  const targetRanges = (
    <div className={cn(s.ranges, s.expRanges)}>
      {rangeButtons}
      <span className={s.divider} aria-hidden="true" />
      {chartTypeButton}
    </div>
  );
  // While a target is being set the chart shows its widest window (a target
  // is read against where the token has been, not against its last hour).
  // The window the page had is put back as the target chart goes.
  const targetOpened = () => {
    if (rangeBefore.current === null) rangeBefore.current = range;
    setRange("all");
  };
  const targetGone = () => {
    const was = rangeBefore.current;
    rangeBefore.current = null;
    if (was !== null) setRange(was);
  };
  const padLogo = launch.imageUrl ? (
    // A round coin logo is enlarged to cover its rounded-square tile: token
    // art is never a circle inside a square (ui/ArtImg).
    <ArtImg src={launch.imageUrl} />
  ) : (
    <span className={t.padLogoBlank}>{title.slice(0, 1).toUpperCase()}</span>
  );
  const padPlate = chain ? <ChainPlate chain={chain} size={18} className="rounded-[5px]" /> : null;
  const sheets = (
    <>
      {sheet === "displays" ? (
        holder ? (
          <DisplaysSheet
            show={drawerShow}
            onToggle={(key) => setHolderShow({ ...drawerShow, [key]: !drawerShow[key] })}
            onClose={() => setSheet(null)}
          />
        ) : (
          <DisplaysSheet show={prefs.show} onToggle={prefs.toggleShow} onClose={() => setSheet(null)} />
        )
      ) : null}
      {sheet === "indicators" ? (
        <IndicatorsSheet picked={prefs.indicators} onToggle={prefs.pickIndicator} onClose={() => setSheet(null)} />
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
      {orderSheet === "limit" && priceNow != null ? (
        <LimitOrderDrawer
          priceNow={priceNow}
          capNow={cap}
          unit={orderUnit}
          onUnit={setOrderUnit}
          heldUsd={sampleHeld?.usd ?? trade.heldUsd}
          entryUsd={sampleHeld?.entryUsd ?? ownEntry}
          drawn={orderLines.limit}
          onDrawn={(on) => setOrderLine("limit", on)}
          canSell={trade.canSell}
          orders={limitOrders}
          quickOn={quick.on}
          onQuick={(on) => writeQuickBuy({ ...quick, on })}
          onSet={setLimit}
          onCancel={(id) => {
            orders.cancel(id);
            if (limitOrders.length <= 1) setOrderSheet(null);
            toast("Limit order cancelled");
          }}
          onSell={async (order) => {
            // Only a practice run and a sample token have a filled order to
            // sell today, and neither sale sends anything. A real one's is the
            // order system's to make.
            if (!pretends || priceNow == null) return;
            const worth = (order.usd ?? 0) * (priceNow / order.priceUsd);
            const sold = await trade.sell({ usd: Math.min(worth, trade.heldUsd ?? worth) });
            if (sold.status !== "done") return;
            orders.cancel(order.id);
            setOrderSheet(null);
            land(sold.done);
          }}
          // The buy screen stands over the drawer: one step back at a time.
          onClose={() => (sizing ? setSizing(null) : setOrderSheet(null))}
        />
      ) : null}
      {sizing && !done ? (
        <BuyKeypad
          side={sizing.kind === "limit-buy" ? "buy" : "sell"}
          trade={trade}
          title={title}
          logo={padLogo}
          plate={padPlate}
          capUsd={cap}
          priceUsd={priceNow ?? 0}
          move={move}
          onClose={() => setSizing(null)}
          onDone={() => {}}
          limit={{
            words: `${ORDER_NAME[sizing.kind]} at ${limitLevel(sizing.priceUsd)}`,
            size: sizing.was,
            confirm: (size) => {
              placeLimit(sizing, "pct" in size ? { usd: null, pct: size.pct } : limitSize(sizing.kind, size.usd, trade.heldUsd));
            },
          }}
        />
      ) : null}
      {orderSheet === "tpsl" && priceNow != null ? (
        <TakeProfitStopDrawer
          priceNow={priceNow}
          capNow={cap}
          heldUsd={sampleHeld?.usd ?? trade.heldUsd}
          entryUsd={sampleHeld?.entryUsd ?? ownEntry}
          drawn={orderLines.exit}
          onDrawn={(on) => setOrderLine("exit", on)}
          takeProfit={takeProfit?.priceUsd ?? null}
          stopLoss={stopLoss?.priceUsd ?? null}
          onSave={(levels) => {
            // Each sells the whole position. A level the drawer does not name
            // was not moved and stays as it is kept; null forgets it.
            if (levels.takeProfit === null) orders.clear("take-profit");
            else if (levels.takeProfit !== undefined) orders.place({ kind: "take-profit", priceUsd: levels.takeProfit, usd: null, pct: null });
            if (levels.stopLoss === null) orders.clear("stop-loss");
            else if (levels.stopLoss !== undefined) orders.place({ kind: "stop-loss", priceUsd: levels.stopLoss, usd: null, pct: null });
          }}
          onCancel={() => {
            orders.clear("take-profit");
            orders.clear("stop-loss");
            setOrderSheet(null);
            toast("TP / SL cancelled");
          }}
          onClose={() => setOrderSheet(null)}
        />
      ) : null}
      {quickOpen && !pad && !done ? <QuickTrades trade={trade} onClose={() => setQuickOpen(false)} onDone={land} /> : null}
      {pad && !done ? (
        <BuyKeypad
          side={pad}
          trade={trade}
          title={title}
          logo={padLogo}
          plate={padPlate}
          capUsd={cap}
          priceUsd={priceNow ?? 0}
          move={move}
          onClose={() => setPad(null)}
          onDone={(d) => {
            setPad(null);
            land(d);
          }}
        />
      ) : null}
      {done ? (
        <TradeDoneScreen
          done={done}
          title={title}
          asset={done.sample ? null : doneAsset}
          imageUrl={launch.imageUrl ?? null}
          // Every thesis can have a market: a launch or a board token under its
          // mint, a stock under its `chain:address`, a perp under `perp:<COIN>`
          // (the keys /api/launchpad/[mint]/thesis-markets takes).
          marketMint={!done.sample && doneAsset ? (doneAsset.assetClass === "PERP" ? `perp:${doneAsset.key}` : doneAsset.key) : null}
          perp={done.sample ? null : perpPreview}
          // The real-money look: a $100 seed and the diamonds it earns.
          seededPreview={devPreview("tradeDone") === "seeded" ? SEEDED_PREVIEW : undefined}
          // The target is set on this page's own chart screen, with a line
          // to slide laid over it.
          priceNow={priceNow}
          capNow={cap}
          targetPad={(ask) => (
            <TargetChart
              {...ask}
              head={chartHead(ask.onClose, "Close")}
              ranges={targetRanges}
              chart={chartProps}
              onOpened={targetOpened}
              onGone={targetGone}
            />
          )}
          // The "Auto sell" switch has nothing behind it yet: shown while it
          // is being designed, never in a production build (TargetChart.tsx).
          autoSellPreview={process.env.NODE_ENV === "development"}
          // A target set from either door is kept for this token.
          savedTargets={kept.targets}
          onTarget={(next, kind) => (next ? kept.save(next) : kept.clear(kind))}
          // A sale's entry is the one kept as it landed (see `land`).
          entryUsd={
            done.sample ? null : done.side === "sell" ? sellEntry : entryAfterTrade({ side: done.side, usd: done.usd, priceNow, recorded: recordedNow })
          }
          practice={practice}
          // Seeding a market is the buy screen again, in its seed mode.
          seedPad={({ onClose: closeSeed, confirm }) => (
            <BuyKeypad
              side="buy"
              trade={trade}
              title={title}
              logo={padLogo}
              plate={padPlate}
              capUsd={cap}
              priceUsd={priceNow ?? 0}
              move={move}
              onClose={closeSeed}
              onDone={() => {}}
              seed={{ min: SEED_MIN_USD, max: SEED_MAX_USD, amounts: SEED_AMOUNTS, confirm }}
            />
          )}
          onClose={() => setDone(null)}
        />
      ) : null}
      {filled ? <OrderFilled key={filled.id} words={fillWords(filled, title, limitLevel(filled.priceUsd), !practice)} onGone={filledGone} /> : null}
    </>
  );
  const buyBar = (
    <>
      {stock ? null : (
        <div className={s.unverified}>
          <TriangleAlert size={15} strokeWidth={2.2} aria-hidden="true" />
          Unverified token
          <button
            type="button"
            className={s.unverifiedInfo}
            aria-label="About this token"
            onClick={() => {
              setExpanded(false);
              showTab("about", true);
            }}
          >
            <Info size={15} strokeWidth={2} />
          </button>
        </div>
      )}
      <div className={s.buyRow}>
        {trade.canSell ? (
          <button type="button" className={t.sell} onClick={() => setPad("sell")}>
            Sell
          </button>
        ) : null}
        <button type="button" className={s.buy} onClick={() => (quick.on ? setQuickOpen(true) : setPad("buy"))}>
          Buy
        </button>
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
    </>
  );

  // ── THE EXPANDED CHART ──
  // The chart alone (his reference: close, the token and its cap in one row,
  // a chart as tall as the screen allows, the range row with the chart type
  // and the way back, three round buttons, the Buy bar). The drawing tools
  // work here: this is where the Drawings button lives.
  if (expanded) {
    return (
      <div className={s.root} role="dialog" aria-modal="true" aria-label={`${d.ticker} chart`}>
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
            <TokenChart {...(holder ? holderChartProps : chartProps)} tool={tool} editable />
            {holder ? null : notesLine}
          </div>
          <div className={cn(s.ranges, s.expRanges)}>
            {rangeButtons}
            <span className={s.divider} aria-hidden="true" />
            {chartTypeButton}
            <button type="button" className={s.chartTool} aria-label="Close the expanded chart" onClick={() => setExpanded(false)}>
              <Minimize2 size={16} strokeWidth={2.2} />
            </button>
          </div>
          <div className={s.expRule} aria-hidden="true" />
          <div className={s.expTools}>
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
              <Pencil size={20} strokeWidth={2} fill="currentColor" />
            </button>
            <button type="button" className={s.expTool} aria-label="Indicators" aria-haspopup="dialog" onClick={() => setSheet("indicators")}>
              <ChartLine size={22} strokeWidth={2} />
            </button>
          </div>
          <div className={s.expFoot}>{buyBar}</div>
        </div>
        {sheets}
      </div>
    );
  }

  return (
    <div className={s.root} role="dialog" aria-modal="true" aria-label={`${d.ticker} token`}>
      <div className={s.scroll} ref={scroller}>
        <header className={s.top}>
          <div className={s.bar}>
            <div className={s.barLeft}>
              <button type="button" className={s.back} aria-label="Back" onClick={onClose}>
                <ChevronLeft size={22} strokeWidth={2.6} />
              </button>
              {/* The Limit order clock (founder, 2026-12-23: "put in the top
                  left next to the back arrow, and ... reconfigure the look of
                  that icon to match the icons on that eyeline to the left of
                  the maxx AI orb"). So: the tools' own icon, in their size and
                  weight and white, in their ground and border, the back
                  arrow's round. It turns the page's cyan while this token has
                  a limit order kept, as the star turns yellow on a watched
                  one. An ALARM clock, by his word once the plain one stood
                  there ("should look more like an alarm clock"); it also
                  keeps it apart from the tools' own clock face (Activity).
                  On sample tokens only, for now (ORDERS_PREVIEW). */}
              {ordersOn ? (
                <button
                  type="button"
                  className={cn(s.headTool, limitOrders.length > 0 && s.headToolOn)}
                  aria-label={limitOrders.length > 0 ? "Limit order, set" : "Limit order"}
                  aria-haspopup="dialog"
                  onClick={() => openOrderSheet("limit")}
                >
                  <AlarmClock size={20} strokeWidth={2.2} />
                </button>
              ) : null}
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
                  onClick={() => favorites.toggle(favKey)}
                >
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
            <div className={s.names}>
              <div className={s.titleRow}>
                <span className={s.title}>{title}</span>
                {chain ? <ChainPlate chain={chain} size={20} className="rounded-[5px]" /> : null}
                {d.isSigma ? <SigmaMark size={18} /> : null}
              </div>
              <div className={s.subRow}>
                <span className={s.sub}>{launch.name}</span>
                <button
                  type="button"
                  className={s.copy}
                  aria-label={copied ? "Address copied" : "Copy contract address"}
                  onClick={() => void copyAddress()}
                >
                  {copied ? <Check size={12} strokeWidth={2.6} /> : <Copy size={11} strokeWidth={2.4} />}
                </button>
              </div>
            </div>
            <div className={cn(s.pinned, pinned && s.pinnedOn)} aria-hidden={!pinned}>
              <div className={s.pinnedCap}>{cap != null ? `${usdCompact(cap, 1)} MC` : "—"}</div>
              <div className={cn(s.pinnedMove, tone(move))}>
                <Tri n={move} />
                {pctAbs(move)}
              </div>
            </div>
          </div>
        </header>

        <section className={s.hero} ref={hero} aria-label="Price">
          <div className={s.priceRow} ref={priceRow}>
            <div>
              <div className={s.price}>{usdPrice(priceNow)}</div>
              <div className={cn(s.move, tone(move))}>
                <Tri n={move} />
                {pctAbs(move)}
                {move != null ? <span className={s.moveWindow}>{moveWindow}</span> : null}
              </div>
            </div>
            {statButton(false)}
          </div>
          <div className={s.chart}>
            <TokenChart {...chartProps} height={281} tool={null} editable={false} />
            {notesLine}
          </div>
          <div className={s.handle} aria-hidden="true" />
        </section>

        <div className={s.bar2}>
          {pageRanges(ordersOn)}
          <div className={s.tabs} role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={t.key === tab}
                className={cn(s.tab, t.key === tab && s.tabOn)}
                onClick={() => showTab(t.key, false)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {tab === "holders" ? (
          <HoldersTab
            mint={mint}
            priceUsd={priceNow ?? 0}
            capUsd={cap}
            capAtOpen={capAtOpen}
            callouts={callouts.rows}
            onShare={share}
            onOpen={(who) => {
              setHolderShow(null);
              setHolder({ who, at: Date.now(), cap });
            }}
          />
        ) : null}
        {tab === "thesis" ? <ThesisTab callouts={callouts.rows} loading={callouts.loading} onShare={share} /> : null}
        {tab === "activity" ? <ActivityTab mint={mint} /> : null}
        {tab === "about" ? <AboutTab capUsd={cap} mint={mint} copied={copied} onCopy={copyAddress} /> : null}
      </div>

      {holder && holderPos ? (
        <HolderDrawer
          // A fresh drawer for each holder.
          key={holder.who.key}
          subject={holder.who}
          ticker={title}
          position={holderPos}
          fills={holderFills}
          priceUsd={priceNow}
          capUsd={cap}
          tokenRow={(close) => (
            <div className={hd.token}>
              <button type="button" className={hd.tokenName} aria-label={`Back to ${title}`} onClick={close}>
                {logo}
                <span className={s.title}>{title}</span>
                <ChevronRight size={16} strokeWidth={2.6} className={hd.chev} aria-hidden="true" />
              </button>
              {statButton(true)}
            </div>
          )}
          chart={<TokenChart {...holderChartProps} height={156} tool={null} editable={false} />}
          ranges={pageRanges(false)}
          still={backFromChart.current}
          // The card shows a gain: a holder with no entry on record has none.
          onShare={holderPos.gainPct != null ? () => setSharing(true) : undefined}
          onClose={closeHolder}
        />
      ) : null}
      {holder && holderPos && sharing ? (
        <PositionShare
          name={holder.who.name}
          avatarUrl={holder.who.avatarUrl}
          ticker={title}
          tokenName={launch.name || title}
          tokenImage={launch.imageUrl ?? null}
          position={holderPos}
          capUsd={cap}
          priceUsd={priceNow}
          fills={holderFills ?? []}
          points={chartProps.points ?? []}
          // A real holder's position has a page of its own to link to. A
          // sample holder (the Demo switch) is nobody's position: the link is
          // the token's.
          link={
            holder.who.sample === null && holder.who.owner
              ? `${window.location.origin}/position/${encodeURIComponent(mint)}/${encodeURIComponent(holder.who.owner)}`
              : `${window.location.origin}${tokenHref(launch.mint)}`
          }
          linkTakesLook={holder.who.sample === null && holder.who.owner !== null}
          onClose={() => setSharing(false)}
        />
      ) : null}
      {/* The Buy bar stands over an open drawer's foot, as it does over the page. */}
      {quickOpen ? null : <div className={cn(s.buyBar, holder && s.buyBarOver)}>{buyBar}</div>}
      {sheets}
    </div>
  );
}

/** One person's thesis: the text, when, and the reference's row of actions.
 *  Only the heart and the share do anything; see the header. In the Holders
 *  list the row around it opens the holder's drawer, so each button here
 *  keeps its tap to itself. */
type ThesisRow = Pick<Tv2CalloutRow, "key" | "note" | "time" | "hearts">;

function ThesisBlock({ row, onShare }: { row: ThesisRow; onShare: () => void }) {
  const text = row.note ?? "";
  const long = text.length > 118;
  const [open, setOpen] = useState(false);
  const [hearts, setHearts] = useState(row.hearts ?? 0);
  const [lit, setLit] = useState(false);
  const busy = useRef(false);

  const heart = async () => {
    if (lit || busy.current) return;
    busy.current = true;
    setLit(true);
    setHearts((n) => n + 1);
    const verdict = calloutHeartVerdict(await postCalloutHeart(row.key));
    if (verdict.undo) setHearts((n) => n - 1);
    setLit(verdict.hearted);
    if (verdict.message) toast(verdict.message);
    busy.current = false;
  };

  return (
    <div className={s.thesis}>
      <p className={s.thesisText}>
        {open || !long ? text : `${text.slice(0, 104).trimEnd()}…`}
        {long && !open ? (
          <button
            type="button"
            className={s.more}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(true);
            }}
          >
            Read more
          </button>
        ) : null}
      </p>
      <p className={s.thesisTime}>{row.time}</p>
      <div className={s.actions}>
        <button
          type="button"
          className={cn(s.action, lit && s.actionLit)}
          aria-label={`Heart this thesis, ${hearts} so far`}
          aria-pressed={lit}
          onClick={(e) => {
            e.stopPropagation();
            void heart();
          }}
        >
          <Heart size={15} strokeWidth={2} fill={lit ? "currentColor" : "none"} />
          {hearts}
        </button>
        {/* No count exists for these three. Marks, not buttons. */}
        <span className={s.action} aria-hidden="true">
          <Repeat2 size={16} strokeWidth={2} />—
        </span>
        <span className={s.action} aria-hidden="true">
          <Reply size={15} strokeWidth={2} />—
        </span>
        <span className={s.action} aria-hidden="true">
          <Eye size={15} strokeWidth={2} />—
        </span>
        <button
          type="button"
          className={cn(s.action, s.actionEnd)}
          aria-label="Share"
          onClick={(e) => {
            e.stopPropagation();
            onShare();
          }}
        >
          <Share size={14} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}

function HoldersTab({
  mint,
  priceUsd,
  capUsd,
  capAtOpen,
  callouts,
  onShare,
  onOpen,
}: {
  mint: string;
  priceUsd: number;
  capUsd: number | null;
  /** The market cap the page opened with: a sample holder is made from it. */
  capAtOpen: number | null;
  callouts: Tv2CalloutRow[];
  onShare: () => void;
  /** A row was tapped: open that holder's drawer. */
  onOpen: (who: HolderSubject) => void;
}) {
  const holders = useTv2Holders(mint);
  // The market cap as this list was read: its entries are ratios to it.
  const readCap = useAtRead(holders.rows, capUsd);
  // Each holder's latest thesis, by handle (the list arrives newest first).
  const thesisOf = useMemo(() => {
    const map = new Map<string, Tv2CalloutRow>();
    for (const c of callouts) {
      const key = c.handle.replace(/^@/, "").toLowerCase();
      if (c.note && !map.has(key)) map.set(key, c);
    }
    return map;
  }, [callouts]);

  return (
    <>
      {/* The reference's two controls. Neither has a source yet (see the
          header), so they are marks here, not controls. */}
      <div className={s.controls} aria-hidden="true">
        <span className={s.follow}>
          <span className={s.switch}>
            <span className={s.knob} />
          </span>
          Following
        </span>
        <span className={s.seg}>
          <span className={cn(s.segItem, s.segOn)}>
            Open
            <span className={s.segDot} />
          </span>
          <span className={s.segItem}>Closed</span>
        </span>
      </div>
      <div className={s.list}>
        {holders.rows.map((h, i) => {
          // ── SAMPLE ROWS (the viewer's Demo switch, no real holders read) ──
          // The demo library's holders are bare wallets sized for a made-up
          // supply. He asked for a believable book in their place: "The user
          // below will be a @ handle like @max or @brettguy and then the
          // number held should be realistic." So a sample row is a person
          // (the token's sample thesis writers first, then the library's
          // personas), a few thousand dollars, the cap they came in at and
          // their move (phoneTokenMath sampleHolding). Unlabelled, by his
          // word the same night: "I don't want to see 'sample data' badges
          // anywhere."
          // ── REAL ROWS never take that path ──
          // A real holder is their @handle (or their wallet), their tokens at
          // today's price, and their average entry and move since, replayed
          // from the launch's trade ledger by the holders route (holderEntry).
          // A wallet with no recorded buy still held (tokens sent in, the
          // creator's allocation) keeps its em dashes.
          const sampleCall = holders.sample ? callouts[i] : undefined;
          const sample = holders.sample
            ? sampleHolding(mint, i, capAtOpen, sampleCall?.calledAtMcUsd ?? null, capUsd)
            : null;
          const handle = sample
            ? (sampleCall?.handle ?? SAMPLE_HANDLES[(i - callouts.length + SAMPLE_HANDLES.length * 4) % SAMPLE_HANDLES.length])
            : h.handle;
          const name = handle ? atHandle(handle) : h.wallet;
          const value = sample ? sample.valueUsd : priceUsd > 0 ? h.amount * priceUsd : null;
          const ratio = sample ? null : ratioNow(h.entryRatio, readCap, capUsd);
          const real = sample ? null : holderEntry(ratio, capUsd);
          const entry = sample ? sample.entryCapUsd : (real?.entryCapUsd ?? null);
          const since = sample ? sample.movePct : (real?.movePct ?? null);
          // A sample holder's thesis is the token's own sample one when it
          // has any, else a line from the sample book. Its id is a demo id,
          // so a heart on it is never sent (lib/hearts/postCalloutHeart).
          const loose = sample && !sampleCall ? sampleThesis(mint, i) : null;
          const thesis: ThesisRow | undefined = sample
            ? sampleCall?.note
              ? sampleCall
              : loose
                ? { key: `demo-callout-sample-${mint}-${i}`, note: loose.text, time: `${loose.hoursAgo}h ago`, hearts: loose.hearts }
                : undefined
            : h.handle
              ? thesisOf.get(h.handle.replace(/^@/, "").toLowerCase())
              : undefined;
          // A tap on the row (their name, their figures or their thesis)
          // opens the drawer about them. Their picture still leads to their
          // profile, and the thesis's own buttons still do what they did.
          const open = () =>
            onOpen({
              key: h.key,
              name,
              handle: sample ? null : h.handle,
              avatarUrl: sample ? (sampleCall?.avatarUrl ?? null) : h.avatarUrl,
              owner: sample ? null : h.fullWallet,
              sample: sample ? i : null,
              tokens: sample ? (priceUsd > 0 ? sample.valueUsd / priceUsd : null) : h.amount,
              valueUsd: value,
              entryRatio: sample
                ? sample.entryCapUsd != null && capUsd != null && capUsd > 0
                  ? sample.entryCapUsd / capUsd
                  : null
                : ratio,
            });
          return (
            <article
              key={h.key}
              className={cn(s.holder, s.holderTap)}
              role="button"
              tabIndex={0}
              aria-haspopup="dialog"
              onClick={open}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                e.preventDefault();
                open();
              }}
            >
              <div className={s.holderHead}>
                <span className={s.holderPic}>
                  <Avatar
                    src={sample ? (sampleCall?.avatarUrl ?? null) : h.avatarUrl}
                    alt={name.replace(/^@/, "")}
                    size={32}
                    profileHandle={sample ? undefined : (h.handle ?? undefined)}
                  />
                </span>
                <div className={s.holderNames}>
                  <div className={s.holderName}>{name}</div>
                  <div className={s.holderSub}>Avg. entry: {entry != null ? `${usdCompact(entry, 1)} MC` : "—"}</div>
                </div>
                <div className={s.holderRight}>
                  <div className={s.holderValue}>{usdFull(value)}</div>
                  <div className={cn(s.holderMove, tone(since))}>
                    <Tri n={since} />
                    {pctAbs(since)}
                  </div>
                </div>
              </div>
              {thesis ? <ThesisBlock row={thesis} onShare={onShare} /> : null}
            </article>
          );
        })}
        {!holders.loading && holders.rows.length === 0 ? <p className={s.empty}>No holders to show yet</p> : null}
      </div>
    </>
  );
}

function ThesisTab({ callouts, loading, onShare }: { callouts: Tv2CalloutRow[]; loading: boolean; onShare: () => void }) {
  return (
    <div className={s.list}>
      {callouts.map((c) => {
        const since =
          c.calledAtMcUsd != null && c.calledAtMcUsd > 0 && c.currentMcUsd != null
            ? ((c.currentMcUsd - c.calledAtMcUsd) / c.calledAtMcUsd) * 100
            : null;
        const handle = c.handle.replace(/^@/, "");
        return (
          <article key={c.key} className={s.holder}>
            <div className={s.holderHead}>
              <span className={s.holderPic}>
                <Avatar src={c.avatarUrl} alt={handle || c.name} size={32} profileHandle={handle || undefined} />
              </span>
              <div className={s.holderNames}>
                <div className={s.holderName}>{handle ? atHandle(handle) : c.name}</div>
                <div className={s.holderSub}>{c.price ? `Called at ${c.price} MC` : "Called at —"}</div>
              </div>
              <div className={s.holderRight}>
                <div className={s.holderValue}>{c.currentPrice ? `${c.currentPrice} MC` : "—"}</div>
                <div className={cn(s.holderMove, tone(since))}>
                  <Tri n={since} />
                  {pctAbs(since)}
                </div>
              </div>
            </div>
            {c.note ? <ThesisBlock row={c} onShare={onShare} /> : null}
          </article>
        );
      })}
      {!loading && callouts.length === 0 ? <p className={s.empty}>No thesis on this token yet</p> : null}
    </div>
  );
}

function ActivityTab({ mint }: { mint: string }) {
  const trades = useTv2Trades(mint, "24h", 40);
  return (
    <div className={s.list}>
      {trades.rows.map((t) => {
        const name = t.handle ? atHandle(t.handle) : t.wallet;
        const bought = t.side === "BUY";
        return (
          <div key={t.key} className={s.trade}>
            <span className={s.holderPic}>
              <Avatar src={t.avatarUrl} alt={name} size={32} profileHandle={t.handle ?? undefined} />
            </span>
            <div className={s.tradeNames}>
              <div className={s.holderName}>{name}</div>
              <div className={s.holderSub}>
                {bought ? "Bought" : "Sold"} · {t.time}
              </div>
            </div>
            <div className={cn(s.holderValue, bought ? s.up : s.down)}>{t.usd ?? "—"}</div>
          </div>
        );
      })}
      {!trades.loading && trades.rows.length === 0 ? <p className={s.empty}>No trades yet</p> : null}
    </div>
  );
}

function AboutTab({ mint, capUsd, copied, onCopy }: { mint: string; capUsd: number | null; copied: boolean; onCopy: () => void }) {
  const d = useTv2Display();
  const launch = useTv2Launch();
  const words = d.about || launch.tagline;
  const links: { label: string; href: string; text: string }[] = [];
  if (d.xHandle) {
    const handle = d.xHandle.replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/^@/, "");
    links.push({ label: "X", href: `https://x.com/${handle}`, text: `@${handle}` });
  }
  if (d.website) links.push({ label: "Website", href: d.website, text: d.website.replace(/^https?:\/\//, "").replace(/\/$/, "") });
  if (d.telegram) links.push({ label: "Telegram", href: d.telegram, text: d.telegram.replace(/^https?:\/\//, "") });
  return (
    <div className={s.list}>
      {words ? <p className={s.about}>{words}</p> : null}
      <div className={s.fact}>
        <span className={s.factLabel}>Contract</span>
        <button type="button" className={s.factValue} aria-label={copied ? "Address copied" : "Copy contract address"} onClick={() => void onCopy()}>
          {mint.length > 14 ? `${mint.slice(0, 6)}…${mint.slice(-6)}` : mint}
          {copied ? <Check size={13} strokeWidth={2.6} /> : <Copy size={12} strokeWidth={2.4} />}
        </button>
      </div>
      <div className={s.fact}>
        <span className={s.factLabel}>Chain</span>
        <span className={s.factValue}>{d.chain}</span>
      </div>
      <div className={s.fact}>
        <span className={s.factLabel}>Market cap</span>
        <span className={s.factValue}>{usdCompact(capUsd, 2)}</span>
      </div>
      <div className={s.fact}>
        <span className={s.factLabel}>24h volume</span>
        <span className={s.factValue}>{usdCompact(launch.volumeUsd24h > 0 ? launch.volumeUsd24h : null, 2)}</span>
      </div>
      {launch.holders > 0 ? (
        <div className={s.fact}>
          <span className={s.factLabel}>Holders</span>
          <span className={s.factValue}>{launch.holders.toLocaleString("en-US")}</span>
        </div>
      ) : null}
      {launch.launchedAt ? (
        <div className={s.fact}>
          <span className={s.factLabel}>Launched</span>
          <span className={s.factValue}>{d.age}</span>
        </div>
      ) : null}
      {links.map((l) => (
        <div key={l.label} className={s.fact}>
          <span className={s.factLabel}>{l.label}</span>
          <a className={s.factValue} href={l.href} target="_blank" rel="noopener noreferrer">
            {l.text}
          </a>
        </div>
      ))}
    </div>
  );
}
