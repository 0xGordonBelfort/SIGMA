// What the phone's leaderboard shows with the viewer's Demo switch on. Every figure is the
// one that person's own profile has: the gain is their account's over that window, and their
// positions are the ones their profile lists. The reader stands among them with their own.
//
// Loaded only when it is needed (useBoard).

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { wearing } from "@/components/liveroom/phone/marks";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { sampleBookOf } from "@/components/profile/phone/samples";
import { sampleLines, type WorthRange } from "@/components/profile/phone/worthMath";
import { unitOf } from "@/components/token/phone/phoneTokenMath";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { demoFrats } from "@/lib/frats/demo";
import { EXTRA_AUDIENCE, PERSONAS, demoPointsLeaderboard } from "@/lib/mock-content";
import { demoPersonaProfile, demoProfilePortfolio } from "@/lib/profile-demo";
import { entryWords, spentOf, type FratMark, type FratRow, type Gains, type PositionRow, type Somebody, type TraderRow } from "./board";

/** The reader, as the server knows them. */
export interface Reader {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: readonly UserBadge[];
  joinedAt: number;
}

export interface BoardSamples {
  traders: readonly TraderRow[];
  positions: readonly PositionRow[];
  frats: readonly FratRow[];
}

const eachWindow = (gain: (w: WorthRange) => number): Gains => ({ "24h": gain("24h"), "7d": gain("7d"), "30d": gain("30d"), all: gain("all") });

const markOf = (f: FratMark): FratMark => ({ id: f.id, name: f.name, imageUrl: f.imageUrl ?? null, artSeed: f.artSeed, motif: f.motif, hue: f.hue });

/** The frats of the switch: each made what its members made between them. */
function fratsOf(traders: readonly TraderRow[]): FratRow[] {
  const gains = new Map(traders.map((t) => [t.who.username, t.gain]));
  return demoFrats(true).map((f) => {
    const known = f.members.flatMap((m) => gains.get(m.handle) ?? []);
    return {
      mark: markOf({ ...f, imageUrl: f.imageUrl ?? null }),
      members: f.members.map((m) => ({ handle: m.handle, name: m.displayName, avatarUrl: m.avatarUrl })),
      gain: known.length > 0 ? eachWindow((w) => known.reduce((sum, g) => sum + g[w], 0)) : null,
    };
  });
}

let kept: { for: string | null; made: BoardSamples } | null = null;

export function boardSamples(me: Reader | null, board: readonly BoardToken[], perps: readonly UniverseMarket[]): BoardSamples {
  if (kept && kept.for === (me?.id ?? null)) return kept.made;
  const now = Date.now();
  const points = [...demoPointsLeaderboard(true)].sort((a, b) => b.points - a.points).map((p) => p.username);
  const fratOf = new Map<string, FratMark>();
  for (const f of demoFrats(true)) for (const m of f.members) if (!fratOf.has(m.handle)) fratOf.set(m.handle, markOf({ ...f, imageUrl: f.imageUrl ?? null }));

  const cast = [...PERSONAS, ...EXTRA_AUDIENCE].filter((p, i, all) => all.findIndex((q) => q.username === p.username) === i && p.username !== me?.username);
  const people = [
    ...cast.map((p) => ({ id: p.id, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl, badges: wearing(p.username, p.badges), mine: false })),
    ...(me ? [{ id: me.id, username: me.username, displayName: me.displayName, avatarUrl: me.avatarUrl, badges: wearing(me.username, me.badges), mine: true }] : []),
  ];

  const traders: TraderRow[] = [];
  const positions: PositionRow[] = [];
  for (const p of people) {
    const portfolio = demoProfilePortfolio(p.username, true);
    if (!portfolio) continue;
    const identity = p.mine ? null : demoPersonaProfile(p.username, true);
    const joined = p.mine ? (me as Reader).joinedAt : (identity ? Date.parse(identity.createdAt) : now);
    const lines = sampleLines(p.username, portfolio, Math.max(0, now - joined));
    const place = points.indexOf(p.username) + 1;
    const who: Somebody = {
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      badges: p.badges,
      place: place > 0 ? place : null,
      frat: fratOf.get(p.username) ?? null,
      follows: p.mine ? null : false,
      sample: !p.mine,
    };
    const { book, tokens } = sampleBookOf({ id: p.id, username: p.username, portfolio }, board, perps);
    const largest = [...book.open].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
    traders.push({
      who,
      gain: eachWindow((w) => (w === "all" ? lines.all.points[lines.all.points.length - 1] - lines.all.points[0] : portfolio.ranges[w].changeUsd)),
      holds: largest.slice(0, 3).map((x) => x.on),
      more: Math.max(0, largest.length - 3),
    });
    for (const [open, rows] of [
      [true, book.open],
      [false, book.closed],
    ] as const) {
      for (const position of rows) {
        const token = tokens.find((t) => (t.perpMax !== undefined ? `perp:${t.mint}` : t.mint) === position.on.marketMint);
        // One that ended was sold at a price of its day, the one the home page's row of it has.
        const then = open ? 1 : 0.92 + 0.16 * unitOf(`${position.key}-sell`);
        positions.push({
          key: `${p.username}:${position.key}`,
          who,
          followers: identity?.stats.followersCount ?? 0,
          position,
          open,
          entry: token ? entryWords(position, { priceUsd: token.priceUsd * then, capUsd: token.perpMax !== undefined ? null : token.capUsd * then }) : null,
          spentUsd: spentOf(position),
        });
      }
    }
  }
  kept = { for: me?.id ?? null, made: { traders, positions, frats: fratsOf(traders) } };
  return kept.made;
}
