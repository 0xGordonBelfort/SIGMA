// loadCreatorHub — the creator hub's server read, extracted so MORE THAN ONE
// page can mount it.
//
// WHY THIS FILE EXISTS. All of this used to be ~96 lines of UNEXPORTED helpers
// sitting inside src/app/(app)/dashboard/page.tsx, which exports only `dynamic`
// and the default page component. That is fine while exactly one route renders
// the hub; it becomes a hard blocker the moment a second one does, because a
// Next.js route file is not an importable module in any useful sense — you
// cannot pull `loadLaunches` out of a page without dragging the page with it.
// The founder's 2026-10-09 merge puts the creator hub on /portfolio as well, so
// the read moved here and /dashboard now imports it like everybody else. One
// loader, one set of semantics, no drift between the two surfaces.
//
// ⚠️ SERVER ONLY. This touches prisma. The `import "server-only"` below is not
// decoration: /portfolio's view is a CLIENT component, and the natural mistake
// when wiring the merge is to reach for this from there. Without the guard that
// produces a confusing runtime failure; with it the build fails loud, naming
// this file. (lib/prisma.ts itself carries no such guard — see lib/auth.ts for
// the same reasoning applied to the auth read.)
//
// ⚠️ EVERY Prisma Decimal AND BigInt IS Number()-WRAPPED ON THE WAY OUT. The
// result of this function crosses the RSC boundary as a prop, and neither type
// is serialisable there. The wraps in mapLaunch() are load-bearing, not
// cosmetic — dropping one throws at render with a message that does not name
// the column.
import "server-only";
import { DEMO_MODE } from "@/lib/demoMode";
import { prisma } from "@/lib/prisma";
import { getDashboardDemo } from "@/lib/dashboard/demo";
import type { CreatorLaunchVM, DashboardData, LaunchPhase } from "@/lib/dashboard/types";
import { bondingProgressPct } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";

/** Deterministic avatar tint from the mint, so a launch keeps a stable colour. */
function tintFromMint(mint: string): string {
  let h = 0;
  for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) >>> 0;
  const palette = ["59,109,17", "24,95,165", "153,53,86", "186,117,23", "83,74,183"];
  return palette[h % palette.length];
}

type LaunchRow = Awaited<ReturnType<typeof loadLaunches>>[number];

function loadLaunches(userId: string) {
  return prisma.tokenLaunch.findMany({
    where: { createdById: userId, status: { not: "FAILED" } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      mint: true,
      name: true,
      ticker: true,
      // The real token logo. Nullable by schema — most launches have none.
      imageUrl: true,
      kind: true,
      status: true,
      lastPriceUsd: true,
      marketCapUsd: true,
      volume24hUsd: true,
      change24hPct: true,
      holderCount: true,
      raisedLamports: true,
      chain: true,
      degenMode: true,
      whitelistBondingCurve: true,
      goldenHour: true,
      cashback: true,
      tokenizedAgent: true,
      bigRedButton: true,
      bigRedMode: true,
      bigRedTargetMcapUsd: true,
    },
  });
}

function mapLaunch(row: LaunchRow): CreatorLaunchVM {
  // PENDING is a brief pre-indexer window; only a PUMP_MAX in it is a presale —
  // a PENDING fair launch is just not-yet-confirmed, so read it as on-curve.
  const phase: LaunchPhase =
    row.status === "GRADUATED"
      ? "graduated"
      : row.status === "LIVE"
        ? "live"
        : row.kind === "PUMP_MAX"
          ? "presale"
          : "live";
  // CHAIN-LOCAL. This divided the raw column by 1e9 and compared it to Solana's
  // 85 SOL for every launch, so a Robinhood creator's own dashboard measured
  // their market against the wrong chain's threshold in the wrong chain's unit.
  const chain = toFeeChain(row.chain);
  const pct = bondingProgressPct(chain, row.raisedLamports);
  const graduationPct = phase === "graduated" ? null : pct;

  return {
    mint: row.mint,
    ticker: row.ticker,
    name: row.name,
    colorRgb: tintFromMint(row.mint),
    logoUrl: row.imageUrl,
    phase,
    kind: row.kind === "PUMP_MAX" ? "PUMP_MAX" : "FAIR_LAUNCH",
    priceUsd: row.lastPriceUsd != null ? Number(row.lastPriceUsd) : null,
    marketCapUsd: row.marketCapUsd != null ? Number(row.marketCapUsd) : 0,
    volume24hUsd: row.volume24hUsd != null ? Number(row.volume24hUsd) : 0,
    change24hPct: row.change24hPct != null ? Number(row.change24hPct) : 0,
    holderCount: row.holderCount,
    graduationPct,
    chain,
    features: {
      degenMode: row.degenMode,
      whitelist: row.whitelistBondingCurve,
      goldenHour: row.goldenHour,
      cashback: row.cashback,
      tokenizedAgent: row.tokenizedAgent,
      bigRed: row.bigRedButton,
    },
    bigRed: {
      enabled: row.bigRedButton,
      // No off-chain split field exists yet (the on-chain buyback_bps has no
      // mirror); default to an even split as captured intent.
      buybackPct: 50,
      mode: row.bigRedMode === "TARGET_MCAP" ? "TARGET_MCAP" : "MANUAL",
      targetMcapUsd: row.bigRedTargetMcapUsd != null ? Number(row.bigRedTargetMcapUsd) : null,
      // No real pot data source yet.
      potNative: 0,
    },
    // Live pool data (TVL / fee tier / LP) loads client-side via useSigmaDex; the
    // server shell leaves it null and the panel shows the pool view by phase.
    pool: null,
  };
}

/** The creator hub's view model for one user.
 *
 *  Real launches when the creator has any; the demo sample otherwise so the hub
 *  is always demonstrable under DEMO_MODE. Earnings + the Big Red pot stay demo
 *  either way (no read layer yet) and are flagged "Preview" in the UI
 *  regardless of the flag.
 *
 *  ⚠️ THE `rows.length > 0` BRANCH IS A TRUTHFULNESS FIX, NOT A STYLE CHOICE. A
 *  creator with no launches used to get the ENTIRE demo object, so the KPI
 *  tiles reported someone else's launches as their own numbers. Outside demo
 *  they now get a truthful empty hub. Do not collapse the three branches. */
export async function loadCreatorHub(userId: string): Promise<DashboardData> {
  const rows = await loadLaunches(userId);
  const demo = getDashboardDemo();

  if (rows.length > 0) return { ...demo, launches: rows.map(mapLaunch), demo: false };
  if (DEMO_MODE) return demo;
  return { ...demo, launches: [], demo: false };
}
