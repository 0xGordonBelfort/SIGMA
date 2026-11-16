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
import { displayableBuybackBps } from "@/lib/feeSharing/constants";
import { prisma } from "@/lib/prisma";
import { getDashboardDemo } from "@/lib/dashboard/demo";
import type { CreatorLaunchVM, DashboardData, LaunchPhase } from "@/lib/dashboard/types";
import { bondingProgressPct } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";
import { splitColumn, zeroCapGrantColumn } from "@/lib/launchpad/serialize";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";

/** Deterministic avatar tint from the mint, so a launch keeps a stable colour. */
function tintFromMint(mint: string): string {
  let h = 0;
  for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) >>> 0;
  const palette = ["59,109,17", "24,95,165", "153,53,86", "186,117,23", "83,74,183"];
  return palette[h % palette.length];
}

type LaunchRow = Awaited<ReturnType<typeof loadLaunches>>[number];

function loadLaunches(userId: string) {
  // A creator's hub lists their Robinhood launches too — but only the ones on
  // the ACTIVE network (src/lib/launchpad/evmNetwork.ts); beta's testnet rows
  // share this table with production. The fragment is `as const` and Prisma's
  // OR wants a mutable array, hence the copy of its tuple.
  return prisma.tokenLaunch.findMany({
    where: {
      createdById: userId,
      status: { not: "FAILED" },
      AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }],
    },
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
      tokenizedAgent: true,
      bigRedButton: true,
      bigRedMode: true,
      bigRedTargetMcapUsd: true,
      // Token-side contracts (docs/TOKEN_CONTRACTS_SPEC.md §5; the fee-split
      // pivot, docs/fee-split-pivot-2026-10-11.md §6.7).
      gold: true,
      goldHourUtc: true,
      bigRedBuybackBps: true,
      quoteAssetKey: true,
      // The locked split (prisma/sql/2026-10-11-fee-split.sql). NULL on a
      // pre-pivot row — the legacy reading, never a default of zeros.
      // ⚠️ The live database learns these columns from that hand-applied SQL;
      // deploy this tree before applying it and this whole query fails.
      teamBps: true,
      devBps: true,
      holdersBps: true,
      // Zero Capital (prisma/sql/2026-11-06-zero-capital.sql). Selected for
      // the dashboard's Zero Capital card and so the read-back can withhold
      // Big Red arming on a launch whose composer card said it never combines.
      // ⚠️ Same deploy-order rule as the split columns: the SQL file is a
      // hard pre-step of the deploy — and it already is for the terminal
      // board and every token page, which `include` these columns.
      zeroCapGrant: true,
      zeroCapClaimedAt: true,
      // Its PRESENCE is the pre-launch marketing glyph, and its facts head the
      // dashboard's Pre-launch sub-section (founder 2026-10-17; docs/pre-
      // launch-marketing-2026-10-17.md §3.6).
      // ⚠️ PRE-EXISTING COLUMNS ONLY. `mode` and `hashtag` arrive with the
      // hand-applied prisma/sql/2026-10-17-pre-launch-marketing.sql, and one
      // unknown column fails this whole query — /dashboard AND /portfolio
      // would 500 for every creator until the founder applies it. They are
      // read by GET /api/launchpad/[mint]/pre-launch when a sub-section opens,
      // the one route that guards them. Do not add them here.
      marketingCampaign: {
        select: {
          id: true,
          ticker: true,
          allocationBps: true,
          thresholdWallets: true,
          claimWindowSecs: true,
          launchAt: true,
          claimEnd: true,
          status: true,
        },
      },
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
    // RAW facts off the row; the chips call the badge resolver for the one
    // contract glyph (bigRed when armed, else Split when the row carries its
    // split or the legacy gold || goldenHour flag, else none — a legacy row
    // with neither → "Plain"). The split columns are selected above and read
    // through serialize.ts splitColumn, which maps a NULL (pre-pivot row) to
    // undefined — the legacy reading. The Big Red tab's Enable gate
    // (legacyGold / devShareIsZero) and the chips' badge resolver both key on
    // these three, so they must stay selected.
    features: {
      degenMode: row.degenMode,
      whitelist: row.whitelistBondingCurve,
      goldenHour: row.goldenHour,
      teamBps: splitColumn(row, "teamBps"),
      devBps: splitColumn(row, "devBps"),
      holdersBps: splitColumn(row, "holdersBps"),
      tokenizedAgent: row.tokenizedAgent,
      bigRed: row.bigRedButton,
      gold: row.gold,
      marketing: row.marketingCampaign != null,
      // null, not undefined: the server fill KNOWS; undefined is the fixtures'.
      zeroCapGrant: zeroCapGrantColumn(row) ?? null,
      zeroCapClaimedAt: row.zeroCapClaimedAt ? row.zeroCapClaimedAt.toISOString() : null,
    },
    bigRed: {
      enabled: row.bigRedButton,
      // The split the creator RECORDED (TokenLaunch.bigRedBuybackBps, bps →
      // percent). This was a hardcoded 50 — "default to an even split as
      // captured intent" — which showed every creator a number nobody chose.
      // null is "not recorded" (Big Red off, or a row from before the column)
      // and the panel renders it as such; the chain's BigRedState.buyback_bps
      // is the authority once configure_big_red has landed.
      // Never the handed-over flag as a percentage (feeSharing/constants.ts).
      buybackPct: ((bps) => (bps != null ? bps / 100 : null))(displayableBuybackBps(row.bigRedBuybackBps)),
      mode: row.bigRedMode === "TARGET_MCAP" ? "TARGET_MCAP" : "MANUAL",
      targetMcapUsd: row.bigRedTargetMcapUsd != null ? Number(row.bigRedTargetMcapUsd) : null,
      // No real pot data source yet.
      potNative: 0,
    },
    goldHourUtc: row.goldHourUtc,
    quoteAssetKey: row.quoteAssetKey,
    // Dates ISO-stringified: a Date crosses the RSC boundary, but the client
    // VM is plain data everywhere else and the sub-section compares against
    // the detail read's ISO strings.
    preLaunch: row.marketingCampaign
      ? {
          campaignId: row.marketingCampaign.id,
          ticker: row.marketingCampaign.ticker,
          allocationBps: row.marketingCampaign.allocationBps,
          thresholdWallets: row.marketingCampaign.thresholdWallets,
          windowSeconds: row.marketingCampaign.claimWindowSecs,
          launchAt: row.marketingCampaign.launchAt?.toISOString() ?? null,
          claimEnd: row.marketingCampaign.claimEnd?.toISOString() ?? null,
          status: row.marketingCampaign.status,
        }
      : null,
    // Live pool data (TVL / fee tier / LP) loads client-side via useSigmaDex; the
    // server shell leaves it null and the panel shows the pool view by phase.
    pool: null,
  };
}

/** The creator hub's view model for one user.
 *
 *  Real launches when the creator has any; the demo sample otherwise, but only
 *  under the viewer's demo switch (`demo`, from getDemoMode()). Earnings have no
 *  read layer yet: the fixture figure rides along only under the switch (and is
 *  flagged "Preview" in the UI); otherwise they are null, "not tracked".
 *
 *  ⚠️ THE `rows.length > 0` BRANCH IS A TRUTHFULNESS FIX, NOT A STYLE CHOICE. A
 *  creator with no launches used to get the ENTIRE demo object, so the KPI
 *  tiles reported someone else's launches as their own numbers. Outside demo
 *  they now get a truthful empty hub. Do not collapse the three branches. */
export async function loadCreatorHub(userId: string, demo: boolean): Promise<DashboardData> {
  const rows = await loadLaunches(userId);

  if (rows.length > 0) {
    return {
      launches: rows.map(mapLaunch),
      earnings: demo ? getDashboardDemo(true).earnings : null,
      demo: false,
    };
  }
  if (demo) return getDashboardDemo(true);
  return { launches: [], earnings: null, demo: false };
}
