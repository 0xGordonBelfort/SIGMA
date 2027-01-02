// Self-check for what the bell says of an order and where its row leads
// (notice.ts).
// Run:
//   npx tsx src/lib/orders/notice.check.ts
// Pure: fetches nothing, stores nothing. The lines are held to their exact
// words for one order, then to the rules behind those words for every kind,
// every state and every way an order's ticker or level can be written.
import { EVM_STOCK_TOKENS, allSpotEquities } from "@/lib/stocks/spotEquities";
import { ORDER_KIND_WORDS } from "./copy";
import { orderLevelText, orderNoticeAt, orderNoticeHref, orderNoticeLine, orderNoticeParts, type OrderNotice } from "./notice";
import { ORDER_KINDS, ORDER_STATUSES, type OrderStatus } from "./types";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: unknown = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail !== "" ? `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
}

const MINT = "Mint1111111111111111111111111111111111111111";
const notice = (over: Partial<OrderNotice> = {}): OrderNotice => ({
  id: "ord-1",
  kind: "stop-loss",
  status: "triggered",
  chain: "solana",
  address: MINT,
  label: "DOGE",
  levelUsd: "0.12",
  ...over,
});

// ─────────────────────────── the words, for one order ───────────────────────────
{
  const REACHED = "— your stop loss on DOGE reached $0.12.";
  const words: Record<OrderStatus, string> = {
    open: REACHED,
    triggered: "— your stop loss on DOGE reached $0.12. Slide to fill it.",
    filling: REACHED,
    filled: "— your stop loss on DOGE filled.",
    failed: "— your stop loss on DOGE at $0.12 has ended.",
    cancelled: REACHED,
    expired: REACHED,
  };
  for (const status of ORDER_STATUSES) {
    const said = orderNoticeLine(notice({ status }));
    check(`an order that is ${status}`, said === words[status], said);
  }
}

// ─────────────────────────── a buy that carried its own, and an end date that passed ───────────────────────────
{
  // A limit buy that ended with its last slide not settled never began what it
  // carried. Its owner is told so, or they would count on a stop that is not
  // there.
  const lost = orderNoticeLine(notice({ kind: "limit-buy", status: "failed", carried: true }));
  check("a buy that ended without a proved fill says that its own exits were not set", lost === "— your limit buy on DOGE at $0.12 has ended. Its take profit and stop loss were not set.", lost);
  check("one that carried none says nothing of them", orderNoticeLine(notice({ kind: "limit-buy", status: "failed", carried: false })) === "— your limit buy on DOGE at $0.12 has ended.");
  for (const status of ORDER_STATUSES.filter((s) => s !== "failed")) {
    check(`and in no other state is it said (${status})`, orderNoticeLine(notice({ kind: "limit-buy", status, carried: true })) === orderNoticeLine(notice({ kind: "limit-buy", status })));
  }

  // The row of an end date that passed.
  const over = orderNoticeLine(notice({ kind: "limit-buy", status: "expired", ended: true }));
  check("an order whose end date passed says so, and names its level", over === "— your limit buy on DOGE at $0.12 has ended. Its end date passed.", over);
  check("an older row of the same order still says that its level was reached", orderNoticeLine(notice({ kind: "limit-buy", status: "expired" })) === "— your limit buy on DOGE reached $0.12.");
  // One that was to fill by itself, and found its money gone.
  const spent = orderNoticeLine(notice({ kind: "limit-buy", spent: true }));
  check("a buy whose money had left the wallet says so, and what there is to do", spent === "— your limit buy on DOGE reached $0.12, but the money set aside for it isn't enough any more. Slide to fill it.", spent);
  for (const status of ORDER_STATUSES.filter((s) => s !== "triggered")) {
    check(`... and only while there is something to do (${status})`, orderNoticeLine(notice({ kind: "limit-buy", status, spent: true })) === orderNoticeLine(notice({ kind: "limit-buy", status })));
  }
  const unread = orderNoticeLine(notice({ kind: "limit-sell", status: "expired", ended: true, levelUsd: "0", label: " " }));
  check("a level that cannot be read is not printed as one", !unread.includes("$") && unread.includes("on this token") && /has ended/.test(unread), unread);
}

// ─────────────────────────── an order that has had news since ───────────────────────────
{
  // Ready three times and filled once: one row says that it filled, the two before it that
  // its level was reached. The same of one that is ready now, and of one that has ended.
  const REACHED = "— your limit buy on DOGE reached $0.12.";
  for (const status of ORDER_STATUSES) {
    const older = notice({ kind: "limit-buy", status, past: true, carried: true, spent: true, filledUsd: 100, filledPriceUsd: 0.119, filledAt: 9_000 });
    check(`an older row says only that the level was reached, whatever became of the order (${status})`, orderNoticeLine(older) === REACHED, orderNoticeLine(older));
    const { lead, says, under } = orderNoticeParts(older);
    check(`... in parts too (${status})`, lead === "Your limit buy on DOGE" && says === "reached $0.12" && under === null, [lead, says, under]);
    check(`... and has the time it was written at (${status})`, orderNoticeAt(older, 5_000) === 5_000);
    const itsEnd = orderNoticeLine(notice({ kind: "limit-buy", status, past: true, ended: true }));
    check(`a row about its end date stays one, whatever came after it (${status})`, itsEnd === "— your limit buy on DOGE at $0.12 has ended. Its end date passed.", itsEnd);
  }
  // A fill may be days after the row that asked its owner to slide, and may be found long
  // after it was made: the bell rings then.
  check("the row that says it filled has the fill's own time", orderNoticeAt(notice({ status: "filled", filledAt: 9_000 }), 5_000) === 9_000);
  check("... and where it was found later, that time: it was no news before", orderNoticeAt(notice({ status: "filled", filledAt: 3_000 }), 5_000) === 5_000);
  check("... or its own, where that is not known", orderNoticeAt(notice({ status: "filled" }), 5_000) === 5_000 && orderNoticeAt(notice({ status: "filled", filledAt: null }), 5_000) === 5_000);
  check("... as every other row has", ORDER_STATUSES.filter((s) => s !== "filled").every((status) => orderNoticeAt(notice({ status, filledAt: 9_000 }), 5_000) === 5_000));
}

// ─────────────────────────── the same in parts, for a phone ───────────────────────────
{
  const parts = (over: Partial<OrderNotice>) => {
    const { lead, says, under } = orderNoticeParts(notice(over));
    return [lead, says, under].map((x) => x ?? "-").join(" | ");
  };
  const words: Record<OrderStatus, string> = {
    open: "Your stop loss on DOGE | reached $0.12 | -",
    triggered: "Your stop loss on DOGE | reached $0.12 | Slide to fill it",
    filling: "Your stop loss on DOGE | reached $0.12 | -",
    filled: "Stop loss hit |  | $49.50 of DOGE at $0.119",
    failed: "Your stop loss on DOGE | at $0.12 has ended | -",
    cancelled: "Your stop loss on DOGE | reached $0.12 | -",
    expired: "Your stop loss on DOGE | reached $0.12 | -",
  };
  for (const status of ORDER_STATUSES) check(`in parts: an order that is ${status}`, parts({ status, filledUsd: 49.5, filledPriceUsd: 0.119 }) === words[status], parts({ status, filledUsd: 49.5, filledPriceUsd: 0.119 }));
  const filled = ORDER_KINDS.map((kind) => orderNoticeParts(notice({ kind, status: "filled" })).lead);
  check("what filled, by its kind", filled.join() === ORDER_KINDS.map((k) => ({ "limit-buy": "Limit order filled", "limit-sell": "Limit order filled", "take-profit": "Take profit hit", "stop-loss": "Stop loss hit" })[k]).join(), filled);
  const under = (over: Partial<OrderNotice>) => orderNoticeParts(notice({ status: "filled", ...over })).under;
  check("of what is not known of a fill nothing is said", under({}) === "DOGE" && under({ filledUsd: 100, filledPriceUsd: null }) === "$100 of DOGE" && under({ filledUsd: null, filledPriceUsd: 0.5 }) === "DOGE at $0.50" && under({ filledUsd: 0, filledPriceUsd: NaN }) === "DOGE");
  // Not a word more or less than the line has.
  const wrong: string[] = [];
  for (const kind of ORDER_KINDS)
    for (const status of ORDER_STATUSES.filter((s) => s !== "filled"))
      for (const more of [{}, { ended: true }, { past: true }, { carried: true }, { spent: true }, { label: " St. Mark. Coin ", levelUsd: "1400" }, { label: "", levelUsd: "" }]) {
        const n = notice({ kind, status, ...more });
        const { lead, says, under: last } = orderNoticeParts(n);
        if (`— ${lead.replace("Y", "y")} ${says}.${last ? ` ${last}.` : ""}` !== orderNoticeLine(n)) wrong.push(`${kind}/${status}/${JSON.stringify(more)}: ${lead} | ${says} | ${last}`);
      }
  check("the parts are the line, for every kind and state", wrong.length === 0, wrong[0]);
}

// ─────────────────────────── the rules, for every order ───────────────────────────
{
  // The words of the machinery, as the gate has them for the refusals.
  const PLUMBING = /\b(model|schema|column|table|prisma|postgres|route|env|indexer|registry|fixture|adapter|rpc|pda|delegate|cluster|configured|undefined|null|cron|database|server|NaN|Infinity)\b/i;
  const levels = ["0.12", "0.00000031", "1400", "1.5e-7", "", "0", "-3", "NaN", "a price"];
  const labels = ["DOGE", "  DOGE ", "", "   "];
  let cases = 0;
  const wrong: string[] = [];
  for (const kind of ORDER_KINDS) {
    for (const status of ORDER_STATUSES) {
      for (const ended of [undefined, false, true]) {
        for (const levelUsd of levels) {
          for (const label of labels) {
            cases += 1;
            const n = notice({ kind, status, ended, levelUsd, label });
            const line = orderNoticeLine(n);
            const level = orderLevelText(levelUsd);
            const over = status === "failed" || (status === "expired" && ended === true);
            const faults = [
              // One line, printed after the owner's own name.
              !/^— (your|a) \S.*\.$/.test(line) || /\s{2}|\n/.test(line) ? "not one line after a name" : "",
              !line.includes(ORDER_KIND_WORDS[kind]) ? "does not name the order" : "",
              !line.includes(`on ${label.trim() || "this token"}`) ? "does not name the token" : "",
              // Filled is said of a filled order only, and a slide is invited
              // only where one can be made.
              /\bfilled\b/.test(line) !== (status === "filled") ? "says filled" : "",
              /Slide to fill it/.test(line) !== (status === "triggered") ? "invites a slide" : "",
              /has ended/.test(line) !== over ? "says it has ended" : "",
              // What is not known is not said, and nobody is sent to look (the
              // founder's rule, 2026-12-24).
              /couldn't|could not|may have|might|check your|your last try/i.test(line) ? "a doubt" : "",
              /\b(sold|bought|failed|executed)\b/i.test(line) ? "claims what nobody saw" : "",
              // A level that cannot be read is not printed as one.
              line.includes("$") !== (level !== null && /reached|has ended/.test(line)) ? "a figure that is not one" : "",
              /reached/.test(line) && level === null && !line.includes("reached its price.") ? "a level that is not one" : "",
              PLUMBING.test(line) ? "plumbing" : "",
            ].filter(Boolean);
            if (faults.length > 0) wrong.push(`${kind}/${status}/${ended}/${levelUsd}/"${label}": ${faults.join(", ")} in "${line}"`);
          }
        }
      }
    }
  }
  check(`the rules hold for every kind, state, level and ticker (${cases} lines)`, wrong.length === 0, `${wrong.length} wrong, the first: ${wrong[0]}`);
}

// ─────────────────────────── the level ───────────────────────────
for (const [level, text] of [
  ["0.12", "$0.12"],
  ["0.50", "$0.50"],
  ["1400", "$1,400"],
  ["0.00000031", "$0.00000031"],
  ["0", null],
  ["-1", null],
  ["", null],
  ["NaN", null],
  ["Infinity", null],
] as const) {
  check(`a level of "${level}" is written ${text ?? "nowhere"}`, orderLevelText(level) === text, orderLevelText(level));
}

// ─────────────────────────── where the row leads ───────────────────────────
{
  check("a launch's row leads to its own page, naming the order", orderNoticeHref(notice()) === `/trade-view-v2/${MINT}?order=ord-1`, orderNoticeHref(notice()));
  const evm = "0x00000000000000000000000000000000000000bb";
  check("the same on Robinhood Chain", orderNoticeHref(notice({ chain: "robinhood", address: evm })) === `/trade-view-v2/${evm}?order=ord-1`);
  const odd = orderNoticeHref(notice({ id: "a&b=c#d", address: "x/../y?z" }));
  check("nothing in an id or an address can change where it leads", odd === "/trade-view-v2/x%2F..%2Fy%3Fz?order=a%26b%3Dc%23d", odd);

  // The token page answers "Token not found" for a stock.
  const stocks = [...allSpotEquities().map((s) => ({ chain: "solana", address: s.mint as string })), ...EVM_STOCK_TOKENS.map((t) => ({ chain: t.chain as string, address: t.address as string }))];
  const astray = stocks.filter((s) => orderNoticeHref(notice(s)) !== "/feed?order=ord-1");
  check(`no stock's row leads to the token page (${stocks.length} stocks)`, stocks.length > 0 && astray.length === 0, astray.slice(0, 3));
  const base = EVM_STOCK_TOKENS[0];
  check("…in whatever case its address was kept", orderNoticeHref(notice({ chain: base.chain, address: base.address.toLowerCase() })) === "/feed?order=ord-1");
  check("…and the same address on another chain is not that stock", orderNoticeHref(notice({ chain: "bnb", address: base.address })) === `/trade-view-v2/${base.address}?order=ord-1`);
}

console.log(`notice: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
