"use client";

// The $18 plan: the green checkmark, and a subscription of the reader's own to
// sell on their profile. One slide starts it; whoever has it sees what it costs,
// until when, and the way out.
//
// The paying is the badges storefront's (org/useMatrixPlan.ts), so nothing here
// signs or charges by itself. While a payment is on its way the page keeps this
// mounted (AudiencePage), closed or not: it is followed to its end.

import { useEffect, useRef, useState } from "react";
import { BadgeDollarSign } from "lucide-react";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { BY_CARD, useMatrixPlan } from "@/components/org/useMatrixPlan";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import type { MembershipSummary } from "@/components/wallet/PanelMembershipTab";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Foot, Lead, type Other, type Said, type Slide } from "./DrawerParts";
import { YourPlan } from "./Plans";
import { SheetRow } from "./parts";
import c from "./controls.module.css";

export type MatrixPlan = NonNullable<MembershipSummary["matrix"]>;

const YOURS = "The green checkmark is yours";

/** How often a payment that has left is asked after: soon at first, then less. */
const again = (tries: number) => (tries < 12 ? 5_000 : 20_000);

export function MatrixDrawer({
  open,
  plan,
  paidByCard,
  onPaying,
  onChanged,
  onClose,
}: {
  open: boolean;
  /** The reader's own, while they have it. */
  plan: MatrixPlan | null;
  /** Back from Stripe's page with it paid, before or after the account has it. */
  paidByCard: boolean;
  /** A payment is on its way. */
  onPaying: (now: boolean) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const due = plan !== null && plan.renewalDue && !plan.cancelPending;
  const pay = useMatrixPlan({ open, renews: due, phone: true });
  const [by, setBy] = useState<"balance" | "card" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // How the last payment from the balance ended, when it was not one: kept until
  // the next, for a drawer that was closed at the time.
  const [unpaid, setUnpaid] = useState(false);
  const [tries, setTries] = useState(0);
  const cancelled = useRef(false);
  const { usdcStatus: money$, matrixStatus } = pay;

  const balance = pay.wallet.usdcBalance;
  const short = balance !== null && balance < pay.price;
  const enough = balance !== null && !short && pay.canPayUsdc;
  const from = due ? "balance" : (by ?? (enough ? "balance" : "card"));

  useEffect(() => onPaying(money$ !== "idle"), [money$, onPaying]);

  // It has left the wallet and is not on the account yet. It is known by its own
  // signature, so asking after it never charges again; and it is asked after
  // until it is one or the other, paid or not.
  const [finishing, setFinishing] = useState(false);
  useEffect(() => {
    if (money$ === "idle") setFinishing(false);
    if (money$ !== "unknown") return;
    setFinishing(true);
    const id = window.setTimeout(() => {
      setTries((n) => n + 1);
      void pay.settleUsdc();
    }, again(tries));
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pay` is new on every draw; what it may do changes with its status alone.
  }, [money$, tries]);

  const was = useRef(money$);
  useEffect(() => {
    const before = was.current;
    was.current = money$;
    if (before === "idle" || money$ !== "idle") return;
    setTries(0);
    setUnpaid(pay.usdcError !== null);
    if (pay.usdcError) return;
    setDone(due ? "Renewed" : YOURS);
    onChanged();
  }, [money$, pay.usdcError, due, onChanged]);

  // The checkout answered that the account has the plan already.
  const has = matrixStatus === "active" && !plan;
  useEffect(() => {
    if (has) onChanged();
  }, [has, onChanged]);

  if (!open) return null;

  const close = () => {
    // Read again once it is out of sight: a plan that ended at once would leave
    // nothing here to say so.
    if (cancelled.current) onChanged();
    onClose();
  };
  const cancel = async () => {
    if (!plan) return false;
    const ok = await fetch(`/api/subscriptions/${plan.id}/cancel`, { method: "POST" }).then(
      (r) => r.ok,
      () => false
    );
    cancelled.current = ok;
    return ok;
  };

  const card = from === "card" && money$ === "idle";
  const slide: Slide = card
    ? {
        id: "card",
        label: matrixStatus === "loading" ? "Opening checkout…" : `Slide to pay $${pay.price} by card`,
        ready: matrixStatus === "idle",
        busy: matrixStatus === "loading",
        go: () => void pay.startMatrixCheckout(),
      }
    : {
        id: "balance",
        label:
          finishing || money$ === "unknown"
            ? "Finishing your payment…"
            : money$ === "sending"
              ? "Paying…"
              : enough
                ? `Slide to ${due ? "renew for" : "pay"} $${pay.price}`
                : short
                  ? "Not enough in your balance"
                  : "Opening your wallet…",
        ready: enough && money$ === "idle",
        busy: money$ !== "idle",
        go: () => {
          setUnpaid(false);
          void pay.payWithUsdc(pay.price);
        },
      };
  const other: Other | null = !card && short && money$ === "idle" ? { label: "Add money", ready: true, go: () => openFundingSheet() } : null;
  const said: Said | null =
    card && pay.matrixError
      ? { kind: "err", text: `Card didn't open. Try again${enough ? ", or use your balance" : ""}` }
      : unpaid && money$ === "idle"
        ? { kind: "err", text: `Nothing was charged. Try again${due || card ? "" : ", or pay by card"}` }
        : done || (plan && paidByCard)
          ? { kind: "ok", text: done ?? YOURS }
          : null;

  return (
    <ChartSheet title="Matrix" onClose={close} wide>
      {plan ? (
        <YourPlan
          plan={{ usd: plan.priceUsd, until: plan.currentPeriodEnd, card: plan.method === "STRIPE", ends: plan.cancelPending, late: plan.status === "GRACE_PERIOD" }}
          cancel={cancel}
          renew={due ? slide : null}
          said={said}
        />
      ) : (
        <>
          <Lead name="Personal plan" figure={`$${pay.price}`} of="/month" />
          <div>
            <SheetRow mark={<HollowCheckSeal size={22} strokeWidth={2.2} className="text-[#4ade80]" />} name="Green checkmark" under="Beside your name" right={<></>} />
            <SheetRow mark={<BadgeDollarSign size={20} />} name="Your own subscription" under="On your profile, at your price" right={<></>} />
          </div>
          {done || matrixStatus === "active" ? (
            // Paid out of the balance while a card began to pay for it: the plan is on, and not by that payment.
            <Foot said={pay.usdcError === BY_CARD ? { kind: "err", text: BY_CARD } : { kind: "ok", text: done ?? YOURS }} slide={null} />
          ) : paidByCard ? (
            <Foot said={null} slide={{ id: "adding", label: "Adding your plan…", ready: false, busy: true, go: () => undefined }} />
          ) : (
            <>
              <div className={c.choice} role="radiogroup" aria-label="Pay with">
                {(["balance", "card"] as const).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={from === k} disabled={money$ !== "idle" || matrixStatus === "loading"} className={cn(c.choiceItem, from === k && c.choiceOn)} onClick={() => setBy(k)}>
                    {k === "card" ? "Card" : balance === null ? "Balance" : `Balance ${money(balance)}`}
                  </button>
                ))}
              </div>
              <Foot said={said} slide={slide} other={other} />
            </>
          )}
        </>
      )}
    </ChartSheet>
  );
}
