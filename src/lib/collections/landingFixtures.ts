// The marketplace Collections tab's SAMPLE collections, in one plain module
// (no "use client", no "server-only") so the cards that show them and the
// /collections/[slug] page that opens them read the same list.
//
// Before 2026-11-10 these rows lived inside the dock's CollectionsModule and a
// sample row refused to navigate, because no page sat behind it. The founder
// asked for mock collections to "route through like real ones will", so the
// page now resolves these slugs too — with the viewer's demo switch on only,
// the same gate every fixture on the platform sits behind.
//
// Typed as CollectionCardish, the shape /api/marketplace/collections serves,
// so a sample row and a real row render through the same code.
import type { CollectionCardish } from "@/lib/marketplace/client";

export const LANDING_FIXTURE_ROWS: CollectionCardish[] = [
  { id: "netizens", slug: "netizens", name: "Netizens", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◇", tier: "blue", items: 2494, minted: 2494, chain: "Solana", category: "PFPs", floorUsd: 35.1, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1526", wash: ["#12294A", "#1C4472"], disc: "#3A63A8" } },
  { id: "paper", slug: "paper-hands", name: "Paper Hands", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 888, minted: 888, chain: "Ethereum", category: "PFPs", floorUsd: 92.63, change24hPct: null, vol24hUsd: null, art: { ground: "#140B16", wash: ["#2A1130", "#441C4E"], disc: "#9A3AA8" } },
  { id: "candle", slug: "green-candle-club", name: "Green Candle Club", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: "green", items: 5000, minted: 4120, chain: "Solana", category: "Art", floorUsd: 1.49, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" } },
  { id: "golden", slug: "golden-hour", name: "Golden Hour", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◉", tier: "gold", items: 1200, minted: 1200, chain: "Solana", category: "404", floorUsd: 32.31, change24hPct: null, vol24hUsd: null, art: { ground: "#10100B", wash: ["#2A2411", "#4A3D1C"], disc: "#A8873A" } },
  { id: "trench", slug: "trenchers", name: "Trenchers", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 3333, minted: 2890, chain: "Robinhood", category: "Gaming", floorUsd: 5.2, change24hPct: null, vol24hUsd: null, art: { ground: "#0B0F16", wash: ["#111A30", "#1C284E"], disc: "#3A4FA8" } },
  { id: "bigred", slug: "big-red-originals", name: "Big Red Originals", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 444, minted: 444, chain: "Ethereum", category: "Gaming", floorUsd: 110.96, change24hPct: null, vol24hUsd: null, art: { ground: "#160B0B", wash: ["#301112", "#4E1C1E"], disc: "#A83A3F" } },
  { id: "cue", slug: "cue-cards", name: "Cue Cards", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◇", tier: "blue", items: 10000, minted: 7400, chain: "Solana", category: "TCG", floorUsd: 0.61, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" } },
  { id: "scans", slug: "vault-scans", name: "Vault Scans", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 2100, minted: 980, chain: "Solana", category: "404", floorUsd: 27.61, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1526", wash: ["#12294A", "#1C4472"], disc: "#3A63A8" } },
  { id: "tickets", slug: "golden-tickets", name: "Golden Tickets", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◉", tier: "gold", items: 777, minted: 777, chain: "Ethereum", category: "TCG", floorUsd: 441.2, change24hPct: null, vol24hUsd: null, art: { ground: "#140B16", wash: ["#2A1130", "#441C4E"], disc: "#9A3AA8" } },
  { id: "delta", slug: "delta-seats", name: "Delta Seats", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 1024, minted: 512, chain: "Robinhood", category: "TCG", floorUsd: 9.99, change24hPct: null, vol24hUsd: null, art: { ground: "#0B1612", wash: ["#122A22", "#1C4435"], disc: "#3AA87E" } },
  { id: "halving", slug: "halving-club", name: "Halving Club", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◈", tier: null, items: 2100, minted: 2100, chain: "Solana", category: "404", floorUsd: 84.9, change24hPct: null, vol24hUsd: null, art: { ground: "#10100B", wash: ["#2A2411", "#4A3D1C"], disc: "#A8873A" } },
  { id: "tape", slug: "ticker-tape", name: "Ticker Tape", symbol: null, verified: false, avatarUrl: null, bannerUrl: null, glyph: "◇", tier: null, items: 640, minted: 300, chain: "Robinhood", category: "Art", floorUsd: 18.6, change24hPct: null, vol24hUsd: null, art: { ground: "#0B0F16", wash: ["#111A30", "#1C284E"], disc: "#3A4FA8" } },
];

/** The hero carousel's one sample that is not in the list above. Opened by
 *  its slug like the rest; never shown in the dock list. */
export const HERO_ONLY_FIXTURE_ROWS: CollectionCardish[] = [
  { id: "vault", slug: "vault-diamonds", name: "Vault Diamonds", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: "gold", items: 4444, minted: 4444, chain: "Solana", category: "404", floorUsd: 3610.73, change24hPct: null, vol24hUsd: null, art: { ground: "#140E22", wash: ["#2A1B4D", "#5A32A8"], disc: "#8257E0" } },
];

/** Featured Artists (founder 2026-11-10: "wire both to the same /collections/
 *  slug routing the dock uses"). An artist card opens that artist's sample
 *  collection; the slug is the artist's handle and the id is the card's own
 *  id with an "artist-" prefix. Name, item count and floor match the card.
 *  Never shown in the dock list. */
export const ARTIST_FIXTURE_ROWS: CollectionCardish[] = [
  { id: "artist-a1", slug: "tobimakes", name: "Tobi Makes", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 1_204, minted: 1_204, chain: "Solana", category: "Art", floorUsd: 42.80, change24hPct: null, vol24hUsd: null, art: { ground: "#1A1030", wash: ["#2E1B55", "#4B2C86"], disc: "#8257E0" } },
  { id: "artist-a2", slug: "halcy", name: "Halcy", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 444, minted: 444, chain: "Solana", category: "Art", floorUsd: 118.00, change24hPct: null, vol24hUsd: null, art: { ground: "#07211C", wash: ["#0D3A2F", "#145A48"], disc: "#2E6B5E" } },
  { id: "artist-a3", slug: "nebl", name: "Nebula", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 6_000, minted: 6_000, chain: "Solana", category: "Art", floorUsd: 9.40, change24hPct: null, vol24hUsd: null, art: { ground: "#0A1628", wash: ["#122A49", "#1C4472"], disc: "#3A63A8" } },
  { id: "artist-a4", slug: "pyr", name: "Pyre", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 888, minted: 888, chain: "Solana", category: "Art", floorUsd: 77.30, change24hPct: null, vol24hUsd: null, art: { ground: "#280D0A", wash: ["#481713", "#6E241D"], disc: "#C0392B" } },
  { id: "artist-a5", slug: "giltworks", name: "Gilt", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 320, minted: 320, chain: "Solana", category: "Art", floorUsd: 214.90, change24hPct: null, vol24hUsd: null, art: { ground: "#241A06", wash: ["#3E2E0C", "#634814"], disc: "#EDD79A" } },
  { id: "artist-a6", slug: "monocell", name: "Mono", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 10_000, minted: 10_000, chain: "Solana", category: "Art", floorUsd: 5.60, change24hPct: null, vol24hUsd: null, art: { ground: "#131316", wash: ["#1F1F24", "#32323A"], disc: "#8B98A5" } },
  { id: "artist-a7", slug: "vesper", name: "Vesper", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 2_048, minted: 2_048, chain: "Solana", category: "Art", floorUsd: 33.15, change24hPct: null, vol24hUsd: null, art: { ground: "#1F0A22", wash: ["#38123D", "#5A1E62"], disc: "#E0A6EE" } },
  { id: "artist-a8", slug: "kiteflies", name: "Kite", symbol: null, verified: true, avatarUrl: null, bannerUrl: null, glyph: "◆", tier: null, items: 777, minted: 777, chain: "Solana", category: "Art", floorUsd: 61.05, change24hPct: null, vol24hUsd: null, art: { ground: "#07191F", wash: ["#0D2B35", "#14434F"], disc: "#38BDF8" } },
];

const ALL = [...LANDING_FIXTURE_ROWS, ...HERO_ONLY_FIXTURE_ROWS, ...ARTIST_FIXTURE_ROWS];

/** The sample row a landing card's fixture id names (the hero, the 404 grid
 *  and the dock list all share these ids), or undefined. */
export function landingFixtureById(id: string): CollectionCardish | undefined {
  return ALL.find((r) => r.id === id);
}

/** The sample row behind a /collections/[slug] URL, or undefined. */
export function landingFixtureBySlug(slug: string): CollectionCardish | undefined {
  return ALL.find((r) => r.slug === slug);
}

/** The one place a collection card's destination is spelled: the
 *  collection's market page, /diamonds/collection/[slug] — banner, stats,
 *  Explore/Items/Traits, the items grid, the Buy/Sell bar — inside the real
 *  app shell as the signed-in viewer (founder 2026-11-12; replaces PR 62's
 *  /preview?view=collection, which rendered in the dev preview shell).
 *  Every marketplace collection card (hero slide, featured artists, 404
 *  cards, the browse grid's CollectionCard, the dock's Collections rows)
 *  reads this.
 *
 *  The market page resolves DATABASE collections only, so a sample slug
 *  opens its brand page (/collections/[slug]) instead, which does resolve
 *  samples with the viewer's demo switch on (founder 2026-11-12). */
export function collectionHref(slug: string): string {
  const s = encodeURIComponent(slug);
  return landingFixtureBySlug(slug) ? `/collections/${s}` : `/diamonds/collection/${s}`;
}

/** The collection's public BRAND page (banner, story, community). No longer
 *  a card's destination; reached from the mint surface's "Collection page"
 *  link. */
export function collectionBrandHref(slug: string): string {
  return `/collections/${encodeURIComponent(slug)}`;
}
