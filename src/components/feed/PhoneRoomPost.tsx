"use client";

// A live room the phone's timeline suggests: its host's post with the room's card, a heart, a
// reshare and its comments, which are the ones the room itself opens (liveroom/phone/useRoomPost).
//
// The feed names a real room without its post (lib/feed/scoring), so that is read here. Nothing
// stands there while it is, or where the list above has the post already. A room whose host has
// taken the post down has its card, and no heart that would count nowhere.

import { useMemo, useState } from "react";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import { samplePost } from "@/components/liveroom/phone/roomPost";
import { LiveSpaceCardOverlay, PostCard, type LinkedStream, type PostCardData } from "@/components/post/PostCard";
import { useRead } from "@/components/token/phone/useRead";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";

interface Suggested {
  space: LiveSpaceCardData;
  /** Is this post in the list above it? */
  above?: (postId: string) => boolean;
  viewerUserId?: string | null;
}

function SampleRoom({ space, viewerUserId }: Suggested) {
  const [now] = useState(() => Date.now());
  const post = useMemo(() => {
    const { id, title, backgroundUrl, creator, listenerEstimate } = space;
    return samplePost({ id, title, backgroundUrl, creator, who: creator, beside: null, others: listenerEstimate }, false, null, listenerEstimate, now);
  }, [space, now]);
  return <PostCard post={post} viewerUserId={viewerUserId} />;
}

/** The room, as a post holds one. */
const asLinked = ({ id, title, backgroundUrl, creator, hosts, listenerEstimate, startedAt }: LiveSpaceCardData): LinkedStream => ({
  id,
  title,
  backgroundUrl,
  status: "LIVE",
  recordingUrl: null,
  recordingEnabled: false,
  hosts: [creator, ...hosts.filter((h) => h.id !== creator.id)],
  listenerCount: listenerEstimate,
  startedAt,
});

function RealRoom({ space, above, viewerUserId }: Suggested) {
  const { data } = useRead<{ post?: PostCardData | null }>(`/api/posts/behind?room=${encodeURIComponent(space.id)}`);
  const [gone, setGone] = useState(false);
  if (!data || gone) return null;
  const { post } = data;
  if (post) return above?.(post.id) ? null : <PostCard post={post} viewerUserId={viewerUserId} onDeleted={() => setGone(true)} />;
  return (
    <div className="border-b border-ink-600 px-4 py-3">
      <LiveSpaceCardOverlay phone stream={asLinked(space)} />
    </div>
  );
}

export function PhoneRoomPost(props: Suggested) {
  return isDemoRoomId(props.space.id) ? <SampleRoom {...props} /> : <RealRoom {...props} />;
}
