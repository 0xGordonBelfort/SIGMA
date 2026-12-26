// npx tsx src/components/launchpad/phone/launchAsk.check.ts
//
// The slide of the launch drawer against the rule the launch goes by: it moves
// for an amount exactly when validateFirstBuy would send it.

import { validateFirstBuy, type FirstBuyConfig } from "@/lib/launchpad/firstBuy";
import { inLamports, launchAsk, shareWords, spendable } from "./launchAsk";

let bad = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || got === undefined ? "" : ` (${JSON.stringify(got, (_, v) => (typeof v === "bigint" ? `${v}n` : v))})`}`);
};

const config: FirstBuyConfig = { initVirtualSol: 30_000_000_000n, initVirtualToken: 1_073_000_000_000_000n, curveTokens: 793_100_000_000_000n, tradeFeeBps: 130 };
const reserve = 31_000_000n;
const ask = (typed: string, over: Partial<Parameters<typeof launchAsk>[0]> = {}) =>
  launchAsk({ typed, solUsd: 60.91, read: { config, balanceLamports: 2_000_000_000n }, reserve, plain: "Slide to launch", ...over });

check("no amount launches with no buy", ask("").ready && ask("").lamports === 0n && ask("").label === "Slide to launch");
check("a zero is no buy", ask("0").ready && ask("0.00").lamports === 0n);
check("no amount needs neither a price nor a balance", ask("", { solUsd: null, read: null }).ready);
check("fifty dollars at 60.91 is 0.8208 SOL", ask("50").lamports === 820_883_270n, ask("50"));
check("its words", ask("50").label === "Slide to buy and launch" && ask("50").ready);
check("two points are not a number", !ask("1.2.3").ready);
check("no price yet", !ask("50", { solUsd: null }).ready && ask("50", { solUsd: null }).label === "Reading the price…");
check("no balance yet", !ask("50", { read: null }).ready && !ask("50", { read: null }).again);
check("a failed read can be read again", ask("50", { read: { config: null, balanceLamports: 1n } }).again && ask("50", { read: { config, balanceLamports: null } }).again);
check("the smallest buy, to the cent above", ask("0.05").label === "The smallest buy is $0.07", ask("0.05"));
check("the smallest buy it names goes through", ask("0.07").ready, ask("0.07"));
const rich = { read: { config, balanceLamports: 500_000_000_000n } };
const most = ask("999999", rich).label;
check("the most it can take", /^The most is \$[\d,]+\.\d\d$/.test(most), most);
check("the most it names goes through", ask(most.replace(/[^\d.]/g, "").replace(/\.$/, ""), rich).ready, ask(most.replace(/[^\d.]/g, ""), rich));
check("more than the balance", ask("125").label === "Not enough in your balance", ask("125"));
check("what is left to spend", spendable({ config, balanceLamports: 2_000_000_000n }, reserve) === 1_969_000_000n);
check("a balance under the launch's own cost leaves nothing", spendable({ config, balanceLamports: 1_000n }, reserve) === 0n);

// Whatever is typed, the slide and the launch's own rule agree.
let apart = 0;
let seed = 7;
const rand = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
for (let i = 0; i < 20_000; i++) {
  const usd = Number((10 ** (rand() * 7 - 3)).toFixed(2));
  if (usd === 0) continue;
  const solUsd = 20 + rand() * 400;
  const balanceLamports = BigInt(Math.floor(10 ** (rand() * 5 + 7)));
  const a = launchAsk({ typed: String(usd), solUsd, read: { config, balanceLamports }, reserve, plain: "" });
  const sent = validateFirstBuy({ lamports: inLamports(usd, solUsd), cfg: config, balanceLamports, reserveLamports: reserve }) === null;
  if (a.ready !== sent) apart++;
}
check("20,000 amounts: the slide moves exactly when the launch would take it", apart === 0, apart);

check("shares", shareWords(0) === "0%" && shareWords(0.0042) === "<0.01%" && shareWords(0.4213) === "0.42%" && shareWords(12.64) === "12.6%");

console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
