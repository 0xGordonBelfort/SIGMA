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
import type { PostThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { PINS, pinPost, unpinPost } from "./roomDesk";

export function hangInRoom(post: PostCardData, sample?: PostThesis) {
  toast(pinPost({ post, sample, by: null }) ? "Pinned to the live room" : `${PINS} posts are pinned. Take one down first`);
}

export function takeDown(postId: string) {
  unpinPost(postId);
  toast("Unpinned from the live room");
}
