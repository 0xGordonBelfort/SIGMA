// The thirteen tour slides, in the approved canvas order, with their copy word
// for word (gen.py SLIDES, 2026-12-20), and what each one shows. The founder
// added Connected apps directly after MAXX AI on 2026-12-21 (its card is
// ConnectedApps.tsx).
//
// Visuals: slides 1, 2 and 5 are drawn charts (TourCharts.tsx); slide 4,
// Connected apps, draws the four apps' marks (TourVisual.tsx). The rest are
// captures in public/tour, mapped from gen.py: MAXX_IMG → maxx-signals.webp,
// LIVE_POSTER → live-room.webp (the live slide is a still: the clip showed
// the retired sigma glyph), CAPTURES chats/pools/referrals/diamonds/nfts →
// coin-chats/liquidity-pools/referrals/leaderboard/nfts.webp, LAUNCH_IMG →
// launch-console.webp, VAULT_MP4 → vault.mp4 with VAULT_POSTER →
// vault-poster.webp.

export type SlideKey =
  | "trade"
  | "geo"
  | "maxx"
  | "connect"
  | "thesis"
  | "live"
  | "chats"
  | "pools"
  | "launch"
  | "referrals"
  | "diamonds"
  | "nfts"
  | "vault";

export interface TourSlide {
  key: SlideKey;
  title: string;
  /** Empty on MAXX AI and Connected apps, whose cards carry the benefit
   *  rows and the app tiles instead. */
  body: string;
}

export const SLIDES: readonly TourSlide[] = [
  {
    key: "trade",
    title: "Trade and earn diamonds",
    body: "You earn diamonds from trading perps, memes, stocks and NFTs, based on volume, not just from posts, likes and hearts.",
  },
  {
    key: "geo",
    title: "Trade where it\u2019s allowed",
    body: "Sigma checks your region before a perps order goes out. Charts stay open in every region.",
  },
  { key: "maxx", title: "MAXX AI", body: "" },
  { key: "connect", title: "Connected apps", body: "" },
  {
    key: "thesis",
    title: "Turn a trade into a thesis",
    body: "After a trade, add your thesis or open a market on it. Others take a side, and the graph shows where the crowd leans.",
  },
  {
    key: "live",
    title: "Host a live space",
    body: "Go live or schedule a space. Invite co-hosts, chat with the room and take Super Chats.",
  },
  {
    key: "chats",
    title: "Coin chats, built in",
    body: "Coins launched on Sigma come with their own chat room. Creators can keep it to holders.",
  },
  {
    key: "pools",
    title: "Sigma\u2019s own liquidity pools",
    body: "Coins that graduate trade in Sigma pools. Add liquidity and earn a share of trading fees.",
  },
  {
    key: "launch",
    title: "Launch on Robinhood Chain or Solana",
    body: "Pick Robinhood Chain or Solana when you launch a coin. Ethereum, Base and BNB come later.",
  },
  {
    key: "referrals",
    title: "Invite friends and earn",
    // Every account has one (founder, 2026-12-23: "Referrals will go to anyone
    // signed up"). This used to open "With MAXX AI or a Delta badge you get a
    // referral link", from when the programme was a paid perk.
    body: "Every account has a referral link. Earn a share of your friends\u2019 swap fees and subscriptions, plus diamonds when they post.",
  },
  {
    key: "diamonds",
    title: "Climb the diamond leaderboard",
    body: "Every diamond you earn moves you up the leaderboard.",
  },
  {
    key: "nfts",
    title: "Launch an NFT collection",
    body: "Upload your art and traits, set royalties, and mint your collection inside Sigma.",
  },
  {
    key: "vault",
    title: "Scan the vault",
    body: "Spend Green Diamonds to scan for a Gold, Blue or Green diamond NFT. Not every scan finds one.",
  },
];

/** A drawn chart: its viewBox on phones (gen.py tour_visual) and on wider
 *  screens (tour_visual_w). The frame grows to the chart's width at most. */
export interface ChartVisual {
  kind: "chart";
  chart: "trade" | "geo" | "thesis";
  phone: { w: number; h: number };
  web: { w: number; h: number };
}

/** A capture: shown whole at its own aspect ratio (cover, from the top). */
export interface ImageVisual {
  kind: "image";
  src: string;
  /** The file's pixel size, for the aspect ratio. */
  w: number;
  h: number;
  /** Empty where the slide's own text says what it shows. */
  alt: string;
  /** The frame's width on phones (gen.py: 358, or 300 for MAXX AI). On wider
   *  screens it is min(640, 440 × aspect), as tour_visual_w sizes it. */
  phoneW: number;
}

/** The vault clip, square: 318 on phones, 400 on wider screens, radius 28. */
export interface VaultVisual {
  kind: "vault";
}

/** Connected apps: the four apps' marks (X, ChatGPT, Grok, Claude), two by
 *  two, in a square frame: 300 on phones, 400 on wider screens. */
export interface AppsVisual {
  kind: "apps";
}

export type TourVisualSpec = ChartVisual | ImageVisual | VaultVisual | AppsVisual;

export const VAULT_VIDEO = "/tour/vault.mp4";
export const VAULT_POSTER = "/tour/vault-poster.webp";

export const VISUALS: Record<SlideKey, TourVisualSpec> = {
  trade: { kind: "chart", chart: "trade", phone: { w: 358, h: 330 }, web: { w: 560, h: 420 } },
  geo: { kind: "chart", chart: "geo", phone: { w: 358, h: 360 }, web: { w: 520, h: 440 } },
  maxx: { kind: "image", src: "/tour/maxx-signals.webp", w: 576, h: 333, alt: "", phoneW: 300 },
  connect: { kind: "apps" },
  thesis: { kind: "chart", chart: "thesis", phone: { w: 358, h: 300 }, web: { w: 560, h: 360 } },
  live: {
    kind: "image",
    src: "/tour/live-room.webp",
    w: 1170,
    h: 1260,
    alt: "A live space: the stage, a $50 Super Chat and the room",
    phoneW: 358,
  },
  chats: { kind: "image", src: "/tour/coin-chats.webp", w: 1170, h: 1260, alt: "", phoneW: 358 },
  pools: { kind: "image", src: "/tour/liquidity-pools.webp", w: 1170, h: 1260, alt: "", phoneW: 358 },
  launch: {
    kind: "image",
    src: "/tour/launch-console.webp",
    w: 1250,
    h: 472,
    alt: "The create console: Coins, NFTs and Hybrid 404, then the chain: Robinhood or Solana, with Ethereum, Base and BNB later",
    phoneW: 358,
  },
  referrals: { kind: "image", src: "/tour/referrals.webp", w: 1170, h: 1060, alt: "", phoneW: 358 },
  diamonds: { kind: "image", src: "/tour/leaderboard.webp", w: 1170, h: 320, alt: "", phoneW: 358 },
  nfts: { kind: "image", src: "/tour/nfts.webp", w: 1170, h: 905, alt: "", phoneW: 358 },
  vault: { kind: "vault" },
};

/** The still each slide shows first, so the next one can be fetched early.
 *  None for the drawn charts and the Connected apps marks. */
export function slideStill(key: SlideKey): string | null {
  const v = VISUALS[key];
  if (v.kind === "image") return v.src;
  if (v.kind === "vault") return VAULT_POSTER;
  return null;
}
