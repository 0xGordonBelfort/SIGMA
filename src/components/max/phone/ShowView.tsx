"use client";

// What he brings up while he answers: a chart with its figures, a few to choose from, what his
// wallet holds, or what waits for its price there. Founder, 2027-01-01: "Maxx ai should be able to
// pull up metrics and charts if needed."
//
// The chart is the token page's own, in its four windows, and goes on moving as that one does. A tap
// on it opens the whole of it over him.

import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import c from "@/components/rewards/phone/controls.module.css";
import s from "@/components/rewards/phone/rewards.module.css";
import { Tri } from "@/components/token/phone/pageParts";
import p from "@/components/token/phone/phoneToken.module.css";
import { RANGES, movePct, pctAbs, usdCompact3, usdPrice, type ChartPoint, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import { practiceOn } from "@/components/token/phone/practice";
import { perpUsdText } from "@/components/token/phone/targetPick";
import { TokenChart, type ChartShow } from "@/components/token/phone/TokenChart";
import { usePhoneTokenChart } from "@/components/token/phone/usePhoneTokenChart";
import { axisPrice } from "@/features/perps/phone/perpMath";
import { usePhonePerpChart } from "@/features/perps/phone/usePhonePerpChart";
import { useLivePrice } from "@/features/perps/useLivePrice";
import { APP_LABEL, APP_LOGO } from "@/lib/connected-apps/providers";
import { chartSpan, moveName, type ChartWindow } from "@/lib/marketTokens/candleSizes";
import type { ModelCard, Show, Shown } from "@/lib/max/agent/types";
import { cn } from "@/lib/utils";
import { chartOn, collectionOf } from "./chartOn";
import { CoinArt } from "./CoinArt";
import { CoinRow, Holding, Waiting } from "./CoinRow";
import m from "./max.module.css";
import { shortUsd } from "./turn";

const FloorShow = dynamic(() => import("./SampleFloor").then((x) => x.FloorShow), { ssr: false, loading: () => <section className={cn(m.card, m.showWait)} aria-hidden="true" /> });

/** Only the line: what else a chart can show is for the whole of it. */
const BARE: ChartShow = { buys: false, sells: false, volume: false, indicators: false, drawings: false, avgEntry: false };
const NONE: readonly never[] = [];
const nothing = () => {};
const OWN_SIZES = { picked: null, bornAt: null };
const NO_SIZES = {};
/** As tall as the chart in a holder's drawer. */
const TALL = 156;
/** There is room for one or two prices beside so low a chart, and those are whole. */
const axisText = (usd: number, step: number): string => axisPrice(usd, usd >= 1_000 && step >= 1 ? 1 : step);
/** How often a perp's price is written anew. */
const PRICE_EVERY_MS = 400;
/** As many of what is held, or waits, as are shown at once. */
const FEW = 4;

/** What there is to draw of one, from whichever source it is read. */
export interface Drawn {
  points: ChartPoint[] | null;
  history?: ChartPoint[] | null;
  range: RangeKey;
  onRange: (range: RangeKey) => void;
  spanMs: number;
  live: boolean;
  /** What the move is over: "past hour". */
  named: string;
  /** As they stand now. */
  priceUsd: number | null;
  capUsd: number | null;
  /** How its price is written. */
  price?: (usd: number) => string;
  /** The line counts in price, and not in market cap. */
  inPrice?: boolean;
}

function Move({ pct, over }: { pct: number | null; over?: string }) {
  if (pct === null || !Number.isFinite(pct)) return null;
  return (
    <span className={cn(m.gain, pct < 0 ? c.bad : c.good)}>
      <Tri n={pct} />
      {pctAbs(pct)}
      {over ? <i className={m.over24}>{over}</i> : null}
    </span>
  );
}

function Figures({ of }: { of: readonly { name: string; value: string }[] }) {
  if (of.length === 0) return null;
  return (
    <dl className={m.figures} style={{ gridTemplateColumns: `repeat(${of.length % 3 === 0 || of.length > 4 ? 3 : of.length === 1 ? 1 : 2}, minmax(0, 1fr))` }}>
      {of.map((f) => (
        <div key={f.name}>
          <dt>{f.name}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Its name on the left, and what it costs on the right. */
function ShowHead({ of, art, right, onOpen }: { of: Shown; art: ReactNode; right: ReactNode; onOpen: (() => void) | null }) {
  const inside = (
    <>
      {art}
      <span className={m.showWords}>
        <span className="block truncate">{of.name}</span>
        <small className="block truncate">{of.symbol}</small>
      </span>
      <span className={s.sheetRight}>{right}</span>
    </>
  );
  return onOpen ? (
    <button type="button" className={cn(m.cardHead, m.cardDoor)} aria-label={`Open ${of.name}`} onClick={onOpen}>
      {inside}
    </button>
  ) : (
    <div className={m.cardHead}>{inside}</div>
  );
}

/** A touch that only tapped the chart opens the whole of it. One that was held, or moved along it,
 *  was reading it (TokenChart). */
function useTap(onTap: (() => void) | null) {
  const down = useRef<{ at: number; x: number; y: number } | null>(null);
  return {
    onPointerDownCapture: (e: PointerEvent) => void (down.current = { at: e.timeStamp, x: e.clientX, y: e.clientY }),
    onPointerUpCapture: (e: PointerEvent) => {
      const from = down.current;
      down.current = null;
      if (from && onTap && e.timeStamp - from.at < 260 && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8) onTap();
    },
  };
}

export function ChartCard({ of, art, drawn, onOpen }: { of: Shown; art: ReactNode; drawn: Drawn; onOpen: (() => void) | null }) {
  const { points, range, price = usdPrice } = drawn;
  const moved = points ? movePct(points) : null;
  const tap = useTap(onOpen);
  const cap = drawn.capUsd === null ? [] : [{ name: "Market cap", value: usdCompact3(drawn.capUsd) }];
  return (
    <section className={m.card} aria-label={`${of.name}, chart`}>
      <ShowHead
        of={of}
        art={art}
        onOpen={onOpen}
        right={
          <>
            {drawn.priceUsd === null ? "—" : price(drawn.priceUsd)}
            <Move pct={moved ?? of.dayPct} over={moved === null ? "24h" : drawn.named} />
          </>
        }
      />
      <div className={m.showChart} {...tap}>
        <TokenChart
          points={points}
          history={drawn.history}
          candles={false}
          spanMs={drawn.spanMs}
          live={drawn.live}
          emptyText="No price history yet"
          height={TALL}
          show={BARE}
          indicators={NONE}
          trades={NONE}
          avgEntry={null}
          drawings={NONE}
          tool={null}
          onDrawn={nothing}
          editable={false}
          selected={null}
          onSelect={nothing}
          axisText={drawn.inPrice ? axisText : undefined}
          tagText={drawn.inPrice ? price : undefined}
        />
      </div>
      <div className={m.windows}>
        {RANGES.map((r) => (
          <button key={r.key} type="button" className={cn(p.range, r.key === range && p.rangeOn)} aria-pressed={r.key === range} onClick={() => drawn.onRange(r.key)}>
            {r.label}
            {r.key === "live" ? <span className={p.liveDot} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
      <Figures of={[...cap, ...of.facts]} />
    </section>
  );
}

interface One {
  of: Shown;
  window: ChartWindow;
  onOpen: (() => void) | null;
}

/** A token's or a stock's: read as its own page reads it. */
function CoinShow({ of, window, onOpen }: One) {
  const [range, setRange] = useState<RangeKey>(window);
  // With no market cap known its line counts in price.
  const inPrice = of.capUsd === null;
  const opened = of.capUsd ?? of.priceUsd;
  const chart = usePhoneTokenChart(of.address, range, opened, of.launch ? null : of.chain === "bnb" ? "bsc" : of.chain, of.priceUsd, OWN_SIZES);
  const now = (chart.today && !chart.today.sample ? chart.today.value : null) ?? opened;
  const many = chart.points?.length ?? 0;
  const shown = chart.range ?? range;
  const drawn: Drawn = {
    points: chart.loading && !chart.points ? null : chart.points,
    history: chart.history,
    range,
    onRange: setRange,
    spanMs: chart.candle ? chartSpan(shown, chart.candle, many, null) : (RANGES.find((r) => r.key === shown) ?? RANGES[1]).ms,
    live: range === "live" && chart.range === "live",
    named: chart.candle ? moveName(shown, chart.candle, many, null) : "24h",
    priceUsd: of.priceUsd !== null && opened && now !== null ? of.priceUsd * (now / opened) : of.priceUsd,
    capUsd: inPrice ? null : now,
    inPrice,
  };
  return <ChartCard of={of} art={<CoinArt on={chartOn(of)} size={40} />} drawn={drawn} onOpen={onOpen} />;
}

/** A perp's. */
function PerpShow({ of, window, onOpen }: One) {
  const feed = useLivePrice(of.address, "mainnet", PRICE_EVERY_MS);
  const priceUsd = feed.price.mid ?? feed.ctx?.markPx ?? of.priceUsd;
  const chart = usePhonePerpChart(of.address, priceUsd, NO_SIZES, window);
  const drawn: Drawn = {
    ...chart,
    onRange: chart.setRange,
    live: chart.range === "live" && chart.shown === "live",
    priceUsd,
    capUsd: of.capUsd !== null && of.priceUsd && priceUsd ? of.capUsd * (priceUsd / of.priceUsd) : of.capUsd,
    price: perpUsdText,
    inPrice: true,
  };
  return <ChartCard of={of} art={<CoinArt on={chartOn(of)} size={40} />} drawn={drawn} onOpen={onOpen} />;
}

/** A collection's: nothing is sold on from hand to hand yet, so there is no chart to it. */
function CollectionShow({ of, onOpen }: Omit<One, "window">) {
  return (
    <section className={m.card} aria-label={of.name}>
      <ShowHead
        of={of}
        art={<CoinArt on={chartOn(of)} collection={of.address} size={40} />}
        onOpen={onOpen}
        right={
          of.priceUsd === null ? null : (
            <>
              {usdPrice(of.priceUsd)}
              <Move pct={of.dayPct} over="24h" />
            </>
          )
        }
      />
      <Figures of={of.facts} />
    </section>
  );
}

function ListShow({ of, onChart, onCollection }: { of: readonly Shown[]; onChart: (on: ChartOf) => void; onCollection: (slug: string) => void }) {
  return (
    <section className={cn(m.card, m.list)} aria-label="What he found">
      {of.map((one) => {
        const collection = collectionOf(one);
        return (
          <CoinRow
            key={`${one.chain}:${one.address}`}
            on={chartOn(one)}
            collection={collection}
            name={one.name}
            under={one.capUsd === null ? one.symbol : `${one.symbol} · ${usdCompact3(one.capUsd)}`}
            right={
              <span className={s.sheetRight}>
                {one.priceUsd === null ? "—" : one.chain === "perp" ? perpUsdText(one.priceUsd) : usdPrice(one.priceUsd)}
                <Move pct={one.dayPct} />
              </span>
            }
            onChart={onChart}
            onCollection={onCollection}
          />
        );
      })}
    </section>
  );
}

/** The first few, and the rest on a tap. */
function Some({ rows }: { rows: readonly ReactNode[] }) {
  const [every, setEvery] = useState(false);
  return (
    <>
      {every ? rows : rows.slice(0, FEW)}
      {rows.length > FEW && !every ? (
        <button type="button" className={m.showAll} onClick={() => setEvery(true)}>
          Show all {rows.length}
        </button>
      ) : null}
    </>
  );
}

function WalletShow({ card, onChart, onCollection }: { card: ModelCard; onChart: (on: ChartOf) => void; onCollection: (slug: string) => void }) {
  const { wallet, model } = card;
  if (!wallet) return null;
  const logo = APP_LOGO[model];
  const gains = wallet.held.flatMap((h) => (h.gainUsd === null ? [] : [h.gainUsd]));
  const gain = gains.reduce((n, g) => n + g, 0);
  const rows = [...wallet.held.map((h) => <Holding key={`${h.chain}:${h.address}`} held={h} onChart={onChart} />), ...wallet.waits.map((w) => <Waiting key={w.id} waits={w} onChart={onChart} onCollection={onCollection} />)];
  return (
    <section className={m.card} aria-label={`${APP_LABEL[model]} wallet`}>
      <div className={m.cardHead}>
        <span className={cn(m.cardArt, m.cardModel)} aria-hidden="true">
          <Image src={logo.src} alt="" width={logo.w} height={logo.h} unoptimized />
        </span>
        <span className={m.showWords}>
          <span className="block truncate">{APP_LABEL[model]} wallet</span>
          {wallet.cashUsd === null ? null : <small className="block truncate">{shortUsd(wallet.cashUsd)} free to trade</small>}
        </span>
        <span className={s.sheetRight}>
          {wallet.usd === null ? "—" : shortUsd(wallet.usd)}
          {gains.length ? <span className={cn(m.gain, gain < 0 ? c.bad : c.good)}>{`${gain < 0 ? "-" : "+"}${shortUsd(Math.abs(gain))}`}</span> : null}
        </span>
      </div>
      <div className={m.list}>
        <Some rows={rows} />
      </div>
    </section>
  );
}

export function ShowView({ show, onChart, onCollection }: { show: Show; onChart: (on: ChartOf) => void; onCollection: (slug: string) => void }) {
  if (show.what === "wallet") return <WalletShow card={show.card} onChart={onChart} onCollection={onCollection} />;
  if (show.what === "list") return <ListShow of={show.of} onChart={onChart} onCollection={onCollection} />;
  if (show.what === "orders")
    return (
      <section className={cn(m.card, m.list)} aria-label="Waiting for their price">
        <Some rows={show.of.map((w) => <Waiting key={w.id} waits={w} onChart={onChart} onCollection={onCollection} />)} />
      </section>
    );
  const { of, window } = show;
  const slug = collectionOf(of);
  if (slug) {
    const open = () => onCollection(slug);
    return practiceOn() ? <FloorShow of={of} window={window} onOpen={open} /> : <CollectionShow of={of} onOpen={open} />;
  }
  const on = chartOn(of);
  const open = on.marketMint ? () => onChart(on) : null;
  return of.chain === "perp" ? <PerpShow of={of} window={window} onOpen={open} /> : <CoinShow of={of} window={window} onOpen={open} />;
}
