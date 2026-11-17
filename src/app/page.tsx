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
// embedded wallet. The Google/Apple provider buttons were removed until true
// social OAuth (supabase.auth.signInWithOAuth) actually ships — a provider
// logo that just opens the password form is a misleading affordance on the
// front door.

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
            className="flex h-10 w-10 items-center justify-center rounded-[7px] border-[2.5px] border-white bg-transparent text-[22px] font-extrabold leading-none shadow-[0_0_9px_rgba(74,222,128,0.5)]"
          >
            Σ
          </span>
        </header>

        {/* Hero */}
        <div className="flex flex-1 flex-col items-center justify-center px-6 pb-[84px] text-center">
          {/* Tagline */}
          {/* One scale factor for the whole block: the 46px line is ~10em wide, so
              below ~560px both lines shrink together to fit the viewport. */}
          <div
            className="inline-block px-[22px] text-left uppercase"
            style={{ ["--hero-fs" as string]: "min(46px, calc((100vw - 96px) / 10.2))" }}
          >
            <div className="mb-px text-[length:calc(var(--hero-fs)*31/46)] font-black leading-none tracking-[0.02em]">THE</div>
            <div className="whitespace-nowrap text-[length:var(--hero-fs)] font-black leading-none tracking-[0.005em]">
              SOCIAL <span className="text-[#4ade80]">Σ</span>XCHANGE<span className="text-[#4ade80]">.</span>
            </div>
          </div>

          {/* Subtitle */}
          <p className="mb-7 mt-[16px] max-w-[500px] text-[16px] font-light leading-[1.55] text-[#9aa6b2]">
            Trade memes, make live predictions, mine Diamonds. The fastest-growing social DeFi layer on Solana.
          </p>

          {/* Signup card (Vault-style panel) */}
          <div className="relative w-full max-w-[400px] rounded-[12px] border border-[#4ade80]/[0.18] bg-[#141418]/[0.78] p-[20px]">
            <span className="pointer-events-none absolute left-2 top-2 h-[13px] w-[13px] border-l-2 border-t-2 border-[#4ade80]/[0.55]" />
            <span className="pointer-events-none absolute right-2 top-2 h-[13px] w-[13px] border-r-2 border-t-2 border-[#4ade80]/[0.55]" />
            <span className="pointer-events-none absolute bottom-2 left-2 h-[13px] w-[13px] border-b-2 border-l-2 border-[#4ade80]/[0.55]" />
            <span className="pointer-events-none absolute bottom-2 right-2 h-[13px] w-[13px] border-b-2 border-r-2 border-[#4ade80]/[0.55]" />

            <div className="mb-[13px] font-mono text-[11px] font-bold tracking-[0.18em] text-[#4ade80]">
              JOIN TODAY
            </div>
            <div className="flex flex-col gap-[9px]">
              <Link
                href="/signup"
                className="flex h-[46px] items-center justify-center rounded-[8px] border border-[#22c55e] bg-[#22c55e] text-[14px] font-extrabold text-[#06210f] transition will-change-transform hover:-translate-y-px hover:bg-[#2ecf6d]"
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
              className="flex h-[38px] items-center justify-center rounded-[7px] border border-[#43434B] bg-transparent px-5 text-[13px] font-bold text-[#86efac] transition hover:-translate-y-px hover:bg-white/[0.04]"
            >
              Sign in
            </Link>
          </div>
        </div>

        {/* Floating social-proof notifications (anchored to the stage).
            Fixtures only, and a logged-out visitor is never in demo mode,
            so the public landing shows none. */}
        <ActivityBubbles demo={false} />
      </div>
    </main>
  );
}
