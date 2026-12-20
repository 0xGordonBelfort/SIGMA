// Failures that are shown (M4): the three named fixes.
//
// Each check reads the component's code as it compiles: comments are stripped
// first, so prose cannot satisfy a check. None of the three adds an element to
// its screen; the failure goes where the component already speaks.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "typescript";

/** A component's code with its comments gone (JSX kept as written). */
function code(file: string): string {
  return ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.Preserve,
      removeComments: true,
    },
  }).outputText;
}
/** `source` from `marker` on, for `length` characters. */
function from(source: string, marker: string, length: number): string {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `expected to find ${marker}`);
  return source.slice(at, at + length);
}

test("Create Thesis: a search source that fails is never read as no results", () => {
  const s = code("src/components/thesis/CreateThesisModal.tsx");
  // Each fetched source marks its own failure, and an aborted search marks nothing.
  for (const source of ["meme", "nft"]) {
    assert.match(
      s,
      new RegExp(`if \\(ctl\\.signal\\.aborted\\)\\s*return;\\s*set\\w+Rows\\(\\[\\]\\);\\s*failed\\.${source} = true;\\s*setSearchFailed\\(\\(f\\) => \\(\\{ \\.\\.\\.f, ${source}: true \\}\\)\\);`)
    );
  }
  // A refused read is a failure, and so is the one the collections route sends
  // inside a 200 (`error` beside empty data).
  const get = from(s, "const get = async (url) => {", 420);
  assert.match(get, /if \(!res\.ok\)\s*throw new Error\(/);
  assert.match(get, /const body = await res\.json\(\);\s*if \(typeof body\?\.error === "string"\) \{\s*throw new Error\("READ_FAILED"\);\s*\}\s*return body;/);
  // A new query starts clean, and so does an empty one.
  assert.equal(s.split("setSearchFailed(NO_SEARCH_FAILURE)").length - 1, 2);
  // Sighted readers: one toast for a search, once both sources have settled.
  // It is not said again while that search is typed on with the same sentence
  // standing; any other search that fails says it again. What a run of the
  // modal shows is in silent-fails.thesis.test.ts.
  const settled = from(s, "const settled = () => {", 760);
  assert.match(settled, /waiting -= 1;\s*if \(waiting > 0 \|\| ctl\.signal\.aborted\)\s*return;/);
  assert.match(
    settled,
    /const text = searchFailureText\(failed\.meme, failed\.nft\);\s*if \(!text\) \{\s*toldFailure\.current = NOTHING_TOLD;\s*return;\s*\}/,
    "a search that answers ends the one that was said"
  );
  assert.match(
    settled,
    /const typingOn = told\.text === text && searched\.startsWith\(told\.query\);\s*toldFailure\.current = \{ query: searched, text \};\s*if \(!typingOn\)\s*toast\(text\);\s*\};/,
    "told once for a search, never once for the modal's whole life"
  );
  assert.doesNotMatch(s, /toldFailure\.current = text;/, "the sentence alone is not what was told");
  assert.match(
    from(s, "if (!q) {", 240),
    /setSearchFailed\(NO_SEARCH_FAILURE\);\s*toldFailure\.current = NOTHING_TOLD;\s*return;\s*\}/,
    "an emptied box ends it too"
  );
  assert.equal(s.split(".finally(settled)").length - 1, 2, "both sources report in");
  // Screen readers: the live region carries the failure after the count.
  assert.match(s, /const searchFailure = searchFailureText\(searchFailed\.meme, searchFailed\.nft\);/);
  assert.match(from(s, "const liveText =", 320), /results"\} for \$\{debounced\}\$\{searchFailure \? `\. \$\{searchFailure\}` : ""\}/);
  assert.match(s, /<div role="status" aria-live="polite" className="sr-only">\s*\{liveText\}\s*<\/div>/);
});

test("Create Thesis: the failure adds no element under the search bar", () => {
  const s = code("src/components/thesis/CreateThesisModal.tsx");
  assert.doesNotMatch(s, /role="alert"/);
  assert.doesNotMatch(s, /text-amber-/);
  assert.equal(s.split('role="status"').length - 1, 1, "the one live region the modal already had");
  // What a failed search says, and nothing longer.
  for (const sentence of [
    "Meme and NFT search are unavailable right now.",
    "Meme search is unavailable right now.",
    "NFT search is unavailable right now.",
  ]) {
    assert.ok(s.includes(`"${sentence}"`), sentence);
  }
});

test("Diamonds marketplace: a failed auctions read is said in the section's own hint", () => {
  const s = code("src/components/collections/DiamondsMarketplaceLanding.tsx");
  const read = from(s, 'fetch("/api/auctions")', 900);
  assert.match(read, /if \(!r\.ok\)\s*throw new Error\(/, "a refused read is a failure, not an empty board");
  // The route answers 200 with `error` beside the rows when its own read
  // failed, so that is a failure here as well.
  assert.match(read, /if \(!d\?\.auctions \|\| typeof d\.error === "string"\) \{\s*setARowsError\(true\);\s*return;\s*\}/);
  assert.match(read, /\.catch\(\(e\) => \{\s*if \(cancelled\)\s*return;[\s\S]*setARowsError\(true\);\s*\}\)/);
  assert.match(read, /setARowsError\(false\);/, "a later good read clears it");
  assert.doesNotMatch(read, /\.catch\(\(\) => \{\s*\}\)/);
  // The hint slot the section head already has; no second line, no new head.
  assert.equal(s.split('title="Auctions"').length - 1, 1);
  const head = from(s, 'title="Auctions"', 360);
  assert.match(head, /aRowsError \? "couldn't load live auctions — refresh to retry" : "live bidding"/);
  // Sample rows stay marked as sample rows, failed read or not.
  assert.match(head, /"live bidding",\s*aRowsAreDemo \? "sample data" : null,?\s*\]/);
  assert.match(head, /\.filter\(Boolean\)\s*\.join\(" · "\)/);
});

test("Diamonds view: a failed market revalidate is said, and the page still refreshes", () => {
  const s = code("src/components/diamonds/DiamondsView.tsx");
  const call = from(s, 'fetch("/api/diamonds/market/revalidate"', 520);
  assert.match(call, /\.then\(\(r\) => \{\s*if \(!r\.ok\)\s*throw new Error\(/, "a refused revalidate is a failure too");
  assert.match(call, /\.catch\(\(e\) => \{[\s\S]*toast\("The market may take up to 30 seconds to show your change\."\);\s*\}\)/);
  assert.match(call, /\.finally\(\(\) => router\.refresh\(\)\)/, "the refresh runs whatever the answer");
  assert.ok(call.indexOf(".catch(") < call.indexOf(".finally("), "and it runs after the failure is handled");
  assert.doesNotMatch(call, /\.catch\(\(\) => \{\s*\}\)/);
});
