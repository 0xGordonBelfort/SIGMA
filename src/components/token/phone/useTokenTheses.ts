"use client";

// What has been said about this token: one read, GET /api/theses/by-token,
// behind the Thesis tab, the words under a holder, and the theses on a
// market's page, with the reader's own hearts and reposts laid over it.
//
// A HEART is the feed's own. A thesis with a post behind it likes the post,
// and a second tap takes it back; a call made without one has the callout
// heart (lib/hearts/postCalloutHeart), which is given and kept. The diamonds fly
// as they do on every other card, off every heart that is given, and the thesis's
// ◆ goes up as one of them lands on it. What is held to once an hour for each
// thesis is the reader's own total.
// A REPOST is the post's own, so a call without a post has none.
// What the server refuses is put back, and why is said.
//
// SAMPLES. A sample token has only sample theses. With the viewer's Demo
// switch on, a token nobody has written about shows them too; with it off the
// tab says so. A sample's id starts "demo-": it answers here and nothing about
// it is sent.

import { useCallback, useMemo, useRef, useState } from "react";
import { repostFailureMessage } from "@/components/post/repostFailure";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { visualRect } from "@/features/perps/visualRect";
import { claimHeartReward, heartRewardKey } from "@/lib/heartCooldown";
import { calloutHeartVerdict, postCalloutHeart } from "@/lib/hearts/postCalloutHeart";
import { HEART_NOT_SAVED } from "@/lib/hearts/postCueHeart";
import type { LiveThesisMarket } from "@/lib/thesis/market";
import type { TokenThesesAnswer, TokenThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { sampleTheses, type SampleToken } from "./tabSamples";
import { thesesUrl, type TabToken } from "./tabToken";
import { useRead } from "./useRead";

/** What the reader has done to one thesis, and the count as it then stood. */
interface Own {
  liked?: boolean;
  hearts?: number;
  reposted?: boolean;
  reposts?: number;
  /** A market they seeded on a sample, or on a practice run. */
  market?: LiveThesisMarket;
  /** Their heart's diamond is on its way to the ◆. */
  inAir?: boolean;
}

export const isSample = (t: Pick<TokenThesis, "id">): boolean => t.id.startsWith("demo-");

/** A thesis with the reader's own acts on it. Once the server's answer has
 *  them too, its own counts are the ones shown. */
function laid(t: TokenThesis, own: Own | undefined): TokenThesis {
  const liked = own?.liked ?? t.liked;
  const reposted = own?.reposted ?? t.reposted;
  const count = (mine: boolean, was: boolean, now: number, kept: number | undefined) =>
    mine === was || kept === undefined ? now : mine ? Math.max(now, kept) : kept;
  const hearts = count(liked, t.liked, t.hearts, own?.hearts);
  // The feed's own sum (PostCard): what the thesis earned, and one for every
  // heart on its post. A sample's figure is whole as it is written, and nobody
  // is paid for the hearts of a call without a post: the reader's own goes on
  // top of those.
  const given = t.postId !== null && !isSample(t) ? hearts : Number(liked);
  return {
    ...t,
    liked,
    hearts,
    diamonds: t.diamonds + given - (own?.inAir && liked ? 1 : 0),
    reposted,
    reposts: t.reposts === null ? null : count(reposted, t.reposted, t.reposts, own?.reposts),
    market: t.market ?? own?.market ?? null,
  };
}

export interface TokenTheses {
  /** Newest first. */
  theses: TokenThesis[];
  /** These are samples. */
  sample: boolean;
  /** The first answer has not come. */
  loading: boolean;
  failed: boolean;
  reload: () => void;
  /** Any thesis as the reader has left it: one that is not in the list too
   *  (a sample holder's words). */
  laid: (t: TokenThesis) => TokenThesis;
  /** `from` is the heart that was tapped: the diamond flies from it. */
  heart: (t: TokenThesis, from: Element) => void;
  repost: (t: TokenThesis) => void;
  /** Stands a market on a thesis here and nowhere else: one seeded on a sample
   *  or on a practice run. */
  stand: (t: Pick<TokenThesis, "id">, market: LiveThesisMarket) => void;
  /** Puts a thesis at the top of the list, here and nowhere else: the reader's
   *  own, made on a sample or on a practice run (tabSamples.ownThesis). */
  add: (t: TokenThesis) => void;
}

/** What a thesis's card names its asset by. */
export type TokenFace = Pick<TokenThesis, "name" | "ticker" | "imageUrl" | "chain">;

/** A call from before these were kept with it is about the token on the page,
 *  so it wears the page's. (A perp keeps its own chain: it is the venue's.) */
const faced = (t: TokenThesis, face: TokenFace): TokenThesis => ({
  ...t,
  name: t.name || face.name,
  ticker: t.ticker || face.ticker,
  imageUrl: t.imageUrl ?? face.imageUrl,
  chain: t.chain ?? (t.assetClass === "PERP" ? null : face.chain),
});

export function useTokenTheses({
  token,
  face,
  demo,
  sample: like,
  opened,
  every,
}: {
  token: TabToken;
  /** The token as the page names it. */
  face: TokenFace;
  /** The viewer's Demo switch. */
  demo: boolean;
  /** What a sample thesis is written from; null when the token has no price. */
  sample: SampleToken | null;
  /** When the page was opened: a sample's ages are counted back from it. */
  opened: number;
  /** Read again this often, in milliseconds; 0: never. */
  every: number;
}): TokenTheses {
  const read = useRead<TokenThesesAnswer>(thesesUrl(token), every);
  const [own, setOwn] = useState<Record<string, Own>>({});
  const [added, setAdded] = useState<readonly TokenThesis[]>([]);
  const busy = useRef(new Set<string>());
  const rewards = useDiamondRewards();

  const real = useMemo(() => read.data?.theses?.map((t) => faced(t, face)), [read.data, face]);
  const sample = token.kind === "demo" || (demo && !read.loading && !read.failed && (real?.length ?? 0) === 0);
  const made = useMemo(() => (sample && like ? sampleTheses(like, opened) : []), [sample, like, opened]);
  const base = sample ? made : real;
  const theses = useMemo(() => [...added, ...(base ?? [])].map((t) => laid(t, own[t.id])), [added, base, own]);
  const layOver = useCallback((t: TokenThesis) => laid(t, own[t.id]), [own]);
  const mark = useCallback((id: string, next: Own) => setOwn((all) => ({ ...all, [id]: { ...all[id], ...next } })), []);

  /** The number of the last diamond sent to each thesis's ◆: only that one
   *  counts, and none does once its heart is taken back or refused. */
  const flights = useRef(new Map<string, number>());
  const send = useCallback((id: string): number => {
    const flight = (flights.current.get(id) ?? 0) + 1;
    flights.current.set(id, flight);
    return flight;
  }, []);
  const ground = useCallback(
    (id: string) => {
      send(id);
      mark(id, { inAir: false });
    },
    [send, mark]
  );
  const fly = useCallback(
    (t: TokenThesis, from: Element) => {
      if (!rewards) return;
      const first = claimHeartReward(heartRewardKey(t.postId ? "post" : "callout", t.postId ?? t.id, null));
      const card = from.closest("article");
      const box = (at: string): DOMRect | null => {
        const el = card?.querySelector(at);
        return el ? (visualRect(el) as DOMRect) : null;
      };
      const flight = send(t.id);
      mark(t.id, { inAir: true });
      rewards.rewardFromHeart({
        heartRect: visualRect(from.querySelector("svg") ?? from) as DOMRect,
        diamondRect: box("[data-gems] svg"),
        creatorRect: box("[data-author]"),
        amount: 1,
        uncredited: !first,
        onLand: () => {
          if (flights.current.get(t.id) !== flight) return false;
          mark(t.id, { inAir: false });
          return true;
        },
      });
    },
    [rewards, mark, send]
  );

  const heart = useCallback(
    (t: TokenThesis, from: Element) => {
      const key = `heart:${t.id}`;
      const next = !t.liked;
      // A call's heart is given and kept.
      if (busy.current.has(key) || (!next && t.postId === null && !isSample(t))) return;
      const before: Own = { liked: t.liked, hearts: t.hearts };
      mark(t.id, { liked: next, hearts: Math.max(0, t.hearts + (next ? 1 : -1)) });
      if (next) fly(t, from);
      else ground(t.id);
      if (isSample(t)) return;
      busy.current.add(key);
      void (async () => {
        if (t.postId === null) {
          const verdict = calloutHeartVerdict(await postCalloutHeart(t.id));
          // Hearted already, inside the hour: the heart stays lit and the
          // count is the one it already had.
          if (verdict.undo) {
            if (!verdict.hearted) ground(t.id);
            mark(t.id, { liked: verdict.hearted, hearts: t.hearts });
          }
          if (verdict.message) toast(verdict.message);
          return;
        }
        const res = await fetch(`/api/posts/${encodeURIComponent(t.postId)}/like`, {
          method: next ? "POST" : "DELETE",
          headers: { "content-type": "application/json" },
          body: next ? JSON.stringify({ emoji: "❤️" }) : undefined,
        }).catch(() => null);
        const body = (await res?.json().catch(() => null)) as { count?: unknown } | null | undefined;
        if (res?.ok) {
          if (typeof body?.count === "number") mark(t.id, { liked: next, hearts: body.count });
          return;
        }
        if (next) ground(t.id);
        mark(t.id, before);
        toast(res?.status === 401 ? "Sign in to heart a thesis." : HEART_NOT_SAVED);
      })().finally(() => busy.current.delete(key));
    },
    [fly, ground, mark]
  );

  const repost = useCallback(
    (t: TokenThesis) => {
      const key = `repost:${t.id}`;
      const next = !t.reposted;
      if (busy.current.has(key) || (t.postId === null && !isSample(t))) return;
      const before: Own = { reposted: t.reposted, reposts: t.reposts ?? 0 };
      mark(t.id, { reposted: next, reposts: Math.max(0, (t.reposts ?? 0) + (next ? 1 : -1)) });
      if (isSample(t) || t.postId === null) return;
      busy.current.add(key);
      void (async () => {
        const res = await fetch(`/api/posts/${encodeURIComponent(t.postId as string)}/repost`, { method: next ? "POST" : "DELETE" }).catch(() => null);
        const body = (await res?.json().catch(() => null)) as { error?: unknown; count?: unknown } | null | undefined;
        if (res?.ok) {
          if (typeof body?.count === "number") mark(t.id, { reposted: next, reposts: body.count });
          return;
        }
        mark(t.id, before);
        toast(
          res
            ? repostFailureMessage(res.status, typeof body?.error === "string" ? body.error : null, { undo: !next })
            : "Couldn't repost — check your connection."
        );
      })().finally(() => busy.current.delete(key));
    },
    [mark]
  );

  const stand = useCallback((t: Pick<TokenThesis, "id">, market: LiveThesisMarket) => mark(t.id, { market }), [mark]);
  const add = useCallback((t: TokenThesis) => setAdded((all) => [t, ...all]), []);

  return { theses, sample, loading: !sample && read.loading, failed: !sample && read.failed, reload: read.reload, laid: layOver, heart, repost, stand, add };
}
