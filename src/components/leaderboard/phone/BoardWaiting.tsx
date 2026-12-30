"use client";

// The leaderboard while the server works: on a phone its own page with the rows still to
// come, on a desktop the skeleton it always had.

import { useEffect, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { tabOf } from "./board";
import { BoardPhoneFrame, fetchBoardPhone } from "./BoardPhone";

const nothing = () => {};

export function BoardWaiting({ children }: { children: ReactNode }) {
  const asked = useSearchParams().get("tab");
  const onPhone = usePhoneLayout();
  useEffect(() => {
    if (onPhone === true) fetchBoardPhone();
  }, [onPhone]);
  if (onPhone === false) return children;
  if (onPhone === null) return <div className="contents max-lg:hidden">{children}</div>;
  return (
    <div inert>
      <BoardPhoneFrame tab={tabOf(asked)} onTab={nothing} maxUnlocked={false}>
        <WaitingRows rows={7} />
      </BoardPhoneFrame>
    </div>
  );
}
