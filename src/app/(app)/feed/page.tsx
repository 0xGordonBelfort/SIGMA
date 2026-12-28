// For-You feed: server-renders the FIRST ranked page (materialized
// scores + per-viewer boosts + discovery injection) through the same
// builder the /api/posts route uses, so SSR and client pagination
// serve identical item shapes. Following + Clips populate lazily on
// tab switch inside FeedTabs.
import { getCurrentUser } from "@/lib/auth";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import { getDemoMode } from "@/lib/demoModeServer";
import { buildForYouPage } from "@/lib/feed/scoring";
import { FeedTabs } from "@/components/feed/FeedTabs";
import { homeTabOf } from "@/components/nav/dexView";
import { grantsPaid, isGrantEligible } from "@/lib/grants";
import { getConnectedAppsState } from "@/lib/connected-apps/state";
import { TourEntry } from "@/components/tour/TourEntry";
import { SignupGrantRetry } from "@/components/rewards/SignupGrantRetry";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function FeedPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  const me = await getCurrentUser();
  // The welcome grants (founder, 2026-12-20): which of them an eligible
  // account still has to receive. Started before the feed query so it adds
  // no wait; a failed read shows neither the tour toast nor the retry.
  const grantsP =
    me && isGrantEligible(me)
      ? grantsPaid(me.id).catch(() => null)
      : Promise.resolve(null);
  // The tour's Connected apps slide (founder, 2026-12-21): read only for an
  // account the tour will show to, chained on the grants read so it also
  // runs beside the feed query. It never throws; null shows the slide locked.
  const connectP = grantsP
    .then((g) => (g && !g.tour && me ? getConnectedAppsState(me) : null))
    .catch(() => null);
  const { items, nextCursor } = await buildForYouPage({
    viewer: me,
    page: 0,
    limit: PAGE_SIZE,
    // The viewer's demo switch: gates the discovery rail's fixture spaces.
    demo: await getDemoMode(),
  });
  const grants = await grantsP;
  const connect = await connectP;

  return (
    // lg:contents — round 33 (item 1): on desktop this wrapper melts away
    // so FeedTabs joins AppShell's fixed-panes height chain directly (the
    // carousel pins; the feed scrolls in its own internal region).
    <div className="lg:contents">
      {/* The optional tour's way in (its toast), until the tour grant is paid. */}
      {grants && !grants.tour && <TourEntry connect={connect} />}
      <FeedTabs
        initialForYou={items}
        initialForYouCursor={nextCursor}
        viewerUserId={me?.id}
        // What the phone homepage's Max AI orb opens: the conversation for an
        // account the server unlocks, the MAXX AI offer for everyone else.
        // Asked here, on the server, by the rule the Connected Apps slide uses.
        maxAiUnlocked={(await getMaxAiAccess(me)).unlocked}
        opensOn={homeTabOf(tab)}
      />
      {/* The signup award's write failed on /welcome: ask again, silently. */}
      {grants && !grants.signup && <SignupGrantRetry />}
    </div>
  );
}
