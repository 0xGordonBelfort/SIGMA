// The post-trade prompt (src/lib/thesis/postTradePrompt.ts): one toast with
// "Add thesis" and "Add market" after a trade that succeeded, the same on
// every trade type. Runs the module itself against a fake host: no browser,
// no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ADD_MARKET,
  ADD_THESIS,
  marketFor,
  promptAfterTrade,
  registerPostTradeHost,
  resetPostTradePromptForTests,
  takePendingMarket,
  setPendingMarket,
  type MarketPrefill,
  type PostTrade,
  type PromptAction,
} from "../../src/lib/thesis/postTradePrompt";

interface Shown {
  text: string;
  actions: PromptAction[];
  down: number;
}

function fakeHost() {
  const shown: Shown[] = [];
  const theses: PostTrade[] = [];
  const markets: MarketPrefill[] = [];
  const unregister = registerPostTradeHost({
    show: (text, actions) => {
      const s: Shown = { text, actions, down: 0 };
      shown.push(s);
      return () => {
        s.down += 1;
      };
    },
    addThesis: (t) => theses.push(t),
    addMarket: (m) => markets.push(m),
  });
  return { shown, theses, markets, unregister };
}

const spot = (id = "sig1"): PostTrade => ({
  kind: "spot",
  id,
  side: "LONG",
  asset: { assetClass: "MEME", key: "Mint111", name: "Grain", ticker: "$GRAIN", imageUrl: null, chain: "solana" },
});

const perp = (oid = 42): PostTrade => ({
  kind: "perp",
  id: String(oid),
  side: "SHORT",
  asset: { assetClass: "PERP", key: "BTC", name: "Bitcoin", ticker: "BTC-PERP", imageUrl: null, chain: "hyperevm" },
  fill: { venue: "hl-testnet", oid, coin: "BTC", side: "SHORT", entryUsd: 100_000, sizeUsd: 500 },
});

const nft = (id = "0xhash"): PostTrade => ({
  kind: "nft",
  id,
  side: "LONG",
  asset: { assetClass: "NFT", key: "col_1", name: "Vault Keys", ticker: "VKEYS", imageUrl: null, chain: "solana" },
});

beforeEach(() => resetPostTradePromptForTests());

test("with no host (outside the shell) nothing is shown", () => {
  assert.equal(promptAfterTrade(spot()), false);
});

test("a spot buy shows ONE toast naming the asset, with Add thesis then Add market", () => {
  const h = fakeHost();
  assert.equal(promptAfterTrade(spot()), true);
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].text, "$GRAIN");
  assert.deepEqual(
    h.shown[0].actions.map((a) => a.label),
    [ADD_THESIS, ADD_MARKET]
  );
  assert.equal(ADD_THESIS, "Add thesis");
  assert.equal(ADD_MARKET, "Add market");
});

test("Add thesis hands the door the trade itself, and takes the toast down", () => {
  const h = fakeHost();
  const t = spot();
  promptAfterTrade(t);
  h.shown[0].actions[0].onClick();
  assert.equal(h.theses.length, 1);
  assert.equal(h.theses[0], t);
  assert.equal(h.theses[0].asset.key, "Mint111");
  assert.equal(h.markets.length, 0);
  assert.equal(h.shown[0].down, 1);
});

test("a perps fill's Add thesis carries the fill (Create Thesis's fill door)", () => {
  const h = fakeHost();
  promptAfterTrade(perp(7));
  h.shown[0].actions[0].onClick();
  assert.equal(h.theses[0].fill?.oid, 7);
  assert.equal(h.theses[0].fill?.coin, "BTC");
});

test("Add market opens the token page's composer for that mint, question and side filled", () => {
  const h = fakeHost();
  promptAfterTrade(spot());
  h.shown[0].actions[1].onClick();
  assert.equal(h.markets.length, 1);
  assert.deepEqual(h.markets[0], { mint: "Mint111", question: "Will $GRAIN trade higher in 3 days?", side: "YES" });
  assert.equal(h.theses.length, 0);
  assert.equal(h.shown[0].down, 1);
});

test("an asset with no market surface (perp, stock, NFT) gets Add thesis only", () => {
  const h = fakeHost();
  promptAfterTrade(perp());
  promptAfterTrade(nft());
  promptAfterTrade({ ...spot("intent-9"), asset: { ...spot().asset, assetClass: "STOCK", key: "solana:Xs1" } });
  for (const s of h.shown) assert.deepEqual(s.actions.map((a) => a.label), [ADD_THESIS]);
  assert.equal(marketFor(perp()), null);
  assert.equal(marketFor(nft()), null);
});

test("one trade, one prompt: the same trade id never prompts again", () => {
  const h = fakeHost();
  assert.equal(promptAfterTrade(spot("same")), true);
  assert.equal(promptAfterTrade(spot("same")), false);
  assert.equal(h.shown.length, 1);
  // The same id on another trade type is another trade.
  assert.equal(promptAfterTrade(nft("same")), true);
});

test("never a stack: a new prompt takes the old one down first", () => {
  const h = fakeHost();
  promptAfterTrade(spot("a"));
  promptAfterTrade(spot("b"));
  assert.equal(h.shown.length, 2);
  assert.equal(h.shown[0].down, 1);
  assert.equal(h.shown[1].down, 0);
});

test("nothing for a trade that is not a success's description", () => {
  const h = fakeHost();
  assert.equal(promptAfterTrade({ ...spot(), id: "" }), false);
  assert.equal(promptAfterTrade({ ...spot(), side: "UP" as never }), false);
  assert.equal(promptAfterTrade({ ...spot(), asset: { ...spot().asset, key: " " } }), false);
  assert.equal(promptAfterTrade({ ...perp(), fill: null }), false);
  assert.equal(h.shown.length, 0);
});

test("a door that throws still leaves the toast down", () => {
  const shown: Shown[] = [];
  registerPostTradeHost({
    show: (text, actions) => {
      const s: Shown = { text, actions, down: 0 };
      shown.push(s);
      return () => (s.down += 1);
    },
    addThesis: () => {
      throw new Error("boom");
    },
    addMarket: () => {},
  });
  promptAfterTrade(spot());
  assert.doesNotThrow(() => shown[0].actions[0].onClick());
  assert.equal(shown[0].down, 1);
});

test("the market prefill is taken once, and only by its own token page", () => {
  setPendingMarket({ mint: "Mint111", question: "Will $GRAIN trade higher in 3 days?", side: "YES" });
  assert.equal(takePendingMarket("OtherMint"), null);
  assert.equal(takePendingMarket("Mint111")?.side, "YES");
  assert.equal(takePendingMarket("Mint111"), null);
});

test("the house toast carries actions in its own chip, top right, and the shell registers the host", () => {
  const t = readFileSync("src/components/launchpad/standardItemActions.tsx", "utf8");
  const at = t.indexOf("export function flashItemToast(");
  const body = t.slice(at, t.indexOf("\n}\n", at));
  assert.match(body, /opts\?: \{ actions\?: readonly ItemToastAction\[\] \}/);
  assert.match(body, /actions\.length > 0\s*\?\s*"pointer-events-none fixed right-4 top-\[68px\]/);
  assert.match(body, /document\.createElement\("button"\)/);
  assert.match(body, /remove\(\);\s*a\.onClick\(\);/);
  // The chip's look is the plain toast's, one class string for both.
  assert.equal((body.match(/rounded-xl border border-ink-600 bg-ink-800/g) ?? []).length, 1);

  const c = readFileSync("src/components/thesis/ThesisComposeContext.tsx", "utf8");
  assert.match(c, /registerPostTradeHost\(\{/);
  assert.match(c, /show: \(text, actions\) => toast\(text, \{ actions \}\)/);
  assert.match(c, /addThesis: \(trade\) => \(trade\.fill \? openFromFill\(trade\.fill\) : openWithAsset\(trade\.asset\)\)/);
  assert.match(c, /setPendingMarket\(market\);\s*router\.push\(`\/launchpad\?v2=\$\{encodeURIComponent\(market\.mint\)\}`\)/);
  assert.match(c, /<CreateThesisModal fill=\{session\.fill\} asset=\{session\.asset\}/);

  const m = readFileSync("src/components/thesis/CreateThesisModal.tsx", "utf8");
  assert.match(m, /useState<ThesisAsset \| null>\(fill \? null : openedWith\)/);
  assert.match(m, /const \[stance, setStance\] = useState<ThesisStance \| null>\(null\);/, "the stance still starts unpicked");

  const v = readFileSync("src/components/launchpad/tradeViewV2/TradeViewV2.tsx", "utf8");
  assert.match(v, /const m = takePendingMarket\(TOKEN\.mint\);/);
  assert.match(v, /setQuestion\(m\.question\);\s*setSide\(m\.side\);\s*setComposerOpen\(true\);/);
  assert.match(v, /window\.addEventListener\(PENDING_MARKET_EVENT, take\)/);
});
