"use client";

// The alerts while the server works: on a phone their own page with the rows still to come, on a
// desktop the skeleton it always had.

import { useEffect, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { bellTabOf } from "./alerts";
import { AlertsPhoneFrame, fetchAlertsPhone } from "./AlertsPhone";

const nothing = () => {};

export function AlertsWaiting({ children }: { children: ReactNode }) {
  const asked = useSearchParams().get("tab");
  const onPhone = usePhoneLayout();
  useEffect(() => {
    if (onPhone === true) fetchAlertsPhone();
  }, [onPhone]);
  if (onPhone === false) return children;
  if (onPhone === null) return <div className="contents max-lg:hidden">{children}</div>;
  return (
    <div inert>
      <AlertsPhoneFrame tab={bellTabOf(asked)} onTab={nothing} maxUnlocked={false}>
        <WaitingRows rows={7} />
      </AlertsPhoneFrame>
    </div>
  );
}
