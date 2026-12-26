// verify-demo-gate — with the viewer's demo switch OFF, nothing fake renders.
//
// ── WHAT THIS IS ──
// Beta builds run with NEXT_PUBLIC_DEMO_MODE=1 (the constant DEMO_MODE), and
// ~190 files gated their fixtures on that one build flag — so every beta
// visitor saw fake DMs, a fake bell, fake posts and diamond counts, persona
// profiles, a persona leaderboard, fake holders and trades on real tokens,
// sample stock prices and a made-up marketplace. Founder 2026-10-19: with the
// demo switch off, none of it appears; real empty states show instead.
//
// The switch (src/lib/demoMode.ts): DEMO_MODE stays the BUILD CEILING, and on
// a beta build an admin flips a `sigma_demo` cookie. Everything that shows
// fixture content reads the switch — `await getDemoMode()` on the server,
// `useDemoMode()` on the client — and passes it down as a REQUIRED `demo`
// argument, so a caller that forgets it is a compile error.
//
// ── WHAT THIS GATE PINS ──
//   §A  the build flag is confined: outside the switch's own definitions,
//       the previews and a short list of authority / money / feature reads
//       (each pinned by shape, each with its reason), no file reads DEMO_MODE
//   §B  the fixture libraries behind every surface the founder named take a
//       REQUIRED `demo: boolean`
//   §C  executed: every one of those libraries with the switch OFF returns
//       nothing (and with it ON returns its fixtures — the switch is wired,
//       not dead code)
//   §D  shared caches and shared artifacts hold real data only
//   §E  the founder's three decisions of 2026-10-19
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:demo-gate

import "./lib/css-modules";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";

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

const missing = new Set<string>();
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) {
    missing.add(rel);
    return "";
  }
  return stripComments(readFileSync(abs, "utf8"), rel);
}
function walk(rel: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, rel))) {
    const r = `${rel}/${name}`;
    if (statSync(join(ROOT, r)).isDirectory()) walk(r, out);
    else if (/\.(tsx?|mjs|js)$/.test(name)) out.push(r);
  }
  return out;
}
const SRC = walk("src");

// ─────────────────────────────────────────────────────────────────────────
section("§A  The build flag is confined");

// Design / dev preview routes OUTSIDE the (app) layout keep showing fixtures
// (they pass DEMO_MODE explicitly), and the audit catalog documents findings.
const isPreviewRoute = (f: string) => /^src\/app\/(?!\(app\)\/|api\/)/.test(f);
// Preview-only components mounted solely by those routes, and the cue-card
// review specs (DEMO_MODE appears there inside note strings, not as code).
const PREVIEW_ONLY = new Set([
  "src/components/collections/DiamondsLandingPreview.tsx",
  "src/lib/cuecards/reviewCardBaseSpecs.ts",
]);
// The switch itself.
const DEFINITIONS = new Set([
  "src/lib/demoMode.ts",
  "src/lib/demoModeServer.ts",
  "src/components/beta/DemoModeContext.tsx",
]);
// A plain `next dev` without the beta flag keeps its local fixtures; on every
// beta and production build this leg is false.
const DEV_LEG = /!\s*DEMO_MODE\s*&&\s*process\.env\.NODE_ENV\s*===\s*"development"/g;

// Every other build-flag read in the app, by file: the exact shapes allowed
// and why each must NOT follow the viewer's cookie. Authority and money never
// widen on the switch (a cron has no viewer; a payout cannot depend on a
// cookie); a purely visual grant may only be NARROWED by it.
const KEEPERS: Record<string, { shapes: RegExp[]; why: string }> = {
  "src/app/(app)/layout.tsx": {
    shapes: [/controls=\{DEMO_MODE\}/],
    why: "the header controls render only on a beta build, for every signed-in viewer (founder 2026-10-24)",
  },
  "src/app/api/bagwork/bounties/route.ts": {
    shapes: [/escrowStatus: !configured && DEMO_MODE \? "FUNDED" : "UNFUNDED"/],
    why: "escrow: a bounty is FUNDED without custody only on a beta build",
  },
  "src/app/api/bagwork/bounties/[id]/cancel/route.ts": {
    shapes: [/needsRefund && !onChainFunded && !DEMO_MODE/],
    why: "escrow refund path",
  },
  "src/app/api/bagwork/bounties/[id]/redeem/route.ts": {
    shapes: [/else if \(!DEMO_MODE\)/],
    why: "payout path",
  },
  "src/app/api/callouts/route.ts": {
    shapes: [/else if \(DEMO_MODE\)/],
    why: "a persisted reward baseline for fixture mints, read later by a viewerless cron",
  },
  "src/app/api/callouts/cron/resolve/route.ts": {
    shapes: [/const fixtureLaunchMints = DEMO_MODE/],
    why: "a cron has no viewer; only fixture subjects are ever simulated (see §E)",
  },
  "src/components/frats/FratRoom.tsx": {
    shapes: [/^DEMO_MODE \|\|$/, /^DEMO_MODE \|\| process\.env\.NODE_ENV === "development";$/],
    why: "membership grants (pinned by verify-beta-controls §B); the switch only hides demo frats",
  },
  // src/lib/frats/demo.ts left this list (F161): isVerifiedHandle no longer
  // reads the build flag at all — the mock cast attests on a plain local
  // `next dev` only (the DEV_LEG shape), never on a deployed DEMO_MODE build.
  "src/lib/stream/loadStreamRoomData.ts": {
    shapes: [/^DEMO_MODE;$/],
    why: "devBridgeAllowed credits the viewer as a bridge room's creator (authority)",
  },
  "src/components/dock/DockSemiExpanded.tsx": {
    shapes: [/if \(DEMO_MODE && demo && \(chatIsFixture \|\| isFixtureMint\(l\.mint\)\)\) \{/],
    why: "a local join grant after a failed POST: narrowed to an admin in demo, on a fixture chat",
  },
  "src/components/communities/CommunityPage.tsx": {
    shapes: [/^\(DEMO_MODE && demoOn\) \|\|$/],
    why: "the walkthrough moderation menu: NARROWED to an admin in demo, never widened",
  },
  "src/components/clips/editor/CreateClipStudio.tsx": {
    shapes: [/DEMO_MODE && isDemoContentId\(/],
    why: "a write guard: fixture footage is never persisted as a real Clip",
  },
  "src/components/launchpad/LaunchpadPageLayout.tsx": {
    shapes: [/^DEMO_MODE \|\|$/],
    why: "a feature toggle: the DexScreener tab shows REAL market-token rows",
  },
};

{
  const stray: string[] = [];
  const unmatched: string[] = [];
  const keeperHits = new Map<string, number>();
  for (const f of SRC) {
    if (DEFINITIONS.has(f) || PREVIEW_ONLY.has(f) || isPreviewRoute(f)) continue;
    const lines = read(f).split("\n");
    lines.forEach((raw, i) => {
      const l = raw.trim();
      if (/^import\b/.test(l) || /^\}?\s*from\s/.test(l)) return;
      if (/NEXT_PUBLIC_DEMO_MODE/.test(l)) {
        stray.push(`${f}:${i + 1}  ${l}  (read DEMO_MODE from @/lib/demoMode, never the env var)`);
        return;
      }
      const rest = l.replace(DEV_LEG, "");
      if (!/\bDEMO_MODE\b/.test(rest)) return;
      const keeper = KEEPERS[f];
      if (!keeper) {
        stray.push(`${f}:${i + 1}  ${l}`);
        return;
      }
      if (!keeper.shapes.some((re) => re.test(l))) {
        unmatched.push(`${f}:${i + 1}  ${l}`);
        return;
      }
      keeperHits.set(f, (keeperHits.get(f) ?? 0) + 1);
    });
  }
  check(
    "no in-app file reads the build flag for content (the viewer's switch decides)",
    stray.length === 0,
    stray.join("\n      ")
  );
  check(
    "every remaining build-flag read in a keeper file has its pinned shape",
    unmatched.length === 0,
    unmatched.join("\n      ")
  );
  const absent = Object.keys(KEEPERS).filter((f) => !keeperHits.has(f));
  check(
    `each of the ${Object.keys(KEEPERS).length} keepers still holds its read (a vanished one means this list is stale)`,
    absent.length === 0,
    absent.map((f) => `${f} — ${KEEPERS[f].why}`).join("\n      ")
  );
  const envReaders = SRC.filter(
    (f) => f !== "src/lib/demoMode.ts" && !PREVIEW_ONLY.has(f) && !isPreviewRoute(f) && /process\.env\.NEXT_PUBLIC_DEMO_MODE/.test(read(f))
  );
  check("only src/lib/demoMode.ts reads process.env.NEXT_PUBLIC_DEMO_MODE", envReaders.length === 0, envReaders.join(", "));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  The fixture libraries take a REQUIRED demo");

// file → exported fixture functions behind the surfaces the founder named
// (DMs, notifications, search, bookmarks, feed/posts, profiles, leaderboards,
// tokens, communities, Bag Work, diamonds, dashboard, portfolio, stocks,
// marketplace). Each signature must carry `demo: boolean` — not optional, no
// default — so a caller that forgets it does not compile.
const SIGNATURES: Record<string, string[]> = {
  "src/lib/demoMessages.ts": ["demoConversations", "demoUnreadConversationCount", "isDemoConversationId", "demoConversationById", "demoThreadMessages"],
  "src/lib/demoNotifications.ts": ["demoNotifications", "demoUnreadNotificationCount"],
  "src/lib/search/demoSearch.ts": ["demoSearchPeople", "demoSearchTokens", "demoSearchSuggestions"],
  "src/lib/bookmarks/demoBookmarks.ts": ["demoBookmarkedPosts"],
  "src/lib/posts.ts": ["shapePosts"],
  "src/lib/profile-demo.ts": ["demoPersonaProfile", "demoFollowRows", "demoProfilePosts"],
  "src/lib/mock-content.ts": ["isDemoCohortHandle", "demoPointsLeaderboard", "demoCalloutLeaders"],
  "src/lib/points-leaderboard.ts": ["mergeDemoLeaderboardRows"],
  "src/lib/launchpad/demoLaunches.ts": ["demoFairLaunches", "demoPresales"],
  "src/lib/launchpad/demoPredictions.ts": ["demoPredictionMarkets", "withDemoPredictionMarkets"],
  "src/lib/communities/discovery.ts": ["getCommunities"],
  "src/lib/frats/demo.ts": ["demoFrats"],
  "src/lib/syndicates/demo.ts": ["demoSyndicates"],
  "src/lib/grind/demo.ts": ["demoGrindProjects"],
  "src/lib/bagwork/demo.ts": ["demoBounties"],
  "src/lib/diamonds/demo.ts": ["demoDiamondMarket"],
  "src/lib/dashboard/demo.ts": ["getDashboardDemo"],
  "src/lib/portfolio/demo.ts": ["getPortfolioDemo"],
  "src/lib/marketplace/listings.ts": ["listingSource"],
};
{
  const bad: string[] = [];
  for (const [f, fns] of Object.entries(SIGNATURES)) {
    const s = read(f);
    for (const fn of fns) {
      const at = s.search(new RegExp(`export (?:async )?function ${fn}\\s*\\(`));
      if (at < 0) {
        bad.push(`${f}: no \`export function ${fn}(\``);
        continue;
      }
      const open = s.indexOf("(", at);
      let depth = 0;
      let end = open;
      for (; end < s.length; end++) {
        if (s[end] === "(") depth++;
        else if (s[end] === ")" && --depth === 0) break;
      }
      const params = s.slice(open + 1, end);
      if (!/\bdemo\s*:\s*boolean\b/.test(params) || /\bdemo\s*\?\s*:/.test(params) || /\bdemo\s*:\s*boolean\s*=/.test(params)) {
        bad.push(`${f}: ${fn}(${params.replace(/\s+/g, " ").trim()})`);
      }
    }
  }
  const total = Object.values(SIGNATURES).reduce((n, v) => n + v.length, 0);
  check(`all ${total} fixture functions take \`demo: boolean\` (required)`, bad.length === 0, bad.join("\n      "));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B2  The 2026-10-23 beta pass: new surfaces carry no fixture of their own");
{
  const composer = read("src/components/streams/NewStreamComposer.tsx");
  check(
    "the Go Live form's fixture pre-fill (getTerminalEntryByMint, the mock detector) renders only behind the viewer's switch",
    /const demo = useDemoMode\(\);/.test(composer) && /if \(!demo\) return;\s*void import\("@\/components\/launchpad\/terminalData"\)/.test(composer),
    "NewStreamComposer must read useDemoMode() and return before the terminalData import with the switch off"
  );
  const tokenTabs = read("src/components/communities/TokenProfileTabs.tsx");
  check(
    "the token profile's tabs read real data through the Tv2 hooks (their stand-ins follow the switch) and label a stand-in 'Demo data'",
    /useTv2Holders\(mint\)/.test(tokenTabs) && /useTv2Trades\(mint, "24h", 50\)/.test(tokenTabs) && (tokenTabs.match(/Demo data/g) ?? []).length >= 2 && !/DEMO_MODE/.test(tokenTabs)
  );
  const followModal = read("src/components/profile/FollowListModal.tsx") + read("src/components/messages/GroupMembersModal.tsx") + read("src/components/messages/usePeoplePicker.ts");
  check("the follow-list and group-members modals ship no filler rows (every row comes from a route that applies the switch)", !/mock-\d|sigma_og|FILLER|DEMO_MODE/.test(followModal));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B3  The collection page on its production route follows the switch");
// CollectionPreviewClient.tsx lives under src/app/preview, so §A exempts it —
// but since 2026-11-12 its body also renders at /diamonds/collection/[slug]
// inside the (app) shell, where the switch rule holds. These pins are what
// keeps its ~20 fixture fallbacks behind the viewer's switch there.
{
  const body = read("src/app/preview/CollectionPreviewClient.tsx");
  const route = read("src/app/(app)/diamonds/collection/[slug]/page.tsx");
  check(
    "the production route mounts CollectionBody WITHOUT a demo override (it reads the viewer's switch)",
    /<CollectionBody collectionKey=\{slug\} \/>/.test(route) && !/\bdemo\b/.test(route)
  );
  check(
    "CollectionBody takes the viewer's switch unless told otherwise, and only /preview forces it on",
    /const demo = demoOverride \?\? viewerDemo;/.test(body) && (body.match(/<CollectionBody demo \/>/g) ?? []).length === 1
  );
  check(
    "the sample chip renders nothing with the switch off",
    /const demo = useCollectionDemo\(\);\s*if \(!demo \|\| isReal\(source\)\) return null;/.test(body)
  );
  // `FIXTURE_ITEMS[i % …]` is the Pro panel's thumbnail lookup — that panel
  // only mounts with the switch on (pinned below); `itemsFixtureMode` is
  // itself `demo && …` (pinned here too).
  check(
    "the items grid's fixture mode is gated on the switch",
    /const itemsFixtureMode =\s*demo &&/.test(body)
  );
  const fixtureBranches = [...body.matchAll(/^.*\?\s*(?:\{\s*\.\.\.)?FIXTURE_[A-Z]+\b(?!\[).*$/gm)].filter(
    (m) => !/^\s*const itemsGaps = itemsFixtureMode \?/.test(m[0])
  );
  check(
    "every FIXTURE_* fallback in a conditional is behind `demo`",
    fixtureBranches.length >= 8 &&
      fixtureBranches.every((m) => {
        const at = m.index ?? 0;
        const window = body.slice(Math.max(0, at - 260), at + m[0].length);
        return /\bdemo\b/.test(window);
      }),
    "a `? FIXTURE_…` branch with no `demo` in its condition renders a fixture with the switch off"
  );
  check(
    "Insights / Pro (all DEMO_* data) exist only on the fixture collection with the switch on — never under a real collection",
    /const samplePanels = demo && collectionKey == null;/.test(body) &&
      /if \(!samplePanels \|\| !insights \|\| insightsExpanded\)/.test(body) &&
      /\{samplePanels && insights && insightsExpanded \?/.test(body) &&
      /\{samplePanels && pro && !insights &&/.test(body) &&
      /insightsAvailable=\{samplePanels\}/.test(body)
  );
  check(
    "Offers and Analytics fall back to their fixture only with no real collection (founder 2026-11-12: samples on the demo collection only)",
    /demo && collectionKey == null \? FIXTURE_OFFERS : served;/.test(body) &&
      /demo && collectionKey == null \? \{ \.\.\.FIXTURE_ANALYTICS, rangeDays \} : served;/.test(body) &&
      (body.match(/\bFIXTURE_OFFERS\b(?!\.gaps)/g) ?? []).length === 2 &&
      (body.match(/\.\.\.FIXTURE_ANALYTICS\b/g) ?? []).length === 1
  );

  // SAMPLE PIECES RENDER ONLY UNDER THE FIXTURE COLLECTION (founder
  // 2026-11-12: "Sigma Mint Path Test's card opens another collection's
  // grid"). With the switch on, a real collection whose items / traits /
  // holders / activity / explore read answered empty used to fill the block
  // with the fixture collection's pieces under the real header. Renaming
  // those pieces for the real collection was tried and refused: it dressed
  // borrowed pieces as the collection's own, and a sample card opened the
  // dock by (real key, fixture index) — nothing, or one of its REAL pieces.
  // So each piece-bearing block falls back to its fixture ONLY when no real
  // collection is resolved (`collectionKey == null`), and the rename helper
  // is gone.
  check(
    "the items grid's fixture mode is the fixture collection only (`demo && collectionKey == null`), never a real-but-empty read",
    /const itemsFixtureMode =\s*demo &&\s*collectionKey == null;/.test(body)
  );
  check(
    "Traits, Holders and Activity fall back to their fixture only with no real collection",
    /const traits: MarketTraits \| null = demo && collectionKey == null \? FIXTURE_TRAITS : servedTraits;/.test(body) &&
      /const payload: MarketHolders \| null = demo && collectionKey == null \? FIXTURE_HOLDERS : served;/.test(body) &&
      /const payload: MarketActivity \| null = demo && collectionKey == null \? FIXTURE_ACTIVITY : served;/.test(body)
  );
  {
    // Every READ of a piece-bearing fixture past the fixture definitions is
    // one of the pinned fixture-collection-only sites (or the Pro / Insights
    // panels, which only exist with the switch on — pinned above).
    const defsEnd = body.indexOf("\n}", body.indexOf("const FIXTURE_EXPLORE"));
    const reads = [...body.matchAll(/^.*\bFIXTURE_(?:TRAITS|EXPLORE|HOLDERS|ACTIVITY)\b.*$/gm)]
      .filter((m) => defsEnd > 0 && (m.index ?? 0) > defsEnd)
      .map((m) => m[0].trim());
    const allowed = [
      /^const traits: MarketTraits \| null = demo && collectionKey == null \? FIXTURE_TRAITS : servedTraits;$/,
      /^const payload: MarketHolders \| null = demo && collectionKey == null \? FIXTURE_HOLDERS : served;$/,
      /^const payload: MarketActivity \| null = demo && collectionKey == null \? FIXTURE_ACTIVITY : served;$/,
      /^collectionKey == null \? \(demo \? FIXTURE_EXPLORE : null\) : \(res\.data\?\.explore \?\? null\);$/,
    ];
    const stray = reads.filter((l) => !allowed.some((re) => re.test(l)));
    check(
      "no piece-bearing fixture (Traits samples, Holders' pieces, Activity rows, Explore rails) is read anywhere else — Explore has no per-rail twin fallback",
      reads.length === allowed.length && stray.length === 0 && !/FIXTURE_EXPLORE\.rails/.test(body),
      `reads: ${JSON.stringify(reads)}`
    );
  }
  check(
    "the rename helper is gone: sample pieces keep the fixture collection's own name and stay under its header",
    !/\bnameFixture\b|\buseNamedFixture\b|\bCollectionNameCtx\b|\bfixtureName\b/.test(body) &&
      /name: `\$\{DEMO_COLLECTION\.name\} #\$\{n\.num\}`,/.test(body)
  );
  check(
    "an EMPTY real block renders as it came, unmarked (the sample chip hides on source \"empty\")",
    /if \(!demo \|\| isReal\(source\)\) return null;\s*(?:\/\/[^\n]*\n\s*)*if \(source === "empty"\) return null;/.test(body)
  );
  {
    const dock = read("src/components/dock/DockNftSemiView.tsx");
    check(
      "the dock never draws the fixture item under a REAL collection (switch on or off)",
      /if \(\(!demo && \(colIsFixture \|\| itemIsFixture\)\) \|\| \(!colIsFixture && itemIsFixture\)\) \{/.test(dock)
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
// §C runs the libraries. tsx compiles this file to CJS, so the executed
// sections run in the async tail below; each is fenced so a failing import
// reports itself instead of hiding the checks after it.
async function sectionC() {
  section("§C  Executed: switch OFF → nothing; switch ON → the fixtures");
  const none = (v: unknown) => (Array.isArray(v) ? v.length === 0 : v === 0 || v === null || v === false);
  const some = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "number" ? v > 0 : !!v);
  const pair = (name: string, off: unknown, on: unknown) =>
    check(`${name}: off → nothing, on → fixtures`, none(off) && some(on), `off=${JSON.stringify(off)?.slice(0, 120)} on=${Array.isArray(on) ? `[${on.length}]` : JSON.stringify(on)?.slice(0, 80)}`);

  const dm = await import("../src/lib/demoMessages");
  pair("demoConversations (the DM inbox)", dm.demoConversations(false), dm.demoConversations(true));
  pair("demoUnreadConversationCount (Messages badge)", dm.demoUnreadConversationCount(false), dm.demoUnreadConversationCount(true));
  const threadId = dm.demoConversations(true)[0]?.id ?? "";
  pair("isDemoConversationId (a demo-dm id is a 404 off)", dm.isDemoConversationId(threadId, false), dm.isDemoConversationId(threadId, true));
  pair("demoThreadMessages (a fixture thread's history)", dm.demoThreadMessages(threadId, "viewer", false), dm.demoThreadMessages(threadId, "viewer", true));

  const nt = await import("../src/lib/demoNotifications");
  const viewer = { id: "viewer", username: "viewer", displayName: null, avatarUrl: null };
  pair("demoNotifications (the bell feed)", nt.demoNotifications(viewer, false), nt.demoNotifications(viewer, true));
  pair("demoUnreadNotificationCount (bell badge)", nt.demoUnreadNotificationCount(false), nt.demoUnreadNotificationCount(true));

  const sr = await import("../src/lib/search/demoSearch");
  pair("demoSearchPeople (search results)", sr.demoSearchPeople("a", false), sr.demoSearchPeople("a", true));
  const sugOff = sr.demoSearchSuggestions(false);
  const sugOn = sr.demoSearchSuggestions(true);
  pair("demoSearchSuggestions (pre-typing shelf)", [...sugOff.people, ...sugOff.tokens], [...sugOn.people, ...sugOn.tokens]);

  const bm = await import("../src/lib/bookmarks/demoBookmarks");
  pair("demoBookmarkedPosts (bookmarks shelf)", bm.demoBookmarkedPosts(false), bm.demoBookmarkedPosts(true));

  const mc = await import("../src/lib/mock-content");
  pair("demoPointsLeaderboard (points board cohort)", mc.demoPointsLeaderboard(false), mc.demoPointsLeaderboard(true));
  pair("demoCalloutLeaders (callout board cohort)", mc.demoCalloutLeaders(false), mc.demoCalloutLeaders(true));
  const persona = mc.demoPointsLeaderboard(true)[0]?.username ?? "";
  pair("isDemoCohortHandle (persona rows un-linked)", mc.isDemoCohortHandle(persona, false), mc.isDemoCohortHandle(persona, true));

  const pd = await import("../src/lib/profile-demo");
  pair("demoPersonaProfile (a persona handle is a 404 off)", pd.demoPersonaProfile(persona, false), pd.demoPersonaProfile(persona, true));
  pair("demoFollowRows (followers fallback; NewMessageModal's list)", pd.demoFollowRows(persona, "followers", false), pd.demoFollowRows(persona, "followers", true));

  const dl = await import("../src/lib/launchpad/demoLaunches");
  pair("demoFairLaunches (token boards)", dl.demoFairLaunches(false), dl.demoFairLaunches(true));
  pair("demoPresales (presale boards)", dl.demoPresales(false), dl.demoPresales(true));
  const dp = await import("../src/lib/launchpad/demoPredictions");
  pair("withDemoPredictionMarkets (empty real → fixtures only on)", dp.withDemoPredictionMarkets([], false), dp.withDemoPredictionMarkets([], true));

  const fr = await import("../src/lib/frats/demo");
  pair("demoFrats", fr.demoFrats(false), fr.demoFrats(true));
  const sy = await import("../src/lib/syndicates/demo");
  pair("demoSyndicates", sy.demoSyndicates(false), sy.demoSyndicates(true));
  const gr = await import("../src/lib/grind/demo");
  pair("demoGrindProjects", gr.demoGrindProjects(false), gr.demoGrindProjects(true));
  const bw = await import("../src/lib/bagwork/demo");
  const bOff = bw.demoBounties(null, false);
  const bOn = bw.demoBounties(null, true);
  pair("demoBounties (the Bag Work board)", [...bOff.available, ...bOff.mine], [...bOn.available, ...bOn.mine]);

  const dd = await import("../src/lib/diamonds/demo");
  const mOff = dd.demoDiamondMarket(false) as unknown as Record<string, unknown>;
  const mOn = dd.demoDiamondMarket(true) as unknown as Record<string, unknown>;
  const bundlesOf = (m: Record<string, unknown>) => (Array.isArray(m.bundles) ? m.bundles : []);
  pair("demoDiamondMarket (the /diamonds grid)", bundlesOf(mOff), bundlesOf(mOn));
  check(
    "…and no play-money balance with the switch off",
    mOff.balance === 0 && mOff.solBalance === 0,
    `off balance=${String(mOff.balance)} solBalance=${String(mOff.solBalance)}`
  );

  const db = await import("../src/lib/dashboard/demo");
  const dOff = db.getDashboardDemo(false) as unknown as { launches?: unknown[]; earnings?: unknown };
  const dOn = db.getDashboardDemo(true) as unknown as { launches?: unknown[]; earnings?: unknown };
  check(
    "getDashboardDemo: off → no launches and no earnings; on → the fixture hub",
    (dOff.launches?.length ?? 0) === 0 && dOff.earnings == null && (dOn.launches?.length ?? 0) > 0,
    `off launches=${dOff.launches?.length} earnings=${JSON.stringify(dOff.earnings)?.slice(0, 60)}`
  );
  const pf = await import("../src/lib/portfolio/demo");
  const pOff = pf.getPortfolioDemo(false) as unknown as Record<string, unknown>;
  const pOn = pf.getPortfolioDemo(true) as unknown as Record<string, unknown>;
  const arrays = (o: Record<string, unknown>) => Object.values(o).filter(Array.isArray).reduce((n, a) => n + (a as unknown[]).length, 0);
  check(
    "getPortfolioDemo: off → every list empty; on → the sample book",
    arrays(pOff) === 0 && arrays(pOn) > 0,
    `off rows=${arrays(pOff)} on rows=${arrays(pOn)}`
  );
}

// ─────────────────────────────────────────────────────────────────────────
function sectionD() {
  section("§D  Shared caches and shared artifacts hold real data only");
  {
    const s = read("src/lib/points-leaderboard.ts");
    const cachedAt = s.indexOf("export const getRankedLeaderboard = unstable_cache(");
    const fetchAt = s.indexOf("export async function fetchRankedLeaderboard(");
    const fetchBody = fetchAt < 0 ? "" : s.slice(fetchAt, s.indexOf("\n}\n", fetchAt) + 2);
    check(
      "the 60s 'leaderboard-ranked' cache holds REAL rows (no persona merge inside it)",
      cachedAt > 0 && fetchBody.length > 0 && !/mergeDemoLeaderboardRows\(|demoPointsLeaderboard\(/.test(fetchBody) &&
        /unstable_cache\(\s*fetchRankedLeaderboard\b/.test(s.slice(cachedAt)),
      "fetchRankedLeaderboard (the cached function) must not merge the demo cohort"
    );
    const consumers = ["src/app/(app)/leaderboard/page.tsx", "src/app/api/points/leaderboard/route.ts", "src/app/(app)/layout.tsx"];
    const bare = consumers.filter((f) => {
      const c = read(f);
      return !/mergeDemoLeaderboardRows\(\s*await getRankedLeaderboard\(\)\s*,/.test(c) || !/getDemoMode\(\)/.test(c);
    });
    check(
      "…and each consumer merges the cohort per request, after the cached read, by the viewer's switch",
      bare.length === 0,
      bare.join(", ")
    );
  }
  {
    const s = read("src/lib/max/platform-data.ts");
    const inCache = [...s.matchAll(/cached\(\s*"[^"]+"\s*,\s*async \(\) => \{([\s\S]*?)\n {4}\}\);/g)].map((m) => m[1]);
    check(
      "Max's in-process cached() loaders hold real rows; the demo fallback runs outside them",
      inCache.length >= 2 && inCache.every((b) => !/demo/.test(b)) &&
        /if \(real\.length === 0 && demo\) return demoLiveSpacesForMax\(demo\);/.test(s) &&
        /if \(real\.length === 0 && demo\) return demoTrendingForMax\(demo\);/.test(s),
      `found ${inCache.length} cached() loaders`
    );
    const stage = read("src/app/api/streams/[id]/max-stage-chat/route.ts");
    const respond = read("src/lib/max/respond.ts");
    check(
      "Max replies broadcast to a room or persisted never carry a viewer's fixtures (demo: false)",
      /\bdemo:\s*false\b/.test(stage) &&
        (respond.match(/routeReply\([^)]*\bdemo:\s*false\b[^)]*\)/g) ?? []).length >= 2 &&
        !/routeReply\([^)]*\bdemo:\s*(?!false)\w/.test(respond),
      "stage-chat and respond.ts must pass demo: false to routeReply"
    );
    const chat = read("src/app/api/max/chat/route.ts");
    check(
      "…while the private 1:1 /api/max/chat follows the viewer's switch",
      /const demo = await getDemoMode\(\);/.test(chat) && /routeReply\(message, \{[^}]*\bdemo\b[^}]*\}\)/.test(chat),
      "expected const demo = await getDemoMode() and routeReply(message, { …, demo })"
    );
  }
  {
    const route = read("src/app/api/launchpad/[mint]/route.ts");
    const picker = read("src/components/streams/TokenLinkField.tsx");
    check(
      "the Go Live token picker (persisted as a Stream's tagMint) never links a demo fixture",
      (route.match(/NextResponse\.json\(\{ launch: fixture, fixture: true \}\)/g) ?? []).length === 2 &&
        /data\?\.fixture !== true/.test(picker) && !/useDemoMode\(/.test(picker),
      "the mint route marks fixture answers and TokenLinkField refuses them, whatever the switch"
    );
  }
  {
    // Updated on purpose 2026-12-20: the sign-in redesign replaced the old
    // landing, so / (and /login, /signup, /signin) render the front screen,
    // which shows no activity bubbles at all. Pinned now: none of those
    // screens shows fixture activity or reads the demo switch, and
    // LandingShell (still behind /reset-password) keeps demo={false}.
    const shell = read("src/components/landing/LandingShell.tsx");
    const signinFiles = [
      "src/app/page.tsx",
      "src/app/(auth)/login/page.tsx",
      "src/app/(auth)/signup/page.tsx",
      "src/app/signin/page.tsx",
      ...walk("src/components/signin"),
    ];
    const strays = signinFiles.filter((f) => {
      const src = read(f);
      return (
        /<ActivityBubbles\b(?![^>]*demo=\{false\})/.test(src) ||
        /\b(useDemoMode|getDemoMode)\s*\(/.test(src) ||
        /\bDEMO_MODE\b/.test(src)
      );
    });
    check(
      "the public front screen, login, signup and email sign-in never show fixture activity; LandingShell keeps demo={false}",
      strays.length === 0 && /<ActivityBubbles demo=\{false\} \/>/.test(shell),
      strays.length
        ? `fixture activity or a demo-switch read in: ${strays.join(", ")}`
        : "a logged-out visitor is never in demo mode; useDemoMode() outside (app) would fall back to the build flag"
    );
  }
  {
    // Module-scope reads: one viewer's value frozen for every request.
    const CALL = /\b(getDemoMode|useDemoMode)\s*\(/;
    const hits: string[] = [];
    for (const f of SRC) {
      const s = read(f);
      if (!CALL.test(s)) continue;
      s.split("\n").forEach((l, i, lines) => {
        if (!/^(?:export\s+)?(?:const|let|var)\s/.test(l)) return;
        const eq = l.indexOf("=");
        if (eq < 0) return;
        let rhs = l.slice(eq + 1);
        if (!rhs.trim()) rhs = lines[i + 1] ?? "";
        const call = CALL.exec(rhs);
        if (!call || /=>|\bfunction\b/.test(rhs.slice(0, call.index))) return;
        hits.push(`${f}:${i + 1}  ${l.trim()}`);
      });
    }
    check("no file reads the switch at module scope", hits.length === 0, hits.join("\n      "));
  }
}

// ─────────────────────────────────────────────────────────────────────────
async function sectionE() {
  section("§E  Founder decisions 2026-10-19");
  {
    const eq = await import("../src/lib/stocks/equityFixture");
    // Founder 2026-12-25 ("make sure the prices and the markets are correct
    // metrics for these tokens"): a stock has a real price, so the board has no
    // sample to fall back to, switch on or off.
    const rows = [...eq.equityFixtureRows(), ...eq.equityBoardRows("loading"), ...eq.equityBoardRows("failed")];
    const figures = rows.filter((r) => r.priceUsd !== null || r.change24hPct !== null || r.marketCapUsd !== null);
    check(
      "Stocks: a ticker nobody has priced yet carries no figure, whatever the switch says",
      rows.length > 0 && figures.length === 0 && !/sample(Price|Change)|demo\s*:/.test(read("src/lib/stocks/equityFixture.ts")),
      `rows=${rows.length} with a figure=${figures.length}`
    );
  }
  {
    // listings.ts is `import "server-only"` (it must never reach a client
    // bundle). The guard is a build-time marker that throws when loaded
    // outside React's server condition; stub it for this one plain-Node read.
    const serverOnly = require.resolve("server-only");
    require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as unknown as NodeJS.Module;
    const ls = await import("../src/lib/marketplace/listings");
    const off = await ls.listingSource(async () => 100, false).summary("gate-collection");
    const on = await ls.listingSource(async () => 100, true).summary("gate-collection");
    check(
      "Marketplace: off → nothing listed and no floor; on → the synthesized book",
      off.count === 0 && off.floorUsd === null && typeof on.floorUsd === "number",
      `off=${JSON.stringify(off)} on=${JSON.stringify(on)}`
    );
    const landing = read("src/components/collections/MarketplaceCollectionsLanding.tsx");
    check(
      "…and the Collections tab's Featured Artists / 404 grid / hero fallback follow the switch",
      /useDemoMode\(\)/.test(landing) && !/\bDEMO_MODE\b/.test(landing),
      "MarketplaceCollectionsLanding must read useDemoMode()"
    );
  }
  {
    // THE OFFER BOOK (2026-11-12). With the switch off the collection page's
    // offers payload said `source: "mock"` and carried GAP_OFFERS(true), so a
    // Demo-off viewer was told "Offers are a preview" over a book with no
    // sample in it. The source and the gaps now both follow the switch.
    // (server-only is already stubbed by the listings block above.)
    const of = await import("../src/lib/marketplace/offers");
    const floor = async () => 35;
    const offersGap = (gs: readonly { field: string; mocked: boolean; reason: string }[]) =>
      gs.find((g) => g.field === "offers");
    const offSrc = of.offerSource(floor, false);
    const onSrc = of.offerSource(floor, true);
    const offBook = await offSrc.list("gate-offers");
    const onBook = await onSrc.list("gate-offers");
    check(
      "Offers: off → the book is not stamped \"mock\" and holds no seeded level; on → \"mock\" with the seeded book",
      offSrc.source !== "mock" && offBook.length === 0 && onSrc.source === "mock" && onBook.length > 0,
      `off source=${offSrc.source} rows=${offBook.length}; on source=${onSrc.source} rows=${onBook.length}`
    );
    const offGaps = [...offSrc.gaps, ...of.offerGaps(false)];
    const onGaps = [...onSrc.gaps, ...of.offerGaps(true)];
    const sampleCopy = offersGap(of.offerGaps(true))?.reason;
    check(
      "…GAP_OFFERS is mocked=false with the live copy off, mocked=true with the sample copy on",
      offGaps.filter((g) => g.field === "offers").every((g) => g.mocked === false && g.reason !== sampleCopy) &&
        onGaps.filter((g) => g.field === "offers").every((g) => g.mocked === true && g.reason === sampleCopy) &&
        offersGap(of.offerGaps(false)) != null &&
        offersGap(of.offerGaps(true)) != null &&
        of.offerGaps(false).some((g) => g.field === "nftSettlement"),
      `off=${JSON.stringify(offGaps)} on=${JSON.stringify(onGaps)}`
    );

    const route = read("src/app/api/marketplace/collections/[key]/offers/route.ts");
    const gapSites = [...route.matchAll(/\bgaps\s*:\s*([^,\n}]+)/g)].map((m) => m[1].trim());
    check(
      "…the offers route builds every `gaps` from the request's switch (GET and POST), never a constant",
      gapSites.length === 2 &&
        gapSites.every((g) => /^offerGaps\((?:demo|await getDemoMode\(\))\)$/.test(g)) &&
        !/\bOFFER_GAPS\b|GAP_OFFERS\(\s*true\s*\)/.test(route),
      `gaps sites: ${JSON.stringify(gapSites)}`
    );
    const sampled = SRC
      .filter((f) => f !== "src/lib/marketplace/gaps.ts")
      .filter((f) => /\bOFFER_GAPS\b|GAP_OFFERS\(\s*true\s*\)/.test(read(f)));
    check(
      "…and nothing under src/ hard-codes the sample offers gap",
      sampled.length === 0,
      sampled.join(", ")
    );
    const client = read("src/app/preview/CollectionPreviewClient.tsx");
    const fallbacks = [...client.matchAll(/offersGapReason\s*\?\?\s*(\(?\s*\w*)/g)].map((m) => m[1].replace(/\s/g, ""));
    check(
      "…the offer sheet's own fallback says \"preview\" to a demo viewer only",
      fallbacks.length === 2 && fallbacks.every((f) => f === "(demo"),
      `fallbacks: ${JSON.stringify(fallbacks)}`
    );
  }
  {
    const s = read("src/app/api/callouts/cron/resolve/route.ts");
    check(
      "Callouts cron: the simulated curve prices ONLY fixture subjects without a real launch row",
      /if \(isFixtureSubject\(c\)\) \{\s*multiple = simulateCalloutMultiple\(/.test(s) &&
        /fixtureLaunchMints !== null &&/.test(s) &&
        /!launchedMints\.has\(c\.subjectId\)/.test(s) &&
        (s.match(/simulateCalloutMultiple\(/g) ?? []).length === 1,
      "expected `if (isFixtureSubject(c)) { multiple = simulateCalloutMultiple(…)` and no other call"
    );
  }
}

void (async () => {
  for (const [name, run] of [
    ["§C", sectionC],
    ["§D", async () => sectionD()],
    ["§E", sectionE],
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
