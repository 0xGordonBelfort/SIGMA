/**
 * verify-equities-link.ts — the consent sheet's optional third row, Robinhood
 * equities (founder, 2026-12-21 and 2026-12-22: "The checkbox in the terms
 * block IS the consent ... No redirect, no modal, no secondary friction after
 * continue"), asserted mechanically: the tick's carry to the account, the
 * record, the two routes that write it, the handshake's state and the two
 * surfaces that draw it.
 *
 * NO NETWORK: global fetch is closed for the whole run (an attempt is a
 * failure, reported at the end). NO DATABASE, NO ACCOUNT: the routes run
 * against stubbed sessions, a stubbed Auth admin client that only records
 * what it was asked to write, and a stubbed cookie store. The browser half
 * (consentCookie.ts) runs against a cookie jar and a sessionStorage made
 * here, not in a browser.
 *
 * ── SWITCHED OFF, AND ON ──
 * The link is off since 2027-01-01 (src/lib/equities/linkSwitch.ts), unless
 * the deployment says otherwise. Everything numbered below holds while it is
 * on; "off" stands beside each part that has an off state: nothing of the
 * link shows, its cookie and its record are neither read nor written, its
 * route is a 404 that reads nothing, and the sheet is, mark for mark, the one
 * without the third row (drawn here in both states, as 0).
 *
 * ── WHAT IT PROVES ──
 *   0. The sheet, drawn twice: off, it has two rows and no word of Robinhood,
 *      and is exactly the one drawn on with its third row taken out.
 *   1. linkSwitch.ts: imports nothing; on for "1" and for nothing else.
 *      robinhoodLink.ts, the shared contract: imports nothing; the record's
 *      shape; hasEquitiesAuthorization is true for a current record only;
 *      stateFromResponse takes the three states and nothing else; its own
 *      app_metadata key; the route its URL names exists.
 *   2. linkState.ts, the link's state and its start: server-only, imports
 *      the contract and nothing else, reaches no network; no authorization →
 *      "none"; an authorization → today's fixed answer, "failed" /
 *      UNAVAILABLE; a start answers the same, and the read never calls
 *      the start; the file cannot answer "connected" (there is no grant
 *      store yet: the build that adds one updates this check on purpose).
 *   3. consentCookie.ts, the tick's carry, executed: a ticked Agree sets the
 *      second cookie to the agreement's own id with the first cookie's
 *      lifetime and attributes; an unticked Agree sets none and clears an
 *      earlier one; the code step reads the tick only for its own live
 *      agreement and its own address, and uses both cookies up; a tick left
 *      by an earlier agreement never attaches to a later one; a copy of the
 *      tab made before the code went out gets nothing. Off: the second cookie
 *      is never set, read or cleared.
 *   4. consent.ts, the record: ticked → the consent and the authorization in
 *      ONE write with one time; unticked → the consent alone, the other key
 *      not touched; recordConsent is consent.ts's only export. Off: the
 *      consent alone, whatever the caller says.
 *   5. POST /api/me/consent: signed out → 401, nothing written; only a
 *      literal `equities: true` records the authorization, and only on a
 *      same-origin JSON request (any other request records the consent as
 *      before and nothing for the row); a bad body → 400. Off: the consent
 *      alone.
 *   6. /auth/callback: the tick is recorded only when its cookie holds the
 *      id of the agreement this sign-in came back with; both cookies are
 *      cleared after; no match → nothing recorded, nothing cleared. Off: the
 *      second cookie is neither read nor cleared.
 *   7. POST /api/me/equities-link: sign-in, origin, JSON and rate-limit
 *      refusals; otherwise the link's state; a thrown error is a JSON 500
 *      that logs no message. It never calls the Auth admin API, so it
 *      records no authorization (the settings card shows no authorization
 *      sentence, so no record may claim one was read there); every answer
 *      the gate produces is no-store. A frozen account is refused because
 *      getCurrentUser answers null for one (read from src/lib/auth.ts). Off:
 *      404 to everybody, before the session or the limit is read.
 *   8. Source: Agree waits for the first two boxes only; the third row is a
 *      plain tick, unticked by default on both screens; the sheet makes no
 *      request and no redirect, and both parents hand it a plain state
 *      setter; the parents send the tick with the agreement; the card uses
 *      the state it is handed, its control reads Connect and keeps its
 *      width and its focus while a request is out, and neither it,
 *      the sheet nor the failure text carries a build-status label; a failed
 *      tap is an error after the tap, mounted as its own element; an
 *      authorization with no link is a quiet status; no client file imports
 *      the server's state; no other file under src/ names the
 *      authorization's key; and no file under src/ names a robinhood.com
 *      host outside Robinhood Chain's (no start, no redirect, no token
 *      call). Every file that shows, reads or writes the link asks the
 *      switch, and nobody else does: the sheet, its cookie, the two routes
 *      and the record, the settings page, the Connect route, and the phone's
 *      Connect apps with the row that opens it.
 *
 * ── RUNNING ──
 *   npx tsx scripts/verify-equities-link.ts    # or: npm run verify:equities-link
 * Some modules under test start with `import "server-only"`, which throws
 * under Node's default export condition; like scripts/verify-connected-apps.ts,
 * this file detects the plain invocation and re-executes itself under
 * `--conditions=react-server`. Part 0 draws with react-dom, which that
 * condition takes away, so it runs first, before that. Exit 0 = all pass, 1 =
 * any failure.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "..");

// ── Re-exec under the react-server condition when needed ──
function serverOnlyIsInert(): boolean {
  try {
    return require.resolve("server-only").endsWith("empty.js");
  } catch {
    return false;
  }
}

/** The switch under test, as a deployment sets it. */
const FLAG = "NEXT_PUBLIC_SIGMA_EQUITIES_LINK";
function link(on: boolean): void {
  if (on) process.env[FLAG] = "1";
  else delete process.env[FLAG];
}

/* ── 0. The sheet, drawn in both states ──────────────────────────────── */
/** Draws the real sheet with the link off and on. How many checks failed. */
function drawTheSheet(): number {
  console.log("\n── 0. ConsentSheet.tsx, drawn with the link off and on ──");
  let failed = 0;
  const check = (ok: boolean, msg: string): void => {
    if (!ok) failed++;
    console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  };
  /* eslint-disable @typescript-eslint/no-require-imports -- after the switch is set, and only in this process */
  require("./lib/css-modules");
  const { createElement } = require("react") as typeof import("react");
  const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
  const { ConsentSheet } = require("../src/components/signin/ConsentSheet") as typeof import("../src/components/signin/ConsentSheet");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const draw = (on: boolean, mode: "overlay" | "gate"): string => {
    link(on);
    return renderToStaticMarkup(
      createElement(ConsentSheet, {
        open: true,
        mode,
        ticks: { trading: true, terms: true, equities: true },
        onTicksChange: () => undefined,
        onAgree: () => undefined,
      })
    );
  };
  const rows = (html: string): number => (html.match(/role="checkbox"/g) ?? []).length;
  const ROW = '<div class="flex items-start gap-3">';
  const AFTER_ROWS = '</div><div class="flex text-[14px] font-semibold">';
  for (const mode of ["overlay", "gate"] as const) {
    const off = draw(false, mode);
    const on = draw(true, mode);
    check(rows(off) === 2 && !/robinhood|equit/i.test(off), `${mode}, off: two rows, and no word of Robinhood`);
    check(rows(on) === 3 && on.includes("Robinhood equities"), `${mode}, on: the third row stands`);
    const from = on.lastIndexOf(ROW);
    const to = on.indexOf(AFTER_ROWS);
    check(from > 0 && to > from && on.slice(0, from) + on.slice(to) === off, `${mode}: off is the same sheet, mark for mark, with that row taken out`);
  }
  return failed;
}

if (!serverOnlyIsInert()) {
  let drawn = 1;
  try {
    drawn = drawTheSheet();
  } catch (e) {
    console.log(`  FAIL  the sheet could not be drawn: ${e instanceof Error ? e.message : String(e)}`);
  }
  const nodeOptions = `${process.env.NODE_OPTIONS ?? ""} --conditions=react-server`.trim();
  const r = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [__filename], {
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
  });
  if (drawn > 0) console.log(`verify-equities-link: ${drawn} FAILED in part 0, above`);
  process.exit(drawn > 0 ? 1 : (r.status ?? 1));
}

// Imports of the modules under test come AFTER the re-exec guard on purpose
// (tsx hoists static imports), so they are dynamic.
async function main(): Promise<void> {
  // ── The network is closed for the whole run ──
  const blockedFetches: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    let where = "(an unparseable URL)";
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      where = new URL(url).origin;
    } catch {
      // keep the placeholder
    }
    blockedFetches.push(where);
    throw new TypeError("verify-equities-link: the network is closed to this gate");
  }) as typeof fetch;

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
  const canon = (v: unknown): string =>
    JSON.stringify(v, (_k, x: unknown) =>
      x && typeof x === "object" && !Array.isArray(x)
        ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : x
    );
  const same = (a: unknown, b: unknown): boolean => canon(a) === canon(b);
  const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
  // On from here; a part that has an off state asks for it with switchedOff.
  link(true);
  const switchedOff = async (body: () => Promise<void> | void): Promise<void> => {
    link(false);
    try {
      await body();
    } finally {
      link(true);
    }
  };
  /** A source file as code: comments out, strings and JSX text kept. */
  const code = (rel: string): string => stripComments(read(rel), rel);
  /** Every module a file imports (static, dynamic or require). */
  const importsOf = (src: string): string[] =>
    [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)].map((m) => m[1]!);

  const SWITCH = "src/lib/equities/linkSwitch.ts";
  const SHARED = "src/lib/equities/robinhoodLink.ts";
  const STATE = "src/lib/equities/linkState.ts";
  const SHEET = "src/components/signin/ConsentSheet.tsx";
  const FRONT = "src/components/signin/FrontScreen.tsx";
  const GATE = "src/components/signin/ConsentGate.tsx";
  const CODE_STEP = "src/components/signin/EmailCodeFlow.tsx";
  const CARD = "src/app/(app)/settings/RobinhoodEquitiesCard.tsx";
  const SETTINGS = "src/app/(app)/settings/page.tsx";
  const APPS = "src/components/profile/phone/ConnectApps.tsx";
  const APPS_DOOR = "src/components/profile/phone/MoreCash.tsx";

  const L = await import("../src/lib/equities/robinhoodLink");
  const CS = await import("../src/lib/consent-shared");
  // Typed as plain strings: the checks below compare them, and TypeScript
  // would otherwise call two different literals "no overlap".
  const KEY: string = L.EQUITIES_META_KEY;
  const CONSENT_KEY: string = CS.CONSENT_META_KEY;
  const ISO = "2026-12-22T00:00:00.000Z";
  const FAILED = { status: "failed", reason: "UNAVAILABLE" };

  /* ── 1. The shared contract ──────────────────────────────────────────── */
  await section("1. linkSwitch.ts: the switch; robinhoodLink.ts: the shared contract", async () => {
    const K = await import("../src/lib/equities/linkSwitch");
    check(importsOf(code(SWITCH)).length === 0 && same(Object.keys(K), ["equitiesLinkOn"]), "the switch imports nothing and is one question");
    check(
      new RegExp(`return process\\.env\\.${FLAG} === "1";`).test(code(SWITCH)),
      "…with its setting's name written out, so the build puts the value into the browser's code"
    );
    link(false);
    check(K.equitiesLinkOn() === false, "a deployment that says nothing has it off");
    for (const said of ["", "0", "false", "true", "on", " 1", "1 ", "11"]) {
      process.env[FLAG] = said;
      check(K.equitiesLinkOn() === false, `…and so has one that says ${JSON.stringify(said)}`);
    }
    link(true);
    check(K.equitiesLinkOn() === true, '"1" turns it on');
    check(importsOf(code(SHARED)).length === 0, "it imports nothing, so the sheet, the card, the server and this gate can all import it", importsOf(code(SHARED)).join(", "));
    const rec = L.equitiesAuthorization("signin", ISO);
    check(same(rec, { v: L.EQUITIES_AUTH_VERSION, at: ISO, via: "signin" }), "the record is { v, at, via }, at the current version");
    check(KEY === "sigma_equities" && KEY !== CONSENT_KEY, "it has its own app_metadata key, apart from the consent's");
    check(L.hasEquitiesAuthorization({ [KEY]: rec }) === true, "an account holding a current record is authorized");
    check(
      L.hasEquitiesAuthorization({ [KEY]: rec, [CS.CONSENT_META_KEY]: { v: CS.CONSENT_VERSION, at: ISO, via: "signin" }, provider: "email" }) === true,
      "…beside the consent and the provider keys too"
    );
    const notAuthorized: Array<[string, unknown]> = [
      ["no metadata", undefined],
      ["null", null],
      ["a string", "sigma_equities"],
      ["an empty object", {}],
      ["the key set to null", { [KEY]: null }],
      ["the key set to true", { [KEY]: true }],
      ["a record of another version", { [KEY]: { ...rec, v: "2020-01-01" } }],
      ["a record with no time", { [KEY]: { v: L.EQUITIES_AUTH_VERSION, via: "signin" } }],
      ["the consent record alone", { [CS.CONSENT_META_KEY]: { v: CS.CONSENT_VERSION, at: ISO, via: "signin" } }],
      ["the record under the consent's key", { [CS.CONSENT_META_KEY]: rec }],
    ];
    for (const [name, meta] of notAuthorized) {
      check(L.hasEquitiesAuthorization(meta) === false, `not authorized: ${name}`);
    }
    check(same(L.stateFromResponse({ ok: true, state: { status: "none" } }), { status: "none" }), "stateFromResponse takes none");
    check(same(L.stateFromResponse({ ok: true, state: FAILED }), FAILED), "…and failed with a known reason");
    check(same(L.stateFromResponse({ ok: true, state: { status: "connected" } }), { status: "connected" }), "…and connected");
    const refusedAnswers: Array<[string, unknown]> = [
      ["nothing", null],
      ["a refusal", { ok: false, error: "RATE_LIMITED" }],
      ["a refusal that carries a state", { ok: false, state: { status: "connected" } }],
      ["a success with no state", { ok: true }],
      ["an unknown status", { ok: true, state: { status: "linked" } }],
      ["a failure with an unknown reason", { ok: true, state: { status: "failed", reason: "toString" } }],
      ["a failure with no reason", { ok: true, state: { status: "failed" } }],
    ];
    for (const [name, body] of refusedAnswers) {
      check(L.stateFromResponse(body) === null, `stateFromResponse refuses ${name}`);
    }
    const reasons = Object.keys(L.EQUITIES_LINK_FAILURE_TEXT);
    check(
      reasons.length > 0 && reasons.every((r) => (L.EQUITIES_LINK_FAILURE_TEXT as Record<string, string>)[r]!.trim().length > 10),
      "every failure reason has a sentence for the card"
    );
    check(
      L.EQUITIES_LINK_URL === "/api/me/equities-link" && existsSync(join(ROOT, "src/app", L.EQUITIES_LINK_URL, "route.ts")),
      "EQUITIES_LINK_URL names a route that exists"
    );
    check(L.EQUITIES_LINK_NAME === "Robinhood equities", 'the name is "Robinhood equities" ("Robinhood" alone is the chain in this repo)');
  });

  /* ── 2. The handshake ────────────────────────────────────────────────── */
  await section("2. linkState.ts: the link's state and its start", async () => {
    const src = code(STATE);
    const imports = importsOf(src);
    check(imports[0] === "server-only", 'it starts with import "server-only": no client file can compute the state', imports.join(", "));
    check(same(imports, ["server-only", "./robinhoodLink"]), "it imports the contract and nothing else (no session, no database, no network)", imports.join(", "));
    check(!/\bfetch\s*\(|https?:\/\//.test(src), "it reaches no network");
    const S = await import("../src/lib/equities/linkState");
    const rec = L.equitiesAuthorization("signin", ISO);
    check(same(S.equitiesLinkState(undefined), { status: "none" }) && same(S.equitiesLinkState({}), { status: "none" }), 'no authorization → "none"');
    check(same(S.equitiesLinkState({ [KEY]: { ...rec, v: "2020-01-01" } }), { status: "none" }), '…and a record of another version → "none"');
    check(same(S.equitiesLinkState({ [KEY]: rec }), FAILED), 'an authorization → today\'s fixed answer: "failed", UNAVAILABLE');
    check(same(S.startEquitiesLink(), FAILED) && S.startEquitiesLink() !== S.startEquitiesLink(), "a start answers the same, a fresh object every time");
    check(same(Object.keys(S).sort(), ["equitiesLinkState", "startEquitiesLink"]), "the file exports the read and the start, nothing else", Object.keys(S).join(", "));
    const readBody = src.match(/export function equitiesLinkState\([^)]*\): EquitiesLinkState \{([\s\S]*?)\n\}/)?.[1] ?? null;
    check(
      readBody !== null && !/startEquitiesLink/.test(readBody),
      "the read never calls the start: the settings page runs it on every render",
      readBody === null ? "equitiesLinkState's body was not found" : undefined
    );
    check(
      !/connected/.test(src),
      'the file cannot answer "connected": there is no grant store yet (the build that adds one updates this check on purpose)'
    );
  });

  /* ── 3. The tick's carry, in a browser made here ─────────────────────── */
  await section("3. consentCookie.ts: the tick rides with its own agreement", async () => {
    type Cookie = { value: string; maxAge: number | null; attrs: string[] };
    const jar = new Map<string, Cookie>();
    const writes: string[] = [];
    const storage = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    const savedGlobals = { document: g.document, window: g.window };
    g.document = {
      get cookie(): string {
        return [...jar].map(([k, v]) => `${k}=${v.value}`).join("; ");
      },
      set cookie(line: string) {
        writes.push(line);
        const [pair, ...attrs] = line.split(";").map((s) => s.trim());
        const eq = pair!.indexOf("=");
        const name = pair!.slice(0, eq);
        const value = pair!.slice(eq + 1);
        const age = attrs.find((a) => /^max-age=/i.test(a));
        const maxAge = age ? Number(age.split("=")[1]) : null;
        if (maxAge === 0) jar.delete(name);
        else jar.set(name, { value, maxAge, attrs });
      },
    };
    g.window = {
      location: { protocol: "https:" },
      sessionStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    };
    try {
      const C = await import("../src/components/signin/consentCookie");
      const FIRST: string = CS.CONSENT_COOKIE;
      const TICK: string = CS.CONSENT_EQUITIES_COOKIE;
      const MARK = "sigma:consent-agreed";
      const A = "ada@sigma.test";
      const B = "bob@sigma.test";
      const fresh = (): void => {
        jar.clear();
        storage.clear();
        writes.length = 0;
      };
      const firstId = (): string | null => CS.agreementFrom(decodeURIComponent(jar.get(FIRST)?.value ?? ""))?.id ?? null;
      const attrsOf = (name: string): string => [...(jar.get(name)?.attrs ?? [])].sort().join("; ");

      check(TICK === "sigma_consent_equities" && TICK !== FIRST, "the tick has its own cookie, apart from the agreement's");

      // a. A ticked Agree.
      fresh();
      const id = C.agreeInThisTab({ equities: true });
      check(firstId() === id, "a ticked Agree makes an agreement as before (the first cookie holds its id)");
      check(jar.get(TICK)?.value === id, "…and sets the second cookie to that agreement's own id");
      check(
        jar.get(TICK)?.maxAge === jar.get(FIRST)?.maxAge && jar.get(TICK)?.maxAge === 1800 && attrsOf(TICK) === attrsOf(FIRST),
        "…with the first cookie's 30 minutes and attributes",
        `${attrsOf(TICK)} vs ${attrsOf(FIRST)}`
      );
      check(/(^|; )Path=\/(;|$)/.test(attrsOf(TICK)) && /SameSite=Lax/.test(attrsOf(TICK)) && /Secure/.test(attrsOf(TICK)), "…Path=/, SameSite=Lax, Secure on https");

      // b. An unticked Agree, three ways of saying it.
      for (const [name, agree] of [
        ["no options", () => C.agreeInThisTab()],
        ["equities: false", () => C.agreeInThisTab({ equities: false })],
        ["a truthy non-boolean", () => C.agreeInThisTab({ equities: "yes" as unknown as boolean })],
      ] as Array<[string, () => string]>) {
        fresh();
        const unticked = agree();
        check(firstId() === unticked && !jar.has(TICK), `an unticked Agree (${name}) sets no second cookie`);
      }

      // c. Ticked, then agreed again unticked.
      fresh();
      C.agreeInThisTab({ equities: true });
      const second = C.agreeInThisTab();
      check(firstId() === second && !jar.has(TICK), "agreeing again with the row unticked clears the earlier tick");

      // d. The email path, ticked.
      fresh();
      const d = C.agreeInThisTab({ equities: true });
      check(C.agreementForSend(A) === d, "the code step finds the agreement for the address");
      writes.length = 0;
      C.bindAgreementToEmail(A);
      const boundAt = writes.findIndex((w) => w.startsWith(`${FIRST}=`));
      const tickAt = writes.findIndex((w) => w.startsWith(`${TICK}=${d};`));
      check(firstId() === d && jar.get(TICK)?.value === d, "once the code has gone out the tick still names the agreement");
      check(boundAt >= 0 && tickAt > boundAt && jar.get(TICK)?.maxAge === 1800, "…and was written again with the bound cookie, so the two still expire together", writes.join(" | "));
      check(same(C.takeAgreementForEmail(A), { equities: true }), "the code step takes the agreement with its tick");
      check(!jar.has(FIRST) && !jar.has(TICK) && !storage.has(MARK), "…and both cookies and the tab's mark are used up");
      check(C.takeAgreementForEmail(A) === null, "…so a second take gets nothing");

      // e. The email path, unticked.
      fresh();
      C.agreeInThisTab();
      C.bindAgreementToEmail(A);
      check(same(C.takeAgreementForEmail(A), { equities: false }), "an unticked agreement is taken without the tick");

      // f. Another address at the code step.
      fresh();
      C.agreeInThisTab({ equities: true });
      C.bindAgreementToEmail(A);
      check(C.takeAgreementForEmail(B) === null && !jar.has(FIRST) && !jar.has(TICK), "signing in another address takes nothing, and the agreement and its tick are gone");

      // g. A code to a second address ends the agreement.
      fresh();
      C.agreeInThisTab({ equities: true });
      C.bindAgreementToEmail(A);
      C.bindAgreementToEmail(B);
      check(!jar.has(FIRST) && !jar.has(TICK), "a code to a second address clears both cookies");
      check(C.takeAgreementForEmail(B) === null, "…and that address takes nothing");

      // h. A tick left behind by an earlier agreement.
      fresh();
      const stale = C.agreeInThisTab({ equities: true });
      const later = C.agreeInThisTab();
      jar.set(TICK, { value: stale, maxAge: 1800, attrs: [] });
      C.bindAgreementToEmail(A);
      check(stale !== later && firstId() === later, "(two agreements have two ids)");
      check(same(C.takeAgreementForEmail(A), { equities: false }), "a tick holding an earlier agreement's id never attaches to a later agreement");

      // i. A copy of the tab made before the code went out.
      fresh();
      C.agreeInThisTab({ equities: true });
      const copiedMark = storage.get(MARK)!;
      C.bindAgreementToEmail(A);
      storage.set(MARK, copiedMark);
      check(C.takeAgreementForEmail(A) === null, "a copy of the tab made before the code went out takes nothing");
      check(jar.has(FIRST) && jar.has(TICK), "…and leaves the first tab's cookies alone");

      // j. A new sign-in starting in this tab.
      fresh();
      const kept = C.agreeInThisTab({ equities: true });
      C.forgetTabAgreement();
      check(firstId() === kept && jar.get(TICK)?.value === kept && !storage.has(MARK), "forgetTabAgreement drops only this tab's mark (another tab's agreement may be in use)");
      check(C.takeAgreementForEmail(A) === null, "…and this tab then takes nothing");

      // k. Switched off: as if the second cookie did not exist.
      await switchedOff(() => {
        const ofTick = (): string[] => writes.filter((w) => w.startsWith(`${TICK}=`));
        fresh();
        const quiet = C.agreeInThisTab({ equities: true });
        check(firstId() === quiet && !jar.has(TICK), "off: an Agree that says it was ticked sets no second cookie");
        // One left from before the switch went off, holding this very agreement.
        jar.set(TICK, { value: quiet, maxAge: 1800, attrs: [] });
        C.bindAgreementToEmail(A);
        check(same(C.takeAgreementForEmail(A), { equities: false }), "off: a second cookie that is there already is not read");
        check(!jar.has(FIRST) && jar.get(TICK)?.value === quiet, "off: …nor cleared, and the agreement itself is used up as ever");
        C.agreeInThisTab();
        C.bindAgreementToEmail(A);
        C.bindAgreementToEmail(B);
        check(ofTick().length === 0, "off: no step writes it, not even to clear it", ofTick().join(" | "));
      });
    } finally {
      // The server modules below must not see a browser.
      for (const k of ["document", "window"] as const) {
        if (savedGlobals[k] === undefined) delete g[k];
        else g[k] = savedGlobals[k];
      }
    }
  });

  /* ── Stubs for the server half ───────────────────────────────────────── */
  const stubModule = (resolved: string, exports: Record<string, unknown>): void => {
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports } as unknown as NodeJS.Module;
  };
  const local = (rel: string): string => require.resolve(join(ROOT, rel));

  type AuthUser = { id: string; app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> };
  type Write = { id: string; attrs: { app_metadata?: Record<string, unknown> } };
  const adminWrites: Write[] = [];
  let adminError: { message: string } | null = null;
  let authUser: AuthUser | null = null;
  /** What getCurrentUser answers: the member's app row, or null (signed out,
   *  or frozen: src/lib/auth.ts). */
  let appRow: { id: string } | null = null;
  let sessionReads = 0;
  let currentUserThrows: Error | null = null;
  let limitAnswer: { ok: true } | { ok: false; retryAfterMs: number } = { ok: true };
  let limitKeys: string[] = [];
  let exchangeAnswer: { data: { user: AuthUser | null }; error: { code?: string } | null } = { data: { user: null }, error: null };
  const serverJar = new Map<string, string>();
  const serverRead: string[] = [];
  const serverDeleted: string[] = [];

  stubModule(local("src/lib/supabase/server"), {
    supabaseAdmin: {
      auth: {
        admin: {
          updateUserById: async (id: string, attrs: Write["attrs"]) => {
            adminWrites.push({ id, attrs });
            return { data: { user: null }, error: adminError };
          },
        },
      },
    },
    createClient: async () => ({
      auth: {
        exchangeCodeForSession: async () => exchangeAnswer,
        updateUser: async () => ({ data: { user: null }, error: null }),
        getUser: async () => ({ data: { user: authUser }, error: null }),
      },
    }),
  });
  stubModule(local("src/lib/auth"), {
    getAuthUser: async () => authUser,
    getCurrentUser: async () => {
      sessionReads++;
      if (currentUserThrows) throw currentUserThrows;
      return appRow;
    },
  });
  // The database is closed: any model read throws, and is recorded.
  const dbTouches: string[] = [];
  stubModule(local("src/lib/prisma"), {
    prisma: new Proxy(
      {},
      {
        get: (_t, k) => {
          if (typeof k === "symbol" || k === "then") return undefined;
          dbTouches.push(String(k));
          throw new Error("verify-equities-link: the database is closed to this gate");
        },
      }
    ),
  });
  stubModule(local("src/lib/rateLimit"), {
    rateLimit: async (key: string) => {
      limitKeys.push(key);
      return limitAnswer;
    },
    rateLimited: () => new Response(JSON.stringify({ error: "RATE_LIMITED" }), { status: 429 }),
  });
  stubModule(require.resolve("next/headers"), {
    cookies: async () => ({
      get: (name: string) => {
        serverRead.push(name);
        return serverJar.has(name) ? { name, value: serverJar.get(name)! } : undefined;
      },
      delete: (name: string) => {
        serverDeleted.push(name);
        serverJar.delete(name);
      },
    }),
  });
  const resetServer = (): void => {
    adminWrites.length = 0;
    adminError = null;
    authUser = null;
    appRow = null;
    currentUserThrows = null;
    limitAnswer = { ok: true };
    limitKeys = [];
    exchangeAnswer = { data: { user: null }, error: null };
    serverJar.clear();
    serverRead.length = 0;
    serverDeleted.length = 0;
    sessionReads = 0;
  };
  const written = (i = 0): Record<string, unknown> => adminWrites[i]?.attrs.app_metadata ?? {};
  const isIso = (v: unknown): boolean => typeof v === "string" && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;
  const UID = "00000000-0000-4000-8000-00000000e901";

  /* ── 4. The record ───────────────────────────────────────────────────── */
  await section("4. consent.ts: what is written on the account", async () => {
    const R = await import("../src/lib/consent");
    check(importsOf(code("src/lib/consent.ts"))[0] === "server-only", 'consent.ts starts with import "server-only"');

    resetServer();
    await R.recordConsent(UID, "signin");
    check(adminWrites.length === 1 && adminWrites[0]!.id === UID, "an unticked agreement is one write to the account");
    check(same(Object.keys(written()), [CS.CONSENT_META_KEY]), "…of the consent alone: the authorization's key is not touched", Object.keys(written()).join(", "));

    resetServer();
    await R.recordConsent(UID, "gate", { equities: false });
    check(same(Object.keys(written()), [CS.CONSENT_META_KEY]), "…and the same with equities: false");

    resetServer();
    await R.recordConsent(UID, "signin", { equities: "yes" as unknown as boolean });
    check(same(Object.keys(written()), [CS.CONSENT_META_KEY]), "…and with anything that is not literally true");

    resetServer();
    await R.recordConsent(UID, "signin", { equities: true });
    const consent = written()[CS.CONSENT_META_KEY] as Record<string, unknown> | undefined;
    const auth = written()[KEY] as Record<string, unknown> | undefined;
    check(adminWrites.length === 1 && same(Object.keys(written()).sort(), [CS.CONSENT_META_KEY, KEY].sort()), "a ticked agreement is ONE write of both records");
    check(consent?.v === CS.CONSENT_VERSION && consent?.via === "signin" && isIso(consent?.at), "…the consent as before: { v, at, via }");
    check(same(auth, { v: L.EQUITIES_AUTH_VERSION, at: consent?.at, via: "signin" }), "…and the authorization with the same time and the same via");
    check(L.hasEquitiesAuthorization(written()) && CS.hasCurrentConsent(written()), "…and both read back as current");

    resetServer();
    await R.recordConsent(UID, "gate", { equities: true });
    check((written()[KEY] as { via?: unknown } | undefined)?.via === "gate", "from the one-time page the authorization is marked via gate");

    resetServer();
    adminError = { message: "auth is down" };
    let threw = 0;
    await R.recordConsent(UID, "signin", { equities: true }).catch(() => threw++);
    check(threw === 1, "a write the Auth server refuses throws (nobody is told it was saved)");

    await switchedOff(async () => {
      resetServer();
      await R.recordConsent(UID, "signin", { equities: true });
      check(
        adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]) && CS.hasCurrentConsent(written()),
        "off: a ticked agreement is the consent alone; the authorization's key is not touched, so one given earlier stays"
      );
    });

    check(same(Object.keys(R).sort(), ["recordConsent"]), "recordConsent is consent.ts's only export: the authorization has no other writer there", Object.keys(R).join(", "));
  });

  type Answer = { status: number; body: Record<string, unknown> | null; noStore: boolean; headers: Headers };
  const toAnswer = async (res: Response): Promise<Answer> => {
    const text = await res.text();
    let body: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {
      body = null;
    }
    return { status: res.status, body, noStore: /no-store/.test(res.headers.get("cache-control") ?? ""), headers: res.headers };
  };
  const ORIGIN = "https://sigma.test";
  const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
    const saved = { error: console.error, warn: console.warn };
    console.error = () => undefined;
    console.warn = () => undefined;
    try {
      return await fn();
    } finally {
      console.error = saved.error;
      console.warn = saved.warn;
    }
  };

  /* ── 5. POST /api/me/consent ─────────────────────────────────────────── */
  await section("5. POST /api/me/consent: the code step's and the one-time page's write", async () => {
    const R = await import("../src/app/api/me/consent/route");
    /** As the two callers send it: a same-origin fetch with a JSON body. */
    const OWN_PAGE: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: ORIGIN };
    const post = (body: unknown, headers: Record<string, string> = OWN_PAGE): Promise<Answer> =>
      quietly(async () =>
        toAnswer(
          await R.POST(
            new Request(`${ORIGIN}/api/me/consent`, {
              method: "POST",
              headers,
              body: typeof body === "string" ? body : JSON.stringify(body),
            })
          )
        )
      );

    resetServer();
    let a = await post({ via: "signin", equities: true });
    check(a.status === 401 && adminWrites.length === 0, "signed out → 401, nothing written");

    resetServer();
    authUser = { id: UID };
    a = await post({ via: "signin" });
    check(a.status === 204 && adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]), '{ via: "signin" } → 204, the consent alone (as before this build)');

    resetServer();
    authUser = { id: UID };
    a = await post({ via: "signin", equities: true });
    check(a.status === 204 && adminWrites.length === 1 && adminWrites[0]!.id === UID && L.hasEquitiesAuthorization(written()) && CS.hasCurrentConsent(written()), '{ via: "signin", equities: true } → 204, both records in one write');

    resetServer();
    authUser = { id: UID };
    a = await post({ via: "gate", equities: true });
    check(a.status === 204 && (written()[KEY] as { via?: unknown } | undefined)?.via === "gate", '{ via: "gate", equities: true } → 204, marked via gate');

    for (const loose of ["true", 1, "yes", {}, [], null]) {
      resetServer();
      authUser = { id: UID };
      a = await post({ via: "signin", equities: loose });
      check(a.status === 204 && same(Object.keys(written()), [CS.CONSENT_META_KEY]), `equities: ${JSON.stringify(loose)} is "not ticked": the consent alone`);
    }

    for (const [name, body] of [
      ["no via", { equities: true }],
      ["an unknown via", { via: "settings", equities: true }],
      ["not JSON", "via=signin&equities=true"],
    ] as Array<[string, unknown]>) {
      resetServer();
      authUser = { id: UID };
      a = await post(body);
      check(a.status === 400 && adminWrites.length === 0, `${name} → 400, nothing written`);
    }

    resetServer();
    authUser = { id: UID };
    adminError = { message: "auth is down" };
    a = await post({ via: "signin", equities: true });
    check(a.status === 503, "a write the Auth server refuses → 503 (the code step carries on; /consent asks instead)");

    // The tick is believed only from this app's own pages. Every other
    // request records the consent exactly as it did before the row existed.
    const elsewhere: Array<[string, Record<string, string>]> = [
      ["another host under the same site (Sec-Fetch-Site: same-site), text/plain", { "content-type": "text/plain;charset=UTF-8", "sec-fetch-site": "same-site", origin: "https://other.sigma.test" }],
      ["another host under the same site, JSON", { "content-type": "application/json", "sec-fetch-site": "same-site", origin: "https://other.sigma.test" }],
      ["another site (Sec-Fetch-Site: cross-site)", { "content-type": "application/json", "sec-fetch-site": "cross-site", origin: "https://evil.test" }],
      ["a foreign Origin and no Sec-Fetch-Site", { "content-type": "application/json", origin: "https://evil.test" }],
      ["this origin, but text/plain (what a form can send)", { "content-type": "text/plain", "sec-fetch-site": "same-origin", origin: ORIGIN }],
      ["this origin, no Content-Type", { "sec-fetch-site": "same-origin", origin: ORIGIN }],
    ];
    for (const [name, headers] of elsewhere) {
      resetServer();
      authUser = { id: UID };
      a = await post({ via: "gate", equities: true }, headers);
      check(
        a.status === 204 && adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]) && CS.hasCurrentConsent(written()),
        `from ${name}: the consent is recorded as before, and nothing for the row`,
        `${a.status} ${Object.keys(written()).join(", ")}`
      );
    }
    for (const [name, headers] of [
      ["Origin of this host and no Sec-Fetch-Site (an older browser)", { "content-type": "application/json", origin: ORIGIN }],
      ["neither header (not a browser)", { "content-type": "application/json; charset=utf-8" }],
    ] as Array<[string, Record<string, string>]>) {
      resetServer();
      authUser = { id: UID };
      a = await post({ via: "signin", equities: true }, headers);
      check(a.status === 204 && L.hasEquitiesAuthorization(written()), `with ${name}: the tick is recorded`);
    }

    await switchedOff(async () => {
      for (const via of ["signin", "gate"]) {
        resetServer();
        authUser = { id: UID };
        a = await post({ via, equities: true });
        check(a.status === 204 && adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]), `off: { via: "${via}", equities: true } → 204, the consent alone`);
      }
    });
  });

  /* ── 6. /auth/callback ───────────────────────────────────────────────── */
  await section("6. /auth/callback: Apple, Google and X sign-ins", async () => {
    const R = await import("../src/app/auth/callback/route");
    const AG = "a1b2c3d4e5f60718";
    const OTHER = "0f1e2d3c4b5a6978";
    const land = (query: string): Promise<Answer> => quietly(async () => toAnswer(await R.GET(new Request(`${ORIGIN}/auth/callback?${query}`))));
    const signedIn = (): void => {
      exchangeAnswer = { data: { user: { id: UID, user_metadata: {} } }, error: null };
    };

    resetServer();
    signedIn();
    serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
    serverJar.set(CS.CONSENT_EQUITIES_COOKIE, AG);
    let a = await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
    check(a.status >= 300 && a.status < 400 && a.headers.get("location") === `${ORIGIN}/feed`, "a finished sign-in lands on next, as before");
    check(adminWrites.length === 1 && adminWrites[0]!.id === UID && CS.hasCurrentConsent(written()) && L.hasEquitiesAuthorization(written()), "the tick's cookie holds this agreement's id → both records, one write");
    check((written()[KEY] as { via?: unknown } | undefined)?.via === "signin", "…marked via signin");
    check(serverDeleted.includes(CS.CONSENT_COOKIE) && serverDeleted.includes(CS.CONSENT_EQUITIES_COOKIE), "…and both cookies are cleared");

    resetServer();
    signedIn();
    serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
    a = await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
    check(adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]), "no tick cookie → the consent alone");

    resetServer();
    signedIn();
    serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
    serverJar.set(CS.CONSENT_EQUITIES_COOKIE, OTHER);
    a = await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
    check(adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]), "a tick cookie holding another agreement's id → the consent alone");
    check(!serverJar.has(CS.CONSENT_EQUITIES_COOKIE), "…and the stray tick is cleared with it");

    for (const loose of ["1", "true", `${CS.CONSENT_VERSION}.${AG}`, ` ${AG}`, AG.toUpperCase()]) {
      resetServer();
      signedIn();
      serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
      serverJar.set(CS.CONSENT_EQUITIES_COOKIE, loose);
      await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
      check(same(Object.keys(written()), [CS.CONSENT_META_KEY]), `a tick cookie reading ${JSON.stringify(loose)} is not this agreement's: the consent alone`);
    }

    resetServer();
    signedIn();
    serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(OTHER));
    serverJar.set(CS.CONSENT_EQUITIES_COOKIE, OTHER);
    a = await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
    check(adminWrites.length === 0 && serverDeleted.length === 0, "cookies holding another sign-in's agreement → nothing recorded, nothing cleared (they are left for that sign-in)");

    resetServer();
    signedIn();
    serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
    serverJar.set(CS.CONSENT_EQUITIES_COOKIE, AG);
    a = await land("code=x");
    check(adminWrites.length === 0 && serverDeleted.length === 0, "a sign-in that came back with no agreement id (an emailed link) → nothing recorded: /consent asks instead");

    resetServer();
    exchangeAnswer = { data: { user: null }, error: { code: "bad_code_verifier" } };
    serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
    serverJar.set(CS.CONSENT_EQUITIES_COOKIE, AG);
    a = await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
    check(adminWrites.length === 0 && serverDeleted.length === 0, "a sign-in that did not finish → nothing recorded, nothing cleared");

    await switchedOff(async () => {
      resetServer();
      signedIn();
      serverJar.set(CS.CONSENT_COOKIE, CS.consentCookieValue(AG));
      serverJar.set(CS.CONSENT_EQUITIES_COOKIE, AG);
      a = await land(`code=x&${CS.AGREEMENT_PARAM}=${AG}`);
      check(a.headers.get("location") === `${ORIGIN}/feed` && adminWrites.length === 1 && same(Object.keys(written()), [CS.CONSENT_META_KEY]), "off: a tick cookie that is there already changes nothing: the consent alone");
      check(!serverRead.includes(CS.CONSENT_EQUITIES_COOKIE) && same(serverDeleted, [CS.CONSENT_COOKIE]), "off: …it is neither read nor cleared; the consent's own cookie is", `${serverRead.join(", ")} / ${serverDeleted.join(", ")}`);
    });
  });

  /* ── 7. POST /api/me/equities-link ───────────────────────────────────── */
  await section("7. POST /api/me/equities-link: Settings → Connect", async () => {
    const R = await import("../src/app/api/me/equities-link/route");
    const APP_ID = "cequitiesgate0001";
    const headersFor = (over: Record<string, string | null>): Record<string, string> => {
      const base: Record<string, string | null> = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: ORIGIN, ...over };
      return Object.fromEntries(Object.entries(base).filter((e): e is [string, string] => e[1] !== null));
    };
    const post = (over: Record<string, string | null> = {}): Promise<Answer> =>
      quietly(async () => toAnswer(await R.POST(new Request(`${ORIGIN}${L.EQUITIES_LINK_URL}`, { method: "POST", headers: headersFor(over), body: "{}" }))));
    const member = (meta: Record<string, unknown> = {}): void => {
      authUser = { id: UID, app_metadata: meta };
      appRow = { id: APP_ID };
    };
    const untouched = (): boolean => adminWrites.length === 0 && dbTouches.length === 0;
    const refusal = (a: Answer, status: number, error: string): boolean =>
      a.status === status && same(a.body, { ok: false, error }) && a.noStore && untouched();

    resetServer();
    let a = await post();
    check(refusal(a, 401, "UNAUTHENTICATED"), "getCurrentUser answers null (signed out, or frozen) → 401 UNAUTHENTICATED");
    check(
      /if \(\(user as any\)\.frozenAt\) return null;/.test(code("src/lib/auth.ts")),
      "…and src/lib/auth.ts's getCurrentUser does answer null for a frozen account"
    );

    for (const [name, over] of [
      ["Sec-Fetch-Site: cross-site", { "sec-fetch-site": "cross-site" }],
      ["Sec-Fetch-Site: same-site (a sibling subdomain)", { "sec-fetch-site": "same-site" }],
      ["a foreign Origin and no Sec-Fetch-Site", { "sec-fetch-site": null, origin: "https://evil.test" }],
      ['Origin "null" and no Sec-Fetch-Site', { "sec-fetch-site": null, origin: "null" }],
    ] as Array<[string, Record<string, string | null>]>) {
      resetServer();
      member();
      a = await post(over);
      check(refusal(a, 403, "FORBIDDEN_ORIGIN"), `${name} → 403 FORBIDDEN_ORIGIN`);
    }

    for (const [name, type] of [
      ["text/plain (what an HTML form can send)", "text/plain"],
      ["a form post", "application/x-www-form-urlencoded"],
      ["no Content-Type", null],
    ] as Array<[string, string | null]>) {
      resetServer();
      member();
      a = await post({ "content-type": type });
      check(refusal(a, 400, "BAD_REQUEST"), `${name} → 400 BAD_REQUEST`);
    }

    resetServer();
    member();
    limitAnswer = { ok: false, retryAfterMs: 421_000 };
    a = await post();
    check(
      a.status === 429 && same(a.body, { ok: false, error: "RATE_LIMITED", retryAfterSeconds: 421 }) && a.headers.get("retry-after") === "421" && a.noStore && untouched(),
      "over the limit → 429 RATE_LIMITED with the wait"
    );
    check(same(limitKeys, [`equities-link:${APP_ID}`]), "…and the limit is per account", limitKeys.join(", "));

    resetServer();
    member({ provider: "email", [CONSENT_KEY]: { v: CS.CONSENT_VERSION, at: ISO, via: "signin" } });
    a = await post();
    check(a.status === 200 && same(a.body, { ok: true, state: FAILED }) && a.noStore, "Connect → 200 with the link's state (failed, UNAVAILABLE): a state, not a refusal");
    check(L.stateFromResponse(a.body) !== null, "…in a shape the card understands");
    check(untouched(), "…and nothing is written: the tap records no authorization (the card shows no sentence to authorize), and the route reads no table");

    resetServer();
    member({ [KEY]: L.equitiesAuthorization("signin", ISO) });
    a = await post();
    check(a.status === 200 && same(a.body, { ok: true, state: FAILED }) && untouched(), "an account that holds the authorization → the same state, nothing written");

    resetServer();
    member();
    adminError = { message: "auth is down" };
    a = await post();
    check(a.status === 200 && untouched(), "the Auth admin API is never called, up or down");

    // A thrown error: a JSON 500, never cached, and a log without the message.
    resetServer();
    const SECRET_TEXT = "connection string postgres://do-not-log-me";
    currentUserThrows = Object.assign(new Error(SECRET_TEXT), { code: "P1001" });
    const logged: string[] = [];
    const savedError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(" "));
    };
    try {
      a = await toAnswer(await R.POST(new Request(`${ORIGIN}${L.EQUITIES_LINK_URL}`, { method: "POST", headers: headersFor({}), body: "{}" })));
    } finally {
      console.error = savedError;
    }
    check(a.status === 500 && same(a.body, { ok: false, error: "SERVER_ERROR" }) && a.noStore, "a thrown error → 500 SERVER_ERROR, as JSON, never cached");
    check(logged.length === 1 && /P1001/.test(logged[0]!) && !logged[0]!.includes("do-not-log-me"), "…logged as the error's name and code, never its message", logged.join(" | "));

    await switchedOff(async () => {
      resetServer();
      member({ [KEY]: L.equitiesAuthorization("signin", ISO) });
      a = await post();
      check(refusal(a, 404, "NOT_FOUND"), "off: 404 NOT_FOUND to a member, one who holds the authorization too");
      check(sessionReads === 0 && limitKeys.length === 0, "off: …before the session or the limit is read");
      resetServer();
      a = await post({ "sec-fetch-site": "cross-site" });
      check(refusal(a, 404, "NOT_FOUND"), "off: …and the same to anybody else");
    });

    check(!("GET" in R) && !("DELETE" in R) && !("PUT" in R), "the route answers POST only");
    const route = code("src/app/api/me/equities-link/route.ts");
    check(
      !/supabaseAdmin|updateUserById|recordConsent|@\/lib\/consent\b|@\/lib\/prisma|app_metadata/.test(route),
      "the route's source reaches no writer, no table and no metadata"
    );
    check(
      /from "@\/lib\/sameOriginRequest"/.test(route) && /from "@\/lib\/sameOriginRequest"/.test(code("src/app/api/me/consent/route.ts")),
      "both routes use the one same-origin check (src/lib/sameOriginRequest.ts)"
    );
  });

  /* ── 8. Source ───────────────────────────────────────────────────────── */
  await section("8. Source: the sheet, its parents, the card", () => {
    const sheet = code(SHEET);
    check(/const both = ticks\.trading && ticks\.terms;/.test(sheet), "Agree waits for the trading authorization and the Terms only");
    check(/disabled=\{!both \|\| busy\}/.test(sheet) && !/ticks\.equities\s*&&|&&\s*ticks\.equities/.test(sheet), "…the third row is in no condition of it");
    check(
      /checked=\{ticks\.equities\}/.test(sheet) && /onToggle=\{\(\) => onTicksChange\(\{ \.\.\.ticks, equities: !ticks\.equities \}\)\}/.test(sheet),
      "the third row is a plain tick: it shows ticks.equities and toggles it"
    );
    check(!/\bfetch\s*\(|\blocation\b|\buseRouter\b|window\.open|https?:\/\//.test(sheet), "ticking it does nothing else: the sheet makes no request, no redirect and opens no window");
    check(
      /onTicksChange=\{setTicks\}/.test(code(FRONT)) && /onTicksChange=\{setTicks\}/.test(code(GATE)),
      "…and both parents hand the sheet a plain state setter, so a tick only changes state until Agree"
    );
    check(
      (sheet.match(/<ConsentRow\b/g) ?? []).length === 3 && /\{equitiesLinkOn\(\) \? \(\s*<ConsentRow\s+id=\{`\$\{rowsId\}-equities`\}/.test(sheet),
      "the sheet has three rows, the third behind the switch (0 draws both)"
    );

    const defaults = /useState<ConsentTicks>\(\{\s*trading: false,\s*terms: false,\s*equities: false,?\s*\}\)/;
    check(defaults.test(code(FRONT)), "unticked by default on the front screen");
    check(defaults.test(code(GATE)), "unticked by default on the one-time page");
    check(/agreeInThisTab\(\{ equities: ticks\.equities \}\)/.test(code(FRONT)), "the front screen's Agree gives the tick to the agreement");
    check(/ticks\.equities \? \{ via: "gate", equities: true \} : \{ via: "gate" \}/.test(code(GATE)), "the one-time page sends the tick with the consent, in one request");
    check(
      /const agreement = takeAgreementForEmail\(email\);/.test(code(CODE_STEP)) && /agreement\.equities \? \{ via: "signin", equities: true \} : \{ via: "signin" \}/.test(code(CODE_STEP)),
      "the code step sends the tick it took with the agreement, in one request"
    );

    const card = code(CARD);
    const buttons = card.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
    check(
      buttons.length === 1 && /<span className=\{busy \? "opacity-0" : undefined\}>Connect<\/span>/.test(buttons[0]!) && !/>[^<>{}]*[A-Za-z][^<>{}]*</.test(buttons[0]!.replace(/>Connect</, "><")),
      "the card has one control and it reads Connect, in every state (while a request is out the label is kept, unseen, as the button's name)"
    );
    const buildStatus = /\b(coming soon|soon|not ready|unavailable|beta|preview)\b/i;
    const cardLabels = card.replace(/import[\s\S]*?from\s*"[^"]+";/g, "");
    const failureTexts = Object.values(L.EQUITIES_LINK_FAILURE_TEXT as Record<string, string>);
    check(
      !buildStatus.test(cardLabels) && !buildStatus.test(sheet) && !failureTexts.some((t) => buildStatus.test(t)),
      "neither the card, the sheet nor the failure text carries a build-status label",
      [cardLabels.match(buildStatus)?.[0], sheet.match(buildStatus)?.[0], failureTexts.find((t) => buildStatus.test(t))].filter(Boolean).join(" | ")
    );
    check(
      /initial: EquitiesLinkState/.test(card) && /useState<EquitiesLinkState>\(initial\)/.test(card) && !/linkState/.test(card),
      "the card is handed its state, starts from exactly that, and never computes it"
    );
    check(
      /aria-disabled=\{busy \|\| undefined\}/.test(buttons[0] ?? "") && !/(^|\s)disabled=/.test(buttons[0] ?? "") && /if \(busy\) return;/.test(card),
      "while a request is out the button stays focusable (aria-disabled) and a second tap sends nothing"
    );
    const LABEL = '<span className={busy ? "opacity-0" : undefined}>Connect</span>';
    const SPINNER = '{busy ? <Loader2 size={14} className="absolute inset-0 m-auto animate-spin" /> : null}';
    const button = buttons[0] ?? "";
    const inside = button.slice(button.indexOf(">") + 1, button.lastIndexOf("</button>"));
    check(
      /^<button\b[^>]*\bclassName="relative /.test(button) && inside.includes(LABEL) && inside.includes(SPINNER) && inside.replace(LABEL, "").replace(SPINNER, "").trim() === "",
      "…and keeps its width: it holds the label and a spinner laid over it, out of the flow, and nothing else",
      inside.replace(/\s+/g, " ").trim()
    );
    check(
      /answered\?\.status === "failed"\) setError\(EQUITIES_LINK_FAILURE_TEXT\[answered\.reason\]\)/.test(card) && /\{error \? \(\s*<p key="error" role="alert"/.test(card),
      "a tap on Connect that fails says why as an error after the tap"
    );
    check(
      /state\.status === "failed" \? \(\s*<p key="status" role="status"/.test(card),
      "an authorization with no link (nobody is waiting on it) is a quiet status line"
    );
    check(
      (card.match(/key="error"/g) ?? []).length === 1 && (card.match(/key="status"/g) ?? []).length === 1,
      "…and the two lines are two elements with their own keys: the alert is mounted fresh, so it is announced"
    );
    check(
      /answered\?\.status === "connected"\) setState\(answered\)/.test(card) && (card.match(/setState\(/g) ?? []).length === 1,
      'the card turns "connected" only on the server\'s word'
    );
    const settings = code(SETTINGS);
    check(
      /const equitiesLink = equitiesLinkOn\(\)\s*\? equitiesLinkState\(\(await getAuthUser\(\)\)\?\.app_metadata\)\s*: null;/.test(settings) &&
        (settings.match(/equitiesLinkState\(/g) ?? []).length === 1,
      "the settings page decides the state on the server, from the live account; off, it reads nothing"
    );
    check(
      /\{equitiesLink \? <RobinhoodEquitiesCard initial=\{equitiesLink\} \/> : null\}/.test(settings) && (settings.match(/<RobinhoodEquitiesCard\b/g) ?? []).length === 1,
      "…and off, no card is drawn there"
    );
    check(
      /const APPS: readonly AppId\[\] = equitiesLinkOn\(\) \? \["robinhood", "x", "chatgpt", "grok", "claude"\] : \["x", "chatgpt", "grok", "claude"\];/.test(code(APPS)),
      "the phone's Connect apps: off, the same apps without Robinhood"
    );
    check(
      /under=\{equitiesLinkOn\(\) \? "Robinhood, X, ChatGPT, Grok and Claude" : "X, ChatGPT, Grok and Claude"\}/.test(code(APPS_DOOR)),
      "…and the row that opens them doesn't name it"
    );

    // Every source file under src/: who imports the server's state, and
    // whether anything addresses Robinhood yet.
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) files.push(p);
      }
    };
    walk(join(ROOT, "src"));
    const importers: string[] = [];
    const clientImporters: string[] = [];
    const addressing: string[] = [];
    const keyUsers: string[] = [];
    const askers: string[] = [];
    const cookieUsers: string[] = [];
    // Every robinhood.com host that is not Robinhood Chain's
    // (*.chain.robinhood.com: the chain's RPC and explorer, which this gate
    // is not about): the sign-in page, the API and its token endpoint, the
    // Trading MCP, and any other subdomain.
    const ROBINHOOD_HOST = /(?:[\w-]+\.)*robinhood\.com\b/gi;
    const namesBrokerage = (text: string): boolean =>
      (text.match(ROBINHOOD_HOST) ?? []).some((host) => !/(^|\.)chain\.robinhood\.com$/i.test(host));
    for (const p of files) {
      const raw = readFileSync(p, "utf8");
      if (!/linkState|robinhood\.com|EQUITIES_META_KEY|sigma_equities|linkSwitch|equitiesLinkOn|CONSENT_EQUITIES_COOKIE|sigma_consent_equities/i.test(raw)) continue;
      const rel = relative(ROOT, p);
      const src = stripComments(raw, rel);
      if (importsOf(src).some((m) => /(^|\/)equities\/linkState$|^\.\/linkState$/.test(m))) {
        importers.push(rel);
        if (/^\s*["']use client["']/.test(src)) clientImporters.push(rel);
      }
      if (namesBrokerage(src)) addressing.push(rel);
      if (/EQUITIES_META_KEY|sigma_equities/.test(src)) keyUsers.push(rel);
      if (rel !== SWITCH && /\bequitiesLinkOn\(\)/.test(src)) askers.push(rel);
      if (/CONSENT_EQUITIES_COOKIE|sigma_consent_equities/.test(src)) cookieUsers.push(rel);
    }
    check(
      same(
        askers.sort(),
        [SHEET, "src/components/signin/consentCookie.ts", "src/lib/consent.ts", "src/app/api/me/consent/route.ts", "src/app/auth/callback/route.ts", "src/app/api/me/equities-link/route.ts", SETTINGS, APPS, APPS_DOOR].sort()
      ),
      "every file that shows, reads or writes the link asks the switch, and no other does (Robinhood Chain never looks there)",
      askers.join(", ")
    );
    check(
      same(cookieUsers.sort(), ["src/lib/consent-shared.ts", "src/components/signin/consentCookie.ts", "src/app/auth/callback/route.ts"].sort()),
      "the tick's cookie is named where it is defined and in the two files that ask the switch first",
      cookieUsers.join(", ")
    );
    check(
      same(keyUsers.sort(), [SHARED, "src/lib/consent.ts"].sort()),
      "no other file under src/ names the authorization's key: the contract defines it and consent.ts writes it",
      keyUsers.join(", ")
    );
    const hostCases: Array<[string, boolean]> = [
      ["https://robinhood.com/oauth", true],
      ["https://www.robinhood.com/oauth", true],
      ["https://api.robinhood.com/oauth2/token/", true],
      ["https://agent.robinhood.com/mcp/trading", true],
      ["https://trading.robinhood.com/api/v1/orders", true],
      ["https://oauth.robinhood.com/authorize", true],
      ['fetch("https://rpc.mainnet.chain.robinhood.com"); fetch("https://nummus.robinhood.com/")', true],
      ["https://rpc.mainnet.chain.robinhood.com", false],
      ["https://explorer.testnet.chain.robinhood.com/tx/", false],
      ["https://chain.robinhood.com", false],
    ];
    check(
      hostCases.every(([text, hit]) => namesBrokerage(text) === hit),
      "(the host test tells every other robinhood.com host from Robinhood Chain's)",
      hostCases.filter(([text, hit]) => namesBrokerage(text) !== hit).map(([text]) => text).join(", ")
    );
    check(
      same(importers.sort(), [SETTINGS, "src/app/api/me/equities-link/route.ts"].sort()),
      "the server's state is imported by the settings page and the route only",
      importers.join(", ")
    );
    check(clientImporters.length === 0, "…and by no client file", clientImporters.join(", "));
    check(
      addressing.length === 0,
      "no file under src/ names a robinhood.com host outside Robinhood Chain's: no start, no redirect, no token call (the build that adds the link updates this check on purpose)",
      addressing.join(", ")
    );
  });

  console.log("");
  check(blockedFetches.length === 0, "nothing tried the network", blockedFetches.join(", "));
  console.log(failures === 0 ? "\nverify-equities-link: all checks pass" : `\nverify-equities-link: ${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("verify-equities-link crashed:", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  process.exit(1);
});
