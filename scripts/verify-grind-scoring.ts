// verify-grind-scoring — asserts the grind scoring contract that
// X_AUTHORIZATION_SPEC.md §2 and §6 lock down.
//
// The point of this gate is that the scoring ordering is a PRODUCT decision
// with a counter-intuitive implementation. Someone will eventually look at
// `compress()` and think the log is overcomplicated, or look at the weights
// and "fix" views to outrank comments because the API returns impressions
// most cheaply. Both changes pass typecheck, pass the build, and silently
// invert the anti-gaming intent. This catches that.
//
// It also pins the three worked totals from spec §2.2, so the document and
// the code cannot drift apart without one of them going red.

import {
  GRIND_WEIGHTS,
  compress,
  scorePost,
  aggregate,
  resolveTags,
  breakdown,
} from "../src/lib/grind/scoring";

let passed = 0;
const failures: string[] = [];

function ok(label: string, cond: boolean, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(label + (detail ? ` — ${detail}` : ""));
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function near(a: number, b: number, tol = 0.05) {
  return Math.abs(a - b) <= tol;
}

const HEALTHY = { replyCount: 12, impressionCount: 48_000, likeCount: 540 };
const BOUGHT = { replyCount: 0, impressionCount: 500_000, likeCount: 50 };
const FARM = { replyCount: 200, impressionCount: 500, likeCount: 10 };

console.log("\n── 1. the per-unit weight ordering (spec §2.2, §6.2) ──");
ok(
  "post > reply > view > like",
  GRIND_WEIGHTS.post > GRIND_WEIGHTS.reply &&
    GRIND_WEIGHTS.reply > GRIND_WEIGHTS.view &&
    GRIND_WEIGHTS.view > GRIND_WEIGHTS.like,
  JSON.stringify(GRIND_WEIGHTS)
);

console.log("\n── 2. volume tiers are COMPRESSED, not linear (spec §2) ──");
ok("compress(0) === 0", compress(0) === 0);
ok("compress is sub-linear: a decade adds ~1, not a factor of 10",
  near(compress(100_000) - compress(10_000), 1, 1e-3) &&
    compress(100_000) < 10 * compress(10_000));
ok("compress clamps negatives rather than returning NaN",
  compress(-5) === 0 && !Number.isNaN(compress(-5)));
ok("compress survives Infinity/NaN without poisoning a leaderboard",
  compress(NaN) === 0 && compress(Infinity) === 0);

console.log("\n── 3. THE INVERSION IS FIXED (spec §2 — the whole reason for the log) ──");
const sHealthy = scorePost(HEALTHY, 1);
const sBought = scorePost(BOUGHT, 1);
const sFarm = scorePost(FARM, 1);
ok(
  "10x the views and zero replies scores LOWER than genuine engagement",
  sBought < sHealthy,
  `bought=${sBought.toFixed(2)} healthy=${sHealthy.toFixed(2)}`
);
const viewShare = (GRIND_WEIGHTS.view * compress(HEALTHY.impressionCount)) / sHealthy;
ok(
  "views are a minority of a healthy post's score (raw weights gave 99.7%)",
  viewShare < 0.35,
  `views = ${(viewShare * 100).toFixed(1)}%`
);
const replyShare = (GRIND_WEIGHTS.reply * compress(HEALTHY.replyCount)) / sHealthy;
ok(
  "comments out-weigh views on a healthy post",
  replyShare > viewShare,
  `replies=${(replyShare * 100).toFixed(1)}% views=${(viewShare * 100).toFixed(1)}%`
);

console.log("\n── 4. the worked totals in spec §2.2 still hold ──");
ok("healthy post ≈ 109.6", near(sHealthy, 109.6), sHealthy.toFixed(2));
ok("bought impressions ≈ 80.2", near(sBought, 80.2), sBought.toFixed(2));
ok("reply farm ≈ 133.6", near(sFarm, 133.6), sFarm.toFixed(2));

console.log("\n── 4a. the breakdown sums to the score (it drives the preview board) ──");
for (const [label, m] of [["healthy", HEALTHY], ["bought", BOUGHT], ["farm", FARM]] as const) {
  const b = breakdown(m, 1);
  const sum = b.post + b.replies + b.views + b.likes;
  ok(`${label}: parts sum to scorePost`, near(sum, scorePost(m, 1), 1e-5),
    `${sum.toFixed(4)} vs ${scorePost(m, 1).toFixed(4)}`);
}
{
  const b = breakdown(HEALTHY, 2);
  ok("breakdown honours the even split",
    near(b.post + b.replies + b.views + b.likes, sHealthy / 2, 1e-5));
  ok("a zero divisor breaks down to all zeroes, not NaN",
    Object.values(breakdown(HEALTHY, 0)).every((v) => v === 0));
}

console.log("\n── 5. the even split (spec §6.3) ──");
ok("two tags halve", near(scorePost(HEALTHY, 2), sHealthy / 2, 1e-6));
ok("three tags third", near(scorePost(HEALTHY, 3), sHealthy / 3, 1e-6));
ok(
  "a zero divisor yields 0, never Infinity",
  scorePost(HEALTHY, 0) === 0 && Number.isFinite(scorePost(HEALTHY, 0))
);

console.log("\n── 6. tag resolution counts REGISTERED tags only (spec §6.3) ──");
const registry = new Set(["mycoin", "otherproj"]);
ok(
  "generic hashtags do not dilute",
  resolveTags(["MyCoin", "crypto", "memecoin"], registry).length === 1
);
ok("case-insensitive", resolveTags(["MYCOIN"], registry)[0] === "mycoin");
ok("leading # tolerated", resolveTags(["#mycoin"], registry)[0] === "mycoin");
ok(
  "two registered tags give a divisor of 2",
  resolveTags(["mycoin", "otherproj", "crypto"], registry).length === 2
);
ok("duplicates collapse", resolveTags(["mycoin", "MyCoin"], registry).length === 1);

console.log("\n── 7. aggregation recomputes and ranks (spec §6.5) ──");
const agg = aggregate([
  { xAuthorId: "a", sigmaTagCount: 1, metrics: HEALTHY },
  { xAuthorId: "a", sigmaTagCount: 1, metrics: HEALTHY },
  { xAuthorId: "b", sigmaTagCount: 1, metrics: BOUGHT },
]);
ok("sums per author", agg.find((r) => r.xAuthorId === "a")!.postCount === 2);
ok("ranks descending", agg[0].xAuthorId === "a");
ok(
  "two genuine posts beat one bought-impression post",
  agg[0].score > agg[1].score
);
ok("empty input yields an empty board, not a throw", aggregate([]).length === 0);

console.log(
  failures.length === 0
    ? `\n✅ ${passed} passed, 0 failed\n`
    : `\n❌ ${passed} passed, ${failures.length} failed\n${failures.map((f) => "   • " + f).join("\n")}\n`
);
process.exit(failures.length === 0 ? 0 : 1);
