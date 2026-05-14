// Tiny client component that renders the price tagline on /orgs.
//
// /orgs itself is a Server Component (it does Prisma reads to list the
// user's owned + member orgs), so it can't use the `usePlatform` hook
// directly. We extract the one line that needs the platform-aware
// price into this client island and drop it inline. It defaults to
// the web price during the very first render to avoid flashing the
// higher mobile price for users who are not actually in a wrapped
// app build, and is deliberately small so the hydration cost is
// negligible.

"use client";

import { formatUsd, priceUsd } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";

export function OrgsPriceTagline({ className }: { className?: string }) {
  const platform = usePlatform();
  const base = formatUsd(priceUsd("orgBaseMonthly", platform));
  const seat = formatUsd(priceUsd("orgPerSeatMonthly", platform));
  return (
    <p className={className ?? "text-sm text-ink-400 mb-6"}>
      Branded badge programs · {base}/mo + {seat} per team member
    </p>
  );
}
