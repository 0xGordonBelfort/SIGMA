"use client";

// The client half of the /prediction-markets redirect: the `#<slug>` share
// form carries its market in the URL FRAGMENT, which the server never sees.
// Read it here and forward it as ?market=<slug> so it lands on that market
// on the thesis board, exactly like the ?market=<id> form does server-side.

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function HashMarketRedirect() {
  const router = useRouter();
  useEffect(() => {
    const raw = window.location.hash.replace(/^#/, "");
    let ref = raw;
    try {
      ref = decodeURIComponent(raw);
    } catch {
      // A malformed escape is still the slug as typed.
    }
    ref = ref.trim();
    router.replace(
      ref
        ? `/launchpad?tab=thesis&market=${encodeURIComponent(ref)}`
        : "/launchpad?tab=thesis"
    );
  }, [router]);
  return null;
}
