// verify-beta-controls — the beta header's demo switch and feedback pad.
//
// ── WHAT THIS IS ──
// Beta builds run with NEXT_PUBLIC_DEMO_MODE=1, and every live-space fixture
// followed that one build flag. So nobody on beta could see the app as it
// really is: fixture rooms sat in every list (the header drawer never listed a
// real space at all), and most fixture ids (`__fake_`, `ls_`, `sigma-live-`)
// opened as broken REAL rooms because the room called only `space-` ids demo.
// The fix is two layers (src/lib/demoMode.ts):
//   · DEMO_MODE stays the BUILD CEILING: no beta build, no demo, no controls;
//   · on a beta build each viewer flips a `sigma_demo` cookie from the header.
//     No cookie means real data only. It first covered live spaces only; since
//     2026-10-19 it covers every fixture in the app (scripts/verify-demo-gate.ts
//     pins the app-wide half; this gate keeps the live-space half).
// Alongside it, a per-browser feedback pad for notes typed live during tester
// and investor sessions.
//
// ── WHAT THIS GATE PINS ──
//   §A  the ceiling: the server read, the client hooks and the layout provider
//   §B  authority and money never follow the cookie; they stay build-time
//   §C  nothing reads the switch at module scope, every live-space site reads
//       it, and only the beta controls can flip it
//   §D  every live-space list: nothing fake with the switch off, real first on
//   §E  every entry point opens a real space in the v2 room, and only there
//   §F  executed: the demo-id contract against every fixture, and the shared
//       builders with the switch off and on
//   §G  executed: the feedback store against an in-memory localStorage
//   §H  where the controls and the pad mount, and that the pad paints above
//       every live-room surface
//
// Static checks read comment-stripped source, so a comment describing a guard
// can never satisfy the check for it. They pin behaviour-defining shapes, not
// formatting; each failure names the file and the shape to look at.
//
//   npm run verify:beta-controls

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  DEMO_ROOM_ID_PREFIXES,
  TEST_AUDIO_SPACE_ID,
  isDemoRoomId,
  isListableStreamId,
} from "../src/lib/streams/demoRoomIds";
import type { FeedbackNote, NewFeedbackNote } from "../src/lib/beta/feedbackNotes";
import type { LiveRoomsInfo } from "../src/components/launchpad/useLiveRooms";

const ROOT = join(__dirname, "..");

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}

// ── reading source ───────────────────────────────────────────────────────

const missing = new Set<string>();
const cache = new Map<string, string>();
/** Comment-stripped source. A missing file reads as "" and is recorded, so a
 *  file another change has not written yet fails its own checks instead of
 *  crashing the whole gate. */
function read(rel: string): string {
  const hit = cache.get(rel);
  if (hit !== undefined) return hit;
  const abs = join(ROOT, rel);
  let out = "";
  if (existsSync(abs)) out = stripComments(readFileSync(abs, "utf8"), rel);
  else missing.add(rel);
  cache.set(rel, out);
  return out;
}
const exists = (rel: string) => existsSync(join(ROOT, rel));
/** Failure detail that says "missing" first, since that is the real cause. */
function why(rel: string, detail: string): string {
  read(rel);
  return missing.has(rel) ? `${rel} does not exist` : `${rel}: ${detail}`;
}
const oneLine = (s: string, n = 180) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

function walk(rel: string, out: string[]): string[] {
  for (const ent of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
    const child = `${rel}/${ent.name}`;
    if (ent.isDirectory()) walk(child, out);
    else if (/\.(tsx?|jsx?|mjs)$/.test(ent.name)) out.push(child);
  }
  return out;
}
// src/app/audit is the audit findings as prose STRINGS (file names, quoted
// code), which a comment stripper rightly keeps; it is not code that runs.
const SRC = walk("src", []).filter((f) => !f.startsWith("src/app/audit/"));

// ── scanning helpers (strings and templates skipped) ─────────────────────

function endOfQuote(src: string, at: number): number {
  const q = src[at];
  for (let i = at + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === q) return i;
    if (ch === "\n") break;
  }
  // No close on this line: an apostrophe in prose or JSX text, not a string.
  return at;
}

function endOfTemplate(src: string, at: number): number {
  for (let i = at + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "`") return i;
    if (ch === "$" && src[i + 1] === "{") {
      const end = closeOf(src, i + 1);
      if (end < 0) return src.length - 1;
      i = end;
    }
  }
  return src.length - 1;
}

const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Index of the bracket closing the one at `open`, or -1. */
function closeOf(src: string, open: number): number {
  const o = src[open];
  const c = PAIRS[o];
  if (!c) return -1;
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      i = endOfQuote(src, i);
      continue;
    }
    if (ch === "`") {
      i = endOfTemplate(src, i);
      continue;
    }
    if (ch === o) depth += 1;
    else if (ch === c) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Contents of the bracket that ENDS each match of `re` (re ends at `(`/`{`/`[`). */
function bracketsAfter(src: string, re: RegExp): string[] {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  const out: string[] = [];
  for (const m of src.matchAll(g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = closeOf(src, open);
    out.push(src.slice(open + 1, close < 0 ? open + 4000 : close));
  }
  return out;
}
const bracketAfter = (src: string, re: RegExp) => bracketsAfter(src, re)[0] ?? "";

/** Argument text of every call to `name` (method calls included,
 *  declarations excluded). */
function callArgs(src: string, name: string): string[] {
  if (!src.includes(name)) return [];
  const out: string[] = [];
  for (const m of src.matchAll(new RegExp(`(?<![\\w$])${name}\\s*\\(`, "g"))) {
    const at = m.index ?? 0;
    if (/function\s+$/.test(src.slice(Math.max(0, at - 12), at))) continue;
    const open = at + m[0].length - 1;
    const close = closeOf(src, open);
    out.push(src.slice(open + 1, close < 0 ? open + 2000 : close));
  }
  return out;
}

/** Every statement starting at a match of `re`, up to its `;` at depth 0. */
function statementsFrom(src: string, re: RegExp): string[] {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  const out: string[] = [];
  for (const m of src.matchAll(g)) {
    const start = m.index ?? 0;
    let depth = 0;
    let end = src.length;
    for (let i = start; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === '"' || ch === "'") {
        i = endOfQuote(src, i);
        continue;
      }
      if (ch === "`") {
        i = endOfTemplate(src, i);
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") depth += 1;
      else if (ch === ")" || ch === "]" || ch === "}") {
        depth -= 1;
        if (depth < 0) {
          end = i;
          break;
        }
      } else if (ch === ";" && depth === 0) {
        end = i + 1;
        break;
      }
    }
    out.push(src.slice(start, end));
  }
  return out;
}
const statementFrom = (src: string, re: RegExp) => statementsFrom(src, re)[0] ?? "";

/** A function declaration from its header (which must END at the parameter
 *  list's `(`) through its body's closing brace. Destructured parameters and
 *  object-literal return types (`): { demoOn: boolean } | null {`) are
 *  stepped over: a `{` right after `:`, `|`, `&`, `<`, `,` or `(` is a type. */
function functionBody(src: string, header: RegExp): string {
  const m = header.exec(src);
  if (!m) return "";
  const close = closeOf(src, m.index + m[0].length - 1);
  if (close < 0) return "";
  let prev = ")";
  for (let i = close + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (/\s/.test(ch)) continue;
    if (ch === "{" || ch === "(") {
      const end = closeOf(src, i);
      if (end < 0) return "";
      if (ch === "{" && !/[:|&<,(]/.test(prev)) return src.slice(m.index, end + 1);
      i = end;
      prev = ch === "{" ? "}" : ")";
      continue;
    }
    prev = ch;
  }
  return "";
}

/** A top-level declaration from its header to the next column-0 `}`. */
function topLevelBlock(src: string, header: RegExp): string {
  const m = header.exec(src);
  if (!m) return "";
  const rest = src.slice(m.index);
  const end = rest.search(/\n\}/);
  return end < 0 ? rest.slice(0, 6000) : rest.slice(0, end + 2);
}

/** A JSX opening tag starting at `at`, braces respected. */
function openTag(src: string, at: number): string {
  let depth = 0;
  for (let i = at; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    else if (ch === ">" && depth === 0) return src.slice(at, i + 1);
  }
  return src.slice(at);
}

/** The local names a file gives the client switch (`const demoOn = useDemoMode()`). */
function demoVars(src: string): string[] {
  return [...src.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*useDemoMode\(\)/g)].map((m) => m[1]);
}

/** Conditions of every `if (…) return null` / `if (…) { return null`. */
function nullGuards(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\bif\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = closeOf(src, open);
    if (close < 0) continue;
    if (/^\s*\{?\s*return null\b/.test(src.slice(close + 1, close + 40))) {
      out.push(src.slice(open + 1, close));
    }
  }
  return out;
}

/** Module specifiers of every static and dynamic import / re-export. */
function importSpecifiers(src: string): string[] {
  return [
    ...src.matchAll(/\bfrom\s*["']([^"']+)["']/g),
    ...src.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
    ...src.matchAll(/^\s*import\s*["']([^"']+)["']/gm),
  ].map((m) => m[1]);
}

// ── files ────────────────────────────────────────────────────────────────

const DEMO_MODE_TS = "src/lib/demoMode.ts";
const SERVER_TS = "src/lib/demoModeServer.ts";
const CTX = "src/components/beta/DemoModeContext.tsx";
const IDS = "src/lib/streams/demoRoomIds.ts";
const LAYOUT = "src/app/(app)/layout.tsx";

const LIVE_ROUTE = "src/app/api/streams/live/route.ts";
const LIVE_PAGE_DATA = "src/lib/streams/livePageData.ts";
const SCORING = "src/lib/feed/scoring.ts";
const LIVE_SPACES_TS = "src/components/launchpad/liveSpaces.ts";
const FEED = "src/lib/liveSpaces/liveSpacesFeed.ts";
const DOCK_MODULE = "src/components/dock/modules/LiveSpacesModule.tsx";
const TOP_BAR_CTX = "src/components/chrome/TopBarContext.tsx";
const LAUNCHPAD_LAYOUT = "src/components/launchpad/LaunchpadPageLayout.tsx";
const TRADE_VIEW_V2 = "src/components/launchpad/tradeViewV2/TradeViewV2.tsx";
const TOKEN_VIEW = "src/components/launchpad/TokenTradingView.tsx";
const DOCK_SEMI = "src/components/dock/DockSemiExpanded.tsx";
const DOCK_MARKET = "src/components/dock/DockMarketSemiRedesign.tsx";
const FEED_TABS = "src/components/feed/FeedTabs.tsx";
const POST_CARD = "src/components/post/PostCard.tsx";

const RESOLVER = "src/app/(app)/streams/[id]/page.tsx";
const OPEN_LIVE = "src/app/(app)/streams/[id]/OpenLiveRoom.tsx";
const STREAMS_VIEW = "src/components/streams/StreamsView.tsx";
const DETAIL_MODAL = "src/components/launchpad/LaunchDetailModal.tsx";
const TV2_AD = "src/components/launchpad/tradeViewV2/Tv2AdPanel.tsx";
const COMMUNITY_PAGE = "src/components/communities/CommunityPage.tsx";
const COMMUNITY_ROUTE = "src/app/(app)/c/[mint]/page.tsx";
const FRAT = "src/components/frats/FratRoom.tsx";
const CONTROLLER = "src/components/liveroom/LiveRoomController.tsx";
const TOAST = "src/components/stream/CoHostInviteToast.tsx";

const ROOM = "src/components/liveroom/NewLiveRoomPreview.tsx";
const ROOM_DEMO = "src/components/liveroom/roomDemo.tsx";
const CHAT_DRAWER = "src/components/liveroom/chat/ChatDrawer.tsx";
const CHAT_STORE = "src/components/liveroom/chat/liveChatStore.ts";
const DECKS = "src/components/liveroom/decks/DecksDrawer.tsx";
const CONTENT_SLOT = "src/components/liveroom/content/ContentSlot.tsx";
const MAX_MODAL = "src/components/liveroom/max/MaxChatModal.tsx";

const CONTROLS = "src/components/beta/BetaHeaderControls.tsx";
const PAD = "src/components/beta/FeedbackPad.tsx";
const SIGMA_TOP_BAR = "src/components/chrome/SigmaTopBar.tsx";
const MOBILE_TOP_BAR = "src/components/nav/MobileTopBar.tsx";
const APP_SHELL = "src/components/nav/AppShell.tsx";

const CUID = "clz9k2m0x0000abcd1234efgh";

// ─────────────────────────────────────────────────────────────────────────
section("§A  The build ceiling: no beta build, no demo and no controls");

{
  const s = read(DEMO_MODE_TS);
  check(
    "DEMO_MODE is still exactly the env flag",
    /export const DEMO_MODE = process\.env\.NEXT_PUBLIC_DEMO_MODE === "1";/.test(s),
    why(DEMO_MODE_TS, 'expected `export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "1";` unchanged')
  );
  check(
    'the per-viewer cookie is named "sigma_demo"',
    /export const DEMO_COOKIE = "sigma_demo";/.test(s),
    why(DEMO_MODE_TS, "expected `export const DEMO_COOKIE = \"sigma_demo\";`")
  );
}
{
  const s = read(SERVER_TS);
  check(
    "demoModeServer imports 'server-only' (a client bundle that pulls it fails the build)",
    /^\s*import\s*["']server-only["']/m.test(s),
    why(SERVER_TS, "no `import \"server-only\"`")
  );
  const ceiling = s.search(/if\s*\(\s*!\s*DEMO_MODE\s*\)\s*return false/);
  const cookieRead = s.search(/\bcookies\(\)/);
  check(
    "getDemoMode returns false off a beta build BEFORE it reads any cookie",
    ceiling > 0 && cookieRead > ceiling,
    why(SERVER_TS, `\`if (!DEMO_MODE) return false\` at ${ceiling}, \`cookies()\` at ${cookieRead}`)
  );
  check(
    'getDemoMode is ON only for the exact cookie value "1"',
    /\.value\s*===\s*["']1["']/.test(s),
    why(SERVER_TS, 'expected `.get(DEMO_COOKIE)?.value === "1"`')
  );
  check(
    "demoModeServer keeps no module-scope state (concurrent requests share module scope)",
    s !== "" && !/^(?:export\s+)?(?:let|var)\s/m.test(s),
    why(SERVER_TS, "a column-0 `let`/`var` holds state across requests")
  );
}
{
  const s = read(CTX);
  const useDemo = functionBody(s, /export function useDemoMode\s*\(/);
  check(
    "useDemoMode falls back to DEMO_MODE outside the provider (previews, benches keep today's behaviour)",
    /\bDEMO_MODE\b/.test(useDemo) && /\.on\b/.test(useDemo),
    why(CTX, `useDemoMode body: ${oneLine(useDemo) || "not found"}`)
  );
  const beta = functionBody(s, /export function useBetaControls\s*\(/);
  check(
    "useBetaControls is null without the provider, without `controls`, or off a beta build",
    /!\s*DEMO_MODE\b/.test(beta) && /\bcontrols\b/.test(beta) && /return null/.test(beta),
    why(CTX, `useBetaControls body: ${oneLine(beta) || "not found"}`)
  );
  const flip = functionBody(s, /export function setDemoModeAndReload\s*\(/);
  const guard = flip.search(/if\s*\(\s*!\s*DEMO_MODE\s*\)\s*return\b/);
  const write = flip.search(/document\.cookie\s*=/);
  const reload = flip.search(/location\.reload\(\)/);
  check(
    "setDemoModeAndReload is a no-op off a beta build (guard before the cookie write)",
    guard >= 0 && write > guard,
    why(CTX, `guard at ${guard}, cookie write at ${write}`)
  );
  check(
    "a flip applies by a FULL reload (layout state, module stores and the open room all re-seed)",
    reload > write && !/router\.refresh/.test(s),
    why(CTX, "expected `window.location.reload()` after the cookie write, and no router.refresh()")
  );
  check(
    "the cookie is written for every route (Path=/)",
    /Path=\//.test(flip),
    why(CTX, "no `Path=/` in the cookie string")
  );
}
{
  const s = read(LAYOUT);
  const at = s.search(/<DemoModeProvider\b/);
  const tag = at >= 0 ? openTag(s, at) : "";
  const shellOpen = s.indexOf("<AppShell");
  const shellClose = s.indexOf("</AppShell>");
  const providerClose = s.indexOf("</DemoModeProvider>");
  check(
    "(app)/layout wraps AppShell in <DemoModeProvider on={…} controls={DEMO_MODE…}>",
    at > 0 &&
      /\bon=\{/.test(tag) &&
      /\bcontrols=\{\s*DEMO_MODE\b/.test(tag) &&
      shellOpen > at &&
      providerClose > shellClose &&
      shellClose > shellOpen,
    why(LAYOUT, `tag: ${oneLine(tag) || "none"}`)
  );
  check(
    "…with `on` read per request through getDemoMode()",
    /\bgetDemoMode\(\)/.test(s),
    why(LAYOUT, "no getDemoMode() call")
  );
  // Every signed-in viewer (founder 2026-10-24: the team "should see exactly
  // what I see"; was admin-only 2026-10-19). The (app) layout only renders
  // for a signed-in user, so the build flag alone gates the controls.
  check(
    "the controls render for every signed-in viewer on a beta build (controls={DEMO_MODE})",
    /\bcontrols=\{\s*DEMO_MODE\s*\}/.test(tag) && !/isAdminUser/.test(tag),
    why(LAYOUT, `tag: ${oneLine(tag) || "none"}`)
  );
}
{
  // …and the cookie is honoured for every SIGNED-IN viewer (the switch they
  // now see must work), never for a signed-out request.
  const srv = read(SERVER_TS);
  const cookieAt = srv.search(/\bcookies\(\)/);
  const viewerAt = srv.search(/return me != null;/);
  check(
    "getDemoMode() is true only for a signed-in viewer with the cookie (build ceiling, cookie read, then the viewer)",
    cookieAt > 0 && viewerAt > cookieAt && /if \(!cookieOn\) return false;/.test(srv) && !/isAdminUser/.test(srv),
    why(SERVER_TS, "expected: build ceiling, cookie read, `if (!cookieOn) return false;`, then `return me != null;`")
  );
}
{
  const providers = SRC.filter((f) => /<DemoModeProvider\b/.test(read(f)));
  check(
    "only the (app) layout mounts DemoModeProvider (public /preview never gets the controls)",
    providers.length === 1 && providers[0] === LAYOUT,
    `mounted in: ${providers.join(", ") || "nowhere"}`
  );
  const owners = new Set([DEMO_MODE_TS, SERVER_TS, CTX]);
  const touchers = SRC.filter((f) => !owners.has(f) && /\bDEMO_COOKIE\b|sigma_demo/.test(read(f)));
  check(
    "only demoMode / demoModeServer / DemoModeContext touch the sigma_demo cookie",
    touchers.length === 0,
    `also touched by: ${touchers.join(", ")} — flip through setDemoModeAndReload, read through getDemoMode/useDemoMode`
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Authority and money stay on the build flag, never on the cookie");

// These grant authority (a viewer credited as a room's creator, membership)
// or change money/escrow state, and a cron has no viewer at all. A cookie the
// viewer sets must never decide them.
const RUNTIME_REF =
  /\b(getDemoMode|useDemoMode|useRoomDemoFurniture|useBetaControls|readDemoCookieClient|setDemoModeAndReload|DEMO_COOKIE|RoomDemoProvider)\b|sigma_demo|demoModeServer|DemoModeContext|roomDemo["']/;
for (const f of [
  "src/lib/stream/loadStreamRoomData.ts",
  "src/app/api/bagwork/bounties/[id]/cancel/route.ts",
  "src/app/api/bagwork/bounties/[id]/redeem/route.ts",
  "src/app/api/callouts/cron/resolve/route.ts",
]) {
  const s = read(f);
  check(
    `${f} never reads the viewer's switch`,
    exists(f) && !RUNTIME_REF.test(s),
    exists(f)
      ? `${f}: references \`${RUNTIME_REF.exec(s)?.[0]}\` — keep it on DEMO_MODE`
      : `${f} does not exist — if it moved, move this pin with it (a missing file passes nothing)`
  );
}
{
  // App-wide demo gate (founder 2026-10-19): the Bag Work board's GET now
  // lists demo bounties by the viewer's switch — content. The POST creates a
  // real row whose escrow state must stay build-time.
  const f = "src/app/api/bagwork/bounties/route.ts";
  const s = read(f);
  const post = functionBody(s, /export async function POST\s*\(/);
  check(
    "Bag Work's bounty POST never reads the viewer's switch, and keeps the build-time escrow state",
    post !== "" && !RUNTIME_REF.test(post) && /escrowStatus:\s*!configured && DEMO_MODE \? "FUNDED" : "UNFUNDED"/.test(post),
    why(f, post === "" ? "no `export async function POST(`" : `POST references \`${RUNTIME_REF.exec(post)?.[0] ?? "—"}\` or lost the DEMO_MODE escrow ternary`)
  );
}
{
  // GET-only, and its one fixture branch answers a fixture mint's card —
  // content, so it follows the viewer's switch (it grants nothing).
  const f = "src/app/api/launchpad/[mint]/route.ts";
  const s = read(f);
  check(
    "/api/launchpad/[mint] is read-only and answers fixture mints only behind the viewer's switch",
    /function resolveFixtureLaunch\(mint: string, demo: boolean\) \{\s*if \(!demo\) return null;/.test(s) &&
      !/export async function (POST|PUT|PATCH|DELETE)\b/.test(s),
    why(f, "expected resolveFixtureLaunch(mint, demo) → null when !demo, and no write handler")
  );
}
{
  const s = read(FRAT);
  const grants = (s.match(/\bDEMO_MODE\s*\|\|/g) ?? []).length;
  check(
    "FratRoom's two membership grants still read `DEMO_MODE ||`",
    grants >= 2,
    why(FRAT, `found ${grants} \`DEMO_MODE ||\` (the seeded-frat member grant and the devGrant)`)
  );
  const vars = demoVars(s);
  const granted = vars.filter((v) => new RegExp(`\\b${v}\\s*\\|\\||\\|\\|\\s*${v}\\b`).test(s));
  check(
    "…and the viewer's switch never grants frat membership",
    granted.length === 0,
    why(FRAT, `\`${granted.join(", ")} ||\` — the switch may hide the demo pin, never grant access`)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  No module-level runtime reads; the live-space sites read it; the controls stay confined");

{
  // A module-scope `const X = useDemoMode() ? A : B` (or a getDemoMode read)
  // would freeze ONE viewer's value for every request sharing the module.
  const CALL = /\b(getDemoMode|useDemoMode|useRoomDemoFurniture|useBetaControls|readDemoCookieClient)\s*\(/;
  const hits: string[] = [];
  for (const f of SRC) {
    const s = read(f);
    if (!CALL.test(s)) continue;
    const lines = s.split("\n");
    lines.forEach((l, i) => {
      if (!/^(?:export\s+)?(?:const|let|var)\s/.test(l)) return;
      const eq = l.indexOf("=");
      if (eq < 0) return;
      let rhs = l.slice(eq + 1);
      if (!rhs.trim()) rhs = lines[i + 1] ?? "";
      const call = CALL.exec(rhs);
      if (!call) return;
      // An arrow or function wrapper is a hook/helper, read at call time.
      if (/=>|\bfunction\b/.test(rhs.slice(0, call.index))) return;
      hits.push(`${f}:${i + 1}  ${l.trim()}`);
    });
  }
  check(
    "no file reads the switch in a column-0 declaration (module scope)",
    hits.length === 0,
    hits.join("\n      ")
  );
}
{
  // The room tree's fixtures became unconditional DEMO_* arrays chosen at
  // render; a column-0 `= DEMO_MODE` there is a fixture that ignores the switch.
  const TREE = [ROOM, CHAT_DRAWER, DECKS, CHAT_STORE, CONTENT_SLOT, MAX_MODAL, LIVE_SPACES_TS];
  const DECL = /^(?:export\s+)?(?:const|let|var)\s+\w+[^=\n]*=\s*!?\s*\(?\s*DEMO_MODE\b/;
  const DANGLING = /^(?:export\s+)?(?:const|let|var)\s+\w+[^=\n]*=\s*$/;
  const hits: string[] = [];
  for (const f of TREE) {
    const lines = read(f).split("\n");
    lines.forEach((l, i) => {
      if (DECL.test(l) || (DANGLING.test(l) && /^\s*!?\s*\(?\s*DEMO_MODE\b/.test(lines[i + 1] ?? ""))) {
        hits.push(`${f}:${i + 1}  ${l.trim()}`);
      }
    });
  }
  const absent = TREE.filter((f) => missing.has(f));
  check(
    "the room tree and liveSpaces.ts keep no module-level `= DEMO_MODE` fixture",
    hits.length === 0 && absent.length === 0,
    [...hits, ...absent.map((f) => `${f} does not exist`)].join("\n      ")
  );
}
{
  // THE LIVE-SPACE SITES. Since the app-wide demo gate (founder 2026-10-19)
  // every surface with fixture content reads getDemoMode()/useDemoMode() —
  // ~150 files, pinned by scripts/verify-demo-gate.ts — so a per-reader
  // removal list no longer fits. Retiring the beta controls is now: delete
  // the header controls and pad (src/components/beta/BetaHeaderControls.tsx,
  // FeedbackPad.tsx, src/lib/beta) and their inserts, and make getDemoMode /
  // useDemoMode return false (real data only) or DEMO_MODE (the build-wide
  // demo of old). The readers below are the live-space sites this gate
  // covers; each must read the switch.
  const REQUIRED = new Set([
    // definitions
    SERVER_TS,
    CTX,
    ROOM_DEMO,
    // server
    LAYOUT,
    LIVE_ROUTE,
    "src/app/(app)/streams/page.tsx",
    "src/app/(app)/feed/page.tsx",
    "src/app/api/posts/route.ts",
    "src/app/(app)/profile/[username]/streams/page.tsx",
    // the Posts tab's fake ended-space posts follow the viewer's switch
    "src/app/(app)/profile/[username]/page.tsx",
    COMMUNITY_ROUTE,
    // client lists and entry points
    // the shared live-list hook filters rows by the tab's pinned switch
    "src/lib/liveSpaces/liveSpacesFeed.ts",
    STREAMS_VIEW,
    TOP_BAR_CTX,
    LAUNCHPAD_LAYOUT,
    TRADE_VIEW_V2,
    TOKEN_VIEW,
    DOCK_SEMI,
    DOCK_MARKET,
    FEED_TABS,
    POST_CARD,
    FRAT,
    DETAIL_MODAL,
    // the room
    ROOM,
    CONTROLLER,
    CHAT_DRAWER,
    DECKS,
    CONTENT_SLOT,
    MAX_MODAL,
    // the controls
    CONTROLS,
    PAD,
  ]);
  const API = /\b(getDemoMode|useDemoMode|useRoomDemoFurniture|useBetaControls|readDemoCookieClient|setDemoModeAndReload)\b/;
  const readers = SRC.filter((f) => API.test(read(f)));
  const notYet = [...REQUIRED].filter((f) => !readers.includes(f));
  check(
    `every toggle site reads the viewer's switch (${REQUIRED.size} files)`,
    notYet.length === 0,
    `not reading it: ${notYet.join(", ")}`
  );
  // The controls themselves (the cookie flip, the controls hook) stay inside
  // the beta folder: a reader of the switch reads it, it never sets it.
  const CONTROL_API = /\b(useBetaControls|readDemoCookieClient|setDemoModeAndReload)\b/;
  const controlUsers = SRC.filter((f) => CONTROL_API.test(read(f)));
  const strayControls = controlUsers.filter((f) => ![CTX, CONTROLS, PAD].includes(f));
  check(
    "only the provider, the header controls and the pad use the controls API (flip, cookie read, controls hook)",
    strayControls.length === 0,
    strayControls.join(", ")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  Lists: nothing fake with the switch off, real rows first with it on");

{
  const s = read(LIVE_ROUTE);
  check(
    "/api/streams/live filters its DB rows through isListableStreamId (bridge rows, the harness)",
    /\bisListableStreamId\(/.test(s),
    why(LIVE_ROUTE, "no isListableStreamId( call")
  );
  const fake = /\bfakeStreams\s*=\s*\(\s*(\w+)\s*\?\s*FAKE_LIVE_SPACES\s*:\s*\[\]\s*\)/.exec(s);
  const decl = /\bconst\s+(\[[^\]]*\]|\w+)\s*=\s*await\s+[^;]*\bgetDemoMode\(\)/.exec(s);
  check(
    "…appends FAKE_LIVE_SPACES only when the viewer's switch (getDemoMode) is on",
    !!fake && !!decl && new RegExp(`\\b${fake[1]}\\b`).test(decl[1]),
    why(
      LIVE_ROUTE,
      `expected \`fakeStreams = (demo ? FAKE_LIVE_SPACES : [])\` with demo from \`await getDemoMode()\`; found ${
        fake ? `(${fake[1]} ? FAKE_LIVE_SPACES : [])` : "no such ternary"
      }`
    )
  );
  check("…and no longer reads DEMO_MODE", s !== "" && !/\bDEMO_MODE\b/.test(s), why(LIVE_ROUTE, "DEMO_MODE still referenced"));
}
{
  const s = read(LIVE_PAGE_DATA);
  check(
    "livePageData has no DEMO_MODE (the switch arrives as `demo`)",
    s !== "" && !/\bDEMO_MODE\b/.test(s),
    why(LIVE_PAGE_DATA, "DEMO_MODE still referenced")
  );
  const sig = bracketAfter(s, /export async function getLivePageData\s*\(/);
  check(
    "getLivePageData takes a REQUIRED { demo: boolean } (a missed caller is a compile error)",
    /\bdemo\s*:\s*boolean\b/.test(sig) &&
      !/\bdemo\s*\?\s*:/.test(sig) &&
      !/\w+\s*\?\s*:\s*\{[^}]*\bdemo\b/.test(sig) &&
      !/\}\s*=\s*\{/.test(sig),
    why(LIVE_PAGE_DATA, `signature: (${oneLine(sig)})`)
  );
  check(
    "…and filters its DB rows through isListableStreamId",
    /\bisListableStreamId\(/.test(s),
    why(LIVE_PAGE_DATA, "no isListableStreamId( call")
  );
  check("a realFirst comparator exists", /\bconst realFirst\b/.test(s), why(LIVE_PAGE_DATA, "no `const realFirst`"));
  for (const name of ["liveCards", "byViewers", "tokenLives", "following"]) {
    const st = statementFrom(s, new RegExp(`\\bconst ${name}\\b[^=;]*=`));
    check(
      `the ${name} ordering puts real rows first (realFirst in its sort)`,
      /\.sort\(/.test(st) && /\brealFirst\b/.test(st),
      why(LIVE_PAGE_DATA, st ? oneLine(st) : `no \`const ${name} =\``)
    );
  }
  const replays = statementFrom(s, /\bconst replays\b[^=;]*=/);
  const realAt = replays.search(/\.\.\.\s*(?!demoReplayCards\b)[\w.]+/);
  const demoAt = replays.search(/\.\.\.\s*demoReplayCards\(/);
  check(
    "real replays come before the demo replays",
    realAt >= 0 && demoAt > realAt,
    why(LIVE_PAGE_DATA, replays ? oneLine(replays) : "no `const replays =`")
  );
  const seeded = s.match(/\b(?:heartCount|diamondCount|tunedInTotal)\s*:\s*\w+\s*\?\s*(?:demoSeed|tunedInFor)\(/g) ?? [];
  check(
    "a real row never wears seeded hearts / diamonds / tuned-in counts",
    seeded.length === 0,
    why(LIVE_PAGE_DATA, seeded.join(" | "))
  );
}
{
  const s = read(SCORING);
  const params = bracketAfter(s, /export async function buildForYouPage\s*\(/);
  check(
    "buildForYouPage takes a REQUIRED demo: boolean",
    /\bdemo\s*:\s*boolean\b/.test(params) && !/\bdemo\s*\?\s*:/.test(params) && !/\bdemo\s*=(?!=)/.test(params),
    why(SCORING, `params: (${oneLine(params)})`)
  );
  const body = functionBody(s, /async function fetchDiscoverySpaces\s*\(/);
  const param = /^async function fetchDiscoverySpaces\s*\(\s*(\w+)\s*:\s*boolean\s*\)/.exec(body)?.[1];
  const guard = param ? body.search(new RegExp(`if\\s*\\(\\s*!\\s*${param}\\s*\\)\\s*return\\s*\\[\\]`)) : -1;
  const fixture = body.indexOf("FAKE_LIVE_SPACES");
  check(
    "fetchDiscoverySpaces(demo) returns [] before FAKE_LIVE_SPACES with the switch off",
    !!param && guard > 0 && fixture > guard && !/\bDEMO_MODE\b/.test(body),
    why(SCORING, `param ${param ?? "none"}, guard at ${guard}, FAKE_LIVE_SPACES at ${fixture}`)
  );
  check(
    "…and its real rows go through isListableStreamId",
    /\bisListableStreamId\(/.test(body),
    why(SCORING, "fetchDiscoverySpaces has no isListableStreamId(")
  );
}
{
  const s = read(LIVE_SPACES_TS);
  check("liveSpaces.ts has no DEMO_MODE", s !== "" && !/\bDEMO_MODE\b/.test(s), why(LIVE_SPACES_TS, "DEMO_MODE still referenced"));
  for (const fn of ["buildLiveSpaces", "buildGlobalDemoSpaces", "demoRoomListeners", "demoRoomTitle"]) {
    const sig = bracketAfter(s, new RegExp(`export function ${fn}\\s*\\(`)).trim();
    check(
      `${fn} takes a REQUIRED trailing demo: boolean`,
      /\bdemo\s*:\s*boolean\s*,?$/.test(sig),
      why(LIVE_SPACES_TS, `${fn}(${oneLine(sig)})`)
    );
  }
  check(
    "demo rows never carry the fixture's sigma-live-* id (no .activeStreamId read)",
    s !== "" && !/\.activeStreamId\b/.test(s),
    why(LIVE_SPACES_TS, "reads .activeStreamId — demo creator rows must open as space-<handle>")
  );
}
{
  const s = read(DOCK_MODULE);
  check(
    "the dock's Live Spaces module has no MOCK_LIVE_SPACES fallback and no DEMO_MODE",
    s !== "" && !/\bMOCK_LIVE_SPACES\b/.test(s) && !/\bDEMO_MODE\b/.test(s),
    why(DOCK_MODULE, "MOCK_LIVE_SPACES or DEMO_MODE still referenced (the API already decides per viewer)")
  );
  check("…and lists the shared feed", /\buseLiveSpacesFeed\(/.test(s), why(DOCK_MODULE, "no useLiveSpacesFeed()"));
}
{
  const s = read(FEED);
  check(
    "the shared feed exports useLiveSpacesFeed and liveSpaceCardToRoom",
    /export (?:function|const) useLiveSpacesFeed\b/.test(s) && /export (?:function|const) liveSpaceCardToRoom\b/.test(s),
    why(FEED, "missing an export")
  );
  check(
    "…and a real row keeps its host's user id (the room decides host chrome from meta alone)",
    /\bhostUserId\s*:/.test(
      functionBody(s, /export function liveSpaceCardToRoom\s*\(/) ||
        topLevelBlock(s, /export const liveSpaceCardToRoom\b/)
    ),
    why(FEED, "liveSpaceCardToRoom sets no hostUserId")
  );
}
for (const f of [TOP_BAR_CTX, LAUNCHPAD_LAYOUT]) {
  const s = read(f);
  check(`${f}: reads the shared live feed`, /\buseLiveSpacesFeed\(/.test(s), why(f, "no useLiveSpacesFeed()"));
  check(
    `${f}: lists real rooms BEFORE buildGlobalDemoSpaces`,
    /\[\s*\.\.\.(?!\s*buildGlobalDemoSpaces)[\s\S]{0,400}?,\s*\.\.\.\s*buildGlobalDemoSpaces\(/.test(s),
    why(f, "expected `[...realRooms, ...buildGlobalDemoSpaces(…, demo)]`")
  );
  check(
    `${f}: drops the route's fixture rows from its real list (!isDemoRoomId)`,
    /!\s*isDemoRoomId\(/.test(s),
    why(f, "no `!isDemoRoomId(` filter on the feed rows")
  );
}
{
  // Dock ticket LIVE pills: the real path is untouched; the fixture pill and
  // its invented listener count follow the switch.
  const semi = read(DOCK_SEMI);
  const semiParts = [
    ...statementsFrom(semi, /\bconst creatorIsLive\s*=/),
    ...statementsFrom(semi, /\bconst joinCreatorSpace\s*=\s*useCallback\(/),
  ];
  check(
    "DockSemiExpanded's creator LIVE pill and listener count read the switch, not DEMO_MODE",
    semiParts.length >= 2 && semiParts.every((p) => !/\bDEMO_MODE\b/.test(p)),
    why(DOCK_SEMI, semiParts.filter((p) => /\bDEMO_MODE\b/.test(p)).map((p) => oneLine(p, 120)).join(" | ") || "creatorIsLive / joinCreatorSpace not found")
  );
  const market = read(DOCK_MARKET);
  const marketParts = [
    ...statementsFrom(market, /\bconst demoLive\s*=/),
    ...statementsFrom(market, /\bconst joinCreatorSpace\s*=\s*useCallback\(/),
  ];
  check(
    "DockMarketSemiRedesign's demoLive and listener count read the switch, not DEMO_MODE",
    marketParts.length >= 2 && marketParts.every((p) => !/\bDEMO_MODE\b/.test(p)),
    why(DOCK_MARKET, marketParts.filter((p) => /\bDEMO_MODE\b/.test(p)).map((p) => oneLine(p, 120)).join(" | ") || "demoLive / joinCreatorSpace not found")
  );
}
for (const [f, label] of [
  [FEED_TABS, "For You renders no demo space with the switch off (backstop)"],
  [POST_CARD, "a post's live-space embed renders nothing for a demo id with the switch off"],
] as const) {
  const s = read(f);
  const vars = demoVars(s);
  const ok = nullGuards(s).some(
    (c) => /\bisDemoRoomId\(/.test(c) && vars.some((v) => new RegExp(`!\\s*${v}\\b`).test(c))
  );
  check(label, ok, why(f, "expected `if (!demoOn && … isDemoRoomId(…)) return null` (demoOn from useDemoMode())"));
}
{
  const s = read(FEED_TABS);
  const vars = demoVars(s);
  const seeds = callArgs(s, "seedDemoForYou");
  check(
    "the For You demo deck gets the switch (its space slots run only when ON)",
    seeds.length > 0 && seeds.every((a) => vars.some((v) => new RegExp(`\\b${v}\\b`).test(a))),
    why(FEED_TABS, `seedDemoForYou(${seeds.map(oneLine).join(") | (")})`)
  );
}
{
  // The switch reaches a demo builder only as the viewer's value. Passing the
  // build flag compiles fine (it is a boolean) and silently undoes the toggle.
  const BUILDERS = [
    "buildLiveSpaces",
    "buildGlobalDemoSpaces",
    "demoRoomListeners",
    "demoRoomTitle",
    "getLivePageData",
    "buildForYouPage",
    "fetchDiscoverySpaces",
    "resetLiveChatForRoom",
    "seedDemoForYou",
    "buildDemoDiscoveryDeck",
  ];
  const hits: string[] = [];
  for (const f of SRC) {
    const s = read(f);
    for (const b of BUILDERS) {
      for (const a of callArgs(s, b)) {
        if (/\bDEMO_MODE\b/.test(a)) hits.push(`${f}: ${b}(${oneLine(a, 100)})`);
      }
    }
  }
  check("no caller hands DEMO_MODE to a demo builder", hits.length === 0, hits.join("\n      "));
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  Entry points: a real space opens the v2 room, and only there");

{
  const s = read(RESOLVER);
  const legacy = importSpecifiers(s).filter((m) => /\/(StreamRoom|LiveStreamShell|loadStreamRoomData)$/.test(m));
  check(
    "/streams/[id] imports none of StreamRoom, LiveStreamShell, loadStreamRoomData",
    s !== "" && legacy.length === 0,
    why(RESOLVER, `imports ${legacy.join(", ")}`)
  );
  check(
    "…and resolves by status (notFound, isDemoRoomId, SCHEDULED, ENDED)",
    /\bnotFound\(/.test(s) && /\bisDemoRoomId\(/.test(s) && /["']SCHEDULED["']/.test(s) && /["']ENDED["']/.test(s),
    why(RESOLVER, "missing one of notFound( / isDemoRoomId( / \"SCHEDULED\" / \"ENDED\"")
  );
  const demoAt = s.search(/if\s*\(\s*isDemoRoomId\([^)]*\)\s*\)\s*\{?\s*redirect\(/);
  const dbAt = s.search(/\bprisma\./);
  check(
    "…turning a demo id away to /streams BEFORE any DB read (no bridge row is ever written)",
    demoAt > 0 && (dbAt < 0 || dbAt > demoAt),
    why(RESOLVER, `\`if (isDemoRoomId(id)) redirect(…)\` at ${demoAt}, first prisma. at ${dbAt}`)
  );
  check(
    "…and a LIVE row opens v2 with host identity built on the server (hostUserId, viewerIsHost)",
    /<OpenLiveRoom\b/.test(s) && /\bhostUserId\s*:/.test(s) && /\bviewerIsHost\s*:/.test(s),
    why(RESOLVER, "expected <OpenLiveRoom meta={{ hostUserId, viewerIsHost, … }} />")
  );
}
{
  const s = read(OPEN_LIVE);
  check(
    "OpenLiveRoom uses useOptionalLiveRoom and never useLiveRoom (its fallback navigates back here: a loop)",
    /\buseOptionalLiveRoom\(/.test(s) && !/\buseLiveRoom\b/.test(s) && /\.openRoom\(/.test(s),
    why(OPEN_LIVE, "expected useOptionalLiveRoom() → .openRoom(id, …), no useLiveRoom")
  );
}
{
  const s = read(STREAMS_VIEW);
  const opens = callArgs(s, "openRoom").filter((a) => /^\s*s\.id\b/.test(a));
  check(
    "a Live-page card opens the v2 room by its id (openRoom(s.id, …))",
    /\buse(?:Optional)?LiveRoom\(/.test(s) && opens.length > 0,
    why(STREAMS_VIEW, "no useLiveRoom() → openRoom(s.id, …)")
  );
  const sources = [...s.matchAll(/liveSource:\s*\{([^{}]*)\}/g)]
    .map((m) => m[1])
    .filter((body) => !/isLive\s*:\s*boolean/.test(body));
  check(
    "…and builds a LaunchDetailModal liveSource only for a recording (isLive: false)",
    sources.length > 0 && sources.every((body) => /\bisLive\s*:\s*false\b/.test(body)),
    why(STREAMS_VIEW, `liveSource literals: ${sources.map((b) => `{${oneLine(b, 80)}}`).join(" ") || "none"}`)
  );
}
{
  const s = read(DETAIL_MODAL);
  const vars = demoVars(s);
  const allowed = statementFrom(s, /\bconst voiceAllowed\s*=/);
  check(
    // A REAL stream — live or recorded — never gets the fixture Voice roster:
    // only a modal with no real source behind it may offer Voice.
    "LaunchDetailModal's voiceAllowed is the switch AND no real stream behind the modal",
    vars.some((v) => new RegExp(`\\b${v}\\b`).test(allowed)) && /\bliveSource\s*==\s*null\b/.test(allowed),
    why(DETAIL_MODAL, allowed ? oneLine(allowed) : "no `const voiceAllowed =`")
  );
  const labels = [...s.matchAll(/label="Voice Chat"/g)].map((m) => m.index ?? 0);
  const gated = labels.filter((at) => {
    const item = s.lastIndexOf("<LayoutMenuItem", at);
    return item >= 0 && /\{\s*(?:showVoice|voiceAllowed)\s*&&\s*\(?\s*$/.test(s.slice(Math.max(0, item - 120), item));
  });
  const passed = !/\bshowVoice\b/.test(s) || /showVoice=\{\s*voiceAllowed\s*\}/.test(s);
  check(
    "…renders the 'Voice Chat' item only under voiceAllowed",
    labels.length > 0 && gated.length === labels.length && passed,
    why(DETAIL_MODAL, `${gated.length}/${labels.length} Voice Chat items gated; showVoice={voiceAllowed} ${passed ? "passed" : "NOT passed"}`)
  );
  check(
    "…and its voice render branch is gated too",
    /viewMode === "voice"\s*&&\s*voiceAllowed/.test(s),
    why(DETAIL_MODAL, "expected `viewMode === \"voice\" && voiceAllowed ?`")
  );
  const seeds = [...s.matchAll(/(?<![\w$])seedJoinRequests\s*\(/g)].filter(
    (m) => !/function\s+$/.test(s.slice(Math.max(0, (m.index ?? 0) - 12), m.index ?? 0))
  ).length;
  const gatedSeeds = vars.reduce(
    (n, v) => n + (s.match(new RegExp(`\\b${v}\\s*(?:\\?|&&)\\s*seedJoinRequests\\(`, "g")) ?? []).length,
    0
  );
  check(
    "…and BOTH seedJoinRequests calls are gated on the switch (the re-seed effect runs on mount)",
    seeds >= 2 && gatedSeeds === seeds,
    why(DETAIL_MODAL, `${gatedSeeds}/${seeds} calls gated`)
  );
}
{
  const s = read(TOKEN_VIEW);
  const join = bracketAfter(s, /onJoin=\{\s*\(\s*room\b[^)]*\)\s*=>\s*\{/);
  check(
    "TokenTradingView's drawer joins the CLICKED room (onJoin={(room) => … openRoom(…)})",
    /\bopenRoom\(\s*room\.streamId\b/.test(join),
    why(TOKEN_VIEW, join ? oneLine(join) : "no onJoin={(room) => { … }}")
  );
}
{
  const s = read(TV2_AD);
  check(
    "Tv2AdPanel's creator-live tile opens the room in place, not a /streams/<id> page load",
    s !== "" && !/href=\{\s*`\/streams\/\$\{/.test(s) && /\bopenRoom\(\s*room\.streamId\b/.test(s),
    why(TV2_AD, "expected no href={`/streams/${…}`} and an openRoom(room.streamId, …)")
  );
}
{
  // The room decides host chrome from its opener meta alone: a drawer join
  // without hostUserId puts a creator in their own space as audience.
  const hits: string[] = [];
  for (const f of [TOP_BAR_CTX, LAUNCHPAD_LAYOUT, TRADE_VIEW_V2, TOKEN_VIEW, TV2_AD, STREAMS_VIEW]) {
    const opens = callArgs(read(f), "openRoom").filter((a) => /^\s*(?:room\.streamId|s\.id)\b/.test(a));
    if (opens.length === 0) hits.push(`${f}: no openRoom(room.streamId|s.id, …)`);
    for (const a of opens) if (!/\bhostUserId\b/.test(a)) hits.push(`${f}: openRoom(${oneLine(a, 90)})`);
  }
  check("every drawer / card join carries the host's user id in meta", hits.length === 0, hits.join("\n      "));
}
{
  const s = read(COMMUNITY_PAGE);
  check(
    "CommunityPage's live pin opens the creator's REAL stream (openRoom(creatorStreamId, …))",
    /\bopenRoom\(\s*creatorStreamId\b/.test(s),
    why(COMMUNITY_PAGE, "no openRoom(creatorStreamId, …)")
  );
  // The pin's meta carries the stream's real creator id: without it the
  // creator joins their own space as audience (no End, no Requests).
  const pinOpen = callArgs(s, "openRoom").find((a) => /^\s*creatorStreamId\b/.test(a)) ?? "";
  check(
    "…with the stream's real creator id as hostUserId (server-read, not the display handle)",
    /\bhostUserId:\s*creatorStreamHost\?\.id\b/.test(pinOpen) &&
      /creatorStreamHost=\{/.test(read("src/app/(app)/c/[mint]/page.tsx")),
    why(COMMUNITY_PAGE, "expected meta.hostUserId: creatorStreamHost?.id and the page passing creatorStreamHost")
  );
  const pin = bracketAfter(s, /livePin=\{/);
  const invented = pin.search(/mulberry32\(/);
  check(
    "…and the invented listener count shows only on the demo pin",
    invented < 0 || /\bcreatorStreamId\b/.test(pin.slice(0, invented)),
    why(COMMUNITY_PAGE, "the seeded count is not conditional on !creatorStreamId")
  );
  const route = read(COMMUNITY_ROUTE);
  check(
    "c/[mint] passes the real stream id to the pin",
    /\bcreatorStreamId=\{/.test(route),
    why(COMMUNITY_ROUTE, "no creatorStreamId={…} prop")
  );
}
{
  const s = read(FRAT);
  const vars = demoVars(s);
  const pin = bracketAfter(s, /livePin=\{/);
  check(
    "the frat live pin (always a space-<handle> demo room) renders only with the switch on",
    pin !== "" && vars.some((v) => new RegExp(`^\\s*${v}\\s*&&`).test(pin)),
    why(FRAT, `livePin={${oneLine(pin, 80)}}`)
  );
}
{
  const s = read(CONTROLLER);
  const vars = demoVars(s);
  const body = bracketAfter(s, /\bconst openRoom\s*=\s*useCallback\(/);
  check(
    "openRoom refuses a demo id while the switch is off (the one choke point)",
    vars.some((v) => new RegExp(`isDemoRoomId\\(\\s*id\\s*\\)\\s*&&\\s*!\\s*${v}\\b`).test(body)),
    why(CONTROLLER, "expected `if (isDemoRoomId(id) && !demoOn) return;` in openRoom")
  );
}
{
  const GONE = [
    "src/components/nav/DesktopLiveRoomModal.tsx",
    "src/components/stream/EmbeddedLiveExperience.tsx",
    "src/components/stream/embeddedLiveActions.ts",
    "src/components/launchpad/tradeViewV2/LiveSpacesButton.tsx",
  ];
  const still = GONE.filter(exists);
  check("the dead old-room doors are deleted", still.length === 0, `still present: ${still.join(", ")}`);
  const importers: string[] = [];
  for (const f of SRC) {
    for (const m of importSpecifiers(read(f))) {
      if (/\/(DesktopLiveRoomModal|EmbeddedLiveExperience|embeddedLiveActions|LiveSpacesButton)$/.test(m)) {
        importers.push(`${f} → ${m}`);
      }
    }
  }
  check("…and nothing imports them", importers.length === 0, importers.join("\n      "));
  const loaders = SRC.filter((f) => importSpecifiers(read(f)).some((m) => /\/loadStreamRoomData$/.test(m)));
  check(
    "nothing imports loadStreamRoomData (the writer of sigma-live-* bridge rows) any more",
    loaders.length === 0,
    `imported by: ${loaders.join(", ")}`
  );
}
{
  const ad = SRC.filter((f) => f !== IDS && /startsWith\(\s*["'`]space-["'`]\s*\)/.test(read(f)));
  check(
    'nothing outside demoRoomIds.ts decides demo-ness with startsWith("space-")',
    ad.length === 0,
    `${ad.join(", ")} — use isDemoRoomId (space- is one prefix of five)`
  );
}

// ─────────────────────────────────────────────────────────────────────────
async function sectionF() {
  section("§E2  Review fixes 2026-10-19: no soft flip, no lost room or notes, no blank fakes");
  {
    const ctx = read(CTX);
    check(
      "the provider serves the value the page FIRST rendered with (router.refresh never flips it softly)",
      /useState\(\s*on\s*\)/.test(ctx) && /value=\{\{\s*on:\s*firstOn\b/.test(ctx),
      why(CTX, "expected const [firstOn] = useState(on) and value={{ on: firstOn, … }}")
    );
    const settleBody = ctx.slice(ctx.indexOf("const settle"), ctx.indexOf("const settle") + 600);
    check(
      "…and never reloads while a live room is open or the pad holds unsaved notes",
      /reloadWouldLoseWork\(\)\)\s*return;[\s\S]{0,80}window\.location\.reload\(\)/.test(settleBody) &&
        /LIVEROOM_OPEN_ATTR/.test(ctx) && /unsavedFeedback\(\)/.test(ctx),
      why(CTX, "settle() must return on reloadWouldLoseWork() before reloading")
    );
    const ctl = read(CONTROLLER);
    check(
      "the live-room provider marks an open room on <html> and announces when it closes",
      /toggleAttribute\(\s*LIVEROOM_OPEN_ATTR\s*,/.test(ctl) && /dispatchEvent\(\s*new Event\(\s*LIVEROOM_CLOSED_EVENT/.test(ctl),
      why(CONTROLLER, "expected toggleAttribute(LIVEROOM_OPEN_ATTR, …) and a LIVEROOM_CLOSED_EVENT dispatch")
    );
    const room = read(ROOM);
    check(
      "a late read from an unmounted room cannot close the room that replaced it",
      /if \(aliveRef\.current && !endingRef\.current\) \{[\s\S]{0,120}?\(onEndedRef\.current \?\? onCloseRef\.current\)\?\.\(\);/.test(room),
      why(ROOM, "the ENDED close in hydrateStage must be guarded by aliveRef")
    );
    const pad = read(PAD);
    check(
      "the pad's destructive confirms ignore the second click of a double-click",
      (pad.match(/if \(isRepeatClick\(e,/g) ?? []).length >= 2 && /e\.detail\s*>\s*1/.test(pad),
      why(PAD, "both Delete? and Clear all confirms must return on isRepeatClick(e, …)")
    );
    const profile = read("src/app/(app)/profile/[username]/page.tsx");
    const persona = read("src/components/profile/DemoPersonaProfile.tsx");
    check(
      "a profile's Posts tab adds the fake ended-space posts only with the switch ON",
      /canSeePosts && tab === "posts" && demo\b/.test(profile) && /tab === "posts" && demo \? buildFakeEndedPosts/.test(persona),
      why("src/app/(app)/profile/[username]/page.tsx", "mockEndedPosts and the persona endedPosts must be gated on the viewer's `demo`")
    );
    check(
      "the header and Terminal drawers poll the live list only where it can be seen",
      /useLiveSpacesFeed\(\s*\{\s*enabled:/.test(read(TOP_BAR_CTX)) && /useLiveSpacesFeed\(\s*\{\s*enabled:/.test(read(LAUNCHPAD_LAYOUT)),
      why(TOP_BAR_CTX, "expected useLiveSpacesFeed({ enabled: … }) in both drawers")
    );
    check(
      "an unsaved post blocks a demo reload (the composer marks <html>, the provider counts it)",
      /toggleAttribute\(\s*"data-unsaved-post"/.test(read("src/components/post/CreatePostModal.tsx")) &&
        /hasAttribute\(\s*UNSAVED_POST_ATTR\s*\)/.test(ctx) && /l\.post\b/.test(ctx),
      why(CTX, "reloadLosses() must count the composer's data-unsaved-post marker")
    );
    check(
      "a tab waiting to reload lists rows by ITS switch (feed hook and Live page filter demo ids when off)",
      /isDemoRoomId\(x\.id\)/.test(read("src/lib/liveSpaces/liveSpacesFeed.ts")) &&
        /featuredIn\.filter\(\(s\) => !isDemoRoomId\(s\.id\)\)/.test(read(STREAMS_VIEW)),
      why("src/lib/liveSpaces/liveSpacesFeed.ts", "useLiveSpacesFeed and StreamsView must drop demo ids when the pinned switch is off")
    );
    check(
      "a LiveKit stall cannot hold the live list (listener counts run under a time budget)",
      /withinBudget\(\s*s\.roomName,\s*listParticipantsCached\(/.test(read(LIVE_ROUTE)) && /COUNT_BUDGET_MS = \d+/.test(read(LIVE_ROUTE)),
      why(LIVE_ROUTE, "each listParticipantsCached count must be wrapped in withinBudget(…)")
    );
    check(
      "one consent per reload: the switch marks an accepted reload and the composer's guard honours it",
      /setAttribute\(\s*DEMO_RELOAD_ACCEPTED_ATTR/.test(read(CONTROLS)) &&
        /hasAttribute\(\s*"data-demo-reload-accepted"\s*\)/.test(read("src/components/post/CreatePostModal.tsx")),
      why(CONTROLS, "the switch must set DEMO_RELOAD_ACCEPTED_ATTR before reloading, and CreatePostModal's beforeunload must skip when it is set")
    );
    check(
      "a tab whose switch reads OFF shows no demo-reel clips while it waits to reload",
      /if \(dataDemo && !demo\) return \[\];/.test(read(STREAMS_VIEW)) && /dataDemo=\{demo\}/.test(read("src/app/(app)/streams/page.tsx")),
      why(STREAMS_VIEW, "expected the dataDemo guard on clips and the page passing dataDemo={demo}")
    );
    const scoring = read("src/lib/feed/scoring.ts");
    const disc = scoring.slice(scoring.indexOf("function fetchDiscoverySpaces"));
    check(
      "For You discovery keeps junk LIVE rows out IN THE QUERY (they sort first and would fill every slot)",
      /NOT:\s*\[[\s\S]{0,200}DEMO_ROOM_ID_PREFIXES/.test(disc.slice(0, 2000)),
      why("src/lib/feed/scoring.ts", "fetchDiscoverySpaces' findMany needs NOT [...DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID]")
    );
  }

  section("§F  The demo-id contract and the shared builders, executed");

  const [{ FAKE_LIVE_SPACES }, { MOCK_LIVE_SPACES }, { FAKE_ENDED_SPACES }] = await Promise.all([
    import("../src/lib/fake-live-spaces"),
    import("../src/lib/mock-content"),
    import("../src/lib/fake-ended-spaces"),
  ]);
  const fixtures = [
    ...FAKE_LIVE_SPACES.map((f) => `FAKE_LIVE_SPACES ${f.id}`),
    ...MOCK_LIVE_SPACES.map((f) => `MOCK_LIVE_SPACES ${f.id}`),
    ...FAKE_ENDED_SPACES.map((f) => `FAKE_ENDED_SPACES ${f.id}`),
  ];
  const notDemo = fixtures.filter((x) => !isDemoRoomId(x.split(" ")[1]));
  check(
    `every fixture space id is a demo id (${fixtures.length} ids; catches a new fixture prefix)`,
    fixtures.length > 0 && notDemo.length === 0,
    `not demo: ${notDemo.join(", ")} — add the prefix to DEMO_ROOM_ID_PREFIXES or rename the fixture`
  );

  // livePageData's own inline rooms (content rooms, token lives, replays).
  const lp = read(LIVE_PAGE_DATA);
  const inline = [
    ...[...lp.matchAll(/\bid:\s*"([^"]+)"/g)].map((m) => m[1]),
    // A template id with a literal prefix (`__demo_token_${t}__`); one that
    // starts with an interpolation is derived from a row, not hard-coded.
    ...[...lp.matchAll(/\b(?:id:|const id\s*=)\s*`([^`$]+)\$\{/g)].map((m) => `${m[1]}x`),
  ];
  const inlineReal = inline.filter((id) => !isDemoRoomId(id));
  check(
    `every hard-coded room id in livePageData is a demo id (${inline.length} ids)`,
    inline.length > 0 && inlineReal.length === 0,
    why(LIVE_PAGE_DATA, `not demo: ${inlineReal.join(", ") || "(no inline ids found)"}`)
  );

  for (const id of ["space-a", "__demo_token_GOAT__", "sigma-live-goat", "__fake_x__", "ls_x"]) {
    check(`'${id}' is a demo id`, isDemoRoomId(id));
  }
  check(`a cuid ('${CUID}') is a real, listable room`, !isDemoRoomId(CUID) && isListableStreamId(CUID));
  check(
    `'${TEST_AUDIO_SPACE_ID}' is never listed as a real space (and is not a demo room)`,
    !isListableStreamId(TEST_AUDIO_SPACE_ID) && !isDemoRoomId(TEST_AUDIO_SPACE_ID)
  );
  check("null / undefined / '' are not demo ids", !isDemoRoomId(null) && !isDemoRoomId(undefined) && !isDemoRoomId(""));
  // A cuid is [a-z0-9] only. A prefix built only from those characters could
  // claim a REAL stream id as demo and hide it.
  const unsafe = DEMO_ROOM_ID_PREFIXES.filter((p) => /^[a-z0-9]+$/.test(p));
  check(
    "every demo prefix carries a character no cuid has",
    unsafe.length === 0,
    `cuid-shaped prefixes: ${unsafe.join(", ")}`
  );

  const ls = await import("../src/components/launchpad/liveSpaces");
  const { FAKE_SIGMA_LAUNCHES } = await import("../src/components/launchpad/fakeLaunches");
  const launches = FAKE_SIGMA_LAUNCHES;

  check(
    "switch OFF: buildGlobalDemoSpaces invents no rooms",
    ls.buildGlobalDemoSpaces(launches, false).length === 0
  );
  check(
    "switch OFF: buildLiveSpaces gives every token with nothing live an honest empty drawer",
    launches.every((l) => {
      const sp = ls.buildLiveSpaces(l, undefined, false);
      return sp.creator === null && sp.community.length === 0 && sp.totalListeners === 0;
    })
  );
  check(
    "switch OFF: no invented listener count or room title",
    launches.every(
      (l) =>
        ls.demoRoomListeners(l.mint, l.marketCapUsd, false) === 0 &&
        ls.demoRoomTitle(l.ticker, l.mint, "creator", 0, false) === ""
    )
  );
  const board = ls.buildGlobalDemoSpaces(launches, true);
  check("switch ON: the global demo board has rooms", board.length > 0);
  const boardBad = board.filter((r) => r.streamId !== null || !isDemoRoomId(r.streamId ?? `space-${r.handle}`));
  check(
    "switch ON: every board room opens as a space-<handle> demo id (streamId null)",
    board.length > 0 && boardBad.length === 0,
    boardBad.map((r) => `${r.handle}: ${r.streamId}`).join(", ")
  );
  const scoped = launches.flatMap((l) => {
    const sp = ls.buildLiveSpaces(l, undefined, true);
    return [...(sp.creator ? [sp.creator] : []), ...sp.community];
  });
  const scopedBad = scoped.filter((r) => r.streamId !== null);
  check(
    "switch ON: per-token demo rooms never carry a stream id (never a sigma-live-* row)",
    scoped.length > 0 && scopedBad.length === 0,
    scopedBad.map((r) => `${r.handle}: ${r.streamId}`).join(", ")
  );
  const realInfo: LiveRoomsInfo = {
    creatorLive: true,
    creatorStreamId: CUID,
    othersCount: 0,
    featuredCount: 1,
    totalListeners: 4,
    rooms: [
      {
        streamId: CUID,
        title: "Founder AMA",
        role: "trade",
        media: "audio",
        listeners: 4,
        host: { id: "u_real_host", username: "realhost", displayName: null, avatarUrl: null },
      },
    ],
    count: 1,
  };
  const real = ls.buildLiveSpaces(launches[0], realInfo, false);
  check(
    "switch OFF: a token's REAL room still lists, carrying its host's user id",
    real.creator?.streamId === CUID && real.creator?.hostUserId === "u_real_host",
    `creator: ${JSON.stringify(real.creator)}`
  );
}

// ─────────────────────────────────────────────────────────────────────────
class MemoryStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.m.set(String(k), String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
  keys() {
    return [...this.m.keys()];
  }
}

async function sectionG() {
  section("§G  The feedback store, executed against an in-memory localStorage");

  // The shim goes in BEFORE the store is imported, the way a browser has
  // storage before any module runs.
  const ORIGIN = "https://beta.sigma.test";
  const local = new MemoryStorage();
  const sessionStore = new MemoryStorage();
  const win = Object.assign(new EventTarget(), {
    localStorage: local,
    sessionStorage: sessionStore,
    location: { origin: ORIGIN, pathname: "/streams", search: "", hash: "", href: `${ORIGIN}/streams` },
    innerWidth: 1280,
    innerHeight: 800,
  });
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = win;
  for (const [k, v] of [["localStorage", local], ["sessionStorage", sessionStore]] as const) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }

  const fb = await import("../src/lib/beta/feedbackNotes");
  const { clearUserLocalState } = await import("../src/lib/clearUserLocalState");
  const KEY = fb.FEEDBACK_STORAGE_KEY;
  const DRAFT = fb.FEEDBACK_DRAFT_KEY;

  check(
    "the notes and draft keys sit outside the `sigma:` sign-out sweep",
    !KEY.startsWith("sigma:") && !DRAFT.startsWith("sigma:"),
    `${KEY}, ${DRAFT}`
  );

  const input = (text: string, extra: Partial<NewFeedbackNote> = {}): NewFeedbackNote => ({
    url: `${ORIGIN}/streams`,
    path: "/streams",
    text,
    by: "tester",
    demoOn: false,
    room: null,
    viewport: { w: 1280, h: 800 },
    ...extra,
  });

  fb.clearNotes();
  const before = new Set(local.keys());
  const a = fb.addNote(input("alpha: the dock lists no real space"));
  const b = fb.addNote(
    input("bravo: request to speak did nothing", {
      room: { id: CUID, title: "Founder AMA", kind: "real", surface: "modal" },
    })
  );
  const written = local.keys().filter((k) => !before.has(k));
  check(
    "every key the store writes is outside `sigma:`",
    written.length > 0 && written.every((k) => !k.startsWith("sigma:")),
    `wrote: ${written.join(", ") || "nothing"}`
  );
  const r1 = fb.readNotes();
  check(
    "addNote → readNotes round-trips id, text and room",
    !!a &&
      !!b &&
      r1.length === 2 &&
      r1.some((n) => n.id === a.id && n.text === a.text) &&
      r1.some((n) => n.id === b.id && n.room?.id === CUID && n.room?.kind === "real"),
    `read back: ${JSON.stringify(r1.map((n) => ({ id: n.id, text: n.text, room: n.room })))}`
  );
  check(
    "addNote stamps distinct ids and an ISO createdAt",
    !!a && !!b && a.id !== b.id && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(a.createdAt),
    `ids ${a?.id} / ${b?.id}, createdAt ${a?.createdAt}`
  );
  if (a) fb.deleteNote(a.id);
  const r2 = fb.readNotes();
  check(
    "deleteNote removes exactly that note",
    !!b && r2.length === 1 && r2[0].id === b.id,
    `left: ${r2.map((n) => n.id).join(", ")}`
  );

  // A mid-demo account switch runs clearUserLocalState, then reloads.
  local.setItem("sigma:quickbuy", '{"armed":1}');
  sessionStore.setItem("sigma:ref", "someone");
  fb.writeDraft("half-typed note");
  const swept = clearUserLocalState();
  check(
    "clearUserLocalState really swept this storage (the sigma: keys are gone)",
    local.getItem("sigma:quickbuy") === null && sessionStore.getItem("sigma:ref") === null && swept >= 2,
    `removed ${swept}`
  );
  check(
    "…and left the notes and the draft alone",
    local.getItem(KEY) !== null && fb.readNotes().length === 1 && fb.readDraft() === "half-typed note",
    `notes ${fb.readNotes().length}, draft ${JSON.stringify(fb.readDraft())}`
  );

  local.setItem(KEY, "{not json");
  let corrupt: FeedbackNote[] | string;
  try {
    corrupt = fb.readNotes();
  } catch (e) {
    corrupt = `threw ${String(e)}`;
  }
  check("corrupt JSON reads as [] (never throws)", Array.isArray(corrupt) && corrupt.length === 0, String(corrupt));

  const good = r2[0];
  if (good) {
    local.setItem(KEY, JSON.stringify([null, 42, "x", {}, { ...good, v: 2 }, { ...good, text: 7 }, good]));
    const r3 = fb.readNotes();
    check(
      "malformed entries are dropped, the valid one kept",
      r3.length === 1 && r3[0].id === good.id,
      `kept ${r3.length}`
    );

    // Caps: 500 notes, 4000 chars a note.
    local.setItem(
      KEY,
      JSON.stringify(
        Array.from({ length: 500 }, (_, i) => ({
          ...good,
          id: `seed-${i}`,
          createdAt: new Date(Date.UTC(2026, 9, 19, 0, 0, i)).toISOString(),
        }))
      )
    );
    const last = fb.addNote(input("x".repeat(5000)));
    const r4 = fb.readNotes();
    check(
      "the pad holds at most 500 notes and keeps the newest",
      r4.length <= 500 && !!last && r4.some((n) => n.id === last.id),
      `${r4.length} notes, newest kept: ${!!last && r4.some((n) => n.id === last.id)}`
    );
    check(
      "no stored note is longer than 4000 chars",
      r4.every((n) => n.text.length <= 4000),
      `longest ${Math.max(...r4.map((n) => n.text.length))}`
    );
  } else {
    check("a round-tripped note was available for the validation and cap checks", false);
  }
  fb.clearNotes();
  check("clearNotes empties the pad", fb.readNotes().length === 0);

  // The server snapshot is [] so the first client render matches the
  // server's whatever this browser holds.
  fb.addNote(input("present only in this browser"));
  {
    const React = await import("react");
    const { renderToString } = await import("react-dom/server");
    const Probe = () => React.createElement("i", null, String(fb.useFeedbackNotes().length));
    const html = renderToString(React.createElement(Probe));
    check("useFeedbackNotes renders [] on the server (no hydration mismatch)", html === "<i>0</i>", html);
  }
  fb.clearNotes();

  // compileFeedbackPrompt: pure, oldest first, each note's url, time and text.
  const mk = (
    id: string,
    createdAt: string,
    path: string,
    text: string,
    room: FeedbackNote["room"]
  ): FeedbackNote => ({
    v: 1,
    id,
    createdAt,
    url: `${ORIGIN}${path}`,
    path,
    text,
    by: "tester",
    demoOn: room?.kind === "demo",
    room,
    viewport: { w: 390, h: 844 },
  });
  const A = mk("n-a", "2026-10-19T14:03:12.000Z", "/streams", "ALPHA the header drawer listed no real space", {
    id: CUID,
    title: "Founder AMA",
    kind: "real",
    surface: "modal",
  });
  const B = mk("n-b", "2026-10-19T14:05:40.000Z", "/feed", "BRAVO For You showed a demo room", null);
  const C = mk("n-c", "2026-10-19T15:00:09.000Z", "/c/So1anaMint", "CHARLIE the pin opened the wrong room", {
    id: "space-x",
    title: "Demo pin",
    kind: "demo",
    surface: "dock",
  });
  const given = [C, A, B];
  const order = given.map((n) => n.id).join();
  const out = fb.compileFeedbackPrompt(given, {
    username: "tester",
    origin: ORIGIN,
    now: new Date("2026-10-19T16:00:00.000Z"),
  });
  check(
    "compileFeedbackPrompt leaves the caller's array as it was (pure)",
    given.map((n) => n.id).join() === order
  );
  const oldestFirst = [A, B, C];
  const at = oldestFirst.map((n) => out.indexOf(n.text));
  check("every note's text is in the prompt", at.every((i) => i >= 0), `indexes ${at.join(", ")}`);
  check("notes are listed oldest first", at[0] < at[1] && at[1] < at[2], `indexes ${at.join(", ")}`);
  const pad = (n: number) => String(n).padStart(2, "0");
  const localStamp = (iso: string) => {
    const d = new Date(iso);
    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    );
  };
  const blocks = oldestFirst.map((n, k) => {
    const h = at[k] >= 0 ? out.lastIndexOf("\n#", at[k]) : -1;
    const heading = h >= 0 ? out.slice(h + 1, out.indexOf("\n", h + 1)) : "";
    return { n, k, heading, block: h >= 0 ? out.slice(h, at[k]) : "" };
  });
  for (const { n, k, heading, block } of blocks) {
    const num = /^#{2,4}\s*#?(\d+)\b/.exec(heading)?.[1];
    check(
      `note ${k + 1} is numbered ${k + 1} and carries its url and its time`,
      num === String(k + 1) &&
        block.includes(n.url) &&
        (block.includes(n.createdAt) || block.includes(localStamp(n.createdAt))),
      `heading: ${heading || "none"}; url ${block.includes(n.url)}, time ${
        block.includes(n.createdAt) || block.includes(localStamp(n.createdAt))
      }`
    );
  }
  check(
    "the room a note was typed in reaches the prompt",
    blocks[0].block.includes("Founder AMA") && blocks[2].block.includes("Demo pin")
  );
  check("the prompt names who collected it and where", out.includes("@tester") && out.includes(ORIGIN));
  check(
    "the prompt never says the word verify-fee-invariants §4c forbids under src/",
    !/cashback/i.test(out)
  );
  let emptyOk = false;
  let emptyDetail = "";
  try {
    const empty = fb.compileFeedbackPrompt([], { username: "tester", origin: ORIGIN, now: new Date() });
    emptyOk = typeof empty === "string" && empty.length > 0;
    emptyDetail = oneLine(empty, 80);
  } catch (e) {
    emptyDetail = `threw ${String(e)}`;
  }
  check("an empty pad compiles (Copy on an empty pad) without throwing", emptyOk, emptyDetail);
}

// ─────────────────────────────────────────────────────────────────────────
function sectionH() {
  section("§H  Where the controls and the pad mount, and what they paint over");

  const bar = read(SIGMA_TOP_BAR);
  check(
    'SigmaTopBar puts <BetaHeaderControls variant="desktop" /> immediately left of the bubble slot',
    /<BetaHeaderControls\b[^>]*\bvariant="desktop"[^>]*\/>(?:\s|\{\s*\})*<div\b[^>]*\bdata-liveroom-bubble-slot\b/.test(
      bar
    ),
    why(SIGMA_TOP_BAR, "expected the controls as the element right before <div data-liveroom-bubble-slot …/>")
  );
  const inBar = (bar.match(/<BetaHeaderControls\b/g) ?? []).length;
  check(
    "…exactly once (TradeViewV2's own kit copy inherits it)",
    inBar === 1,
    why(SIGMA_TOP_BAR, `found ${inBar}`)
  );
  check(
    `${MOBILE_TOP_BAR}: renders <BetaHeaderControls variant="mobile" />`,
    /<BetaHeaderControls\b[^>]*\bvariant="mobile"/.test(read(MOBILE_TOP_BAR)),
    why(MOBILE_TOP_BAR, "no mobile controls")
  );
  // ── THE FEED PAGE'S PHONE BAR IS GONE, AND ITS COPY OF THE CONTROLS WITH IT ──
  // MobileTopBar hides itself on /feed, so FeedTabs' own phone bar used to
  // carry a second copy, and this gate pinned it. The founder removed that
  // bar on 2026-12-22: "Remove the top header strip entirely — the Trenches,
  // Feed, Thesis tabs, the second Sigma symbol, and the beaker icon." So on a
  // phone the controls are on every page but /feed, by his word, and the pin
  // is turned round: a copy back in FeedTabs would mean the strip came back.
  check(
    `${FEED_TABS}: renders no <BetaHeaderControls> (its phone bar was removed, founder 2026-12-22)`,
    !/<BetaHeaderControls\b/.test(read(FEED_TABS)),
    why(FEED_TABS, "the beta controls are mounted in the feed page again")
  );
  {
    const s = read(APP_SHELL);
    const host = s.search(/<LiveRoomHost\b/);
    const pad = s.search(/<FeedbackPadHost\b/);
    const provEnd = s.indexOf("</LiveRoomProvider>");
    check(
      "AppShell mounts <FeedbackPadHost> after <LiveRoomHost>, inside LiveRoomProvider (notes record the open room)",
      host > 0 && pad > host && provEnd > pad,
      why(APP_SHELL, `LiveRoomHost at ${host}, FeedbackPadHost at ${pad}, </LiveRoomProvider> at ${provEnd}`)
    );
  }
  for (const [f, fn] of [
    [CONTROLS, "BetaHeaderControls"],
    [PAD, "FeedbackPadHost"],
  ] as const) {
    const body = functionBody(read(f), new RegExp(`export function ${fn}\\s*\\(`));
    check(
      `${fn} renders nothing unless useBetaControls() (beta build, inside (app), signed in)`,
      /\buseBetaControls\(\)/.test(body) && /return null/.test(body),
      why(f, `${fn} body: ${oneLine(body, 140) || "not found"}`)
    );
  }
  {
    const s = read(PAD);
    check(
      "the pad portals to <body> (so its z-index competes with the room's own portals)",
      /\bcreatePortal\(/.test(s),
      why(PAD, "no createPortal(")
    );
    const padZ = [
      ...[...s.matchAll(/\bfixed\b[^"'`\n]*?\bz-\[(\d+)\]/g)].map((m) => Number(m[1])),
      ...[...s.matchAll(/\bz-\[(\d+)\][^"'`\n]*?\bfixed\b/g)].map((m) => Number(m[1])),
    ];
    const roomZ = Math.max(0, ...[...read(CONTROLLER).matchAll(/z-\[(\d+)\]/g)].map((m) => Number(m[1])));
    const toastZ = Number(/fixed[^"]*\bz-\[(\d+)\]/.exec(read(TOAST))?.[1] ?? 0);
    const lowest = padZ.length ? Math.min(...padZ) : 0;
    check(
      `the pad (z-[${lowest}]) paints above every live-room surface (max z-[${roomZ}]) and the invite toast (z-[${toastZ}])`,
      padZ.length > 0 && lowest > roomZ && lowest > toastZ,
      why(PAD, padZ.length ? `pad z ${padZ.join(", ")}` : "no `fixed … z-[N]` class string")
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
// tsx compiles this file to CJS: no top-level await, so the executed
// sections run in this tail. Each is fenced so one failing import reports
// itself instead of hiding the sections after it.
void (async () => {
  for (const [name, run] of [
    ["§F", sectionF],
    ["§G", sectionG],
    ["§H", async () => sectionH()],
  ] as const) {
    try {
      await run();
    } catch (e) {
      check(`${name} ran without throwing`, false, e instanceof Error ? (e.stack ?? e.message) : String(e));
    }
  }
})().finally(() => {
  if (missing.size > 0) console.log(`\nnot found: ${[...missing].join(", ")}`);
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
});
