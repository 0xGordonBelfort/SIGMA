"use client";

// What the Rewards page opens, each in the phone's one black-glass drawer:
//   Claim rewards       every balance that waits, each with its own button
//   Creator rewards     what each kind of money has made, and its rate
//   Referrals           the same for referrals, and who joined
//   Boost your rewards  the ways to earn, each a door to where it is done
//
// Every rate is read from where the app charges it. None is typed here.

import { useRouter } from "next/navigation";
import { ArrowLeftRight, BadgeDollarSign, Check, Gem, Gift, Loader2, MessageCircle, Radio, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import type { BadgeReferralRow } from "@/components/referrals/ReferralsScreen";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import { Avatar } from "@/components/ui/Avatar";
import { creatorFeeLabelFor } from "@/lib/launchpad/fees";
import { creatorSubSplit } from "@/lib/pricing";
import { REFERRAL_SUB_PCT_FOUNDER, REFERRAL_SUB_PCT_MATRIX } from "@/lib/referralProgram";
import { KIND_OF, SOURCE_NAME, dayWords, localDay, money, sumPaid, usdOf, type RewardKind, type RewardSource } from "@/lib/rewards/types";
import { SUPER_CHAT_CREATOR_PCT } from "@/lib/super-chats-shared";
import type { ClaimPart } from "./claims";
import { BillMark, MailMark, RocketMark } from "./marks";
import { SheetRow } from "./parts";
import { REFERRAL_CLAIM_MIN_CENTS } from "./referralClaim";
import s from "./rewards.module.css";
import type { ClaimState, Rewards } from "./useRewards";

const SUB_KEEPS = `${creatorSubSplit(100).creatorNetCents}%`;
const PLAN_PAYS = `${REFERRAL_SUB_PCT_FOUNDER}-${REFERRAL_SUB_PCT_MATRIX}%`;
/** The most a launch can pay its creator: a holders or a team share, or Big Red,
 *  is taken out of it. */
const LAUNCH_PAYS = `Up to ${creatorFeeLabelFor("robinhood")} of every trade`;

export const SOURCE_MARK: Record<RewardSource, ReactNode> = {
  fees: <BillMark size={14} />,
  chats: <MessageCircle size={16} fill="currentColor" />,
  subs: <UserRound size={17} fill="currentColor" />,
  thesis: <HollowDollarIcon size={21} />,
  plans: <MailMark size={16} />,
  volume: <ArrowLeftRight size={17} strokeWidth={2.4} />,
};

/** What each pays, where it is charged today. Thesis markets run on play
 *  money, so there is no rate to print for them yet; nor is there one for a
 *  referred person's trades, which no contract pays a share of. */
const RATE: Record<RewardSource, string | null> = {
  fees: LAUNCH_PAYS,
  chats: `${SUPER_CHAT_CREATOR_PCT}% of every super chat`,
  subs: `${SUB_KEEPS} of every payment`,
  thesis: null,
  plans: `${PLAN_PAYS} of their subscription`,
  volume: null,
};

function ClaimRight({ part, state, onClaim }: { part: ClaimPart; state: ClaimState | undefined; onClaim: () => void }) {
  if (state === "done") {
    return (
      <span className={s.claimed}>
        <Check size={15} strokeWidth={3} aria-hidden="true" />
        Claimed
      </span>
    );
  }
  if (state === "sent") return <span className={s.moving}>On its way</span>;
  const small = part.key === "referral" && part.paid.cents < REFERRAL_CLAIM_MIN_CENTS;
  return (
    <button type="button" className={s.claim} disabled={small || state === "claiming"} onClick={onClaim} aria-label={`Claim ${part.name}`}>
      {state === "claiming" ? <Loader2 size={16} className="animate-spin" aria-label="Claiming" /> : small ? `From $${REFERRAL_CLAIM_MIN_CENTS / 100}` : "Claim"}
    </button>
  );
}

export function ClaimDrawer({ rewards, onClose }: { rewards: Rewards; onClose: () => void }) {
  return (
    <ChartSheet title="Claim rewards" onClose={onClose} wide>
      {rewards.parts.map((p) => {
        const state = rewards.states[p.key];
        const usd = usdOf(p.paid, rewards.rates);
        return (
          <div key={p.key}>
            <SheetRow
              mark={p.key === "referral" ? SOURCE_MARK.plans : SOURCE_MARK.fees}
              name={p.name}
              under={usd === null ? "—" : money(usd)}
              right={<ClaimRight part={p} state={state} onClaim={() => rewards.claim(p)} />}
            />
            {typeof state === "object" ? (
              <p className={s.said} role="alert">
                {state.said}
              </p>
            ) : null}
          </div>
        );
      })}
    </ChartSheet>
  );
}

/** What each kind of money has made so far. */
function Sources({ kind, rewards }: { kind: RewardKind; rewards: Rewards }) {
  const rows = rewards.answer?.rows ?? [];
  return (Object.keys(KIND_OF) as RewardSource[])
    .filter((k) => KIND_OF[k] === kind)
    .map((k) => {
      const mine = rows.filter((r) => r.source === k);
      // Nothing can be earned here yet, and nothing has been.
      if (RATE[k] === null && mine.length === 0) return null;
      const usd = usdOf(sumPaid(mine), rewards.rates);
      return <SheetRow key={k} mark={SOURCE_MARK[k]} name={SOURCE_NAME[k]} under={RATE[k]} right={<span className={s.sheetRight}>{usd === null ? "—" : money(usd)}</span>} />;
    });
}

export function CreatorDrawer({ rewards, onClose }: { rewards: Rewards; onClose: () => void }) {
  return (
    <ChartSheet title="Creator rewards" onClose={onClose} wide>
      <Sources kind="creator" rewards={rewards} />
    </ChartSheet>
  );
}

export interface Joined {
  username: string;
  avatarUrl: string | null;
  joinedAt: string;
}

export function ReferralsDrawer({ rewards, people, plans, onClose }: { rewards: Rewards; people: readonly Joined[]; plans: readonly BadgeReferralRow[]; onClose: () => void }) {
  const router = useRouter();
  const pays = new Map(plans.map((p) => [p.username, p.monthlyUsd]));
  return (
    <ChartSheet title="Referrals" onClose={onClose} wide>
      <Sources kind="referral" rewards={rewards} />
      {people.map((p) => {
        const monthly = pays.get(p.username);
        return (
          <button key={p.username} type="button" className={s.sheetRow} onClick={() => router.push(`/profile/${p.username}`)}>
            <Avatar src={p.avatarUrl} alt={p.username} size={42} />
            <span className={s.sheetWords}>
              <span className={s.sheetName}>@{p.username}</span>
              <br />
              <span className={s.sheetUnder}>Joined {dayWords(localDay(Date.parse(p.joinedAt), new Date().getTimezoneOffset()))}</span>
            </span>
            {monthly ? <span className={s.sheetRight}>{money(monthly)}/mo</span> : null}
          </button>
        );
      })}
    </ChartSheet>
  );
}

export function BoostDrawer({ onInvite, onSubscription, onClose }: { onInvite: (() => void) | null; onSubscription: () => void; onClose: () => void }) {
  const router = useRouter();
  const then = (act: () => void) => () => {
    onClose();
    act();
  };
  return (
    <ChartSheet title="Boost your rewards" onClose={onClose} wide>
      {onInvite ? <SheetRow mark={<Gift size={19} />} name="Invite friends" under={`${PLAN_PAYS} of their subscription`} onClick={then(onInvite)} /> : null}
      <SheetRow mark={<RocketMark size={17} />} name="Launch a token" under={LAUNCH_PAYS} onClick={then(() => router.push("/launchpad?create=coin"))} />
      <SheetRow mark={<BadgeDollarSign size={19} />} name="Price your subscription" under={`${SUB_KEEPS} of every payment`} onClick={then(onSubscription)} />
      <SheetRow mark={<Radio size={19} />} name="Go live" under={`${SUPER_CHAT_CREATOR_PCT}% of every super chat`} onClick={then(() => router.push("/streams/new"))} />
      <SheetRow mark={<Gem size={19} />} name="Open the Vault" under="Turn diamonds into NFTs" onClick={then(() => router.push("/diamonds"))} />
    </ChartSheet>
  );
}
