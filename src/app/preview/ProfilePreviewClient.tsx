"use client";

// Profile view of the consolidated /preview route — the REAL AppShell +
// ProfileHeader + ProfileTabs on canned data. The owner ⇄ visitor toggle
// remounts the header so both action clusters are reviewable; the carousel +
// banner order and the round-32 tile styling are the real components, not
// mocks. (Was /userprofile-preview until the four dev replicas were folded
// into /preview?view=profile.)

import { useState } from "react";
import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { ProfileHeader } from "@/app/(app)/profile/[username]/ProfileHeader";
import { ProfileTabs } from "@/app/(app)/profile/[username]/ProfileTabs";
// The VALUE comes from the neutral module, never from the "use client" one.
import {
  DEFAULT_PROFILE_TAB,
  type ProfileTab,
} from "@/app/(app)/profile/[username]/profile-tabs";
import { ProfileCalloutsList } from "@/components/profile/ProfileCalloutsList";
import { ProfileHoldings } from "@/components/profile/ProfileHoldings";
import { ProfileLaunches } from "@/components/profile/ProfileLaunches";
import { FullMainBleed } from "@/components/feed/FeedTabs";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { PostCard } from "@/components/post/PostCard";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { buildFakeEndedPosts } from "@/lib/fake-ended-spaces";
// DEV-ONLY raw builders — this route hard-404s outside `next dev`, so it is
// allowed the ungated twin (the phase2DemoQCards DEV_PREVIEW_QCARDS split).
// App routes use the gated `demo*` exports from the same module instead.
import { DEV_PREVIEW_PROFILE } from "@/lib/profile-demo";

// Fixture columns handed straight to the carousel (see the note at the top of
// page.tsx): the preview never flips NEXT_PUBLIC_DEMO_MODE.
const PREVIEW_COLUMNS = getMockTerminalColumns("trending");

// WHOSE PROFILE THE REPLICA SHOWS.
//
// It used to be "@degen" — a handle that appears nowhere else in the app —
// promoting $RIDE / $SIGMA / $MATRX by @solrider / @degenqueen / @neo_trades,
// and followed by @lockedin / @wickpriest / @greenpill. Nine invented people
// and four invented tickers on one screen, none of which the leaderboard, the
// feed, the callout board or the token cards have ever heard of.
//
// It is now @tobimakes: one of the eight canonical personas in
// src/lib/mock-content.ts, rendered from the SAME fixture module the real
// /profile/[username] route falls back to. Every number, community, follower
// and post below therefore matches what the real page shows for that handle.
const PREVIEW_HANDLE = "tobimakes";
const PREVIEW_IDENTITY = DEV_PREVIEW_PROFILE.identity(PREVIEW_HANDLE)!;
const PREVIEW_MUTUALS = DEV_PREVIEW_PROFILE.mutuals(PREVIEW_HANDLE);

const PREVIEW_AUTHOR = {
  id: PREVIEW_IDENTITY.id,
  username: PREVIEW_IDENTITY.username,
  displayName: PREVIEW_IDENTITY.displayName,
  avatarUrl: PREVIEW_IDENTITY.avatarUrl,
  badges: PREVIEW_IDENTITY.badges,
};

const PREVIEW_POSTS = [
  ...DEV_PREVIEW_PROFILE.posts(PREVIEW_AUTHOR, "posts"),
  ...buildFakeEndedPosts(PREVIEW_AUTHOR),
];
const PREVIEW_CALLOUTS = DEV_PREVIEW_PROFILE.callouts(PREVIEW_HANDLE);
const PREVIEW_HOLDINGS = DEV_PREVIEW_PROFILE.holdings(PREVIEW_HANDLE);
const PREVIEW_CLOSED = DEV_PREVIEW_PROFILE.closedPositions(PREVIEW_HANDLE);
// LAUNCHES — @tobimakes has launched nothing, and launches are attributed by
// the launch's OWN creator field, so their tab correctly renders the empty
// line. The populated state still has to be reviewable somewhere, so the
// replica reads a handle that IS a creator in the fixture. Same preview-only
// exception (and the same reason) as the wallet literal above: no real
// surface can attribute @wifgang's token to anybody else, because every
// other call site passes the profile's own handle.
const PREVIEW_LAUNCHES = DEV_PREVIEW_PROFILE.launches("wifgang");

const STUB_USER = {
  ...PREVIEW_IDENTITY,
  ...PREVIEW_IDENTITY.stats,
  // WALLET — kept as an explicit preview-only literal (the fixture module
  // returns null for every persona wallet on purpose, so no real surface can
  // ever print an invented address). This route hard-404s outside `next dev`
  // and the wallet dropdown has to stay reviewable somewhere, so the address
  // lives here and only here.
  walletAddress: "B25fGxk9qXvR3mWpL8dTzY4hNc6aE7uJsKQfCgD1MoAB",
  bitcoinAddress: null,
  ethereumAddress: null,
  dogecoinAddress: null,
  viewerFollows: true,
  notifyOn: "POSTS" as const,
  mutualFollowers: PREVIEW_MUTUALS.mutualFollowers,
  mutualCount: PREVIEW_MUTUALS.mutualCount,
  // No X link for the preview persona — the X tile shows its "connect"
  // state in owner mode and nothing in visitor mode, same as a real user
  // who has never linked.
  xHandle: null,
  // The header's portfolio box and its two trading figures, from the same
  // raw builders the real route's fallback uses — so the replica's book
  // agrees with the Holdings tab beside it, exactly as the real page's does.
  portfolio: DEV_PREVIEW_PROFILE.portfolio(PREVIEW_HANDLE),
  trading: DEV_PREVIEW_PROFILE.trading(PREVIEW_HANDLE),
};

export function ProfilePreviewClient() {
  const [owner, setOwner] = useState(false);
  // Round 37 (item 3): the replica's tabs switch client state so all
  // five bodies are reviewable without the server round-trip.
  const [tab, setTab] = useState<ProfileTab>(DEFAULT_PROFILE_TAB);
  return (
    <TerminalModeProvider>
      <AppShell
        username={PREVIEW_IDENTITY.username}
        userId={PREVIEW_IDENTITY.id}
        displayName={PREVIEW_IDENTITY.displayName ?? PREVIEW_IDENTITY.username}
        avatarUrl={PREVIEW_IDENTITY.avatarUrl}
        points={PREVIEW_IDENTITY.stats.points}
        viewerBadges={PREVIEW_IDENTITY.badges}
        linkedAccounts={[]}
      >
        {/* Round 33 (item 1): FIXED PANES — mirrors the real profile
            page byte-for-byte: pinned carousel up top, then the ONLY
            scrolling region (banner + identity + tabs) below it. */}
        <div className="-mx-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
          <div className="lg:shrink-0">
            <FullMainBleed>
              <PageRailAlternator columns={PREVIEW_COLUMNS} />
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
              <ProfileTabs
                username={PREVIEW_IDENTITY.username}
                active={tab}
                onSelect={setTab}
              />
              {tab === "callouts" ? (
                // Derived from THE CALL LEDGER in mock-content.ts — the same
                // rows the token's callout header and the callout board read.
                <ProfileCalloutsList rows={PREVIEW_CALLOUTS} />
              ) : tab === "positions" ? (
                // The live book: open rows only.
                <ProfileHoldings rows={PREVIEW_HOLDINGS} />
              ) : tab === "holdings" ? (
                // The archive: the same open rows plus the closed ones.
                <ProfileHoldings
                  rows={PREVIEW_HOLDINGS}
                  closedRows={PREVIEW_CLOSED}
                />
              ) : tab === "launches" ? (
                <ProfileLaunches
                  rows={PREVIEW_LAUNCHES}
                  username={PREVIEW_IDENTITY.username}
                />
              ) : (
                // Posts renders REAL PostCards from the same builder the real
                // route's fallback uses.
                <div data-testid={`profile-${tab}-list`}>
                  {PREVIEW_POSTS.map((p, i) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      viewerUserId={owner ? PREVIEW_IDENTITY.id : "preview-visitor"}
                      pinnedHeader={tab === "posts" && i === 0}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Owner ⇄ visitor toggle — preview-only chrome. Kept from the old
            /userprofile-preview route; the cross-links to the other three
            replicas are gone, replaced by the /preview view switcher. */}
        <button
          type="button"
          onClick={() => setOwner((v) => !v)}
          className="fixed bottom-16 right-6 z-[200] rounded-lg border border-white/15 bg-ink-800 px-3 py-2 text-[12px] font-bold text-white shadow-2xl hover:bg-ink-700 transition"
        >
          Viewing as: {owner ? "Owner" : "Visitor"} — switch
        </button>
      </AppShell>
    </TerminalModeProvider>
  );
}
