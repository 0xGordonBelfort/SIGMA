// For-You feed: server-renders the FIRST ranked page (materialized
// scores + per-viewer boosts + discovery injection) through the same
// builder the /api/posts route uses, so SSR and client pagination
// serve identical item shapes. Following + Clips populate lazily on
// tab switch inside FeedTabs.
import { getCurrentUser } from "@/lib/auth";
import { buildForYouPage } from "@/lib/feed/scoring";
import { FeedTabs } from "@/components/feed/FeedTabs";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function FeedPage() {
  const me = await getCurrentUser();
  const { items, nextCursor } = await buildForYouPage({
    viewer: me,
    page: 0,
    limit: PAGE_SIZE,
  });

  return (
    <div>
      <FeedTabs
        initialForYou={items}
        initialForYouCursor={nextCursor}
        viewerUserId={me?.id}
      />
    </div>
  );
}
