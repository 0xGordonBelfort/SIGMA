// What a Pre-Launch board says, in words and figures, and the board the Demo switch shows:
// every share on it is the claim's own.
//
//   npx tsx --tsconfig tsconfig.json src/lib/marketing/boardRows.check.ts

import { demoGrindProjects } from "@/lib/grind/demo";
import { demoPreLaunchBoard } from "@/lib/grind/demoBoard";
import { CAP_PCT, COUNT_RULES, WHAT_COUNTS, byPoints, drewWords, matchesLeaderboardQuery, pointsWords, shapeLeaderboard, shareWords, shortly, tickerWords, updatedWords, type RankedRow } from "./boardRows";
import { MAX_POSTS_A_DAY, MIN_ACCOUNT_AGE_DAYS, MIN_ACCOUNT_FOLLOWERS } from "./constants";
import { toMillipoints } from "./scoring";
import { entitlementOf, poolShares, reservedFor } from "./share";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};
const same = (what: string, got: unknown, want: unknown) => check(what, JSON.stringify(got) === JSON.stringify(want), { got, want });

// ── figures in words ──
same("what the posts drew", drewWords({ postCount: 12, likes: 340, comments: 41 }), "12 posts \u00b7 340 likes \u00b7 41 comments");
same("one of each", drewWords({ postCount: 1, likes: 1, comments: 1 }), "1 post \u00b7 1 like \u00b7 1 comment");
same("none of them", drewWords({ postCount: 1, likes: 0, comments: 0 }), "1 post \u00b7 0 likes \u00b7 0 comments");
same("many of them", drewWords({ postCount: 56, likes: 32_600, comments: 1_970 }), "56 posts \u00b7 32.6K likes \u00b7 2K comments");
same("points are whole", pointsWords(1_600.6), "1,601");
same("a large figure", shortly(1_640_000), "1.6M");
same("a short ticker stands whole", tickerWords("SIGMAXYZ"), "SIGMAXYZ");
same("a long one is cut", tickerWords("DEPARTMENT"), "DEPART\u2026");

const coin = { ticker: "ORB", allocationBps: 2_000 };
const pool = reservedFor(coin.allocationBps);
const shareAt = (points: bigint, of: bigint) => shareWords(entitlementOf(pool, points, of, 500)?.toString(), coin);
same("3% of the points is 3% of the pool", shareAt(3n, 100n), { coins: "6M ORB", part: "3%" });
same("half of the points is 5% of the pool", shareAt(1n, 2n), { coins: "10M ORB", part: "5%" });
same("exactly 5%", shareAt(5n, 100n), { coins: "10M ORB", part: "5%" });
same("a third of a percent", shareAt(1n, 300n), { coins: "666.7K ORB", part: "0.33%" });
same("hardly anything", shareAt(1n, 1_000_000n), { coins: "200 ORB", part: "<0.01%" });
same("no share", shareWords(null, coin), null);
same("no share told", shareWords(undefined, coin), null);
same("all coins together have none", shareWords("6000000", null), null);

const NOW = Date.parse("2027-01-01T12:00:00Z");
const ago = (ms: number) => updatedWords(new Date(NOW - ms).toISOString(), NOW);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
same("never counted", updatedWords(null, NOW), null);
same("this minute", ago(30_000), "Updated just now");
same("a clock that is behind", ago(-5 * MINUTE), "Updated just now");
same("minutes", ago(59 * MINUTE), "Updated 59m ago");
same("hours", ago(60 * MINUTE), "Updated 1h ago");
same("nearly a day", ago(DAY - 1), "Updated 23h ago");
same("days", ago(DAY), "Updated 1d ago");
same("the date, later", ago(40 * DAY), "Updated Nov 22");

// ── the rules, as they are said ──
same("what counts the most, first", [...WHAT_COUNTS], ["Posts", "Comments", "Views", "Likes"]);
const rules = COUNT_RULES.join(" ");
for (const n of [`${MAX_POSTS_A_DAY} best posts`, `${MIN_ACCOUNT_AGE_DAYS} days old`, `${MIN_ACCOUNT_FOLLOWERS} followers`, `${CAP_PCT}% of the pool`]) check(`the rules say "${n}"`, rules.includes(n), rules);
same("the limit of a wallet", CAP_PCT, 5);

// ── who is found ──
const person = { username: "tobimakes", xHandle: "TobiOnX", displayName: "Tobi Adeyemi" };
for (const q of ["", "  ", "tob", "@tobi", "TOBIM", "tobionx", "adey", "tobi ade"]) check(`"${q}" finds them`, matchesLeaderboardQuery(person, q));
for (const q of ["makes", "onx", "eyemi", "kira"]) check(`"${q}" does not`, !matchesLeaderboardQuery(person, q));
check("somebody without a handle or a name", matchesLeaderboardQuery({ username: "a", xHandle: null, displayName: null }, "a") && !matchesLeaderboardQuery({ username: "a", xHandle: null, displayName: null }, "n"));

// ── places ──
const row = (username: string, points: number): RankedRow => ({ userId: `id-${username}`, username, displayName: null, avatarUrl: null, xHandle: null, points, postCount: 1, likes: 0, comments: 0, views: null });
const five = [row("eve", 10), row("dan", 20), row("cat", 40), row("bob", 40), row("amy", 90)].sort(byPoints);
same("most points first, two alike by name", five.map((r) => r.username), ["amy", "bob", "cat", "dan", "eve"]);
const shaped = shapeLeaderboard(five, { limit: 2, viewerUserId: "id-eve", shareOf: (id) => (id === "id-bob" ? null : "7") });
same("as many as were asked for", shaped.rows.map((r) => [r.username, r.rank, r.share]), [["amy", 1, "7"], ["bob", 2, null]]);
same("the reader, though they stand under them", shaped.me && [shaped.me.rank, shaped.me.points, shaped.me.share], [5, 10, "7"]);
same("how many there are", shaped.total, 5);
const looked = shapeLeaderboard(five, { limit: 50, q: "dan", viewerUserId: "id-eve" });
same("a search leaves everybody their place", [looked.rows.map((r) => r.rank), looked.total, looked.me?.rank], [[4], 5, 5]);
same("a board without shares has none", looked.rows[0]?.share, null);
same("somebody who is not on it", shapeLeaderboard(five, { limit: 50, viewerUserId: "nobody" }).me, null);

// ── the board of the Demo switch ──
const me = { id: "me", username: "reader", displayName: "Reader", avatarUrl: null };
const board = (hashtag: string | null | undefined, o: { me?: typeof me | null; q?: string; limit?: 10 | 50 } = {}) =>
  demoPreLaunchBoard(true, { me: o.me === undefined ? me : o.me, hashtag, q: o.q ?? "", limit: o.limit ?? 50, now: NOW });
same("nothing with the switch off", demoPreLaunchBoard(false, { me, hashtag: undefined, q: "", limit: 50, now: NOW }), null);
const projects = demoGrindProjects(true);
check("coins to pick from", projects.length > 1, projects.length);
same("as on /communities, in its order", board(undefined)?.open?.map((c) => c.hashtag), projects.map((p) => p.hashtag));
same("it opens on the first", board(undefined)?.hashtag, projects[0]?.hashtag);
same("so does a coin nobody knows", board("nosuchcoin")?.hashtag, projects[0]?.hashtag);
for (const p of projects) {
  const b = board(p.hashtag);
  if (!b?.campaign) {
    check(`${p.name} has a board`, false);
    continue;
  }
  const people = p.board.filter((r) => r.linked);
  check(`${p.name}: whoever is on its card has the same points here`, people.every((r) => b.rows.some((x) => x.username === r.handle && x.points === r.score)));
  check(`${p.name}: nobody from under the card stands above them`, b.rows.slice(0, people.length).every((r) => people.some((x) => x.handle === r.username)));
  check(`${p.name}: most points first`, b.rows.every((r, i) => r.rank === i + 1 && (i === 0 || b.rows[i - 1]!.points >= r.points)));
  check(`${p.name}: everybody once`, new Set(b.rows.map((r) => r.userId)).size === b.rows.length);
  check(`${p.name}: as many people as it says`, b.total === b.participants && b.total <= Math.max(p.walletsQualified, people.length), [b.total, b.participants, p.walletsQualified]);
  check(`${p.name}: the reader's own line is their row`, b.me !== null && JSON.stringify(b.rows.find((r) => r.userId === me.id)?.share) === JSON.stringify(b.me.share) && b.rows.find((r) => r.userId === me.id)?.rank === b.me.rank);
  // The claim's own sum, over the same people.
  const reserved = reservedFor(p.allocationPct * 100);
  const { byWallet } = poolShares(b.rows.map((r) => ({ wallet: r.userId, points: toMillipoints(r.points) })), { reserved, capBps: 500, held: 0n });
  check(`${p.name}: every share is what the claim pays`, b.rows.every((r) => r.share === byWallet.get(r.userId)?.toString()));
  check(`${p.name}: together no more than the pool`, b.rows.reduce((n, r) => n + BigInt(r.share ?? 0), 0n) <= reserved);
  same(`${p.name}: the pool in coins`, b.campaign.poolTokens, p.allocationPct * 10_000_000);
}
const all = board(null);
check("all of them: nobody twice, and nobody has a share", !!all && all.campaign === undefined && new Set(all.rows.map((r) => r.userId)).size === all.rows.length && all.rows.every((r) => r.share === null) && all.me?.share === null);
const each = projects.map((p) => board(p.hashtag)?.me);
check("and everybody has what they have on each", !!all?.me && Math.abs(all.me.points - each.reduce((n, m) => n + (m?.points ?? 0), 0)) < 0.01 && all.me.postCount === each.reduce((n, m) => n + (m?.postCount ?? 0), 0), all?.me);
check("somebody who is not signed in", board(undefined, { me: null })?.me === null && board(undefined, { me: null })?.viewer === null && board(undefined, { me: null })?.x === undefined);
check("counted before now, within a day", ((at) => at <= NOW && NOW - at < DAY)(Date.parse(board(undefined)?.pull.at ?? "")));

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
