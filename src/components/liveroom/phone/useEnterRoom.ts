"use client";

// Into a live room on a phone: from its bubble in the top row, one the search found, or its
// card on the timeline. As every other door in the app does, it goes through the app's one
// controller (LiveRoomController), which puts the room on the front page.

import { useCallback } from "react";
import type { LinkedStream } from "@/components/post/PostCard";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { useLiveRoom } from "../LiveRoomController";

/** The room of a card on the timeline, as the bubble in the top row has one. */
export function roomOf({ id, title, backgroundUrl, hosts, listenerCount }: LinkedStream): FollowedRoom | null {
  const [host, beside] = hosts;
  if (!host) return null;
  return { id, title, backgroundUrl, creator: host, who: host, beside: beside ?? null, others: listenerCount ?? 0 };
}

export function useEnterRoom(): (room: FollowedRoom, /** As its host. */ mine?: boolean) => void {
  const { openRoom } = useLiveRoom();
  return useCallback(
    ({ id, title, backgroundUrl, creator, others }: FollowedRoom, mine = false) =>
      openRoom(id, {
        meta: {
          title,
          hostName: creator.displayName ?? creator.username,
          hostUsername: creator.username,
          hostUserId: creator.id,
          hostAvatarUrl: creator.avatarUrl,
          backgroundUrl,
          listenerCount: others,
          viewerIsHost: mine,
        },
      }),
    [openRoom]
  );
}
