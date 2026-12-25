"use client";

// What stands under a post in the phone's timeline. A post arrives with its
// thesis as the desktop draws it (ShapedThesis), or with the token it shares.
// What its author holds, and what the token trades at now, are asked for once
// the post is about to be seen: GET /api/theses/by-post, every post near the
// screen in one ask.
//
// Until that answer is in, a figure nobody knows yet is a dash.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { PostCardData } from "@/components/post/PostCard";
import type { PostThesesAnswer, PostThesis, TokenThesis } from "@/lib/thesis/tokenTheses";
import type { ShapedThesis } from "@/lib/thesis/types";

/** An answer is asked for again when its post is next seen after this long. */
const KEEP_MS = 60_000;
/** How long posts are gathered into one ask, and how many go in it. */
const GATHER_MS = 40;
const MOST = 20;

const kept = new Map<string, { at: number; card: PostThesis }>();

interface Ask {
  ids: string[];
  answer: Promise<PostThesesAnswer["posts"] | null>;
}
let gathering: Ask | null = null;

function newAsk(): Ask {
  const ids: string[] = [];
  const answer = new Promise<void>((go) => setTimeout(go, GATHER_MS))
    .then(async () => {
      if (gathering?.ids === ids) gathering = null;
      const res = await fetch(`/api/theses/by-post?ids=${ids.join(",")}`);
      return res.ok ? ((await res.json()) as PostThesesAnswer).posts : null;
    })
    .catch(() => null);
  return { ids, answer };
}

async function ask(id: string): Promise<PostThesis | null> {
  if (!gathering || gathering.ids.length >= MOST) gathering = newAsk();
  const mine = gathering;
  if (!mine.ids.includes(id)) mine.ids.push(id);
  const card = (await mine.answer)?.[id] ?? null;
  if (card) kept.set(id, { at: Date.now(), card });
  return card;
}

/** The post's own half of a card. Its words and counts are drawn from the post. */
const blank = (post: PostCardData): TokenThesis => ({
  id: `post:${post.id}`,
  postId: post.id,
  at: Date.parse(post.createdAt),
  author: { id: post.author.id, handle: post.author.username, name: post.author.displayName, avatarUrl: post.author.avatarUrl, x: null },
  text: post.body ?? "",
  assetClass: "MEME",
  name: "",
  ticker: "",
  imageUrl: null,
  chain: null,
  stance: "LONG",
  leverage: null,
  entryUsd: null,
  entryCapUsd: null,
  targetUsd: null,
  held: null,
  sold: null,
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
});

function fromFeed(post: PostCardData, s: ShapedThesis): PostThesis {
  // A meme is read by its market cap, and the feed has a price.
  const priced = s.assetClass !== "MEME";
  const profitUsd = s.profitUsd ?? 0;
  return {
    priceUsd: null,
    capUsd: null,
    ...(s.market === "live" ? { waiting: true as const } : {}),
    thesis: {
      ...blank(post),
      id: s.id,
      assetClass: s.assetClass,
      name: s.name,
      ticker: s.ticker,
      imageUrl: s.imageUrl,
      chain: s.chain,
      stance: s.stance,
      leverage: s.leverage,
      entryUsd: priced ? s.entryUsd : null,
      targetUsd: priced ? s.targetUsd : null,
      perp:
        s.assetClass !== "PERP" || s.positionUsd === null
          ? null
          : s.exitUsd !== null
            ? { exitUsd: s.exitUsd, sizeUsd: s.positionUsd, profitUsd }
            : { positionUsd: s.positionUsd, profitUsd },
      diamonds: s.diamonds,
      marketMint: s.marketMint,
    },
  };
}

const fromLaunch = (post: PostCardData, l: FakeSigmaLaunch): PostThesis => ({
  shared: true,
  priceUsd: l.priceUsd > 0 ? l.priceUsd : null,
  capUsd: l.marketCapUsd > 0 ? l.marketCapUsd : null,
  thesis: { ...blank(post), name: l.name, ticker: l.ticker, imageUrl: l.logoUrl ?? null, chain: l.chain ?? "solana" },
});

export interface UnderPost {
  /** Null under a post with no thesis and no token. */
  card: PostThesis | null;
  /** On the post, wherever it is drawn: what is far from the screen is not
   *  asked for. */
  near: RefObject<HTMLElement | null>;
  /** It has been near the screen. */
  seen: boolean;
  /** Back from its chart: it may have been bought, or a market seeded. */
  reload: () => void;
}

export function usePostThesis({
  post,
  thesis,
  launch,
  sample,
  on,
  real,
}: {
  post: PostCardData;
  thesis: ShapedThesis | null;
  launch: FakeSigmaLaunch | null;
  /** Shown with the Demo switch on, in the post's own place. */
  sample?: PostThesis;
  /** This is a phone, and the post is drawn. */
  on: boolean;
  /** There is a row behind the post to ask about. */
  real: boolean;
}): UnderPost {
  const { id } = post;
  // The post's figures are what they were when it arrived; its edits are not
  // the card's.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const first = useMemo(() => sample ?? (thesis ? fromFeed(post, thesis) : launch ? fromLaunch(post, launch) : null), [id, sample, thesis, launch]);
  const [answer, setAnswer] = useState<PostThesis | null>(() => kept.get(id)?.card ?? null);
  const [seen, setSeen] = useState(false);
  const near = useRef<HTMLElement>(null);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);

  const asks = on && real && !sample && first !== null;
  const reload = useCallback(() => {
    if (!asks) return;
    void ask(id).then((card) => {
      if (card && live.current) setAnswer(card);
    });
  }, [asks, id]);

  const has = first !== null;
  useEffect(() => {
    const el = near.current;
    if (!on || !has || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        setSeen(true);
        if (Date.now() - (kept.get(id)?.at ?? 0) > KEEP_MS) reload();
      },
      { rootMargin: "600px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [on, has, id, reload]);

  return { card: has ? (sample ?? answer ?? first) : null, near, seen, reload };
}
