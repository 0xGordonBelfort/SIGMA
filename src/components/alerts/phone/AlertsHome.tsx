"use client";

// The bell on a phone (/notifications). Founder, 2026-12-30: "we need to redo the UI for alerts
// section, it needs a Direct Messages and My Frats tab inside there. Notifications for traders."
// `?tab=` opens on a tab.

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { CreateFrat } from "@/components/leaderboard/phone/CreateFrat";
import type { BoardSamples, Reader } from "@/components/leaderboard/phone/samples";
import { NOTHING, SampleBoards } from "@/components/leaderboard/phone/useBoard";
import { useUnreadMessages } from "@/components/messages/useUnreadMessages";
import { AlertList } from "./AlertList";
import { bellTabOf, type BellTab } from "./alerts";
import { AlertsFrame } from "./AlertsFrame";
import { Messages } from "./Messages";
import { MyFrats } from "./MyFrats";

const MESSAGES = ["messages"] as const;

export function AlertsHome({ maxUnlocked, me }: { maxUnlocked: boolean; me: Reader }) {
  const demo = useDemoMode();
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState(bellTabOf(asked));
  const [was, setWas] = useState(asked);
  if (asked !== was) {
    setWas(asked);
    setTab(bellTabOf(asked));
  }
  const [creating, setCreating] = useState(false);
  const [turn, setTurn] = useState(0);
  const unread = useUnreadMessages();
  const open = (next: BellTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };
  const shown = (made: BoardSamples | null) => (tab === "alerts" ? <AlertList me={me} made={made} /> : tab === "messages" ? <Messages /> : <MyFrats made={made} onCreate={() => setCreating(true)} turn={turn} />);
  return (
    <>
      <AlertsFrame tab={tab} onTab={open} maxUnlocked={maxUnlocked} waiting={unread > 0 ? MESSAGES : undefined}>
        {demo ? <SampleBoards me={me}>{shown}</SampleBoards> : shown(NOTHING)}
      </AlertsFrame>
      {creating ? (
        <CreateFrat
          me={me}
          onClose={() => setCreating(false)}
          onMade={() => {
            setCreating(false);
            setTurn((n) => n + 1);
          }}
        />
      ) : null}
    </>
  );
}
