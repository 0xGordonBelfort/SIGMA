"use client";

// The account's plan. Its row opens the one it has: what it costs, until when, and the way out of
// it; with none, the two there are. They are the dashboard's own drawers (rewards/phone/Plans.tsx,
// Matrix.tsx), so a plan is paid for, renewed and cancelled the same way from both.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BadgeDollarSign } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { MaxSubscribeDrawer } from "@/components/feed/home/MaxSubscribeDrawer";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { keptPayment } from "@/components/org/matrixPayment";
import { Foot, Lead } from "@/components/rewards/phone/DrawerParts";
import { DeltaDrawer, MATRIX_PRICE, MaxxDrawer, YourPlan, type Teammate } from "@/components/rewards/phone/Plans";
import { SheetRow } from "@/components/rewards/phone/parts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import { BlackCheck } from "@/components/verification/BlackCheck";
import type { MembershipSummary } from "@/components/wallet/PanelMembershipTab";
import { MAXX_PRICE } from "@/lib/maxx-plan";
import { nap } from "./pretend";
import { Over } from "./SettingsFrame";

// It pays, so it carries a wallet's libraries: its own piece, fetched behind the page.
const Matrix = warmableLazy(
  () => import("@/components/rewards/phone/Matrix"),
  (m) => m.MatrixDrawer
);

const green = <HollowCheckSeal size={22} strokeWidth={2.2} className="text-[#4ade80]" />;

/** What the account pays for. `sampleTeam` is who has its Delta badges, under the Demo switch: nobody
 *  can have MAXX AI yet (rewards/phone/Plans.tsx), so only an account with no plan of its own is
 *  drawn with that one, and only there. */
export function usePlan(sampleTeam: readonly Teammate[] | null) {
  const { data, failed, reload } = useRead<MembershipSummary>("/api/me/subscriptions");
  const [saved, setSaved] = useState<readonly Teammate[] | null>(null);
  const [ends, setEnds] = useState(false);
  const [until] = useState(() => new Date(Date.now() + 23 * 86_400_000).toISOString());
  const matrix = data?.matrix ?? null;
  const team = matrix || (!data && !failed) ? null : (saved ?? sampleTeam);
  return { read: data !== null, failed, reload, matrix, team, setSaved, ends, setEnds, until };
}
export type Plan = ReturnType<typeof usePlan>;

/** "plan" is whichever the account has. */
export type PlanDoor = "plan" | "matrix" | "maxx" | "offer" | "delta";

/** A practice run's: the plan's own drawer, and its slides send nothing. */
function Pretend({ matrix, onClose }: { matrix: Plan["matrix"]; onClose: () => void }) {
  const [at, setAt] = useState<"asked" | "busy" | "done">("asked");
  const pay = async () => {
    setAt("busy");
    await nap();
    setAt("done");
  };
  return (
    <ChartSheet title="Matrix" onClose={onClose} wide>
      {matrix ? (
        <YourPlan plan={{ usd: matrix.priceUsd, until: matrix.currentPeriodEnd, card: matrix.method === "STRIPE", ends: matrix.cancelPending, late: matrix.status === "GRACE_PERIOD" }} cancel={() => nap().then(() => true)} />
      ) : (
        <>
          <Lead name="Personal plan" figure={MATRIX_PRICE.split(" ")[0]} of="/month" />
          <div>
            <SheetRow mark={green} name="Green checkmark" under="Beside your name" right={<></>} />
            <SheetRow mark={<BadgeDollarSign size={20} />} name="Your own subscription" under="On your profile, at your price" right={<></>} />
          </div>
          <Foot
            said={at === "done" ? { kind: "ok", text: "The green checkmark is yours" } : null}
            slide={at === "done" ? null : { id: "card", label: at === "busy" ? "Opening checkout…" : `Slide to pay ${MATRIX_PRICE.split(" ")[0]} by card`, ready: at === "asked", busy: at === "busy", go: () => void pay() }}
          />
        </>
      )}
    </ChartSheet>
  );
}

export function PlanDrawers({
  plan,
  open,
  paid,
  cannot,
  go,
  onClose,
}: {
  plan: Plan;
  open: PlanDoor | null;
  /** Back from the card's own page with it paid, before or after the account has it. */
  paid: boolean;
  /** Back from it because no card can be taken. */
  cannot: boolean;
  go: (to: PlanDoor) => void;
  onClose: () => void;
}) {
  const { read, failed, reload, matrix, team, setSaved, ends, setEnds, until } = plan;
  const [drawn] = useState(practiceOn);
  const [onItsWay, setOnItsWay] = useState(false);
  // One that a closed page left behind is finished by the drawer, unseen.
  const [left, setLeft] = useState(false);
  useEffect(() => {
    if (drawn) return;
    if (keptPayment()) setLeft(true);
    const id = window.setTimeout(() => void Matrix.warm(), 1_200);
    return () => window.clearTimeout(id);
  }, [drawn]);
  // Stripe tells the server a moment after it sends the reader back.
  const adding = paid && !matrix;
  useEffect(() => {
    if (!adding) return;
    const id = window.setInterval(reload, 3_000);
    return () => window.clearInterval(id);
  }, [adding, reload]);

  const at = open !== "plan" ? open : matrix ? "matrix" : team ? "maxx" : "plan";
  return (
    <>
      {at === "plan" ? (
        <Over>
          <ChartSheet title="Plan" onClose={onClose} wide>
            {read ? (
              <div>
                <SheetRow mark={green} name="Matrix" under={MATRIX_PRICE} onClick={() => go("matrix")} />
                <SheetRow mark={<BlackCheck size={23} title="" />} name="MAXX AI" under={MAXX_PRICE} onClick={() => go("offer")} />
              </div>
            ) : failed ? (
              <ReadAgain onAgain={reload} />
            ) : (
              <WaitingRows rows={2} />
            )}
            <Foot said={cannot ? { kind: "err", text: "Can't start a plan right now. Nothing was charged" } : null} slide={null} />
          </ChartSheet>
        </Over>
      ) : null}
      {/* Closed or not, it follows a payment that is on its way to its end. */}
      {at === "matrix" || onItsWay || left
        ? createPortal(
            <>
              {!drawn ? (
                <Matrix.Component open={at === "matrix"} plan={matrix} paidByCard={paid} onPaying={setOnItsWay} onChanged={reload} onClose={onClose} />
              ) : at === "matrix" ? (
                <Pretend matrix={matrix} onClose={onClose} />
              ) : null}
              {at === "matrix" ? <ScrollLock /> : null}
            </>,
            document.body
          )
        : null}
      {at === "maxx" && team ? (
        <Over>
          <MaxxDrawer given={team.length} until={until} ends={ends} onTeam={() => go("delta")} onEnds={() => setEnds(true)} onClose={onClose} />
        </Over>
      ) : null}
      {at === "delta" && team ? (
        <Over>
          <DeltaDrawer team={team} onSaved={setSaved} onClose={onClose} />
        </Over>
      ) : null}
      {at === "offer" ? <MaxSubscribeDrawer from="dashboard" onClose={onClose} /> : null}
    </>
  );
}
