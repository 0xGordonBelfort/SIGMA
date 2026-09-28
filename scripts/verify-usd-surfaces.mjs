#!/usr/bin/env node
// Phase 7 gate — no raw native unit reaches the eye on any surface this branch
// added, and the create-screen promise stays true.
//
// ── WHY A SCRIPT AND NOT A CODE REVIEW ──
// The USD rule has been broken three times in this repo's history by code that
// looked fine in review: a hardcoded "~$0.01" network fee, a portfolio row
// rendering "-7.6 ◎" through a flag-independent path, and a create screen
// promising that network costs were included when nothing added them. Each was
// found by an audit long after it shipped. A grep that runs on every commit is
// worth more than another careful reading.
//
// Usage: node scripts/verify-usd-surfaces.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
// The TypeScript parser, for what a regex over text cannot see: which statement
// runs before which, and what an expression IS rather than what it begins with.
const ts = createRequire(import.meta.url)("typescript");
const parseTs = (file, text) =>
  ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
const walkTs = (node, fn) => {
  fn(node);
  ts.forEachChild(node, (c) => walkTs(c, fn));
};
const lineOfTs = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
// `(x)`, `x as T`, `<T>x`, `x!`, `x satisfies T`: wrappers that leave the value alone.
const unwrapTs = (node) => {
  while (
    node &&
    (ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node))
  )
    node = node.expression;
  return node;
};
// The same wrappers climbed OUT of: the outermost node that is still `node`'s
// value, so that its `.parent` is what really uses it.
const outerTs = (node) => {
  while (
    node.parent &&
    (ts.isParenthesizedExpression(node.parent) ||
      ts.isAsExpression(node.parent) ||
      ts.isTypeAssertionExpression(node.parent) ||
      ts.isNonNullExpression(node.parent) ||
      ts.isSatisfiesExpression(node.parent))
  )
    node = node.parent;
  return node;
};
const insideImportTs = (node) => {
  for (let p = node.parent; p; p = p.parent) if (ts.isImportDeclaration(p)) return true;
  return false;
};
const withinTs = (outer, node) => {
  for (let p = node; p; p = p.parent) if (p === outer) return true;
  return false;
};
// The symbol an identifier refers to; for the shorthand `{ x }`, the variable x.
const symTs = (u, id) =>
  ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
    ? u.checker.getShorthandAssignmentValueSymbol(id.parent)
    : u.checker.getSymbolAtLocation(id);
// ONE file parsed and BOUND on its own — no lib, no import followed — so that an
// identifier can be asked which declaration it refers to. The answer is the
// language's own scoping: a same-named variable in an inner block, a class or
// enum spelled alike, a catch parameter, are each a different symbol, where a
// match on the name answers for whatever is spelled the same. `refs` maps each
// symbol to every identifier referring to it, its declarations' names included.
// A global the file does not declare (`process`, `require`) has NO symbol.
const checkedTs = (file, text) => {
  const sf = parseTs(file, text);
  const host = {
    getSourceFile: (n) => (n === file ? sf : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "",
    getCanonicalFileName: (n) => n,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (n) => n === file,
    readFile: () => undefined,
  };
  const program = ts.createProgram({ rootNames: [file], options: { noLib: true, noResolve: true, types: [] }, host });
  const u = { sf: program.getSourceFile(file), checker: program.getTypeChecker(), refs: new Map() };
  walkTs(u.sf, (n) => {
    const s = ts.isIdentifier(n) ? symTs(u, n) : undefined;
    if (s) u.refs.set(s, [...(u.refs.get(s) ?? []), n]);
  });
  return u;
};
const refsTs = (u, sym) => (sym ? u.refs.get(sym) ?? [] : []);
// Whether the expression `node` is WRITTEN where it stands: the target of an
// assignment operator — through wrappers or a destructuring pattern — of ++ or
// --, of delete, or the head of a for-in/of that declares nothing.
const writtenTs = (node) => {
  let n = node;
  for (let p = n.parent; p; n = p, p = p.parent) {
    if (
      ts.isParenthesizedExpression(p) ||
      ts.isAsExpression(p) ||
      ts.isTypeAssertionExpression(p) ||
      ts.isNonNullExpression(p) ||
      ts.isSatisfiesExpression(p) ||
      ts.isArrayLiteralExpression(p) ||
      ts.isObjectLiteralExpression(p) ||
      ts.isSpreadElement(p) ||
      ts.isSpreadAssignment(p) ||
      (ts.isShorthandPropertyAssignment(p) && p.name === n) ||
      (ts.isPropertyAssignment(p) && p.initializer === n)
    )
      continue;
    if (ts.isBinaryExpression(p))
      return (
        p.left === n &&
        p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        p.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      );
    if (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p))
      return p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken;
    if (ts.isDeleteExpression(p)) return true;
    if (ts.isForInStatement(p) || ts.isForOfStatement(p)) return p.initializer === n;
    return false;
  }
  return false;
};
// The index of the statement of `block` that contains `node` with no function
// or class between them. -1 when `node` is outside `block`, or inside a
// function or class nested in it: that code runs when it is CALLED — and a
// function declaration is hoisted — so where it is written in `block` says
// nothing about when it runs.
const stmtIndexTs = (block, node) => {
  for (let child = node; child && child !== block; child = child.parent) {
    if (child !== node && (ts.isFunctionLike(child) || ts.isClassLike(child))) return -1;
    if (child.parent === block) return block.statements.indexOf(child);
  }
  return -1;
};
// Whether `node` stands in a TYPE position — an annotation, `typeof x` inside a
// type, a type alias, an interface, an `implements` clause — where it names a
// type and runs nothing.
const typeOnlyTs = (node) => {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return true;
    if (ts.isExpressionWithTypeArguments(p)) {
      if (ts.isHeritageClause(p.parent) && p.parent.token === ts.SyntaxKind.ImplementsKeyword) return true;
      continue;
    }
    if (ts.isTypeNode(p)) return true;
  }
  return false;
};
// What an identifier was IMPORTED as, whatever it is called here: { name,
// module, strict } when its one declaration is an import specifier
// (`import { name as id } from "module"`) or a property destructured from a
// module load (`const { name: id } = await import("module")`, or
// `= require("module")` on the global require), the module a string literal;
// null for anything else, a key computed at runtime included. `strict` is true
// when nothing but that export can stand behind the binding: not type-only, and
// a destructure that is const, from a load of exactly one argument.
const importOfTs = (u, id) => {
  const decls = id && ts.isIdentifier(id) ? symTs(u, id)?.declarations ?? [] : [];
  if (decls.length !== 1) return null;
  const d = decls[0];
  if (ts.isImportSpecifier(d)) {
    const imp = d.parent?.parent?.parent;
    return imp && ts.isImportDeclaration(imp) && ts.isStringLiteral(imp.moduleSpecifier)
      ? {
          name: (d.propertyName ?? d.name).text,
          module: imp.moduleSpecifier.text,
          strict: !d.isTypeOnly && !imp.importClause?.isTypeOnly,
        }
      : null;
  }
  if (!ts.isBindingElement(d) || d.dotDotDotToken || !ts.isObjectBindingPattern(d.parent)) return null;
  const vd = d.parent.parent;
  const key = d.propertyName ?? d.name;
  const init = ts.isVariableDeclaration(vd) && vd.initializer ? unwrapTs(vd.initializer) : null;
  const awaited = !!init && ts.isAwaitExpression(init);
  const load = awaited ? unwrapTs(init.expression) : init;
  if (!load || !ts.isCallExpression(load) || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) return null;
  const viaImport = awaited && load.expression.kind === ts.SyntaxKind.ImportKeyword;
  const viaRequire = ts.isIdentifier(load.expression) && load.expression.text === "require" && !symTs(u, load.expression);
  const spec = load.arguments.length > 0 ? unwrapTs(load.arguments[0]) : null;
  return (viaImport || viaRequire) && !!spec && (ts.isStringLiteral(spec) || ts.isNoSubstitutionTemplateLiteral(spec))
    ? {
        name: key.text,
        module: spec.text,
        strict: (ts.getCombinedNodeFlags(vd) & ts.NodeFlags.Const) !== 0 && load.arguments.length === 1,
      }
    : null;
};
// Whether `e` is exactly process.argv.includes(<flag>): the GLOBAL process (no
// declaration of that name in the file), the flag a string literal, through
// wrappers only.
const argvFlagTs = (u, e, flag) => {
  e = unwrapTs(e);
  if (!e || !ts.isCallExpression(e) || e.arguments.length !== 1) return false;
  const a = unwrapTs(e.arguments[0]);
  const inc = unwrapTs(e.expression);
  const argv = ts.isPropertyAccessExpression(inc) && inc.name.text === "includes" ? unwrapTs(inc.expression) : null;
  const proc = argv && ts.isPropertyAccessExpression(argv) && argv.name.text === "argv" ? unwrapTs(argv.expression) : null;
  return (
    !!proc &&
    ts.isIdentifier(proc) &&
    proc.text === "process" &&
    !symTs(u, proc) &&
    (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) &&
    a.text === flag
  );
};
// Every mention of argv — the name `argv`, or a string "argv" — that is NOT a
// read of the global process.argv in a shape these scripts use:
// process.argv.includes(<string literal>), process.argv.indexOf(<one
// argument>), or process.argv[<index>] where that element is not written.
const argvMisuseTs = (u) => {
  const out = [];
  walkTs(u.sf, (n) => {
    const named =
      (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text === "argv";
    if (!named || insideImportTs(n)) return;
    const pa = n.parent;
    let ok = false;
    if (ts.isIdentifier(n) && ts.isPropertyAccessExpression(pa) && pa.name === n) {
      const proc = unwrapTs(pa.expression);
      if (ts.isIdentifier(proc) && proc.text === "process" && !symTs(u, proc)) {
        const e = outerTs(pa);
        const up = e.parent;
        if (up && ts.isPropertyAccessExpression(up) && up.expression === e && ["includes", "indexOf"].includes(up.name.text)) {
          const callee = outerTs(up);
          const call = callee.parent;
          ok =
            !!call &&
            ts.isCallExpression(call) &&
            call.expression === callee &&
            call.arguments.length === 1 &&
            (up.name.text === "indexOf" ||
              ts.isStringLiteral(call.arguments[0]) ||
              ts.isNoSubstitutionTemplateLiteral(call.arguments[0]));
        } else if (up && ts.isElementAccessExpression(up) && up.expression === e) ok = !writtenTs(up);
      }
    }
    if (!ok) {
      const shown = outerTs(ts.isPropertyAccessExpression(pa) ? pa : n).parent ?? pa;
      out.push(`line ${lineOfTs(u.sf, n)}: ${shown.getText(u.sf).replace(/\s+/g, " ").slice(0, 70)}`);
    }
  });
  return out;
};
// The script's dry-run decision, BOUND rather than matched by name: the
// declarations initialised to process.argv.includes("--execute"); when there is
// exactly one and it is const, its symbol and every write to it; every
// `if (!X)` whose X RESOLVES to that const; and when there is exactly one such
// if and it is a DIRECT statement of a function body, that body and the if's
// index there. `aliens` names each `if (!EXECUTE)` whose EXECUTE is some other
// declaration.
const dryRunOfTs = (u) => {
  const sf = u.sf;
  const decls = [];
  walkTs(sf, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && argvFlagTs(u, n.initializer, "--execute"))
      decls.push(n);
  });
  const decl = decls.length === 1 && (ts.getCombinedNodeFlags(decls[0]) & ts.NodeFlags.Const) !== 0 ? decls[0] : null;
  const sym = decl ? symTs(u, decl.name) : undefined;
  const refs = refsTs(u, sym).filter((id) => id !== decl?.name);
  const ifs = [];
  const aliens = [];
  walkTs(sf, (n) => {
    if (!ts.isIfStatement(n)) return;
    const c = unwrapTs(n.expression);
    if (!ts.isPrefixUnaryExpression(c) || c.operator !== ts.SyntaxKind.ExclamationToken) return;
    const o = unwrapTs(c.operand);
    if (!ts.isIdentifier(o)) return;
    const s = symTs(u, o);
    if (sym && s === sym) ifs.push(n);
    else if (o.text === "EXECUTE") {
      const d = s?.declarations?.[0];
      aliens.push(
        `line ${lineOfTs(sf, n)}: if (!EXECUTE) refers to ${d ? `line ${lineOfTs(sf, d)}: ${d.getText(sf).replace(/\s+/g, " ").slice(0, 60)}` : "no declaration in this file"}`
      );
    }
  });
  const node = ifs.length === 1 ? ifs[0] : null;
  const block =
    node && ts.isBlock(node.parent) && node.parent.parent && ts.isFunctionLike(node.parent.parent)
      ? node.parent
      : null;
  return {
    decls,
    decl,
    sym,
    refs,
    writes: refs.filter(writtenTs),
    count: ifs.length,
    aliens,
    node,
    block,
    index: block ? block.statements.indexOf(node) : -1,
  };
};
// Every call `<anything>.<member>(…)` in the tree.
const memberCallsTs = (sf, member) => {
  const out = [];
  walkTs(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === member)
      out.push(n);
  });
  return out;
};
// The value of `key` in an object literal — when the literal has no spread, no
// computed name, and names `key` exactly once, as `key: value`. Anything else
// is null.
// ⚠️ A COMPUTED NAME MAY BE THE KEY. This read identifier and string names
// only, so a later `["ar" + "gs"]: […]` in the same literal — the property that
// wins at runtime — was invisible: a check read the earlier value while the
// call was handed the later one. What a computed name evaluates to is not
// worked out here: a literal with one answers null for every key, as a literal
// without that key does.
const propOfTs = (obj, key) => {
  obj = unwrapTs(obj);
  if (
    !obj ||
    !ts.isObjectLiteralExpression(obj) ||
    obj.properties.some((x) => ts.isSpreadAssignment(x) || (!!x.name && ts.isComputedPropertyName(x.name)))
  )
    return null;
  const hits = obj.properties.filter(
    (x) => x.name && (ts.isIdentifier(x.name) || ts.isStringLiteral(x.name)) && x.name.text === key
  );
  return hits.length === 1 && ts.isPropertyAssignment(hits[0]) ? unwrapTs(hits[0].initializer) : null;
};
// The declarations `<name> = process.env.<env>` on the global process; when
// there is exactly one, it is const and nothing writes it, its symbol — the
// identity each later check RESOLVES an identifier against, so a same-named
// variable in an inner block is not taken for it.
const envConstTs = (u, name, env) => {
  const decls = [];
  walkTs(u.sf, (n) => {
    if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || n.name.text !== name || !n.initializer) return;
    const e = unwrapTs(n.initializer);
    const envObj = ts.isPropertyAccessExpression(e) && e.name.text === env ? unwrapTs(e.expression) : null;
    const proc =
      envObj && ts.isPropertyAccessExpression(envObj) && envObj.name.text === "env" ? unwrapTs(envObj.expression) : null;
    if (proc && ts.isIdentifier(proc) && proc.text === "process" && !symTs(u, proc)) decls.push(n);
  });
  const d = decls.length === 1 && (ts.getCombinedNodeFlags(decls[0]) & ts.NodeFlags.Const) !== 0 ? decls[0] : null;
  const found = d ? symTs(u, d.name) : undefined;
  const writes = refsTs(u, found).filter(writtenTs);
  return { name, env, decls, writes, sym: found && writes.length === 0 ? found : undefined };
};
// What an identifier refers to, for a FAIL line: "line N: <declaration>".
const refersTs = (u, id) => {
  const d = symTs(u, id)?.declarations?.[0];
  return d ? `line ${lineOfTs(u.sf, d)}: ${d.getText(u.sf).replace(/\s+/g, " ").slice(0, 70)}` : "no declaration in this file";
};
// Whether identifier `id` refers to `name` from `module`, with nothing else able
// to stand behind it (importOfTs, strict): `import { name as id } from module`,
// or `const { name: id } = await import(module)` or `= require(module)`.
const boundFromTs = (u, id, name, module) => {
  const i = importOfTs(u, id);
  return !!i && i.strict && i.name === name && i.module === module;
};
// The body of the first `{…}` block after `head`, found by brace balance. A
// check that must find something INSIDE a branch cannot use `[\s\S]{0,N}?`:
// that span runs past the branch's closing brace into whatever follows.
const blockAfter = (src, head) => {
  const at = src.indexOf(head);
  if (at < 0) return "";
  let i = src.indexOf("{", at + head.length - 1);
  if (i < 0) return "";
  const start = i;
  for (let depth = 0; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(start + 1, i);
  }
  return "";
};

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

/** Strip comments so a WARNING about native units is not mistaken for one.
 *
 *  Line comments are stripped wherever they START, not only at the beginning of
 *  a line — JSX puts them mid-expression (`? // WAS: …`), and a line-anchored
 *  version silently missed exactly those. The `[^:]` guard keeps `https://`
 *  intact, which is the one place a bare `//` legitimately appears inside a
 *  string in these files. */

// Surfaces this branch added or changed that a user can actually see.
const USER_FACING = [
  "src/components/collections/CreateCollectionModal.tsx",
  "src/components/launchpad/LaunchCreateInline.tsx",
  "src/app/api/treasury/summary/route.ts",
  // ⚠️ THESE TWO CARRY NO NUMERIC CONTENT AT ALL, so §1 and §2 spend four OK
  // lines on files whose checks could never have failed — visible coverage
  // inflated by four. They stay on the list (a price could be added tomorrow),
  // but the non-vacuity assertion below says out loud which files are actually
  // capable of failing, so the count is not read as four more real checks.
  "src/app/api/launchpad/chains/route.ts",
  "src/app/api/mint/chains/route.ts",
  // The list omitted every price WRITER this branch added — and a writer that
  // puts a native figure in a USD column is the same defect as a component
  // that renders one, arriving one step earlier.
  "src/lib/evm/indexMarkets.ts",
  "src/lib/treasury/report.ts",
  "src/app/api/terminal/board/route.ts",
];

console.log("\n── 1. No raw native AMOUNT is rendered ──");
{
  // Non-vacuity, stated: how many of these files contain a number at all. A
  // file with none cannot fail §1 or §2, and counting its OKs as coverage is
  // how a suite's check count grows without its detection power growing.
  const withNumbers = USER_FACING.filter((f) => /\d/.test(stripComments(read(f))));
  check(
    withNumbers.length >= 5,
    `${withNumbers.length} of ${USER_FACING.length} listed files contain numeric content — the rest cannot fail §1/§2`,
    USER_FACING.filter((f) => !withNumbers.includes(f)).join(", ")
  );
}
// Formatters that turn wei/lamports into a human number. If one of these is
// called in a component, something native is about to be displayed.
const FORMATTERS = /\b(formatEther|formatUnits|parseEther|parseUnits|lamportsToSol|formatSol)\s*\(/;
// ⚠️ NAMING SIX LIBRARY HELPERS CANNOT SEE THE IDIOM THIS REPO ACTUALLY USES.
// Turning lamports or wei into a human number here is a DIVISION —
// `Number(raw) / 1e9`, `/ 1e18`, `/ LAMPORTS_PER_SOL` — and none of the six
// names appears. src/app/api/terminal/board/route.ts is on this very list and
// was reported OK while doing exactly that.
//
// The division is only a defect on a USER-FACING path, and the chain-aware
// helpers are the licensed way to do it, so those are exempt by name.
const NATIVE_DIVISION = /\/\s*(1e9|1e18|1_000_000_000|1_000_000_000_000_000_000|LAMPORTS_PER_SOL)\b/;
const VIA_HELPER = /bondingProgressPct\(|raisedNativeWhole\(|NATIVE_RAW_PER_UNIT|nativeSpotToMicroUsd\(|tv2CurveFacts\(/;
for (const f of USER_FACING) {
  const src = stripComments(read(f));
  check(!FORMATTERS.test(src), `${f}: no native formatter called`, src.match(FORMATTERS)?.[0]);
  // ⚠️ MY FIRST VERSION EXEMPTED THE WHOLE FILE IF IT MENTIONED A HELPER
  // ANYWHERE — the same file-wide-escape defect this pass exists to remove. A
  // division added beside a helper call passed. None of these files needs a
  // native division at all (the chain-aware helpers own that arithmetic), so
  // the rule is absolute here and VIA_HELPER only documents where it lives.
  void VIA_HELPER;
  check(
    !NATIVE_DIVISION.test(src),
    `${f}: and no bare native DIVISION either — the idiom the name list missed`,
    src.match(NATIVE_DIVISION)?.[0]
  );
}

console.log("\n── 2. No native ticker or glyph in rendered strings ──");
// A chain NAME in a picker is allowed — that is the user choosing where their
// contract lives. A native ticker in a PRICE is not. These patterns target the
// second: a symbol adjacent to a number or interpolation.
// ⚠️ THE INTERPOLATION BRANCH REQUIRED `${...}` — A TEMPLATE LITERAL — so in a
// .tsx file, where a value is rendered with JSX braces `{...}`, it could never
// fire. The numeric branch needs a literal digit, so `{amount} ETH` (a variable
// beside a ticker, the actual shape of the defect) matched neither. JSX braces
// are now a first-class alternative.
const TICKER_IN_VALUE =
  /\$\{[^}]*\}\s*(ETH|SOL|BNB|HYPE|wei|gwei|lamports)\b|\{[^}<>]{1,60}\}\s*(ETH|SOL|BNB|HYPE)\b|\b\d+(\.\d+)?\s*(ETH|SOL|BNB|HYPE)\b|◎|Ξ/;
for (const f of USER_FACING) {
  const src = stripComments(read(f));
  const hit = src.match(TICKER_IN_VALUE);
  check(!hit, `${f}: no native ticker beside a value`, hit ? `matched: ${hit[0]}` : undefined);
}

console.log("\n── 3. The create-screen gas promise stays honest ──");
// Comments are stripped FIRST. The modal deliberately documents the removed
// claim ("WAS: Network costs are included…") so the next person does not
// reintroduce it; that note is the opposite of a regression, and a check that
// flagged it would train people to delete the explanation.
const modal = stripComments(read("src/components/collections/CreateCollectionModal.tsx"));
// ⚠️ AN EXACT-STRING BAN THAT ANY PARAPHRASE EVADES, paired with an
// honest-copy test that passes on a string nothing renders. Together: change
// the rendered helper text to "Network costs included — they never pay them
// separately" and park the old sentence in an unreferenced const, and both
// checks stay green while the screen makes the promise again.
check(
  !/network (costs|fees) (are )?included|included in the price|no (extra |additional )?network fee/i.test(
    modal
  ),
  "the removed claim has not come back in rendered copy, in any phrasing"
);
{
  // The honest sentence must be inside a RENDERED string, not merely present.
  // Rendered copy in this modal lives in JSX/ternary string literals; a bare
  // `const X = "..."` that nothing references is not copy.
  const decl = /const\s+\w+\s*=\s*["'`][^"'`]*Minters pay their own network fee/;
  check(
    /Minters pay their own network fee/.test(modal) && !decl.test(modal),
    "it still says who actually pays the network fee, in copy the screen renders"
  );
}

console.log("\n── 4. Treasury figures cross the wire as dollars ──");
const treasuryRoute = stripComments(read("src/app/api/treasury/summary/route.ts"));
// ⚠️ SATISFIED BY A HELPER NOTHING CALLS. `toFixed(2)` anywhere in the file was
// enough, so every response field could be switched to raw micro-USD while the
// now-dead formatter sat there keeping the check green. The formatter must be
// USED, and every money field must go through it.
{
  const formatterUses = (treasuryRoute.match(/\busd\(/g) ?? []).length;
  check(
    /\$\{\(Number\(micro\) \/ 1_000_000\)\.toFixed\(2\)\}/.test(treasuryRoute),
    "the route has a server-side dollar formatter"
  );
  check(
    formatterUses >= 4,
    `and every money field goes through it (${formatterUses} uses)`,
    "a formatter nothing calls is the shape this check used to accept"
  );
  // And nothing may ship a raw micro figure beside it.
  check(
    !/Micro\w*:\s*[^,\n]*\.toString\(\)/.test(treasuryRoute),
    "and no raw micro-USD field is emitted alongside"
  );
}
// ⚠️ CASE-SENSITIVE, so the camelCase spellings a TypeScript field would
// actually use — `heldLamports`, `unclaimedWei`, `rawWeiTotal` — all slipped
// through. Case-insensitive, and `Wei` as a word part rather than a whole word.
check(
  !/lamports|\bwei\b|[a-z]Wei\b|[a-z]Lamports\b/i.test(treasuryRoute),
  "no native unit name appears in the response shape, in any casing"
);

console.log("\n── 5. Unpriceable is NULL, never zero ──");
const report = stripComments(read("src/lib/treasury/report.ts"));
// ⚠️ THIS MATCHED ONLY THE ERROR-PATH LITERALS. The three `unclaimedMicroUsd:
// null` assignments are the env-var-missing and catch fallbacks; the ACTUAL
// pricing branches are ternaries this regex cannot reach, so they could be
// flipped to zero freely while the check stayed green. Pin the ternaries: an
// unpriceable leg must fall to null at the point where the price is decided.
check(
  /unclaimedMicroUsd:\s*null/.test(report),
  "the error paths leave the leg null"
);
{
  // Object-literal assignments only — a type declaration ends in `;` and is not
  // a value site. (My first version counted `unclaimedMicroUsd: bigint | null;`
  // and failed on it, which is the same not-reading-what-it-claims defect this
  // whole pass is about.)
  const priced = [...report.matchAll(/(unclaimed|held)MicroUsd:\s*([^;\n]+),/g)].map((m) =>
    m[2].trim()
  );
  check(priced.length >= 6, `${priced.length} pricing VALUE sites found, to check their fallbacks`);
  // Every one must end in null — never `0n`, never a bare number.
  const bad = priced.filter((v) => v !== "null" && !/:\s*null$/.test(v));
  check(
    bad.length === 0,
    "and every PRICED site falls back to null, not to a zero",
    bad.join("  |  ")
  );
}
check(
  /degraded\s*\?\s*null/.test(report),
  "a partial total is withheld rather than presented as a total"
);
// ⚠️ THE ORIGINAL BANNED A STRING NO REALISTIC CODE WOULD CONTAIN — a bare
// `unclaimedMicroUsd: 0n` property assignment is not how a zero substitution
// gets written. `?? 0n` is. But `?? 0n` is not wrong here either: the ONE use
// sits inside the non-degraded branch of `degraded ? null : ...`, where no leg
// can be null, so it narrows a type rather than inventing a number.
//
// So the property is the GUARD, not the idiom: every `?? 0n` must be downstream
// of the degraded ternary. That is also GW-118's point — the two sibling checks
// test patterns whose inputs a zero-substitution neutralises, so they stay green
// while `degraded` becomes permanently false.
check(
  !/(unclaimed|held)MicroUsd:[^,\n]*\b0n\b/.test(report),
  "no leg is ASSIGNED a zero for an unknown balance"
);
{
  const ternary = report.indexOf("const totalMicroUsd = degraded");
  const coalesce = [...report.matchAll(/\?\?\s*0n/g)].map((m) => m.index);
  check(
    ternary > 0,
    "the degraded ternary was located, so the guard below is not vacuous"
  );
  check(
    coalesce.every((i) => i > ternary),
    "and every `?? 0n` sits inside it — a zero only where no leg can be null",
    coalesce.filter((i) => i <= ternary).length
      ? `${coalesce.filter((i) => i <= ternary).length} outside the guard`
      : undefined
  );
  // And `degraded` must be computed from BOTH legs, or it stops protecting them.
  // Both legs, AND the unaccounted-pools count — poolsUnaccounted's own
  // docstring says "NON-ZERO MEANS THE TOTAL IS AN UNDER-REPORT", and it was
  // excluded, so a report that had already admitted it could not reach some
  // pools published a total as if it were complete. Written as three separate
  // conjunct checks so adding a fourth condition later does not fail the gate
  // on a pure reformat.
  check(
    /const degraded = legs\.some\(/.test(report),
    "`degraded` is computed across the legs"
  );
  for (const cond of [
    "l.unclaimedMicroUsd === null",
    "l.heldMicroUsd === null",
    "l.poolsUnaccounted > 0",
  ]) {
    check(
      report.slice(report.indexOf("const degraded = legs.some(")).slice(0, 300).includes(cond),
      `  and it degrades on ${cond}`
    );
  }
}
// The LP-reserve rule moved the protocol leg out of claimable[] and into each
// market's reserve. A reader that only sums claimable[] under-reports the
// protocol's earnings for the whole bonding phase while still looking right.
// ⚠️ BOTH IDENTIFIERS MERELY EXISTED SOMEWHERE IN THE FILE — neither lives in
// the summation, so the held leg could be dropped from the total entirely while
// the check stayed green. That under-reports the protocol's earnings for the
// whole bonding phase while still looking right.
check(
  /heldMicroUsd/.test(report) && /protocolFeeReserve/.test(report),
  "the report knows about the HELD protocol leg"
);
check(
  /l\.heldMicroUsd/.test(report) &&
    /\+[^;\n]*l\.heldMicroUsd|l\.heldMicroUsd[^;\n]*\+/.test(report),
  "and ADDS it into the total, not just declares it"
);
check(
  /heldMarketsScanned/.test(report),
  "the held scan reports how many markets it summed"
);
// ⚠️ AND THE FIELD THAT ACTUALLY SIGNALS THE BOUND WAS HIT. `heldMarketsScanned`
// is a count; `heldTruncated` is the flag that says the count is short. It was
// checked nowhere, so the scan could silently stop early.
{
  // Whole-file `/heldTruncated: held\.truncated/` passed with ONE of the two
  // real sites hardcoded to false — the same one-of-N shape. Count them: every
  // site that reports a scan must forward the scanner's own flag, and only the
  // error paths (which scanned nothing) may say false.
  // Value sites only — a type declaration (`heldTruncated: boolean;`) ends in a
  // semicolon and is not an assignment. Counting it made the arithmetic below
  // wrong and failed on correct code, which is the same not-reading-what-it-
  // claims slip this whole pass is about; caught by the baseline going to 1.
  const truncSites = [...report.matchAll(/heldTruncated:\s*([^;\n]+),/g)].map((m) => m[1].trim());
  const fromScan = truncSites.filter((v) => v === "held.truncated").length;
  const hardFalse = truncSites.filter((v) => v === "false").length;
  check(
    truncSites.length >= 4 && fromScan >= 2,
    `heldTruncated is forwarded from the scanner at every scanning site (${fromScan} of ${truncSites.length})`,
    truncSites.join(" | ")
  );
  check(
    hardFalse === truncSites.length - fromScan,
    "and the only hardcoded falses are the paths that scanned nothing"
  );
}
// Newline-tolerant: the predicate grew a third and fourth condition and prettier
// wrapped it, which a single-line regex read as the property disappearing. The
// per-condition checks above are the real guarantee; this one only asserts the
// two legs sit in the SAME predicate.
check(
  /l\.unclaimedMicroUsd === null\s*\|\|\s*[\s\S]{0,80}?l\.heldMicroUsd === null/.test(report),
  "a missing held figure degrades the total too, rather than silently omitting it"
);

console.log("\n── 6. Deploy tooling takes USD, derives the native amount ──");
for (const f of ["scripts/evm/deploy-nft-collection.ts", "scripts/evm/deploy-launchpad.ts"]) {
  const src = read(f);
  // ⚠️ ANCHORED ON A COMMENT. This read the file RAW, and both scripts carry
  // `--eth-usd` in their usage HEADER — so deleting the flag from the code left
  // the check green. The rule is that the rate must be READ, and its absence
  // must stop the script.
  const stripped = stripComments(src);
  check(
    /(arg|required)\(\s*["']eth-usd["']\s*\)/.test(stripped),
    `${f}: actually READS an explicit USD rate, not just documents one`
  );
  // ⚠️ THE REFUSAL MUST SIT ON THE MISSING-FLAG PATH. This was `die(` anywhere
  // && `eth-usd` anywhere: the helper's own DECLARATION satisfied the first and
  // the flag's read the second, so deleting `if (!ethUsdRaw) { die(…) }` and
  // writing `Number(ethUsdRaw ?? 2500)` left it green — an immutable minimum
  // buy derived from a rate nobody typed.
  const viaRequired =
    /\brequired\(\s*["']eth-usd["']\s*\)/.test(stripped) &&
    /function required\([^)]*\)[^{]*\{[^}]*\bif \(!\w+\) die\(/.test(stripped);
  const rawVar = /const (\w+) = arg\(\s*["']eth-usd["']\s*\)/.exec(stripped)?.[1];
  const missingBranch = rawVar ? blockAfter(stripped, `if (!${rawVar}) {`) : "";
  check(
    viaRequired || /\bdie\(|process\.exit\(1\)/.test(missingBranch),
    `${f}: and refuses without it — the refusal is INSIDE the missing-flag branch`,
    rawVar ? `branch: ${missingBranch.replace(/\s+/g, " ").slice(0, 100) || "(not found)"}` : "neither an arg() binding nor a required() path"
  );
  check(
    !rawVar || !new RegExp(`\\b${rawVar}\\s*(?:\\?\\?|\\|\\|)`).test(stripped),
    `${f}: and never falls back to a default for the rate it read`
  );
  // Comments stripped for the same reason as above: the NFT script's header
  // says "`--price-eth` does not exist", which is documentation of the rule,
  // not a violation of it. What matters is that no arg() call reads one.
  // ⚠️ ONE SPELLING WAS BANNED. deploy-nft-collection reads every mandatory
  // argument through its own `required()` wrapper, which `arg("price-eth")`
  // does not match — so the very script the rule is aimed at could accept a
  // native price. Ban the NAME however it is read.
  check(
    !/(arg|required)\(\s*["']price-(eth|sol|native)["']\s*\)/.test(stripped),
    `${f}: offers no way to type a native price, whichever reader is used`
  );
}

console.log("\n── 7b. An external pair carries no Sigma venue language ──");
{
  // ⚠️ THE FOOTER WAS A TWO-WAY BRANCH ON `stage === "dex"`, so every stage that
  // is not "dex" got the bonding-curve sentence. With the non-platform tiers
  // added that meant the Fast Buy popover printed "On the bonding curve.
  // Auto-switches to the DEX fee when $WETH graduates." over an external Base
  // pair Sigma never launched and that will never graduate onto Sigma's DEX —
  // the exact claim the tier exists to stop making. cross_chain had it too.
  const row = stripComments(read("src/components/launchpad/TerminalTokenRow.tsx"));

  // EXHAUSTIVE, not a ternary chain: a new FeeStage must be a type error here,
  // never a silent fall-through into someone else's sentence.
  check(
    /const NOTES: Record<FeeStage, string> = \{/.test(row),
    "the stage copy is an exhaustive Record<FeeStage, string>"
  );
  check(
    !/fee\.stage === "dex"\s*\?/.test(row),
    "and the two-way branch that caused this is gone"
  );

  const notes = row.match(/const NOTES: Record<FeeStage, string> = \{[\s\S]*?\n  \};/)?.[0] ?? "";
  check(notes.length > 0, "  the copy map was found, to scope the checks below");
  // Every stage the type declares must have an entry, checked against the
  // TYPE's own list rather than a list typed here.
  const stages = (
    stripComments(read("src/lib/launchpad/fees.ts")).match(
      /export type FeeStage =([^;]+);/
    )?.[1] ?? ""
  )
    .split("|")
    .map((t) => t.trim().replace(/"/g, ""))
    .filter(Boolean);
  check(stages.length >= 4, `FeeStage declares ${stages.length} stages`, stages.join(", "));
  for (const st of stages) {
    check(new RegExp(`\\b${st}:`).test(notes), `  ${st} has its own sentence`);
  }

  // THE NON-PLATFORM SENTENCE SPECIFICALLY: no Sigma venue, no graduation, no
  // curve. This is the string the defect produced.
  const npLine = notes.match(/nonplatform: `([^`]*)`/)?.[1] ?? "";
  check(npLine.length > 0, "  the non-platform sentence was found");
  check(
    !/bonding curve|graduates|graduation|the DEX fee/i.test(npLine),
    "  and it claims NO Sigma venue — no curve, no graduation, no DEX switch",
    npLine
  );
  check(
    /isn't a Sigma launch|not a Sigma launch/i.test(npLine),
    "  and says plainly that Sigma did not launch it"
  );

  // AND THE LEGS. A pair Sigma does not run has no creator and no LP share —
  // if either were non-zero the popover would render a row for it.
  const fees = stripComments(read("src/lib/launchpad/fees.ts"));
  for (const tier of ["nonplatform_solana", "nonplatform_evm"]) {
    const body = fees.match(new RegExp(`${tier}: \\{[\\s\\S]*?\\},\\n`))?.[0] ?? "";
    check(body.length > 0, `  ${tier} was found`);
    check(
      /creator: 0/.test(body) && /lp: 0/.test(body),
      `  ${tier} carries NO creator and NO liquidity leg`,
      body.replace(/\s+/g, " ").slice(0, 120)
    );
    check(/stage: "nonplatform"/.test(body), `  ${tier} is on the nonplatform stage`);
  }
  // And the popover only renders a leg when its bps is > 0, so zero legs are
  // genuinely absent from the UI rather than rendered as "0.00%".
  check(
    /\.filter\(\(row\) => row\.bps > 0\)/.test(row),
    "  and the popover hides a zero leg rather than printing 0.00%"
  );
}

console.log("\n── 7. Fee resolution is CHAIN-AWARE at every call site ──");
// The bonding and DEX schedules differ by chain. A resolver called without a
// chain silently returns the SOLANA tier, which on a Robinhood token
// understates the creator by 20 bps and invents a $15M cliff the EVM pool does
// not have. This is the check that stops a new surface repeating it.
{
  const RESOLVERS = /(resolveFeeTier|getTokenTradeFees)\s*\(/;
  const CALLERS = [
    "src/components/launchpad/TokenTradingView.tsx",
    "src/components/launchpad/TerminalTokenRow.tsx",
    "src/components/launchpad/DexScreener.tsx",
  ];
  for (const f of CALLERS) {
    const src = stripComments(read(f));
    // PER CALL SITE, not per file. This asked "does this file call a resolver
    // anywhere, and does it mention toFeeChain anywhere", so a second,
    // chain-blind call added beside a chain-aware one kept it green. Each file
    // has exactly one call site today, so it held by luck of arity.
    // ⚠️ COMPARING TWO FILE-WIDE COUNTS IS NOT PAIRING. The comment above claims
    // this is per-call-site; it is not — `chained.length >= sites.length` passes
    // as long as ENOUGH toFeeChain calls exist anywhere in the file, wherever
    // they are. Read each call's own argument list instead.
    const sites = [...src.matchAll(new RegExp(`${RESOLVERS.source}([\\s\\S]{0,400}?)\\)\\s*;`, "g"))];
    // ⚠️ AND A CALL THE BOUND CANNOT REACH MUST NOT VANISH. The site pattern
    // needs the whole argument list inside 400 characters AND a `)` followed by
    // `;`. A call whose arguments outgrow that, or that sits in an expression
    // rather than a statement, matches NOTHING — it drops out of `sites`, so it
    // drops out of `blind` too, and a chain-blind resolver call disappears into
    // a pass. Today each of these files has exactly one site and the longest
    // argument list is 234 characters (DexScreener, 58% of the bound), so a
    // disappearance would currently be caught by `sites.length > 0` below — by
    // luck of arity, the same luck the comment above already flagged once. With
    // two sites in a file that guard stops working.
    //
    // So count the bare occurrences and require every one to have produced a
    // site. Not-matched is now its own reported outcome instead of silence.
    const blind = sites.filter((m) => !/chain:/.test(m[2] ?? ""));
    const occurrences = [...src.matchAll(new RegExp(RESOLVERS.source, "g"))];
    const unreached = occurrences.length - sites.length;
    check(
      unreached === 0,
      `${f}: and all ${occurrences.length} resolver occurrence(s) were reachable by the site pattern`,
      `${unreached} call(s) matched no site — an argument list longer than 400 chars, or a call ` +
        `that is not \`);\`-terminated. Widen the bound or match the shape; do not leave it unscanned.`
    );
    check(
      sites.length > 0,
      `${f}: has ${sites.length} fee-resolver call site(s) for the rule to bind to`
    );
    check(
      blind.length === 0,
      `${f}: and EVERY one of them passes a chain: in its own argument list`,
      blind.map((m) => (m[0] ?? "").replace(/\s+/g, " ").slice(0, 120)).join("  |  ")
    );
  }
  // ⚠️ AND THE SCREENER MUST SAY THE ROWS ARE NOT OURS.
  // Every /api/market-tokens row is isSigma:false. Without the flag they all
  // resolved to Sigma's PLATFORM bonding tier and the Buy popover quoted 1.30%
  // with a Creator leg on someone else's Base pair.
  {
    const dex = stripComments(read("src/components/launchpad/DexScreener.tsx"));
    check(
      /isPlatformLaunch: row\.isSigma,/.test(dex),
      "DexScreener passes isPlatformLaunch from the row, so external pairs get the non-platform schedule"
    );
  }

  // The LIVE path must carry a chain too. The three files above read
  // `launch.chain`, which was optional and never set on the terminal pipeline —
  // so toFeeChain() returned "solana" for every live row and the whole
  // chain-aware model was inert on the busiest surface in the app. Checking
  // only the consumers missed that entirely.
  const src = stripComments(read("src/lib/terminal/source.ts"));
  // ⚠️ HARD-CODING THE OPTIONAL SPELLING PUNISHES THE FIX. `chain?:` means the
  // gate FAILS if someone makes the field REQUIRED — which is strictly better
  // and is what this section's own comment says went wrong (an optional field
  // nobody set). Accept either, and prefer required.
  check(
    /chain\??:\s*"solana"\s*\|\s*"robinhood"/.test(src),
    "TerminalApiToken carries a chain"
  );
  check(
    /chain:\s*api\.chain/.test(src),
    "mapApiTokenToEntry puts it on the launch object the cards read"
  );
  const board = stripComments(read("src/app/api/terminal/board/route.ts"));
  // ⚠️ THE PREFIX IS NOT THE DECISION. `/chain:\s*row\.chain/` matched the start
  // of the ternary and never the comparison that picks the value, so changing
  // the case to `row.chain === "ROBINHOOD"` passed — and rows are stored
  // lowercase, so EVERY live entry would silently be "solana" again. That is
  // the exact defect this line exists to catch, restored with the gate green.
  check(
    /chain:\s*row\.chain === "robinhood" \? \("robinhood" as const\) : \("solana" as const\)/.test(
      board
    ),
    "the board route stamps it from the row, comparing against the STORED lowercase value"
  );

  // Any surface rendering the bare Solana label must say so, since it cannot
  // know the chain.
  const dash = stripComments(read("src/components/dashboard/DashboardPanels.tsx"));
  // EVERY RENDERED USE, not the file as a whole. This was
  // `!hasLabel || /\(Solana\)/` — file-wide presence of the word anywhere — so
  // ONE qualified call site satisfied it for all of them, and a second
  // unqualified one sat beside Big Red copy that is not Solana-only. The
  // one-of-N shape, in a gate rather than in the code.
  //
  // The lookbehind matters: DEX_CREATOR_FEE_LABEL ends in the same characters
  // and this check has no opinion about it. The import line is excluded too —
  // it names the symbol without rendering it.
  // ⚠️ LINE-SCOPING PUNISHES A PURE REFORMAT. Requiring "Solana" on the SAME
  // line as the symbol means prettier wrapping an already-correct call site
  // fails the gate, and a multi-line import of the symbol would too. Scope to a
  // small WINDOW around each use instead — enough to hold a wrapped JSX
  // expression, not enough to borrow a qualifier from elsewhere in the file.
  const labelUses = [...dash.matchAll(/(?<!DEX_)CREATOR_FEE_LABEL/g)]
    .map((m) => m.index)
    .filter((i) => {
      const lineStart = dash.lastIndexOf("\n", i) + 1;
      const line = dash.slice(lineStart, dash.indexOf("\n", i));
      return !/^\s*import\b/.test(line) && !/^\s*\}\s*from\b/.test(line);
    })
    // ⚠️ ±180 CHARACTERS WAS ROOM TO BORROW A NEIGHBOUR'S QUALIFIER. The window
    // was widened (correctly) so a prettier wrap would not fail an already-correct
    // call site, but width cuts both ways: measured, the two real uses have
    // "Solana" 32 and 19 characters away, leaving ~150 characters of slack each.
    // Injecting a THIRD, unqualified `<span>{CREATOR_FEE_LABEL} creator fee</span>`
    // immediately after the qualified one passed — it read its neighbour's label.
    //
    // A distance limit cannot fix this: the borrow was 45 characters away, closer
    // than the legitimate qualifier it was borrowing from. Tightening the number
    // would have failed the correct site and passed the wrong one, which is the
    // §8a lesson in a second place — proximity is not the relation being asserted.
    //
    // The relation is "this use's own rendered phrase". So scope structurally: a
    // use inside a template literal is scoped to that literal; a use in JSX text
    // is scoped to its text run, between the enclosing tag's `>` and the next `<`.
    // Both survive any reformat, because neither is a length.
    .map((i) => {
      const ticks = [...dash.slice(0, i).matchAll(/`/g)].length;
      if (ticks % 2 === 1) {
        // Inside a template literal — the literal is the phrase.
        const open = dash.lastIndexOf("`", i);
        const close = dash.indexOf("`", i);
        return dash.slice(open + 1, close < 0 ? dash.length : close);
      }
      // JSX text run: from the enclosing tag's `>` to the next `<`.
      const open = dash.lastIndexOf(">", i);
      const close = dash.indexOf("<", i);
      return dash.slice(open + 1, close < 0 ? dash.length : close);
    });
  const unscoped = labelUses.filter((w) => !/Solana/.test(w));
  check(
    labelUses.length > 0 && unscoped.length === 0,
    `every rendered CREATOR_FEE_LABEL names its chain in its OWN phrase (${labelUses.length} use(s))`,
    `unscoped: ${unscoped.map((l) => l.replace(/\s+/g, " ").trim()).join(" | ")}`
  );
}

// ⚠️ THE DEPLOY SCRIPTS ARE FEE SURFACES TOO — AND THE MOST CONSEQUENTIAL ONES.
// §8's corpus was src/ only, so deploy-pool.ts spent the whole creator-pays
// migration telling the operator a superseded creator leg, in a die() message,
// on the one screen whose action cannot be undone. GLOBBED rather than listed:
// the next deploy-*.ts is covered the day it lands, rather than the day someone
// remembers to add it here. Shared by §8a and §8c.
const DEPLOY_SCRIPTS = fs
  .readdirSync(path.join(ROOT, "scripts/evm"))
  .filter((f) => /^deploy-.*\.ts$/.test(f))
  .sort()
  .map((f) => `scripts/evm/${f}`);

console.log("\n── 8. A rendered fee rate is DERIVED, never typed ──");
{
  // A rate typed into a surface is wrong the moment the model moves, and it is
  // wrong SILENTLY — no compile error, no failing sum, just a number a trader
  // reads. This migration found four of them live: DashboardPanels rendered
  // "0.35%" while importing the label that already said 0.40%, and three more
  // stated the superseded 0.15% referral leg.
  //
  // §7 and §7b already read two of these files, and neither would have caught
  // any of it: both read through stripComments, and none of their assertions
  // inspects a numeric literal. This section is the missing axis, not a
  // duplicate of theirs.
  const FEE_SURFACES = [
    "src/components/launchpad/TerminalTokenRow.tsx",
    "src/components/dashboard/DashboardPanels.tsx",
    "src/components/wallet/PanelReferralsTab.tsx",
    "src/app/(app)/dashboard/CreatorRevenueSections.tsx",
    ...DEPLOY_SCRIPTS,
  ];
  // Stripped here on purpose: a rate DOCUMENTED in a comment is §8b's subject,
  // not this one's. What §8a forbids is a typed rate that reaches a screen.
  //
  // ⚠️ EVERY DECIMAL PERCENTAGE IS A VIOLATION UNTIL ALLOWLISTED BY NAME, AND
  // THE FIRST VERSION OF THIS CHECK WAS NOT. It matched only percentages with
  // fee vocabulary nearby — fee/creator/referral/house/treasury/lp — and it
  // PASSED. The self-test below then proved it fired on exactly ONE of the four
  // literals this migration found in production. The other three read "0.35%
  // paid to your wallet", "the only slice that pays 0.15%" and "0.15% of the
  // slice above": the product's words, not the model's. A vocabulary list is a
  // standing bet that you guessed the copywriter's phrasing, and it lost on the
  // first attempt — while printing OK.
  //
  // So the polarity is inverted: flag everything, and pay one allowlist line
  // per legitimate non-fee rate, each naming its real gate. There is exactly
  // ONE today. That is cheaper than a vocabulary that silently stops covering
  // the next sentence somebody writes.
  const RATE_RE = /\d+\.\d+\s*%/g;
  const ALLOWED = [
    {
      // SigmaBigRed.sol:117 — `MAX_FIRE_BPS_OF_DEPTH = 50`. A buyback SIZE
      // clamp, not a fee, and already pinned against the contract by
      // verify-bigred §C2b. This surface has a real gate; it just isn't ours.
      text: "each fire is capped at 0.5% of pool depth",
      why: "Big Red depth cap — pinned by verify-bigred against MAX_FIRE_BPS_OF_DEPTH",
    },
    {
      // deploy-nft-collection.ts prints the platform's share of MINT proceeds.
      // fees.ts has no NFT tier at all, so demanding this one derive from the
      // tier table would be a false positive — and a false positive is how the
      // next person justifies weakening the check. Its real source is
      // PLATFORM_MINT_FEE_BPS in contracts/evm/SigmaNFTCollection.sol. An
      // allowlisted rate that is gated NOWHERE is just a hole with a comment on
      // it, so the pin below holds this printed figure to that constant.
      text: "(5.00% of mint proceeds)",
      why: "NFT mint fee — pinned below against SigmaNFTCollection.PLATFORM_MINT_FEE_BPS",
    },
  ];
  const typed = [];
  let excusedInDeploy = 0;
  for (const f of FEE_SURFACES) {
    const src = stripComments(read(f));
    for (const m of src.matchAll(RATE_RE)) {
      // ⚠️ THE EXEMPTION IS POSITIONAL, NOT PROXIMATE, AND THAT CHANGED BECAUSE
      //    THE PROXIMATE VERSION LET A REAL FEE RATE THROUGH.
      // This used to excuse a hit whenever an allowlisted string appeared
      // ANYWHERE in a ±90-char window around it. That window is ~180 characters
      // of source per entry, so an allowlisted sentence excused every percentage
      // in its neighbourhood — not just its own.
      //
      // MEASURED, not theorised: appending "the creator keeps 0.40% of every
      // swap" to the allowlisted depth-cap sentence in
      // src/components/dashboard/DashboardPanels.tsx made this section report
      // ZERO typed violations. A hardcoded fee rate in user-facing copy is
      // precisely what §8a exists to catch, and it rode in on a neighbour's pass.
      //
      // Now the percentage must sit INSIDE the allowlisted text, which removes
      // distance from the decision entirely. §8c at `excusedBy` already used the
      // stricter form and says why: "a fee figure appended to the key-length line
      // is still a violation, because '32-byte hex key' does not contain it."
      // §8a now matches its sibling.
      const hitStart = m.index;
      const hitEnd = m.index + m[0].length;
      const inside = ALLOWED.some((a) => {
        // Every occurrence of the entry, not just the first: an allowlisted
        // phrase may legitimately appear more than once in a file.
        let at = src.indexOf(a.text);
        while (at >= 0) {
          if (hitStart >= at && hitEnd <= at + a.text.length) return true;
          at = src.indexOf(a.text, at + 1);
        }
        return false;
      });
      if (inside) {
        if (DEPLOY_SCRIPTS.includes(f)) excusedInDeploy += 1;
        continue;
      }
      const near = src.slice(Math.max(0, m.index - 90), m.index + 90).replace(/\s+/g, " ");
      typed.push(`${f} → ${m[0]} (…${near.trim().slice(0, 80)}…)`);
    }
  }
  check(
    typed.length === 0,
    `no launchpad fee surface renders a typed percentage (${FEE_SURFACES.length} file(s), ${ALLOWED.length} allowlisted)`,
    typed.join(" | ")
  );

  // ⚠️ NON-VACUITY. A violation count of zero reads identically whether the
  // corpus is clean or the pattern has stopped matching anything — which is how
  // a gate keeps printing OK long after it went blind. Bind to render sites
  // KNOWN to be correct: TerminalTokenRow derives its popover total, its
  // per-leg rows and its aria-label/title through feeLabel(). If those stop
  // being found, this section is reading the wrong file and says so.
  const derived = [
    ...stripComments(read("src/components/launchpad/TerminalTokenRow.tsx")).matchAll(
      /feeLabel\(/g
    ),
  ].length;
  check(
    derived >= 4,
    `and the check is alive — ${derived} derived feeLabel() render site(s) found, floor 4`
  );

  // ⚠️ THE GLOB NEEDS ITS OWN FLOOR, FOR EXACTLY THE SAME REASON. A readdir
  // that returns nothing — a moved directory, a renamed convention, a filter
  // that stops matching — contributes zero violations and prints OK. That is
  // not a clean corpus, it is no corpus, and the two are indistinguishable from
  // the count alone.
  check(
    DEPLOY_SCRIPTS.length >= 3,
    `and the deploy-script glob is alive — ${DEPLOY_SCRIPTS.length} deploy-*.ts found under scripts/evm, floor 3`,
    DEPLOY_SCRIPTS.join(", ") || "(none — scripts/evm has no deploy-*.ts)"
  );
  // ⚠️ AND THE SCAN REALLY REACHES THEM. Listing the files proves nothing on
  // its own: a read returning empty would yield zero violations AND zero
  // excuses, and still print OK above. The NFT mint rate is the one rate known
  // to be in that half of the corpus, so its excusal is the observation that
  // the half is being read at all.
  check(
    excusedInDeploy >= 1,
    `and the percent scan reaches the deploy scripts — ${excusedInDeploy} allowlisted rate(s) matched there`
  );

  // ⚠️ AN ALLOWLIST ENTRY THAT MATCHES NOTHING IS A PERMANENT HOLE. It stopped
  // excusing anything real the moment the text moved, and it now sits waiting
  // for some future literal to drift underneath it. A stale entry must be
  // deleted, not left lying there — so prove each one still corresponds to
  // text that exists.
  const corpus = FEE_SURFACES.map((f) =>
    stripComments(read(f)).replace(/\s+/g, " ")
  ).join(" ");
  const deadAllow = ALLOWED.filter((a) => !corpus.includes(a.text));
  check(
    deadAllow.length === 0,
    `and all ${ALLOWED.length} allowlist entr${ALLOWED.length === 1 ? "y" : "ies"} still match real text`,
    deadAllow.map((a) => `${a.text} — ${a.why}`).join(" | ")
  );

  // ⚠️ AND EACH ENTRY MATCHES IN *RAW* SOURCE, WHICH IS A STRICTER CLAIM THAN
  // THE ONE ABOVE AND THE ONE THE EXEMPTION ACTUALLY DEPENDS ON. `corpus`
  // collapses whitespace; the positional test in the scan loop does not — it
  // runs `src.indexOf(a.text)` against unmodified source to locate the entry's
  // span. So an entry whose text gets line-wrapped by a formatter would keep
  // passing the dead-entry check while silently excusing NOTHING, and the real
  // rate it covers would surface as a violation with no hint why. That failure
  // is safe (it fails closed, loudly) but not diagnosable. This makes it say so.
  const unwrapped = ALLOWED.filter(
    (a) => !FEE_SURFACES.some((f) => stripComments(read(f)).includes(a.text))
  );
  check(
    unwrapped.length === 0,
    `and all ${ALLOWED.length} entr${ALLOWED.length === 1 ? "y" : "ies"} match without whitespace collapsing — the exemption needs a raw span`,
    unwrapped
      .map((a) => `${a.text} — found only after collapsing whitespace; re-join the line or update the entry`)
      .join(" | ")
  );

  // ⚠️ THE PATTERN IS EXERCISED, NOT MERELY RUN — AND THIS IS THE CHECK THAT
  // CAUGHT §8a BEING WRONG BEFORE IT SHIPPED. The first version printed OK
  // while missing three of the four literals below. A violation count of zero
  // cannot tell you which of those two worlds you are in; only firing the
  // pattern at known-bad input can. Keep this pattern wherever a gate's
  // detection power is not otherwise observable.
  //
  // Fresh non-global regex on purpose: RATE_RE carries /g, and .test() on a
  // global regex advances lastIndex between calls — the same input would
  // alternate true/false across this list.
  const firesOn = (s) => /\d+\.\d+\s*%/.test(s);
  const MUST_CATCH = [
    `note="0.35% paid to your wallet, not ledgered"`,
    `you earn 0.15% of referred DEX volume`,
    `sub="the only slice that pays 0.15%"`,
    `sub="0.15% of the slice above"`,
    // The deploy-script literal this pass removed, verbatim as it shipped at
    // c49fd04d. A paraphrase would prove less than it appears to: what has to
    // be demonstrated is that THIS text — a rate inside a die() message, in a
    // file the old corpus never opened — is seen now.
    `      "--creator must be the creator's 0x address. PROVENANCE ONLY: the 0.35% " +`,
  ];
  const missed = MUST_CATCH.filter((s) => !firesOn(s));
  check(
    missed.length === 0,
    `and it fires on all ${MUST_CATCH.length} literals this migration found in production`,
    missed.join(" | ")
  );
  check(
    ALLOWED.every((a) => firesOn(a.text)),
    "and each allowlisted rate is excused BY THE ALLOWLIST, not by a blind spot in the pattern"
  );

  // ── THE ALLOWLISTED NFT RATE IS PINNED, NOT MERELY EXCUSED ──
  // An allowlist entry with no gate behind it is a hole with a comment on it.
  // fees.ts cannot hold this one — there is no NFT tier — so it is held to the
  // contract constant that actually charges it. Re-price the contract and this
  // fails until the script is updated; the allowlist entry above goes dead in
  // the same moment, which the dead-entry check turns into a second failure.
  const nftBps = Number(
    stripComments(read("contracts/evm/SigmaNFTCollection.sol")).match(
      /PLATFORM_MINT_FEE_BPS\s*=\s*(\d+)/
    )?.[1]
  );
  const nftPrinted = stripComments(read("scripts/evm/deploy-nft-collection.ts")).match(
    /\((\d+\.\d+)% of mint proceeds\)/
  )?.[1];
  check(
    Number.isFinite(nftBps) && nftPrinted !== undefined && nftPrinted === (nftBps / 100).toFixed(2),
    `  and the allowlisted NFT mint rate is pinned to SigmaNFTCollection.PLATFORM_MINT_FEE_BPS (${
      Number.isFinite(nftBps) ? `${nftBps} bps` : "constant not found"
    } → prints ${nftPrinted ?? "nothing"})`,
    `the deploy script prints ${nftPrinted ?? "no rate"} where the contract charges ${
      Number.isFinite(nftBps) ? (nftBps / 100).toFixed(2) : "?"
    }`
  );

  // ── EXEMPT, BY NAME AND WITH A REASON ──
  // Both of these render a percentage that is NOT a launchpad swap fee, so
  // demanding they derive from fees.ts would be a false positive — and a false
  // positive is how the next person justifies weakening the check.
  //
  //   · PREDICTION MARKETS — a 5% parimutuel TAKE RATE (4% platform + 1%
  //     creator). Its source is DEFAULT_TOTAL_FEE_BPS in src/lib/parimutuel.ts;
  //     fees.ts has no prediction tier at all. Held to its own model below.
  //   · SYNDICATES — a 0.15% community volume pool split 50/50 between
  //     Callouts and Syndicates, with no fee indexer behind it yet
  //     (src/lib/syndicates/demo.ts). A separate programme that happens to
  //     share a digit with the superseded referral leg; renumbering it to
  //     0.10% would silently re-rate someone else's money.
  check(
    /DEFAULT_TOTAL_FEE_BPS/.test(read("src/components/prediction-markets/ParimutuelBetSheet.tsx")),
    "  exempt: the parimutuel sheet derives its take rate from its OWN constant"
  );
  check(
    !/\.toFixed\(0\)\s*\}?%/.test(read("src/components/prediction-markets/ParimutuelBetSheet.tsx")),
    "  and does not round it — a 250 bps market must not render as 3%"
  );
}

console.log("\n── 8b. The fee enumeration is kept in LOCKSTEP with fees.ts ──");
{
  // TerminalTokenRow carries a five-bullet paraphrase of the tier table. It is
  // a COMMENT, so §7, §7b and §8a — all of which strip — are blind to it, and
  // it has drifted TWICE: once listing only Solana while the component already
  // resolved Robinhood tiers, once carrying the previous migration's EVM split.
  // A stale rate in a comment is still the rate the next person copies.
  const feesRaw = read("src/lib/launchpad/fees.ts");
  const rowRaw = read("src/components/launchpad/TerminalTokenRow.tsx");
  const legsOf = (id) => {
    const body = feesRaw.match(new RegExp(`id: "${id}"[\\s\\S]*?split: \\{([^}]*)\\}`))?.[1] ?? "";
    const leg = (n) => Number(body.match(new RegExp(`${n}:\\s*(\\d+)`))?.[1]);
    return { creator: leg("creator"), referral: leg("referral"), house: leg("house") };
  };
  const pct = (bps) => (bps / 100).toFixed(2);
  const evm = legsOf("bonding_evm");
  const sol = legsOf("dex_standard");

  // Non-vacuity again: prove the tier table actually parsed before trusting a
  // comparison against it. A failed regex yields NaN, and NaN !== anything.
  check(
    Number.isFinite(evm.creator) && Number.isFinite(sol.house),
    `the tier table parsed (bonding_evm creator ${evm.creator}, dex_standard house ${sol.house})`
  );
  check(
    rowRaw.includes(`${pct(evm.creator)} creator`),
    `the ROBINHOOD bullets cite fees.ts's creator leg (${pct(evm.creator)})`
  );
  check(
    rowRaw.includes(`${pct(evm.house)} house`),
    `and its house leg (${pct(evm.house)})`
  );
  check(
    rowRaw.includes(`${pct(sol.house)} house`),
    `and the Solana DEX bullet cites that tier's house leg (${pct(sol.house)})`
  );
  check(
    !/0\.70 creator|0\.30 house|0\.50 creator · 0\.10 referral ·\s*\n?\s*\/\/\s*0\.50 house/.test(rowRaw),
    "and no superseded creator/house figure survives anywhere in the block"
  );
}

console.log("\n── 8c. A rendered fee SPLIT in bare bps is DERIVED too ──");
{
  // ⚠️ THE AXIS §8a IS STRUCTURALLY BLIND TO. RATE_RE is /\d+\.\d+\s*%/ — it
  // needs a decimal point AND a percent sign. deploy-launchpad printed its
  // entire split as bare integers, in bps, with neither: "creator 60 / lp 20 /
  // referral 10 / treasury 40 bps = 130". Every figure in it sat in the corpus
  // §8a reads, on the operator's screen, and could not be seen. That is not a
  // gap in the allowlist, it is a gap in the SHAPE, and no amount of tuning
  // §8a's list would have closed it.
  //
  // ── SAME POLARITY AS §8a, AND FOR THE REASON §8a RECORDS LEARNING ──
  // The temptation is to flag a bare integer only where fee vocabulary sits
  // nearby, because bare integers are everywhere and fee splits are not. That
  // is precisely the bet §8a's comment describes losing: a vocabulary list is a
  // standing guess at the copywriter's phrasing, and it PASSED while catching
  // one literal in four. So: flag every bare integer that reaches string text,
  // and pay one allowlist line per legitimate case, each naming what really
  // gates it. Six lines today, and each one is proven below to still be doing
  // work.
  //
  // What counts as a "bare integer" is decided by the NUMBER's own shape, never
  // by the prose around it — that distinction is the whole point. A run of
  // digits that is not part of an identifier, a hex literal or a decimal:
  // `0x…`, the letters in `ERC-20`, `4.2` and `5.00%` all fall out of the
  // pattern by that rule alone, the last two because a decimal is §8a's axis
  // rather than this one.
  //
  // ⚠️ AND IT IS READ FROM THE SYNTAX TREE, NOT BY A REGEX OVER TEXT. Only
  // string and template-literal TEXT is scanned, and never the inside of a
  // `${…}` — which is the entire distinction this axis has to draw. An
  // interpolated figure is the FIX and must not be flagged; the identical
  // digits typed one character to its left are the defect and must be. A regex
  // over source cannot tell those two apart, and it would also have to guess at
  // regex literals like /^0x[0-9a-fA-F]{40}$/, whose {40} is not a rendered
  // number at all. The parser already knows every one of these things.
  const BARE_INT_RE = /(?<![\w.$])\d+(?![\w.$])/g;
  const bareIntsOf = (s) => [...s.matchAll(BARE_INT_RE)].map((m) => m[0]);
  const isLiteralText = (n) =>
    ts.isStringLiteral(n) ||
    ts.isNoSubstitutionTemplateLiteral(n) ||
    ts.isTemplateHead(n) ||
    ts.isTemplateMiddle(n) ||
    ts.isTemplateTail(n);
  // Every bare integer in a file's string text, each carrying the SOURCE line it
  // was written on — which is what an allowlist entry anchors to, and what a
  // failure has to name before an operator can go and find it.
  const bareIntHits = (file, raw) => {
    const sf = parseTs(file, raw);
    const lines = raw.split("\n");
    const hits = [];
    walkTs(sf, (n) => {
      if (!isLiteralText(n)) return;
      const from = lineOfTs(sf, n);
      const to = sf.getLineAndCharacterOfPosition(n.end).line + 1;
      const ctx = lines.slice(from - 1, to).join("\n");
      for (const v of bareIntsOf(n.text)) hits.push({ file, line: from, value: v, ctx });
    });
    return hits;
  };

  const ALLOWED_BPS = [
    {
      // deploy-create2-factory.ts's vanity motif. Not a quantity at all: it is a
      // SUFFIX the deployed address must end in, and it is enforced by
      // test_MineTo444_PredictionThenDeployment in test/evm/SigmaCreate2Factory.t.sol
      // — which mines, predicts, deploys and then asserts `& 0xfff == 0x444` on the
      // real address, so this figure has a gate of its own like every other entry
      // here. An allowlisted number gated NOWHERE is just a hole with a comment on it.
      text: 'const SUFFIX = "444"',
      why: "a base-16 address suffix (the locked vanity motif), pinned by verify-usd-surfaces' sibling forge test test_MineTo444_PredictionThenDeployment and by test_SuffixMaskIsThreeHexCharacters",
    },
    {
      text: "0x-prefixed 32-byte hex key",
      why: "a KEY LENGTH, not a fee — and gated on its own line by the /^0x[0-9a-fA-F]{64}$/ shape test, which rejects a key of any other length",
    },
    {
      text: "ERC-20's 0x address",
      why: "the token STANDARD's name. Not a quantity at all, so there is nothing numeric it could be derived from",
    },
    {
      // Same shape as the ERC-20 entry above: a STANDARD's number, in the name of
      // the contract that implements it. Every other integer this script printed was
      // moved behind a named constant and interpolated instead, which is what §8c's own
      // non-vacuity check calls "the fix, not a violation" — so this is the one figure
      // in that file with nowhere else to live.
      text: "EIP-2470 SingletonFactory",
      why: "an EIP number inside a standard's name, not a quantity — the address beside it is verified against the chain by scripts/evm/deploy-create2-factory.ts --check-proxy",
    },
    {
      text: "[1/2] deploying pool",
      why: "a step counter over the two irreversible steps below it; gated by the script's own structure, which stops if the first fails",
    },
    {
      text: "[2/2] migrating the raise",
      why: "the other half of that same counter",
    },
    {
      text: "--eth-usd 2487",
      why: "an EXAMPLE of operator input in a usage line — this script asserts nothing about the rate, which is exactly why the flag is mandatory and never defaulted (pinned by §6)",
    },
    {
      text: 'arg("max-per-wallet") ?? "0"',
      why: "a CLI default meaning 'unlimited', and never rendered — the line that prints it prints the word, not the digit",
    },
  ];
  // An entry excuses a hit only when it sits on that hit's OWN source line AND
  // itself contains that digit run. The second half is what keeps an entry from
  // widening into its neighbourhood: a fee figure appended to the key-length
  // line is still a violation, because "32-byte hex key" does not contain it.
  const excusedBy = (hit) =>
    ALLOWED_BPS.find((a) => hit.ctx.includes(a.text) && bareIntsOf(a.text).includes(hit.value));

  const splits = [];
  const excusing = new Set();
  for (const f of DEPLOY_SCRIPTS) {
    for (const hit of bareIntHits(f, read(f))) {
      const a = excusedBy(hit);
      if (a) {
        excusing.add(a.text);
        continue;
      }
      splits.push(`${f}:${hit.line} → ${hit.value} (…${hit.ctx.trim().replace(/\s+/g, " ").slice(0, 80)}…)`);
    }
  }
  check(
    splits.length === 0,
    `no deploy script prints a typed bare-integer split (${DEPLOY_SCRIPTS.length} file(s), ${ALLOWED_BPS.length} allowlisted)`,
    splits.join(" | ")
  );

  // ⚠️ NON-VACUITY — AND THIS FORM IS STRONGER THAN A COUNT FLOOR. Every
  // allowlist entry must have EXCUSED something on this run. If the walk
  // stopped finding string text at all — a parser upgrade, a moved directory, a
  // predicate that no longer matches the node kinds — nothing would be excused
  // and this fails, in the same breath as proving no entry has gone stale. A
  // dead entry is not clutter: it is a permanent hole, sitting open for a
  // future literal to drift underneath it.
  const deadBps = ALLOWED_BPS.filter((a) => !excusing.has(a.text));
  check(
    deadBps.length === 0,
    `and all ${ALLOWED_BPS.length} allowlist entries are LOAD-BEARING — each excused a real bare integer on this run`,
    deadBps.map((a) => `${a.text} — ${a.why}`).join(" | ")
  );
  check(
    ALLOWED_BPS.every((a) => bareIntsOf(a.text).length > 0),
    "and each allowlisted case is excused BY THE ALLOWLIST, not by a blind spot in the pattern"
  );

  // ⚠️ DETECTION POWER, PROVEN AGAINST THE GENUINE LITERAL — the safeguard that
  // caught §8a being wrong before it shipped. A violation count of zero cannot
  // distinguish a clean corpus from a pattern that has stopped matching; only
  // firing it at known-bad input can. This is deploy-launchpad's real fee-split
  // line as it shipped at c49fd04d, verbatim. Double-quoted because the line
  // itself is a template literal.
  const MUST_CATCH_BPS =
    "  console.log(`  fee split          creator 60 / lp 20 / referral 10 / treasury 40 bps = 130 (enforced in the contract)`);";
  const caughtBps = bareIntHits("must-catch.ts", MUST_CATCH_BPS).map((h) => h.value);
  check(
    caughtBps.length >= 5 && caughtBps.length === bareIntsOf(MUST_CATCH_BPS).length,
    `and it fires on every figure in the production literal this pass removed (${caughtBps.length} found: ${caughtBps.join(", ")})`,
    `tree walk found ${caughtBps.length}, a flat scan of the same line finds ${bareIntsOf(MUST_CATCH_BPS).length}`
  );
  // ⚠️ AND IT MUST NOT FIRE ON THE FIX. A gate that flagged the derived form
  // too would be noise, and noise is what gets an allowlist widened until it
  // excuses the real thing. Same line, figures read from the tier: zero hits.
  const DERIVED_SHAPE =
    "  console.log(`  fee split          creator ${SPLIT.creator} / lp ${SPLIT.lp} / referral ${SPLIT.referral} / treasury ${SPLIT.house} bps = ${CURVE_TIER.totalBps} (enforced in the contract)`);";
  check(
    bareIntHits("derived-shape.ts", DERIVED_SHAPE).length === 0,
    "and does NOT fire on the derived form of that same line — an interpolated figure is the fix, not a violation"
  );
}

{
  // ── DEPLOY SCRIPTS MUST NOT SEND WITHOUT --execute ──
  // Every one of these writes an IMMUTABLE on-chain constant. A script that
  // signs on a bare invocation turns a typo in an exploratory command into a
  // permanent deployment.
  console.log("\n── 9. Deploy scripts are dry by default ──");
  for (const f of [
    "scripts/evm/deploy-launchpad.ts",
    "scripts/evm/deploy-pool.ts",
    "scripts/evm/deploy-nft-collection.ts",
  ]) {
    const src = stripComments(read(f));
    // ⚠️ PINNING THE EXACT SOURCE STRING — quotes, spacing and semicolon — means
    // a reformat FAILS the gate while a functional removal could hide behind an
    // equivalent spelling. Bind the behaviour: the flag is read from argv and
    // gates the signing path (checked below).
    check(
      /\bEXECUTE\b\s*=\s*process\.argv\.includes\(\s*["']--execute["']\s*\)/.test(src),
      `${f}: reads an --execute flag from argv`
    );
    // ⚠️ ANCHORED ON A COMMENT. `read(f)` is RAW, and all three scripts carry
    // "DRY RUN BY DEFAULT" in their file header at line 4 — so the check passed
    // whether or not the script ever printed anything to the operator. Strip
    // first, and require it in a console.log, which is the only version the
    // person running it can see.
    check(
      /console\.log\([^)]*DRY RUN/.test(src),
      `${f}: PRINTS a dry-run notice, rather than exiting silently`
    );
    // The RETURN matters more than the message: printing "DRY RUN" and then
    // signing anyway is the failure this check exists for.
    // ⚠️ THE SPAN JUMPED OUT OF THE BLOCK. `[\s\S]{0,200}?return;` found the
    // FIRST `return;` within 200 chars — which need not be inside the
    // `if (!EXECUTE)` body at all — so a script that printed a dry-run notice and
    // then deployed anyway passed. The block was then cut out by brace balance.
    // ⚠️ AND ONLY THE BLOCK'S CONTENTS WERE EVER READ. A `return;` inside it and
    // no signer inside it both stay true with the whole block moved BELOW
    // deployContract: the script then signs and deploys on a bare invocation and
    // prints DRY RUN afterwards. "Before any signing" was in the message and
    // nowhere in the check.
    // ⚠️ AND A NAME IS NOT A BINDING, NOR A PLACE IN THE TEXT A TIME. A first
    // rebuild read statement order and matched `EXECUTE` by name. `class
    // EXECUTE {}` at the top of main() made `if (!EXECUTE)` test the class and
    // never return; `process.argv.push("--execute")` ahead of the const made
    // every bare invocation an executed one; signing code in a function declared
    // BELOW the return, and called above it, sat in a "later" statement and ran
    // first; and a type-only `ReturnType<typeof createWalletClient>` counted as
    // signing, failing correct code. Read from the BOUND syntax tree now
    // (checkedTs, top of file):
    //   - one const is initialised to process.argv.includes("--execute") on the
    //     global process, and nothing writes it;
    //   - exactly one `if (!X)` has its X RESOLVE to that const, as a direct
    //     statement of a function body, and its branch returns as a direct
    //     statement of its own;
    //   - process.argv is only ever read, in the shapes these scripts use;
    //   - every signer — an identifier or a string spelling a SIGNERS name, or an
    //     identifier that RESOLVES to an import of one under any other name
    //     (importOfTs); an import's own text and type positions excepted — sits
    //     in a LATER statement of that same body with no function or class
    //     between: one inside a nested function or class FAILS even after the
    //     return, because calls are not followed.
    // ⚠️ AND AN IMPORT ALIAS IS STILL THE SIGNER. That rebuild matched a signer
    // by the name written where it is used, and skipped imports, so
    // `import { privateKeyToAccount as keyAccount }`, `createWalletClient as
    // makeWallet` and `sendTransaction as pay`, called in a block ahead of the
    // dry-run return, sent a transaction on a bare invocation with every check
    // green, while the OK line said every signer came after the return.
    // STATED LIMIT: SIGNERS is a list — viem's wallet client, its account
    // constructors, its actions that sign or send a transaction or a call batch,
    // and the JSON-RPC methods that do the same — so a signer under a name not
    // on it is not seen, nor one whose name is built at runtime
    // (`actions["send" + "Transaction"]`), nor code in another module, nor a
    // patched global (Array.prototype.includes, say). A local alias
    // (`const pay = sendTransaction`) is seen where it is made.
    {
      const SIGNERS = new Set([
        "privateKeyToAccount",
        "mnemonicToAccount",
        "hdKeyToAccount",
        "toAccount",
        "createWalletClient",
        "deployContract",
        "writeContract",
        "writeContractSync",
        "sendTransaction",
        "sendTransactionSync",
        "sendRawTransaction",
        "sendRawTransactionSync",
        "sendCalls",
        "sendCallsSync",
        "signTransaction",
        "eth_sendTransaction",
        "wallet_sendTransaction",
        "eth_sendRawTransaction",
        "eth_sendRawTransactionSync",
        "eth_signTransaction",
        "wallet_sendCalls",
      ]);
      const u = checkedTs(f, read(f));
      const tree = u.sf;
      const dry = dryRunOfTs(u);
      check(
        !!dry.decl && dry.writes.length === 0,
        `${f}: EXECUTE is ONE const, process.argv.includes("--execute") on the global process, never written`,
        dry.decls.length !== 1
          ? `${dry.decls.length} declaration(s) initialised that way`
          : dry.writes.map((w) => `line ${lineOfTs(tree, w)}: written`).join(" · ") || "not const"
      );
      check(
        !!dry.block,
        `${f}: and exactly one if (!EXECUTE) RESOLVES to that const — not a name spelled alike — as a direct statement of a function body`,
        [
          `${dry.count} found${dry.node ? `, at line ${lineOfTs(tree, dry.node)}, nested inside another statement` : ""}`,
          ...dry.aliens,
        ].join(" · ")
      );
      const branch = dry.node?.thenStatement;
      check(
        !!branch &&
          (ts.isReturnStatement(branch) ||
            (ts.isBlock(branch) && branch.statements.some((x) => ts.isReturnStatement(x)))),
        `${f}: and RETURNS as a direct statement of that branch`,
        branch ? branch.getText(tree).replace(/\s+/g, " ").slice(0, 160) : "no branch"
      );
      const argvMisuse = argvMisuseTs(u);
      check(
        argvMisuse.length === 0,
        `${f}: and process.argv is only READ — .includes(<string>), .indexOf(…) or [i], on the global process — so nothing hands the script an --execute it was not given`,
        argvMisuse.join(" · ")
      );
      const early = [];
      const onDryPath = [];
      walkTs(tree, (n) => {
        const word =
          ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null;
        if (!word || insideImportTs(n) || !dry.block) return;
        const imported = !SIGNERS.has(word) && ts.isIdentifier(n) ? importOfTs(u, n) : null;
        if (!(SIGNERS.has(word) || (imported && SIGNERS.has(imported.name))) || typeOnlyTs(n)) return;
        const at = stmtIndexTs(dry.block, n);
        const where = `line ${lineOfTs(tree, n)} ${word}${imported ? ` (${imported.name}, imported from ${imported.module})` : ""}`;
        if (at === dry.index) onDryPath.push(where);
        else if (at < dry.index)
          early.push(at === -1 && withinTs(dry.block, n) ? `${where} (inside a nested function or class)` : where);
      });
      check(
        !!dry.block && early.length === 0,
        `${f}: and every signer — by its own name, or imported under another — is reached only AFTER that return — none before it, outside its function, or inside a nested function or class`,
        early.join(" · ")
      );
      check(!!dry.block && onDryPath.length === 0, `${f}: and signs nothing on the dry path`, onDryPath.join(" · "));
    }
  }
  // ⚠️ AND THE ARTIFACT MUST BE ATTESTED. All three deploy scripts read
  // build/evm/*.json with a bare existsSync + JSON.parse and never touched the
  // attestation root — so the ONE path that puts bytecode on a chain
  // permanently had the WEAKEST guarantee in the repo. A harness refuses a
  // stale, swapped or source-drifted artifact; the deploy, which cannot be
  // undone, accepted any file on disk.
  for (const f of [
    "scripts/evm/deploy-launchpad.ts",
    "scripts/evm/deploy-pool.ts",
    "scripts/evm/deploy-nft-collection.ts",
  ]) {
    const src = stripComments(read(f));
    // ⚠️ THE VALUE DEPLOYED, NOT THE TOKEN'S PRESENCE. This checked that the
    // string "attestedArtifact(" appeared SOMEWHERE in the file. It never
    // looked at what deployContract is handed, so the original defect — read
    // the artifact off disk and deploy THAT — was fully restorable with the
    // call left in place and this check green. Bind the identifier.
    const bound = /const (\w+) = await attestedArtifact\(/.exec(src);
    check(!!bound, `${f}: binds its artifact from attestedArtifact()`);
    // ⚠️ AND IT ATTESTS THE CONTRACT THIS SCRIPT DEPLOYS. Nothing bound the
    // attestation's ARGUMENT: deploy-launchpad could attest SigmaPool and hand
    // deployContract that binding's bytecode, every check below green and the
    // wrong contract on chain. Each script is tied to its one contract here.
    const EXPECT_CONTRACT = {
      "scripts/evm/deploy-launchpad.ts": "SigmaBondingCurve",
      "scripts/evm/deploy-pool.ts": "SigmaPool",
      "scripts/evm/deploy-nft-collection.ts": "SigmaNFTCollection",
    };
    const attested = /const \w+ = await attestedArtifact\(\s*["'](\w+)["']\s*\)/.exec(src)?.[1];
    check(
      attested !== undefined && attested === EXPECT_CONTRACT[f],
      `  and the contract it attests is the one it deploys: ${EXPECT_CONTRACT[f] ?? "(none recorded — add one)"} (got ${attested ?? "none"})`
    );
    const name = bound?.[1];
    check(
      !!name &&
        new RegExp(`deployContract\\(\\{[\\s\\S]{0,400}?bytecode: ${name}\\.bytecode`).test(src),
      `  and deployContract is handed THAT binding's bytecode`
    );
    check(
      !!name &&
        new RegExp(`deployContract\\(\\{[\\s\\S]{0,400}?abi: ${name}\\.abi`).test(src),
      `  and THAT binding's abi`
    );
    // ⚠️ `assigns === 1` COULD NOT FAIL FOR THE REASON IT GAVE. The binding is
    // `const`, so a second assignment is a TypeScript error that never reaches
    // this gate — while `artifact.bytecode = <anything>` rewrote the attested
    // object IN PLACE and matched nothing, and a harmless defaulted parameter
    // named `artifact` elsewhere failed it on correct code. Ban the shape that
    // actually substitutes: a write THROUGH the binding.
    const writesThrough = name
      ? new RegExp(
          `\\b${name}\\s*(?:\\.\\s*\\w+|\\[[^\\]]*\\])\\s*[-+*/%|&^]?=(?!=)|Object\\.(?:assign|defineProperty|defineProperties|setPrototypeOf)\\(\\s*${name}\\b`
        ).exec(src)
      : null;
    check(
      !!name && writesThrough === null,
      `  and nothing writes through that binding after attestation — no member, index or Object.assign substitution`,
      writesThrough?.[0]
    );
    // ⚠️ AND NO ARTIFACT IS READ OFF DISK AT ALL. The old negative banned one
    // literal spelling that included a local variable name (`artifactPath`), so
    // a rename — or a named `readFileSync` import — re-opened the unattested
    // path with the check green. Ban the SHAPE: nothing in a deploy script may
    // read build/evm itself.
    // ⚠️ "BAN THE SHAPE" WAS TWO SPELLINGS: `readFileSync(` with the path in its
    // own argument list, or the one literal "build/evm". So
    // `path.join(ROOT, "build", "evm", "SigmaPool.json")`, a template literal, or
    // a path built in a variable a line earlier all read the unattested artifact
    // with the check green. Refused now: the joined path in any quote or template,
    // its two segments as adjacent arguments, and their concatenation.
    // STATED LIMIT: segments held in variables declared elsewhere are not traced.
    const artifactDir = /build\/evm|["'`]build["'`]\s*,\s*["'`]evm["'`]|["'`]build["'`]\s*\+\s*["'`]\/?evm/;
    check(
      !artifactDir.test(src),
      `  and names the artifact directory in none of its literal spellings`,
      (src.match(artifactDir) ?? [""])[0]
    );
  }
  {
    const wrapper = stripComments(read("scripts/evm/attestedArtifact.ts"));
    check(
      /import\("\.\/attest\.mjs"\)/.test(wrapper),
      "and the wrapper really imports attest.mjs — the same root the harnesses use"
    );
  }

  // The pool factory has to be visible before signing: a zero re-opens the fund
  // trap migrateStalled exists to close, and an operator cannot check what the
  // script does not print.
  const dl = stripComments(read("scripts/evm/deploy-launchpad.ts"));
  const dlU = checkedTs("scripts/evm/deploy-launchpad.ts", read("scripts/evm/deploy-launchpad.ts"));
  const dlTree = dlU.sf;
  const poolEnv = envConstTs(dlU, "poolFactoryEnv", "NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM");
  const bigRedEnv = envConstTs(dlU, "bigRedFactoryEnv", "NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM");
  // ⚠️ ECHOING IT IS NOT ENOUGH. poolFactory is IMMUTABLE with no setter: a zero
  // re-opens the fund trap migrateStalled exists to close, and a non-zero but
  // WRONG address (an EOA, or the factory on another chain) rendered as
  // configured with no warning at all. Refuse by default, and verify code.
  // ⚠️ INSIDE THE BRANCH. `[\s\S]{0,400}?die\(` crossed the block's closing
  // brace and found the NEXT die — the shape check about 140 characters on — so
  // a branch reduced to console.warn passed. The !EXECUTE check above was
  // rebuilt on brace balance for exactly this, and this one was left behind.
  // Either operand order is accepted; the property is the refusal.
  const unsetHead = [
    "if (!poolFactoryEnv && !acceptNoFactory) {",
    "if (!acceptNoFactory && !poolFactoryEnv) {",
  ].find((h) => dl.includes(h));
  check(
    !!unsetHead && /\bdie\(/.test(blockAfter(dl, unsetHead)),
    "deploy-launchpad REFUSES when the pool factory is unset — die() inside that branch, not the next one"
  );
  check(
    /--no-pool-factory/.test(dl),
    "and accepting that trade-off needs an explicit flag — a typed decision, like --execute"
  );
  // ⚠️ BOUND TO THE BRANCH, NOT TWO STRINGS THAT MERELY BOTH EXIST. This was a
  // getCode call somewhere && "has NO CODE on chain" somewhere, so turning the
  // refusal into console.warn kept both strings and the gate green while an EOA
  // was burned into the immutable poolFactory. 5f2fda5f replaced a span-bound
  // predicate with that weaker pair: a regression, and mine.
  const codeVar = /(\w+) = await \w+\.getCode\(\{\s*address: poolFactoryEnv\b/.exec(dl)?.[1];
  const noCodeBranch = codeVar ? blockAfter(dl, `if (!${codeVar} || ${codeVar} === "0x") {`) : "";
  check(
    !!codeVar && noCodeBranch.length > 0,
    "and it verifies the address is a CONTRACT: getCode's own result is tested for empty code"
  );
  check(
    /\bdie\(/.test(noCodeBranch) && /has NO CODE on chain/.test(noCodeBranch),
    "and an empty result DIES inside that branch, naming the missing code — it does not merely warn"
  );
  // ⚠️ AND THE OTHER IMMUTABLE FACTORY. bigRedFactory got none of poolFactory's
  // validation — no shape test, no code probe — and was echoed as configured; a
  // wrong-chain address made every Big Red launch revert for good.
  check(
    /if \(bigRedFactoryEnv && !\/\^0x\[0-9a-fA-F\]\{40\}\$\/\.test\(bigRedFactoryEnv\)\) \{\s*die\(/.test(dl),
    "and the Big Red factory address is shape-checked before signing"
  );
  const bigRedCodeVar = /(\w+) = await \w+\.getCode\(\{\s*address: bigRedFactoryEnv\b/.exec(dl)?.[1];
  const bigRedNoCode = bigRedCodeVar ? blockAfter(dl, `if (!${bigRedCodeVar} || ${bigRedCodeVar} === "0x") {`) : "";
  check(
    !!bigRedCodeVar && /\bdie\(/.test(bigRedNoCode),
    "and verified to HAVE CODE, dying inside the empty-code branch"
  );
  {
    const probeAt = dl.indexOf("getCode({ address: bigRedFactoryEnv");
    check(
      probeAt >= 0 && probeAt < dl.indexOf("DRY RUN — nothing was sent"),
      "and that probe runs BEFORE the dry-run return"
    );
  }
  // ⚠️ ONE BANNED SPELLING, FOR ONE FACTORY OF TWO. This was a ban on the text
  // `process.env.NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM ??` and nothing more. No
  // check read deployContract's args, so either factory argument could become a
  // zero literal, or another env var's read, with every probe above green and
  // this line printing OK — and the POOL factory argument really was a second
  // read of its env, the shape the ban named for Big Red. Bound positively now,
  // on the bound syntax tree, at the positions SigmaBondingCurve.sol's
  // constructor declares: in every deployContract call the script makes, each
  // factory argument is exactly `(<binding> ?? <zero>)` — <zero> the zero-address
  // literal or viem's own zeroAddress, resolved — and that binding RESOLVES to
  // the one const read of its env that nothing writes — the declaration the
  // probes above are keyed on, not a variable spelled alike.
  // ⚠️ AND THE ARGS THE CALL IS REALLY HANDED. A first rebuild read `args` past
  // a later `["ar" + "gs"]: […]` in the same literal — the array that wins at
  // runtime, with poolFactory_ = 0 in it — and printed OK; it also refused
  // `(poolFactoryEnv ?? zeroAddress)`, which is correct code. The args are read
  // through propOfTs, which answers null for a literal with a computed name.
  {
    const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
    const ctorParams = (
      stripComments(read("contracts/evm/SigmaBondingCurve.sol")).match(/constructor\(([\s\S]*?)\)\s*\{/)?.[1] ?? ""
    )
      .split(",")
      .map((x) => x.trim().split(/\s+/).pop())
      .filter(Boolean);
    const deploys = memberCallsTs(dlTree, "deployContract");
    for (const [param, bind] of [
      ["bigRedFactory_", bigRedEnv],
      ["poolFactory_", poolEnv],
    ]) {
      check(
        !!bind.sym,
        `and ${bind.name} is ONE const read of process.env.${bind.env}, on the global process, never written`,
        bind.decls.length !== 1
          ? `${bind.decls.length} declaration(s) of ${bind.name} read from that env var`
          : bind.writes.map((w) => `line ${lineOfTs(dlTree, w)}: written`).join(" · ") || "not const"
      );
      const idx = ctorParams.indexOf(param);
      const handed = deploys.map((c) => {
        const arr = propOfTs(c.arguments[0], "args");
        return arr && ts.isArrayLiteralExpression(arr) && !arr.elements.some((e) => ts.isSpreadElement(e)) && idx >= 0
          ? unwrapTs(arr.elements[idx])
          : null;
      });
      const verified = (e) => {
        if (!e || !ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken) return false;
        const l = unwrapTs(e.left);
        const r = unwrapTs(e.right);
        return (
          ts.isIdentifier(l) &&
          !!bind.sym &&
          symTs(dlU, l) === bind.sym &&
          (((ts.isStringLiteral(r) || ts.isNoSubstitutionTemplateLiteral(r)) && r.text === ZERO_ADDRESS) ||
            boundFromTs(dlU, r, "zeroAddress", "viem"))
        );
      };
      check(
        idx >= 0 && deploys.length > 0 && handed.every(verified),
        `and the constructor is handed the VERIFIED binding at ${param} (index ${idx}): exactly (${bind.name} ?? the zero address, as a literal or viem's zeroAddress), resolved to that const, in all ${deploys.length} deployContract call(s)`,
        handed
          .map((e) => {
            if (!e) return "(no plain args array reaching that index, in one object literal with no spread or computed name)";
            const l = ts.isBinaryExpression(e) ? unwrapTs(e.left) : null;
            const text = e.getText(dlTree).replace(/\s+/g, " ");
            return l && ts.isIdentifier(l) ? `${text} — ${l.text} refers to ${refersTs(dlU, l)}` : text;
          })
          .join(" | ")
      );
    }
  }
  // ⚠️ AND A FAILED READ IS REPORTED AS A FAILED READ. The probe used to be
  // `.catch(() => undefined)` feeding straight into `if (!code || code ===
  // "0x")`, so an unreachable RPC produced the definite on-chain claim "has NO
  // CODE on chain 4663" — telling the operator their immutable configuration is
  // wrong about something the script never observed. Both outcomes still stop
  // the deploy; they are different facts.
  // ⚠️ THE BEHAVIOUR, NOT ONE LAMBDA. This banned `.catch(() => undefined)` and
  // nothing else, so `.catch(() => null)` restored the swallowed read with the
  // gate green. Required instead: no `.catch(` on the probe at all; getCode sits
  // in a try whose catch records the failure into a flag; and that flag dies in
  // its OWN branch, ahead of the empty-code branch.
  const probeTail = dl.slice(Math.max(0, dl.indexOf("getCode({ address: poolFactoryEnv")));
  const readFailVar = /catch \((\w+)\) \{\s*(\w+) = \1;\s*\}/.exec(probeTail)?.[2];
  const readFailBranch = readFailVar ? blockAfter(dl, `if (${readFailVar}) {`) : "";
  check(
    !/getCode\([^)]*\)\s*\.catch\(/.test(dl) &&
      !!readFailVar &&
      /\bdie\(/.test(readFailBranch) &&
      !!codeVar &&
      dl.indexOf(`if (${readFailVar}) {`) < dl.indexOf(`if (!${codeVar} || ${codeVar} === "0x") {`),
    "and a failed getCode is caught into its own flag and dies in its own branch, before the empty-code branch"
  );
  // ⚠️ IN ITS OWN BRANCH. This was the sentence's presence anywhere: one merged
  // branch saying "Could not READ …, or it has NO CODE" satisfied it, and so
  // would the string parked in an unused constant.
  check(
    /Could not READ the pool factory's code/.test(readFailBranch) &&
      !/has NO CODE on chain/.test(readFailBranch),
    "and the read-failure branch says the READ failed — and only that, not a verdict on the address"
  );
  check(
    dl.indexOf("has NO CODE on chain") < dl.indexOf("DRY RUN — nothing was sent"),
    "with that check BEFORE the dry-run return — a dry run exists to catch exactly this"
  );
}

console.log("\n── 10. No all-time high is fabricated for a real launch ──");
{
  // ⚠️ A NUMBER NOBODY MEASURED, ON EVERY LIVE TOKEN. serializeForCard stamps
  // `athUsd: null` on every real row so honest surfaces hide the readout. Three
  // copies of resolveAth read that null like the fixtures' undefined and derived
  // `priceUsd * 1.05` — a 95% ATH bar, identical for every live token — and
  // NewLiveRoomPreview's `athUsd ?? priceUsd * 1.6` did the same for the room.
  // Every definition is found by walking src, not by naming the three.
  const srcFiles = [];
  const walkSrc = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walkSrc(rel);
      else if (/\.tsx?$/.test(e.name)) srcFiles.push(rel);
    }
  };
  walkSrc("src");
  let defs = 0;
  const fabricators = [];
  for (const f of srcFiles) {
    const src = stripComments(read(f));
    for (const m of src.matchAll(/function resolveAth\((\w+): FakeSigmaLaunch\)[^{]*\{/g)) {
      defs += 1;
      const body = blockAfter(src.slice(m.index), m[0]);
      check(
        /: number \| null \{$/.test(m[0]) &&
          new RegExp(`^\\s*if \\(${m[1]}\\.athUsd === null\\) return null;`).test(body),
        `${f}: resolveAth returns null for a real row's null athUsd BEFORE deriving anything`
      );
    }
    if (/athUsd \?\? [^,;)\n]*\*/.test(src)) fabricators.push(f);
  }
  check(defs > 0, `every resolveAth in src is held to that (${defs} definition(s) found)`);
  check(
    fabricators.length === 0,
    "and nothing fills a null athUsd with arithmetic (`athUsd ?? price * k`)",
    fabricators.join(", ")
  );
}

// ── §11. A WITHHELD USD COLUMN MUST NOT BE COERCED TO 0 ON A NEW SURFACE ────
console.log("\n── 11. Withheld USD columns are not silently zeroed on new surfaces ──");
{
  // aggregateSweep WITHHOLDS lastPriceUsd / marketCapUsd / volume24hUsd /
  // change24hPct on a quote-denominated market rather than pricing the pair asset
  // off the SOL oracle — null means "not known", not "zero". A reader that writes
  // `row.lastPriceUsd ? Number(row.lastPriceUsd) : 0` turns that into $0.00, which
  // is a figure, not an absence.
  //
  // F215 is that defect, deferred by founder decision: $0.00 sorts to the bottom
  // and reads as "no data", so it is visible rather than misleading, and fixing it
  // means making the field nullable through every card type. This section does NOT
  // reopen that decision. It stops the set from GROWING.
  //
  // ⚠️ AND IT DERIVES THE SET RATHER THAN RESTATING IT, BECAUSE THE HAND-WRITTEN
  //    LIST WAS WRONG BY SEVEN FILES. F215 named one file, api/terminal/board.
  // Review three named "four surfaces". Walking src for the shape finds SIXTEEN
  // sites in SEVEN files — serialize.ts alone has four, and serializeForCard feeds
  // ten pages, routes and components. A finding that lists its sites by hand
  // freezes at whatever the reviewer happened to open; F217 carries the same note
  // for the same reason.
  const WITHHELD_COLUMNS = ["lastPriceUsd", "marketCapUsd", "volume24hUsd", "change24hPct"];
  const COERCE = new RegExp(
    `\\?\\s*Number\\(\\s*[\\w.]*\\b(${WITHHELD_COLUMNS.join("|")})\\b[^)]*\\)\\s*:\\s*0`,
    "g"
  );
  // The seven files F215 covers, each named so an EIGHTH fails. Not a count: a count
  // cannot tell a new file from a moved line, and it goes green again the moment
  // somebody deletes an unrelated site.
  const F215_FILES = [
    "src/app/(app)/dashboard/page.tsx",
    "src/app/(app)/c/[mint]/page.tsx",
    "src/app/api/terminal/board/route.ts",
    "src/app/api/portfolio/holdings/route.ts",
    "src/lib/communities/discovery.ts",
    // launchToPredictionShape.ts is NOT here, and the dead-entry check below is why.
    // It was on this list on the first run: a grep that stripped only `//` comments
    // found the shape at :61, which is a BLOCK comment quoting serializeForCard in
    // order to explain where the 0 comes from. stripComments removes both kinds, so
    // the gate disagreed with the list on its first execution and named the file.
    // An allowlist assembled by grep needs a check that each entry is real, or the
    // entry becomes a standing excuse for whatever drifts under it later.
    "src/lib/launchpad/serialize.ts",
    "src/lib/cuecards/data.ts",
  ];
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(e.name)) files.push(rel);
    }
  };
  walk("src");
  const found = [];
  for (const f of files) {
    // src/app/audit/ is the findings ARCHIVE — it quotes this exact shape in order
    // to describe it. Quoting a defect is not committing it; verify-indexer.mjs
    // excludes the same directory for the same reason.
    if (f.startsWith("src/app/audit/")) continue;
    const src = stripComments(read(f));
    for (const m of src.matchAll(COERCE)) {
      found.push({ file: f, col: m[1], text: m[0].replace(/\s+/g, " ").slice(0, 60) });
    }
  }
  const outside = found.filter((h) => !F215_FILES.includes(h.file));
  check(
    outside.length === 0,
    `no surface outside F215's ${F215_FILES.length} known file(s) coerces a withheld USD column to 0 (${found.length} site(s) total)`,
    outside
      .map((h) => `${h.file}: ${h.text}`)
      .join(" | ") +
      " — aggregateSweep withholds these columns on a quote market, so null means NOT KNOWN. " +
      "Render the absence (hide the readout, or pass null through) rather than 0. If this surface " +
      "genuinely belongs with F215's deferred set, add it to F215_FILES and to the finding — " +
      "deliberately, not by widening a count."
  );
  // ⚠️ NON-VACUITY, TWICE. The shape regex going stale would report zero
  // violations from a corpus full of them, and an F215_FILES entry that matches
  // nothing is a permanent hole waiting for a literal to drift under it.
  check(
    found.length >= 14,
    `and the shape is still being found — ${found.length} site(s) across ${
      new Set(found.map((h) => h.file)).size
    } file(s), floor 14`,
    "the coercion regex matched almost nothing; it has stopped tracking the code"
  );
  const deadEntries = F215_FILES.filter((f) => !found.some((h) => h.file === f));
  check(
    deadEntries.length === 0,
    `and all ${F215_FILES.length} F215 file(s) still carry the coercion they are listed for`,
    `${deadEntries.join(", ")} — fixed, moved or renamed. Remove the entry (and update F215) ` +
      `rather than leaving it to excuse a future site.`
  );
}

// ── §0. THIS FILE'S OWN SECTION NUMBERS ARE UNIQUE ──────────────────────
console.log("\n── 0. This file's own section numbers are unique ──");
{
  // ⚠️ THERE WERE TWO SECTIONS PRINTED AS "── 10." AND F215 CITED "§10".
  //    A finding that points at an ambiguous section sends its reader to the wrong
  // check, and both of those sections are about USD honesty, so the wrong one looks
  // plausible on arrival. The renumber is the fix; this is what stops it recurring,
  // because the next section gets added the same way the last one did.
  //
  // Numbers-only comparison on purpose: 7b and 8b/8c are deliberate sub-sections
  // that share a stem with 7 and 8 and are NOT duplicates. What must be unique is
  // the full label.
  // .mjs is a true ES module, so __filename does not exist here — the file already
  // derives ROOT from import.meta.url at the top, which is the same mechanism.
  const self = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
  const labels = [...self.matchAll(/console\.log\("\\n── ([0-9]+[a-z]?)\. /g)].map((m) => m[1]);
  const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
  check(
    labels.length >= 12,
    `the header scan found ${labels.length} numbered section(s) — floor 12`,
    "the scan matched almost nothing, so the uniqueness claim below is vacuous"
  );
  check(
    dupes.length === 0,
    `and every one is uniquely numbered (${labels.length} sections: ${labels.join(", ")})`,
    `repeated: ${[...new Set(dupes)].join(", ")} — renumber before a finding cites one of them`
  );
}

console.log(
  failures === 0
    ? "\nUSD rule holds on every surface this branch touched.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
