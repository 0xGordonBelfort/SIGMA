// Self-check for the pure parts of the orders server's edge: the two
// switches, the watcher's lease name and its loop, whether a list says that
// the watcher is running, and what the routes read from a request and write
// to an answer.
//   npx tsx src/lib/orders/server/routes.check.ts
// No server, no database, no network. The loop runs on a clock of its own;
// the requests are made here and go nowhere; what the watcher wrote down is a
// stand-in's to say. The last section reads the route files as text: what
// each must say in its own source. (edges.check.ts runs them.)
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  MAX_BODY_BYTES,
  NO_STORE,
  errorLine,
  fromAnotherSite,
  isOrderId,
  parseJsonObject,
  readBackRequest,
  readBodyText,
  readCheckAsset,
  readFlag,
  readListQuery,
  readPermitRequest,
  readTime,
  refusalBody,
} from "../../../app/api/orders/_shape";
import {
  CHECK_EVERY_SECONDS,
  CONFIRM_AFTER_MS,
  JUDGE_LEAST_MS,
  ORDER_LIMITS,
  SETTLE_ROOM_MS,
  SWAPS_AT_ONCE,
  SWEEP_EVERY_MS,
  SWEEP_JITTER_MS,
  SWEEP_LEASE_NAME,
  SWEEP_LEASE_RETRY_MS,
  SWEEP_LEASE_TTL_MS,
  SWEEP_LEASE_WAIT_MS,
  SWEEP_RUN_MS,
  WATCHER_SILENT_AFTER_MS,
} from "../constants";
import { LATE_ASK_MS, REQUEST_LIMIT_MS } from "../client";
import { REFUSAL_CODES, refusal } from "../copy";
import type { SweepResult } from "../service";
import {
  sawNothing,
  waitForLease,
  lookedName,
  SWEEP_MARGIN_MS,
  addSweep,
  emptyTotals,
  runSweepLoop,
  sweepLeaseName,
  type SweepRun,
  type SweepSchedule,
} from "./sweepLoop";
import { autofillSwitch, orderSwitches } from "./switches";

let passed = 0;
let failed = 0;
/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said and no error. */
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.log(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, got?: unknown): void {
  last = name;
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`FAIL  ${name}${got === undefined ? "" : `\n      got: ${text(got)}`}`);
}
const text = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x));
const same = (a: unknown, b: unknown) => text(a) === text(b);

// ─────────────────────────── the switches ───────────────────────────

function switches(): void {
  const NAMES = ["SPOT_ORDERS_ENABLED", "SPOT_ORDERS_WATCH_ENABLED", "SPOT_ORDERS_AUTOFILL_ENABLED", "SPOT_ORDERS_SIGNER_ID"] as const;
  const before = NAMES.map((n) => process.env[n]);
  const set = (name: (typeof NAMES)[number], value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  try {
    const VALUES = [undefined, "", "0", "true", "1"];
    const wrong: unknown[] = [];
    let rows = 0;
    for (const a of VALUES) {
      for (const b of VALUES) {
        set("SPOT_ORDERS_ENABLED", a);
        set("SPOT_ORDERS_WATCH_ENABLED", b);
        const s = orderSwitches();
        rows += 1;
        if (s.placing !== (a === "1") || s.watching !== (a === "1" && b === "1")) wrong.push([a, b, s]);
      }
    }
    check('placing is on only when SPOT_ORDERS_ENABLED is exactly "1"; watching only when both are (25 pairs)', rows === 25 && wrong.length === 0, wrong);

    set("SPOT_ORDERS_ENABLED", undefined);
    set("SPOT_ORDERS_WATCH_ENABLED", undefined);
    check("with neither set, everything is off", same(orderSwitches(), { placing: false, watching: false }), orderSwitches());

    set("SPOT_ORDERS_ENABLED", undefined);
    set("SPOT_ORDERS_WATCH_ENABLED", "1");
    check("the watcher's switch alone turns nothing on", same(orderSwitches(), { placing: false, watching: false }), orderSwitches());

    set("SPOT_ORDERS_ENABLED", "1");
    set("SPOT_ORDERS_WATCH_ENABLED", undefined);
    check("placing alone: orders are placed and are NOT watched", same(orderSwitches(), { placing: true, watching: false }), orderSwitches());

    const near = ["1 ", " 1", "01", "1.0", "on", "yes", "TRUE", "True", "enabled", "2", "１"];
    const turnedOn = near.filter((v) => {
      set("SPOT_ORDERS_ENABLED", v);
      set("SPOT_ORDERS_WATCH_ENABLED", v);
      const s = orderSwitches();
      return s.placing || s.watching;
    });
    check('nothing that is nearly "1" turns a switch on', turnedOn.length === 0, turnedOn);

    // Read when called: no restart, no second import.
    set("SPOT_ORDERS_ENABLED", "1");
    set("SPOT_ORDERS_WATCH_ENABLED", "1");
    const on = orderSwitches();
    set("SPOT_ORDERS_WATCH_ENABLED", "0");
    const watchOff = orderSwitches();
    set("SPOT_ORDERS_ENABLED", "0");
    const allOff = orderSwitches();
    check(
      "a changed value is the next call's answer",
      same([on, watchOff, allOff], [
        { placing: true, watching: true },
        { placing: true, watching: false },
        { placing: false, watching: false },
      ]),
      [on, watchOff, allOff]
    );
    check("the answer is a fresh object each time", orderSwitches() !== orderSwitches());

    // Orders that fill by themselves: a third one, which counts only with both.
    const fills: unknown[] = [];
    for (const a of ["1", "0"]) {
      for (const b of ["1", "0"]) {
        for (const c of [...VALUES, ...near]) {
          set("SPOT_ORDERS_ENABLED", a);
          set("SPOT_ORDERS_WATCH_ENABLED", b);
          set("SPOT_ORDERS_AUTOFILL_ENABLED", c);
          if (autofillSwitch().on !== (a === "1" && b === "1" && c === "1")) fills.push([a, b, c, autofillSwitch()]);
        }
      }
    }
    check('orders fill by themselves only when SPOT_ORDERS_AUTOFILL_ENABLED is exactly "1" and both of the others are', fills.length === 0, fills);
    const ids = [undefined, "", "  ", "a-key", " a-key "].map((v) => {
      set("SPOT_ORDERS_SIGNER_ID", v);
      return autofillSwitch().signerId;
    });
    check("the key's id, or none", same(ids, [null, null, null, "a-key", "a-key"]), ids);
  } finally {
    NAMES.forEach((n, i) => set(n, before[i]));
  }
  check(
    "the environment is left as it was found",
    NAMES.every((n, i) => process.env[n] === before[i])
  );
}

// ─────────────────────────── the lease's name ───────────────────────────

function leaseName(): void {
  check(
    "a lease is named by the job and its two networks",
    sweepLeaseName({ cluster: "devnet", evmChainId: 46630 }) === `${SWEEP_LEASE_NAME}:devnet:46630`,
    sweepLeaseName({ cluster: "devnet", evmChainId: 46630 })
  );
  check(
    "no Robinhood network is said, not left blank",
    sweepLeaseName({ cluster: "mainnet-beta", evmChainId: null }) === `${SWEEP_LEASE_NAME}:mainnet-beta:none`,
    sweepLeaseName({ cluster: "mainnet-beta", evmChainId: null })
  );
  check("a network numbered 0 is still a network", sweepLeaseName({ cluster: "devnet", evmChainId: 0 }).endsWith(":devnet:0"), sweepLeaseName({ cluster: "devnet", evmChainId: 0 }));
  const names = [
    sweepLeaseName({ cluster: "devnet", evmChainId: 46630 }),
    sweepLeaseName({ cluster: "mainnet-beta", evmChainId: 46630 }),
    sweepLeaseName({ cluster: "devnet", evmChainId: 4663 }),
    sweepLeaseName({ cluster: "devnet", evmChainId: null }),
  ];
  check("deployments on different networks hold different leases", new Set(names).size === names.length, names);
  check(
    "two instances of one deployment hold the same one",
    sweepLeaseName({ cluster: "devnet", evmChainId: 46630 }) === sweepLeaseName({ evmChainId: 46630, cluster: "devnet" })
  );
}

// ─────────────────────────── the [id] of a path ───────────────────────────

function orderIds(): void {
  const good = ["cm51x0q9k0001abcd2efgh3ij4", "clzzzzzzz0000zzzzzzzzzzzzz", "abcdefgh", "A1b2C3d4", "a".repeat(64)];
  check("a generated id is an id (letters and digits, 8 to 64)", good.every(isOrderId), good.filter((v) => !isOrderId(v)));
  const bad: unknown[] = [
    "",
    "abcdefg",
    "a".repeat(65),
    "check",
    "cron",
    "fill",
    "cm51x0q9k0001abcd2efgh3ij4\n",
    " cm51x0q9k0001abcd2efgh3ij4",
    "cm51x0q9-0001-abcd",
    "cm51x0q9_0001abcd",
    "../../etc/passwd",
    "abcdefgh/fill",
    "abcdefgh?x=1",
    "abcdefgh%00",
    "abcdefgh.json",
    "1 OR 1=1--",
    "ａｂｃｄｅｆｇｈ",
    "abcdefgé",
    undefined,
    null,
    12345678,
    ["abcdefgh"],
    { id: "abcdefgh" },
  ];
  check("nothing else is: too short, too long, any other character, any other type", !bad.some(isOrderId), bad.filter(isOrderId));
}

// ─────────────────────────── what is asked of the permission ───────────────────────────

function permission(): void {
  const signature = `MEUCIQ${"aB3+/".repeat(18)}==`;
  const good: [Record<string, unknown>, unknown][] = [
    [{ do: "ask", rules: 1 }, { do: "ask", rules: 1 }],
    [{ do: "ask", rules: 1, keys: true }, { do: "ask", rules: 1, keys: true }],
    [{ do: "ask", rules: 1, keys: false, more: "?" }, { do: "ask", rules: 1 }],
    [{ do: "on", rules: 12, userId: "somebody" }, { do: "on", rules: 12 }],
    [{ do: "off", rules: "?" }, { do: "off" }],
    [{ do: "on", rules: 1, askedAt: 1_766_700_000_000, keys: true }, { do: "on", rules: 1, askedAt: 1_766_700_000_000 }],
    [{ do: "off", askedAt: 0 }, { do: "off", askedAt: 0 }],
    [{ do: "ask", rules: 1, askedAt: 12 }, { do: "ask", rules: 1 }],
    [{ do: "give", askId: "0b9d1d8e-1f7f-4f0e-9d2b-6f1f0e1d2c3b", signature }, { do: "give", askId: "0b9d1d8e-1f7f-4f0e-9d2b-6f1f0e1d2c3b", signature }],
  ];
  const misread = good.filter(([sent, want]) => !same(readPermitRequest(sent), want));
  check("what a page asks of the permission is read as it was sent, and nothing beside it", misread.length === 0, misread);
  const none: Record<string, unknown>[] = [
    {},
    { do: "" },
    { do: "ASK", rules: 1 },
    { do: ["off"] },
    { do: "ask" },
    { do: "on", rules: "1" },
    { do: "on", rules: 0 },
    { do: "on", rules: 1.5 },
    { do: "on", rules: Infinity },
    { do: "ask", rules: 1, keys: "yes" },
    { do: "ask", rules: 1, keys: null },
    ...[-1, 1.5, "12", null, Infinity, 2 ** 60, [12]].flatMap((askedAt) => [{ do: "on", rules: 1, askedAt }, { do: "off", askedAt }]),
    { do: "give" },
    { do: "give", askId: "0b9d1d8e-1f7f", signature: 12 },
    { do: "give", askId: "short", signature },
    { do: "give", askId: "a".repeat(65), signature },
    { do: "give", askId: "../../../etc/passwd", signature },
    { do: "give", askId: "0b9d1d8e-1f7f", signature: "" },
    { do: "give", askId: "0b9d1d8e-1f7f", signature: "a".repeat(201) },
    { do: "give", askId: "0b9d1d8e-1f7f", signature: `${signature}\r\nx: y` },
    { do: "give", askId: "0b9d1d8e-1f7f", signature: `${signature}, ${signature}` },
  ];
  const taken = none.filter((b) => readPermitRequest(b) !== null);
  check("nothing else is read as one", taken.length === 0, taken);
}

// ─────────────────────────── what goes back into dollars ───────────────────────────

function goingBack(): void {
  const swap = { key: "cm0000000000000000000swap", units: "510000000" };
  const read = { key: swap.key, units: 510_000_000n };
  const [solana, robinhood] = ["WaLLet1111111111111111111111111111111111111", "0x00000000000000000000000000000000000000Aa"];
  const order = "cm00000000000000000000001";
  const good: [Record<string, unknown>, unknown][] = [
    [{ do: "back" }, { do: "back", came: [] }],
    [{ do: "back", came: [], userId: "somebody", left: "?" }, { do: "back", came: [] }],
    [{ do: "back", came: [{ ...swap, wallet: solana, userId: "somebody" }] }, { do: "back", came: [read] }],
    [{ do: "back", came: [swap, { key: "other_swap-1", units: "0" }] }, { do: "back", came: [read, { key: "other_swap-1", units: 0n }] }],
    [{ do: "back", came: Array(SWAPS_AT_ONCE).fill(swap) }, { do: "back", came: Array(SWAPS_AT_ONCE).fill(read) }],
    [{ do: "look" }, { do: "look", came: [] }],
    [{ do: "look", came: [{ ...swap, swap: "?" }], userId: "somebody" }, { do: "look", came: [read] }],
    [{ do: "aside", chain: "robinhood", wallet: robinhood, userId: "bob" }, { do: "aside", chain: "robinhood", wallet: robinhood.toLowerCase(), but: null }],
    [{ do: "aside", chain: "solana", wallet: solana, but: order }, { do: "aside", chain: "solana", wallet: solana, but: order }],
  ];
  const misread = good.filter(([sent, want]) => !same(readBackRequest(sent), want));
  check("what a page says and asks of the coin that is left is read as it was sent, and nothing beside it", misread.length === 0, misread);
  const odd: unknown[] = [
    null,
    "swap",
    {},
    ...["short", "", undefined, 7, "with a space in it", "a".repeat(65), "../../../etc/passwd"].map((key) => ({ ...swap, key })),
    ...["-1", "1.5", "", "0x10", 510_000_000, "9".repeat(31), null, undefined].map((units) => ({ ...swap, units })),
  ];
  const none: Record<string, unknown>[] = [
    {},
    { do: "" },
    { do: ["back"] },
    { do: "undo", came: [swap] },
    { do: "looks", came: [swap] },
    { do: "look", came: "swap" },
    { do: "look", came: Array(SWAPS_AT_ONCE + 1).fill(swap) },
    { do: "back", came: null },
    { do: "back", came: swap },
    { do: "back", came: "swap" },
    { do: "back", came: Array(SWAPS_AT_ONCE + 1).fill(swap) },
    // (One that cannot be read: its page would take the others for heard.)
    ...odd.map((it) => ({ do: "back", came: [swap, it] })),
    { do: "aside" },
    { do: "aside", chain: "solana" },
    { do: "aside", wallet: solana },
    { do: "aside", chain: "solana", wallet: robinhood },
    { do: "aside", chain: "base", wallet: robinhood },
    { do: "aside", chain: "solana", wallet: solana, but: "short" },
    { do: "aside", chain: "solana", wallet: solana, but: 5 },
  ];
  const taken = none.filter((b) => readBackRequest(b) !== null);
  check("nothing else is read as one", taken.length === 0, taken);
}

// ─────────────────────────── a request's body ───────────────────────────

const post = (body: BodyInit | null, headers: Record<string, string> = {}): Request =>
  new Request("http://orders.test/api/orders", { method: "POST", body, headers, duplex: "half" } as RequestInit);

/** A body sent in pieces, with no length said, that notes whether its reader
 *  walked away. */
function pieces(sizes: number[], fill = 97): { body: ReadableStream<Uint8Array>; state: { sent: number; cancelled: boolean } } {
  const state = { sent: 0, cancelled: false };
  let i = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (i >= sizes.length) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(sizes[i]).fill(fill));
        state.sent += 1;
        i += 1;
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 }
  );
  return { body, state };
}

async function bodies(): Promise<void> {
  check("an object is an object", same(parseJsonObject('{"kind":"limit-buy","levelUsd":1.5}'), { kind: "limit-buy", levelUsd: 1.5 }));
  const notObjects = [null, "", " ", "nope", "{", "[]", '[{"a":1}]', "null", "3", '"text"', "true", "undefined"];
  check("no body, text that is not JSON, a list, a number, a string, null: none is a body", notObjects.every((t) => parseJsonObject(t) === null), notObjects.filter((t) => parseJsonObject(t) !== null));

  const small = JSON.stringify({ claimId: "c".repeat(36), outcome: "sent", txId: "5".repeat(88), detail: "d".repeat(200) });
  check("the longest real body is far inside the limit", small.length < MAX_BODY_BYTES / 4, small.length);
  check("a body is read as it was sent", (await readBodyText(post(small))) === small);

  const atLimit = "a".repeat(MAX_BODY_BYTES);
  check("a body exactly at the limit is read", (await readBodyText(post(atLimit))) === atLimit);
  check("one byte over is not", (await readBodyText(post(`${atLimit}a`))) === null);
  // The limit is bytes: each of these characters is two.
  check("the limit counts bytes, not characters", (await readBodyText(post("é".repeat(MAX_BODY_BYTES / 2 + 1)))) === null);
  check("and a body of two-byte characters inside it is read whole", (await readBodyText(post("é".repeat(MAX_BODY_BYTES / 2)))) === "é".repeat(MAX_BODY_BYTES / 2));

  // A body that SAYS it is too long is refused without being read at all.
  const declared = post("{}", { "content-length": String(MAX_BODY_BYTES + 1) });
  check("a body that says it is too long is refused unread", (await readBodyText(declared)) === null && declared.bodyUsed === false, declared.bodyUsed);

  // A body that says nothing of its length, and is too long, is dropped
  // part-way: the rest is never asked for.
  const long = pieces([2_000, 2_000, 2_000, 2_000, 2_000]);
  const longRead = await readBodyText(post(long.body));
  check("a body in pieces with no length said is refused once it is too long", longRead === null);
  check("and the rest of it is never asked for", long.state.cancelled && long.state.sent === 3, long.state);

  // A body that lies: says it is short, and is not.
  const liar = pieces([3_000, 3_000]);
  check("a body that says it is short and is not is refused all the same", (await readBodyText(post(liar.body, { "content-length": "10" }))) === null);

  const fits = pieces([1_000, 1_000, 1_000]);
  const fitsRead = await readBodyText(post(fits.body));
  check("a body in pieces inside the limit is read whole", fitsRead === "a".repeat(3_000) && !fits.state.cancelled, fitsRead?.length);

  // One character cut in two by the pieces it arrived in.
  const e = new TextEncoder().encode('{"note":"é"}');
  const cut = e.findIndex((b) => b === 0xc3) + 1;
  let n = 0;
  const split = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (n === 0) controller.enqueue(e.slice(0, cut));
      else if (n === 1) controller.enqueue(e.slice(cut));
      else controller.close();
      n += 1;
    },
  });
  check("a character split across two pieces is still that character", same(parseJsonObject(await readBodyText(post(split))), { note: "é" }));

  const broken = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error("the connection dropped"));
    },
  });
  check("a body that cannot be read is no body", (await readBodyText(post(broken))) === null);

  const none = new Request("http://orders.test/api/orders/abcdefgh/fill", { method: "POST" });
  check("a request with no body reads as empty, which is not an object", (await readBodyText(none)) === "" && parseJsonObject("") === null);

  check("the limit can be set for one read", (await readBodyText(post("12345"), 4)) === null && (await readBodyText(post("1234"), 4)) === "1234");
}

// ─────────────────────────── which asset ───────────────────────────

function assets(): void {
  const q = (s: string) => readListQuery(new URLSearchParams(s));
  check("no filter: every order, ended ones too", same(q(""), { ok: true, liveOnly: false }), q(""));
  check("live=1: the ones that can still act", same(q("live=1"), { ok: true, liveOnly: true }), q("live=1"));
  const odd = ["true", "0", "", "yes", "11", " 1", "1&live=1", "1&live=0"].map((v) => `live=${v}`);
  check('"live" is 1 or is not there: anything else is refused, never read as "no"', odd.every((s) => {
    const r = q(s);
    return !r.ok && r.refusal.code === "INVALID_BODY" && r.refusal.message === "That request could not be read. Nothing was changed.";
  }), odd.filter((s) => q(s).ok));
  const flag = (s: string) => readFlag(new URLSearchParams(s), "held");
  check("and so is every such option", flag("held=1") === true && flag("") === false && flag("live=1") === false && ["held=true", "held=0", "held=", "held", "held=1&held=1"].every((s) => flag(s) === null));
  const time = (s: string) => readTime(new URLSearchParams(s), "askedAt");
  check("a time is a whole number of milliseconds", time("askedAt=1766700000000") === 1_766_700_000_000 && time("askedAt=0") === 0 && time("held=1&askedAt=12") === 12);
  const noTime = ["", "askedAt=", "askedAt", "askedAt=soon", "askedAt=-5", "askedAt=1.5", "askedAt=1e12", "askedAt=+5", "askedAt=%205", "askedAt=0x10", `askedAt=${"9".repeat(16)}`, "askedAt=NaN", "askedAt=Infinity", "askedAt=1&askedAt=2", "askedat=5"];
  check("anything else is none, and nothing is refused over it", noTime.every((s) => time(s) === null), noTime.filter((s) => time(s) !== null));
  check(
    "chain and address name one asset",
    same(q("chain=solana&address=So11111111111111111111111111111111111111112&live=1"), {
      ok: true,
      asset: { chain: "solana", address: "So11111111111111111111111111111111111111112" },
      liveOnly: true,
    }),
    q("chain=solana&address=So11111111111111111111111111111111111111112&live=1")
  );
  const halves = ["chain=solana", "address=So1111", "chain=&address=", "chain=solana&address=", "chain=&address=So1111", `chain=${"c".repeat(33)}&address=x`, `chain=solana&address=${"a".repeat(129)}`];
  check("half a filter, an empty one or an overlong one is refused, never dropped", halves.every((s) => {
    const r = q(s);
    return !r.ok && r.refusal.code === "INVALID_ASSET";
  }), halves.filter((s) => q(s).ok));
  check("an account named in a query is not read", same(q("userId=someone&chain=base&address=0xabc"), { ok: true, asset: { chain: "base", address: "0xabc" }, liveOnly: false }), q("userId=someone&chain=base&address=0xabc"));

  check("a look names its asset as { chain, address }", same(readCheckAsset({ chain: " solana ", address: " Mint1111 " }), { chain: "solana", address: "Mint1111" }), readCheckAsset({ chain: " solana ", address: " Mint1111 " }));
  const notAssets = [{}, { chain: "solana" }, { address: "Mint1111" }, { chain: 1, address: "Mint1111" }, { chain: "solana", address: ["Mint1111"] }, { chain: "", address: "Mint1111" }, { chain: "solana", address: "   " }, { asset: { chain: "solana", address: "Mint1111" } }];
  check("anything else is not an asset", notAssets.every((b) => readCheckAsset(b) === null), notAssets.filter((b) => readCheckAsset(b) !== null));
  const carried = readCheckAsset({ chain: "solana", address: "Mint1111", userId: "someone-else", accountId: "someone-else" });
  check("an account named in a body is not read: only the chain and the address come through", same(carried, { chain: "solana", address: "Mint1111" }), carried);
}

// ─────────────────────────── where a request came from ───────────────────────────

function origins(): void {
  const from = (site?: string) => fromAnotherSite(new Headers(site === undefined ? {} : { "sec-fetch-site": site }));
  check("the app's own page is let through", from("same-origin") === false);
  check("a request no page made (typed, a script, a job) is let through", from("none") === false && from() === false);
  check("another site's page is not", from("cross-site") === true);
  check("nor a sibling site's: the same site is not the same origin", from("same-site") === true);
  check("an answer the browser cannot have given is not trusted", from("") === true && from("SAME-ORIGIN") === true && from("same-origin, none") === true);
}

// ─────────────────────────── answers ───────────────────────────

function answers(): void {
  const wrong = REFUSAL_CODES.filter((code) => {
    const r = refusal(code);
    const body = refusalBody(r);
    return !(body.error === code && body.message === r.message && same(Object.keys(body), ["error", "message"]) && r.status >= 400 && r.status < 600);
  });
  check(`every refusal (${REFUSAL_CODES.length}) is sent as its code and its sentence, and nothing more`, wrong.length === 0, wrong);

  const priced = refusalBody(refusal("LEVEL_NOT_UNDER_PRICE", { priceUsd: 0.0000123 }));
  check("a refusal about the level's side carries the server's price", same(priced, { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price", priceUsd: 0.0000123 }), priced);
  const moved = refusal("PRICE_MOVED", { priceUsd: 74.5 });
  check("a price that is another one than the chart showed is said, with what it is now", moved.status === 422 && same(refusalBody(moved), { error: "PRICE_MOVED", message: "The price has moved since you set this. Check it and set it again.", priceUsd: 74.5 }), refusalBody(moved));
  check("a price of 0 would still be sent: only a missing one is left out", same(Object.keys(refusalBody({ code: "LEVEL_NOT_REACHED", status: 409, message: "m", priceUsd: 0 })), ["error", "message", "priceUsd"]));
  const swap = { key: "cm0000000000000000000swap", chain: "solana", wallet: "w", units: "710000000" };
  const open = [{ key: "cm000000000000000000other", ago: 12_000 }, { key: "cm0000000000000000000mine", ago: 3_000, its: true }];
  const poor = [{ swap }, { open }, {}].map((of) => refusalBody(refusal("NOT_ENOUGH_FUNDS", { message: "m", ...of })));
  const said = { error: "NOT_ENOUGH_FUNDS", message: "m" };
  check("a refusal about money says what its page is to swap, or to find out first, where there is such a thing", same(poor, [{ ...said, swap }, { ...said, open }, said]), poor);
  check("a truer sentence than the table's is passed on as it is", refusalBody(refusal("STOCK_SELL_NOT_AVAILABLE", { message: "Selling NVDAX isn't available from Sigma yet." })).message === "Selling NVDAX isn't available from Sigma yet.");
  check("the HTTP answer is the refusal's own, and is not repeated in the body", !("status" in refusalBody(refusal("NOT_FOUND"))) && refusal("NOT_FOUND").status === 404);
  check(
    "no such order is one answer, whoever's the order is and whatever was wrong with the id",
    same(refusalBody(refusal("NOT_FOUND")), { error: "NOT_FOUND", message: "That order doesn't exist." })
  );
  check("the table's answers before the service: not ready is 503, an unreadable body is 400", refusal("ORDERS_NOT_READY").status === 503 && refusal("INVALID_BODY").status === 400);
  check("every answer says it must not be kept", same(NO_STORE, { "cache-control": "private, no-store" }));
  const limits = Object.entries(ORDER_LIMITS);
  check("each kind of call has a limit that is a real one", limits.length >= 5 && limits.every(([, l]) => Number.isInteger(l.max) && l.max > 0 && l.windowMs >= 1_000), limits);
}

// ─────────────────────────── the log ───────────────────────────

function logLines(): void {
  check("an error leaves its message", errorLine(new Error("could not reach the store")) === "could not reach the store");
  check("on one line", errorLine(new Error("Invalid invocation:\n\n\n  The table does not exist.\n")) === "Invalid invocation: The table does not exist.");

  const loaded = Object.assign(new Error("write failed", { cause: new Error("secret-cause") }), {
    meta: { target: "secret-meta" },
    clientVersion: "secret-version",
  });
  const line = errorLine(loaded);
  check("and nothing that hangs on it: no cause, no stack, no extra field", line === "write failed" && !/secret|routes\.check|at /.test(line), line);

  const withIds = errorLine(new Error("order cm51x0q9k0001abcd2efgh3ij4 cannot fill from open (claim 3F2B8C1E-9a4d-4e6f-8b7a-1c2d3e4f5a6b)"));
  check("anything shaped like an id is taken out", withIds === "order [id] cannot fill from open (claim [id])", withIds);
  const words = "createPrismaOrderStore is not a function; cannot read characteristically long words";
  check("a long word is not taken for an id", errorLine(new Error(words)) === words, errorLine(new Error(words)));
  const address = errorLine(new Error("Can't reach the server at postgresql://postgres.abcdefghijklmnopqrst:hunter2@db.example.test:6543/postgres"));
  check("the login in an address it quotes is taken out", address === "Can't reach the server at postgresql://[not printed]@db.example.test:6543/postgres", address);
  const node = errorLine(new Error("fetch failed: https://node.example.test/v2/a-key?api-key=another#x (after 2 tries), then http://10.0.0.1:8899/ and https://plain.example.test"));
  check("and what follows the host of a web address, where a node's key is kept", node === "fetch failed: https://node.example.test/[not printed] (after 2 tries), then http://10.0.0.1:8899/[not printed] and https://plain.example.test", node);

  const long = errorLine(new Error(`Invalid call in a file: ${"x ".repeat(400)}Can't reach the database.`));
  check("a long message is cut to a line and keeps its start and its end", long.length === 300 && long.startsWith("Invalid call in a file:") && long.endsWith("Can't reach the database."), [long.length, long.slice(0, 30), long.slice(-30)]);

  check("an error with no message leaves its name", errorLine(new TypeError("")) === "TypeError");
  check("a thrown string is itself", errorLine("  no\ngood ") === "no good");
  const thrown = [{ userId: "someone", body: { levelUsd: 1 } }, 42, null, undefined, ["x"]];
  check("anything else that was thrown is never written out", thrown.every((t) => errorLine(t) === "an error with no message"), thrown.map(errorLine));
}

// ─────────────────────────── the watcher's loop ───────────────────────────

const T0 = 1_800_000_000_000;
/** The cron route's own figures: its limit is read from its source below. */
const ROUTE_LIMIT_MS = 60_000;
const PLAN: Omit<SweepSchedule, "startedAt"> = {
  everyMs: SWEEP_EVERY_MS,
  runMs: SWEEP_RUN_MS,
  hardStopMs: ROUTE_LIMIT_MS - SWEEP_MARGIN_MS,
};

const look = (over: Partial<SweepResult> = {}): SweepResult => ({
  paused: false,
  scanned: 5,
  assets: 2,
  priced: 5,
  blind: 0,
  unread: 0,
  triggered: 0,
  rearmed: 0,
  expired: 0,
  filled: 0,
  released: 0,
  failed: 0,
  errors: 0,
  capped: 0,
  deferred: 0,
  sent: 0,
  handedBack: 0,
  because: null,
  trouble: null,
  next: null,
  ...over,
});

interface World {
  /** How long each look takes; the last figure repeats. */
  passMs?: number[];
  /** How long each renewal takes: one figure for all, or one per renewal. */
  renewMs?: number | ((n: number) => number);
  /** What the nth look (from 0) finds. A throw is a look that fails. */
  sweep?: (n: number) => SweepResult;
  /** What the nth renewal (from 0) answers. */
  renew?: (n: number) => boolean;
  /** Is the watcher on, at this time since the run began? */
  watching?: (sinceMs: number) => boolean;
  /** How much longer than asked each sleep lasts. Under zero: the clock is
   *  set back while the run sleeps. */
  oversleepMs?: number;
  /** The clock stands still: nothing here moves it. */
  frozen?: boolean;
  release?: () => void;
  /** Writing down that a look was finished fails. */
  lookedFails?: boolean;
  /** Where the run before this one stopped. A throw is a row that cannot be
   *  read. */
  from?: () => string | null;
  /** How much earlier or later than due the nth wait (from 0) aims. */
  jitterMs?: (n: number) => number;
  /** How long before the loop the route began. */
  lateMs?: number;
}

/** One run on a clock of its own: nothing here waits for real. */
async function runWorld(w: World, plan: Omit<SweepSchedule, "startedAt"> = PLAN) {
  let now = T0 + (w.lateMs ?? 0);
  const calls: string[] = [];
  const starts: number[] = [];
  const sleeps: number[] = [];
  /** After which look (from 1) each "finished a look" was written. */
  const marks: number[] = [];
  /** ... and where it said that look had stopped. */
  const stops: (string | null)[] = [];
  /** What each look was handed: how long it has, and where to go on from. */
  const given: { withinMs: number; after: string | null }[] = [];
  let waits = 0;
  let looks = 0;
  let renewals = 0;
  let releases = 0;
  let outcome: SweepRun | null = null;
  let threw: unknown = null;
  try {
    outcome = await runSweepLoop(
      {
        now: () => now,
        sleep: async (ms) => {
          calls.push("sleep");
          sleeps.push(ms);
          if (!w.frozen) now += ms + (w.oversleepMs ?? 0);
        },
        watching: () => {
          calls.push("switch");
          return w.watching ? w.watching(now - T0) : true;
        },
        renew: async () => {
          calls.push("renew");
          const n = renewals;
          renewals += 1;
          if (!w.frozen) now += typeof w.renewMs === "function" ? w.renewMs(n) : (w.renewMs ?? 0);
          return w.renew ? w.renew(n) : true;
        },
        from: async () => {
          calls.push("from");
          return w.from ? w.from() : null;
        },
        ...(w.jitterMs ? { jitter: () => w.jitterMs!(waits++) } : {}),
        sweep: async (withinMs, after) => {
          calls.push("sweep");
          given.push({ withinMs, after });
          starts.push(now - T0);
          const n = looks;
          looks += 1;
          // A check must fail, not hang: a loop that never ends is ended here.
          if (looks > 200) throw new Error("the loop did not stop");
          const took = w.passMs ?? [2_000];
          if (!w.frozen) now += took[Math.min(n, took.length - 1)];
          return w.sweep ? w.sweep(n) : look();
        },
        looked: async (next) => {
          marks.push(looks);
          stops.push(next);
          if (w.lookedFails) throw new Error("the row could not be written");
        },
        release: async () => {
          calls.push("release");
          releases += 1;
          w.release?.();
        },
      },
      { startedAt: T0, ...plan }
    );
  } catch (e) {
    threw = e;
  }
  return { outcome, threw, calls, starts, sleeps, marks, stops, given, looks, renewals, releases, endedAt: now - T0 };
}

async function loop(): Promise<void> {
  // ── Nothing to watch ──
  {
    const r = await runWorld({ sweep: () => look({ scanned: 0, assets: 0, priced: 0 }) });
    check("an empty look ends the run: one look, no wait", r.outcome?.stopped === "idle" && r.outcome.passes === 1 && r.sleeps.length === 0, [r.outcome, r.sleeps]);
    check("and the lease is given back", same(r.calls, ["renew", "from", "sweep", "release"]), r.calls);
  }
  {
    const r = await runWorld({ sweep: (n) => (n < 2 ? look() : look({ scanned: 0, assets: 0, priced: 0 })) });
    check("an empty look later in a run ends it there", r.outcome?.stopped === "idle" && r.outcome.passes === 3 && same(r.starts, [0, 15_000, 30_000]), [r.outcome?.stopped, r.starts]);
  }

  // ── Live orders: every fifteen seconds until the run's end ──
  {
    const r = await runWorld({ sweep: () => look({ triggered: 1, filled: 2, errors: 1 }) });
    check("with live orders it looks every SWEEP_EVERY_MS, counted from when each look STARTED", same(r.starts, [0, 15_000, 30_000, 45_000]) && same(r.sleeps, [13_000, 13_000, 13_000]), [r.starts, r.sleeps]);
    check("and ends when no further look could start before SWEEP_RUN_MS", r.outcome?.stopped === "deadline" && r.outcome.passes === 4 && r.endedAt === 47_000, [r.outcome?.stopped, r.outcome?.passes, r.endedAt]);
    check("the lease is renewed before every look, and the switch read before every look but the first", same(r.calls, ["renew", "from", "sweep", "sleep", "switch", "renew", "sweep", "sleep", "switch", "renew", "sweep", "sleep", "switch", "renew", "sweep", "release"]), r.calls);
    check("the counts of every look are added up", same(r.outcome?.totals, { ...emptyTotals(), scanned: 20, assets: 8, priced: 20, triggered: 4, filled: 8, errors: 4 }), r.outcome?.totals);
  }
  {
    const r = await runWorld({ passMs: [0] });
    check("a look that takes no time at all changes nothing about the pace", same(r.starts, [0, 15_000, 30_000, 45_000]) && same(r.sleeps, [15_000, 15_000, 15_000]), [r.starts, r.sleeps]);
  }
  {
    // The renewal is part of the look it comes before.
    const r = await runWorld({ renewMs: 400, passMs: [1_000] });
    check("the pace is kept from before the renewal, so a slow renewal does not stretch it", same(r.starts, [400, 15_400, 30_400, 45_400]), r.starts);
  }

  // ── Slow looks ──
  {
    const r = await runWorld({ passMs: [20_000] });
    check("a look that outlasts the interval is followed at once, never stacked", same(r.starts, [0, 20_000]) && r.sleeps.length === 0, [r.starts, r.sleeps]);
    check("and a third, which could not end in time, is not started", r.outcome?.stopped === "deadline" && r.outcome.passes === 2 && r.endedAt === 40_000, [r.outcome, r.endedAt]);
  }
  {
    const r = await runWorld({ passMs: [12_000] });
    check("the fourth look is not started when the longest so far would carry it past the hard stop", same(r.starts, [0, 15_000, 30_000]) && r.outcome?.stopped === "deadline" && same(r.sleeps, [3_000, 3_000]), [r.starts, r.sleeps, r.outcome?.stopped]);
  }
  {
    const r = await runWorld({ passMs: [10_000] });
    check("and is started when it would end exactly on it", same(r.starts, [0, 15_000, 30_000, 45_000]) && r.endedAt === PLAN.hardStopMs, [r.starts, r.endedAt]);
  }
  {
    // One slow look early is remembered for the rest of the run.
    const r = await runWorld({ passMs: [1_000, 14_000, 1_000] });
    check("the LONGEST look of the run is the measure, not the last", same(r.starts, [0, 15_000, 30_000]) && r.outcome?.stopped === "deadline", [r.starts, r.outcome?.stopped]);
  }
  {
    const r = await runWorld({ passMs: [58_000] });
    check("a first look that runs to the limit is followed by nothing", r.outcome?.passes === 1 && r.outcome.stopped === "deadline" && r.sleeps.length === 0, [r.outcome, r.sleeps]);
  }

  // ── The run's end ──
  {
    const r = await runWorld({}, { everyMs: 25_000, runMs: 50_000, hardStopMs: 55_000 });
    check("a look due exactly at the run's end is not started", same(r.starts, [0, 25_000]) && r.outcome?.stopped === "deadline" && r.sleeps.length === 1, [r.starts, r.sleeps]);
  }
  {
    const r = await runWorld({ oversleepMs: 40_000 });
    check("a wait that overruns past the run's end starts nothing after it", same(r.starts, [0]) && r.outcome?.stopped === "deadline" && r.renewals === 1, [r.starts, r.outcome?.stopped, r.renewals]);
  }
  {
    const r = await runWorld({ oversleepMs: 9_000, passMs: [4_000] });
    // Looks at 0 and 24 000 (due at 15 000, woke 9 000 late); the next is due
    // at 39 000 and would be woken at 48 000, which is still inside the run.
    check("a wait that overruns a little only delays the next look", same(r.starts, [0, 24_000, 48_000]) && r.outcome?.stopped === "deadline", [r.starts, r.outcome?.stopped]);
  }
  {
    const starts: number[][] = [];
    for (const passMs of [1, 500, 2_000, 5_000, 9_999, 10_001, 14_999, 15_001, 22_000, 30_000, 49_000]) {
      for (const oversleepMs of [0, 1, 700, 6_000, 20_000]) {
        const r = await runWorld({ passMs: [passMs], oversleepMs });
        const late = r.starts.filter((s, i) => s >= PLAN.runMs || (i > 0 && s + passMs > PLAN.hardStopMs));
        if (late.length > 0 || r.releases !== 1 || r.renewals !== r.looks) starts.push([passMs, oversleepMs, ...r.starts]);
      }
    }
    check("over a grid of look lengths and late wake-ups: no look starts at or after the run's end, none that would outlast the hard stop, a renewal before each, one release", starts.length === 0, starts);
  }
  {
    const r = await runWorld({ lateMs: SWEEP_RUN_MS });
    check("a run that reaches its loop with no time left makes no look", r.looks === 0 && r.renewals === 0, [r.looks, r.renewals]);
    check("and fails out loud instead of answering as if it had looked", r.threw instanceof Error && r.outcome === null, String(r.threw));
    check("with the lease given back", same(r.calls, ["release"]), r.calls);
  }
  {
    const r = await runWorld({ lateMs: SWEEP_RUN_MS - 1 });
    check("with any time left at all, the first look is made", r.looks === 1 && r.threw === null, [r.looks, String(r.threw)]);
  }
  {
    // The database is slow: the fourth renewal takes twelve seconds.
    const r = await runWorld({ renewMs: (n) => (n === 3 ? 12_000 : 0) });
    check("a renewal that used up the time is not followed by a look", same(r.starts, [0, 15_000, 30_000]) && r.outcome?.stopped === "deadline" && same(r.calls.slice(-3), ["switch", "renew", "release"]), [r.starts, r.outcome?.stopped, r.calls.slice(-3)]);
  }
  {
    const r = await runWorld({ lateMs: SWEEP_RUN_MS - 1_000, renewMs: 2_000 });
    check("nor a first renewal that did: no look, and the run fails out loud", r.looks === 0 && r.threw instanceof Error && r.releases === 1, [r.looks, String(r.threw), r.releases]);
  }

  // ── A clock that cannot be trusted ──
  {
    const r = await runWorld({ frozen: true });
    check("on a clock that stands still, a run still ends: no more looks than its schedule has room for", r.threw === null && r.looks === 4 && r.outcome?.stopped === "deadline" && r.releases === 1, [String(r.threw), r.looks, r.outcome?.stopped]);
  }
  {
    // Every sleep sets the clock back by more than it slept.
    const r = await runWorld({ oversleepMs: -60_000 });
    check("and on one that is set back while it sleeps", r.threw === null && r.looks === 4 && r.outcome?.stopped === "deadline", [String(r.threw), r.looks, r.starts]);
  }
  {
    const r = await runWorld({ frozen: true }, { everyMs: 60_000, runMs: 50_000, hardStopMs: 55_000 });
    check("a schedule with room for one look makes one", r.looks === 1 && r.outcome?.stopped === "deadline", [r.looks, r.outcome?.stopped]);
  }

  // ── The lease ──
  {
    const r = await runWorld({ renew: (n) => n < 2 });
    check("a renewal that reports the lease lost ends the run at once", r.outcome?.stopped === "lease-lost" && r.outcome.passes === 2 && r.looks === 2, [r.outcome, r.looks]);
    check("nothing is looked at after it", same(r.calls.slice(-3), ["switch", "renew", "release"]) && r.calls.lastIndexOf("sweep") < r.calls.lastIndexOf("renew"), r.calls);
    check("what was done before it is still reported", r.outcome?.totals.scanned === 10, r.outcome?.totals);
  }
  {
    const r = await runWorld({ renew: () => false });
    check("a lease lost before the first look: no look at all", r.outcome?.stopped === "lease-lost" && r.outcome.passes === 0 && r.looks === 0 && same(r.calls, ["renew", "release"]), [r.outcome, r.calls]);
  }

  // ── The switch ──
  {
    const r = await runWorld({ watching: (since) => since < 20_000 });
    check("the watcher switched off part-way ends the run before its next look", r.outcome?.stopped === "paused" && same(r.starts, [0, 15_000]) && r.outcome.passes === 2, [r.outcome?.stopped, r.starts]);
    check("without renewing a lease it is about to give back", r.renewals === 2 && same(r.calls.slice(-2), ["switch", "release"]), r.calls);
  }
  {
    const r = await runWorld({ watching: () => false, sweep: () => look({ paused: true, scanned: 3, assets: 0, priced: 0, released: 1 }) });
    check("THE FIRST LOOK IS MADE EVEN WITH THE WATCHER OFF: the switch is not read to decide it", r.looks === 1 && same(r.calls, ["renew", "from", "sweep", "release"]), r.calls);
    check("a look that says it was paused is the only look of its run", r.outcome?.stopped === "paused" && r.outcome.passes === 1 && r.sleeps.length === 0, [r.outcome, r.sleeps]);
    check("and what it settled is counted", r.outcome?.totals.released === 1 && r.outcome.totals.scanned === 3, r.outcome?.totals);
  }
  {
    // The switch read as on between looks, and the look itself found it off.
    const r = await runWorld({ sweep: (n) => (n === 0 ? look() : look({ paused: true })) });
    check("a later look that says it was paused ends the run there", r.outcome?.stopped === "paused" && r.outcome.passes === 2, r.outcome);
  }
  {
    const r = await runWorld({ sweep: () => look({ paused: true, scanned: 0, assets: 0, priced: 0 }) });
    check("paused with nothing live is still said as paused", r.outcome?.stopped === "paused" && r.outcome.passes === 1, r.outcome);
  }

  // ── A look that throws ──
  {
    const boom = new Error("the store did not answer");
    const r = await runWorld({
      sweep: (n) => {
        if (n === 1) throw boom;
        return look();
      },
    });
    check("a look that throws ends the run with that error", r.threw === boom && r.outcome === null && r.looks === 2, [String(r.threw), r.looks]);
    check("after the lease is given back, once", r.releases === 1 && r.calls[r.calls.length - 1] === "release", r.calls);
  }
  {
    const boom = new Error("first look failed");
    const r = await runWorld({
      sweep: () => {
        throw boom;
      },
    });
    check("so does a first look that throws", r.threw === boom && r.releases === 1 && same(r.calls, ["renew", "from", "sweep", "release"]), r.calls);
  }
  {
    const boom = new Error("renewal blew up");
    const r = await runWorld({
      renew: () => {
        throw boom;
      },
    });
    check("and a renewal that throws: no look, the lease given back, the error kept", r.threw === boom && r.looks === 0 && r.releases === 1, [String(r.threw), r.looks, r.releases]);
  }

  // ── Giving the lease back ──
  {
    const r = await runWorld({
      sweep: () => look({ scanned: 0 }),
      release: () => {
        throw new Error("release failed");
      },
    });
    check("a release that fails does not turn a good run into a failed one", r.threw === null && r.outcome?.stopped === "idle", [String(r.threw), r.outcome]);
  }
  {
    const boom = new Error("the look's own error");
    const r = await runWorld({
      sweep: () => {
        throw boom;
      },
      release: () => {
        throw new Error("release failed");
      },
    });
    check("nor hide the error of a bad one", r.threw === boom, String(r.threw));
  }
  {
    const ends: unknown[] = [];
    for (const w of [{}, { renew: () => false }, { watching: () => false }, { passMs: [30_000] }, { sweep: () => look({ scanned: 0 }) }, { sweep: () => look({ paused: true }) }, { lateMs: 55_000 }] as World[]) {
      const r = await runWorld(w);
      if (r.releases !== 1 || r.calls[r.calls.length - 1] !== "release") ends.push(r.calls);
    }
    check("however a run ends, the lease is given back exactly once, last", ends.length === 0, ends);
  }

  // ── A look that was finished is written down, and nothing else is ──
  // It is all that lets a screen say that orders are being watched.
  {
    const full = await runWorld({});
    check("every finished look is written down, once each", full.looks > 1 && same(full.marks, Array.from({ length: full.looks }, (_v, n) => n + 1)), full.marks);
    const paused = await runWorld({ sweep: () => look({ paused: true }) });
    check("a paused look is not: nothing was watched", paused.looks === 1 && paused.marks.length === 0, paused.marks);
    const broken = await runWorld({
      sweep: (n) => {
        if (n === 1) throw new Error("the database went away");
        return look();
      },
    });
    check("a look that threw is not", broken.threw !== null && same(broken.marks, [1]), broken.marks);
    const lost = await runWorld({ renew: () => false });
    check("a run that lost its lease before looking writes nothing", lost.looks === 0 && lost.marks.length === 0, lost.marks);
    const deaf = await runWorld({ lookedFails: true });
    check("a look is not failed by the writing of it", deaf.threw === null && deaf.looks === full.looks && deaf.releases === 1, [deaf.threw, deaf.looks]);
    const idle = await runWorld({ sweep: () => look({ scanned: 0 }) });
    check("a look that found no live order was still a look", same(idle.marks, [1]), idle.marks);
    check(
      "the row is named by its networks, and is not the lease's own",
      lookedName({ cluster: "devnet", evmChainId: 46630 }) !== lookedName({ cluster: "devnet", evmChainId: 4663 }) &&
        lookedName({ cluster: "devnet", evmChainId: null }) !== sweepLeaseName({ cluster: "devnet", evmChainId: null })
    );
    check("the watcher is called silent well after its slowest honest gap", WATCHER_SILENT_AFTER_MS >= 2 * ROUTE_LIMIT_MS + SWEEP_EVERY_MS, WATCHER_SILENT_AFTER_MS);
  }

  // ── A look cut short says where the next one goes on ──
  // Looks that always started at the beginning would leave the same orders,
  // the last ones, unwatched for ever.
  {
    const first = await runWorld({ from: () => "ord_41", sweep: (n) => look({ next: n === 0 ? "ord_87" : null }) });
    check("a run's first look goes on from where the run before it stopped", first.given[0].after === "ord_41", first.given[0]);
    check("asked once, and only by a run that still holds the lease", first.calls.filter((c) => c === "from").length === 1 && same(first.calls.slice(0, 3), ["renew", "from", "sweep"]), first.calls);
    check("the next look goes on from where that one stopped, and one that finished is followed by one from the start", same(first.given.map((g) => g.after), ["ord_41", "ord_87", null, null]), first.given);
    check("and each says in its mark where it stopped, for the next run", same(first.stops, ["ord_87", null, null, null]), first.stops);

    const plain = await runWorld({});
    check("a run with nothing to go on from starts at the beginning", plain.given.every((g) => g.after === null) && plain.stops.every((s) => s === null), plain.given);
    const unread = await runWorld({
      from: () => {
        throw new Error("the row could not be read");
      },
    });
    check("not knowing where the last one stopped is the beginning, and no reason not to look", unread.threw === null && unread.looks === plain.looks && unread.given[0].after === null, [String(unread.threw), unread.given[0]]);
    const lost = await runWorld({ renew: () => false, from: () => "ord_41" });
    check("a run that has lost its lease does not ask", !lost.calls.includes("from"), lost.calls);

    // A look that could read no price is not written down (rule 10), but the
    // orders it went past are behind it all the same.
    const dark = await runWorld({ sweep: (n) => (n === 0 ? look({ priced: 0, blind: 5, unread: 5, next: "ord_50" }) : look()) });
    check("a look that saw nothing still hands on where it stopped", dark.given[1].after === "ord_50" && dark.marks[0] === 2, [dark.given, dark.marks]);

    // Round and round over a book too large for one look, across runs: every
    // part gets its turn.
    const book = ["a", "b", "c", "d", "e", "f", "g"];
    const seen = new Map<string, number>(book.map((o) => [o, 0]));
    let row: string | null = null;
    for (let minute = 0; minute < 7; minute += 1) {
      let at: string | null = row;
      const r = await runWorld({
        from: () => row,
        sweep: () => {
          const start = at === null ? 0 : book.indexOf(at) + 1;
          const now = book.slice(start, start + 2);
          for (const o of now) seen.set(o, seen.get(o)! + 1);
          at = start + 2 >= book.length ? null : now[now.length - 1];
          return look({ capped: at === null ? 0 : 1, next: at });
        },
      });
      row = r.stops[r.stops.length - 1];
    }
    const times = [...seen.values()];
    check("over a book no look can finish, every order gets its turn, none more than one lap ahead", Math.min(...times) > 0 && Math.max(...times) - Math.min(...times) <= 1, [...seen]);
  }

  // ── How long a look is told it has ──
  {
    const r = await runWorld({ passMs: [3_000], renewMs: 500 });
    check("each look is told what is left until the hard stop, from the moment it starts", same(r.given.map((g) => g.withinMs), r.starts.map((s) => PLAN.hardStopMs - s)), [r.given, r.starts]);
    const late = await runWorld({ lateMs: SWEEP_LEASE_WAIT_MS });
    check("and one that waited the longest for its lease still has time to judge and to settle", late.given[0].withinMs / 2 >= JUDGE_LEAST_MS && late.given[0].withinMs > SETTLE_ROOM_MS, late.given[0]);
  }

  // ── A little time either way ──
  {
    const early = await runWorld({ jitterMs: () => -SWEEP_JITTER_MS });
    const every = SWEEP_EVERY_MS - SWEEP_JITTER_MS;
    check("a look can start a little sooner than due, counted from the last one's start", same(early.starts, [0, every, 2 * every, 3 * every]), early.starts);
    const lateBy = await runWorld({ jitterMs: () => SWEEP_JITTER_MS });
    const slower = SWEEP_EVERY_MS + SWEEP_JITTER_MS;
    check("or a little later", same(lateBy.starts, [0, slower, 2 * slower]), lateBy.starts);
    const mixed = await runWorld({ jitterMs: (n) => (n % 2 === 0 ? 1_500 : -2_500) });
    check("each wait by its own chance", same(mixed.starts, [0, 16_500, 29_000, 45_500]), mixed.starts);
    const slow = await runWorld({ passMs: [14_500], jitterMs: () => -SWEEP_JITTER_MS });
    check("never before the look under way has ended", slow.starts[1] === 14_500, slow.starts);
    check("two looks are always far enough apart for the second to confirm the first", SWEEP_EVERY_MS - SWEEP_JITTER_MS >= CONFIRM_AFTER_MS, [SWEEP_EVERY_MS, SWEEP_JITTER_MS, CONFIRM_AFTER_MS]);
  }

  // ── A look that could read no price has watched nothing ──
  {
    check("orders to judge and not one price read: nothing was seen", sawNothing({ priced: 0, unread: 3 }));
    check("one price read is something seen", !sawNothing({ priced: 1, unread: 3 }));
    check("a market that simply has no price just now is not a dead source", !sawNothing({ priced: 0, unread: 0 }));
    const dark = await runWorld({ sweep: () => look({ priced: 0, blind: 5, unread: 5 }) });
    check("such a look is not written down as watching", dark.looks > 1 && dark.marks.length === 0, dark.marks);
    const back = await runWorld({ sweep: (n) => (n === 0 ? look({ priced: 0, blind: 5, unread: 5 }) : look()) });
    check("and the next one that sees is", back.marks.length === back.looks - 1 && back.marks[0] === 2, back.marks);
    const said = await runWorld({ sweep: (n) => look(n === 0 ? {} : { errors: 1, trouble: `look ${n}` }) });
    check("a run keeps what its first error said", said.outcome?.trouble === "look 1", said.outcome?.trouble);
  }

  // ── Waiting for another run to finish ──
  {
    const wait = async (freeAfterMs: number, plan: { retryMs: number; untilMs: number }, startsAt = 0) => {
      let now = T0 + startsAt;
      let asked = 0;
      const got = await waitForLease(
        {
          now: () => now,
          sleep: async (ms) => void (now += ms),
          acquire: async () => {
            asked += 1;
            return now - T0 >= freeAfterMs;
          },
        },
        { startedAt: T0, ...plan }
      );
      return { got, asked, at: now - T0 };
    };
    const plan = { retryMs: SWEEP_LEASE_RETRY_MS, untilMs: SWEEP_LEASE_WAIT_MS };
    const free = await wait(0, plan);
    check("a free lease is taken at once", free.got && free.asked === 1 && free.at === 0, free);
    const soon = await wait(7_000, plan);
    check("a run that finds the last one finishing waits for it", soon.got && soon.at >= 7_000 && soon.at < 7_000 + SWEEP_LEASE_RETRY_MS, soon);
    const never = await wait(Number.POSITIVE_INFINITY, plan);
    check("and gives up while its own minute still has room to answer", !never.got && never.at <= plan.untilMs, never);
    check("it leaves room for a look after the longest wait", plan.untilMs < SWEEP_RUN_MS && plan.untilMs + SWEEP_EVERY_MS / 2 <= ROUTE_LIMIT_MS - SWEEP_MARGIN_MS, plan.untilMs);
    let asks = 0;
    const stuck = await waitForLease({ now: () => T0, sleep: async () => {}, acquire: async () => ((asks += 1), false) }, { startedAt: T0, ...plan });
    check("on a clock that stands still it still ends", !stuck && asks > 0 && asks <= Math.ceil(plan.untilMs / plan.retryMs), asks);
    const cut = SWEEP_LEASE_TTL_MS - ROUTE_LIMIT_MS;
    const after = await wait(cut, plan);
    check("after a run that was cut off, the next one looks again within its own minute", after.got, [cut, after]);
  }

  // ── The counts ──
  {
    const sample = look({ scanned: 1, assets: 1, priced: 1, blind: 1, triggered: 1, rearmed: 1, expired: 1, filled: 1, released: 1, failed: 1, errors: 1, capped: 1, unread: 1, deferred: 1, sent: 1, handedBack: 1 });
    const totals = emptyTotals();
    addSweep(totals, sample);
    addSweep(totals, { ...sample, paused: true });
    const keys = Object.keys(sample).filter((k) => k !== "paused" && k !== "trouble" && k !== "because" && k !== "next").sort();
    check("every count a look reports is added, and nothing else is", same(Object.keys(totals).sort(), keys) && Object.values(totals).every((v) => v === 2), totals);
    check("a run's counts start from nothing", Object.values(emptyTotals()).every((v) => v === 0) && emptyTotals() !== emptyTotals());
  }
}

// ─────────────────────────── is the watcher running? ───────────────────────────

/** What every list says of the watcher (alive.ts), with the row it reads
 *  played by a stand-in and the clock by hand. */
async function aliveness(): Promise<void> {
  const stub = (request: string, exports: Record<string, unknown>): void => {
    const path = require.resolve(request);
    require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module;
  };
  let looked: number | null | Error = null;
  const asked: string[] = [];
  const scope = { evmChainId: 46_630, cluster: "devnet" };
  stub("server-only", {});
  stub("./assets", { networkScope: () => scope });
  stub("./lease", {
    lastLooked: async (name: string) => {
      asked.push(name);
      if (looked instanceof Error) throw looked;
      return looked;
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { systemNow } = require("./alive") as typeof import("./alive");
  const said = { placing: true, watching: true, executor: "notify", fillsWhileAway: false, checkEverySeconds: 15 } as const;
  const now = async (over: { watching?: boolean; placing?: boolean } = {}) => systemNow({ system: () => ({ ...said, ...over }) });

  const realNow = Date.now;
  let clock = 1_800_000_000_000;
  Date.now = () => clock;
  try {
    check("a watcher that never finished a look is not running", (await now()).watching === false);
    check("it is asked of the row this deployment's own watcher writes", same(asked, [lookedName(scope)]), asked);
    clock += 60_000;
    looked = clock - 5_000;
    check("one that looked five seconds ago is", same(await now(), said), await now());
    clock += 60_000;
    looked = clock - WATCHER_SILENT_AFTER_MS;
    check("one that looked as long ago as may be still is", (await now()).watching === true);
    clock += 1;
    check("... and a moment later it is not, though that answer was kept", (await now()).watching === false);
    clock += 60_000;
    looked = new Error("the database is down");
    check("where the row cannot be read the answer is no, and nothing is thrown", (await now()).watching === false);
    looked = clock;
    check("... and that is not kept: the next one asks again", (await now()).watching === true);
    const before = asked.length;
    clock += 9_999;
    await now();
    check("a good answer is kept for ten seconds", asked.length === before, asked.length - before);
    looked = new Error("the database is down");
    clock += 1;
    check("... and no longer: with the row unreadable since, it is not vouched for", (await now()).watching === false && asked.length === before + 1);
    looked = clock;
    await now();
    clock -= 3_600_000;
    const back = asked.length;
    await now();
    check("a clock that was set back makes it ask again", asked.length === back + 1);
    clock += 7_200_000;
    looked = clock;
    const off = asked.length;
    check("switched off is off, whatever the row says, and it is not asked", same(await now({ watching: false }), { ...said, watching: false }) && asked.length === off);
    check("placing switched off says so, beside a watcher that runs", same(await now({ placing: false }), { ...said, placing: false }));
  } finally {
    Date.now = realNow;
  }
}

// ─────────────────────────── the figures, and the route files ───────────────────────────

function sources(): void {
  const API = join(__dirname, "../../../app/api/orders");
  const read = (path: string): string => {
    try {
      return readFileSync(join(API, path), "utf8");
    } catch {
      return "";
    }
  };

  // The loop's figures against the cron route's own limit.
  const cron = read("cron/sweep/route.ts");
  const limit = /^export const maxDuration = (\d+);$/m.exec(cron);
  const limitMs = limit ? Number(limit[1]) * 1000 : NaN;
  check("the cron route says its own time limit", limitMs === ROUTE_LIMIT_MS, limit?.[0] ?? "not found");
  check("and hands the loop that limit less the margin", /hardStopMs: maxDuration \* 1000 - SWEEP_MARGIN_MS,/.test(cron));
  check("the last look can start only before the hard stop", SWEEP_RUN_MS < limitMs - SWEEP_MARGIN_MS, [SWEEP_RUN_MS, limitMs - SWEEP_MARGIN_MS]);
  check("the margin leaves room to give the lease back", SWEEP_MARGIN_MS >= 2_000 && SWEEP_MARGIN_MS < limitMs / 2, SWEEP_MARGIN_MS);
  check("the lease outlasts the whole function, so a run cut off by its limit is never overlapped while it lives", SWEEP_LEASE_TTL_MS > limitMs, [SWEEP_LEASE_TTL_MS, limitMs]);
  // The lease ends one length after it was TAKEN, whatever was renewed in
  // between (the cron route's leaseEndsAt), so a run that was cut off holding
  // it is in the way of the next run only.
  check("and a run that was cut off holding it stops at most the one run after it", SWEEP_LEASE_TTL_MS < 2 * limitMs, SWEEP_LEASE_TTL_MS);
  check("more than one look fits in a run", SWEEP_EVERY_MS * 2 < SWEEP_RUN_MS, [SWEEP_EVERY_MS, SWEEP_RUN_MS]);
  check("what a screen is told about the pace is the pace", CHECK_EVERY_SECONDS * 1000 === SWEEP_EVERY_MS, CHECK_EVERY_SECONDS);

  // The cron route: its own way in, the strict probe first, the lease, and
  // the switch read nowhere but between looks.
  const order = ["isCronAuthorized(req)", "ordersReadyStrict()", "await waitForLease(", "await runSweepLoop("].map((s) => cron.indexOf(s));
  check("the watcher's route: the cron's auth, then the table, then the lease, then the loop", order.every((i) => i > 0) && same(order, [...order].sort((a, b) => a - b)), order);
  check("it never reads the switch to decide whether to look", (cron.match(/orderSwitches\(/g) ?? []).length === 1 && cron.includes("watching: () => orderSwitches().watching,"));
  check("a failure there is a 500, and the two skips are said by name", cron.includes('json({ error: "SWEEP_FAILED" }, 500)') && cron.includes('skipped: "NOT_READY"') && cron.includes('skipped: "ANOTHER_RUN"'));
  check("a run that could read no price at all is a 500, and is not a quiet one", cron.includes('if (sawNothing(totals)) return json({ error: "SWEEP_BLIND", passes, totals }, 500);') && cron.includes("t.errors + t.blind + t.deferred") && cron.includes("errorLine(run.trouble)"));
  check(
    "each look is handed its time and where to go on from, and where it stopped is kept",
    cron.includes("sweep: (withinMs, after) => service.sweep({ withinMs, after }),") && cron.includes("from: () => lookStoppedAt(lookedName(scope)),") && cron.includes("looked: (next) => markLooked(lookedName(scope), next),")
  );
  check("a look that could not go through every order is said every time, as an error", /if \(t\.capped > 0\) \{\s*console\.error\(/.test(cron));
  check("the wait for the lease is the constant's", cron.includes("{ startedAt, retryMs: SWEEP_LEASE_RETRY_MS, untilMs: SWEEP_LEASE_WAIT_MS }"));
  check("it answers GET and POST", /^export function GET\(/m.test(cron) && /^export function POST\(/m.test(cron));
  check(
    "the loop is timed on a clock that only runs forward, from the route's first line",
    cron.includes("const elapsed = (): number => performance.now();") && cron.includes("const startedAt = elapsed();") && cron.includes("now: elapsed,")
  );
  // The time of day is read for ONE thing: when the lease ends, which is a
  // time of day in the lease's own row. Never for the loop.
  const wallClock = cron.replace(/^\s*\/\/.*$/gm, "").match(/Date\.now\(\)/g) ?? [];
  check(
    "the time of day is read only to say when the lease ends",
    wallClock.length === 2 && cron.includes("takenAt = Date.now();") && cron.includes("const leaseEndsAt = takenAt + SWEEP_LEASE_TTL_MS;") && cron.includes("Math.max(1_000, leaseEndsAt - Date.now())")
  );
  check("a renewal never pushes the lease past one length from when it was taken", cron.includes("renew: () => renew(lease, holder, leaseLeftMs()),") && !cron.includes("renew(lease, holder, SWEEP_LEASE_TTL_MS)"));

  // The owner's routes: every handler is `orderRoute` and nothing else, so
  // none can take a step of its own or leave one out.
  const routes: [string, string[]][] = [
    ["route.ts", ["GET", "POST"]],
    ["[id]/route.ts", ["GET", "DELETE"]],
    ["[id]/fill/route.ts", ["POST"]],
    ["[id]/fill/report/route.ts", ["POST"]],
    ["check/route.ts", ["POST"]],
    ["permission/route.ts", ["POST"]],
    ["back/route.ts", ["POST"]],
  ];
  const offPath: string[] = [];
  for (const [path, methods] of routes) {
    const src = read(path);
    const exported = [...src.matchAll(/^export (?:async )?function ([A-Z]+)\(/gm)].map((m) => m[1]);
    const through = (src.match(/^  return orderRoute\(/gm) ?? []).length;
    if (!same(exported, methods) || through !== methods.length) offPath.push(`${path}: ${exported.join()} / ${through}`);
    if (/requireUser|rateLimit|ordersReady|getOrderService|process\.env|req\.json|headers\.get/.test(src.replace(/^\s*\/\/.*$/gm, ""))) offPath.push(`${path}: a step of its own`);
  }
  check("every owner's route hands every method to orderRoute and takes no step of its own", offPath.length === 0, offPath);
  const settings = [...routes.map(([p]) => p), "cron/sweep/route.ts"].filter((p) => {
    const src = read(p);
    return !/^export const dynamic = "force-dynamic";$/m.test(src) || !/^export const runtime = "nodejs";$/m.test(src);
  });
  check("every route is dynamic and runs on Node", settings.length === 0, settings);

  // Putting a held buy away is asked for by name. A plain cancel is never
  // turned into it: its owner may not have seen yet that the buy filled.
  const one = read("[id]/route.ts").replace(/^\s*\/\/.*$/gm, "");
  check(
    "a held buy is put away only where the request says so by name, one that says it otherwise is refused, and every other DELETE is a cancel",
    one.includes('const query = new URL(req.url).searchParams;') &&
      one.includes('const held = readFlag(query, "held");') &&
      one.indexOf("if (held === null) return { ok: false, refusal: UNREADABLE };") > one.indexOf("const held = ") &&
      one.indexOf("if (held === null) return { ok: false, refusal: UNREADABLE };") < one.indexOf("service.putAway(") &&
      one.includes('const out = held ? await service.putAway(account, id) : await service.cancel(account, id, readTime(query, "askedAt"));') &&
      one.split("service.putAway(").length === 2 &&
      one.split("service.cancel(").length === 2
  );

  // What a list answers with. A screen offers what the service says can be
  // placed, and draws an order as armed only while the watcher is running.
  const list = read("route.ts");
  const handler = (method: string) => new RegExp(`^export function ${method}\\([\\s\\S]*?^\\}`, "m").exec(list)?.[0] ?? "";
  check(
    "a list says what the system will do right now, and which kinds its asset takes for this account",
    handler("GET").includes("const placeable = query.asset ? await service.placeable(account, query.asset) : undefined;") &&
      handler("GET").includes("return answer({ orders: out.value, system: await systemNow(service), ...(placeable ? { placeable } : {}) });")
  );
  check(
    "a placement is told whether the watcher is running, and says so",
    handler("POST").includes("const system = await systemNow(service);") && handler("POST").includes("{ watched: system.watching }") && handler("POST").includes("return answer({ order, replayed, replacedId, system }")
  );
  check("a look says it too", /system: await systemNow\(service\)/.test(read("check/route.ts")));

  // Before some of them answer, a price is read and a trade may be looked for.
  // Those say how long they may run, and it is longer than the page waits.
  const sources = ["evidence.ts", "pricesDecide.ts"].map((name) => readFileSync(join(__dirname, name), "utf8")).join("\n");
  const figure = (name: string) => Number((new RegExp(`^(?:export )?const ${name} = ([\\d_]+);$`, "m").exec(sources)?.[1] ?? "NaN").replace(/_/g, ""));
  const reading = ["route.ts", "[id]/route.ts", "[id]/fill/route.ts", "[id]/fill/report/route.ts", "check/route.ts", "permission/route.ts", "back/route.ts"];
  const mayRun = (p: string) => Number(/^export const maxDuration = (\d+);$/m.exec(read(p))?.[1] ?? "0") * 1000;
  const short = reading.filter((p) => !(mayRun(p) > Math.max(...Object.values(REQUEST_LIMIT_MS))));
  check("every route that reads a chain may run longer than its page waits for it", short.length === 0, short);
  // A placement and a cancel read a price, may ask a token how many shares it
  // stands for, and may look for a trade: each at its slowest, one after another.
  const slowest = ["STOCK_BUDGET_MS", "SHARES_BUDGET_MS", "DISCOVER_BUDGET_MS"].map(figure);
  check("and the page waits for as long as that can take", slowest.every((ms) => ms > 0) && Math.min(REQUEST_LIMIT_MS.place, REQUEST_LIMIT_MS.cancel) > slowest.reduce((a, b) => a + b, 0), [slowest, REQUEST_LIMIT_MS]);
  // After a try that was lost, the page takes a refusal for the last word only
  // once that try can no longer be at work here.
  check("a page's lost request is over by the time a refusal of the next one is believed", mayRun("route.ts") > 0 && LATE_ASK_MS >= mayRun("route.ts"), [LATE_ASK_MS, mayRun("route.ts")]);
  const [checkMs, searchMs, readsMs] = ["CHECK_BUDGET_MS", "DISCOVER_BUDGET_MS", "SEARCH_READS_MS"].map(figure);
  check("a proof under way when a look's time is up still ends inside the room kept for it", checkMs > 0 && checkMs <= SETTLE_ROOM_MS && searchMs <= SETTLE_ROOM_MS, [checkMs, searchMs]);
  check("a search that is only long ends by itself, before its source is taken to have stopped answering", readsMs > 0 && readsMs < searchMs, [readsMs, searchMs]);

  // The steps, in their order.
  const lib = read("_lib.ts");
  const steps = ["await requireUser()", "fromAnotherSite(req.headers)", "await rateLimit(", "await ordersReady()", "isOrderId(raw)", "readBodyText(req)", "getOrderService()", "await run(call)"];
  const at = steps.map((s) => lib.indexOf(s));
  check("the steps are taken in their order: who, from where, how often, is it there, what was sent, the service", at.every((i) => i > 0) && same(at, [...at].sort((a, b) => a - b)), at);
  check("each step's own call is written once", steps.every((s) => lib.split(s).length === 2), steps.filter((s) => lib.split(s).length !== 2));
  check("the account is the session's, under one limit per kind of call", lib.includes("`orders:${spec.bucket ?? spec.action}:${me.id}`") && lib.includes("ORDER_LIMITS[spec.action]"));
  check("signed out is 401, an unexpected error a 500 that says nothing", lib.includes('json({ error: "UNAUTHORIZED" }, 401)') && lib.includes('json({ error: "INTERNAL" }, 500)'));
  check("the report has a limit of its own, apart from the slides", read("[id]/fill/report/route.ts").includes('action: "report"') && ORDER_LIMITS.report.max > ORDER_LIMITS.fill.max);
}

async function main(): Promise<void> {
  switches();
  leaseName();
  orderIds();
  permission();
  goingBack();
  await bodies();
  assets();
  origins();
  answers();
  logLines();
  await loop();
  await aliveness();
  sources();
  finished = true;
  console.log(`routes: ${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((e) => {
  finished = true;
  console.log(`FAIL  the check itself threw: ${e instanceof Error ? e.message : String(e)}`);
  console.log(`routes: ${passed} passed, ${failed + 1} failed`);
  process.exitCode = 1;
});
