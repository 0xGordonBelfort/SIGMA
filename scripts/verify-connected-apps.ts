/**
 * verify-connected-apps.ts — the welcome tour's Connected Apps slide (founder,
 * 2026-12-21), asserted mechanically: the MAXX AI gate on the Grok and Claude
 * API keys, the keys' encryption at rest, the provider checks, the tour and
 * onboarding wiring and the table's SQL.
 *
 * NO NETWORK: global fetch is closed for the whole run (an attempt is a
 * failure, reported at the end), the Grok check is handed a stub fetch, and the
 * Claude check is read from source, its error mapping lifted out and run over
 * the SDK's own error classes. NO DATABASE: the executed route and the slide's
 * state run against stubbed I/O (a database touch throws and is recorded). NO
 * REAL KEY: every provider key and encryption key here is random bytes made by
 * this run, and none is ever printed.
 *
 * ── WHAT IT PROVES ──
 *   1. providers.ts, the shared contract: normalizeKey trims and refuses inner
 *      spaces, control characters, non-ASCII, under 20 and over 512 characters
 *      and non-strings; looksLikeProviderKey takes xai- for Grok and
 *      sk-ant-api03- for Claude and refuses Claude.ai sign-in tokens
 *      (sk-ant-oat01-), admin keys (sk-ant-admin01-) and the other provider's
 *      keys; FALLBACK_STATE is locked; the URLs name routes that exist; the
 *      file stays importable by the tour (nothing server-only).
 *   2. keyCrypto.ts under a random test key: round trip, the sgaik.v1.
 *      envelope, a fresh IV per write, the row binding (another member or the
 *      other provider → null), tampered ciphertext / tag / IV → null, no
 *      prefix → null; X token envelopes (tokenCrypto.ts, under the SAME key
 *      bytes) and provider-key envelopes never open as each other, even with
 *      the prefixes swapped; with the key unset (the service-role and X keys
 *      set) a write throws AiKeyCryptoMissingError: nothing is derived or
 *      borrowed; a malformed key throws AiKeyCryptoMalformedError; keyHint is
 *      the last four.
 *   3. validate.ts: checkGrokKey against an injected fetch: the request (GET
 *      <base>/v1/api-key, Bearer <key>, no redirect) and every answer's
 *      verdict; an unsafe XAI_API_BASE_URL never receives the key.
 *      checkClaudeKey read from source: the SDK client is built with
 *      authToken: null, baseURL https://api.anthropic.com and maxRetries: 0,
 *      errors are mapped with instanceof on the SDK's classes (which the
 *      installed SDK really exports), and the mapper, lifted out and run over
 *      SDK-made errors, gives the verdicts validate.ts documents.
 *   4. Source: the five server modules start with import "server-only";
 *      access.ts reads no demo mode, cookie, metadata or waitlist;
 *      readKeyStatuses selects no encryptedKey; saveProviderKey encrypts
 *      before it writes; no row is ever deleted; the browser-facing files never
 *      touch the envelope; the tour imports nothing server-side; the POST
 *      handler asks getMaxAiAccess before the provider check and the save and
 *      has the sec-fetch-site / origin guard; no console call logs a key, a
 *      body or a caught error whole; no response carries the key.
 *   4b. Executed against stubs: getMaxAiAccess (signed out, member, admin,
 *      FOUNDER_EMAIL, look-alike metadata under DEMO_MODE); the key route's
 *      POST and DELETE (sign-in, origin, JSON, provider, the MAXX AI gate, the
 *      key's shape, the provider's verdict, the save; never the key in an
 *      answer or a log); getConnectedAppsState (a locked account's keys are
 *      never read, failures fall back to locked, it never throws).
 *   5. Tour: "connect" directly after "maxx", TOUR_SLIDE_COUNT ===
 *      SLIDES.length, VISUALS.connect drawn by TourVisual, TourOverlay's key
 *      and swipe handlers stand back while the key sheet (a native <dialog>)
 *      is open, /tour-preview is dev-only.
 *   6. Onboarding: no "connectx" step, parseXResult still exported,
 *      ConnectXStep no longer mounted.
 *   7. prisma/sql/2026-12-21-ai-provider-keys.sql: NOT YET APPLIED, creates
 *      "AiProviderKey" with the provider CHECK and row-level security, alters
 *      no other table, destroys and writes nothing, runs in one transaction,
 *      and its unique index matches schema.prisma.
 *   8. The scrapped fee kind's name appears in no file of this build
 *      (CLAUDE.md). This file never writes the word either: it is assembled.
 *
 * ── RUNNING ──
 *   npx tsx scripts/verify-connected-apps.ts    # or: npm run verify:connected-apps
 * The modules under test start with `import "server-only"`, which throws under
 * Node's default export condition; like scripts/verify-marketing.ts, this file
 * detects the plain invocation and re-executes itself under
 * `--conditions=react-server`. Exit 0 = all pass, 1 = any failure.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type * as TS from "typescript";
import type { KeyCheck } from "../src/lib/connected-apps/validate";

const ROOT = join(__dirname, "..");

// ── Re-exec under the react-server condition when needed ──
function serverOnlyIsInert(): boolean {
  try {
    return require.resolve("server-only").endsWith("empty.js");
  } catch {
    return false;
  }
}
if (!serverOnlyIsInert()) {
  const nodeOptions = `${process.env.NODE_OPTIONS ?? ""} --conditions=react-server`.trim();
  const r = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [__filename], {
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
  });
  process.exit(r.status ?? 1);
}

/** The modules a client file (the tour) or the shared contract must never
 *  import: anything server-only, the database, the session. */
const SERVER_MODULE =
  /^(server-only|node:.*|@\/lib\/(prisma|auth|admin|pgProbe))$|(^|\/)connected-apps\/(access|keyCrypto|validate|store|state)$|^\.\/(access|keyCrypto|validate|store|state)$/;

// Imports come AFTER the re-exec guard on purpose: under the default condition
// the first `import "server-only"` would throw before the guard ran. tsx
// hoists static imports, so these are dynamic.
async function main(): Promise<void> {
  // ── The network is closed for the whole run ──
  // Nothing here may reach a provider (or anything else). Every module that
  // would use the global fetch gets this instead; an attempt is recorded and
  // fails the closing check. The Grok check is handed its own stub below.
  const blockedFetches: string[] = [];
  const urlOf = (input: RequestInfo | URL): string =>
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const originOf = (input: RequestInfo | URL): string => {
    try {
      return new URL(urlOf(input)).origin;
    } catch {
      return "(an unparseable URL)";
    }
  };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    blockedFetches.push(originOf(input));
    throw new TypeError("verify-connected-apps: the network is closed to this gate");
  }) as typeof fetch;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ts: typeof TS = require("typescript");
  // The exact stripper every source-reading gate shares (scripts/verify-stripper.mjs pins it).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { stripComments } = require("./lib/strip-comments.mjs") as {
    stripComments: (src: string, p?: string) => string;
  };

  let failures = 0;
  function check(ok: boolean, msg: string, detail?: string): void {
    if (!ok) failures++;
    console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
  }
  /** A section that crashes is one failure, and the rest still run. */
  async function section(title: string, body: () => Promise<void> | void): Promise<void> {
    console.log(`\n── ${title} ──`);
    try {
      await body();
    } catch (e) {
      check(false, `section ${title.split(".")[0]} ran to its end`, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    }
  }
  /** An error as name and code only: never a message. */
  const describe = (e: unknown): string => {
    if (e === undefined) return "nothing was thrown";
    if (!(e instanceof Error)) return typeof e;
    const code = (e as { code?: unknown }).code;
    return typeof code === "string" ? `${e.name} (${code})` : e.name;
  };
  const thrown = (fn: () => unknown): unknown => {
    try {
      fn();
      return undefined;
    } catch (e) {
      return e;
    }
  };
  /** A call that must not throw: its value, or a marker that it threw. */
  const THREW = Symbol("threw");
  const quiet = <T>(fn: () => T): T | typeof THREW => {
    try {
      return fn();
    } catch {
      return THREW;
    }
  };
  const canon = (v: unknown): string =>
    JSON.stringify(v, (_k, x: unknown) =>
      x && typeof x === "object" && !Array.isArray(x)
        ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : x
    );
  const same = (a: unknown, b: unknown): boolean => canon(a) === canon(b);
  const asText = (v: unknown): string => {
    if (typeof v === "string") return v;
    if (v instanceof Error) return `${v.name}: ${v.message}`;
    try {
      return JSON.stringify(v) ?? String(v);
    } catch {
      return String(v);
    }
  };
  /** Run with console.warn / error / info / debug captured into `sink`
   *  (console.log stays: the checks print through it). */
  async function capturing<T>(sink: string[], fn: () => Promise<T>): Promise<T> {
    const saved = { warn: console.warn, error: console.error, info: console.info, debug: console.debug };
    const grab = (...args: unknown[]): void => {
      sink.push(args.map(asText).join(" "));
    };
    console.warn = grab;
    console.error = grab;
    console.info = grab;
    console.debug = grab;
    try {
      return await fn();
    } finally {
      Object.assign(console, saved);
    }
  }

  // ── Source helpers: text, and the compiler's own parse ──
  const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
  const code = (rel: string): string => stripComments(read(rel), rel);
  const isTs = (rel: string): boolean => /\.(ts|tsx)$/.test(rel);
  function walk(relDir: string): string[] {
    const abs = join(ROOT, relDir);
    if (!existsSync(abs)) return [];
    const out: string[] = [];
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const rel = `${relDir}/${e.name}`;
      if (e.isDirectory()) out.push(...walk(rel));
      else if (e.isFile()) out.push(rel);
    }
    return out.sort();
  }
  const parse = (rel: string): TS.SourceFile =>
    ts.createSourceFile(
      join(ROOT, rel),
      read(rel),
      ts.ScriptTarget.Latest,
      true,
      rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
  function each(node: TS.Node | undefined, fn: (n: TS.Node) => void): void {
    if (!node) return;
    fn(node);
    ts.forEachChild(node, (child) => {
      each(child, fn);
    });
  }
  function findAll<T extends TS.Node>(root: TS.Node | undefined, pred: (n: TS.Node) => n is T): T[] {
    const out: T[] = [];
    each(root, (n) => {
      if (pred(n)) out.push(n);
    });
    return out;
  }
  const has = (root: TS.Node | undefined, pred: (n: TS.Node) => boolean): boolean => {
    const hits: TS.Node[] = [];
    each(root, (n) => {
      if (pred(n)) hits.push(n);
    });
    return hits.length > 0;
  };
  const lineOf = (n: TS.Node): number => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const identifiersIn = (node: TS.Node): string[] => findAll(node, ts.isIdentifier).map((i) => i.text);
  /** `a.b.c` for a call or `new` on a plain dotted name; "" otherwise. */
  const calleeName = (n: TS.CallExpression | TS.NewExpression): string => {
    const parts: string[] = [];
    let cur: TS.Expression = n.expression;
    while (ts.isPropertyAccessExpression(cur)) {
      parts.unshift(cur.name.text);
      cur = cur.expression;
    }
    if (!ts.isIdentifier(cur)) return "";
    parts.unshift(cur.text);
    return parts.join(".");
  };
  const argsOf = (c: TS.CallExpression | TS.NewExpression): readonly TS.Expression[] => c.arguments ?? [];
  const firstStringArg = (c: TS.CallExpression): string | undefined => {
    const a = c.arguments[0];
    return a && ts.isStringLiteral(a) ? a.text : undefined;
  };
  /** The name a function's Nth parameter binds, when it is a plain name. */
  const paramName = (fn: TS.FunctionLikeDeclaration | undefined, at: number): string | undefined => {
    const name = fn?.parameters[at]?.name;
    return name && ts.isIdentifier(name) ? name.text : undefined;
  };
  const callsTo = (root: TS.Node | undefined, name: string): TS.CallExpression[] =>
    findAll(root, ts.isCallExpression).filter((c) => calleeName(c) === name);
  const firstCallAt = (root: TS.Node | undefined, name: string): number => {
    const at = callsTo(root, name).map((c) => c.getStart());
    return at.length ? Math.min(...at) : -1;
  };
  const propName = (p: TS.ObjectLiteralElementLike): string | undefined =>
    p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;
  /** A top-level function: `function NAME` or `const NAME = (…) => …`. */
  const findFunction = (sf: TS.SourceFile, name: string): TS.FunctionLikeDeclaration | undefined => {
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.name?.text === name) return st;
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (
            ts.isIdentifier(d.name) &&
            d.name.text === name &&
            d.initializer &&
            (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
          ) {
            return d.initializer;
          }
        }
      }
    }
    return undefined;
  };
  /** The nearest declaration of NAME in the blocks around a node (a handler
   *  declared beside the call that registers it). */
  const declaredNear = (from: TS.Node, name: string): TS.Node | undefined => {
    for (let p: TS.Node | undefined = from.parent; p; p = p.parent) {
      const scope = p;
      if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
      for (const st of scope.statements) {
        if (ts.isFunctionDeclaration(st) && st.name?.text === name) return st;
        if (ts.isVariableStatement(st)) {
          for (const d of st.declarationList.declarations) {
            if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return d.initializer;
          }
        }
      }
    }
    return undefined;
  };
  const topLevelString = (sf: TS.SourceFile, name: string): string | undefined => {
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (ts.isIdentifier(d.name) && d.name.text === name && init && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init))) {
          return init.text;
        }
      }
    }
    return undefined;
  };
  const importsOf = (sf: TS.SourceFile): Array<{ from: string; typeOnly: boolean; decl: TS.ImportDeclaration }> =>
    sf.statements.filter(ts.isImportDeclaration).map((d) => ({
      from: ts.isStringLiteral(d.moduleSpecifier) ? d.moduleSpecifier.text : "",
      typeOnly: !!d.importClause?.isTypeOnly,
      decl: d,
    }));
  /** The names a catch clause around this node binds. */
  const catchBindingsAround = (n: TS.Node): Set<string> => {
    const names = new Set<string>();
    for (let p: TS.Node | undefined = n.parent; p; p = p.parent) {
      const c = p;
      if (ts.isCatchClause(c) && c.variableDeclaration && ts.isIdentifier(c.variableDeclaration.name)) {
        names.add(c.variableDeclaration.name.text);
      }
    }
    return names;
  };

  // Every provider key in this run: random, shaped like the provider's, never printed.
  const tail = (): string => randomBytes(24).toString("hex");
  const grokKey = `xai-${tail()}`;
  const claudeKey = `sk-ant-api03-${tail()}`;
  const KEY_ROUTE = "src/app/api/me/ai-keys/[provider]/route.ts";
  const STATE_ROUTE = "src/app/api/me/connected-apps/route.ts";

  /* ── 1. providers.ts ─────────────────────────────────────────────────── */
  await section("1. providers.ts: the shared contract", async () => {
    const P = await import("../src/lib/connected-apps/providers");
    const N = P.normalizeKey;
    const cut = (k: string, at: number, ins: string): string => `${k.slice(0, at)}${ins}${k.slice(at)}`;
    const x = (n: number): string => "x".repeat(n);
    check(N(`  ${grokKey}\n\t `) === grokKey, "normalizeKey trims the pasted key");
    check(N(cut(grokKey, 12, " ")) === null, "…refuses a space inside it");
    check(
      ["\t", "\n", "\r", "\u0000", "\u001b", "\u007f"].every((c) => N(cut(grokKey, 12, c)) === null) && N(`${grokKey}\u0000`) === null,
      "…refuses control characters (tab, line breaks, NUL, ESC, DEL), inside it or at its end"
    );
    check(
      N(cut(grokKey, 12, "\u00e9")) === null && N(cut(grokKey, 12, "\u00a0")) === null,
      "…refuses anything outside printable ASCII (an accent, a no-break space)"
    );
    check(N(x(19)) === null && N(x(20)) === x(20), "…refuses under 20 characters (20 passes)");
    check(N(x(513)) === null && N(x(512)) === x(512), "…refuses over 512 characters (512 passes)");
    check(N(`   ${x(19)}   `) === null, "…counting the length after the trim");
    check(
      [null, undefined, 42, true, {}, [grokKey], { key: grokKey }].every((v) => N(v) === null),
      "…and refuses anything that is not a string"
    );

    const L = P.looksLikeProviderKey;
    check(L("grok", grokKey), "looksLikeProviderKey: an xai- key is a Grok key");
    check(L("claude", claudeKey), "…an sk-ant-api03- key is a Claude key");
    check(!L("claude", `sk-ant-oat01-${tail()}`), "…a Claude.ai sign-in token (sk-ant-oat01-) is refused for Claude");
    check(!L("claude", `sk-ant-admin01-${tail()}`), "…an admin key (sk-ant-admin01-) is refused for Claude");
    check(!L("claude", grokKey), "…an xai- key is refused for Claude");
    check(!L("grok", claudeKey) && !L("grok", `sk-ant-api${tail()}`), "…and an sk-ant-api key is refused for Grok");

    check(P.FALLBACK_STATE.unlocked === false, "FALLBACK_STATE.unlocked is false: without the server's answer the gated apps stay locked");
    check(
      P.KEY_PROVIDERS.every((p) => P.FALLBACK_STATE.keys[p].connected === false && P.FALLBACK_STATE.keys[p].hint === null) &&
        P.NO_KEY.connected === false &&
        P.NO_KEY.hint === null,
      "…and shows no key (NO_KEY for both providers)"
    );
    check(
      P.KEY_PROVIDERS.join(",") === "grok,claude" &&
        P.isKeyProvider("grok") &&
        P.isKeyProvider("claude") &&
        !["chatgpt", "x", "Grok", "CLAUDE", "", null, undefined].some((v) => P.isKeyProvider(v)),
      "KEY_PROVIDERS is grok and claude, and isKeyProvider takes nothing else (not chatgpt, x or another case)"
    );
    check(
      P.CONNECTED_APPS_URL === "/api/me/connected-apps" && existsSync(join(ROOT, STATE_ROUTE)),
      "CONNECTED_APPS_URL is /api/me/connected-apps, and that route exists"
    );
    check(
      P.aiKeyUrl("grok") === "/api/me/ai-keys/grok" && P.aiKeyUrl("claude") === "/api/me/ai-keys/claude" && existsSync(join(ROOT, KEY_ROUTE)),
      "aiKeyUrl(p) is /api/me/ai-keys/<p>, and ai-keys/[provider]/route.ts serves it"
    );
    const psf = parse("src/lib/connected-apps/providers.ts");
    const head = psf.statements[0];
    const directive = head && ts.isExpressionStatement(head) && ts.isStringLiteral(head.expression) ? head.expression.text : null;
    const serverSide = importsOf(psf).filter((i) => !i.typeOnly && SERVER_MODULE.test(i.from)).map((i) => i.from);
    check(
      directive === null && serverSide.length === 0,
      "providers.ts stays importable by the tour and the server alike: no directive, nothing server-only",
      directive ? `starts with "${directive}"` : `imports ${serverSide.join(", ")}`
    );
  });

  /* ── 2. keyCrypto.ts ─────────────────────────────────────────────────── */
  await section("2. keyCrypto.ts: the key envelope, under a random test key", async () => {
    const ENV = ["AI_KEY_ENCRYPTION_KEY", "X_TOKEN_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;
    const saved = ENV.map((k) => [k, process.env[k]] as const);
    try {
      const K = await import("../src/lib/connected-apps/keyCrypto");
      const X = await import("../src/lib/marketing/x/tokenCrypto");
      check(K.AI_KEY_ENV === "AI_KEY_ENCRYPTION_KEY", "AI_KEY_ENV names AI_KEY_ENCRYPTION_KEY");
      check(
        /^AI_KEY_ENCRYPTION_KEY=[ \t]*$/m.test(read(".env.example")),
        ".env.example lists AI_KEY_ENCRYPTION_KEY, empty (never a sample key)"
      );

      // The SAME 32 random bytes for both keys, on purpose: whatever keeps the
      // two envelopes apart below is the prefix and the row binding, not
      // different key material.
      const hex = randomBytes(32).toString("hex");
      process.env.AI_KEY_ENCRYPTION_KEY = hex;
      process.env.X_TOKEN_KEY = hex;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      const ctx = { userId: `cgate${randomBytes(8).toString("hex")}`, provider: "grok" as const };
      const plain = grokKey;
      check(K.aiKeyCryptoProblem() === null && K.isAiKeyCryptoConfigured(), "a random 32-byte key as 64 hex characters is accepted");

      const sealed = K.encryptAiKey(plain, ctx);
      check(sealed.startsWith("sgaik.v1."), "the envelope starts sgaik.v1.");
      check(sealed.split(".").length === 5, "…and has five dot-separated parts (prefix, version, IV, tag, ciphertext)");
      const forms = [plain, Buffer.from(plain).toString("base64"), Buffer.from(plain).toString("base64url"), Buffer.from(plain).toString("hex")];
      check(forms.every((f) => !sealed.includes(f)), "…and carries the key in no readable form (raw, base64, base64url, hex)");
      check(K.decryptAiKey(sealed, ctx) === plain, "round trip: decryptAiKey(encryptAiKey(key)) is the key");
      check(K.encryptAiKey(plain, ctx) !== sealed, "the same key encrypts differently twice (a fresh IV per write)");
      check(K.decryptAiKey(sealed, { ...ctx, userId: `${ctx.userId}x` }) === null, "the envelope copied to another member's row (another userId) → null");
      check(K.decryptAiKey(sealed, { ...ctx, provider: "claude" }) === null, "…or to the other provider's row → null");

      const tamper = (env: string, part: 2 | 3 | 4): string => {
        const parts = env.split(".");
        const b = Buffer.from(parts[part]!, "base64url");
        b[0] ^= 0x01;
        parts[part] = b.toString("base64url");
        return parts.join(".");
      };
      check(K.decryptAiKey(tamper(sealed, 4), ctx) === null, "tampered ciphertext → null");
      check(K.decryptAiKey(tamper(sealed, 3), ctx) === null, "tampered tag → null");
      check(K.decryptAiKey(tamper(sealed, 2), ctx) === null, "tampered IV → null");
      check(
        K.decryptAiKey(plain, ctx) === null &&
          K.decryptAiKey(sealed.slice("sgaik.".length), ctx) === null &&
          K.decryptAiKey(`sgaik.v2.${sealed.slice("sgaik.v1.".length)}`, ctx) === null &&
          K.decryptAiKey("", ctx) === null &&
          K.decryptAiKey(null, ctx) === null &&
          K.decryptAiKey(undefined, ctx) === null,
        "a value without the sgaik.v1. prefix (the bare key, the envelope minus its prefix, another version, empty, null) → null"
      );

      const xSealed = X.encryptXToken(plain);
      check(
        xSealed.startsWith("sgxenc.v1.") && X.decryptXToken(xSealed) === plain,
        "(control) under the same key bytes the X token envelope is sgxenc.v1. and round-trips"
      );
      check(K.decryptAiKey(xSealed, ctx) === null, "an X token envelope does not decrypt as a provider key");
      check(X.decryptXToken(sealed) === null, "a provider-key envelope does not decrypt as an X token");
      check(
        K.decryptAiKey(`sgaik.${xSealed.slice("sgxenc.".length)}`, ctx) === null &&
          X.decryptXToken(`sgxenc.${sealed.slice("sgaik.".length)}`) === null,
        "…not even with the prefixes swapped: the row binding (GCM associated data) refuses both"
      );

      // Unset, with BOTH other secrets present: neither may stand in.
      delete process.env.AI_KEY_ENCRYPTION_KEY;
      process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-stand-in-for-this-gate";
      const missing = thrown(() => K.encryptAiKey(plain, ctx));
      check(
        missing instanceof K.AiKeyCryptoMissingError && (missing as { code?: unknown }).code === "AI_KEY_ENCRYPTION_KEY_MISSING",
        "AI_KEY_ENCRYPTION_KEY unset (SUPABASE_SERVICE_ROLE_KEY and X_TOKEN_KEY set): encryptAiKey throws AiKeyCryptoMissingError, nothing derived or borrowed",
        describe(missing)
      );
      check(
        K.aiKeyCryptoProblem() === "missing" && !K.isAiKeyCryptoConfigured(),
        '…aiKeyCryptoProblem() is "missing" and isAiKeyCryptoConfigured() false'
      );
      check(quiet(() => K.decryptAiKey(sealed, ctx)) === null, "…and a stored envelope reads as null, without throwing");

      const malformed: Array<[string, string]> = [
        ["63 hex characters", hex.slice(0, 63)],
        ["base64 of 31 bytes", randomBytes(31).toString("base64")],
        ["base64 of 33 bytes", randomBytes(33).toString("base64")],
        ["64 characters, one outside hex and base64", `${hex.slice(0, 63)}!`],
        ["a space inside", `${hex.slice(0, 32)} ${hex.slice(32)}`],
      ];
      for (const [label, value] of malformed) {
        process.env.AI_KEY_ENCRYPTION_KEY = value;
        const err = thrown(() => K.encryptAiKey(plain, ctx));
        check(
          err instanceof K.AiKeyCryptoMalformedError &&
            (err as { code?: unknown }).code === "AI_KEY_ENCRYPTION_KEY_MALFORMED" &&
            !err.message.includes(value.trim()) &&
            K.aiKeyCryptoProblem() === "malformed" &&
            !K.isAiKeyCryptoConfigured() &&
            quiet(() => K.decryptAiKey(sealed, ctx)) === null,
          `a malformed AI_KEY_ENCRYPTION_KEY (${label}): encryptAiKey throws AiKeyCryptoMalformedError, the problem is "malformed", the message does not quote it, reads are null`,
          `${describe(err)}; problem ${String(K.aiKeyCryptoProblem())}`
        );
      }

      process.env.AI_KEY_ENCRYPTION_KEY = randomBytes(32).toString("base64");
      const b64 = quiet(() => K.encryptAiKey(plain, ctx));
      check(
        K.aiKeyCryptoProblem() === null && b64 !== THREW && K.decryptAiKey(b64, ctx) === plain,
        "a 32-byte key in base64 is accepted too, and round-trips"
      );
      check(
        quiet(() => K.decryptAiKey(sealed, ctx)) === null,
        "…while the envelope written under the earlier key reads as null (a rotation means re-entering keys, never a crash)"
      );
      check(K.keyHint(plain) === plain.slice(-4) && K.keyHint(claudeKey) === claudeKey.slice(-4), "keyHint is the key's last four characters");
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  /* ── 3. validate.ts ──────────────────────────────────────────────────── */
  await section("3. validate.ts: the provider checks, offline", async () => {
    const V = await import("../src/lib/connected-apps/validate");
    const verdict = (r: KeyCheck): string => (r.ok ? "ok" : r.error);
    const BASE = "https://grok-stub.invalid";
    const json = (status: number, body: unknown): Response =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    // The shape xAI's GET /v1/api-key answers with, for a key that may call endpoints.
    const CLEAN = {
      redacted_api_key: "xai-…gate",
      user_id: "gate-user",
      name: "gate",
      create_time: "2026-12-21T00:00:00Z",
      modify_time: "2026-12-21T00:00:00Z",
      modified_by: "gate-user",
      team_id: "gate-team",
      acls: ["api-key:model:*", "api-key:endpoint:*"],
      api_key_id: "gate-key-id",
      team_blocked: false,
      api_key_blocked: false,
      api_key_disabled: false,
    };
    type Seen = { url: string; method: string; bearerIsTheKey: boolean; redirect: string | undefined };
    const grok = async (
      respond: () => Response | Promise<Response>,
      opts: { key?: string; baseUrl?: string | null } = {}
    ): Promise<{ v: string; seen: Seen[] }> => {
      const key = opts.key ?? grokKey;
      const seen: Seen[] = [];
      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push({
          url: urlOf(input),
          method: (init?.method ?? "GET").toUpperCase(),
          bearerIsTheKey: new Headers(init?.headers).get("authorization") === `Bearer ${key}`,
          redirect: init?.redirect,
        });
        return respond();
      }) as typeof fetch;
      const r = await V.checkGrokKey(key, { fetchImpl, ...(opts.baseUrl === null ? {} : { baseUrl: opts.baseUrl ?? BASE }) });
      return { v: verdict(r), seen };
    };

    {
      const { v, seen } = await grok(() => json(200, CLEAN));
      check(
        seen.length === 1 && seen[0]!.url === `${BASE}/v1/api-key` && seen[0]!.method === "GET",
        "checkGrokKey asks GET <base>/v1/api-key, once",
        seen.map((s) => `${s.method} ${s.url}`).join(", ")
      );
      check(seen[0]?.bearerIsTheKey === true, '…with Authorization "Bearer <the pasted key>"');
      check(seen[0]?.redirect === "error", '…and follows no redirect with the key (redirect: "error")');
      check(v === "ok", "200 with a clean key → ok", v);
    }
    {
      const { seen } = await grok(() => json(200, CLEAN), { baseUrl: `${BASE}/` });
      check(seen[0]?.url === `${BASE}/v1/api-key`, "a base with a trailing slash still asks <base>/v1/api-key", seen[0]?.url);
    }
    for (const flag of ["api_key_blocked", "team_blocked", "api_key_disabled"]) {
      const { v } = await grok(() => json(200, { ...CLEAN, [flag]: true }));
      check(v === "KEY_BLOCKED", `200 with ${flag}: true → KEY_BLOCKED`, v);
    }
    {
      const { v } = await grok(() => json(200, { ...CLEAN, acls: [] }));
      check(v === "NO_PERMISSION", "200 with acls [] → NO_PERMISSION", v);
    }
    const statuses: Array<[number, string]> = [
      [400, "INVALID_KEY"],
      [401, "INVALID_KEY"],
      [403, "KEY_BLOCKED"],
      [429, "RATE_LIMITED"],
      [500, "PROVIDER_UNREACHABLE"],
    ];
    for (const [status, want] of statuses) {
      const { v } = await grok(() => json(status, { code: "gate", error: "gate stand-in" }));
      check(v === want, `${status} → ${want}`, v);
    }
    {
      const { v } = await grok(() => {
        throw new TypeError("fetch failed");
      });
      check(v === "PROVIDER_UNREACHABLE", "a fetch that throws → PROVIDER_UNREACHABLE", v);
    }
    {
      const { v } = await grok(() => new Response("<html>not json</html>", { status: 200, headers: { "content-type": "text/html" } }));
      check(v === "PROVIDER_UNREACHABLE", "200 with a body that is not JSON → PROVIDER_UNREACHABLE", v);
    }
    {
      const { v, seen } = await grok(() => json(200, CLEAN), { key: "" });
      check(v === "INVALID_KEY" && seen.length === 0, "an empty key → INVALID_KEY, with no request", v);
    }
    {
      // The deployment's XAI_API_BASE_URL (no opts.baseUrl): plain http to
      // another host must never receive a member's key.
      const savedBase = process.env.XAI_API_BASE_URL;
      const logs: string[] = [];
      try {
        process.env.XAI_API_BASE_URL = "http://grok-stub.invalid";
        const { v, seen } = await capturing(logs, () => grok(() => json(200, CLEAN), { baseUrl: null }));
        check(
          v === "PROVIDER_UNREACHABLE" && seen.length === 0,
          "an XAI_API_BASE_URL that is not https (nor loopback http) is refused: the key is never sent, the check answers PROVIDER_UNREACHABLE",
          `${v}, ${seen.length} request(s)`
        );
        check(logs.every((l) => !l.includes(grokKey)), "…and its warning does not quote the key");
      } finally {
        if (savedBase === undefined) delete process.env.XAI_API_BASE_URL;
        else process.env.XAI_API_BASE_URL = savedBase;
      }
    }

    // ── checkClaudeKey: from source (no request is ever made to check it) ──
    const vsf = parse("src/lib/connected-apps/validate.ts");
    const sdkImport = importsOf(vsf).find((i) => i.from === "@anthropic-ai/sdk" && !i.typeOnly)?.decl;
    const sdkDefault = sdkImport?.importClause?.name?.text;
    const sdkNamed = new Map<string, string>(); // local name → the SDK's export name
    const bindings = sdkImport?.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) sdkNamed.set(el.name.text, (el.propertyName ?? el.name).text);
    }
    const claudeFn = findFunction(vsf, "checkClaudeKey");
    const keyParam = paramName(claudeFn, 0);
    const clients = findAll(claudeFn, ts.isNewExpression).filter(
      (n) => ts.isIdentifier(n.expression) && (n.expression.text === sdkDefault || sdkNamed.get(n.expression.text) === "Anthropic")
    );
    const optsArg = clients[0]?.arguments?.[0];
    const opts = optsArg && ts.isObjectLiteralExpression(optsArg) ? optsArg : undefined;
    const prop = (name: string): TS.PropertyAssignment | undefined =>
      opts?.properties.find((p): p is TS.PropertyAssignment => ts.isPropertyAssignment(p) && propName(p) === name);
    const stringValue = (e: TS.Expression | undefined): string | undefined =>
      !e ? undefined : ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : ts.isIdentifier(e) ? topLevelString(vsf, e.text) : undefined;
    check(
      clients.length === 1 && !!opts && !opts.properties.some(ts.isSpreadAssignment),
      "checkClaudeKey builds the official SDK client once, from an options literal with no spread (nothing from elsewhere can override a field)"
    );
    check(prop("authToken")?.initializer.kind === ts.SyntaxKind.NullKeyword, "…with authToken: null (ANTHROPIC_AUTH_TOKEN is never sent beside the key)");
    check(
      stringValue(prop("baseURL")?.initializer) === "https://api.anthropic.com",
      "…with baseURL https://api.anthropic.com (ANTHROPIC_BASE_URL can never route a member's key elsewhere)",
      String(stringValue(prop("baseURL")?.initializer))
    );
    const retries = prop("maxRetries")?.initializer;
    check(!!retries && ts.isNumericLiteral(retries) && retries.text === "0", "…with maxRetries: 0 (one bounded attempt)");
    const apiKeyInit = prop("apiKey")?.initializer;
    check(
      !!keyParam && !!apiKeyInit && ts.isIdentifier(apiKeyInit) && apiKeyInit.text === keyParam,
      "…and apiKey: the pasted key, its only credential"
    );

    const instanceofRight = findAll(vsf, ts.isBinaryExpression)
      .filter((b) => b.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(b.right))
      .map((b) => (b.right as TS.Identifier).text);
    const mappedClasses = new Set(instanceofRight.map((local) => sdkNamed.get(local)).filter((c): c is string => !!c));
    const REQUIRED = ["AuthenticationError", "PermissionDeniedError", "RateLimitError", "APIConnectionError", "APIError"];
    const unmapped = REQUIRED.filter((c) => !mappedClasses.has(c));
    check(
      unmapped.length === 0,
      "the Claude check maps errors with instanceof on the SDK's own classes (AuthenticationError, PermissionDeniedError, RateLimitError, APIConnectionError, APIError), imported from @anthropic-ai/sdk",
      `no instanceof on: ${unmapped.join(", ")}`
    );
    const sdk = await import("@anthropic-ai/sdk");
    const sdkExports = sdk as unknown as Record<string, unknown>;
    const notExported = [...sdkNamed.values()].filter((n) => typeof sdkExports[n] !== "function");
    check(
      sdkNamed.size > 0 && notExported.length === 0 && typeof sdkExports.default === "function",
      "…and every class it imports is a real export of the installed SDK (an undefined class would throw inside the catch)",
      notExported.join(", ")
    );
    check(
      !has(vsf, (n) => ts.isPropertyAccessExpression(n) && n.name.text === "message"),
      "validate.ts never reads an error's .message: the class decides, never the wording"
    );

    // ── The mapper, lifted out of the source and run over SDK-made errors ──
    const authLocal = [...sdkNamed.entries()].find(([, exported]) => exported === "AuthenticationError")?.[0];
    const mappers = vsf.statements.filter(
      (st): st is TS.FunctionDeclaration =>
        ts.isFunctionDeclaration(st) &&
        !!st.name &&
        st.name.text !== "checkClaudeKey" &&
        has(st, (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(n.right) && n.right.text === authLocal)
    );
    check(mappers.length === 1, "the Claude error mapping is one function of its own, so it can be run without a request", `${mappers.length} candidate(s)`);
    const mapper = mappers[0];
    if (mapper?.name) {
      const js = ts.transpileModule(mapper.getText(vsf).replace(/^export\s+/, ""), {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None },
      }).outputText;
      const logs: string[] = [];
      const grab = (...args: unknown[]): void => {
        logs.push(args.map(asText).join(" "));
      };
      const fakeConsole = { warn: grab, error: grab, log: grab, info: grab, debug: grab };
      const depNames = [...sdkNamed.keys()];
      const depValues = depNames.map((local) => sdkExports[sdkNamed.get(local)!]);
      const mapError = new Function(...depNames, "console", `${js}\nreturn ${mapper.name.text};`)(...depValues, fakeConsole) as (e: unknown) => string;
      const gen = (status: number): unknown =>
        sdk.APIError.generate(status, { type: "error", error: { type: "gate", message: "gate stand-in" } }, undefined, new Headers());
      const cases: Array<[string, unknown, string]> = [
        ["401 (AuthenticationError)", gen(401), "INVALID_KEY"],
        ["403 (PermissionDeniedError)", gen(403), "NO_PERMISSION"],
        ["400 (BadRequestError: an organization-wide key, an organization on hold)", gen(400), "NO_PERMISSION"],
        ["404 (any other 4xx)", gen(404), "NO_PERMISSION"],
        ["429 (RateLimitError)", gen(429), "RATE_LIMITED"],
        ["408 (RequestTimeoutError)", gen(408), "PROVIDER_UNREACHABLE"],
        ["499 (ClientClosedRequestError)", gen(499), "PROVIDER_UNREACHABLE"],
        ["500 (InternalServerError)", gen(500), "PROVIDER_UNREACHABLE"],
        ["529 (OverloadedError)", gen(529), "PROVIDER_UNREACHABLE"],
        ["a connection error", new sdk.APIConnectionError({ message: "gate stand-in" }), "PROVIDER_UNREACHABLE"],
        ["a connection timeout", new sdk.APIConnectionTimeoutError(), "PROVIDER_UNREACHABLE"],
        ["an Error that is not an API answer", new Error(`gate stand-in quoting ${claudeKey}`), "PROVIDER_UNREACHABLE"],
        ["a thrown non-Error", "gate stand-in", "PROVIDER_UNREACHABLE"],
      ];
      for (const [label, err, want] of cases) {
        const got = quiet(() => mapError(err));
        check(got === want, `the Claude check reads ${label} as ${want}`, String(got === THREW ? "it threw" : got));
      }
      check(
        logs.every((l) => !l.includes(claudeKey) && !l.includes("gate stand-in")),
        "…and what it logs of an error is its name, never its message"
      );
    }
  });

  /* ── 4. Source ───────────────────────────────────────────────────────── */
  await section("4. Source: server-only, the gate's inputs, the key never logged or answered", async () => {
    for (const f of ["access", "keyCrypto", "validate", "store", "state"]) {
      const sf = parse(`src/lib/connected-apps/${f}.ts`);
      const head = sf.statements[0];
      check(
        !!head && ts.isImportDeclaration(head) && !head.importClause && ts.isStringLiteral(head.moduleSpecifier) && head.moduleSpecifier.text === "server-only",
        `${f}.ts starts with import "server-only"`
      );
    }

    // access.ts: its header may name what it ignores; its code may not.
    const accessCode = code("src/lib/connected-apps/access.ts");
    const FORBIDDEN_IN_ACCESS: Array<[string, RegExp]> = [
      ["DEMO_MODE", /DEMO_MODE/],
      ["sigma_demo", /sigma_demo/],
      ["cookies", /cookie/i],
      ["user_metadata", /user_metadata/],
      ["sigma_waitlist", /sigma_waitlist/],
      ["demo mode in any spelling", /demo/i],
      ["app_metadata (where the waitlist lives)", /app_metadata/],
      ["the waitlist", /waitlist/i],
      ["next/headers", /next\/headers/],
    ];
    const accessHits = FORBIDDEN_IN_ACCESS.filter(([, re]) => re.test(accessCode)).map(([label]) => label);
    check(
      accessHits.length === 0,
      "access.ts never mentions DEMO_MODE, sigma_demo, cookies, user_metadata or sigma_waitlist (nor demo mode, app_metadata, the waitlist, next/headers) outside its comments",
      `it mentions: ${accessHits.join(", ")}`
    );

    // store.ts
    const ssf = parse("src/lib/connected-apps/store.ts");
    const readFn = findFunction(ssf, "readKeyStatuses");
    const finds = findAll(readFn, ts.isCallExpression).filter((c) => /^prisma\.\w+\.find\w*$/.test(calleeName(c)));
    const everySelects = finds.every((c) => {
      const a = c.arguments[0];
      return !!a && ts.isObjectLiteralExpression(a) && a.properties.some((p) => propName(p) === "select") && !a.properties.some((p) => propName(p) === "include");
    });
    const readsEnvelope = has(readFn, (n) => (ts.isIdentifier(n) || ts.isStringLiteral(n)) && n.text === "encryptedKey");
    check(
      !!readFn && finds.length > 0 && everySelects && !readsEnvelope,
      "store.ts's readKeyStatuses reads through a select that has no encryptedKey (a find without a select would return the envelope)",
      `${finds.length} find(s), every one selecting: ${everySelects}, mentions encryptedKey: ${readsEnvelope}`
    );
    const saveFn = findFunction(ssf, "saveProviderKey");
    const plainParam = paramName(saveFn, 2);
    const writes = findAll(saveFn, ts.isCallExpression).filter((c) => /^prisma\.\w+\.(create|createMany|update|updateMany|upsert)$/.test(calleeName(c)));
    const encryptAt = firstCallAt(saveFn, "encryptAiKey");
    const writeAt = writes.length ? Math.min(...writes.map((w) => w.getStart())) : -1;
    const plainWritten = writes.some((w) => w.arguments.some((a) => !!plainParam && identifiersIn(a).includes(plainParam)));
    check(
      !!plainParam && encryptAt >= 0 && writeAt > encryptAt && !plainWritten,
      "store.ts's saveProviderKey encrypts first and never hands the plain key to the database write"
    );
    const revokeFn = findFunction(ssf, "revokeProviderKey");
    const blanks = findAll(revokeFn, ts.isPropertyAssignment).some(
      (p) => propName(p) === "encryptedKey" && (ts.isStringLiteral(p.initializer) || ts.isNoSubstitutionTemplateLiteral(p.initializer)) && p.initializer.text === ""
    );
    const deletes = findAll(ssf, ts.isCallExpression).some((c) => /\.(delete|deleteMany)$/.test(calleeName(c)));
    check(blanks && !deletes, "removal is a soft revoke: revokeProviderKey blanks encryptedKey, and store.ts never deletes a row");

    // The browser-facing files never touch the envelope.
    const tourFiles = walk("src/components/tour").filter(isTs);
    const browserFacing = ["src/lib/connected-apps/state.ts", KEY_ROUTE, STATE_ROUTE, ...tourFiles];
    const envelopeTouches = browserFacing.filter((f) => /\b(encryptedKey|decryptAiKey)\b/.test(code(f)));
    check(
      tourFiles.length > 0 && envelopeTouches.length === 0,
      `state.ts, the two routes and the tour (${tourFiles.length} files) never mention encryptedKey or decryptAiKey: the browser gets a provider and a hint`,
      envelopeTouches.join(", ")
    );
    const clientImports = tourFiles.flatMap((f) =>
      importsOf(parse(f))
        .filter((i) => !i.typeOnly && SERVER_MODULE.test(i.from))
        .map((i) => `${f} imports ${i.from}`)
    );
    check(clientImports.length === 0, "no tour file imports a server module (server-only, access, keyCrypto, validate, store, state, prisma, auth, admin)", clientImports.join("; "));

    // The POST handler: the gate before the provider and the save.
    const rsf = parse(KEY_ROUTE);
    const post = findFunction(rsf, "POST");
    const accessAt = firstCallAt(post, "getMaxAiAccess");
    const checkAt = firstCallAt(post, "checkProviderKey");
    const saveAt = firstCallAt(post, "saveProviderKey");
    check(!!post && accessAt >= 0 && saveAt > accessAt, "the POST handler calls getMaxAiAccess before saveProviderKey");
    check(accessAt >= 0 && checkAt > accessAt, "…and before checkProviderKey: a locked account's key is never sent to the provider");
    const routeCode = code(KEY_ROUTE);
    const readsHeader = (h: string): boolean => new RegExp(`headers\\.get\\(\\s*["']${h}["']\\s*\\)`, "i").test(routeCode);
    check(
      readsHeader("sec-fetch-site") && readsHeader("origin") && /["']FORBIDDEN_ORIGIN["']/.test(routeCode),
      "the key route has the sec-fetch-site / origin guard, refusing with FORBIDDEN_ORIGIN"
    );

    // No console call logs a key, a body or a caught error whole.
    const LOG_SCOPE = [
      ...walk("src/lib/connected-apps"),
      ...walk("src/app/api/me/ai-keys"),
      ...walk("src/app/api/me/connected-apps"),
      "src/components/tour/KeyModal.tsx",
      "src/components/tour/ConnectedApps.tsx",
    ].filter(isTs);
    const SECRET_WORDS = new Set(["key", "plain", "plainKey", "body", "apiKey", "raw", "encryptedKey", "stored", "headers", "authorization", "Authorization", "message", "stack"]);
    const leaks: string[] = [];
    let consoleCalls = 0;
    for (const f of LOG_SCOPE) {
      for (const call of findAll(parse(f), ts.isCallExpression)) {
        if (!/^console\.\w+$/.test(calleeName(call))) continue;
        consoleCalls++;
        const caught = catchBindingsAround(call);
        for (const arg of call.arguments) {
          const words = [...new Set(identifiersIn(arg).filter((w) => SECRET_WORDS.has(w)))];
          if (words.length) leaks.push(`${f}:${lineOf(call)} mentions ${words.join(", ")}`);
          if (ts.isIdentifier(arg) && caught.has(arg.text)) leaks.push(`${f}:${lineOf(call)} logs the caught error ${arg.text} whole`);
        }
      }
    }
    check(
      consoleCalls > 0 && leaks.length === 0,
      `no console call in the key code (${consoleCalls} across lib/connected-apps, both routes, KeyModal, ConnectedApps) mentions key, plain, body or apiKey (nor raw, encryptedKey, stored, headers, message, stack) or logs a caught error whole`,
      leaks.join("; ")
    );

    // No response carries the key: every NextResponse / Response the routes
    // build, and every local helper that builds one, at every call site.
    const KEY_WORDS = new Set(["key", "raw", "plain", "plainKey", "apiKey", "encryptedKey"]);
    const builtWithKey: string[] = [];
    let responseSites = 0;
    for (const rel of [KEY_ROUTE, STATE_ROUTE]) {
      const sf = parse(rel);
      const builders = new Set(["NextResponse.json", "NextResponse.redirect", "Response.json"]);
      const isResponseNew = (n: TS.Node): boolean =>
        ts.isNewExpression(n) && ts.isIdentifier(n.expression) && /^(Next)?Response$/.test(n.expression.text);
      const helpers = sf.statements.filter((st): st is TS.FunctionDeclaration => ts.isFunctionDeclaration(st) && !!st.name);
      for (let grew = true; grew; ) {
        grew = false;
        for (const fn of helpers) {
          const name = fn.name!.text;
          if (builders.has(name)) continue;
          if (has(fn.body, (n) => (ts.isCallExpression(n) && builders.has(calleeName(n))) || isResponseNew(n))) {
            builders.add(name);
            grew = true;
          }
        }
      }
      each(sf, (n) => {
        if (!((ts.isCallExpression(n) && builders.has(calleeName(n))) || isResponseNew(n))) return;
        responseSites++;
        const args = argsOf(n as TS.CallExpression | TS.NewExpression);
        const words = [...new Set(args.flatMap((a) => identifiersIn(a)).filter((w) => KEY_WORDS.has(w)))];
        if (words.length) builtWithKey.push(`${rel}:${lineOf(n)} (${words.join(", ")})`);
      });
    }
    check(
      responseSites > 0 && builtWithKey.length === 0,
      `no response the two routes build (${responseSites} sites: NextResponse.json and the helpers around it) includes the key`,
      builtWithKey.join("; ")
    );
    const keyVarNode = callsTo(post, "saveProviderKey")[0]?.arguments.at(-1);
    const keyVar = keyVarNode && ts.isIdentifier(keyVarNode) ? keyVarNode.text : undefined;
    const ALLOWED_WITH_KEY = new Set(["looksLikeProviderKey", "checkProviderKey", "saveProviderKey"]);
    const strays =
      keyVar === undefined
        ? []
        : [...findAll(post, ts.isCallExpression), ...findAll(post, ts.isNewExpression)]
            .filter((c) => argsOf(c).some((a) => identifiersIn(a).includes(keyVar)) && !ALLOWED_WITH_KEY.has(calleeName(c)))
            .map((c) => `${calleeName(c) || "(an expression)"} at line ${lineOf(c)}`);
    check(
      !!keyVar && strays.length === 0,
      "in POST the pasted key reaches only looksLikeProviderKey, checkProviderKey and saveProviderKey",
      keyVar ? strays.join("; ") : "saveProviderKey's key argument was not found"
    );
  });

  /* ── 4b. Executed against stubs ──────────────────────────────────────── */
  await section("4b. The MAXX AI gate, the key route and the slide's state, executed against stubs", async () => {
    const stubModule = (rel: string, exports: Record<string, unknown>): void => {
      const p = require.resolve(join(ROOT, rel));
      require.cache[p] = { id: p, filename: p, loaded: true, exports } as unknown as NodeJS.Module;
    };
    // The database is closed: any model read throws, and is recorded.
    const dbTouches: string[] = [];
    const closedDb = new Proxy(
      {},
      {
        get: (_t, k) => {
          if (typeof k === "symbol" || k === "then") return undefined;
          dbTouches.push(String(k));
          throw new Error("verify-connected-apps: the database is closed to this gate");
        },
      }
    );
    type Viewer = { id: string; isAdmin?: boolean | null; email?: string | null };
    let viewer: Viewer | null = null;
    const calls = {
      check: [] as Array<[string, string]>,
      save: [] as Array<[string, string, string]>,
      revoke: [] as Array<[string, string]>,
      storage: 0,
      statuses: 0,
      wallets: 0,
    };
    let providerAnswer: { ok: true } | { ok: false; error: string } = { ok: true };
    let storageAnswer: () => Promise<string> = async () => "ready";
    const STORED = { grok: { connected: true, hint: "AB12" }, claude: { connected: true, hint: "CD34" } };
    let statusesAnswer: () => Promise<unknown> = async () => STORED;
    let walletsAnswer: () => Promise<unknown[]> = async () => [];
    stubModule("src/lib/prisma", { prisma: closedDb });
    stubModule("src/lib/auth", {
      getCurrentUser: async () => viewer,
      requireUser: async () => {
        if (!viewer) throw new Error("UNAUTHENTICATED");
        return viewer;
      },
    });
    stubModule("src/lib/rateLimit", { rateLimit: async () => ({ ok: true }) });
    stubModule("src/lib/connected-apps/store", {
      keyStorage: async () => {
        calls.storage++;
        return storageAnswer();
      },
      keyTableExists: async () => true,
      readKeyStatuses: async () => {
        calls.statuses++;
        return statusesAnswer();
      },
      saveProviderKey: async (userId: string, provider: string, plainKey: string) => {
        calls.save.push([userId, provider, plainKey]);
        return { connected: true, hint: plainKey.slice(-4) };
      },
      revokeProviderKey: async (userId: string, provider: string) => {
        calls.revoke.push([userId, provider]);
      },
    });
    // The wallets made for this account's models (Max's own store reads them).
    stubModule("src/lib/max/agent/store", {
      walletsOf: async () => {
        calls.wallets++;
        return walletsAnswer();
      },
    });
    // Replaces the real module §3 loaded: the route must get this one.
    stubModule("src/lib/connected-apps/validate", {
      checkProviderKey: async (provider: string, key: string) => {
        calls.check.push([provider, key]);
        return providerAnswer;
      },
    });
    const reset = (): void => {
      calls.check.length = 0;
      calls.save.length = 0;
      calls.revoke.length = 0;
      calls.storage = 0;
      calls.statuses = 0;
      calls.wallets = 0;
      providerAnswer = { ok: true };
      storageAnswer = async () => "ready";
      statusesAnswer = async () => STORED;
      walletsAnswer = async () => [];
    };

    const ENV = ["FOUNDER_EMAIL", "NEXT_PUBLIC_DEMO_MODE", "AI_KEY_ENCRYPTION_KEY"] as const;
    const saved = ENV.map((k) => [k, process.env[k]] as const);
    try {
      // admin.ts reads FOUNDER_EMAIL once, when it loads (just below).
      process.env.FOUNDER_EMAIL = "founder@sigma.test";
      const A = await import("../src/lib/connected-apps/access");
      const LOCKED_OUT = { unlocked: false, reason: "UNAUTHENTICATED" };
      const NOT_SUBSCRIBED = { unlocked: false, reason: "NOT_SUBSCRIBED" };
      const ADMIN = { unlocked: true, via: "ADMIN" };
      check(same(await A.getMaxAiAccess(null), LOCKED_OUT), "getMaxAiAccess(null) → locked, UNAUTHENTICATED");
      check(
        same(await A.getMaxAiAccess({ isAdmin: false, email: "member@sigma.test" }), NOT_SUBSCRIBED),
        "a member who is not an admin → locked, NOT_SUBSCRIBED (no Max AI subscription exists yet)"
      );
      check(
        same(await A.getMaxAiAccess({ isAdmin: null, email: null }), NOT_SUBSCRIBED) && same(await A.getMaxAiAccess({}), NOT_SUBSCRIBED),
        "…as is an account with no flags at all"
      );
      check(same(await A.getMaxAiAccess({ isAdmin: true, email: "member@sigma.test" }), ADMIN), "an admin (isAdmin) → unlocked, via ADMIN");
      check(same(await A.getMaxAiAccess({ isAdmin: false, email: "Founder@Sigma.TEST" }), ADMIN), "FOUNDER_EMAIL, in any case → unlocked, via ADMIN");
      process.env.NEXT_PUBLIC_DEMO_MODE = "1";
      const lookalike = {
        isAdmin: false,
        email: "member@sigma.test",
        user_metadata: { maxx: true, subscribed: true, plan: "MAXX" },
        app_metadata: { sigma_waitlist: { maxx: { at: "2026-12-21T00:00:00Z", from: "tour" } } },
        sigma_demo: "1",
        subscription: { kind: "MAXX", status: "ACTIVE" },
      };
      check(
        same(await A.getMaxAiAccess(lookalike), NOT_SUBSCRIBED),
        "a member carrying user_metadata, a waitlist place, a demo flag and a subscription-looking field, under NEXT_PUBLIC_DEMO_MODE=1, is still locked"
      );
      check(dbTouches.length === 0, "…and no decision touched the database", dbTouches.join(", "));

      // ── The key route ──
      const R = await import("../src/app/api/me/ai-keys/[provider]/route");
      const ORIGIN = "https://sigma.test";
      const member: Viewer = { id: `cgatemember${tail().slice(0, 8)}`, isAdmin: false, email: "member@sigma.test" };
      const admin: Viewer = { id: `cgateadmin${tail().slice(0, 8)}`, isAdmin: true, email: "admin@sigma.test" };
      const founder: Viewer = { id: `cgatefounder${tail().slice(0, 8)}`, isAdmin: false, email: "founder@sigma.test" };
      const routeLogs: string[] = [];
      type Answer = { status: number; text: string; body: Record<string, unknown> | null; noStore: boolean };
      const toAnswer = async (res: Response): Promise<Answer> => {
        const text = await res.text();
        let body: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(text);
          if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
        } catch {
          body = null;
        }
        return { status: res.status, text, body, noStore: /no-store/.test(res.headers.get("cache-control") ?? "") };
      };
      const headersFor = (over: Record<string, string | null>): Record<string, string> => {
        const base: Record<string, string | null> = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: ORIGIN, ...over };
        return Object.fromEntries(Object.entries(base).filter((e): e is [string, string] => e[1] !== null));
      };
      const post = (provider: string, key: string, over: Record<string, string | null> = {}): Promise<Answer> =>
        capturing(routeLogs, async () =>
          toAnswer(
            await R.POST(
              new Request(`${ORIGIN}/api/me/ai-keys/${provider}`, { method: "POST", headers: headersFor(over), body: JSON.stringify({ key }) }),
              { params: Promise.resolve({ provider }) }
            )
          )
        );
      const del = (provider: string, over: Record<string, string | null> = {}): Promise<Answer> =>
        capturing(routeLogs, async () =>
          toAnswer(
            await R.DELETE(
              new Request(`${ORIGIN}/api/me/ai-keys/${provider}`, { method: "DELETE", headers: headersFor({ "content-type": null, ...over }) }),
              { params: Promise.resolve({ provider }) }
            )
          )
        );
      const refusal = (a: Answer, status: number, error: string): boolean => a.status === status && a.body?.ok === false && a.body?.error === error;
      const untouched = (): boolean => calls.check.length === 0 && calls.save.length === 0 && calls.revoke.length === 0;
      const says = (a: Answer): string => `${a.status} ${a.body ? asText(a.body) : "(not JSON)"}`;

      reset();
      viewer = null;
      let a = await post("grok", grokKey);
      check(refusal(a, 401, "UNAUTHENTICATED") && untouched(), "POST signed out → 401 UNAUTHENTICATED; nothing checked or saved", says(a));
      reset();
      viewer = member;
      a = await post("grok", grokKey);
      check(
        refusal(a, 403, "NOT_SUBSCRIBED") && untouched(),
        "POST by a member who is not an admin → 403 NOT_SUBSCRIBED; the key is neither sent to the provider nor saved",
        says(a)
      );
      reset();
      viewer = admin;
      a = await post("grok", grokKey, { "sec-fetch-site": "cross-site" });
      check(refusal(a, 403, "FORBIDDEN_ORIGIN") && untouched(), "POST from another site (Sec-Fetch-Site: cross-site), even an admin's → 403 FORBIDDEN_ORIGIN", says(a));
      reset();
      a = await post("grok", grokKey, { "sec-fetch-site": null, origin: "https://elsewhere.invalid" });
      check(refusal(a, 403, "FORBIDDEN_ORIGIN") && untouched(), "…and with no Fetch Metadata, a foreign Origin → 403 FORBIDDEN_ORIGIN", says(a));
      reset();
      a = await post("grok", grokKey, { "content-type": "text/plain" });
      check(refusal(a, 400, "BAD_REQUEST") && untouched(), "POST that is not application/json (what an HTML form could send) → 400 BAD_REQUEST", says(a));
      reset();
      a = await post("chatgpt", grokKey);
      check(refusal(a, 404, "NOT_FOUND") && untouched(), "POST for chatgpt (no key provider) → 404 NOT_FOUND", says(a));
      reset();
      a = await post("grok", claudeKey);
      check(refusal(a, 422, "WRONG_PROVIDER") && untouched(), "a Claude-shaped key on grok → 422 WRONG_PROVIDER, never sent to xAI", says(a));
      reset();
      providerAnswer = { ok: false, error: "INVALID_KEY" };
      a = await post("grok", grokKey);
      check(
        refusal(a, 422, "INVALID_KEY") && calls.check.length === 1 && calls.save.length === 0,
        "a key the provider refuses → 422 INVALID_KEY, and nothing is saved",
        says(a)
      );
      reset();
      a = await post("grok", grokKey);
      const savedOne = calls.save[0];
      check(
        a.status === 200 &&
          same(a.body, { ok: true, status: { connected: true, hint: grokKey.slice(-4) } }) &&
          calls.check.length === 1 &&
          calls.check[0]![0] === "grok" &&
          calls.check[0]![1] === grokKey &&
          calls.save.length === 1 &&
          !!savedOne &&
          savedOne[0] === admin.id &&
          savedOne[1] === "grok" &&
          savedOne[2] === grokKey,
        "an admin's Grok key: checked with the provider once, saved once for that account, answered { ok, status: connected + last four }",
        says(a)
      );
      check(!a.text.includes(grokKey) && a.noStore, "…the answer never carries the key, and is never cached");
      reset();
      viewer = founder;
      a = await post("claude", claudeKey);
      check(
        a.status === 200 && calls.save.length === 1 && calls.save[0]![0] === founder.id && calls.save[0]![1] === "claude" && !a.text.includes(claudeKey),
        "FOUNDER_EMAIL's account saves a Claude key the same way",
        says(a)
      );
      reset();
      viewer = member;
      a = await del("grok", { "sec-fetch-site": "cross-site" });
      check(refusal(a, 403, "FORBIDDEN_ORIGIN") && untouched(), "DELETE from another site → 403 FORBIDDEN_ORIGIN; nothing removed", says(a));
      reset();
      a = await del("grok");
      check(
        a.status === 200 && a.body?.ok === true && calls.revoke.length === 1 && calls.revoke[0]![0] === member.id && calls.revoke[0]![1] === "grok",
        "DELETE from the app removes the account's own key (no MAXX AI needed to remove one)",
        says(a)
      );
      check(
        routeLogs.every((l) => !l.includes(grokKey) && !l.includes(claudeKey)),
        `the route logged nothing that quotes a key (${routeLogs.length} line(s))`
      );
      check(dbTouches.length === 0, "…and ran without touching the database", dbTouches.join(", "));

      // ── The slide's state ──
      // A known-good encryption key, so a locked account's storage is "ready"
      // from the key alone (no table probe).
      process.env.AI_KEY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
      dbTouches.length = 0;
      const St = await import("../src/lib/connected-apps/state");
      const stateLogs: string[] = [];
      const state = (u: Viewer | null): Promise<unknown> =>
        capturing(stateLogs, () => St.getConnectedAppsState(u).then((s) => s as unknown, () => THREW as unknown));
      type Shape = { unlocked?: unknown; modelWallet?: unknown; storage?: unknown; keys?: unknown };
      const NO_KEYS = { grok: { connected: false, hint: null }, claude: { connected: false, hint: null } };
      reset();
      let s = (await state(null)) as Shape | typeof THREW;
      check(
        s !== THREW && s.unlocked === false && !("modelWallet" in s) && calls.wallets === 0 && same(s.keys, NO_KEYS),
        "getConnectedAppsState(null) → locked, no keys, and nobody's wallets are asked for"
      );
      reset();
      s = (await state(member)) as Shape | typeof THREW;
      check(
        s !== THREW && s.unlocked === false && same(s.keys, NO_KEYS) && calls.statuses === 0 && calls.storage === 0 && s.storage === "ready",
        "a member → locked, NO_KEY for both, and the key rows are never read (no key-table query at all)",
        s === THREW ? "it threw" : `${asText(s)}; reads ${calls.statuses}, probes ${calls.storage}`
      );
      check(s !== THREW && !("modelWallet" in s), "…and with no wallet of a model's, nothing is said of one");
      reset();
      walletsAnswer = async () => [{}];
      s = (await state(member)) as Shape | typeof THREW;
      check(
        s !== THREW && s.unlocked === false && s.modelWallet === true && same(s.keys, NO_KEYS) && calls.statuses === 0,
        "a member whose model still holds a wallet → locked all the same, and told that there is one: its money stays in reach",
        s === THREW ? "it threw" : asText(s)
      );
      reset();
      walletsAnswer = async () => {
        throw new Error("verify-connected-apps: the wallets are unreadable");
      };
      s = (await state(member)) as Shape | typeof THREW;
      check(s !== THREW && s.unlocked === false && !("modelWallet" in s), "…and one whose wallets cannot be read → locked, without throwing");
      reset();
      s = (await state(admin)) as Shape | typeof THREW;
      check(
        s !== THREW && s.unlocked === true && !("modelWallet" in s) && s.storage === "ready" && same(s.keys, STORED) && calls.statuses === 1,
        "an admin → unlocked, with the stored keys as store.ts reads them (provider and hint)",
        s === THREW ? "it threw" : asText(s)
      );
      reset();
      const unreadable = {
        id: "cgateunreadable",
        get isAdmin(): boolean {
          throw new Error("verify-connected-apps: an unreadable account");
        },
        email: null,
      };
      s = (await state(unreadable)) as Shape | typeof THREW;
      check(s !== THREW && s.unlocked === false && same(s.keys, NO_KEYS), "an account the gate cannot read → locked (the fallback), without throwing");
      reset();
      statusesAnswer = async () => {
        throw new Error("verify-connected-apps: the key rows are unreadable");
      };
      s = (await state(admin)) as Shape | typeof THREW;
      check(s !== THREW && s.unlocked === true && same(s.keys, NO_KEYS), "an admin whose key rows cannot be read → NO_KEY for both, without throwing");
      reset();
      storageAnswer = async () => {
        throw new Error("verify-connected-apps: the probe failed");
      };
      s = (await state(admin)) as Shape | typeof THREW;
      check(
        s !== THREW && s.storage === "not_migrated" && same(s.keys, NO_KEYS) && calls.statuses === 0,
        "…and one whose storage probe fails → the fallback storage (not_migrated), no rows read, without throwing"
      );
      const ownReads = [...new Set(dbTouches)];
      check(
        ownReads.every((t) => t === "xAccount"),
        "state.ts's own database read is the X row only: the key rows go through store.ts, the models' wallets through Max's",
        ownReads.join(", ")
      );
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  /* ── 5. Tour wiring ──────────────────────────────────────────────────── */
  await section("5. Tour wiring", async () => {
    const T = await import("../src/components/tour/tourSlides");
    const Shared = await import("../src/components/tour/tour-shared");
    const keys = T.SLIDES.map((s) => s.key as string);
    const maxxAt = keys.indexOf("maxx");
    const connectAt = keys.indexOf("connect");
    check(maxxAt >= 0 && connectAt === maxxAt + 1, `SLIDES has "connect" directly after "maxx" (maxx ${maxxAt}, connect ${connectAt})`);
    check(new Set(keys).size === keys.length, "…and no slide key twice");
    check(
      Shared.TOUR_SLIDE_COUNT === T.SLIDES.length,
      `TOUR_SLIDE_COUNT (${Shared.TOUR_SLIDE_COUNT}) equals SLIDES.length (${T.SLIDES.length})`
    );
    check(T.VISUALS.connect?.kind === "apps", "VISUALS.connect exists (the four apps' marks)");
    check(/\.kind\s*===\s*["']apps["']/.test(code("src/components/tour/TourVisual.tsx")), '…and TourVisual draws the "apps" kind');

    const osf = parse("src/components/tour/TourOverlay.tsx");
    // Functions in the file that look for an open <dialog>.
    const dialogHelpers = new Set<string>();
    for (const st of osf.statements) {
      if (!st.getText(osf).includes("dialog[open]")) continue;
      if (ts.isFunctionDeclaration(st) && st.name) dialogHelpers.add(st.name.text);
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) dialogHelpers.add(d.name.text);
      }
    }
    const isDialogCheck = (n: TS.Node): boolean =>
      ts.isCallExpression(n) &&
      ((ts.isIdentifier(n.expression) && dialogHelpers.has(n.expression.text)) ||
        (calleeName(n).endsWith(".querySelector") && (firstStringArg(n) ?? "").includes("dialog[open]")));
    const keydownHandlers = findAll(osf, ts.isCallExpression)
      .filter((c) => calleeName(c).endsWith("addEventListener") && firstStringArg(c) === "keydown")
      .map((c) => {
        const h = c.arguments[1];
        return h && ts.isIdentifier(h) ? declaredNear(c, h.text) : h;
      });
    const handler = keydownHandlers[0];
    const dialogChecks = findAll(handler, (n): n is TS.CallExpression => isDialogCheck(n)).sort((p, q) => p.getStart() - q.getStart());
    const escapes = findAll(handler, ts.isStringLiteral).filter((l) => l.text === "Escape").map((l) => l.getStart());
    const firstCheck = dialogChecks[0];
    const returnsAtOnce = (n: TS.Node): boolean => {
      for (let p: TS.Node | undefined = n.parent; p && p !== handler; p = p.parent) {
        const stmt = p;
        if (ts.isIfStatement(stmt)) {
          const then = stmt.thenStatement;
          return ts.isReturnStatement(then) || (ts.isBlock(then) && !!then.statements[0] && ts.isReturnStatement(then.statements[0]));
        }
      }
      return false;
    };
    check(
      keydownHandlers.length === 1 && !!handler && !!firstCheck && escapes.length > 0 && firstCheck.getStart() < Math.min(...escapes) && returnsAtOnce(firstCheck),
      "TourOverlay's key handler checks for an open dialog and returns before Escape, Tab or the arrows act",
      `${keydownHandlers.length} keydown handler(s); dialog helpers: ${[...dialogHelpers].join(", ") || "none"}`
    );
    const touchHandlers = findAll(osf, ts.isJsxAttribute)
      .filter((at) => ts.isIdentifier(at.name) && /^onTouch(Start|End|Move)$/.test(at.name.text))
      .map((at) => {
        const e = at.initializer && ts.isJsxExpression(at.initializer) ? at.initializer.expression : undefined;
        return { name: (at.name as TS.Identifier).text, fn: e && ts.isIdentifier(e) ? declaredNear(at, e.text) : e };
      });
    const unguarded = touchHandlers.filter((t) => !t.fn || !has(t.fn, isDialogCheck)).map((t) => t.name);
    check(
      touchHandlers.length >= 2 && unguarded.length === 0,
      `…and so do its swipe handlers (${touchHandlers.map((t) => t.name).join(", ")})`,
      `unguarded: ${unguarded.join(", ")}`
    );
    const sheet = code("src/components/tour/KeyModal.tsx");
    check(
      /<dialog\b/.test(sheet) && /\.showModal\(\)/.test(sheet),
      "KeyModal is a native <dialog> opened with showModal(): the element TourOverlay's dialog[open] test sees"
    );
    check(
      /if\s*\(\s*process\.env\.NODE_ENV\s*!==\s*["']development["']\s*\)\s*notFound\(\)/.test(code("src/app/tour-preview/page.tsx")),
      "/tour-preview, whose slide state comes from the URL, hard-404s outside next dev"
    );
  });

  /* ── 6. Onboarding ───────────────────────────────────────────────────── */
  await section("6. Onboarding: Connect X left the steps", async () => {
    const S = await import("../src/components/onboarding/steps/steps");
    const ids = S.STEP_IDS as readonly string[];
    check(!ids.includes("connectx") && !S.isStepId("connectx"), `STEP_IDS has no "connectx" (${ids.join(", ")})`);
    const kept = ["platforms", "name", "photos", "bio"].map((id) => ids.indexOf(id));
    check(kept.every((at, i) => at >= 0 && (i === 0 || at > kept[i - 1]!)), "…and keeps Platforms, Name, Photos and Bio, in that order");
    check(
      typeof S.parseXResult === "function" &&
        same(S.parseXResult("connected", "gate_reason"), { code: "connected", reason: "gate_reason" }) &&
        S.parseXResult("not-a-code", null) === null,
      "steps.ts still exports parseXResult (the tour reads ?x= with it)"
    );
    check(!/ConnectXStep/.test(code("src/components/onboarding/steps/ProfileSteps.tsx")), "ProfileSteps no longer imports or mounts ConnectXStep");
  });

  /* ── 7. SQL ──────────────────────────────────────────────────────────── */
  await section("7. prisma/sql/2026-12-21-ai-provider-keys.sql", () => {
    const SQL = "prisma/sql/2026-12-21-ai-provider-keys.sql";
    const exists = existsSync(join(ROOT, SQL));
    check(exists, `${SQL} exists`);
    if (!exists) return;
    const raw = read(SQL);
    const sql = stripSqlComments(raw);
    check(/NOT YET APPLIED/.test(raw), "it says NOT YET APPLIED");
    check(/\bCREATE\s+TABLE\s+"AiProviderKey"\s*\(/i.test(sql), 'it creates "AiProviderKey"');
    const inList = /\bCHECK\s*\(\s*"?provider"?\s+IN\s*\(([^)]*)\)\s*\)/i.exec(sql)?.[1] ?? "";
    const allowed = inList
      .split(",")
      .map((v) => v.trim().replace(/^'(.*)'$/, "$1"))
      .filter(Boolean)
      .sort()
      .join(",");
    check(allowed === "claude,grok", "…with the provider CHECK holding the column to 'grok' and 'claude'", allowed || "no CHECK on provider");
    check(/\bALTER\s+TABLE\s+"AiProviderKey"\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(sql), "…and ENABLE ROW LEVEL SECURITY on it");
    const destructive = (
      [
        ["DROP", /\bDROP\b/i],
        ["TRUNCATE", /\bTRUNCATE\b/i],
        ["DELETE FROM", /\bDELETE\s+FROM\b/i],
      ] as Array<[string, RegExp]>
    )
      .filter(([, re]) => re.test(sql))
      .map(([w]) => w);
    check(destructive.length === 0, "no DROP, TRUNCATE or DELETE FROM outside its comments", destructive.join(", "));
    const targets = [...sql.matchAll(/\bALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?((?:"[^"]+"|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|[\w$]+))?)/gi)].map((m) =>
      m[1]!.replace(/"/g, "").replace(/\s+/g, "").replace(/^public\./i, "")
    );
    const foreign = targets.filter((t) => t !== "AiProviderKey");
    check(
      targets.length > 0 && foreign.length === 0,
      `every ALTER TABLE (${targets.length}) is on "AiProviderKey" ("User" is only the foreign key's target)`,
      foreign.join(", ")
    );
    check(
      !/\bINSERT\s+INTO\b/i.test(sql) && !/\bUPDATE\s+(?:ONLY\s+)?(?:"[^"]+"|[\w$.]+)\s+SET\b/i.test(sql),
      "and it writes no row (no INSERT, no UPDATE … SET)"
    );
    check(/^\s*BEGIN\s*;/i.test(sql) && /\bCOMMIT\s*;\s*$/i.test(sql), "it runs in one transaction (BEGIN … COMMIT)");
    const model = /^model\s+AiProviderKey\s*\{([\s\S]*?)^\}/m.exec(read("prisma/schema.prisma"))?.[1] ?? "";
    check(
      /\bCREATE\s+UNIQUE\s+INDEX\s+"[^"]+"\s+ON\s+"AiProviderKey"\s*\(\s*"userId"\s*,\s*"provider"\s*\)/i.test(sql) &&
        /@@unique\(\[\s*userId\s*,\s*provider\s*\]\)/.test(model),
      'its unique index on ("userId", "provider") matches schema.prisma\'s @@unique([userId, provider]), which store.ts upserts on'
    );
  });

  /* ── 8. The scrapped name ────────────────────────────────────────────── */
  await section("8. The scrapped fee kind's name, nowhere in this build", () => {
    // Assembled, so this file never says it either (CLAUDE.md).
    const word = ["cash", "back"].join("");
    const said = new RegExp(word, "i");
    check(
      said.test(`The ${word[0]!.toUpperCase()}${word.slice(1)} kind`) && said.test(word.toUpperCase()) && !said.test("cash flow, back office"),
      "(control) the matcher finds the word in any case, and only the word"
    );
    const scanned = [
      ...walk("src/lib/connected-apps"),
      ...walk("src/app/api/me"),
      ...walk("src/components/tour"),
      ...walk("src/app/tour-preview"),
      "prisma/sql/2026-12-21-ai-provider-keys.sql",
      "scripts/verify-connected-apps.ts",
    ];
    const saying = scanned.filter((f) => said.test(read(f)));
    check(
      scanned.length > 20 && saying.length === 0,
      `no file under src/lib/connected-apps, src/app/api/me, src/components/tour or src/app/tour-preview, nor the SQL, nor this gate says it (${scanned.length} files)`,
      saying.join(", ")
    );
  });

  /* ── Closing: the run itself ─────────────────────────────────────────── */
  console.log("\n── The run itself ──");
  check(
    blockedFetches.length === 0,
    "no request left the process (fetch was closed for the whole run)",
    `${blockedFetches.length} attempt(s): ${[...new Set(blockedFetches)].join(", ")}`
  );

  console.log(`\n${failures === 0 ? "✓ verify-connected-apps: all checks passed" : `✗ verify-connected-apps: ${failures} check(s) failed`}\n`);
  process.exit(failures === 0 ? 0 : 1);
}

/** SQL without its comments (`--` to the end of the line, and block
 *  comments), leaving quoted strings and identifiers whole. */
function stripSqlComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const d = src[i + 1];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === c) {
          if (src[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "-" && d === "-") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && d === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      out += " ";
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

main().catch((e) => {
  console.error("verify-connected-apps crashed:", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  process.exit(1);
});
