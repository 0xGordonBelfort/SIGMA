// An order that waits for its price, in words: read back, on its card, and in the list.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/max/agent/orderWords.check.ts

import { callOff, far, orderLines, orderListed, orderSaid, orderTitle, type Order } from "./orderWords";

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
};

const UNTIL = "2027-01-31T12:00:00Z";
const bonk = { name: "Bonk", ticker: "BONK", now: 0.00000185, until: UNTIL };
const nvda = { name: "NVIDIA", ticker: "NVDA", now: 134.3, units: 0.6797, until: UNTIL };
const cats = { name: "Trenchers", ticker: "TRENCH", now: 22.8, until: UNTIL, piece: true, units: 1 };

const ORDERS: [what: string, o: Order, said: string, title: string, lines: string[], listed: string][] = [
  ["a token, under today's price", { ...bonk, then: "buy", at: 0.000001665, usd: 50, units: 50 / 0.000001665 },
    "If Bonk falls 10%, I buy $50 of it.", "Buy $50 of BONK at $0.00000167",
    ["Price now: $0.00000185", "You get: About 30M BONK", "Waits until: January 31"], "Buy $50, At $0.00000167"],
  ["a token, over it", { ...bonk, then: "buy", at: 0.000002035, usd: 20, units: 1 },
    "If Bonk rises 10%, I buy $20 of it.", "Buy $20 of BONK at $0.00000204",
    ["Price now: $0.00000185", "You get: About 1 BONK", "Waits until: January 31"], "Buy $20, At $0.00000204"],
  ["with both ends of it", { ...bonk, then: "buy", at: 0.000001665, usd: 50, units: 30e6, profit: 0.000002331, loss: 0.00000139860 },
    "If Bonk falls 10%, I buy $50 of it. Then I sell it once it has gained 40% or lost 16%.", "Buy $50 of BONK at $0.00000167",
    ["Price now: $0.00000185", "You get: About 30M BONK", "Then sells at: $0.00000233 or $0.0000014", "Waits until: January 31"], "Buy $50, At $0.00000167"],
  ["a stock, with a profit to take", { ...nvda, then: "sell", profit: 161.16 },
    "If NVIDIA gains 20%, to $161.16, I sell all of it.", "Sell NVDA if it gains 20%",
    ["Price now: $134.30", "Sells at: $161.16", "You sell: 0.68 NVDA", "Waits until: January 31"], "Sell all of it, At $161.16"],
  ["a stock, with a loss to stop, half of it", { ...nvda, then: "sell", part: "half of it", loss: 120.87 },
    "If NVIDIA drops 10%, to $120.87, I sell half of it.", "Sell NVDA if it drops 10%",
    ["Price now: $134.30", "Sells at: $120.87", "You sell: 0.68 NVDA", "Waits until: January 31"], "Sell half of it, At $120.87"],
  ["a stock, with both", { ...nvda, then: "sell", profit: 161.16, loss: 120.87 },
    "If NVIDIA gains 20%, to $161.16, or drops 10%, to $120.87, I sell all of it.", "Sell NVDA at +20% or -10%",
    ["Take profit: $161.16", "Stop loss: $120.87", "You sell: 0.68 NVDA", "Waits until: January 31"], "Sell all of it, At $161.16 or $120.87"],
  ["one of a collection", { ...cats, then: "buy", at: 20, usd: 20 },
    "If one of the Trenchers goes for $20 or less, I buy it.", "Buy one TRENCH at $20",
    ["Floor now: $22.80", "You pay: $20 or less", "Waits until: January 31"], "Buy one, At $20"],
];
for (const [what, o, said, title, lines, listed] of ORDERS) {
  const is = orderListed(o);
  const got = { said: orderSaid(o), title: orderTitle(o), lines: orderLines(o).map((l) => `${l.name}: ${l.value}`), listed: `${is.what}, ${is.when}` };
  say(JSON.stringify(got) === JSON.stringify({ said, title, lines, listed }), what, got);
}

const OFF: [what: string, o: Order, free: [usd: number, units: number], said: string, title: string, lines: string[]][] = [
  ["a token's price is not said, it has too many zeros", { ...bonk, then: "buy", at: 0.000001665, usd: 50, units: 30e6 }, [50, 0],
    "Calling off the order to buy $50 of Bonk. The $50 is free again then.", "Call off BONK: buy $50", ["Buy $50: At $0.00000167", "Free again: $50"]],
  ["a stock's is", { ...nvda, then: "buy", at: 120.87, usd: 25 }, [25, 0],
    "Calling off the order to buy $25 of NVIDIA at $120.87. The $25 is free again then.", "Call off NVDA: buy $25", ["Buy $25: At $120.87", "Free again: $25"]],
  ["a sale gives the coin back", { ...nvda, then: "sell", part: "half of it", loss: 120.87 }, [0, 0.34],
    "Calling off the order to sell half of your NVIDIA at $120.87. Your NVIDIA is free again then.", "Call off NVDA: sell half of it", ["Sell half of it: At $120.87", "Free again: 0.34 NVDA"]],
  ["one with two ends has no one price", { ...nvda, then: "sell", profit: 161.16, loss: 120.87 }, [0, 0.68],
    "Calling off the order to sell all of your NVIDIA. Your NVIDIA is free again then.", "Call off NVDA: sell all of it", ["Sell all of it: At $161.16 or $120.87", "Free again: 0.68 NVDA"]],
  ["one that is half filled gives both", { ...bonk, then: "buy", at: 0.000001665, usd: 50, units: 30e6 }, [25, 15e6],
    "Calling off the order to buy $50 of Bonk. What waits there is free again then.", "Call off BONK: buy $50", ["Buy $50: At $0.00000167", "Free again: $25", "And: 15M BONK"]],
  ["one of a collection", { ...cats, then: "buy", at: 20, usd: 20 }, [20, 0],
    "Calling off the order to buy one of the Trenchers at $20. The $20 is free again then.", "Call off TRENCH: buy one", ["Buy one: At $20", "Free again: $20"]],
];
for (const [what, o, [usd, units], said, title, lines] of OFF) {
  const is = callOff(o, { usd, units });
  const got = { ...is, lines: is.lines.map((l) => `${l.name}: ${l.value}`) };
  say(JSON.stringify(got) === JSON.stringify({ said, title, lines }), `called off: ${what}`, got);
}
say([far(100, 90), far(100, 112.34), far(47_576, 45_000), far(3, 3)].join() === "10%,12.3%,5.4%,0%", "how far it is", [far(100, 90), far(100, 112.34), far(47_576, 45_000), far(3, 3)]);

console.log(`\n${failed.length ? "FAILED" : "ok"} — ${passed} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
