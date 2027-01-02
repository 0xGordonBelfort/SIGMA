// Privacy and safety settings page — currently houses the Sigma
// Privacy Policy verbatim. The route is already linked from the
// SettingsCategoryNav (`/settings/privacy`) but never had a page
// component — landing on it 404'd. This page renders the policy
// inside the same Card chrome the rest of /settings uses so the
// visual language stays consistent.
//
// The policy text is the canonical privacy statement that also
// appears in:
//   - The App Store listing (mirrored in `app-store-strings.ts`)
//   - The native iOS Info.plist usage descriptions (also in that
//     same file)
//   - The phone's page at this address (components/settings/phone/
//     PrivacyPage), which has the same three sentences
// If the wording changes, update all of them together.

import { Card } from "@/components/ui/Card";
import { Camera, Mic, Shield, Trash2 } from "lucide-react";
import { BackToSettings } from "@/components/nav/BackToSettings";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { PrivacyPhone } from "@/components/settings/phone/SettingsPhone";
import { likelyPhone } from "@/lib/likelyPhone";

export const metadata = {
  title: "Privacy Policy · Sigma",
  description:
    "How Sigma handles microphone, camera, and account data. Recordings are opt-in by the host. Account deletion is one tap from your profile settings.",
};

export default async function PrivacySettingsPage() {
  const onPhone = await likelyPhone();
  const phone = <PrivacyPhone />;
  return (
    <TwoLayouts
      desktop={onPhone ? phone : <DesktopPrivacy />}
      phone={phone}
      likelyPhone={onPhone}
    />
  );
}

function DesktopPrivacy() {
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-5">
      {/* Back to Settings — consistent affordance across every
          sub-page reachable from /settings so users never have to
          fall back on the browser back button. */}
      <BackToSettings />
      <header>
        <h1 className="text-2xl font-bold tracking-tight inline-flex items-center gap-2">
          <Shield size={20} className="text-ink-300" />
          Privacy and safety
        </h1>
        <p className="mt-2 text-sm text-ink-400 leading-relaxed">
          A short, plain-English summary of how Sigma uses your microphone,
          camera, and account data.
        </p>
      </header>

      {/* Privacy Policy — verbatim text required to match the App
          Store listing and the native iOS Info.plist usage strings. */}
      <Card className="p-5 space-y-4 text-sm leading-relaxed text-ink-100">
        <section className="flex gap-3">
          <Mic size={18} className="text-green-300 mt-0.5 shrink-0" />
          <p>
            Sigma only accesses your microphone and camera while you are
            actively inside a live space. Nothing is recorded unless the
            host chooses to record.
          </p>
        </section>

        <div className="border-t border-ink-700/70" />

        <section className="flex gap-3">
          <Camera size={18} className="text-green-300 mt-0.5 shrink-0" />
          <p>
            We may collect anonymized, aggregated usage data to improve
            the app. This data cannot be used to identify you personally.
          </p>
        </section>

        <div className="border-t border-ink-700/70" />

        <section className="flex gap-3">
          <Trash2 size={18} className="text-green-300 mt-0.5 shrink-0" />
          <p>
            You can delete your account and all associated data at any
            time.
          </p>
        </section>
      </Card>

      <p className="text-[11px] text-ink-500 text-center px-2">
        Questions? Email{" "}
        <a
          href="mailto:privacy@sigma.app"
          className="underline hover:text-white"
        >
          privacy@sigma.app
        </a>
        .
      </p>
    </div>
  );
}
