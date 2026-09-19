// Auctions — demo rows (front-end-first, like the diamonds sample market).
// Every row is { demo: true } with "demo-" ids so nothing is mistaken for a
// real listing. Loot boxes are PLATFORM-ONLY (seller @sigma) per product
// decision 2026-07-16; NFT auction creation is subscriber-gated.

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { AuctionVM } from "./types";

const GOLD: UserBadge = { kind: "ORG", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null, goldCheck: true };

function seller(username: string, gold = false) {
  return { username, displayName: null, avatarUrl: null, badges: gold ? [GOLD] : [] };
}

const now = () => Date.now();
const inMin = (m: number) => new Date(now() + m * 60_000).toISOString();
const inH = (h: number) => new Date(now() + h * 3_600_000).toISOString();

export function demoAuctions(): AuctionVM[] {
  return [
    {
      id: "demo-a1", kind: "NFT", title: "Wojak Genesis #004", imageUrl: null, glyph: "🏆",
      tier: "gold", currency: "SOL", currentBid: 48.0, minIncrement: 0.5, bids: 23,
      endsAt: inMin(47), status: "LIVE", reserveMet: true, topBidder: "gigabrain", viewerIsSeller: false, seller: seller("diamondhands", true), demo: true, verified: true,
    },
    {
      id: "demo-a2", kind: "NFT", title: "Solana Seascape — 1/1", imageUrl: null, glyph: "🌊",
      tier: "blue", currency: "SOL", currentBid: 21.5, minIncrement: 0.25, bids: 14,
      endsAt: inH(3.2), status: "LIVE", reserveMet: null, topBidder: "wagmi_wolf", viewerIsSeller: false, seller: seller("pixelwitch"), demo: true, verified: true,
    },
    {
      id: "demo-a3", kind: "LOOT_BOX", title: "Σ Loot Box — Series 2", imageUrl: null, glyph: "🎁",
      tier: null, currency: "DIAMONDS", currentBid: 12_400, minIncrement: 500, bids: 31,
      endsAt: inMin(95), status: "LIVE", reserveMet: null, topBidder: "wagmi_wolf", viewerIsSeller: false, seller: seller("sigma", true),
      odds: [
        { label: "GOLD 4%", rgb: "251,191,36" },
        { label: "BLUE 16%", rgb: "96,165,250" },
        { label: "GREEN 80%", rgb: "74,222,128" },
      ],
      demo: true,
    },
    {
      id: "demo-a4", kind: "NFT", title: "Gold Diamond #0042", imageUrl: null, glyph: "◆",
      tier: "gold", currency: "SOL", currentBid: 41.0, minIncrement: 0.5, bids: 19,
      endsAt: inMin(9), status: "LIVE", reserveMet: true, topBidder: "gigabrain", viewerIsSeller: false, seller: seller("copychief", true), demo: true,
    },
    {
      id: "demo-a5", kind: "NFT", title: "Degen Dreams #77", imageUrl: null, glyph: "🐸",
      tier: "green", currency: "SOL", currentBid: 3.8, minIncrement: 0.1, bids: 7,
      endsAt: inH(6.5), status: "LIVE", reserveMet: null, topBidder: "wagmi_wolf", viewerIsSeller: false, seller: seller("gigabrain"), demo: true, verified: true,
    },
    {
      id: "demo-a6", kind: "LOOT_BOX", title: "Σ Loot Box — Gold Run", imageUrl: null, glyph: "🎁",
      tier: "gold", currency: "DIAMONDS", currentBid: 9_850, minIncrement: 250, bids: 26,
      endsAt: inMin(22), status: "LIVE", reserveMet: null, topBidder: "wagmi_wolf", viewerIsSeller: false, seller: seller("sigma", true),
      odds: [
        { label: "GOLD 10%", rgb: "251,191,36" },
        { label: "BLUE 30%", rgb: "96,165,250" },
      ],
      demo: true,
    },
    {
      id: "demo-a7", kind: "NFT", title: "Inscription #21001", imageUrl: null, glyph: "📜",
      tier: null, currency: "SOL", currentBid: 1.25, minIncrement: 0.05, bids: 4,
      endsAt: inH(11), status: "LIVE", reserveMet: null, topBidder: "wagmi_wolf", viewerIsSeller: false, seller: seller("zeroknowledge"), demo: true,
    },
    {
      id: "demo-a8", kind: "NFT", title: "Blue Diamond #0339", imageUrl: null, glyph: "◆",
      tier: "blue", currency: "SOL", currentBid: 12.0, minIncrement: 0.25, bids: 11,
      endsAt: inMin(80), status: "LIVE", reserveMet: true, topBidder: "gigabrain", viewerIsSeller: false, seller: seller("modteam", true), demo: true, verified: true,
    },
    {
      id: "demo-a9", kind: "NFT", title: "CRT Ghost — animated", imageUrl: null, glyph: "👾",
      tier: "green", currency: "SOL", currentBid: 6.66, minIncrement: 0.1, bids: 9,
      endsAt: inH(2), status: "LIVE", reserveMet: false, topBidder: "dotmatrix", viewerIsSeller: false, seller: seller("globaldegen"), demo: true, verified: true,
    },
  ];
}
