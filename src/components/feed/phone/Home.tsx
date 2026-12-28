"use client";

// The phone's home page, behind the house in the bottom bar (founder, 2026-12-28): "I want to
// have our dex header set up that we currently have from the banner up. And then we are
// adding a third tab: Live. For you, Following and Live."
//
// The header is the DEX page's own and stays where it is (FeedTabs); the banner is not here:
// the live bubbles stand in its place ("which will raise the height of the overall three tab
// home system", the same day; liveroom/phone/FollowedLive). This is what is under them: one
// line, made as that page's first line is, with the filters at its left ("so it all looks
// unison with the dex design"), and the list of the tab that is open.
//
// For You and Following each keep what they are narrowed to, on the device. Live has nothing
// to filter, so the button is off there, as it is on the DEX page where a list has none.

import { useCallback, useLayoutEffect, useState, type Ref } from "react";
import { ListFilter } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import h from "@/components/feed/home/home.module.css";
import { HOME_TABS, type HomeTab } from "@/components/nav/dexView";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { EVERYTHING, isEverything, kept, type FeedFilter } from "./feedFilter";
import { HomeFeed, type HomeList } from "./HomeFeed";
import type { HomeSamples } from "./homeSamples";

const Filters = warmableLazy<typeof import("./FiltersSheet"), Parameters<typeof import("./FiltersSheet")["FiltersSheet"]>[0]>(
  () => import("./FiltersSheet"),
  (m) => m.FiltersSheet
);
const Live = warmableLazy<typeof import("./LiveGrid"), object>(
  () => import("./LiveGrid"),
  (m) => m.LiveGrid,
  () => <WaitingRows />
);

const NAMES: Record<HomeTab, string> = { foryou: "For You", following: "Following", live: "Live" };
const LIST_ID = "home-list";

type Filtered = Exclude<HomeTab, "live">;
/** A `sigma:` key, so the sign-out sweep takes it with the rest. */
const keyOf = (tab: Filtered) => `sigma:feed:filter:${tab}`;
const filterOf = (tab: Filtered): FeedFilter => {
  try {
    return kept(window.localStorage.getItem(keyOf(tab)));
  } catch {
    return EVERYTHING;
  }
};
const filtersOf = () => ({ foryou: filterOf("foryou"), following: filterOf("following") });

export function Home({
  tab,
  onTab,
  ready,
  list,
  demoOn,
  samples,
  viewerUserId,
  onAuthorBlocked,
  sentinelRef,
}: {
  tab: HomeTab;
  onTab: (next: HomeTab) => void;
  /** This is a phone: until that is known, nothing of the list is drawn. */
  ready: boolean;
  list: HomeList;
  demoOn: boolean;
  samples: HomeSamples | null;
  viewerUserId?: string | null;
  onAuthorBlocked: (authorId: string) => void;
  sentinelRef: Ref<HTMLDivElement>;
}) {
  const [filters, setFilters] = useState<Record<Filtered, FeedFilter>>(() => (ready ? filtersOf() : { foryou: EVERYTHING, following: EVERYTHING }));
  const [sheet, setSheet] = useState(false);
  // After the server's own HTML, and before the first row is drawn.
  useLayoutEffect(() => setFilters(filtersOf()), []);
  const feed = tab === "live" ? null : tab;
  const filter = feed ? filters[feed] : EVERYTHING;
  const narrow = useCallback(
    (next: FeedFilter) => {
      if (!feed) return;
      setFilters((all) => ({ ...all, [feed]: next }));
      try {
        if (isEverything(next)) window.localStorage.removeItem(keyOf(feed));
        else window.localStorage.setItem(keyOf(feed), JSON.stringify(next));
      } catch {
        /* storage blocked: it lasts the visit */
      }
    },
    [feed]
  );
  const openSheet = useCallback(() => {
    void Filters.warm();
    setSheet(true);
  }, []);
  const closeSheet = useCallback(() => setSheet(false), []);

  return (
    <div data-testid="phone-home">
      <div className={h.head}>
        <button
          type="button"
          className={h.tool}
          disabled={!feed}
          aria-label="Filters"
          aria-haspopup="dialog"
          aria-expanded={sheet}
          title={feed ? undefined : "Filters don't apply here"}
          onPointerDown={() => void Filters.warm()}
          onClick={openSheet}
        >
          <span className={h.filterIcon}>
            <ListFilter size={17} strokeWidth={2} aria-hidden="true" />
            {isEverything(filter) ? null : <span aria-hidden="true" className={h.filterDot} />}
          </span>
        </button>
        <div role="tablist" aria-label="Home" className={h.views}>
          {HOME_TABS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`home-tab-${key}`}
              aria-selected={tab === key}
              aria-controls={LIST_ID}
              className={h.view}
              onPointerDown={key === "live" ? () => void Live.warm() : undefined}
              onClick={() => onTab(key)}
            >
              {NAMES[key]}
            </button>
          ))}
        </div>
      </div>
      <div id={LIST_ID} role="tabpanel" aria-labelledby={`home-tab-${tab}`}>
        {!ready ? (
          <WaitingRows />
        ) : feed ? (
          <HomeFeed
            key={feed}
            tab={feed}
            list={list}
            filter={filter}
            onFilter={narrow}
            onSheet={openSheet}
            demoOn={demoOn}
            samples={samples}
            viewerUserId={viewerUserId}
            onAuthorBlocked={onAuthorBlocked}
            sentinelRef={sentinelRef}
          />
        ) : (
          <Live.Component />
        )}
      </div>
      {/* What only the samples have a figure for is asked only where they are on. */}
      {sheet && feed ? <Filters.Component filter={filter} known={{ milestones: demoOn, worth: demoOn }} onSave={narrow} onClose={closeSheet} /> : null}
    </div>
  );
}
