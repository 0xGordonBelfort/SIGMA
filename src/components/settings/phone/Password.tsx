"use client";

// A new password, and logging out every other device. Each is its own slide.

import { useState } from "react";
import { usePasswordSessions } from "@/app/(app)/settings/usePasswordSessions";
import { ActsFoot, type Said } from "@/components/rewards/phone/DrawerParts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { pretendSession } from "./pretend";
import { Over } from "./SettingsFrame";
import { passwordNeeds, passwordProblem } from "./settings";
import s from "./settings.module.css";

export function Password({ onClose }: { onClose: () => void }) {
  const [drawn] = useState(practiceOn);
  const { password, setPassword, confirm, setConfirm, busy, error, code, saved, changePassword, signingOutOthers, sessionsMsg, signOutOthers } = usePasswordSessions(drawn ? pretendSession : undefined);
  // Which of the two was asked for last: the drawer has one line to answer on.
  const [last, setLast] = useState<"password" | "others" | null>(null);
  const keyboard = useKeyboardRoom();
  const needs = passwordNeeds(password, confirm);
  const said: Said | null =
    last === "others"
      ? sessionsMsg && { kind: sessionsMsg.ok ? "ok" : "err", text: sessionsMsg.ok ? "Your other devices are logged out" : "Couldn't log them out. Try again" }
      : last === "password"
        ? saved
          ? { kind: "ok", text: "Your password is changed" }
          : error
            ? { kind: "err", text: passwordProblem(code) }
            : null
        : null;
  const type = (put: (to: string) => void) => (e: { target: { value: string } }) => {
    setLast(null);
    put(e.target.value);
  };
  const box = (name: string, value: string, put: (to: string) => void) => (
    <label className={s.field}>
      <input
        type="password"
        aria-label={name}
        placeholder={name}
        autoComplete="new-password"
        readOnly={busy}
        value={value}
        onChange={type(put)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
  return (
    <Over>
      <ChartSheet title="Password and devices" onClose={onClose} wide>
        <div style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
          <div className={s.list}>
            {box("New password", password, setPassword)}
            {box("The same again", confirm, setConfirm)}
          </div>
          <div className={s.under}>
            <ActsFoot
              acts={[
                {
                  name: "Log out other devices",
                  slide: {
                    id: "others",
                    tone: "rose",
                    label: signingOutOthers ? "Logging out…" : "Slide to log them out",
                    ready: !signingOutOthers,
                    busy: signingOutOthers,
                    go: () => {
                      setLast("others");
                      void signOutOthers();
                    },
                  },
                },
              ]}
              slide={{
                id: "password",
                label: busy ? "Saving…" : password === "" ? "Slide to change it" : (needs ?? "Slide to change it"),
                ready: needs === null && !busy,
                busy,
                go: () => {
                  setLast("password");
                  void changePassword();
                },
              }}
              said={said}
              sent={sessionsMsg?.ok === true}
            />
          </div>
        </div>
      </ChartSheet>
    </Over>
  );
}
