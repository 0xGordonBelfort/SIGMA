"use client";

// One address, two pages: the desktop's as it always was, and the phone's.
//
// Which one is on screen is the app's one phone line (usePhoneLayout, `lg`).
// The server cannot measure a window, so it goes by the browser's own name:
// a phone is sent the phone's page alone. The desktop page behind these
// addresses starts a dozen reads the moment it is drawn, and a phone has no
// use for any of them. A desktop window narrower than a phone's line gets its
// phone page as soon as the page is awake.
//
// `contents`: the desktop page stands in the frame exactly as if this were
// not here.

import type { ReactNode } from "react";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { cn } from "@/lib/utils";

export function TwoLayouts({ desktop, phone, likelyPhone }: { desktop: ReactNode; phone: ReactNode; likelyPhone: boolean }) {
  const measured = usePhoneLayout();
  const onPhone = measured ?? likelyPhone;
  return (
    <>
      {onPhone ? null : <div className={cn("contents", measured === null && "max-lg:hidden")}>{desktop}</div>}
      {onPhone ? <div className={measured === null ? "lg:hidden" : undefined}>{phone}</div> : null}
    </>
  );
}
