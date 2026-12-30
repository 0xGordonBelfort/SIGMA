"use client";

// One position of somebody's: the chart of what it is on with their trades on it, what it has
// made, a card of it to share, and the trades themselves. Founder, 2026-12-30, with FOMO's own for
// reference: "what it would look like if you clicked on one of their positions ... one of their
// perp positions. And it has the ability to share that position to the timeline."
//
// It is the holder's drawer of a token page (token/phone/HolderDrawer), over any page.
//
// What somebody put down for a perp is nobody else's to see (founder, 2026-12-26): no margin, no
// percent of it, and no liquidation price, which gives it away.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Activity, ChevronDown, ChevronRight, ChevronUp, Share } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { warmDoor } from "@/components/post/phone/door";
import { tokenFor } from "@/components/post/phone/tokenFor";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { DisplaysSheet } from "@/components/token/phone/ChartSheets";
import h from "@/components/token/phone/holderDrawer.module.css";
import { cardDate, fillWhen, windowFor, type HolderPosition } from "@/components/token/phone/holderPosition";
import { CandlesIcon, MarksIcon } from "@/components/token/phone/pageParts";
import { PositionShare } from "@/components/token/phone/PositionShare";
import k from "@/components/token/phone/phoneToken.module.css";
import { pctAbs, RANGES, usdCompact, usdFull, usdPrice, type ChartPoint, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { signedFull } from "@/components/token/phone/tabMath";
import { perpUsdText } from "@/components/token/phone/targetPick";
import { TokenChart, type ChartShow, type TradeMark } from "@/components/token/phone/TokenChart";
import { useChartPrefs } from "@/components/token/phone/useChartPrefs";
import { usePhoneTokenChart } from "@/components/token/phone/usePhoneTokenChart";
import { tradeKindOf } from "@/components/token/phone/usePhoneTrade";
import { useStockMark, type StockMarkView } from "@/components/token/phone/useStockMark";
import { Avatar } from "@/components/ui/Avatar";
import { usePerpUniverse } from "@/features/perps/hooks";
import { SideChip } from "@/features/perps/phone/PerpParts";
import { axisPrice } from "@/features/perps/phone/perpMath";
import { usePhonePerpChart } from "@/features/perps/phone/usePhonePerpChart";
import { useLivePrice } from "@/features/perps/useLivePrice";
import { chartSpan } from "@/lib/marketTokens/candleSizes";
import { companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";
import { cn } from "@/lib/utils";
import type { Position, Trade } from "./book";
import { cardOf } from "./chartOf";
import { usePortalRoot } from "./layerRoot";
import { openChart } from "./openPerson";
import type { Reader } from "./PersonDrawer";
import p from "./personDrawer.module.css";
import { closedPosition, fillsOf, heldPosition, perpPosition, tradesOf } from "./positionView";
import { PostPosition, type PostedCard } from "./PostPosition";
import { TheirBook } from "./TheirBook";
import type { PersonHead } from "./types";
import { usePerson } from "./usePerson";
import { useSheet } from "./useSheet";
import { useVisitor } from "./useVisitor";

const nothing = () => {};

interface Of {
  person: PersonHead;
  me: Reader;
  position: Position;
  open: boolean;
  /** Its own trades, oldest first. */
  trades: readonly Trade[];
}

export function PositionDrawer({
  username,
  me,
  position,
  open,
  onPerson,
  onClose,
}: {
  username: string;
  me: Reader;
  position: Position;
  open: boolean;
  onPerson: () => void;
  onClose: () => void;
}) {
  const { person, missing, failed, again } = usePerson(username);
  const own = username.toLowerCase() === me.username.toLowerCase();
  const { sheet, leaving, close, grip } = useSheet(onClose);
  const perp = !!position.perp;
  useEffect(() => warmDoor(perp), [perp]);
  return (
    <>
      <div className={cn(h.scrim, leaving && h.scrimLeaving)} onClick={close} aria-hidden="true" />
      <div ref={sheet} className={cn(h.sheet, leaving && h.leaving)} role="dialog" aria-modal="true" aria-label={`@${username}'s position in ${position.on.ticker}`}>
        <div className={p.lift} onClick={close} aria-hidden="true" />
        <div className={p.panel}>
          <div className={h.cap} {...grip} />
          <div className={h.who}>
            <button type="button" className={h.person} aria-label={`@${username}'s profile`} onClick={onPerson}>
              <Avatar src={person ? person.avatarUrl : own ? me.avatarUrl : null} alt={username} size={32} />
              <span className={h.personName}>{person?.displayName ?? username}</span>
              {person?.badges?.length ? (
                <span className="ml-1.5 flex-none">
                  <BadgeRow badges={person.badges} size={16} max={1} />
                </span>
              ) : null}
              <ChevronRight size={16} strokeWidth={2.6} className={h.chev} aria-hidden="true" />
            </button>
            {person && !own ? <Follow person={person} /> : null}
          </div>
          {person ? (
            <TheirBook person={person}>
              {(book, trades) => {
                const of: Of = { person, me, position, open, trades: book.data ? tradesOf(position, open, book.data, trades) : [] };
                return perp ? <PerpPosition key={of.trades.length} {...of} /> : <CoinPosition key={of.trades.length} {...of} />;
              }}
            </TheirBook>
          ) : failed || missing ? (
            <ReadAgain onAgain={again} />
          ) : (
            <WaitingRows />
          )}
        </div>
      </div>
      <div className={cn(p.go, leaving && h.leaving)}>
        <button type="button" onClick={() => openChart(position.on)}>
          {perp ? "Trade" : "Buy"} {position.on.ticker}
        </button>
      </div>
    </>
  );
}

function Follow({ person }: { person: PersonHead }) {
  const { following, busy, follow } = useVisitor(person, true, nothing);
  return (
    <button type="button" className={cn(h.follow, following && h.following)} aria-pressed={following} disabled={busy} onClick={() => void follow(!following)}>
      {following ? "Following" : "Follow"}
    </button>
  );
}

/** What a chart of either kind hands to the one that is drawn. */
interface Seen {
  points: ChartPoint[] | null;
  history: ChartPoint[] | null;
  spanMs: number;
  range: RangeKey;
  setRange: (next: RangeKey) => void;
  /** The window its candles are of. */
  shown: RangeKey;
  prefs: ReturnType<typeof useChartPrefs>;
  priceUsd: number | null;
  capUsd: number | null;
  position: HolderPosition;
  /** The figure the coin's row carries. */
  figure: ReactNode;
  image: string | null;
}

// ── a coin, a stock ──

function CoinPosition(of: Of) {
  const demo = useDemoMode();
  const { every, loaded, failed } = useWorkspaceTokens();
  const [found, setFound] = useState<ReturnType<typeof tokenFor> | undefined>(undefined);
  const { on } = of.position;
  useEffect(() => {
    if (found === undefined && (loaded || failed)) setFound(tokenFor(cardOf(on).card, every, demo));
  }, [found, loaded, failed, on, every, demo]);
  const launch = found?.launch ?? null;
  const mint = launch ? launch.mint.slice(launch.mint.indexOf(":") + 1) : "";
  const stock = useMemo(() => (launch ? stockTokenFor(launch.chain, mint) : null), [launch, mint]);
  const mark = useStockMark(stock);
  if (found === null) return <Drawn of={of} seen={null} />;
  if (!launch) return <Drawn of={of} seen={undefined} />;
  return <CoinSeen key={mark ? "marked" : "bare"} of={of} found={found!} mint={mint} stock={stock} mark={mark} />;
}

function CoinSeen({
  of,
  found,
  mint,
  stock,
  mark,
}: {
  of: Of;
  found: NonNullable<ReturnType<typeof tokenFor>>;
  mint: string;
  stock: ReturnType<typeof stockTokenFor>;
  mark: StockMarkView | null;
}) {
  const { launch, opts } = found;
  const { position, open, trades } = of;
  const [{ capAtOpen, priceAtOpen }] = useState(() => {
    const cap = mark?.marketCapUsd ?? launch.marketCapUsd;
    const price = mark?.priceUsd ?? launch.priceUsd;
    return { capAtOpen: cap > 0 ? cap : null, priceAtOpen: price > 0 ? price : null };
  });
  const [range, setRange] = useState<RangeKey>(() => windowFor(trades[0]?.at ?? position.at, Date.now()) ?? "1h");
  const prefs = useChartPrefs(mint);
  const bornAt = useMemo(() => {
    const at = launch.launchedAt ? Date.parse(launch.launchedAt) : NaN;
    return Number.isFinite(at) ? at : null;
  }, [launch.launchedAt]);
  const chart = usePhoneTokenChart(
    mint,
    range,
    capAtOpen,
    opts?.aggregated ? (launch.chain === "bnb" ? "bsc" : (launch.chain ?? null)) : null,
    priceAtOpen,
    { picked: prefs.sizes[range] ?? null, bornAt }
  );
  // As on the token's own page: a made-up line never sets a real coin's price.
  const madeUp = useMemo(() => tradeKindOf(stock, { mint: launch.mint, chain: launch.chain }) === "demo", [stock, launch.mint, launch.chain]);
  const end = chart.today && (!chart.today.sample || madeUp) ? chart.today.value : null;
  const cap = capAtOpen !== null ? (end ?? capAtOpen) : null;
  const price = priceAtOpen !== null && capAtOpen !== null && cap !== null ? priceAtOpen * (cap / capAtOpen) : priceAtOpen;
  const seen: Seen = {
    points: chart.loading && !chart.points ? null : chart.points,
    history: chart.history,
    spanMs:
      chart.range && chart.candle
        ? chartSpan(chart.range, chart.candle, chart.points?.length ?? 0, bornAt !== null ? Math.max(0, Date.now() - bornAt) : null)
        : RANGES.find((r) => r.key === range)!.ms,
    range,
    setRange,
    shown: chart.range ?? range,
    prefs,
    priceUsd: price,
    capUsd: cap,
    position: open ? heldPosition(position, cap, price) : closedPosition(position, trades.filter((t) => t.side === "buy"), cap, price),
    figure: stock ? (
      usdPrice(price)
    ) : (
      <>
        {usdCompact(cap, 1)} <small>MC</small>
      </>
    ),
    image: (stock ? companyFor(stock.chain, stock.address)?.logo : null) ?? position.on.imageUrl ?? launch.imageUrl ?? null,
  };
  return <Drawn of={of} seen={seen} perShare={stock !== null} />;
}

// ── a perp ──

function PerpPosition(of: Of) {
  const { position, open } = of;
  const coin = (position.on.marketMint ?? position.on.ticker).replace(/^perp:/, "");
  const { markets } = usePerpUniverse();
  const market = markets.find((m) => m.coin === coin);
  const live = useLivePrice(coin, "mainnet", 1_000);
  const price = live.price.mid ?? live.ctx?.markPx ?? market?.markPx ?? null;
  const prefs = useChartPrefs(`perp:${coin}`);
  const chart = usePhonePerpChart(coin, price, prefs.sizes);
  const seen: Seen = {
    points: chart.points,
    history: chart.history,
    spanMs: chart.spanMs,
    range: chart.range,
    setRange: chart.setRange,
    shown: chart.shown,
    prefs,
    priceUsd: price,
    capUsd: null,
    position: perpPosition(position, open, price),
    figure: usdPrice(price),
    image: position.on.imageUrl,
  };
  return <Drawn of={of} seen={seen} perShare />;
}

// ── what is drawn of it ──

const SHOWN: Partial<ChartShow> = { buys: true, sells: true, avgEntry: true, drawings: false };
const tone = (n: number | null) => (n === null ? h.flat : n >= 0 ? h.up : h.down);

/** `seen` is undefined while its token is looked up, and null where it has no page. */
function Drawn({ of, seen, perShare = false }: { of: Of; seen: Seen | null | undefined; perShare?: boolean }) {
  const { person, me, position, open, trades } = of;
  const { on, perp } = position;
  const [list, setList] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [posting, setPosting] = useState<PostedCard | null>(null);
  const root = usePortalRoot();
  // With no chart to be had, its figures are the row's own.
  const stands = seen?.position ?? (perp ? perpPosition(position, open, null) : open ? heldPosition(position, null, null) : closedPosition(position, [], null, null));
  const fills = useMemo(() => fillsOf(trades, seen?.capUsd ?? null, seen?.priceUsd ?? null), [trades, seen?.capUsd, seen?.priceUsd]);
  const points = seen?.points ?? null;
  const from = points && points.length > 1 ? points[0].c : null;
  const move = from && points ? (points[points.length - 1].c / from - 1) * 100 : null;
  const cost = perp ? "Size" : "Invested";
  const entry = perShare ? (stands.entryUsd !== null ? usdPrice(stands.entryUsd) : null) : stands.entryCapUsd !== null ? `${usdCompact(stands.entryCapUsd, 1)} MC` : null;
  const pct = stands.gainPct;
  const name = `@${person.username}`;
  return (
    <>
      <button type="button" className={p.on} aria-label={`Open the ${on.ticker} chart`} onClick={() => openChart(on)}>
        <ThesisAssetArt name={on.name} ticker={on.ticker} imageUrl={seen?.image ?? on.imageUrl} chain={on.chain} assetClass={on.assetClass} size={48} plate={19} radius={11} />
        <span className={p.onWords}>
          <span className={p.onName}>
            <span>{on.ticker}</span>
            <ChevronRight size={16} strokeWidth={2.6} aria-hidden="true" />
          </span>
          <span className={p.state}>
            {open ? <i aria-hidden="true" /> : null}
            {open ? "Open" : "Closed"}
          </span>
        </span>
        {seen ? (
          <span className={p.onRight}>
            <span className={cn(p.onFigure, "block")}>{seen.figure}</span>
            <span className={cn(p.onMove, "block", tone(move))}>{move !== null ? <Move pct={move} /> : null}</span>
          </span>
        ) : null}
      </button>

      {seen ? (
        <Chart seen={seen} trades={trades} short={perp?.side === "short"} entry={open ? (perShare && !perp ? stands.entryCapUsd : perp ? stands.entryUsd : stands.entryCapUsd) : null} perp={!!perp} />
      ) : (
        <div className={p.chartWait} />
      )}

      <div className={h.card}>
        <div className={h.pos}>
          {perp ? (
            <div className={p.side}>
              <SideChip side={perp.side} leverage={perp.leverage} />
            </div>
          ) : null}
          <div className={h.posTop}>
            <div>
              <div className={h.posValue}>{usdFull(position.valueUsd)}</div>
              <div className={h.posSub}>
                {open
                  ? (position.amount ?? (perp && position.valueUsd !== null && seen?.priceUsd ? `${coins(position.valueUsd / seen.priceUsd)} ${on.ticker}` : on.ticker))
                  : perp
                    ? "Closed at"
                    : "Sold for"}
              </div>
            </div>
            <div className={h.posRight}>
              <div className={cn(h.posValue, tone(stands.gainUsd))}>{stands.gainUsd === null ? "\u2014" : signedFull(stands.gainUsd)}</div>
              <div className={h.posSub}>{pct !== null ? <Move pct={pct} /> : "\u2014"}</div>
            </div>
          </div>
          <div className={h.posRule} aria-hidden="true" />
          <div className={h.posFoot}>
            <span>
              <em>{cost}</em>
              {usdFull(stands.investedUsd)}
            </span>
            <span>
              {entry !== null ? (
                <>
                  <em>Avg. entry</em>
                  {entry}
                </>
              ) : open ? null : (
                <>
                  <em>Closed</em>
                  {cardDate(position.at).replace(/, \d{4}$/, "")}
                </>
              )}
            </span>
          </div>
        </div>
        {stands.gainUsd !== null ? (
          <button type="button" className={h.share} aria-haspopup="dialog" onClick={() => setSharing(true)}>
            <Share size={16} strokeWidth={2.4} aria-hidden="true" />
            Share
          </button>
        ) : null}
      </div>

      {trades.length > 0 ? (
        <>
          <div className={h.txHead}>
            <button type="button" className={h.txCount} aria-expanded={list} onClick={() => setList((v) => !v)}>
              {trades.length} transaction{trades.length === 1 ? "" : "s"}
              {list ? <ChevronUp size={18} strokeWidth={2.4} /> : <ChevronDown size={18} strokeWidth={2.4} />}
            </button>
          </div>
          {list ? (
            <ul className={h.txList}>
              {[...trades].reverse().map((t) => (
                <Row key={t.key} trade={t} perShare={perShare} />
              ))}
            </ul>
          ) : null}
        </>
      ) : null}

      {sharing
        ? createPortal(
            <PositionShare
              name={name}
              avatarUrl={person.avatarUrl}
              ticker={on.ticker}
              tokenName={on.name}
              tokenImage={seen?.image ?? on.imageUrl}
              position={stands}
              capUsd={seen?.capUsd ?? null}
              priceUsd={seen?.priceUsd ?? null}
              perShare={perShare}
              fills={fills}
              points={points ?? []}
              link={`${window.location.origin}/profile/${encodeURIComponent(person.username)}`}
              linkTakesLook={false}
              cost={cost}
              closedAt={open ? undefined : position.at}
              still={!!perp || fills.some((f) => f.ratio === null)}
              onTimeline={(picture) => setPosting({ picture, name, ticker: on.ticker })}
              onClose={() => setSharing(false)}
            />,
            root
          )
        : null}
      {posting
        ? createPortal(
            <PostPosition
              card={posting}
              me={me}
              onPosted={() => {
                setPosting(null);
                setSharing(false);
              }}
              onClose={() => setPosting(null)}
            />,
            root
          )
        : null}
    </>
  );
}

const coins = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 4 });

function Move({ pct }: { pct: number }) {
  return (
    <span className={pct >= 0 ? h.up : h.down}>
      <span aria-hidden="true">{pct >= 0 ? "\u25B2" : "\u25BC"}</span> {pctAbs(pct)}
    </span>
  );
}

function Row({ trade, perShare }: { trade: Trade; perShare: boolean }) {
  const buy = trade.side === "buy";
  const word = trade.perp ? (buy ? "Opened" : "Closed") : buy ? "Bought" : "Sold";
  return (
    <li className={h.tx}>
      <div className={h.txTop}>
        <span className={buy ? h.up : h.down}>{word}</span>
        <span>{usdFull(trade.usd)}</span>
      </div>
      <div className={h.txSub}>
        <span>{fillWhen(trade.at)}</span>
        <span>{!perShare && trade.capUsd !== null ? `at ${usdCompact(trade.capUsd, 1)} MC` : ""}</span>
      </div>
    </li>
  );
}

function Chart({ seen, trades, short, entry, perp }: { seen: Seen; trades: readonly Trade[]; short: boolean; entry: number | null; perp: boolean }) {
  const { prefs } = seen;
  const [show, setShow] = useState<ChartShow>(() => ({ ...prefs.show, ...SHOWN }));
  const [sheet, setSheet] = useState(false);
  const root = usePortalRoot();
  // A short is opened by selling, and closed by buying it back.
  const marks = useMemo<TradeMark[]>(() => trades.map((t) => ({ t: t.at, side: short ? (t.side === "buy" ? "sell" : "buy") : t.side })), [trades, short]);
  return (
    <>
      <div className={h.chart} style={{ marginTop: 0 }}>
        <TokenChart
          points={seen.points}
          history={seen.history}
          candles={prefs.candles}
          spanMs={seen.spanMs}
          live={seen.range === "live" && seen.shown === "live"}
          emptyText="No price history yet"
          height={156}
          show={show}
          indicators={prefs.indicators}
          trades={marks}
          avgEntry={entry}
          drawings={[]}
          tool={null}
          onDrawn={nothing}
          editable={false}
          selected={null}
          onSelect={nothing}
          levels={[]}
          lettered
          {...(perp ? { axisText: axisPrice, tagText: perpUsdText } : {})}
        />
      </div>
      <div className={h.ranges}>
        <div className={k.ranges}>
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={cn(k.range, r.key === seen.range && k.rangeOn)} aria-pressed={r.key === seen.range} onClick={() => seen.setRange(r.key)}>
              {r.label}
              {r.key === "live" ? <span className={k.liveDot} aria-hidden="true" /> : null}
            </button>
          ))}
          <span className={k.divider} aria-hidden="true" />
          <button type="button" className={k.chartTool} aria-label={prefs.candles ? "Show line chart" : "Show candlestick chart"} onClick={() => prefs.setCandles(!prefs.candles)}>
            {prefs.candles ? <Activity size={19} strokeWidth={2.4} color="#4ade80" /> : <CandlesIcon />}
          </button>
          <button type="button" className={k.chartTool} aria-label="Toggle displays" aria-haspopup="dialog" onClick={() => setSheet(true)}>
            <MarksIcon />
          </button>
        </div>
      </div>
      {sheet
        ? createPortal(<DisplaysSheet show={show} onToggle={(key) => setShow((was) => ({ ...was, [key]: !was[key] }))} onClose={() => setSheet(false)} />, root)
        : null}
    </>
  );
}
