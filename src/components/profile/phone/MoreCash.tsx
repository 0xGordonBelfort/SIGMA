"use client";

// The cash card's "…": take cash out to a wallet, send it to somebody on Sigma,
// or connect an app (./ConnectApps).
//
// Cash out goes as FOMO's does (founder, 2027-01-02: "you just send usd out to
// a wallet"): how much, to which address, one slide. Nobody is asked for a
// network. The address says it, and for one that starts with 0x, the same on
// four of them, it is filled in already (usualOf) and a tap on that line changes
// it, as FOMO's own small button does.
//
// It leaves through the server's own withdrawal (execution/useWithdraw: the
// wallet signs, the balance is held as it is sent, and it is settled once it is
// on the chain), as the desktop's window does.
//
// ⚠️ ONE BALANCE IS WHAT IS DRAWN, and what a practice run shows. The server
// pays a withdrawal with the dollars that are on that network already; nothing
// brings the others over first. Until something does, what can leave is what is
// there, and the amount says so. And to a person it is cash alone that leaves today:
// everything else in the wallet (./SendAny) is drawn.

import { PublicKey } from "@solana/web3.js";
import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Blocks, ChevronDown, ClipboardPaste, SendHorizontal } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { ASK_HANDLE, PersonSheet, type Picked } from "@/components/rewards/phone/PersonSheet";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import { useWithdraw } from "@/lib/execution/useWithdraw";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { useLedgerCustody } from "@/lib/ledger/useLedgerCustody";
import { isValidAddressFor, type SigmaChain } from "@/lib/wallets/chains";
import { cn } from "@/lib/utils";
import { addressProblem, networksOf, refusalWords, tooMuchThere, usualOf } from "./cashOut";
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
  // Cash out: how much, then where.
  | { at: "much"; usd: number }
  | { at: "where"; usd: number }
  // To somebody: whom, then how much.
  | { at: "who" }
  | { at: "amount"; person: Payee }
  | { at: "sent"; title: string; usd: number; to: string };

const onCurve = (address: string): boolean => {
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
};

/** What was typed, and the network that was picked for it: kept over a step back to the amount. */
interface Address {
  text: string;
  on: SigmaChain | null;
}

function Where({
  usd,
  networks,
  address,
  onAddress,
  availableOn,
  onBack,
  onClose,
  onSend,
}: {
  usd: number;
  networks: readonly DepositNetwork[];
  address: Address;
  onAddress: (address: Address) => void;
  availableOn: (on: DepositNetwork) => number | null;
  onBack: () => void;
  onClose: () => void;
  /** The words for one that did not go; null for one that did. */
  onSend: (on: DepositNetwork, to: string) => Promise<string | null>;
}) {
  const own = { solana: useDepositAddress("solana"), other: useDepositAddress("ethereum") };
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const keyboard = useKeyboardRoom();
  const { text } = address;
  const can = networksOf(text, networks, isValidAddressFor);
  const on = can.find((n) => n.chain === address.on) ?? usualOf(can);
  const available = on && availableOn(on);
  const problem = addressProblem(text, can, own, onCurve) ?? tooMuchThere(usd, available);
  const ready = on !== null && available !== null && problem === null;
  const change = (to: Partial<Address>) => {
    onAddress({ ...address, ...to });
    setSaid(null);
  };
  const paste = async () => {
    try {
      const got = (await navigator.clipboard.readText()).replace(/\s/g, "");
      if (got) change({ text: got });
    } catch {
      // The reader said no to the phone's question, or the page has no
      // clipboard: the box is there to type or paste in.
    }
  };
  const go = async () => {
    if (!on || !ready || busy) return;
    setBusy(true);
    setSaid(null);
    setChoosing(false);
    const words = await onSend(on, text.trim());
    // Sent: another screen has taken this one's place.
    if (words === null) return;
    setBusy(false);
    setSaid(words);
  };
  const words = problem ?? said;
  return (
    // Nothing closes it while the money is on its way out.
    <ChartSheet title="Withdraw" onBack={busy ? undefined : onBack} onClose={busy ? () => {} : onClose} wide>
      <div className={f.where} style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
        <p className={f.sum}>{usdFull(usd)}</p>
        <div className={f.box}>
          <textarea
            rows={2}
            aria-label="Wallet address"
            placeholder="Wallet address"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            readOnly={busy}
            value={text}
            onChange={(e) => change({ text: e.target.value.replace(/\s/g, "") })}
          />
          {/* Its word makes room for a whole address: that is two lines, also on a narrow phone. */}
          <button type="button" className={f.paste} aria-label="Paste" disabled={busy} onClick={() => void paste()}>
            <ClipboardPaste size={text ? 17 : 15} strokeWidth={2.3} aria-hidden="true" />
            {text ? null : "Paste"}
          </button>
        </div>
        {choosing && can.length > 1 ? (
          <div role="radiogroup" aria-label="Arrives on" className={f.nets}>
            {can.map((n) => (
              <button
                key={n.chain}
                type="button"
                role="radio"
                aria-checked={n === on}
                className={cn(f.net, n === on && f.netOn)}
                onClick={() => {
                  change({ on: n.chain });
                  setChoosing(false);
                }}
              >
                <ChainPlate chain={n.plate} size={20} className={f.onPlate} />
                {n.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className={f.lines}>
          {words ? (
            <p role="status" className={f.no}>
              {words}
            </p>
          ) : null}
          {on && !choosing && (words === null || can.length > 1) ? (
            can.length > 1 ? (
              <button type="button" className={cn(f.on, f.onMore)} aria-expanded={false} disabled={busy} onClick={() => setChoosing(true)}>
                <ChainPlate chain={on.plate} size={20} className={f.onPlate} />
                Arrives as {on.coin} on {on.name}
                <ChevronDown size={16} strokeWidth={2.4} aria-hidden="true" />
              </button>
            ) : (
              <p className={f.on}>
                <ChainPlate chain={on.plate} size={20} className={f.onPlate} />
                Arrives as {on.coin} on {on.name}
              </p>
            )
          ) : null}
        </div>
        <SlideToConfirm label={busy ? "Withdrawing…" : !on ? "Enter an address" : available === null ? "Reading your balance" : "Slide to withdraw"} side="buy" ready={ready && !busy} busy={busy} onConfirm={() => void go()} />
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
  /** Opened on the way out itself. */
  out?: boolean;
  onClose: () => void;
}) {
  const root = usePortalRoot();
  const [drawn] = useState(practiceOn);
  const networks = depositNetworks(drawn);
  const solana = networks.find((n) => n.chain === "solana");
  const [step, setStep] = useState<Step>(() => (to && solana ? { at: "amount", person: to } : out ? { at: "much", usd: 0 } : { at: apps ? "apps" : "menu" }));
  const [address, setAddress] = useState<Address>({ text: "", on: null });
  const custody = useLedgerCustody(!drawn);
  const ledger = useLedgerBalance({ enabled: !drawn });
  const { withdraw } = useWithdraw();
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const menu = () => setStep({ at: "menu" });

  /** All of it, and what can leave on one network (the note at the top). Null
   *  while it is not known. */
  const all = drawn ? cashUsd : ledger.balance ? microUsdToDisplay(ledger.balance.available) : null;
  const availableOn = (n: DepositNetwork): number | null => {
    if (drawn) return cashUsd;
    const there = custody.chains?.find((c) => c.chain === n.chain)?.available ?? null;
    return there === null || all === null ? null : Math.min(Number(there) / 1e6, all);
  };

  /** What is said when it has gone; the words for one that did not. */
  const send = async (on: DepositNetwork, wallet: string, usd: number, sent: { title: string; to: string }): Promise<string | null> => {
    if (drawn) await new Promise((r) => window.setTimeout(r, 900));
    else {
      const res = await withdraw({ chain: on.chain, amountMicroUsd: String(Math.round(usd * 1e6)), destination: wallet });
      if (!res.ok) return refusalWords(res, on.chain);
    }
    setStep({ at: "sent", usd, ...sent });
    return null;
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
    else setStep({ at: "amount", person: { username: p.username, displayName: read.displayName, avatarUrl: p.avatarUrl, wallet: to } });
  };

  const onSolana = solana ? availableOn(solana) : null;
  return createPortal(
    <>
      {step.at === "menu" ? (
        <ChartSheet title="More" onClose={onClose} wide>
          <div className={f.ways}>
            <Way mark={<ArrowUpRight size={21} strokeWidth={2.4} />} name="Withdraw" under="To a wallet or an exchange" onClick={() => setStep({ at: "much", usd: 0 })} />
            {solana ? <Way mark={<SendHorizontal size={19} strokeWidth={2.2} />} name="Send" under="To anybody on Sigma" onClick={() => setStep({ at: "who" })} /> : null}
            <Way mark={<Blocks size={20} strokeWidth={2.1} />} name="Connect apps" under={equitiesLinkOn() ? "Robinhood, X, ChatGPT, Grok and Claude" : "X, ChatGPT, Grok and Claude"} onClick={() => setStep({ at: "apps" })} />
          </div>
        </ChartSheet>
      ) : step.at === "apps" ? (
        <ConnectApps username={username} xHandle={xHandle} back={apps?.x ?? null} onBack={menu} onClose={onClose} />
      ) : step.at === "much" ? (
        <SendPad
          picture={<span className={f.cash}>$</span>}
          name="Withdraw"
          under="To a wallet or an exchange"
          first={step.usd}
          availableUsd={all}
          onBack={out ? onClose : menu}
          onNext={(usd) => setStep({ at: "where", usd })}
        />
      ) : step.at === "where" ? (
        <Where
          usd={step.usd}
          networks={networks}
          address={address}
          onAddress={setAddress}
          availableOn={availableOn}
          onBack={() => setStep({ at: "much", usd: step.usd })}
          onClose={onClose}
          onSend={(on, wallet) => send(on, wallet, step.usd, { title: "Withdrawn", to: shortWallet(wallet) })}
        />
      ) : step.at === "who" ? (
        <PersonSheet title="Send to" act="Send" green ask={ASK_HANDLE} near={{ name: "People you follow", at: `/api/users/${encodeURIComponent(username)}/following?limit=30` }} isWallet={() => false} isOn={() => false} busy={asking} said={said} onPick={(p) => void pick(p)} onClose={menu} />
      ) : step.at === "amount" && drawn ? (
        <sendAny.Component person={step.person} onBack={to ? onClose : () => setStep({ at: "who" })} onClose={onClose} />
      ) : step.at === "amount" ? (
        <SendPad
          picture={<Avatar src={step.person.avatarUrl} alt={step.person.username} size={48} className="!rounded-[12px]" />}
          name={`@${step.person.username}`}
          under={step.person.displayName ?? "On Sigma"}
          availableUsd={onSolana}
          there={onSolana !== null && all !== null && onSolana < all ? solana?.name : undefined}
          onBack={() => (to ? onClose() : setStep({ at: "who" }))}
          onSend={async (usd) => (solana ? send(solana, step.person.wallet, usd, { title: "Sent", to: `@${step.person.username}` }) : null)}
        />
      ) : (
        <Sent title={step.title} figure={usdFull(step.usd)} words={`On its way to ${step.to}`} onDone={onClose} />
      )}
      <ScrollLock />
    </>,
    root
  );
}
