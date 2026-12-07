// Self-check for the perps fill ledger's rule (fillLedger.ts): the exact
// arithmetic, which venue rows are written, and a whole credit run against a
// ledger in memory. Pure: no database, no venue, no order. Run:
//   npx tsx src/features/perps/fillLedger.check.ts
import { perpsFillDiamonds } from "./fillDiamonds";
import {
  MICRO,
  PERPS_FILL_REWARDS_FROM_MS,
  amountMicrosFor,
  creditFills,
  decimalToMicros,
  diamondsAdded,
  microsToDecimal,
  notionalMicros,
  rewardRows,
  wholeDiamonds,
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
  ["-1", "1e3", "", "abc", "1.", ".5", " 1"].map((bad) => notionalMicros(bad, "1")),
  [null, null, null, null, null, null, null]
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
eq(
  "what a credit adds to a balance is the floor after less the floor before",
  [diamondsAdded(0n, 800_000n), diamondsAdded(800_000n, 800_000n), diamondsAdded(1_600_000n, 800_000n), diamondsAdded(107_957_100n, 500_000n), diamondsAdded(107_957_100n, 40_000n)],
  [0, 1, 1, 1, 0]
);

// ── Which venue rows are written ────────────────────────────────────────────
const FROM = PERPS_FILL_REWARDS_FROM_MS;
eq("fills count from 2026-12-07 00:00 UTC", new Date(FROM).toISOString(), "2026-12-07T00:00:00.000Z");
let nextTid = 1;
const venue = (over: Partial<VenueFill> = {}): VenueFill => {
  const tid = over.tid ?? nextTid++;
  return { coin: "BTC", px: "50000", sz: "0.01", side: "B", time: FROM + tid * 1_000, dir: "Open Long", oid: 500 + tid, tid, ...over };
};
const brief = (rows: readonly FillRewardRow[]) => rows.map((r) => `${r.tid}:${r.coin}:${r.side}:$${microsToDecimal(r.notionalMicros)}:◆${microsToDecimal(r.amountMicros)}`);
eq(
  "a buy and a sell of the same dollars earn the same",
  brief(rewardRows([venue({ tid: 11, side: "B" }), venue({ tid: 12, side: "A", dir: "Close Long" })], FROM)),
  ["11:BTC:buy:$500.000000:◆100.000000", "12:BTC:sell:$500.000000:◆100.000000"]
);
eq(
  "opening and closing, long and short, all four",
  rewardRows(
    [
      venue({ tid: 21, side: "B", dir: "Open Long" }),
      venue({ tid: 22, side: "A", dir: "Close Long" }),
      venue({ tid: 23, side: "A", dir: "Open Short" }),
      venue({ tid: 24, side: "B", dir: "Close Short" }),
    ],
    FROM
  ).map((r) => r.amountMicros),
  [100_000_000n, 100_000_000n, 100_000_000n, 100_000_000n]
);
eq("rows come out oldest first", rewardRows([venue({ tid: 33 }), venue({ tid: 31 }), venue({ tid: 32 })], FROM).map((r) => r.tid), ["31", "32", "33"]);
eq("the same venue trade listed twice is one row", rewardRows([venue({ tid: 41 }), venue({ tid: 41 })], FROM).length, 1);
eq("a fill before the start is not written; one at the start is", rewardRows([venue({ tid: 51, time: FROM - 1 }), venue({ tid: 52, time: FROM })], FROM).map((r) => r.tid), ["52"]);
eq(
  "a liquidation, an auto-deleverage and a settlement are not written",
  rewardRows([venue({ dir: "Liquidated Cross Long", side: "A" }), venue({ dir: "Auto-Deleveraging", side: "A" }), venue({ dir: "Settlement", side: "A" })], FROM),
  []
);
eq("the account's spot trades are not written", rewardRows([venue({ coin: "PURR/USDC", dir: "Buy" }), venue({ coin: "@107", dir: "Sell", side: "A" })], FROM), []);
eq(
  "a row whose figures cannot be read is not written",
  rewardRows(
    [
      venue({ px: "0" }),
      venue({ sz: "0" }),
      venue({ px: "abc" }),
      venue({ coin: "" }),
      venue({ side: "X" as "B" }),
      venue({ time: Number.NaN }),
      venue({ tid: -1 }),
      venue({ tid: 1.5 }),
      venue({ oid: Number.MAX_SAFE_INTEGER + 2 }),
    ],
    FROM
  ),
  []
);
eq("a fill worth under a millionth of a diamond is still a row", brief(rewardRows([venue({ tid: 61, px: "0.000004", sz: "1" })], FROM)), ["61:BTC:buy:$0.000004:◆0.000000"]);

// ── A whole credit run, against a ledger in memory ──────────────────────────
interface Stored extends FillRewardRow {
  userId: string;
  address: string;
}
function memoryLedger(setup: { testers: string[]; addresses: Record<string, string>; fills: Record<string, VenueFill[]> }) {
  const rows: Stored[] = [];
  const queue = new Map<string, Promise<unknown>>();
  const state = { venueReads: 0, venueDown: false, readFrom: [] as number[] };
  const pause = () => new Promise<void>((r) => setTimeout(r, 1));
  const tx: FillLedgerTx = {
    recorded: async (address, tids) => {
      await pause();
      return new Set(tids.filter((t) => rows.some((r) => r.tid === t && r.address === address)));
    },
    total: async (userId) => {
      await pause();
      return rows.filter((r) => r.userId === userId).reduce((s, r) => s + r.amountMicros, 0n);
    },
    insert: async (userId, address, add) => {
      await pause();
      // The table's key: one account's side of a trade, once.
      for (const r of add) if (!rows.some((x) => x.tid === r.tid && x.address === address)) rows.push({ ...r, userId, address });
    },
  };
  const deps: FillLedgerDeps = {
    isTester: async (userId) => setup.testers.includes(userId),
    addressOf: async (userId) => setup.addresses[userId] ?? null,
    creditedThrough: async (userId, address) => {
      const mine = rows.filter((r) => r.userId === userId && r.address === address);
      return mine.length ? Math.max(...mine.map((r) => r.filledAt)) : null;
    },
    readFills: async (address, fromMs) => {
      state.venueReads++;
      state.readFrom.push(fromMs);
      await pause();
      if (state.venueDown) throw new Error("the venue did not answer");
      // As the venue does: only what is at or after the time asked from.
      return (setup.fills[address] ?? []).filter((f) => f.time >= fromMs);
    },
    locked: (userId, fn) => {
      const run = (queue.get(userId) ?? Promise.resolve()).then(() => fn(tx));
      queue.set(
        userId,
        run.catch(() => undefined)
      );
      return run;
    },
  };
  return { deps, rows, state, setup };
}
const total = (rows: Stored[], userId: string) => microsToDecimal(rows.filter((r) => r.userId === userId).reduce((s, r) => s + r.amountMicros, 0n));

async function runs() {
  // A tester with two fills on the venue: $539.7855 and $5.
  const A = "0xaaaa";
  const led = memoryLedger({
    testers: ["tester"],
    addresses: { tester: A, outsider: "0xbbbb" },
    fills: {
      [A]: [venue({ tid: 101, px: "43885.0", sz: "0.0123" }), venue({ tid: 102, px: "2500", sz: "0.002", coin: "ETH", side: "A", dir: "Open Short" })],
      "0xbbbb": [venue({ tid: 201 })],
    },
  });

  eq("an account that is not on the tester list is told so", await creditFills(led.deps, "outsider", FROM), { eligible: false, reason: "not-a-tester" });
  eq("…the venue is not even read for it, and nothing is written", [led.state.venueReads, led.rows.length], [0, 0]);

  const first = await creditFills(led.deps, "tester", FROM);
  eq("a tester's first credit writes both fills and adds floor(107.9571 + 1) = 108", first, { eligible: true, fills: 2, added: 108 });
  eq("…the venue was asked from the start instant, for the tester's own address", [led.state.readFrom, led.rows.map((r) => r.address)], [[FROM], [A, A]]);
  eq("…each row keeps its own fraction", brief(led.rows), ["101:BTC:buy:$539.785500:◆107.957100", "102:ETH:sell:$5.000000:◆1.000000"]);

  eq("the same fills read again credit nothing", await creditFills(led.deps, "tester", FROM), { eligible: true, fills: 0, added: 0 });
  eq("…and write nothing", [led.rows.length, total(led.rows, "tester")], [2, "108.957100"]);
  eq(
    "…and that second read asked the venue from the start instant again: the last recorded fill is under an hour past it",
    led.state.readFrom,
    [FROM, FROM]
  );

  // A later fill of $0.25: 0.05 of a diamond. It carries 108.9571 to 109.0071.
  led.setup.fills[A].push(venue({ tid: 103, px: "0.25", sz: "1" }));
  eq("a later small fill adds the diamond its fraction completes", await creditFills(led.deps, "tester", FROM), { eligible: true, fills: 1, added: 1 });
  eq("…and only that fill was written", [led.rows.length, total(led.rows, "tester")], [3, "109.007100"]);

  // Three $4 fills at once: 2.4 diamonds on a balance of 109.0071.
  led.setup.fills[A].push(venue({ tid: 104, px: "4", sz: "1" }), venue({ tid: 105, px: "4", sz: "1" }), venue({ tid: 106, px: "4", sz: "1" }));
  eq("three $4 fills in one read add 2, as one $12 fill would", await creditFills(led.deps, "tester", FROM), { eligible: true, fills: 3, added: 2 });

  // A liquidation and an old fill arrive: neither is written.
  led.setup.fills[A].push(venue({ tid: 107, dir: "Liquidated Cross Long", side: "A" }), venue({ tid: 108, time: FROM - 60_000 }));
  eq("a liquidation and a fill from before the start credit nothing", await creditFills(led.deps, "tester", FROM), { eligible: true, fills: 0, added: 0 });

  // Two credits at the same moment (two tabs, a double fire).
  led.setup.fills[A].push(venue({ tid: 109, px: "100", sz: "1" }));
  const both = await Promise.all([creditFills(led.deps, "tester", FROM), creditFills(led.deps, "tester", FROM)]);
  eq("two credits at once write the fill once and add its 20 diamonds once", [both.map((r) => (r.eligible ? r.added : null)).sort(), led.rows.filter((r) => r.tid === "109").length], [[0, 20], 1]);

  // The venue is down: the run fails, nothing is written, nothing is lost.
  led.setup.fills[A].push(venue({ tid: 110, px: "50", sz: "1" }));
  led.state.venueDown = true;
  const before = led.rows.length;
  let threw = false;
  try {
    await creditFills(led.deps, "tester", FROM);
  } catch {
    threw = true;
  }
  eq("a venue that cannot be read fails the run and writes nothing", [threw, led.rows.length === before], [true, true]);
  led.state.venueDown = false;
  eq("…and the next run credits what was missed", await creditFills(led.deps, "tester", FROM), { eligible: true, fills: 1, added: 10 });

  // A tester with no wallet yet.
  const noWallet = memoryLedger({ testers: ["new"], addresses: {}, fills: {} });
  eq("a tester with no perps wallet yet is told so", await creditFills(noWallet.deps, "new", FROM), { eligible: false, reason: "no-wallet" });
  eq("…and the venue is not read", noWallet.state.venueReads, 0);

  // Two testers on the two sides of ONE venue trade: the venue gives both
  // rows the same trade id. Each made a fill; each is credited for theirs.
  const pair = memoryLedger({
    testers: ["maker", "taker"],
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
    [makerRun, takerRun, pair.rows.map((r) => `${r.userId}:${r.tid}:${r.side}`)],
    [{ eligible: true, fills: 1, added: 20 }, { eligible: true, fills: 1, added: 20 }, ["maker:401:buy", "taker:401:sell"]]
  );
  eq("…and each only once", [await creditFills(pair.deps, "maker", FROM), await creditFills(pair.deps, "taker", FROM), pair.rows.length], [{ eligible: true, fills: 0, added: 0 }, { eligible: true, fills: 0, added: 0 }, 2]);

  // One account's fill is one row whichever user it is credited through.
  const shared = memoryLedger({ testers: ["one", "two"], addresses: { one: "0xcccc", two: "0xcccc" }, fills: { "0xcccc": [venue({ tid: 301, px: "100", sz: "1" })] } });
  const one = await creditFills(shared.deps, "one", FROM);
  const two = await creditFills(shared.deps, "two", FROM);
  eq("one account's side of a trade is one row, whoever asks second", [one, two, shared.rows.map((r) => r.userId)], [{ eligible: true, fills: 1, added: 20 }, { eligible: true, fills: 0, added: 0 }, ["one"]]);

  // A long-running account: its rows end a day after the start. The next
  // run reads the venue from an hour before its last recorded fill, not from
  // the start, and still credits a trade the venue lists inside that hour.
  const DAY = 24 * 3_600_000;
  const busy = memoryLedger({
    testers: ["busy"],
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
    [busy.state.readFrom, later],
    [[FROM, FROM + DAY - 3_600_000], { eligible: true, fills: 2, added: 40 }]
  );
  eq("…and never from before the start instant", busy.state.readFrom.every((t) => t >= FROM), true);

  // A tester with nothing on the venue.
  const quiet = memoryLedger({ testers: ["quiet"], addresses: { quiet: "0xdddd" }, fills: {} });
  eq("a tester with no fills is eligible and earns nothing", await creditFills(quiet.deps, "quiet", FROM), { eligible: true, fills: 0, added: 0 });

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
