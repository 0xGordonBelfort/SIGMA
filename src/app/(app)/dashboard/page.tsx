// Creator Dashboard (/dashboard) — the creator's personal management hub for the
// tokens they launched, their liquidity, Big Red Button settings, earnings, and
// other creator tools. Separate from the Founder Dashboard (/admin, admin-gated)
// and the Creator Studio (/studio, content/earnings).
//
// Thin server shell (same shape as /portfolio + /diamonds): resolve the viewer,
// list the tokens they launched (TokenLaunch where createdById = user.id — the one
// real read wired today), map to the view model, and hand it to the client
// DashboardView. Falls back to the demo sample when the creator has no indexed
// launches so the hub is always demonstrable. Earnings + the Big Red pot have no
// consolidated read layer yet (demo, flagged), and the Big Red controls are
// captured-intent only — the program isn't wired to the app. No funds move here.
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { DEMO_MODE } from "@/lib/demoMode";
import { prisma } from "@/lib/prisma";
import { getDashboardDemo } from "@/lib/dashboard/demo";
import type { CreatorLaunchVM, LaunchPhase } from "@/lib/dashboard/types";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { FounderBlacklistSection } from "./FounderBlacklistSection";
import { CreatorRevenueSections } from "./CreatorRevenueSections";
import { bondingProgressPct } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";
import { splitColumn } from "@/lib/launchpad/serialize";

export const dynamic = "force-dynamic";

const LAMPORTS_PER_SOL = 1_000_000_000;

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
      // Token-side contracts (docs/TOKEN_CONTRACTS_SPEC.md §5).
      gold: true,
      goldHourUtc: true,
      bigRedBuybackBps: true,
      quoteAssetKey: true,
      // Its PRESENCE is the Marketing glyph; nothing on the row itself
      // records an allocation.
      marketingCampaign: { select: { id: true } },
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
    // with neither → "Plain"). The split columns are read structurally
    // (serialize.ts splitColumn): they land in prisma/schema.prisma by
    // hand-applied SQL, and this page compiles whichever side lands first.
    // ⚠️ They are NOT in the `select` above yet — add `teamBps: true,
    // devBps: true, holdersBps: true` there once the Prisma client knows the
    // columns, or this page reads every launch as legacy.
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
    },
    bigRed: {
      enabled: row.bigRedButton,
      // The split the creator RECORDED (TokenLaunch.bigRedBuybackBps, bps →
      // percent). This was a hardcoded 50 — "default to an even split as
      // captured intent" — which showed every creator a number nobody chose.
      // null is "not recorded" (Big Red off, or a row from before the column)
      // and the panel renders it as such; the chain's BigRedState.buyback_bps
      // is the authority once configure_big_red has landed.
      buybackPct: row.bigRedBuybackBps != null ? row.bigRedBuybackBps / 100 : null,
      mode: row.bigRedMode === "TARGET_MCAP" ? "TARGET_MCAP" : "MANUAL",
      targetMcapUsd: row.bigRedTargetMcapUsd != null ? Number(row.bigRedTargetMcapUsd) : null,
      // No real pot data source yet.
      potNative: 0,
    },
    goldHourUtc: row.goldHourUtc,
    quoteAssetKey: row.quoteAssetKey,
    // Live pool data (TVL / fee tier / LP) loads client-side via useSigmaDex; the
    // server shell leaves it null and the panel shows the pool view by phase.
    pool: null,
  };
}

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const rows = await loadLaunches(user.id);
  const demo = getDashboardDemo();

  // Real launches when the creator has any; demo sample otherwise so the hub is
  // always demonstrable. Earnings + Big Red pot stay demo (no read layer yet) and
  // are flagged "Preview" in the UI regardless of this flag.
  // A creator with no launches used to get the ENTIRE demo object — so the
  // KPI tiles reported someone else's launches as their own numbers. (The
  // earnings + Big Red pot tiles are labelled "Preview" in the UI; the
  // launches list was not.) Outside demo they now get a truthful empty hub.
  const data =
    rows.length > 0
      ? { ...demo, launches: rows.map(mapLaunch), demo: false }
      : DEMO_MODE
        ? demo
        : { ...demo, launches: [], demo: false };

  // Founder-only handle-reservation tools, appended below the creator hub.
  // Same gate the Founder Dashboard uses (`isAdminUser` — DB isAdmin flag OR
  // FOUNDER_EMAIL, which has no hardcoded fallback by design, so on a
  // deployment that never set it nobody is founder and this simply never
  // renders). Evaluated on the SERVER: a non-founder is never sent the
  // markup at all. The real boundary is still `requireAdmin()` inside
  // /api/admin/blacklist — hiding a section client-side would not be a gate.
  const founder = isAdminUser(user);

  return (
    <>
      <DashboardView data={data} />
      {/* Earnings-over-time, referral performance, subscribers and payouts.
          DEMO_MODE-only by construction (getCreatorRevenueDemo returns null with
          the flag off and the component renders nothing), because none of the
          four has a read layer — see CreatorRevenueSections. */}
      <CreatorRevenueSections />
      {founder ? <FounderBlacklistSection /> : null}
    </>
  );
}
