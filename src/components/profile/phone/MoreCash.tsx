"use client";

// The cash card's "…": take cash out to a wallet, send it to somebody on Sigma,
// or connect an app (./ConnectApps). Cash goes in steps: whose address, how
// much, and the slide.
//
// Nobody picks a network (founder, 2026-12-26: "if everything is dominated in
// usd front end and swapped in the back end before use, [why] when off ramping
// do we see a few different options?"). The address says it. Only one that
// starts with 0x is asked about: it is the same address on four networks, and
// dollars sent on the wrong one are lost.
//
// It leaves through the server's own withdrawal (execution/useWithdraw: the
// balance is held, the wallet signs, and the transfer is settled once it is on
// the chain), as the desktop's window does.
//
// ⚠️ ONE BALANCE IS WHAT IS DRAWN, and what a practice run shows. The server
// pays a withdrawal with the dollars that are on that network already; nothing
// brings the others over first. Until something does, what can leave is what is
// there, and the amount says so. And to a person it is cash alone that leaves today:
// everything else in the wallet (./SendAny) is drawn.

import { PublicKey } from "@solana/web3.js";
import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Blocks, ClipboardPaste, SendHorizontal } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { ASK_HANDLE, PersonSheet, type Picked } from "@/components/rewards/phone/PersonSheet";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { useWithdraw } from "@/lib/execution/useWithdraw";
import { invalidateLedgerBalance, microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { useLedgerCustody } from "@/lib/ledger/useLedgerCustody";
import { isValidAddressFor } from "@/lib/wallets/chains";
import { cn } from "@/lib/utils";
import { addressProblem, networksOf, refusalWords, type Verb } from "./cashOut";
import { ConnectApps, type XReturn } from "./ConnectApps";
import { depositNetworks, type DepositNetwork } from "./deposit";
import f from "./funds.module.css";
import { usePortalRoot } from "./layerRoot";
import { SendPad } from "./SendPad";
import { Sent } from "./Sent";
import { useDepositAddress } from "./useDepositAddress";
import { Way } from "./Way";

/** Somebody on Sigma, and the wallet of theirs that is sent to. */
export interface Payee {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  wallet: string;
}

const sendAny = warmableLazy<typeof import("./SendAny"), { person: Payee; onBack: () => void; onClose: () => void }>(
  () => import("./SendAny"),
  (it) => it.SendAny
);
/** With the page, so that it opens on the tap. */
export const warmSend = () => {
  if (practiceOn()) void sendAny.warm();
};

type Step =
  | { at: "menu" }
  | { at: "apps" }
  | { at: "where"; typed?: string; on?: DepositNetwork }
  | { at: "who" }
  | { at: "amount"; verb: Verb; on: DepositNetwork; to: string; person?: Payee }
  | { at: "sent"; verb: Verb; usd: number; words: string };

const onCurve = (address: string): boolean => {
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
};

function Where({ networks, typed, was, onBack, onClose, onNext }: { networks: readonly DepositNetwork[]; typed: string; was: DepositNetwork | null; onBack?: () => void; onClose: () => void; onNext: (address: string, on: DepositNetwork) => void }) {
  const own = { solana: useDepositAddress("solana"), other: useDepositAddress("ethereum") };
  const [text, setText] = useState(typed);
  const [picked, setPicked] = useState(was);
  const keyboard = useKeyboardRoom();
  const can = networksOf(text, networks, isValidAddressFor);
  const problem = addressProblem(text, can, own, onCurve);
  const on = can.length === 1 ? can[0] : (can.find((n) => n.chain === picked?.chain) ?? null);
  const paste = async () => {
    try {
      const got = await navigator.clipboard.readText();
      if (got.trim()) setText(got.trim());
    } catch {
      // The reader said no to the phone's question, or the page has no
      // clipboard: the box is there to type or paste in.
    }
  };
  return (
    <ChartSheet title="Withdraw" under="To a wallet or an exchange." onBack={onBack} onClose={onClose} wide>
      <div className={f.where} style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
        <div className={f.box}>
          <textarea
            rows={2}
            aria-label="Wallet address"
            placeholder="Wallet address"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value.replace(/\s/g, ""))}
          />
          <button type="button" className={f.paste} onClick={() => void paste()}>
            <ClipboardPaste size={15} strokeWidth={2.3} aria-hidden="true" />
            Paste
          </button>
        </div>
        {problem || can.length === 0 ? (
          <p role="status" className={f.problem}>
            {problem}
          </p>
        ) : can.length === 1 ? (
          <p role="status" className={f.on}>
            <ChainPlate chain={can[0].plate} size={20} className={f.onPlate} />
            Arrives as {can[0].coin} on {can[0].name}
          </p>
        ) : (
          <div role="radiogroup" aria-label="Its network">
            <p className={f.ask}>Which network is it on?</p>
            <div className={f.nets}>
              {can.map((n) => (
                <button key={n.chain} type="button" role="radio" aria-checked={n === on} className={cn(f.net, n === on && f.netOn)} onClick={() => setPicked(n)}>
                  <ChainPlate chain={n.plate} size={20} className={f.onPlate} />
                  {n.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <button type="button" className={f.copy} disabled={!on || problem !== null} onClick={() => on && onNext(text.trim(), on)}>
          Next
        </button>
      </div>
    </ChartSheet>
  );
}

export function MoreCash({
  cashUsd,
  username,
  xHandle,
  to,
  apps,
  out = false,
  onClose,
}: {
  /** The sample's balance on a practice run; not read on any other. */
  cashUsd: number | null;
  /** The reader's own, and the X account linked to it. */
  username: string;
  xHandle: string | null;
  /** Opened on a person: it goes to them. */
  to?: Payee;
  /** Opened on the apps: back from X, with what X said. */
  apps?: { x: XReturn | null };
  /** Opened on the way out itself: where it goes is the first thing asked. */
  out?: boolean;
  onClose: () => void;
}) {
  const root = usePortalRoot();
  const [drawn] = useState(practiceOn);
  const networks = depositNetworks(drawn);
  const solana = networks.find((n) => n.chain === "solana");
  const [step, setStep] = useState<Step>(() => (to && solana ? { at: "amount", verb: "send", on: solana, to: to.wallet, person: to } : { at: apps ? "apps" : out ? "where" : "menu" }));
  const custody = useLedgerCustody(!drawn);
  const ledger = useLedgerBalance({ enabled: !drawn });
  const { withdraw } = useWithdraw();
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const menu = () => setStep({ at: "menu" });

  /** What can leave on a network (the note at the top). Null while it is not
   *  known. */
  const on = (n: DepositNetwork): { usd: number | null; there?: string } => {
    if (drawn) return { usd: cashUsd };
    const there = custody.chains?.find((c) => c.chain === n.chain)?.available ?? null;
    if (there === null || !ledger.balance) return { usd: null };
    const all = microUsdToDisplay(ledger.balance.available);
    const usd = Math.min(Number(there) / 1e6, all);
    return usd < all ? { usd, there: n.name } : { usd };
  };

  const send = async (at: Extract<Step, { at: "amount" }>, usd: number): Promise<string | null> => {
    const name = at.person ? `@${at.person.username}` : shortWallet(at.to);
    const sent = () => {
      setStep({ at: "sent", verb: at.verb, usd, words: at.person ? `On its way to ${name}` : `On its way to ${name} on ${at.on.name}` });
      return null;
    };
    if (drawn) {
      await new Promise((r) => window.setTimeout(r, 900));
      return sent();
    }
    const res = await withdraw({ chain: at.on.chain, amountMicroUsd: String(Math.round(usd * 1e6)), destination: at.to });
    if (!res.ok) return refusalWords(res, at.on.chain);
    // The hold has moved the balance already.
    invalidateLedgerBalance();
    return sent();
  };

  /** Whose wallet it goes to: the one their profile shows. */
  const pick = async (p: Picked) => {
    if (!("username" in p) || asking || !solana) return;
    setAsking(true);
    setSaid(null);
    const read = await fetch(`/api/users/${encodeURIComponent(p.username)}/profile`).then(
      async (r) => (r.ok ? ((await r.json()) as { profile: { displayName: string | null; walletAddress: string | null } }).profile : null),
      () => null
    );
    setAsking(false);
    const wallet = read?.walletAddress ?? null;
    const to = wallet && isValidAddressFor("solana", wallet) && onCurve(wallet) ? wallet : drawn ? "practice" : null;
    if (!read) setSaid("That didn't load. Try again.");
    else if (!to) setSaid(`@${p.username} has no wallet on their profile.`);
    else setStep({ at: "amount", verb: "send", on: solana, to, person: { username: p.username, displayName: read.displayName, avatarUrl: p.avatarUrl, wallet: to } });
  };

  return createPortal(
    <>
      {step.at === "menu" ? (
        <ChartSheet title="More" onClose={onClose} wide>
          <div className={f.ways}>
            <Way mark={<ArrowUpRight size={21} strokeWidth={2.4} />} name="Withdraw" under="To a wallet or an exchange" onClick={() => setStep({ at: "where" })} />
            {solana ? <Way mark={<SendHorizontal size={19} strokeWidth={2.2} />} name="Send" under="To anybody on Sigma" onClick={() => setStep({ at: "who" })} /> : null}
            <Way mark={<Blocks size={20} strokeWidth={2.1} />} name="Connect apps" under={equitiesLinkOn() ? "Robinhood, X, ChatGPT, Grok and Claude" : "X, ChatGPT, Grok and Claude"} onClick={() => setStep({ at: "apps" })} />
          </div>
        </ChartSheet>
      ) : step.at === "apps" ? (
        <ConnectApps username={username} xHandle={xHandle} back={apps?.x ?? null} onBack={menu} onClose={onClose} />
      ) : step.at === "where" ? (
        <Where networks={networks} typed={step.typed ?? ""} was={step.on ?? null} onBack={out ? undefined : menu} onClose={onClose} onNext={(address, n) => setStep({ at: "amount", verb: "withdraw", on: n, to: address })} />
      ) : step.at === "who" ? (
        <PersonSheet title="Send to" act="Send" green ask={ASK_HANDLE} near={{ name: "People you follow", at: `/api/users/${encodeURIComponent(username)}/following?limit=30` }} isWallet={() => false} isOn={() => false} busy={asking} said={said} onPick={(p) => void pick(p)} onClose={menu} />
      ) : step.at === "amount" && drawn && step.person ? (
        <sendAny.Component person={step.person} onBack={to ? onClose : () => setStep({ at: "who" })} onClose={onClose} />
      ) : step.at === "amount" ? (
        <SendPad
          verb={step.verb}
          picture={step.person ? <Avatar src={step.person.avatarUrl} alt={step.person.username} size={48} className="!rounded-[12px]" /> : <ChainPlate chain={step.on.plate} size={48} className="!rounded-[12px]" />}
          name={step.person ? `@${step.person.username}` : shortWallet(step.to)}
          under={step.person ? (step.person.displayName ?? "On Sigma") : step.on.name}
          money={step.person ? "From your cash balance" : `Arrives as ${step.on.coin}`}
          availableUsd={on(step.on).usd}
          there={on(step.on).there}
          onBack={() => (to ? onClose() : setStep(step.person ? { at: "who" } : { at: "where", typed: step.to, on: step.on }))}
          onSend={(usd) => send(step, usd)}
        />
      ) : (
        <Sent title={step.verb === "send" ? "Sent" : "Withdrawn"} figure={usdFull(step.usd)} words={step.words} onDone={onClose} />
      )}
      <ScrollLock />
    </>,
    root
  );
}
