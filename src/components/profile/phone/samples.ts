// What the phone's profile shows with the viewer's Demo switch on, under the
// top of it: posts with a thesis, and everything else somebody does, on real
// tokens at real prices. Loaded only when it is needed.

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { sampleTokens } from "@/components/feed/home/thesisSamples";
import { sampleTheses, type SampleToken } from "@/components/token/phone/tabSamples";
import type { PostCardData } from "@/components/post/PostCard";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { buildFakeEndedPosts } from "@/lib/fake-ended-spaces";
import { demoProfilePosts } from "@/lib/profile-demo";
import type { PostThesis, TokenThesis } from "@/lib/thesis/tokenTheses";
import { entryOf, sampleBook, sampleTrades, type Book, type Position, type Trade } from "./book";
import type { ProfilePerson } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface ListedPost {
  post: PostCardData;
  sample?: PostThesis;
}

/** What a sample is made from, of whoever it is of. */
export type SamplePerson = Pick<ProfilePerson, "id" | "username" | "displayName" | "avatarUrl" | "badges" | "portfolio">;

const authorOf = (p: SamplePerson): PostCardData["author"] => ({ id: p.id, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl, badges: p.badges });

/** Theses on what the sample book holds, each saying what its row there says:
 *  one a market agrees with, a perp, one a market is against, and one they have
 *  sold out of. */
export function sampleThesisPosts(person: SamplePerson, book: Book, tokens: readonly SampleToken[], now: number): ListedPost[] {
  const author = authorOf(person);
  const h = person.username.toLowerCase();
  const tokenOf = (p: Position | undefined) => p && tokens.find((t) => (t.perpMax !== undefined ? `perp:${t.mint}` : t.mint) === p.on.marketMint);
  const spot = book.open.filter((p) => !p.perp);
  const best = [...spot].sort((x, y) => (y.gainPct ?? 0) - (x.gainPct ?? 0));
  const picks: [Position | undefined, string][] = [
    [best[0], "a"],
    [book.open.find((p) => p.perp), "c"],
    [best[best.length - 1] === best[0] ? undefined : best[best.length - 1], "b"],
    [book.closed.find((p) => !p.perp && (p.gainPct ?? 0) > 0), "e"],
  ];
  return picks
    .flatMap(([held, kind]): ListedPost[] => {
      const token = tokenOf(held);
      const t = token && sampleTheses(token, now).find((x) => x.id.endsWith(`-${kind}`));
      if (!held || !token || !t) return [];
      const id = `demo-profile-${h}-thesis-${kind}`;
      const ratio = 1 / (1 + (held.gainPct ?? 0) / 100);
      const value = held.valueUsd ?? 0;
      const way = held.perp?.side === "short" ? -1 : 1;
      const perp = held.perp ? { size: value, entry: entryOf(held, token.priceUsd) } : null;
      const mine: Partial<TokenThesis> = perp
        ? {
            stance: way > 0 ? "LONG" : "SHORT",
            leverage: held.perp?.leverage ?? null,
            entryUsd: perp.entry,
            targetUsd: way > 0 ? t.targetUsd : perp.entry * 0.86,
            perp: { positionUsd: perp.size, profitUsd: held.gainUsd ?? 0 },
            marketMint: held.on.marketMint,
          }
        : kind === "e"
          ? { sold: { tokens: value / token.priceUsd, entryRatio: ratio, exitRatio: 1, at: held.at } }
          : { held: { tokens: value / token.priceUsd, entryRatio: ratio, entryUsd: null }, entryUsd: token.priceUsd * ratio, entryCapUsd: token.capUsd * ratio };
      const at = kind === "e" ? held.at : Math.min(t.at, held.at + HOUR);
      return [
        {
          post: {
            id,
            body: t.text,
            type: "TEXT",
            createdAt: new Date(at).toISOString(),
            author,
            media: [],
            counts: { likes: t.hearts, comments: t.comments ?? 0, reposts: t.reposts ?? 0, bookmarks: 0 },
            viewer: { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
          },
          sample: {
            priceUsd: token.priceUsd,
            capUsd: perp ? null : token.capUsd,
            thesis: {
              ...t,
              ...mine,
              at,
              postId: id,
              repostedBy: null,
              author: { id: person.id, handle: person.username, name: person.displayName, avatarUrl: person.avatarUrl, x: null },
            },
          },
        },
      ];
    })
    .sort((x, y) => Date.parse(y.post.createdAt) - Date.parse(x.post.createdAt));
}

/** Their other posts and a room of theirs that has ended, spread between the
 *  trades. The desktop's samples have the dates of the summer. */
export function samplePosts(person: SamplePerson, trades: readonly Trade[], now: number): ListedPost[] {
  const author = authorOf(person);
  const posts = demoProfilePosts(
    { id: person.id, username: person.username, displayName: person.displayName, avatarUrl: person.avatarUrl, badges: person.badges ?? [] },
    "posts",
    true
  ).filter((p) => !p.quotedLaunch);
  const oldest = Math.min(now - 6 * DAY, ...trades.slice(0, 12).map((t) => t.at));
  const dated = posts.map((post, i): ListedPost => {
    const at = now - 5 * HOUR - ((now - 5 * HOUR - oldest) * i) / Math.max(1, posts.length);
    return { post: { ...post, author, createdAt: new Date(at).toISOString() } };
  });
  const [room] = buildFakeEndedPosts(author);
  const ran = now - 31 * HOUR;
  return room ? [...dated, { post: { ...room, author, createdAt: new Date(ran).toISOString() } }] : dated;
}

export interface ProfileSamples {
  book: Book;
  trades: readonly Trade[];
  theses: readonly ListedPost[];
  posts: readonly ListedPost[];
}

interface SampleBook {
  book: Book;
  trades: readonly Trade[];
  tokens: readonly SampleToken[];
  now: number;
}

/** Made once a visit for each account, so that the leaderboard, somebody's drawer and
 *  their profile all have the same one. */
const books = new Map<string, SampleBook>();

/** What somebody holds and has traded: all a list of many people needs of each. */
export function sampleBookOf(person: Pick<SamplePerson, "id" | "username" | "portfolio">, board: readonly BoardToken[], perps: readonly UniverseMarket[]): SampleBook {
  const was = books.get(person.id);
  if (was) return was;
  const now = Date.now();
  const { spot, pairs } = sampleTokens(board, perps);
  const book = sampleBook(person.username, person.portfolio?.investedUsd ?? 0, spot, pairs, now);
  const all: SampleBook = { book, trades: sampleTrades(person.username, book, now), tokens: [...spot, ...pairs], now };
  books.set(person.id, all);
  return all;
}

/** Made once a visit for each profile, so a list is the same one each time its
 *  tab is opened. */
const made = new Map<string, ProfileSamples>();

export function profileSamples(person: SamplePerson, board: readonly BoardToken[], perps: readonly UniverseMarket[]): ProfileSamples {
  const was = made.get(person.id);
  if (was) return was;
  const { book, trades, tokens, now } = sampleBookOf(person, board, perps);
  const all: ProfileSamples = { book, trades, theses: sampleThesisPosts(person, book, tokens, now), posts: samplePosts(person, trades, now) };
  made.set(person.id, all);
  return all;
}
