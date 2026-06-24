import Link from "next/link";
import { ActivityBubbles } from "@/components/landing/ActivityBubbles";
import styles from "@/components/landing/landing.module.css";

// Public landing page — "The Social Σxchange". A single charcoal hero on a
// faint green grid: the wordmark tagline, a subtitle, a Vault-style signup
// card, and floating social-proof bubbles. The logo sits top-right (hollow, so
// the grid shows through). No auth here, so this renders as a static server
// component; the buttons route into the real /signup + /login flows (which
// provision the Privy embedded wallet).
//
// NOTE: the app's auth surface today is email/password (Supabase) + the Privy
// embedded wallet, so the Google/Apple buttons currently route to /signup like
// "Create account"; wiring true social OAuth is a follow-up.

const GoogleIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"
    />
  </svg>
);

const AppleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
    <path d="M17.05 12.04c-.03-2.6 2.13-3.85 2.23-3.91-1.22-1.78-3.11-2.02-3.78-2.05-1.61-.16-3.14.94-3.96.94-.81 0-2.07-.92-3.4-.9-1.75.03-3.36 1.02-4.26 2.58-1.82 3.15-.47 7.81 1.3 10.37.86 1.25 1.89 2.66 3.24 2.61 1.3-.05 1.79-.84 3.36-.84 1.57 0 2.01.84 3.38.81 1.4-.02 2.28-1.28 3.13-2.54.98-1.46 1.39-2.87 1.41-2.94-.03-.01-2.71-1.04-2.74-4.13zM14.6 4.5c.72-.87 1.2-2.08 1.07-3.28-1.03.04-2.28.69-3.02 1.56-.66.77-1.24 2-1.08 3.18 1.15.09 2.32-.59 3.03-1.46z" />
  </svg>
);

const OAUTH_BTN =
  "flex h-[46px] items-center justify-center gap-[9px] rounded-[12px] border border-[#34343C] bg-[#242429] text-[14px] font-semibold text-white transition will-change-transform hover:-translate-y-px hover:bg-[#2c2c33]";

export default function LandingPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#161618] text-white">
      {/* ── Background layers ── */}
      <div className={`absolute inset-0 ${styles.grid}`} aria-hidden="true" />
      <div
        className="absolute inset-0"
        aria-hidden="true"
        style={{ background: "radial-gradient(60% 50% at 50% 34%, rgba(74,222,128,0.10), transparent 70%)" }}
      />
      {/* ── Stage: a tight, centered ~510px column so the composition stays the
            same (card prominent, not spread out) on any width — matching the
            approved frame. The grid + radial above stay full-bleed; the diamond
            rides INSIDE the stage so it stays anchored beside the content. ── */}
      <div className="relative z-[2] isolate mx-auto flex min-h-screen w-full max-w-[600px] flex-col">
        <svg
          viewBox="0 0 80 92"
          width={120}
          aria-hidden="true"
          className="absolute left-[-14px] top-24 -z-10 opacity-30 blur-[7px]"
        >
          <g fill="rgba(251,191,36,0.13)" stroke="rgb(251,191,36)" strokeWidth={2.4} strokeLinejoin="round">
            <path d="M24 26 L56 26 L74 44 L40 86 L6 44 Z" />
            <path d="M6 44 L74 44" />
            <path d="M40 44 L40 86" />
          </g>
        </svg>
        {/* Header: hollow logo, top-right */}
        <header className="flex items-center justify-end gap-2.5 px-[26px] py-[18px]">
          <span className="text-[20px] font-bold tracking-[-0.02em]">Sigma</span>
          <span
            aria-label="Sigma"
            className="flex h-10 w-10 items-center justify-center rounded-[11px] border-[2.5px] border-white bg-transparent text-[22px] font-extrabold leading-none shadow-[0_0_9px_rgba(74,222,128,0.5)]"
          >
            Σ
          </span>
        </header>

        {/* Hero */}
        <div className="flex flex-1 flex-col items-center justify-center px-6 pb-[84px] text-center">
          {/* Tagline */}
          <div className="inline-block px-[22px] text-left uppercase">
            <div className="mb-px text-[31px] font-black leading-none tracking-[0.02em]">THE</div>
            <div className="whitespace-nowrap text-[46px] font-black leading-none tracking-[0.005em]">
              SOCIAL <span className="text-[#4ade80]">Σ</span>XCHANGE<span className="text-[#4ade80]">.</span>
            </div>
          </div>

          {/* Subtitle */}
          <p className="mb-7 mt-[16px] max-w-[500px] text-[16px] font-light leading-[1.55] text-[#9aa6b2]">
            Trade memes, make live predictions, mine Diamonds. The fastest-growing social DeFi layer on Solana.
          </p>

          {/* Signup card (Vault-style panel) */}
          <div className="relative w-full max-w-[400px] rounded-[18px] border border-[#4ade80]/[0.18] bg-[#141418]/[0.78] p-[20px]">
            <span className="pointer-events-none absolute left-2 top-2 h-[13px] w-[13px] border-l-2 border-t-2 border-[#4ade80]/[0.55]" />
            <span className="pointer-events-none absolute right-2 top-2 h-[13px] w-[13px] border-r-2 border-t-2 border-[#4ade80]/[0.55]" />
            <span className="pointer-events-none absolute bottom-2 left-2 h-[13px] w-[13px] border-b-2 border-l-2 border-[#4ade80]/[0.55]" />
            <span className="pointer-events-none absolute bottom-2 right-2 h-[13px] w-[13px] border-b-2 border-r-2 border-[#4ade80]/[0.55]" />

            <div className="mb-[13px] font-mono text-[11px] font-bold tracking-[0.18em] text-[#4ade80]">
              JOIN TODAY
            </div>
            <div className="flex flex-col gap-[9px]">
              <Link href="/signup" className={OAUTH_BTN}>
                <GoogleIcon />
                Sign up with Google
              </Link>
              <Link href="/signup" className={OAUTH_BTN}>
                <AppleIcon />
                Sign up with Apple
              </Link>
              <div className="my-px flex items-center gap-2.5 text-[12px] text-[#536471]">
                <span className="h-px flex-1 bg-[#2f3336]" />
                or
                <span className="h-px flex-1 bg-[#2f3336]" />
              </div>
              <Link
                href="/signup"
                className="flex h-[46px] items-center justify-center rounded-[12px] border border-[#22c55e] bg-[#22c55e] text-[14px] font-extrabold text-[#06210f] transition will-change-transform hover:-translate-y-px hover:bg-[#2ecf6d]"
              >
                Create account
              </Link>
            </div>
          </div>

          {/* Sign in */}
          <div className="mt-[18px] flex items-center gap-2.5">
            <span className="text-[13px] text-[#8B98A5]">Already have an account?</span>
            <Link
              href="/login"
              className="flex h-[38px] items-center justify-center rounded-[11px] border border-[#43434B] bg-transparent px-5 text-[13px] font-bold text-[#86efac] transition hover:-translate-y-px hover:bg-white/[0.04]"
            >
              Sign in
            </Link>
          </div>
        </div>

        {/* Floating social-proof notifications (anchored to the stage) */}
        <ActivityBubbles />
      </div>
    </main>
  );
}
