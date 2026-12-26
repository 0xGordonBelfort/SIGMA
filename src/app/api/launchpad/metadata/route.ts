// /api/launchpad/metadata — off-chain metadata writer for token
// launches.
//
// CHAIN-FIRST (founder 2026-08-30). The client now signs create_launch FIRST
// and POSTs here with the resulting signature; this route verifies that
// signature on chain (verifyCreateLaunch) and writes the row straight to LIVE,
// stamping createTxHash / liveAt / creatorAddress.
//
// Without a signature the original behaviour is unchanged — the row is written
// PENDING and the indexer worker flips it to LIVE when it observes the
// on-chain confirmation. That path still matters, because the indexer is a
// hand-run sidecar (scripts/sigma-indexer.ts) that appears in NONE of
// vercel.json's crons, which is why a launch could sit PENDING indefinitely.
//
// Two methods:
//   • POST  — create a new pending TokenLaunch row. Requires
//             auth; rate-limited via the standard requireUser
//             gate (one row per user per second is reasonable).
//   • GET   — read a launch's metadata back. Public — anyone
//             can look up a token by mint. No auth.
//
// Validation
// ----------
// The schema's Decimal columns + the `mint` unique constraint do
// most of the work, but we layer on:
//   • Ticker regex (^[A-Z0-9]{3,6}$) — same as the form.
//   • Name length 2..32, tagline ≥4, description ≤400.
//   • Optional URL validation for socials (must parse as URL).
//   • THE FEE SPLIT (docs/fee-split-pivot-2026-10-11.md §6.7): teamBps +
//     devBps + holdersBps must equal 50 (the Solana creator leg) in whole
//     bps; a team share needs a team wallet (referralWallet) and a wallet a
//     share; holders > 0 needs goldHourUtc 0..23 and holders == 0 needs
//     none; a pair market cannot carry a holders share; a fixed-raise presale
//     has nothing to reflect; the marketing allocation is whole percents 1–20
//     over a window of 24 h–21 d — ONE rule (validateLaunchSplit), the same
//     the form and the pipeline ran, re-run here before the row is written;
//     bigRedBuybackBps 100..10000 step 100; quoteAssetKey must be a Solana
//     row of the quote-asset registry.
//   • ZERO CAPITAL (docs/zero-capital-launch-2026-11-06.md §8.1): `zeroCapGrant`,
//     when present, must be the program's one constant in base units
//     (src/lib/zerocap/constants.ts GRANT_BASE_UNITS) — the grant size is not an argument on chain,
//     so a record claiming any other figure is a lie about the mint. The split
//     rule is the same one (free sliders, F1); nothing else is added.
//
// We allow the same user to retry a failed launch with the same
// mint by upserting on the mint — but only when the existing row
// is still PENDING. If status has advanced past PENDING, we 409
// so the user can't overwrite a live launch's metadata.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyCreateLaunch } from "@/lib/launchpad/verifyCreateLaunch";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { degenWindowMs } from "@/lib/launchpad/degen";
import { parseHandleList } from "@/lib/launchpad/whitelist";
import {
  clampBuybackPct,
  generateAgentDepositAddress,
} from "@/lib/launchpad/agent";
import type { TokenLaunchKind } from "@prisma/client";
import { GRANT_BASE_UNITS as ZERO_CAP_GRANT_BASE_UNITS } from "@/lib/zerocap/constants";
import { decodeZeroCapGrantAccount, isZerocapProgramConfigured, zerocapGrantPda } from "@/lib/zerocap/pda";
import { getConnection } from "@/lib/solanaConfig";
import { PublicKey } from "@solana/web3.js";
import { registerMarketingCampaign } from "@/lib/marketing/campaigns";
// The launch referral's badge rule, from the endpoint that is its public face
// (spec §1.6, D9). ONE implementation: the form's live check and this write
// path call the same function, so they cannot answer differently.
import {
  checkReferralWallet,
  isReferralWalletShape,
} from "@/app/api/launchpad/referral/check/route";
// The split's ONE input rule (pivot §6.7) and the pair test the pipeline uses.
import {
  MARKETING_MODES,
  NO_GOLD_HOUR,
  isPairMarket,
  validateLaunchSplit,
  type MarketingMode,
  type MarketingSlice,
} from "@/lib/solana/launchSplit";
import { CLAIM_WINDOW_DEFAULT_SECS } from "@/lib/marketing/constants";
import { MAX_ALLOCATION_BPS } from "@/lib/marketing/constants";
import { quoteAssetByKey } from "@/lib/launchpad/quoteAssets";

// Big Red's buyback/liquidity split, PRODUCT bounds (BIG_RED_BUYBACK_BPS_MIN in
// lib/solana/programs.ts has the founder's words): a slider from 1% to all of
// it on the chart, in whole-percent steps. 0 means no Big Red at all, so a
// value outside this is a hand-built client, not a creator's choice.
const BIG_RED_BUYBACK_BPS_MIN = 100;
const BIG_RED_BUYBACK_BPS_MAX = 10_000;
const BIG_RED_BUYBACK_BPS_STEP = 100;
function isValidBigRedBuybackBps(v: unknown): v is number {
  return (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= BIG_RED_BUYBACK_BPS_MIN &&
    v <= BIG_RED_BUYBACK_BPS_MAX &&
    v % BIG_RED_BUYBACK_BPS_STEP === 0
  );
}

const TICKER_REGEX = /^[A-Z0-9]{3,6}$/;
const MINT_BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Allowed media-type discriminators for the token image + banner. Server-set
// by the upload route from the file's MIME type; validated here defensively.
const MEDIA_TYPES = ["image", "gif", "video"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];
/** Narrow an untrusted value to a MediaType, or null if it isn't one. */
function normalizeMediaType(v: unknown): MediaType | null {
  return typeof v === "string" && (MEDIA_TYPES as readonly string[]).includes(v)
    ? (v as MediaType)
    : null;
}

interface MetadataPostBody {
  /** Confirmed create_launch signature from the chain-first pipeline.
   *  Optional: absent keeps the original PENDING behaviour. */
  createTxSig?: string;
  whitelistWallets?: { handle: string; wallet: string }[];
  whitelistRoot?: string | null;
  mint: string;
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  name: string;
  ticker: string;
  tagline: string;
  description?: string;
  imageUrl?: string;
  /** Renderer hint for imageUrl: "image" | "gif" | "video" (server-detected). */
  imageMediaType?: string;
  /** S3 URL of the wide banner graphic (DexScreener-style profile hover). */
  bannerUrl?: string;
  /** Renderer hint for bannerUrl: "image" | "gif" | "video". */
  bannerMediaType?: string;
  twitterUrl?: string;
  telegramUrl?: string;
  websiteUrl?: string;
  /** Creator opted into Degen Mode at creation. Arms the +1B mint /
   *  24h agent-trade / post-window burn lifecycle (see
   *  /api/launchpad/cron/degen). The 24h window itself is anchored to
   *  the on-chain LIVE transition, not this write. */
  degenMode?: boolean;
  /** Creator feature toggles from the Create New Coin cue cards. Each
   *  gates a downstream mechanic we build separately; stored as-is so
   *  the choice is captured at creation. All default false. */
  tokenizedAgent?: boolean;
  /** ── THE FEE SPLIT (pivot §6.2, §6.7) — whole bps summing to 50 ──
   *  The three shares create_launch_split locked on chain. All three are
   *  REQUIRED: a body without them is a pre-pivot client, and a row with no
   *  split would read as a legacy market for a coin that is not one. */
  teamBps?: number;
  devBps?: number;
  holdersBps?: number;
  /** The Golden Hour (UTC, 0–23) in which the HOLDERS share is waived (O4).
   *  Required when holdersBps > 0 — it is a create_launch_split argument —
   *  and must be ABSENT when holdersBps == 0 (the chain holds NO_GOLD_HOUR). */
  goldHourUtc?: number;
  /** ── ZERO CAPITAL (docs/zero-capital-launch-2026-11-06.md §8.1) ──
   *  Present iff the pick was Zero Capital (`create_launch_zerocap`): the
   *  grant `record_grant` recorded, in BASE UNITS as a decimal string (3e13
   *  exceeds a safe JSON number). The chain fixes it — `GRANT_BPS` 300 of the
   *  curve supply, 30_000_000 × 10^6 — so the only accepted value is that
   *  constant; absent = a standard split launch. Solana only (the EVM record
   *  route knows nothing of it). */
  zeroCapGrant?: string;
  pairUsdc?: boolean;
  /** ARMED at creation: configure_big_red was sent as the second
   *  transaction. Needs devBps > 0 (O3: Big Red redirects the dev share). */
  bigRedButton?: boolean;
  /** LEGACY. The standalone Golden Hour card merged into Gold; the column
   *  is read-only now and this field is accepted for parse-compatibility
   *  with an older bundle but NOT persisted — the old card implemented
   *  nothing on chain, so dropping the flag changes nothing about the
   *  launch. Gold is `gold` + `goldHourUtc`. */
  goldenHour?: boolean;
  /** Big Red trigger config — only meaningful when bigRedButton is on.
   *  mode defaults to MANUAL; targetMcapUsd is set only in TARGET_MCAP
   *  mode. */
  bigRedMode?: "TARGET_MCAP" | "MANUAL";
  bigRedTargetMcapUsd?: number;
  /** Big Red's buyback/liquidity split in bps, 100–10000 step 100 (the
   *  slider's own bounds, above). Mirrors the `buyback_bps` the client sends
   *  in configure_big_red; the chain's BigRedState is the authority for
   *  display once that lands. Optional so a bundle that predates the slider
   *  still records its launch (the column stays null, never 5000). */
  bigRedBuybackBps?: number;
  /** Registry key of the paired asset (src/lib/launchpad/quoteAssets.ts),
   *  e.g. "solana:sol". Must name a Solana registry row. Absent = the row
   *  records no pair (null) — never defaulted, so a legacy client's launch
   *  does not get a pair it did not state. */
  quoteAssetKey?: string;
  /** The TEAM wallet (the referral system became it, pivot F5): `teamBps` of
   *  the creator leg goes to it on every trade. RE-CHECKED HERE against the
   *  same rule the create form's live check applies (checkReferralWallet)
   *  before it is persisted — the form's verdict is advisory, this one is the
   *  record. Required iff teamBps > 0. */
  referralWallet?: string;
  /** Whitelist-Only Bonding Curve (Presale/PUMP_MAX only). When on, only
   *  wallets linked to one of `whitelistHandles` may buy on the curve.
   *  `customGraduationAt` is an optional earlier-than-30-day graduation
   *  date (ISO string). */
  whitelistBondingCurve?: boolean;
  whitelistHandles?: string[];
  customGraduationAt?: string;
  /** Community-chat gate: minimum hold to enter, in RAW base units (the
   *  launch's 6 decimals) as a decimal STRING — JSON can't carry BigInt.
   *  Absent/"0" = any holder (the Community schema default). Ignored when
   *  `gated` is false (stored as 0). */
  communityMinHoldRaw?: string;
  /** The backend chat toggle (founder, 2026-10-17: "a separate toggle,
   *  default on, with opt-out" — composer step 2, §3.2). Absent = true (an
   *  older client, and the column default). */
  chatEnabled?: boolean;
  /** The token gate's explicit off (§3.2: "a true ungated state"). false =
   *  No gate; true = Any holder / Minimum hold. Absent = true. */
  gated?: boolean;
  /** Launch timer in hours (0–24). >0 stamps launchOpensAt = now + h for the
   *  surfaces' countdown. The lock itself is on-chain: the program enforces it — every buy, sell, buy_v2 and sell_v2 refuses with TradingNotOpen before Market.trading_starts_at (programs/sigma-launchpad/src/lib.rs). */
  launchTimerHours?: number;
  /** `Market.trading_starts_at` in unix SECONDS, as the program stamped it.
   *  Preferred over `launchTimerHours` whenever present — see the mirror note
   *  at the derivation. */
  tradingStartsAt?: number;
  /** Marketing allocation to REGISTER for this ticker, in bps of the curve
   *  supply (0 or 100..2000 in steps of 100 — whole percents, P2).
   *  Registration only: a MarketingCampaign row is written on first save so
   *  pre-launch X posts count. The tokens themselves are minted into the
   *  campaign vault by the launchpad's create_launch_split in the launch
   *  transaction — nothing is carved out of the curve and the founder never
   *  funds anything; this route only records the number so the poll can adopt
   *  the on-chain allocation when it appears. Absent/0 = none. */
  marketingAllocationBps?: number;
  /** The creator's airdrop window in SECONDS (86_400..=1_814_400, P4) — the
   *  same figure create_launch_split stamped as claim_end − launch_at.
   *  Required when marketingAllocationBps > 0; the program's 7-day default
   *  stands in for an older client that omits it. */
  marketingWindowSeconds?: number;
  /** Pre-launch marketing's mode (2026-10-17, §3.4): the founder's INTENT,
   *  written to MarketingCampaign.mode. Absent with an allocation = OPEN —
   *  an older client created a farmed allocation, which is what Open is. */
  marketingMode?: MarketingMode;
  /** Open / Whitelist: the campaign's hashtag (normalised by the pipeline;
   *  normalised again at registration). */
  marketingHashtag?: string;
  /** Founder-curated: the slices exactly as the founder publishes them —
   *  `points` in whole bps of supply — written as APPROVED participant rows. */
  marketingSlices?: MarketingSlice[];
  /** Tokenized Agent persona — only read when tokenizedAgent is true.
   *  Launch metadata is frozen once the row leaves PENDING, so this
   *  write is the persona's only chance to be captured. Each field is
   *  validated when present; clients that predate persona persistence
   *  send none and the columns stay null. */
  agentName?: string;
  agentPersonality?: string;
  agentSkills?: string;
  /** Buyback share 0..100 as entered (decimals allowed). Also seeds the
   *  whole-number agentBuybackPct control field. */
  agentRevenueSharePct?: number;
}

/** Fixed total supply in raw base units: 1B tokens × 10^6 decimals.
 *  Upper bound for the community min-hold gate. */
const TOTAL_RAW_SUPPLY = 1_000_000_000_000_000n;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Each accepted POST upserts a PENDING TokenLaunch (+ a Community row), and
  // GET /api/launchpad/live returns PENDING rows newest-first — so an
  // unbounded loop here fills the public presale feed and the dock module
  // with fabricated coin cards, burying every genuine pending launch.
  // requireUser alone is NOT a rate limit (the header comment used to claim
  // it was). A real creator saves a draft a handful of times.
  const gate = await rateLimit(`launchpad:metadata:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let body: MetadataPostBody;
  try {
    body = (await req.json()) as MetadataPostBody;
  } catch {
    return NextResponse.json(
      { error: "BAD_JSON", message: "Request body must be JSON." },
      { status: 400 }
    );
  }

  // ── Validation ───────────────────────────────────────────
  // We validate aggressively here because every field flows
  // straight into the indexer's denormalized cache + the cue
  // card. A malformed ticker that slips through here renders
  // forever.
  const issues: string[] = [];
  if (!body.mint || !MINT_BASE58_REGEX.test(body.mint)) {
    issues.push("mint must be a valid base58 Solana address (32–44 chars)");
  }
  // Case-insensitive: the grinder (scripts/grind-sigma-mints.ts)
  // matches suffix case-variants ("...SiGma", "...sigMA", …) because
  // an exact-case grind is ~16x more CPU per hit. Accept the same set
  // here or every claimed mint with a variant suffix gets rejected.
  if (!body.mint?.toLowerCase().endsWith("sigma")) {
    issues.push("mint must end with 'sigma' (any case; use /api/mint/grinded)");
  }
  if (body.kind !== "FAIR_LAUNCH" && body.kind !== "PUMP_MAX") {
    issues.push("kind must be FAIR_LAUNCH or PUMP_MAX");
  }
  if (
    !body.name ||
    body.name.trim().length < 2 ||
    body.name.trim().length > 32
  ) {
    issues.push("name length must be 2..32");
  }
  if (!body.ticker || !TICKER_REGEX.test(body.ticker)) {
    issues.push("ticker must match /^[A-Z0-9]{3,6}$/");
  }
  if (!body.tagline || body.tagline.trim().length < 4) {
    issues.push("tagline must be at least 4 chars");
  }
  if (body.description && body.description.length > 400) {
    issues.push("description must be ≤400 chars");
  }
  for (const [field, url] of [
    ["twitterUrl", body.twitterUrl],
    ["telegramUrl", body.telegramUrl],
    ["websiteUrl", body.websiteUrl],
    // imageUrl and bannerUrl are PRODUCED by /api/upload/* (an S3 https URL),
    // but they arrive on this POST body like any other client field — nothing
    // here ties the value to that upload. The comment that used to sit on
    // this line called imageUrl "server-produced" and skipped it on that
    // basis, so it was stored raw and echoed by the anonymous GET below.
    // Both get the same shape check now. This is not an SSRF fix — the server
    // never fetches either URL — it is just: do not persist and re-serve a
    // string nobody looked at. isValidUrl is a shape test, not an allowlist:
    // it rejects javascript:/data: and empty hosts and passes real S3 URLs.
    ["imageUrl", body.imageUrl],
    ["bannerUrl", body.bannerUrl],
  ] as const) {
    if (url && !isValidUrl(url)) {
      issues.push(`${field} must be a valid URL`);
    }
  }
  // ── BOTH IMAGES ARE REQUIRED, matching the collections rule ──
  // Every launch ships with a profile page, and a page with no main graphic and
  // no banner is not a profile — it is a blank. POST /api/collections has
  // enforced this for NFT collections since it existed (bannerUrl and avatarUrl
  // are non-optional there); tokens were the gap. Enforced on the SERVER, not
  // only in the form, because a client-side requirement is a suggestion.
  //
  // ⚠️ NEW ROWS ONLY. This POST runs AFTER the on-chain create, so a hard
  // rejection here strands a market that is already live and paid for. The
  // client refuses to submit without both (LaunchCreateInline's `valid`), which
  // is what makes requiring them here safe — but a PENDING row written before
  // this rule existed must still be able to retry, or the rule would brick
  // exactly the launches it cannot help. `existingRow` is resolved below.
  //
  // ⚠️ ONLY A MINT THAT PASSED VALIDATION IS LOOKED UP. This queried Prisma with
  // whatever `body.mint` held — undefined for `{}` — before the issues gathered
  // above were returned and outside any try, so Prisma threw, the handler
  // answered a bare 500, and the issues assembled to say what was wrong were
  // never sent. 500 is not terminal to launchPipeline's retry either, so a
  // malformed body burned every attempt. An invalid mint is already an issue.
  const mintIsValid = typeof body.mint === "string" && MINT_BASE58_REGEX.test(body.mint);
  const isNewLaunch = mintIsValid
    ? !(await prisma.tokenLaunch.findUnique({
        where: { mint: body.mint },
        select: { id: true },
      }))
    : false;
  if (isNewLaunch) {
    if (!body.imageUrl) issues.push("imageUrl is required — every launch needs a main graphic");
    if (!body.bannerUrl) issues.push("bannerUrl is required — every launch needs a banner");
  }

  // Media-type discriminators, when present, must be one of the known kinds.
  for (const [field, v] of [
    ["imageMediaType", body.imageMediaType],
    ["bannerMediaType", body.bannerMediaType],
  ] as const) {
    if (v != null && normalizeMediaType(v) === null) {
      issues.push(`${field} must be one of ${MEDIA_TYPES.join(", ")}`);
    }
  }

  // ── Degen Mode gate ──
  // Degen Mode is "Coming soon": the Create card renders disabled and the
  // form hard-codes the flag to false, so no first-party client sends true.
  // Refuse it server-side as well, because the three lifecycle actions in
  // lib/launchpad/degen.ts are non-executing stubs that return
  // `skipped: true`. An armed row still gets walked PENDING_MINT → TRADING →
  // BURNING → COMPLETE by the 5-minute cron, so the DB — and every surface
  // reading degenState — would narrate a mint, 24h of agent trading and a
  // burn that never touched the chain. Drop this check only when those seams
  // actually execute, not merely when the UI card is re-enabled.
  if (body.degenMode) {
    issues.push(
      "degenMode is not available yet — Degen Mode is coming soon"
    );
  }

  // ── Whitelist-Only Bonding Curve validation ──
  // Presale (PUMP_MAX) only; needs at least one valid @handle; the
  // optional custom graduation date must parse to a future moment.
  const wantsWhitelist = !!body.whitelistBondingCurve;
  const parsedHandles = wantsWhitelist
    ? parseHandleList(body.whitelistHandles ?? [])
    : { valid: [], invalid: [] };
  let customGraduationAt: Date | null = null;
  if (wantsWhitelist) {
    if (body.kind !== "PUMP_MAX") {
      issues.push("whitelistBondingCurve is only available on Presale launches");
    }
    if (parsedHandles.valid.length === 0) {
      issues.push("whitelist requires at least one valid @handle");
    }
    if (parsedHandles.invalid.length > 0) {
      issues.push(
        `invalid @handles: ${parsedHandles.invalid.join(", ")}`
      );
    }
    if (body.customGraduationAt) {
      const d = new Date(body.customGraduationAt);
      if (Number.isNaN(d.getTime())) {
        issues.push("customGraduationAt must be a valid date");
      } else if (d.getTime() <= Date.now()) {
        issues.push("customGraduationAt must be in the future");
      } else {
        customGraduationAt = d;
      }
    }
  }

  // ── Community gate + launch timer validation ──
  // minHold rides in as a digits-only string (raw base units); the 16-digit
  // cap admits every value up to the 1B×10^6 supply, and the BigInt compare
  // catches 16-digit values past it.
  // The two community controls (§3.2). Booleans or absent; absent keeps the
  // column defaults (true / true), which is what every older client meant.
  if (body.chatEnabled != null && typeof body.chatEnabled !== "boolean") {
    issues.push("chatEnabled must be a boolean");
  }
  if (body.gated != null && typeof body.gated !== "boolean") {
    issues.push("gated must be a boolean");
  }
  const chatEnabled = body.chatEnabled !== false;
  const gated = body.gated !== false;
  let communityMinHoldRaw = 0n;
  if (body.communityMinHoldRaw != null) {
    if (
      typeof body.communityMinHoldRaw !== "string" ||
      !/^\d{1,16}$/.test(body.communityMinHoldRaw)
    ) {
      issues.push(
        "communityMinHoldRaw must be a digits-only string of raw base units"
      );
    } else if (BigInt(body.communityMinHoldRaw) > TOTAL_RAW_SUPPLY) {
      issues.push(
        "communityMinHoldRaw must not exceed the 1B-token total supply"
      );
    } else {
      communityMinHoldRaw = BigInt(body.communityMinHoldRaw);
    }
  }
  // No gate ignores the minimum hold: the threshold column means nothing on
  // an ungated community, and a stale minimum left in the form must not read
  // as a gate if `gated` is ever flipped back by hand.
  if (!gated) communityMinHoldRaw = 0n;
  // ── ⚠️ MIRRORED FROM THE CHAIN, NOT RECOMPUTED FROM THE HOURS ──
  // `create_launch` now takes `delay_seconds` and stamps
  // `Market.trading_starts_at`, and every swap path refuses until it elapses.
  // So this column has an authority, and it is not this route: deriving
  // `Date.now() + h * 3_600_000` here is a second, independent answer to a
  // question the program has already answered, and the two drift by however
  // long the transaction waited to confirm plus any skew between this server's
  // clock and the validator's. The UI counts down to THIS one — so a creator
  // set six hours, the program enforced one instant, and the frontend showed
  // another. Identical to what E3 fixed on the EVM side (evm/record/route.ts).
  //
  // The hours derivation survives ONLY as the fallback for a client too old to
  // send the chain's figure. That is a stale reading, not a competing one.
  let launchOpensAt: Date | null = null;
  if (body.tradingStartsAt != null) {
    const t = body.tradingStartsAt;
    if (!Number.isInteger(t) || t <= 0) {
      issues.push("tradingStartsAt must be a positive integer of unix seconds");
    } else {
      // 0 delay means "open now", and the program stamps
      // trading_starts_at == created_at for it. Keep NULL rather than a
      // timestamp in the past, which every "is it open yet" comparison reads
      // as a scheduled launch that already opened — true, but for the wrong
      // reason, and it would render a spurious "opened N minutes ago".
      launchOpensAt = t * 1000 > Date.now() ? new Date(t * 1000) : null;
    }
  }
  if (body.launchTimerHours != null) {
    const h = body.launchTimerHours;
    if (typeof h !== "number" || !Number.isFinite(h) || h < 0 || h > 24) {
      issues.push("launchTimerHours must be a number between 0 and 24");
    } else if (h > 0 && body.tradingStartsAt == null) {
      launchOpensAt = new Date(Date.now() + h * 3_600_000);
    }
  }

  // ── Marketing allocation (registration only) ──
  // Integer bps, 0 or within the program's 1–20% bounds. A partial percent
  // is refused rather than rounded: the number registered here must equal
  // the one create_launch_marketing mints on chain (the poll refuses to
  // adopt an Allocation whose bps differs), and the slider only offers
  // whole percents. `ticker` is already required above, so >0 always has one.
  let marketingAllocationBps = 0;
  if (body.marketingAllocationBps != null) {
    const b = body.marketingAllocationBps;
    if (
      typeof b !== "number" ||
      !Number.isInteger(b) ||
      b < 0 ||
      b > MAX_ALLOCATION_BPS ||
      (b > 0 && (b < 100 || b % 100 !== 0))
    ) {
      issues.push(
        `marketingAllocationBps must be 0 or a whole percent in 100..${MAX_ALLOCATION_BPS} (steps of 100)`
      );
    } else {
      marketingAllocationBps = b;
    }
  }
  // The creator's window (P4). Bounds are checked by the split rule below;
  // an older client that sends an allocation without a window gets the
  // program's default, which is what create_launch_split stamped for it.
  let marketingWindowSeconds: number = CLAIM_WINDOW_DEFAULT_SECS;
  if (body.marketingWindowSeconds != null) {
    const w = body.marketingWindowSeconds;
    if (typeof w !== "number" || !Number.isInteger(w)) {
      issues.push("marketingWindowSeconds must be an integer number of seconds");
    } else {
      marketingWindowSeconds = w;
    }
  }
  // The mode, the hashtag, the slices (2026-10-17, §3.4). Shapes only here;
  // the mode roster is the split rule's (below), and the hashtag's grammar
  // and the slices' arithmetic are REGISTRATION's: this POST runs after the
  // mint, so a launch with an unusable hashtag is recorded and its campaign
  // refused by name (INVALID_HASHTAG / INVALID_SLICES, recoverable from the
  // dashboard), never a 400 that strands a live market without its row.
  const marketingMode: MarketingMode =
    typeof body.marketingMode === "string" && (MARKETING_MODES as readonly string[]).includes(body.marketingMode)
      ? body.marketingMode
      : body.marketingMode == null
        ? "OPEN"
        : ("INVALID" as MarketingMode);
  const marketingHashtag = typeof body.marketingHashtag === "string" ? body.marketingHashtag : null;
  let marketingSlices: MarketingSlice[] | null = null;
  if (body.marketingSlices != null) {
    if (
      !Array.isArray(body.marketingSlices) ||
      body.marketingSlices.length > 2048 ||
      !body.marketingSlices.every(
        (x) => !!x && typeof x === "object" && typeof x.wallet === "string" && typeof x.points === "number"
      )
    ) {
      issues.push("marketingSlices must be a list of { wallet, points } (at most 2048)");
    } else {
      marketingSlices = body.marketingSlices.map((x) => ({
        wallet: x.wallet.trim(),
        points: x.points,
        ...(typeof x.handle === "string" ? { handle: x.handle } : {}),
      }));
    }
  }

  // ── Tokenized Agent persona validation ──
  // Only when the agent is on (off → the fields are ignored entirely).
  // Bounds mirror the create form's own rules (name 2..48, personality
  // 10..400, skills ≥10 chars / ≤100KB — the form's .md upload cap).
  // Fields are validated when PRESENT rather than required: the current
  // client always sends all four, but a stale bundle that predates
  // persona persistence must still be able to create (its columns just
  // stay null, which is the pre-fix status quo).
  if (body.tokenizedAgent) {
    for (const [field, v, min, max] of [
      ["agentName", body.agentName, 2, 48],
      ["agentPersonality", body.agentPersonality, 10, 400],
      ["agentSkills", body.agentSkills, 10, 100 * 1024],
    ] as const) {
      if (v == null) continue;
      if (
        typeof v !== "string" ||
        v.trim().length < min ||
        v.trim().length > max
      ) {
        issues.push(`${field} must be a string of ${min}..${max} chars`);
      }
    }
    if (
      body.agentRevenueSharePct != null &&
      (typeof body.agentRevenueSharePct !== "number" ||
        !Number.isFinite(body.agentRevenueSharePct) ||
        body.agentRevenueSharePct < 0 ||
        body.agentRevenueSharePct > 100)
    ) {
      issues.push("agentRevenueSharePct must be a number in 0..100");
    }
  }

  // ── THE FEE SPLIT (pivot §6.7), re-validated for the record ──
  // The chain already refused anything the rule refuses (SplitSumMismatch and
  // friends), so by the time this POST runs the market exists with these
  // three figures locked. Re-running the SAME rule here is what makes the row
  // the chain's twin rather than the form's claim: a hand-built POST cannot
  // record a split the program would not have accepted, and the three new
  // columns never hold a sum that is not a leg. All three are REQUIRED — a
  // body without them is a pre-pivot client, and a row written without a
  // split would read as a LEGACY market for a coin that is not one.
  const bigRedOn = !!body.bigRedButton;
  const splitFields = [body.teamBps, body.devBps, body.holdersBps];
  if (!splitFields.every((v) => typeof v === "number" && Number.isInteger(v) && v >= 0)) {
    return NextResponse.json(
      {
        error: "SPLIT_SUM",
        message:
          "teamBps, devBps and holdersBps are required (whole bps summing to 50): every launch since the fee-split pivot divides its creator leg.",
      },
      { status: 400 }
    );
  }
  const split = {
    teamBps: body.teamBps as number,
    devBps: body.devBps as number,
    holdersBps: body.holdersBps as number,
  };
  const goldOn = split.holdersBps > 0;
  const hourUtc = goldOn ? (typeof body.goldHourUtc === "number" ? body.goldHourUtc : -1) : NO_GOLD_HOUR;
  const splitRefusal = validateLaunchSplit({
    chain: "solana",
    split,
    teamWallet: typeof body.referralWallet === "string" ? body.referralWallet : null,
    // The creator-equals-team-wallet case is the badge check's SELF_REFERRAL
    // below (by PROFILE, which is stronger than by address) and the chain's
    // own SplitTeamWalletRequired; this route has no creator address yet.
    creatorWallet: null,
    hourUtc,
    pairMarket: isPairMarket(typeof body.quoteAssetKey === "string" ? body.quoteAssetKey : null),
    presaleFixed: body.kind === "PUMP_MAX" && !wantsWhitelist,
    // The CHAIN's half of the rule (scope "chain"): bps, window and the mode
    // roster are what create_launch_split(_v2) took, so a body the program
    // would have refused is refused here too. The hashtag and the slices are
    // not on-chain arguments — registration judges them (see above).
    marketing:
      marketingAllocationBps > 0
        ? {
            bps: marketingAllocationBps,
            windowSeconds: marketingWindowSeconds,
            mode: marketingMode,
            hashtag: marketingMode === "CURATED" ? null : marketingHashtag,
            slices: marketingMode === "CURATED" ? marketingSlices : null,
          }
        : null,
    scope: "chain",
  });
  if (splitRefusal) {
    return NextResponse.json({ error: splitRefusal.code, message: splitRefusal.message }, { status: 400 });
  }
  if (bigRedOn && split.devBps === 0) {
    return NextResponse.json(
      {
        error: "BIG_RED_NOTHING_TO_REDIRECT",
        message: "Big Red redirects the dev share, and this split gives the dev 0 bps — there is nothing to redirect.",
      },
      { status: 400 }
    );
  }
  // The Golden Hour, persisted only when holders have a share (the chain
  // holds NO_GOLD_HOUR otherwise, and the column stays null for it).
  const goldHourUtc: number | null = goldOn ? hourUtc : null;

  // ── ZERO CAPITAL (spec §8.1), the one extra fact a Zero Capital row carries ──
  // The grant size is a PROGRAM constant, not a create argument, so this route
  // does not validate a range — it accepts exactly the figure the chain minted
  // or nothing. A client that sends a different number is not describing a
  // launch the launchpad can produce, and a row recording it would make every
  // card print a supply the mint does not have. Digits only, compared as a
  // string: the value is a BigInt on the row and 3e13 is past Number's safe
  // range, so no numeric parse happens anywhere on this path. This route is
  // Solana-only by construction (the mint ends in "sigma", the split is
  // validated against the Solana leg, the EVM record route is separate), which
  // is the spec's "Solana only for v1" — there is no chain field to check.
  let zeroCapGrant: bigint | null = null;
  if (body.zeroCapGrant != null) {
    const g = body.zeroCapGrant;
    if (typeof g !== "string" || !/^\d{1,20}$/.test(g)) {
      return NextResponse.json(
        {
          error: "ZERO_CAP_GRANT_SHAPE",
          message: "zeroCapGrant must be the grant in base units as a string of digits, or absent.",
        },
        { status: 400 }
      );
    }
    if (g !== ZERO_CAP_GRANT_BASE_UNITS.toString()) {
      return NextResponse.json(
        {
          error: "ZERO_CAP_GRANT_MISMATCH",
          message: `zeroCapGrant must equal the program's constant, ${ZERO_CAP_GRANT_BASE_UNITS.toString()} base units (30,927,835 tokens — 3% of curve + grant, one constant whatever the marketing slider says) — the grant size is fixed on chain, not chosen.`,
        },
        { status: 400 }
      );
    }
    // Big Red is Gold's sibling pick, never Zero Capital's: the composer
    // cannot produce both and the pipeline refuses the pair before any
    // prompt (launchPipeline.ts), so a payload carrying both is hand-built.
    if (bigRedOn) {
      return NextResponse.json(
        {
          error: "ZERO_CAP_WITH_BIG_RED",
          message: "Zero Capital and Big Red don't combine — a launch records one contract.",
        },
        { status: 400 }
      );
    }
    // ── THE CHAIN, NOT THE CLIENT'S WORD ──
    // Shape and equality to the constant say the figure is the one the
    // program would mint; they do not say this mint's create minted it. A
    // creator who ran the ordinary Gold Standard create (1e9 supply, no
    // grant) could POST the constant and every card would wear the Gift
    // glyph over a 1.03B supply and a locked grant that do not exist — and
    // the indexer only ever SETS the column from ZeroCapGranted, never
    // clears it. So the row records the grant only when ["zerocap", mint]
    // exists under the configured program and decodes to this mint with the
    // constant's amount: the account `record_grant` creates inside the
    // create, confirmed before the pipeline POSTs here. An RPC outage is not
    // a plain launch either: the column is left null and the indexer stamps
    // it from the event (the same lenient path verifyCreateLaunch takes).
    if (!isZerocapProgramConfigured()) {
      return NextResponse.json(
        {
          error: "ZERO_CAP_NOT_CONFIGURED",
          message: "The sigma-zerocap program is not configured on this cluster, so no launch here can carry a grant.",
        },
        { status: 400 }
      );
    }
    let grantOnChain: "present" | "absent" | "rpc_error" = "rpc_error";
    try {
      const info = await getConnection().getAccountInfo(zerocapGrantPda(new PublicKey(body.mint)), "confirmed");
      const decoded = info ? decodeZeroCapGrantAccount(info.data) : null;
      grantOnChain =
        decoded && decoded.mint.toBase58() === body.mint && decoded.amount === ZERO_CAP_GRANT_BASE_UNITS ? "present" : "absent";
    } catch (err) {
      console.warn("[launchpad/metadata] zerocap grant read failed (RPC):", err instanceof Error ? err.message : err);
    }
    if (grantOnChain === "absent") {
      return NextResponse.json(
        {
          error: "ZERO_CAP_GRANT_UNVERIFIED",
          message: "The chain holds no Zero Capital grant for this mint — the launch is recorded without one.",
        },
        { status: 400 }
      );
    }
    zeroCapGrant = grantOnChain === "present" ? ZERO_CAP_GRANT_BASE_UNITS : null;
  }

  // Big Red's split: validated when Big Red is on AND the client sent one;
  // absent stays null (a bundle that predates the slider), never a silent
  // 5000. Off → null regardless of what was sent.
  let bigRedBuybackBps: number | null = null;
  if (bigRedOn && body.bigRedBuybackBps != null) {
    if (!isValidBigRedBuybackBps(body.bigRedBuybackBps)) {
      issues.push(
        `bigRedBuybackBps must be an integer in ${BIG_RED_BUYBACK_BPS_MIN}..${BIG_RED_BUYBACK_BPS_MAX} in steps of ${BIG_RED_BUYBACK_BPS_STEP}`
      );
    } else {
      bigRedBuybackBps = body.bigRedBuybackBps;
    }
  }

  // The paired asset. Validated against the REGISTRY (quoteAssets.ts), the
  // same table the picker's selectability derives from, so the key a row
  // records is one the chain could have admitted. Chain-checked too: a
  // Robinhood row on a Solana launch is a wrong record, not a wrong pair.
  // NOT checked for enablement — this POST runs after the on-chain create, and
  // refusing to record a market that already exists because the registry's
  // interlock lags the program strands a launch that is live and paid for.
  let quoteAssetKey: string | null = null;
  if (body.quoteAssetKey != null) {
    const k = body.quoteAssetKey;
    const reg = typeof k === "string" ? quoteAssetByKey(k) : null;
    if (!reg) {
      issues.push(`quoteAssetKey "${String(k)}" is not a quote-asset registry key`);
    } else if (reg.chain !== "solana") {
      issues.push(`quoteAssetKey "${k}" is a ${reg.chain} asset and cannot pair a Solana launch`);
    } else {
      quoteAssetKey = reg.key;
    }
  }

  // ── The launch referral partner, RE-VERIFIED (spec §1.6, D9) ──
  // The chain stores whatever wallet `set_launch_referral` is handed — a
  // program cannot read a Sigma profile — so the badge rule is a PRODUCT rule
  // and this is where it is enforced for the record. The create form runs the
  // same function live as the creator types; running it again here is not
  // belt-and-braces but the actual gate, because the form's answer arrives
  // over a wire anyone can write to.
  //
  // A FAILING WALLET IS REFUSED, NOT DROPPED. Silently persisting null would
  // leave a creator who named a partner with a row that says they did not, and
  // the on-chain set transaction (sent by the pipeline right after this) would
  // still pay that wallet — two writers disagreeing about who gets 10 bps of
  // every trade for the life of the curve. Refusing is also safe in the
  // chain-first ordering: `set_launch_referral` has NO lifecycle gate (its own
  // docs say so, deliberately, so a creator can retry), so a corrected re-POST
  // and a re-sent set transaction both still work.
  let referralWallet: string | null = null;
  if (typeof body.referralWallet === "string" && body.referralWallet.trim()) {
    const candidate = body.referralWallet.trim();
    if (!isReferralWalletShape(candidate)) {
      issues.push("referralWallet must be a Solana (base58) or Robinhood (0x…) address");
    } else {
      const verdict = await checkReferralWallet({
        wallet: candidate,
        requesterUserId: user.id,
      });
      if (!verdict.ok) {
        // The check's own code and sentence, verbatim: the creator reads the
        // same words the form showed them, and a client branches on one
        // vocabulary for both endpoints.
        return NextResponse.json(
          { error: verdict.code, message: verdict.message },
          { status: 400 }
        );
      }
      referralWallet = candidate;
    }
  }

  if (issues.length > 0) {
    return NextResponse.json(
      { error: "VALIDATION_FAILED", issues },
      { status: 400 }
    );
  }

  // ── Existing-row check ──────────────────────────────────
  // We use a SELECT-then-INSERT instead of an upsert because we
  // want a different status code for "already exists past
  // PENDING" vs "first-time create".
  const existing = await prisma.tokenLaunch.findUnique({
    where: { mint: body.mint },
  });

  if (existing && existing.status !== "PENDING") {
    // ⚠️ A RETRY OF A WRITE THAT ALREADY LANDED IS NOT A CONFLICT.
    // launchPipeline retries a lost metadata POST, and the commonest lost POST
    // is a network failure AFTER this route committed. The retry found the row
    // LIVE and got 409 LAUNCH_LIVE — terminal to the pipeline — so the creator
    // was told to contact support about a launch recorded perfectly. The EVM
    // record route answers the same situation with an idempotent 200. So does
    // this one, for the SAME creator re-sending the SAME signature; a different
    // user, or a different signature, is still the conflict the message names.
    const retrySig =
      typeof body.createTxSig === "string" && body.createTxSig.trim() ? body.createTxSig.trim() : null;
    if (existing.createdById === user.id && (!retrySig || existing.createTxHash === retrySig)) {
      // The retry is ALSO the only second chance the campaign registration
      // gets. The first save registers after its own INSERT; when that create
      // failed on a transient DB error the allocation the launchpad already
      // minted had no campaign row and no route could ever add one. So a
      // creator re-sending a LIVE launch with an allocation re-attempts the
      // registration here — idempotent (registerMarketingCampaign finds its
      // own row by launchId), and reported under the same `marketing` key the
      // first save uses. Omitted when no allocation was requested, so the
      // legacy response shape is untouched.
      if (marketingAllocationBps > 0) {
        // PAST PENDING IS NOT "ON CHAIN" (review [7], 2026-10-17). FAILED is
        // past PENDING too — the janitor's verdict on a save nothing ever
        // confirmed — and treating it as verified wrote a GrindHashtag for a
        // coin that does not exist: up to MAX_PAGES_PER_TAG paid X reads a
        // day on someone else's popular tag until the window ran out, every
        // real post naming it split across the squat. So a FAILED launch
        // registers nothing, and the registry row is written only for a
        // launch the chain confirmed: LIVE or GRADUATED with the create
        // signature on the row (createTxHash is stamped only by a verified
        // create — the insert path below, or the indexer that watched it
        // land). Anything else registers the campaign without the row; the
        // pull's registry repair writes it from the ADOPTED allocation on
        // chain (poll.ts syncGrindHashtag) — a coin that does not exist has
        // none. The hashtag a PENDING save holds stays exactly as the design
        // has it (§3.5): reserved on the campaign row, not iterated.
        const launchFailed = existing.status === "FAILED";
        const existingVerified =
          (existing.status === "LIVE" || existing.status === "GRADUATED") && !!existing.createTxHash;
        let marketing: { registered: boolean; reason?: string };
        if (launchFailed) {
          marketing = { registered: false, reason: "LAUNCH_FAILED" };
        } else {
          try {
            // The SAME fields as the insert path's call — the window too (a
            // retry used to register the 7-day default, audit §4).
            const r = await registerMarketingCampaign({
              launchId: existing.id,
              ticker: existing.ticker,
              chain: "solana",
              mint: existing.mint,
              allocationBps: marketingAllocationBps,
              windowSeconds: marketingWindowSeconds,
              createdById: user.id,
              mode: marketingMode,
              hashtag: marketingHashtag,
              slices: marketingSlices,
              chainVerified: existingVerified,
              launchCreatedAt: existing.createdAt,
              founderWallet: existing.creatorAddress,
            });
            marketing = registrationVerdict(r);
          } catch (e) {
            console.error("[launchpad/metadata] marketing registration threw (retry):", e);
            marketing = { registered: false, reason: "WRITE_FAILED" };
          }
        }
        return NextResponse.json({ ok: true, launch: serializeLaunch(existing), alreadyRecorded: true, marketing });
      }
      return NextResponse.json({ ok: true, launch: serializeLaunch(existing), alreadyRecorded: true });
    }
    return NextResponse.json(
      {
        error: "LAUNCH_LIVE",
        message:
          "This mint already has a confirmed on-chain launch; metadata is frozen.",
      },
      { status: 409 }
    );
  }

  // Allow the same user to retry (overwrite a PENDING row) — useful
  // when the user closes the modal mid-signing and re-opens it. If
  // a different user owns the PENDING row, we 409 — the grinded-mint
  // pool already gates pubkey collisions but we double-check here.
  if (existing && existing.createdById && existing.createdById !== user.id) {
    return NextResponse.json(
      {
        error: "MINT_CLAIMED_BY_OTHER",
        message:
          "This mint was reserved by a different user — claim a fresh one.",
      },
      { status: 409 }
    );
  }

  // Degen window is anchored to creation time per spec: degenUntil =
  // now + 24h (overridable in non-prod via DEGEN_WINDOW_MS for tests).
  const degenUntil = body.degenMode
    ? new Date(Date.now() + degenWindowMs())
    : null;

  // Big Red config — only meaningful when the toggle is on (`bigRedOn`, settled
  // in the destination block above). Default mode MANUAL; a target market cap
  // is kept only in TARGET_MCAP mode and only when it's a positive number.
  // Off → null both fields.
  const bigRedMode = bigRedOn
    ? body.bigRedMode === "TARGET_MCAP"
      ? "TARGET_MCAP"
      : "MANUAL"
    : null;
  const bigRedTargetMcapUsd =
    bigRedOn &&
    bigRedMode === "TARGET_MCAP" &&
    typeof body.bigRedTargetMcapUsd === "number" &&
    Number.isFinite(body.bigRedTargetMcapUsd) &&
    body.bigRedTargetMcapUsd > 0
      ? body.bigRedTargetMcapUsd
      : null;

  // Whitelist config — only when on AND Presale (validated above). The
  // custom graduation date is kept only when it survived validation;
  // bondingMaxDays stays at its schema default (30) so the cron's hard
  // cap applies. Off → flag false, custom date cleared.
  const whitelistOn = wantsWhitelist && body.kind === "PUMP_MAX";
  const whitelistHandles = whitelistOn ? parsedHandles.valid : [];

  // Tokenized Agent — when on, assign a unique deposit address. Reuse the
  // existing one on a PENDING retry so funds already sent to it aren't
  // orphaned; mint a fresh one on first opt-in. Off → null. The matching
  // secret is intentionally not custodied here (see lib/launchpad/agent).
  const agentOn = !!body.tokenizedAgent;
  const agentDepositAddress = agentOn
    ? existing?.agentDepositAddress ?? generateAgentDepositAddress()
    : null;

  // Agent persona — the creation-time capture (validated above when the
  // agent is on). Written on both upsert branches: a PENDING retry is a
  // form resubmit and therefore authoritative, same as every other
  // field. Off → all null.
  // Shared by both upsert branches (create + PENDING retry) so a draft
  // resave keeps the persona in sync like every other creator setting.
  // Off (agentOn false) → all four null, matching legacy rows.
  const agentPersona = {
    agentName: (agentOn && body.agentName?.trim()) || null,
    agentPersonality: (agentOn && body.agentPersonality?.trim()) || null,
    agentSkills: (agentOn && body.agentSkills?.trim()) || null,
    agentRevenueSharePct:
      agentOn && typeof body.agentRevenueSharePct === "number"
        ? body.agentRevenueSharePct
        : null,
  };
  // The creator's buyback % also SEEDS the live control field the
  // dashboard edits and the (seam) runner honors — otherwise a creator
  // who picked 30% at creation would see the schema-default 50%.
  // Whole-number clamp via the same helper the config route uses; when
  // the client sent no pct (stale bundle), the field is left untouched
  // (schema default on create, existing value on retry).
  const seededBuybackPct = agentOn
    ? clampBuybackPct(body.agentRevenueSharePct)
    : null;
  const seededBuyback =
    seededBuybackPct != null ? { agentBuybackPct: seededBuybackPct } : {};

  // The regex + "ends with sigma" checks above only constrain the SHAPE of
  // the string — any base58-looking value ending in "sigma" passed. Require
  // that the mint was actually claimed from the grinder pool BY THIS USER, so
  // launches can't be conjured for arbitrary addresses (and can't be created
  // against another creator's claimed mint).
  // Editing a row you already own stays allowed even if its mint predates
  // pool tracking — otherwise this check would lock creators out of their own
  // existing drafts.
  // ── CHAIN-FIRST verification (founder 2026-08-30) ────────────────────
  // The pipeline now signs create_launch BEFORE this POST and sends the
  // signature. When it is present we confirm on chain that the launch really
  // landed for THIS mint, and the row is written LIVE rather than PENDING —
  // which is also what stops a launch lingering in PENDING when the indexer
  // sidecar (scripts/sigma-indexer.ts, absent from vercel.json) is not running.
  //
  // A signature is a CLAIM until verified: without this check any client could
  // POST an arbitrary string and have its row marked live.
  //
  // Absent signature keeps the original behaviour (PENDING, indexer flips it),
  // so any other caller and any in-flight older client still work.
  const claimedSig =
    typeof body.createTxSig === "string" && body.createTxSig.trim()
      ? body.createTxSig.trim()
      : null;
  let verifiedCreator: string | null = null;
  let chainVerified = false;
  if (claimedSig) {
    const check = await verifyCreateLaunch({
      signature: claimedSig,
      mint: body.mint,
      creatorWallet: null,
    });
    if (check.ok) {
      chainVerified = true;
      verifiedCreator = check.creatorAddress;
    } else if (check.reason.startsWith("RPC_ERROR")) {
      // An RPC outage is not a failed launch. Fall through and write PENDING;
      // the indexer reconciles. Never reject a launch that already happened.
      console.warn("[launchpad/metadata] create verify RPC error:", check.reason);
    } else {
      // `message` matters now that CREATE_TX_UNVERIFIED is TERMINAL in the
      // pipeline's retry set: this is a one-shot, final error for the worst
      // outcome on this path — mint on chain, money spent, whitelist entries
      // lost — and postMetadata reads `message`, never `reason`. Without it
      // the creator saw "Metadata write failed: " (res.statusText is "" over
      // HTTP/2) with nothing separating MINT_DID_NOT_SIGN from TX_FAILED.
      return NextResponse.json(
        {
          error: "CREATE_TX_UNVERIFIED",
          reason: check.reason,
          message: `Couldn't verify the create transaction on chain (${check.reason}).`,
        },
        { status: 400 }
      );
    }
  }

  const ownsExisting = existing?.createdById === user.id;
  const claimed = ownsExisting
    ? null
    : await prisma.grindedMint.findUnique({
        where: { publicKey: body.mint },
        select: { claimedBy: true },
      });
  if (!ownsExisting && (!claimed || claimed.claimedBy !== user.id)) {
    return NextResponse.json(
      {
        error: "MINT_NOT_CLAIMED",
        message:
          "Claim a mint from /api/mint/grinded before saving launch metadata.",
      },
      { status: 403 }
    );
  }

  try {
    // The launch row and its allowlist are written in ONE interactive
    // transaction. The allowlist sync below is replace-all (delete then
    // recreate); as two separate statements, a crash or DB error between them
    // left a whitelist-gated presale with ZERO entries — which
    // /api/launchpad/whitelist/check reads as nobody-can-buy — until the
    // creator happened to resubmit the form.
    const row = await prisma.$transaction(async (tx) => {
      const launch = await tx.tokenLaunch.upsert({
        where: { mint: body.mint },
        create: {
          mint: body.mint,
          kind: body.kind as TokenLaunchKind,
          name: body.name.trim(),
          ticker: body.ticker.toUpperCase(),
          tagline: body.tagline.trim(),
          description: body.description?.trim() || null,
          imageUrl: body.imageUrl || null,
          imageMediaType: normalizeMediaType(body.imageMediaType),
          bannerUrl: body.bannerUrl || null,
          bannerMediaType: normalizeMediaType(body.bannerMediaType),
          twitterUrl: body.twitterUrl || null,
          telegramUrl: body.telegramUrl || null,
          websiteUrl: body.websiteUrl || null,
          createdById: user.id,
          // LIVE only on a chain-verified create; PENDING otherwise, exactly
          // as before, so the indexer still owns the un-verified path.
          status: chainVerified ? "LIVE" : "PENDING",
          // Hex of the root actually signed into create_launch, when this is a
          // whitelist presale. Lets the proof endpoint prove it is serving
          // against the same tree the chain holds instead of assuming it.
          whitelistRoot:
            typeof body.whitelistRoot === "string" && body.whitelistRoot.trim()
              ? body.whitelistRoot.trim()
              : null,
          ...(chainVerified
            ? {
                createTxHash: claimedSig,
                liveAt: new Date(),
                creatorAddress: verifiedCreator,
              }
            : {}),
          degenMode: !!body.degenMode,
          degenUntil,
          // Arm the lifecycle now; the cron mints + opens the window once
          // the launch goes LIVE. Non-Degen launches stay at NONE.
          degenState: body.degenMode ? "PENDING_MINT" : "NONE",
          tokenizedAgent: agentOn,
          agentDepositAddress,
          ...agentPersona,
          ...seededBuyback,
          // The split (pivot §6.7), validated above and locked on chain.
          // `gold` is DERIVED (holders > 0) so legacy readers keep their
          // meaning; the retired kind's column is never written again (dead);
          // `goldenHour` is deliberately NOT written: legacy, read-only.
          teamBps: split.teamBps,
          devBps: split.devBps,
          holdersBps: split.holdersBps,
          gold: goldOn,
          goldHourUtc,
          // Zero Capital's grant (spec §8.1), validated above against the
          // program's constant; null for every standard launch. The indexer
          // writes the same column from ZeroCapGranted, idempotently.
          zeroCapGrant,
          pairUsdc: !!body.pairUsdc,
          bigRedButton: bigRedOn,
          bigRedMode,
          bigRedTargetMcapUsd,
          bigRedBuybackBps,
          quoteAssetKey,
          // The team wallet, verified above (§1.6 / F5). Null when the team
          // has no share.
          referralWallet,
          whitelistBondingCurve: whitelistOn,
          customGraduationAt: whitelistOn ? customGraduationAt : null,
          launchOpensAt,
          // Auto-create the launch's token-gated community (1:1) so every new
          // coin has a home at /c/[mint] from creation. Nested create fires
          // only on INSERT (not the PENDING-retry update branch below), so we
          // never double-create; the gate defaults to holding the coin itself,
          // at the creator's chosen minimum (0 = any holder).
          // The backend chat toggle and the gate's explicit off ride the
          // same create (§3.2): chat off keeps the communities entry, opens
          // no room; No gate stores minHoldRaw 0 and `gated` false.
          community: {
            create: { gateMint: body.mint, minHoldRaw: communityMinHoldRaw, chatEnabled, gated },
          },
        },
        update: {
          kind: body.kind as TokenLaunchKind,
          name: body.name.trim(),
          ticker: body.ticker.toUpperCase(),
          tagline: body.tagline.trim(),
          description: body.description?.trim() || null,
          imageUrl: body.imageUrl || null,
          imageMediaType: normalizeMediaType(body.imageMediaType),
          bannerUrl: body.bannerUrl || null,
          bannerMediaType: normalizeMediaType(body.bannerMediaType),
          twitterUrl: body.twitterUrl || null,
          telegramUrl: body.telegramUrl || null,
          websiteUrl: body.websiteUrl || null,
          // Re-anchored to THIS save on a PENDING retry (the timer counts
          // from the latest accepted metadata write); null clears it.
          launchOpensAt,
          // Only re-arm while still PENDING (the SELECT above 409s past
          // PENDING), so we never clobber an in-flight Degen lifecycle.
          degenMode: !!body.degenMode,
          degenUntil,
          degenState: body.degenMode ? "PENDING_MINT" : "NONE",
          tokenizedAgent: agentOn,
          agentDepositAddress,
          ...agentPersona,
          ...seededBuyback,
          // The split (pivot §6.7) — a PENDING retry is a full resave; the
          // chain's copy is locked, so a retry cannot record a different one.
          teamBps: split.teamBps,
          devBps: split.devBps,
          holdersBps: split.holdersBps,
          gold: goldOn,
          goldHourUtc,
          // A PENDING retry follows the latest accepted pick, like the split:
          // a resave without the field clears it (the row can only move while
          // PENDING, and the chain's grant — if one exists — is re-stamped by
          // the indexer from ZeroCapGranted either way).
          zeroCapGrant,
          pairUsdc: !!body.pairUsdc,
          bigRedButton: bigRedOn,
          bigRedMode,
          bigRedTargetMcapUsd,
          bigRedBuybackBps,
          quoteAssetKey,
          // A PENDING retry is a full resave, so this follows the latest
          // accepted value like every other creator setting — including back
          // to null when the creator cleared the field. The row can only move
          // while the launch is still PENDING (past that the SELECT above
          // 409s), and the chain's own copy is one-shot, so a retry cannot
          // produce a row claiming a partner the chain will not pay.
          referralWallet,
          whitelistBondingCurve: whitelistOn,
          customGraduationAt: whitelistOn ? customGraduationAt : null,
          // A PENDING retry is a full resave of creator settings — the
          // community gate must follow the latest accepted value like
          // everything else (it previously kept the FIRST save's gate
          // silently). Upsert covers pre-feature rows missing the
          // nested-created Community.
          community: {
            upsert: {
              create: { gateMint: body.mint, minHoldRaw: communityMinHoldRaw, chatEnabled, gated },
              update: { minHoldRaw: communityMinHoldRaw, chatEnabled, gated },
            },
          },
        },
      });

      // Sync the allowlist rows. Replace-all (delete + recreate) keeps the
      // PENDING-retry path simple: re-submitting the form is authoritative
      // for the handle set. Resolve each @handle → User.id eagerly when it
      // already maps to a registered user (re-resolvable later by username
      // if not). No-op when whitelisting is off (clears any stale rows).
      await tx.launchWhitelistEntry.deleteMany({ where: { mint: body.mint } });
      if (whitelistOn && whitelistHandles.length > 0) {
        const users = await tx.user.findMany({
          where: { username: { in: whitelistHandles } },
          select: { id: true, username: true },
        });
        const idByName = new Map(
          users.map((u) => [u.username.toLowerCase(), u.id] as const)
        );
        // The client sends the wallet each handle resolved to at create time
        // — the exact leaves that went into the on-chain merkle root. Stored
        // so the proof endpoint can rebuild THAT set rather than re-resolving
        // usernames later and silently producing a different tree.
        const walletByHandle = new Map(
          (Array.isArray(body.whitelistWallets) ? body.whitelistWallets : [])
            .filter(
              (w): w is { handle: string; wallet: string } =>
                !!w &&
                typeof w.handle === "string" &&
                typeof w.wallet === "string"
            )
            .map((w) => [w.handle.trim().toLowerCase(), w.wallet.trim()])
        );
        await tx.launchWhitelistEntry.createMany({
          data: whitelistHandles.map((username) => ({
            mint: body.mint,
            username,
            userId: idByName.get(username) ?? null,
            wallet: walletByHandle.get(username) ?? null,
          })),
          skipDuplicates: true,
        });
      }

      return launch;
    });

    // ── Marketing campaign registration — AFTER the launch write, OUTSIDE it ──
    // The launch row is the thing that must exist; a campaign that cannot be
    // registered is a reason in the response, never a failed launch. Called on
    // the INSERT path AND on a PENDING resave of the same launch: the function
    // is idempotent per launchId, so a resave after a successful first
    // registration answers `registered: true` rather than TICKER_TAKEN against
    // ourselves, and a first save that lost its create to a transient DB error
    // (WRITE_FAILED) is retried here instead of orphaning the allocation the
    // launchpad already minted. (The old PENDING_RETRY short-circuit made that
    // orphan permanent — no other route creates campaign rows.)
    // registerMarketingCampaign never throws by contract; the try/catch is
    // the second line of that promise.
    let marketing: { registered: boolean; reason?: string } = {
      registered: false,
      reason: "NOT_REQUESTED",
    };
    if (marketingAllocationBps > 0) {
      try {
        const r = await registerMarketingCampaign({
          launchId: row.id,
          ticker: row.ticker,
          chain: "solana",
          mint: row.mint,
          allocationBps: marketingAllocationBps,
          // The creator's window (P4); the threshold is derived from the bps
          // inside (five wallets per percent, P3; 0 for Founder-curated).
          windowSeconds: marketingWindowSeconds,
          createdById: user.id,
          mode: marketingMode,
          hashtag: marketingHashtag,
          slices: marketingSlices,
          // The GrindHashtag (the pull's registry row) only for a launch the
          // chain confirmed — an unverified one may not exist (§3.5).
          chainVerified,
          launchCreatedAt: row.createdAt,
          founderWallet: verifiedCreator ?? row.creatorAddress,
        });
        marketing = registrationVerdict(r);
      } catch (e) {
        console.error("[launchpad/metadata] marketing registration threw:", e);
        marketing = { registered: false, reason: "WRITE_FAILED" };
      }
    }

    return NextResponse.json({ ok: true, launch: serializeLaunch(row), marketing });
  } catch (e) {
    console.error("[launchpad/metadata] write failed:", e);
    return NextResponse.json(
      { error: "WRITE_FAILED", message: (e as Error).message },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint");
  if (!mint || !MINT_BASE58_REGEX.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Pass ?mint=<base58>" },
      { status: 400 }
    );
  }
  const row = await prisma.tokenLaunch.findUnique({ where: { mint } });
  if (!row) return NextResponse.json({ launch: null });
  return NextResponse.json({ launch: serializeLaunch(row) });
}

/* ── helpers ──────────────────────────────────────────────── */

/** The response's `marketing` verdict from a registration. A curated
 *  registration that dropped a slice naming the founder's own wallet is
 *  registered — the allocation is manageable from the dashboard — and says
 *  so by name, so the composer can tell the founder to publish the slices
 *  the dashboard shows (the server refuses the founder set; the program
 *  refuses only allocation.founder). */
function registrationVerdict(
  r: Awaited<ReturnType<typeof registerMarketingCampaign>>
): { registered: boolean; reason?: string } {
  if (!r.registered) return { registered: false, reason: r.reason };
  return r.notice ? { registered: true, reason: r.notice } : { registered: true };
}

function isValidUrl(s: string): boolean {
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    return !!u.hostname;
  } catch {
    return false;
  }
}

/** Serialize a TokenLaunch row for the wire — BigInt → string so
 *  the response is valid JSON (BigInt isn't JSON-serializable). */
/**
 * The PUBLIC view of a launch.
 *
 * This was `{ ...row, <bigint fixups> }`, and GET below is fully anonymous —
 * no session, no check, just ?mint=<base58>. So every column on TokenLaunch
 * was readable by anyone who knew a mint, including things that are not the
 * token's public identity:
 *
 *   agentDepositAddress      a unique wallet address, straight out of the DB
 *   bigRedTargetMcapUsd      the market cap the creator's buyback is aimed at
 *   bigRedMode               and how it is configured to fire
 *   agentPersonality/Skills  the creator's agent configuration
 *   agentRevenueSharePct     their revenue split
 *   agentBuybackPct, agentPaused, agentLastRunAt   operational state
 *   createdById              an internal user id
 *   whitelistBondingCurve, bondingMaxDays, customGraduationAt,
 *   bondingGraduationFiredAt, degenStateAt          internal scheduling
 *
 * An ALLOWLIST rather than a denylist, matching PUBLIC_USER_SELECT and the
 * hosts projection in the streams routes: a column added to TokenLaunch later
 * is private by default and has to be named here to become public. A denylist
 * would leak every future column exactly the way this spread did.
 *
 * Deliberately KEPT public: the curve state and price aggregates (all of it is
 * readable on chain anyway and the cards need it), the socials, the media, the
 * feature flags a card renders, and the agent's buyback/burn TOTALS, which are
 * the product's own advertised stats. Its deposit address and its config are
 * not the same thing as its results.
 *
 * NOT justified as front-running protection, despite bigRedTargetMcapUsd
 * looking like it: bigRed.ts:10-13 says the buyback is a non-executing stub,
 * so there is nothing to front-run today. It is withheld because a creator's
 * configured trigger is theirs, not because a trade turns on it.
 */
function serializeLaunch(
  row: Awaited<ReturnType<typeof prisma.tokenLaunch.findUnique>>
) {
  if (!row) return null;
  return {
    id: row.id,
    mint: row.mint,
    creatorAddress: row.creatorAddress,
    name: row.name,
    ticker: row.ticker,
    tagline: row.tagline,
    description: row.description,
    imageUrl: row.imageUrl,
    bannerUrl: row.bannerUrl,
    imageMediaType: row.imageMediaType,
    bannerMediaType: row.bannerMediaType,
    twitterUrl: row.twitterUrl,
    telegramUrl: row.telegramUrl,
    websiteUrl: row.websiteUrl,
    kind: row.kind,
    status: row.status,
    liveAt: row.liveAt,
    presaleEndsAt: row.presaleEndsAt,
    launchOpensAt: row.launchOpensAt,
    graduatedAt: row.graduatedAt,
    createTxHash: row.createTxHash,
    graduateTxHash: row.graduateTxHash,
    holderCount: row.holderCount,
    degenMode: row.degenMode,
    degenUntil: row.degenUntil,
    degenState: row.degenState,
    tokenizedAgent: row.tokenizedAgent,
    agentName: row.agentName,
    pairUsdc: row.pairUsdc,
    bigRedButton: row.bigRedButton,
    goldenHour: row.goldenHour,
    // The fee split (pivot §6.7). Public: ["split", mint] is readable on chain
    // by anyone and every trade routes by it. Null on a legacy row.
    teamBps: row.teamBps,
    devBps: row.devBps,
    holdersBps: row.holdersBps,
    // Zero Capital (spec §8.1): the grant in base units as a STRING (BigInt
    // does not survive JSON), null on a standard launch; the claim stamp.
    // Public: ["zerocap", mint] is readable on chain by anyone.
    zeroCapGrant: row.zeroCapGrant != null ? row.zeroCapGrant.toString() : null,
    zeroCapClaimedAt: row.zeroCapClaimedAt,
    // The token-side contract fields (spec §5). Public because every one is
    // the token's identity or is readable on chain anyway: `gold` and the hour
    // are what the Gold hook enforces for every trader, the split is
    // BigRedState.buyback_bps, and the pair is the market's quote mint. The
    // Big Red TARGET above stays withheld — a configured trigger is the
    // creator's; the split is a rule every trade already sees.
    gold: row.gold,
    goldHourUtc: row.goldHourUtc,
    bigRedBuybackBps: row.bigRedBuybackBps,
    quoteAssetKey: row.quoteAssetKey,
    // The referral partner's WALLET, and nothing about who holds it. Public
    // for the same reason as the fields above: ["referral", mint] is readable
    // on chain by anyone and every trade credits the address, so withholding
    // it here would hide nothing. The @handle and badges are NOT echoed — this
    // GET is anonymous, and the check endpoint pairs a wallet with an identity
    // only for a signed-in caller (see its AUTH note).
    referralWallet: row.referralWallet,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    virtualSolLamports: row.virtualSolLamports.toString(),
    virtualTokenRaw: row.virtualTokenRaw.toString(),
    raisedLamports: row.raisedLamports.toString(),
    circulatingRaw: row.circulatingRaw.toString(),
    agentReceivedLamports: row.agentReceivedLamports.toString(),
    agentBurnedRaw: row.agentBurnedRaw.toString(),
    lastPriceUsd: row.lastPriceUsd?.toString() ?? null,
    volume24hUsd: row.volume24hUsd?.toString() ?? null,
    marketCapUsd: row.marketCapUsd?.toString() ?? null,
    change24hPct: row.change24hPct?.toString() ?? null,
  };
}
