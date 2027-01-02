"use client";

// The server and the key a streaming app asks for. Under the Demo switch alone, as on the desktop
// (app/(app)/settings/StreamSetupCard says why).

import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { RTMP_URL, deriveStreamKey, maskStreamKey } from "@/app/(app)/settings/streamKey";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { cn } from "@/lib/utils";
import { CopyIcon } from "./CopyIcon";
import { Over } from "./SettingsFrame";
import s from "./settings.module.css";

function Line({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  return (
    <div className={cn(s.pick, s.pickTall)}>
      <span className={s.pickWords}>
        <span className={s.pickUnder}>{name}</span>
        <span className={s.chars}>{text}</span>
      </span>
      {children}
    </div>
  );
}

export function Stream({ userId, onClose }: { userId: string; onClose: () => void }) {
  const key = deriveStreamKey(userId);
  const [seen, setSeen] = useState(false);
  return (
    <Over>
      <ChartSheet title="Stream setup" onClose={onClose} wide>
        <div className={s.list}>
          <Line name="Server" text={RTMP_URL}>
            <CopyIcon text={RTMP_URL} name="the server" />
          </Line>
          <Line name="Stream key" text={seen ? key : maskStreamKey(key)}>
            <button type="button" className={s.icon} aria-pressed={seen} aria-label={seen ? "Hide the stream key" : "Show the stream key"} onClick={() => setSeen(!seen)}>
              {seen ? <EyeOff size={18} strokeWidth={2.1} aria-hidden="true" /> : <Eye size={18} strokeWidth={2.1} aria-hidden="true" />}
            </button>
            <CopyIcon text={key} name="the stream key" />
          </Line>
        </div>
      </ChartSheet>
    </Over>
  );
}
