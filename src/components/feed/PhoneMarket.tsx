"use client";

// A thesis market the phone's timeline suggests: the post its thesis is in, as every thesis
// there is drawn. Founder, 2026-12-25: "the timeline thesis and token look via posts look like
// number 3 (all of them look this way)". Nothing stands there while it is read, where the
// reader may not see it, or where the list above has it already.

import { useState } from "react";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import { useRead } from "@/components/token/phone/useRead";

export function PhoneMarket({ id, above, viewerUserId }: { id: string; above?: (postId: string) => boolean; viewerUserId?: string | null }) {
  const post = useRead<{ post?: PostCardData | null }>(`/api/posts/behind?market=${encodeURIComponent(id)}`).data?.post;
  const [gone, setGone] = useState(false);
  if (!post || gone || above?.(post.id)) return null;
  return <PostCard post={post} viewerUserId={viewerUserId} onDeleted={() => setGone(true)} />;
}
