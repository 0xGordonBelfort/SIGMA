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

  console.log(`\n${fail === 0 ? "✅" : "❌"} ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("\n❌ gate crashed:", e);
  process.exit(1);
});
