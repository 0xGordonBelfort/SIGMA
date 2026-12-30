// The post-trade prompt on spot trades: a Sigma launch bought on Solana (the
// curve or the Sigma pool, every surface that trades through useTokenTrade,
// Quick Buy's Solana branch included), a Robinhood launch bought
// (useEvmTrade), and a tokenized stock filled (useStockBuy). Each success
// path calls the shared prompt with the trade; no failure path does. Static
// pins over the code as tsx runs it (comments gone), plus the builders run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "typescript";
import { launchBuyTrade, stockBuyTrade } from "../../src/lib/thesis/postTradeAssets";

const code = (p: string) =>
  ts.transpileModule(readFileSync(p, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: true },
  }).outputText;

/** The body of `const <name> = useCallback(` up to the next top-level hook. */
function hookBody(s: string, name: string): string {
  const at = s.indexOf(`const ${name} = useCallback(`);
  assert.ok(at >= 0, `${name} not found`);
  const end = s.indexOf("useCallback(", at + 20);
  return s.slice(at, end < 0 ? undefined : end);
}

test("the builders key each asset the way Create Thesis resolves it", () => {
  const meme = launchBuyTrade({ mint: "Mint111", ticker: "GRAIN", chain: "solana", id: "sig" });
  assert.deepEqual(
    { kind: meme.kind, id: meme.id, side: meme.side, cls: meme.asset.assetClass, key: meme.asset.key, ticker: meme.asset.ticker, chain: meme.asset.chain },
    { kind: "spot", id: "sig", side: "LONG", cls: "MEME", key: "Mint111", ticker: "$GRAIN", chain: "solana" }
  );
  assert.equal(launchBuyTrade({ mint: "0xabc", ticker: "$RH", chain: "robinhood", id: "0xh" }).asset.ticker, "$RH");
  const stock = stockBuyTrade({ chain: "robinhood", address: "0xNVDA", symbol: "NVDAx", name: "NVIDIA" }, "intent-1");
  assert.deepEqual(
    { kind: stock.kind, id: stock.id, cls: stock.asset.assetClass, key: stock.asset.key, ticker: stock.asset.ticker },
    { kind: "spot", id: "intent-1", cls: "STOCK", key: "robinhood:0xNVDA", ticker: "NVDAx" }
  );
});

test("useTokenTrade: a Solana launch buy prompts after the curve's or the pool's call returns, never for a presale or a sell", () => {
  const s = code("src/lib/solana/useTokenTrade.ts");
  const buy = hookBody(s, "buy");
  assert.match(buy, /if \(opts\?\.minTokensOut === undefined && res\.signature\) \{\s*promptAfterTrade\(launchBuyTrade\(\{ mint: mint\.toBase58\(\), ticker, chain: "solana", id: res\.signature \}\)\);/);
  assert.match(buy, /return prompted\(\s*await dex\.swap\(mint, lamports, true,/);
  assert.match(buy, /return prompted\(await sigma\.buy\(mint, amountSol, \{ minTokensOut \}\)\);/);
  assert.doesNotMatch(buy, /return dex\.swap\(|return sigma\.buy\(/, "a buy that returns without the prompt");
  assert.doesNotMatch(hookBody(s, "sell"), /promptAfterTrade|prompted/);
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 1);
});

test("useEvmTrade: a Robinhood launch buy prompts once its receipt is in, never for a sell or a failure", () => {
  const s = code("src/lib/evm/useEvmTrade.ts");
  const buy = hookBody(s, "buy");
  const tryAt = buy.indexOf("try {");
  const finAt = buy.search(/\}\s*finally \{/);
  const exec = buy.indexOf("await executeBuy(");
  const prompt = buy.indexOf("promptAfterTrade(launchBuyTrade({ mint: tradedMint, ticker: tradedTicker, chain: \"robinhood\", id: r.hash }))");
  assert.ok(tryAt > 0 && exec > tryAt && prompt > exec && prompt < finAt, "between the confirmed buy and the return, inside the try");
  assert.doesNotMatch(hookBody(s, "sell"), /promptAfterTrade/);
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 1);
});

test("useStockBuy: a stock order prompts when it FILLED, in the window or late, never when it failed or is pending, nor for dollars only on their way to a trade", () => {
  const s = code("src/lib/stocks/useStockBuy.ts");
  assert.match(s, /if \(final\?\.phase === "filled"\) \{\s*announceFill\(\);\s*if \(!stock\.conversion\)\s*promptAfterTrade\(stockBuyTrade\(stock, intentId\)\);\s*return \{ ok: true, state: "filled", txId: settledTx \};/);
  assert.match(s, /announceFill\(\);\s*if \(late\.phase === "filled" && !stock\.conversion\)\s*promptAfterTrade\(stockBuyTrade\(stock, intentId\)\);/);
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 2);
  // One that ended any other way, and one never signed: neither says a word of it.
  const after = s.indexOf("if (!final?.terminal)");
  const last = s.lastIndexOf("watchLate(intentId, stock, opts?.onLate);");
  assert.ok(after > 0 && last > after);
  assert.doesNotMatch(s.slice(after, last), /promptAfterTrade/);
});
