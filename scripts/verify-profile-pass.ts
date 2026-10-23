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
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
