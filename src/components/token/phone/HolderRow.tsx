"use client";

// One holder's row, and the words under it: the token page's Holders tab
// (HoldersTab) and a thesis market's (MarketPage) are lists of these.

import { useState, type ReactNode } from "react";
import { Eye, Heart, Repeat2, Reply, Share } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { cn } from "@/lib/utils";
import { Tri, tone } from "./pageParts";
import { pctAbs, usdFull } from "./phoneTokenMath";
import p from "./phoneToken.module.css";
import { age, signedFull } from "./tabMath";
import type { ThesisActions } from "./ThesisTab";
import x from "./tokenTabs.module.css";

export function HolderRow({
  name,
  handle,
  avatarUrl,
  chip,
  entry,
  valueUsd,
  movePct = null,
  gainUsd,
  onOpen,
  children,
}: {
  /** "@rowdy", or a wallet, shortened. */
  name: string;
  /** Their Sigma handle, where the picture may lead to their profile. */
  handle: string | null;
  avatarUrl: string | null;
  /** Beside the name: a market's says which side they hold. */
  chip?: ReactNode;
  /** What they came in at, written out; null while nobody knows. */
  entry: string | null;
  valueUsd: number | null;
  movePct?: number | null;
  /** In the place of the percent, on a perps market: the dollars they are up or
   *  down. The percent would be on their margin, which is theirs to see. */
  gainUsd?: number;
  /** The row opens the drawer about them. */
  onOpen?: () => void;
  /** What they have said about it. */
  children?: ReactNode;
}) {
  const inner = (
    <>
      <div className={p.holderHead}>
        <span className={p.holderPic} data-author="">
          <Avatar src={avatarUrl} alt={name.replace(/^@/, "")} size={32} profileHandle={handle ?? undefined} />
        </span>
        <div className={p.holderNames}>
          {chip ? (
            <div className={x.nameRow}>
              <span className={p.holderName}>{name}</span>
              {chip}
            </div>
          ) : (
            <div className={p.holderName}>{name}</div>
          )}
          <div className={p.holderSub}>Avg. entry: {entry ?? "—"}</div>
        </div>
        <div className={p.holderRight}>
          <div className={p.holderValue}>{usdFull(valueUsd)}</div>
          {gainUsd !== undefined ? (
            <div className={cn(p.holderMove, tone(gainUsd))}>{signedFull(gainUsd)}</div>
          ) : (
            <div className={cn(p.holderMove, tone(movePct))}>
              <Tri n={movePct} />
              {pctAbs(movePct)}
            </div>
          )}
        </div>
      </div>
      {children}
    </>
  );
  if (!onOpen) return <article className={p.holder}>{inner}</article>;
  // A tap on the row (their name, their figures or their words) opens the
  // drawer. Their picture still leads to their profile, and the buttons under
  // their words keep their taps to themselves.
  return (
    <article
      className={cn(p.holder, p.holderTap)}
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {inner}
    </article>
  );
}

/** One person's thesis under their row: the text, when, and the reference's
 *  row of actions. It is the thesis the Thesis tab has, by the same counts and
 *  the same hearts. Views are counted nowhere, so the eye has a dash. */
export function ThesisBlock({ t, now, on }: { t: TokenThesis; now: number; on: ThesisActions }) {
  const long = t.text.length > 118;
  const [open, setOpen] = useState(false);
  // A call made without a post has hearts and nothing else.
  const post = t.postId !== null || t.id.startsWith("demo-");
  const replies = (
    <>
      <Reply size={15} strokeWidth={2} />
      {t.comments ?? "—"}
    </>
  );
  return (
    <div className={p.thesis}>
      <p className={p.thesisText}>
        {open || !long ? t.text : `${t.text.slice(0, 104).trimEnd()}…`}
        {long && !open ? (
          <button
            type="button"
            className={p.more}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(true);
            }}
          >
            Read more
          </button>
        ) : null}
      </p>
      <p className={p.thesisTime}>{age(t.at, now)} ago</p>
      <div className={p.actions}>
        <button
          type="button"
          className={cn(p.action, t.liked && p.actionLit)}
          aria-label={`Heart this thesis, ${t.hearts} so far`}
          aria-pressed={t.liked}
          onClick={(e) => {
            e.stopPropagation();
            on.onHeart(t, e.currentTarget);
          }}
        >
          <Heart size={15} strokeWidth={2} fill={t.liked ? "currentColor" : "none"} />
          {t.hearts}
        </button>
        {post ? (
          <button
            type="button"
            className={p.action}
            style={t.reposted ? { color: "#4ade80" } : undefined}
            aria-label={`Repost, ${t.reposts ?? 0} so far`}
            aria-pressed={t.reposted}
            onClick={(e) => {
              e.stopPropagation();
              on.onRepost(t);
            }}
          >
            <Repeat2 size={16} strokeWidth={2} />
            {t.reposts ?? "—"}
          </button>
        ) : (
          <span className={p.action} aria-hidden="true">
            <Repeat2 size={16} strokeWidth={2} />
            {t.reposts ?? "—"}
          </span>
        )}
        {t.postId !== null ? (
          <button
            type="button"
            className={p.action}
            aria-label={`Replies, ${t.comments ?? 0}`}
            onClick={(e) => {
              e.stopPropagation();
              on.onReply(t);
            }}
          >
            {replies}
          </button>
        ) : (
          <span className={p.action} aria-hidden="true">
            {replies}
          </span>
        )}
        <span className={p.action} aria-hidden="true">
          <Eye size={15} strokeWidth={2} />—
        </span>
        <button
          type="button"
          className={cn(p.action, p.actionEnd)}
          aria-label="Share"
          onClick={(e) => {
            e.stopPropagation();
            on.onShare(t);
          }}
        >
          <Share size={14} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
