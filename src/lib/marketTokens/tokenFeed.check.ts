// npx tsx src/lib/marketTokens/tokenFeed.check.ts
import assert from "node:assert/strict";
import { parseAbout, parseTrades } from "./tokenFeed";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ok  ${name}`);
};
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const SOL = "So11111111111111111111111111111111111111112";
const trade = (over: Record<string, unknown> = {}) => ({
  id: "solana_1",
  type: "trade",
  attributes: {
    block_timestamp: "2026-12-24T09:42:47Z",
    tx_from_address: "MfDu",
    kind: "buy",
    from_token_address: SOL,
    to_token_address: WIF,
    price_from_in_usd: "60.47",
    price_to_in_usd: "0.1148",
    volume_in_usd: "52.41",
    ...over,
  },
});

ok("a buy: the token's own leg gives the price", () => {
  const [t] = parseTrades({ data: [trade()] }, WIF);
  assert.deepEqual(t, { id: "solana_1", side: "buy", wallet: "MfDu", usd: 52.41, priceUsd: 0.1148, at: Date.parse("2026-12-24T09:42:47Z") });
});
ok("a sell: the token is the leg given up", () => {
  const [t] = parseTrades(
    { data: [trade({ kind: "sell", from_token_address: WIF, to_token_address: SOL, price_from_in_usd: "0.12", price_to_in_usd: "60" })] },
    WIF
  );
  assert.equal(t.side, "sell");
  assert.equal(t.priceUsd, 0.12);
});
ok("a stock's price is a share's", () => {
  assert.equal(parseTrades({ data: [trade({ price_to_in_usd: "480" })] }, WIF, 8)[0].priceUsd, 60);
});
ok("an EVM address matches in any case; a Solana mint only as written", () => {
  const evm = "0xAbC0000000000000000000000000000000000001";
  assert.equal(parseTrades({ data: [trade({ to_token_address: evm.toLowerCase() })] }, evm)[0].priceUsd, 0.1148);
  assert.equal(parseTrades({ data: [trade()] }, WIF.toLowerCase())[0].priceUsd, null);
});
ok("newest first; rows with no side, wallet, value or time are left out", () => {
  const rows = parseTrades(
    {
      data: [
        trade({ block_timestamp: "2026-12-24T09:00:00Z" }),
        { ...trade({ block_timestamp: "2026-12-24T10:00:00Z" }), id: "solana_2" },
        trade({ kind: "swap" }),
        trade({ tx_from_address: null }),
        trade({ volume_in_usd: "n/a" }),
        trade({ block_timestamp: "" }),
      ],
    },
    WIF
  );
  assert.deepEqual(rows.map((r) => r.id), ["solana_2", "solana_1"]);
});
ok("not the shape expected: nothing, never a throw", () => {
  for (const bad of [null, undefined, "x", [], {}, { data: null }, { data: [null, 1, {}] }]) assert.deepEqual(parseTrades(bad, WIF), []);
});

const info = {
  data: {
    attributes: {
      description: " A dog with a hat. ",
      websites: ["javascript:alert(1)", "https://dogwifcoin.org"],
      twitter_handle: "@dogwifcoin",
      telegram_handle: "https://t.me/dogwif?x=1",
      holders: { count: 264746, distribution_percentage: { rest: "30.1", "11_20": "10.9", top_10: "45.2", "21_40": "13.8" } },
    },
  },
};
const token = {
  data: { attributes: { normalized_total_supply: "998836165.29", fdv_usd: "114752348", market_cap_usd: null, volume_usd: { h24: "240202.36" } } },
};
const windows = (b: number, s: number) => ({ buys: b, sells: s, buyers: b - 1, sellers: s - 1 });
const pool = (base: string) => ({
  data: {
    attributes: {
      transactions: { m5: windows(11, 2), h1: windows(22, 38), h24: windows(795, 623) },
      buy_volume_usd: { m5: "953.7", h1: "2916.5", h24: "102720.2" },
      sell_volume_usd: { m5: "0.0", h1: "4243.6", h24: "89961.9" },
      reserve_in_usd: "3348298.7",
      pool_created_at: "2023-11-20T20:10:04Z",
      volume_usd: { h24: "192682" },
    },
    relationships: { base_token: { data: { id: `solana_${base}`, type: "token" } } },
  },
  included: [
    { type: "token", attributes: { address: WIF, symbol: "$WIF" } },
    { type: "token", attributes: { address: SOL, symbol: "SOL" } },
    { type: "dex", attributes: { name: "Raydium" } },
  ],
});

ok("a description loses the quote marks and the heading it came under, and nothing else", () => {
  const said = (description: string) => parseAbout({ data: { attributes: { description } } }, null, null, WIF).description;
  assert.equal(said('"About Nvidia (Coinbase Tokenized Stock) (NVDAc)\n\nNvidia is a chip maker.\n\nIt makes chips."'), "Nvidia is a chip maker.\n\nIt makes chips.");
  assert.equal(said("About time.\n"), "About time.");
  assert.equal(said('"Dogs" are "cool"'), '"Dogs" are "cool"');
  assert.equal(said('""'), null);
});
ok("the About facts, all three answers in", () => {
  const a = parseAbout(info, token, pool(WIF), WIF);
  assert.equal(a.description, "A dog with a hat.");
  assert.equal(a.website, "https://dogwifcoin.org");
  assert.equal(a.xHandle, "dogwifcoin");
  assert.equal(a.telegram, "dogwif");
  assert.equal(a.holders?.total, 264746);
  assert.deepEqual(a.holders?.split.map((s) => s.label), ["Top 10", "11 to 20", "21 to 40", "Everyone else"]);
  assert.deepEqual(a.tape?.["1h"], { buys: 22, sells: 38, buyers: 21, sellers: 37, buyUsd: 2916.5, sellUsd: 4243.6 });
  assert.equal(a.marketCapUsd, 114752348);
  assert.equal(a.volume24hUsd, 240202.36);
  assert.equal(a.liquidityUsd, 3348298.7);
  assert.equal(a.supply, 998836165.29);
  assert.equal(a.createdAt, Date.parse("2023-11-20T20:10:04Z"));
  assert.deepEqual(a.pair, { symbol: "SOL", address: SOL });
  assert.equal(a.venue, "Raydium");
});
ok("the token is the pool's quote: a buy of the other side is a sale of it", () => {
  const a = parseAbout(info, token, pool(SOL), WIF);
  assert.deepEqual(a.tape?.["5m"], { buys: 2, sells: 11, buyers: 1, sellers: 10, buyUsd: 0, sellUsd: 953.7 });
});
ok("a stock's supply is in shares", () => {
  assert.equal(parseAbout(null, { data: { attributes: { normalized_total_supply: "100" } } }, null, WIF, 8).supply, 800);
});
ok("nothing came back: every fact is unknown, none is zero", () => {
  const a = parseAbout(null, null, null, WIF);
  assert.ok(Object.values(a).every((v) => v === null));
});
ok("half a tape is no tape", () => {
  const p = pool(WIF) as { data: { attributes: { transactions: Record<string, unknown> } } };
  delete p.data.attributes.transactions.h1;
  assert.equal(parseAbout(null, null, p, WIF).tape, null);
});
console.log(`tokenFeed: ${n} checks passed`);
