/**
 * verify-api-auth — every handler under src/app that writes asks who is
 * calling, before it writes anything.
 *
 * ── WHY ──
 * No middleware answers for an /api path (src/lib/supabase/middleware.ts): each
 * route asks for itself. This gate reads every route file, so that a new route
 * without the question does not get merged.
 *
 * ── WHAT IT CHECKS ──
 *   1. The guards, executed with a made-up session and made-up tokens:
 *      cronAuth's three and the shared test wallet's two.
 *   2. The reader itself, on small made-up routes: what it must take, and what
 *      it must not (a guard in a comment, one never waited for, one whose
 *      answer is dropped, one behind a condition, a write that comes first …).
 *   3. Every POST, PUT, PATCH and DELETE handler: a known guard is asked on the
 *      way in whatever the request says, a refusal leaves the handler, and no
 *      direct database write comes before it.
 *   4. The folders with a rule of their own, every method: cron/ asks
 *      isCronAuthorized, admin/ asks for an admin, internal/ for the internal
 *      key, perps/testnet/ for testnetAccess.ts's two.
 *   5. The short list below (BY_HAND): handlers anybody may call, and the few
 *      that check in a way the reader does not follow. Each says why, and what
 *      must stand in its source. An entry that is no longer needed fails.
 *   6. One copy: no route compares a bearer token by hand or reads the two
 *      tokens itself, and every route that uses cronAuth runs on Node.
 *
 * It does not know whether a row belongs to the caller: that is the route's
 * own question, and its own tests'.
 *
 * ── A NEW ROUTE FAILS HERE ──
 * Ask first (`requireUser()` in a try whose catch returns 401, as the others
 * do). A guard of a new kind goes into GUARDS, a route that is open by design
 * into BY_HAND with its reason and its rate limit.
 *
 * Reads files and calls the guards in this process. No server, no network, no
 * database.
 *   npx tsx scripts/verify-api-auth.ts      # or: npm run verify:api-auth
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import * as ts from "typescript";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");
const API = "src/app/api";
/** A route that isn't under it stands beside the page it belongs to. */
const APP = "src/app";

let passed = 0;
let failed = 0;
function check(ok: boolean, msg: string, detail = ""): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}
const section = (title: string) => console.log(`\n── ${title} ──`);

/* ── What counts as asking ───────────────────────────────────────────── */

/** How a guard turns the caller away: it throws, or it answers null, false, what to refuse
 *  with, `{ ok: false }` or a Response; "runs" does the refusing itself and runs the rest. */
type Turns = "throws" | "null" | "false" | "refusal" | "ok" | "response" | "runs";

const GUARDS: Record<string, Turns> = {
  "src/lib/auth#requireUser": "throws",
  "src/lib/admin#requireAdmin": "throws",
  "src/lib/auth#getCurrentUser": "null",
  "src/lib/auth#getAuthUser": "null",
  "src/lib/cronAuth#isCronAuthorized": "false",
  "src/lib/cronAuth#hasCronToken": "false",
  "src/lib/internalKey#internalKeyMatches": "false",
  // These ask one of the above themselves (checked in 3).
  "src/features/perps/server/testnetAccess#readRefused": "refusal",
  "src/features/perps/server/testnetAccess#sendRefused": "refusal",
  "src/lib/marketing/preLaunchServer#preLaunchAuth": "ok",
  "src/app/api/orders/_lib#orderRoute": "runs",
  "src/app/api/max/_lib#maxGate": "ok",
};
/** False for nobody, so `!isAdminUser(me)` turns away whoever `!me` would. */
const ADMIN_TESTS = new Set(["src/lib/admin#isAdminUser", "src/lib/admin#canViewGrindAddresses"]);

/** The handlers the reader cannot pass. Route and method → why that is right, and what its
 *  source (without comments) has to say. */
const BY_HAND: Record<string, { why: string; says: RegExp[] }> = {
  // Anybody may call these.
  "auth/signout POST": {
    why: "ends the caller's own session, whoever that is",
    says: [/await supabase\.auth\.signOut\(\);/],
  },
  "badges/by-handle POST": {
    why: "a read: public badges for a list of handles; limited per address",
    says: [/const gate = await rateLimit\(/, /if \(!gate\.ok\) return rateLimited\(/],
  },
  "csp-report POST": {
    why: "where browsers report a blocked resource; logs only, limited per address",
    says: [/const gate = await rateLimit\(/, /if \(!gate\.ok\) return noContent\(\);/],
  },
  "marketplace/collections/[key]/buy POST": {
    why: "?action=quote is a price for anybody, limited per address; ?action=execute asks",
    says: [/\? handleQuote\(req, key, raw\)\s*: handleExecute\(key, raw\)/, /const gate = await rateLimit\(`marketplace:buyquote:/],
  },
  "mint/quote POST": {
    why: "a read: what a mint costs, asked before anybody signs in; limited per address",
    says: [/const gate = await rateLimit\(/, /if \(!gate\.ok\) return rateLimited\(/],
  },
  "perps/read-failure POST": {
    why: "one log line about a read that failed in a browser; stores nothing, limited per address",
    says: [/const gate = await rateLimit\(/, /if \(!gate\.ok\) return done\(\);/],
  },
  "terminal/quote POST": {
    why: "a read: what a trade on a curve would give; limited per address",
    says: [/const gate = await rateLimit\(/, /if \(!gate\.ok\) return rateLimited\(/],
  },
  // A developer's machine only.
  "cue-card-review POST": {
    why: "edits a source file while developing; 404 in every build",
    says: [/export async function POST\(req: Request\) \{\s*if \(process\.env\.NODE_ENV !== "development"\) \{\s*return NextResponse\.json\(\{ error: "not found" \}, \{ status: 404 \}\);/],
  },
  // The sender proves itself: a signature, or a secret of its own.
  "launchpad/degen/webhook POST": {
    why: "the agent's shared secret",
    says: [/export async function POST\(req: Request\) \{\s*if \(!isAuthorized\(req\)\) \{\s*return /, /if \(!secret\) return false;/],
  },
  "livekit/webhook POST": {
    why: "LiveKit's signed body",
    says: [/evt = await receiver\.receive\(body, authHeader\);\s*\} catch \(err\) \{[\s\S]*?return NextResponse\.json\(\{ error: "INVALID_SIGNATURE" \}, \{ status: 401 \}\);/],
  },
  "webhooks/solana POST": {
    why: "the provider's shared secret",
    says: [/if \(!secret\) \{\s*return /, /if \(!signatureMatches\(sigHeader, secret\)\) \{\s*return /],
  },
  "webhooks/stripe POST": {
    why: "Stripe's signed body",
    says: [/event = stripe\.webhooks\.constructEvent\(rawBody, sig, secret\);\s*\} catch \(err\) \{[\s\S]*?return NextResponse\.json\(\{ error: "INVALID_SIGNATURE" \}, \{ status: 400 \}\);/],
  },
  // A token or an admin.
  "subscriptions/usdc/payment-failed POST": {
    why: "the watcher's own token (the scheduler's does not do), or an admin",
    says: [
      /const internalAuthed =\s*!!internalToken && bearerTokenMatches\(authHeader, internalToken\);/,
      /if \(!internalAuthed\) \{\s*const me = await getCurrentUser\(\);\s*if \(!me \|\| !isAdminUser\(me\)\) \{\s*return /,
    ],
  },
};
/** Of a handler listed above, the functions of its file that have to ask all the same. */
const STILL_ASKS: Record<string, string[]> = { "marketplace/collections/[key]/buy POST": ["handleExecute"] };

/* ── The reader ──────────────────────────────────────────────────────── */

const WRITING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const METHODS = new Set([...WRITING, "GET", "HEAD", "OPTIONS"]);
const DB_WRITE = /^(?:prisma|tx|db)\.(?:\w+\.(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)|\$transaction|\$executeRaw|\$executeRawUnsafe)$/;

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
const isFn = (n: ts.Node | undefined): n is Fn => !!n && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n));

/** One file: what it imports, its own functions, what it exports. */
interface File {
  sf: ts.SourceFile;
  imports: Map<string, string>;
  fns: Map<string, Fn>;
  exported: Map<string, ts.Node>;
}

/** `e` without its brackets, casts and, with `wait`, its await. */
function bare(e: ts.Expression, wait = false): ts.Expression {
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    else if (wait && ts.isAwaitExpression(e)) e = e.expression;
    else return e;
  }
}

function open(path: string, text: string): File {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const file: File = { sf, imports: new Map(), fns: new Map(), exported: new Map() };
  const from = (m: string) => (m.startsWith("@/") ? `src/${m.slice(2)}` : m.startsWith(".") ? posix.join(dirname(path), m) : m);
  const out = (s: ts.Statement) => ts.canHaveModifiers(s) && !!ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const named = s.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) for (const e of named.elements) file.imports.set(e.name.text, `${from(s.moduleSpecifier.text)}#${(e.propertyName ?? e.name).text}`);
    } else if (ts.isFunctionDeclaration(s) && s.name) {
      if (s.body) file.fns.set(s.name.text, s);
      if (out(s)) file.exported.set(s.name.text, s);
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        const value = d.initializer && bare(d.initializer);
        if (ts.isIdentifier(d.name) && isFn(value)) file.fns.set(d.name.text, value);
        if (!out(s)) continue;
        if (ts.isIdentifier(d.name)) file.exported.set(d.name.text, value ?? d);
        else for (const el of d.name.elements) if (ts.isBindingElement(el)) file.exported.set(el.name.getText(sf), d);
      }
    } else if (ts.isExportDeclaration(s)) {
      if (s.exportClause && ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) file.exported.set(e.name.text, s.moduleSpecifier ? e : (e.propertyName ?? e.name));
      else file.exported.set("*", s);
    }
  }
  return file;
}

/** Asked: by which guard, and how a refusal is told. Not asked: why not. */
type Asks = { asked: true; guard: string; turns: Turns } | { asked: false; why: string };
const not = (why: string): Asks => ({ asked: false, why });

/** Reads one file's functions, a statement at a time in the order they run. */
function reader(file: File) {
  const { sf } = file;
  /** Names that hold a guard's answer. */
  type Held = Map<string, { guard: string; turns: Turns }>;
  const reading = new Set<Fn>();

  function guardOf(e: ts.Expression): { guard: string; turns: Turns } | null {
    if (!ts.isCallExpression(e) || !ts.isIdentifier(e.expression)) return null;
    const name = e.expression.text;
    const id = file.imports.get(name);
    if (id) return GUARDS[id] ? { guard: id, turns: GUARDS[id] } : null;
    const fn = file.fns.get(name);
    if (!fn) return null;
    const own = asks(fn);
    return own.asked ? { guard: own.guard, turns: own.turns } : null;
  }

  /** What of a statement runs whatever is true. */
  const head = (s: ts.Statement): ts.Node | null =>
    ts.isIfStatement(s) ? s.expression : ts.isVariableStatement(s) || ts.isExpressionStatement(s) || ts.isReturnStatement(s) || ts.isThrowStatement(s) ? s : null;

  /** The calls in `n` that are made whatever is true: not a callback's, not one behind `&&`, `||`, `??` or `?:`. */
  function sure(n: ts.Node, out: ts.CallExpression[] = []): ts.CallExpression[] {
    if (isFn(n)) return out;
    if (ts.isConditionalExpression(n)) return sure(n.condition, out);
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) return sure(n.left, out);
    ts.forEachChild(n, (c) => void sure(c, out));
    if (ts.isCallExpression(n)) out.push(n);
    return out;
  }

  /** The first direct database write in `n`, the file's own functions it calls included. */
  function write(n: ts.Node, seen = new Set<ts.Node>()): string | null {
    let hit: string | null = null;
    const look = (x: ts.Node): void => {
      if (hit) return;
      const called = ts.isCallExpression(x) ? x.expression : ts.isTaggedTemplateExpression(x) ? x.tag : null;
      if (called) {
        const text = called.getText(sf).replace(/\s+/g, "");
        if (DB_WRITE.test(text)) hit = text;
        const fn = ts.isIdentifier(called) ? file.fns.get(called.text) : undefined;
        if (!hit && fn?.body && !seen.has(fn)) {
          seen.add(fn);
          hit = write(fn.body, seen);
        }
      }
      ts.forEachChild(x, look);
    };
    look(n);
    return hit;
  }

  function leaves(s: ts.Statement | undefined): boolean {
    if (!s) return false;
    if (ts.isReturnStatement(s) || ts.isThrowStatement(s)) return true;
    if (ts.isBlock(s)) return s.statements.some(leaves);
    if (ts.isIfStatement(s)) return leaves(s.thenStatement) && leaves(s.elseStatement);
    return ts.isTryStatement(s) && leaves(s.tryBlock) && (!s.catchClause || leaves(s.catchClause.block));
  }

  const isNothing = (e: ts.Expression) => e.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(e) && e.text === "undefined");

  /** The guard whose refusal makes `c` true, if there is one. */
  function refused(c0: ts.Expression, held: Held): string | null {
    const c = bare(c0);
    const nameOf = (e: ts.Expression) => {
      const b = bare(e);
      return ts.isIdentifier(b) ? held.get(b.text) : undefined;
    };
    if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken) return empty(c.operand, held);
    if (ts.isIdentifier(c)) return nameOf(c)?.turns === "refusal" ? nameOf(c)!.guard : null;
    if (!ts.isBinaryExpression(c)) return null;
    const right = bare(c.right);
    switch (c.operatorToken.kind) {
      case ts.SyntaxKind.BarBarToken:
        return refused(c.left, held) ?? refused(c.right, held);
      case ts.SyntaxKind.AmpersandAmpersandToken:
        return refused(c.left, held) && refused(c.right, held);
      case ts.SyntaxKind.EqualsEqualsToken:
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
        return isNothing(right) || right.kind === ts.SyntaxKind.FalseKeyword ? empty(c.left, held) : null;
      case ts.SyntaxKind.ExclamationEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsEqualsToken:
        return isNothing(right) && nameOf(c.left)?.turns === "refusal" ? nameOf(c.left)!.guard : null;
      case ts.SyntaxKind.InKeyword: {
        // `"refusal" in asks`
        const on = nameOf(right);
        const key = bare(c.left);
        return on?.turns === "refusal" && ts.isStringLiteral(key) && key.text === "refusal" ? on.guard : null;
      }
      case ts.SyntaxKind.InstanceOfKeyword:
        return nameOf(c.left)?.turns === "response" && /^(?:Next)?Response$/.test(right.getText(sf)) ? nameOf(c.left)!.guard : null;
      default:
        return null;
    }
  }

  /** The guard whose refusal leaves `e` null, false or missing, if there is one. */
  function empty(e0: ts.Expression, held: Held): string | null {
    const e = bare(e0, true);
    if (ts.isIdentifier(e)) {
      const on = held.get(e.text);
      return on && (on.turns === "null" || on.turns === "false") ? on.guard : null;
    }
    if (ts.isPropertyAccessExpression(e)) {
      const on = bare(e.expression);
      const answer = ts.isIdentifier(on) ? held.get(on.text) : undefined;
      if (answer?.turns === "ok") return e.name.text === "ok" ? answer.guard : null;
      return answer?.turns === "null" && e.questionDotToken ? answer.guard : null;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return empty(e.left, held) ?? empty(e.right, held);
    if (!ts.isCallExpression(e)) return null;
    const on = guardOf(e);
    if (on) return on.turns === "null" || on.turns === "false" ? on.guard : null;
    const test = ts.isIdentifier(e.expression) ? file.imports.get(e.expression.text) : undefined;
    return test && ADMIN_TESTS.has(test) && e.arguments[0] ? empty(e.arguments[0], held) : null;
  }

  /** Keeps a guard's answer under the name it is given. */
  function keep(target: ts.Node, value: ts.Expression, held: Held): void {
    let v = bare(value, true);
    if (ts.isArrayBindingPattern(target)) {
      // const [me, body] = await Promise.all([getCurrentUser(), …])
      const list = ts.isCallExpression(v) && v.expression.getText(sf) === "Promise.all" ? v.arguments[0] : undefined;
      if (list && ts.isArrayLiteralExpression(list)) list.elements.forEach((el, i) => {
        const to = target.elements[i];
        if (to && ts.isBindingElement(to)) keep(to.name, el, held);
      });
      return;
    }
    // requireUser().catch(() => null): what it throws becomes an empty answer.
    while (ts.isCallExpression(v) && ts.isPropertyAccessExpression(v.expression) && v.expression.name.text === "catch") v = bare(v.expression.expression, true);
    const on = guardOf(v);
    if (on && ts.isIdentifier(target)) held.set(target.text, on.turns === "throws" ? { ...on, turns: "null" } : on);
  }
  function bind(s: ts.Statement, held: Held): void {
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (d.initializer) keep(d.name, d.initializer, held);
    if (ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && s.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) keep(s.expression.left, s.expression.right, held);
  }

  /** Whether the throw of `c` reaches the handler: it is waited for, or handed back. */
  function awaited(c: ts.CallExpression): boolean {
    let p: ts.Node = c.parent;
    while (ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || (ts.isCallExpression(p) && p.expression.getText(sf) === "Promise.all")) p = p.parent;
    return ts.isAwaitExpression(p) || ts.isReturnStatement(p);
  }

  /** How a function of the file tells its caller about a refusal. */
  function told(s: ts.Statement | undefined, held: Held = new Map()): Turns | null {
    if (!s) return null;
    if (ts.isThrowStatement(s)) return "throws";
    if (ts.isBlock(s)) return told(s.statements.find(leaves), held);
    if (ts.isIfStatement(s)) return told(s.thenStatement, held);
    if (!ts.isReturnStatement(s)) return null;
    if (!s.expression) return "null";
    const e = bare(s.expression, true);
    if (isNothing(e)) return "null";
    // The guard's own answer, handed on.
    if (ts.isIdentifier(e) && held.has(e.text)) return held.get(e.text)!.turns;
    if (e.kind === ts.SyntaxKind.FalseKeyword) return "false";
    if (ts.isObjectLiteralExpression(e)) {
      const key = (name: string) => e.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === name);
      const ok = key("ok");
      return ok && bare(ok.initializer).kind === ts.SyntaxKind.FalseKeyword ? "ok" : key("refusal") ? "refusal" : null;
    }
    if (ts.isNewExpression(e) || (ts.isCallExpression(e) && /^(?:Next)?Response\.json$/.test(e.expression.getText(sf)))) return "response";
    // return refused(…), a function of the file that only builds the answer.
    const fn = ts.isCallExpression(e) && ts.isIdentifier(e.expression) ? file.fns.get(e.expression.text) : undefined;
    if (!fn?.body) return null;
    return ts.isBlock(fn.body) ? told(fn.body) : told(ts.factory.createReturnStatement(fn.body));
  }

  const inside = (s: ts.Statement | undefined): readonly ts.Statement[] => (!s ? [] : ts.isBlock(s) ? s.statements : [s]);

  function steps(list: readonly ts.Statement[], held: Held): Asks {
    for (const s of list) {
      const now = head(s);
      if (now) for (const c of sure(now)) {
        const on = guardOf(c);
        if (on?.turns === "throws" && awaited(c)) return { asked: true, ...on };
      }
      if (ts.isReturnStatement(s)) {
        const e = s.expression && bare(s.expression, true);
        const on = e && guardOf(e);
        // What the function hands back is the guard's own answer, or comes from one that asks.
        if (on) return { asked: true, ...on };
        const fn = e && ts.isCallExpression(e) && ts.isIdentifier(e.expression) ? file.fns.get(e.expression.text) : undefined;
        if (fn) return asks(fn);
        const w = write(s);
        return not(w ? `${w} is reached without asking` : "it answers without asking");
      }
      if (ts.isIfStatement(s)) {
        const guard = refused(s.expression, held);
        if (guard && leaves(s.thenStatement)) return { asked: true, guard, turns: told(s.thenStatement, held) ?? "response" };
        const yes = steps(inside(s.thenStatement), new Map(held));
        const no = steps(inside(s.elseStatement), new Map(held));
        if (yes.asked && no.asked) return yes;
        const w = write(s.expression) ?? (yes.asked ? null : write(s.thenStatement)) ?? (no.asked || !s.elseStatement ? null : write(s.elseStatement));
        if (w) return not(`${w} comes before it asks`);
        continue;
      }
      if (ts.isTryStatement(s)) {
        const r = steps(s.tryBlock.statements, held);
        const out = s.catchClause?.block;
        if (r.asked && (!out || leaves(out))) return r.turns === "throws" && out ? { ...r, turns: told(out, held) ?? "response" } : r;
        if (r.asked && r.turns !== "throws") return not("a catch carries on without an answer");
        // Caught, and carried on: whoever it was is under a name still to be tested.
        if (r.asked) for (const one of s.tryBlock.statements) bind(one, held);
        else {
          const w = write(s.tryBlock);
          if (w) return not(`${w} comes before it asks`);
        }
        continue;
      }
      if (ts.isBlock(s)) {
        const r = steps(s.statements, held);
        if (r.asked) return r;
      }
      bind(s, held);
      const w = write(s);
      if (w) return not(`${w} comes before it asks`);
    }
    return not("it never asks");
  }

  function asks(fn: Fn): Asks {
    if (!fn.body || reading.has(fn)) return not("it never asks");
    reading.add(fn);
    try {
      if (ts.isBlock(fn.body)) return steps(fn.body.statements, new Map());
      const on = guardOf(bare(fn.body, true));
      return on ? { asked: true, ...on } : not("it answers without asking");
    } finally {
      reading.delete(fn);
    }
  }

  /** A handler, whatever it is exported as: a function, or the name of one. */
  function handler(node: ts.Node): Asks {
    const fn = ts.isIdentifier(node) ? file.fns.get(node.text) : node;
    return isFn(fn) ? asks(fn) : not(`it is exported in a way this gate does not read: ${node.getText(sf).slice(0, 60)}`);
  }
  return { asks, handler };
}

/** Every handler of a route file, and whether it asks. */
function handlersOf(path: string, text: string): { method: string; asks: Asks }[] {
  const file = open(path, text);
  const read = reader(file);
  const out = [...file.exported].filter(([name]) => METHODS.has(name)).map(([method, node]) => ({ method, asks: read.handler(node) }));
  if (file.exported.has("*")) out.push({ method: "*", asks: not("`export *` hides which handlers there are") });
  return out;
}

/* ── 1. The guards, executed ─────────────────────────────────────────── */

type Person = { id: string; isAdmin?: boolean; email?: string } | null;

async function theGuards(): Promise<void> {
  section("1. The guards, asked by nobody, a member, an admin and a token");
  /* eslint-disable @typescript-eslint/no-require-imports -- the stand-ins have to be in place before the guards load */
  const stand = (id: string, exports: unknown): void => {
    const at = require.resolve(id);
    require.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
  };
  let me: Person = null;
  stand("server-only", {});
  stand("@/lib/prisma", { prisma: {} });
  stand("@/lib/auth", { getCurrentUser: async () => me });
  const cron = require("@/lib/cronAuth") as typeof import("../src/lib/cronAuth");
  const wallet = require("@/features/perps/server/testnetAccess") as typeof import("../src/features/perps/server/testnetAccess");
  /* eslint-enable @typescript-eslint/no-require-imports */

  const member: Person = { id: "member", email: "member@example.test" };
  const admin: Person = { id: "admin", isAdmin: true };
  const asked = (authorization?: string) => new Request("https://app.example.test/api", { headers: authorization === undefined ? {} : { authorization } });
  const tokens = (internal: string | undefined, scheduler: string | undefined): void => {
    for (const [name, v] of [["SIGMA_INTERNAL_TOKEN", internal], ["CRON_SECRET", scheduler]] as const) {
      if (v === undefined) delete process.env[name];
      else process.env[name] = v;
    }
  };
  const before = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET] as const;

  tokens("Internal-Token-1", "Scheduler-Secret-2");
  const headers: [string, string | undefined, boolean][] = [
    ["the internal token", "Bearer Internal-Token-1", true],
    ["the scheduler's", "Bearer Scheduler-Secret-2", true],
    ["no header", undefined, false],
    ["an empty bearer", "Bearer ", false],
    ["the token without Bearer", "Internal-Token-1", false],
    ["another case", "Bearer internal-token-1", false],
    ["another case of Bearer", "bearer Internal-Token-1", false],
    ["the start of it", "Bearer Internal-Token", false],
    ["more than it", "Bearer Internal-Token-1x", false],
    ["two spaces", "Bearer  Internal-Token-1", false],
    ["another token of the same length", "Bearer Internal-Token-9", false],
  ];
  for (const [name, header, good] of headers) {
    me = null;
    const token = cron.hasCronToken(asked(header));
    const nobody = await cron.isCronAuthorized(asked(header));
    check(token === good && nobody === good, `${name}: ${good ? "let in" : "turned away"}`, `hasCronToken ${token}, isCronAuthorized ${nobody}`);
  }
  for (const [who, person, cronLetsIn] of [["nobody", null, false], ["a member", member, false], ["an admin", admin, true]] as const) {
    me = person;
    const plain = asked();
    check(
      (await cron.isCronAuthorized(plain)) === cronLetsIn && cron.hasCronToken(plain) === false,
      `${who} without a token: a cron route ${cronLetsIn ? "lets them in" : "does not"}, hasCronToken never does`
    );
  }
  me = null;
  for (const [name, a, b] of [["unset", undefined, undefined], ["empty", "", ""]] as const) {
    tokens(a, b);
    const tried = [undefined, "", "Bearer", "Bearer ", "Bearer undefined", "Bearer null"].map((h) => cron.hasCronToken(asked(h)));
    check(tried.every((t) => t === false), `both tokens ${name}: no header gets in`, tried.join(" "));
  }
  tokens(...before);

  const answers = async (person: Person) => {
    me = person;
    return [(await wallet.readRefused())?.status ?? 200, (await wallet.sendRefused())?.status ?? 200].join(" ");
  };
  check((await answers(null)) === "401 401", "the shared test wallet: nobody reads it and nobody sends for it");
  check((await answers(member)) === "200 403", "a member reads it and cannot send for it");
  check((await answers(admin)) === "200 200", "an admin does both");
}

/* ── 2. The reader, on made-up routes ────────────────────────────────── */

function theReader(): void {
  section("2. The reader, on made-up routes");
  const IMPORTS = `
    import { NextResponse } from "next/server";
    import { requireUser, getCurrentUser } from "@/lib/auth";
    import { requireAdmin, isAdminUser } from "@/lib/admin";
    import { isCronAuthorized } from "@/lib/cronAuth";
    import { sendRefused } from "@/features/perps/server/testnetAccess";
    import { prisma } from "@/lib/prisma";
    const no = () => NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    const done = () => NextResponse.json({ ok: true });
  `;
  const post = (body: string) => `export async function POST(req: Request) { ${body} }`;
  const WRITE = "await prisma.post.create({ data: {} }); return done();";
  const verdict = (source: string): Asks => {
    const of = handlersOf(`${API}/made-up/route.ts`, IMPORTS + source).filter((h) => WRITING.has(h.method));
    return of.length === 1 ? of[0]!.asks : not(`${of.length} handlers`);
  };

  const takes: [string, string][] = [
    ["requireUser in a try that returns", post(`let me; try { me = await requireUser(); } catch { return no(); } ${WRITE}`)],
    ["the whole handler in one try", post(`try { const me = await requireUser(); ${WRITE} } catch (e) { return no(); }`)],
    ["requireAdmin with nothing around it", post(`await requireAdmin(); ${WRITE}`)],
    ["getCurrentUser, and a test that returns", post(`const me = await getCurrentUser(); if (!me) return no(); ${WRITE}`)],
    ["the same, caught and asked side by side", post(`const [me, body] = await Promise.all([getCurrentUser().catch(() => null), req.json()]); if (!me || !body) { return no(); } ${WRITE}`)],
    ["a try that keeps nobody, then the test", post(`let me = null; try { me = await requireUser(); } catch { me = null; } if (me === null) return no(); ${WRITE}`)],
    ["an admin test on whoever it is", post(`const me = await getCurrentUser(); if (!isAdminUser(me)) return no(); ${WRITE}`)],
    ["isCronAuthorized in the test itself", post(`if (!(await isCronAuthorized(req))) return no(); ${WRITE}`)],
    ["what to refuse with", post(`const refused = await sendRefused(); if (refused) return no(); ${WRITE}`)],
    ["a check of the input first", post(`const b = await req.json().catch(() => null); if (!b) return no(); const me = await getCurrentUser(); if (!me) return no(); ${WRITE}`)],
    ["the name of another handler", `async function handle(req: Request) { if (!(await isCronAuthorized(req))) return no(); ${WRITE} } export const POST = handle;`],
    ["a handler that hands over", `async function run(req: Request) { await requireUser(); ${WRITE} } ${post("return run(req);")}`],
    ["a helper with { ok: false }", `async function gate() { const me = await getCurrentUser(); if (!me) return { ok: false as const, res: no() }; return { ok: true as const, me }; } ${post(`const g = await gate(); if (!g.ok) return g.res; ${WRITE}`)}`],
    ["a helper with { refusal }", `async function gate() { const me = await getCurrentUser(); if (!me) return { refusal: no() }; return { me }; } ${post(`const g = await gate(); if ("refusal" in g) return g.refusal; ${WRITE}`)}`],
    ["a helper that hands on what a guard said", `async function gate() { const me = await getCurrentUser(); if (!me) return { ok: false, res: no() }; return { ok: true, me }; } async function ready() { const g = await gate(); if (!g.ok) return g; return { ok: true, me: g.me }; } ${post(`const r = await ready(); if (!r.ok) return r.res; ${WRITE}`)}`],
    ["a helper with a Response", `async function own() { const me = await getCurrentUser(); if (!me) return NextResponse.json({}, { status: 401 }); return me; } ${post(`const me = await own(); if (me instanceof NextResponse) return me; ${WRITE}`)}`],
  ];
  for (const [name, source] of takes) {
    const v = verdict(source);
    check(v.asked, `takes: ${name}`, v.asked ? "" : v.why);
  }

  const refuses: [string, string][] = [
    ["nothing at all", post(WRITE)],
    ["a guard in a comment and in a string", post(`/* await requireUser(); */ const s = "await requireUser()"; ${WRITE}`)],
    ["a guard nobody waits for", post(`requireUser(); ${WRITE}`)],
    ["an answer nobody looks at", post(`const me = await getCurrentUser(); ${WRITE}`)],
    ["an optional session", post(`const me = await getCurrentUser(); const id = me?.id ?? null; ${WRITE}`)],
    ["a test that does not leave", post(`const me = await getCurrentUser(); if (!me) console.log("nobody"); ${WRITE}`)],
    ["a test the wrong way round", post(`const me = await getCurrentUser(); if (me) return no(); ${WRITE}`)],
    ["the same, of isCronAuthorized", post(`if (await isCronAuthorized(req)) return no(); ${WRITE}`)],
    ["a refusal that needs something else too", post(`const strict = false; const me = await getCurrentUser(); if (!me && strict) return no(); ${WRITE}`)],
    ["a catch that carries on", post(`try { await requireUser(); } catch {} ${WRITE}`)],
    ["a guard behind a condition", post(`const b = await req.json(); if (b.strict) { await requireUser(); } ${WRITE}`)],
    ["the same, behind &&", post(`const b = await req.json(); b.strict && (await requireUser()); ${WRITE}`)],
    ["a guard in a callback", post(`const later = async () => { await requireUser(); }; ${WRITE}`)],
    ["a write before the question", post(`await prisma.post.create({ data: {} }); await requireUser(); return done();`)],
    ["the same, in a helper", `async function note() { await prisma.post.create({ data: {} }); } ${post(`await note(); await requireUser(); return done();`)}`],
    ["a helper whose answer is dropped", `async function gate() { const me = await getCurrentUser(); if (!me) return { refusal: no() }; return { me }; } ${post(`await gate(); ${WRITE}`)}`],
    ["a helper's answer tested the wrong way round", `async function gate() { const me = await getCurrentUser(); if (!me) return { refusal: no() }; return { me }; } ${post(`const g = await gate(); if ("me" in g) return no(); ${WRITE}`)}`],
    ["a namesake from somewhere else", `import { requireUser as ask } from "@/lib/elsewhere"; ${post(`await ask(); ${WRITE}`)}`],
    ["a wrapper this gate does not know", `import { wrapped } from "@/lib/elsewhere"; export const POST = wrapped(async () => { ${WRITE} });`],
    ["a handler from another file", `export { POST } from "@/lib/elsewhere";`],
  ];
  for (const [name, source] of refuses) check(!verdict(source).asked, `does not take: ${name}`);
}

/* ── 3 to 5. The routes ──────────────────────────────────────────────── */

function routeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (/^route\.(?:ts|tsx|js|jsx|mjs)$/.test(e.name)) out.push(relative(ROOT, at));
    }
  };
  walk(join(ROOT, APP));
  return out.sort();
}
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function theRoutes(): void {
  const files = routeFiles();
  const routes = files.map((path) => {
    const text = read(path);
    return { path, name: dirname(path).slice((path.startsWith(`${API}/`) ? API : APP).length + 1), code: stripComments(text, path), handlers: handlersOf(path, text) };
  });

  section("3. Every handler that writes");
  check(files.length > 300, `${files.length} route files were found`);
  const helpers: [string, string][] = [
    ["src/features/perps/server/testnetAccess.ts", "sendRefused"],
    ["src/lib/marketing/preLaunchServer.ts", "preLaunchAuth"],
    ["src/app/api/orders/_lib.ts", "orderRoute"],
    ["src/app/api/max/_lib.ts", "maxGate"],
  ];
  for (const [path, name] of helpers) {
    const file = open(path, read(path));
    const fn = file.fns.get(name);
    const v = fn ? reader(file).asks(fn) : not("it is gone");
    check(v.asked, `${path}: ${name} asks before it answers`, v.asked ? "" : v.why);
  }
  let asking = 0;
  const unasked = new Set<string>();
  for (const r of routes) {
    for (const h of r.handlers) {
      if (!WRITING.has(h.method) && h.method !== "*") continue;
      const key = `${r.name} ${h.method}`;
      if (h.asks.asked) asking++;
      else {
        unasked.add(key);
        if (!BY_HAND[key]) check(false, `${r.path}: ${h.method} asks who is calling`, h.asks.why);
      }
    }
  }
  check(asking > 200, `${asking} handlers ask, and a refusal leaves them before they write`);

  section("4. The folders with a rule of their own, every method");
  const rule = (title: string, mine: (name: string) => boolean, good: (guard: string, code: string, method: string) => boolean): void => {
    const of = routes.filter((r) => mine(r.name));
    const bad = of.flatMap((r) => r.handlers.filter((h) => !h.asks.asked || !good(h.asks.guard, r.code, h.method)).map((h) => `${r.name} ${h.method}${h.asks.asked ? "" : `: ${h.asks.why}`}`));
    check(of.length > 0 && bad.length === 0, `${title} (${of.length} routes)`, bad.join("\n        "));
  };
  rule("cron/ asks isCronAuthorized", (n) => n.split("/").includes("cron"), (g) => g === "src/lib/cronAuth#isCronAuthorized");
  rule("admin/ asks for an admin", (n) => n.startsWith("admin/"), (g, code) => g === "src/lib/admin#requireAdmin" || /\b(?:isAdminUser|canViewGrindAddresses)\(/.test(code));
  rule("internal/ asks for the internal key", (n) => n.startsWith("internal/"), (g) => g === "src/lib/internalKey#internalKeyMatches");
  rule("perps/testnet/ reads for a member and sends for an admin", (n) => n.startsWith("perps/testnet/"), (g, _code, method) => g === `src/features/perps/server/testnetAccess#${method === "GET" ? "readRefused" : "sendRefused"}`);

  section("5. The handlers checked by hand");
  for (const [key, { why, says }] of Object.entries(BY_HAND)) {
    const r = routes.find((one) => one.name === key.slice(0, key.lastIndexOf(" ")));
    const missing = says.filter((s) => !s.test(r?.code ?? "")).map(String);
    check(unasked.has(key) && missing.length === 0, `${key}: ${why}`, unasked.has(key) ? `not found: ${missing.join("  ")}` : "it is gone, or asks by now: take it off the list");
    for (const name of STILL_ASKS[key] ?? []) {
      const file = open(r!.path, read(r!.path));
      const fn = file.fns.get(name);
      check(!!fn && reader(file).asks(fn).asked, `${key}: ${name} asks`);
    }
  }

  section("6. One copy of the token check");
  const byHand = routes.filter((r) => /\btimingSafeEqual\b/.test(r.code)).map((r) => r.name);
  check(byHand.join() === "launchpad/degen/webhook,webhooks/solana", "only the two webhooks with a secret of their own compare one in the route", byHand.join(", "));
  const reads = routes.filter((r) => /\bprocess\.env\.(?:CRON_SECRET|SIGMA_INTERNAL_TOKEN)\b/.test(r.code)).map((r) => r.name);
  check(
    reads.join() === "launchpad/evm/cron/sync,subscriptions/usdc/payment-failed",
    "and only two read a token: one to say that it is not configured, one to take the internal one alone",
    reads.join(", ")
  );
  const edge = routes.filter((r) => /from "@\/lib\/cronAuth"/.test(r.code) && !/^export const runtime = "nodejs";$/m.test(r.code)).map((r) => r.name);
  check(edge.length === 0, "every route that uses cronAuth says it runs on Node", edge.join(", "));
}

async function main(): Promise<void> {
  await theGuards();
  theReader();
  theRoutes();
  console.log(`\n${failed === 0 ? "ok" : "FAILED"} — ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
