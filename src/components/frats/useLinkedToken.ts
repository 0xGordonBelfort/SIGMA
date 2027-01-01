"use client";

// The token a frat is linked to, as the launch board has it: its name, its picture, its market cap
// and what its chart is drawn from. The community page's dock and a chat's token pins ask the same
// route. The Demo switch's own tokens are not on that board: they are in the demo table, and
// whoever draws them looks there first.

import { useMemo } from "react";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { useRead } from "@/components/token/phone/useRead";

export interface LinkedToken {
  launch: FakeSigmaLaunch;
  /** Without a dollar sign. */
  ticker: string;
  name: string;
  imageUrl: string | null;
  /** Null until somebody has traded it: the board sends 0 for "no price yet". */
  marketCapUsd: number | null;
}

export interface LinkedRead {
  /** Null while it is read, and for an address no launch has. */
  token: LinkedToken | null;
  loading: boolean;
}

/** `every`: read again so often, for a figure that stays on screen. */
export function useLinkedToken(mint: string | null, every = 0): LinkedRead {
  const { data, loading } = useRead<{ launch?: FakeSigmaLaunch }>(mint ? `/api/launchpad/${encodeURIComponent(mint)}` : null, every);
  const launch = data?.launch;
  const token = useMemo<LinkedToken | null>(
    () =>
      launch
        ? {
            launch,
            ticker: launch.ticker.replace(/^\$/, ""),
            name: launch.name,
            imageUrl: launch.logoUrl ?? launch.imageUrl,
            marketCapUsd: launch.marketCapUsd > 0 ? launch.marketCapUsd : null,
          }
        : null,
    [launch]
  );
  return { token, loading };
}
