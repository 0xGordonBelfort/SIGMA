// What was bought and sold for dollars, read off the orders. The orders are in a
// pretend database (ledger/imitation.ts) and are written the way the routes write
// them; execution/routes.check.ts has them written by the routes themselves.
//
// Run: npx tsx src/lib/portfolio/orderFills.check.ts

import { createRequire } from "node:module";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import { ImitationDb } from "@/lib/ledger/imitation";
import { assetFor } from "@/lib/ledger/assets";
import { caip2For, type SigmaChain } from "@/lib/wallets/chains";

let passed = 0;
let failed = 0;
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? `${x}n` : x instanceof Map ? [...x] : x));
const same = (what: string, got: unknown, want: unknown) => {
  const ok = text(got) === text(want);
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `\n         got  ${text(got)}\n         want ${text(want)}`}`);
};

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("@/lib/stocks/stockShares", { sharesPerToken: async () => () => 8 });

const db = new ImitationDb();
(globalThis as { prisma?: unknown }).prisma = db.client();
const client = db.client() as unknown as { crossChainIntent: { create: (q: { data: object }) => Promise<unknown> } };

const COIN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const BRETT = "0x532f27101965dd16442E59d40670FaF5eBB142E4";
const MIN = 60_000;

let made = 0;
type Leg = { chain: SigmaChain; token: string; decimals: number; raw: bigint };
const usdcOn = (chain: SigmaChain, raw: bigint): Leg => ({ chain, token: assetFor(chain).address, decimals: assetFor(chain).decimals, raw });
/** One order as it stands once it is over. */
async function order(from: Leg, to: Leg, o: { fee?: bigint; at?: number; who?: string; more?: object } = {}) {
  made += 1;
  const fee = o.fee ?? 0n;
  await client.crossChainIntent.create({
    data: {
      userId: o.who ?? "ann",
      state: "FILLED",
      provider: "SIGMA_SOLANA",
      sellCaip2: caip2For(from.chain),
      sellToken: from.token,
      sellDecimals: from.decimals,
      sellRaw: from.raw,
      notionalMicroUsd: from.token === assetFor(from.chain).address ? (from.raw * 1_000_000n) / 10n ** BigInt(from.decimals) : 0n,
      buyCaip2: caip2For(to.chain),
      buyToken: to.token,
      buyDecimals: to.decimals,
      buyMinRaw: 1n,
      buyFilledRaw: to.raw,
      feeMicroUsd: fee,
      idempotencyKey: `order-${made}`,
      sourceTxId: `source-${made}`,
      destTxId: `source-${made}`,
      createdAt: new Date((o.at ?? made) * MIN),
      ...o.more,
    },
  });
}
const coin = (raw: bigint, token = COIN): Leg => ({ chain: "solana", token, decimals: 6, raw });
/** Bought: this many dollars and the fee on them, for so many tokens. */
const bought = (usd: bigint, fee: bigint, to: Leg, o: { at?: number; who?: string; more?: object } = {}) => order(usdcOn("solana", usd), to, { fee, ...o });
/** Sold: so many tokens, for what they brought before the fee. */
const sold = (from: Leg, usd: bigint, fee: bigint, o: { at?: number; who?: string; more?: object } = {}) => order(from, usdcOn(from.chain, usd), { fee, ...o });

async function main() {
  const { coinKey, fillsIn, fillsOf, recordsIn } = load("@/lib/portfolio/orderFills") as typeof import("@/lib/portfolio/orderFills");
  const { EVM_STOCK_TOKENS } = load("@/lib/stocks/spotEquities") as typeof import("@/lib/stocks/spotEquities");
  const on = (chain: string, address: string) => ({ chain, address });
  const bonk = on("solana", COIN);
  /** Side, dollars, tokens. */
  const told = async (c: { chain: string; address: string }, who = "ann") => ((await fillsIn(c, [who])).get(who) ?? []).map((f) => [f.side, f.quote, f.tokens]);

  console.log("\none order as a trade");
  await bought(24_826_217n, 173_783n, coin(9_900_000_000n));
  same("a purchase cost what it took from the balance, the fee in it", await told(bonk), [["buy", 25, 9_900]]);
  same("...and goes by the order and its transaction", (await fillsIn(bonk, ["ann"])).get("ann")?.[0].ids, ["crossChainIntent-1", "source-1", "source-1"]);
  db.reset();
  await sold(coin(4_000_000_000n), 12_485_000n, 87_395n);
  same("a sale brought what it put into the balance, the fee out of it", await told(bonk), [["sell", 12.397605, 4_000]]);
  db.reset();
  await sold(coin(10n), 5n, 9n);
  same("...and never less than nothing", await told(bonk), [["sell", 0, 0.00001]]);
  db.reset();
  await bought(100_000_000n, 0n, { chain: "solana", token: NVDAX, decimals: 8, raw: 50_000_000n });
  await sold({ chain: "solana", token: NVDAX, decimals: 8, raw: 25_000_000n }, 60_000_000n, 0n);
  same("a stock is counted in shares, eight to a token here", await told(on("solana", NVDAX)), [["buy", 100, 4], ["sell", 60, 2]]);

  console.log("\nwhat is no trade");
  db.reset();
  for (const state of ["SIGNING", "SOURCE_SUBMITTED", "BRIDGE_PENDING", "PARTIAL", "REFUNDED", "EXPIRED", "FAILED", "NEEDS_REVIEW"]) {
    await bought(5_000_000n, 0n, coin(1_000_000n), { more: { state } });
  }
  await bought(5_000_000n, 0n, coin(1_000_000n), { more: { buyFilledRaw: null } });
  same("an order that is not over, or came to nothing", [await told(bonk), (await fillsOf("ann")).coins.size], [[], 0]);
  await order(usdcOn("solana", 30_000_000n), usdcOn("base", 29_900_000n));
  same("dollars taken to another network", [(await fillsOf("ann")).coins.size, await told(on("base", assetFor("base").address)), await told(on("solana", USDC_MINT))], [0, [], []]);
  same("a network nobody has heard of", [...(await fillsIn(on("tron", COIN), ["ann"]))], []);

  console.log("\nwhich coin it was");
  db.reset();
  const brett = (chain: SigmaChain, raw: bigint, token = BRETT): Leg => ({ chain, token, decimals: 18, raw });
  const one = 10n ** 18n;
  await bought(10_000_000n, 0n, brett("base", 100n * one, BRETT.toLowerCase()), { at: 1 });
  await bought(20_000_000n, 0n, brett("base", 100n * one, BRETT.toUpperCase().replace("0X", "0x")), { at: 2 });
  await bought(99_000_000n, 0n, brett("ethereum", 7n * one), { at: 3 });
  const both = [["buy", 10, 100], ["buy", 20, 100]];
  same("an address on an EVM network is one coin in any case", [await told(on("base", BRETT)), await told(on("base", BRETT.toLowerCase()))], [both, both]);
  same("...and another coin on another network", await told(on("ethereum", BRETT)), [["buy", 99, 7]]);
  same("in everything one person did it is one coin too", [...(await fillsOf("ann")).coins].map(([key, c]) => [key, c.chain, c.fills.length]), [
    [`base:${BRETT.toLowerCase()}`, "base", 2],
    [`ethereum:${BRETT.toLowerCase()}`, "ethereum", 1],
  ]);
  db.reset();
  const cake = "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82";
  await bought(3_000_000n, 0n, brett("bsc", one, cake));
  same("BNB's network goes by either name", [await told(on("bnb", cake)), await told(on("bsc", cake))], [[["buy", 3, 1]], [["buy", 3, 1]]]);
  db.reset();
  await bought(3_000_000n, 0n, coin(1_000_000n, COIN.toLowerCase()));
  same("a Solana address in another case is another coin", [await told(bonk), coinKey(bonk) === coinKey(on("solana", COIN.toLowerCase()))], [[], false]);
  db.reset();
  const stock = EVM_STOCK_TOKENS.find((t) => t.chain === "base")!;
  await bought(100_000_000n, 0n, { chain: "base", token: stock.address.toLowerCase(), decimals: stock.decimals, raw: 10n ** BigInt(stock.decimals) });
  same("a stock on Base is one in any case", await told(on("base", stock.address)), [["buy", 100, 8]]);
  db.reset();
  await bought(60_000_000n, 420_000n, { chain: "solana", token: WSOL_MINT, decimals: 9, raw: 1_000_000_000n });
  same("SOL bought for dollars is a coin that was bought", await told(on("solana", WSOL_MINT)), [["buy", 60.42, 1]]);
  db.reset();
  const sol = (raw: bigint): Leg => ({ chain: "solana", token: WSOL_MINT, decimals: 9, raw });
  await bought(60_000_000n, 0n, sol(1_000_000_000n), { more: { idempotencyKey: "ann:convert:a-tap" } });
  await sold(sol(500_000_000n), 30_000_000n, 0n, { more: { idempotencyKey: "ann:sell:convert:a-tap" } });
  same("SOL that was only the step to another trade, or back from one, is not", [await told(on("solana", WSOL_MINT)), (await fillsOf("ann")).coins.size], [[], 0]);
  await bought(60_000_000n, 420_000n, sol(1_000_000_000n), { more: { idempotencyKey: "ann:convert:another" } });
  await bought(2_000_000n, 14_000n, coin(1_000_000n), { more: { idempotencyKey: "ann:convert:one more" } });
  await bought(60_000_000n, 0n, sol(1_000_000_000n), { more: { idempotencyKey: "ann:to-convert:x" } });
  same("a purchase that calls itself one is a purchase: it paid the fee", [await told(on("solana", WSOL_MINT)), await told(bonk)], [[["buy", 60.42, 1], ["buy", 60, 1]], [["buy", 2.014, 1]]]);

  console.log("\nseveral people, and what is left of it all");
  db.reset();
  await bought(10_000_000n, 0n, coin(100_000_000n), { at: 5 });
  await bought(30_000_000n, 0n, coin(100_000_000n), { at: 9 });
  await sold(coin(100_000_000n), 35_000_000n, 1_000_000n, { at: 12 });
  await bought(50_000_000n, 0n, coin(200_000_000n), { at: 3, who: "ben" });
  await sold(coin(200_000_000n), 41_000_000n, 1_000_000n, { at: 7, who: "ben" });
  await bought(8_000_000n, 0n, coin(10_000_000n), { at: 8, who: "ben" });
  await bought(1_000_000n, 0n, coin(1_000_000n), { at: 1, who: "eve" });
  const records = await recordsIn(bonk, ["ann", "ben", "cat"]);
  same("sold in part: the rest at the average it was bought at", records.get("ann"), { open: { tokens: 100, entryUsd: 0.2 }, closed: null });
  same("out and in again: what the first time made, and the second's own entry", records.get("ben"), {
    open: { tokens: 10, entryUsd: 0.8 },
    closed: { tokens: 200, entryUsd: 0.25, exitUsd: 0.2, closedAt: 7 * MIN },
  });
  same("nobody who was not asked about, or never bought any", [...records.keys()].sort(), ["ann", "ben"]);
  same("nobody asked about at all", [...(await fillsIn(bonk, []))], []);
  same("one person's, the oldest first", (await fillsOf("ben")).coins.get(coinKey(bonk))?.fills.map((f) => [f.side, f.at / MIN]), [["buy", 3], ["sell", 7], ["buy", 8]]);

  console.log("\nmore than is read");
  db.reset();
  for (let i = 0; i < 5_003; i += 1) await bought(1_000_000n, 0n, coin(1_000_000n), { at: i });
  const many = await fillsOf("ann");
  const kept = many.coins.get(coinKey(bonk))?.fills ?? [];
  same("the newest five thousand, and how many are not among them", [kept.length, kept[0]?.at === 3 * MIN, many.missed], [5_000, true, 3]);
  same("one coin is read whole", (await fillsIn(bonk, ["ann"])).get("ann")?.length, 5_003);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
void main().catch((e) => {
  console.log("the check itself broke:", e);
  process.exit(1);
});
