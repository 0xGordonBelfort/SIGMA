"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

const PerpsTab = dynamic(() => import("@/features/perps/PerpsTab").then((m) => m.PerpsTab), {
  ssr: false,
});

export function PerpsPreviewClient() {
  // DESIGN REVIEW ONLY: `?sub=0` shows the tab as a non-subscriber sees it.
  // The query string is read once, in an effect (never during render), and
  // the tab is not mounted until it has been: mounting it as a subscriber
  // first would put Max AI output on screen for a frame. This is not the real
  // gate and must never become one — the gate is PerpsTab's maxAiSubscribed.
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  useEffect(() => {
    setSubscribed(new URLSearchParams(window.location.search).get("sub") !== "0");
  }, []);
  return (
    <div className="flex h-screen flex-col bg-[#0e100e] pt-3 font-sans antialiased">
      {subscribed != null && <PerpsTab maxAiSubscribed={subscribed} />}
    </div>
  );
}
