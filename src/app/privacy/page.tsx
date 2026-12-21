// /privacy: the Privacy Policy, readable signed out (the consent sheet and
// the front screen link here). The text is the canonical policy the app
// already uses (PRIVACY_POLICY_TEXT; /settings/privacy shows the same).
import type { Metadata } from "next";
import { LegalPage } from "@/components/signin/LegalPage";
import { PRIVACY_POLICY_TEXT } from "@/lib/app-store-strings";

export const metadata: Metadata = {
  title: "Privacy Policy · Sigma",
  description: "How Sigma handles microphone, camera, and account data.",
};

const PARAGRAPHS = PRIVACY_POLICY_TEXT.split(/\n\s*\n/)
  .map((p) => p.trim())
  .filter(Boolean);

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="A short, plain-English summary of how Sigma uses your microphone, camera, and account data."
      sections={PARAGRAPHS.map((body) => ({ body }))}
      contact="privacy@sigma.app"
    />
  );
}
