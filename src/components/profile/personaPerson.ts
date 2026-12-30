// Somebody of the Demo switch's cast as the profile takes a person: the page's two layouts, and
// the drawer anybody's picture opens on a phone (phone/PersonDrawer).

import type { ProfilePerson } from "@/components/profile/phone/types";
import { demoMutualFollowers, demoProfilePortfolio, demoProfileTrading, type DemoProfileIdentity } from "@/lib/profile-demo";

/** A sample person as both layouts of the profile take one. */
export function personaPerson(identity: DemoProfileIdentity, demo: boolean): ProfilePerson {
  const { stats } = identity;
  const { mutualFollowers, mutualCount } = demoMutualFollowers(identity.username, demo);
  return {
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
    sample: true,
  };
}
