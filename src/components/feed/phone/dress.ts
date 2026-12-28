// A post as the phone's home page shows it: the marks beside a name in the two plans' own
// designs, as in the live rooms (liveroom/phone/marks), and a sample post with a date of
// today. The samples of the clips and the four at the top of the feed carry the dates of the
// summer, so that a server and a browser write the same (FeedTabs DEMO_CLOCK).
//
// The same post is always dressed as the same object: its row is drawn once.

import type { FeedItem } from "@/components/feed/FeedTabs";
import { marksOf, wearing } from "@/components/liveroom/phone/marks";
import type { PostCardData } from "@/components/post/PostCard";
import { isDemoCohortHandle } from "@/lib/mock-content";

/** The newest of them, the four at the top of the feed. */
const SUMMER = Date.parse("2026-05-21T16:30:00.000Z");
const DATED = /^(clip-post-|demo-qcard-)/;
/** How long ago that one is now. */
const NEWEST_MS = 6 * 60_000;

const dressed = new WeakMap<PostCardData, PostCardData>();
const opened = Date.now();

export function dress(post: PostCardData, demo: boolean): PostCardData {
  const was = dressed.get(post);
  if (was) return was;
  const { author } = post;
  const badges = author.badges ?? [];
  const now: PostCardData = {
    ...post,
    author: { ...author, badges: isDemoCohortHandle(author.username, demo) ? wearing(author.username, badges) : marksOf(badges) },
    createdAt: DATED.test(post.id) ? new Date(opened - NEWEST_MS - (SUMMER - Date.parse(post.createdAt))).toISOString() : post.createdAt,
    quotedPost: post.quotedPost ? dress(post.quotedPost, demo) : post.quotedPost,
  };
  dressed.set(post, now);
  // What came out of here is not dressed again.
  dressed.set(now, now);
  return now;
}

const items = new WeakMap<FeedItem, FeedItem>();
export function dressItem(item: FeedItem, demo: boolean): FeedItem {
  if (item.kind !== "post") return item;
  const was = items.get(item);
  if (was) return was;
  const now: FeedItem = { kind: "post", post: dress(item.post, demo) };
  items.set(item, now);
  return now;
}
