// The phone's timeline as it was left for another page, a profile for one. Back finds it so:
// the same rows, and as far down. A visit by a link or by the bar's house starts afresh.

import type { FeedItem } from "@/components/feed/FeedTabs";
import { homeTabOf, type HomeTab } from "@/components/nav/dexView";
import type { PostCardData } from "@/components/post/PostCard";
import type { HomeSamples } from "./homeSamples";

export interface HomeLeft {
  /** Who was reading. */
  viewer: string | null;
  tab: HomeTab;
  /** How far down its list had been read: what stands over the list comes and goes. */
  down: number;
  forYou: { items: FeedItem[]; cursor: number | null; done: boolean };
  following: { posts: PostCardData[]; cursor: string | null; done: boolean; loaded: boolean };
  samples: HomeSamples | null;
}

const KEPT_MS = 30 * 60_000;
let last: { as: HomeLeft; at: number } | null = null;

/** Where Back or Forward has led since the page was left. */
let led: string | null = null;
const here = () => window.location.pathname + window.location.search;
if (typeof window !== "undefined") window.addEventListener("popstate", () => void (led = here()));
/** The router's own listener comes before that one, and React draws what it asks for while the
 *  event is still on (react-dom, shouldAttemptEagerTransition). */
const byBack = () => window.event?.type === "popstate" || led === here();

/** `as`: null where it was not the timeline that was left. */
export function leaveHome(as: HomeLeft | null): void {
  if (as) last = { as, at: Date.now() };
  led = null;
}

export function homeAgain(viewer: string | null): HomeLeft | null {
  if (typeof window === "undefined" || !last || !byBack() || Date.now() - last.at > KEPT_MS) return null;
  const { as } = last;
  return as.viewer === viewer && as.tab === homeTabOf(new URLSearchParams(window.location.search).get("tab")) ? as : null;
}
