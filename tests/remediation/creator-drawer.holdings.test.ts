// Creator drawer (M1): what the drawer may state about a holding.
//
// A holding flagged `unpriced`, or with `change24hUnknown`, carries placeholder
// zeros (src/lib/portfolio/types.ts). They read "—" and stay out of the tokens
// figure. The parts of the drawer that print a holding are cut out of the
// component's source and run here: its two rules, the row's value cell, the
// row's share text, the token detail's chart identity and 24H cell, and the
// hero's figures. Nothing else of the component is loaded and React renders
// nothing: the JSX is built into plain objects and read back as text.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";

const DRAWER = "src/components/dock/DockSemiExpanded.tsx";
const FORMAT = "src/lib/portfolio/format.ts";
const source = readFileSync(DRAWER, "utf8");

/** Transpiles a piece of source (TSX allowed) into a function of the named stand-ins. */
function compile(code: string, names: string[]) {
  const js = ts.transpileModule(code, {
    fileName: "cut.tsx",
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      jsxFactory: "el",
      jsxFragmentFactory: "Frag",
    },
  }).outputText;
  return vm.compileFunction(js, names);
}

/** Where `marker` starts, at or after `from`. Fails the test when it is not there. */
function at(marker: string, from = 0): number {
  const i = source.indexOf(marker, from);
  assert.ok(i >= 0, `the drawer no longer contains: ${marker}`);
  return i;
}

// ── JSX as data ─────────────────────────────────────────────────────────────
type Built = { type: unknown; props: Record<string, unknown>; children: unknown[] };
const Frag = "fragment";
const el = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): Built => ({
  type,
  props: props ?? {},
  children: children.flat(Infinity),
});
const isBuilt = (n: unknown): n is Built => typeof n === "object" && n !== null && "children" in n;
/** What a reader sees: the text of the tree, as React would print it. */
const text = (n: unknown): string =>
  isBuilt(n) ? n.children.map(text).join("") : typeof n === "string" || typeof n === "number" ? String(n) : "";
/** Every class name and every inline style in the tree. */
const classesOf = (n: unknown): string =>
  isBuilt(n) ? [String(n.props.className ?? ""), ...n.children.map(classesOf)].join(" ") : "";
const stylesOf = (n: unknown): unknown[] =>
  isBuilt(n) ? [...(n.props.style ? [n.props.style] : []), ...n.children.flatMap(stylesOf)] : [];

// ── The stand-ins the cut-outs close over ───────────────────────────────────
const cn = (...parts: unknown[]) => parts.filter(Boolean).join(" ");
/** The app's own two-decimal formatter: plain code with no imports. */
const { formatUsd2 } = (() => {
  const exports: Record<string, unknown> = {};
  const js = ts.transpileModule(readFileSync(FORMAT, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.compileFunction(js, ["exports"])(exports);
  return exports as { formatUsd2: (n: number) => string };
})();
const GREEN_GLOW = "green-glow";
const ROSE_GLOW = "rose-glow";

// ── The two rules ───────────────────────────────────────────────────────────
type Flags = { unpriced?: true; change24hUnknown?: true };
type Rules = {
  auditHoldingKnown: (vm: Flags) => { value: boolean; move: boolean };
  auditTokensUsd: (holdings: { vm: { unpriced?: true; valueUsd: number } }[] | null) => number | null;
};
const rules: Rules = (() => {
  const from = at("const auditHoldingKnown = ");
  const to = at("const B58 = ", from);
  return compile(`${source.slice(from, to)}\nreturn { auditHoldingKnown, auditTokensUsd };`, [])();
})();

/** A holding as the drawer holds it. Placeholders are the zeros the route sends. */
type Held = {
  vm: Flags & {
    mint: string;
    ticker: string;
    name: string;
    logoUrl: string | null;
    balanceLabel: string;
    priceUsd: number;
    valueUsd: number;
    change24hPct: number;
  };
  launch: null;
};
const holding = (vmFields: Partial<Held["vm"]> = {}): Held => ({
  vm: {
    mint: "HeldMint",
    ticker: "HELD",
    name: "Held Token",
    logoUrl: null,
    balanceLabel: "1.2M tokens",
    priceUsd: 0.5,
    valueUsd: 1234.5,
    change24hPct: 1.23,
    ...vmFields,
  },
  launch: null,
});
const PRICED = holding();
const FALLING = holding({ change24hPct: -3.44 });
const UNPRICED = holding({ priceUsd: 0, valueUsd: 0, change24hPct: 0, unpriced: true });
const NO_MOVE = holding({ change24hPct: 0, change24hUnknown: true });

test("drawer rules: an unpriced holding states no value and no move, an unknown move states no move", () => {
  assert.deepEqual(rules.auditHoldingKnown({}), { value: true, move: true });
  assert.deepEqual(rules.auditHoldingKnown({ unpriced: true }), { value: false, move: false });
  assert.deepEqual(rules.auditHoldingKnown({ change24hUnknown: true }), { value: true, move: false });
  assert.deepEqual(rules.auditHoldingKnown({ unpriced: true, change24hUnknown: true }), { value: false, move: false });
});

test("drawer rules: unpriced holdings stay out of the tokens figure, and it is unknown when nothing held is priced", () => {
  const row = (valueUsd: number, unpriced?: true) => ({ vm: { valueUsd, ...(unpriced ? { unpriced } : {}) } });
  assert.equal(rules.auditTokensUsd(null), null, "no holdings answer, no figure");
  assert.equal(rules.auditTokensUsd([]), 0, "an empty wallet is a real zero");
  assert.equal(rules.auditTokensUsd([row(5), row(7.5)]), 12.5);
  // A placeholder is not a value, whatever number it happens to be.
  assert.equal(rules.auditTokensUsd([row(5), row(999, true), row(0, true)]), 5);
  assert.equal(rules.auditTokensUsd([row(0, true)]), null, "tokens are held and none is priced: unknown, not $0");
  assert.equal(rules.auditTokensUsd([row(0, true), row(0, true)]), null);
  assert.equal(rules.auditTokensUsd([row(0)]), 0, "a priced holding worth nothing is a real zero");
});

// ── The holding row ─────────────────────────────────────────────────────────
/** The row's own locals and its right-hand cell, as written in the component. */
const rowCell = (() => {
  const localsAt = at("const isThis = h.vm.mint === l.mint;");
  const localsEnd = at("return (", localsAt);
  const cellAt = at('<span className="shrink-0 text-right">', localsEnd);
  const cellEnd = source.lastIndexOf("</div>", at("<ItemActionsMenu", cellAt));
  assert.ok(cellEnd > cellAt, "the row's value cell was found");
  const run = compile(`${source.slice(localsAt, localsEnd)}\nreturn (${source.slice(cellAt, cellEnd)});`, [
    "el", "Frag", "h", "l", "auditHoldingKnown", "cn", "formatUsd2", "GREEN_GLOW", "ROSE_GLOW",
  ]);
  return (h: unknown, known = rules.auditHoldingKnown) =>
    run(el, Frag, h, { mint: "LaunchMint" }, known, cn, formatUsd2, GREEN_GLOW, ROSE_GLOW) as Built;
})();
/** The cell's two lines: the dollar value, then the 24h move. */
const lines = (cell: Built) => cell.children.filter(isBuilt).map(text);

test("drawer row: a priced holding prints its value and its move, tinted as before", () => {
  const up = rowCell(PRICED);
  assert.deepEqual(lines(up), ["$1,234.50", "+1.2% 24h"]);
  assert.match(classesOf(up), /text-green-300/);
  assert.deepEqual(stylesOf(up), [{ textShadow: GREEN_GLOW }]);

  const down = rowCell(FALLING);
  assert.deepEqual(lines(down), ["$1,234.50", "-3.4% 24h"]);
  assert.match(classesOf(down), /text-rose-300/);
  assert.deepEqual(stylesOf(down), [{ textShadow: ROSE_GLOW }]);
});

test("drawer row: an unpriced value and an unknown 24h move print a dash, untinted", () => {
  const unpriced = rowCell(UNPRICED);
  assert.deepEqual(lines(unpriced), ["—", "— 24h"], "never $0.00, never +0.0%");
  const noMove = rowCell(NO_MOVE);
  assert.deepEqual(lines(noMove), ["$1,234.50", "— 24h"], "a priced holding keeps its value");
  for (const cell of [unpriced, noMove]) {
    assert.doesNotMatch(classesOf(cell), /green|rose/, "an unknown move is neither up nor down");
    assert.deepEqual(stylesOf(cell), [], "and it does not glow");
    assert.doesNotMatch(text(cell), /\d\.\d%/, "no percentage is printed for it");
  }
  assert.doesNotMatch(text(unpriced), /\$/, "no dollar figure is printed for an unpriced holding");
});

test("drawer row: the share text quotes a dollar figure only for a priced holding", () => {
  const shareAt = at("shareViaDM({", at("<ItemActionsMenu", at('<span className="shrink-0 text-right">')));
  const shareEnd = at("}),", shareAt);
  const share = compile(`return (${source.slice(shareAt + "shareViaDM(".length, shareEnd + 1)});`, [
    "h", "known", "creatorName", "marketSubject", "l", "formatUsd2",
  ]);
  const said = (h: Held) =>
    share(h, rules.auditHoldingKnown(h.vm), "Dev", undefined, { ticker: "OWN" }, formatUsd2) as {
      subtitle: string;
      message: string;
    };

  const priced = said(PRICED);
  assert.equal(priced.subtitle, "Held Token · $1,234.50 held");
  assert.equal(priced.message, "Dev (creator of $OWN) holds 1.2M tokens $HELD ($1,234.50)");

  const unpriced = said(UNPRICED);
  assert.equal(unpriced.subtitle, "Held Token");
  assert.equal(unpriced.message, "Dev (creator of $OWN) holds 1.2M tokens $HELD");
  assert.doesNotMatch(unpriced.subtitle + unpriced.message, /\$0|\d\.\d\d/, "a placeholder zero is never quoted");
});

// ── The token detail a row opens ────────────────────────────────────────────
test("drawer detail: an unpriced holding gives the chart no price and no move, and the 24H cell a dash", () => {
  const detailAt = at('if (detail?.kind === "token") {');
  const tokenAt = at("const chartToken: ChartToken = {", detailAt);
  // The rule is taken on the line before the chart identity is built.
  assert.match(source.slice(detailAt, tokenAt), /const known = auditHoldingKnown\(h\.vm\);/);
  const tokenEnd = at("};", tokenAt) + 2;
  const chartToken = compile(`${source.slice(tokenAt, tokenEnd)}\nreturn chartToken;`, ["h", "known", "c"]);
  const identity = (h: Held) =>
    chartToken(h, rules.auditHoldingKnown(h.vm), { wallet: "W" }) as { priceUsd?: number; change24h?: number };

  assert.deepEqual(
    { priceUsd: identity(PRICED).priceUsd, change24h: identity(PRICED).change24h },
    { priceUsd: 0.5, change24h: 1.23 }
  );
  assert.deepEqual(
    { priceUsd: identity(UNPRICED).priceUsd, change24h: identity(UNPRICED).change24h },
    { priceUsd: undefined, change24h: undefined },
    "absent, which the chart surface prints as a dash: a 0 would print as a price and a move"
  );
  assert.deepEqual(
    { priceUsd: identity(NO_MOVE).priceUsd, change24h: identity(NO_MOVE).change24h },
    { priceUsd: 0.5, change24h: undefined }
  );

  // The header's 24H cell: the expression that follows its label.
  const labelAt = at("24H\n", tokenEnd);
  const cellAt = at("{known.move ? (", labelAt);
  const cellEnd = at(")}", at('<span className="text-white">—</span>', cellAt)) + 1;
  const cell = compile(`return (${source.slice(cellAt + 1, cellEnd)});`, ["el", "Frag", "h", "known", "up"]);
  const header = (h: Held) =>
    cell(el, Frag, h, rules.auditHoldingKnown(h.vm), h.vm.change24hPct >= 0) as Built;

  assert.equal(text(header(PRICED)), "+1.2%");
  assert.match(classesOf(header(PRICED)), /text-green-300/);
  assert.equal(text(header(FALLING)), "-3.4%");
  assert.match(classesOf(header(FALLING)), /text-rose-300/);
  for (const h of [UNPRICED, NO_MOVE]) {
    assert.equal(text(header(h)), "—");
    assert.doesNotMatch(classesOf(header(h)), /green|rose/);
  }
});

// ── The hero ────────────────────────────────────────────────────────────────
test("drawer hero: an unknown tokens figure makes the total a dash, not a load that never ends", () => {
  const figuresAt = at("const tokensUsd = ");
  const figuresEnd = at(";", at("const totalUnknown =", figuresAt)) + 1;
  const figures = compile(
    `${source.slice(figuresAt, figuresEnd)}\nreturn { tokensUsd, liquidUsd, total, totalUnknown };`,
    ["data", "solUsd", "failed", "auditTokensUsd"]
  );
  type Data = { holdings: unknown[] | null; liquidSol: number; liquidUsdc: number; lpUsd: number | null };
  const hero = (data: Data | null, solUsd: number | null = 100, failed = false) =>
    figures(data, solUsd, failed, rules.auditTokensUsd) as {
      tokensUsd: number | null;
      liquidUsd: number | null;
      total: number | null;
      totalUnknown: boolean;
    };
  const wallet = (holdings: unknown[] | null, lpUsd: number | null = 40): Data => ({
    holdings,
    liquidSol: 2,
    liquidUsdc: 10,
    lpUsd,
  });

  // Everything known: liquid 2 x 100 + 10, tokens 1,234.50, LP 40.
  assert.deepEqual(hero(wallet([PRICED])), { tokensUsd: 1234.5, liquidUsd: 210, total: 1484.5, totalUnknown: false });
  // An unpriced holding is left out of the sum beside a priced one.
  assert.deepEqual(hero(wallet([PRICED, UNPRICED])), {
    tokensUsd: 1234.5,
    liquidUsd: 210,
    total: 1484.5,
    totalUnknown: false,
  });
  // Nothing held is priced: no tokens figure, so no total, and that will not change on this load.
  assert.deepEqual(hero(wallet([UNPRICED])), { tokensUsd: null, liquidUsd: 210, total: null, totalUnknown: true });
  // The cases the drawer already had.
  assert.deepEqual(hero(wallet([])), { tokensUsd: 0, liquidUsd: 210, total: 250, totalUnknown: false });
  assert.deepEqual(hero(wallet(null)), { tokensUsd: null, liquidUsd: 210, total: null, totalUnknown: true });
  assert.deepEqual(hero(wallet([PRICED], null)), { tokensUsd: 1234.5, liquidUsd: 210, total: null, totalUnknown: true });
  assert.deepEqual(hero(null), { tokensUsd: null, liquidUsd: null, total: null, totalUnknown: false }, "still loading");
  assert.deepEqual(
    hero(wallet([PRICED]), null),
    { tokensUsd: 1234.5, liquidUsd: null, total: null, totalUnknown: false },
    "a SOL price that is still on its way is not an unknown total"
  );
  assert.equal(hero(null, 100, true).totalUnknown, true, "a load that failed");

  // What the two flags print: a dash for unknown, the dots for a load.
  assert.match(source, /total == null\s*\?\s*totalUnknown\s*\?\s*"—"\s*:\s*"…"/);
  assert.match(source, /tokens \{noWallet \|\| tokensUsd == null \? "—" : formatCompactUsd\(tokensUsd\)\}/);
});

// ── Nothing else in the drawer prints a holding's placeholder ───────────────
test("drawer: every print of a holding's value or move goes through the rule", () => {
  const values = [...source.matchAll(/formatUsd2\(h\.vm\.valueUsd\)/g)];
  const guarded = [...source.matchAll(/known\.value \? [^\n]{0,8}formatUsd2\(h\.vm\.valueUsd\)/g)];
  assert.ok(values.length >= 3, "the row's value and its two share lines were found");
  assert.equal(guarded.length, values.length, "a holding's dollar value is printed without asking whether it is priced");

  const moves = [...source.matchAll(/h\.vm\.change24hPct\.toFixed\(/g)];
  assert.ok(moves.length >= 2, "the row's move and the detail header's were found");
  for (const m of moves) {
    const before = source.slice(Math.max(0, m.index! - 600), m.index!);
    assert.match(before, /\{known\.move \? \(/, "a holding's 24h move is printed without asking whether it is known");
  }
});
