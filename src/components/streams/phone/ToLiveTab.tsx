"use client";

// The live rooms on a phone are the Live tab of its home page (feed/phone/LiveGrid): there is one
// list of them. The server sends a phone there itself (app/(app)/streams/page). This is for what
// it cannot see, a window no wider than a phone's.

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

export function ToLiveTab() {
  const router = useRouter();
  useEffect(() => router.replace("/feed?tab=live"), [router]);
  return <PhoneGround />;
}
