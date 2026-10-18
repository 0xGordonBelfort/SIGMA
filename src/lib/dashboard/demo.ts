// Demo fallback for the Creator Dashboard. The launches list CAN be real (the
// server shell queries TokenLaunch where createdById = user.id), but a creator
// with no indexed launches — or a dev DB without rows — falls back to this sample
// so the hub is always demonstrable. Earnings + Big Red pot have no consolidated
// read layer yet, so they are demo here regardless (flagged demo:true).
//
// Deterministic, no randomness — SSR and hydration agree. Mirrors lib/portfolio/demo.
//
// ── TWO SAMPLES, ONE ENTRY POINT ──────────────────────────────────────────
// Same split as lib/portfolio/demo:
//
//   • DEMO_MODE ON  — the creator's launches are CANONICAL cue-card tokens read
//     straight out of FAKE_SIGMA_LAUNCHES (GOAT / MICHI / FWOG live, NEBL / PYR
//     in presale), so a price or market cap here is the same figure the Terminal
//     prints for that ticker, and the tint matches the same ticker's row on
//     /portfolio. Earnings come from lib/portfolio/demoStory — the SAME module
//     the Portfolio's Rewards strip reads, so the two pages cannot disagree
//     about how much this person made.
//   • FLAG OFF       — byte-for-byte the sample this file has always returned.
//
// WHY THESE THREE LIVE TOKENS. GOAT, MICHI and NEBL are the fixture rows that
// already carry `creatorWallet: Dez…B263`, the address FAKE_SIGMA_LAUNCHES
// documents as "a known test address so the Dashboard tab surfaces during
// design review" — i.e. the fixture's own answer to "which tokens does the demo
// creator own?". FWOG and PYR round the set out to a five-row table with both
// phases represented.
import { DEMO_MODE } from "@/lib/demoMode";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { PERSONAS, EXTRA_AUDIENCE } from "@/lib/mock-content";
import {
  CREATOR_SUPER_CHATS_USD,
  CREATOR_PREDICTION_FEES_USD,
  CREATOR_DEX_FEES_USD,
  CREATOR_EARNINGS_30D_USD,
  CREATOR_EARNINGS_SERIES,
  CREATOR_EARNINGS_LIFETIME_USD,
  SUB_PRICE_USD,
  SUB_COUNT,
  SUB_NET_SHARE,
  SUB_GROSS_MONTHLY_USD,
  SUB_NET_MONTHLY_USD,
  REF_SIGNUPS,
  REF_MATRIX_ACTIVE,
  REF_FOUNDER_ACTIVE,
  REF_MATRIX_CUT_USD,
  REF_FOUNDER_CUT_USD,
  REF_MONTHLY_USD,
  REF_LIFETIME_USD,
  REF_VOLUME_TOTAL_SOL,
  REF_VOLUME_UNDER_CAP_SOL,
  REF_VOLUME_EARNED_SOL,
  PAID_OUT_LIFETIME_USD,
} from "@/lib/portfolio/demoStory";
import type {
  DashboardData,
  CreatorLaunchVM,
  CreatorRevenueVM,
  PreLaunchDetailVM,
  PreLaunchMode,
  PreLaunchRowVM,
  ReferredUserVM,
  SubscriberVM,
} from "./types";

export const DEMO_SOL_USD = 152;

/* ══ Canonical launches (DEMO_MODE) ═══════════════════════════════════════ */

/** The creator-side overlay for one canonical launch. Everything the market
 *  already knows — price, market cap, volume, 24h move, holders — is READ from
 *  FAKE_SIGMA_LAUNCHES; only the creator's own settings live here. */
const CREATOR_LAUNCHES: {
  ticker: string;
  colorRgb: string;
  /** SOL on the curve. Fair launches that are trading are at their target.
   *
   *  ⚠️ MUST BE ≤ the fixture row's `graduationSol` (FAKE_SIGMA_LAUNCHES),
   *  which is what canonicalLaunches() divides by. The fair-launch target
   *  migrated 116 → 85 and these figures did not follow, so /dashboard
   *  rendered "Progress to graduation 100%" (the ratio is clamped) over a
   *  literal "116.0 / 85.00 ◎ raised" — under copy saying AMM liquidity
   *  unlocks AT graduation. Pre-sale rows target 1000 and are unaffected. */
  raisedSol: number;
  features: CreatorLaunchVM["features"];
  bigRed: CreatorLaunchVM["bigRed"];
  /** The launch's pre-launch marketing fixture (founder 2026-10-17: the
   *  dashboard's Pre-launch tab) — one per mode so /dashboard-preview shows
   *  each sub-section. Expanded by preLaunchDemoDetail() below. */
  preLaunch?: { mode: PreLaunchMode; allocationBps: number; windowDays: number; ageDays: number };
}[] = [
  {
    ticker: "GOAT",
    colorRgb: "166,124,82",
    raisedSol: 85, // = its graduationSol — "at their target", per the note above
    features: {
      degenMode: false,
      whitelist: false,
      goldenHour: false,
      gold: true,
      tokenizedAgent: true,
      bigRed: true,
    },
    bigRed: {
      enabled: true,
      buybackPct: 60,
      mode: "TARGET_MCAP",
      targetMcapUsd: 1_000_000_000,
      potNative: 42.6,
    },
    // Open — scored wallets, one removal on chain, one staged and unsigned.
    preLaunch: { mode: "OPEN", allocationBps: 500, windowDays: 7, ageDays: 3 },
  },
  {
    ticker: "MICHI",
    colorRgb: "224,168,90",
    raisedSol: 85, // = its graduationSol
    // A pre-pivot Big Red fixture: no split columns (a legacy row), Big Red
    // armed — the resolver wears Big Red. Big Red is the row's story (the pot
    // below); a fixture should not rehearse a launch that cannot exist.
    features: {
      degenMode: true,
      whitelist: false,
      goldenHour: false,
      tokenizedAgent: true,
      bigRed: true,
    },
    bigRed: {
      enabled: true,
      buybackPct: 45,
      mode: "MANUAL",
      targetMcapUsd: null,
      potNative: 18.2,
    },
    // Whitelist — enforced on chain, with two adds and a removal not yet saved.
    preLaunch: { mode: "WHITELIST", allocationBps: 300, windowDays: 14, ageDays: 5 },
  },
  {
    ticker: "FWOG",
    colorRgb: "104,190,116",
    // Same defect as GOAT/MICHI above, one row further down: 98.4 against an
    // 85 target rendered "98.4 / 85.00 ◎ raised" at a clamped 100%.
    raisedSol: 85, // = its graduationSol
    // A pre-pivot Gold fixture: the legacy `gold` flag and no split columns —
    // the resolver reads it as the whole leg to holders (0 / 0 / leg) and
    // wears the Split glyph, which is what that market is on chain.
    features: {
      degenMode: false,
      whitelist: false,
      goldenHour: false,
      gold: true,
      tokenizedAgent: false,
      bigRed: false,
    },
    bigRed: {
      enabled: false,
      buybackPct: 50,
      mode: "MANUAL",
      targetMcapUsd: null,
      potNative: 0,
    },
    // Founder-curated — published once, one wallet has claimed, an edit unpublished.
    preLaunch: { mode: "CURATED", allocationBps: 200, windowDays: 21, ageDays: 2 },
  },
  {
    ticker: "NEBL",
    colorRgb: "129,140,248",
    raisedSol: 924,
    features: {
      degenMode: false,
      whitelist: true,
      goldenHour: false,
      tokenizedAgent: true,
      bigRed: false,
    },
    bigRed: {
      enabled: false,
      buybackPct: 50,
      mode: "MANUAL",
      targetMcapUsd: null,
      potNative: 0,
    },
  },
  {
    ticker: "PYR",
    colorRgb: "239,111,68",
    raisedSol: 342,
    features: {
      degenMode: true,
      whitelist: false,
      goldenHour: false,
      tokenizedAgent: false,
      bigRed: false,
    },
    bigRed: {
      enabled: false,
      buybackPct: 50,
      mode: "MANUAL",
      targetMcapUsd: null,
      potNative: 0,
    },
  },
];

function canonicalLaunches(): CreatorLaunchVM[] {
  return CREATOR_LAUNCHES.flatMap((c) => {
    const row = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === c.ticker);
    if (!row) return [];
    const presale = row.phase === "presale";
    const gradSol = row.graduationSol;
    return [
      {
        mint: row.mint,
        // Real fixture artwork where the canonical cohort has it.
        logoUrl: row.imageUrl ?? null,
        ticker: row.ticker,
        name: row.name,
        colorRgb: c.colorRgb,
        // Faithful to the fixture: a token badged LIVE on the Terminal is never
        // badged "graduated" here. (No canonical row is graduated, which is why
        // the Liquidity tab shows the curve view rather than a pool.)
        phase: presale ? ("presale" as const) : ("live" as const),
        kind: row.kind === "max" ? ("PUMP_MAX" as const) : ("FAIR_LAUNCH" as const),
        priceUsd: presale ? null : row.priceUsd,
        marketCapUsd: row.marketCapUsd,
        volume24hUsd: row.volumeUsd24h,
        change24hPct: row.change24h,
        holderCount: row.holders,
        graduationPct: Math.min(100, Math.round((c.raisedSol / gradSol) * 100)),
        // The fixture speaks in SOL because every canonical demo row is a
        // Solana launch. The VM no longer carries a native pair — it was
        // rendered through the USD formatter — so only the chain travels.
        chain: "solana" as const,
        // A fixture with a campaign wears the pre-launch marketing chip, as a
        // real row with a MarketingCampaign does.
        features: c.preLaunch ? { ...c.features, marketing: true } : c.features,
        bigRed: c.bigRed,
        preLaunch: c.preLaunch
          ? {
              campaignId: `demo-campaign-${c.ticker.toLowerCase()}`,
              ticker: c.ticker,
              allocationBps: c.preLaunch.allocationBps,
              thresholdWallets:
                c.preLaunch.mode === "CURATED" ? 0 : (c.preLaunch.allocationBps / 100) * 5,
              windowSeconds: c.preLaunch.windowDays * DAY_SECONDS,
              launchAt: demoIso(-c.preLaunch.ageDays),
              claimEnd: demoIso(c.preLaunch.windowDays - c.preLaunch.ageDays),
              status: "FUNDED" as const,
            }
          : null,
        // No canonical launch has graduated, so there is no AMM pool to report.
        pool: null,
      },
    ];
  });
}

/* ══ Pre-launch marketing fixtures (DEMO_MODE) ════════════════════════════
 *
 * The GET /api/launchpad/[mint]/pre-launch body for each fixture launch with
 * a campaign, so the dashboard's Pre-launch tab is reviewable without a
 * session: one Open, one Whitelist with changes not yet saved on chain, one
 * Founder-curated with an unpublished edit. Wallets are deterministic base58
 * look-alikes — display only; nothing is ever signed against them (the
 * sub-section disables every signature on a demo launch). Times are relative
 * to now so a fixture window never closes on its own reviewer. */

const DAY_SECONDS = 86_400;

function demoIso(days: number): string {
  // Whole hours, so two renders a second apart print the same minute.
  const now = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  return new Date(now + days * DAY_SECONDS * 1000).toISOString();
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function demoWallet(seed: string): string {
  let h = 2166136261;
  let out = "";
  for (let i = 0; out.length < 44; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i % seed.length) ^ i, 16777619) >>> 0;
    out += B58[h % 58];
  }
  return out;
}

const DEMO_FOUNDER_WALLET = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function demoRow(
  username: string,
  over: Partial<PreLaunchRowVM>
): PreLaunchRowVM {
  const persona =
    PERSONAS.find((p) => p.username === username) ??
    EXTRA_AUDIENCE.find((p) => p.username === username);
  return {
    wallet: demoWallet(username),
    userId: persona?.id ?? null,
    username: persona?.username ?? username,
    avatarUrl: persona?.avatarUrl ?? null,
    points: null,
    desired: null,
    onchain: null,
    sliceBps: null,
    claimedRaw: null,
    source: "scorer",
    ...over,
  };
}

/** The fixture detail for one demo launch, or null when it has no campaign.
 *  DEMO_MODE only — with the flag off there are no fixture campaigns. */
export function preLaunchDemoDetail(mint: string): PreLaunchDetailVM | null {
  if (!DEMO_MODE) return null;
  const launch = canonicalLaunches().find((l) => l.mint === mint);
  const pl = launch?.preLaunch;
  const spec = CREATOR_LAUNCHES.find((c) => c.ticker === launch?.ticker)?.preLaunch;
  if (!launch || !pl || !spec) return null;
  const base = {
    id: pl.campaignId,
    mode: spec.mode,
    hashtag: spec.mode === "CURATED" ? null : `${launch.ticker.toLowerCase()}szn`,
    ticker: launch.ticker,
    allocationBps: pl.allocationBps,
    thresholdWallets: pl.thresholdWallets,
    windowSeconds: pl.windowSeconds,
    launchAt: pl.launchAt,
    claimEnd: pl.claimEnd,
    status: pl.status,
    founderWallet: DEMO_FOUNDER_WALLET,
    settled: false,
  };
  if (spec.mode === "OPEN") {
    const rows = [
      demoRow("shippingdaily", { points: 4_120 }),
      demoRow("junodelta", { points: 3_870 }),
      demoRow("tobimakes", { points: 2_960 }),
      demoRow("kirawave", { points: 2_410 }),
      demoRow("nightcap", { points: 1_380 }),
      demoRow("miradev", { points: 940 }),
      demoRow("inescode", { points: 610 }),
      // Removed on chain — the claim already refuses it.
      demoRow("echofm", { points: 5_200, desired: "REMOVED", onchain: "REMOVED" }),
      // Removed here, signature not sent yet — the pending-changes bar.
      demoRow("liorx", { points: 1_020, desired: "REMOVED" }),
    ];
    return {
      campaign: { ...base, gate: null, drift: null, thresholdMet: false, wouldBeLeaves: 7, wouldBeCut: 0, curated: null },
      rows,
      pendingMemberWrites: [{ wallet: rows[8]!.wallet, status: "REMOVED" }],
    };
  }
  if (spec.mode === "WHITELIST") {
    const rows = [
      demoRow("ariascout", { points: 2_240, desired: "APPROVED", onchain: "APPROVED", source: "list" }),
      demoRow("ashbuilds", { points: 1_960, desired: "APPROVED", onchain: "APPROVED", source: "list" }),
      demoRow("ronanmint", { points: 1_105, desired: "APPROVED", onchain: "APPROVED", source: "list" }),
      demoRow("leofounder", { points: 0, desired: "APPROVED", onchain: "APPROVED", source: "list" }),
      // Added here, not yet saved on chain.
      demoRow("jasperj", { points: 0, desired: "APPROVED", source: "list" }),
      demoRow("wrenwrites", { points: 0, desired: "APPROVED", source: "list" }),
      // Removed here, still approved on chain until saved.
      demoRow("remyhandles", { points: 730, desired: "REMOVED", onchain: "APPROVED", source: "list" }),
    ];
    return {
      campaign: {
        ...base,
        gate: { mode: "WHITELIST", approvedCount: 5, version: 2 },
        drift: null,
        thresholdMet: false,
        wouldBeLeaves: 4,
        wouldBeCut: 0,
        curated: null,
      },
      rows,
      pendingMemberWrites: [
        { wallet: rows[4]!.wallet, status: "APPROVED" },
        { wallet: rows[5]!.wallet, status: "APPROVED" },
        { wallet: rows[6]!.wallet, status: "REMOVED" },
      ],
    };
  }
  // CURATED. reserved = supply × 200 / 10_000 = 2e13 base units, so one bp of
  // supply is 1e11 — the 4e12 claimed below is 40 bps, the slice's floor.
  return {
    campaign: {
      ...base,
      gate: null,
      drift: null,
      // A curated threshold is zero, latched by the first publish.
      thresholdMet: true,
      wouldBeLeaves: null,
      wouldBeCut: null,
      curated: { publishedVersion: 1, publishedRoot: "demo-published", draftRoot: "demo-draft", unpublished: true },
    },
    rows: [
      demoRow("kirawave", { sliceBps: 80, desired: "APPROVED", claimedRaw: "4000000000000", source: "list" }),
      demoRow("junodelta", { sliceBps: 70, desired: "APPROVED", source: "list" }),
      demoRow("miradev", { sliceBps: 30, desired: "APPROVED", source: "list" }),
    ],
    pendingMemberWrites: [],
  };
}

function canonicalDemo(): DashboardData {
  return {
    demo: true,
    launches: canonicalLaunches(),
    earnings: {
      superChatsUsd: CREATOR_SUPER_CHATS_USD,
      predictionFeesUsd: CREATOR_PREDICTION_FEES_USD,
      dexFeesUsdEst: CREATOR_DEX_FEES_USD,
      total: CREATOR_EARNINGS_30D_USD,
    },
  };
}

/* ══ Creator revenue band (DEMO_MODE only) ════════════════════════════════ */

/** Resolve a handle to the canonical persona behind it. The eight heroes first,
 *  then the audience extras — the same two pools the points leaderboard is
 *  built from, so a subscriber here is a name the founder has already seen. */
function person(username: string): {
  username: string;
  displayName: string;
  avatarUrl: string | null;
} {
  const hero = PERSONAS.find((p) => p.username === username);
  if (hero) {
    return {
      username: hero.username,
      displayName: hero.displayName,
      avatarUrl: hero.avatarUrl,
    };
  }
  const extra = EXTRA_AUDIENCE.find((a) => a.username === username);
  if (extra) {
    return {
      username: extra.username,
      displayName: extra.displayName,
      avatarUrl: extra.avatarUrl,
    };
  }
  // Never reached with the handles below; keeps the builder total rather than
  // throwing if a persona is ever renamed upstream.
  return { username, displayName: username, avatarUrl: null };
}

/**
 * Referred accounts. Exactly REF_FOUNDER_ACTIVE on the $99 Founder plan and
 * REF_MATRIX_ACTIVE on the $18 Matrix plan, so `activePlans` and `monthlyUsd`
 * below are the sum of this list, not a separate claim. The two Founder-plan
 * handles are the cohort's org leads (@tobimakes runs Pump Collective, so does
 * @kirawave); the unconverted tail is real — most referrals never convert.
 */
const REFERRED: { handle: string; plan: "MATRIX" | "FOUNDER" | null; joined: string }[] = [
  { handle: "tobimakes", plan: "FOUNDER", joined: "Sep 2025" },
  { handle: "kirawave", plan: "FOUNDER", joined: "Oct 2025" },
  { handle: "shippingdaily", plan: "MATRIX", joined: "Sep 2025" },
  { handle: "junodelta", plan: "MATRIX", joined: "Nov 2025" },
  { handle: "leofounder", plan: "MATRIX", joined: "Dec 2025" },
  { handle: "ariascout", plan: "MATRIX", joined: "Jan 2026" },
  { handle: "ashbuilds", plan: "MATRIX", joined: "Feb 2026" },
  { handle: "ronanmint", plan: "MATRIX", joined: "Mar 2026" },
  { handle: "miradev", plan: "MATRIX", joined: "Apr 2026" },
  { handle: "echofm", plan: "MATRIX", joined: "May 2026" },
  { handle: "zaramints", plan: "MATRIX", joined: "Jun 2026" },
  { handle: "nightcap", plan: null, joined: "Jun 2026" },
  { handle: "piperlabs", plan: null, joined: "Jul 2026" },
];

function referredUsers(): ReferredUserVM[] {
  return REFERRED.map((r) => {
    const p = person(r.handle);
    return {
      ...p,
      plan: r.plan,
      monthlyUsd:
        r.plan === "FOUNDER"
          ? REF_FOUNDER_CUT_USD
          : r.plan === "MATRIX"
            ? REF_MATRIX_CUT_USD
            : 0,
      joinedLabel: r.joined,
    };
  });
}

/** Longest-running subscribers, newest tenure last. Lifetime = months × price. */
const SUBSCRIBER_TENURE: { handle: string; months: number }[] = [
  { handle: "tobimakes", months: 11 },
  { handle: "kirawave", months: 11 },
  { handle: "shippingdaily", months: 10 },
  { handle: "junodelta", months: 9 },
  { handle: "leofounder", months: 8 },
  { handle: "ariascout", months: 7 },
  { handle: "ashbuilds", months: 6 },
  { handle: "ronanmint", months: 5 },
  { handle: "miradev", months: 4 },
  { handle: "nikoreaper", months: 3 },
];

function subscribers(): SubscriberVM[] {
  return SUBSCRIBER_TENURE.map((s) => ({
    ...person(s.handle),
    months: s.months,
    lifetimeUsd: s.months * SUB_PRICE_USD,
  }));
}

/**
 * The creator revenue view model — referral performance, subscribers, payouts
 * and the earnings curve.
 *
 * NULL unless DEMO_MODE. None of these four have a read layer, so with the flag
 * off the whole band is absent rather than empty: /dashboard renders exactly
 * what it renders today.
 */
export function getCreatorRevenueDemo(): CreatorRevenueVM | null {
  if (!DEMO_MODE) return null;
  const users = referredUsers();
  return {
    earningsSeries: CREATOR_EARNINGS_SERIES,
    earningsLifetimeUsd: CREATOR_EARNINGS_LIFETIME_USD,
    earnings30dUsd: CREATOR_EARNINGS_30D_USD,
    referrals: {
      signups: REF_SIGNUPS,
      activePlans: REF_MATRIX_ACTIVE + REF_FOUNDER_ACTIVE,
      monthlyUsd: REF_MONTHLY_USD,
      lifetimeUsd: REF_LIFETIME_USD,
      volumeTotalSol: REF_VOLUME_TOTAL_SOL,
      volumeUnderCapSol: REF_VOLUME_UNDER_CAP_SOL,
      volumeEarnedSol: REF_VOLUME_EARNED_SOL,
      matrixCutUsd: REF_MATRIX_CUT_USD,
      founderCutUsd: REF_FOUNDER_CUT_USD,
      users,
    },
    subscribers: {
      count: SUB_COUNT,
      priceUsd: SUB_PRICE_USD,
      grossMonthlyUsd: SUB_GROSS_MONTHLY_USD,
      netMonthlyUsd: SUB_NET_MONTHLY_USD,
      netSharePct: Math.round(SUB_NET_SHARE * 100),
      top: subscribers(),
    },
    payouts: {
      lifetimeUsd: PAID_OUT_LIFETIME_USD,
      rows: [
        { id: "po-1", dateLabel: "31 Jul", source: "Super Chat settlement", amountUsd: 2_140, asset: "USDC", status: "Processing" },
        { id: "po-2", dateLabel: "24 Jul", source: "Creator subscriptions", amountUsd: SUB_NET_MONTHLY_USD, asset: "USDC", status: "Settled" },
        { id: "po-3", dateLabel: "19 Jul", source: "DEX creator fees", amountUsd: 1_884, asset: "USDC", status: "Settled" },
        { id: "po-4", dateLabel: "12 Jul", source: "Thesis market fees", amountUsd: 612, asset: "USDC", status: "Settled" },
        { id: "po-5", dateLabel: "5 Jul", source: "Referral payout", amountUsd: REF_MONTHLY_USD, asset: "USDC", status: "Settled" },
        { id: "po-6", dateLabel: "28 Jun", source: "Super Chat settlement", amountUsd: 1_760, asset: "USDC", status: "Settled" },
        { id: "po-7", dateLabel: "24 Jun", source: "Creator subscriptions", amountUsd: SUB_NET_MONTHLY_USD, asset: "USDC", status: "Settled" },
        { id: "po-8", dateLabel: "18 Jun", source: "DEX creator fees", amountUsd: 1_412, asset: "USDC", status: "Settled" },
      ],
    },
  };
}

/* ══ Legacy sample (flag OFF — unchanged) ═════════════════════════════════
 *
 * Exactly what this file returned before the canonical fixture landed.
 */
const LEGACY_SAMPLE: DashboardData = {
  demo: true,
  launches: [
    {
      mint: "Wojak1111111111111111111111111111111111111",
      ticker: "WOJAK",
      name: "Wojak",
      colorRgb: "59,109,17",
      // No fixture artwork for the legacy sample — neutral fallback.
      logoUrl: null,
      phase: "graduated",
      kind: "FAIR_LAUNCH",
      priceUsd: 0.00792,
      marketCapUsd: 1_240_000,
      volume24hUsd: 84_200,
      change24hPct: 12.4,
      holderCount: 1240,
      graduationPct: null,
      chain: "solana" as const,
      features: {
        degenMode: false,
        whitelist: false,
        goldenHour: false,
        gold: true,
        tokenizedAgent: true,
        bigRed: true,
      },
      bigRed: {
        enabled: true,
        buybackPct: 60,
        mode: "TARGET_MCAP",
        targetMcapUsd: 1_000_000,
        potNative: 1.24,
      },
      pool: { tvlUsd: 312_000, feeTier: "STANDARD", myLpUsd: 6240 },
    },
    {
      mint: "Sigma22222222222222222222222222222222222222",
      ticker: "SIGMA",
      name: "Sigma",
      colorRgb: "24,95,165",
      // No fixture artwork for the legacy sample — neutral fallback.
      logoUrl: null,
      phase: "live",
      kind: "PUMP_MAX",
      priceUsd: 0.01523,
      marketCapUsd: 610_000,
      volume24hUsd: 42_300,
      change24hPct: 5.2,
      holderCount: 820,
      graduationPct: 64,
      chain: "solana" as const,
      features: {
        degenMode: true,
        whitelist: false,
        goldenHour: false,
        teamBps: 10,
        devBps: 20,
        holdersBps: 20,
        tokenizedAgent: false,
        bigRed: false,
      },
      bigRed: {
        enabled: false,
        buybackPct: 50,
        mode: "MANUAL",
        targetMcapUsd: null,
        potNative: 0,
      },
      pool: null,
    },
    {
      mint: "Pump3333333333333333333333333333333333333",
      ticker: "PUMP",
      name: "Pump",
      colorRgb: "153,53,86",
      // No fixture artwork for the legacy sample — neutral fallback.
      logoUrl: null,
      phase: "presale",
      kind: "PUMP_MAX",
      priceUsd: null,
      marketCapUsd: 0,
      volume24hUsd: 0,
      change24hPct: 0,
      holderCount: 310,
      graduationPct: 14,
      chain: "solana" as const,
      features: {
        degenMode: false,
        whitelist: true,
        goldenHour: false,
        tokenizedAgent: false,
        bigRed: false,
      },
      bigRed: {
        enabled: false,
        buybackPct: 50,
        mode: "MANUAL",
        targetMcapUsd: null,
        potNative: 0,
      },
      pool: null,
    },
  ],
  earnings: {
    superChatsUsd: 1280,
    predictionFeesUsd: 410,
    dexFeesUsdEst: 152,
    total: 1842,
  },
};

export function getDashboardDemo(): DashboardData {
  return DEMO_MODE ? canonicalDemo() : LEGACY_SAMPLE;
}
