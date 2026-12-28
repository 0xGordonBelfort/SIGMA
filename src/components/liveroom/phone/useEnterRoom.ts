"use client";

// Into a live room on a phone: from its bubble in the top row, one the search found, or its
// card on the timeline.

import { useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DEX_HOME_EVENT } from "@/components/nav/dexView";
import type { LinkedStream } from "@/components/post/PostCard";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { useLiveRoom } from "../LiveRoomController";
import { enterRoom } from "./openRoom";

/** The room of a card on the timeline, as the bubble in the top row has one. */
export function roomOf({ id, title, backgroundUrl, hosts, listenerCount }: LinkedStream): FollowedRoom | null {
  const [host, beside] = hosts;
  if (!host) return null;
  return { id, title, backgroundUrl, creator: host, who: host, beside: beside ?? null, others: listenerCount ?? 0 };
}

export function useEnterRoom(): (room: FollowedRoom, /** As its host. */ mine?: boolean) => void {
  const { openRoom } = useLiveRoom();
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (room: FollowedRoom, mine = false) => {
      // The new room (signed off by the founder, 2026-12-27) is drawn on the Demo switch's
      // rooms; a real one opens as it did until it is connected.
      if (isDemoRoomId(room.id)) {
        enterRoom(room, mine);
        // It is on the front page, which has the same address as the timeline.
        if (pathname === "/feed") window.dispatchEvent(new Event(DEX_HOME_EVENT));
        else router.push("/feed");
        return;
      }
      openRoom(room.id, {
        meta: {
          title: room.title,
          hostName: room.creator.displayName ?? room.creator.username,
          hostUsername: room.creator.username,
          hostUserId: room.creator.id,
          hostAvatarUrl: room.creator.avatarUrl,
          backgroundUrl: room.backgroundUrl,
          listenerCount: room.others,
        },
      });
    },
    [openRoom, router, pathname]
  );
}
