"use client";

// What the reader's own profile sells: a monthly subscription, on or off, at a
// price they set. The desktop's card is settings/CreatorSubsCard.tsx; both save
// through PUT /api/creator-subs/settings.
//
// Nothing is saved by a tap (founder, 2026-12-25: "We should be using the slide
// buttons more"). Under the Demo switch an account that cannot sell yet sees the
// sample's price, and a save there sends nothing.

import { useState } from "react";
import type { CreatorSubsState } from "@/app/(app)/settings/CreatorSubsCard";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import { CREATOR_SUB_MAX_USD, CREATOR_SUB_MIN_USD, creatorSubSplit } from "@/lib/pricing";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Amount, Foot, Lead, type Said, type Slide } from "./DrawerParts";
import { SAMPLE_MS, WithMatrix } from "./Plans";
import c from "./controls.module.css";

const READ = "/api/creator-subs/settings";
const QUICK = [5, 10, 25] as const;

/** A price as typed, in cents. Null for one that cannot be charged. */
function centsOf(typed: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(typed)) return null;
  const cents = Math.round(Number(typed) * 100);
  return cents >= CREATOR_SUB_MIN_USD * 100 && cents <= CREATOR_SUB_MAX_USD * 100 ? cents : null;
}

/** "$5", "$7.50". */
const priced = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : money(cents / 100));

type Saved = Pick<CreatorSubsState, "enabled" | "priceUsd">;

async function send(enabled: boolean, cents: number): Promise<string | null> {
  const res = await fetch(READ, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled, priceUsd: cents / 100 }) }).catch(() => null);
  if (res?.ok) return null;
  const { error } = ((await res?.json().catch(() => null)) ?? {}) as { error?: string };
  return error === "NOT_ENTITLED" ? "This comes with Matrix" : "Couldn't save it. Try again";
}

function Price({ state, sample, onSaved }: { state: Saved & Pick<CreatorSubsState, "payoutWalletMissing">; sample: boolean; onSaved: () => void }) {
  // What the last save set, until the read behind it says the same.
  const [set, setSet] = useState<Saved | null>(null);
  const now = set ?? state;
  // Picked here and not saved yet; undefined is as it is saved.
  const [on, setOn] = useState<boolean | undefined>(undefined);
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);

  const was = now.priceUsd === null ? null : Math.round(now.priceUsd * 100);
  const text = typed ?? (now.priceUsd === null ? "" : String(now.priceUsd));
  const cents = centsOf(text);
  const wants = on ?? now.enabled;
  const turns = wants !== now.enabled;
  // Turning it off takes no price: the one it had stands.
  const price = turns && !wants ? (cents ?? was) : cents;

  const save = async () => {
    if (price === null) return;
    setSaving(true);
    setSaid(null);
    const why = sample ? await new Promise<null>((done) => window.setTimeout(() => done(null), SAMPLE_MS)) : await send(wants, price);
    setSaving(false);
    if (why) {
      setSaid({ kind: "err", text: why });
      return;
    }
    setSet({ enabled: wants, priceUsd: price / 100 });
    setOn(undefined);
    setTyped(undefined);
    setSaid({ kind: "ok", text: turns ? (wants ? "On. Your profile sells it now" : "Off. Nobody new can subscribe") : wants ? `Saved. New subscribers pay ${priced(price)}` : "Saved" });
    onSaved();
  };

  const nowhere = state.payoutWalletMissing === true && wants;
  const slide: Slide | null =
    !turns && price === was
      ? null
      : {
          id: turns ? (wants ? "on" : "off") : "price",
          tone: turns && !wants ? "rose" : "green",
          label: saving
            ? "Saving…"
            : nowhere
              ? "Set up your wallet first"
              : price === null
                ? `Pick $${CREATOR_SUB_MIN_USD} to $${CREATOR_SUB_MAX_USD}`
                : turns
                  ? wants
                    ? `Slide to start at ${priced(price)}`
                    : "Slide to turn it off"
                  : `Slide to save ${priced(price)} a month`,
          ready: !saving && price !== null && !nowhere,
          busy: saving,
          go: () => void save(),
        };

  return (
    <>
      <Lead name="Your profile's subscription" figure={cents === null ? (text ? "—" : "No price yet") : priced(cents)} of={text ? "/month" : undefined}>
        <p className={c.sub}>{cents === null ? `From $${CREATOR_SUB_MIN_USD} to $${CREATOR_SUB_MAX_USD}` : `You keep ${money(creatorSubSplit(cents).creatorNetCents / 100)} of each payment`}</p>
      </Lead>
      <div className={c.choice} role="radiogroup" aria-label="Subscription">
        {[true, false].map((v) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={wants === v}
            disabled={saving}
            className={cn(c.choiceItem, wants === v && c.choiceOn)}
            onClick={() => {
              setOn(v);
              setSaid(null);
            }}
          >
            {v ? "On" : "Off"}
          </button>
        ))}
      </div>
      <Amount
        typed={text}
        onType={(v) => {
          setTyped(v);
          setSaid(null);
        }}
        quick={QUICK}
        label="Price a month in dollars"
      />
      <Foot said={said} slide={slide} />
    </>
  );
}

export function PriceDrawer({ sampleUsd, onPlan, onClose }: { sampleUsd: number | undefined; /** To the plan it comes with. */ onPlan: () => void; onClose: () => void }) {
  const { data, failed, reload } = useRead<CreatorSubsState>(READ);
  return (
    <ChartSheet title="Subscription price" onClose={onClose} wide>
      {!data ? (
        failed ? (
          <ReadAgain onAgain={reload} />
        ) : (
          <WaitingRows rows={2} />
        )
      ) : data.entitled ? (
        <Price state={data} sample={false} onSaved={reload} />
      ) : sampleUsd !== undefined ? (
        <Price state={{ enabled: true, priceUsd: sampleUsd }} sample onSaved={() => undefined} />
      ) : (
        <WithMatrix figure="Your own price" words={`Charge $${CREATOR_SUB_MIN_USD} to $${CREATOR_SUB_MAX_USD} a month on your profile`} onGet={onPlan} />
      )}
    </ChartSheet>
  );
}
