// A PERPS FILL, as the page hears of it (founder, 2026-12-07: "Every fill
// earns diamonds … with the explosion animation trickling into the rank
// box"). The diamond animation is its one reader today (FillDiamondFx.tsx);
// what an event says of the fill (which position, opened or closed, the
// size, the price, the dollars) is there for whatever fires on a fill next.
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

/** One row of `account.fills`. The last five are absent from an account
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
  /** The venue's id of the trade. A hash of its two orders, not a serial
   *  number: with the row's time it names one trade of the account. */
  tid?: number;
  /** The order the row belongs to: an order filled in pieces has several rows. */
  oid?: number;
  /** The venue's own wording of what the row did ("Open Long", "Close Short",
   *  "Long > Short", "Liquidated Cross Long", "Buy", …). */
  dir?: string;
  /** The position's signed size (in coin) before this row. */
  startPosition?: number;
  /** The venue marked the row as THIS account being liquidated, whatever the
   *  row's wording says. */
  forced?: boolean;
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
 *  newest), so a row can never drop out of memory and read as new again.
 *
 *  THE EIGHT-ROW WINDOW is the page's (hl/exec.ts mapAccount keeps the eight
 *  newest rows for its Fills list). An order filled in more than eight rows
 *  between two reads is therefore announced with the rows still in the
 *  window: the event's size and dollars can understate it. Nothing kept is
 *  read from an event: what an account is credited comes from the server's
 *  own full read of the venue (src/lib/perps/fillRewards.ts), never from
 *  these rows. */
const SEEN_MAX = 400;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A row's identity: the venue's trade id and its time of the trade, as the
 *  ledger keys it (fillLedger.ts fillRowKey: the id alone is a hash that an
 *  account can meet twice), or (a state without an id) the row's own
 *  figures. */
export function fillKey(f: AccountFill): string {
  return finite(f.tid) ? `t${f.tid}@${f.at}` : `r${f.coin}|${f.side}|${f.price}|${f.size}|${f.at}`;
}

/** A market on the venue's own perps board. The venue's list of an account's
 *  trades also carries its spot trades ("PURR/USDC", "@107") and its trades
 *  on a board somebody else deployed ("name:COIN": priced by its deployer, in
 *  its own collateral, so price × size there is not dollars). Neither is a
 *  fill this page could have sent, and neither is a perps fill here. */
export const isPerpCoin = (coin: string) =>
  coin !== "" && !coin.includes("/") && !coin.startsWith("@") && !coin.includes(":");

/** The venue's wordings for a trade THE TRADER made on a perps market. The
 *  list is closed on purpose: a wording that is not on it (a liquidation, an
 *  auto-deleverage, a settlement, or one this code has never met) is not
 *  announced and not credited. A row left out can still be made up (by a
 *  full run of the ledger, while the venue lists the trade: fillLedger.ts);
 *  one that was written cannot be taken back. */
export const TRADER_DIRECTIONS = ["Open Long", "Close Long", "Open Short", "Close Short", "Long > Short", "Short > Long"] as const;
export const isTraderDirection = (dir: unknown): boolean =>
  typeof dir === "string" && (TRADER_DIRECTIONS as readonly string[]).includes(dir);

/** A close the venue made, not the trader, by the wordings known for one: a
 *  liquidation, an auto-deleverage or a market's settlement. Only used to
 *  tell a known forced close from a wording nobody has met (which is worth a
 *  line in the server's log); what counts is isTraderDirection. */
export const isForcedFill = (f: Pick<AccountFill, "dir">) => /liquidat|deleverag|settle/i.test(f.dir ?? "");

/** A row the trader made: not marked as the account's own liquidation, and
 *  worded as a trade. A row with no wording at all (a state built before the
 *  read carried it) cannot be told apart and is let through, as before. */
const byTrader = (f: AccountFill) => f.forced !== true && (f.dir === undefined || isTraderDirection(f.dir));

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
 *    announces nothing, so a page load never replays old fills. `baseline`
 *    says this read was that first list. A list that could not be read is
 *    NOT a list: hand in null for it (useFillEvents.ts does, from the
 *    account's `fillsKnown`), or an empty stand-in would become the baseline
 *    and the next good read would replay the account's last fills as news.
 *  - Another account (a switch, a sign-out and in) starts over.
 *  - New rows are grouped by their order: one order filled across three
 *    price levels is one event, and a resting order's later pieces are a
 *    later event.
 *  - A spot row, a row of somebody else's board, a forced close, a wording
 *    that is not a trade's, and a row with no usable figures are remembered
 *    and never announced. */
export function watchFills(
  prev: FillWatch,
  user: string | null | undefined,
  fills: readonly AccountFill[] | null | undefined
): { watch: FillWatch; events: PerpsFillEvent[]; baseline: boolean } {
  if (!user || !Array.isArray(fills)) return { watch: prev, events: [], baseline: false };
  const known = prev.user === user ? prev.seen : null;
  // The first list for this account: history, and the moment a reader may
  // want to know of (FillDiamondFx.tsx asks the server to look once then).
  const baseline = known === null;
  const before: ReadonlySet<string> = known ?? new Set<string>();
  const fresh: AccountFill[] = [];
  const added = new Map<string, number>();
  for (const f of fills) {
    if (!f || typeof f !== "object") continue;
    const id = fillKey(f);
    if (before.has(id) || added.has(id)) continue;
    added.set(id, finite(f.at) ? f.at : 0);
    // With nothing known for this account the list is the baseline.
    if (known && usable(f) && isPerpCoin(f.coin) && byTrader(f)) fresh.push(f);
  }
  // The same list again: nothing to remember that is not remembered.
  if (known && added.size === 0) return { watch: prev, events: [], baseline };
  // Oldest first, so the cap drops the oldest.
  const batch = [...added.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const seen = new Set<string>([...before, ...batch].slice(-SEEN_MAX));
  const watch: FillWatch = { user, seen };
  if (fresh.length === 0) return { watch, events: [], baseline };
  const groups = new Map<string, AccountFill[]>();
  for (const f of fresh) {
    // No order id: the row stands alone.
    const g = finite(f.oid) ? `o${f.oid}|${f.coin}|${f.side}` : fillKey(f);
    const rows = groups.get(g);
    if (rows) rows.push(f);
    else groups.set(g, [f]);
  }
  const events = [...groups.values()].map(toEvent).sort((a, b) => a.at - b.at);
  return { watch, events, baseline };
}
