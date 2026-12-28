"use client";

// Send, to somebody on Sigma: whatever there is in the reader's wallet.
//
// Founder, 2026-12-27: "go to any profile and if your following them, where it once said
// follow it should say send and then you can click on that and send them whatever you want
// out of your wallet. Usdc, any token, any nft or diamond pts."
//
// The screen is Send's own (SendPad), with what goes under the figure: a tap on that opens
// the wallet (wallet/phone). A token is counted in dollars, as everywhere; Diamond Points
// in themselves; and an NFT goes whole, so it stands where the figure and the keys were.
//
// ⚠️ DRAWN, for a practice run alone (MoreCash asks). Cash has its way out, the server's
// withdrawal. A token or an NFT would leave the reader's own wallet, and Diamond Points are
// worked out from what somebody did: nothing hands them on yet.

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import m from "@/components/diamonds/phone/market.module.css";
import { Art, GemClip, Stage } from "@/components/diamonds/phone/parts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { amountOf, shareOf, textOf } from "@/components/token/phone/phoneTradeMath";
import s from "@/components/token/phone/phoneTrade.module.css";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { coinsOf, figureOf, hasText, isCounted, payName, refusal, type Pay } from "@/components/wallet/phone/purse";
import ps from "@/components/wallet/phone/purse.module.css";
import { PayArt, PurseRows } from "@/components/wallet/phone/PurseRows";
import { useSamplePurse } from "@/components/wallet/phone/purseSamples";
import { TIERS } from "@/lib/diamonds/tiers";
import { cn } from "@/lib/utils";
import f from "./funds.module.css";
import type { Payee } from "./MoreCash";
import { MOST, PadHead, PadKeys, PadShares } from "./SendPad";
import { Sent } from "./Sent";

/** What an amount of it is typed in. */
const unitOf = (pay: Pay) => (pay.kind === "points" ? "points" : pay.kind === "nft" ? "whole" : "usd");

export function SendAny({ person, onBack, onClose }: { person: Payee; onBack: () => void; onClose: () => void }) {
  const { data } = useRead<{ user?: { username: string } }>("/api/me");
  const purse = useSamplePurse(data?.user?.username ?? null);
  const [payKey, setPayKey] = useState("cash");
  const pay = purse.find((one) => one.key === payKey) ?? purse[0];
  const typing = useTyping("", { most: MOST });
  const [share, setShare] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [at, setAt] = useState<"open" | "busy" | "sent">("open");
  const busy = at === "busy";
  const name = `@${person.username}`;
  const amount = amountOf(typing.text);
  const no = isCounted(pay) ? refusal(pay, amount) : null;
  const coins = pay.kind === "token" ? coinsOf(amount, pay) : null;

  if (at === "sent") {
    if (pay.kind === "nft") return <Sent title="Sent" figure={pay.name} name words={`On its way to ${name}`} onDone={onClose} />;
    const points = pay.kind === "points";
    return <Sent title="Sent" figure={points ? `${amount.toLocaleString("en-US")} diamond pts` : usdFull(amount)} name={points} words={`${coins ? `${coins} on` : "On"} ${points ? "their" : "its"} way to ${name}`} onDone={onClose} />;
  }

  const go = async () => {
    if (at !== "open" || no) return;
    setAt("busy");
    await new Promise((r) => window.setTimeout(r, 900));
    setAt("sent");
  };
  const pick = (one: Pay) => {
    // Dollars are not points: another count starts empty.
    if (unitOf(one) !== unitOf(pay)) typing.write("");
    setPayKey(one.key);
    setShare(null);
    setPicking(false);
  };
  const what = (
    <button type="button" className={cn(f.what, pay.kind === "nft" && f.whatPlain)} aria-haspopup="dialog" aria-label={`${payName(pay)}, send something else`} disabled={busy} onClick={() => setPicking(true)}>
      {pay.kind === "nft" ? null : <PayArt of={pay} size={27} />}
      <span className={f.whatName}>{payName(pay)}</span>
      <ChevronDown size={17} strokeWidth={2.5} className={f.whatMore} aria-hidden="true" />
    </button>
  );
  return (
    <div className={s.pad} role="dialog" aria-modal="true" aria-label={`Send to ${name}`}>
      <PadHead picture={<Avatar src={person.avatarUrl} alt={person.username} size={48} className="!rounded-[12px]" />} name={name} under={person.displayName ?? "On Sigma"} busy={busy} onBack={onBack} />
      {isCounted(pay) ? (
        <>
          <div className={s.padAmountArea}>
            <div className={ps.figure}>
              {pay.kind === "points" ? <DiamondGlyph size={30} className={ps.gem} /> : null}
              <PadAmount figure={figureOf(pay, typing.text)} typing={typing} disabled={busy} className={typing.text !== "" && s.padAmountOn} />
            </div>
            {what}
            <p className={f.aside}>{coins}</p>
          </div>
          <PadShares
            on={share}
            off={busy || !pay.has}
            onShare={(pct) => {
              const part = shareOf(pay.has, pct);
              if (part === null) return;
              typing.write(pay.kind === "points" ? String(Math.floor(part)) : textOf(part, MOST));
              setShare(pct);
            }}
          />
          <PadKeys
            whole={pay.kind === "points"}
            onPress={(key) => {
              if (busy) return;
              typing.press(key);
              setShare(null);
            }}
          />
          <div className={s.padAvail}>
            <span>{hasText(pay)} available</span>
          </div>
        </>
      ) : (
        <div className={f.whole}>
          {/* As on its own page in the marketplace. */}
          <Stage glow={pay.tier ? TIERS[pay.tier].rgb : undefined}>
            {pay.tier ? (
              <GemClip tier={pay.tier} size={276} />
            ) : pay.face ? (
              <span className={m.picture}>
                <Art face={pay.face} imageUrl={pay.imageUrl} />
              </span>
            ) : null}
          </Stage>
          {what}
          <p className={f.aside}>{pay.floorUsd === null ? null : `Floor ${usdFull(pay.floorUsd)}`}</p>
        </div>
      )}
      <div className={s.padFoot}>
        <SlideToConfirm label={busy ? "Sending\u2026" : (no ?? "Slide to send")} side="buy" ready={!no && !busy} busy={busy} onConfirm={() => void go()} />
      </div>
      {picking ? (
        <ChartSheet title="Your wallet" onClose={() => setPicking(false)}>
          <PurseRows purse={purse} onPick={pick} />
        </ChartSheet>
      ) : null}
    </div>
  );
}
