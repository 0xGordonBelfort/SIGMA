// Collections — demo rows for the :3030 preview board (front-end-first, like
// the auctions sample board). Every row is { demo: true } so cards celebrate
// locally and never write. Badge pairing rule shown on purpose: a Δ only ever
// renders beside a gold check.

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { CollectionVM } from "./types";

const inH = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60e3).toISOString();

const GOLD_CHECK: UserBadge = {
  kind: "FOUNDER",
  orgSlug: "_verified",
  orgName: "Verified",
  badgeUrl: null,
  goldCheck: true,
};
const DELTA: UserBadge = {
  kind: "DELTA",
  orgSlug: "sigma",
  orgName: "Sigma",
  badgeUrl: null,
};

function creator(username: string, badges: UserBadge[] = []) {
  return { username, displayName: username, avatarUrl: null, badges };
}

export function demoCollections(): CollectionVM[] {
  return [
    {
      id: "demo-c1", slug: "wojak-genesis", name: "Wojak Genesis", glyph: "🏆",
      bannerUrl: null, avatarUrl: null, tier: "gold", currency: "SOL", mintPrice: 0.25,
      supply: 500, minted: 318, status: "LIVE", clockIso: inH(3.7),
      hearts: 212, diamonds: 212, verified: true,
      creator: creator("diamondhands", [GOLD_CHECK, DELTA]),
      viewerIsCreator: false, demo: true,
      description: "500 hand-drawn wojaks from the trenches.",
    },
    {
      id: "demo-c2", slug: "solana-seascapes", name: "Solana Seascapes", glyph: "🌊",
      bannerUrl: null, avatarUrl: null, tier: "blue", currency: "DIAMONDS", mintPrice: 250,
      supply: 1000, minted: 0, status: "UPCOMING", clockIso: inH(28.2),
      hearts: 64, diamonds: 64, verified: false,
      creator: creator("pixelwitch"),
      viewerIsCreator: false, demo: true,
      description: "1,000 generative tidescapes rendered on-chain.",
    },
    {
      id: "demo-c3", slug: "crt-ghosts", name: "CRT Ghosts", glyph: "👾",
      bannerUrl: null, avatarUrl: null, tier: null, currency: "SOL", mintPrice: 0.1,
      supply: 333, minted: 333, status: "SOLD_OUT", clockIso: null,
      hearts: 891, diamonds: 891, verified: true,
      creator: creator("dotmatrix", [GOLD_CHECK]),
      viewerIsCreator: false, demo: true,
      description: "Animated phosphor spirits. Gone in 40 minutes.",
    },
    {
      id: "demo-c4", slug: "degen-dreams", name: "Degen Dreams", glyph: "🐸",
      bannerUrl: null, avatarUrl: null, tier: "green", currency: "DIAMONDS", mintPrice: 120,
      supply: 777, minted: 402, status: "LIVE", clockIso: inH(11.5),
      hearts: 145, diamonds: 145, verified: false,
      creator: creator("gigabrain", [GOLD_CHECK, DELTA]),
      viewerIsCreator: false, demo: true,
      description: "777 fever-dream frogs for the believers.",
    },
    {
      id: "demo-c5", slug: "gold-standard", name: "Gold Standard", glyph: "◆",
      bannerUrl: null, avatarUrl: null, tier: "gold", currency: "SOL", mintPrice: 0.5,
      supply: 100, minted: 97, status: "LIVE", clockIso: inMin(42),
      hearts: 505, diamonds: 505, verified: true,
      creator: creator("modteam", [GOLD_CHECK]),
      viewerIsCreator: false, demo: true,
      description: "100 pieces. Vault-grade art, vault-grade scarcity.",
    },
    {
      id: "demo-c6", slug: "midnight-inscriptions", name: "Midnight Inscriptions", glyph: "📜",
      bannerUrl: null, avatarUrl: null, tier: null, currency: "SOL", mintPrice: 0.05,
      supply: 2100, minted: 0, status: "UPCOMING", clockIso: inH(75),
      hearts: 23, diamonds: 23, verified: false,
      creator: creator("globaldegen"),
      viewerIsCreator: false, demo: true,
      description: "2,100 inscriptions etched at the witching hour.",
    },
  ];
}
