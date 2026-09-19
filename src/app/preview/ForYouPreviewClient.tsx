"use client";

// For You view of the consolidated /preview route — the REAL AppShell +
// FeedTabs with stub viewer props. The mock post fixture is handed in
// DIRECTLY as `initialForYou` (see the note at the top of page.tsx) so the
// middle column carries real PostCards for layout verification without
// flipping the app-wide NEXT_PUBLIC_DEMO_MODE flag. (Was /foryou-preview
// until the four dev replicas were folded into /preview?view=foryou.)

import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { FeedTabs } from "@/components/feed/FeedTabs";
import { MOCK_FOR_YOU_POSTS } from "@/lib/mock-content";
// DEV_PREVIEW_QCARDS, not PHASE2_DEMO_QCARDS: the app-facing export is now
// DEMO_MODE-gated (empty in this build). This route hard-404s outside
// `next dev`, so it is one of the two places allowed to read the raw rows.
import { DEV_PREVIEW_QCARDS } from "@/components/feed/phase2DemoQCards";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import type { FeedItem } from "@/components/feed/FeedTabs";

// Fixture board columns for the carousel FeedTabs pins above the timeline —
// without them it renders its honest "nothing trending yet" strip on this
// empty beta board. Optional prop; undefined on every production call site.
const PREVIEW_COLUMNS = getMockTerminalColumns("trending");

// FeedTabs takes FeedItem[]; the { kind: "post", post } variant is exactly
// the PostCardData widening the DEMO_MODE seed path already uses. Same order
// that seed uses (quote cue-cards pinned to the top, then the text/media mix)
// so the preview matches what demo mode would show.
const PREVIEW_FEED: FeedItem[] = [
  ...DEV_PREVIEW_QCARDS.map((post) => ({ kind: "post" as const, post })),
  ...MOCK_FOR_YOU_POSTS.map((post) => ({ kind: "post" as const, post })),
];

export function ForYouPreviewClient() {
  return (
    <TerminalModeProvider>
      <AppShell
        username="degen"
        userId="preview-user"
        displayName="Degen"
        avatarUrl={null}
        points={12480}
        viewerBadges={[]}
        linkedAccounts={[]}
      >
        <FeedTabs
          initialForYou={PREVIEW_FEED}
          initialForYouCursor={null}
          railColumns={PREVIEW_COLUMNS}
        />
      </AppShell>
    </TerminalModeProvider>
  );
}
