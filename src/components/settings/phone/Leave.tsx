"use client";

// Out of the account on this device, and the account gone for good. Each is one slide.

import { useState } from "react";
import { Check } from "lucide-react";
import { endSession, startOver } from "@/app/(app)/settings/leave";
import { useDeleteAccount } from "@/app/(app)/settings/useDeleteAccount";
import { Foot, type Said } from "@/components/rewards/phone/DrawerParts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { cn } from "@/lib/utils";
import { nap, pretend } from "./pretend";
import { Over } from "./SettingsFrame";
import { deleteProblem } from "./settings";
import s from "./settings.module.css";

export function LogOut({ username, onClose }: { username: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setBusy(true);
    setFailed(false);
    if (practiceOn()) return void nap().then(onClose);
    if (await endSession()) return startOver();
    setBusy(false);
    setFailed(true);
  };
  return (
    <Over>
      <ChartSheet title="Log out" under={`@${username}`} onClose={onClose} wide>
        <Foot said={failed ? { kind: "err", text: "Couldn't log out. Try again" } : null} slide={{ id: "out", tone: "rose", label: busy ? "Logging out…" : "Slide to log out", ready: !busy, busy, go: () => void go() }} />
      </ChartSheet>
    </Over>
  );
}

export function DeleteAccount({ username, onClose }: { username: string; onClose: () => void }) {
  const [drawn] = useState(practiceOn);
  const { confirmText, setConfirmText, matches, busy, error, code, walletWarning, walletAck, setWalletAck, deleteAccount } = useDeleteAccount(username, drawn ? pretend() : fetch, drawn ? onClose : undefined);
  const keyboard = useKeyboardRoom();
  const ready = matches && (!walletWarning || walletAck);
  const said: Said | null = error ? { kind: "err", text: deleteProblem(code) } : walletWarning ? { kind: "err", text: "What is left in your wallets is lost with it" } : null;
  return (
    <Over>
      <ChartSheet title="Delete account" under={`Type ${username} to delete it for good.`} onClose={onClose} wide>
        <div style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
          <div className={s.list}>
            <label className={s.field}>
              <input
                type="text"
                aria-label="Your username"
                placeholder={username}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                readOnly={busy}
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
            {walletWarning ? (
              <button type="button" role="checkbox" aria-checked={walletAck} className={s.pick} disabled={busy} onClick={() => setWalletAck(!walletAck)}>
                <span className={s.pickName}>Delete it anyway</span>
                <span className={cn(s.tick, walletAck && s.ticked)} aria-hidden="true">
                  {walletAck ? <Check size={15} strokeWidth={3} /> : null}
                </span>
              </button>
            ) : null}
          </div>
          <div className={s.under}>
            <Foot said={said} slide={{ id: "delete", tone: "rose", label: busy ? "Deleting…" : "Slide to delete it", ready: ready && !busy, busy, go: () => void deleteAccount() }} />
          </div>
        </div>
      </ChartSheet>
    </Over>
  );
}
