// Runnable self-check for the heatmap's Real / Sample rules:
//   npx tsx src/features/max-ai/liquidations/sampleMode.check.ts
// Pure: no network, no storage.
import assert from "node:assert/strict";
import {
  DEFAULT_LIQ_DATA_MODE,
  LIQ_DATA_MODES,
  SAMPLE_POPOVER_SOURCE,
  SAMPLE_SOURCE_LABEL,
  SAMPLE_SOURCE_NAME,
  isLiqDataMode,
  liqRemoteKey,
  pageAsksForSample,
  parseLiqDataMode,
  routeAsksForSample,
} from "./sampleMode";

let passed = 0;
function check(name: string, run: () => void) {
  run();
  passed += 1;
  console.log(`ok  ${name}`);
}

check("everyone starts on Real; the two modes are exactly real and sample", () => {
  assert.equal(DEFAULT_LIQ_DATA_MODE, "real");
  assert.deepEqual([...LIQ_DATA_MODES], ["real", "sample"]);
});

check("the stored choice: only a known mode is read back, anything else is Real", () => {
  assert.equal(parseLiqDataMode("sample"), "sample");
  assert.equal(parseLiqDataMode("real"), "real");
  for (const junk of [null, undefined, "", "Sample", "SAMPLE", "1", "true", " sample", 1, {}, []]) {
    assert.equal(parseLiqDataMode(junk), "real", `junk ${JSON.stringify(junk)}`);
    assert.equal(isLiqDataMode(junk), false);
  }
});

check("the route asks for the sample only on sample=1", () => {
  const q = (s: string) => routeAsksForSample(new URLSearchParams(s));
  assert.equal(q("coin=BTC&exchange=all&range=24h&sample=1"), true);
  assert.equal(q("coin=BTC&exchange=all&range=24h"), false);
  for (const v of ["0", "true", "yes", "", "01", "1 "]) assert.equal(q(`coin=BTC&sample=${encodeURIComponent(v)}`), false, `sample=${v}`);
  // The page shortcut is not a route parameter.
  assert.equal(q("coin=BTC&liqPreview=heatmap"), false);
  // The first value is the one read.
  assert.equal(q("sample=0&sample=1"), false);
});

check("the page shortcut: ?liqPreview=heatmap turns Sample on, nothing else does", () => {
  assert.equal(pageAsksForSample("?tab=perps&liqPreview=heatmap"), true);
  assert.equal(pageAsksForSample("tab=perps&liqPreview=heatmap"), true);
  assert.equal(pageAsksForSample("?tab=perps"), false);
  assert.equal(pageAsksForSample("?liqPreview=Heatmap"), false);
  assert.equal(pageAsksForSample("?sample=1"), false);
  assert.equal(pageAsksForSample(""), false);
});

check("the browser's cache key separates Real from Sample for the same selection", () => {
  const real = liqRemoteKey("BTC", "binance", "24h", "real");
  const sample = liqRemoteKey("BTC", "binance", "24h", "sample");
  assert.notEqual(real, sample);
  assert.notEqual(liqRemoteKey("BTC", "all", "24h", "real"), liqRemoteKey("BTC", "all", "1w", "real"));
  assert.equal(real, liqRemoteKey("BTC", "binance", "24h", "real"));
});

check("the sample's names say Sample and never CoinGlass", () => {
  for (const name of [SAMPLE_SOURCE_LABEL, SAMPLE_SOURCE_NAME, SAMPLE_POPOVER_SOURCE]) {
    assert.match(name, /^Sample/);
    assert.doesNotMatch(name, /CoinGlass/i);
  }
  assert.match(SAMPLE_SOURCE_LABEL, /not market data/);
});

console.log(`\n${passed} sample-mode checks passed`);
