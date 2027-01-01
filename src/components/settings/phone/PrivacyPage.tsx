"use client";

// Settings, Privacy, on the phone. The three sentences are the privacy statement as the App Store
// has it (app/(app)/settings/privacy/page says where else it stands): they change together.

import { CircleHelp, Database, Download, Mic, Trash2 } from "lucide-react";
import { Group, Row, SettingsFrame } from "./SettingsFrame";
import s from "./settings.module.css";

const SAYS = [
  { Icon: Mic, name: "Microphone and camera", words: "Sigma only accesses your microphone and camera while you are actively inside a live space. Nothing is recorded unless the host chooses to record." },
  { Icon: Database, name: "Usage data", words: "We may collect anonymized, aggregated usage data to improve the app. This data cannot be used to identify you personally." },
  { Icon: Trash2, name: "Your account", words: "You can delete your account and all associated data at any time." },
] as const;

export function PrivacyPage() {
  return (
    <SettingsFrame title="Privacy" from="/settings">
      <Group>
        {SAYS.map(({ Icon, name, words }) => (
          <div key={name} className={s.says}>
            <span className={s.mark} aria-hidden="true">
              <Icon size={20} />
            </span>
            <div className={s.saysWords}>
              <h2>{name}</h2>
              <p>{words}</p>
            </div>
          </div>
        ))}
      </Group>
      <Group>
        <Row mark={<Download size={20} />} name="Ask for your data" href="mailto:privacy@sigma.app?subject=Data%20request%20%E2%80%94%20Sigma" />
        <Row mark={<CircleHelp size={20} />} name="Questions" value="privacy@sigma.app" href="mailto:privacy@sigma.app" />
      </Group>
    </SettingsFrame>
  );
}
