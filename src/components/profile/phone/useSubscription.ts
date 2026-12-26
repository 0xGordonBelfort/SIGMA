import { useMemo } from "react";
import { useRead } from "@/components/token/phone/useRead";

// Whether this person sells a subscription, and whether the reader has one. The
// server's own answer (/api/creator-subs/[username]) and nothing else.
//
// ⚠️ `has` GOES BY ITSELF. The subscription's window has the app's only way to
// stop paying for it, so it can be opened from here whether or not the reader
// follows them, and whether or not they still sell one (the desktop's header,
// hasSubscription).

export interface Subscription {
  /** It can be bought here: it is on, and it has a price. */
  sells: boolean;
  /** The reader is paying for one. */
  has: boolean;
  priceUsd: number | null;
}

interface Answer {
  enabled: boolean;
  priceUsd: number | null;
  subscribed: boolean;
  subStatus: string | null;
}

export const monthly = (usd: number | null): string => (usd === null ? "" : `$${Number.isInteger(usd) ? usd : usd.toFixed(2)} a month`);

export function useSubscription(username: string | null): Subscription & { reload: () => void } {
  const { data, reload } = useRead<Answer>(username ? `/api/creator-subs/${encodeURIComponent(username)}` : null);
  return useMemo(() => {
    const self = data?.subStatus === "SELF";
    return {
      sells: data?.enabled === true && !self && data.priceUsd != null,
      has: data?.subscribed === true && !self,
      priceUsd: data?.priceUsd ?? null,
      reload,
    };
  }, [data, reload]);
}
