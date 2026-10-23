// verify-profile-pass — the profile-page items of the 2026-10-23 beta pass.
//
// ── WHAT THIS IS ──
// Founder 2026-10-23, beta pass (items 3, 4, 6, 7, 11, 12):
//   3  Followers / Following in the profile header open a searchable modal
//   4  follow alerts reach the bell
//   6  the other-profile Follow pill is brand green, not white
//   7  a profile graphic is a link to that profile
//   11 the profile portfolio widget is overall value only — no 24h/7d/30d
//   12 the portfolio chart is a clean stroke — no gradient wash
//
// ── WHAT THIS GATE PINS ──
//   §A  executed: the in-list search rule (matchQuery) the follow routes
//       apply to fixture rows and mirror as a Prisma filter; both routes
//       read ?q=, filter the relation, and the header opens FollowListModal
//       from the tiles while the hrefs survive for new tabs
//   §B  (item 4) every path that creates a Follow row rings the bell, and
//       the bell write is awaited so a serverless freeze cannot drop it
//   §C  (item 6) the Follow pills are green
//   §D  (item 7) the avatar primitives link when they are given a handle;
//       the surfaces the founder named pass one
//   §E  (items 11, 12) the portfolio widget has no range toggles and no
//       gradient fill
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:profile-pass

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { matchQuery } from "../src/lib/profile/followSearch";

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

// ─────────────────────────────────────────────────────────────────────────
section("§A  Item 3 — follow lists as a searchable modal");
{
  const rows = [
    { username: "carol", displayName: "Carol" },
    { username: "bob", displayName: null },
    { username: "mrs0xg", displayName: "Mrs ØxG" },
  ];
  check("matchQuery: empty query returns every row", matchQuery(rows, "  ").length === 3);
  check("matchQuery: case-insensitive substring on the handle", matchQuery(rows, "AR").map((r) => r.username).join() === "carol");
  check("matchQuery: …or on the display name, null-safe", matchQuery(rows, "mrs ø").map((r) => r.username).join() === "mrs0xg" && matchQuery(rows, "bo").map((r) => r.username).join() === "bob");
  check("matchQuery: no match → []", matchQuery(rows, "zzz").length === 0);

  for (const [kind, rel] of [["followers", "follower"], ["following", "following"]] as const) {
    const r = read(`src/app/api/users/[username]/${kind}/route.ts`);
    check(`${kind} route reads ?q= (trimmed, capped at 60) and filters the ${rel} relation on handle OR display name, insensitive`,
      /const q = \(url\.searchParams\.get\("q"\) \?\? ""\)\.trim\(\)\.slice\(0, 60\);/.test(r) &&
        /username: \{ contains: q, mode: "insensitive" as const \}/.test(r) && /displayName: \{ contains: q, mode: "insensitive" as const \}/.test(r) &&
        new RegExp(`\\.\\.\\.\\(q \\? \\{ ${rel}: nameFilter \\} : \\{\\}\\)`).test(r));
    check(`${kind} route applies the same rule to fixture rows (both demo branches)`, (r.match(/matchQuery\(demoFollowRows\(/g) ?? []).length === 2);
  }

  const modal = read("src/components/profile/FollowListModal.tsx");
  check("FollowListModal: portal + overlay, a debounced search box, UserList in its modal variant with ?q= on the endpoint",
    /createPortal\(/.test(modal) && /setTimeout\(\(\) => setDebounced\(q\.trim\(\)\), 200\)/.test(modal) &&
      /debounced \? `&q=\$\{encodeURIComponent\(debounced\)\}` : ""/.test(modal) && /<UserList endpoint=\{endpoint\} emptyText=\{emptyText\} variant="modal" \/>/.test(modal));
  check("…with an honest empty state for a query and for an empty list", /No one here matches/.test(modal) && /No followers yet\./.test(modal) && /Not following anyone yet\./.test(modal));

  const ul = read("src/components/users/UserList.tsx");
  check("UserList keeps one implementation: the modal variant only changes gutters", /variant\?: "page" \| "modal";/.test(ul) && /variant === "modal" \? undefined : "-mx-4"/.test(ul));

  const h = read("src/app/(app)/profile/[username]/ProfileHeader.tsx");
  check("the Following and Followers tiles open the modal; plain click only (modifier clicks keep the href)",
    /label="Following"\s*onOpen=\{\(\) => setFollowList\("following"\)\}/.test(h) && /label="Followers"\s*onOpen=\{\(\) => setFollowList\("followers"\)\}/.test(h) &&
      /if \(e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey \|\| e\.button !== 0\) return;/.test(h));
  check("the 'Followed by …' row opens the followers modal too", /setFollowList\("followers"\);\s*\}\}\s*className="mt-3 flex items-center gap-2 text-xs text-ink-300 hover:underline"/.test(h));
  check("the modal mounts for every viewer (outside the owner-only block) with the live follower count", /\{followList && \(\s*<FollowListModal[\s\S]*?count=\{followList === "followers" \? followersCount : user\.followingCount\}/.test(h) && !/\{isOwner && \(\s*\{followList/.test(h));
  check("the tiles keep their hrefs (middle-click / new tab still lands on the page)", /href=\{`\/profile\/\$\{user\.username\}\/following`\}/.test(h) && /href=\{`\/profile\/\$\{user\.username\}\/followers`\}/.test(h));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Item 4 — every Follow-row path rings the bell, awaited");
{
  const follow = read("src/app/api/users/[username]/follow/route.ts");
  check("the follow route AWAITS createNotification (no fire-and-forget on a serverless runtime) and never fails the follow on a bell error",
    /if \(!existing\) \{\s*try \{\s*await createNotification\(\{\s*recipientId: target\.id,\s*actorId: me\.id,\s*type: "NEW_FOLLOWER",\s*\}\);/.test(follow) && !/createNotification\(\{[^}]*\}\)\.catch\(\(\) => \{\}\)/.test(follow));
  const boot = read("src/app/api/me/bootstrap/route.ts");
  check("the founder auto-follow rings the founder's bell on the FIRST follow only (existence read before the upsert, bell awaited)",
    /const already = await prisma\.follow\.findUnique\(/.test(boot) && /if \(!already\) \{\s*await createNotification\(\{\s*recipientId: founder\.id,\s*actorId: user\.id,\s*type: "NEW_FOLLOWER",/.test(boot));
  const writers = ["src/app/api/users/[username]/follow/route.ts", "src/app/api/me/bootstrap/route.ts"];
  const allSrc = require("node:child_process").execSync("grep -rl 'prisma.follow.upsert\\|prisma.follow.create' src", { cwd: ROOT }).toString().trim().split("\n").sort();
  check("those two are the only Follow-row writers (a third would need its own bell)", allSrc.join(",") === writers.sort().join(","), allSrc.join(", "));
  const n = read("src/lib/notifications.ts");
  check("NEW_FOLLOWER still honours the recipient's notifNewFollower preference inside the one funnel", /NEW_FOLLOWER: "notifNewFollower"/.test(n) && /prisma\.notification\.create\(/.test(n));
  const row = read("src/components/notifications/NotificationRow.tsx");
  check("the bell renders NEW_FOLLOWER as 'started following you.' linking to the actor's profile", /case "NEW_FOLLOWER"/.test(row) && /started following you\./.test(row));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  Item 6 — the Follow pill is brand green");
{
  const h = read("src/app/(app)/profile/[username]/ProfileHeader.tsx");
  check("ProfileHeader's not-following pill: bg-green-400 (#4ade80) on black, no white", /"border-transparent bg-green-400 text-black hover:bg-green-300 disabled:opacity-60"/.test(h) && !/bg-white text-black hover:bg-ink-200/.test(h));
  const ul = read("src/components/users/UserList.tsx");
  check("UserList's Follow pill matches (the follow modals and the /followers pages)", /"bg-green-400 text-black hover:bg-green-300"/.test(ul) && !/bg-white text-black/.test(ul));
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  Item 7 — a profile graphic is a link to that profile");
{
  const av = read("src/components/ui/Avatar.tsx");
  check("Avatar takes profileHandle and wraps the tile in a Link that stops propagation (so a clickable parent keeps its own tap)",
    /profileHandle\?: string \| null;/.test(av) && /if \(!profileHandle\) return tile;/.test(av) && /href=\{`\/profile\/\$\{profileHandle\}`\}\s*onClick=\{\(e\) => e\.stopPropagation\(\)\}/.test(av));
  const aa = read("src/components/ui/AuthorAvatar.tsx");
  check("AuthorAvatar passes the handle only when asked (linkToProfile) and only for humans (Max's orb path is untouched)",
    /linkToProfile = false,/.test(aa) && /profileHandle=\{linkToProfile && user\.username \? user\.username : null\}/.test(aa) && /if \(isMaxAI\(user\)\) \{[\s\S]*?<MaxAvatar/.test(aa));
  const pc = read("src/components/post/PostCard.tsx");
  check("PostCard: the quoted post's author graphic links (the quote frame is a div, not an anchor)", /src=\{post\.author\.avatarUrl\}\s*alt=\{post\.author\.username\}\s*size=\{32\}\s*profileHandle=\{post\.author\.username\}/.test(pc));
  check("…and the main author's avatar is still a Link (unchanged)", /<Link href=\{`\/profile\/\$\{post\.author\.username\}`\}[\s\S]{0,200}<Avatar/.test(pc) || /href=\{`\/profile\/\$\{post\.author\.username\}`\}/.test(pc));
  const hl = read("src/components/launchpad/HoldersList.tsx");
  check("HoldersList: a REAL handle links; a cast handle (hideWallets) stays a plain image", /\{h\.username \? \(\s*<Link\s*href=\{`\/profile\/\$\{h\.username\}`\}/.test(hl) && /\) : \(\s*<img/.test(hl));
  const tv = read("src/components/launchpad/tradeViewV2/TradeViewV2.tsx");
  check("the creator hover card's avatar links on the same gate as its @handle (an unresolved wallet stays plain)", /\{p\.handleIsResolved === false \? \(\s*<Tv2Img[\s\S]*?\) : \(\s*<a\s*href=\{`\/profile\/\$\{p\.handle\}`\}/.test(tv));
  check("no nested anchors: the DM inbox rows (already Links) do not pass profileHandle", !/profileHandle/.test(read("src/components/messages/ConversationList.tsx")));
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  Items 11 + 12 — overall value only, a clean stroke");
{
  const p = read("src/components/profile/ProfilePortfolioBox.tsx");
  check("no range toggles: no useState, no RANGES tab list, no 24H/7D/30D buttons", !/useState/.test(p) && !/const RANGES/.test(p) && !/"24H"|"7D"|"30D"/.test(p) && !/setRange/.test(p));
  check("the headline delta is the whole-life move (value − invested) labelled 'all time'", /const overallChangeUsd = portfolio\.valueUsd - portfolio\.investedUsd;/.test(p) && /signedUsd\(overallChangeUsd\)/.test(p) && /all time/.test(p));
  check("the chart draws the widest series on offer as the overall picture", /OVERALL_RANGE: PortfolioRange = "30d"/.test(p) && /portfolio\.ranges\[OVERALL_RANGE\]/.test(p));
  check("no gradient wash: no linearGradient, no useId, no area path, one stroke path with fill=none", !/linearGradient/.test(p) && !/useId/.test(p) && !/area/.test(p) && (p.match(/<path/g) ?? []).length === 1 && /fill="none"/.test(p));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
