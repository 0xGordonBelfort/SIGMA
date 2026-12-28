"use client";

// "Pin to Live Room", in the three dots of every post on the phone.
//
// Founder, 2026-12-27: "We have a pin option in the 3 dot menu in the engagement row for
// every post on the timeline. Only a host/ co host or speaker can pin. If someone pins
// something, it should make the video square then [into] a [carousel]" (RoomReel). Who may
// is roomDesk's usePinning.
//
// Every post in the app has this with it, so it carries nothing of the room.

import type { PostCardData } from "@/components/post/PostCard";
import { PINS_FULL } from "@/lib/streams/pins";
import type { PostThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { engine, pinPost, unpinPost } from "./roomDesk";

/** A real room's engine says it once its server has it (real/usePins). */
const done = (words: string) => {
  if (!engine()) toast(words);
};

export function hangInRoom(post: PostCardData, sample?: PostThesis) {
  if (pinPost({ post, sample, by: null })) done("Pinned to the live room");
  else toast(PINS_FULL);
}

export function takeDown(postId: string) {
  unpinPost(postId);
  done("Unpinned from the live room");
}
