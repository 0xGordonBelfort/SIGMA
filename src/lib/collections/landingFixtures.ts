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

const ALL = [...LANDING_FIXTURE_ROWS, ...HERO_ONLY_FIXTURE_ROWS];

/** The sample row a landing card's fixture id names (the hero, the 404 grid
 *  and the dock list all share these ids), or undefined. */
export function landingFixtureById(id: string): CollectionCardish | undefined {
  return ALL.find((r) => r.id === id);
}

/** The sample row behind a /collections/[slug] URL, or undefined. */
export function landingFixtureBySlug(slug: string): CollectionCardish | undefined {
  return ALL.find((r) => r.slug === slug);
}

/** The one place a collection card's destination is spelled. */
export function collectionHref(slug: string): string {
  return `/collections/${encodeURIComponent(slug)}`;
}
