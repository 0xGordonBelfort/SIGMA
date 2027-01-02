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
//   the four tabs (TokenTabs.tsx, for every token there is):
//     Holders    a launch's largest wallets and its closed trades, off its own
//                ledger; any other token's, the Sigma members who hold it; and
//                either of them for the people the reader follows
//     Thesis     GET /api/theses/by-token, and a thesis's market
//                GET /api/prediction-markets/[slug]/book
//     Activity   a launch's own tape, or the market feed's
//     About      the launch, or the market feed's facts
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
//     other holder's is read from the trade ledger, and a stock's from the
//     buys on record;
//   • a thesis's view count: views are counted nowhere;
//   • a token launched on Robinhood Chain has no trade records kept yet, so
//     its holders have no entries and no closed trades;
//   • on the chart: Buys / Sells mark a Sigma launch's own trades only (an
//     outside token has no trades here).
// (The Following switch and the Closed half of Open / Closed were on this list
// until 2026-12-24, as marks and not controls: "Let's pipe these in
// correctly".)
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
//                   the keypad and the slide): "the screen that should proceed
//                   the buy button if they do not have quick buy enabled."
//                   While Quick Buy is on it buys its preset amount at once
//                   (quickTap.ts has the founder's words of 2026-12-29).
//   Sell            beside Buy once something of the token is held: the same
//                   screen, sliding to sell.
//   the bolt        Quick Buy (the app's own switch, lib/quickbuy.ts). "The
//                   lightning bolt next to the buy button lights up green
//                   glowing outline if the user has the quick buy toggled
//                   on." A tap turns it on and opens the Quick trades drawer
//                   (QuickTrades), where one tap on an amount buys it; its gear
//                   holds the switch that turns it off.
//   a holder's row  the drawer about that holder (HolderDrawer: who they are,
//                   their buys and sells on the chart, their average entry,
//                   their position, their trades), and from it the Position
//                   card to share. His third set of reference screenshots,
//                   2026-12-23: "we want to mimic these exactly".
//   the clock       (where nothing here is sent, see ORDERS_PREVIEW) left of
//                   Open / Closed on the Holders tab, drawn as the top bar's own
//                   icons are. It opens two rows to choose from (OrderMenu): a
//                   limit order, or TP / SL. The expanded chart has a button for
//                   each.
//     a limit order one per chart, a buy under today's price or a sell over
//                   it, read as a price or a market cap and set by a bar, a
//                   buy with its own take profit and stop. Its bolt is the
//                   page's: on, "Set limit order" takes the preset amount at
//                   once; off, it opens the buy screen for the amount, and
//                   the slide sets it. A fill slides a bubble across the top
//                   (OrderFilled).
//     TP / SL       a take profit and a stop loss, each set by the gain wanted
//                   on the position, with the price and market cap it comes to
//                   in small print. The buy screen's "Add TP/SL" is the same
//                   drawer; set there before anything is held, it waits for
//                   the buy.
//                   Both are OrderDrawers; orderMath.ts has the founder's
//                   words for them, and what is behind an order today.
//   the candle button
//                   at the head of the range row, where TP/SL stood: how much
//                   time one candle is, picked in its drawer (CandleSheet)
//   after a trade   TradeDone: the confetti screen with the diamonds earned,
//                   and the desktop's Create Thesis in a sheet under it (the
//                   text, the bubble, Long / Short, Target, Post Thesis, the
//                   market square, Skip).
//   the money sign  beside the back arrow: a thesis market on this token, with
//                   its chart on screen (MarketSign has the founder's words,
//                   SeedMarket the drawer). It and the clock changed places on
//                   2026-12-29 (OrderMenu).
//   an open tab, tapped again
//                   how the theses are ordered, or which trades are shown (the
//                   small mark beside Thesis and Activity).
//
// "Unverified token" stands on every token except a registry stock, which is
// the one kind of asset Sigma lists itself. Its (i) opens the About tab.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowUp,
  ChartLine,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  History,
  Info,
  Maximize2,
  Minimize2,
  Pencil,
  Share,
  Star,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { useChartHeight } from "@/components/liveroom/phone/openRoom";
import { DEX_CHAIN_META, type DexChain } from "@/components/launchpad/dexScreenerData";
import {
  Tv2TokenProvider,
  useTv2Display,
  useTv2Launch,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { ArtImg } from "@/components/ui/ArtImg";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { chartSpan, drawnSize, moveName, windowOf, type CandleSize } from "@/lib/marketTokens/candleSizes";
import { chainSign } from "@/lib/marketTokens/chainSign";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";
import { launchBuyTrade, stockBuyTrade } from "@/lib/thesis/postTradeAssets";
import { holdPostTradePrompt, type PromptAsset, type PromptFill } from "@/lib/thesis/postTradePrompt";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { BuyKeypad } from "./BuyKeypad";
import { CandleButton, CandleSheet } from "./CandleSheet";
import { toolOf, type Drawing, type DrawingKind } from "./chartDrawings";
import { copyText } from "./copyText";
import { DisplaysSheet, DrawingsSheet, IndicatorsSheet } from "./ChartSheets";
import { HolderDrawer, type HolderSubject } from "./HolderDrawer";
import hd from "./holderDrawer.module.css";
import { holderPosition, sampleFills, windowFor } from "./holderPosition";
import { OpenMarket } from "./MarketSign";
import { LimitOrderDrawer, TakeProfitStopDrawer, type ExitLevels, type LimitPlan } from "./OrderDrawers";
import { OrderButtons, OrderClock, OrderMenu, type OrderKind } from "./OrderMenu";
import { OrderFilled } from "./OrderFilled";
import { OrderNotes } from "./OrderNotes";
import {
  ORDER_NAME,
  drawnOrders,
  exitWords,
  fillWords,
  gainBase,
  gainLevel,
  gainOf,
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
  countCompact,
  movePct,
  pctAbs,
  ratioNow,
  usdCompact,
  usdCompact3,
  usdPrice,
  type RangeKey,
} from "./phoneTokenMath";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";
import {
  SEED_AMOUNTS,
  SEED_MAX_USD,
  SEED_MIN_USD,
  dollars,
  entryAfterTrade,
  recordedEntryPrice,
  tradeDiamonds,
  type TradeSide,
} from "./phoneTradeMath";
import { practiceOn } from "./practice";
import { QuickTrades, useQuickBuying } from "./QuickTrades";
import type { SeedPad } from "./SeedMarket";
import { shareLink } from "./shareLink";
import { CandlesIcon, LinkedFigure, MarksIcon, ROOM_HEAD, Tri, restAt, tone } from "./pageParts";
import { FilterGlyph } from "./TabParts";
import { thesesUrl, type TabToken } from "./tabToken";
import { TokenChart, type ChartShow, type TradeMark } from "./TokenChart";
import { TokenMaxOrb } from "./TokenMaxOrb";
import type { LinkTo } from "./linkable";
import { MARKET_MAX_USD, useTokenTabs, type PageOpen, type TokenTab } from "./TokenTabs";
import type { TradeDoneProps } from "./TradeDone";
import { PRACTICE_ID, practiceTrade, tradeKindOf, usePhoneTrade, type TradeDone } from "./usePhoneTrade";
import { usePositionEntry } from "./usePositionEntry";
import { TargetChart } from "./TargetChart";
import type { TargetPad } from "./TargetField";
import { chartLevelName, targetUsdText } from "./targetPick";
import { useStockMark } from "./useStockMark";
import { useLineUnit, useOrderLines, useOrderUnit, useTokenOrders } from "./useTokenOrders";
import { useTokenTargets } from "./useTokenTarget";
import { useChartPrefs, useTradeMarks } from "./useChartPrefs";
import { useHolderFills } from "./useHolderFills";
import { usePhoneTokenChart } from "./usePhoneTokenChart";
import { usePracticePosition } from "./usePracticePosition";
import { useAtRead } from "./useRead";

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
 *  long|short|seeded` open that part of the buy flow as the page mounts, so
 *  each can be looked at without placing an order. Nothing in a production
 *  build reads them. (`?tradeDone=buy` no longer opens anything: see
 *  practiceOn.) */
function devPreview(name: string): string | null {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

/** Development only: the `?tradeDone=sell` preview opens the after-sale
 *  screen with no trade behind it, so it has no position to take a profit
 *  from: it stands in one entered at this share of today's price. (A practice
 *  sale needs none: it sells what the practice run bought.) A production
 *  build never reads it. */
const PRACTICE_SALE_ENTRY = 0.8;

/** THE PAGE'S ORDER BUTTONS ARE NOT BESIDE A REAL TRADE YET. What the clock and
 *  its two drawers set is kept in the browser and drawn on the chart, and
 *  NOTHING FILLS IT: the app has no order to place for a spot asset yet
 *  (orderMath.ts has the whole of it). A control that cannot act is hidden
 *  until it can, by the founder's own rule (2026-10-19, verify-honest-actions),
 *  and a stop loss that only looks armed is the worst case of that. So a
 *  production build shows them where no trade on the page is ever sent
 *  (`practice`): on a sample token and, with the Demo switch on, on every token
 *  Sigma has no market for (the founder signed the screens off on 2026-12-24 to
 *  see them on beta, and on 2026-12-28 reported them missing there). A
 *  development build shows them everywhere. When the order system is real, this
 *  is the one switch. */
const ORDERS_PREVIEW = process.env.NODE_ENV === "development";
const NO_EXITS: ExitLevels = {};

/** On a practice run, which a sample token's page always is, a limit order
 *  fills by itself this long after it is set, at its own price, so that what
 *  follows a fill can be seen (the bubble across the top, the trade it
 *  becomes). Nothing is sent, and the price does not have to come to it: a
 *  real order waits for that. Long enough to look at it, tap through the line
 *  over the chart, edit it or cancel it first. */
const PRACTICE_FILL_MS = 30_000;

/** A holder's chart carries none of the reader's own levels. */
const NO_LEVELS: readonly { value: number; label: string; text?: string }[] = [];

export interface PhoneTokenPageProps {
  /** The token, as the opener built it for the ticket. */
  token: Tv2TokenData;
  /** The watchlist's key for it, when that is not the mint (an outside pair
   *  and a stock are kept as `chain:address`). */
  favoriteKey?: string;
  /** What it opens with, already up: the drawer its token was linked in, on
   *  another token's page, or a market tapped in a list. */
  open?: PageOpen;
  /** Opens another token's page, or a perp's, in this one's place. */
  onLink?: (to: LinkTo, open: PageOpen) => void;
  /** Back: to the page this one took the place of, where there is one. */
  onClose: () => void;
  /** Leaves for somewhere else in the app, whatever is under this page. */
  onLeave?: () => void;
  /** It is the chart linked to a live room (liveroom/phone/RoomChart): under the
   *  room's tabs, with no bar of its own. The founder, 2026-12-27, of linked
   *  charts only: the clock "to the right [of] the ticker and badge", one figure
   *  at the top right (LinkedFigure), and "room to make the chart taller". */
  inRoom?: boolean;
}

export function PhoneTokenPage({ token, ...rest }: PhoneTokenPageProps) {
  // A page that takes another's place is there at once, with no frame of what
  // is under both.
  const [host, setHost] = useState<HTMLElement | null>(() => (rest.open ? document.body : null));
  useEffect(() => setHost(document.body), []);
  if (!host) return null;
  return createPortal(
    <Tv2TokenProvider value={token}>
      <Page {...rest} />
    </Tv2TokenProvider>,
    host
  );
}

function Page({ favoriteKey, open, onLink, onClose, onLeave = onClose, inRoom = false }: Omit<PhoneTokenPageProps, "token">) {
  const boardLaunch = useTv2Launch();
  const boardMint = boardLaunch.mint.includes(":") ? boardLaunch.mint.slice(boardLaunch.mint.indexOf(":") + 1) : boardLaunch.mint;
  const stock = useMemo(() => stockTokenFor(boardLaunch.chain, boardMint), [boardLaunch.chain, boardMint]);
  // A registry stock comes off the board with no price and no market cap of
  // its own (the Stocks list is a fixture's). The venue it trades on has its
  // price, and the app already reads that venue for the portfolio: its mark
  // fills them in here (founder, 2026-12-23: "Every token has a known market
  // cap ... We have access to all the needed info"). Its picture is its
  // company's logo, wherever the page was opened from. Everything below reads
  // `launch`, so the header, the buy screen and the thesis drawer all get it.
  const stockMark = useStockMark(stock);
  const launch = useMemo(
    () =>
      stock
        ? {
            ...boardLaunch,
            imageUrl: companyFor(stock.chain, stock.address)?.logo ?? boardLaunch.imageUrl,
            priceUsd: stockMark?.priceUsd ?? boardLaunch.priceUsd,
            marketCapUsd: stockMark?.marketCapUsd ?? boardLaunch.marketCapUsd,
            change24h: stockMark?.change24hPct ?? boardLaunch.change24h,
          }
        : boardLaunch,
    [boardLaunch, stock, stockMark]
  );
  const d = useTv2Display();
  // The address the token's own routes know it by. A boosted pair off the
  // DEX rail arrives as `chain:address`; the routes take the bare address.
  const mint = launch.mint.includes(":") ? launch.mint.slice(launch.mint.indexOf(":") + 1) : launch.mint;
  const favKey = favoriteKey ?? launch.mint;
  const favorites = useLocalFavorites();
  const starred = favorites.has(favKey);
  const chain = launch.chain in DEX_CHAIN_META ? (launch.chain as DexChain) : null;
  // What "this" is when somebody asks Max about it.
  const looking = useMemo(() => ({ coin: { chain: launch.chain, address: mint, symbol: launch.ticker.replace(/^\$/, "") } }), [launch.chain, launch.ticker, mint]);

  const [range, setRange] = useState<RangeKey>("1h");
  const rangeBefore = useRef<RangeKey | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sheet, setSheet] = useState<"displays" | "indicators" | "drawings" | "candles" | null>(null);
  const [tool, setTool] = useState<DrawingKind | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<TokenTab>("holders");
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
  // The chart's order drawer that is open: Limit order, TP / SL, or the choice
  // between them.
  const [orderSheet, setOrderSheet] = useState<OrderKind | "choose" | null>(null);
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
  // What the buy screen's "Add TP/SL" has set before anything of the token is
  // held: the gains wanted on the trade about to be made. They are set as it
  // lands, and gone with the screen if it never does.
  const [planned, setPlanned] = useState<ExitLevels>(NO_EXITS);
  const closePad = useCallback(() => {
    setPad(null);
    setPlanned(NO_EXITS);
  }, []);
  const [quickOpen, setQuickOpen] = useState(false);
  const [done, setDone] = useState<TradeDone | null>(null);
  // WHAT THE PAGE WAS OPENED WITH: the board row's price and market cap (a
  // marked stock's are its venue's), as they stood when it opened.
  const capAtOpen = launch.marketCapUsd > 0 ? launch.marketCapUsd : null;
  const priceAtOpen = launch.priceUsd > 0 ? launch.priceUsd : null;
  // A token that did not launch on Sigma reads its candles from the board's
  // market feed, under the board's own name for its chain.
  const marketChain = d.isSigma ? null : launch.chain === "bnb" ? "bsc" : (launch.chain ?? null);
  // Each window in the candle size its reader picked, where this token can be
  // drawn in it (candleSizes): a launch from its own trades, an outside token
  // from the market feed.
  const prefs = useChartPrefs(mint);
  const pickedSize = prefs.sizes[range] ?? null;
  const bornAt = useMemo(() => {
    const at = launch.launchedAt ? Date.parse(launch.launchedAt) : NaN;
    return Number.isFinite(at) ? at : null;
  }, [launch.launchedAt]);
  const ageMs = bornAt !== null ? Math.max(0, Date.now() - bornAt) : null;
  const chart = usePhoneTokenChart(mint, range, capAtOpen, marketChain, priceAtOpen, { picked: pickedSize, bornAt });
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
  // A practice run walks every step and sends nothing: always on a sample
  // token, and in development on any token when it was asked for (`madeUp`).
  // With the Demo switch on, so is a token Sigma has no market for: one from
  // outside, or a stock, whose real buys are off then. Their slide could only
  // answer that they can't be traded (usePhoneTrade). Everything else about
  // such a token stays real, a thesis posted from its tabs too.
  // ⚠️ A token launched on Sigma is bought and sold for real, Demo or not.
  const demoOn = useDemoMode();
  const [practiceRun] = useState(practiceOn);
  const madeUp = practiceRun || demoToken;
  const practice = madeUp || (demoOn && (stock !== null || marketChain !== null));
  // What the practice run itself holds in this token: what it has bought on
  // this run and not sold. Sell shows only with something held, as on a real
  // run (usePhoneTrade.practiceTrade has the founder's words).
  const pretend = usePracticePosition(mint, priceNow, practice);
  const trade = practice ? practiceTrade(liveTrade, pretend.heldUsd) : liveTrade;
  const quick = useQuickBuy();
  // The account's recorded position in this asset, for its average entry: a
  // Sigma launch's trades, and what was bought and sold for dollars. A demo
  // token has none, nor one from outside that cannot be bought here yet.
  // After a real trade the page names it, so the records' answer and the
  // trade are counted once between them (phoneTradeMath.entryAfterTrade).
  const recorded = usePositionEntry({
    chain: stock ? stock.chain : boardLaunch.chain === "robinhood" ? "robinhood" : "solana",
    address: boardMint,
    outside: stock === null && liveTrade.inDollars,
    enabled: (d.isSigma || stock !== null || marketChain === "solana") && liveTrade.kind !== "demo",
    sig: done && done.id && done.id !== PRACTICE_ID ? done.id : null,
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
      setSoldEntry(landed.side === "sell" ? entry : null);
      if (practice) pretend.fill(landed.side, landed.usd);
      setDone(landed);
    },
    [heldEntry, practice, pretend]
  );
  const sellEntry = soldEntry ?? (devPreview("tradeDone") === "sell" && priceNow != null ? priceNow * PRACTICE_SALE_ENTRY : null);
  // The token, as the four tabs know it (tabToken.ts).
  const token = useMemo<TabToken>(
    () =>
      demoToken
        ? { kind: "demo", chain: marketChain ?? "solana", address: mint }
        : stock
          ? { kind: "stock", chain: marketChain ?? stock.chain, address: stock.address }
          : marketChain === null
            ? { kind: "launch", chain: launch.chain === "robinhood" ? "robinhood" : "solana", address: mint }
            : { kind: "outside", chain: marketChain, address: mint },
    [demoToken, stock, marketChain, mint, launch.chain]
  );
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
  const drawnCandles = chart.points?.length ?? 0;
  const moveWindow =
    chartMove == null ? "24h" : chart.range && chart.candle ? moveName(chart.range, chart.candle, drawnCandles, ageMs) : shownSpec.label.toLowerCase();
  // The size on the button: the one just picked, and what came where that was
  // another (a pick this token turned out not to have two candles of).
  const candleSize =
    chart.range === range && chart.candle && !chart.loading ? chart.candle : drawnSize(range, pickedSize, ageMs, marketChain === null);
  const pickCandle = (size: CandleSize) => {
    const to = windowOf(size, range, ageMs);
    if (to === null) return;
    prefs.pickSize(to, size);
    if (to !== range) setRange(to);
  };
  // The levels the reader has set for this token on the target chart (with a
  // thesis or without one): where they would sell and where they would buy
  // back. Drawn on the chart in its own unit, market cap, in grey, under the
  // names the founder gave them there ("Target sell", "Target buy").
  const kept = useTokenTargets(mint);
  // The orders set from the chart's own buttons (the clock and the target):
  // limit orders, and a take profit and a stop loss. Kept in the browser and
  // drawn as levels beside the targets (orderMath.ts says what is behind them).
  // On a practice run they are kept for the visit, and filled by nobody
  // (PRACTICE_FILL_MS).
  const ordersOn = ORDERS_PREVIEW || practice;
  const chartHeight = useChartHeight(inRoom);
  const orders = useTokenOrders(mint, practice);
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
  // A practice run fills its limit order (PRACTICE_FILL_MS), and forgets a
  // filled one once it holds nothing.
  const practiceWaits = practice ? limitOrders.find((o) => o.filledAt == null) : undefined;
  const practiceHeld = practice ? limitOrders.find((o) => o.filledAt != null) : undefined;
  const heldNow = trade.heldUsd;
  const holds = heldNow != null && heldNow > 0;
  // The buy screen's TP / SL is the chart's own once something is held, or a pair
  // is kept. Before that it is planned with the trade.
  const planning = pad === "buy" && !holds && !takeProfit && !stopLoss;
  const plannedAt = (gain: number | null | undefined) => (gain != null && priceNow != null ? gainLevel(priceNow, gain) : null);
  const gainAt = (order: TokenOrder | null) => (order && priceNow != null ? gainOf(gainBase(holds ? ownEntry : null, priceNow), order.priceUsd) : null);
  // Each sells the whole position. A level that is not named was not moved and
  // stays as it is kept; null forgets it.
  const setPair = ({ takeProfit: tp, stopLoss: sl }: ExitLevels) => {
    if (tp === null) orders.clear("take-profit");
    else if (tp !== undefined) orders.place({ kind: "take-profit", priceUsd: tp, usd: null, pct: null });
    if (sl === null) orders.clear("stop-loss");
    else if (sl !== undefined) orders.place({ kind: "stop-loss", priceUsd: sl, usd: null, pct: null });
  };
  // A trade made here has landed. What was planned with it is set; a sale that
  // leaves nothing takes the pair with it.
  const settle = (landed: TradeDone) => {
    if (landed.side === "buy" && planning) setPair({ takeProfit: plannedAt(planned.takeProfit) ?? undefined, stopLoss: plannedAt(planned.stopLoss) ?? undefined });
    if (landed.side === "sell" && heldNow != null && heldNow - landed.usd < 0.01) setPair({ takeProfit: null, stopLoss: null });
    closePad();
    land(landed);
  };
  const buying = useQuickBuying(trade, quick.maxSlippagePct, settle);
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
            cap,
            priceNow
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
    const perp = shown === "long" || shown === "short";
    if (shown === "sell" || perp || shown === "seeded") {
      const usd = perp ? 500 : 100;
      const side = shown === "sell" ? "sell" : "buy";
      setDone({ side, usd, id: "", diamonds: tradeDiamonds(side, usd) });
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
      else if (pad) closePad();
      else if (quickOpen) setQuickOpen(false);
      else if (tool) setTool(null);
      else if (expanded) setExpanded(false);
      else if (sharing) setSharing(false);
      else if (holder) closeHolder();
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, tool, expanded, done, pad, closePad, quickOpen, holder, closeHolder, sharing]);

  // Once the big price has scrolled under the token row, that row carries
  // the market cap and the move (the reference's scrolled state).
  useEffect(() => {
    const root = scroller.current;
    const target = priceRow.current ?? hero.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(([entry]) => setPinned(!entry.isIntersecting), {
      root,
      rootMargin: `-${inRoom ? ROOM_HEAD : 111}px 0px 0px 0px`,
    });
    io.observe(target);
    return () => io.disconnect();
  }, [inRoom]);

  const showTab = useCallback((next: TokenTab, jump: boolean) => {
    setTab(next);
    const root = scroller.current;
    if (!root) return;
    const top = restAt(root, hero.current, inRoom ? ROOM_HEAD : undefined);
    // A tab's list starts at the top of the list, not wherever the last
    // one was left; a jump from the tools also pins the tabs.
    if (jump || root.scrollTop > top) root.scrollTo({ top });
  }, [inRoom]);

  const share = useCallback(() => shareLink(`${d.ticker} on Sigma`, tokenHref(launch.mint)), [d.ticker, launch.mint]);

  const copyAddress = useCallback(async () => {
    if (!(await copyText(mint))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }, [mint]);

  const title = launch.ticker.replace(/^\$/, "");
  // What a thesis on this token is about: a registry stock, a Sigma launch, or
  // any other token there is (founder, 2026-12-24: "You can put a thesis
  // market on any trade or any token on any chain we service"), by the key the
  // server finds it under (lib/thesis/assets). A demo token's is only drawn:
  // nothing about one is ever sent.
  const tokenAsset = useMemo<PromptAsset>(() => {
    if (stock) return stockBuyTrade(stock, "phone").asset;
    const named = { assetClass: "MEME", name: launch.name || title, ticker: `$${title}`, imageUrl: launch.imageUrl ?? null, chain } as const;
    if (token.kind === "demo") return { ...named, key: mint };
    if (token.kind === "outside") {
      return { ...named, key: `${token.chain}:${token.address}` };
    }
    const asset = launchBuyTrade({
      mint,
      ticker: launch.ticker,
      chain: launch.chain === "robinhood" ? "robinhood" : "solana",
      id: "phone",
    }).asset;
    return { ...asset, imageUrl: launch.imageUrl ?? null };
  }, [stock, token, title, chain, mint, launch.name, launch.ticker, launch.chain, launch.imageUrl]);
  // Development only: `?tradeDone=long` and `=short` draw the sheet as a perps
  // fill fills it (the perps page is where a real one will come from): its
  // side, its leverage, and the take profit the order went out with.
  const perpPreview = useMemo<PromptFill | null>(() => {
    const shown = devPreview("tradeDone");
    if (shown !== "long" && shown !== "short") return null;
    const long = shown === "long";
    const entryUsd = priceAtOpen ?? 1;
    return {
      venue: "hl-testnet",
      oid: 0,
      coin: title.toUpperCase(),
      side: long ? "LONG" : "SHORT",
      entryUsd,
      sizeUsd: 500,
      leverage: long ? 10 : 5,
      takeProfitUsd: entryUsd * (long ? 1.2 : 0.85),
    };
  }, [title, priceAtOpen]);
  const doneAsset: PromptAsset = perpPreview
    ? { assetClass: "PERP", key: perpPreview.coin, name: launch.name, ticker: `${perpPreview.coin}-PERP`, imageUrl: launch.imageUrl ?? null, chain: null }
    : tokenAsset;
  const holderCount = launch.holders > 0 ? ` (${countCompact(launch.holders)})` : "";
  const tabs: { key: TokenTab; label: string }[] = [
    { key: "holders", label: `Holders${holderCount}` },
    { key: "thesis", label: "Thesis" },
    { key: "activity", label: "Activity" },
    { key: "about", label: "About" },
  ];

  const chartProps = {
    points: chart.loading && !chart.points ? null : chart.points,
    history: chart.history,
    candles: prefs.candles,
    spanMs: chart.range && chart.candle ? chartSpan(chart.range, chart.candle, drawnCandles, ageMs) : shownSpec.ms,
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
  // The chain it trades on stands on the picture's corner, and nowhere else
  // on the page (lib/marketTokens/chainSign has the founder's rule).
  const sign = chainSign({ chain, ticker: title, assetClass: stock ? "STOCK" : null });
  const logo = (
    <div className={s.logo}>
      <div className={s.logoTile}>
        {launch.imageUrl ? (
          <ArtImg src={launch.imageUrl} />
        ) : (
          <span className={s.logoBlank}>{title.slice(0, 1).toUpperCase()}</span>
        )}
      </div>
      <ChainCorner chain={sign} size={18} />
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
  const openOrderSheet = (which: OrderKind | "choose") => {
    if (priceNow == null) toast("No price for this token yet");
    else setOrderSheet(which);
  };
  // THE CHART'S ORDERS (OrderMenu). The clock's look is the founder's, 2026-12-23:
  // "reconfigure the look of that icon to match the icons on that eyeline to the
  // left of the maxx AI orb" (an ALARM clock, by their word once the plain one
  // stood there; it also keeps it apart from the tools' own clock face, Activity).
  // For where it stands today: ORDERS_PREVIEW.
  const ordersSet = { limit: limitOrders.length > 0, tpsl: takeProfit !== null || stopLoss !== null };
  const candleButton = <CandleButton size={candleSize} onOpen={() => setSheet("candles")} />;
  // The token page's range row: the candle button, the four windows, the chart
  // type, Toggle displays and the expanded chart. The holder drawer's is the
  // same row without the button (`own` false): that chart is about their
  // trades, and is drawn in the size the page is.
  const pageRanges = (own: boolean) => (
    <div className={cn(s.ranges, own && s.rangesLed)}>
      {own ? candleButton : null}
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
  // A target is set on this page's own chart screen, with a line to slide laid
  // over it: after a trade, and for a market on a thesis that has none.
  const targetPad: TargetPad = (ask) => (
    <TargetChart
      {...ask}
      head={chartHead(ask.onClose, "Close")}
      ranges={targetRanges}
      chart={chartProps}
      onOpened={targetOpened}
      onGone={targetGone}
    />
  );
  const padLogo = launch.imageUrl ? (
    // A round coin logo is enlarged to cover its rounded-square tile: token
    // art is never a circle inside a square (ui/ArtImg).
    <ArtImg src={launch.imageUrl} />
  ) : (
    <span className={t.padLogoBlank}>{title.slice(0, 1).toUpperCase()}</span>
  );
  const padPlate = <ChainCorner chain={sign} size={18} />;
  // Seeding a market is the buy screen again, in its seed mode: after a trade,
  // and on any thesis in the list.
  const seedPad: SeedPad = ({ onClose: closeSeed, confirm }) => (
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
  );
  const tokenTabs = useTokenTabs({
    tab,
    token,
    asset: tokenAsset,
    open,
    onLink,
    priceNow,
    capNow: cap,
    priceAtOpen,
    capAtOpen,
    art: logo,
    copied,
    onCopy: () => void copyAddress(),
    onShareToken: () => void share(),
    practice: madeUp,
    quick,
    cash: trade.availableUsd,
    clock: ordersOn ? <OrderClock set={ordersSet} onOpen={() => openOrderSheet("choose")} /> : null,
    marketOrders: ORDERS_PREVIEW,
    onHolder: (who) => {
      setHolderShow(null);
      setHolder({ who, at: Date.now(), cap });
    },
    onTheses: () => showTab("thesis", true),
    onClose: onLeave,
    renderBuy: ({ market, confirm }, close) => (
      <BuyKeypad
        side="buy"
        trade={trade}
        title={title}
        logo={padLogo}
        plate={padPlate}
        capUsd={cap}
        priceUsd={priceNow ?? 0}
        move={move}
        onClose={close}
        onDone={() => {}}
        market={{ question: market.question, sides: market.sides, min: 1, max: MARKET_MAX_USD, amounts: [5, 25, 100, 500], confirm }}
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
  });
  const exitsDrawer =
    orderSheet === "tpsl" && priceNow != null ? (
      <TakeProfitStopDrawer
        priceNow={priceNow}
        capNow={cap}
        heldUsd={heldNow}
        entryUsd={ownEntry}
        drawn={orderLines.exit}
        onDrawn={(on) => setOrderLine("exit", on)}
        takeProfit={planning ? plannedAt(planned.takeProfit) : (takeProfit?.priceUsd ?? null)}
        stopLoss={planning ? plannedAt(planned.stopLoss) : (stopLoss?.priceUsd ?? null)}
        onSave={(levels, gains) => (planning ? setPlanned({ ...planned, ...gains }) : setPair(levels))}
        onCancel={() => {
          if (planning) setPlanned(NO_EXITS);
          else setPair({ takeProfit: null, stopLoss: null });
          setOrderSheet(null);
          toast("TP / SL cancelled");
        }}
        onClose={() => setOrderSheet(null)}
      />
    ) : null;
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
      {sheet === "candles" ? (
        <CandleSheet size={candleSize} can={(size) => windowOf(size, range, ageMs) !== null} onPick={pickCandle} onClose={() => setSheet(null)} />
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
      {orderSheet === "limit" && priceNow != null ? (
        <LimitOrderDrawer
          priceNow={priceNow}
          capNow={cap}
          unit={orderUnit}
          onUnit={setOrderUnit}
          heldUsd={heldNow}
          entryUsd={ownEntry}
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
            // Only a practice run has a filled order to sell today, and its
            // sale sends nothing. A real one's is the order system's to make.
            if (!practice || priceNow == null) return;
            const worth = (order.usd ?? 0) * (priceNow / order.priceUsd);
            const sold = await trade.sell({ usd: Math.min(worth, trade.heldUsd ?? worth) });
            if (sold.status !== "done") return;
            orders.cancel(order.id);
            setOrderSheet(null);
            settle(sold.done);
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
      {pad ? null : exitsDrawer}
      {quickOpen && !pad && !done ? <QuickTrades trade={trade} buying={buying} onClose={() => setQuickOpen(false)} /> : null}
      {pad && !done ? (
        <>
          <BuyKeypad
            side={pad}
            trade={trade}
            title={title}
            logo={padLogo}
            plate={padPlate}
            capUsd={cap}
            priceUsd={priceNow ?? 0}
            move={move}
            onClose={closePad}
            onDone={settle}
            exits={
              ordersOn
                ? {
                    words: planning
                      ? exitWords(planned.takeProfit ?? null, planned.stopLoss ?? null)
                      : exitWords(gainAt(takeProfit), gainAt(stopLoss)),
                    open: () => openOrderSheet("tpsl"),
                  }
                : undefined
            }
          />
          {exitsDrawer ? <div className={s.overPad}>{exitsDrawer}</div> : null}
        </>
      ) : null}
      {done ? (
        <TradeDoneScreen
          done={done}
          title={title}
          asset={doneAsset}
          imageUrl={launch.imageUrl ?? null}
          // Every thesis can have a market: a launch under its mint, a stock
          // and any other token under its `chain:address`, a perp under
          // `perp:<COIN>` (the keys /api/launchpad/[mint]/thesis-markets takes).
          marketMint={doneAsset.assetClass === "PERP" ? `perp:${doneAsset.key}` : doneAsset.key}
          perp={perpPreview}
          // The real-money look: a $100 seed and the diamonds it earns.
          seededAs={devPreview("tradeDone") === "seeded" ? SEEDED_PREVIEW : undefined}
          thesesFrom={thesesUrl(token)}
          priceNow={priceNow}
          capNow={cap}
          targetPad={targetPad}
          // The "Auto sell" switch has nothing behind it yet: shown while it
          // is being designed, never in a production build (TargetChart.tsx).
          autoSellPreview={process.env.NODE_ENV === "development"}
          // A target set from either door is kept for this token.
          savedTargets={kept.targets}
          onTarget={(next, kind) => (next ? kept.save(next) : kept.clear(kind))}
          // A sale's entry is the one kept as it landed (see `land`).
          entryUsd={
            done.side === "sell" ? sellEntry : entryAfterTrade({ side: done.side, usd: done.usd, priceNow, recorded: recordedNow })
          }
          practice={practice}
          seedPad={seedPad}
          onClose={() => setDone(null)}
        />
      ) : null}
      {filled ? <OrderFilled key={filled.id} words={fillWords(filled, title, limitLevel(filled.priceUsd))} onGone={filledGone} /> : null}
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
        <button
          type="button"
          className={s.buy}
          aria-label={quick.on && buying.busy === null ? `Buy ${dollars(quick.amountUsd)}` : undefined}
          aria-busy={buying.busy !== null}
          onClick={() => (quick.on ? buying.tap(quick.amountUsd) : setPad("buy"))}
        >
          {buying.busy === null ? "Buy" : "Buying…"}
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
            {/* The reader's own orders: not on a holder's chart. */}
            {ordersOn && !holder ? <OrderButtons set={ordersSet} onPick={openOrderSheet} /> : null}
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
          <div className={s.expFoot}>{buyBar}</div>
        </div>
        {sheets}
      </div>
    );
  }

  if (open?.kind === "page" || open?.kind === "seed") return tokenTabs.sheets;

  return (
    <div className={cn(s.root, open && s.rootStill, inRoom && s.rootRoom)} role="dialog" aria-modal={!inRoom} aria-label={`${d.ticker} token`}>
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
                    onClick={() => favorites.toggle(favKey)}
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
              <div className={s.titleRow}>
                <span className={s.title}>{title}</span>
                {d.isSigma ? <SigmaMark size={18} /> : null}
                {inRoom ? <OpenMarket small onOpen={tokenTabs.openMarket} /> : null}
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
            {inRoom ? (
              <LinkedFigure cap={cap} price={priceNow} move={move} moveWindow={moveWindow} />
            ) : (
              <div className={cn(s.pinned, pinned && s.pinnedOn)} aria-hidden={!pinned}>
                <div className={s.pinnedCap}>{cap != null ? `${usdCompact(cap, 1)} MC` : "—"}</div>
                <div className={cn(s.pinnedMove, tone(move))}>
                  <Tri n={move} />
                  {pctAbs(move)}
                </div>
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
              {statButton(false)}
            </div>
          )}
          <div className={s.chart}>
            <TokenChart {...chartProps} height={chartHeight} tool={null} editable={false} />
            {notesLine}
          </div>
          <div className={s.handle} aria-hidden="true" />
        </section>

        <div className={s.bar2}>
          {pageRanges(true)}
          <div className={s.tabs} role="tablist">
            {tabs.map((t) => {
              // The open tab, where there is something to set: a tap opens it.
              const set = t.key === tab ? tokenTabs.filterOn(t.key) : undefined;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={t.key === tab}
                  aria-haspopup={set !== undefined ? "dialog" : undefined}
                  className={cn(s.tab, t.key === tab && s.tabOn)}
                  onClick={() => (set !== undefined ? tokenTabs.openFilter(t.key) : showTab(t.key, false))}
                >
                  {t.label}
                  {set !== undefined ? <FilterGlyph on={set} /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className={s.tabHeld}>{tokenTabs.body}</div>
      </div>

      {tab === "about" && pinned && !holder ? (
        <button type="button" className={x.toTop} aria-label="Back to the top" onClick={() => scroller.current?.scrollTo({ top: 0, behavior: "smooth" })}>
          <ArrowUp size={19} strokeWidth={2.4} />
        </button>
      ) : null}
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
          perShare={token.kind === "stock"}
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
          perShare={token.kind === "stock"}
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
      {tokenTabs.sheets}
    </div>
  );
}
