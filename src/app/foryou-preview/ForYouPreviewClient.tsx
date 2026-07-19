"use client";

// Client shell for /foryou-preview — the REAL AppShell + FeedTabs with stub
// viewer props (the TrenchesPreviewClient convention). DEMO_MODE pads the
// empty initial feed with the mock fixture, so the middle column carries
// real PostCards for layout verification.

import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { FeedTabs } from "@/components/feed/FeedTabs";

export function ForYouPreviewClient() {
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
        <FeedTabs initialForYou={[]} initialForYouCursor={null} />
      </AppShell>
    </TerminalModeProvider>
  );
}
