"use client";

// The list under For You and Following on the phone's home page: the feed's posts, each the row
// the timeline has, and between them what people did with their money (feedRows.ts).

import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { Loader2, X } from "lucide-react";
import type { FeedItem } from "@/components/feed/FeedTabs";
import { useOwnSwipes } from "@/components/feed/home/useOwnSwipes";
import { phoneFeed } from "@/components/feed/phoneFeed";
import { PhoneSuggestion } from "@/components/feed/PhoneSuggestion";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { PostCard } from "@/components/post/PostCard";
import type { Held } from "@/components/profile/phone/book";
import { cardOf } from "@/components/profile/phone/chartOf";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { MilestoneRow, TradeRow } from "./ActRow";
import { dressItem } from "./dress";
import { chipsOf, isEverything, type FeedFilter } from "./feedFilter";
import { endOfActs, rowsOf, type Act } from "./feedRows";
import type { HomeSamples } from "./homeSamples";
import { Recap } from "./Recap";
import { useActs } from "./useActs";
import s from "./homeFeed.module.css";

/** One of the two lists, as the page reads it (FeedTabs). */
export interface HomeList {
  items: readonly FeedItem[];
  loading: boolean;
  failed: boolean;
  /** There is no more of it. */
  done: boolean;
  /** Its first read has come back. */
  settled: boolean;
  onAgain: () => void;
  onDeleted: (postId: string) => void;
}

const writtenAt = (item: FeedItem) => (item.kind === "post" ? Date.parse(item.post.createdAt) : 0);
const NONE: readonly Act[] = [];
/** The samples stand on the tokens' real prices. This long they are waited for. */
const WAIT_MS = 6_000;

export function HomeFeed({
  tab,
  list,
  filter,
  onFilter,
  onSheet,
  demoOn,
  samples,
  viewerUserId,
  onAuthorBlocked,
  sentinelRef,
}: {
  tab: "foryou" | "following";
  list: HomeList;
  filter: FeedFilter;
  onFilter: (next: FeedFilter) => void;
  /** Opens the Filters drawer. */
  onSheet: () => void;
  demoOn: boolean;
  samples: HomeSamples | null;
  viewerUserId?: string | null;
  onAuthorBlocked: (authorId: string) => void;
  /** The end of the list: in sight, more of it is read. */
  sentinelRef: Ref<HTMLDivElement>;
}) {
  const [door, setDoor] = useState<DoorAsk | null>(null);
  const openChart = useCallback((on: Held) => {
    warmDoor(on.assetClass === "PERP");
    setDoor(cardOf(on));
  }, []);
  const shut = useCallback(() => setDoor(null), []);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!demoOn || samples) return;
    const t = window.setTimeout(() => setLate(true), WAIT_MS);
    return () => window.clearTimeout(t);
  }, [demoOn, samples]);
  const made = demoOn && !samples && !late;

  // With the Demo switch on the samples trade, and with it off people do.
  const real = useActs(tab, demoOn ? null : (viewerUserId ?? null), filter);
  const samplesOf = tab === "following" ? samples?.followed : samples?.others;
  const acts = demoOn ? (samplesOf ?? NONE) : real.acts;
  const { drop } = real;
  const blocked = useCallback(
    (authorId: string) => {
      drop(authorId);
      onAuthorBlocked(authorId);
    },
    [drop, onAuthorBlocked]
  );

  const { items, done, loading, failed, settled } = list;
  // Posts and theses both off: no more of the feed would show.
  const wanted = !(filter.without.includes("posts") && filter.without.includes("theses"));
  const more = !done && wanted;
  const rows = useMemo(() => {
    const drawn = (tab === "foryou" ? phoneFeed(items, samples?.suggested ?? []) : items).map((item) => dressItem(item, demoOn));
    // Among the sample posts are some that have just been given a date of today.
    if (demoOn && tab === "following") drawn.sort((a, b) => writtenAt(b) - writtenAt(a));
    return rowsOf({
      tab,
      items: drawn,
      acts,
      filter,
      more,
      under: samples?.under,
      worth: samples?.worth,
    });
  }, [tab, items, more, samples, acts, filter, demoOn]);
  const chips = chipsOf(filter);
  // A swipe along the chips is theirs, and never turns the page.
  const chipsRef = useRef<HTMLDivElement>(null);
  useOwnSwipes(chipsRef, chips.length > 0);
  const above = (i: number) => (id: string) => rows.slice(0, i).some((row) => row.kind === "post" && row.post.id === id);

  const end = demoOn ? null : endOfActs(rows, acts, filter);
  // Without one post there may still be somebody's trades.
  const coming = real.coming && end !== null;
  const empty = rows.length === 0 && !loading && !failed && settled && !coming && (!more || isEverything(filter));
  const lines = rows.map((row, i) =>
    row.kind === "post" ? (
      <PostCard key={row.post.id} post={row.post} viewerUserId={viewerUserId} onDeleted={list.onDeleted} onAuthorBlocked={blocked} sample={samples?.under.get(row.post.id)} />
    ) : row.kind === "trade" ? (
      <TradeRow key={row.trade.id} trade={row.trade} onChart={openChart} />
    ) : row.kind === "milestone" ? (
      <MilestoneRow key={row.milestone.id} milestone={row.milestone} />
    ) : (
      <PhoneSuggestion key={row.id} item={row} above={above(i)} viewerUserId={viewerUserId} />
    )
  );
  if (end !== null) lines.splice(end, 0, <div key="acts-end" ref={real.edge} aria-hidden="true" />);

  return (
    <>
      {chips.length > 0 ? (
        <div ref={chipsRef} className={s.chips}>
          {chips.map((chip) => (
            <button key={chip.key} type="button" className={s.chip} aria-label={`Remove ${chip.words}`} onClick={() => onFilter(chip.off)}>
              {chip.words}
              <X size={13} strokeWidth={2.2} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}
      <div ref={real.list} className={s.feed}>
        {made ? (
          <WaitingRows />
        ) : (
          <>
            {tab === "foryou" && samples?.recap && isEverything(filter) ? <Recap data={samples.recap} onChart={openChart} /> : null}
            {lines}
            {empty ? (
              isEverything(filter) ? (
                tab === "foryou" ? (
                  <EmptyList words="Quiet on Sigma" under="Start the conversation." />
                ) : (
                  <EmptyList words="Your Following feed is empty" under="Follow people to see their posts" />
                )
              ) : (
                <EmptyList words="Nothing matches your filters" action={{ label: "Filters", onClick: onSheet }} />
              )
            ) : null}
            {/* A sample feed is whole: a read that failed under it is not said. */}
            {failed && !loading && !(demoOn && rows.length > 0) ? <ReadAgain onAgain={list.onAgain} /> : null}
            {rows.length === 0 && (loading || !settled || (coming && !failed)) ? (
              <WaitingRows />
            ) : (
              <div className={s.end}>
                {loading ? <Loader2 size={18} className="animate-spin" aria-label="Loading" /> : null}
                {!more && !coming && !loading && !failed && rows.length > 0 ? "You're caught up." : null}
              </div>
            )}
            {more ? <div ref={sentinelRef} aria-hidden="true" /> : null}
          </>
        )}
      </div>
      {door ? <Door.Component ask={door} onGone={shut} /> : null}
    </>
  );
}
