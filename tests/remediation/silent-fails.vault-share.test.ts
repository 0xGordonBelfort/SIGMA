// Failures that are shown (M4): the vault's Share press, run.
//
// Where the browser has a share sheet, Share opens it, and a sheet that is
// dismissed is nothing to report. Where it has none, Share copies the result
// line, and a copy that did not land is said in the vault's own notice.
//
// The handler is cut out of the component by name and run as it is, with
// stand-ins for the three things it reaches for: the line to share, the
// notice, and the browser's navigator. Nothing real is loaded.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";

const VAULT = "src/components/diamonds/DiamondVault.tsx";
const LINE = "I just secured a Green Diamond in the Sigma Vault.";
const NOT_COPIED = "Couldn't copy — clipboard blocked.";

/** The arrow function a component assigns to `name`, as written. */
function handlerSource(file: string, name: string): string {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  let found: string | undefined;
  const visit = (node: ts.Node): void => {
    if (found !== undefined) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer && ts.isArrowFunction(node.initializer)) {
      found = node.initializer.getText(source);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(found, `expected ${file} to declare ${name}`);
  return found;
}

/** The Share handler as JavaScript. Read on the first press, not when this file loads. */
let onShareJs: string | undefined;
function onShare(): string {
  onShareJs ??= ts.transpileModule(`module.exports = ${handlerSource(VAULT, "onShare")};`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return onShareJs;
}

type Nav = { share?: (data: unknown) => unknown; clipboard?: { writeText: (text: string) => unknown } };
/** Press Share once, in a browser that has `nav`, and let it finish. */
async function press(nav: Nav | undefined, line: string | null = LINE) {
  const notices: string[] = [];
  const mod: { exports: unknown } = { exports: null };
  // Only these three are in reach: a handler that grows another dependency fails here by name.
  vm.compileFunction(onShare(), ["module", "resultShareText", "flashShareNotice", "navigator"])(
    mod,
    () => line,
    (text: string) => void notices.push(text),
    nav
  );
  (mod.exports as () => void)();
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
  return notices;
}
const refused = () => Promise.reject(Object.assign(new Error("Write permission denied."), { name: "NotAllowedError" }));

test("with a share sheet: the line goes to the sheet, and a dismissed sheet is nothing to report", async () => {
  const shared: unknown[] = [];
  const copied: string[] = [];
  const clipboard = { writeText: async (text: string) => void copied.push(text) };
  const dismissed = await press({
    share: (data) => {
      shared.push(data);
      return Promise.reject(Object.assign(new Error("Share canceled"), { name: "AbortError" }));
    },
    clipboard,
  });
  assert.deepEqual(shared, [{ title: "Sigma Diamonds", text: LINE }]);
  assert.deepEqual(dismissed, []);
  assert.deepEqual(copied, [], "the sheet is the whole press: nothing is copied behind it");
  assert.deepEqual(await press({ share: async () => undefined, clipboard }), [], "a share that went through says nothing either");
  const threw = await press({
    share: () => {
      throw new TypeError("unsupported");
    },
    clipboard,
  });
  assert.deepEqual(threw, []);
  assert.deepEqual(copied, []);
});

test("with no share sheet: the line is copied, and a copy that landed says nothing", async () => {
  const copied: string[] = [];
  const notices = await press({ clipboard: { writeText: async (text) => void copied.push(text) } });
  assert.deepEqual(copied, [LINE]);
  assert.deepEqual(notices, []);
});

for (const [name, nav] of [
  ["the clipboard refuses", { clipboard: { writeText: refused } }],
  ["the clipboard throws", { clipboard: { writeText: () => { throw new TypeError("not allowed here"); } } }],
  ["there is no clipboard at all", {}],
] as [string, Nav][]) {
  test(`with no share sheet: a copy that did not land is said in the vault's notice (${name})`, async () => {
    assert.deepEqual(await press(nav), [NOT_COPIED]);
  });
}

test("nothing to share, or no browser: the press does nothing and says nothing", async () => {
  let touched = 0;
  const nav: Nav = { share: () => void touched++, clipboard: { writeText: () => void touched++ } };
  assert.deepEqual(await press(nav, null), []);
  assert.equal(touched, 0);
  assert.deepEqual(await press(undefined), []);
});

test("the sentence is one the app already uses for a blocked copy, in the notice the vault already has", () => {
  const elsewhere = ["src/app/(app)/leaderboard/RowShareMenu.tsx", "src/components/chat/RoomLeaderboardPanel.tsx"].filter((file) => existsSync(file));
  assert.ok(
    elsewhere.some((file) => readFileSync(file, "utf8").includes(`("${NOT_COPIED}")`)),
    "the leaderboard's share menu or the room panel still says it"
  );
  const vault = readFileSync(VAULT, "utf8");
  assert.ok(vault.includes(`flashShareNotice("${NOT_COPIED}")`));
  // One notice, the one Post and Quote already use: nothing new is drawn for this.
  assert.equal(vault.split("{shareNotice}").length - 1, 1);
});
