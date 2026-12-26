"use client";

// What the profile's three tabs list, and where it comes from.
//
//   the Demo switch off   one book of somebody, the same whoever reads it (GET
//                         /api/users/[username]/book), and what they posted, a
//                         page at a time (.../posts)
//   the Demo switch on    the sample book, on real tokens (./samples)

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { useRead, type Read } from "@/components/token/phone/useRead";
import { usePerpUniverse } from "@/features/perps/hooks";
import type { PostsPage } from "@/lib/profile/timeline";
import type { Act, ActKind } from "./ActivityList";
import { inOrder, type Book, type PublicBook } from "./book";
import type { Older } from "./Row";
import type { ListedPost, ProfileSamples } from "./samples";
import type { ProfilePerson } from "./types";

export interface Listed<T> {
  /** Null while it is read. */
  data: T | null;
  failed: boolean;
  again: () => void;
  /** A list that goes on past what is here. */
  older?: Older;
}

export interface Lists {
  book: Listed<Book>;
  theses: Listed<readonly ListedPost[]>;
  /** What they did, of one kind or of all: each waits for no more than it shows. */
  acts: (kind: ActKind) => Listed<readonly Act[]>;
}

const nothing = () => undefined;
const have = <T,>(data: T | null): Listed<T> => ({ data, failed: false, again: nothing });

const actsOf = (s: ProfileSamples): Act[] =>
  [
    ...s.trades.map((trade): Act => ({ kind: "trade", at: trade.at, trade })),
    ...[...s.theses, ...s.posts].map((p): Act => ({ kind: "post", at: Date.parse(p.post.createdAt), ...p })),
  ].sort((a, b) => b.at - a.at);

export function SampleLists({ person, children }: { person: ProfilePerson; children: (lists: Lists) => ReactNode }) {
  const { every, loaded, failed } = useWorkspaceTokens();
  const { markets, state } = usePerpUniverse();
  const [made, setMade] = useState<ProfileSamples | null>(null);
  const ready = made === null && (loaded || failed) && (markets.length > 0 || state === "error");
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void import("./samples").then((m) => live && setMade(m.profileSamples(person, every, markets)));
    return () => void (live = false);
  }, [ready, person, every, markets]);
  const lists = useMemo<Lists>(() => {
    const acts = have(made ? actsOf(made) : null);
    return { book: have(made?.book ?? null), theses: have(made?.theses ?? null), acts: () => acts };
  }, [made]);
  return <>{children(lists)}</>;
}

/** An answer, and no other: a refusal has a body too. */
export function answered<T>({ data, status, failed, reload }: Omit<Read<T>, "loading">): Listed<T> {
  const good = status === 200 ? data : null;
  return { data: good, failed: good === null && (failed || (status !== null && status !== 200)), again: reload };
}

/** Read again every minute it is looked at: what they hold moves with its price. */
const BOOK_MS = 60_000;

/** Somebody's book: their tabs, the top of their page and History read this one.
 *  Null for nobody's. */
export function useBook(username: string | null): Listed<PublicBook> {
  const { data, status, failed, reload } = useRead<PublicBook>(username === null ? null : `/api/users/${encodeURIComponent(username)}/book`, BOOK_MS);
  const read = useMemo(() => answered({ data, status, failed, reload }), [data, status, failed, reload]);
  // One that missed a piece has every trade, and not everything they hold: that
  // stays as it was last read whole, and does not go from the list for a moment.
  const [whole, setWhole] = useState<{ username: string | null; book: PublicBook } | null>(null);
  if (read.data && !read.data.partial && whole?.book !== read.data) setWhole({ username, book: read.data });
  const open = read.data?.partial && whole?.username === username ? whole.book.open : null;
  return useMemo(() => (open && read.data ? { ...read, data: { ...read.data, open, partial: undefined } } : read), [read, open]);
}

const NO_PAGES: readonly PostsPage[] = [];

/** What somebody posted: the first page of it, and each older one as the end of
 *  the list comes near. Null: nothing is asked for. */
function usePosts(url: string | null): Listed<PostsPage["posts"]> {
  const first = answered(useRead<PostsPage>(url));
  const top = first.data;
  const [rest, setRest] = useState<{ top: PostsPage | null; pages: readonly PostsPage[]; failed: boolean }>({ top: null, pages: NO_PAGES, failed: false });
  // What came after another first page is not what comes after this one.
  const mine = rest.top === top;
  const pages = mine ? rest.pages : NO_PAGES;
  const next = (pages[pages.length - 1] ?? top)?.next ?? null;
  const asked = useRef<{ top: PostsPage | null; next: string } | null>(null);
  const load = useCallback(() => {
    if (!url || !next || (asked.current?.top === top && asked.current.next === next)) return;
    asked.current = { top, next };
    setRest((was) => (was.top === top ? { ...was, failed: false } : { top, pages: NO_PAGES, failed: false }));
    fetch(`${url}${url.includes("?") ? "&" : "?"}before=${encodeURIComponent(next)}`, { headers: { accept: "application/json" } })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return (await r.json()) as PostsPage;
      })
      .then(
        (page) => setRest((was) => (was.top === top ? { ...was, pages: [...was.pages, page] } : was)),
        () => {
          asked.current = null;
          setRest((was) => (was.top === top ? { ...was, failed: true } : was));
        }
      );
  }, [url, next, top]);
  const posts = useMemo(() => top && [top, ...pages].flatMap((p) => p.posts), [top, pages]);
  return { data: posts, failed: first.failed, again: first.again, older: { more: next !== null, failed: mine && rest.failed, load } };
}

/** The real lists. Posts are asked for once their tab has been opened, and never
 *  where the reader may not see them. */
export function useLists(username: string, book: Listed<PublicBook>, posts: { closed: boolean; theses: boolean; all: boolean }): Lists {
  const url = `/api/users/${encodeURIComponent(username)}/posts`;
  const theses = usePosts(posts.theses && !posts.closed ? `${url}?only=theses` : null);
  const every = usePosts(posts.all && !posts.closed ? url : null);

  const acts = (kind: ActKind): Listed<readonly Act[]> => {
    const said = posts.closed ? null : every;
    const written = said ? (said.data?.map(({ at, post }): Act => ({ kind: "post", at: Date.parse(at), post })) ?? null) : [];
    if (kind === "posts") return { ...(said ?? have<never>(null)), data: written };
    const done = book.data && [
      ...book.data.trades.map((trade): Act => ({ kind: "trade", at: trade.at, trade })),
      ...book.data.launches.map((launch): Act => ({ kind: "launch", at: launch.at, launch })),
    ];
    if (kind !== "all" || !said) return { data: done && inOrder(done, []), failed: book.failed, again: book.again };
    return {
      data: done && written && inOrder(done, written, said.older?.more),
      failed: book.failed || said.failed,
      again: () => {
        if (book.failed) book.again();
        if (said.failed) said.again();
      },
      older: said.older,
    };
  };
  return { book, theses, acts };
}
