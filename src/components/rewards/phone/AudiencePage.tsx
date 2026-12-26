"use client";

// Page four: the people behind the numbers, and a creator's other tools. Who
// pays them every month, who follows them, who holds what they launched; then
// the dashboard's settings and links.

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BadgeCheck, BadgeDollarSign, Building2, Radio, TicketCheck } from "lucide-react";
import { useBadgesLauncher } from "@/components/dock/BadgesDockView";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { cardDate } from "@/components/token/phone/holderPosition";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { sampleEngagement } from "@/lib/dashboard/engagement";
import type { DashboardData } from "@/lib/dashboard/types";
import { money, type AudienceAnswer } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Box, DoorRow } from "./parts";
import s from "./rewards.module.css";

const CreatorSubsCard = dynamic(() => import("@/app/(app)/settings/CreatorSubsCard").then((m) => m.CreatorSubsCard), { ssr: false, loading: () => <WaitingRows rows={2} /> });
const PanelMembershipTab = dynamic(() => import("@/components/wallet/PanelMembershipTab").then((m) => m.PanelMembershipTab), {
  ssr: false,
  loading: () => <WaitingRows rows={2} />,
});

const FIRST = 10;

export function AudiencePage({ creator, founderTools }: { creator: DashboardData; founderTools: ReactNode }) {
  const router = useRouter();
  const badges = useBadgesLauncher();
  const { data, failed, reload } = useRead<AudienceAnswer>("/api/rewards/audience");
  const [drawer, setDrawer] = useState<"price" | "membership" | null>(null);
  const [all, setAll] = useState(false);
  const { launches, demo } = creator;
  const people = data?.subscribers ?? [];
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
        <h2 className={s.listTitle}>Tools</h2>
      </div>
      <div className={s.rows}>
        <DoorRow mark={<BadgeDollarSign size={20} />} name="Subscription price" under="What your profile sells" onClick={() => setDrawer("price")} dialog />
        <DoorRow mark={<TicketCheck size={20} />} name="Membership" under="Your badge and its billing" onClick={() => setDrawer("membership")} dialog />
        <DoorRow mark={<BadgeCheck size={20} />} name="Get verified" under="Matrix, Gold and Team Delta" onClick={badges.open} dialog />
        <DoorRow mark={<Radio size={20} />} name="Go live" under="Video or voice room" onClick={() => router.push("/streams/new")} />
        <DoorRow mark={<ThesisMarketGlyph size={20} />} name="Thesis markets" under="Open one on any thesis" onClick={() => router.push("/prediction-markets")} />
        <DoorRow mark={<Building2 size={20} />} name="Organization" under="Your team and its badges" onClick={() => router.push("/orgs")} />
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

      {drawer === "price" ? (
        <ChartSheet title="Subscription price" onClose={() => setDrawer(null)} wide>
          <div className={s.engine}>
            <CreatorSubsCard />
          </div>
        </ChartSheet>
      ) : null}
      {drawer === "membership" ? (
        <ChartSheet title="Membership" onClose={() => setDrawer(null)} wide>
          <div className={s.engine}>
            <PanelMembershipTab />
          </div>
        </ChartSheet>
      ) : null}
      {badges.modal}
    </>
  );
}
