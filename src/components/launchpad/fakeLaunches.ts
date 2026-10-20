// fakeLaunches — DEV-ONLY placeholder dataset for the DEX + Launchpad
// pages. Mirrors the shape the real on-chain sigma program will emit
// after we wire `useSigma.fetchSigmaMarket()` into a server-side
// indexer fan-out. Until that lands, the UI reads from this static
// list so designers can iterate on the layout without spinning up
// a localnet validator.
//
// Two launch types map to two UI surfaces:
//   • "fair"   — Fair Launch tokens (post-curve trading on
//                /dex; pre-grad cards include presale fill %).
//   • "max"    — Sigma Presales (1000 SOL raise target; cue
//                cards show progress + creator royalty split).
//                The "max" literal is preserved as the legacy
//                backend-style discriminator string (paired with
//                the on-chain PUMP_MAX enum value) so existing
//                serialization paths don't break during the
//                Pump.Max → Sigma Presale frontend rebrand.
//
// Every entry also carries a small `chartSeries` so the cards can
// render the Sigma-green sparkline without a fetch on first paint.
// Replace with the indexed Anchor account stream when the backend
// indexer ships (search FAKE_SIGMA_LAUNCHES for the wire-up site).

import type { UserBadge } from "@/components/org/BadgeIcon";

export type LaunchKind = "fair" | "max";
export type LaunchPhase = "presale" | "live" | "graduated";

export interface FakeSigmaLaunch {
  /** Mint pubkey (always ends with "sigma" in production). */
  mint: string;
  /** The blockchain the token lives on. Optional on fixtures — absent
   *  means "solana" for Sigma-launched rows; the DEX screener seeds
   *  variety for its invented external pairs. Real rows carry the
   *  server-stamped LaunchCardData.chain. */
  /** Every chain a listed token can trade on — the two Sigma curves plus the
   *  four EVM chains an EXTERNAL DexScreener pair can carry. Widened
   *  2026-10-11: Ethereum and HyperEVM pairs used to collapse to `undefined`
   *  here and then to a SOLANA pill downstream (badgeChainFrom's fixture
   *  default) — Pepe on Ethereum wore a Solana graphic. */
  chain?: "solana" | "base" | "bnb" | "robinhood" | "ethereum" | "hyperevm";
  /** Community.chatEnabled, as /api/launchpad/[mint] serializes it
   *  (LaunchCardData.chatEnabled). Absent → chat ON: fixtures and every
   *  read that does not include the community. */
  chatEnabled?: boolean;
  /** Ticker symbol — uppercase, 3–6 chars. */
  ticker: string;
  /** Long-form token name. */
  name: string;
  /** Inline emoji used as a graphic fallback if `imageUrl` is null
   *  — keeps the bubble + card surfaces visually populated even
   *  when the creator never uploaded artwork. */
  emoji: string;
  /** Creator-facing photo — the host's face shown when the token is
   *  LIVE (cue-card streamer overlay + live video frame). This is NOT
   *  the token's logo; it represents the person broadcasting. null =
   *  fall back to the token emoji on those surfaces. */
  imageUrl: string | null;
  /** The token's OWN logo / artwork (distinct from the creator's face
   *  above). Token-graphic surfaces (DEX list/detail, swap, pinned token
   *  cards) render this. null → derive a themed graphic from `emoji`
   *  (e.g. 🐕 → a dog) so the token never shows the creator's face. */
  logoUrl?: string | null;
  /** The token's wide BANNER artwork — shown in the DexScreener-style profile
   *  hover card, attached directly to the right of the enlarged logo. May be a
   *  still image, an animated GIF, or a short looping MP4 (see
   *  `bannerMediaType`). null → fall back to a handle-keyed gradient. */
  bannerUrl?: string | null;
  /** Renderer hint for `imageUrl` / `logoUrl`. "image" and "gif" both render
   *  in an <img> (GIFs animate automatically); kept for symmetry with the
   *  banner + so the backend can round-trip an animated logo's kind. */
  imageMediaType?: "image" | "gif" | "video";
  /** Renderer hint for `bannerUrl`: "image"/"gif" render in an <img> (GIFs
   *  animate automatically); "video" renders an autoplaying, muted, looping
   *  <video> (MP4). Defaults to "image" when omitted. */
  bannerMediaType?: "image" | "gif" | "video";
  /** One-liner description shown under the title on cue cards. */
  tagline: string;
  /** Creator handle (without the @). */
  creator: string;
  /** Launch type — drives which page surfaces the token. */
  kind: LaunchKind;
  /** Lifecycle state — drives chrome + CTA copy. */
  phase: LaunchPhase;
  /** Last-trade price in USD. Drives the big readout on the right rail. */
  priceUsd: number;
  /** 24h price change as a percentage (signed). */
  change24h: number;
  /** Market cap in USD. */
  marketCapUsd: number;
  /** 24h trading volume in USD. */
  volumeUsd24h: number;
  /** All-time-high price in USD. Surfaced as a small glow-green
   *  chip on the cue card next to volume. Tri-state:
   *    • number    — real/explicit ATH, rendered as-is.
   *    • undefined — legacy fixture rows; the card derives a
   *                  deterministic placeholder from priceUsd +
   *                  change24h so demo cards never render blank.
   *    • null      — REAL TokenLaunch rows (serializeForCard): the
   *                  indexer has no ATH column yet, so honest
   *                  surfaces HIDE the ATH readout instead of
   *                  fabricating one. */
  athUsd?: number | null;
  /** Diamond-reward chip value on the cue card. Same tri-state
   *  contract as athUsd:
   *    • number    — explicit reward, rendered as-is.
   *    • undefined — legacy fixture rows; the card derives a
   *                  deterministic seed via resolveDiamondReward.
   *    • null      — REAL TokenLaunch rows (serializeForCard): no
   *                  reward pipeline exists yet, so honest surfaces
   *                  HIDE the chip instead of hashing up a number. */
  diamondReward?: number | null;
  /** Hearts (likes) chip value on the cue card. Tri-state mirror of
   *  diamondReward: number = explicit, undefined = fixture rows seed
   *  via resolveHeartCount, null = REAL rows → hide the chip (no
   *  per-mint heart aggregate is indexed yet; real engagement
   *  hydrates through MarketEngagementRow's GET /engagement). */
  heartCount?: number | null;
  /** Total holder count — fed into the bubble map's bubble size. */
  holders: number;
  /** SOL raised so far (Sigma Presales) — null for fair launches. */
  raisedSol: number | null;
  /** SOL graduation target (Sigma Presale = 1000, Fair = 85).
   *  85 MIRRORS GRADUATION_SOL_THRESHOLD in
   *  programs/sigma-launchpad/src/constants.rs — the same value
   *  /api/terminal/board and lib/terminal/source.ts serve for real rows.
   *  Fixtures must agree with it or a token's "SOL to graduation" readout
   *  contradicts the board's percentage for the same mint. Do NOT restore
   *  the stale 116 figure that still lingers in other fixture files. */
  /** Presale/curve target in SOL. ZERO off Solana — Robinhood graduates at
   *  4.2 ETH and has no SOL expression, and 0 is this codebase's existing
   *  "no target" sentinel (DecksDrawer already guards `graduationSol > 0`).
   *  It is a TARGET, not a measurement: 0 means the chain has none here,
   *  which is unambiguous, unlike a measured 0. */
  graduationSol: number;
  /** Sparkline points — last ~24h of prices, oldest → newest. */
  chartSeries: number[];
  /** ISO timestamp of when the launch went live. Used for the "X ago" caption. */
  launchedAt: string;
  /** Optional creator-provided socials. Surface as icon links on the
   *  expanded detail rail. Omitted keys hide the corresponding icon. */
  socials?: {
    twitter?: string;
    telegram?: string;
    website?: string;
  };
  /** True when the token currently has an active Sigma live space
   *  attached (the creator is broadcasting to holders right now).
   *  Drives the red LIVE pill in the cue card's top-left. */
  isLive?: boolean;
  /** Which medium the creator is broadcasting on. Drives the
   *  badge variant on the cue card + the modal video frame:
   *    • "video" (default) — green LIVE pill + viewer-count chip
   *    • "audio" — Headphones + "Live Voice" pill (no video feed,
   *                static token graphic fills the frame)
   *  Only meaningful when `isLive` is true; ignored otherwise. */
  liveMode?: "video" | "audio";
  /** Solana wallet address of the token creator. Used by the
   *  Dashboard tab to gate visibility on "is the connected wallet
   *  the creator of any tokens in the feed?" Optional — most fake
   *  rows leave this undefined; a handful set it to a known test
   *  address so the Dashboard tab surfaces during design review. */
  creatorWallet?: string;
  /** Whether this launch opted into the Tokenized Agent feature at
   *  creation. When true AND the connected wallet is the creator, the
   *  modal surfaces the creator-only Agent bubble + dashboard. Optional —
   *  most fake rows leave it undefined (off). */
  tokenizedAgent?: boolean;
  /** Stream ID of the live room broadcasting THIS token. Each
   *  live launch gets its OWN dedicated stream ID (e.g.
   *  "sigma-live-goat", "sigma-live-bonk") so the
   *  LaunchDetailModal's "Open in → Live Studio / Voice Chat"
   *  bridge routes to that token's dedicated room — not a
   *  shared demo room. The URL also carries `pinToken=<mint>`
   *  so the destination room pins this token in its overlay
   *  layer. When real per-creator streams ship, this 1:1
   *  mapping holds; the IDs just become DB-backed Stream rows. */
  activeStreamId?: string;
  /** DEV-ONLY mock host profile for the live Trading View's Host Info
   *  panel, so it renders fully populated (PFP, badges, diamond count,
   *  wallets, charity) without a real creator User row behind the token
   *  handle. Only seeded for live launches — the panel only surfaces in
   *  the live Trading View. */
  mockHost?: {
    displayName?: string;
    avatarUrl?: string | null;
    badges?: UserBadge[];
    /** Diamond-points total shown in the panel header. */
    points?: number;
    /** Solana receive address. */
    solWallet?: string | null;
    /** Ethereum receive address. */
    ethWallet?: string | null;
    /** Per-stream charity wallet (Solana). */
    charityWallet?: string | null;
    referralCode?: string;
    verified?: boolean;
  };
}

/** Deterministic random walk seeded by string — used to generate the
 *  chart series for each launch so the values stay stable across
 *  renders. Pure JS, no deps. */
function seededWalk(seed: string, length: number, drift: number): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const out: number[] = [];
  let v = 0.5;
  for (let i = 0; i < length; i++) {
    h = (h * 9301 + 49297) & 0x7fffffff;
    const r = (h / 0x7fffffff) - 0.5;
    v = Math.max(0.05, Math.min(0.95, v + r * 0.08 + drift * 0.004));
    out.push(v);
  }
  return out;
}

export const FAKE_SIGMA_LAUNCHES: FakeSigmaLaunch[] = [
  {
    mint: "GoaT8Y3hHmnUYHpcA1aT5RnNZ7zhMHb1xJunkpAPsigma",
    ticker: "GOAT",
    name: "Goatseus Maximus",
    emoji: "🐐",
    // Selfie-style portrait — reads as a streamer broadcasting
    // a live community AMA. Cropped center on faces so the
    // image at opacity-25 over the cue card reads as a real
    // phone-cam thumbnail when overlaid on the dark frame.
    imageUrl:
      "https://images.unsplash.com/photo-1607746882042-944635dfe10e?w=600&h=600&fit=crop&crop=faces&auto=format&q=80",
    tagline: "The terminal of truths returns. AI-driven, community-led.",
    creator: "truthseeker",
    kind: "fair",
    phase: "live",
    priceUsd: 0.74,
    change24h: 28.4,
    marketCapUsd: 740_000_000,
    volumeUsd24h: 84_200_000,
    athUsd: 1.36,
    holders: 48_212,
    raisedSol: null,
    graduationSol: 85,
    chartSeries: seededWalk("GOAT", 48, 1.4),
    launchedAt: "2026-05-15T14:00:00Z",
    socials: {
      twitter: "https://twitter.com/goatseus",
      telegram: "https://t.me/goatseus",
      website: "https://goat.sigma.fun",
    },
    isLive: true,
    activeStreamId: "sigma-live-goat",
    creatorWallet: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    mockHost: {
      displayName: "TruthSeeker",
      avatarUrl:
        "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=200&h=200&fit=crop&crop=faces&auto=format&q=80",
      badges: [
        {
          kind: "FOUNDER",
          orgSlug: "sigma",
          orgName: "Sigma Founder",
          badgeUrl: null,
          goldCheck: true,
        },
        { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
      ],
      points: 184_320,
      solWallet: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      ethWallet: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F",
      charityWallet: "ChAr1tySgM4Truthx7Qe3RnNZ7zhMHb1xJunkpAPwxyz",
      referralCode: "TRUTH",
      verified: true,
    },
  },
  {
    mint: "wif3kJgKvqLU7yQ6Vj1VgABHaXYwhfDqNkjUq8sigma",
    ticker: "WIF",
    name: "dogwifhat",
    emoji: "🐶",
    // Portrait image so the WIF cue card has a real artwork
    // backdrop (the emoji-only fallback was reading too plain
    // next to the live tokens). At opacity-25 the photo grounds
    // the card without competing with the financial readout.
    imageUrl:
      "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=600&h=600&fit=crop&crop=faces&auto=format&q=80",
    tagline: "Pink hat. No leash. Bonded forever.",
    creator: "wifgang",
    kind: "fair",
    phase: "live",
    priceUsd: 1.85,
    change24h: -3.2,
    marketCapUsd: 1_840_000_000,
    volumeUsd24h: 142_000_000,
    athUsd: 4.83,
    holders: 188_402,
    raisedSol: null,
    graduationSol: 85,
    chartSeries: seededWalk("WIF", 48, -0.4),
    launchedAt: "2026-05-12T09:00:00Z",
    socials: {
      twitter: "https://twitter.com/dogwifcoin",
      website: "https://dogwifcoin.org",
    },
  },
  {
    mint: "BoNk9D8XPnRJZ3rWXBoRGiXC6xjnB7YaB1qpAPsigma",
    ticker: "BONK",
    name: "Bonk",
    emoji: "🐕",
    // Selfie-style portrait — looks like the BONK community
    // lead broadcasting from their phone. Reads as a live
    // stream thumbnail at opacity-25 on the cue card.
    imageUrl:
      "https://images.unsplash.com/photo-1488161628813-04466f872be2?w=600&h=600&fit=crop&crop=faces&auto=format&q=80",
    tagline: "The first Solana dog. Still bonking, still community.",
    creator: "bonkdao",
    kind: "fair",
    phase: "live",
    priceUsd: 0.0000245,
    change24h: 12.4,
    marketCapUsd: 1_820_000_000,
    volumeUsd24h: 88_400_000,
    athUsd: 0.00006841,
    holders: 712_000,
    raisedSol: null,
    graduationSol: 85,
    chartSeries: seededWalk("BONK", 48, 0.9),
    launchedAt: "2026-05-10T20:00:00Z",
    socials: {
      twitter: "https://twitter.com/bonk_inu",
      website: "https://bonkcoin.com",
    },
    isLive: true,
    liveMode: "audio",
    activeStreamId: "sigma-live-bonk",
    mockHost: {
      displayName: "Bonk DAO",
      avatarUrl:
        "https://images.unsplash.com/photo-1543466835-00a7907e9de1?w=200&h=200&fit=crop&crop=faces&auto=format&q=80",
      badges: [
        {
          kind: "FOUNDER",
          orgSlug: "sigma",
          orgName: "Sigma Founder",
          badgeUrl: null,
          goldCheck: true,
        },
        { kind: "ORG", orgSlug: "bonk", orgName: "BONK", badgeUrl: null },
      ],
      points: 92_640,
      solWallet: "BoNkWa11et5jKvqLU7yQ6Vj1VgABHaXYwhfDqNkjUq8z",
      ethWallet: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8",
      charityWallet: "ChAr1tyBoNk7Qe3RnNZ7zhMHb1xJunkpAPsigmaWxyz9",
      referralCode: "BONKDAO",
      verified: true,
    },
  },
  {
    mint: "FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma",
    ticker: "FWOG",
    name: "Fwog",
    emoji: "🐸",
    imageUrl: null,
    tagline: "The fwog hops where the vibes are. Frens only.",
    creator: "fwogfriends",
    kind: "fair",
    phase: "live",
    priceUsd: 0.083,
    change24h: 6.1,
    marketCapUsd: 83_000_000,
    volumeUsd24h: 4_100_000,
    athUsd: 0.142,
    holders: 22_404,
    raisedSol: null,
    graduationSol: 85,
    chartSeries: seededWalk("FWOG", 48, 0.6),
    launchedAt: "2026-05-14T12:00:00Z",
    socials: { twitter: "https://twitter.com/fwogfren" },
  },
  {
    mint: "MoO4DengR5jKvqLU7yQ6Vj1VgABHaXYwhfDqNqsigma",
    ticker: "MOODENG",
    name: "Moo Deng",
    emoji: "🦛",
    imageUrl: null,
    tagline: "Sassy hippo. Iconic energy. Bonding curve fully on-chain.",
    creator: "moodenghq",
    kind: "fair",
    phase: "live",
    priceUsd: 0.21,
    change24h: 15.3,
    marketCapUsd: 210_000_000,
    volumeUsd24h: 18_400_000,
    athUsd: 0.7384,
    holders: 64_300,
    raisedSol: null,
    graduationSol: 85,
    chartSeries: seededWalk("MOODENG", 48, 1.1),
    launchedAt: "2026-05-13T16:00:00Z",
    socials: {
      twitter: "https://twitter.com/moodenghippo",
      telegram: "https://t.me/moodeng",
    },
  },
  {
    mint: "MiChi5mbK36SZ7J19An8jFochhQS4of8g6BwUjbpsigma",
    ticker: "MICHI",
    name: "michi",
    emoji: "😼",
    // Portrait — gives the MICHI card visual texture (cat
    // tokens look better with an actual photo backdrop than
    // an emoji-on-radial wash).
    imageUrl:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=600&h=600&fit=crop&crop=faces&auto=format&q=80",
    tagline: "Just a cat. Just on chain. Just vibing.",
    creator: "michicat",
    kind: "fair",
    phase: "live",
    priceUsd: 0.31,
    change24h: -2.7,
    marketCapUsd: 310_000_000,
    volumeUsd24h: 9_800_000,
    athUsd: 0.485,
    holders: 34_120,
    raisedSol: null,
    graduationSol: 85,
    chartSeries: seededWalk("MICHI", 48, -0.2),
    launchedAt: "2026-05-11T11:00:00Z",
    socials: { twitter: "https://twitter.com/michicoin" },
    creatorWallet: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  },
  // ── Sigma Presales (kind === "max" on the wire) ──────────────
  {
    mint: "MaXxRakeR99w8oVAcA1aT5RnNZ7zhMHb1xJunkapsigma",
    ticker: "RAKEN",
    name: "Raken Protocol",
    emoji: "🌀",
    imageUrl: null,
    tagline: "Liquidity routing across every Solana DEX. By Raken Labs.",
    creator: "rakenlabs",
    kind: "max",
    phase: "presale",
    priceUsd: 0.0,
    change24h: 0,
    marketCapUsd: 0,
    volumeUsd24h: 0,
    holders: 1_842,
    raisedSol: 712,
    graduationSol: 1000,
    chartSeries: [],
    launchedAt: "2026-05-17T09:00:00Z",
    socials: {
      twitter: "https://twitter.com/rakenlabs",
      website: "https://raken.so",
    },
  },
  {
    mint: "MaXxNeBuLA9w8oVAcA1aT5RnNZ7zhMHb1xJunkapsigma",
    ticker: "NEBL",
    name: "Nebula Networks",
    emoji: "🌌",
    // Selfie-style portrait — reads as the Nebula founder
    // doing a live AMA from their phone the night before the
    // presale wraps. Image appears at opacity-25 over the
    // cue card's dark frame.
    imageUrl:
      "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=600&h=600&fit=crop&crop=faces&auto=format&q=80",
    tagline: "Privacy-preserving compute. Pre-launch raise live now.",
    creator: "nebulaorg",
    kind: "max",
    phase: "presale",
    priceUsd: 0.0,
    change24h: 0,
    marketCapUsd: 0,
    volumeUsd24h: 0,
    holders: 2_410,
    raisedSol: 924,
    graduationSol: 1000,
    chartSeries: [],
    launchedAt: "2026-05-18T15:00:00Z",
    socials: { twitter: "https://twitter.com/nebulanw" },
    isLive: true,
    activeStreamId: "sigma-live-nebl",
    creatorWallet: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  },
  {
    mint: "MaXxPyRiTe9w8oVAcA1aT5RnNZ7zhMHb1xJunkapsigma",
    ticker: "PYR",
    name: "Pyrite Finance",
    emoji: "🔥",
    imageUrl: null,
    tagline: "On-chain perpetuals with zero slippage matching engine.",
    creator: "pyritedev",
    kind: "max",
    phase: "presale",
    priceUsd: 0.0,
    change24h: 0,
    marketCapUsd: 0,
    volumeUsd24h: 0,
    holders: 884,
    raisedSol: 342,
    graduationSol: 1000,
    chartSeries: [],
    launchedAt: "2026-05-18T20:00:00Z",
    socials: {
      twitter: "https://twitter.com/pyritefi",
      telegram: "https://t.me/pyritefi",
      website: "https://pyrite.fi",
    },
  },
  {
    mint: "MaXxHaLcYon9w8oVAcA1aT5RnNZ7zhMHb1xJunkapsigma",
    ticker: "HALCY",
    name: "Halcyon Protocol",
    emoji: "🪶",
    imageUrl: null,
    tagline: "Decentralized identity primitives for the next-gen creator economy.",
    creator: "halcyonteam",
    kind: "max",
    phase: "presale",
    priceUsd: 0.0,
    change24h: 0,
    marketCapUsd: 0,
    volumeUsd24h: 0,
    holders: 1_204,
    raisedSol: 188,
    graduationSol: 1000,
    chartSeries: [],
    launchedAt: "2026-05-19T08:00:00Z",
    socials: { website: "https://halcyon.dev" },
  },
];

/** Convenience — live fair-launch tokens, sorted by 24h volume desc.
 *  Powers the /dex page bubble map + cue card grid. FIXTURES: `demo` is the
 *  viewer's demo switch (getDemoMode() on the server, useDemoMode() on the
 *  client; a preview route outside (app) passes DEMO_MODE) and is REQUIRED,
 *  so a caller cannot forget it — `[]` when it is false. */
export function liveFairLaunches(demo: boolean): FakeSigmaLaunch[] {
  if (!demo) return [];
  return FAKE_SIGMA_LAUNCHES
    .filter((l) => l.kind === "fair" && l.phase === "live")
    .sort((a, b) => b.volumeUsd24h - a.volumeUsd24h);
}

/** Convenience — Sigma Presales, sorted by raise progress desc.
 *  Powers the /launchpad page's active-presale grid. FIXTURES, gated on the
 *  REQUIRED `demo` exactly like liveFairLaunches — `[]` when it is false. */
export function activePresales(demo: boolean): FakeSigmaLaunch[] {
  if (!demo) return [];
  return FAKE_SIGMA_LAUNCHES
    .filter((l) => l.kind === "max" && l.phase === "presale")
    .sort(
      (a, b) =>
        (b.raisedSol ?? 0) / b.graduationSol -
        (a.raisedSol ?? 0) / a.graduationSol
    );
}
