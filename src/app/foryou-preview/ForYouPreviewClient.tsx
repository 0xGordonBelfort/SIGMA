"use client";

// Client shell for /foryou-preview — the REAL AppShell + FeedTabs with stub
// viewer props (the TrenchesPreviewClient convention). DEMO_MODE pads the
// empty initial feed with the mock fixture, so the middle column carries
// real PostCards for layout verification.

import Link from "next/link";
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

        {/* Preview-only chrome: client-side hop to the profile replica —
            exercises the round-33 auto-retract-on-navigation rule. */}
        <Link
          href="/userprofile-preview"
          className="fixed bottom-16 right-6 z-[200] rounded-lg border border-white/15 bg-ink-800 px-3 py-2 text-[12px] font-bold text-white shadow-2xl hover:bg-ink-700 transition"
        >
          → Profile preview
        </Link>
      </AppShell>
    </TerminalModeProvider>
  );
}
