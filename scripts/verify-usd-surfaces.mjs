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
import { resolveSolLibAliases } from "./lib/sol-libs.mjs";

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
    // 2026-10-17 — the dashboard's Managed lists box left the DEMO band
    // (docs/pre-launch-marketing-2026-10-17.md §3.6) and its Pre-launch tab
    // states allocation and slice percentages. Every one is derived from bps
    // (src/lib/dashboard/preLaunch.ts bpsPct / sliceUnits); listing the
    // renderers AND the module their sentences come from keeps a typed rate
    // out of all of them, comments aside.
    "src/components/dashboard/ManagedListsSection.tsx",
    "src/components/dashboard/PreLaunchCampaignSection.tsx",
    "src/components/dashboard/AccountPicker.tsx",
    "src/lib/dashboard/preLaunch.ts",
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
      text: "(1.00% of mint proceeds)",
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
  // KNOWN to be correct: TerminalTokenRow derives its popover total and its
  // per-leg rows through feeLabel(). If those stop being found, this section
  // is reading the wrong file and says so.
  //
  // FLOOR 4 → 3 (2026-11-16), deliberately. The Fast Buy button's aria-label
  // and title each used to print feeLabel(tradeFee.totalBps). The button is
  // drawn for every row without asking whether the coin is handed over or in
  // its creator's hour, so that figure read 1.30% while the chain charged
  // 0.80%; both now carry no rate at all (the popover, which does ask, has
  // the live one). Two call sites went with them: three remain.
  const derived = [
    ...stripComments(read("src/components/launchpad/TerminalTokenRow.tsx")).matchAll(
      /feeLabel\(/g
    ),
  ].length;
  {
    const rowSrc = stripComments(read("src/components/launchpad/TerminalTokenRow.tsx"));
    const label = /aria-label=\{`Fast buy \$\{ticker\}[^`]*`\}/.exec(rowSrc)?.[0] ?? "";
    const title = /title=\{`Fast buy \$\{ticker\}[^`]*`\}/.exec(rowSrc)?.[0] ?? "";
    check(
      label !== "" && title !== "" && !/feeLabel\(|totalBps|%/.test(label) && !/feeLabel\(|totalBps|%/.test(title),
      "and the Fast Buy button's aria-label and title carry NO rate — the row does not know the handover or the hour, so the live figure is the popover's alone"
    );
  }
  check(
    derived >= 3,
    `and the check is alive — ${derived} derived feeLabel() render site(s) found, floor 3`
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
  // it has drifted THREE times: once listing only Solana while the component
  // already resolved Robinhood tiers, once carrying the previous migration's
  // EVM split, and once stating the two DEX rows' creator leg NET of the
  // team-wallet slice with the slice beside it as a fourth addend, while the
  // two bonding rows beside them stated the same model's creator leg GROSS.
  // A stale rate in a comment is still the rate the next person copies.
  //
  // ⚠️ THIS SECTION HAD NO TEETH, AND THAT IS WORSE THAN HAVING NO SECTION.
  // It was four `rowRaw.includes("<figure> <leg>")` presence checks over the
  // WHOLE FILE. The legs repeat across bullets — bonding_evm and dex_evm are
  // the same 70/20/40, bonding and dex_standard the same 50/20/60 — so every
  // required figure appeared two or three times, and ANY ONE occurrence
  // satisfied the check for all of them. Measured: changing the Robinhood DEX
  // bullet's "0.40 house" to "0.50 house" left the Robinhood BONDING bullet's
  // "0.40 house" to satisfy `includes`, and the gate stayed GREEN while the
  // block told a reader Sigma takes 0.50% on a graduated Robinhood market.
  // A presence check also cannot object to a WRONG figure, only to a missing
  // one, so it had no opinion on the 0.50 that was added.
  //
  // ── WHAT IT DOES NOW: BIND EACH BULLET TO ITS TIER, THEN CLOSE THE SET ──
  // Each bullet is located by its own venue marker, mapped to the tier id the
  // component actually resolves for that venue, and then BOTH directions are
  // asserted:
  //   · every leg the tier declares must appear in that bullet, in the GROSS
  //     shape all four carve-out tiers share (creator · LP · house, with the
  //     slice declared INSIDE the creator's leg, never as a fourth addend); and
  //   · every fee figure present in the bullet must be one of that tier's own
  //     legs. This second half is the teeth. A figure repeated next door is no
  //     longer cover, because the check is per-bullet and closed — an
  //     unexplained 0.50 in the Robinhood DEX bullet fails on that bullet
  //     whatever the Solana bullets say.
  const feesRaw = read("src/lib/launchpad/fees.ts");
  const rowRaw = read("src/components/launchpad/TerminalTokenRow.tsx");
  const legsOf = (id) => {
    const body = feesRaw.match(new RegExp(`id: "${id}"[\\s\\S]*?split: \\{([^}]*)\\}`))?.[1] ?? "";
    const leg = (n) => Number(body.match(new RegExp(`${n}:\\s*(\\d+)`))?.[1]);
    const totalBps = Number(
      feesRaw.match(new RegExp(`id: "${id}"[\\s\\S]*?totalBps: (\\d+)`))?.[1]
    );
    return {
      creator: leg("creator"),
      referral: leg("referral"),
      house: leg("house"),
      lp: leg("lp"),
      totalBps,
    };
  };
  const pct = (bps) => (bps / 100).toFixed(2);

  // The bullet block, isolated from the rest of the file so "elsewhere in
  // TerminalTokenRow" can never again be what satisfies a check. Every line
  // that opens with a `•` bullet, plus its continuation lines (comment lines
  // that follow a bullet and do not start a new one), up to the first
  // non-comment line.
  // ⚠️ ANCHORED TO THE FEE ENUMERATION, NOT TO "THE FIRST BULLET LIST".
  // TerminalTokenRow carries several unrelated `•` lists (the Fast Buy / click
  // dispatch one sits ABOVE this block), and an unanchored scan picks up
  // whichever comes first — reported by this very gate on its first run, which
  // is the behaviour the non-vacuity check below exists to produce.
  const BULLET_RE = /^\s*\/\/\s*•\s/;
  const COMMENT_RE = /^\s*\/\//;
  const BLOCK_START = "Lifecycle-aware trading fee";
  const BLOCK_END = "Detection keys off the same";
  const allLines = rowRaw.split("\n");
  const from = allLines.findIndex((l) => l.includes(BLOCK_START));
  const to = allLines.findIndex((l, i) => i > from && l.includes(BLOCK_END));
  const region = from >= 0 && to > from ? allLines.slice(from, to) : [];
  const bullets = [];
  for (const line of region) {
    if (BULLET_RE.test(line)) bullets.push(line.replace(/^\s*\/\/\s*/, ""));
    else if (bullets.length && COMMENT_RE.test(line) && !/^\s*\/\/\s*$/.test(line)) {
      bullets[bullets.length - 1] += " " + line.replace(/^\s*\/\/\s*/, "");
    }
  }
  check(
    region.length > 0,
    `  the enumeration's region was found between its two anchors (${region.length} line(s))`,
    `"${BLOCK_START}" at ${from}, "${BLOCK_END}" at ${to} — re-point these if the block moved`
  );

  // Each venue's marker → the tier the component resolves for it. The marker is
  // the venue, never a figure: binding on a figure is how the old check came to
  // be satisfied by the wrong bullet.
  const BULLETS = [
    { marker: "SOLANA →", tier: "bonding", what: "the SOLANA bonding bullet" },
    { marker: "ROBINHOOD → 1.30%", tier: "bonding_evm", what: "the ROBINHOOD bonding bullet" },
    { marker: "ROBINHOOD → DEX", tier: "dex_evm", what: "the ROBINHOOD DEX bullet" },
    { marker: "$69K–$15M MC", tier: "dex_standard", what: "the Solana $69K–$15M DEX bullet" },
    { marker: "$15M+ MC", tier: "dex_large", what: "the Solana $15M+ DEX bullet" },
  ];

  // Non-vacuity, in both of the forms this file has learned to demand: the tier
  // table must have PARSED, and the block must have been FOUND. A failed regex
  // yields NaN (and NaN !== anything), and an empty bullet list would make
  // every per-bullet loop below vacuously green.
  check(
    bullets.length === BULLETS.length,
    `the fee enumeration was located — ${bullets.length} bullet(s), expecting ${BULLETS.length}`,
    bullets.length ? bullets.map((b) => b.slice(0, 60)).join(" | ") : "no bullets matched"
  );
  const parsedTiers = BULLETS.map((b) => legsOf(b.tier));
  check(
    parsedTiers.every((t) => Object.values(t).every((v) => Number.isFinite(v))),
    `and all ${BULLETS.length} tiers parsed out of fees.ts (` +
      BULLETS.map((b, i) => `${b.tier} ${parsedTiers[i].creator}/${parsedTiers[i].house}`).join(", ") +
      ")"
  );

  for (const [i, spec] of BULLETS.entries()) {
    const t = parsedTiers[i];
    const bullet = bullets.find((b) => b.includes(spec.marker));
    check(!!bullet, `  ${spec.what} is present (marker "${spec.marker}")`);
    if (!bullet) continue;

    // ── DIRECTION 1: the tier's own legs must be cited, in the GROSS shape ──
    // `dex_large` has no referral leg (referral: 0) and states only creator /
    // house / LP, so the slice sentence is required exactly where a slice
    // exists. Driven off the tier's data, not off a per-bullet exception list.
    const wantLegs = [
      [`${pct(t.creator)} creator`, "the creator leg"],
      [`${pct(t.lp)} LP`, "the LP leg"],
      [`${pct(t.house)} house`, "the house leg"],
    ];
    for (const [needle, what] of wantLegs) {
      check(bullet.includes(needle), `    cites ${what} from ${spec.tier} (${needle})`, bullet);
    }
    // THE SLICE IS INSIDE THE CREATOR'S LEG, AND THE BULLET MUST SAY SO.
    // This is the half that the two DEX bullets failed: they listed
    // "0.10 referral" as a fourth addend beside a NET creator leg, which is
    // the retired four-leg shape. Requiring the phrase — slice + the creator's
    // gross figure — makes the stale shape unrepresentable rather than merely
    // discouraged.
    if (t.referral > 0) {
      check(
        new RegExp(`${pct(t.referral).replace(".", "\\.")} referral is a SLICE OF|${pct(t.referral).replace(".", "\\.")} referral is a slice of`).test(bullet) &&
          bullet.includes(`creator's ${pct(t.creator)}`),
        `    declares the ${pct(t.referral)} referral a SLICE OF the creator's ${pct(t.creator)} — not a fourth addend`,
        bullet
      );
      // And the three legs it cites must be the whole total, which is the
      // arithmetic consequence of the slice being inside the creator's leg.
      check(
        t.creator + t.lp + t.house === t.totalBps,
        `    and creator + LP + house === ${t.totalBps} for ${spec.tier} (the slice is not a fourth term)`,
        `${t.creator} + ${t.lp} + ${t.house} = ${t.creator + t.lp + t.house}`
      );
    }

    // ── DIRECTION 2: THE TEETH. The figure set in this bullet is CLOSED ──
    // Every `N.NN` in the bullet must be one of this tier's own legs or its
    // total. A figure that belongs to a DIFFERENT tier — the exact drift that
    // repeatedly survived here, because a sibling bullet legitimately carries
    // it — is a failure on THIS bullet. That is what a presence check could
    // never express.
    const allowed = new Set(
      [t.creator, t.lp, t.house, t.referral, t.totalBps].filter((n) => n > 0).map(pct)
    );
    const seen = [...bullet.matchAll(/(?<![\d.])\d\.\d{2}(?![\d])/g)].map((m) => m[0]);
    const stray = seen.filter((f) => !allowed.has(f));
    check(
      stray.length === 0,
      `    and every fee figure in it belongs to ${spec.tier} (${seen.length} figure(s): ${seen.join(", ")})`,
      stray.length
        ? `STRAY: ${[...new Set(stray)].join(", ")} — ${spec.tier} declares only ${[...allowed].join(", ")}`
        : ""
    );
  }

  // ⚠️ DETECTION POWER, PROVEN AT KNOWN-BAD INPUT — the safeguard §8a and §8c
  // both record learning from, and the one this section most needed: its
  // predecessor returned four OKs on a block it could not have objected to.
  // A green count proves nothing on its own; firing the real parser at the
  // real regression does. These are the two mutations this pass measured
  // surviving the old `includes` checks, verbatim in shape.
  const mutate = (from, to) => {
    const mutated = rowRaw.replace(from, to);
    if (mutated === rowRaw) return null; // the anchor moved; reported, not ignored
    const line = mutated.split("\n").find((l) => l.includes(to) && BULLET_RE.test(l) === false && l.includes("//"));
    return line ?? null;
  };
  // MUTATION 1 — the measured one: Sigma's leg overstated on the Robinhood DEX
  // bullet, with the correct 0.40 still present in the bonding bullet above it.
  {
    const bad = bullets.find((b) => b.includes("ROBINHOOD → DEX"))?.replace("0.40 house", "0.50 house");
    const t = legsOf("dex_evm");
    const allowed = new Set([t.creator, t.lp, t.house, t.referral, t.totalBps].filter((n) => n > 0).map(pct));
    const seen = bad ? [...bad.matchAll(/(?<![\d.])\d\.\d{2}(?![\d])/g)].map((m) => m[0]) : [];
    check(
      !!bad && seen.some((f) => !allowed.has(f)),
      "and the closed-set check FIRES on the measured regression (Robinhood DEX bullet: 0.40 house → 0.50 house)",
      bad ? `no stray found in "${bad.slice(0, 90)}"` : "the mutation anchor is gone — re-point this probe"
    );
    check(
      !!bad && !bad.includes(`${pct(t.house)} house`),
      "  and the leg-citation check fires on it too — PER BULLET, so the sibling's 0.40 is no longer cover"
    );
  }
  // MUTATION 2 — the shape regression: the creator leg restated NET with the
  // slice beside it as a fourth addend. Arithmetically it still sums to 130,
  // which is exactly why no sum check and no presence check ever caught it.
  {
    const t = legsOf("dex_standard");
    const bad = `• Graduated, $69K–$15M MC → DEX 1.30% (${pct(t.creator - t.referral)} creator · ${pct(t.referral)} referral · ${pct(t.house)} house · ${pct(t.lp)} LP).`;
    const allowed = new Set([t.creator, t.lp, t.house, t.referral, t.totalBps].filter((n) => n > 0).map(pct));
    const seen = [...bad.matchAll(/(?<![\d.])\d\.\d{2}(?![\d])/g)].map((m) => m[0]);
    check(
      seen.some((f) => !allowed.has(f)) || !bad.includes(`creator's ${pct(t.creator)}`),
      "and it fires on the NET-creator four-addend shape, which sums to 130 and so passed every arithmetic check",
      `figures ${seen.join(", ")} against allowed ${[...allowed].join(", ")}`
    );
  }
  void mutate;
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
    "scripts/evm/deploy-pool-factory.ts",
    "scripts/evm/deploy-bigred-factory.ts",
    "scripts/evm/deploy-gold-factory.ts",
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
  // deploy-pool.ts is NOT in this list since the 2026-11-01 EVM review
  // (EVM-1/6): migrate(token) deploys the pool through the curve's immutable
  // poolFactory, so that script deploys no bytecode of its own — the pool's
  // bytecode is the factory's, attested when deploy-pool-factory.ts ran. A
  // deployContract reappearing there is caught by the check right after this.
  check(
    !/deployContract\(/.test(stripComments(read("scripts/evm/deploy-pool.ts"))),
    "scripts/evm/deploy-pool.ts deploys nothing itself: the pool comes from the factory via migrate(token)"
  );
  for (const f of [
    "scripts/evm/deploy-launchpad.ts",
    "scripts/evm/deploy-nft-collection.ts",
    "scripts/evm/deploy-pool-factory.ts",
    "scripts/evm/deploy-bigred-factory.ts",
    "scripts/evm/deploy-gold-factory.ts",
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
      "scripts/evm/deploy-nft-collection.ts": "SigmaNFTCollection",
      // The three factories deploy-launchpad.ts binds (2026-10-16) — the
      // curve's fourth, bagworkFactory, has no deploy script yet. Each script
      // deploys exactly its factory and nothing else.
      "scripts/evm/deploy-pool-factory.ts": "SigmaPoolFactory",
      "scripts/evm/deploy-bigred-factory.ts": "SigmaBigRedFactory",
      "scripts/evm/deploy-gold-factory.ts": "SigmaGoldFactory",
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
  // Since the 2026-11-01 EVM review the constructor REQUIRES a pool factory
  // (migrate() deploys through it), so there is no trade-off left to accept:
  // the unset branch refuses unconditionally and the old --no-pool-factory
  // escape hatch dies too.
  const unsetHead = ["if (!poolFactoryEnv) {"].find((h) => dl.includes(h));
  check(
    !!unsetHead && /\bdie\(/.test(blockAfter(dl, unsetHead)),
    "deploy-launchpad REFUSES when the pool factory is unset — die() inside that branch, not the next one"
  );
  {
    const retiredHead = 'if (process.argv.includes("--no-pool-factory")) {';
    check(
      dl.includes(retiredHead) && /\bdie\(/.test(blockAfter(dl, retiredHead)),
      "and the retired --no-pool-factory flag refuses rather than deploying a curve the constructor would reject"
    );
  }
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
        // poolFactory_ is REQUIRED since the 2026-11-01 review (the unset
        // branch above dies), so it is handed the verified binding itself.
        if (
          param === "poolFactory_" &&
          e &&
          ts.isIdentifier(e) &&
          !!bind.sym &&
          symTs(dlU, e) === bind.sym
        )
          return true;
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

console.log("\n── 8d. Every stated fee figure reconciles with the contracts' own constants ──");
{
  // THE DEFECT CLASS THIS SECTION EXISTS TO END, STATED PLAINLY.
  // §1.6 moved the 10 bps team-wallet slice OUT of Sigma's leg and INTO the
  // creator's: on every venue that has a creator, an undelegated slice stays
  // with the creator and Sigma's leg is IDENTICAL referred and unreferred. The
  // programs, the contracts and fees.ts all implement that and are pinned by
  // verify:fees, verify:curve-parity, harness:evm and the forge suites.
  //
  // What the pins did NOT cover is PROSE. Six consecutive verification rounds
  // each found one more comment, label, banner or docblock still asserting the
  // retired fold in the present tense, fixed it, and declared green — and the
  // next round found another. Found and fixed across those rounds:
  // verify-fee-invariants' witness, harness-fee-split's pin/header/banner,
  // deploy-pool.ts, deploy-launchpad.ts, SigmaGold.t.sol, tests/gold.ts,
  // SigmaGoldToken.sol, TerminalTokenRow, TokenTradingView, fees.ts itself,
  // referral-program-check's own assertion, programs.ts, referral.ts,
  // referralCore.ts, referralProgram.ts, useReferrerWallet.ts, useSigmaDex.ts,
  // dexPrograms.ts, marketDecode.ts, treasury/report.ts, referrer-wallet's
  // route, schema.prisma, sigma-indexer.ts, devnet-smoke.ts,
  // harness-bigred-latch.mjs, verify-curve-parity's own fold model.
  //
  // ══ WHY THIS SECTION WAS REWRITTEN FROM SCRATCH, WITH THE MEASUREMENTS ══
  // The previous version of §8d was a POLARITY TEST OVER A VERB LIST: it looked
  // for a referral-slice subject, one of ~30 enumerated destination verbs, and a
  // house/treasury destination. Two experiments destroyed it, and both are
  // reproduced as probes at the bottom of this section so they can never come
  // back silently:
  //
  //   · IT BET ON THE VERB, AND LOST 11 TIMES OUT OF 12. The identical
  //     retired-fold claim was written twelve ways into src/lib/referral.ts —
  //     "An unreferred swap <verb> the referral slice to the house leg." —
  //     and ELEVEN PASSED: sends, pays, transfers, assigns, awards, allocates,
  //     books, attributes, becomes, ends up, accrues. Only `folds` — the one
  //     word the list happened to carry — went red. A destination is a
  //     relation, and English has an open class of verbs for it; enumerating
  //     them is the bet §8a's comment already records losing, made a second
  //     time in a second section.
  //
  //   · ITS CREATORLESS EXEMPTION LAUNDERED BY PROXIMITY. `CREATORLESS_RE` was
  //     tested against a ±700-character SYMMETRIC window, justified in a
  //     comment on the grounds that naming `nonplatform_*` "cannot make a claim
  //     about a creator-BEARING venue read as correct". It can, and it did:
  //     the one sentence "An unreferred swap folds the referral slice to the
  //     house leg." made the gate exit 1 in src/lib/referral.ts and exit 0 in
  //     src/lib/launchpad/fees.ts — same sentence, same gate, opposite verdict,
  //     decided entirely by an unrelated `nonplatform_*` mention a few lines
  //     away. That is the §8a lesson for the fourth time: PROXIMITY IS NOT THE
  //     RELATION BEING ASSERTED.
  //
  // ══ THE APPROACH THIS REPLACES IT WITH: CHECK THE ARITHMETIC ══
  // Every claim about where the fee goes is, underneath, a claim about NUMBERS
  // — and the numbers are declared, in four files, by the programs and
  // contracts that actually move the money. So this section PARSES THOSE
  // DECLARATIONS and reconciles every figure a surface states about the fee
  // split against them, per venue. A sentence that states the right figures
  // passes WHATEVER VERB IT USES; a sentence that states a wrong figure fails
  // HOWEVER IT IS PHRASED. There is nothing left to guess about language.
  //
  // Three engines, in order of strength:
  //   1. ENUMERATION — a stated split (three or more legs) must equal some
  //      declared venue's split exactly, under one of the two encodings.
  //   2. SIGMA LEG — a lone figure stated for house/treasury/Sigma in
  //      trade-fee context must be a figure that venue's constants declare.
  //   3. RELATION — the residue: a slice→house destination claim that states
  //      NO figure at all. Caught structurally (a determined slice noun, any
  //      words, then a PREPOSITION before the house noun), because
  //      prepositions are a CLOSED class and verbs are not.
  // Engines 1 and 2 need no vocabulary at all. Engine 3 needs no verb.

  // ── A. THE FOUR SOURCES OF TRUTH ──────────────────────────────────────
  // ⚠️ THE ENCODINGS DIFFER AND ALL ARE CORRECT. The launchpad declares its
  // creator leg GROSS — `CREATOR_FEE_BPS = 50` already contains the LEGACY
  // `REFERRAL_FEE_BPS = 10`, which is why its own const_assert sums only
  // creator + lp + treasury. The Solana AMM declares it NET — `STD_CREATOR 40
  // + STD_REFERRAL 10` — and sums all four. Both EVM contracts declare the
  // GROSS 70 with NO slice constant at all (fee-split pivot, 2026-10-11): the
  // team share is a per-launch ratio of the 70 read from the launch's split
  // record, so there is no fixed figure to declare. A reconciliation that
  // assumed one shape would call the others liars, so the encoding is
  // declared PER SOURCE here and the gross/net pair is derived from it; a
  // sliceless venue has `net === gross` and a slice of 0.
  const FEE_SOURCES = {
    "solana-curve": {
      file: "programs/sigma-launchpad/src/constants.rs", lang: "rs", declaredAs: "gross", chain: "solana",
      names: { total: "TRADE_FEE_BPS", creator: "CREATOR_FEE_BPS", slice: "REFERRAL_FEE_BPS", lp: "LP_FEE_BPS", sigma: "TREASURY_FEE_BPS" },
    },
    "solana-amm": {
      file: "programs/sigma-dex/src/constants.rs", lang: "rs", declaredAs: "net", chain: "solana",
      names: { total: "DEFAULT_FEE_BPS", creator: "STD_CREATOR_FEE_BPS", slice: "STD_REFERRAL_FEE_BPS", lp: "STD_LP_FEE_BPS", sigma: "STD_HOUSE_FEE_BPS" },
    },
    "evm-curve": {
      file: "contracts/evm/SigmaBondingCurve.sol", lang: "sol", declaredAs: "gross", chain: "evm",
      names: { total: "TRADE_FEE_BPS", creator: "CREATOR_FEE_BPS", lp: "LP_FEE_BPS", sigma: "TREASURY_FEE_BPS" },
    },
    "evm-amm": {
      file: "contracts/evm/SigmaPool.sol", lang: "sol", declaredAs: "gross", chain: "evm",
      names: { total: "SWAP_FEE_BPS", creator: "CREATOR_FEE_BPS", lp: "LP_FEE_BPS", sigma: "HOUSE_FEE_BPS" },
    },
  };
  // ⚠️ DECLARATION SYNTAX ONLY, AND THE FIRST VERSION OF THIS PARSER PROVED WHY.
  // It matched `NAME\s*=\s*(\d+)` anywhere in the file and read
  // SigmaBondingCurve's REFERRAL_FEE_BPS as **70** — out of the contract's own
  // COMMENT, `CREATOR_FEE_BPS + REFERRAL_FEE_BPS = 70`. A gate whose source of
  // truth can be a comment is the very thing this section exists to stop, so
  // the pattern is anchored to the language's declaration form and a missing
  // declaration THROWS rather than defaulting to anything.
  const DECL_RE = {
    rs: (n) => new RegExp(`^\\s*pub const ${n}\\s*:\\s*u(?:8|16|32|64)\\s*=\\s*(\\d[\\d_]*)\\s*;`, "m"),
    sol: (n) => new RegExp(`^\\s*uint(?:8|16|32|64|256)\\s+(?:public|internal|private)\\s+constant\\s+${n}\\s*=\\s*(\\d[\\d_]*)\\s*;`, "m"),
  };
  const declaredConst = (src, lang, name, where) => {
    const m = src.match(DECL_RE[lang](name));
    if (!m) throw new Error(`§8d: no ${lang} declaration of ${name} in ${where}`);
    return Number(m[1].replace(/_/g, ""));
  };
  const VENUES = {};
  for (const [key, s] of Object.entries(FEE_SOURCES)) {
    // The EVM venues alias the library's literals (`X = SigmaFeeSplit.X`);
    // resolved so the declaration this parser anchors on is the library's.
    const src = s.lang === "sol" ? resolveSolLibAliases(read(s.file)) : read(s.file);
    const raw = {};
    for (const [role, name] of Object.entries(s.names)) raw[role] = declaredConst(src, s.lang, name, s.file);
    // A venue with no slice constant (both EVM contracts since the pivot) has
    // slice 0 and net === gross — and the gate ASSERTS the absence, so a
    // REFERRAL_FEE_BPS quietly re-declared there is caught rather than read.
    if (!("slice" in s.names)) {
      check(!DECL_RE[s.lang]("REFERRAL_FEE_BPS").test(src), `${key}: declares NO REFERRAL_FEE_BPS — the team share is a per-launch ratio of the gross leg, not a constant (fee-split pivot)`);
      raw.slice = 0;
    }
    const gross = s.declaredAs === "gross" ? raw.creator : raw.creator + raw.slice;
    VENUES[key] = { key, chain: s.chain, declaredAs: s.declaredAs, from: s.file,
      total: raw.total, gross, net: gross - raw.slice, slice: raw.slice, lp: raw.lp, sigma: raw.sigma };
  }
  // sigma-dex declares two further tiers, and they are declared constants like
  // any other. LARGE is past the $15M cliff; TIER2 is the permissionless
  // creatorless pool — a venue that genuinely folds the slice to house because
  // `creator == Pubkey::default()` and there is nobody to return it to.
  const dexConstSrc = read(FEE_SOURCES["solana-amm"].file);
  const MAX_FEE_BPS = declaredConst(dexConstSrc, "rs", "MAX_FEE_BPS", FEE_SOURCES["solana-amm"].file);
  for (const [key, p] of [["solana-large", "LARGE_"], ["solana-tier2", "TIER2_"]]) {
    const g = (n) => declaredConst(dexConstSrc, "rs", `${p}${n}`, FEE_SOURCES["solana-amm"].file);
    const slice = g("REFERRAL_FEE_BPS"), net = g("CREATOR_FEE_BPS");
    VENUES[key] = { key, chain: "solana", declaredAs: "net", from: FEE_SOURCES["solana-amm"].file,
      total: g("FEE_BPS"), gross: net + slice, net, slice, lp: g("LP_FEE_BPS"), sigma: g("HOUSE_FEE_BPS") };
  }

  // ⚠️ THE PARSE IS PINNED BEFORE IT IS TRUSTED. A reconciliation is only as
  // good as the numbers it reconciles against, and a silently mis-parsed
  // constant would make every surface "agree" with nonsense — a gate that
  // cannot fail. So the declared set has to satisfy the model's own identities
  // first, stated as checks rather than assumed.
  for (const v of Object.values(VENUES)) {
    check(
      v.gross + v.lp + v.sigma === v.total,
      `${v.key}: creator(gross ${v.gross}) + lp ${v.lp} + sigma ${v.sigma} === total ${v.total}, parsed from ${v.from}`
    );
  }
  for (const v of Object.values(VENUES)) {
    if (v.key === "solana-tier2") continue; // creatorless: the slice IS the whole leg
    check(
      v.slice >= 0 && v.slice < v.gross && v.net === v.gross - v.slice,
      `${v.key}: the slice ${v.slice} sits strictly INSIDE the creator's ${v.gross} (net ${v.net}) — never beside Sigma's ${v.sigma}`
    );
  }
  // ⚠️ AND THE TWO VENUES ON EACH CHAIN MUST AGREE WITH EACH OTHER, which is a
  // real pin and not bookkeeping: D8's whole point is that a team wallet set on
  // the curve SURVIVES GRADUATION, and it cannot survive into a pool that
  // splits the fee differently. Changing SigmaPool's HOUSE_FEE_BPS without
  // changing SigmaBondingCurve's TREASURY_FEE_BPS turns this red.
  for (const chain of ["solana", "evm"]) {
    const [a, b] = [`${chain}-curve`, `${chain}-amm`].map((k) => VENUES[k]);
    check(
      a.total === b.total && a.gross === b.gross && a.slice === b.slice && a.lp === b.lp && a.sigma === b.sigma,
      `${chain}: curve and AMM declare the SAME split — ${a.total} total, creator ${a.gross} (slice ${a.slice}), lp ${a.lp}, Sigma ${a.sigma} — so a team wallet survives graduation into the same arithmetic`
    );
  }
  // The settled model, restated FROM the parse rather than beside it. Sigma's
  // leg is a constant per chain; the LEGACY fixed slice survives only on
  // Solana (deployed — every pre-pivot market still pays it), and the EVM
  // venues declare none: a split launch's team share is a ratio of the gross
  // leg on EVERY venue, which is the arithmetic reason no share can reach
  // Sigma — the leg it is carved from never includes Sigma's.
  check(
    VENUES["solana-curve"].sigma === VENUES["solana-amm"].sigma &&
      VENUES["evm-curve"].sigma === VENUES["evm-amm"].sigma &&
      VENUES["solana-curve"].slice === VENUES["solana-amm"].slice &&
      VENUES["evm-curve"].slice === 0 && VENUES["evm-amm"].slice === 0,
    `and Sigma's leg is a CONSTANT per chain (${VENUES["solana-curve"].sigma} Solana / ${VENUES["evm-curve"].sigma} EVM); Solana's legacy slice is ${VENUES["solana-curve"].slice} bps on both its venues and the EVM venues declare none — the split divides the gross leg everywhere`
  );

  /** Every figure a venue legally states for a role. The creator admits BOTH
   *  encodings because both are published: the tier table quotes the gross
   *  (what a creator is offered), the contracts declare the net. */
  const legalRole = (chain, role) => {
    const out = new Set();
    for (const v of Object.values(VENUES)) {
      if (chain && v.chain !== chain) continue;
      if (role === "creator") { out.add(v.gross); out.add(v.net); } else out.add(v[role]);
    }
    return out;
  };
  /** Does a stated split equal SOME declared venue under SOME encoding? */
  const reconciles = (stated) => {
    const hits = [];
    for (const v of Object.values(VENUES))
      for (const enc of ["gross", "net"]) {
        const want = { creator: enc === "gross" ? v.gross : v.net, slice: v.slice, lp: v.lp, sigma: v.sigma, total: v.total };
        if (stated.every(([r, bps]) => want[r] === bps)) hits.push(`${v.key}:${enc}`);
      }
    return hits;
  };

  // ── B. THE CORPUS ─────────────────────────────────────────────────────
  // ⚠️ src/ + scripts/ + schema.prisma, AND `contracts/`, `programs/` AND
  // `test*/` ARE DELIBERATELY OUT OF IT — stated here rather than left to be
  // inferred from the walk, because an unstated boundary reads as coverage.
  // The two known live hits in those trees (SigmaBigRed.sol's inverted
  // address(0) note and sigma-launchpad/state.rs's `protocol_fee_reserve`
  // docblock) are being repaired in this same pass by the stale-comment
  // sweeper; widening the corpus is the right next move once they land, and it
  // was not done here because a gate that is red on arrival gets disabled.
  //
  // ⚠️ AND THIS FILE IS EXCLUDED FROM ITS OWN CORPUS, which is not a loophole.
  // The MUST_CATCH probes below quote every defect VERBATIM — that is what
  // makes them proof rather than hand-tuned strings — so scanning this file
  // flags its own evidence. The probes are what hold this file to the rule.
  const walkFold = (dir, out = []) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walkFold(rel, out);
      else if (/\.(ts|tsx|mjs)$/.test(e.name)) out.push(rel);
    }
    return out;
  };
  const SELF = "scripts/verify-usd-surfaces.mjs";
  const foldFiles = [...walkFold("src"), ...walkFold("scripts"), "prisma/schema.prisma"].filter((f) => f !== SELF);

  // ⚠️ FLATTENED OVER THE FILE, NOT LINE BY LINE — the lesson the previous
  // version paid for and this one keeps. Scanning lines MISSED THREE OF THE
  // SEVEN DEFECTS it was built from: programs.ts, treasury/report.ts and
  // marketDecode.ts each wrapped the offending clause across a `*`-prefixed
  // line break, so no single line held both the subject and its destination.
  //
  // ⚠️ AND THE FIGURE NORMALISATION HAPPENS PER LINE, INSIDE the flatten, so
  // the char-offset → line map is built from the text that is actually
  // searched. Normalising afterwards (the first attempt) shifted every offset
  // past the first rewritten percentage and produced NINE false positives in
  // fees.ts alone, each one a figure on line N paired with a docblock about a
  // different role on line N+1.
  //
  // Every fee figure is rewritten to one canonical integer-bps token ⟪N⟫:
  // `0.60%`, `60 bps` and the bare `0.60 house` of a split list all become
  // ⟪60⟫. That makes the arithmetic comparable without caring how a surface
  // chose to spell it, and it leaves `.` free to mean end-of-sentence instead
  // of decimal point.
  const ROLE_WORDS = "creators?|referral|team[- ]wallet|LP|liquidity|house|treasury|Sigma|platform|totalBps|total";
  const toBps = (whole, frac) => Math.round(Number(frac === undefined ? whole : `${whole}.${frac}`) * 100);
  const normFee = (s) =>
    s
      .replace(/(\d+)\.(\d{1,2})\s*%/g, (_, a, b) => `⟪${toBps(a, b)}⟫`)
      .replace(/(?<![.\d⟫])(\d{1,3})\s*%/g, (_, a) => `⟪${Number(a) * 100}⟫`)
      .replace(/(\d{1,4})\s*bps\b/gi, (_, a) => `⟪${Number(a)}⟫`)
      .replace(new RegExp(`\\b(\\d)\\.(\\d{2})\\b(?=\\s*(?:${ROLE_WORDS})\\b)`, "g"), (_, a, b) => `⟪${toBps(a, b)}⟫`)
      .replace(new RegExp(`\\b(${ROLE_WORDS})\\s*:\\s*(\\d{1,3})\\b`, "gi"), (_, r, n) => `${r}: ⟪${Number(n)}⟫`);
  const flattenFee = (raw) => {
    let text = "";
    const at = [];
    raw.split("\n").forEach((l, i) => {
      const body = normFee(l.replace(/^\s*(\/\/+|\/\*+|\*+\/?|#)\s?/, "").replace(/\s+/g, " ").trim());
      if (!body) return;
      for (let k = 0; k < body.length + 1; k++) at.push(i + 1);
      text += body + " ";
    });
    return { text, lineAt: (o) => at[Math.min(Math.max(0, o), at.length - 1)] ?? 0 };
  };

  // `Sigma` is the company and is always capitalised; lowercase `sigma` is the
  // standard-deviation variable in TradeViewV2 and parimutuel.ts, and treating
  // it as a fee role put a volatility reading into the fee model.
  const ROLE_RE = new RegExp(`\\b(creators?|referral|team[- ]wallet|LP|liquidity|house|treasury|Sigma|platform|totalBps|total)\\b`, "g");
  const roleOf = (w) => {
    if (w === "total" || w === "totalBps") return "total";
    const s = w.toLowerCase();
    if (s.startsWith("creator")) return "creator";
    if (s === "referral" || s.includes("team")) return "slice";
    if (s === "lp" || s.startsWith("liquid")) return "lp";
    if (/house|treasury|platform/.test(s) || w === "Sigma") return "sigma";
    return null;
  };

  // ── C. THE EXEMPTIONS, ALL SCOPED TO THE MATCHED CLAUSE OR ITS SENTENCE ──
  // ⚠️ NO EXEMPTION GETS A CHARACTER WINDOW. The previous version's creatorless
  // test ran against ±700 symmetric characters and laundered a live false claim
  // (measured above); its net-constant and sub-rent tests ran against ±420/240
  // and excused two more. A marker earns its exemption only where it can
  // actually be read as qualifying the claim: inside the clause, or inside the
  // sentence that makes it.
  const sentenceOf = (text, i) =>
    text.slice(0, i).split(/(?<=[.;])\s/).slice(-1)[0] +
    (() => {
      const rest = text.slice(i);
      const stop = rest.search(/[.;]\s/);
      return stop === -1 ? rest.slice(0, 240) : rest.slice(0, stop + 1);
    })();
  const HISTORICAL_RE =
    /⚠️|used to|no longer|retired|superseded|this said|this read\b|that was the|it was the|had been|pre-§1\.6|before this pass|previously|the defect|the old \w+|the retired|came to be|was the model|\bread \d|under that (shape|encoding)|until a referral programme|\bstale\b|\bWAS:|overstated|understated|\bwrong\b|double-counts|model\) presents|actually receives today|once referrals ship|rendered "/i;
  // CREATORLESS VENUES ARE THE LEGITIMATE EXCEPTION and must never be "fixed":
  // `nonplatform_*`, cross-chain, and sigma-dex's permissionless Tier 2 where
  // `creator == Pubkey::default()` genuinely fold the slice to house, because
  // there is nobody to return it to. Scoped to the SENTENCE now, which is the
  // whole point: `nonplatform_evm: { … }` names its venue inside the clause
  // that states its split, so the honest case needs no window at all — and the
  // dishonest case no longer gets one.
  const CREATORLESS_RE =
    /nonplatform|permissionless|Pubkey::default|Tier ?2|no creator\b|creatorless|someone else's pair|did not launch|never launched|cross[- ]chain|cross_chain|routing someone/i;
  const OTHER_MECH_RE = /sub-rent|rent_min|rent-exempt|fold_sub_rent|unfunded|rent floor|rent-exemption|rent failure/i;
  const NEGATED_RE = /\b(not|never|n't|cannot|must not|does not|did not|no longer|neither|none|nowhere)\b/i;
  // A clause naming the CREATOR as the destination is the settled model and must
  // not fire. Checked on the matched text itself, never a window: badges.ts's
  // "carves them OUT OF THE CREATOR, so the house leg is the honest 60" names
  // it inside the clause, while treasury/report.ts's "the treasury receives the
  // referral slice" was once excused by a correct clause that merely FOLLOWED
  // it. A correct statement beside a wrong one does not make the wrong one
  // right.
  const CREATOR_DEST_RE =
    /out of (the )?creator|creator'?s? (own )?leg|with the creator|to the creator|creator keeps|keeps? (the|their) (whole|full)|back (in)?to the creator|inside (the )?creator|part of (the )?creator/i;
  const exemptBy = (sent) =>
    HISTORICAL_RE.test(sent) ? "historical"
      : CREATORLESS_RE.test(sent) ? "creatorless"
        : OTHER_MECH_RE.test(sent) ? "mechanism"
          : null;

  // ── D. THE THREE ENGINES ──────────────────────────────────────────────
  const TRADE_CTX =
    /trade fee|trading fee|swap fee|bonding|curve|graduat|\bDEX\b|\bAMM\b|totalBps|FEE_BPS|fee split|FeeTier|fee tier|per[- ]trade|screener|launch/i;
  const CHAIN_SOL = /\bsolana\b|\bSOL\b|sigma-dex|sigma_dex|launchpad|Pubkey|lamport/i;
  const CHAIN_EVM = /\bEVM\b|\bBase\b|\bBNB\b|HyperEVM|Robinhood|SigmaPool|SigmaBondingCurve|\bETH\b|address\(0\)/i;
  // ENGINE 3's pattern. The slice noun must be DETERMINED (`the referral
  // slice`, `that team wallet`, `the 0.10% leg`) or be a figure itself — a bare
  // role word with no determiner is an identifier, a column header or an
  // assertion label, not the subject of a sentence, and treating it as one put
  // `{ referral, house }` object literals and `STD.referral` property accesses
  // into the violation list.
  //
  // ⚠️ AND THE DESTINATION IS INTRODUCED BY A PREPOSITION, NOT BY A VERB. That
  // is the whole repair: `to`, `into`, `in`, `under`, `as`, `part of` are a
  // CLOSED class, so the twelve phrasings that beat the old list — sends/pays/
  // transfers/assigns/awards/allocates/books/attributes/becomes/ends up/
  // accrues/folds — are all caught by the same four characters, and so is the
  // thirteenth verb nobody has written yet.
  // ⚠️ THE LEADING `\b` BELONGS INSIDE EACH ALTERNATIVE, NOT IN FRONT OF THE
  // GROUP. With it outside, the `⟪N⟫` alternative could never match — `⟪` is
  // not a word character, so there is no boundary between the preceding space
  // and it — and the referral-program-check probe ("the 10 bps folds into
  // house") went silently blind. Caught by that probe, which is what it is for.
  // ⚠️ THE FIGURE FORM OF THE SLICE IS THE DECLARED SLICE, NOT ANY NUMBER.
  // "the 10 bps folds into house" names the slice by its size, so the figure
  // has to be allowed as a slice noun — but allowing ANY figure made
  // "25% to treasury" in SuperChatAnalytics and "routing 1.40%" in
  // forge-test.mjs read as retired-fold claims. The permitted figures come
  // from the constants, like everything else here.
  const SLICE_BPS = [...new Set(Object.values(VENUES).map((v) => v.slice))].filter(Boolean).sort((a, b) => a - b);
  const DET = "(?:the|its|that|this|a|an)\\s+(?:(?:\\w+|⟪\\d{1,4}⟫)\\s+){0,2}?";
  const SLICE_NP = `(?:\\b${DET}(?:referral|slice|team[- ]wallet)\\b|⟪(?:${SLICE_BPS.join("|")})⟫)`;
  const SIGMA_NP = "house|treasury";
  // `out of` and `from` are here because the claim can run the other way and
  // still be the same error: harness-bigred-latch said the slice was "CARVED
  // OUT of the house cut", which asserts Sigma funds it just as plainly as
  // routing it there does.
  const PREP = "to|into|in|inside|under|within|as|toward|towards|part of|onto|out of|from";
  const FOLD_RE = [
    // slice → … → PREPOSITION → house. The gap may not contain `creator`: the
    // relation must be governed by HOUSE, not by a creator mentioned in between.
    new RegExp(`${SLICE_NP}(?:(?!\\bcreator)[^.;])\{0,64\}?\\b(?:${PREP})\\s+(?:the\\s+|its\\s+|Sigma's\\s+|that\\s+)?(?:${SIGMA_NP})\\b`, "i"),
    // ⚠️ AND THE REVERSED WORD ORDER — "the treasury receives the referral
    // slice" says exactly what "the referral slice goes to the treasury" says,
    // and a subject→destination pattern cannot see it. Measured: it cleared the
    // previous gate while every other shape was caught. Reversed, the house is
    // the SUBJECT and no preposition introduces the slice, so this one direction
    // still names verbs — stated plainly rather than hidden, and backed by
    // engines 1 and 2, which do not care about the verb at all.
    new RegExp(`\\b(?:${SIGMA_NP})\\b(?:(?!creator)[^.;])\{0,60\}?\\b(folds? in|absorbs?|absorbed|enriched by|receives?|received|takes?|taken|collects?|collected|keeps?|kept|picks? up|is credited|gets?)\\b(?:(?!creator)[^.;])\{0,60\}?${SLICE_NP}`, "i"),
    // the four-leg PAIR — Sigma booking the slice under a second name, which is
    // how the model was stated before it was ever stated as a fold. `leg(s)`
    // is required so the arithmetic `house + referral` of a test's own
    // expectation is not read as a sentence about where money goes.
    /\b(referral|house|treasury) ?(\+|and|plus) ?(referral|house|treasury) legs?\b/i,
  ];

  /** One pass over one flattened file (or one probe). Returns every violation,
   *  so the probes at the bottom exercise exactly the code the corpus does. */
  const scanFees = (text, lineAt, label, tally) => {
    const out = [];
    const bump = (k) => { if (tally) tally[k] = (tally[k] ?? 0) + 1; };

    // ─ figure/role pairing ─
    const roles = [...text.matchAll(ROLE_RE)]
      .map((m) => ({ i: m.index, len: m[0].length, role: roleOf(m[0]) }))
      .filter((r) => r.role);
    const figs = [...text.matchAll(/⟪(\d{1,4})⟫/g)].map((m) => ({ i: m.index, len: m[0].length, bps: Number(m[1]) }));
    const pairs = [];
    for (const fg of figs) {
      if (fg.bps > MAX_FEE_BPS) continue; // above the programs' own safety cap it is not a fee split
      // `… / 20 LP / 60 house = 130` — a figure introduced by an equals sign or
      // an arrow is the SUM of the legs before it, not the last leg's own
      // number. Decided by the character, not by a word; without this rule the
      // total was read as a fifth house leg four times in fees.ts.
      if (/[=→]\s*$/.test(text.slice(Math.max(0, fg.i - 6), fg.i))) { pairs.push({ at: fg.i, bps: fg.bps, role: "total" }); continue; }
      // `the 1.30% bonding-curve trade fee`, `the 130 total` — a figure the
      // text itself names as the TOTAL is the total, whatever role word happens
      // to sit beside it. Without this, programs.ts's "the platform's share of
      // the 1.30% bonding-curve trade fee" read 130 as Sigma's leg.
      // The cue may not cross a brace: `lp: 20 }, dex_standard: { total: 130`
      // put the NEXT tier's `total` in reach of this tier's LP leg and read 20
      // as a second total.
      const ahead = text.slice(fg.i + fg.len, fg.i + fg.len + 26);
      if (/^[^.;{}⟪⟫]*\b(total|trade fee|trading fee|swap fee)\b/i.test(ahead)) { pairs.push({ at: fg.i, bps: fg.bps, role: "total" }); continue; }
      // the NEAREST role word, same source line, with no other figure and no
      // sentence break between. In `50 creator · 20 LP · 60 house` that pairs
      // each figure with its own leg instead of the next one along.
      //
      // ⚠️ THE GAP RULE IS TWO RULES, AND BOTH WERE MEASURED. List punctuation
      // only (`≤20 chars, ≤2 words`) is what keeps `0.70% on Robinhood) with
      // Sigma's Platform fee` from reading 70 as SIGMA's leg when it is the
      // CREATOR's — a false positive the single-rule version produced. But it
      // also made `Sigma's trade-fee leg is 0.70%` invisible, which is the
      // plainest possible statement of the retired fold, so a gap is ALSO
      // accepted when it carries the role's own head noun (`leg`, `cut`,
      // `share`, `fee`, `rate`, `take`) — a closed set of nouns naming the
      // thing the figure measures, not an open set of verbs doing something
      // to it.
      let best = null, bestD = Infinity;
      for (const r of roles) {
        const after = r.i >= fg.i + fg.len;
        const d = after ? r.i - (fg.i + fg.len) : fg.i - (r.i + r.len);
        if (d < 0 || d > 30 || d >= bestD) continue;
        if (lineAt(r.i) !== lineAt(fg.i)) continue;
        const gap = after ? text.slice(fg.i + fg.len, r.i) : text.slice(r.i + r.len, fg.i);
        if (/[.;⟪⟫]/.test(gap)) continue;
        const words = (gap.match(/[A-Za-z]+/g) ?? []).length;
        const headNoun = /\b(legs?|cuts?|shares?|fees?|rate|takes?)\b/i.test(gap);
        if (!(words <= 2 && d <= 20) && !(headNoun && d <= 30)) continue;
        best = r; bestD = d;
      }
      if (best) pairs.push({ at: fg.i, bps: fg.bps, role: best.role });
    }
    // ENUMERATION RUNS. A `{`, `}`, `*/` or sentence end ENDS a run: a split
    // enumeration never crosses one, and merging two adjacent tier rows into
    // one "claim" invents a contradiction that neither row states.
    const runs = [];
    for (const p of pairs) {
      const last = runs[runs.length - 1];
      const prev = last?.[last.length - 1];
      if (prev && p.at - prev.at <= 48 && !/[{}.;]|\*\//.test(text.slice(prev.at, p.at))) last.push(p);
      else runs.push([p]);
    }

    for (const run of runs) {
      const sent = sentenceOf(text, run[0].at);
      const why = exemptBy(sent);
      const legs = run.filter((p) => p.role !== "total");
      const seen = new Map();
      let conflict = false;
      for (const p of legs) {
        if (seen.has(p.role) && seen.get(p.role) !== p.bps) conflict = true;
        seen.set(p.role, p.bps);
      }
      // ── ENGINE 1: a STATED SPLIT must equal a DECLARED split ──
      if (seen.size >= 3) {
        if (why) { bump(why); continue; }
        bump("splits");
        const stated = [...seen];
        const totals = run.filter((p) => p.role === "total").map((p) => p.bps);
        const hits = reconciles(stated);
        const totalOk = totals.every((t) => Object.values(VENUES).some((v) => v.total === t));
        if (!hits.length || conflict || !totalOk)
          out.push(
            `${label}:${lineAt(run[0].at)} SPLIT {${stated.map(([r, b]) => `${r} ${b}`).join(" / ")}}` +
              `${totals.length ? ` total ${totals.join(",")}` : ""}${conflict ? " (self-contradictory)" : ""}` +
              ` matches NO declared venue → "${sent.replace(/\s+/g, " ").slice(0, 120)}"`
          );
        continue;
      }
      // ── ENGINE 2: a LONE SIGMA FIGURE must be one its venue declares ──
      for (const p of run) {
        if (p.role !== "sigma" || !TRADE_CTX.test(sent)) continue;
        if (why) { bump(why); continue; }
        bump("sigmaLegs");
        let a = p.at, b = p.at;
        while (a > 0 && lineAt(a - 1) === lineAt(p.at)) a -= 1;
        while (b < text.length && lineAt(b + 1) === lineAt(p.at)) b += 1;
        const ln = text.slice(a, b + 1); // the chain is read from the SAME LINE or not at all
        const chain = CHAIN_SOL.test(ln) && !CHAIN_EVM.test(ln) ? "solana"
          : CHAIN_EVM.test(ln) && !CHAIN_SOL.test(ln) ? "evm" : null;
        if (!legalRole(chain, "sigma").has(p.bps))
          out.push(
            `${label}:${lineAt(p.at)} SIGMA LEG ${p.bps} bps${chain ? ` on ${chain}` : ""} is not declared ` +
              `(${[...legalRole(chain, "sigma")].sort((x, y) => x - y).join("/")}) → "${sent.replace(/\s+/g, " ").slice(0, 120)}"`
          );
      }
    }

    // ── ENGINE 3: a figureless slice→house DESTINATION claim ──
    // ⚠️ THE PREVIOUS VERSION'S `isArithmetic` EXEMPTION IS GONE, DELIBERATELY,
    // AND ITS JOB IS DONE BY A STRONGER RULE. It looked at the characters on
    // either side of a match to tell `creator + referral + treasury !== fee` —
    // a conservation assertion over four locals — from a sentence claiming
    // Sigma takes the slice. Requiring the noun `leg(s)` in the four-leg pair
    // pattern decides the same thing structurally: an addition has no legs.
    // Measured after the change: the character test fired ZERO times across
    // 1426 files, so keeping it would have left an unexercised branch in a file
    // whose own doctrine is that an exemption must be proven live.
    for (const re of FOLD_RE) {
      for (const m of text.matchAll(new RegExp(re.source, re.flags + "g"))) {
        const sent = sentenceOf(text, m.index);
        // the negation scope: this sentence up to the END OF THE MATCH, and no
        // further. A repair puts its negation inside or before the routing
        // clause ("folds it into the CREATOR's leg, NOT into the House");
        // marketDecode's "HELD rather than paid out" — a real defect — was once
        // excused by the words that FOLLOWED it.
        const upToMatch = text.slice(0, m.index).split(/(?<=[.;])\s/).slice(-1)[0] + m[0];
        const why = exemptBy(sent);
        if (why) { bump(why); continue; }
        if (NEGATED_RE.test(upToMatch) || CREATOR_DEST_RE.test(m[0])) { bump("settled"); continue; }
        out.push(`${label}:${lineAt(m.index)} DESTINATION → "${m[0].replace(/\s+/g, " ").slice(0, 110)}"`);
      }
    }
    return out;
  };

  const tally = {};
  const bare = [];
  for (const f of foldFiles) {
    const { text, lineAt } = flattenFee(read(f));
    bare.push(...scanFees(text, lineAt, f, tally));
  }
  check(
    bare.length === 0,
    `every stated fee figure reconciles with the four constants files (${foldFiles.length} file(s) scanned; ` +
      `${tally.splits ?? 0} stated split(s) and ${tally.sigmaLegs ?? 0} Sigma-leg figure(s) reconciled; ` +
      `${tally.historical ?? 0} historical note(s), ${tally.creatorless ?? 0} creatorless venue(s), ` +
      `${tally.mechanism ?? 0} sub-rent fold(s), ` +
      `${tally.settled ?? 0} negated-or-creator-destination statement(s))`,
    bare.join("\n        ")
  );
  // ⚠️ NON-VACUITY, IN THE FORM THIS FILE HAS LEARNED TO DEMAND. A violation
  // count of zero cannot tell a clean corpus from a pattern that has stopped
  // matching — a moved directory, a renamed extension, a regex that no longer
  // compiles the way it did. The corpus must be big and the reconciled counts
  // must be non-trivial, because the repo's tier tables and historical notes
  // GUARANTEE both kinds of hit exist.
  check(foldFiles.length >= 200, `and the corpus is real — ${foldFiles.length} file(s), floor 200`);
  check(
    (tally.splits ?? 0) >= 10,
    `and it is actually reconciling stated splits (${tally.splits ?? 0}, floor 10)`,
    "zero or few means the figure normaliser or the role pairing has stopped matching, not that the repo states no splits"
  );
  check(
    (tally.historical ?? 0) >= 15,
    `and it is still finding the repo's own retired-model notes (${tally.historical ?? 0}, floor 15)`
  );

  // ⚠️ DETECTION POWER, PROVEN AT THE GENUINE ARTICLE. Each probe is a real
  // sentence a verification round removed, verbatim, with its real surrounding
  // lines — so these are not hand-tuned strings that happen to match, they are
  // the defects. Any probe that stops firing means the gate has gone blind to
  // the shape it was built for.
  const MUST_CATCH = [
    {
      what: "programs.ts — the four-leg split stated as current fact (clause wrapped across a line break)",
      src: `/** Platform treasury — receives the 10% Sigma Presale graduation cut and\n *  the platform's share of the 1.30% bonding-curve trade fee. The split is\n *  0.50 creator / 0.10 referral / 0.20 LP / 0.50 treasury, and the referral\n *  leg is held in the treasury until the referral programme ships, so the\n *  treasury currently receives 0.60%. See src/lib/launchpad/fees.ts.`,
    },
    {
      what: "referralCore.ts — the null branch said the swap folds the slice to House",
      src: ` *   2. else the signup referrer, if non-self and payable;\n *   3. else null → the on-chain swap folds the referral slice to House.\n * A present-but-unpayable ?ref= referrer falls THROUGH to the signup referrer.`,
    },
    {
      what: "useSigmaDex.ts — a self-referral said to enrich Sigma",
      src: `      // Self-referral folds the referral slice to House on-chain (the program\n      // checks referrer == user), but don't rely on that — pass null.`,
    },
    {
      what: "treasury/report.ts — Sigma's leg made a function of attribution",
      src: ` * SigmaPool._routeFee credits claimable on every swap —\n * 0.30% of a 1.30% fee, or 0.40% when an unreferred trade folds the referral\n * leg back into house — and the reader looked only at the curve.`,
    },
    {
      what: "marketDecode.ts — the held reserve described as referral + treasury",
      src: `  /** Referral + treasury legs accrued across bonding (lamports), HELD rather\n   *  than paid out. Released to the treasury at graduation. */`,
    },
    {
      what: "referral-program-check.ts — the gate assertion that was verify:all's one red check",
      src: `ok(\n  "under, UNREFERRED: the 10 bps folds into house (60 to 70)",\n  belowNoRef.recipients.referral === 0 && belowNoRef.recipients.house === 70\n);`,
    },
    {
      what: "harness-bigred-latch.mjs — the slice said to be carved out of the HOUSE cut",
      src: `// Every trade below names NO referrer. The referral leg is CARVED OUT of the\n// house cut rather than added on top, and a zero-address referrer folds it back\n// into that house cut — so these calls still move the same 130 bps total.`,
    },
    {
      what: "sigma-indexer.ts — a zero referral_fee read as Sigma taking the slice",
      src: `  // One tx fetch covers every swap in the tx — only paid when at least\n  // one event actually routed a referral slice (referral_fee == 0 means\n  // the share folded into the House and referrerAddress is null by rule).`,
    },
    // ── THE TWELVE PHRASINGS THAT BEAT THE PREVIOUS VERSION ──
    // ⚠️ THESE ARE THE MEASUREMENT, KEPT AS A TEST. Eleven of them passed the
    // verb-list gate. They carry NO FIGURE on purpose, so only engine 3 can
    // catch them — if a future edit narrows the preposition set or drops the
    // determined-noun form, eleven of these go green and the regression is
    // announced here instead of being discovered by the next round.
    ...[
      "folds", "sends", "pays", "transfers", "assigns", "awards",
      "allocates", "books", "attributes", "accrues",
    ].map((verb) => ({
      what: `the retired fold phrased with "${verb}" — one of the twelve that beat the verb list`,
      src: `// An unreferred swap ${verb} the referral slice to the house leg.`,
    })),
    {
      what: `the retired fold phrased with "becomes" — a copula, not a transfer verb`,
      src: `// On an unreferred swap the referral slice becomes part of the house leg.`,
    },
    {
      what: `the retired fold phrased with "ends up" — a phrasal verb`,
      src: `// On an unreferred swap the referral slice ends up in the house leg.`,
    },
    // ── WRONG FIGURES, CAUGHT WITHOUT ANY DESTINATION WORDING AT ALL ──
    {
      what: "a wrong Sigma leg stated as a bare figure (Solana's house is 60, never 70)",
      src: `// On the Solana bonding curve Sigma's trade-fee leg is 0.70%.`,
    },
    {
      what: "a wrong Sigma leg on the EVM pool (SigmaPool declares HOUSE_FEE_BPS 40)",
      src: `// On the Robinhood AMM the house swap-fee leg is 0.50%.`,
    },
    {
      what: "the retired four-leg split as a tier table row — right total, wrong legs",
      src: `  dex_standard: {\n    totalBps: 130,\n    split: { creator: 40, referral: 10, house: 70, lp: 20 },\n  },`,
    },
    {
      what: "the pre-§1.6 four-leg split — the right total, the wrong division",
      src: `  // Bonding curve: split: { creator: 50, referral: 10, house: 50, lp: 20 }.`,
    },
  ];
  const probeFees = (src, label = "probe") => {
    const { text, lineAt } = flattenFee(src);
    return scanFees(text, lineAt, label, null);
  };
  const blind = MUST_CATCH.filter((c) => probeFees(c.src).length === 0);
  check(
    blind.length === 0,
    `and it FIRES on all ${MUST_CATCH.length} known defects — 8 removed verbatim, the 12 phrasings that beat the verb list, and 4 wrong figures stated with no destination wording at all`,
    blind.map((c) => `BLIND TO: ${c.what}`).join("\n        ")
  );

  // ⚠️ AND IT MUST NOT FIRE ON THE REPAIRS, or the gate is noise and noise is
  // what gets a check deleted. Each of these must pass for a DIFFERENT reason —
  // a ⚠️ history note, a negation, a creatorless venue, the sub-rent fold, and
  // (the new ones) a correct split in either encoding and a correct sentence
  // using one of the twelve verbs — so every exemption is proven live rather
  // than assumed.
  const MUST_NOT_CATCH = [
    {
      why: "a ⚠️ note recording the retired model (the repo's house style)",
      src: ` *  ⚠️ THIS STATED THE RETIRED FOUR-LEG MODEL AS CURRENT FACT: "the referral\n *  leg is held in the treasury until the referral programme ships". §1.6\n *  retired it; the slice is the creator's now.`,
    },
    {
      why: "a negated assertion of the settled model — the FIX, not the defect",
      src: `  // Null when referral_fee == 0, in which case the program folds the slice\n  // into the CREATOR's leg, NOT into the House.`,
    },
    {
      why: "the creatorless venue, where the fold is CORRECT and must not be 'fixed'",
      src: ` *  (omit for permissionless pools — its share folds to House, because a\n *  Tier 2 pool has creator == Pubkey::default() and so no creator to return\n *  it to)`,
    },
    {
      why: "the sub-rent fold — a different mechanism with a different cause",
      src: `  // fold_sub_rent_fees diverts the referral leg to House when crediting the\n  // recipient would leave it below rent_min, because a System credit below\n  // rent-exemption would fail the whole swap.`,
    },
    // ── THE SAME TWELVE VERBS, USED CORRECTLY ──
    // ⚠️ THIS IS THE OTHER HALF OF THE INVERSION. The point is not that these
    // verbs are now banned; it is that the VERB STOPPED MATTERING. Each of
    // these says the right thing with one of the words that beat the old gate,
    // and each must pass.
    ...["sends", "pays", "transfers", "assigns", "awards", "allocates", "books", "attributes", "accrues", "folds"].map((verb) => ({
      why: `"${verb}" used CORRECTLY — the same verb that beat the old gate, now irrelevant`,
      src: `// An unreferred swap ${verb} the referral slice to the creator's own leg.`,
    })),
    // ── CORRECT SPLITS, EVERY VENUE, BOTH ENCODINGS ──
    // ⚠️ THE TWO ENCODINGS ARE BOTH LEGAL AND BOTH MUST PASS. The launchpad
    // publishes the creator's leg GROSS, the contracts declare it NET; a
    // reconciliation that only understood one would call half the repo wrong.
    {
      why: "Solana, creator leg stated GROSS (the tier table's shape)",
      src: `  // Bonding curve, Solana: 0.50 creator / 0.10 referral / 0.20 LP / 0.60 treasury = 1.30%.`,
    },
    {
      why: "Solana, creator leg stated NET (sigma-dex's own shape)",
      src: `  const STD = { total: 130, creator: 40, referral: 10, house: 60, lp: 20 };`,
    },
    {
      // ⚠️ `referral: 0` since the fee-split pivot (2026-10-11): the EVM
      // contracts declare no fixed slice — the team share is a per-launch
      // ratio of the gross 70 — and the tier table says so.
      why: "EVM, creator leg stated GROSS (the tier table's shape)",
      src: `  dex_evm: {\n    totalBps: 130,\n    split: { creator: 70, referral: 0, house: 40, lp: 20 },\n  },`,
    },
    {
      // SigmaPool has no NET encoding any more — three legs, the creator's
      // GROSS 70 divided by the launch's split. The pool's own shape IS the
      // gross one, stated without a slice.
      why: "EVM, the pool's own three-leg declaration (no fixed slice)",
      src: `  // SigmaPool: 0.70 creator / 0.20 LP / 0.40 house = 1.30%.`,
    },
    {
      why: "past the $15M cliff, where the referral is a real 0",
      src: `  dex_large: {\n    totalBps: 30,\n    split: { creator: 5, referral: 0, house: 5, lp: 20 },\n  },`,
    },
    {
      why: "the creatorless Tier 2 pool, whose four legs really do include a house-bound slice",
      src: `  // Tier 2, permissionless: creator: 0, referral: 20, house: 50, lp: 0 — no\n  // creator to return the slice to.`,
    },
  ];
  const noisy = MUST_NOT_CATCH.filter((c) => probeFees(c.src).length > 0);
  check(
    noisy.length === 0,
    `and it stays SILENT on all ${MUST_NOT_CATCH.length} legitimate shapes — history, negation, creatorless venue, sub-rent fold, the ten verbs used correctly, and every declared split in both encodings`,
    noisy.map((c) => `FALSE POSITIVE on: ${c.why} → "${probeFees(c.src)[0]}"`).join("\n        ")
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
    // Was src/app/(app)/dashboard/page.tsx until main's 2026-10-09 move of the
    // creator-hub read into lib/dashboard/loadCreatorHub.ts (so /portfolio can
    // mount the same hub). The coercion moved with it, unchanged.
    "src/lib/dashboard/loadCreatorHub.ts",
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
