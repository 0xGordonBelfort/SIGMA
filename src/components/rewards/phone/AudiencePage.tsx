"use client";

// Page four: the people behind the numbers, the reader's plan, and a creator's
// other tools. Who pays them every month, who follows them, who holds what they
// launched; then the two plans and the Delta badges (Plans.tsx, Matrix.tsx), and
// the links.

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BadgeDollarSign, Radio } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { MaxSubscribeDrawer } from "@/components/feed/home/MaxSubscribeDrawer";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";
import { MaxOrb } from "@/components/max/MaxOrb";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { DeltaGlyph } from "@/components/org/BadgeIcon";
import { keptPayment } from "@/components/org/matrixPayment";
import { openPerson } from "@/components/profile/phone/openPerson";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { cardDate } from "@/components/token/phone/holderPosition";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import type { MembershipSummary } from "@/components/wallet/PanelMembershipTab";
import { sampleEngagement } from "@/lib/dashboard/engagement";
import type { DashboardData } from "@/lib/dashboard/types";
import { MAXX_DELTA, MAXX_PRICE } from "@/lib/maxx-plan";
import { money, type AudienceAnswer } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { DeltaDrawer, MATRIX_PRICE, MaxxDrawer, extraBadges, maxxUsd, planDay, type Teammate } from "./Plans";
import { PriceDrawer } from "./SubPrice";
import { Box, DoorRow } from "./parts";
import s from "./rewards.module.css";

const FIRST = 10;

// It pays, so it carries a wallet's libraries: its own piece, fetched behind the
// page.
const Matrix = warmableLazy(
  () => import("./Matrix"),
  (m) => m.MatrixDrawer
);

export function AudiencePage({ creator, founderTools }: { creator: DashboardData; founderTools: ReactNode }) {
  const router = useRouter();
  const { data, failed, reload } = useRead<AudienceAnswer>("/api/rewards/audience");
  // What the reader pays for today.
  const paying = useRead<MembershipSummary>("/api/me/subscriptions");
  const [drawer, setDrawer] = useState<"offer" | "maxx" | "delta" | "price" | "matrix" | null>(null);
  const close = () => setDrawer(null);
  const [onItsWay, setOnItsWay] = useState(false);
  // One that a closed page left behind is finished by the drawer, unseen.
  const [left, setLeft] = useState(false);
  const back = useSearchParams().get("matrix");
  const [paidByCard, setPaidByCard] = useState(false);
  useEffect(() => {
    if (keptPayment()) setLeft(true);
    if (back === "success" || back === "cancel") {
      setPaidByCard(back === "success");
      setDrawer("matrix");
      // Said once: a reload of the page is not another payment.
      const url = new URL(window.location.href);
      url.searchParams.delete("matrix");
      window.history.replaceState(null, "", url);
    }
    const id = window.setTimeout(() => void Matrix.warm(), 1_200);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what the page was opened with.
  }, []);
  const [all, setAll] = useState(false);
  const { launches, demo } = creator;
  const people = data?.subscribers ?? [];
  const matrix = paying.data?.matrix ?? null;
  // Stripe tells the server a moment after it sends the reader back.
  const adding = paidByCard && !matrix;
  const askAgain = paying.reload;
  useEffect(() => {
    if (!adding) return;
    const id = window.setInterval(askAgain, 3_000);
    return () => window.clearInterval(id);
  }, [adding, askAgain]);
  // Nobody can have MAXX AI yet (Plans.tsx), so the plan that is managed here is
  // the Demo switch's, for an account that pays for no real one. What is saved
  // in its drawers stays for as long as the page does.
  const [saved, setSaved] = useState<readonly Teammate[] | null>(null);
  const [ends, setEnds] = useState(false);
  const [until] = useState(() => new Date(Date.now() + 23 * 86_400_000).toISOString());
  const team = matrix || (!paying.data && !paying.failed) ? null : (saved ?? data?.sampleTeam ?? null);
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
        {/* Not for an account with MAXX AI: that plan has all of this one, and a
            badge of its own. */}
        {team ? null : (
          <DoorRow
            mark={<HollowCheckSeal size={21} strokeWidth={2.2} className="text-[#4ade80]" />}
            name="Matrix"
            under={!matrix ? MATRIX_PRICE : matrix.cancelPending ? `Ends ${planDay(matrix.currentPeriodEnd)}` : `Your plan · $${matrix.priceUsd} a month`}
            onClick={() => setDrawer("matrix")}
            dialog
          />
        )}
        <DoorRow
          mark={<MaxOrb size={26} frozen />}
          name="MAXX AI"
          badge={<BlackCheck size={18} title="Black checkmark" />}
          under={!team ? MAXX_PRICE : ends ? `Ends ${planDay(until)}` : `Your plan · $${maxxUsd(team.length)} a month`}
          onClick={() => setDrawer(team ? "maxx" : "offer")}
          dialog
        />
        <DoorRow
          mark={<DeltaGlyph size={20} title="Delta badge" />}
          name="Delta badges"
          under={team ? `${team.length} given${extraBadges(team.length) > 0 ? ` · ${extraBadges(team.length)} at $${MAXX_DELTA.eachUsd} a month` : ""}` : `${MAXX_DELTA.free} free with MAXX AI`}
          off={!team}
          onClick={() => setDrawer(team ? "delta" : "offer")}
          dialog
        />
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
            <button key={p.username} type="button" className={s.row} onClick={() => openPerson(p.username)}>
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
      {drawer === "maxx" && team ? <MaxxDrawer given={team.length} until={until} ends={ends} onTeam={() => setDrawer("delta")} onEnds={() => setEnds(true)} onClose={close} /> : null}
      {drawer === "delta" && team ? <DeltaDrawer team={team} onSaved={setSaved} onClose={close} /> : null}
      {drawer === "price" ? <PriceDrawer sampleUsd={data?.samplePriceUsd} onPlan={() => setDrawer("matrix")} onClose={close} /> : null}
      {drawer === "matrix" || onItsWay || left ? (
        <Matrix.Component open={drawer === "matrix"} plan={matrix} paidByCard={paidByCard} onPaying={setOnItsWay} onChanged={askAgain} onClose={close} />
      ) : null}
    </>
  );
}
