// The replies under a sample post, and one of the reader's own that is sent
// nowhere (a sample, or a practice run). Their ids start with "demo-", as every
// sample's does, so nothing done to them asks the server.

import { wearing } from "@/components/liveroom/phone/marks";
import type { PostCardData } from "@/components/post/PostCard";
import { seedFrom } from "@/lib/cuecards/seeds";
import { PERSONAS } from "@/lib/mock-content";

/** They answer any post at all: a trade, a photo, a clip. */
const LINES = [
  "Okay, you have my attention.",
  "I was just saying this yesterday.",
  "What made you pick this one?",
  "Best post on my feed today.",
  "Sharing this with my group right now.",
  "Need an update on this tomorrow.",
  "Following for the next one.",
  "How long have you been on this?",
  "You called it before anyone else did.",
];

/** These, a live room. */
const ROOM_LINES = [
  "Best room on here tonight.",
  "Joined late. What did I miss?",
  "Can somebody clip the part about liquidity?",
  "Sharing this with my whole group.",
  "Will there be a replay? I have to run.",
  "Do this one every week please.",
  "Came for the title, stayed for the speakers.",
  "Get this many people in one room and the chart moves.",
  "Asked my question in the chat, hope you get to it.",
];

const MIN = 60_000;

const reply = (
  post: PostCardData,
  id: string,
  body: string,
  at: number,
  author: PostCardData["author"],
  likes = 0
): PostCardData => ({
  id,
  body,
  type: "TEXT",
  createdAt: new Date(at).toISOString(),
  author,
  media: [],
  counts: { likes, comments: 0, bookmarks: 0, reposts: 0 },
  viewer: { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
  parentPostId: post.id,
  stream: null,
  quotedPost: null,
});

/** As many as the post says it has, up to a line for everybody. */
export function sampleReplies(post: PostCardData): PostCardData[] {
  const people = PERSONAS.filter((p) => p.username !== post.author.username);
  const lines = post.stream ? ROOM_LINES : LINES;
  const some = Math.min(post.counts?.comments ?? 0, people.length, lines.length);
  const from = seedFrom(`${post.id}-replies`);
  const posted = Date.parse(post.createdAt);
  const since = Math.max(0, Date.now() - posted);
  return Array.from({ length: some }, (_, i) => {
    const who = people[(from + i) % people.length];
    return reply(
      post,
      `demo-reply-${post.id}-${i}`,
      lines[(from + i * 4) % lines.length],
      // Oldest first, between the post and now.
      Math.min(Date.now() - MIN, posted + (since * (i + 1)) / (some + 1)),
      { id: who.id, username: who.username, displayName: who.displayName, avatarUrl: who.avatarUrl, badges: post.stream ? wearing(who.username, who.badges) : who.badges },
      seedFrom(`${post.id}-reply-${i}`) % 9
    );
  });
}

/** The reader is "you" in it, as they are in a sample market they seeded, where
 *  nothing says who they are (`me`). */
export function ownReply(post: PostCardData, words: string, me: PostCardData["author"] = { id: "you", username: "you", displayName: null, avatarUrl: null, badges: [] }): PostCardData {
  const at = Date.now();
  return reply(post, `demo-reply-own-${at}`, words, at, me);
}

/** Those of the reader's own, for as long as the app is open: they are under their
 *  post when it is opened again. By the post. */
const own = new Map<string, readonly PostCardData[]>();
const NONE: readonly PostCardData[] = [];
export const ownReplies = (postId: string): readonly PostCardData[] => own.get(postId) ?? NONE;
export const keepReply = (postId: string, r: PostCardData) => void own.set(postId, [...ownReplies(postId), r]);
