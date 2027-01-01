"use client";

// The settings pages while the server works: on a phone their own top with the rows still to come, on
// a desktop the skeleton it always had.

import { useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { WaitingFrame, fetchSettingsPhone } from "./SettingsPhone";

export function SettingsWaiting({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const onPhone = usePhoneLayout();
  useEffect(() => {
    if (onPhone === true) fetchSettingsPhone(pathname);
  }, [onPhone, pathname]);
  if (onPhone === false) return children;
  if (onPhone === null) return <div className="contents max-lg:hidden">{children}</div>;
  return (
    <div inert>
      <WaitingFrame.Component title={pathname === "/settings/wallet" ? "Wallet" : pathname === "/settings/privacy" ? "Privacy" : "Settings"} from="/settings">
        <WaitingRows rows={7} />
      </WaitingFrame.Component>
    </div>
  );
}
