// ─────────────────────────────────────────────────────────────────────
//  SIGMA TERMINAL — DATA SOURCE RESOLVER
// ─────────────────────────────────────────────────────────────────────
//
// One switch decides where the board's data comes from:
//
//     NEXT_PUBLIC_TERMINAL_DATA_SOURCE = "mock" | "live"   (default "live")
//
//   • "mock" → the deterministic dev dataset in terminalData.ts. Keeps the
//     UI fully populated while we build, with zero network calls. EXPLICIT
//     dev opt-in only — absence (or a typo'd value) resolves to "live".
//   • "live" → fetch the real board feed (TERMINAL_ENDPOINTS.board) and run
//     each token through `mapApiTokenToEntry()`, which yields the SAME
//     `TerminalEntry` shape the cards already render. Flipping the flag is
//     therefore a config change, not a UI refactor.
//
// The board never calls these directly — it uses the `useTerminalColumns`
// hook (useTerminalColumns.ts), which picks mock (sync) vs live (fetch)
// based on the flag below AND the viewer's demo switch: "mock" serves the
// fixture dataset only to a viewer whose switch is on (`!isLiveTerminal &&
// demo`); everyone else reads live. Any other fixture path keyed off this
// flag must AND it with the switch the same way.

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import {
  terminalColumns as mockTerminalColumns,
  type TerminalBucket,
  type TerminalEntry,
  type TerminalTab,
} from "@/components/launchpad/terminalData";
import { TERMINAL_ENDPOINTS } from "./fieldMap";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { CHAINS } from "@/lib/wallets/chains";
import { communityTokenDecimals, rawToTokenAmount } from "@/lib/communities/format";

export type TerminalDataSourceMode = "mock" | "live";

/** The active data source. Reads the public env flag so it's available in
 *  the browser bundle. Defaults to "live": a deploy that forgets (or
 *  typos) the var must serve the real feed — worst case an honest empty
 *  board — never silently revert the primary DEX surface to the
 *  fabricated fixtures. Mock is an explicit dev opt-in
 *  (NEXT_PUBLIC_TERMINAL_DATA_SOURCE=mock). */
export const TERMINAL_DATA_SOURCE: TerminalDataSourceMode =
  (process.env.NEXT_PUBLIC_TERMINAL_DATA_SOURCE as TerminalDataSourceMode) ===
  "mock"
    ? "mock"
    : "live";

export const isLiveTerminal = TERMINAL_DATA_SOURCE === "live";

/** ⚠️ A FABRICATED RATE, AND THE USD-FIRST LAW FORBIDS ONE — usdDisplay.ts:
 *  "Oracle down → the figure is WITHHELD ... NEVER fabricated". The board API
 *  returns priceSol: null exactly when its oracle read is null
 *  (api/terminal/board/route.ts), so this constant does not fill a gap in the
 *  feed: it invents a price during an oracle outage.
 *
 *  It survives only because the value is never displayed — TerminalEntry
 *  .priceSol is typed `number` (terminalData.ts) and, verified by grep, has no
 *  reader anywhere; it is written and discarded. Do NOT copy this pattern, and
 *  do NOT wire priceSol into a surface without FIRST making the field nullable
 *  so an outage renders "—". */
const SOL_USD_FALLBACK = 152;

/* ── Canonical link builders ─────────────────────────────────────────
 * Every outbound link / copy action on a card MUST route through these so
 * we always point at the correct on-chain identifiers — the token MINT for
 * token pages, the WALLET for account pages. Do not hand-build these URLs
 * inline in components. */
export const terminalLinks = {
  /** Solscan token page — keyed by the contract (mint) address. Carries the
   *  app's cluster (`?cluster=devnet` off mainnet), or a devnet mint opens a
   *  "not found" mainnet page. */
  solscanToken: (mint: string) =>
    `https://solscan.io/token/${mint}${EXPLORER_CLUSTER_PARAM}`,
  /** The token's page on ITS chain's explorer: Solscan (with the app's
   *  cluster) for a Solana mint, the Robinhood Chain explorer for a Robinhood
   *  contract — the same `/address/` page DashboardPanels links. A Robinhood
   *  row used to get a Solscan link for an 0x address, a page that cannot
   *  exist (launchpad-board-13). */
  explorerToken: (mint: string, chain?: string | null) =>
    chain === "robinhood"
      ? `${CHAINS.robinhood.explorerTxUrl.replace(/\/tx\/$/, "")}/address/${mint}`
      : `https://solscan.io/token/${mint}${EXPLORER_CLUSTER_PARAM}`,
  /** Solscan account page — keyed by a wallet address (dev/creator). */
  solscanAccount: (wallet: string) =>
    `https://solscan.io/account/${wallet}${EXPLORER_CLUSTER_PARAM}`,
  /** Pump.fun coin page — keyed by the contract (mint) address. */
  pumpFun: (mint: string) => `https://pump.fun/${mint}`,
  /** Creator X/Twitter — prefer the stored URL, else derive from handle. */
  twitter: (handle: string, url?: string | null) =>
    url ?? `https://x.com/${handle}`,
  /** Sigma in-app community page for a token — the canonical short route
   *  `/c/[mint]`, keyed by the contract (mint) address. Every token maps 1:1
   *  to its community via its mint, so this always resolves to the correct
   *  token's community. (The legacy `/communities/[mint]` route still 307-
   *  redirects here, so old links keep working.) */
  community: (mint: string) => `/c/${mint}`,
  /** Sigma in-app creator profile — an INTERNAL route keyed by the
   *  creator's handle (username). Used by the Creator hover card so the
   *  avatar / banner deep-link to the creator's full profile page. */
  profile: (handle: string) => `/profile/${handle}`,
} as const;

/* ── Expected live API shape ─────────────────────────────────────────
 * The `board` endpoint returns one of these per token. The backend is
 * responsible for pre-joining the indexer / price / holder services into
 * this object so the client makes ONE request per tab. Field paths here
 * mirror `responsePath` in fieldMap.ts exactly. */
export interface TerminalApiToken {
  // identity / contract
  mintAddress: string;
  /** Which chain the market lives on. Threaded end to end because the FEE
   *  SCHEDULE depends on it: without this the live board's entries carried no
   *  chain, toFeeChain() fell back to "solana" for every row, and a Robinhood
   *  token was quoted Solana's split on the busiest surface in the app. */
  chain?: "solana" | "robinhood";
  symbol: string;
  name: string;
  imageUrl: string | null;
  emoji?: string | null;

  // market
  priceUsd: number;
  priceSol?: number | null;
  marketCapUsd: number;
  volumeUsd24h: number;
  volumeUsd5m?: number | null;
  change24hPct: number;
  tradeCount?: number | null;
  holderCount: number;
  /** True when nothing measures `holderCount` for this row's chain (no
   *  ERC-20 holder indexer for Robinhood yet — janitor.ts), so the 0 the
   *  column defaults to is not a count. The row prints "—". */
  holdersUnmeasured?: boolean;
  createdAt: string; // ISO 8601

  // lifecycle / bonding curve
  lifecycle?: TerminalBucket | null;
  // 0-100, or NULL when the raise has not been indexed. Never 0 for unknown:
  // a bar pinned at zero on a market that has raised money is a wrong number,
  // and the chains have different denominators (85 SOL vs 4.2 ETH).
  bondingCurvePct: number | null;
  graduated: boolean;
  graduationSol?: number | null;

  // creator (Sigma social graph)
  creator: {
    handle: string;
    wallet?: string | null;
    followers: number;
    following: number;
    twitterUrl?: string | null;
    /** The token's STORED Telegram / website links (TokenLaunch.telegramUrl /
     *  websiteUrl). Absent or null = none was set; a row then shows no icon
     *  rather than a link built from the creator's handle. */
    telegramUrl?: string | null;
    websiteUrl?: string | null;
  };

  // dev wallet status
  dev: {
    wallet: string;
    migrated: boolean;
    soldAgoMinutes: number | null;
    /** Minutes since the dev's most recent position action (last buy while
     *  holding). Falls back to soldAgoMinutes / 0 when absent. */
    lastActionAgoMinutes?: number | null;
  };

  // holders / concentration
  holders: {
    top10Pct: number;
    breakdown: { label: string; pct: number }[];
    proTraders: number;
  };

  // risk / security
  risk: {
    insiderPct: number;
    snipers: number;
    bundlePct: number;
  };

  // engagement / social
  engagement: {
    hearts: number;
    diamonds: number;
    views: number;
    retweets: number;
    comments: number;
  };

  // product features (glowing icon row) — RAW facts off the TokenLaunch row,
  // never hashed. One pure resolver (src/lib/launchpad/badges.ts) turns them
  // into the badge set: `bigRed` if armed, else the Split glyph when the row
  // carries its three split columns (or the legacy gold || goldenHour flag,
  // read as the whole leg to holders), else none — a legacy row with neither
  // is plain and wears no contract glyph.
  features: {
    /** The locked fee split, whole bps of the creator leg; absent on a row
     *  from before the pivot (the legacy reading). */
    teamBps?: number;
    devBps?: number;
    holdersBps?: number;
    /** LEGACY Gold — the pre-pivot whole-leg Holders + Golden Hour contract. */
    gold: boolean;
    bigRed: boolean;
    /** LEGACY standalone Golden Hour card; the resolver folds it into Gold. */
    goldenHour: boolean;
    tokenizedAgent: boolean;
    /** A MarketingCampaign row is attached (relation presence, loaded by the
     *  board route's include). */
    marketing: boolean;
    pairUsdc: boolean;
    /** Zero Capital: the creator grant in base units as a decimal string
     *  (`TokenLaunch.zeroCapGrant`); absent on every other launch. The
     *  resolver wears the Zero Capital glyph for any present value. */
    zeroCapGrant?: string;
  };
  /** Gold's one UTC hour (0–23) in which the creator leg is not charged.
   *  null = not a Gold launch. */
  goldHourUtc?: number | null;
  /** Big Red's buyback/liquidity split in bps (2000–8000) as recorded at
   *  launch. null = Big Red off, or the split was never recorded — a reader
   *  shows "—", never 50%. The chain's BigRedState is the authority. */
  bigRedBuybackBps?: number | null;
  /** Registry key of the paired asset (src/lib/launchpad/quoteAssets.ts);
   *  the stock chip keys off isEquityQuote(quoteAssetKey). null = the row
   *  predates the column (display as the chain's native coin). */
  quoteAssetKey?: string | null;

  // coin community (Pump.fun "Coin Communities" style)
  community?: {
    members: number;
    /** Minimum holding to join/chat, in RAW BASE UNITS at the launch CHAIN's
     *  decimals (6 on Solana, 18 on Robinhood) exactly as /api/terminal/board
     *  serves it off Community.minHoldRaw. 0 = open to any holder.
     *
     *  ⚠️ The VM field it maps to (`communityMinHold`) is whole tokens — the
     *  mapper below divides. Reading this as a token balance is what published
     *  "Hold >= 1B $TICKER" for a creator who asked for 1,000. */
    minHold?: number | null;
    /** Community.chatEnabled — false: the creator launched without a chat.
     *  The row keeps its community chip (every token has its communities
     *  entry) but the chip's card offers the community page instead of a
     *  Join, and a ticket opened from the row has no chat seat. Absent → on. */
    chatEnabled?: boolean;
    /** Community.gated — false: the creator's explicit "No gate". Absent →
     *  gated (minHold 0 then still means "hold any amount"). */
    gated?: boolean;
  } | null;

  /** Normalized 0–1 price points (oldest→newest) for the bonding-curve
   *  hover mini-chart. When absent, the mapper synthesizes a flat series. */
  priceSeries?: number[] | null;

  /** The viewing user's current LP position in this token, in USD. Absent
   *  or 0 means no liquidity added yet. */
  userLiquidityUsd?: number | null;
}

/** Shape of the `board` endpoint response. Pre-bucketed by the backend is
 *  ideal; a flat `tokens` array is also accepted and bucketed client-side. */
export interface TerminalBoardResponse {
  /** Server-side SOL/USD oracle read (60s cached). null when the oracle is
   *  unreachable — the mapper then uses SOL_USD_FALLBACK. */
  solUsd?: number | null;
  columns?: Record<TerminalBucket, TerminalApiToken[]>;
  tokens?: TerminalApiToken[];
}

/* ── API token → TerminalEntry mapper ────────────────────────────────
 * The heart of the pipeline. Produces the EXACT object the cards render,
 * including a fully-valid `launch: FakeSigmaLaunch` so a card click opens
 * the existing LaunchDetailModal with real data and no shimming. */
export function mapApiTokenToEntry(
  api: TerminalApiToken,
  solUsd?: number | null
): TerminalEntry {
  const graduated = api.graduated;
  const bucket: TerminalBucket =
    api.lifecycle ??
    (graduated
      ? "graduated"
      : api.bondingCurvePct === null || api.bondingCurvePct < 35
        ? "new"
        : "mid");

  const launch: FakeSigmaLaunch = {
    mint: api.mintAddress,
    // Carried onto the launch object the cards actually read. Absent here it
    // defaults to Solana downstream, which is silently wrong for Robinhood.
    chain: api.chain ?? "solana",
    // THE CREATOR'S CHAT CHOICE RIDES ON THE LAUNCH TOO (founder 2026-10-17:
    // "The backend chat is a separate toggle, default on, with opt-out"; fix
    // pass the same day). The row reads `communityChatEnabled` below, but a
    // ticket opened from the board — the rail's openTokenV2, the dock's
    // TradeViewV2 — goes through entryToTv2Token, which reads only
    // `launch.chatEnabled`. Without this the board answered chat-off and every
    // ticket built from it still offered "Join community" into a room the
    // rooms API refuses (409 CHAT_DISABLED). Absent stays absent — a payload
    // from before the column, or a row with no community, reads as on, the
    // column's own default; only the explicit false turns it off.
    chatEnabled: api.community?.chatEnabled,
    ticker: api.symbol,
    name: api.name,
    emoji: api.emoji ?? "🪙",
    imageUrl: api.imageUrl,
    tagline: `${api.name} — Sigma launch.`,
    creator: api.creator.handle,
    kind: "fair",
    phase: graduated ? "graduated" : "live",
    priceUsd: api.priceUsd,
    change24h: api.change24hPct,
    marketCapUsd: api.marketCapUsd,
    volumeUsd24h: api.volumeUsd24h,
    holders: api.holderCount,
    raisedSol: null,
    // 85 mirrors GRADUATION_SOL_THRESHOLD in the on-chain program's
    // constants.rs (the old 116 figure is stale).
    graduationSol: api.graduationSol ?? 85,
    chartSeries: [],
    launchedAt: api.createdAt,
    // STORED links only (launchpad-board-13). This built X as
    // x.com/<creator handle> when no link was stored, and the row built
    // Telegram as t.me/<creator handle> always — and the "handle" is the
    // creator's Sigma username, or their wallet, or "unknown", so whoever owns
    // that name on X or Telegram received the board's traffic for the token.
    socials: storedSocials(api.creator),
  };

  const devWalletAddress = api.dev.wallet || api.creator.wallet || api.mintAddress;
  const priceSol =
    api.priceSol != null
      ? api.priceSol
      : Number((api.priceUsd / (solUsd ?? SOL_USD_FALLBACK)).toFixed(6));

  return {
    launch,
    bucket,
    bondingPct:
      api.bondingCurvePct === null
        ? null
        : Math.max(0, Math.min(100, api.bondingCurvePct)),
    vol5mUsd: api.volumeUsd5m ?? 0,
    trades: api.tradeCount ?? 0,
    diamonds: api.engagement.diamonds,
    hearts: api.engagement.hearts,
    // The board route has no holder / risk / dev indexer behind it and sends
    // zeros for those fields. Flag them so the row prints "—" instead of a
    // "safe" 0 (founder 2026-11-15: a dash or hidden, never a zero; ported
    // from 1fe19496). Top-10 concentration IS measurable — the row reads it
    // from /api/terminal/holders when its safety popover opens.
    riskUnmeasured: true,
    holdersUnmeasured: api.holdersUnmeasured === true,
    insiderPct: api.risk.insiderPct,
    devWallet: truncWallet(devWalletAddress),
    devWalletAddress,
    retweets: api.engagement.retweets,
    comments: api.engagement.comments,
    topHolders: api.holders.breakdown,
    top10Pct: api.holders.top10Pct,
    priceSol,
    proHolders: api.holders.proTraders,
    snipers: api.risk.snipers,
    bundlePct: api.risk.bundlePct,
    views: api.engagement.views,
    creatorFollowers: api.creator.followers,
    creatorFollowing: api.creator.following,
    devMigrated: api.dev.migrated,
    devSoldAgoMin: api.dev.soldAgoMinutes,
    devPositionAgoMin: api.dev.soldAgoMinutes ?? api.dev.lastActionAgoMinutes ?? 0,
    hasCommunity: api.community != null,
    communityMembers: api.community?.members ?? api.holderCount,
    // `!== false`: only the explicit opt-out turns either off, so a payload
    // from before the columns existed reads exactly as it always did.
    communityChatEnabled: api.community?.chatEnabled !== false,
    communityGated: api.community?.gated !== false,
    // ── RAW BASE UNITS IN, WHOLE TOKENS OUT ──
    // Community.minHoldRaw is raw base units at the launch CHAIN's decimals —
    // 6 on Solana, 18 on Robinhood — and /api/terminal/board hands it out
    // unscaled. `communityMinHold` is declared in terminalData.ts as a token
    // BALANCE, the mock generator emits whole tokens, and TerminalTokenRow
    // renders it as "Hold >= N $TICKER" — so a creator asking for 1,000 tokens
    // had the board tell every prospective buyer to hold 1,000,000,000, i.e.
    // the entire supply. Display-only (the allow/deny decision runs on exact
    // BigInt in checkCommunityGate), but it reads as an impossible gate on
    // exactly the tokens whose creators bothered to configure one. The divisor
    // is the chain's: dividing a Robinhood gate by Solana's 10^6 showed it
    // 10^12 too large ("Hold ≥ 1000000.0B" for 1,000). CommunityPage scales the
    // same column through the same helper.
    communityMinHold: api.community?.minHold
      ? rawToTokenAmount(
          BigInt(Math.trunc(api.community.minHold)),
          communityTokenDecimals(api.chain ?? "solana")
        )
      : 0,
    priceSeries:
      api.priceSeries && api.priceSeries.length > 1
        ? api.priceSeries
        : Array.from({ length: 24 }, () => 0.5),
    userLiquidityUsd: api.userLiquidityUsd ?? 0,
    // The board route serializes `quoteAssetKey` BESIDE `features`, not inside
    // it (api/terminal/board/route.ts), while every surface — TerminalTokenRow,
    // TokenTradingView — hands `entry.features` to resolveTokenBadges and reads
    // the STOCK chip off `stockPair`. A bare spread of `api.features` therefore
    // dropped the key one hop before the resolver, and a STRCX-paired launch
    // showed STOCK when deep-linked (terminalEntryFromLaunch carries it) and
    // nothing when opened from the board. Fold it here so the live board reads
    // the same data path as every other surface (spec §6.1); null stays null —
    // a row that predates the column displays as the chain's native coin.
    features: { ...api.features, quoteAssetKey: api.quoteAssetKey ?? null },
    twitterUrl: api.creator.twitterUrl ?? undefined,
  };
}

/** The token's stored social links, and nothing else — an unset link is
 *  absent, never derived from the creator's handle. */
function storedSocials(
  c: TerminalApiToken["creator"]
): { twitter?: string; telegram?: string; website?: string } | undefined {
  const out: { twitter?: string; telegram?: string; website?: string } = {};
  if (c.twitterUrl) out.twitter = c.twitterUrl;
  if (c.telegramUrl) out.telegram = c.telegramUrl;
  if (c.websiteUrl) out.website = c.websiteUrl;
  return Object.keys(out).length > 0 ? out : undefined;
}

function truncWallet(addr: string): string {
  if (addr.length <= 8) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

const EMPTY_COLUMNS = (): Record<TerminalBucket, TerminalEntry[]> => ({
  new: [],
  mid: [],
  graduated: [],
});

/* ── Live fetcher ────────────────────────────────────────────────────
 * Hits the board endpoint, maps each token, and groups into the three
 * lifecycle columns. Failures THROW (they used to degrade silently to
 * empty columns) so useTerminalColumns can distinguish "the feed is
 * down" from "the market is genuinely empty" and offer a retry instead
 * of rendering "Nothing here yet." over an outage. */
export async function fetchLiveTerminalColumns(
  tab: TerminalTab,
  signal?: AbortSignal
): Promise<Record<TerminalBucket, TerminalEntry[]>> {
  const res = await fetch(`${TERMINAL_ENDPOINTS.board}?tab=${tab}`, {
    signal,
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`board ${res.status}`);
  const data = (await res.json()) as TerminalBoardResponse;

  const cols = EMPTY_COLUMNS();
  let seen = 0;
  let dropped = 0;
  const take = (t: TerminalApiToken): TerminalEntry | null => {
    seen++;
    const e = safeMapToken(t, data.solUsd);
    if (!e) dropped++;
    return e;
  };

  if (data.columns) {
    (Object.keys(cols) as TerminalBucket[]).forEach((b) => {
      cols[b] = (data.columns?.[b] ?? []).flatMap((t) => {
        const e = take(t);
        return e ? [e] : [];
      });
    });
  } else if (data.tokens) {
    for (const t of data.tokens) {
      const e = take(t);
      if (e) cols[e.bucket].push(e);
    }
  }

  // A response whose rows ALL failed to map is a broken feed, not an empty
  // market — and the two render very differently ("stand-in for an outage"
  // vs "the feed returned no tokens"). Throwing routes it to the outage
  // state, which is the honest one. A PARTIAL drop keeps the survivors;
  // the count is logged so the operator can see rows going missing.
  if (seen > 0 && dropped === seen) {
    throw new Error(`board: all ${seen} rows failed to map`);
  }
  if (dropped > 0) {
    console.warn(`[terminal] dropped ${dropped}/${seen} malformed board rows`);
  }
  return cols;
}

/**
 * Per-token guard around the mapper.
 *
 * `mapApiTokenToEntry` dereferences ~40 fields across six required nested
 * objects (creator, dev, holders, risk, engagement, community) with no
 * runtime validation. Until this endpoint returns rows, that code has never
 * executed against a populated response — and an unguarded throw here
 * propagates out of `fetchLiveTerminalColumns` and blanks ALL THREE columns.
 * One bad row should cost that row, not the board. A whole-response failure
 * (non-2xx, unparseable JSON) still throws, which is what the outage state
 * is for.
 */
function safeMapToken(
  t: TerminalApiToken,
  solUsd?: number | null
): TerminalEntry | null {
  try {
    return mapApiTokenToEntry(t, solUsd);
  } catch (err) {
    console.warn(
      "[terminal] dropped a malformed board token:",
      (t as { mintAddress?: string })?.mintAddress ?? "(no mint)",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/** Mock columns passthrough — synchronous, used when the flag is "mock". */
export function getMockTerminalColumns(
  tab: TerminalTab
): Record<TerminalBucket, TerminalEntry[]> {
  return mockTerminalColumns(tab);
}
