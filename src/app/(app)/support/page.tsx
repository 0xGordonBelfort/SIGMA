import { Mail, ShieldAlert, Lock, Scale } from "lucide-react";

export const dynamic = "force-dynamic";

// Support — in-app help page.
//
// It used to say "reach out and we'll get back to you" with no channel to
// reach out ON. Guides aren't published yet, so this page is honest about
// that and lists the real contact addresses. ONE support domain, sigma.app,
// matching Settings → Additional Resources and the /frozen screen.
const CONTACTS = [
  {
    href: "mailto:support@sigma.app?subject=Sigma%20support%20request",
    label: "support@sigma.app",
    title: "Account, trading & bugs",
    body: "Anything not working, a stuck transaction, or a bug report.",
    Icon: Mail,
  },
  {
    href: "mailto:support@sigma.app?subject=Frozen%20or%20locked%20account",
    label: "support@sigma.app",
    title: "Frozen or locked account",
    body: "Tell us your @handle and what happened, and we'll take a look.",
    Icon: ShieldAlert,
  },
  {
    href: "mailto:privacy@sigma.app?subject=Data%20request%20%E2%80%94%20Sigma",
    label: "privacy@sigma.app",
    title: "Your data",
    body: "Request a copy of your account data or ask about deletion.",
    Icon: Lock,
  },
  {
    href: "mailto:legal@sigma.app?subject=Legal%20request%20%E2%80%94%20Sigma",
    label: "legal@sigma.app",
    title: "Legal",
    body: "Terms, takedowns and other legal requests.",
    Icon: Scale,
  },
] as const;

export default async function SupportPage() {
  // Public: a signed-out or locked-out visitor gets the same contacts (the
  // (app) layout renders this path without the shell when signed out).

  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-bold mb-2">Support</h1>
      <p className="text-sm text-ink-400 mb-6">
        Help guides aren&apos;t published yet. Email the team below and include
        your @handle — we read every message.
      </p>
      <div className="space-y-2.5">
        {CONTACTS.map(({ href, label, title, body, Icon }) => (
          <a
            key={title}
            href={href}
            className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl border border-ink-700/80 bg-ink-900/40 hover:bg-white/[0.04] hover:border-ink-500 transition text-left"
          >
            <span className="h-9 w-9 shrink-0 rounded-full border border-ink-700 bg-ink-800 inline-flex items-center justify-center">
              <Icon size={14} className="text-ink-200" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[14px] font-bold text-white">{title}</span>
              <span className="block text-[12px] text-ink-400">{body}</span>
            </span>
            <span className="shrink-0 text-[12px] font-mono text-ink-300 hidden sm:inline">
              {label}
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}
