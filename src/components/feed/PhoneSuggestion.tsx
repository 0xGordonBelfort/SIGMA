"use client";

// What the feed suggests between the posts of the phone's timeline: a room is its host's post,
// a market the post its thesis is in, and a token its card. phoneFeed.ts says which of them are
// drawn at all.

import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { useHandOffLiveRoom } from "@/components/liveroom/useHandOffLiveRoom";
import type { FeedItem } from "./FeedTabs";
import { PhoneDiscover } from "./PhoneDiscover";
import { PhoneMarket } from "./PhoneMarket";
import { PhoneRoomPost } from "./PhoneRoomPost";

export function PhoneSuggestion({
  item,
  above,
  viewerUserId,
}: {
  item: Exclude<FeedItem, { kind: "post" }>;
  /** Is this post in the list above it? */
  above: (postId: string) => boolean;
  viewerUserId?: string | null;
}) {
  const demoOn = useDemoMode();
  const handOffLiveRoom = useHandOffLiveRoom();
  const { openTokenSemi, portal } = useOpenTokenSemi();
  if (item.kind === "space") {
    // Whichever list slipped it in, a sample room is only for a viewer whose switch is on.
    return !demoOn && isDemoRoomId(item.space.id) ? null : <PhoneRoomPost space={item.space} above={above} viewerUserId={viewerUserId} />;
  }
  if (item.kind === "market") return <PhoneMarket id={item.market.id} above={above} viewerUserId={viewerUserId} />;
  return (
    <>
      <PhoneDiscover
        launch={item.launch}
        onOpen={() => {
          handOffLiveRoom();
          openTokenSemi(item.launch);
        }}
      />
      {portal}
    </>
  );
}
