// The post a live room has on the timeline. Going live puts it there by itself, with the
// room's card and no words of its own (api/streams), and what people write under it are the
// room's comments.
//
// Founder, 2026-12-27: "If the user clicks on the comments they should see the space cue
// card (uploaded image, title, metrics etc.) and below that they should see every comment
// that anyone could find on the timeline. These differ from the live chat texts." And: "they
// can comment and reply, and reshare the room."

import type { PostCardData } from "@/components/post/PostCard";
import { seedFrom } from "@/lib/cuecards/seeds";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { marksFor, onCard } from "./roomCast";
import { YOU, type Reader } from "./roomDesk";

const MIN = 60_000;
/** As many as there are sample people to have written one (post/phone/sampleReplies). */
const COMMENTS = 7;

/** Whoever reads, as the author of what is theirs in a sample room. */
export const asAuthor = (me: Reader | null): PostCardData["author"] => ({
  id: YOU,
  username: me?.username ?? YOU,
  displayName: me?.displayName ?? null,
  avatarUrl: me?.avatarUrl ?? null,
  badges: [...(me?.badges ?? [])],
});

/** A sample room's, `inside` being how many are in it. Its id starts as every sample
 *  post's does, so nothing done to it is sent. */
export function samplePost(room: FollowedRoom, mine: boolean, me: Reader | null, inside: number, now: number): PostCardData {
  const of = (what: string, most: number) => seedFrom(`${room.id}-${what}`) % most;
  const author = mine ? asAuthor(me) : { ...room.creator, badges: marksFor(room.creator.username) };
  const since = new Date(now - (18 + of("since", 40)) * MIN).toISOString();
  const { beside, audience } = onCard(room);
  return {
    id: `demo-room-${room.id}`,
    body: null,
    type: "TEXT",
    createdAt: since,
    author,
    media: [],
    counts: { likes: 60 + of("likes", 300), comments: COMMENTS, bookmarks: 4 + of("bookmarks", 30), reposts: 8 + of("reposts", 40) },
    viewer: { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
    stream: {
      id: room.id,
      title: room.title,
      backgroundUrl: room.backgroundUrl,
      status: "LIVE",
      recordingUrl: null,
      recordingEnabled: false,
      hosts: [author, ...beside],
      listenerCount: inside,
      audience,
      startedAt: since,
    },
    quotedPost: null,
  };
}
