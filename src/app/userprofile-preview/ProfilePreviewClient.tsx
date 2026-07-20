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
import {
  ProfileTabs,
  type ProfileTab,
} from "@/app/(app)/profile/[username]/ProfileTabs";
import {
  ProfileCalloutsList,
  type ProfileCalloutRow,
} from "@/components/profile/ProfileCalloutsList";
import { ProfileHoldings } from "@/components/profile/ProfileHoldings";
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
  // Round 38 (item 1): v2 cards carry the creator's blue @handle + their
  // canonical badges (Δ team seats through the shared DeltaGlyph).
  communities: [
    {
      mint: "So1aRideVault1111111111111111111111111111",
      name: "Solana Riders",
      imageUrl: null,
      ticker: "RIDE",
      memberCount: 12840,
      creatorHandle: "solrider",
      creatorBadges: [
        { kind: "DELTA" as const, orgSlug: "delta-labs", orgName: "Delta Labs", badgeUrl: null },
      ],
    },
    {
      mint: "SigmaDegen222222222222222222222222222222222",
      name: "Sigma Degens",
      imageUrl: null,
      ticker: "SIGMA",
      memberCount: 3120,
      creatorHandle: "degenqueen",
      creatorBadges: [
        { kind: "FOUNDER" as const, orgSlug: "founder", orgName: "Sigma Founder", badgeUrl: null, goldCheck: true },
      ],
    },
    {
      mint: "MatrixGreen3333333333333333333333333333333",
      name: "Matrix Green",
      imageUrl: null,
      ticker: "MATRX",
      memberCount: 874,
      creatorHandle: "neo_trades",
    },
    {
      mint: "TrenchLords444444444444444444444444444444444",
      name: "Trench Lords",
      imageUrl: null,
      ticker: "TRNCH",
      memberCount: 5480,
      creatorHandle: "trenchlord",
      creatorBadges: [
        { kind: "DELTA" as const, orgSlug: "trench-labs", orgName: "Trench Labs", badgeUrl: null },
      ],
    },
  ],
};

// Demo callout rows for the replica (the real page queries the Callout
// model — see profile/[username]/page.tsx).
const DEMO_CALLOUTS: ProfileCalloutRow[] = [
  { id: "c1", subjectName: "$GRIND", subjectKind: "TOKEN", calledAtMarketCapUsd: 2_400_000, lastMultipleAwarded: 5, status: "OPEN", createdAt: "2026-07-14T10:00:00.000Z" },
  { id: "c2", subjectName: "Will BTC clear $150K by Q3?", subjectKind: "MARKET", calledAtMarketCapUsd: 0, lastMultipleAwarded: 1, status: "OPEN", createdAt: "2026-07-12T18:30:00.000Z" },
  { id: "c3", subjectName: "$WOJAK", subjectKind: "TOKEN", calledAtMarketCapUsd: 850_000, lastMultipleAwarded: 12, status: "RESOLVED", createdAt: "2026-06-28T09:15:00.000Z" },
];

export function ProfilePreviewClient() {
  const [owner, setOwner] = useState(false);
  // Round 37 (item 3): the replica's tabs switch client state so all
  // five bodies are reviewable without the server round-trip.
  const [tab, setTab] = useState<ProfileTab>("posts");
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
              <ProfileTabs username="degen" active={tab} onSelect={setTab} />
              {tab === "callouts" ? (
                // DEMO rows — the real page reads the Callout model.
                <ProfileCalloutsList rows={DEMO_CALLOUTS} />
              ) : tab === "holdings" ? (
                // ProfileHoldings self-labels its demo data.
                <ProfileHoldings />
              ) : tab === "media" ? (
                <div className="grid grid-cols-3 gap-1 px-4 py-4" data-testid="profile-media-grid">
                  {["from-green-500/30 to-emerald-800/40", "from-sky-500/30 to-blue-800/40", "from-violet-500/30 to-purple-800/40", "from-amber-500/30 to-orange-800/40", "from-rose-500/30 to-red-800/40", "from-teal-500/30 to-cyan-800/40"].map((g, i) => (
                    <div
                      key={i}
                      className={`aspect-square rounded-xl bg-gradient-to-br ${g} ring-1 ring-inset ring-white/10`}
                      aria-label={`Demo media tile ${i + 1}`}
                    />
                  ))}
                </div>
              ) : (
                <div className="px-6 py-16 text-center text-ink-400">
                  {tab === "posts"
                    ? "No posts in the preview — header/tab styling review only."
                    : "No replies in the preview."}
                </div>
              )}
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
