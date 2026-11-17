import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { UserList } from "@/components/users/UserList";

export default async function FollowingPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username: rawUsername } = await params;
  // Usernames are stored lowercase (same normalization the profile page
  // applies) — without it /profile/JohnDoe/following 404s on the API lookup.
  const username = rawUsername.toLowerCase();
  return (
    <div className="-mx-4">
      {/* top-14 below lg: the document is the scroller there, so `top-0`
          pinned this under the opaque z-30 h-14 MobileTopBar and the Back
          arrow became unreachable once scrolled. */}
      <header className="px-3 h-14 border-b border-ink-600 flex items-center gap-3 sticky top-14 lg:top-0 bg-black/90 backdrop-blur z-10">
        <Link
          href={`/profile/${username}`}
          className="h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="font-bold leading-tight">Following</h1>
          <div className="text-xs text-ink-400">@{username}</div>
        </div>
      </header>
      {/* mx-4 cancels UserList's own page-variant -mx-4 bleed: this
          wrapper already bleeds by -mx-4, and a second one pushed every row
          16px past both edges of the viewport at 390. */}
      <div className="mx-4">
        <UserList
          endpoint={`/api/users/${username}/following`}
          emptyText="Not following anyone yet."
        />
      </div>
    </div>
  );
}
