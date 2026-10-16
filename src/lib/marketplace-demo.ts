// Fixtures for the marketplace's two deeper layers on the dev-only /preview
// route — the COLLECTION page and the NFT DETAIL page.
//
// DESIGN MOUNT. None of this is wired: there is no collections feed, no
// listing index and no mint path behind it yet. Plain data module (no "use
// client") so either a server or a client view can read it, matching
// lib/profile-demo.ts.
//
// Structure is ported from OpenSea's collection + item pages (founder
// 2026-10-08), with Sigma's own design language winning wherever the two
// disagree: our ink palette and corner scale, Sigma green rather than their
// blue, our pill grammar, our responsive-scaling rule.

export interface DemoTraitCategory {
  name: string;
  count: number;
}

export interface DemoNftTrait {
  label: string;
  value: string;
  count: number;
  pct: number;
}

export interface DemoNft {
  id: string;
  num: number;
  priceUsd: number;
  /** Rarity rank within the collection. */
  rank: number;
  lastSaleUsd: number | null;
  /** Fixed-price listing, or not. These are NOT auctions (founder
   *  2026-10-08) — there is no countdown anywhere in this model, so the card
   *  shows what it last traded for instead of a clock. */
  listed: boolean;
  /** Best standing offer on this item. */
  topOfferUsd: number;
  /* The clocks the toolbar's sort options actually order by — minutes ago.
     Every option in that menu has to move the grid; a sort that silently
     does nothing is worse than no sort. */
  listedAgoMin: number | null;
  lastSaleAgoMin: number | null;
  transferredAgoMin: number;
  createdAgoMin: number;
  /** Flat art ground — the collection's palette, one per item. */
  bg: string;
  fig: { skin: string; hat: string; torso: string; tie: string };
  traits: DemoNftTrait[];
}

export interface DemoCollection {
  slug: string;
  name: string;
  verified: boolean;
  chain: "Solana" | "Ethereum" | "Robinhood";
  /** Token standard, which the chain decides. */
  standard: string;
  creator: string;
  creatorVerified: boolean;
  items: number;
  created: string;
  royaltyPct: number;
  /** The mint/collection address — the copy button and the Solscan link. */
  address: string;
  explorer: string;
  website: string;
  x: string;
  about: string;
  floorUsd: number;
  floor1dPct: number;
  topOfferUsd: number;
  vol24hUsd: number;
  volTotalUsd: number;
  listed: number;
  listedPct: number;
  owners: number;
  ownersPct: number;
  /** Banner palette — the creator's upload in the real thing. */
  art: {
    ground: string;
    wash: [string, string];
    disc: string;
  };
  traitCategories: DemoTraitCategory[];
  items_: DemoNft[];
}

/** Deterministic per-item variation — same id, same card, every render. */
function hash(seed: string): number {
  // FNV-1a, then an avalanche mix. Without the mix, inputs that differ only
  // in a trailing digit ("…:bg:0" vs "…:bg:1") land close together and every
  // card in the grid comes out the same colour.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const GROUNDS = [
  "#F2D65C", "#9FD8CF", "#F0916A", "#B5A8E6", "#E8C9A0", "#8FC6E8",
  "#E6A6C8", "#A8D99A", "#F2B872", "#C3B8F0", "#7FC7B8", "#EDA8A0",
];

const SKINS = ["#E8B88A", "#C98F63", "#D9A06B", "#F0CFA8"];
const HATS = ["#1D1A2E", "#C0392B", "#2E6B5E", "#6B4BC2", "#EDD79A", "#1C2A4A"];
const TORSOS = ["#241A3A", "#0B2F26", "#2E1414", "#1F2A44", "#3A2B13", "#2B1733"];
const TIES = ["#4ADE80", "#38BDF8", "#F0ABFC", "#FBBF24", "#F87171", "#E2E8F0"];

const TRAIT_VALUES: Record<string, string[]> = {
  Background: ["Lemon", "Mint", "Coral", "Lilac", "Sand", "Sky"],
  Body: ["Turtleneck Green", "Hoodie Navy", "Puffer Red", "Tee White", "Varsity Gold"],
  Face: ["Cute", "Smirk", "Shades", "Sleepy", "Grin"],
  Headwear: ["Party Hat", "Bucket Hat", "Crown", "Beanie", "None", "Visor"],
  Accessory: ["Candy Cane", "Lollipop", "None", "Balloon", "Satchel"],
  Aura: ["None", "Static", "Ember", "Frost"],
};

function buildItem(slug: string, i: number): DemoNft {
  const num = 1000 + Math.round(hash(`${slug}:n:${i}`) * 8000);
  const id = `${slug}-${num}`;
  const r = (k: string) => hash(`${slug}:${k}:${i}`);
  const pick = <T,>(arr: T[], k: string): T =>
    arr[Math.floor(r(k) * arr.length) % arr.length];

  const traits: DemoNftTrait[] = Object.entries(TRAIT_VALUES).map(
    ([label, values], ti) => {
      const value = values[Math.floor(r(`t${ti}`) * values.length) % values.length];
      const pct = Math.max(0.4, Math.round(r(`p${ti}`) * 2200) / 100);
      return {
        label,
        value,
        count: Math.max(1, Math.round((pct / 100) * 2494)),
        pct,
      };
    }
  );

  return {
    id,
    num,
    // Floor-ish, with a spread upward — the grid reads "price low to high".
    priceUsd: 35.1 + Math.round(r("price") * r("price") * 42000) / 100,
    rank: 1 + Math.round(r("rank") * 2493),
    // Last sale is the card's second line, so most items need one — ~88%
    // have traded at least once; the rest honestly read "no sales yet".
    lastSaleUsd: r("sale") > 0.12 ? 30 + Math.round(r("sale2") * 2600) / 100 : null,
    listed: r("listed") > 0.28,
    topOfferUsd: (35.1 + Math.round(r("off") * 900) / 100) * 0.94,
    listedAgoMin: r("listed") > 0.28 ? Math.round(1 + r("lago") * 4300) : null,
    lastSaleAgoMin: r("sale") > 0.12 ? Math.round(3 + r("sago") * 9000) : null,
    transferredAgoMin: Math.round(2 + r("tago") * 12000),
    createdAgoMin: Math.round(40 + r("cago") * 260000),
    bg: pick(GROUNDS, "bg"),
    fig: {
      skin: pick(SKINS, "skin"),
      hat: pick(HATS, "hat"),
      torso: pick(TORSOS, "torso"),
      tie: pick(TIES, "tie"),
    },
    traits,
  };
}

export const DEMO_COLLECTION: DemoCollection = {
  slug: "netizens",
  name: "Netizens",
  verified: true,
  chain: "Solana",
  standard: "Metaplex NFT",
  creator: "netizens",
  creatorVerified: true,
  items: 2494,
  created: "Jan 2026",
  royaltyPct: 5,
  address: "NetZ4kPmT7RfW2aJcYbN8sLdHqGz5uEiK4oXA1vQ",
  explorer: "Solscan",
  website: "netizens.xyz",
  x: "netizens",
  about:
    "2,494 citizens of the feed, minted on Sigma. Every Netizen is pegged to its own 404 token, so the collection trades as art and as a market at the same time.",
  floorUsd: 35.1,
  floor1dPct: 58.3,
  topOfferUsd: 33.8,
  vol24hUsd: 151_300,
  volTotalUsd: 4_200_000,
  listed: 311,
  listedPct: 12.5,
  owners: 1180,
  ownersPct: 47.3,
  art: {
    ground: "#0B1526",
    wash: ["#12294A", "#1C4472"],
    disc: "#3A63A8",
  },
  traitCategories: [
    { name: "Background", count: 8 },
    { name: "Body", count: 32 },
    { name: "Face", count: 19 },
    { name: "Headwear", count: 41 },
    { name: "Accessory", count: 24 },
    { name: "Aura", count: 6 },
  ],
  // 60, not 24: the sweep ceiling is FIFTY, and with only ~70% of items
  // listed a 24-item fixture capped the slider at 20 — the control could
  // never reach the number it is specified to reach. 60 keeps >=50 listed.
  items_: Array.from({ length: 60 }, (_, i) => buildItem("netizens", i)).sort(
    (a, b) => a.priceUsd - b.priceUsd
  ),
};

/* usd() and compactUsd() moved to src/lib/marketplace/money.ts and are
   re-exported below, so there is exactly ONE implementation of each. Two
   copies is how the grid and the header come to round differently. */

/* ════════════════════════════════════════════════════════════════════
   PRO MODE — the dense right-hand panel (founder 2026-10-08)
   ════════════════════════════════════════════════════════════════════

   Sales / Depth / Floor charts plus an activity feed, and a currency switch
   that moves every price on the page between crypto and USD.

   All of it is DERIVED from the collection above rather than invented
   separately, so the panel and the grid can never disagree: the floor series
   lands on `floorUsd`, the depth book straddles it, and the activity feed
   references real items from `items_`. */

/** Display rate for the crypto side of the currency toggle. Fixture only —
 *  the real thing reads a price feed. Sigma's own `pyth.rs` is that reader on
 *  the contract side; nothing here is wired to it. */
/** ⚠️ LEGACY DISPLAY RATE — NO LONGER USED FOR FORMATTING, AND KEPT ONLY SO
 *  the fixtures below can describe themselves in round numbers.
 *
 *  This constant WAS the divisor inside money(), which made every Crypto-view
 *  figure on the collection page and the NFT modal wrong whenever SOL was not
 *  exactly $150 — and made an Ethereum or Robinhood collection print its price
 *  in SOL. useSolUsd.ts names that pattern outright: "`price ?? SOL_USD` is
 *  precisely the pattern the USD-first rules forbid."
 *
 *  The real rate now comes from the oracle through
 *  src/lib/marketplace/money.ts, which withholds (an em dash) rather than
 *  guessing when the oracle has not answered. */
export const SOL_USD = 150;

export type { Currency } from "@/lib/marketplace/money";

/* money() and compactMoney() now DELEGATE to the real formatter.
 *
 *  Re-exported from here rather than updated at each call site because the two
 *  marketplace surfaces call them ~75 times with a `currency` in scope and no
 *  rate. Threading a rate through all of them means touching every one, and a
 *  site that was missed would silently keep the constant — the exact failure
 *  being fixed. Delegating makes the fix total and leaves the signature alone.
 *
 *  THE INVARIANT THAT MAKES THIS SAFE: everything in the data is USD, and
 *  money() only chooses how to RENDER it. So a missed call site shows the
 *  wrong FORMAT at worst, never a wrong NUMBER. */
export {
  usd,
  compactUsd,
  money,
  compactMoney,
} from "@/lib/marketplace/money";

export interface DemoSale {
  /** Fraction of the window, 0 = oldest, 1 = now. */
  t: number;
  priceUsd: number;
}

export interface DemoDepthLevel {
  priceUsd: number;
  depth: number;
}

export interface DemoActivity {
  id: string;
  kind: "Sale" | "Mint";
  itemIndex: number;
  priceUsd: number;
  rank: number;
  from: string;
  to: string;
  ago: string;
  /** Up ticks print green, down ticks red — the reference's own colouring. */
  up: boolean;
}

const HANDLES = [
  "dd12341", "b02ec2", "pepeleen", "Fish-Bowl", "d71d5c", "Taki_noob",
  "BidsHub_o…", "42702", "979473", "cryptomistery", "Cloverlord", "eac0fb",
  "Thevido99", "kulbic", "exceptme2", "SmartFlip…", "_bavi_", "c455db",
];

/** Scatter of individual sales across the window — the Sales tab. Clusters
 *  tightly around the floor with occasional rarity outliers above it, which
 *  is what a real collection's tape looks like. */
export const DEMO_SALES: DemoSale[] = Array.from({ length: 150 }, (_, i) => {
  const t = hash(`sale:t:${i}`);
  const r = hash(`sale:p:${i}`);
  const outlier = hash(`sale:o:${i}`) > 0.93;
  const base = DEMO_COLLECTION.floorUsd * (0.92 + r * 0.22);
  return { t, priceUsd: outlier ? base * (1.4 + r * 1.6) : base };
}).sort((a, b) => a.t - b.t);

/** The order book around the floor — the Depth tab. Bids accumulate as price
 *  falls away below the floor, asks as it rises above it. */
export const DEMO_DEPTH: { bids: DemoDepthLevel[]; asks: DemoDepthLevel[] } = (() => {
  const mid = DEMO_COLLECTION.floorUsd;
  const bids: DemoDepthLevel[] = [];
  const asks: DemoDepthLevel[] = [];
  for (let i = 0; i < 28; i++) {
    const away = (i + 1) / 28;
    bids.push({
      priceUsd: mid * (1 - away * 0.75),
      depth: Math.round(118 * Math.pow(away, 0.55) + hash(`bid:${i}`) * 6),
    });
    asks.push({
      priceUsd: mid * (1 + away * 0.9),
      depth: Math.round(104 * Math.pow(away, 0.62) + hash(`ask:${i}`) * 6),
    });
  }
  return { bids: bids.reverse(), asks };
})();

/** Floor over the window — the Floor tab. Ends exactly on the collection's
 *  published floor, because a chart that disagrees with the header is a bug
 *  the reader notices before anything else. */
export const DEMO_FLOOR: DemoSale[] = (() => {
  const n = 80;
  const out: DemoSale[] = [];
  let p = DEMO_COLLECTION.floorUsd * 0.78;
  for (let i = 0; i < n; i++) {
    p += (hash(`floor:${i}`) - 0.46) * DEMO_COLLECTION.floorUsd * 0.055;
    out.push({ t: i / (n - 1), priceUsd: Math.max(p, DEMO_COLLECTION.floorUsd * 0.6) });
  }
  // Land the last sample on the published floor.
  out[n - 1] = { t: 1, priceUsd: DEMO_COLLECTION.floorUsd };
  return out;
})();

export const DEMO_ACTIVITY: DemoActivity[] = Array.from({ length: 22 }, (_, i) => {
  const r = (k: string) => hash(`act:${k}:${i}`);
  const mins = Math.round(2 + r("t") * 220);
  return {
    id: `act-${i}`,
    kind: (r("kind") > 0.78 ? "Mint" : "Sale") as DemoActivity["kind"],
    itemIndex: Math.floor(r("item") * DEMO_COLLECTION.items_.length),
    priceUsd: DEMO_COLLECTION.floorUsd * (0.93 + r("p") * 0.3),
    rank: 1 + Math.round(r("rank") * 2493),
    from: HANDLES[Math.floor(r("f") * HANDLES.length)],
    to: HANDLES[Math.floor(r("to") * HANDLES.length)],
    ago: mins < 60 ? `${mins}m` : `${Math.round(mins / 60)}h`,
    up: r("up") > 0.5,
  };
}).sort((a, b) => parseInt(a.ago) - parseInt(b.ago));


/* ════════════════════════════════════════════════════════════════════
   OFFERS
   ════════════════════════════════════════════════════════════════════ */

/** ⚠️ THERE IS NO SETTLEMENT-ASSET PICKER, AND THERE MUST NOT BE.
 *
 *  Sigma's front end is denominated in USD, FOMO-style (CLAUDE.md: "we mimic
 *  their front-end USD display"). That display is a deliberate fiction: the
 *  real asset is USDC on Solana, and whatever the user actually holds is
 *  swapped in the background before the instruction fires. The user never
 *  holds the intermediate asset and never sees it named.
 *
 *  An earlier pass put "wSOL / WETH" on the offer forms, reasoning from how
 *  OpenSea and Magic Eden fund offers. That reasoning is right about those
 *  marketplaces and wrong about this product — it leaked the settlement leg
 *  into a surface whose entire job is to hide it. The underlying appears in
 *  exactly one place: when the viewer flips the currency toggle themselves.
 *
 *  So offers carry NO symbol of their own. They render through `money()`
 *  like every other figure, which is what makes the toggle the single
 *  switch for all of them. */

/** Offer durations. Thirty days is the default on both references and the
 *  six-month ceiling is theirs too — an approval that outlives the price it
 *  was signed against is a standing bid nobody is watching. */
export const OFFER_DURATIONS = [
  { label: "1 hour", days: 1 / 24 },
  { label: "24 hours", days: 1 },
  { label: "3 days", days: 3 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "3 months", days: 90 },
  { label: "6 months", days: 180 },
] as const;

export const DEFAULT_OFFER_DURATION = "30 days";

/** Every trait VALUE a collection offer can be narrowed to, with how many
 *  items carry it — the trait filter's options. */
export function traitOptions(col: DemoCollection): { label: string; value: string; count: number }[] {
  const seen = new Map<string, { label: string; value: string; count: number }>();
  for (const item of col.items_) {
    for (const t of item.traits) {
      const key = `${t.label}:${t.value}`;
      const hit = seen.get(key);
      if (hit) hit.count += 1;
      else seen.set(key, { label: t.label, value: t.value, count: 1 });
    }
  }
  return [...seen.values()].sort((a, b) =>
    a.label === b.label ? b.count - a.count : a.label.localeCompare(b.label)
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE 404 TOKEN
   ════════════════════════════════════════════════════════════════════

   A 404 hybrid is a token PEGGED to an NFT, so a collection has exactly one
   of these and the collection page's token tab is about that token only —
   not a token search, which is the DEX's job. Hence the tab reads "404
   Tokens" rather than "Tokens": the distinction is the whole point. */

export interface DemoPeggedToken {
  ticker: string;
  name: string;
  verified: boolean;
  priceUsd: number;
  marketCapUsd: number;
  fdvUsd: number;
  holders: number;
  vol1dUsd: number;
  vol7dUsd: number;
  change1dPct: number;
  change7dPct: number;
  buys7d: number;
  sells7d: number;
  /** Normalised 0–1 closes, oldest → newest, for the area chart. */
  series: number[];
}

export const DEMO_PEGGED_TOKEN: DemoPeggedToken = {
  ticker: "NETZ",
  name: DEMO_COLLECTION.name,
  verified: true,
  priceUsd: 0.007996,
  marketCapUsd: 504_000_000,
  fdvUsd: 615_100_000,
  holders: 1_293_909,
  vol1dUsd: 1_600_000,
  vol7dUsd: 11_600_000,
  change1dPct: -7.6,
  change7dPct: -11,
  buys7d: 76_849,
  sells7d: 76_813,
  series: (() => {
    const n = 180;
    const out: number[] = [];
    let p = 0.52;
    for (let i = 0; i < n; i++) {
      // A run up, then the drawdown the 7d change states — the chart and the
      // figure beside it have to tell the same story.
      const drift = i < n * 0.55 ? 0.0055 : -0.009;
      p = Math.max(0.05, Math.min(1, p + drift + (hash(`tok:${i}`) - 0.5) * 0.055));
      out.push(p);
    }
    return out;
  })(),
};

/* ════════════════════════════════════════════════════════════════════
   THE OFFER BOOK
   ════════════════════════════════════════════════════════════════════ */

export interface DemoTraitOffer {
  trait: string;
  category: string;
  rarityPct: number;
  topOfferUsd: number;
  volumeUsd: number;
}

export interface DemoOfferLevel {
  priceUsd: number;
  /** Which trait this level targets; null = any item in the collection. */
  trait: string | null;
  offers: number;
  volumeUsd: number;
  /** PERSONAS indices — the bidders behind the level. */
  bidders: number[];
}

/** Trait-level bids, richest first. Rarity drives the bid: the scarcer the
 *  trait, the further over floor someone will reach for it. */
export const DEMO_TRAIT_OFFERS: DemoTraitOffer[] = [
  { trait: "Ice", category: "Skin", rarityPct: 0.35, topOfferUsd: 66.1, volumeUsd: 162.6 },
  { trait: "Gold", category: "Skin", rarityPct: 0.61, topOfferUsd: 55.9, volumeUsd: 195.1 },
  { trait: "Crown", category: "Headwear", rarityPct: 0.2, topOfferUsd: 45.4, volumeUsd: 90.6 },
  { trait: "Hammerhead", category: "Headwear", rarityPct: 0.2, topOfferUsd: 39.6, volumeUsd: 39.6 },
  { trait: "Flower Crown", category: "Headwear", rarityPct: 0.29, topOfferUsd: 34.7, volumeUsd: 69.3 },
  { trait: "Gold Sword", category: "Left Flipper", rarityPct: 0.35, topOfferUsd: 34.2, volumeUsd: 3_224.3 },
  { trait: "Sword Ice", category: "Right Flipper", rarityPct: 0.2, topOfferUsd: 33.8, volumeUsd: 601.5 },
  { trait: "Cowboy Hat", category: "Headwear", rarityPct: 0.35, topOfferUsd: 33.8, volumeUsd: 33.8 },
  { trait: "Headphones", category: "Headwear", rarityPct: 0.4, topOfferUsd: 33.4, volumeUsd: 105.3 },
  { trait: "Birthmark", category: "Body", rarityPct: 0.6, topOfferUsd: 33.4, volumeUsd: 100.0 },
  { trait: "Electric", category: "Body", rarityPct: 0.65, topOfferUsd: 33.4, volumeUsd: 100.0 },
  { trait: "Gold Medal", category: "Accessory", rarityPct: 0.3, topOfferUsd: 33.4, volumeUsd: 66.8 },
];

/** The book itself — price levels descending from the top bid. */
export const DEMO_OFFER_BOOK: DemoOfferLevel[] = (() => {
  const top = DEMO_COLLECTION.floorUsd * 0.927;
  const traits = [null, null, null, "Crown", null, "Ice", null, null, "Gold", null, null, null, "Gold Sword", null];
  return traits.map((trait, i) => {
    const priceUsd = top - i * (top * 0.012);
    const offers = 1 + Math.floor(hash(`book:n:${i}`) * 7);
    const n = Math.min(offers, 6);
    return {
      priceUsd,
      trait,
      offers,
      volumeUsd: priceUsd * offers,
      bidders: Array.from({ length: n }, (_, k) => Math.floor(hash(`book:b:${i}:${k}`) * 10)),
    };
  });
})();

export const DEMO_OFFER_TOTALS = {
  count: DEMO_OFFER_BOOK.reduce((s, l) => s + l.offers, 0),
  volumeUsd: DEMO_OFFER_BOOK.reduce((s, l) => s + l.volumeUsd, 0),
};

/* ════════════════════════════════════════════════════════════════════
   THE HOLDER BOOK
   ════════════════════════════════════════════════════════════════════ */

export interface DemoHolder {
  /** PERSONAS index when this holder has a Sigma account; null when the
   *  wallet has never signed up — which is most of a real cap table, and
   *  the row then prints the address rather than inventing an identity. */
  personaIdx: number | null;
  handle: string;
  wallet: string;
  owned: number;
  /** Item indices into DEMO_COLLECTION.items_ for the thumbnail strip. */
  items: number[];
  /** Share of this holder's whole book that sits in this collection. */
  portfolioPct: number;
}

export const DEMO_HOLDERS: DemoHolder[] = (() => {
  const names = [
    "coolghxst", "chandlerrrr", "nfts_are_safu", "netizenwhale", "netizenvault",
    "OpenIPDao", "WeitsmanGallery", "WhaleAGW", "NetizenAmateur", "andrewsaladino",
    "CrownUpGuy", "bigtuna77", "0f27b3", "gen0x",
  ];
  let owned = 71;
  return names.map((handle, i) => {
    const r = (k: string) => hash(`hold:${k}:${i}`);
    owned = Math.max(8, Math.round(owned * (0.86 + r("decay") * 0.1)));
    return {
      // Roughly half of a cap table are accounts; the rest are bare wallets.
      personaIdx: r("acct") > 0.45 ? i % 10 : null,
      handle,
      wallet: Array.from({ length: 6 }, (_, k) =>
        "0123456789abcdef"[Math.floor(hash(`w:${i}:${k}`) * 16)]
      ).join(""),
      owned,
      items: Array.from({ length: 4 }, (_, k) =>
        Math.floor(hash(`hi:${i}:${k}`) * DEMO_COLLECTION.items_.length)
      ),
      portfolioPct: Math.round(r("pf") * 9000) / 100,
    };
  });
})();

/* ════════════════════════════════════════════════════════════════════
   TRAIT CARDS
   ════════════════════════════════════════════════════════════════════ */

export interface DemoTraitCard {
  key: string;
  category: string;
  value: string;
  count: number;
  /** Cheapest LISTED item carrying the trait; null when none is for sale —
   *  a trait with no listings has no floor, and printing one would invent a
   *  price nobody can transact at. */
  floorUsd: number | null;
  topOfferUsd: number | null;
  /** Up to four item indices for the card's mosaic. */
  samples: number[];
}

/** Derived from the collection's OWN items, never hand-listed: the count,
 *  the floor and the samples all come from the same array the grid renders,
 *  so a collection with different traits produces a different board with no
 *  other change. That is the founder's "populates dynamically from the
 *  collection's trait data". */
export function traitCards(col: DemoCollection): DemoTraitCard[] {
  const map = new Map<string, DemoTraitCard>();
  col.items_.forEach((item, idx) => {
    for (const t of item.traits) {
      const key = `${t.label}:${t.value}`;
      let card = map.get(key);
      if (!card) {
        card = {
          key,
          category: t.label,
          value: t.value,
          count: 0,
          floorUsd: null,
          topOfferUsd: null,
          samples: [],
        };
        map.set(key, card);
      }
      card.count += 1;
      if (card.samples.length < 4) card.samples.push(idx);
      if (item.listed) {
        card.floorUsd = card.floorUsd == null ? item.priceUsd : Math.min(card.floorUsd, item.priceUsd);
      }
      card.topOfferUsd =
        card.topOfferUsd == null ? item.topOfferUsd : Math.max(card.topOfferUsd, item.topOfferUsd);
    }
  });
  return [...map.values()];
}

/* ════════════════════════════════════════════════════════════════════
   THE COLLECTION ACTIVITY FEED
   ════════════════════════════════════════════════════════════════════ */

export const ACTIVITY_EVENTS = [
  "Sale", "Mint", "Transfer", "Listing", "Item Offer", "Collection Offer",
  "Trait Offer", "Airdrop",
] as const;
export type ActivityEvent = (typeof ACTIVITY_EVENTS)[number];

export interface DemoActivityRow {
  id: string;
  event: ActivityEvent;
  itemIdx: number;
  /** Null for events that carry no price — a plain transfer, an airdrop. */
  priceUsd: number | null;
  qty: number;
  rank: number;
  /** PERSONAS index, or null for a wallet with no Sigma account. */
  fromIdx: number | null;
  toIdx: number | null;
  fromLabel: string;
  toLabel: string;
  agoMin: number;
}

const ACT_WALLETS = ["42702", "d71d5c", "cf8303", "2f0e00", "1f6175", "0f27b3", "eca9c6"];

export const DEMO_COLLECTION_ACTIVITY: DemoActivityRow[] = Array.from(
  { length: 40 },
  (_, i): DemoActivityRow => {
    const r = (k: string) => hash(`act2:${k}:${i}`);
    const roll = r("event");
    const event: ActivityEvent =
      roll > 0.86 ? "Mint"
      : roll > 0.74 ? "Transfer"
      : roll > 0.62 ? "Listing"
      : roll > 0.55 ? "Item Offer"
      : roll > 0.5 ? "Collection Offer"
      : roll > 0.47 ? "Trait Offer"
      : roll > 0.45 ? "Airdrop"
      : "Sale";
    const priced = event !== "Transfer" && event !== "Airdrop" && event !== "Mint";
    const itemIdx = Math.floor(r("item") * DEMO_COLLECTION.items_.length);
    const acct = (k: string) => (r(k) > 0.4 ? Math.floor(r(`${k}p`) * 10) : null);
    const fromIdx = acct("from");
    const toIdx = acct("to");
    return {
      id: `ca-${i}`,
      event,
      itemIdx,
      priceUsd: priced ? DEMO_COLLECTION.floorUsd * (0.93 + r("p") * 0.36) : null,
      qty: 1,
      rank: DEMO_COLLECTION.items_[itemIdx].rank,
      fromIdx,
      toIdx,
      fromLabel: ACT_WALLETS[Math.floor(r("fw") * ACT_WALLETS.length)],
      toLabel: ACT_WALLETS[Math.floor(r("tw") * ACT_WALLETS.length)],
      agoMin: Math.round(2 + r("t") * 1400),
    };
  }
).sort((a, b) => a.agoMin - b.agoMin);


/** Deterministic 0–1 from a string — the same mixer the fixtures use,
 *  exported so a view can generate its own stable series (the Analytics
 *  volume bars) without a second RNG that drifts between renders. */
export function hashPoint(seed: string): number {
  return hash(seed);
}
