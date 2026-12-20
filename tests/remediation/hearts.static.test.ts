// Hearts that are saved (M2): how the surfaces are wired to the two doors.
//
// The doors are tested by running them (post-cue-heart.test.ts,
// hearts.callout.test.ts), and so are the components that can be reached from
// outside (hearts.components.test.ts). These are the pins on the wiring
// itself, which also hold what a run cannot reach: the row heart that nothing
// mounts, and what each of the popover's callers tells it. They are read from
// the code as it compiles: comments are stripped first, so prose cannot
// satisfy a check.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as ts from "typescript";

/** A component's code with its comments gone (JSX kept as written). */
const transpiled = new Map<string, string>();
function code(file: string): string {
  let out = transpiled.get(file);
  if (out === undefined) {
    out = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.Preserve,
        removeComments: true,
      },
    }).outputText;
    transpiled.set(file, out);
  }
  return out;
}
/** The statement that starts at `marker`, up to the end of its callback. */
function callFrom(source: string, marker: string): string {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `expected to find ${marker}`);
  const end = source.indexOf("});", at);
  assert.ok(end > at, `expected ${marker} to end in a callback`);
  return source.slice(at, end + 3);
}

/** The cue surfaces: the file, and the component in it that owns the heart.
 *  Two of the three have no mount at present. If one is removed, its check has
 *  nothing left to hold and is skipped. */
const CUE_SURFACES = [
  { file: "src/components/launchpad/CreatorTokenCard.tsx", component: "export function CreatorTokenCard(" },
  { file: "src/components/launchpad/CueCardAvatar.tsx", component: "export function CueHoverBubble(" },
  { file: "src/components/launchpad/tradeViewV2/TradeViewV2.tsx", component: "function RowHeartDiamond(" },
] as const;
/** How much of a component is read from its declaration on: its state, its
 *  stamp and its tap handler sit well inside this. */
const HEART_LOGIC = 7000;

for (const { file, component } of CUE_SURFACES) {
  const gone = !existsSync(file) || !readFileSync(file, "utf8").includes(component);
  test(`cue heart is saved through the one door, by the hook's rules: ${file}`, { skip: gone ? "the component is gone" : false }, () => {
    const all = code(file);
    const s = all.slice(all.indexOf(component), all.indexOf(component) + HEART_LOGIC);
    assert.doesNotMatch(s, /["'`]\/api\/cue-hearts/, "the ledger is reached through the helper, not a second fetch");
    assert.match(s, /cueHeartKey\(/, "the stamp key is the helper's, so the two cannot drift");
    assert.doesNotMatch(s, /`sigma:heart:\$\{/, "no second spelling of the stamp key");

    const save = callFrom(s, "saveCueHeart(");
    // 200 and 401 change nothing: the first thing the answer meets is this.
    assert.match(save, /\.then\(\(v\) => \{\s*if \(!v\.undo\)\s*return;/);
    // No raw count overwrite: the number is only ever stepped back by the tap's own 1.
    assert.doesNotMatch(save, /\.count\b/, "the ledger's count never reaches the number on screen");
    assert.equal((save.match(/Math\.max\(0, \w+ - 1\)/g) ?? []).length, 2, "the heart and the diamond each lose the tap's +1");
    // 429 keeps the heart lit and any other failure undoes it: the verdict says which.
    assert.match(save, /setHearted\(v\.hearted\)/);
    // Only the verdict's own sentence is shown, and only when there is one.
    assert.match(save, /if \(v\.message\)\s*(toast|flashItemToast)\(v\.message\)/);
    // The reward's +1 on the footer is taken back with the tap's own, and only then.
    assert.match(save, /if \(!v\.undo\)\s*return;\s*(if \(\w+\)\s*)?rewards\?\.revokeBonus\(1\);/, "an undone heart gives the footer's +1 back");
    assert.equal(save.split("revokeBonus(").length - 1, 1, "once");
  });
}

test("the card that keeps the stamp in state follows the verdict's stamp", () => {
  const save = callFrom(code("src/components/launchpad/CreatorTokenCard.tsx"), "saveCueHeart(");
  // 429: the re-aligned time. Any other failure: null, so the next tap goes through.
  assert.match(save, /setLastHeartAt\(v\.stampAt \?\? null\)/);
});

const POPOVER = "src/components/launchpad/CalloutDetailModal.tsx";

test("callout popover: a callout's heart goes to its own route, never the cue ledger", () => {
  const s = code(POPOVER);
  assert.match(s, /postCalloutHeart\(/);
  assert.doesNotMatch(s, /postCueHeart|saveCueHeart|cue-hearts/);
});

test("callout popover: it does not post unless the caller says the callout is a real row", () => {
  const s = code(POPOVER);
  assert.match(s, /canPersist = false/, "off by default");
  const gate = s.indexOf("if (!canPersist)");
  const post = s.indexOf("postCalloutHeart(");
  assert.ok(gate >= 0 && post > gate, "the gate comes before the request");
  assert.match(s.slice(gate, post), /^if \(!canPersist\)\s*return;/, "and it returns");
  assert.equal(s.split("postCalloutHeart(").length - 1, 1, "there is one request, and it is the gated one");
});

test("callout popover: a refusal leaves the heart lit and takes the +1 off; a failed save undoes the heart too", () => {
  const post = callFrom(code(POPOVER), "postCalloutHeart(");
  assert.match(post, /const v = calloutHeartVerdict\(answer\);\s*if \(!v\.undo\)\s*return;/);
  assert.match(post, /setHeartBump\(\(b\) => Math\.max\(0, b - 1\)\)/);
  assert.match(post, /setDiamondBump\(\(b\) => Math\.max\(0, b - 1\)\)/);
  assert.match(post, /if \(!v\.hearted\)\s*setHearted\(false\)/, "the heart is undone only when the verdict says so");
  assert.doesNotMatch(post, /setHearted\(false\);?\s*setHeartBump/, "never unconditionally");
  assert.match(post, /if \(v\.clearStamp\)[\s\S]*removeItem\(stampKey\)/);
  assert.match(post, /if \(v\.message\)\s*toast\(v\.message\)/);
  // An answer for a callout the popover no longer shows changes no state.
  assert.match(post, /if \(shownId\.current !== id\)\s*return;[\s\S]*setHeartBump/);
  // The footer is not the shown callout's: its +1 comes back off before that check, once.
  assert.match(post, /if \(!v\.undo\)\s*return;\s*if \(heartRect\)\s*rewards\?\.revokeBonus\(1\);[\s\S]*if \(shownId\.current !== id\)\s*return;/);
  assert.equal(post.split("revokeBonus(").length - 1, 1);
});

test("callout popover's callers: a demo callout and a procedural bubble are never marked as rows", () => {
  const view = code("src/components/launchpad/tradeViewV2/TradeViewV2.tsx");
  assert.match(view, /canPersist=\{!isDemoCalloutId\(selected\.id\)\}/);
  const chart = code("src/components/launchpad/tradeViewV2/Tv2Chart.tsx");
  assert.match(chart, /canPersist=\{selected\.calledAtIso != null && !isDemoCalloutId\(selected\.id\)\}/);
  // The older trading view only ever shows the procedural bubbles: it says nothing, so nothing is posted.
  const OLDER = "src/components/launchpad/TokenTradingView.tsx";
  if (existsSync(OLDER)) {
    const older = code(OLDER);
    assert.match(older, /<CalloutPopover\b/);
    assert.doesNotMatch(older, /canPersist/);
    assert.match(older, /generateChartCallouts\(/);
  }
});
