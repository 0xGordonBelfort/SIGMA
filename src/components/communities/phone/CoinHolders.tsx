"use client";

// Who holds a coin, on its own page: the token page's rows, with how much of the supply each has,
// and its dev among them under the same crown as at the top.

import { useRouter } from "next/navigation";
import { Crown } from "lucide-react";
import { openPerson } from "@/components/profile/phone/openPerson";
import { Line } from "@/components/token/phone/AboutTab";
import { HolderRow } from "@/components/token/phone/HolderRow";
import p from "@/components/token/phone/phoneToken.module.css";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import s from "./community.module.css";
import type { Me } from "./rules";
import { useCoinHolders, type Asked } from "./useCoinHolders";

const share = (pct: number): string => (pct < 0.01 ? "<0.01%" : `${pct.toFixed(2)}%`);

export function CoinHolders({ me, ...asked }: Asked & { me: Me | null }) {
  const router = useRouter();
  const { rows, top10Pct, failed, again, whole } = useCoinHolders(asked);
  if (failed) return <ReadAgain onAgain={again} />;
  if (rows === null) return <WaitingRows />;
  if (rows.length === 0) return <EmptyList words={whole ? "No holders to show yet" : "No one on Sigma is holding yet"} />;
  return (
    <>
      {top10Pct !== null ? (
        <div className={s.sum}>
          <Line line={{ name: "Top 10 holding", value: `${top10Pct.toFixed(2)}%` }} />
        </div>
      ) : null}
      <div className={p.list}>
        {rows.map(({ handle, ...h }) => (
          <HolderRow
            key={h.key}
            name={h.name}
            handle={handle}
            avatarUrl={h.avatarUrl}
            chip={
              h.dev || h.pct !== null ? (
                <>
                  {h.dev ? <Crown size={14} strokeWidth={2.4} className={s.crown} role="img" aria-label="Dev" /> : null}
                  {h.pct !== null ? <span className={s.share}>{share(h.pct)}</span> : null}
                </>
              ) : undefined
            }
            entry={h.entryCapUsd === null ? null : `${usdCompact(h.entryCapUsd)} MC`}
            valueUsd={h.valueUsd}
            movePct={h.movePct}
            // Their drawer; the reader's own page has none.
            onOpen={handle ? () => (handle === me?.username ? router.push(`/profile/${encodeURIComponent(handle)}`) : openPerson(handle)) : undefined}
          />
        ))}
      </div>
    </>
  );
}
