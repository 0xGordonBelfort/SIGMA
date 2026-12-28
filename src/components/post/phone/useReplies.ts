"use client";

// The replies under a post, on the phone's post page: read a page at a time
// from GET /api/posts/[id]/comments, and what the reader posts there.
//
// What they post stands at the end of the list, apart from the server's pages,
// so it stays there while older ones load above it.
//
// A sample post has no row behind it, and nothing is sent on a practice run:
// their replies are made here and stay here.

import { useCallback, useEffect, useState } from "react";
import type { PostCardData } from "@/components/post/PostCard";
import { REPLY_UNSENT, replyFailureCopy, rowToCard, type ThreadRow } from "@/components/post/replies";
import { practiceOn } from "@/components/token/phone/practice";
import type { ReplyRestriction } from "@/lib/replyAudience";
import { keepReply, ownReplies, ownReply, sampleReplies } from "./sampleReplies";

const PAGE = 50;

/** What the server had already read when it sent the page (/posts/[id]). */
export interface FirstReplies {
  replies: PostCardData[];
  /** The page was full: there may be more. */
  hasMore: boolean;
  restriction: ReplyRestriction | null;
}

export interface Replies {
  /** Null while the first page is on its way. */
  list: readonly PostCardData[] | null;
  failed: boolean;
  /** Reads what is next, or the page that failed again. Null at the end. */
  more: (() => void) | null;
  reading: boolean;
  /** The author's setting leaves this reader out. */
  restriction: ReplyRestriction | null;
  /** Null once it is posted, else why it is not. */
  send: (words: string) => Promise<string | null>;
  /** One is gone: deleted by its author, or theirs whom the reader blocked. */
  drop: (id: string) => void;
}

interface Answer {
  comments?: ThreadRow[];
  nextCursor?: string | null;
  replyRestriction?: ReplyRestriction | null;
}

export function useReplies({
  post,
  sample,
  first,
  me,
  onCount,
}: {
  post: PostCardData;
  sample: boolean;
  first?: FirstReplies;
  /** Whoever reads, as a reply that is made here has them. */
  me?: PostCardData["author"];
  /** The post has one reply more, or one fewer. */
  onCount: (by: 1 | -1) => void;
}): Replies {
  const url = `/api/posts/${encodeURIComponent(post.id)}/comments`;
  const [served, setServed] = useState<PostCardData[] | null>(() => (sample ? sampleReplies(post) : (first?.replies ?? null)));
  const [mine, setMine] = useState<PostCardData[]>(() => [...ownReplies(post.id)]);
  // The last row the SERVER served is where the next page starts.
  const [next, setNext] = useState<string | null>(first?.hasMore ? (first.replies.at(-1)?.id ?? null) : null);
  const [restriction, setRestriction] = useState(first?.restriction ?? null);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);

  const read = useCallback(
    async (cursor: string | null) => {
      setReading(true);
      setFailed(false);
      try {
        const res = await fetch(`${url}?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        // A post that is gone, or was never this reader's to see, has no
        // replies to show them.
        if (res.status === 404) {
          setServed((was) => was ?? []);
          setNext(null);
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const answer = (await res.json()) as Answer;
        const rows = (answer.comments ?? []).map(rowToCard);
        setServed((was) => {
          const have = new Set(was?.map((r) => r.id));
          return [...(was ?? []), ...rows.filter((r) => !have.has(r.id))];
        });
        // One posted here that a later page now serves moves into its place.
        const ids = new Set(rows.map((r) => r.id));
        setMine((was) => was.filter((r) => !ids.has(r.id)));
        setNext(answer.nextCursor ?? null);
        setRestriction(answer.replyRestriction ?? null);
      } catch {
        setFailed(true);
      } finally {
        setReading(false);
      }
    },
    [url]
  );

  const wanted = served === null;
  useEffect(() => {
    if (wanted) void read(null);
    // Once, as it opens; after that a tap asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback(
    async (words: string) => {
      if (sample || practiceOn()) {
        const said = ownReply(post, words, me);
        keepReply(post.id, said);
        setMine((was) => [...was, said]);
        onCount(1);
        return null;
      }
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: words }),
        });
        const answer = (await res.json().catch(() => null)) as { comment?: ThreadRow; error?: unknown } | null;
        if (!res.ok) return replyFailureCopy(res.status, answer?.error);
        const row = answer?.comment;
        if (row) setMine((was) => [...was, rowToCard(row)]);
        onCount(1);
        return null;
      } catch {
        return REPLY_UNSENT;
      }
    },
    [post, sample, url, me, onCount]
  );
  const drop = useCallback(
    (id: string) => {
      setServed((was) => was?.filter((r) => r.id !== id) ?? null);
      setMine((was) => was.filter((r) => r.id !== id));
      onCount(-1);
    },
    [onCount]
  );

  return {
    list: served === null ? null : mine.length > 0 ? [...served, ...mine] : served,
    failed,
    more: next !== null || (failed && served === null) ? () => void read(served === null ? null : next) : null,
    reading,
    restriction,
    send,
    drop,
  };
}
