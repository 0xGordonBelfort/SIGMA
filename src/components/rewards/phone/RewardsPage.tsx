"use client";

// Page one: what the reader has earned. The founder's reference of 2026-12-25
// ("Total rewards earned"), and their words for where it stands: "This page/
// reference screenshot is going to substitute for our dashboard."
//
// From the top: the total and what the last week (or month) brought, a bar a
// day, the two kinds of money, the link that brings people in, what waits to
// be claimed, and the history of both.
//
// A tap on a bar reads that day on the line above the bars; a second tap goes
// back to the week.

import { useState } from "react";
import { Check, ChevronRight, Info, Share } from "lucide-react";
import type { BadgeReferralRow } from "@/components/referrals/ReferralsScreen";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { fillWhen } from "@/components/token/phone/holderPosition";
import { useRead } from "@/components/token/phone/useRead";
import {
  SOURCE_NAME,
  barsOf,
  dayShort,
  dayWords,
  lately,
  money,
  newestFirst,
  ofKind,
  sumPaid,
  usdOf,
  type Bar,
  type ClaimRow,
  type Rates,
  type RewardRow,
} from "@/lib/rewards/types";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { cn } from "@/lib/utils";
import { BillMark, MailMark, RocketMark } from "./marks";
import { Money, Pills } from "./parts";
import { BoostDrawer, ClaimDrawer, CreatorDrawer, ReferralsDrawer, SOURCE_MARK, type Joined } from "./RewardsDrawers";
import s from "./rewards.module.css";
import type { Rewards } from "./useRewards";

type Span = "7" | "30";
const SPANS = [
  { key: "7", label: "7d" },
  { key: "30", label: "30d" },
] as const;
const SPAN_WORDS: Record<Span, string> = { "7": "this week", "30": "this month" };

type Book = "earnings" | "claims";
const BOOKS = [
  { key: "earnings", label: "Earnings" },
  { key: "claims", label: "Claims" },
] as const;

/** The tallest bar, and the least a day with something in it can be, in px of
 *  the 117 the bars stand in. */
const TALL = 113;
const LEAST = 4;
const PAGE = 30;

type Drawer = "claim" | "creator" | "referrals" | "boost";

function Bars({ bars, picked, onPick }: { bars: readonly Bar[]; picked: string | null; onPick: (day: string | null) => void }) {
  const top = Math.max(...bars.map((b) => (b.creator ?? 0) + (b.referral ?? 0)));
  const thin = bars.length > 7;
  return (
    <div className={s.bars} role="group" aria-label="Rewards by day">
      {bars.map((b) => {
        const parts = [
          { kind: "referral", usd: b.referral ?? 0 },
          { kind: "creator", usd: b.creator ?? 0 },
        ].filter((p) => p.usd > 0);
        const sum = parts.reduce((a, p) => a + p.usd, 0);
        const room = TALL - (parts.length > 1 ? 2 : 0);
        return (
          <button
            key={b.day}
            type="button"
            className={cn(s.day, thin && s.dayThin, picked !== null && picked !== b.day && s.dayDim)}
            aria-pressed={picked === b.day}
            aria-label={`${dayWords(b.day)}: ${money(sum)}`}
            onClick={() => onPick(picked === b.day ? null : b.day)}
          >
            {parts.length === 0 ? (
              <span className={s.dash} />
            ) : (
              parts.map((p) => <span key={p.kind} className={cn(s.part, p.kind === "creator" ? s.creator : s.referral)} style={{ height: Math.max(LEAST, (p.usd / top) * room) }} />)
            )}
          </button>
        );
      })}
    </div>
  );
}

function EarningRows({ rows, rates, shown }: { rows: readonly RewardRow[]; rates: Rates; shown: number }) {
  return newestFirst(rows)
    .slice(0, shown)
    .map((r) => {
      const usd = usdOf(r, rates);
      return (
        <div key={`${r.day} ${r.source}`} className={s.row}>
          <span className={s.rowMark} aria-hidden="true">
            {SOURCE_MARK[r.source]}
          </span>
          <span className={s.rowWords}>
            <span className={cn(s.rowName, "block")}>{SOURCE_NAME[r.source]}</span>
            <span className={cn(s.rowUnder, "block")}>{dayWords(r.day)}</span>
          </span>
          <span className={cn(s.rowRight, s.rowFigure)}>
            <i>+</i>
            {usd === null ? "—" : money(usd)}
          </span>
        </div>
      );
    });
}

function ClaimRows({ rows, rates, shown }: { rows: readonly ClaimRow[]; rates: Rates; shown: number }) {
  return rows.slice(0, shown).map((r, i) => {
    const usd = usdOf(r.paid, rates);
    const inside = (
      <>
        <span className={s.rowMark} aria-hidden="true">
          <Check size={18} strokeWidth={2.6} />
        </span>
        <span className={s.rowWords}>
          <span className={cn(s.rowName, "block")}>{r.name}</span>
          <span className={cn(s.rowUnder, "block")}>{r.done ? fillWhen(Date.parse(r.at)) : "On its way"}</span>
        </span>
        <span className={cn(s.rowRight, s.rowFigure)}>{usd === null ? "—" : money(usd)}</span>
      </>
    );
    // A Solana signature has a page of its own; the row opens it.
    return r.tx && !r.tx.startsWith("0x") ? (
      <a key={r.tx} className={s.row} href={`https://explorer.solana.com/tx/${r.tx}${EXPLORER_CLUSTER_PARAM}`} target="_blank" rel="noopener noreferrer">
        {inside}
      </a>
    ) : (
      <div key={r.tx ?? `${r.at} ${i}`} className={s.row}>
        {inside}
      </div>
    );
  });
}

export function RewardsPage({
  handle,
  rewards,
  plans,
  onInvite,
  onSubscription,
}: {
  handle: string;
  rewards: Rewards;
  /** The people they referred who pay for a plan, and what each brings in. */
  plans: readonly BadgeReferralRow[];
  onInvite: (() => void) | null;
  onSubscription: () => void;
}) {
  const { answer, rates, waiting, claimable } = rewards;
  const [span, setSpan] = useState<Span>("7");
  const [day, setDay] = useState<string | null>(null);
  const [book, setBook] = useState<Book>("earnings");
  const [shown, setShown] = useState(PAGE);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  // Who joined is asked for when the drawer that lists them opens.
  const joined = useRead<{ referred?: Joined[] }>(drawer === "referrals" && answer && !answer.sample ? "/api/wallet/referrals-summary" : null);

  const rows = answer?.rows ?? [];
  const usd = (list: readonly RewardRow[]) => (answer ? usdOf(sumPaid(list), rates) : null);
  const bars = answer ? barsOf(rows, answer.today, Number(span), rates) : [];
  const onDay = day === null ? null : (bars.find((b) => b.day === day) ?? null);
  const now = onDay ? (onDay.creator ?? 0) + (onDay.referral ?? 0) : answer ? usd(lately(rows, answer.today, Number(span))) : null;
  const link = answer?.link ?? null;
  const length = book === "earnings" ? rows.length : rewards.claims.length;

  if (rewards.failed && !answer) return <ReadAgain onAgain={rewards.again} />;
  return (
    <>
      <p className={s.label}>Total rewards earned</p>
      <p className={s.total}>
        <Money usd={usd(rows)} />
      </p>
      <div className={s.under}>
        <p className={s.week} aria-live="polite">
          {now === null ? null : (
            <>
              <span className={s.up}>+{money(now)}</span> {onDay ? dayShort(onDay.day) : SPAN_WORDS[span]}
            </>
          )}
        </p>
        <Pills
          label="Time"
          options={SPANS}
          value={span}
          onPick={(k) => {
            setSpan(k);
            setDay(null);
          }}
        />
      </div>
      {answer ? <Bars key={span} bars={bars} picked={day} onPick={setDay} /> : <div className={s.bars} />}

      <div className={s.tiles}>
        <button type="button" className={s.tile} aria-haspopup="dialog" onClick={() => setDrawer("creator")}>
          <span className={s.tileName}>
            <span className={cn(s.dot, s.creator)} aria-hidden="true" />
            Creator
          </span>
          <span className={cn(s.tileFigure, "block")}>
            <Money usd={usd(ofKind(rows, "creator"))} />
          </span>
          <span className={s.tileUnder}>
            Learn more
            <Info size={12} aria-hidden="true" />
          </span>
        </button>
        <button type="button" className={s.tile} aria-haspopup="dialog" onClick={() => setDrawer("referrals")}>
          <span className={s.tileName}>
            <span className={cn(s.dot, s.referral)} aria-hidden="true" />
            Referrals
          </span>
          <span className={cn(s.tileFigure, "block")}>
            <Money usd={usd(ofKind(rows, "referral"))} />
          </span>
          <span className={s.tileUnder}>{answer ? `${answer.referred.toLocaleString("en-US")} referred` : " "}</span>
        </button>
      </div>

      {link && onInvite ? (
        <button type="button" className={s.link} onClick={onInvite} aria-label="Share your link">
          <span className={s.linkWords}>
            {/* The handle stands where the code would: the address reads both,
                and the link that is shared carries the code. */}
            <em>{link.url.replace(/^https?:\/\//, "").slice(0, -link.code.length)}</em>
            {handle}
          </span>
          <Share size={18} aria-hidden="true" />
        </button>
      ) : null}

      <section className={s.waits} aria-label="Unclaimed">
        <h2 className={s.waitsName}>Unclaimed</h2>
        <p className={s.waitsFigure}>
          <Money usd={waiting.total} />
        </p>
        <div className={s.dots} aria-hidden="true" />
        <div className={s.waitsRow}>
          <MailMark size={16} />
          <span>Referral</span>
          <b>{waiting.referral === null ? "—" : money(waiting.referral)}</b>
        </div>
        <div className={s.waitsRow}>
          <BillMark size={12} />
          <span>Creator</span>
          <b>{waiting.creator === null ? "—" : money(waiting.creator)}</b>
        </div>
        {claimable >= 0.01 ? (
          <button type="button" className={cn(s.act, s.actGo)} aria-haspopup="dialog" onClick={() => setDrawer("claim")}>
            Claim {money(claimable)}
          </button>
        ) : (
          <button type="button" className={s.act} aria-haspopup="dialog" onClick={() => setDrawer("boost")}>
            <RocketMark size={14} />
            Boost your rewards
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
      </section>

      <div className={s.listHead}>
        <h2 className={s.listTitle}>History</h2>
        <Pills
          label="History"
          options={BOOKS}
          value={book}
          onPick={(k) => {
            setBook(k);
            setShown(PAGE);
          }}
        />
      </div>
      {!answer ? (
        <WaitingRows rows={3} />
      ) : length === 0 ? (
        <EmptyList words={book === "earnings" ? "No rewards yet" : "No claims yet"} />
      ) : (
        <div className={s.rows}>
          {book === "earnings" ? <EarningRows rows={rows} rates={rates} shown={shown} /> : <ClaimRows rows={rewards.claims} rates={rates} shown={shown} />}
          {length > shown ? (
            <button type="button" className={s.more} onClick={() => setShown(shown + PAGE)}>
              Show more
            </button>
          ) : null}
        </div>
      )}

      {drawer === "claim" ? <ClaimDrawer rewards={rewards} onClose={() => setDrawer(null)} /> : null}
      {drawer === "creator" ? <CreatorDrawer rewards={rewards} onClose={() => setDrawer(null)} /> : null}
      {drawer === "referrals" ? (
        <ReferralsDrawer rewards={rewards} people={answer?.sample?.people ?? joined.data?.referred ?? []} plans={plans} onClose={() => setDrawer(null)} />
      ) : null}
      {drawer === "boost" ? <BoostDrawer onInvite={onInvite} onSubscription={onSubscription} onClose={() => setDrawer(null)} /> : null}
    </>
  );
}
