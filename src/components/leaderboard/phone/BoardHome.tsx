"use client";

// The leaderboard on a phone (/leaderboard), on the founder's pictures of 2026-12-30, under
// Sigma's own header and carousel: Leaderboard with a row of our boards, Traders first, then
// Positions, then Frats. `?tab=` opens on a tab.

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useNow } from "@/components/diamonds/phone/parts";
import { HomeRow, rowLabelId, useHomeRow, type HomePills } from "@/components/feed/home/HomeRow";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { tabOf, type BoardKind, type BoardTab } from "./board";
import { BoardFrame } from "./BoardFrame";
import { Communities, Diamonds, Engagement, Theses } from "./Boards";
import { CreateFrat } from "./CreateFrat";
import { Frats } from "./Frats";
import { Positions } from "./Positions";
import type { BoardSamples, Reader } from "./samples";
import { Traders } from "./Traders";
import { NOTHING, SampleBoards, have } from "./useBoard";

const KINDS: HomePills<BoardKind> = [
  ["traders", "Traders"],
  ["diamonds", "Diamonds"],
  ["theses", "Theses"],
  ["communities", "Communities"],
  ["engagement", "Engagement"],
];

function Boards({ made, me }: { made: BoardSamples | null; me: Reader | null }) {
  const row = useHomeRow("sigma:leaderboard-board", KINDS);
  return (
    <>
      <HomeRow label="Leaderboards" listId="board" pills={KINDS} row={row} star={false} />
      <div id="board" role="tabpanel" aria-labelledby={rowLabelId("board", row)}>
        {row.pill === "traders" ? <Traders read={have(made?.traders ?? null)} me={me?.id ?? null} /> : null}
        {row.pill === "diamonds" ? <Diamonds /> : null}
        {row.pill === "theses" ? <Theses /> : null}
        {row.pill === "communities" ? <Communities /> : null}
        {row.pill === "engagement" ? <Engagement /> : null}
      </div>
    </>
  );
}

export function BoardHome({ maxUnlocked, me }: { maxUnlocked: boolean; me: Reader | null }) {
  const params = useSearchParams();
  const demo = useDemoMode();
  const now = useNow();
  const asked = params.get("tab");
  const [tab, setTab] = useState(tabOf(asked));
  const [was, setWas] = useState(asked);
  if (asked !== was) {
    setWas(asked);
    setTab(tabOf(asked));
  }
  const [creating, setCreating] = useState(false);
  const [turn, setTurn] = useState(0);
  // The window a position falls in is counted from when the page was opened: a row that left
  // it while it is looked at would take the others' places along.
  const [opened, setOpened] = useState(0);
  if (now !== 0 && opened === 0) setOpened(now);
  const open = (next: BoardTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };
  const shown = (made: BoardSamples | null) =>
    opened === 0 ? (
      <WaitingRows rows={7} />
    ) : tab === "leaderboard" ? (
      <Boards made={made} me={me} />
    ) : tab === "positions" ? (
      <Positions read={have(made?.positions ?? null)} now={opened} />
    ) : (
      <Frats samples={made?.frats ?? null} onCreate={() => setCreating(true)} turn={turn} />
    );
  return (
    <>
      <BoardFrame tab={tab} onTab={open} maxUnlocked={maxUnlocked}>
        {demo ? <SampleBoards me={me}>{shown}</SampleBoards> : shown(NOTHING)}
      </BoardFrame>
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
