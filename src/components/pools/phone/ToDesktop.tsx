"use client";

// The DEX page's own Swap view, or its pools with the one the address names, in place
// of the phone's page.

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";

export function ToDesktop() {
  const router = useRouter();
  const pool = useSearchParams().get("pool");
  useEffect(() => {
    // A narrow window of a desktop browser gets the phone's page a moment later.
    if (phoneLayoutNow()) return;
    router.replace(pool ? `/launchpad?liquidityPool=${encodeURIComponent(pool)}` : "/launchpad?tab=dex&swap=1");
  }, [router, pool]);
  return null;
}
