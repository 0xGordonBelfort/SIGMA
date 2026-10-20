// DemoPersonaProfile — demo-switch-only profile page for one of the eight
// canonical personas (@tobimakes, @shippingdaily, @kirawave, @junodelta,
// @ariascout, @ashbuilds, @ronanmint, @leofounder).
//
// WHY IT EXISTS. Those eight are the cast of every populated surface in the
// app — the points leaderboard, the callout board, the feed, the clips, the
// live rail — but they are DATA, not accounts: this database is frozen and
// none of them has a User row. So /profile/<persona> hit notFound(), and
// every leaderboard row had to be rendered as a dead, non-linking row
// (see isDemoCohortHandle in src/lib/mock-content.ts) to keep a 404 off the
// screen. This component is the profile those rows can now point at.
//
// It mounts the REAL components — the same PageRailAlternator, ProfileHeader,
// ProfileTabs, PostCard and ProfileCalloutsList the database-backed page
// renders, in the same order and the same wrappers — on fixture data from
// src/lib/profile-demo.ts. It is not a second design.
//
// GATING. The only call site is the `!user` branch of
// src/app/(app)/profile/[username]/page.tsx, which reaches for
// demoPersonaProfile(handle, demo) (null unless the viewer's demo switch is
// on) and falls through to notFound() when that returns null. With the switch
// off this file renders nowhere and a persona handle 404s like any unknown
// one. `demo` still reaches every fixture call below, so nothing here can
// render fixture rows on its own say-so.
//
// Nothing here is writable: the persona has no User row, so Follow, DM and
// Subscribe all fail against the real endpoints exactly as they would for
// any nonexistent account. That is deliberate — the alternative is faking
// writes.

import { ProfileHeader } from "@/app/(app)/profile/[username]/ProfileHeader";
import {
  ProfileTabs,
  type ProfileTab,
} from "@/app/(app)/profile/[username]/ProfileTabs";
import { ProfileCalloutsList } from "@/components/profile/ProfileCalloutsList";
import { ProfileHoldings } from "@/components/profile/ProfileHoldings";
import { ProfileLaunches } from "@/components/profile/ProfileLaunches";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { FullMainBleed } from "@/components/feed/FeedTabs";
import { PostCard } from "@/components/post/PostCard";
import { buildFakeEndedPosts } from "@/lib/fake-ended-spaces";
import {
  demoMutualFollowers,
  demoProfileCallouts,
  demoProfileClosedPositions,
  demoProfileHoldings,
  demoProfileLaunches,
  demoProfilePortfolio,
  demoProfilePosts,
  demoProfileTrading,
  type DemoProfileIdentity,
} from "@/lib/profile-demo";

export function DemoPersonaProfile({
  identity,
  tab,
  viewerUserId,
  demo,
}: {
  identity: DemoProfileIdentity;
  tab: ProfileTab;
  viewerUserId?: string | null;
  /** The VIEWER's demo switch (getDemoMode() on the page), not the build
   *  flag. Passed to every fixture below. */
  demo: boolean;
}) {
  const { stats } = identity;
  const { mutualFollowers, mutualCount } = demoMutualFollowers(
    identity.username,
    demo
  );

  const author = {
    id: identity.id,
    username: identity.username,
    displayName: identity.displayName,
    avatarUrl: identity.avatarUrl,
    badges: identity.badges,
  };

  // Ended + recorded spaces, so the green "Clip" button is exercisable on
  // this profile exactly as it is on a real user's. Posts tab only, same
  // as the database-backed page — and, like it, only with the viewer's
  // switch ON: each post is nothing but a `__fake_ended_*` space embed,
  // which PostCard drops with the switch off, leaving a blank shell.
  const endedPosts =
    tab === "posts" && demo ? buildFakeEndedPosts(author) : [];
  const posts = tab === "posts" ? demoProfilePosts(author, "posts", demo) : [];

  // The newest post doubles as the pinned one, so the "Pinned post" header
  // is on screen without inventing a second copy of a card.
  const [pinned, ...rest] = tab === "posts" ? posts : [];
  const timeline =
    tab === "posts" ? [...rest, ...endedPosts] : posts;

  return (
    // Same shell as src/app/(app)/profile/[username]/page.tsx: pinned
    // carousel, then one internal scroll region.
    <div className="-mx-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      <div className="lg:shrink-0">
        <FullMainBleed>
          <PageRailAlternator />
        </FullMainBleed>
      </div>

      <div
        data-testid="profile-scroll-region"
        className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto no-scrollbar"
        style={{ scrollbarWidth: "none" }}
      >
        <ProfileHeader
          user={{
            id: identity.id,
            username: identity.username,
            displayName: identity.displayName,
            bio: identity.bio,
            websiteUrl: identity.websiteUrl,
            avatarUrl: identity.avatarUrl,
            bannerUrl: identity.bannerUrl,
            // Null on purpose — a persona has no wallet on file, so the
            // WalletMenu renders nothing rather than an invented address.
            walletAddress: identity.walletAddress,
            bitcoinAddress: identity.bitcoinAddress,
            ethereumAddress: identity.ethereumAddress,
            dogecoinAddress: identity.dogecoinAddress,
            createdAt: identity.createdAt,
            referralCount: stats.referralCount,
            streamCount: stats.streamCount,
            postCount: stats.postCount,
            subscriberCount: stats.subscriberCount,
            badges: identity.badges,
            followersCount: stats.followersCount,
            followingCount: stats.followingCount,
            viewerFollows: false,
            notifyOn: "NONE",
            mutualFollowers,
            mutualCount,
            points: stats.points,
            communities: identity.communities,
            // Personas have no X account on file; null keeps the X tile
            // hidden rather than inventing a handle.
            xHandle: null,
            portfolio: demoProfilePortfolio(identity.username, demo),
            trading: demoProfileTrading(identity.username, demo),
          }}
          isOwner={false}
        />

        <div
          id="posts"
          className="border-t border-ink-600 mt-4 scroll-mt-16 overflow-x-hidden"
        >
          <ProfileTabs username={identity.username} active={tab} />

          {tab === "callouts" && (
            <ProfileCalloutsList
              rows={demoProfileCallouts(identity.username, demo)}
            />
          )}
          {/* Positions — the live book. Holdings — the same rows plus the
              closed archive. Launches — what this persona created. Same
              bodies the database-backed page renders. */}
          {tab === "positions" && (
            <ProfileHoldings rows={demoProfileHoldings(identity.username, demo)} />
          )}
          {tab === "holdings" && (
            <ProfileHoldings
              rows={demoProfileHoldings(identity.username, demo)}
              closedRows={demoProfileClosedPositions(identity.username, demo)}
            />
          )}
          {tab === "launches" && (
            <ProfileLaunches
              rows={demoProfileLaunches(identity.username, demo)}
              username={identity.username}
            />
          )}

          {tab === "posts" && pinned && (
            <PostCard
              key={`pinned-${pinned.id}`}
              post={pinned}
              viewerUserId={viewerUserId}
              pinnedHeader
            />
          )}
          {timeline.map((p) => (
            <PostCard key={p.id} post={p} viewerUserId={viewerUserId} />
          ))}
        </div>
      </div>
    </div>
  );
}
