// verify-nav-pass — the left-nav items of the 2026-10-23 beta pass.
//
// ── WHAT THIS IS ──
// Founder 2026-10-23:
//   5  "Left nav order: dashboards between communities and Max AI."
//  13  "Bottom-left nav: rank box, create button, and the five action tiles
//      — callouts, settings, verification, clips, account-balance hover —
//      all in one horizontal row at the bottom, sized like the marketplace
//      and DEX squares."
// Founder 2026-11-29 (the Perps rail): "All tokens in the Perps left nav sit
//      inside one bubble by themselves. The Create button and rank bar sit
//      below that bubble with no bubble around them."
// Founder 2026-12-06 (the perps mockup into beta: "Deploy everything from
//      the mockup's current commit into the beta"): on Perps the rail is
//      the page's LEFT COLUMN — the order book, then Create and the rank
//      bar, then the Confidence card and Max AI Signals (the mockup's Rounds
//      2 to 9). The market list left the rail for the tab's right-hand
//      column, four markets at a time behind a list picker (Round 13), so
//      the 2026-11-29 bubble and its pinned markets are no longer the
//      rail's. Create and the rank bar are still the footer's own, with no
//      bubble around them.
// LeftSidebar / AccountSwitcherFooter are frozen designs; these items are
// the founder's explicit go-ahead, and only for these changes.
//
// ── WHAT THIS GATE PINS ──
//   §A  item 5: the desktop rail's row order ends … Direct Messages,
//       Dashboard, and the MAXX AI button is gated on the Dashboard row
//       (/portfolio); the mobile drawer mirrors both. Since 2026-11-23 there
//       is NO Communities row on either (founder: the hub folded into the
//       DEX's Creators tab, and /communities redirects there)
//   §B  item 13: the desktop rail composes the footer as ONE row through
//       AccountSwitcherFooter's "row" variant — rank tile, Create (compact),
//       Callouts, Settings, Verification (Organizations), Clips, Σ — every
//       tile the 36px square (h-9 w-9 rounded-lg) of NavIconTile; the
//       full-width Create bar, the wide rank bar and the 2×2 grid are gone
//       from the rail; the mobile drawer keeps the stacked layout
//   §B2 the Perps rail (2026-12-06; it pinned the 2026-11-29 token bubble
//       until then): the rail hands the Perps tab two slots — the order
//       book's, then the Confidence / Signals one — and between them the
//       footer's Create button and rank bar sit with no container of their
//       own — AccountSwitcherFooter's "createRank" layout: Create, then the
//       rank bar, nothing else. The market list is not the rail's: it is the
//       tab's (MarketList), every market in ONE bubble, four at a time,
//       behind a picker of four lists, with no pinned markets. The four are
//       marketRows.ts's since 2026-12-07, with the most a row is given
//       (60px on screen): past it the column's spare height is the ticket's
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:nav-pass

import { existsSync, readFileSync } from "node:fs";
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
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return "";
  return stripComments(readFileSync(abs, "utf8"), rel);
}
const rail = read("src/components/nav/LeftSidebar.tsx");
const drawer = read("src/components/nav/MobileNavDrawer.tsx");
const footer = read("src/components/nav/AccountSwitcherFooter.tsx");

/** The hrefs of a NavItem[] literal, in source order. */
function rowOrder(src: string, arrayStart: string): string[] {
  const at = src.indexOf(arrayStart);
  if (at < 0) return [];
  const end = src.indexOf("\n  ];", at);
  const body = src.slice(at, end);
  const hrefs: string[] = [];
  for (const m of body.matchAll(/href: (?:"([^"]+)"|`([^`]+)`)/g)) hrefs.push(m[1] ?? m[2]);
  if (/\.\.\.SIGMA_DEX_NAV/.test(body)) {
    // The DEX row is spread in; its href is /launchpad (SIGMA_DEX_NAV).
    const idx = body.indexOf("...SIGMA_DEX_NAV");
    const before = (body.slice(0, idx).match(/href: /g) ?? []).length;
    hrefs.splice(before, 0, "/launchpad");
  }
  return hrefs;
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  Item 5 — Dashboard directly above MAXX AI; no Communities row (2026-11-23)");
{
  const order = rowOrder(rail, "const items: NavItem[] = [");
  check("desktop rail: … /diamonds, /messages, /portfolio (Dashboard) is the LAST row", order.slice(-3).join(" ") === "/diamonds /messages /portfolio", order.join(" "));
  check("desktop rail: no Communities row (the hub lives in the DEX's Creators tab)", !order.includes("/communities"), order.join(" "));
  check("desktop rail: the MAXX AI button is gated on the Dashboard row", /\{item\.href === "\/portfolio" && \(\s*<button\s*type="button"\s*onClick=\{openMax\}/.test(rail) && !/item\.href === "\/communities" && \(/.test(rail));
  const mobile = rowOrder(drawer, "const items: NavItem[] = [");
  const ci = mobile.indexOf("/clips");
  check("mobile drawer mirrors: Clips, then Dashboard, then Organizations / Settings — no Communities row", ci > 0 && mobile[ci + 1] === "/portfolio" && mobile[ci + 2] === "/orgs" && !mobile.includes("/communities"), mobile.join(" "));
  check("mobile drawer: the MAXX AI button is gated on the Dashboard row", /\{item\.href === "\/portfolio" && \(/.test(drawer) && !/item\.href === "\/communities" && \(/.test(drawer));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Correction 2026-10-23 — the footer panel");
{
  check("AccountSwitcherFooter has a \"panel\" variant with createSlot + tiles, defaulting to the stacked layout", /variant\?: "stack" \| "panel" \| "createRank";/.test(footer) && /createSlot\?: React\.ReactNode;/.test(footer) && /tiles\?: React\.ReactNode;/.test(footer) && /variant = "stack",/.test(footer) && !/rowTiles/.test(footer));
  check("the panel, top to bottom: Create (full width) → rank bar → ONE eye line: the Σ bottom-left, then the four tiles running right, then the linked accounts — no separate tiles row", /data-testid="footer-panel"[\s\S]*?\{createSlot\}\s*<div className="px-2">\{rankBar\}<\/div>\s*<div\s*className="flex items-center gap-1\.5 border-t border-ink-700\/60 px-2 pt-2"\s*data-testid="footer-wallet-row"\s*>\s*\{sigmaTrigger\}\s*\{tiles\}\s*\{linkedAccountsRow\}/.test(footer) && !/data-testid="footer-tiles"/.test(footer));
  check("the Σ keeps its stack size (32px, glyph 26) and its portfolio hover — one trigger, built once", /"h-8 w-8",/.test(footer) && /size=\{26\}/.test(footer) && (footer.match(/ref=\{portfolioRootRef\}/g) ?? []).length === 1 && !/const rankTile = \(/.test(footer));
  check("the wide rank bar is the panel's rank row (one mount per layout)", /const rankBar = \(/.test(footer) && (footer.match(/ref=\{pointsBarRef\}/g) ?? []).length === 1);
  check("the stacked layout still exists for the mobile drawer (rank bar + wallet row + PTS pill)", /\{rankBar\}/.test(footer) && /\{sigmaTrigger\}/.test(footer) && /showSearch && \(\s*<a\s*ref=\{pointsPillRef\}/.test(footer));

  // The desktop panel mount (the Perps market-list view mounts its own
  // Create + rank footer earlier in the file, §B2).
  const panelAt = rail.lastIndexOf("<AccountSwitcherFooter", rail.indexOf('variant="panel"'));
  const footerBlock = rail.slice(panelAt, rail.indexOf("</aside>"));
  check("the desktop rail mounts the panel, search off, Create full-size on top", /variant="panel"/.test(footerBlock) && /showSearch=\{false\}/.test(footerBlock) && /createSlot=\{<CreateMenu \/>\}/.test(footerBlock));
  const tiles = footerBlock.slice(footerBlock.indexOf("tiles={"), footerBlock.indexOf("viewerUsername="));
  const order = [
    tiles.indexOf('aria-label="Open the Callout leaderboard"'),
    tiles.indexOf("<SettingsGearMenu"),
    tiles.indexOf("<OrganizationsIconButton"),
    tiles.indexOf('aria-label="Open Clips"'),
  ];
  check("the four tiles on the Σ's line, left to right: Callouts · Settings · Verification (Organizations) · Clips — Create is not among them", order.every((i) => i >= 0) && order.every((v, i, a) => i === 0 || v > a[i - 1]) && !/<CreateMenu compact \/>/.test(tiles), order.join(","));
  check("the full-width Create control is CreateMenu's non-compact bar (w-full h-11, the dropdown spanning the rail)", /: "w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500/.test(rail) && /compact \? "left-0 w-56" : "left-2 right-2"/.test(rail));
  check("every action tile keeps the NavIconTile square (h-9 w-9 rounded-lg, green hairline)", (tiles.match(/h-9 w-9 inline-flex items-center justify-center rounded-lg border/g) ?? []).length === 2 && /h-9 w-9 inline-flex items-center justify-center rounded-lg border/.test(rail.slice(rail.indexOf("function OrganizationsIconButton"))));
  check("the mobile drawer still mounts the stacked footer (no panel there)", /<AccountSwitcherFooter/.test(drawer) && !/variant="panel"/.test(drawer));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B2 Founder 2026-12-06 — the Perps rail is the page's left column: order book, Create + rank, Confidence and Signals");
{
  const list = read("src/features/perps/MarketList.tsx");
  const at = rail.indexOf("data-perps-create-rank");
  const perpsFooter = at >= 0 ? rail.slice(at, rail.indexOf("</div>", at)) : "";
  const bookSlot = rail.indexOf("ref={setPerpsBookTarget}");
  const footSlot = rail.indexOf("ref={setPerpsFootTarget}");
  check(
    "Perps rail: the order book's slot, then Create + rank in a plain wrapper (no border, no fill), as the createRank layout — no Σ, no tiles — then the Confidence / Signals slot",
    /<div ref=\{setPerpsBookTarget\} className="mt-1\.5 flex min-h-0 flex-1 flex-col" \/>/.test(rail) &&
      /<div data-perps-create-rank className="mt-1 shrink-0">\s*<AccountSwitcherFooter/.test(rail) &&
      /<div ref=\{setPerpsFootTarget\} className="mt-2 flex shrink-0 flex-col gap-1\.5" \/>/.test(rail) &&
      bookSlot >= 0 &&
      bookSlot < at &&
      at < footSlot &&
      /variant="createRank"/.test(perpsFooter) &&
      /createSlot=\{<CreateMenu \/>\}/.test(perpsFooter) &&
      /showSearch=\{false\}/.test(perpsFooter) &&
      !/tiles=\{/.test(perpsFooter),
    `book slot ${bookSlot}, create + rank ${at}, foot slot ${footSlot}`
  );
  check(
    "the createRank layout is Create, then the rank bar, nothing else",
    /variant === "createRank" \? \(\s*<div className="space-y-1" data-testid="footer-create-rank">\s*\{createSlot\}\s*<div className="px-2">\{rankBar\}<\/div>\s*<\/div>\s*\) : variant === "panel"/.test(footer)
  );
  check(
    "the rail does not mount the market list: no list slot is handed over, and the rail's column ends on the tab's baseline",
    !/setPerpsSidebarTarget/.test(rail) && !/MarketList/.test(rail) && /style=\{\{ paddingBottom: perps\.baseline \?\? 40 \}\}/.test(rail)
  );
  const rows = read("src/features/perps/marketRows.ts");
  check(
    "the market list is the tab's: every market in ONE bubble, four at a time and never over 60px a row on screen, behind a picker of Watchlist (the star), Trending, Crypto, Stocks — no pinned markets",
    !/BUBBLE_COINS/.test(list) &&
      !/Pinned markets/.test(list) &&
      /data-perps-token-bubble/.test(list) &&
      !/ROWS_AT_A_TIME/.test(list) &&
      /el\.style\.setProperty\("--market-rows", String\(marketRowsShown\(el\.clientHeight\)\)\);/.test(list) &&
      /h-\[calc\(100%\/var\(--market-rows,4\)\)\]/.test(list) &&
      /export const MARKET_ROWS = 4;/.test(rows) &&
      /export const MARKET_ROW_MAX_PX = 60;/.test(rows) &&
      /return Math\.max\(1, Math\.min\(MARKET_ROWS, Math\.floor\(height \/ MARKET_ROW_MIN_PX\)\)\);/.test(rows) &&
      /style=\{\{ maxHeight: MARKET_BLOCK_MAX_CSS \}\}/.test(read("src/features/perps/PerpsTab.tsx")) &&
      /\{ id: "watchlist", label: "Watchlist", Icon: Star \},\s*\{ id: "trending", label: "Trending", Icon: TrendingUp \},\s*\{ id: "crypto", label: "Crypto", Icon: Bitcoin \},\s*\{ id: "stocks", label: "Stocks", Icon: ChartColumn \},/.test(list)
  );
  check(
    "the list picker rests dark (the Watchlist button's fill, border and grey) and its icon turns #86efac under the pointer",
    /border-\[#232723\] bg-\[#161916\] text-\[#8b938b\] transition-colors duration-150 hover:text-\[#86efac\]/.test(list)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  Correction 2026-10-23 — the scrunch order: rail first, then the dock");
{
  const dockUx = read("src/components/dock/DockUxContext.tsx");
  const navWide = Number((rail.match(/const NAV_WIDE_QUERY = "\(min-width: (\d+)px\)";/) ?? [])[1]);
  const dockMin = Number((dockUx.match(/export const DOCK_MIN_WIDTH_PX = (\d+);/) ?? [])[1]);
  check(`the rail goes icon-only at a WIDER viewport (${navWide - 1}) than the dock leaves at (${dockMin})`, navWide > dockMin && navWide === 1441 && dockMin === 1200);
  check("the rail follows the width unless the user chose; the chevron sets the choice", /const navCollapsed = navChoice \?\? !navWide;/.test(rail) && /const toggleNavPinned = \(\) => setNavChoice\(!navCollapsed\);/.test(rail));
  check("a hand-expanded rail LAPSES when the viewport crosses under the dock's width (transition only, never first paint)", /const wasWideRef = useRef\(wideDesktop\);/.test(rail) && /if \(wasWideRef\.current && !wideDesktop && navChoice === false\) setNavChoice\(null\);\s*wasWideRef\.current = wideDesktop;/.test(rail));
  check("the collapsed rail is icon-only (76px) and the dock column is hidden under its width, so the centre column is what remains", /navCollapsed \? "w-\[76px\] sigma-nav-collapsed" : "w-72"/.test(rail) && /const wideDesktop = useWideDesktop\(\);/.test(read("src/components/nav/AppShell.tsx")) && /registerDockSlot\(wideDesktop && showColumn \? asideRef\.current : null\);/.test(read("src/components/nav/AppShell.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
