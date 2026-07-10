"use client";

// Bag Work — live countdown to a deadline. Co-located hook (the app keeps
// this pattern inline, e.g. settings/SubscriptionCard.tsx). Ticks once a
// second; returns null when there's no deadline.

import { useEffect, useState } from "react";
import { formatCountdown } from "@/lib/bagwork/format";

export function useCountdown(
  deadlineIso: string | null
): { text: string; urgent: boolean; done: boolean } | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!deadlineIso) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadlineIso]);

  if (!deadlineIso) return null;
  return formatCountdown(new Date(deadlineIso).getTime() - now);
}
