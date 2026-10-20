// Global search — the demo switch's fixture layer.
//
// /search only ever queried the User table, so on a demo build (where the
// canonical cast is DATA, not accounts, and the database is frozen) typing
// "tobi" or "wif" returned "No accounts match" — a dead end on the one surface
// a viewer reaches for when they want to prove the app has anything in it.
//
// This module answers the same query from the two canonical fixture sets:
//
//   • PEOPLE — the eight hero PERSONAS from src/lib/mock-content.ts. Same
//     handles, avatars, bios, badges and follower counts the leaderboard,
//     For You and Bag Work already show.
//   • TOKENS — FAKE_SIGMA_LAUNCHES. Same tickers, artwork, prices and market
//     caps the Terminal quotes, so "$WIF · $1.84B mcap" in a search row is the
//     same $WIF on the board.
//
// EVERYTHING here takes a REQUIRED `demo` (the viewer's switch) and returns
// [] when it is false, so with the switch off /search behaves exactly as it
// does today: real accounts only, honest "No accounts match" when there are
// none.
//
// HONESTY / DEAD LINKS: persona rows carry `demo: true` and NO user id that
// resolves — they have no User row, so the caller must not link them to
// /profile/<handle> (notFound) and must not offer "Message" (POST
// /api/conversations would 404 on the userId). UserSearch enforces both.

import { PERSONAS } from "@/lib/mock-content";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import type { UserBadge } from "@/components/org/BadgeIcon";

export interface DemoSearchPerson {
  id: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
  followers: number;
  points: number;
  /** Always true — marks the row as a fixture with no User row behind it. */
  demo: true;
}

export interface DemoSearchToken {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  imageUrl: string | null;
  tagline: string;
  creator: string;
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
  /** "live" | "presale" | "graduated" — drives the row's status chip. */
  phase: string;
  isLive: boolean;
  /** Where the row navigates — a REAL route that lists this token. */
  href: string;
  demo: true;
}

function norm(q: string): string {
  return q.trim().toLowerCase().replace(/^[@$]/, "");
}

/**
 * Canonical personas matching `q` (handle or display name), ranked by
 * followers so the biggest accounts lead — the same instinct the real
 * ordering will have once these are accounts.
 *
 * [] unless `demo`.
 */
export function demoSearchPeople(
  q: string,
  demo: boolean,
  limit = 8
): DemoSearchPerson[] {
  if (!demo) return [];
  const needle = norm(q);
  if (!needle) return [];
  return PERSONAS.filter(
    (p) =>
      p.username.toLowerCase().includes(needle) ||
      p.displayName.toLowerCase().includes(needle)
  )
    .sort((a, b) => b.followers - a.followers)
    .slice(0, limit)
    .map((p) => ({
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      bio: p.bio,
      avatarUrl: p.avatarUrl,
      badges: p.badges,
      followers: p.followers,
      points: p.points,
      demo: true as const,
    }));
}

/**
 * Canonical tokens matching `q` (ticker, name or creator handle), ranked by
 * market cap. Numbers are read straight off FAKE_SIGMA_LAUNCHES — the same
 * rows the Terminal renders — so a ticker can never be quoted here at a price
 * the board disagrees with.
 *
 * [] unless `demo`.
 */
export function demoSearchTokens(
  q: string,
  demo: boolean,
  limit = 6
): DemoSearchToken[] {
  if (!demo) return [];
  const needle = norm(q);
  if (!needle) return [];
  return FAKE_SIGMA_LAUNCHES.filter(
    (l) =>
      l.ticker.toLowerCase().includes(needle) ||
      l.name.toLowerCase().includes(needle) ||
      l.creator.toLowerCase().includes(needle)
  )
    .sort((a, b) => b.marketCapUsd - a.marketCapUsd)
    .slice(0, limit)
    .map((l) => ({
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      emoji: l.emoji,
      imageUrl: l.logoUrl ?? l.imageUrl ?? null,
      tagline: l.tagline,
      creator: l.creator,
      priceUsd: l.priceUsd,
      change24h: l.change24h,
      marketCapUsd: l.marketCapUsd,
      phase: l.phase,
      isLive: !!l.isLive,
      // Straight to the token: the mint route renders fixture mints since
      // e0f1d8f (no-404 + fixture-aware TV2), so a $TICKER result no longer
      // dumps the user on the full board to hunt the token down again.
      href: tokenHref(l.mint),
      demo: true as const,
    }));
}

/**
 * The pre-typing shelf. /search is reached from the left-nav footer and the
 * top bar, and it used to land on nothing but an empty input — a nav click
 * into a blank page. These are the same fixture rows the query path returns,
 * just unfiltered: the biggest tokens and the biggest accounts.
 *
 * { people: [], tokens: [] } unless `demo`, so with the switch off the page
 * still opens on a bare input exactly as it does today.
 */
export function demoSearchSuggestions(demo: boolean): {
  people: DemoSearchPerson[];
  tokens: DemoSearchToken[];
} {
  if (!demo) return { people: [], tokens: [] };
  // "" matches nothing through the filters above (deliberately — an empty
  // query must never look like a result set), so the shelves are built here.
  const tokens = FAKE_SIGMA_LAUNCHES.filter((l) => l.phase !== "presale")
    .slice()
    .sort((a, b) => b.volumeUsd24h - a.volumeUsd24h)
    .slice(0, 5)
    .map((l) => ({
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      emoji: l.emoji,
      imageUrl: l.logoUrl ?? l.imageUrl ?? null,
      tagline: l.tagline,
      creator: l.creator,
      priceUsd: l.priceUsd,
      change24h: l.change24h,
      marketCapUsd: l.marketCapUsd,
      phase: l.phase,
      isLive: !!l.isLive,
      href: tokenHref(l.mint),
      demo: true as const,
    }));
  const people = PERSONAS.slice()
    .sort((a, b) => b.followers - a.followers)
    .slice(0, 5)
    .map((p) => ({
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      bio: p.bio,
      avatarUrl: p.avatarUrl,
      badges: p.badges,
      followers: p.followers,
      points: p.points,
      demo: true as const,
    }));
  return { people, tokens };
}

/** "$1.84B" / "$83.0M" / "$740.0M" — compact USD for a search row. */
export function formatSearchUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** Sub-dollar tokens need significant digits, not 2dp. */
export function formatSearchPrice(n: number): string {
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n <= 0) return "—";
  return `$${n.toFixed(Math.max(2, -Math.floor(Math.log10(n)) + 1))}`;
}

/** "18.4K followers" style compaction. */
export function formatSearchCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString("en-US");
}
