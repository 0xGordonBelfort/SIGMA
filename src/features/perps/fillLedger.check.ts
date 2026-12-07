// Self-check for the perps fill ledger's rule (fillLedger.ts): the exact
// arithmetic, which venue rows are written, and a whole credit run against a
// ledger in memory. Pure: no database, no venue, no order. Run:
//   npx tsx src/features/perps/fillLedger.check.ts
import { perpsFillDiamonds } from "./fillDiamonds";
import {
  FUTURE_SLACK_MS,
  MICRO,
  PERPS_FILL_REWARDS_FROM_MS,
  READ_PASSES,
  WRITE_BATCH,
  amountMicrosFor,
  creditFills,
  decimalToMicros,
  fillRowKey,
  judgeFill,
  microsToDecimal,
  notionalMicros,
  rewardRows,
  wholeDiamonds,
  type CreditOutcome,
  type FillLedgerDeps,
  type FillLedgerTx,
  type FillRewardRow,
  type VenueFill,
} from "./fillLedger";

let failed = 0;
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = show(got) === show(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${show(got)}, want ${show(want)}`}`);
};

// ── The arithmetic ──────────────────────────────────────────────────────────
eq("price × size in millionths of a dollar, from the venue's strings", notionalMicros("43885.0", "0.0123"), 539_785_500n);
eq("…exact where a float is not (0.1 × 0.2)", [notionalMicros("0.1", "0.2"), 0.1 * 0.2 === 0.02], [20_000n, false]);
eq("…rounded down past the sixth place", notionalMicros("0.000123", "0.0045"), 0n);
eq("…whole numbers, long decimals, big sizes", [notionalMicros("2", "3"), notionalMicros("0.00001234", "150000"), notionalMicros("104250.5", "12.34567")], [6_000_000n, 1_851_000n, 1_287_042_270_335n]);
eq(
  "what is not a plain decimal has no notional",
  ["-1", "1e3", "", "abc", "1.", ".5", " 1", "1".repeat(41)].map((bad) => notionalMicros(bad, "1")),
  [null, null, null, null, null, null, null, null]
);
eq("0.2 diamonds a dollar: $539.7855 is 107.9571 diamonds", amountMicrosFor(539_785_500n), 107_957_100n);
eq("…107 whole ones", wholeDiamonds(107_957_100n), 107);
{
  const LADDER = [0.01, 1, 4.99, 5, 5.01, 9.99, 10, 19.99, 20, 25, 99.99, 100, 539.7855, 1_000, 4_000, 250_000, 12_345_678.9];
  eq(
    "every dollar size comes to the whole diamonds fillDiamonds.ts gives it",
    LADDER.map((usd) => wholeDiamonds(amountMicrosFor(BigInt(Math.round(usd * 1e6))))),
    LADDER.map((usd) => perpsFillDiamonds({ notionalUsd: usd }))
  );
}
eq("the table's decimal, there and back", [microsToDecimal(107_957_100n), microsToDecimal(5n), microsToDecimal(0n), decimalToMicros("107.957100"), decimalToMicros("0.000005"), decimalToMicros("12")], ["107.957100", "0.000005", "0.000000", 107_957_100n, 5n, 12_000_000n]);
eq("a decimal the table could not have written reads as nothing", [decimalToMicros(""), decimalToMicros("NaN"), decimalToMicros("-3")], [0n, 0n, 0n]);

// ── Which venue rows are written ────────────────────────────────────────────
const FROM = PERPS_FILL_REWARDS_FROM_MS;
const DAY = 24 * 3_600_000;
const HOUR = 3_600_000;
/** "Now" in every check: thirty days after the start. */
const NOW = FROM + 30 * DAY;
eq("fills count from 2026-12-07 00:00 UTC", new Date(FROM).toISOString(), "2026-12-07T00:00:00.000Z");
/** The account whose list is being read, and somebody else. */
const ME = "0x00000000000000000000000000000000000000aa";
const OTHER = "0x00000000000000000000000000000000000000bb";
/** The venue's own perps board, as its list of markets gives it. */
const BOARD = new Set(["BTC", "ETH", "SOL"]);
let nextTid = 1;
const venue = (over: Partial<VenueFill> = {}): VenueFill => {
  const tid = over.tid ?? nextTid++;
  return { coin: "BTC", px: "50000", sz: "0.01", side: "B", time: FROM + tid * 1_000, dir: "Open Long", oid: 500 + tid, tid, ...over };
};
const rowsOf = (fills: readonly VenueFill[], over: { fromMs?: number; account?: string; coins?: ReadonlySet<string>; nowMs?: number } = {}) =>
  rewardRows(fills, { fromMs: FROM, account: ME, coins: BOARD, nowMs: NOW, ...over });
const brief = (rows: readonly FillRewardRow[]) => rows.map((r) => `${r.tid}:${r.coin}:${r.side}:$${microsToDecimal(r.notionalMicros)}:◆${microsToDecimal(r.amountMicros)}`);
eq(
  "a buy and a sell of the same dollars earn the same",
  brief(rowsOf([venue({ tid: 11, side: "B" }), venue({ tid: 12, side: "A", dir: "Close Long" })])),
  ["11:BTC:buy:$500.000000:◆100.000000", "12:BTC:sell:$500.000000:◆100.000000"]
);
eq(
  "opening and closing, long and short, and a flip either way: all six",
  rowsOf([
    venue({ tid: 21, side: "B", dir: "Open Long" }),
    venue({ tid: 22, side: "A", dir: "Close Long" }),
    venue({ tid: 23, side: "A", dir: "Open Short" }),
    venue({ tid: 24, side: "B", dir: "Close Short" }),
    venue({ tid: 25, side: "A", dir: "Long > Short" }),
    venue({ tid: 26, side: "B", dir: "Short > Long" }),
  ]).map((r) => r.amountMicros),
  [100_000_000n, 100_000_000n, 100_000_000n, 100_000_000n, 100_000_000n, 100_000_000n]
);
eq("rows come out oldest first", rowsOf([venue({ tid: 33 }), venue({ tid: 31 }), venue({ tid: 32 })]).map((r) => r.tid), ["31", "32", "33"]);
eq("the same venue trade listed twice is one row", rowsOf([venue({ tid: 41 }), venue({ tid: 41 })]).length, 1);
eq(
  "two trades with one id at two times are two rows (the id is a hash, not a serial)",
  rowsOf([venue({ tid: 42, time: FROM + 1_000 }), venue({ tid: 42, time: FROM + 2_000 })]).map((r) => fillRowKey(r.tid, r.filledAt)),
  [`42@${FROM + 1_000}`, `42@${FROM + 2_000}`]
);
eq("…and one trade listed under two market names is still one row (a renamed market is not a new trade)", rowsOf([venue({ tid: 43, coin: "BTC" }), venue({ tid: 43, coin: "ETH" })]).map((r) => r.coin), ["BTC"]);
eq("a fill before the start is not written; one at the start is", rowsOf([venue({ tid: 51, time: FROM - 1 }), venue({ tid: 52, time: FROM })]).map((r) => r.tid), ["52"]);
eq(
  "a row dated after now is not written; a few minutes of clock difference are allowed",
  rowsOf([venue({ tid: 53, time: NOW + FUTURE_SLACK_MS + 1 }), venue({ tid: 54, time: NOW + FUTURE_SLACK_MS }), venue({ tid: 55, time: NOW + 180 * DAY })]).map((r) => r.tid),
  ["54"]
);
eq(
  "a liquidation, an auto-deleverage and a settlement are not written",
  rowsOf([venue({ dir: "Liquidated Cross Long", side: "A" }), venue({ dir: "Liquidated Isolated Short" }), venue({ dir: "Auto-Deleveraging", side: "A" }), venue({ dir: "Settlement", side: "A" })]),
  []
);
eq(
  "a wording that is not one of the six is not written, whatever it is",
  rowsOf([venue({ dir: "Buy" }), venue({ dir: "Sell", side: "A" }), venue({ dir: "open long" }), venue({ dir: "" }), venue({ dir: "Net Child Vaults" }), venue({ dir: undefined as unknown as string }), venue({ dir: 7 as unknown as string })]),
  []
);
eq(
  "a row the venue marks as THIS account's liquidation is not written, even worded as a close",
  rowsOf([venue({ dir: "Close Long", side: "A", liquidation: { liquidatedUser: ME } }), venue({ dir: "Close Long", side: "A", liquidation: { liquidatedUser: ME.toUpperCase().replace("0X", "0x") } })]),
  []
);
eq(
  "…the other side of somebody else's liquidation is a trade its maker chose, and is written",
  rowsOf([venue({ tid: 71, dir: "Open Long", liquidation: { liquidatedUser: OTHER } })]).map((r) => r.tid),
  ["71"]
);
eq(
  "…and a mark that does not name an address is not taken on trust",
  rowsOf([venue({ liquidation: {} }), venue({ liquidation: { liquidatedUser: 5 } }), venue({ liquidation: { liquidatedUser: "" } }), venue({ liquidation: { liquidatedUser: "somebody" } }), venue({ liquidation: "yes" as unknown as { liquidatedUser?: unknown } })]),
  []
);
eq("…while no mark at all (absent or null) is an ordinary trade", rowsOf([venue({ tid: 72 }), venue({ tid: 73, liquidation: null })]).map((r) => r.tid), ["72", "73"]);
eq("the account's spot trades are not written", rowsOf([venue({ coin: "PURR/USDC", dir: "Buy" }), venue({ coin: "@107", dir: "Sell", side: "A" }), venue({ coin: "PURR/USDC" }), venue({ coin: "@107" })], { coins: new Set(["BTC", "PURR/USDC", "@107"]) }), []);
eq("a trade on a board somebody else deployed is not written, even worded as a perps trade", rowsOf([venue({ coin: "xyz:XYZ100", px: "1000000", sz: "1" }), venue({ coin: "test:BTC" })], { coins: new Set(["BTC", "xyz:XYZ100", "test:BTC"]) }), []);
eq(
  "a market that is not on the venue's own list of its perps board is not written, whatever it is named",
  rowsOf([venue({ tid: 74, coin: "OUTCOME" }), venue({ tid: 75, coin: "DOGE" }), venue({ tid: 76, coin: "SOL" })]).map((r) => r.coin),
  ["SOL"]
);
eq(
  "a row whose figures cannot be read is not written",
  rowsOf([
    venue({ px: "0" }),
    venue({ sz: "0" }),
    venue({ px: "abc" }),
    venue({ coin: "" }),
    venue({ coin: "B".repeat(65) }),
    venue({ side: "X" as "B" }),
    venue({ time: Number.NaN }),
    venue({ time: FROM + 0.5 }),
    // The trade id and the order id, each wrong by itself (a valid time and
    // a valid other id beside it).
    venue({ tid: -1, time: FROM + 5, oid: 7 }),
    venue({ tid: 1.5, time: FROM + 5, oid: 7 }),
    venue({ tid: Number.MAX_SAFE_INTEGER + 2, time: FROM + 5, oid: 7 }),
    venue({ tid: 900, oid: -1 }),
    venue({ tid: 901, oid: 1.5 }),
    venue({ tid: 902, oid: Number.MAX_SAFE_INTEGER + 2 }),
    // A figure the table could not hold: a quintillion dollars.
    venue({ px: "1000000000000", sz: "1000000" }),
  ]),
  []
);
eq("…the largest the table holds still is", rowsOf([venue({ tid: 62, px: "999999999999", sz: "999999" })]).map((r) => microsToDecimal(r.notionalMicros)), ["999998999999000001.000000"]);
eq("a fill worth under a millionth of a diamond is still a row", brief(rowsOf([venue({ tid: 61, px: "0.000004", sz: "1" })])), ["61:BTC:buy:$0.000004:◆0.000000"]);
{
  const HASH = "0xAbCdEf0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
  const kept = rowsOf([venue({ tid: 81, px: "43885.0", sz: "0.0123", dir: "Open Long", hash: HASH }), venue({ tid: 82, hash: "not a hash" }), venue({ tid: 83 })]);
  eq(
    "a row keeps the venue's own price, size, wording and transaction hash beside the figures worked out from them",
    kept.map((r) => [r.px, r.sz, r.dir, r.hash]),
    [
      ["43885.0", "0.0123", "Open Long", HASH.toLowerCase()],
      ["50000", "0.01", "Open Long", ""],
      ["50000", "0.01", "Open Long", ""],
    ]
  );
}
{
  // The venue's whole row, as the server received it.
  const sent = { coin: "BTC", px: "50000", sz: "0.01", side: "B", time: FROM + 91_000, startPosition: "0.0", dir: "Open Long", closedPnl: "0.0", hash: "0x" + "ab".repeat(32), oid: 591, crossed: true, fee: "0.225", tid: 91, feeToken: "USDC", builderFee: "0.05", twapId: null, liquidation: { liquidatedUser: OTHER, markPx: "49990.0", method: "market" } };
  const [row] = rowsOf([{ ...venue({ tid: 91, liquidation: { liquidatedUser: OTHER } }), raw: sent }]);
  eq("a row keeps the venue's whole row: its fee, whether it took or made, what it paid a builder, the liquidation mark", JSON.parse(row.venueRow), sent);
  const kept = (raw: unknown) => rowsOf([{ ...venue({ tid: 92 }), raw }])[0].venueRow;
  eq(
    "…and {} when no row was handed in, or it is not an object, or too long to be one, or holds the character a JSON column refuses",
    [kept(undefined), kept(null), kept("a string"), kept([1, 2]), kept({ note: "x".repeat(4_100) }), kept({ note: "nul\u0000byte" })],
    ["{}", "{}", "{}", "{}", "{}", "{}"]
  );
  eq("…a row with a value JSON cannot say is still written, with {}", kept({ big: 10n }), "{}");
  eq(
    "…half of a surrogate pair by itself (in a value or a key) and a row nested past sense are refused the same way",
    [kept({ note: "\ud83d" }), kept({ note: "x\udc00" }), kept({ "\ud83d": 1 }), kept({ a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } })],
    ["{}", "{}", "{}", "{}"]
  );
  eq(
    "…while a whole pair, the six characters backslash-u-0-0-0-0 (not a NUL) and ordinary nesting are kept as they are",
    [kept({ note: "\ud83d\ude00" }), kept({ note: "\\u0000" }), kept({ liquidation: { liquidatedUser: OTHER, markPx: "1.0" } })].map((t) => t !== "{}"),
    [true, true, true]
  );
}
{
  // The rule says WHY a row is left out, and the server's log goes by that.
  const why = (over: Partial<VenueFill>, rule: { coins?: ReadonlySet<string> } = {}) => {
    const judged = judgeFill(venue(over), { fromMs: FROM, account: ME, coins: BOARD, nowMs: NOW, ...rule });
    return typeof judged === "string" ? judged : "written";
  };
  eq(
    "every reason a row is left out, by name",
    [
      why({}),
      why({ coin: "PURR/USDC" }),
      why({ coin: "xyz:XYZ100" }),
      why({ coin: "DOGE" }),
      why({ time: FROM - 1 }),
      why({ time: NOW + FUTURE_SLACK_MS + 1 }),
      why({ dir: "Liquidated Cross Long" }),
      why({ dir: "Something New" }),
      why({ liquidation: { liquidatedUser: ME } }),
      why({ liquidation: { markPx: "1.0" } as { liquidatedUser?: unknown } }),
      why({ tid: 1.5, time: FROM + 5, oid: 7 }),
      why({ side: "X" as "B" }),
      why({ px: "1e3" }),
      why({ px: "1000000000000", sz: "1000000" }),
    ],
    ["written", "not-perps", "not-perps", "market-not-listed", "before-start", "future", "wording", "wording", "own-liquidation", "liquidation-unnamed", "unreadable", "unreadable", "figures", "figures"]
  );
}

// ── A whole credit run, against a ledger in memory ──────────────────────────
interface Stored extends FillRewardRow {
  userId: string;
  address: string;
}
interface Setup {
  /** When each tester was put on the list (ms). Absent = not a tester. */
  testers: Record<string, number>;
  addresses: Record<string, string>;
  fills: Record<string, VenueFill[]>;
  /** The venue's own perps board; and what it answers when asked afresh. */
  coins?: Set<string>;
  coinsAfresh?: Set<string>;
}
interface Options {
  /** The most rows one read returns. */
  readCap?: number;
  /** The venue returns rows from before the time asked from, too. */
  ignoresStart?: boolean;
  /** The Nth transaction (1-based) fails, once. */
  failTransaction?: number;
  /** Keys the table holds for the address that `recorded` does not report
   *  (another writer's rows landing between the look and the write). */
  ghosts?: Set<string>;
  /** The tester list cannot be read. */
  listDown?: boolean;
}
function memoryLedger(setup: Setup, opts: Options = {}) {
  const rows: Stored[] = [];
  const queue = new Map<string, Promise<unknown>>();
  const state = { venueReads: 0, venueDown: false, readFrom: [] as number[], transactions: 0, coinsAsked: [] as boolean[], failAt: opts.failTransaction ?? 0, now: NOW };
  const pause = () => new Promise<void>((r) => setTimeout(r, 1));
  const has = (address: string, r: { tid: string; filledAt: number }) => rows.some((x) => x.address === address && x.tid === r.tid && x.filledAt === r.filledAt);
  const sum = (userId: string) => rows.filter((r) => r.userId === userId).reduce((s, r) => s + r.amountMicros, 0n);
  const tx: FillLedgerTx = {
    recorded: async (address, asked) => {
      await pause();
      return new Set(asked.filter((r) => has(address, r)).map((r) => fillRowKey(r.tid, r.filledAt)));
    },
    total: async (userId) => {
      await pause();
      return sum(userId);
    },
    insert: async (userId, address, add) => {
      await pause();
      // The table's key: one account's side of a trade (its id and its time), once.
      let count = 0;
      for (const r of add) {
        if (has(address, r) || opts.ghosts?.has(fillRowKey(r.tid, r.filledAt))) continue;
        rows.push({ ...r, userId, address });
        count++;
      }
      return count;
    },
  };
  const deps: FillLedgerDeps = {
    testerSince: async (userId) => {
      if (opts.listDown) throw new Error("the tester list could not be read");
      return setup.testers[userId] ?? null;
    },
    addressOf: async (userId) => setup.addresses[userId] ?? null,
    creditedThrough: async (userId, address) => {
      const mine = rows.filter((r) => r.userId === userId && r.address === address);
      return mine.length ? Math.max(...mine.map((r) => r.filledAt)) : null;
    },
    perpsCoins: async (refresh) => {
      state.coinsAsked.push(refresh);
      return (refresh ? setup.coinsAfresh : undefined) ?? setup.coins ?? BOARD;
    },
    readFills: async (address, fromMs) => {
      state.venueReads++;
      state.readFrom.push(fromMs);
      await pause();
      if (state.venueDown) throw new Error("the venue did not answer");
      // As the venue does: what is at or after the time asked from, oldest
      // first, and no more than a read takes.
      const listed = (setup.fills[address] ?? []).filter((f) => opts.ignoresStart || f.time >= fromMs).sort((a, b) => a.time - b.time);
      const cap = opts.readCap ?? Number.POSITIVE_INFINITY;
      return { fills: listed.slice(0, cap), more: listed.length > cap };
    },
    total: async (userId) => sum(userId),
    locked: (userId, fn) => {
      const run = (queue.get(userId) ?? Promise.resolve()).then(async () => {
        state.transactions++;
        if (state.transactions === state.failAt) throw new Error("the transaction failed");
        return fn(tx);
      });
      queue.set(
        userId,
        run.catch(() => undefined)
      );
      return run;
    },
    now: () => state.now,
  };
  return { deps, rows, state, setup };
}
const total = (rows: Stored[], userId: string) => microsToDecimal(rows.filter((r) => r.userId === userId).reduce((s, r) => s + r.amountMicros, 0n));
/** A run's outcome, short: [rows written, diamonds added, balance, more to read]. */
const ran = (o: CreditOutcome) => (o.eligible ? [o.fills, o.added, o.balance, o.more] : o.reason);
const threw = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return false;
  } catch {
    return true;
  }
};

async function runs() {
  // A tester (listed before the start) with two fills on the venue: $539.7855 and $5.
  const A = "0x000000000000000000000000000000000000aaaa";
  const B = "0x000000000000000000000000000000000000bbbb";
  const led = memoryLedger({
    testers: { tester: FROM - DAY },
    addresses: { tester: A, outsider: B },
    fills: {
      [A]: [venue({ tid: 101, px: "43885.0", sz: "0.0123" }), venue({ tid: 102, px: "2500", sz: "0.002", coin: "ETH", side: "A", dir: "Open Short" })],
      [B]: [venue({ tid: 201 })],
    },
  });

  eq("an account that is not on the tester list is told so", await creditFills(led.deps, "outsider", FROM), { eligible: false, reason: "not-a-tester" });
  eq("…the venue is not even read for it, and nothing is written", [led.state.venueReads, led.state.coinsAsked.length, led.rows.length], [0, 0, 0]);

  const first = await creditFills(led.deps, "tester", FROM);
  eq("a tester's first credit writes both fills and adds floor(107.9571 + 1) = 108", ran(first), [2, 108, 108, false]);
  eq("…and says which account it was for", first.eligible ? first.account : null, A);
  eq("…the venue was asked from the start instant, for the tester's own address", [led.state.readFrom, led.rows.map((r) => r.address)], [[FROM], [A, A]]);
  eq("…each row keeps its own fraction", brief(led.rows), ["101:BTC:buy:$539.785500:◆107.957100", "102:ETH:sell:$5.000000:◆1.000000"]);

  eq("the same fills read again credit nothing, and the balance is still said", ran(await creditFills(led.deps, "tester", FROM)), [0, 0, 108, false]);
  eq("…and write nothing", [led.rows.length, total(led.rows, "tester")], [2, "108.957100"]);
  eq(
    "…and that second read asked the venue from the start instant again: the last recorded fill is under an hour past it",
    led.state.readFrom,
    [FROM, FROM]
  );

  // A later fill of $0.25: 0.05 of a diamond. It carries 108.9571 to 109.0071.
  led.setup.fills[A].push(venue({ tid: 103, px: "0.25", sz: "1" }));
  eq("a later small fill adds the diamond its fraction completes", ran(await creditFills(led.deps, "tester", FROM)), [1, 1, 109, false]);
  eq("…and only that fill was written", [led.rows.length, total(led.rows, "tester")], [3, "109.007100"]);

  // Three $4 fills at once: 2.4 diamonds on a balance of 109.0071.
  led.setup.fills[A].push(venue({ tid: 104, px: "4", sz: "1" }), venue({ tid: 105, px: "4", sz: "1" }), venue({ tid: 106, px: "4", sz: "1" }));
  eq("three $4 fills in one read add 2, as one $12 fill would", ran(await creditFills(led.deps, "tester", FROM)), [3, 2, 111, false]);

  // A liquidation arrives: it is not written.
  led.setup.fills[A].push(venue({ tid: 107, dir: "Liquidated Cross Long", side: "A" }));
  eq("a liquidation credits nothing", ran(await creditFills(led.deps, "tester", FROM)), [0, 0, 111, false]);

  // Two credits at the same moment (two tabs, a double fire).
  led.setup.fills[A].push(venue({ tid: 109, px: "100", sz: "1" }));
  const both = await Promise.all([creditFills(led.deps, "tester", FROM), creditFills(led.deps, "tester", FROM)]);
  eq("two credits at once write the fill once and add its 20 diamonds once", [both.map((r) => (r.eligible ? r.added : null)).sort(), led.rows.filter((r) => r.tid === "109").length], [[0, 20], 1]);
  eq("…and both say the same balance", both.map((r) => (r.eligible ? r.balance : null)), [131, 131]);

  // The venue is down: the run fails, nothing is written, nothing is lost.
  led.setup.fills[A].push(venue({ tid: 110, px: "50", sz: "1" }));
  led.state.venueDown = true;
  const before = led.rows.length;
  eq("a venue that cannot be read fails the run and writes nothing", [await threw(() => creditFills(led.deps, "tester", FROM)), led.rows.length === before], [true, true]);
  led.state.venueDown = false;
  eq("…and the next run credits what was missed", ran(await creditFills(led.deps, "tester", FROM)), [1, 10, 141, false]);

  // The account is liquidated out of a position (worded as a close, marked
  // by the venue), and on the other side of somebody else's liquidation.
  led.setup.fills[A].push(
    venue({ tid: 111, px: "100", sz: "1", side: "A", dir: "Close Long", liquidation: { liquidatedUser: A.toUpperCase().replace("0X", "0x") } }),
    venue({ tid: 112, px: "100", sz: "1", dir: "Open Long", liquidation: { liquidatedUser: B } })
  );
  eq("the account's own liquidation earns nothing; the other side of somebody else's earns", ran(await creditFills(led.deps, "tester", FROM)), [1, 20, 161, false]);
  eq("…and it was the maker's row that was written", led.rows.filter((r) => r.tid === "111" || r.tid === "112").map((r) => r.tid), ["112"]);

  // A row from the future (a venue fault) is left out, and does not become
  // the place the next run reads from: a real fill after it is still read.
  led.setup.fills[A].push(venue({ tid: 113, px: "100", sz: "1", time: NOW + 90 * DAY }));
  eq("a row dated months ahead is not written", ran(await creditFills(led.deps, "tester", FROM)), [0, 0, 161, false]);
  led.setup.fills[A].push(venue({ tid: 114, px: "100", sz: "1" }));
  eq("…and the account's next real fill is still read and credited", ran(await creditFills(led.deps, "tester", FROM)), [1, 20, 181, false]);

  // The tester list cannot be read: that is no answer.
  const down = memoryLedger({ testers: { tester: FROM - DAY }, addresses: { tester: A }, fills: { [A]: [venue({ tid: 120 })] } }, { listDown: true });
  eq("a tester list that cannot be read fails the run: it is never taken for \"not on the list\"", [await threw(() => creditFills(down.deps, "tester", FROM)), down.state.venueReads, down.rows.length], [true, 0, 0]);

  // A tester with no wallet yet.
  const noWallet = memoryLedger({ testers: { new: FROM - 1 }, addresses: {}, fills: {} });
  eq("a tester with no perps wallet yet is told so", await creditFills(noWallet.deps, "new", FROM), { eligible: false, reason: "no-wallet" });
  eq("…and the venue is not read", noWallet.state.venueReads, 0);

  // Two testers on the two sides of ONE venue trade: the venue gives both
  // rows the same trade id. Each made a fill; each is credited for theirs.
  const pair = memoryLedger({
    testers: { maker: FROM - 1, taker: FROM - 1 },
    addresses: { maker: "0xeeee", taker: "0xffff" },
    fills: {
      "0xeeee": [venue({ tid: 401, oid: 9001, px: "100", sz: "1", side: "B", dir: "Open Long" })],
      "0xffff": [venue({ tid: 401, oid: 9002, px: "100", sz: "1", side: "A", dir: "Open Short" })],
    },
  });
  const makerRun = await creditFills(pair.deps, "maker", FROM);
  const takerRun = await creditFills(pair.deps, "taker", FROM);
  eq(
    "two testers on the two sides of one trade (one trade id) are each credited",
    [ran(makerRun), ran(takerRun), pair.rows.map((r) => `${r.userId}:${r.tid}:${r.side}`)],
    [[1, 20, 20, false], [1, 20, 20, false], ["maker:401:buy", "taker:401:sell"]]
  );
  eq("…and each only once", [ran(await creditFills(pair.deps, "maker", FROM)), ran(await creditFills(pair.deps, "taker", FROM)), pair.rows.length], [[0, 0, 20, false], [0, 0, 20, false], 2]);

  // One account, two trades the venue gave the same id (its id is a hash):
  // they are told apart by their time, and both are credited, in one read or two.
  const twins = memoryLedger({
    testers: { twin: FROM - 1 },
    addresses: { twin: "0x7777" },
    fills: { "0x7777": [venue({ tid: 601, px: "100", sz: "1", time: FROM + 1_000 })] },
  });
  await creditFills(twins.deps, "twin", FROM);
  twins.setup.fills["0x7777"].push(venue({ tid: 601, px: "100", sz: "1", time: FROM + 9_000 }));
  eq("a second trade of the account with the same id at another time is credited too", ran(await creditFills(twins.deps, "twin", FROM)), [1, 20, 40, false]);
  eq("…and reading both again credits nothing", [ran(await creditFills(twins.deps, "twin", FROM)), twins.rows.length], [[0, 0, 40, false], 2]);
  // The venue renames the market: the same trades, listed under another name.
  twins.setup.fills["0x7777"] = twins.setup.fills["0x7777"].map((f) => ({ ...f, coin: "ETH" }));
  eq("a recorded trade listed again under another market name is not credited again", [ran(await creditFills(twins.deps, "twin", FROM)), twins.rows.map((r) => r.coin)], [[0, 0, 40, false], ["BTC", "BTC"]]);

  // One account's fill is one row whichever user it is credited through.
  const shared = memoryLedger({ testers: { one: FROM - 1, two: FROM - 1 }, addresses: { one: "0xcccc", two: "0xcccc" }, fills: { "0xcccc": [venue({ tid: 301, px: "100", sz: "1" })] } });
  const one = await creditFills(shared.deps, "one", FROM);
  const two = await creditFills(shared.deps, "two", FROM);
  eq("one account's side of a trade is one row, whoever asks second", [ran(one), ran(two), shared.rows.map((r) => r.userId)], [[1, 20, 20, false], [0, 0, 0, false], ["one"]]);

  // The table already holds a row the look did not report (another writer's,
  // landing between the look and the write): the run says what it WROTE.
  const raced = memoryLedger(
    { testers: { racer: FROM - 1 }, addresses: { racer: "0x1212" }, fills: { "0x1212": [venue({ tid: 311, px: "100", sz: "1", time: FROM + 1 }), venue({ tid: 312, px: "100", sz: "1", time: FROM + 2 })] } },
    { ghosts: new Set([fillRowKey("311", FROM + 1)]) }
  );
  eq("a row the table already holds for the account is skipped by the write, and the run reports the one it wrote", ran(await creditFills(raced.deps, "racer", FROM)), [1, 20, 20, false]);

  // A long-running account: its rows end a day after the start. The next
  // run reads the venue from an hour before its last recorded fill, not from
  // the start, and still credits a trade the venue lists inside that hour.
  const busy = memoryLedger({
    testers: { busy: FROM - 1 },
    addresses: { busy: "0x9999" },
    fills: { "0x9999": [venue({ tid: 501, px: "100", sz: "1", time: FROM + 1_000 }), venue({ tid: 502, px: "100", sz: "1", time: FROM + DAY })] },
  });
  await creditFills(busy.deps, "busy", FROM);
  busy.setup.fills["0x9999"].push(
    venue({ tid: 503, px: "100", sz: "1", time: FROM + DAY - 30 * 60_000 }),
    venue({ tid: 504, px: "100", sz: "1", time: FROM + DAY + 5_000 })
  );
  const later = await creditFills(busy.deps, "busy", FROM);
  eq(
    "a later run reads the venue from an hour before the account's last recorded fill",
    [busy.state.readFrom, ran(later)],
    [[FROM, FROM + DAY - HOUR], [2, 40, 80, false]]
  );

  // An account put on the list three days after the start, which had been
  // trading before that: only what it traded as a tester counts. The venue
  // here hands back rows from before the time asked from, too, so it is the
  // RULE that leaves them out, not the read.
  const LISTED = FROM + 3 * DAY;
  const late = memoryLedger(
    {
      testers: { late: LISTED },
      addresses: { late: "0x5555" },
      fills: {
        "0x5555": [
          venue({ tid: 700, px: "100", sz: "1", time: FROM - DAY }),
          venue({ tid: 701, px: "100", sz: "1", time: FROM + DAY }),
          venue({ tid: 702, px: "100", sz: "1", time: LISTED - 1 }),
          venue({ tid: 703, px: "100", sz: "1", time: LISTED }),
          venue({ tid: 704, px: "100", sz: "1", time: LISTED + DAY }),
        ],
      },
    },
    { ignoresStart: true }
  );
  eq("an account listed after the start earns from the instant of its listing on, not before", [ran(await creditFills(late.deps, "late", FROM)), late.rows.map((r) => r.tid)], [[2, 40, 40, false], ["703", "704"]]);
  eq("…and the venue was asked from the listing, not the start", late.state.readFrom, [LISTED]);
  // The same venue, a tester listed before the start: the start instant is the rule's too.
  const early = memoryLedger(
    { testers: { early: FROM - 9 * DAY }, addresses: { early: "0x5656" }, fills: { "0x5656": [venue({ tid: 710, px: "100", sz: "1", time: FROM - 1 }), venue({ tid: 711, px: "100", sz: "1", time: FROM })] } },
    { ignoresStart: true }
  );
  eq("a fill from before the start is left out by the rule even when the venue hands it back", [ran(await creditFills(early.deps, "early", FROM)), early.rows.map((r) => r.tid), early.state.readFrom], [[1, 20, 20, false], ["711"], [FROM]]);

  // An account whose listing is LATER than rows it already has (it was
  // listed, credited, and the list's date then moved): the read starts at
  // the listing, never before it.
  const relisted = memoryLedger({ testers: { re: FROM - 1 }, addresses: { re: "0x5757" }, fills: { "0x5757": [venue({ tid: 720, px: "100", sz: "1", time: FROM + HOUR })] } });
  await creditFills(relisted.deps, "re", FROM);
  relisted.setup.testers.re = FROM + 5 * DAY;
  relisted.setup.fills["0x5757"].push(venue({ tid: 721, px: "100", sz: "1", time: FROM + 2 * DAY }), venue({ tid: 722, px: "100", sz: "1", time: FROM + 6 * DAY }));
  relisted.state.readFrom.length = 0;
  eq("a listing later than the account's last row: the read starts at the listing", [ran(await creditFills(relisted.deps, "re", FROM)), relisted.state.readFrom, relisted.rows.map((r) => r.tid)], [[1, 20, 40, false], [FROM + 5 * DAY], ["720", "722"]]);

  // A list longer than one read: the run goes on from where each read ends,
  // up to its bound, and says so when the bound was not enough.
  const seven = Array.from({ length: 7 }, (_, i) => venue({ tid: 801 + i, px: "5", sz: "1", time: FROM + (i + 1) * 2 * HOUR }));
  const long = memoryLedger({ testers: { long: FROM - 1 }, addresses: { long: "0x4444" }, fills: { "0x4444": seven } }, { readCap: 3 });
  eq(
    "a list of seven with reads of three is credited whole in one run: each read starts at the last row of the one before",
    [ran(await creditFills(long.deps, "long", FROM)), long.state.readFrom],
    [[7, 7, 7, false], [FROM, FROM + 6 * HOUR, FROM + 10 * HOUR]]
  );
  eq("(a run makes at most three reads)", READ_PASSES, 3);
  const twelve = Array.from({ length: 12 }, (_, i) => venue({ tid: 821 + i, px: "5", sz: "1", time: FROM + (i + 1) * 2 * HOUR }));
  const longer = memoryLedger({ testers: { longer: FROM - 1 }, addresses: { longer: "0x4545" }, fills: { "0x4545": twelve } }, { readCap: 3 });
  const passes: unknown[] = [];
  for (let i = 0; i < 4; i++) passes.push(ran(await creditFills(longer.deps, "longer", FROM)));
  eq(
    "a list of twelve takes several runs, each saying whether there is more",
    passes,
    [
      [7, 7, 7, true],
      [5, 5, 12, false],
      [0, 0, 12, false],
      [0, 0, 12, false],
    ]
  );

  // More trades inside the overlap hour than one read takes, all of them
  // written already: the run reads on from the last recorded trade itself.
  const dense = memoryLedger(
    {
      testers: { dense: FROM - 1 },
      addresses: { dense: "0x3333" },
      fills: { "0x3333": Array.from({ length: 6 }, (_, i) => venue({ tid: 901 + i, px: "5", sz: "1", time: FROM + 10 * HOUR + i * 60_000 })) },
    },
    { readCap: 2 }
  );
  await creditFills(dense.deps, "dense", FROM);
  await creditFills(dense.deps, "dense", FROM);
  eq("(six trades inside one hour, reads of two: two runs write all six)", dense.rows.length, 6);
  dense.setup.fills["0x3333"].push(venue({ tid: 950, px: "5", sz: "1", time: FROM + 10 * HOUR + 10 * 60_000 }));
  dense.state.readFrom.length = 0;
  eq(
    "an overlap that fills the whole read and brings nothing new does not stall the account: it reads on from its last recorded trade",
    [ran(await creditFills(dense.deps, "dense", FROM)), dense.state.readFrom],
    [[1, 1, 7, false], [FROM + 9 * HOUR + 5 * 60_000, FROM + 10 * HOUR + 5 * 60_000]]
  );

  // A list that BEGINS with more rows that earn nothing than one read takes
  // (spot trades made elsewhere), with perps trades after them: the run
  // steps past them by the venue's own times.
  const spot = Array.from({ length: 5 }, (_, i) => venue({ tid: 960 + i, coin: "PURR/USDC", dir: "Buy", time: FROM + (i + 1) * 60_000 }));
  const mixed = memoryLedger(
    { testers: { mixed: FROM - 1 }, addresses: { mixed: "0x3434" }, fills: { "0x3434": [...spot, venue({ tid: 970, px: "100", sz: "1", time: FROM + HOUR })] } },
    { readCap: 3 }
  );
  eq(
    "a cut-short read of rows that earn nothing is stepped past, and the perps trade behind them is credited",
    [ran(await creditFills(mixed.deps, "mixed", FROM)), mixed.state.readFrom],
    [[1, 20, 20, false], [FROM, FROM + 3 * 60_000, FROM + 5 * 60_000]]
  );

  // A first credit of thousands of rows is written a thousand at a time.
  const many = WRITE_BATCH * 2 + 500;
  const bulkFills = () => Array.from({ length: many }, (_, i) => venue({ tid: 10_000 + i, px: "5", sz: "1", time: FROM + i }));
  const bulk = memoryLedger({ testers: { bulk: FROM - 1 }, addresses: { bulk: "0x2222" }, fills: { "0x2222": bulkFills() } });
  eq(
    "a first credit of 2,500 $5 fills is written in three transactions and adds 2,500",
    [ran(await creditFills(bulk.deps, "bulk", FROM)), bulk.state.transactions, bulk.rows.length],
    [[many, many, many, false], 3, many]
  );
  // The second of the three transactions fails: the first thousand are kept,
  // the run fails, and the next run goes on from there.
  const cut = memoryLedger({ testers: { cut: FROM - 1 }, addresses: { cut: "0x2323" }, fills: { "0x2323": bulkFills() } }, { failTransaction: 2 });
  eq("a run cut short on its second transaction fails, having kept the first thousand rows", [await threw(() => creditFills(cut.deps, "cut", FROM)), cut.rows.length], [true, WRITE_BATCH]);
  eq("…and the next run writes the rest and adds only that", [ran(await creditFills(cut.deps, "cut", FROM)), cut.rows.length], [[many - WRITE_BATCH, many - WRITE_BATCH, many, false], many]);

  // The account's perps address changes between runs: each address has its
  // own place to read from, and the balance is the user's, over both.
  const moved = memoryLedger({ testers: { mover: FROM - 1 }, addresses: { mover: "0x6161" }, fills: { "0x6161": [venue({ tid: 980, px: "100", sz: "1", time: FROM + DAY })], "0x6262": [venue({ tid: 981, px: "100", sz: "1", time: FROM + HOUR })] } });
  await creditFills(moved.deps, "mover", FROM);
  moved.setup.addresses.mover = "0x6262";
  moved.state.readFrom.length = 0;
  const after = await creditFills(moved.deps, "mover", FROM);
  eq("an account whose address changed is read from the start for the new address; the balance is over both", [ran(after), after.eligible ? after.account : null, moved.state.readFrom], [[1, 20, 40, false], "0x6262", [FROM]]);

  // A market the remembered list of the venue's board does not have: the
  // venue is asked afresh once before its trades are left out.
  const listedSince = memoryLedger({
    testers: { fresh: FROM - 1 },
    addresses: { fresh: "0x8181" },
    fills: { "0x8181": [venue({ tid: 990, px: "100", sz: "1", coin: "NEWCOIN" }), venue({ tid: 991, px: "100", sz: "1", coin: "NOTAPERP" }), venue({ tid: 992, px: "100", sz: "1" })] },
    coins: new Set(["BTC"]),
    coinsAfresh: new Set(["BTC", "NEWCOIN"]),
  });
  eq(
    "a market listed since the list was last read is found by asking the venue once more; one that is still not on it is left out",
    [ran(await creditFills(listedSince.deps, "fresh", FROM)), listedSince.rows.map((r) => r.coin), listedSince.state.coinsAsked],
    [[2, 40, 40, false], ["NEWCOIN", "BTC"], [false, true]]
  );
  const known = memoryLedger({ testers: { k: FROM - 1 }, addresses: { k: "0x8282" }, fills: { "0x8282": [venue({ tid: 995, px: "100", sz: "1" }), venue({ tid: 996, coin: "PURR/USDC", dir: "Buy" })] } });
  await creditFills(known.deps, "k", FROM);
  eq("…and the venue is not asked again for markets the list has, nor for a spot row", known.state.coinsAsked, [false]);

  // THE FULL RUN. The rule is widened (here: an earlier start instant). An
  // ordinary run never reads earlier than an hour before the account's last
  // row, so only a full run reaches what was left out before.
  const widened = memoryLedger({
    testers: { w: FROM - 30 * DAY },
    addresses: { w: "0x7171" },
    fills: { "0x7171": [venue({ tid: 1101, px: "100", sz: "1", time: FROM - 5 * DAY }), venue({ tid: 1102, px: "100", sz: "1", time: FROM - 4 * DAY }), venue({ tid: 1103, px: "100", sz: "1", time: FROM + DAY })] },
  });
  eq("(under today's start the account has one fill)", ran(await creditFills(widened.deps, "w", FROM)), [1, 20, 20, false]);
  const EARLIER = FROM - 10 * DAY;
  widened.state.readFrom.length = 0;
  eq("after the start is moved earlier, an ordinary run does not reach the older fills", [ran(await creditFills(widened.deps, "w", EARLIER)), widened.state.readFrom], [[0, 0, 20, false], [FROM + DAY - HOUR]]);
  widened.state.readFrom.length = 0;
  eq("…a full run reads from the start again and credits them", [ran(await creditFills(widened.deps, "w", EARLIER, { full: true })), widened.state.readFrom, widened.rows.length], [[2, 40, 60, false], [EARLIER], 3]);
  eq("…and a second full run writes nothing", ran(await creditFills(widened.deps, "w", EARLIER, { full: true })), [0, 0, 60, false]);
  // A full run over a list longer than one read, most of it written already.
  const sweep = memoryLedger({ testers: { s: FROM - 1 }, addresses: { s: "0x7272" }, fills: { "0x7272": Array.from({ length: 5 }, (_, i) => venue({ tid: 1201 + i, px: "5", sz: "1", time: FROM + (i + 1) * 2 * HOUR })) } }, { readCap: 3 });
  await creditFills(sweep.deps, "s", FROM);
  sweep.state.readFrom.length = 0;
  eq(
    "a full run pages through rows that are already written without jumping ahead",
    [ran(await creditFills(sweep.deps, "s", FROM, { full: true })), sweep.state.readFrom],
    [[0, 0, 5, false], [FROM, FROM + 6 * HOUR]]
  );

  // A tester with nothing on the venue.
  const quiet = memoryLedger({ testers: { quiet: FROM - 1 }, addresses: { quiet: "0xdddd" }, fills: {} });
  eq("a tester with no fills is eligible and earns nothing", ran(await creditFills(quiet.deps, "quiet", FROM)), [0, 0, 0, false]);

  eq("one diamond is a million millionths", MICRO, 1_000_000n);
}

runs()
  .catch((e) => {
    failed++;
    console.log(`FAIL  the credit runs threw: ${e instanceof Error ? e.message : String(e)}`);
  })
  .finally(() => {
    console.log(failed === 0 ? "\nAll fill-ledger checks passed." : `\n${failed} check(s) FAILED.`);
    process.exit(failed === 0 ? 0 : 1);
  });
