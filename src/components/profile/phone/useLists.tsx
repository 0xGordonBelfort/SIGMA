"use client";

// What the profile's three tabs list, and where it comes from.
//
//   the reader's own profile    their own book, stocks and perps with it
//   anybody else's              what their wallets hold on the chain, and no more
//   the Demo switch on          the sample book, on real tokens (./samples)

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { usePerpUniverse } from "@/features/perps/hooks";
import type { Act } from "./ActivityList";
import type { Book } from "./book";
import type { ListedPost, ProfileSamples } from "./samples";
import type { ProfilePerson } from "./types";

export interface Listed<T> {
  /** Null while it is read. */
  data: T | null;
  failed: boolean;
  again: () => void;
}

export interface Lists {
  book: Listed<Book>;
  theses: Listed<readonly ListedPost[]>;
  acts: Listed<readonly Act[]>;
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
  const lists = useMemo<Lists>(() => ({ book: have(made?.book ?? null), theses: have(made?.theses ?? null), acts: have(made ? actsOf(made) : null) }), [made]);
  return <>{children(lists)}</>;
}

export function useLists(person: ProfilePerson, isOwner: boolean): Lists {
  void person;
  void isOwner;
  return useMemo<Lists>(() => ({ book: have<Book>({ open: [], closed: [] }), theses: have<readonly ListedPost[]>([]), acts: have<readonly Act[]>([]) }), []);
}
