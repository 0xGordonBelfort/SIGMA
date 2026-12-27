"use client";

// Into a live room from the phone's top row: its bubble, or one the search found.

import { useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { useLiveRoom } from "../LiveRoomController";
import { enterRoom } from "./openRoom";

export function useEnterRoom(): (room: FollowedRoom, /** As its host. */ mine?: boolean) => void {
  const { openRoom } = useLiveRoom();
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (room: FollowedRoom, mine = false) => {
      // The new room is drawn on the Demo switch's rooms until it is signed off
      // (founder, 2026-12-27, edit by edit); a real one opens as it did.
      if (isDemoRoomId(room.id)) {
        enterRoom(room, mine);
        if (pathname !== "/feed") router.push("/feed");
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
        },
      });
    },
    [openRoom, router, pathname]
  );
}
