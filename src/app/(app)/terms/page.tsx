// Terms of Service page — linked from Settings → Additional Resources.
//
// This is a minimal, honest landing for the legal document that
// Sigma's TOS will live in. We render the most-asked-about clauses
// (account ownership, content rights, prohibited use, termination)
// in plain English so the page is genuinely useful even before the
// long-form legal copy is finalized.
//
// Visual chrome mirrors the Privacy Policy at /settings/privacy so
// the two legal landings read as a matched pair when users navigate
// between them from the Additional Resources modal.

import { Card } from "@/components/ui/Card";
import { FileText, ShieldCheck, Users, Ban, LogOut } from "lucide-react";
import { BackToSettings } from "@/components/nav/BackToSettings";
import { getCurrentUser } from "@/lib/auth";

export const metadata = {
  title: "Terms of Service · Sigma",
  description:
    "Plain-English summary of the Sigma Terms of Service: account ownership, content rights, what's not allowed, and how termination works.",
};

export default async function TermsPage() {
  // Public page: a signed-out visitor (reading the Terms before signing up)
  // has no Settings hub to go back to, so the back link is signed-in only.
  const user = await getCurrentUser();
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-5">
      {/* Back to Settings — every Settings sub-page exposes the
          same affordance at the top so users always have a clear
          one-tap path back to the Settings hub instead of relying
          on the browser back button. */}
      {user && <BackToSettings />}
      <header>
        <h1 className="text-2xl font-bold tracking-tight inline-flex items-center gap-2">
          <FileText size={20} className="text-ink-300" />
          Terms of Service
        </h1>
        <p className="mt-2 text-sm text-ink-400 leading-relaxed">
          A short, plain-English summary of the rules that govern your
          use of Sigma. The full legal document will be linked here
          once it has been reviewed.
        </p>
      </header>

      <Card className="p-5 space-y-4 text-sm leading-relaxed text-ink-100">
        <section className="flex gap-3">
          <ShieldCheck
            size={18}
            className="text-green-300 mt-0.5 shrink-0"
          />
          <p>
            Your account, your content. You own everything you post on
            Sigma. By posting, you grant Sigma a license to display
            and distribute your content within the product so other
            users can see it.
          </p>
        </section>

        <div className="border-t border-ink-700/70" />

        <section className="flex gap-3">
          <Users size={18} className="text-green-300 mt-0.5 shrink-0" />
          <p>
            Treat other people well. Harassment, threats, hate speech,
            and impersonation aren't allowed. Hosts are responsible
            for moderating their live spaces.
          </p>
        </section>

        <div className="border-t border-ink-700/70" />

        <section className="flex gap-3">
          <Ban size={18} className="text-green-300 mt-0.5 shrink-0" />
          <p>
            Don't break the law on Sigma. Don't post content that
            infringes copyright. Don't try to manipulate prices, run
            scams, or distribute malware.
          </p>
        </section>

        <div className="border-t border-ink-700/70" />

        <section className="flex gap-3">
          <LogOut size={18} className="text-green-300 mt-0.5 shrink-0" />
          <p>
            You can leave any time. You can delete your account in
            Settings, and Sigma may suspend or remove accounts that
            break these terms.
          </p>
        </section>
      </Card>

      <p className="text-[11px] text-ink-500 text-center px-2">
        Questions? Email{" "}
        <a
          href="mailto:legal@sigma.app"
          className="relative before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] underline hover:text-white"
        >
          legal@sigma.app
        </a>
        .
      </p>
    </div>
  );
}
