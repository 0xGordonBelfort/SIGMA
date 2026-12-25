// The post-trade prompt on perps: which venue answers prompt
// (src/features/perps/fillPostTrade.ts), and that the ticket's send path
// calls the shared prompt with it, after the result line, never in the
// catch. No browser, no venue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "typescript";
import { fillPostTrade } from "../../src/features/perps/fillPostTrade";

const filled = { status: "filled", oid: 77, size: "0.01", avgPx: "100000" };
const base = { ok: true, order: filled, coin: "BTC", buy: true, ownAccount: true, priorSize: 0, leverage: 10 };

test("a filled order that opened a position prompts with its fill", () => {
  const p = fillPostTrade(base);
  assert.ok(p);
  assert.equal(p.kind, "perp");
  assert.equal(p.id, "hl-testnet:77");
  assert.equal(p.side, "LONG");
  assert.deepEqual(
    { key: p.asset.key, cls: p.asset.assetClass, ticker: p.asset.ticker },
    { key: "BTC", cls: "PERP", ticker: "BTC-PERP" }
  );
  assert.deepEqual(p.fill, {
    venue: "hl-testnet",
    oid: 77,
    coin: "BTC",
    side: "LONG",
    entryUsd: 100000,
    sizeUsd: 1000,
    leverage: 10,
    takeProfitUsd: null,
  });
  // The Take Profit that went in with the order is the exit it is posted with.
  const attached = [{ kind: "tp" as const, ok: true, triggerPx: "112000" }];
  assert.equal(fillPostTrade({ ...base, order: { ...filled, attached } })?.fill?.takeProfitUsd, 112000);
  // Adding to a short with a sell is a SHORT fill.
  assert.equal(fillPostTrade({ ...base, buy: false, priorSize: -0.5 })?.side, "SHORT");
  // A part fill counts what filled.
  assert.equal(fillPostTrade({ ...base, order: { ...filled, partFilled: "0.004" } })?.fill?.sizeUsd, 400);
});

test("nothing on a refused, resting, closing or unknown order", () => {
  assert.equal(fillPostTrade({ ...base, ok: false }), null, "refused");
  assert.equal(fillPostTrade({ ...base, order: undefined }), null, "no answer");
  assert.equal(fillPostTrade({ ...base, order: { ...filled, status: "resting" } }), null, "resting");
  assert.equal(fillPostTrade({ ...base, order: { ...filled, avgPx: undefined } }), null, "no price");
  assert.equal(fillPostTrade({ ...base, priorSize: -1 }), null, "a buy against a short reduces or flips it");
  assert.equal(fillPostTrade({ ...base, buy: false, priorSize: 1 }), null, "a sell against a long");
  assert.equal(fillPostTrade({ ...base, priorSize: null }), null, "the account was not read");
  assert.equal(fillPostTrade({ ...base, ownAccount: false }), null, "the shared test wallet");
  assert.equal(fillPostTrade({ ...base, order: { ...filled, partFilled: null } }), null, "a part fill of unknown size");
  assert.equal(fillPostTrade({ ...base, order: { ...filled, oid: 0 } }), null, "no order id");
});

/** The ticket as tsx runs it: comments gone, so prose cannot satisfy a pin. */
const ticket = () =>
  ts.transpileModule(readFileSync("src/features/perps/PerpsTicket.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, removeComments: true },
  }).outputText;

test("the ticket's send prompts through the shared function, from the venue's answer, in the try", () => {
  const s = ticket();
  const at = s.indexOf("await testnet.place(");
  assert.ok(at > 0);
  const tryEnd = s.indexOf("} catch {", at);
  const sendPath = s.slice(at, tryEnd);
  assert.match(sendPath, /const post = fillPostTrade\(\{\s*ok: r\.ok,\s*order: r\.order,\s*coin: market\.coin,\s*buy,\s*ownAccount: testnet\.tester != null,\s*priorSize,\s*leverage,?\s*\}\);/);
  assert.match(sendPath, /if \(post\)\s*promptAfterTrade\(post\);/);
  // After the result line, so the trade's own message still shows.
  assert.ok(sendPath.indexOf("setResult(") < sendPath.indexOf("promptAfterTrade("));
  // Nowhere else: not in the catch, and Create Thesis is no longer opened by the fill itself.
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 1);
  assert.doesNotMatch(s, /openFromFill\(/);
});
