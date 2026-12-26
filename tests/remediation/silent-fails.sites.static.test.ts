// Failures that are shown (M4): the rest of the swallowed catches.
//
// Every `.catch(() => {})` and `catch {}` under src/components and
// src/features was read and sorted into one of two kinds:
//
//   a press whose failure was invisible   the failure is now shown with what
//                                         the component already had (its own
//                                         note, or the house toast), and an
//                                         optimistic change that was not saved
//                                         is undone;
//   background or best-effort work        the behaviour is unchanged, and the
//                                         braces say why swallowing is right.
//
// The first kind is pinned below, one check per press, read from the code as
// it compiles (comments stripped, so prose cannot satisfy a check). One press
// of that kind is run instead of read: the vault's Share, in
// silent-fails.vault-share.test.ts. The second kind is held by the last check:
// in the files this pass went through, a catch that swallows says why.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as ts from "typescript";

const transpiled = new Map<string, string>();
/** A component's code with its comments gone (JSX kept as written). */
function code(file: string): string {
  let out = transpiled.get(file);
  if (out === undefined) {
    out = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.Preserve,
        removeComments: true,
      },
    }).outputText;
    transpiled.set(file, out);
  }
  return out;
}
/** `source` from `marker` on, for `length` characters. */
function from(source: string, marker: string, length: number): string {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `expected to find ${marker}`);
  return source.slice(at, at + length);
}

test("trade view share: \"Link copied\" is said only when the copy landed", () => {
  const share = from(code("src/components/launchpad/tradeViewV2/TradeViewV2.tsx"), "function handleShare()", 900);
  assert.match(share, /const copy = navigator\.clipboard\?\.writeText\(url\);/);
  assert.match(share, /if \(!copy\) \{\s*flashItemToast\("Couldn't copy the link\."\);\s*return;\s*\}/, "no clipboard is a failed copy");
  assert.match(
    share,
    /copy\.then\(\(\) => flashItemToast\("Link copied"\), \(\) => flashItemToast\("Couldn't copy the link\."\)\);/,
    "success and failure each say their own sentence"
  );
  assert.equal(share.split('"Link copied"').length - 1, 1, "and nowhere else");
});

test("copy buttons with a check mark: a copy that did not land is said", () => {
  const panel = code("src/components/chat/RoomLeaderboardPanel.tsx");
  assert.match(panel, /onCopyFailed=\{\(\) => showToast\("Couldn't copy — clipboard blocked\."\)\}/, "in the panel's own toast");
  assert.match(from(panel, "function DevWalletBubble(", 1900), /\.writeText\(devWallet\.contractAddress\)\s*\.then\(\(\) => \{[\s\S]*?\}\)\s*\.catch\(onCopyFailed\);/);
  const agent = code("src/components/launchpad/AgentDashboardModal.tsx");
  assert.match(
    agent,
    /\?\.writeText\(data\.depositAddress\)\s*\.then\(\(\) => \{[\s\S]*?\}\)\s*\.catch\(\(\) => toast\("Couldn't copy — clipboard blocked\."\)\);/
  );
});

test("prediction market share: a link that was not copied is said", () => {
  const modal = from(code("src/components/prediction-markets/ExpandedMarketModal.tsx"), "function handleShare()", 900);
  assert.match(modal, /\.then\(\(\) => flashFor\("Share link copied"\)\)\s*\.catch\(\(\) => flashFor\("Couldn't copy the link"\)\);/);
  const row = code("src/components/prediction-markets/MarketEngagementRow.tsx");
  assert.match(row, /const copyFailed = \(\) => setCallNotice\(\{ tone: "cooldown", text: "Couldn't copy the link\." \}\);/, "in the row's own notice");
  assert.equal(row.split("navigator.clipboard.writeText(url).catch(copyFailed);").length - 1, 2, "from Share and from Copy link");
});

test("live room: a cancel that got no answer is said, like a refusal", () => {
  const room = code("src/components/liveroom/NewLiveRoomPreview.tsx");
  const cancel = from(room, 'ownSpeakPending.current = "cancel";', 1200);
  assert.match(cancel, /sayBolt\(stageErrorCopy\(json\?\.error, "Couldn't cancel your request\."\)\);/);
  assert.match(cancel, /\.catch\(\(\) => sayBolt\("Couldn't cancel your request\."\)\)\s*\.finally\(\(\) => \{/);
  // The read that follows is what shows whether the request still stands.
  assert.match(from(cancel, ".finally(() => {", 260), /invalidateHydrates\(\);\s*void hydrateStage\(\);/);
});

test("live room: a remove-from-stage that got no answer puts them back and reads the roster again", () => {
  const room = code("src/components/liveroom/NewLiveRoomPreview.tsx");
  const remove = from(room, "const removeFromStage = (userId) => {", 1900);
  assert.match(remove, /const at = stage\.findIndex\(\(p\) => p\.host\.userId === userId\);\s*const removed = at >= 0 \? stage\[at\] : null;/);
  const noAnswer = from(remove, ".catch(() => {", 520);
  // Only the person removed goes back, and only if a read has not already restored them.
  assert.match(noAnswer, /if \(removed\) \{\s*setStage\(\(prev\) => \{\s*if \(prev\.some\(\(p\) => p\.host\.userId === userId\)\)\s*return prev;/);
  assert.match(noAnswer, /next\.splice\(Math\.min\(at, next\.length\), 0, removed\);\s*return next;/);
  assert.match(noAnswer, /invalidateHydrates\(\);\s*void hydrateStage\(\);\s*\}\);/);
});

// The files this pass went through. One that has since been removed or
// renamed has nothing left to check.
const READ_THROUGH = [
  "src/components/auctions/BidModal.tsx",
  "src/components/auctions/CreateAuctionModal.tsx",
  "src/components/bagwork/PostBountyModal.tsx",
  "src/components/chat/RoomLeaderboardPanel.tsx",
  "src/components/collections/DiamondsMarketplaceLanding.tsx",
  "src/components/communities/TokenProfileTabs.tsx",
  "src/components/creator-subs/CreatorSubscribeButton.tsx",
  "src/components/creator-subs/CreatorSubscribeModal.tsx",
  "src/components/cuecards/useCardEngagement.tsx",
  "src/components/diamonds/DiamondVault.tsx",
  "src/components/diamonds/DiamondsView.tsx",
  "src/components/feed/LiveSpacesGrid.tsx",
  "src/components/launchpad/AgentDashboardModal.tsx",
  "src/components/launchpad/LaunchDetailModal.tsx",
  "src/components/launchpad/LaunchpadPageLayout.tsx",
  "src/components/launchpad/TerminalTokenRow.tsx",
  "src/components/launchpad/tradeViewV2/TradeViewV2.tsx",
  "src/components/liveroom/NewLiveRoomPreview.tsx",
  "src/components/liveroom/RoomMicBridge.tsx",
  "src/components/messages/ConversationList.tsx",
  "src/components/messages/ConversationThread.tsx",
  "src/components/onboarding/FollowFounderBanner.tsx",
  "src/components/org/BadgesModal.tsx",
  "src/components/org/matrixPayment.ts",
  "src/components/org/useMatrixPlan.ts",
  "src/components/post/ClipViewerModal.tsx",
  "src/components/post/CreateClipModal.tsx",
  "src/components/post/CreatePostModal.tsx",
  "src/components/post/HostCameraPreview.tsx",
  "src/components/prediction-markets/ExpandedMarketModal.tsx",
  "src/components/prediction-markets/MarketChatAccess.tsx",
  "src/components/prediction-markets/MarketEngagementRow.tsx",
  "src/components/stream/SuperChatComposer.tsx",
  "src/components/stream/SuperChatsPanel.tsx",
  "src/components/streams/HlsVideo.tsx",
  "src/components/streams/HoverPlayVideo.tsx",
  "src/components/streams/NewStreamComposer.tsx",
  "src/components/wallet/PanelMembershipTab.tsx",
  "src/components/wallet/WalletIdentityHeader.tsx",
  "src/features/max-ai/macro/predictionBoard.ts",
] as const;
const SWALLOWS_WITHOUT_A_WORD = /\.catch\(\(\) => \{\}\)|catch \{\s*\}/;

test("a catch that swallows says why, in the files this pass went through", () => {
  const bare: string[] = [];
  for (const file of READ_THROUGH) {
    if (!existsSync(file)) continue;
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (SWALLOWS_WITHOUT_A_WORD.test(line)) bare.push(`${file}:${i + 1}`);
      });
  }
  assert.deepEqual(
    bare,
    [],
    "an empty catch here either hides a press that failed (show it with what the component already has) " +
      "or is background work (say why inside the braces)"
  );
});
