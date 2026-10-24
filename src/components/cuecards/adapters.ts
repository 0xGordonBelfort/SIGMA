// Client-side VM adapters — map the REAL Sigma Terminal data shapes onto
// the locked cue-card VMs WITHOUT forking the card components.
//
//   • FakeSigmaLaunch / LaunchCardData (what /launchpad hydrates) →
//     TokenCueCardVM / PresaleCueCardVM. Numbers come from the SAME
//     helpers the rest of the Terminal uses so a token reads identically
//     everywhere: bondingCurvePct() (shared with SharedLaunchRightRail)
//     and seedHearts/seedDiamonds (shared with the live Trading modal's
//     counters).
//   • LivePredictionCardData (what /prediction-markets + the Terminal
//     Predictions tab hydrate) → MarketCueCardVM. Hearts/diamonds come
//     from the SAME resolveHeartCount/resolveDiamondReward the compact
//     LivePredictionCard used, so the swap changes pixels, not numbers.
//
// THE DEMO SWITCH IS AN ARGUMENT. Every adapter takes a REQUIRED trailing
// `demo` — the viewer's switch, from the rendering component's
// useDemoMode() — because the seeded counts and stand-in identities below
// are demo content. With it off a card carries only what its row carries
// (0 hearts, no invented creator, no seeded age).

import { thesisTokenHref } from "@/lib/thesisMarkets/list";
import { bondingCurvePct } from "@/components/launchpad/CreatorTokenCard";
import { terminalEntryFromLaunch } from "@/components/launchpad/terminalData";
import { chainPillFor, isExternalPairChain } from "@/lib/launchpad/badges";
import {
  seedDiamonds,
  seedHearts,
} from "@/components/launchpad/EngagementCounters";
import {
  resolveDiamondReward,
  resolveHeartCount,
  type LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { demoExtrasFor, marketExtrasFor } from "@/lib/cuecards/seeds";
import { endsLabel, titleCaseCategory } from "@/lib/cuecards/marketFormat";
import type {
  MarketCueCardVM,
  PresaleCueCardVM,
  TokenCueCardVM,
} from "@/lib/cuecards/types";

/** A Base/BNB string on a launch can only mean an EXTERNAL DexScreener pair
 *  (badges.ts: every Sigma launch is Solana or Robinhood) — the screener's
 *  compatibility shim reaching this adapter through its ⋮ Quote post. Such a
 *  token has no Sigma mint and no creator leg, so its card carries NO chain
 *  pill (TokenCueCardVM.chain: "absent renders no pill rather than guessing
 *  Solana") and NO contract glyphs: badgeChainFrom's Solana fallback and the
 *  resolver's reading of a launch's flags are both Sigma-launch answers, and
 *  on a Base pair the first drew the wrong chain while the second made a
 *  Sigma fee claim on a token Sigma never launched. A fixture with no chain is NOT
 *  external — it stays a Solana row (the serializer stamps real rows; the
 *  fixture tables predate Robinhood). */
// `isExternalPairChain` lives in badges.ts since 2026-10-11 — ONE list of the
// external chains. The copy that used to sit here knew only Base and BNB, so an
// Ethereum or HyperEVM pair read as a Sigma launch and drew a Solana pill.

/** Terminal launch → creator-token cue card. */
export function launchToTokenCueVM(
  l: FakeSigmaLaunch,
  demo: boolean
): TokenCueCardVM {
  const extras = demoExtrasFor(l.ticker);
  const graduated = l.phase === "graduated";
  const external = isExternalPairChain(l.chain);
  // Round 22: launch-contract + pair flags for the handle-row icons — the
  // SAME terminalEntryFromLaunch fold the board uses, so a token's icons
  // agree everywhere. The fold reads REAL flags off the launch object (it
  // used to hash them from the mint); the card hands them to the badge
  // resolver, which reads a row with no split, no Gold and no Big Red as
  // PLAIN — no contract glyph (spec §6.1, T4).
  const feat = terminalEntryFromLaunch(l, demo).features;
  const bondPctRaw = bondingCurvePct(l);
  return {
    kind: "token",
    mint: l.mint,
    name: l.name,
    ticker: l.ticker,
    imageUrl: l.imageUrl ?? null,
    marketCapUsd: l.marketCapUsd > 0 ? l.marketCapUsd : null,
    change24hPct: l.change24h ?? 0,
    // SAME value the page right rail shows for this token — and NULL when it
    // cannot be measured. This rounded a hash of the mint address, and
    // `bondIsReal` was set from `graduated` rather than from whether the number
    // was real, so the ring rendered a confident fill for a figure nobody
    // measured while the stat beside it said "—".
    bondPct: bondPctRaw == null ? 0 : Math.round(bondPctRaw),
    bondIsReal: bondPctRaw != null,
    graduated,
    // The Terminal feed's own live flag (fixture rows carry it; real
    // serializeForCard rows don't have a live signal client-side yet).
    creatorLive: Boolean((l as { isLive?: boolean }).isLive),
    creator: {
      // Matches the existing dense card's "by @{creator}" line — real
      // rows carry the creator wallet, fixtures a handle. Not a
      // resolvable Sigma profile from this feed, so isReal stays false.
      handle: l.creator,
      avatarUrl: l.mockHost?.avatarUrl ?? l.imageUrl ?? null,
      isReal: false,
    },
    // SAME seeds the live Trading modal's counters use for this mint —
    // demo content, so 0 (the truth for an un-hearted token) without it.
    hearts: seedHearts(l.mint, demo),
    diamonds: seedDiamonds(l.mint, demo),
    motif: extras.motif,
    hue: extras.hue,
    launchedAt: l.launchedAt,
    features: external
      ? undefined
      : {
          goldenHour: feat.goldenHour,
          bigRed: feat.bigRed,
          tokenizedAgent: feat.tokenizedAgent,
          teamBps: feat.teamBps,
          devBps: feat.devBps,
          holdersBps: feat.holdersBps,
          pairUsdc: feat.pairUsdc,
          gold: feat.gold,
          marketing: feat.marketing,
          quoteAssetKey: feat.quoteAssetKey,
        },
    // The bottom-right chain pill. Sigma launches are Solana or Robinhood;
    // a fixture with no chain is a Solana row (the serializer stamps real
    // rows, and the fixture tables predate Robinhood); an external pair's
    // chain has no mark here (chainPillFor → undefined).
    chain: chainPillFor(l.chain),
    // The launch's own chain, carried so a card QUOTED from this one stays on
    // it: toQuotedLaunch used to rebuild the launch from `chain` alone, and an
    // external pair's pill-less `undefined` became "solana" on the quote.
    pairChain: l.chain,
  };
}

/** Terminal presale launch → pre-sale cue card. */
export function launchToPresaleCueVM(
  l: FakeSigmaLaunch,
  demo: boolean
): PresaleCueCardVM {
  const extras = demoExtrasFor(l.ticker);
  const raised = Math.max(0, l.raisedSol ?? 0);
  const target = l.graduationSol || 1000;
  return {
    kind: "presale",
    mint: l.mint,
    name: l.name,
    ticker: l.ticker,
    imageUrl: l.imageUrl ?? null,
    raisedSol: Math.round(raised),
    targetSol: target,
    bondPct: Math.round(Math.max(0, Math.min(100, (raised / target) * 100))),
    creator: {
      handle: l.creator,
      avatarUrl: l.mockHost?.avatarUrl ?? l.imageUrl ?? null,
      isReal: false,
    },
    hearts: seedHearts(l.mint, demo),
    diamonds: seedDiamonds(l.mint, demo),
    motif: extras.motif,
    hue: extras.hue,
    launchedAt: l.launchedAt,
  };
}

/** Open-market feed row → prediction-market cue card. Returns null for
 *  non-binary rows (multi-outcome / malformed) — those keep whatever
 *  rendering the surface already has for them. */
export function marketToCueVM(
  m: LivePredictionCardData,
  demo: boolean
): MarketCueCardVM | null {
  const yes = m.outcomes.find((o) => o.label.toLowerCase() === "yes");
  const no = m.outcomes.find((o) => o.label.toLowerCase() === "no");
  if (!yes || !no) return null;
  const yesPrice = Number(yes.currentPrice);
  const noPrice = Number(no.currentPrice);
  const extras = marketExtrasFor(m.slug);
  return {
    kind: "market",
    id: m.id,
    slug: m.slug,
    question: m.question,
    imageUrl: m.imageUrl,
    // A thesis market's chrome names its token (rebrand, not a rebuild).
    category: m.thesis ? (m.thesis.ticker ? `Thesis · $${m.thesis.ticker}` : "Thesis market") : titleCaseCategory(m.category),
    thesisHref: m.thesis ? thesisTokenHref(m.thesis.tokenMint, m.thesis.sigma) : null,
    volumeUsd: Number(m.volumeUsdc),
    endsLabel: endsLabel(m.closesAt),
    yesPct: Math.round(yesPrice * 100),
    yesPriceUsd: yesPrice,
    noPriceUsd: noPrice,
    winningSide: yesPrice >= noPrice ? "YES" : "NO",
    // Thesis (founder 2026-08-24): the REAL description first; demo
    // markets get the SAME clearly-sample stand-in the semi modal's
    // Thesis tab renders (never printed as the author's words); real
    // markets without one hide the magnifier. Demo predicate mirrors
    // isLocalOnlyMarket (DockMarketSemiRedesign) without importing the
    // whole modal into this light adapter module; the stand-in is demo
    // content, so it needs the viewer's switch as well.
    thesis: m.description?.trim()
      ? m.description.trim()
      : demo &&
          (m.id.startsWith("demo-market-") ||
            m.slug.startsWith("t-") ||
            m.slug.startsWith("sp-"))
        ? `${m.question.replace(/\?$/, "")} — the set-up is there: flows, narrative and timing are lining up, and the current ${Math.round(yesPrice * 100)}¢ Yes price underrates it. Sizing in early, adding on dips.`
        : null,
    // REAL author when the feed carries one (/open now serves createdBy).
    // Otherwise: seeded demo identity with the viewer's demo switch on only —
    // with it off an authorless market hides its creator row
    // (MarketCueCardVM contract) instead of wearing an invented handle +
    // badges.
    creator: m.createdBy
      ? {
          handle: m.createdBy.username,
          avatarUrl: m.createdBy.avatarUrl,
          isReal: true,
          badges: [],
        }
      : demo
        ? {
            handle: extras.creatorHandle,
            avatarUrl: null,
            isReal: false,
            badges: extras.creatorBadges,
          }
        : null,
    // SAME resolvers the compact LivePredictionCard used, so the counts
    // a user sees for a market don't change with the card swap. Their
    // seeds are demo content: with the viewer's switch off a card shows the
    // row's REAL count / configured reward, or an honest 0.
    hearts:
      m.heartCount && m.heartCount > 0
        ? m.heartCount
        : resolveHeartCount(m.id, demo),
    diamonds: resolveDiamondReward(m.id, demo, m.diamondReward),
    // REAL createdAt when served; seeded age only with the demo switch on.
    createdAt:
      m.createdAt ??
      (demo ? new Date(Date.now() - extras.ageMs).toISOString() : undefined),
    motif: extras.motif,
    hue: extras.hue,
  };
}
