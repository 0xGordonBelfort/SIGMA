"use client";

// Page four: the people behind the numbers, the reader's plan, and a creator's
// other tools. Who pays them every month, who follows them, who holds what they
// launched; then MAXX AI and its Delta badges (Plans.tsx), and the links.

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BadgeDollarSign, Radio } from "lucide-react";
import { MaxSubscribeDrawer } from "@/components/feed/home/MaxSubscribeDrawer";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";
import { MaxOrb } from "@/components/max/MaxOrb";
import { DeltaGlyph } from "@/components/org/BadgeIcon";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { cardDate } from "@/components/token/phone/holderPosition";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import type { MembershipSummary } from "@/components/wallet/PanelMembershipTab";
import { sampleEngagement } from "@/lib/dashboard/engagement";
import type { DashboardData } from "@/lib/dashboard/types";
import { MAXX_PRICE } from "@/lib/maxx-plan";
import { money, type AudienceAnswer } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { DELTA_WORDS, DeltaDrawer, MatrixDrawer, OrgDrawer } from "./Plans";
import { PriceDrawer } from "./SubPrice";
import { Box, DoorRow } from "./parts";
import s from "./rewards.module.css";

const FIRST = 10;

export function AudiencePage({ creator, founderTools }: { creator: DashboardData; founderTools: ReactNode }) {
  const router = useRouter();
  const { data, failed, reload } = useRead<AudienceAnswer>("/api/rewards/audience");
  // What the reader pays for today: the plans of before, until they move over.
  const paying = useRead<MembershipSummary>("/api/me/subscriptions");
  const [drawer, setDrawer] = useState<"offer" | "delta" | "price" | "matrix" | "org" | null>(null);
  const close = () => setDrawer(null);
  const toOffer = () => setDrawer("offer");
  const [all, setAll] = useState(false);
  const { launches, demo } = creator;
  const people = data?.subscribers ?? [];
  const matrix = paying.data?.matrix ?? null;
  const org = paying.data?.goldOrg ?? null;
  // No launch counts its own hearts yet, so these stand under the Demo switch
  // alone, as they do on the desktop's dashboard.
  const social = demo ? launches.map(sampleEngagement) : [];
  const sum = (of: (e: (typeof social)[number]) => number) => countCompact(social.reduce((a, e) => a + of(e), 0));

  if (failed && !data) return <ReadAgain onAgain={reload} />;
  return (
    <>
      <p className={s.label}>Subscribers</p>
      <p className={s.total}>{data ? data.count.toLocaleString("en-US") : <span className={s.wait} style={{ width: "2.2em" }} role="status" aria-label="Loading" />}</p>
      <div className={s.under}>
        <p className={s.week}>
          {data ? (
            <>
              <span className={s.up}>+{money(data.monthlyCents / 100)}</span> a month
            </>
          ) : null}
        </p>
      </div>
      <div className={s.tiles}>
        <Box name="Followers" figure={data ? countCompact(data.followers) : "—"} under={data ? `+${countCompact(data.newFollowers)} this week` : " "} />
        <Box
          name="Holders"
          figure={countCompact(launches.reduce((a, l) => a + l.holderCount, 0))}
          under={`${launches.length} ${launches.length === 1 ? "launch" : "launches"}`}
        />
        {social.length > 0 ? (
          <>
            <Box name="Hearts" figure={sum((e) => e.hearts)} />
            <Box name="Replies" figure={sum((e) => e.replies)} />
            <Box name="Reposts" figure={sum((e) => e.reposts)} />
            <Box name="Calls" figure={sum((e) => e.calls)} />
          </>
        ) : null}
      </div>

      <div className={s.listHead}>
        <h2 className={s.listTitle}>Plan</h2>
      </div>
      <div className={s.rows}>
        <DoorRow mark={<MaxOrb size={26} frozen />} name="MAXX AI" under={MAXX_PRICE} onClick={toOffer} dialog />
        <DoorRow mark={<DeltaGlyph size={20} title="Delta badge" />} name="Delta badges" under={DELTA_WORDS} onClick={() => setDrawer("delta")} dialog />
        {matrix ? (
          <DoorRow mark={<HollowCheckSeal size={21} strokeWidth={2.2} className="text-[#4ade80]" />} name="Matrix" under={`$${matrix.priceUsd} a month`} onClick={() => setDrawer("matrix")} dialog />
        ) : null}
        {org ? <DoorRow mark={<VerifiedCheck size={21} />} name={org.name} under={`$${org.monthlyUsd} a month`} onClick={() => setDrawer("org")} dialog /> : null}
      </div>

      <div className={s.listHead}>
        <h2 className={s.listTitle}>Tools</h2>
      </div>
      <div className={s.rows}>
        <DoorRow mark={<BadgeDollarSign size={20} />} name="Subscription price" under="What your profile sells" onClick={() => setDrawer("price")} dialog />
        <DoorRow mark={<Radio size={20} />} name="Go live" under="Video or voice room" onClick={() => router.push("/streams/new")} />
        <DoorRow mark={<ThesisMarketGlyph size={20} />} name="Thesis markets" under="Open one on any thesis" onClick={() => router.push("/prediction-markets")} />
      </div>

      <div className={s.listHead}>
        <h2 className={s.listTitle}>Your subscribers</h2>
      </div>
      {!data ? (
        <WaitingRows rows={3} />
      ) : people.length === 0 ? (
        <EmptyList words="No subscribers yet" />
      ) : (
        <div className={s.rows}>
          {(all ? people : people.slice(0, FIRST)).map((p) => (
            <button key={p.username} type="button" className={s.row} onClick={() => router.push(`/profile/${p.username}`)}>
              <Avatar src={p.avatarUrl} alt={p.username} size={40} />
              <span className={s.rowWords}>
                <span className={cn(s.rowName, "block")}>@{p.username}</span>
                <span className={cn(s.rowUnder, "block")}>Since {cardDate(Date.parse(p.since))}</span>
              </span>
              <span className={s.rowRight}>
                <span className={cn(s.rowFigure, "block")}>{money(p.paidCents / 100)}</span>
                <span className={cn(s.rowUnder, "block")}>{money(p.monthlyCents / 100)}/mo</span>
              </span>
            </button>
          ))}
          {people.length > FIRST && !all ? (
            <button type="button" className={s.more} onClick={() => setAll(true)}>
              Show more
            </button>
          ) : null}
        </div>
      )}

      {founderTools ? <div className={s.founder}>{founderTools}</div> : null}

      {drawer === "offer" ? <MaxSubscribeDrawer from="dashboard" onClose={close} /> : null}
      {drawer === "delta" ? <DeltaDrawer team={data?.sampleTeam ?? null} from={paying.data?.deltaSeat?.name ?? null} onOffer={toOffer} onClose={close} /> : null}
      {drawer === "price" ? <PriceDrawer sampleUsd={data?.samplePriceUsd} onOffer={toOffer} onClose={close} /> : null}
      {drawer === "matrix" && matrix ? <MatrixDrawer plan={matrix} onChanged={paying.reload} onClose={close} /> : null}
      {drawer === "org" && org ? <OrgDrawer plan={org} onClose={close} /> : null}
    </>
  );
}
