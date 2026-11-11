// verify-presale-surface — pre-sales hidden at the surface level (founder
// 2026-10-23, beta item 19).
//
// ── WHAT THIS IS ──
// "Pre-sales hidden app-wide at the surface level. Nav, search results,
// token tags, dashboard sections, community pins, share links — anywhere
// pre-sale copy or UI appears gets gated or removed. Backend contracts,
// dashboard tooling, whitelist logic preserved."
//
// ── WHAT THIS GATE PINS ──
//   §A  the flag: one plain module, false, no "use client"
//   §B  every user-facing entry point reads it: the launchpad's tab list and
//       its rows, the tab strip, the ?create=presale deep link, the trending
//       rail's category, the Create console's tab, the dock's module list
//       and default stack, search results and the Presale pill, the
//       dashboard's Pre-sales tab, Max's quick prompts, the profile's
//       launches, the live room's deck tab / create entry / action-bar
//       label, the launch right rail's copy, the dashboard tools' copy and
//       link, the /presale bookmark, the landing bubble
//   §C  what is PRESERVED: the PUMP_MAX kind, the pre-launch and whitelist
//       APIs, the whitelist tooling, the contracts — none read the flag
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:presale-surface

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { PRESALES_SURFACED } from "../src/lib/launchpad/presaleSurface";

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
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return "";
  return stripComments(readFileSync(abs, "utf8"), rel);
}
const IMPORT = /import \{ PRESALES_SURFACED \} from "@\/lib\/launchpad\/presaleSurface";/;

// ─────────────────────────────────────────────────────────────────────────
section("§A  The flag");
{
  const f = read("src/lib/launchpad/presaleSurface.ts");
  check("PRESALES_SURFACED is false", PRESALES_SURFACED === false);
  check("a plain module (no \"use client\") so server pages can read it", !/"use client"/.test(f) && /export const PRESALES_SURFACED = false;/.test(f));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Every user-facing entry point reads it");
{
  const site = (rel: string, name: string, ...shapes: RegExp[]) => {
    const s = read(rel);
    const bad = shapes.filter((re) => !re.test(s));
    check(`${name} (${rel})`, IMPORT.test(s) && bad.length === 0, bad.map(String).join(" | "));
  };
  site("src/app/(app)/launchpad/page.tsx", "launchpad: no Pre-Sales tab, no pre-sale rows", /\.\.\.\(PRESALES_SURFACED \? \(\["presale"\] as LaunchpadTab\[\]\) : \[\]\),/, /if \(!PRESALES_SURFACED\) presales = \[\];/);
  site("src/components/launchpad/LaunchpadPageLayout.tsx", "launchpad layout: the Pre-Sales tab button, the ?create=presale deep link AND the ?tab=presale resync (an old link must not land on the hidden grid)", /\{PRESALES_SURFACED && \(\s*<TabButton\s*label="Pre-Sales"/, /createParam === "presale" && PRESALES_SURFACED/, /"creator",\s*\.\.\.\(PRESALES_SURFACED \? \(\["presale"\] as LaunchpadTab\[\]\) : \[\]\),\s*"thesis",/);
  site("src/components/streams/TokenLinkField.tsx", "go-live token picker: no Presale phase tag", /\{t\.phase && \(PRESALES_SURFACED \|\| t\.phase !== "presale"\) && \(/);
  site("src/components/launchpad/PinnedItemsBar.tsx", "pinned items: a pinned pre-sale is labelled a launch", /presale: PRESALES_SURFACED \? "Presale" : "Launch",/);
  site("src/components/launchpad/TrendingCueRail.tsx", "trending rail: the Pre-Sales category", /\.\.\.\(PRESALES_SURFACED\s*\? \[\s*\{\s*id: "presale" as const,\s*label: "Pre-Sales",/);
  site("src/components/create/CreateConsole.tsx", "create console: the Pre-sale tab", /\.\.\.\(PRESALES_SURFACED \? \[\{ key: "presale" as const, label: "Pre-sale", icon: Flame \}\] : \[\]\),/);
  site("src/components/dock/modules/index.ts", "dock: the Pre-Sales module", /\.\.\.\(PRESALES_SURFACED\s*\? \[\{ id: "presales" as const, title: "Pre-Sales"/);
  site("src/components/dock/constants.ts", "dock: the default stack", /\.\.\.\(PRESALES_SURFACED \? \(\["presales"\] as DockModuleId\[\]\) : \[\]\),/);
  site("src/components/dock/surfaces/DockSurfaceDriver.tsx", "dock surface cycler: no Pre-sales chip", /\.\.\.\(PRESALES_SURFACED \? \(\["presale"\] as DockSurfaceKind\[\]\) : \[\]\),/);
  site("src/components/search/UserSearch.tsx", "search: pre-sale rows filtered out, the Presale pill gated", /tokens\.filter\(\(t\) => PRESALES_SURFACED \|\| t\.phase !== "presale"\)\.map/, /\{PRESALES_SURFACED && t\.phase === "presale" && \(/);
  site("src/components/dashboard/ManagedListsSection.tsx", "dashboard: the Pre-sales tab (tooling beneath untouched)", /\.\.\.\(PRESALES_SURFACED \? \(\[\["presale", "Pre-sales"\]\] as const\) : \[\]\),/, /GrindListTab|prelaunch/);
  site("src/components/max/MaxAIModal.tsx", "Max: the Presales quick prompt", /\.\.\.\(PRESALES_SURFACED\s*\? \[\s*\{\s*icon: Rocket,\s*label: "Presales",/);
  site("src/components/max/MaxCoPilotDrawer.tsx", "Max co-pilot: the presale suggestion", /\.\.\.\(PRESALES_SURFACED \? \["What's a presale\?"\] : \["What are thesis markets\?"\]\),/);
  site("src/components/profile/ProfileLaunches.tsx", "profile: pre-sale launches hidden from the Launches list", /rows\.filter\(\(r\) => PRESALES_SURFACED \|\| r\.phase !== "presale"\)\.map/);
  site("src/components/liveroom/decks/DecksDrawer.tsx", "live room decks: the Pre-Sales tab and the Create Pre-Sale entry", /\.\.\.\(PRESALES_SURFACED \? \[\{ id: "presales" as const, label: "Pre-Sales", icon: Ticket \}\] : \[\]\),/, /\.\.\.\(PRESALES_SURFACED\s*\? \[\s*\{\s*label: "Create Pre-Sale",/);
  site("src/components/liveroom/chrome/LiveActionBar.tsx", "live room action bar: the label", /PRESALES_SURFACED \? "Open presale & predictions" : "Open predictions"/);
  site("src/components/stream/MobileLiveLayout.tsx", "mobile live layout: the label and the drawer's name", /PRESALES_SURFACED \? "Open presale & predictions" : "Open predictions"/, /aria-label=\{PRESALES_SURFACED \? "Presale & Predictions" : "Predictions"\}/);
  site("src/components/launchpad/SharedLaunchRightRail.tsx", "launch right rail: the /presale copy", /PRESALES_SURFACED\s*\? "Casual community fair launches\. Project-grade raises live on \/presale\."/);
  site("src/components/dashboard/DashboardPanels.tsx", "dashboard tools: the pre-sale link and copy", /href: PRESALES_SURFACED \? "\/launchpad\?create=presale" : "\/launchpad\?create=coin"/, /desc: PRESALES_SURFACED \? "Create a new coin or pre-sale" : "Create a new coin"/);
  site("src/app/(app)/presale/page.tsx", "/presale bookmark: lands on the launchpad, not a hidden tab", /redirect\(PRESALES_SURFACED \? "\/launchpad\?tab=presale" : "\/launchpad"\);/);
  site("src/components/landing/ActivityBubbles.tsx", "landing bubble copy", /PRESALES_SURFACED \? "\$RAKEN presale" : "\$RAKEN launch"/);
  const nav = read("src/components/nav/LeftSidebar.tsx") + read("src/components/nav/MobileNavDrawer.tsx");
  check("the nav has no pre-sale row to hide", !/presale|Pre-Sale|Pre-sale/i.test(nav.replace(/\/\/[^\n]*/g, "")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  What is preserved does not read the flag");
{
  const keep = [
    "src/app/api/launchpad/whitelist/check/route.ts",
    "src/lib/launchpad/whitelist.ts",
    "src/lib/launchpad/merkleWhitelist.ts",
    "src/lib/marketing/preLaunchServer.ts",
    "src/lib/dashboard/preLaunch.ts",
    "src/lib/solana/useSigma.ts",
  ].filter((f) => existsSync(join(ROOT, f)));
  const touched = keep.filter((f) => /PRESALES_SURFACED/.test(read(f)));
  check(`backend, whitelist and tooling modules never read the surface flag (${keep.length} checked)`, keep.length >= 4 && touched.length === 0, touched.join(", "));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  check("the PUMP_MAX launch kind still exists", /PUMP_MAX/.test(schema));
  const sql = require("node:child_process").execSync("git diff --name-only HEAD -- programs contracts prisma/schema.prisma", { cwd: ROOT }).toString().trim();
  check("this item touched no contract and no schema", sql === "", sql);
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
