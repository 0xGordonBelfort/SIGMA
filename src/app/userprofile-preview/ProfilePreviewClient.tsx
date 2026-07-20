"use client";

// Client shell for /profile-preview — the REAL AppShell + ProfileHeader +
// ProfileTabs on canned data (the ForYouPreviewClient convention). The
// owner ⇄ visitor toggle remounts the header so both action clusters are
// reviewable; the carousel + banner order and the round-32 tile styling
// are the real components, not mocks.

import { useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { ProfileHeader } from "@/app/(app)/profile/[username]/ProfileHeader";
import { ProfileTabs } from "@/app/(app)/profile/[username]/ProfileTabs";
import { FullMainBleed } from "@/components/feed/FeedTabs";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";

const STUB_USER = {
  id: "preview-user",
  username: "degen",
  displayName: "Degen",
  bio: "Full-time trench dweller. Building on Sigma — cue cards, live rooms and the occasional rug survivor story.",
  websiteUrl: "https://sigma.xyz",
  avatarUrl: null,
  bannerUrl: null,
  embeddedWalletAddress: "B25fGxk9qXvR3mWpL8dTzY4hNc6aE7uJsKQfCgD1MoAB",
  walletAddress: "B25fGxk9qXvR3mWpL8dTzY4hNc6aE7uJsKQfCgD1MoAB",
  bitcoinAddress: null,
  ethereumAddress: null,
  dogecoinAddress: null,
  createdAt: "2025-11-02T12:00:00.000Z",
  referralCount: 42,
  streamCount: 7,
  postCount: 318,
  badges: [],
  followersCount: 12840,
  followingCount: 512,
  viewerFollows: true,
  notifyOn: "POSTS" as const,
  mutualFollowers: [],
  mutualCount: 0,
  points: 12480,
  communities: [
    { mint: "So1aRideVault1111111111111111111111111111", name: "Solana Riders", imageUrl: null, ticker: "RIDE", memberCount: 12840 },
    { mint: "SigmaDegen222222222222222222222222222222222", name: "Sigma Degens", imageUrl: null, ticker: "SIGMA", memberCount: 3120 },
  ],
};

export function ProfilePreviewClient() {
  const [owner, setOwner] = useState(false);
  return (
    <TerminalModeProvider>
      <AppShell
        username="degen"
        userId="preview-user"
        displayName="Degen"
        avatarUrl={null}
        points={0}
        viewerBadges={[]}
        linkedAccounts={[]}
      >
        {/* Round 33 (item 1): FIXED PANES — mirrors the real profile
            page byte-for-byte: pinned carousel up top, then the ONLY
            scrolling region (banner + identity + tabs) below it. */}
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
              key={owner ? "owner" : "visitor"}
              user={STUB_USER}
              isOwner={owner}
            />
            <div className="border-t border-ink-600 mt-4 overflow-x-hidden">
              <ProfileTabs username="degen" active="posts" />
              <div className="px-6 py-16 text-center text-ink-400">
                No posts in the preview — header/tab styling review only.
              </div>
            </div>
          </div>
        </div>

        {/* Owner ⇄ visitor toggle — preview-only chrome. */}
        <button
          type="button"
          onClick={() => setOwner((v) => !v)}
          className="fixed bottom-16 right-6 z-[200] rounded-lg border border-white/15 bg-ink-800 px-3 py-2 text-[12px] font-bold text-white shadow-2xl hover:bg-ink-700 transition"
        >
          Viewing as: {owner ? "Owner" : "Visitor"} — switch
        </button>

        {/* Preview-only chrome: client-side hop to the For You replica —
            exercises the round-33 auto-retract-on-navigation rule. */}
        <Link
          href="/foryou-preview"
          className="fixed bottom-28 right-6 z-[200] rounded-lg border border-white/15 bg-ink-800 px-3 py-2 text-[12px] font-bold text-white shadow-2xl hover:bg-ink-700 transition"
        >
          → For You preview
        </Link>
      </AppShell>
    </TerminalModeProvider>
  );
}
