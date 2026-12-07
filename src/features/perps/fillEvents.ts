// A PERPS FILL, as the page hears of it (founder, 2026-12-07: "Every fill
// earns diamonds … The post-trade prompt widget fires on every fill").
//
// WHERE A FILL IS KNOWN FOR CERTAIN: the venue's own list of the account's
// fills (`userFills`), which both account sources already read and hand the
// page as `account.fills` (hl/exec.ts mapAccount). Nothing here listens to a
// button press, a send's reply or a position changing: an order that was
// sent may rest, be refused or fill in pieces, and only the venue's row says
// what traded. So a fill event is the venue's NEW rows of one order, in one
// read.
//
// Pure: no clock, no storage, no network. fillEvents.check.ts runs it;
// useFillEvents.ts is the thin hook that feeds it the account.

/** One row of `account.fills`. The last four are absent from an account
 *  state built before the read carried them. */
export interface AccountFill {
  coin: string;
  side: "buy" | "sell";
  price: number;
  /** In coin, never negative. */
  size: number;
  /** The venue's time of the trade, ms. */
  at: number;
  builderFee?: number | null;
  /** The venue's id of this one trade: unique per row. */
  tid?: number;
  /** The order the row belongs to: an order filled in pieces has several rows. */
  oid?: number;
  /** The venue's own wording of what the row did ("Open Long", "Close Short",
   *  "Long > Short", "Liquidated Cross Long", "Buy", …). */
  dir?: string;
  /** The position's signed size (in coin) before this row. */
  startPosition?: number;
}

/** What a fill did to the position. */
export type FillEffect = "open" | "close" | "flip";

export interface PerpsFillEvent {
  /** Stable for the same venue rows, so a list keyed on it never repeats. */
  id: string;
  coin: string;
  side: "buy" | "sell";
  /** The position's side this fill is about: the one it opened, added to or
   *  flipped INTO, or the one it closed. Null when the rows do not say what
   *  the position was (see AccountFill). */
  position: "long" | "short" | null;
  effect: FillEffect | null;
  /** Coin traded across the rows. */
  size: number;
  /** Size-weighted average price. */
  price: number;
  /** Dollars traded: the sum of price × size over the rows. With leverage
   *  this is the position's size, not the margin behind it. */
  notionalUsd: number;
  /** The latest row's time, ms. */
  at: number;
  /** How many venue rows this event stands for. */
  rows: number;
}

/** What the watcher remembers between reads. `seen: null` = no list has been
 *  read for this account yet, so the next one is history, not news. */
export interface FillWatch {
  user: string | null;
  seen: ReadonlySet<string> | null;
}
export const NO_FILL_WATCH: FillWatch = { user: null, seen: null };

/** The ids kept: far more than a read's rows (the page holds the eight
 *  newest), so a row can never drop out of memory and read as new again. */
const SEEN_MAX = 400;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A row's identity: the venue's trade id, or (a state without one) the row's
 *  own figures. */
export function fillKey(f: AccountFill): string {
  return finite(f.tid) ? `t${f.tid}` : `r${f.coin}|${f.side}|${f.price}|${f.size}|${f.at}`;
}

/** A perps market's row. The venue lists an account's spot trades in the same
 *  reply ("PURR/USDC", "@107"); those are not perps fills. */
const isPerpRow = (f: AccountFill) => !f.coin.includes("/") && !f.coin.startsWith("@");

/** A close the venue made, not the trader: a liquidation, an auto-deleverage
 *  or a market's settlement. Nobody chose it, so it is not announced. */
export const isForcedFill = (f: Pick<AccountFill, "dir">) => /liquidat|deleverag|settle/i.test(f.dir ?? "");

const usable = (f: AccountFill) =>
  typeof f.coin === "string" &&
  f.coin !== "" &&
  (f.side === "buy" || f.side === "sell") &&
  finite(f.price) &&
  f.price > 0 &&
  finite(f.size) &&
  f.size > 0 &&
  finite(f.at);

/** What the rows of one order did, from the position before the first of
 *  them and the coin they moved. Null when a row carries no position. */
function effectOf(rows: readonly AccountFill[], side: "buy" | "sell", size: number) {
  const starts = rows.map((f) => f.startPosition);
  if (!starts.every(finite)) return { effect: null, position: null } as const;
  // The position before the FIRST of them, whatever order the rows came in:
  // every row of a buy raises the position, so the first is the lowest start
  // (and the highest for a sell). Rows of one order often share a timestamp.
  const start = side === "buy" ? Math.min(...starts) : Math.max(...starts);
  const delta = side === "buy" ? size : -size;
  // Sizes are decimal strings at the venue; a hair of float is not a flip.
  const dust = Math.max(Math.abs(start), size) * 1e-9;
  if (Math.abs(start) <= dust || Math.sign(start) === Math.sign(delta)) {
    return { effect: "open", position: side === "buy" ? "long" : "short" } as const;
  }
  if (size <= Math.abs(start) + dust) {
    return { effect: "close", position: start > 0 ? "long" : "short" } as const;
  }
  return { effect: "flip", position: side === "buy" ? "long" : "short" } as const;
}

/** The rows of one order, as one event. Rows must be non-empty, of one market
 *  and one side (one order's are). */
function toEvent(rows: readonly AccountFill[]): PerpsFillEvent {
  const ordered = [...rows].sort((a, b) => a.at - b.at || (a.tid ?? 0) - (b.tid ?? 0));
  const { coin, side } = ordered[0];
  const size = ordered.reduce((s, f) => s + f.size, 0);
  const notionalUsd = ordered.reduce((s, f) => s + f.price * f.size, 0);
  return {
    id: ordered.map(fillKey).join("+"),
    coin,
    side,
    ...effectOf(ordered, side, size),
    size,
    price: notionalUsd / size,
    notionalUsd,
    at: ordered[ordered.length - 1].at,
    rows: ordered.length,
  };
}

/** One read of the account's fills against what was seen before: the events
 *  that are NEW, oldest first, and what to remember.
 *
 *  - No account, or no list: nothing new, nothing forgotten (a failed read
 *    must not turn the next good one into news, or into history).
 *  - The first list for an account is history: it sets the baseline and
 *    announces nothing, so a page load never replays old fills.
 *  - Another account (a switch, a sign-out and in) starts over.
 *  - New rows are grouped by their order: one order filled across three
 *    price levels is one event, and a resting order's later pieces are a
 *    later event.
 *  - A spot row, a forced close and a row with no usable figures are
 *    remembered and never announced. */
export function watchFills(
  prev: FillWatch,
  user: string | null | undefined,
  fills: readonly AccountFill[] | null | undefined
): { watch: FillWatch; events: PerpsFillEvent[] } {
  if (!user || !Array.isArray(fills)) return { watch: prev, events: [] };
  const known = prev.user === user ? prev.seen : null;
  const before: ReadonlySet<string> = known ?? new Set<string>();
  const fresh: AccountFill[] = [];
  const added = new Map<string, number>();
  for (const f of fills) {
    if (!f || typeof f !== "object") continue;
    const id = fillKey(f);
    if (before.has(id) || added.has(id)) continue;
    added.set(id, finite(f.at) ? f.at : 0);
    // With nothing known for this account the list is the baseline.
    if (known && usable(f) && isPerpRow(f) && !isForcedFill(f)) fresh.push(f);
  }
  // The same list again: nothing to remember that is not remembered.
  if (known && added.size === 0) return { watch: prev, events: [] };
  // Oldest first, so the cap drops the oldest.
  const batch = [...added.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const seen = new Set<string>([...before, ...batch].slice(-SEEN_MAX));
  const watch: FillWatch = { user, seen };
  if (fresh.length === 0) return { watch, events: [] };
  const groups = new Map<string, AccountFill[]>();
  for (const f of fresh) {
    // No order id: the row stands alone.
    const g = finite(f.oid) ? `o${f.oid}|${f.coin}|${f.side}` : fillKey(f);
    const rows = groups.get(g);
    if (rows) rows.push(f);
    else groups.set(g, [f]);
  }
  const events = [...groups.values()].map(toEvent).sort((a, b) => a.at - b.at);
  return { watch, events };
}

/** "Opened long", "Closed short", "Flipped to short"; "Bought" / "Sold" when
 *  the rows do not say what the position was. */
export function fillVerb(e: Pick<PerpsFillEvent, "effect" | "position" | "side">): string {
  if (!e.effect || !e.position) return e.side === "buy" ? "Bought" : "Sold";
  if (e.effect === "open") return `Opened ${e.position}`;
  if (e.effect === "close") return `Closed ${e.position}`;
  return `Flipped to ${e.position}`;
}
