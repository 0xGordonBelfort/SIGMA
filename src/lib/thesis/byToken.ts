import "server-only";

// Every thesis on one token, for the phone token page's Thesis tab (founder,
// 2026-12-24: "Pipe all that in for our tabs with the correct data lines").
// tokenTheses.ts has the row and the figures drawn from it.
//
// WHICH THESES. The app has stored a thesis under more than one key: Create
// Thesis files it under its class ("meme:<mint>" for a Sigma launch,
// "meme:<chain>:<address>" for any other token, "stock:<chain>:<address>"),
// the older calls and a holder's thesis under the bare mint or
// "chain:address". A token's page shows them all, and for a coin the perps
// venue lists (PERP_OF, by the token's own address and never by its ticker)
// the perp ones too: a WIF-PERP thesis is a thesis about WIF.
//
// WHAT EACH IS MADE OF. The words are the post's; likes, replies and reposts
// are the post's own counts; the diamonds are the thesis's (CalloutReward).
// The author's position is their own trading on record: a launch's ledger, a
// stock's filled buys, the perps venue. Nothing is typed in and nothing is
// guessed: what is not on record is null, and the card draws a dash.
//
// WHO IS SHOWN. As the feed has it: public posts by accounts the viewer may
// see, never one they blocked or who blocked them.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { averageEntry, type EntryFill } from "@/lib/portfolio/averageEntry";
import { readLedgerRecords } from "@/lib/portfolio/positionEntry";
import { blockedAuthorIdsFor } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { stockTokenFor, type StockToken } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { SOLANA_MAINNET_CAIP2 } from "@/lib/wallets/chains";
import { thesisPicture } from "./assets";
import { liveThesisMarkets } from "./liveMarkets";
import { thesisMarketMint, type LiveThesisMarket } from "./market";
import { perpExit } from "./math";
import { livePerpPositions, recentPerpFills } from "./perpsFill";
import type { TokenThesis } from "./tokenTheses";
import type { ThesisAssetClass } from "./types";

const LIMIT = 60;
const CLASSES = new Set<string>(["MEME", "STOCK", "PERP", "NFT"]);
const CHAINS = new Set<string>(["solana", "base", "bnb", "robinhood", "ethereum", "hyperevm"]);

/** The perps coin of a token, for the few whose addresses are beyond doubt.
 *  Keyed by address: anybody can mint a token called WIF. */
const PERP_OF: Readonly<Record<string, string>> = {
  "solana:So11111111111111111111111111111111111111112": "SOL",
  "solana:EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "WIF",
  "solana:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "kBONK",
  "solana:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "JUP",
  "base:0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf": "BTC",
  "base:0x4200000000000000000000000000000000000006": "ETH",
};

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

function keysOf(chain: string, address: string, stock: StockToken | null): string[] {
  const forms = chain === "solana" ? [address] : [...new Set([address, address.toLowerCase()])];
  const keys = forms.flatMap((a) => [a, `${chain}:${a}`, `meme:${a}`, `meme:${chain}:${a}`]);
  if (stock) for (const a of new Set([...forms, stock.address])) keys.push(`stock:${stock.chain}:${a}`);
  const coin = PERP_OF[`${chain}:${chain === "solana" ? address : address.toLowerCase()}`];
  if (coin) keys.push(`perp:${coin}`);
  return [...new Set(keys)];
}

/** A thesis from before its class was kept, filed under a registry stock. */
function isStock(subjectId: string): boolean {
  const mint = thesisMarketMint(subjectId) ?? "";
  const at = mint.indexOf(":");
  return at > 0 && stockTokenFor(mint.slice(0, at), mint.slice(at + 1)) !== null;
}

type Held = TokenThesis["held"];
type Sold = TokenThesis["sold"];
/** What each author holds, or has sold, of one token, by their account. */
export type AuthorTrades = Map<string, { held: Held; sold: Sold }>;

/** What each author holds, or has sold, of a Sigma launch. */
export async function launchTrades(mint: string, authors: string[]): Promise<AuthorTrades> {
  const wallets = await prisma.wallet.findMany({
    where: { userId: { in: authors }, caip2: SOLANA_MAINNET_CAIP2 },
    select: { userId: true, address: true },
  });
  const people = new Map<string, string[]>();
  for (const w of wallets) people.set(w.userId, [...(people.get(w.userId) ?? []), w.address]);
  const out: AuthorTrades = new Map();
  for (const [id, r] of (await readLedgerRecords(mint, people)) ?? []) {
    out.set(id, {
      held: r.open ? { tokens: r.open.tokens, entryRatio: r.open.entryRatio, entryUsd: null } : null,
      sold:
        !r.open && r.closed
          ? { tokens: r.closed.tokens, entryRatio: r.closed.entryRatio, exitRatio: r.closed.exitRatio, at: r.closed.closedAt }
          : null,
    });
  }
  return out;
}

/** What each author has bought of a stock, in shares. Sigma records no sale of
 *  one yet, so a stock thesis has no exit to show. */
export async function stockTrades(stock: StockToken, authors: string[]): Promise<AuthorTrades> {
  const [rows, of] = await Promise.all([
    prisma.crossChainIntent.findMany({
      where: {
        userId: { in: authors },
        state: "FILLED",
        buyFilledRaw: { not: null },
        buyToken: stock.chain === "solana" ? stock.address : { equals: stock.address, mode: "insensitive" },
      },
      select: { userId: true, notionalMicroUsd: true, feeMicroUsd: true, buyFilledRaw: true, buyDecimals: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: 5_000,
    }),
    sharesPerToken(stock.chain),
  ]);
  const per = of(stock.address);
  const by = new Map<string, EntryFill[]>();
  for (const r of rows) {
    const fill: EntryFill = {
      side: "buy",
      quote: Number(r.notionalMicroUsd + r.feeMicroUsd) / 1e6,
      tokens: (Number(r.buyFilledRaw ?? 0n) / 10 ** r.buyDecimals) * per,
      at: r.createdAt.getTime(),
    };
    by.set(r.userId, [...(by.get(r.userId) ?? []), fill]);
  }
  const out: AuthorTrades = new Map();
  for (const [id, fills] of by) {
    const p = averageEntry(fills);
    if (p.tokens > 0) out.set(id, { held: { tokens: p.tokens, entryRatio: null, entryUsd: p.avg }, sold: null });
  }
  return out;
}

export function thesesOnToken(chain: string, address: string, viewerId: string | null, demo = false): Promise<TokenThesis[]> {
  const stock = stockTokenFor(chain, address);
  return thesesOn({ keys: keysOf(chain, address, stock), stock, launch: !stock && chain === "solana" ? address : null }, viewerId, demo);
}

/** Every thesis filed under one key (thesisSubjectId): a perp's or an NFT
 *  collection's, which have no address to go by. */
export const thesesOnSubject = (subject: string, viewerId: string | null, demo = false): Promise<TokenThesis[]> =>
  thesesOn({ keys: [subject], stock: null, launch: null }, viewerId, demo);

/** These theses, as a list of markets shows them: with no positions, which the
 *  token's own page reads. */
export const thesesById = (ids: string[], viewerId: string | null, demo = false): Promise<TokenThesis[]> =>
  thesesOn({ ids, stock: null, launch: null }, viewerId, demo);

/** These theses, as the posts they stand under show them (byPost.ts): with
 *  their authors' perps, and whether or not there are words, which the post
 *  has. What an author holds of a token is looked up there, by the token. */
export const thesesByPostId = (ids: string[], viewerId: string | null, demo = false): Promise<TokenThesis[]> =>
  thesesOn({ ids, stock: null, launch: null, underPosts: true }, viewerId, demo);

interface Asked {
  /** The keys they are filed under, or the theses themselves. */
  keys?: string[];
  ids?: string[];
  stock: StockToken | null;
  /** The mint, where Sigma's own ledger may have its trades. */
  launch: string | null;
  underPosts?: boolean;
}

async function thesesOn(
  { keys, ids, stock, launch, underPosts = false }: Asked,
  viewerId: string | null,
  demo: boolean
): Promise<TokenThesis[]> {
  const [blocked, follows] = viewerId
    ? await Promise.all([
        blockedAuthorIdsFor(viewerId),
        prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true }, take: 2_000 }),
      ])
    : [[], []];
  const seen = viewerId ? [viewerId, ...follows.map((f) => f.followingId)] : [];
  /** The feed's protected-account rule, for a person. */
  const mayShow = { OR: [{ isPrivate: false }, ...(seen.length ? [{ id: { in: seen } }] : [])] };

  const rows = await prisma.callout.findMany({
    where: {
      subjectKind: "TOKEN",
      ...(ids ? { id: { in: ids } } : { subjectId: { in: keys ?? [] } }),
      userId: blocked.length ? { notIn: blocked } : undefined,
      user: mayShow,
      OR: [
        { post: { audience: "PUBLIC", parentPostId: null } },
        // A call or a holder's thesis made without a post keeps its own words.
        underPosts ? { postId: null } : { postId: null, quote: { not: null } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: LIMIT,
    select: {
      id: true,
      createdAt: true,
      userId: true,
      postId: true,
      subjectId: true,
      subjectName: true,
      quote: true,
      heartCount: true,
      calledAtMarketCapUsd: true,
      assetClass: true,
      assetChain: true,
      assetTicker: true,
      assetImageUrl: true,
      stance: true,
      leverage: true,
      entryPriceUsd: true,
      targetPriceUsd: true,
      user: {
        select: {
          username: true,
          displayName: true,
          avatarUrl: true,
          xAccount: { select: { handle: true, revokedAt: true } },
        },
      },
      post: { select: { body: true, _count: { select: { likes: true, reposts: true, replies: true } } } },
      rewards: { select: { amount: true } },
    },
  });
  if (rows.length === 0) return [];

  const classOf = (r: (typeof rows)[number]): ThesisAssetClass =>
    CLASSES.has(r.assetClass ?? "") ? (r.assetClass as ThesisAssetClass) : stock || isStock(r.subjectId) ? "STOCK" : "MEME";
  const posts = rows.flatMap((r) => (r.postId ? [r.postId] : []));
  const spot = [...new Set(rows.filter((r) => classOf(r) !== "PERP").map((r) => r.userId))];
  const perp = ids && !underPosts ? [] : [...new Set(rows.filter((r) => classOf(r) === "PERP").map((r) => r.userId))];
  const none = <T>() => new Map<string, T>();

  const [likes, mineReposts, lastReposts, markets, trades, positions, fills] = await Promise.all([
    viewerId && posts.length ? prisma.like.findMany({ where: { userId: viewerId, postId: { in: posts } }, select: { postId: true } }) : [],
    viewerId && posts.length ? prisma.repost.findMany({ where: { userId: viewerId, postId: { in: posts } }, select: { postId: true } }) : [],
    posts.length
      ? prisma.repost.findMany({
          where: { postId: { in: posts }, userId: blocked.length ? { notIn: blocked } : undefined, user: mayShow },
          orderBy: { createdAt: "desc" },
          distinct: ["postId"],
          select: { postId: true, createdAt: true, user: { select: { username: true, avatarUrl: true } } },
        })
      : [],
    liveThesisMarkets(rows, demo).catch(() => none<LiveThesisMarket>()),
    (stock ? stockTrades(stock, spot) : launch ? launchTrades(launch, spot) : Promise.resolve<AuthorTrades>(new Map())).catch(
      (): AuthorTrades => new Map()
    ),
    livePerpPositions(perp).catch(() => null),
    perp.length ? recentPerpFills(perp).catch(() => null) : null,
  ]);
  const liked = new Set(likes.map((l) => l.postId));
  const reposted = new Set(mineReposts.map((r) => r.postId));
  const following = new Set(follows.map((f) => f.followingId));
  const lastRepost = new Map(lastReposts.map((r) => [r.postId, r]));

  return rows.flatMap((r): TokenThesis[] => {
    const text = (r.post?.body ?? r.quote ?? "").trim();
    if (!text && !underPosts) return [];
    const assetClass = classOf(r);
    const stance = r.stance === "SHORT" ? "SHORT" : "LONG";
    let ended: TokenThesis["perp"] = null;
    if (assetClass === "PERP") {
      const coin = r.subjectId.slice(5);
      const held = positions?.get(r.userId)?.get(coin);
      if (held && held.long === (stance === "LONG")) ended = { positionUsd: held.positionUsd, profitUsd: held.profitUsd };
      // Told as an exit only with their positions in hand: a read that failed
      // says nothing about what they hold.
      else if (positions?.has(r.userId)) ended = perpExit(fills?.get(r.userId) ?? [], { coin, stance, since: r.createdAt.getTime() });
    }
    const own = assetClass === "PERP" ? null : (trades.get(r.userId) ?? null);
    const again = r.postId ? lastRepost.get(r.postId) : undefined;
    return [
      {
        id: r.id,
        postId: r.postId,
        at: r.createdAt.getTime(),
        author: {
          id: r.userId,
          handle: r.user.username,
          name: r.user.displayName,
          avatarUrl: r.user.avatarUrl,
          x: r.user.xAccount && r.user.xAccount.revokedAt === null ? r.user.xAccount.handle : null,
        },
        text,
        assetClass,
        name: r.subjectName ?? r.assetTicker ?? "",
        ticker: r.assetTicker ?? "",
        imageUrl: thesisPicture(r),
        chain: CHAINS.has(r.assetChain ?? "") ? (r.assetChain as DexChain) : null,
        stance,
        leverage: r.leverage,
        entryUsd: num(r.entryPriceUsd),
        entryCapUsd: num(r.calledAtMarketCapUsd),
        targetUsd: num(r.targetPriceUsd),
        held: own?.held ?? null,
        sold: own?.sold ?? null,
        perp: ended,
        hearts: r.post ? r.post._count.likes : r.heartCount,
        comments: r.post ? r.post._count.replies : null,
        reposts: r.post ? r.post._count.reposts : null,
        diamonds: r.rewards.reduce((n, x) => n + x.amount, 0),
        liked: r.postId !== null && liked.has(r.postId),
        reposted: r.postId !== null && reposted.has(r.postId),
        mine: r.userId === viewerId,
        followed: following.has(r.userId),
        repostedBy: again ? { handle: again.user.username, avatarUrl: again.user.avatarUrl, at: again.createdAt.getTime() } : null,
        market: markets.get(r.id) ?? null,
        marketMint: thesisMarketMint(r.subjectId),
      },
    ];
  });
}
