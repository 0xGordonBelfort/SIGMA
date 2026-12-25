"use client";

// A post on its own address. On a desktop: the post, then the thread with its
// composer. On a phone: the page a tap on the post opens in the timeline
// (components/post/phone/PhonePostPage), standing here in the page's place.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import type { ReplyRestriction } from "@/lib/replyAudience";
import { cn } from "@/lib/utils";
import { CommentThread } from "./CommentThread";

export function PostView({
  post,
  currentUser,
  replies,
  hasMore,
  replyRestriction,
}: {
  post: PostCardData;
  currentUser: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  } | null;
  replies: PostCardData[];
  hasMore: boolean;
  replyRestriction: ReplyRestriction | null;
}) {
  const phone = usePhoneLayout();
  const router = useRouter();
  return (
    <>
      {phone !== true ? (
        <div className={cn("-mx-4", phone === null && "max-lg:hidden")}>
          {/* Sticky header — back arrow + page label.
              top-14 below lg: the document is the scroller there, so `top-0`
              pinned this to viewport y=0 where the opaque z-30 h-14 MobileTopBar
              already sits — the Back arrow became unreachable once scrolled
              (z-index cannot fix it; the bar is a later sibling at a higher z). */}
          <header className="sticky top-14 lg:top-0 z-10 bg-black/90 backdrop-blur border-b border-ink-600 px-3 h-14 flex items-center gap-3">
            <Link
              href="/feed"
              className="h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
              aria-label="Back"
            >
              <ArrowLeft size={18} />
            </Link>
            <h1 className="font-bold text-base">Post</h1>
          </header>

          {/* Main post */}
          <PostCard post={post} viewerUserId={currentUser?.id} />

          {/* Comments section */}
          <CommentThread
            postId={post.id}
            currentUser={currentUser}
            initialComments={replies}
            // The STORED reply total: the thread is block-filtered, so an empty
            // list beside a non-zero total means none can be shown, not none.
            totalReplies={post.counts?.comments}
            initialHasMore={hasMore}
            replyRestriction={replyRestriction}
            authorUsername={post.author.username}
          />
        </div>
      ) : null}
      {phone !== false ? (
        <div className={phone === null ? "lg:hidden" : undefined}>
          <PostCard
            post={post}
            viewerUserId={currentUser?.id}
            page={{
              replies,
              hasMore,
              restriction: replyRestriction,
              onBack: () => (window.history.length > 1 ? router.back() : router.push("/feed")),
            }}
          />
        </div>
      ) : null}
    </>
  );
}
