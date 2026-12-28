"use client";

// A live room the phone's timeline suggests: its host's post with the room's card, a heart, a
// reshare and its comments, which are the ones the room itself opens (liveroom/phone/roomPost).
//
// ⚠️ A sample room's alone. A real one comes to the timeline without its post
// (lib/feed/scoring), and has the row FeedTabs gives it.

import { useMemo, useState } from "react";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import { samplePost } from "@/components/liveroom/phone/roomPost";
import { PostCard } from "@/components/post/PostCard";

export function PhoneRoomPost({ space, viewerUserId }: { space: LiveSpaceCardData; viewerUserId?: string | null }) {
  const [now] = useState(() => Date.now());
  const post = useMemo(() => {
    const { id, title, backgroundUrl, creator, listenerEstimate } = space;
    return samplePost({ id, title, backgroundUrl, creator, who: creator, beside: null, others: listenerEstimate }, false, null, listenerEstimate, now);
  }, [space, now]);
  return <PostCard post={post} viewerUserId={viewerUserId} />;
}
