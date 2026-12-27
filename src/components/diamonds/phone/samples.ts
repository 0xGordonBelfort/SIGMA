// The marketplace's samples: the preview page's, and the app's with the Demo switch on.
// The people, the diamonds and most of the collections are the desktop's own samples.

import { cohortSeller } from "@/lib/diamonds/demoCohort";
import { demoDiamondMarket } from "@/lib/diamonds/demo";
import type { Auction, Bid, Collection, Diamond, Face, Find, Person, Piece } from "./types";

export const person = (handle: string): Person => {
  const { username, avatarUrl, badges } = cohortSeller(handle, true);
  return { username, avatarUrl, badges };
};

const MIN = 60_000;
const HOUR = 60 * MIN;

type Look = Partial<Face> & Pick<Face, "ground" | "wash" | "disc">;
const face = (look: Look): Face => ({ skin: "#e8b88a", hat: "#15131f", torso: "#1c1c26", tie: "#e2e8f0", kind: "cap", eyes: "dots", ...look });

const BLUE: Look = { ground: "#0b1526", wash: ["#12294a", "#1c4472"], disc: "#3a63a8" };
const PLUM: Look = { ground: "#140b16", wash: ["#2a1130", "#441c4e"], disc: "#9a3aa8" };
const MINT: Look = { ground: "#0b1612", wash: ["#122a22", "#1c4435"], disc: "#3aa87e" };
const GOLD: Look = { ground: "#10100b", wash: ["#2a2411", "#4a3d1c"], disc: "#a8873a" };
const NIGHT: Look = { ground: "#0b0f16", wash: ["#111a30", "#1c284e"], disc: "#3a4fa8" };
const RED: Look = { ground: "#160b0b", wash: ["#301112", "#4e1c1e"], disc: "#a83a3f" };

export function sampleDiamonds(solUsd: number): Diamond[] {
  return demoDiamondMarket(true).bundles.map(({ id, tier, serial, priceSol, seller }) => ({
    id,
    tier,
    serial,
    listed: true,
    usd: priceSol * solUsd,
    seller: { username: seller.username, avatarUrl: seller.avatarUrl, badges: seller.badges },
  }));
}

export const sampleMine = (solUsd: number): Diamond[] => [
  { id: "m1", tier: "gold", serial: 611, listed: false, usd: null, seller: null },
  { id: "m2", tier: "blue", serial: 2204, listed: true, usd: 8.8 * solUsd, seller: null },
  { id: "m3", tier: "green", serial: 5120, listed: false, usd: null, seller: null },
  { id: "m4", tier: "green", serial: 9043, listed: false, usd: null, seller: null },
];

/** A sample's pieces have no pictures: each is drawn by its number. */
export const pieceOf = (n: number): Piece => ({ id: String(n), n, imageUrl: null });

export function sampleCollections(now: number): Collection[] {
  const make = (one: Omit<Collection, "imageUrl" | "mine" | "opens" | "closes" | "face" | "by"> & { by: string; look: Look; hours?: number; opensIn?: number; mine?: number[] }): Collection => {
    const { by, look, hours, opensIn, mine, ...rest } = one;
    return { ...rest, by: person(by), face: face(look), imageUrl: null, mine: (mine ?? []).map(pieceOf), closes: hours ? now + hours * HOUR : null, opens: opensIn ? now + opensIn * HOUR : null };
  };
  return [
    make({ slug: "trenchers", name: "Trenchers", symbol: "TRENCH", verified: true, by: "kirawave", chain: "robinhood", category: "Gaming", mintUsd: 24, minted: 2890, supply: 3333, royaltyPct: 5, hours: 6.4, mine: [214, 1077], look: { ...NIGHT, eyes: "shades", hat: "#4ade80", torso: "#182244", tie: "#4ade80" }, about: "3,333 trench diggers with a seat in every Trenchers game night." }),
    make({ slug: "delta-seats", name: "Delta Seats", symbol: "SEAT", verified: true, by: "junodelta", chain: "robinhood", category: "TCG", mintUsd: 49, minted: 512, supply: 1024, royaltyPct: 2.5, hours: 31, look: { ...MINT, kind: "card", torso: "#0c1f18", tie: "#a7f3d0" }, about: "Research seats, one card each. Holders read every call first." }),
    make({ slug: "ticker-tape", name: "Ticker Tape", symbol: "TAPE", verified: false, by: "tobimakes", chain: "robinhood", category: "Art", mintUsd: 18.6, minted: 300, supply: 640, royaltyPct: 5, hours: 19.2, look: { ...PLUM, kind: "waves", torso: "#6d2a78", tie: "#f0abfc" }, about: "640 prints of the tape, one for each big green day." }),
    make({ slug: "green-candle-club", name: "Green Candle Club", symbol: "GCC", verified: true, by: "leofounder", chain: "solana", category: "PFPs", mintUsd: 12, minted: 4120, supply: 5000, royaltyPct: 5, hours: 2.4, mine: [3301], look: { ...MINT, kind: "crown", hat: "#facc15", torso: "#14532d", tie: "#bbf7d0", skin: "#c98f63" }, about: "5,000 members. The club only has one rule." }),
    make({ slug: "vault-scans", name: "Vault Scans", symbol: "SCAN", verified: false, by: "ariascout", chain: "solana", category: "404", mintUsd: 27.5, minted: 980, supply: 2100, royaltyPct: 0, hours: 52, look: { ...BLUE, kind: "hood", hat: "#1d4ed8", torso: "#1e3a8a", tie: "#93c5fd", eyes: "beam" }, about: "Half token, half picture: sell the whole coin and the picture goes with it." }),
    make({ slug: "office-hours", name: "Office Hours", symbol: "HOURS", verified: true, by: "ariascout", chain: "robinhood", category: "PFPs", mintUsd: 8, minted: 0, supply: 600, royaltyPct: 3, opensIn: 21.5, look: { ...GOLD, hat: "#f59e0b", torso: "#3b2f12", tie: "#fde68a" }, about: "A pass to every Tuesday room." }),
    make({ slug: "night-shift", name: "Night Shift", symbol: "SHIFT", verified: true, by: "ashbuilds", chain: "robinhood", category: "PFPs", mintUsd: 15, minted: 0, supply: 1500, royaltyPct: 4, opensIn: 44, look: { ...NIGHT, kind: "hood", hat: "#334155", torso: "#0f172a", tie: "#38bdf8", eyes: "beam" }, about: "1,500 people who trade while you sleep." }),
    make({ slug: "long-candles", name: "Long Candles", symbol: "LONG", verified: false, by: "miradev", chain: "solana", category: "Art", mintUsd: 9, minted: 0, supply: 900, royaltyPct: 5, opensIn: 70, look: { ...GOLD, kind: "waves", torso: "#8a5a12", disc: "#facc15", tie: "#fde68a" }, about: "900 prints of one very green day." }),
    make({ slug: "cue-cards", name: "Cue Cards", symbol: "CUE", verified: true, by: "shippingdaily", chain: "solana", category: "TCG", mintUsd: 4.5, minted: 7400, supply: 10_000, royaltyPct: 4, hours: 74, look: { ...BLUE, kind: "card", torso: "#0f2340", tie: "#bfdbfe" }, about: "Trading cards of the calls that hit." }),
    make({ slug: "netizens", name: "Netizens", symbol: "NTZN", verified: true, by: "ronanmint", chain: "solana", category: "PFPs", mintUsd: 35, minted: 2494, supply: 2494, royaltyPct: 5, look: { ...BLUE, kind: "cap", hat: "#fb7185", torso: "#0f172a", tie: "#fb7185", eyes: "shades" }, about: "2,494 people who never log off." }),
    make({ slug: "paper-hands", name: "Paper Hands", symbol: "PAPER", verified: true, by: "tobimakes", chain: "ethereum", category: "Art", mintUsd: 92, minted: 888, supply: 888, royaltyPct: 5, look: { ...PLUM, kind: "hood", hat: "#e5e7eb", torso: "#e5e7eb", tie: "#9a3aa8", skin: "#d9a06b" }, about: "For everyone who sold the bottom." }),
    make({ slug: "big-red-originals", name: "Big Red Originals", symbol: "BIGRED", verified: false, by: "kirawave", chain: "ethereum", category: "Gaming", mintUsd: 110, minted: 444, supply: 444, royaltyPct: 5, look: { ...RED, kind: "crown", hat: "#ef4444", torso: "#450a0a", tie: "#fca5a5", skin: "#c98f63" }, about: "444 buttons. Press yours." }),
  ];
}

export function sampleAuctions(now: number, solUsd: number): Auction[] {
  const bidders = ["kirawave", "shippingdaily", "leofounder", "ronanmint", "ashbuilds", "miradev"];
  // The newest bid first, each under the one before it. Nobody bids on their own.
  const bids = (seller: string, top: number, step: number, mins: number): Bid[] =>
    bidders.filter((who) => who !== seller).slice(0, 5).map((who, i) => ({ id: `${top}-${i}`, by: person(who), amount: top - step * i * (1 + i * 0.35), at: now - (mins + i * i * 6 + i * 3) * MIN }));
  const none = face(NIGHT);
  const all: Omit<Auction, "top" | "yours">[] = [
    { id: "a4", name: "Gold Diamond #0042", by: person("tobimakes"), chain: "solana", tier: "gold", box: false, face: none, inDiamonds: false, opened: 30 * solUsd, step: 0.5 * solUsd, bids: bids("tobimakes", 41 * solUsd, 0.5 * solUsd, 2), count: 19, ends: now + 9.2 * MIN },
    { id: "a1", name: "Trenchers #0004", by: person("kirawave"), chain: "robinhood", tier: null, box: false, face: face({ ...RED, kind: "crown", hat: "#facc15", torso: "#1f2937", tie: "#facc15", eyes: "shades" }), inDiamonds: false, opened: 150, step: 25, bids: bids("kirawave", 1240, 25, 4), count: 23, ends: now + 47 * MIN },
    { id: "a3", name: "Loot Box, Series 2", by: person("shippingdaily"), chain: "solana", tier: null, box: true, face: none, inDiamonds: true, opened: 4000, step: 400, bids: bids("shippingdaily", 8200, 400, 6), count: 31, ends: now + 95 * MIN },
    { id: "a2", name: "Seascape 1/1", by: person("ariascout"), chain: "robinhood", tier: null, box: false, face: face({ ...NIGHT, kind: "waves", torso: "#1e3a8a", disc: "#38bdf8", tie: "#e0f2fe" }), inDiamonds: false, opened: 200, step: 15, bids: bids("ariascout", 860, 15, 11), count: 14, ends: now + 3.2 * HOUR },
    { id: "a5", name: "Netizens #0077", by: person("ronanmint"), chain: "solana", tier: null, box: false, face: face({ ...MINT, kind: "hood", hat: "#16a34a", torso: "#14532d", tie: "#86efac", skin: "#d9a06b" }), inDiamonds: false, opened: 90, step: 10, bids: bids("ronanmint", 228, 10, 19), count: 7, ends: now + 6.5 * HOUR },
    { id: "a8", name: "Blue Diamond #0339", by: person("leofounder"), chain: "solana", tier: "blue", box: false, face: none, inDiamonds: false, opened: 6 * solUsd, step: 0.25 * solUsd, bids: bids("leofounder", 12 * solUsd, 0.25 * solUsd, 8), count: 11, ends: now + 27 * HOUR },
  ];
  return all.map((one) => ({ ...one, top: one.bids[0].amount, yours: false }));
}

export const sampleFinds = (now: number): Find[] =>
  (
    [
      ["tobimakes", "green", 2],
      ["kirawave", "gold", 9],
      ["ashbuilds", "blue", 16],
      ["miradev", "green", 31],
      ["ronanmint", "green", 48],
      ["junodelta", "blue", 74],
    ] as const
  ).map(([who, tier, mins], i) => ({ id: `f${i}`, by: person(who), tier, at: now - mins * MIN }));
