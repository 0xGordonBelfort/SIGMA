// What a phone draws of the For You list. The posts are the desktop's; what the feed suggests
// between them is not:
//
//   a market      the post its thesis is in (PhoneMarket), once. One with no thesis is from
//                 before them and is not drawn: "make sure there is not old cue cards from old
//                 predictions markets anywhere" (founder, 2026-12-27). While the Demo switch is
//                 on, a sample has its place
//   a room        the post its host went live with (PhoneRoomPost), once as well: that post may
//                 be in the list by itself, above the suggestion or below it
//   a pre-sale    nothing, as on every other surface (lib/launchpad/presaleSurface)

import type { PostCardData } from "@/components/post/PostCard";
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import type { FeedItem } from "./FeedTabs";

/** `suggested`: the samples (timelineSamples), none until they are made. */
export function phoneFeed(items: readonly FeedItem[], suggested: readonly PostCardData[]): FeedItem[] {
  /** What has been suggested, and the rooms whose own post has been. */
  const told = new Set<string>();
  const again = (what: string) => told.has(what) || !told.add(what);
  const opened = new Set<string>();
  let taken = 0;
  return items.flatMap((item): FeedItem[] => {
    if (item.kind === "post") {
      const { stream, body, author } = item.post;
      const room = stream && !body ? `${stream.id} ${author.id}` : null;
      if (room) opened.add(room);
      return room && told.has(room) ? [] : [item];
    }
    if (item.kind === "space") {
      const room = `${item.space.id} ${item.space.creator.id}`;
      return opened.has(room) || again(room) ? [] : [item];
    }
    if (item.kind === "token" && item.launch.phase === "presale") return PRESALES_SURFACED ? [item] : [];
    if (item.kind !== "market") return [item];
    if (!item.market.thesis) {
      const post = suggested[taken++];
      return post ? [{ kind: "post", post }] : [];
    }
    return again(item.market.id) ? [] : [item];
  });
}
