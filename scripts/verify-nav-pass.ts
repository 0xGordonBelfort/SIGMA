// verify-nav-pass — the left-nav items of the 2026-10-23 beta pass.
//
// ── WHAT THIS IS ──
// Founder 2026-10-23:
//   5  "Left nav order: dashboards between communities and Max AI."
//  13  "Bottom-left nav: rank box, create button, and the five action tiles
//      — callouts, settings, verification, clips, account-balance hover —
//      all in one horizontal row at the bottom, sized like the marketplace
//      and DEX squares."
// LeftSidebar / AccountSwitcherFooter are frozen designs; these two items
// are the founder's explicit go-ahead, and only for these changes.
//
// ── WHAT THIS GATE PINS ──
//   §A  item 5: the desktop rail's row order ends … Communities, Dashboard,
//       and the MAXX AI button is gated on the Dashboard row (/portfolio);
//       the mobile drawer mirrors both
//   §B  item 13: the desktop rail composes the footer as ONE row through
//       AccountSwitcherFooter's "row" variant — rank tile, Create (compact),
//       Callouts, Settings, Verification (Organizations), Clips, Σ — every
//       tile the 36px square (h-9 w-9 rounded-lg) of NavIconTile; the
//       full-width Create bar, the wide rank bar and the 2×2 grid are gone
//       from the rail; the mobile drawer keeps the stacked layout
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
section("§A  Item 5 — Dashboard between Communities and MAXX AI");
{
  const order = rowOrder(rail, "const items: NavItem[] = [");
  check("desktop rail: … /messages, /communities, /portfolio (Dashboard) is the LAST row", order.slice(-3).join(" ") === "/messages /communities /portfolio", order.join(" "));
  check("desktop rail: the MAXX AI button is gated on the Dashboard row", /\{item\.href === "\/portfolio" && \(\s*<button\s*type="button"\s*onClick=\{openMax\}/.test(rail) && !/item\.href === "\/communities" && \(/.test(rail));
  const mobile = rowOrder(drawer, "const items: NavItem[] = [");
  const ci = mobile.indexOf("/communities");
  check("mobile drawer mirrors: Communities, then Dashboard, then Organizations / Settings", ci > 0 && mobile[ci + 1] === "/portfolio" && mobile[ci + 2] === "/orgs", mobile.join(" "));
  check("mobile drawer: the MAXX AI button is gated on the Dashboard row", /\{item\.href === "\/portfolio" && \(/.test(drawer) && !/item\.href === "\/communities" && \(/.test(drawer));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Item 13 — one row at the bottom of the rail");
{
  check("AccountSwitcherFooter has a \"row\" variant with rowTiles, defaulting to the stacked layout", /variant\?: "stack" \| "row";/.test(footer) && /rowTiles\?: React\.ReactNode;/.test(footer) && /variant = "stack",/.test(footer));
  check("the row renders rank tile → rowTiles → Σ, in one flex row with a top hairline", /data-testid="footer-row"[\s\S]*?\{rankTile\}\s*\{rowTiles\}\s*\{sigmaTrigger\}/.test(footer) && /"-mx-1 flex items-center justify-between gap-\[3px\] border-t border-ink-700\/60 pt-2"/.test(footer));
  check("the rank tile is a 36px square launching the Diamond Leaderboard (same handlers as the bar), diamond over a compact figure", /data-testid="footer-rank-tile"/.test(footer) && /className="inline-flex h-9 w-9 shrink-0 flex-col items-center justify-center/.test(footer) && /const rankTile = \(\s*<Link\s*ref=\{pointsBarRef\}\s*href="\/leaderboard"\s*onClick=\{diamondBoard\.onTriggerClick\}/.test(footer));
  check("the Σ tile is 36px in the row (32px in the stack), glyph scaled with it", /variant === "row" \? "h-9 w-9" : "h-8 w-8",/.test(footer) && /size=\{variant === "row" \? 28 : 26\}/.test(footer));
  check("each piece is built once and placed by the layout (rank bar, Σ trigger, linked-accounts row)", /const rankBar = \(/.test(footer) && /const sigmaTrigger = \(/.test(footer) && /const linkedAccountsRow = \(/.test(footer) && (footer.match(/ref=\{portfolioRootRef\}/g) ?? []).length === 1 && (footer.match(/ref=\{pointsBarRef\}/g) ?? []).length === 2);
  check("the stacked layout still exists for the mobile drawer (rank bar + wallet row + PTS pill)", /\{rankBar\}/.test(footer) && /\{sigmaTrigger\}/.test(footer) && /showSearch && \(\s*<a\s*ref=\{pointsPillRef\}/.test(footer));

  const footerBlock = rail.slice(rail.indexOf("<AccountSwitcherFooter"), rail.indexOf("</aside>"));
  check("the desktop rail mounts the footer in the row variant, search off", /variant="row"/.test(footerBlock) && /showSearch=\{false\}/.test(footerBlock));
  const tiles = footerBlock.slice(footerBlock.indexOf("rowTiles={"), footerBlock.indexOf("viewerUsername="));
  const order = [
    tiles.indexOf("<CreateMenu compact />"),
    tiles.indexOf('aria-label="Open the Callout leaderboard"'),
    tiles.indexOf("<SettingsGearMenu"),
    tiles.indexOf("<OrganizationsIconButton"),
    tiles.indexOf('aria-label="Open Clips"'),
  ];
  check("rowTiles, left to right: Create · Callouts · Settings · Verification (Organizations) · Clips", order.every((i) => i >= 0) && order.every((v, i, a) => i === 0 || v > a[i - 1]), order.join(","));
  check("the rail no longer draws the full-width Create bar, the stacked footer or the 2×2 grid", !/<div className="mb-\[5px\]">\s*<CreateMenu \/>/.test(rail) && !/-mt-8 ml-auto grid w-fit grid-cols-2 gap-2/.test(rail));
  check("CreateMenu's compact tile is the 36px solid-green square; its menu opens upward from the tile", /compact\s*\? "h-9 w-9 inline-flex items-center justify-center rounded-lg bg-green-400 text-black/.test(rail) && /compact \? "left-0 w-56" : "left-2 right-2"/.test(rail) && /data-testid=\{compact \? "footer-create-tile" : undefined\}/.test(rail));
  check("every action tile keeps the NavIconTile square (h-9 w-9 rounded-lg, green hairline)", (tiles.match(/h-9 w-9 inline-flex items-center justify-center rounded-lg border/g) ?? []).length === 2 && /h-9 w-9 inline-flex items-center justify-center rounded-lg border/.test(rail.slice(rail.indexOf("function OrganizationsIconButton"))) && /h-9 w-9 inline-flex items-center justify-center rounded-lg border/.test(rail.slice(rail.indexOf("function SettingsGearMenu"))));
  check("the mobile drawer still mounts the stacked footer (no row variant there)", /<AccountSwitcherFooter/.test(drawer) && !/variant="row"/.test(drawer));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
