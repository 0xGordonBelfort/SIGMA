// verify-token-profile — the token profile page (/c/[mint]/profile) after
// the 2026-10-23 beta pass, items 8–10.
//
// ── WHAT THIS IS ──
// Founder 2026-10-23:
//   8  "Token profile tabs: posts, holders, thesis, dev wallet, swaps. Posts
//      first as marketing surface. … No positions, callouts, or launches
//      tabs on token pages."
//   9  "Token profile plus button … should link the backend chat for that
//      token."
//  10  "Clicking the chart on a token profile expands the semi-expanded
//      trading modal for quick trades."
//
// ── WHAT THIS GATE PINS ──
//   §A  the tab table: exactly those five, in that order, Posts first; no
//       positions / callouts / launches on a token page; the tile chrome is
//       the user profile's, byte-identical
//   §B  each tab reads real data through the Tv2 hooks (holders, trades,
//       callouts) or the posts-by-token branch; the thesis is the dev's own
//       (description + the dev's own noted callouts, nobody else's)
//   §C  the + links /c/<mint> (the backend chat) and hides when the chat is
//       off; the old "Open chat" pill is gone
//   §D  the chart opens the semi ticket through useOpenTokenSemi with the
//       launch card from /api/launchpad/[mint], and the portal is rendered
//   §E  the posts route's launchMint branch: top-level posts quoting the
//       launch, block + protected-account rules, cursor-paged, the viewer's
//       demo switch passed to the shaper
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:token-profile

import "./lib/css-modules";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { TOKEN_PROFILE_TABS } from "../src/components/communities/TokenProfileTabs";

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
const tabs = read("src/components/communities/TokenProfileTabs.tsx");
const profile = read("src/components/communities/CommunityProfile.tsx");
const page = read("src/app/(app)/c/[mint]/profile/page.tsx");
const userTabs = read("src/app/(app)/profile/[username]/ProfileTabs.tsx");

// ─────────────────────────────────────────────────────────────────────────
section("§A  The tab table");
{
  const ids = TOKEN_PROFILE_TABS.map((t) => t.id);
  check("exactly Posts · Holders · Thesis · Dev wallet · Swaps, in that order, Posts first", ids.join(",") === "posts,holders,thesis,devwallet,swaps" && TOKEN_PROFILE_TABS[0].label === "Posts", ids.join(","));
  check("no Positions / Call Outs / Launches / Holdings on a token page", !ids.some((i) => ["positions", "callouts", "launches", "holdings"].includes(i)) && !TOKEN_PROFILE_TABS.some((t) => /positions|call outs|launches|holdings/i.test(t.label)) && !/\bPROFILE_TABS\b/.test(tabs));
  check("the default tab is Posts (the marketing surface)", /useState<TokenProfileTab>\("posts"\)/.test(tabs));
  const grab = (src: string, name: string) => {
    const at = src.indexOf(`const ${name} = (isActive: boolean) =>`);
    if (at < 0) return null;
    return src.slice(at, src.indexOf(");", at) + 2).replace(/\s+/g, " ");
  };
  check("the tile chrome is ProfileTabs' tileClass, byte-identical", !!grab(tabs, "tileClass") && grab(tabs, "tileClass") === grab(userTabs, "tileClass"), `${grab(tabs, "tileClass")}\n      vs ${grab(userTabs, "tileClass")}`);
  check("…and labelClass too", !!grab(tabs, "labelClass") && grab(tabs, "labelClass") === grab(userTabs, "labelClass"));
  check("five tiles in the profile's 5-col gutter, as a tablist", /grid grid-cols-5 gap-1\.5 sm:gap-2" role="tablist"/.test(tabs));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Each tab is real data");
{
  check("Posts: the posts-by-token branch (/api/posts?launchMint=…), PostCard rows, honest empty state", /\/api\/posts\?launchMint=\$\{encodeURIComponent\(mint\)\}/.test(tabs) && /<PostCard key=\{p\.id\} post=\{p\} \/>/.test(tabs) && /No posts about \$\{ticker\} yet\./.test(tabs));
  check("Holders: useTv2Holders rows with the Dev tag, @handle when resolved, wallet otherwise, and the profile link on the graphic", /useTv2Holders\(mint\)/.test(tabs) && /h\.isDev && \(/.test(tabs) && /profileHandle=\{h\.handle\}/.test(tabs) && /No holders yet\./.test(tabs));
  check("Thesis: the dev's write-up (description) plus ONLY the dev's own noted callouts", /useTv2Callouts\(mint\)/.test(tabs) && /r\.handle\?\.toLowerCase\(\) === creatorHandle\.toLowerCase\(\) && r\.note/.test(tabs) && /hasn&apos;t written a thesis yet/.test(tabs));
  check("Dev wallet: an unknown share reads an em dash, never 0", /dev \? dev\.supply : "—"/.test(tabs) && /dev \? dev\.balance : "—"/.test(tabs));
  check("Dev wallet: creatorAddress with copy + Solscan, the dev's % of supply and balance from the holders read, honest when unrecorded", /solscan\.io\/account\/\$\{creatorAddress\}/.test(tabs) && /rows\.find\(\(r\) => r\.isDev\)/.test(tabs) && /No dev wallet is recorded for this launch\./.test(tabs));
  check("Swaps: useTv2Trades(mint, \"24h\", 50) — side, amount, usd, time, venue — honest empty state", /useTv2Trades\(mint, "24h", 50\)/.test(tabs) && /No swaps in the last 24 hours\./.test(tabs));
  check("demo stand-ins are labelled 'Demo data' wherever a hook may serve one (holders, swaps)", (tabs.match(/Demo data/g) ?? []).length >= 2 && /sample &&/.test(tabs));
  check("the page hands the dev wallet to the component (creatorAddress) and the tabs get the dev's real handle only", /creatorAddress: launch\.creatorAddress \?\? null,/.test(page) && /creatorHandle=\{data\.creator\.isReal \? data\.creator\.handle : null\}/.test(profile));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The + is the backend chat");
{
  check("TokenChatPlus links /c/<mint> and renders nothing when the chat is off", /if \(!chatOn\) return null;/.test(tabs) && /href=\{`\/c\/\$\{mint\}`\}/.test(tabs) && /aria-label="Open the token's backend chat"/.test(tabs));
  check("the profile mounts it beside the trade CTA with the creator's chat choice", /<TokenChatPlus mint=\{data\.mint\} chatOn=\{chatOn\} \/>/.test(profile) && /href=\{`\/launchpad\?tab=dex&v2=\$\{data\.mint\}`\}/.test(profile));
  check("the old white 'Open chat' pill is gone", !/Open chat/.test(profile) && !/MessageCircle/.test(profile));
  check("the + wears the nav tile chrome (36px square, green hairline)", /h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-400\/50 bg-green-400\/10 text-green-400/.test(tabs));
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  The chart opens the semi ticket");
{
  check("TokenProfileChart fetches /api/launchpad/[mint] for the launch card and opens useOpenTokenSemi on tap", /useOpenTokenSemi\(\)/.test(tabs) && /\/api\/launchpad\/\$\{encodeURIComponent\(mint\)\}`, \{ cache: "no-store" \}/.test(tabs) && /if \(launch\) openTokenSemi\(launch\);/.test(tabs));
  check("the chart frame is a div: LaunchMiniChart owns the <button> (no nested buttons)", /<div\s*data-testid="token-profile-chart"/.test(tabs) && !/<button[^>]*data-testid="token-profile-chart"/.test(tabs));
  check("…the mini chart's own tap (onExpand) opens it too, and the portal is rendered", /<LaunchMiniChart mint=\{mint\} height=\{150\} onExpand=\{open\} \/>/.test(tabs) && /\{portal\}/.test(tabs));
  check("the profile mounts the chart above the tabs", profile.indexOf("<TokenProfileChart") > 0 && profile.indexOf("<TokenProfileChart") < profile.indexOf("<TokenProfileTabs"));
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  The posts-by-token branch");
{
  const r = read("src/app/api/posts/route.ts");
  check("?launchMint= serves top-level posts quoting the launch, newest first, cursor-paged", /quotedLaunchMint: launchMint,/.test(r) && /parentPostId: null,\s*quotedLaunchMint/.test(r) && /nextCursor:\s*posts\.length === limit/.test(r));
  check("…with the block and protected-account rules of the Clips feed", /launchMint\)[\s\S]*?blockedAuthorIdsFor\(me\.id\)[\s\S]*?visibleAuthorWhere\(me\?\.id \?\? null\)/.test(r));
  check("…shaped with the viewer's demo switch, and a mint over 64 chars is a 400", /shapePosts\(posts, me, demo\)/.test(r) && /INVALID_MINT/.test(r));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
