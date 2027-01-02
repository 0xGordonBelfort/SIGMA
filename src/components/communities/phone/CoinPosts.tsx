"use client";

// What people have posted about a coin, newest first: the desktop's own read (../TokenProfileTabs).

import { useCallback, useState } from "react";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import t from "@/components/profile/phone/lists.module.css";
import { WaitRows } from "@/components/profile/phone/Row";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import type { PostThesis } from "@/lib/thesis/tokenTheses";
import type { CoinOf, Me } from "./rules";
import { useMadeLists } from "./useMadeLists";

export function CoinPosts({ coin, me }: { coin: CoinOf; me: Me | null }) {
  const made = useMadeLists(coin);
  const read = useRead<{ posts?: PostCardData[] }>(coin.made ? null : `/api/posts?launchMint=${encodeURIComponent(coin.mint)}&limit=30`);
  const [gone, setGone] = useState<readonly string[]>([]);
  const drop = useCallback((id: string) => setGone((was) => [...was, id]), []);
  const all: readonly { post: PostCardData; sample?: PostThesis }[] | undefined = coin.made ? made?.posts : read.data?.posts?.map((post) => ({ post }));
  if (!all) {
    if (!coin.made && !read.loading) return <ReadAgain onAgain={read.reload} />;
    return (
      <div className={t.narrow}>
        <WaitRows />
      </div>
    );
  }
  const posts = all.filter((p) => !gone.includes(p.post.id));
  if (posts.length === 0) return <EmptyList words={`No posts about $${coin.ticker} yet`} />;
  return (
    <div className={t.posts}>
      {posts.map((p) => (
        <PostCard key={p.post.id} post={p.post} sample={p.sample} viewerUserId={me?.id ?? null} onDeleted={drop} />
      ))}
    </div>
  );
}
