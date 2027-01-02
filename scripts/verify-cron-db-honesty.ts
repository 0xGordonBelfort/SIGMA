/**
 * verify-cron-db-honesty.ts — a cron that cannot reach the database MUST NOT
 * answer 2xx.
 *
 * ── THE BUG THIS EXISTS TO CATCH ────────────────────────────────────────────
 * /api/creator-subs/cron/renewals used to branch on creatorSubsMigrated(),
 * which wraps pgTableExists(), which returns `false` on ANY error:
 *
 *     .catch(() => { cache.delete(table); return false; })
 *
 * So "database unreachable" and "table absent" produced an identical boolean,
 * and the route answered `200 {skipped:"NOT_MIGRATED"}`. During the
 * 2026-09-13..16 outage it did that ~60x/hour for two days while every sibling
 * cron returned 500. Status-code monitoring read it as healthy the entire time,
 * which is why a two-day outage generated zero alerts.
 *
 * The 500s were the honest ones. This gate keeps it that way.
 *
 * ── AND THE POST-DEPLOY CHECK (§5, 2026-11-27) ──────────────────────────────
 * The same failure one level up. From 2026-11-25 17:12Z production's
 * DATABASE_URL was not a postgresql:// URL, every DB-backed route threw for
 * about 48 hours, and `curl /api/build-info` (the post-deploy check) kept
 * answering healthy because nothing in it touched the database. build-info
 * now carries `db`. §5 drives src/lib/dbHealth.ts against a dead database, a
 * malformed URL and a hung query. The module is pure, so no route is invoked
 * and no real database is contacted. It then checks the route's source: every
 * old field still there, the probe built once at module scope, the IP rate
 * limit ahead of it, and the admin lookup bounded too.
 *
 * ── WHAT IT PROVES, AND HOW ─────────────────────────────────────────────────
 * The chain has three links, each checked separately so a failure names the
 * link that broke:
 *
 *   1. BEHAVIOURAL — a query against an unreachable database THROWS. It does
 *      not resolve empty. This is the premise the whole fix rests on, and it is
 *      verified against a real PrismaClient pointed at a dead local port, so no
 *      real database is contacted and nothing is written.
 *   2. SOURCE — pgTableExistsStrict() does not swallow that throw.
 *   3. SOURCE — the cron catches it and returns 500, and no longer routes the
 *      DB-liveness decision through the swallowing probe.
 *
 * Links 2 and 3 are source assertions rather than live HTTP calls deliberately:
 * the route is auth-gated behind SIGMA_INTERNAL_TOKEN/CRON_SECRET, and invoking
 * it for real would run settleEndedAuctions-style work against production.
 *
 * READ-ONLY. Contacts no real database, writes nothing, deploys nothing.
 *
 *   npx tsx scripts/verify-cron-db-honesty.ts
 * Exit 0 = all pass, 1 = any failure.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const ROUTE = "src/app/api/creator-subs/cron/renewals/route.ts";
const PROBE = "src/lib/pgProbe.ts";

let pass = 0;
let fail = 0;
const ok = (m: string) => {
  console.log(`  ✓ ${m}`);
  pass++;
};
const bad = (m: string) => {
  console.log(`  ✗ ${m}`);
  fail++;
};
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

async function main() {
  // ── 1. BEHAVIOURAL: an unreachable database throws, it does not resolve ──
  console.log("\n── 1. premise: an unreachable database THROWS ──");
  {
    const { PrismaClient } = await import("@prisma/client");
    // 127.0.0.1:1 is reserved and never listens — connection refused, fast.
    const dead = new PrismaClient({
      datasources: { db: { url: "postgresql://u:p@127.0.0.1:1/none" } },
      log: [],
    });
    let threw = false;
    let resolvedTo: unknown = "<none>";
    try {
      resolvedTo = await dead.$queryRawUnsafe(
        `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = $1) AS "exists"`,
        "CreatorSubSettings"
      );
    } catch {
      threw = true;
    } finally {
      await dead.$disconnect().catch(() => {});
    }
    if (threw) {
      ok("query against an unreachable DB rejects (does not resolve falsy)");
    } else {
      bad(
        `query RESOLVED against an unreachable DB (${JSON.stringify(resolvedTo)}) — ` +
          `the strict probe cannot detect liveness this way`
      );
    }
  }

  // ── 2. SOURCE: the strict probe does not swallow ──
  console.log("\n── 2. pgTableExistsStrict does not swallow ──");
  {
    const src = read(PROBE);
    const m = src.match(
      /export function pgTableExistsStrict[\s\S]*?\n\}/
    );
    if (!m) {
      bad("pgTableExistsStrict not found in " + PROBE);
    } else {
      const body = m[0];
      if (/\.catch\s*\(/.test(body)) {
        bad("pgTableExistsStrict contains a .catch — it swallows again");
      } else {
        ok("pgTableExistsStrict has no .catch");
      }
      if (/cache\.set|cache\.get/.test(body)) {
        bad("pgTableExistsStrict is cached — a stale true would mask an outage");
      } else {
        ok("pgTableExistsStrict is not cached");
      }
    }
    // The legacy probe must KEEP swallowing: the write routes rely on it to
    // degrade to 503 rather than 500 on a fresh environment.
    const legacy = src.match(/export function pgTableExists\(/);
    if (legacy && /cache\.delete\(table\);\s*\n?\s*return false;/.test(src)) {
      ok("legacy pgTableExists still swallows (write routes keep their 503)");
    } else {
      bad("legacy pgTableExists changed shape — check the 4 write-route callers");
    }
  }

  // ── 3. SOURCE: the cron turns that throw into a 500 ──
  console.log("\n── 3. the cron answers 500 when the DB is unreachable ──");
  {
    const src = read(ROUTE);
    // ⚠️ ASSERT AGAINST CODE, NOT PROSE. The route deliberately NAMES the old
    // swallowing helper in a warning comment, so a naive substring test over
    // the raw file reports a live reference that does not exist — this gate
    // failed exactly that way on its first run. Every check below runs against
    // comment-stripped source, which also stops a positive check being
    // satisfied by a comment that merely mentions the right identifier.
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");

    if (/creatorSubsMigrated/.test(code)) {
      bad("route still CALLS creatorSubsMigrated() — the swallowing path");
    } else {
      ok("route no longer routes DB-liveness through the swallowing probe");
    }

    if (/pgTableExistsStrict/.test(code)) {
      ok("route uses pgTableExistsStrict");
    } else {
      bad("route does not use pgTableExistsStrict");
    }

    if (/DB_UNREACHABLE/.test(code) && /status:\s*500/.test(code)) {
      ok("route has a DB_UNREACHABLE branch returning 500");
    } else {
      bad("no DB_UNREACHABLE -> 500 branch found");
    }

    // The failure branch must not be reachable with a 2xx. Catch blocks that
    // return NextResponse.json must carry a non-2xx status.
    const catches = [...code.matchAll(/catch\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/g)];
    let bare2xx = 0;
    for (const c of catches) {
      const blk = c[0];
      if (!/NextResponse\.json/.test(blk)) continue;
      if (!/status:\s*(4|5)\d\d/.test(blk)) bare2xx++;
    }
    if (catches.length === 0) {
      bad("no catch blocks found — the DB failure path cannot be handled");
    } else if (bare2xx === 0) {
      ok(`all ${catches.length} catch block(s) return a non-2xx status`);
    } else {
      bad(`${bare2xx} catch block(s) return JSON with no non-2xx status`);
    }

    // NOT_MIGRATED may still be 200 — but only AFTER a successful probe, i.e.
    // it must sit below the try/catch, not replace it.
    const iStrict = code.indexOf("pgTableExistsStrict");
    const iNotMig = code.indexOf('"NOT_MIGRATED"');
    if (iStrict !== -1 && iNotMig !== -1 && iStrict < iNotMig) {
      ok("NOT_MIGRATED 200 is only reachable after the probe succeeds");
    } else {
      bad("NOT_MIGRATED 200 is not gated behind a successful probe");
    }
  }

  // ── 4. SOURCE: the grind pull stays honest now that it also publishes ──
  // 2026-10-17 (review [2]): /api/grind/cron/pull runs the poll's snapshot
  // step for each MARKETING tag and repairs missing registry rows, and both
  // are wrapped so one campaign's failure cannot cost the other boards. The
  // wrapping must never become the outage-as-200 this gate exists for: the
  // probe stays strict, the handler's catch answers 500, and the pull's OWN
  // database reads and writes — the due list, the boards, the stamps — sit
  // outside every catch that does not rethrow.
  console.log("\n── 4. the grind pull answers 500 when the DB is unreachable ──");
  {
    const code = read("src/app/api/grind/cron/pull/route.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");
    const iStrict = code.indexOf('pgTableExistsStrict("GrindHashtag")');
    const iNotMig = code.indexOf('"NOT_MIGRATED"');
    if (iStrict !== -1 && iNotMig > iStrict) ok("pull: NOT_MIGRATED is only reachable after the strict probe");
    else bad("pull: NOT_MIGRATED is not gated behind pgTableExistsStrict");

    const handler = code.slice(code.indexOf("async function handle("));
    if (/catch \(e\) \{[\s\S]*?"PULL_FAILED"[\s\S]*?status: 500/.test(handler)) ok("pull: the handler's catch answers 500 PULL_FAILED");
    else bad("pull: the handler's catch does not answer 500");

    // The two swallowing catches (the snapshot step, the registry repair)
    // must not enclose the pull's own Prisma work. 2026-10-17 (the follow-up
    // to review [2]): the due list is now two reads — the last-chance tags,
    // then the rest — so both are named, and the repair's span ends where
    // the first of them begins.
    const iDue = code.indexOf("const nextPull = nextGrindPullStart(now);");
    const iRepair = code.indexOf("const repaired: TagSnapshot[] = [];");
    const repairTry = iDue > iRepair && iRepair >= 0 ? code.slice(iRepair, iDue) : "";
    const publishFn = code.slice(code.indexOf("const publishFor = async"), iRepair);
    const own = [
      "prisma.xPostObservation.upsert(",
      "await recomputeBoard(",
      "prisma.grindHashtag.update(",
      "where: { activeUntil: { gt: now, lte: nextPull } }",
      "where: { activeUntil: { gt: nextPull } }",
    ];
    const missing = own.filter((w) => !code.includes(w));
    const enclosed = own.filter((w) => repairTry.includes(w) || publishFn.includes(w));
    if (repairTry.length > 0 && publishFn.length > 0 && missing.length === 0 && enclosed.length === 0) ok("pull: the due list, the observations, the boards and the stamps are outside the swallowing catches");
    else bad(`pull: ${missing.length ? `not found: ${missing.join(", ")}` : enclosed.join(", ") || "the catch blocks"} — the pull's own DB work must sit outside every catch that answers 2xx`);

    // The walk's own catch handles X's failures by name and RETHROWS anything
    // else: an observation upsert against an unreachable database lands in
    // the handler's 500, never in a 2xx "completed" body.
    const walkCatch = code.slice(code.indexOf("} catch (e) {", code.indexOf("for (const seg of plan.segments)")), code.indexOf("const walk = settleGrindWalk("));
    if (/XCreditsDepletedError[\s\S]*status: 503[\s\S]*XRateLimitedError[\s\S]*throw e;\s*\}\s*$/.test(walkCatch)) ok("pull: the walk's catch answers X's failures by name (503 / a named stop) and rethrows everything else to the 500");
    else bad("pull: the walk's catch no longer rethrows what is not an X failure — a DB outage could read as a finished run");

    // 2026-10-18: X refusing ONE tag's search (XRequestRejectedError — any
    // 4xx but 401 / 402 / 429) skips that tag and the run goes on, so one bad
    // tag cannot stall every campaign's pull. That is a catch which does NOT
    // rethrow, so it is held to this gate's rule: it is entered by name and
    // by name only — no condition in the walk's catch reads a status, a
    // message or a code, nor tests a bare Error, which a database error could
    // satisfy — and the skip writes nothing (no board, no stamp, no Prisma
    // call: the tag's state stays as it was), ending in `continue;`.
    const iRej = walkCatch.indexOf("if (e instanceof XRequestRejectedError) {");
    const iThrow = walkCatch.lastIndexOf("throw e;");
    const skip = iRej >= 0 && iThrow > iRej ? walkCatch.slice(iRej, iThrow) : "";
    if (skip && /continue;\s*\}\s*$/.test(skip) && /\bif \(e instanceof XRequestRejectedError\) \{/.test(skip)) ok("pull: a per-tag refusal is caught by name (XRequestRejectedError), right before the rethrow, and the run continues with the next tag");
    else bad("pull: no `if (e instanceof XRequestRejectedError) { … continue; }` just before the walk catch's `throw e;`");
    const writes = [...own, "prisma.", "recomputeBoard("].filter((w) => skip.includes(w));
    if (skip && writes.length === 0) ok("pull: the per-tag skip writes nothing — no observation, board, stamp or other Prisma call inside it");
    else bad(`pull: the per-tag skip ${skip ? `holds ${writes.join(", ")}` : "is missing"} — a swallowing branch must not do the pull's own DB work`);
    // An ALLOWLIST, not a list of bad patterns: every `if` condition in the
    // walk's catch that mentions `e` is exactly `e instanceof X…Error`, joined
    // by `||` — and `e` is never cast or switched on, the ways around it.
    const conds = [...walkCatch.matchAll(/\bif \(/g)].map((m) => {
      let depth = 1;
      let j = m.index! + m[0].length;
      const from = j;
      for (; j < walkCatch.length && depth > 0; j++) depth += walkCatch[j] === "(" ? 1 : walkCatch[j] === ")" ? -1 : 0;
      return walkCatch.slice(from, j - 1).trim();
    });
    const onError = conds.filter((c) => /\be\b/.test(c));
    const sniffing = [
      ...onError.filter((c) => !/^e instanceof X[A-Za-z]+Error( \|\| e instanceof X[A-Za-z]+Error)*$/.test(c)),
      ...(walkCatch.match(/\(e as\b[^)]*\)|\bswitch \([^)]*\be\b/g) ?? []),
    ];
    if (onError.length >= 3 && sniffing.length === 0 && /\bif \(e instanceof XCreditsDepletedError \|\| e instanceof XUnauthorizedError\) \{/.test(walkCatch) && /\bif \(e instanceof XRateLimitedError\) \{/.test(walkCatch)) ok(`pull: every branch of the walk's catch is entered by \`instanceof\` a named X error — no status, message or code sniffing, no cast (${onError.length} condition(s) on the error)`);
    else bad(`pull: the walk's catch decides by ${sniffing.length ? sniffing.join(" / ") : "something other than the named X errors"} — a database error could be swallowed as a tag's refusal`);

    // …and the name means what it says: xSearch throws XRequestRejectedError
    // only for a 4xx, only after 401 / 402 / 429 have taken theirs, and a 5xx
    // still falls through to the plain Error the walk rethrows.
    const xs = read("src/lib/grind/xSearch.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    const callBody = xs.slice(xs.indexOf("async function call<T>("), xs.indexOf("export async function getUsage"));
    const at = (s: string) => callBody.indexOf(s);
    const i4xx = at("if (res.status >= 400 && res.status < 500) {");
    if (
      i4xx > 0 &&
      [at("res.status === 401"), at("res.status === 402"), at("res.status === 429")].every((i) => i > 0 && i < i4xx) &&
      at("throw new XRequestRejectedError(res.status,") > i4xx &&
      at("if (!res.ok) {") > i4xx &&
      (xs.match(/new XRequestRejectedError\(/g) ?? []).length === 1
    ) ok("xSearch: XRequestRejectedError is thrown once, for a 4xx only, after 401 / 402 / 429 — a 5xx stays the plain Error the pull rethrows");
    else bad("xSearch: XRequestRejectedError is not confined to the 4xx after 401 / 402 / 429 — a global or 5xx failure could be skipped as one tag's");

    // The deferred publishes (finished campaigns this run is not the last
    // chance for) go through the swallowing publishFor only — none of the
    // pull's own writes rides inside that phase.
    const deferred = code.slice(code.indexOf("const publishNotReached: string[] = [];"), code.indexOf("return NextResponse.json({\n    ok: true"));
    const inDeferred = own.filter((w) => deferred.includes(w));
    if (deferred.length > 0 && /await publishFor\(t\.tag, t\.mint\)/.test(deferred) && inDeferred.length === 0) ok("pull: the deferred publish phase carries no board, stamp or observation write");
    else bad(`pull: the deferred publish phase ${deferred.length ? `holds ${inDeferred.join(", ")}` : "is missing"}`);
  }

  // ── 5. /api/build-info reads the database, bounded and cached ──
  console.log("\n── 5. /api/build-info cannot read healthy while the DB is down ──");
  {
    const { createDbHealthCheck, DB_PROBE_BOUND_MS, DB_HEALTH_TTL_MS } =
      await import("../src/lib/dbHealth");
    const { PrismaClient } = await import("@prisma/client");
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    if (DB_PROBE_BOUND_MS > 0 && DB_PROBE_BOUND_MS <= 3_000) ok(`a reading is bounded at ${DB_PROBE_BOUND_MS} ms`);
    else bad(`DB_PROBE_BOUND_MS is ${DB_PROBE_BOUND_MS}: a slow database could hold the response past ~3 s`);
    if (DB_HEALTH_TTL_MS >= 15_000 && DB_HEALTH_TTL_MS <= 30_000) ok(`a reading is reused for ${DB_HEALTH_TTL_MS / 1000} s per instance`);
    else bad(`DB_HEALTH_TTL_MS is ${DB_HEALTH_TTL_MS}: outside 15-30 s`);

    // 5a. A dead database reads "error", and the failure is cached: a second
    // request must not probe again, or an outage turns every hit into a query.
    // "malformed" is the 2026-11-25 shape, a value that is not a postgresql://
    // URL (here, one pasted with its .env quotes); Prisma refuses it at the
    // first query.
    for (const [label, url] of [
      ["an unreachable database", "postgresql://u:p@127.0.0.1:1/none"],
      ["a malformed DATABASE_URL", '"postgresql://u:p@127.0.0.1:1/none"'],
    ] as const) {
      const client = new PrismaClient({ datasources: { db: { url } }, log: [] });
      let queries = 0;
      const check = createDbHealthCheck(() => {
        queries++;
        return client.$queryRaw`SELECT 1`;
      });
      const t0 = Date.now();
      const first = await check();
      const took = Date.now() - t0;
      const second = await check();
      await client.$disconnect().catch(() => {});
      if (first === "error") ok(`${label} reads "error" (${took} ms)`);
      else bad(`${label} read ${JSON.stringify(first)} after ${took} ms, expected "error"`);
      if (second === "error" && queries === 1) ok(`${label}: the failed reading is reused, 1 query for 2 requests`);
      else bad(`${label}: the second request read ${JSON.stringify(second)} after ${queries} queries; a failure must be cached too`);
    }

    // 5b. A hung database reads "timeout" AT the bound, concurrent requests
    // share one query, and an unanswered SELECT 1 never gets a second one
    // stacked behind it, even after the TTL. Small bound and TTL keep it fast;
    // the watchdog turns a lost bound into a failure instead of a hung gate.
    {
      let queries = 0;
      const hung = createDbHealthCheck(
        () => {
          queries++;
          return new Promise<never>(() => {});
        },
        { boundMs: 200, ttlMs: 300 }
      );
      const watchdog = <T,>(p: Promise<T>) =>
        Promise.race([p, sleep(2_000).then(() => "<no answer in 2 s>" as const)]);
      const t0 = Date.now();
      const [a, b] = await Promise.all([watchdog(hung()), watchdog(hung())]);
      const took = Date.now() - t0;
      if (a === "timeout" && b === "timeout" && took >= 150 && took < 1_500) ok(`a hung database reads "timeout" at the bound (${took} ms for a 200 ms bound)`);
      else bad(`a hung database read ${a}/${b} after ${took} ms; the bound did not hold`);
      if (queries === 1) ok("two concurrent requests shared one query");
      else bad(`two concurrent requests issued ${queries} queries`);
      await sleep(350);
      const c = await watchdog(hung());
      if (c === "timeout" && queries === 1) ok("past the TTL, an unanswered SELECT 1 is not joined by a second one");
      else bad(`past the TTL the reading was ${c} after ${queries} queries; an unanswered query got company`);
    }

    // 5c. The reading is one word, never the error: a failure whose message
    // carries a credential-shaped URL still reads exactly "error". And a
    // recovery shows up once the TTL lapses.
    {
      let queries = 0;
      const flaky = createDbHealthCheck(
        async () => {
          queries++;
          if (queries === 1) throw new Error("down: postgresql://user:hunter2@db.internal:5432/x");
          return [{ "?column?": 1 }];
        },
        { boundMs: 200, ttlMs: 100 }
      );
      const down = await flaky();
      await sleep(150);
      const up = await flaky();
      if (down === "error" && up === "ok" && queries === 2) ok('a failure reads exactly "error", and the next reading after the TTL recovers to "ok"');
      else bad(`read ${JSON.stringify(down)} then ${JSON.stringify(up)} over ${queries} queries`);
    }

    // 5d. SOURCE: the route. Comment-stripped, as in §3.
    {
      const code = read("src/app/api/build-info/route.ts")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^[ \t]*\/\/.*$/gm, "");
      const body = code.slice(code.indexOf("NextResponse.json("));
      const fields = ["commit", "branch", "message", "env", "deploymentId", "serverBootedAt"];
      const lost = fields.filter((f) => !new RegExp(`\\b${f}:`).test(body));
      if (lost.length === 0 && /\bdb,\s*\}/.test(body)) ok("the body keeps commit, branch, message, env, deploymentId, serverBootedAt and adds db");
      else bad(`the body ${lost.length ? `lost ${lost.join(", ")}` : "does not end with db"}; verification habits read commit`);

      if (/^const dbHealth = createDbHealthCheck\(\(\) => prisma\.\$queryRaw`SELECT 1`\);$/m.test(code)) ok("the probe is SELECT 1 through the shared Prisma client, built once at module scope");
      else bad("no module-scope createDbHealthCheck(() => prisma.$queryRaw`SELECT 1`): per-request construction would defeat the cache");

      const iGate = code.search(/if \(!gate\.ok\) return rateLimited\(gate\.retryAfterMs\);/);
      const iProbe = code.indexOf("dbHealth(),");
      if (/rateLimit\(\s*`build-info:ip:/.test(code) && iGate !== -1 && iProbe > iGate) ok("an IP rate limit answers 429 before the probe runs");
      else bad("no build-info IP rate limit ahead of the probe");

      const lookups = code.match(/getCurrentUser\(\)/g)?.length ?? 0;
      if (lookups === 1 && /within\(isAdminCaller\(\), DB_PROBE_BOUND_MS, false\)/.test(code)) ok("the admin lookup (a User read) is bounded too");
      else bad("getCurrentUser() is reachable outside within(...): a hung database could hold an admin's response");

      if (/"cache-control": "no-store, max-age=0"/.test(code)) ok("still no-store");
      else bad("cache-control no-store is gone; a cached reading defeats the endpoint");
    }
  }

  console.log(`\n${fail === 0 ? "✅" : "❌"} ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("\n❌ gate crashed:", e);
  process.exit(1);
});
