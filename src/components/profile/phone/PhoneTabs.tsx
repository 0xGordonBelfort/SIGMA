"use client";

// The profile's three tabs: Positions, Thesis, Activity (the founder's
// reference of 2026-12-25). What each lists comes from ./useLists.

import { useCallback, useMemo, useState } from "react";
import { PostCard } from "@/components/post/PostCard";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { cn } from "@/lib/utils";
import { ActivityList, type ActKind } from "./ActivityList";
import type { Held } from "./book";
import { cardOf } from "./chartOf";
import t from "./lists.module.css";
import { Positions } from "./Positions";
import { WaitRows } from "./Row";
import type { ProfilePerson } from "./types";
import { SampleLists, useLists, type Lists } from "./useLists";

export type ProfileTab = "positions" | "thesis" | "activity";

export interface PhoneTabsProps {
  person: ProfilePerson;
  isOwner: boolean;
  viewerUserId: string | null;
  /** What to say in place of their posts: a private account's, or one with a
   *  block between the two. Null where the reader may see them. */
  closed: string | null;
  startOn: { tab: ProfileTab; kind?: ActKind };
  demo: boolean;
}

export function PhoneTabs(props: PhoneTabsProps) {
  // The samples come with the market board and the list of perps, which a
  // profile without them has no use for.
  return props.demo ? <SampleLists person={props.person}>{(lists) => <Tabs {...props} lists={lists} />}</SampleLists> : <RealTabs {...props} />;
}

function RealTabs(props: PhoneTabsProps) {
  return <Tabs {...props} lists={useLists(props.person, props.isOwner)} />;
}

function Tabs({ viewerUserId, closed, startOn, lists }: PhoneTabsProps & { lists: Lists }) {
  const [tab, setTab] = useState<ProfileTab>(startOn.tab);
  const [kind, setKind] = useState<ActKind>(startOn.kind ?? "all");
  const [door, setDoor] = useState<DoorAsk | null>(null);
  const [gone, setGone] = useState<readonly string[]>([]);
  const { book, theses, acts } = lists;
  const count = book.data ? book.data.open.length + book.data.closed.length : null;
  const shown = useMemo(() => theses.data?.filter((p) => !gone.includes(p.post.id)) ?? null, [theses.data, gone]);

  const pick = (next: ProfileTab) => {
    setTab(next);
    // The address says which one is open, so coming back opens it again.
    window.history.replaceState(null, "", next === "positions" ? window.location.pathname : `?tab=${next}`);
  };
  const open = useCallback((on: Held) => {
    warmDoor(on.assetClass === "PERP");
    setDoor(cardOf(on));
  }, []);
  const shut = useCallback(() => setDoor(null), []);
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
          <Positions book={book.data} failed={book.failed} onAgain={book.again} onOpen={open} />
        ) : tab === "thesis" ? (
          closed ? (
            <p className={t.said}>{closed}</p>
          ) : shown === null ? (
            theses.failed ? (
              <ReadAgain onAgain={theses.again} />
            ) : (
              <div className={t.narrow}>
                <WaitRows />
              </div>
            )
          ) : shown.length === 0 ? (
            <EmptyList words="No theses yet" />
          ) : (
            <div className={t.posts}>
              {shown.map((p) => (
                <PostCard key={p.post.id} post={p.post} sample={p.sample} viewerUserId={viewerUserId} onDeleted={drop} />
              ))}
            </div>
          )
        ) : (
          <ActivityList acts={closed ? (acts.data?.filter((a) => a.kind !== "post") ?? null) : acts.data} failed={acts.failed} onAgain={acts.again} onOpen={open} viewerUserId={viewerUserId} kind={kind} onKind={setKind} postsClosed={closed} />
        )}
      </div>
      {door ? <Door.Component ask={door} onGone={shut} /> : null}
    </>
  );
}
