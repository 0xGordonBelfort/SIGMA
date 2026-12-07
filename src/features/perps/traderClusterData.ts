// REAL TRADER CLUSTERS for the perps chart's left-edge tags: where the most
// active traders in a market entered, set their stops and would be
// liquidated, worked out from the venue's PUBLIC data (founder, 2026-12-07,
// asked which traders the tags should be drawn from: "The data source can
// stay Hyperliquid's top traders underneath"). This file is the arithmetic
// only, pure, so it can be checked on its own: traderClusterSource.ts does
// the asking, on the server.
//
// WHOSE TRADERS: the venue publishes its traders ordered by the volume they
// traded in the last thirty days, and every account's open positions and
// orders are public. The clusters are read from the first TRADERS of that
// list. They are that market's most active traders. They are NOT Sigma's
// users, and nothing on screen may say they are: the tags say "traders", as
// Pump.fun's do, and the menu's row says whose they are without naming a
// venue. No address, name or single account's figures ever reach a browser:
// the route sends counts and sums only.
import type { TraderCluster } from "@/features/max-ai/standalone/traderClusters";

/** How many of the most active traders are read, and how many of those with
 *  an open position are also asked for their stop orders. THE VENUE'S BUDGET
 *  decides both: it allows 1,200 of its request weight a minute to one
 *  address, the market list's own reads use about 660 of it
 *  (api/perps/universe), a position read weighs 2 and an order list 20. A
 *  hundred positions, ten order lists and the market prices are 420, once
 *  every ten minutes. */
export const TRADERS = 100;
export const STOP_TRADERS = 10;

export interface TraderPosition {
  trader: string;
  coin: string;
  entry: number;
  /** The position's notional, in US dollars. */
  usd: number;
  /** Where it would be liquidated, when the venue gives a price. */
  liq: number | null;
  /** In the market's own unit, unsigned. */
  size: number;
}

export interface TraderStop {
  trader: string;
  coin: string;
  price: number;
  usd: number;
}

/** Everything read in one pass, and the real market's price for each coin. */
export interface TraderBook {
  at: number;
  traders: number;
  positions: TraderPosition[];
  stops: TraderStop[];
  marks: Record<string, number>;
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : Number.NaN;
};
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The traders' addresses from the START of the venue's leaderboard file, in
 *  the file's own order (thirty-day volume, largest first). The file is some
 *  forty megabytes, so only its first bytes are fetched and the text ends
 *  mid-row: every complete row is read and the cut one is dropped. Nothing
 *  usable: an empty list, never a guess. */
export function parseLeaderboardHead(text: string, max: number = TRADERS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /"ethAddress"\s*:\s*"(0x[0-9a-fA-F]{40})"/g;
  let m: RegExpExecArray | null;
  while (out.length < max && (m = re.exec(text)) !== null) {
    const a = m[1].toLowerCase();
    if (seen.has(a)) continue;
    seen.add(a);
    out.push(a);
  }
  return out;
}

/** The real market's price for every coin, from the venue's market list and
 *  its contexts (two arrays in the same order). Anything else: none. */
export function marksFromMeta(meta: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(meta) || meta.length < 2) return out;
  const universe = (meta[0] as { universe?: unknown } | null)?.universe;
  const ctxs = meta[1];
  if (!Array.isArray(universe) || !Array.isArray(ctxs)) return out;
  for (let i = 0; i < universe.length && i < ctxs.length; i += 1) {
    const name = (universe[i] as { name?: unknown } | null)?.name;
    const mark = num((ctxs[i] as { markPx?: unknown } | null)?.markPx);
    if (typeof name === "string" && mark > 0) out[name] = mark;
  }
  return out;
}

/** Which traders are asked for their stop orders: those with an open
 *  position, the ones holding the FEWEST markets first (an account in two
 *  markets is far likelier to have placed a stop than a market maker in
 *  forty), the larger account first among equals. */
export function stopCandidates(positions: readonly TraderPosition[], most: number = STOP_TRADERS): string[] {
  const held = new Map<string, { markets: number; usd: number }>();
  for (const p of positions) {
    const h = held.get(p.trader) ?? { markets: 0, usd: 0 };
    h.markets += 1;
    h.usd += p.usd;
    held.set(p.trader, h);
  }
  return [...held.entries()]
    .sort((a, b) => a[1].markets - b[1].markets || b[1].usd - a[1].usd)
    .slice(0, most)
    .map(([trader]) => trader);
}

/** One trader's open positions, from the venue's account state. Anything
 *  that is not exactly the documented shape is left out. */
export function positionsFromState(trader: string, state: unknown): TraderPosition[] {
  if (!ADDRESS.test(trader)) return [];
  const rows = (state as { assetPositions?: unknown } | null)?.assetPositions;
  if (!Array.isArray(rows)) return [];
  const out: TraderPosition[] = [];
  for (const row of rows) {
    const p = (row as { position?: Record<string, unknown> } | null)?.position;
    if (!p || typeof p.coin !== "string") continue;
    const size = Math.abs(num(p.szi));
    const entry = num(p.entryPx);
    const usd = Math.abs(num(p.positionValue));
    if (!(size > 0) || !(entry > 0) || !(usd > 0)) continue;
    const liq = num(p.liquidationPx);
    out.push({ trader: trader.toLowerCase(), coin: p.coin, entry, usd, liq: liq > 0 ? liq : null, size });
  }
  return out;
}

/** One trader's STOP orders, from the venue's open-order list: trigger
 *  orders of a stop type that only reduce a position. A stop placed on the
 *  whole position carries no size of its own; it takes the position's. */
export function stopsFromOrders(trader: string, orders: unknown, positions: readonly TraderPosition[]): TraderStop[] {
  if (!ADDRESS.test(trader) || !Array.isArray(orders)) return [];
  const own = new Map<string, TraderPosition>();
  for (const p of positions) if (p.trader === trader.toLowerCase()) own.set(p.coin, p);
  const out: TraderStop[] = [];
  for (const row of orders) {
    const o = row as Record<string, unknown> | null;
    if (!o || o.isTrigger !== true || o.reduceOnly !== true || typeof o.coin !== "string") continue;
    if (typeof o.orderType !== "string" || !/^stop/i.test(o.orderType)) continue;
    const price = num(o.triggerPx);
    if (!(price > 0)) continue;
    let size = num(o.sz);
    if (!(size > 0)) size = num(o.origSz);
    if (!(size > 0)) size = own.get(o.coin)?.size ?? Number.NaN;
    if (!(size > 0)) continue;
    out.push({ trader: trader.toLowerCase(), coin: o.coin, price, usd: size * price });
  }
  return out;
}

export interface Level {
  price: number;
  traders: number;
  usd: number;
}

/** How close two prices are to be one cluster: within this share of the
 *  cluster's lowest price. */
export const CLUSTER_BAND = 0.003;

/** Prices gathered into clusters: sorted, each one joining the cluster below
 *  it when it is within CLUSTER_BAND of that cluster's lowest price. A
 *  cluster's price is its dollar-weighted mean, its traders are counted
 *  once each, its size is the sum. */
export function clusterLevels(items: readonly { trader: string; price: number; usd: number }[], band: number = CLUSTER_BAND): Level[] {
  const sorted = items.filter((i) => i.price > 0 && i.usd > 0).slice().sort((a, b) => a.price - b.price);
  const out: Level[] = [];
  let anchor = 0;
  let weighted = 0;
  let usd = 0;
  let who = new Set<string>();
  const close = () => {
    if (usd > 0) out.push({ price: weighted / usd, traders: who.size, usd });
  };
  for (const it of sorted) {
    if (usd > 0 && it.price <= anchor * (1 + band)) {
      weighted += it.price * it.usd;
      usd += it.usd;
      who.add(it.trader);
      continue;
    }
    close();
    anchor = it.price;
    weighted = it.price * it.usd;
    usd = it.usd;
    who = new Set([it.trader]);
  }
  close();
  return out;
}

/** How far from the price a cluster may sit and still be offered (as a share
 *  of the price), and how many of each kind are: the ones with the most
 *  traders, then the largest. */
const WINDOW = { entry: 0.1, sl: 0.1, liq: 0.15 } as const;
const MOST = { entry: 3, sl: 2, liq: 2 } as const;

const pick = (levels: Level[], mark: number, window: number, most: number): Level[] =>
  levels
    .filter((l) => Math.abs(l.price - mark) <= mark * window)
    .sort((a, b) => b.traders - a.traders || b.usd - a.usd)
    .slice(0, most);

/** The clusters for one market, on the REAL market's prices: entries, stops
 *  and liquidation prices near `mark`, highest price first. Nothing without
 *  a price for the market. */
export function traderClustersFor(coin: string, book: Pick<TraderBook, "positions" | "stops">, mark: number): TraderCluster[] {
  if (!(mark > 0)) return [];
  const here = book.positions.filter((p) => p.coin === coin);
  const entries = pick(clusterLevels(here.map((p) => ({ trader: p.trader, price: p.entry, usd: p.usd }))), mark, WINDOW.entry, MOST.entry);
  const liqs = pick(
    clusterLevels(here.filter((p) => p.liq != null).map((p) => ({ trader: p.trader, price: p.liq as number, usd: p.usd }))),
    mark,
    WINDOW.liq,
    MOST.liq
  );
  const stops = pick(clusterLevels(book.stops.filter((s) => s.coin === coin)), mark, WINDOW.sl, MOST.sl);
  const as = (kind: TraderCluster["kind"]) => (l: Level): TraderCluster => ({ kind, price: l.price, traders: l.traders, usd: l.usd });
  return [...entries.map(as("entry")), ...stops.map(as("sl")), ...liqs.map(as("liq"))].sort((a, b) => b.price - a.price);
}

/** Clusters read on the real market's prices, placed on a chart that draws
 *  another network's (the test network's candles sit a little off the real
 *  market's): every price by the ratio of the two marks, as the liquidation
 *  map is placed (liquidationChart.ts). Sizes and counts are not touched. A
 *  missing mark: nothing, never a guess. */
export function placeTraderClusters(list: readonly TraderCluster[], realMark: number, chartMark: number): TraderCluster[] {
  if (!(realMark > 0) || !(chartMark > 0)) return [];
  const k = chartMark / realMark;
  return list.map((c) => ({ ...c, price: c.price * k }));
}

/** What the route answers with, and nothing else. */
export interface TraderClustersResponse {
  /** When the traders were read (ms), or null before the first read ends. */
  at: number | null;
  /** The real market's price the clusters were read against. */
  mark: number | null;
  /** How many traders were read. */
  traders: number;
  clusters: TraderCluster[];
  /** A read is under way and there is nothing to show yet: ask again. */
  pending: boolean;
}

const COIN = /^[A-Za-z0-9]{1,16}$/;
/** A market's name as the route accepts it: a main-venue coin. (A builder
 *  venue's "dex:NAME" markets are not in an account's default state.) */
export function parseClusterCoin(raw: string | null): string | null {
  return raw != null && COIN.test(raw) ? raw : null;
}
