"use client";

// The profile's three tabs: Positions, Thesis, Activity (the founder's
// reference of 2026-12-25). What each lists comes from ./useLists.

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PostCard } from "@/components/post/PostCard";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { cn } from "@/lib/utils";
import { ActivityList, type ActKind } from "./ActivityList";
import type { Held, PublicBook, Trade } from "./book";
import { cardOf } from "./chartOf";
import t from "./lists.module.css";
import { openPosition } from "./openPerson";
import { positionOf } from "./positionView";
import { Positions } from "./Positions";
import { OlderRows, WaitRows } from "./Row";
import { phoneStart } from "./start";
import type { ProfilePerson } from "./types";
import { SampleLists, useLists, type Listed, type Lists } from "./useLists";

export type ProfileTab = "positions" | "thesis" | "activity";

export interface PhoneTabsProps {
  person: ProfilePerson;
  isOwner: boolean;
  viewerUserId: string | null;
  /** What to say in place of their posts: a private account's, or one with a
   *  block between the two. Null where the reader may see them. */
  closed: string | null;
  demo: boolean;
}

interface OfBook {
  /** Their real book; nobody's with the Demo switch on. */
  book: Listed<PublicBook>;
}

/** Where it opens. */
interface OfStart {
  startOn: ReturnType<typeof phoneStart>;
}

export function PhoneTabs({ book, ...given }: PhoneTabsProps & OfBook) {
  // The address says it, and not the page as the server sent it: Back brings that page again,
  // with the tab it was left on in the address only.
  const named = useSearchParams().get("tab");
  const [startOn] = useState(() => phoneStart(named ?? undefined));
  const props = { ...given, startOn };
  // The samples come with the market board and the list of perps, which a
  // profile without them has no use for.
  return props.demo ? <SampleLists person={props.person}>{(lists) => <Tabs {...props} lists={lists} />}</SampleLists> : <RealTabs {...props} book={book} />;
}

function RealTabs({ book, ...props }: PhoneTabsProps & OfBook & OfStart) {
  const [opened, setOpened] = useState<readonly ProfileTab[]>([props.startOn.tab]);
  const lists = useLists(props.person.username, book, { closed: props.closed !== null, theses: opened.includes("thesis"), all: opened.includes("activity") });
  return <Tabs {...props} lists={lists} onTab={(tab) => setOpened((was) => (was.includes(tab) ? was : [...was, tab]))} />;
}

function Tabs({ person, viewerUserId, closed, startOn, lists, onTab }: PhoneTabsProps & OfStart & { lists: Lists; onTab?: (tab: ProfileTab) => void }) {
  const [tab, setTab] = useState<ProfileTab>(startOn.tab);
  const [kind, setKind] = useState<ActKind>(startOn.kind ?? "all");
  const [door, setDoor] = useState<DoorAsk | null>(null);
  const [gone, setGone] = useState<readonly string[]>([]);
  const { book, theses } = lists;
  const acts = lists.acts(kind);
  const count = book.data ? book.data.open.length + book.data.closed.length : null;
  const shown = useMemo(() => theses.data?.filter((p) => !gone.includes(p.post.id)) ?? null, [theses.data, gone]);

  const pick = (next: ProfileTab) => {
    setTab(next);
    onTab?.(next);
    // The address says which one is open, so coming back opens it again.
    window.history.replaceState(null, "", next === "positions" ? window.location.pathname : `?tab=${next}`);
  };
  const open = useCallback((on: Held) => {
    warmDoor(on.assetClass === "PERP");
    setDoor(cardOf(on));
  }, []);
  const shut = useCallback(() => setDoor(null), []);
  // A trade leads to the position it is part of, and where there is none of it to its chart.
  const trade = (made: Trade) => {
    const of = book.data && positionOf(made, book.data);
    if (of) openPosition(person.username, of.position, of.open);
    else open(made.on);
  };
  const drop = useCallback((id: string) => setGone((was) => [...was, id]), []);

  return (
    <>
      <div className={t.tabs} role="tablist" aria-label="Profile">
        {(
          [
            ["positions", count === null ? "Positions" : `Positions (${count})`],
            ["thesis", "Thesis"],
            ["activity", "Activity"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={cn(t.tab, tab === key && t.tabOn)} onClick={() => pick(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className={t.body} role="tabpanel">
        {tab === "positions" ? (
          <Positions book={book.data} failed={book.failed} onAgain={book.again} onOpen={(p, isOpen) => openPosition(person.username, p, isOpen)} />
        ) : tab === "thesis" ? (
          closed ? (
            <EmptyList words={closed} />
          ) : shown === null ? (
            theses.failed ? (
              <ReadAgain onAgain={theses.again} />
            ) : (
              <div className={t.narrow}>
                <WaitRows />
              </div>
            )
          ) : shown.length === 0 && !theses.older?.more ? (
            <EmptyList words="No theses yet" />
          ) : (
            <div className={t.posts}>
              {shown.map((p) => (
                <PostCard key={p.post.id} post={p.post} sample={p.sample} viewerUserId={viewerUserId} onDeleted={drop} />
              ))}
              <OlderRows of={theses.older} />
            </div>
          )
        ) : (
          <ActivityList acts={closed ? (acts.data?.filter((a) => a.kind !== "post") ?? null) : acts.data} failed={acts.failed} onAgain={acts.again} older={acts.older} onOpen={open} onTrade={trade} viewerUserId={viewerUserId} kind={kind} onKind={setKind} postsClosed={closed} />
        )}
      </div>
      {door ? <Door.Component ask={door} onGone={shut} /> : null}
    </>
  );
}
