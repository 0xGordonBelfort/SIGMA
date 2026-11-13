// Which Callout subjects are FIXTURES — the one rule the resolver cron, the
// callout board, the GET /api/callouts feed, the bell (the CALLOUT fan-out
// and its reads), the points board and the profile Call Outs tab share
// (founder 2026-10-19).
//
// A fixture subject is something that only exists in demo content:
//   TOKEN   a mint from the fixture catalog — the FAKE_SIGMA_LAUNCHES mints
//           (what POST /api/callouts backfills its baseline from) plus the
//           demo board cohort (DEMO_MARKET_ROWS and DEMO_PRESALE_ROWS, minted
//           by demoMintForTicker: exactly 44 chars ending "sigma") — listed
//           explicitly, never by shape, since a real ground mint can end in
//           "sigma" too; or an over-length …sigma terminal fixture
//           (isFixtureMint past 44 chars — no real key is that long).
//   MARKET  the demo prediction cohort (`demo-market-…`, demoPredictions.ts)
//           or a demo live-space room (isDemoRoomId). MarketEngagementRow
//           posts a MARKET call with subjectId = market.id for both. Real
//           PredictionMarket and Stream ids are cuids and never carry those
//           prefixes.
// A TOKEN mint that HAS a TokenLaunch row on the active network is real
// whatever its shape: a real row always wins over the catalog. The cron checks
// that against its own batched launch read; fixtureCalloutIds below checks it
// here.
//
// Pure of both switches: no build flag, no viewer. The CALLER decides what a
// fixture subject means for it — the cron prices it on the seeded curve on a
// DEMO_MODE build; the board and the feed drop it for a viewer whose demo
// switch is off.

import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import {
  DEMO_MARKET_ROWS,
  DEMO_PRESALE_ROWS,
  demoMintForTicker,
} from "@/lib/launchpad/demoLaunches";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { DEMO_ROOM_ID_PREFIXES, isDemoRoomId } from "@/lib/streams/demoRoomIds";

/** The demo prediction cohort's market id prefix (demoPredictions.ts toCard). */
const DEMO_MARKET_ID_PREFIX = "demo-market-";

/** The fixture catalog's mints: FAKE_SIGMA_LAUNCHES plus the demo board
 *  cohort, by the same builder the board mints them with (demoRowToLaunch /
 *  demoPresaleRowToLaunch). Built per call (a few dozen entries); a loop
 *  builds it once and passes it to isFixtureCalloutSubject. */
export function fixtureCatalogMints(): Set<string> {
  return new Set([
    ...FAKE_SIGMA_LAUNCHES.map((l) => l.mint),
    ...DEMO_MARKET_ROWS.map((r) => demoMintForTicker(r.ticker)),
    ...DEMO_PRESALE_ROWS.map((r) => demoMintForTicker(`MAX${r.ticker}`)),
  ]);
}

/** Is this call's subject a fixture by its shape? The real-row-wins check for
 *  TOKEN mints is the caller's (see the header). */
export function isFixtureCalloutSubject(
  c: { subjectKind: string; subjectId: string },
  catalog: ReadonlySet<string>
): boolean {
  if (c.subjectKind === "TOKEN") {
    return (
      catalog.has(c.subjectId) ||
      (c.subjectId.length > 44 && isFixtureMint(c.subjectId))
    );
  }
  if (c.subjectKind === "MARKET") {
    return (
      c.subjectId.startsWith(DEMO_MARKET_ID_PREFIX) || isDemoRoomId(c.subjectId)
    );
  }
  return false;
}

/** Ids of every Callout row on a fixture subject — what a read for a viewer
 *  whose demo switch is off leaves out. One candidate read narrowed DB-side to
 *  the shapes a fixture can take (a superset: LIKE treats `_` as a wildcard),
 *  then the exact predicate, then the real-row-wins check. [] when there are
 *  none, so a caller can skip its `notIn` and read exactly as before. */
export async function fixtureCalloutIds(): Promise<string[]> {
  const catalog = fixtureCatalogMints();
  const candidates = await prisma.callout.findMany({
    where: {
      OR: [
        { subjectKind: "TOKEN", subjectId: { in: [...catalog] } },
        { subjectKind: "TOKEN", subjectId: { endsWith: "sigma" } },
        ...[DEMO_MARKET_ID_PREFIX, ...DEMO_ROOM_ID_PREFIXES].map((p) => ({
          subjectKind: "MARKET" as const,
          subjectId: { startsWith: p },
        })),
      ],
    },
    select: { id: true, subjectKind: true, subjectId: true },
  });
  const fixtures = candidates.filter((c) => isFixtureCalloutSubject(c, catalog));
  const mints = Array.from(
    new Set(fixtures.filter((c) => c.subjectKind === "TOKEN").map((c) => c.subjectId))
  );
  const launched = new Set<string>();
  if (mints.length > 0) {
    const rows = await prisma.tokenLaunch.findMany({
      where: { mint: { in: mints }, AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }] },
      select: { mint: true },
    });
    for (const r of rows) launched.add(r.mint);
  }
  return fixtures
    .filter((c) => !(c.subjectKind === "TOKEN" && launched.has(c.subjectId)))
    .map((c) => c.id);
}

/** fixtureCalloutIds behind a 5-minute shared cache, for the hot paths: the
 *  bell (the unread badge polls every 30 s per signed-in tab) and the
 *  per-user points total in lib/points.ts (mini-profile, /api/points/me,
 *  profile page), where a stale list shifts a display total for at most one
 *  window. The ids are real rows and the same for every viewer, so sharing
 *  them is safe; the callout feed and board keep the uncached read, where a
 *  stale list would let a brand-new fixture call through for one window. */
export const cachedFixtureCalloutIds = unstable_cache(fixtureCalloutIds, ["fixture-callout-ids"], {
  revalidate: 300,
});
