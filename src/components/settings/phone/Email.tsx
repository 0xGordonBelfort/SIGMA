"use client";

// The account's e-mail address. A change counts once the link in the mail is opened: until then the
// old one stays in force, and the box keeps the new one while the drawer is open.

import { useState } from "react";
import { useAccountEmail } from "@/app/(app)/settings/useAccountEmail";
import { Foot, type Said } from "@/components/rewards/phone/DrawerParts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { pretend } from "./pretend";
import { Over } from "./SettingsFrame";
import { LANDED, emailProblem, looksLikeEmail, type EmailLanding } from "./settings";
import s from "./settings.module.css";

export function Email({ email: now, landed, onClose }: { email: string; /** Back from a link in a mail, and how that went. */ landed: EmailLanding | null; onClose: () => void }) {
  const [drawn] = useState(practiceOn);
  const { draft, setDraft, dirty, busy, pendingEmail, error, setError, code, save } = useAccountEmail(now, drawn ? pretend((sent) => ({ email: now, pending: true, pendingEmail: sent.email })) : fetch);
  const [landing, setLanding] = useState(landed);
  const [typing, setTyping] = useState(false);
  const sent = typing ? null : pendingEmail;
  const keyboard = useKeyboardRoom();
  const ready = dirty && looksLikeEmail(draft);
  const go = () => {
    setTyping(false);
    void save();
  };
  const said: Said | null = error
    ? { kind: "err", text: emailProblem(code) }
    : sent
      ? { kind: "ok", text: "Open the link we sent you" }
      : landing
        ? { kind: LANDED[landing].ok ? "ok" : "err", text: LANDED[landing].words }
        : null;
  return (
    <Over>
      <ChartSheet title="Email" onClose={onClose} wide>
        <div style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
          <div className={s.list}>
            <label className={s.field}>
              <input
                type="email"
                inputMode="email"
                aria-label="Email"
                placeholder="you@example.com"
                autoComplete="email"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                readOnly={busy}
                value={sent ?? draft}
                onChange={(e) => {
                  setTyping(true);
                  setDraft(e.target.value);
                  setError(null);
                  setLanding(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
          </div>
          <div className={s.under}>
            <Foot said={said} slide={{ id: "email", label: busy ? "Saving…" : ready || !dirty ? "Slide to save" : "Type an email", ready: ready && !busy, busy, go }} />
          </div>
        </div>
      </ChartSheet>
    </Over>
  );
}
