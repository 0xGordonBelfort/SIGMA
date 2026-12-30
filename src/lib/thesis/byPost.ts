import "server-only";

// The thesis, or the token, under each of these posts, for the phone's
// timeline (founder, 2026-12-25: "The new version looks just like the thesis
// and all token bubbles that shows position and profit. With entry and.
// Target."). Each is the row the token's own page has (byToken), with the
// author's position in it and what the token trades at, so the card in the
// timeline and the one on the chart say one thing.
//
//   a post with a thesis   that thesis
//   a post of a token      what its author has said about that token, nearest in
//                          time to the post; or, where they never said
//                          anything, the token with what they hold of it
//
// The feed itself does not wait for any of this: it is asked for afterwards, a
// screenful of posts at a time.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { splitMint } from "@/lib/communities/externalCommunity";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { withFigures } from "@/lib/marketTokens/figures";
import { blockedAuthorIdsFor, visibleAuthorWhere } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { stockTokenFor, type StockToken } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { launchTrades, orderTrades, thesesByPostId, type AuthorTrades } from "./byToken";
import type { PostThesis, TokenThesis } from "./tokenTheses";

/** A screenful. */
export const BY_POST_MAX = 24;
/** Tokens whose trades are looked up for one answer: each is a read of its own,
 *  one after another. */
const TRADED_MAX = 12;

const num = (v: unknown): number | null => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** A token by the key its theses go by (market.ts thesisMarketMint). */
interface Token {
  priceUsd: number | null;
  capUsd: number | null;
  /** Where its trades are on record: Sigma's own ledger, or the orders. */
  trades?: (authors: string[]) => Promise<AuthorTrades>;
  /** A launch's own name and picture, for a post that has no thesis on it. */
  face?: Pick<TokenThesis, "name" | "ticker" | "imageUrl" | "chain">;
}

const sameAddress = (address: string) => (address.startsWith("0x") ? address.toLowerCase() : address);

async function tokensOf(keys: readonly string[]): Promise<Map<string, Token>> {
  const out = new Map<string, Token>();
  const on = keys.map((key) => ({ key, ...splitMint(key) }));
  const stocks: { key: string; stock: StockToken }[] = [];
  const rest: typeof on = [];
  for (const t of on) {
    const stock = stockTokenFor(t.chain, t.address);
    if (stock) stocks.push({ key: t.key, stock });
    else rest.push(t);
  }

  const launches = rest.length
    ? await prisma.tokenLaunch.findMany({
        // A Robinhood launch is stored under its lower-case address.
        where: { mint: { in: [...new Set(rest.flatMap((t) => [t.address, sameAddress(t.address)]))] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
        select: { mint: true, ticker: true, name: true, imageUrl: true, chain: true, lastPriceUsd: true, marketCapUsd: true },
      })
    : [];
  const launched = new Map(launches.map((l) => [l.mint, l]));
  const listed: typeof on = [];
  for (const t of rest) {
    const l = launched.get(t.address) ?? launched.get(sameAddress(t.address));
    if (!l) {
      listed.push(t);
      continue;
    }
    const chain: DexChain = l.chain === "robinhood" ? "robinhood" : "solana";
    out.set(t.key, {
      priceUsd: num(l.lastPriceUsd),
      capUsd: num(l.marketCapUsd),
      trades: chain === "solana" ? (authors) => launchTrades(l.mint, authors) : undefined,
      face: { name: l.name, ticker: l.ticker, imageUrl: l.imageUrl, chain },
    });
  }

  if (listed.length) {
    const rows = await prisma.marketToken.findMany({
      where: {
        OR: listed.map((t) => ({
          chain: t.chain ?? "solana",
          tokenAddress: t.address.startsWith("0x") ? { equals: t.address, mode: "insensitive" as const } : t.address,
        })),
      },
      select: { chain: true, tokenAddress: true, pairAddress: true, symbol: true, name: true, imageUrl: true, coingeckoId: true, priceUsd: true, marketCapUsd: true },
    });
    const figures = new Map((await withFigures(rows)).map((r) => [`${r.chain}:${sameAddress(r.tokenAddress)}`, r]));
    for (const t of listed) {
      const coin = { chain: t.chain ?? "solana", address: t.address };
      const r = figures.get(`${coin.chain}:${sameAddress(coin.address)}`);
      if (r) out.set(t.key, { priceUsd: num(r.priceUsd), capUsd: num(r.marketCapUsd), trades: (authors) => orderTrades(coin, authors) });
    }
  }

  for (const chain of new Set(stocks.map((x) => x.stock.chain))) {
    const here = stocks.filter((x) => x.stock.chain === chain);
    const marks = await stockMarks(chain, here.map((x) => x.stock.address));
    for (const { key, stock } of here) {
      const mark = marks.get(stockMarkKey(chain, stock.address));
      out.set(key, { priceUsd: num(mark?.priceUsd), capUsd: null, trades: (authors) => orderTrades(stock, authors) });
    }
  }
  return out;
}

export async function thesesByPost(ids: string[], viewerId: string | null, demo = false): Promise<Record<string, PostThesis>> {
  const blocked = viewerId ? await blockedAuthorIdsFor(viewerId) : [];
  const posts = await prisma.post.findMany({
    where: {
      id: { in: ids.slice(0, BY_POST_MAX) },
      audience: "PUBLIC",
      parentPostId: null,
      ...visibleAuthorWhere(viewerId),
      ...(blocked.length ? { authorId: { notIn: blocked } } : {}),
    },
    select: { id: true, authorId: true, createdAt: true, quotedLaunchMint: true, thesis: { select: { id: true } } },
  });

  // A post of a token: its author's own words on that token, if they have any.
  const shared = posts.flatMap((p) => (p.thesis === null && p.quotedLaunchMint ? [{ ...p, mint: p.quotedLaunchMint }] : []));
  const calls = shared.length
    ? await prisma.callout.findMany({
        where: {
          subjectKind: "TOKEN",
          userId: { in: [...new Set(shared.map((p) => p.authorId))] },
          subjectId: { in: [...new Set(shared.flatMap((p) => [p.mint, `solana:${p.mint}`, `meme:${p.mint}`]))] },
        },
        select: { id: true, userId: true, subjectId: true, createdAt: true },
      })
    : [];
  const thesisOf = new Map<string, string>(posts.flatMap((p) => (p.thesis ? [[p.id, p.thesis.id] as const] : [])));
  for (const p of shared) {
    const near = calls
      .filter((c) => c.userId === p.authorId && c.subjectId.endsWith(p.mint))
      .sort((a, z) => Math.abs(a.createdAt.getTime() - p.createdAt.getTime()) - Math.abs(z.createdAt.getTime() - p.createdAt.getTime()))[0];
    if (near) thesisOf.set(p.id, near.id);
  }

  const said = new Map(
    thesisOf.size ? (await thesesByPostId([...new Set(thesisOf.values())], viewerId, demo)).map((t) => [t.id, t] as const) : []
  );
  const keyOf = (t: TokenThesis | undefined) => (t && t.marketMint !== null && t.assetClass !== "PERP" ? t.marketMint : null);
  const bare = shared.filter((p) => !said.has(thesisOf.get(p.id) ?? ""));

  // Who is asked about which token.
  const authors = new Map<string, Set<string>>();
  const ask = (key: string, who: string) => authors.set(key, (authors.get(key) ?? new Set()).add(who));
  for (const t of said.values()) {
    const key = keyOf(t);
    if (key !== null) ask(key, t.author.id);
  }
  for (const p of bare) ask(p.mint, p.authorId);
  const tokens = await tokensOf([...authors.keys()]);
  const traded = new Map<string, AuthorTrades>();
  let looked = 0;
  for (const [key, who] of authors) {
    const trades = tokens.get(key)?.trades;
    if (!trades || looked++ >= TRADED_MAX) continue;
    traded.set(key, await trades([...who]).catch(() => new Map()));
  }

  const out: Record<string, PostThesis> = {};
  for (const p of posts) {
    const t = said.get(thesisOf.get(p.id) ?? "");
    if (t) {
      const key = keyOf(t);
      const token = key === null ? undefined : tokens.get(key);
      const own = key === null ? undefined : traded.get(key)?.get(t.author.id);
      out[p.id] = {
        thesis: own ? { ...t, held: own.held, sold: own.sold } : t,
        priceUsd: token?.priceUsd ?? null,
        capUsd: token?.capUsd ?? null,
      };
    }
  }
  for (const p of bare) {
    const token = tokens.get(p.mint);
    if (!token?.face) continue;
    const own = traded.get(p.mint)?.get(p.authorId);
    out[p.id] = {
      shared: true,
      priceUsd: token.priceUsd,
      capUsd: token.capUsd,
      thesis: { ...NOTHING_SAID, ...token.face, id: `post:${p.id}`, postId: p.id, at: p.createdAt.getTime(), held: own?.held ?? null, sold: own?.sold ?? null },
    };
  }
  await toCollections(out);
  return out;
}

/** A token its poster has said nothing about: the card's figures and no more.
 *  Whose it is, its words and its counts are the post's. */
const NOTHING_SAID: Omit<TokenThesis, "id" | "postId" | "at" | "name" | "ticker" | "imageUrl" | "chain" | "held" | "sold"> = {
  author: { id: "", handle: "", name: null, avatarUrl: null, x: null },
  text: "",
  assetClass: "MEME",
  stance: "LONG",
  leverage: null,
  entryUsd: null,
  entryCapUsd: null,
  targetUsd: null,
  perp: null,
  hearts: 0,
  comments: null,
  reposts: null,
  diamonds: 0,
  liked: false,
  reposted: false,
  mine: false,
  followed: false,
  repostedBy: null,
  market: null,
  marketMint: null,
};

/** An NFT collection has a page and no chart: a tap on it opens that. */
async function toCollections(out: Record<string, PostThesis>): Promise<void> {
  const nfts = Object.values(out).filter((p) => p.thesis.assetClass === "NFT");
  if (nfts.length === 0) return;
  const rows = await prisma.callout.findMany({ where: { id: { in: nfts.map((p) => p.thesis.id) } }, select: { id: true, subjectId: true } });
  const idOf = new Map(rows.map((r) => [r.id, r.subjectId.slice("nft:".length)]));
  const collections = await prisma.collection.findMany({ where: { id: { in: [...idOf.values()] } }, select: { id: true, slug: true } });
  const slugOf = new Map(collections.map((c) => [c.id, c.slug]));
  for (const p of nfts) {
    const slug = slugOf.get(idOf.get(p.thesis.id) ?? "");
    if (slug) p.href = `/collections/${encodeURIComponent(slug)}`;
  }
}
