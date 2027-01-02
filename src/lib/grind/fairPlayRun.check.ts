// The daily pull with people who connected X: whose posts count, which ones, and
// what X is asked. The route's own GET runs here, on a database and an X made up
// in this file. Nothing leaves the machine.
//
//   npx tsx --tsconfig tsconfig.json src/lib/grind/fairPlayRun.check.ts

import { answerWith } from "../../../scripts/lib/orders/offline";
import "../../../scripts/lib/orders/serverOnly";

process.env.DATABASE_URL = "postgresql://check:check@127.0.0.1:1/none";
process.env.CRON_SECRET = "a-made-up-secret";
process.env.X_BEARER_TOKEN = "a-made-up-bearer";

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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const before = (ms: number) => new Date(Date.now() - ms);

/* ───────────── X, as it is made up ───────────── */

type Where = "here" | "gone" | "private";
type Post = { id: string; by: string; at: Date; tags: string[]; likes: number; where: Where };
type Account = { id: string; since: Date; followers: number; where: Where };
const posts = new Map<string, Post>();
const accounts = new Map<string, Account>();
/** What the lookups answer with instead: a status, or nothing at all. */
let lookups: number | null = null;
let asked: { search: string[]; posts: string[][]; accounts: string[][] } = { search: [], posts: [], accounts: [] };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const missing = (id: string, kind: string, where: Where) => ({
  resource_id: id,
  resource_type: kind,
  title: where === "private" ? "Authorization Error" : "Not Found Error",
  type: `https://api.${where === "private" ? "twitter" : "x"}.com/2/problems/${where === "private" ? "not-authorized-for-resource" : "resource-not-found"}`,
});

answerWith(async (to) => {
  const url = new URL(String(to instanceof Request ? to.url : to));
  if (url.pathname === "/2/usage/tweets") {
    return json(200, { data: { project_cap: "3000000", project_usage: "1000", cap_reset_day: 19, project_id: "check" } });
  }
  if (/^\/2\/tweets\/search\//.test(url.pathname)) {
    const tag = (url.searchParams.get("query") ?? "").split(" ")[0]!.slice(1);
    asked.search.push(tag);
    const since = new Date(url.searchParams.get("start_time") ?? 0);
    const found = [...posts.values()].filter((p) => p.where === "here" && p.tags.includes(tag) && p.at >= since);
    return json(200, {
      data: found.map((p) => ({
        id: p.id,
        author_id: p.by,
        created_at: p.at.toISOString(),
        entities: { hashtags: p.tags.map((t) => ({ tag: t })) },
        public_metrics: { reply_count: 0, impression_count: 0, like_count: p.likes },
      })),
      meta: { result_count: found.length },
    });
  }
  const ids = (url.searchParams.get("ids") ?? "").split(",");
  if (url.pathname === "/2/tweets") {
    asked.posts.push(ids);
    if (lookups !== null) return json(lookups, { title: "made up" });
    const gone = ids.filter((id) => posts.get(id)?.where !== "here");
    return json(200, { data: ids.filter((id) => !gone.includes(id)).map((id) => ({ id })), errors: gone.map((id) => missing(id, "tweet", posts.get(id)?.where ?? "gone")) });
  }
  if (url.pathname === "/2/users") {
    asked.accounts.push(ids);
    if (lookups !== null) return json(lookups, { title: "made up" });
    const gone = ids.filter((id) => accounts.get(id)?.where !== "here");
    return json(200, {
      data: ids.filter((id) => !gone.includes(id)).map((id) => ({ id, created_at: accounts.get(id)!.since.toISOString(), public_metrics: { followers_count: accounts.get(id)!.followers } })),
      errors: gone.map((id) => missing(id, "user", "gone")),
    });
  }
  throw new Error(`nobody answers ${url.pathname}`);
});

/* ───────────── the database, as it is made up ───────────── */

type Seen = { xPostId: string; xAuthorId: string; postedAt: Date; tags: string[]; sigmaTagCount: number; replyCount: number; impressionCount: number; likeCount: number; metricsAt: Date };
type Score = { tag: string; xAuthorId: string; userId: string | null; score: number; postCount: number; computedAt: Date };
type Tag = { id: string; tag: string; mint: string; kind: string; activeFrom: Date; activeUntil: Date; lastPulledAt: Date | null; lastCursor: string | null; firstSeenAt: Date | null };
const seen = new Map<string, Seen>();
const scores = new Map<string, Score>();
const links = new Map<string, { xUserId: string; userId: string; linkedAt: Date }>();
let tags: Tag[] = [];
let databaseDown = false;

const TAG = (tag: string, days = 9): Tag => ({
  id: `id-${tag}`,
  tag,
  mint: `mint-${tag}`,
  kind: "PRESALE",
  activeFrom: before(2 * DAY),
  activeUntil: new Date(Date.now() + days * DAY),
  lastPulledAt: null,
  lastCursor: null,
  firstSeenAt: null,
});

/** A row keeps its own dates: a day later moves each of them once. */
const kept = <T extends object>(row: T): T =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? new Date(v) : v])) as T;

const db = {
  $queryRawUnsafe: async () => [{ exists: true }],
  $transaction: async (writes: (() => void)[]) => writes.forEach((w) => w()),
  marketingCampaign: { findMany: async () => [] },
  grindHashtag: {
    findMany: async (a: { where: { activeUntil?: { gt: Date; lte?: Date } } }) => {
      const w = a.where.activeUntil;
      return w ? tags.filter((t) => t.activeUntil > w.gt && (!w.lte || t.activeUntil <= w.lte)) : [];
    },
    update: async (a: { where: { id: string }; data: Partial<Tag> }) => Object.assign(tags.find((t) => t.id === a.where.id)!, kept(a.data)),
  },
  xPostObservation: {
    upsert: async (a: { where: { xPostId: string }; create: Seen; update: Partial<Seen> }) => {
      const row = seen.get(a.where.xPostId);
      if (row) Object.assign(row, kept(a.update));
      else seen.set(a.where.xPostId, kept(a.create));
    },
    findMany: async (a: { where: { tags: { has: string } } }) => [...seen.values()].filter((r) => r.tags.includes(a.where.tags.has)).map((r) => ({ ...r })),
    updateMany: async (a: { where: { xPostId?: { in: string[] } }; data: Partial<Seen> }) => {
      for (const id of a.where.xPostId?.in ?? []) Object.assign(seen.get(id)!, a.data);
      return { count: a.where.xPostId?.in.length ?? 0 };
    },
  },
  xAccountLink: {
    findMany: async (a: { where: { xUserId?: { in: string[] }; userId?: { in: string[] } } }) =>
      [...links.values()].filter((l) => (a.where.xUserId ? a.where.xUserId.in.includes(l.xUserId) : a.where.userId!.in.includes(l.userId))),
  },
  grindScore: {
    findMany: async (a: { where: { tag?: string; xAuthorId?: { in: string[] } } }) => {
      if (databaseDown) throw new Error("the database does not answer");
      return [...scores.values()]
        .filter((s) => s.score > 0 && (a.where.xAuthorId ? a.where.xAuthorId.in.includes(s.xAuthorId) : s.tag === a.where.tag && s.userId !== null))
        .map((s) => ({ ...s, score: { toFixed: () => String(s.score) } }));
    },
    upsert: (a: { create: Score }) => () => void scores.set(`${a.create.tag}:${a.create.xAuthorId}`, kept(a.create)),
  },
};

/** A day goes by: everything there is happened a day earlier. */
function aDayLater(days = 1): void {
  const back = (d: Date | null) => d?.setTime(d.getTime() - days * DAY);
  for (const p of posts.values()) back(p.at);
  for (const a of accounts.values()) back(a.since);
  for (const s of seen.values()) [s.postedAt, s.metricsAt].forEach(back);
  for (const s of scores.values()) back(s.computedAt);
  for (const l of links.values()) back(l.linkedAt);
  for (const t of tags) [t.activeFrom, t.activeUntil, t.lastPulledAt].forEach(back);
}
function nothingYet(...open: Tag[]): void {
  [posts, accounts, seen, scores, links].forEach((m) => m.clear());
  tags = open;
  lookups = null;
}

let next = 1;
const write = (by: string, o: Partial<Post> = {}): Post => {
  const p: Post = { id: String(1_000_000 + next++), by, at: before(HOUR), tags: ["coin"], likes: 9, where: "here", ...o };
  posts.set(p.id, p);
  return p;
};
const join = (id: string, o: Partial<Account> & { linked?: boolean } = {}) => {
  accounts.set(id, { id, since: before((o.since ? 0 : 900) * DAY), followers: 200, where: "here", ...o });
  if (o.linked !== false) links.set(id, { xUserId: id, userId: `user-${id}`, linkedAt: before(2 * DAY) });
};

async function main(): Promise<void> {
  const { prisma } = await import("@/lib/prisma");
  Object.assign(prisma as unknown as Record<string, unknown>, db);
  const route = await import("@/app/api/grind/cron/pull/route");
  const { scorePost } = await import("./scoring");
  const { loadCountedScores } = await import("./counted");
  const { MAX_POSTS_A_DAY } = await import("@/lib/marketing/constants");

  const warn = console.warn;
  const error = console.error;
  type Said = { ok: boolean; error?: string; errors?: string[]; totals?: Record<string, number>; tags?: { tag: string; truncated: boolean }[] };
  const pull = async () => {
    asked = { search: [], posts: [], accounts: [] };
    const lines: string[] = [];
    console.warn = console.error = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
    try {
      const res = await route.GET(new Request("https://check.test/api/grind/cron/pull", { headers: { authorization: "Bearer a-made-up-secret" } }));
      return { status: res.status, body: (await res.json()) as Said, lines };
    } finally {
      console.warn = warn;
      console.error = error;
    }
  };
  const of = (who: string, tag = "coin") => scores.get(`${tag}:${who}`);
  const worth = (likes: number, on = 1) => scorePost({ replyCount: 0, impressionCount: 0, likeCount: likes }, on);
  const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;

  // ── the first day ──
  nothingYet(TAG("coin"));
  join("ann");
  join("bob", { since: before(5 * DAY) });
  join("cat", { followers: 3 });
  join("dan", { linked: false, followers: 0 });
  join("eve");
  const anns = [write("ann", { likes: 10 }), write("ann", { likes: 20 })];
  write("bob");
  write("cat");
  write("dan");
  const noon = before(DAY);
  noon.setUTCHours(12, 0, 0, 0);
  for (let i = 0; i < MAX_POSTS_A_DAY + 4; i++) write("eve", { at: new Date(noon.getTime() + i * 60_000), likes: i });
  let r = await pull();
  same("the pull goes through", [r.status, r.body.ok, r.body.errors], [200, true, []]);
  check("an ordinary person's posts all count", near(of("ann")?.score, worth(10) + worth(20)) && of("ann")?.postCount === 2, of("ann"));
  same("an account five days old does not count", [of("bob")?.score, of("bob")?.postCount, of("bob")?.userId], [0, 0, "user-bob"]);
  same("an account with three followers does not count", [of("cat")?.score, of("cat")?.postCount], [0, 0]);
  check("somebody who never connected X scores as always", near(of("dan")?.score, worth(9)) && of("dan")?.userId === null, of("dan"));
  check(
    "one day of one person counts its best posts",
    of("eve")?.postCount === MAX_POSTS_A_DAY && near(of("eve")?.score, Array.from({ length: MAX_POSTS_A_DAY }, (_, i) => worth(i + 4)).reduce((a, b) => a + b, 0)),
    of("eve")
  );
  check("every post it saw is kept", seen.size === posts.size, seen.size);
  same("X is asked about the connected accounts, once", asked.accounts.map((ids) => [...ids].sort()), [["ann", "bob", "cat", "eve"]]);
  same("... and about no post it has just read", asked.posts, []);
  same("the answer says how many did not count", [r.body.totals?.accountsNotCounting, r.body.totals?.accountsWaiting, r.body.totals?.postsGone], [2, 0, 0]);

  // ── the next day: one post deleted, one account older ──
  aDayLater();
  anns[1]!.where = "gone";
  accounts.get("bob")!.since = before(31 * DAY);
  r = await pull();
  check("a post deleted on X stops counting", near(of("ann")?.score, worth(10)) && of("ann")?.postCount === 1, of("ann"));
  same("... and its row stays", [seen.has(anns[1]!.id), seen.get(anns[1]!.id)?.sigmaTagCount, seen.get(anns[1]!.id)?.likeCount], [true, 0, 20]);
  check("an account that is old enough now counts", near(of("bob")?.score, worth(9)), of("bob"));
  same("nobody who passed is asked about again", asked.accounts.map((ids) => [...ids].sort()), [["bob", "cat"]]);
  check("the post the search did not bring is the one asked about", asked.posts.length === 1 && asked.posts[0]!.includes(anns[1]!.id) && !asked.posts[0]!.includes(anns[0]!.id), asked.posts);
  same("the answer says so", r.body.totals?.postsGone, 1);

  // ── later: too old for the search, private for a while, and back ──
  aDayLater(6);
  anns[0]!.where = "private";
  r = await pull();
  same("a post nobody may read any more stops counting", [of("ann")?.score, of("ann")?.postCount, r.body.totals?.postsGone], [0, 0, 1]);
  aDayLater();
  anns[0]!.where = "here";
  r = await pull();
  check("... and counts again when it is back", near(of("ann")?.score, worth(10)) && r.body.totals?.postsBack === 1, [of("ann"), r.body.totals]);

  // ── X does not answer the questions: no coin loses its board for it ──
  aDayLater();
  join("fay");
  write("fay");
  anns[0]!.where = "gone";
  tags[0]!.activeUntil = new Date(Date.now() + 9 * DAY);
  lookups = 503;
  r = await pull();
  same("X failing on a question fails nothing", [r.status, r.body.ok, r.body.tags?.[0]?.truncated], [200, true, false]);
  check("... the stored posts count as they did", near(of("ann")?.score, worth(10)), of("ann"));
  same("... and somebody new waits for the next count", [of("fay")?.score, r.body.totals?.accountsWaiting], [0, 2]);
  check("... which the answer and the log both say", r.body.errors!.some((e) => e.includes("did not answer")) && r.lines.some((l) => l.includes("count from the next run on")), r.body.errors);
  check("the coin is stamped all the same", Date.now() - tags[0]!.lastPulledAt!.getTime() < 60_000);
  aDayLater();
  lookups = null;
  await pull();
  check("the day after, they count", near(of("fay")?.score, worth(9)) && of("ann")?.score === 0, [of("fay"), of("ann")]);

  // ── X refuses the question for good: nobody is held to it ──
  aDayLater();
  join("gil");
  write("gil");
  lookups = 403;
  r = await pull();
  check("X refusing the question holds nobody back", r.status === 200 && near(of("gil")?.score, worth(9)), of("gil"));
  same("... and it is asked once", asked.accounts.length + asked.posts.length, 1);

  // ── the lookups stay within their number ──
  nothingYet(TAG("coin"));
  for (let who = 0; who < 90; who++) {
    join(`p${who}`);
    for (let i = 0; i < 8; i++) write(`p${who}`, { at: before(DAY + i * HOUR) });
  }
  await pull();
  check("720 posts are read by the search", seen.size === 720 && asked.posts.length === 0, seen.size);
  aDayLater(5);
  await pull();
  check("never more than five requests a coin, a hundred posts in each", asked.posts.length > 0 && asked.posts.length <= 5 && asked.posts.every((ids) => ids.length <= 100), asked.posts.map((ids) => ids.length));
  // (Which of them on which day: fairPlay.check.ts.)
  same("... and no post twice", new Set(asked.posts.flat()).size, asked.posts.flat().length);

  // ── a post on two coins ──
  nothingYet(TAG("coin"), TAG("other", 8), TAG("closed", 7));
  join("ann");
  const both = write("ann", { tags: ["coin", "other", "closed"], likes: 30 });
  await pull();
  check("a post on three open coins gives each a third", near(of("ann")?.score, worth(30, 3)) && near(of("ann", "other")?.score, worth(30, 3)), of("ann"));
  aDayLater();
  tags = tags.filter((t) => t.tag !== "closed");
  both.where = "gone";
  await pull();
  same("deleted, it counts on neither open coin", [of("ann")?.score, of("ann", "other")?.score], [0, 0]);
  check("... and a closed coin's board stays as it was paid", near(of("ann", "closed")?.score, worth(30, 3)), of("ann", "closed"));
  check("... asked about once", asked.posts.length === 1, asked.posts);

  // ── our own database failing is never taken for X ──
  databaseDown = true;
  r = await pull();
  same("a database failure is still the run's failure", [r.status, r.body.error], [500, "PULL_FAILED"]);
  databaseDown = false;

  // ── who shares a pool ──
  nothingYet(TAG("coin"));
  join("ann");
  join("hal");
  write("ann");
  write("hal");
  await pull();
  same("everybody counted since they connected", (await loadCountedScores("coin")).map((s) => s.userId).sort(), ["user-ann", "user-hal"]);
  links.get("hal")!.linkedAt = new Date(Date.now() + HOUR);
  same("somebody who connected after the count: from the next one", (await loadCountedScores("coin")).map((s) => s.userId), ["user-ann"]);

  // ── a run that read nothing says so ──
  nothingYet(TAG("coin"));
  r = await pull();
  check("nothing read: a line in the log", r.status === 200 && r.lines.some((l) => l.includes("0 posts read across 1 tag(s): #coin")), r.lines);
}

main()
  .catch((e) => {
    failed++;
    console.log("FAIL the check stopped in the middle:", e);
  })
  .finally(() => {
    console.log(`${passed} ok, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
