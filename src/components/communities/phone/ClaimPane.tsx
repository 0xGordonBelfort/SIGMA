"use client";

// A part of a coin's airdrop that waits for the reader, over its room: whoever has none sees
// nothing of it. It stands outside the gate, as the desktop's does (../CommunityPage): the gate is
// the chat's, and a payout is nobody's to keep back.

import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import s from "./community.module.css";
import type { ClaimOf } from "./rules";

// The wallet and the chain come with it: it is fetched where there is an airdrop.
const ClaimAffordance = dynamic(() => import("@/components/marketing/EngagementLeaderboardPanel").then((m) => m.ClaimAffordance));
const PracticeClaim = dynamic(() => import("./PracticeClaim").then((m) => m.PracticeClaim));

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={s.claim} aria-label={title}>
      <p className={s.claimTitle}>{title}</p>
      {children}
    </section>
  );
}

export function ClaimPane({ claim, practice }: { claim: ClaimOf; practice: boolean }) {
  const mine = (children: ReactNode) => <Frame title={`${claim.curated ? "You have a part" : "You earned a part"} of the ${claim.label} airdrop`}>{children}</Frame>;
  if (practice) return mine(<PracticeClaim />);
  return (
    <ClaimAffordance
      ticker={claim.ticker}
      label={claim.label}
      curated={claim.curated}
      mint={claim.mint}
      founder={null}
      leafOnly
      frame={mine}
      // Nobody knows yet whether this wallet has one: it says whose airdrop it is, and no more.
      notRecordedFrame={(children) => <Frame title={`The ${claim.label} airdrop`}>{children}</Frame>}
    />
  );
}
