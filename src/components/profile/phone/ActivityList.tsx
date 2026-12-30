"use client";

// Everything they do here, newest first: what they bought and sold, what they
// posted, the rooms they ran and the tokens they launched. The four kinds have
// the pills the Positions tab has.

import { useState } from "react";
import { PostCard } from "@/components/post/PostCard";
import { SideChip } from "@/features/perps/phone/PerpParts";
import { fillWhen } from "@/components/token/phone/holderPosition";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { cn } from "@/lib/utils";
import type { Held, Launched, Trade } from "./book";
import t from "./lists.module.css";
import { OlderRows, Row, WaitRows, type Older } from "./Row";
import type { ListedPost } from "./samples";

export type Act = { kind: "trade"; at: number; trade: Trade } | { kind: "launch"; at: number; launch: Launched } | ({ kind: "post"; at: number } & ListedPost);
export type ActKind = "all" | "trades" | "posts" | "launches";

const KINDS: readonly { key: ActKind; label: string }[] = [
  { key: "all", label: "All" },
  { key: "trades", label: "Trades" },
  { key: "posts", label: "Posts" },
  { key: "launches", label: "Launches" },
];
const NONE: Record<ActKind, string> = { all: "Nothing here yet", trades: "No trades yet", posts: "No posts yet", launches: "No launches yet" };

export const ofKind = (a: Act, kind: ActKind): boolean => kind === "all" || (kind === "trades" ? a.kind === "trade" : kind === "posts" ? a.kind === "post" : a.kind === "launch");

function TradeRow({ trade, onOpen }: { trade: Trade; onOpen: (on: Held) => void }) {
  const buy = trade.side === "buy";
  const verb = trade.perp ? (buy ? "Opened" : "Closed") : buy ? "Bought" : "Sold";
  return (
    <Row
      on={trade.on}
      name={
        <>
          <span className={buy ? t.up : t.down}>{verb}</span> {trade.on.ticker}
        </>
      }
      beside={trade.perp ? <SideChip side={trade.perp.side} leverage={trade.perp.leverage} /> : undefined}
      under={fillWhen(trade.at)}
      value={usdFull(trade.usd)}
      move={trade.capUsd !== null ? `at ${usdCompact(trade.capUsd)}` : undefined}
      onOpen={() => onOpen(trade.on)}
    />
  );
}

export function ActivityList({
  acts,
  failed,
  onAgain,
  older,
  onOpen,
  onTrade,
  viewerUserId,
  kind,
  onKind,
  postsClosed,
}: {
  /** Null while they are read. */
  acts: readonly Act[] | null;
  failed?: boolean;
  onAgain: () => void;
  older?: Older;
  onOpen: (on: Held) => void;
  onTrade: (trade: Trade) => void;
  viewerUserId: string | null;
  kind: ActKind;
  onKind: (kind: ActKind) => void;
  /** Why their posts are not here, where the reader may not see them. */
  postsClosed: string | null;
}) {
  const [gone, setGone] = useState<readonly string[]>([]);
  const shown = acts?.filter((a) => ofKind(a, kind) && !(a.kind === "post" && gone.includes(a.post.id))) ?? null;
  return (
    <>
      <div className={t.narrow}>
        <div className={t.kinds}>
          {KINDS.map((k) => (
            <button key={k.key} type="button" aria-pressed={kind === k.key} className={cn(t.kind, kind === k.key && t.kindOn)} onClick={() => onKind(k.key)}>
              {k.label}
            </button>
          ))}
        </div>
      </div>
      <div className={t.posts}>
        {shown === null ? (
          failed ? (
            <ReadAgain onAgain={onAgain} />
          ) : (
            <div className={t.narrow}>
              <WaitRows />
            </div>
          )
        ) : shown.length === 0 && !older?.more ? (
          <EmptyList words={(kind === "posts" && postsClosed) || NONE[kind]} />
        ) : (
          shown.map((a) =>
            a.kind === "post" ? (
              <PostCard key={a.post.id} post={a.post} sample={a.sample} viewerUserId={viewerUserId} onDeleted={(id) => setGone((was) => [...was, id])} />
            ) : (
              <div key={a.kind === "trade" ? a.trade.key : a.launch.key} className={t.between}>
                {a.kind === "trade" ? (
                  <TradeRow trade={a.trade} onOpen={() => onTrade(a.trade)} />
                ) : (
                  <Row
                    on={a.launch.on}
                    name={`Launched ${a.launch.on.ticker}`}
                    under={fillWhen(a.at)}
                    value={a.launch.capUsd !== null ? usdCompact(a.launch.capUsd) : "—"}
                    move="Market cap"
                    onOpen={() => onOpen(a.launch.on)}
                  />
                )}
              </div>
            )
          )
        )}
        {shown === null ? null : <OlderRows of={older} />}
      </div>
    </>
  );
}
