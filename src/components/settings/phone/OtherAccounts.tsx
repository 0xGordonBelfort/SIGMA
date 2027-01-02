"use client";

// The reader's other accounts on Sigma, each with its own wallet: its address to copy, and Send.
// Founder, 2027-01-02: "We don't have Bitcoin wallets … you'd see your other privy accounts maybe and
// your agentic trading wallets from a connected model" (./ModelWallets).

import { SendHorizontal } from "lucide-react";
import type { Payee } from "@/components/profile/phone/MoreCash";
import { Avatar } from "@/components/ui/Avatar";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { cn } from "@/lib/utils";
import { CopyIcon } from "./CopyIcon";
import { Group } from "./SettingsFrame";
import s from "./settings.module.css";

export interface OtherAccount extends Omit<Payee, "wallet"> {
  /** Null until it has signed in once: the wallet is made then. */
  wallet: string | null;
}

export function OtherAccounts({ accounts, onSend }: { accounts: readonly OtherAccount[]; onSend: (to: Payee) => void }) {
  if (accounts.length === 0) return null;
  return (
    <Group name="Your other accounts">
      {accounts.map(({ wallet, ...who }) => {
        const send = wallet ? () => onSend({ ...who, wallet }) : undefined;
        return (
          <div key={who.username} className={cn(s.row, s.address)}>
            <button type="button" className={s.addressOf} aria-haspopup="dialog" aria-label={`Send to @${who.username}`} disabled={!send} onClick={send}>
              <Avatar src={who.avatarUrl} alt={who.username} size={36} className="!rounded-[9px]" />
              <span className={s.pickWords}>
                <span className={cn(s.pickName, "block")}>@{who.username}</span>
                <span className={s.pickUnder}>{wallet ? shortWallet(wallet) : "Being set up"}</span>
              </span>
            </button>
            {wallet ? (
              <>
                <CopyIcon text={wallet} name={`the address of @${who.username}`} />
                <button type="button" className={s.icon} aria-haspopup="dialog" aria-label={`Send to @${who.username}`} onClick={send}>
                  <SendHorizontal size={19} strokeWidth={2.1} aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
        );
      })}
    </Group>
  );
}
