"use client";

// Page one: what the reader has earned. The founder's reference of 2026-12-25
// ("Total rewards earned"), and their words for where it stands: "This page/
// reference screenshot is going to substitute for our dashboard."
//
// From the top: the total and what the last week (or month) brought, a bar a
// day, the two kinds of money, the link that brings people in, what waits to
// be claimed, and the history of both.
//
// The bars are Reach's cubes (founder, 2026-12-26: "The cubed grid with blue
// glow for rewards"). A tap on one reads that day on the line above them; a
// second tap goes back to the week. All that waits is claimed by one slide.

import { useMemo, useState } from "react";
import { Check, ChevronRight, Info, Share } from "lucide-react";
import type { BadgeReferralRow } from "@/components/referrals/ReferralsScreen";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { fillWhen } from "@/components/token/phone/holderPosition";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useRead } from "@/components/token/phone/useRead";
import { CubeBars } from "@/components/ui/CubeBars";
import { cubeGrid, stackCubes } from "@/components/ui/cubes";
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
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { BillMark, MailMark, RocketMark } from "./marks";
import { Money, Pills } from "./parts";
import { BoostDrawer, CreatorDrawer, ReferralsDrawer, SOURCE_MARK, type Joined } from "./RewardsDrawers";
import { REFERRAL_CLAIM_MIN_CENTS } from "./referralClaim";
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

/** The bars' room on a 390px-wide phone. */
const PLOT = { width: 358, height: 118 };
const PAGE = 30;

type Drawer = "creator" | "referrals" | "boost";

function Bars({ bars, picked, onPick }: { bars: readonly Bar[]; picked: string | null; onPick: (day: string | null) => void }) {
  const grid = useMemo(() => cubeGrid(bars.length, PLOT.width, PLOT.height), [bars.length]);
  const days = bars.map((b) => ({ day: b.day, creator: b.creator ?? 0, referral: b.referral ?? 0 }));
  const top = Math.max(...days.map((d) => d.creator + d.referral));
  const at = days.findIndex((d) => d.day === picked);
  return (
    <div className={s.bars} role="group" aria-label="Rewards by day">
      <CubeBars
        grid={grid}
        bars={days.map((d) => {
          const [creator, referral] = stackCubes(d.creator, d.referral, top, grid.rows);
          return [
            { lit: creator, tone: "blue" },
            { lit: referral, tone: "violet" },
          ];
        })}
        at={at < 0 ? null : at}
        className={s.cubes}
        aria-hidden="true"
      />
      <div className={s.days}>
        {days.map((d) => (
          <button
            key={d.day}
            type="button"
            className={s.day}
            aria-pressed={picked === d.day}
            aria-label={`${dayWords(d.day)}: ${money(d.creator + d.referral)}`}
            onClick={() => onPick(picked === d.day ? null : d.day)}
          />
        ))}
      </div>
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
  const { answer, rates, waiting, claimable, claiming } = rewards;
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

  /** There is some, and less than is paid out at once. */
  const small = (waiting.referral ?? 0) > 0 && (waiting.referral ?? 0) * 100 < REFERRAL_CLAIM_MIN_CENTS;

  const claim = async () => {
    const { brought, moving } = await rewards.claim();
    const came = usdOf(brought, rates) ?? 0;
    if (came > 0) toast(`Claimed ${money(came)}`);
    else if (moving) toast("Your claim is on its way");
  };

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
          <span>
            Referral
            {small ? <em className={s.from}> · from ${REFERRAL_CLAIM_MIN_CENTS / 100}</em> : null}
          </span>
          <b>{waiting.referral === null ? "—" : money(waiting.referral)}</b>
        </div>
        <div className={s.waitsRow}>
          <BillMark size={12} />
          <span>Creator</span>
          <b>{waiting.creator === null ? "—" : money(waiting.creator)}</b>
        </div>
        {claimable >= 0.01 || claiming ? (
          <div className={s.claim}>
            <SlideToConfirm label={claiming ? "Claiming…" : `Slide to claim ${money(claimable)}`} side="buy" ready={!claiming} busy={claiming} onConfirm={() => void claim()} />
          </div>
        ) : (
          <button type="button" className={s.act} aria-haspopup="dialog" onClick={() => setDrawer("boost")}>
            <RocketMark size={14} />
            Boost your rewards
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
        {rewards.refused.map(({ name, said }) => (
          <p key={name} className={s.refused} role="alert">
            {name}: {said}
          </p>
        ))}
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

      {drawer === "creator" ? <CreatorDrawer rewards={rewards} onClose={() => setDrawer(null)} /> : null}
      {drawer === "referrals" ? (
        <ReferralsDrawer rewards={rewards} people={answer?.sample?.people ?? joined.data?.referred ?? []} plans={plans} onClose={() => setDrawer(null)} />
      ) : null}
      {drawer === "boost" ? <BoostDrawer onInvite={onInvite} onSubscription={onSubscription} onClose={() => setDrawer(null)} /> : null}
    </>
  );
}
