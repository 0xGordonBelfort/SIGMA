"use client";

// What somebody holds and has traded, for the drawers: with the Demo switch on a sample of it, as
// on their page.

import type { ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { Book, Trade, Trading } from "./book";
import type { SamplePerson } from "./samples";
import { SampleLists, useBook, type Listed } from "./useLists";

type Draw = (book: Listed<Book>, trades: readonly Trade[], trading: Trading | null) => ReactNode;

const NONE: readonly Trade[] = [];

export function TheirBook({ person, children }: { person: SamplePerson; children: Draw }) {
  if (!useDemoMode()) return <Real username={person.username}>{children}</Real>;
  return (
    <SampleLists person={person}>
      {(lists) => children(lists.book, lists.acts("trades").data?.flatMap((a) => (a.kind === "trade" ? [a.trade] : [])) ?? NONE, null)}
    </SampleLists>
  );
}

function Real({ username, children }: { username: string; children: Draw }) {
  const book = useBook(username);
  return <>{children(book, book.data?.trades ?? NONE, book.data?.trading ?? null)}</>;
}
