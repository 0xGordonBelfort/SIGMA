// The front screen's picture: the lockup top right, the astronaut on its
// cloud over the dot ripple, the tagline, Apple / Google / X, Continue with
// email, and the two legal links. FrontScreen wires the buttons; the
// one-time consent page draws the same picture, inert, behind its sheet.
//
// Layout and sizes live in front.module.css (the phone board, then the web
// board from 480px). The two pictures switch at the same width.
import type { ReactNode } from "react";
import Link from "next/link";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import { SigninLockup } from "./SigninLockup";
import { SocialButtons, type SocialProvider } from "./SocialButtons";
import type { FrontMessage } from "./signinParams";
import s from "./front.module.css";

const WEB = "(min-width: 480px)";

interface FrontLayoutProps {
  /** "div" when drawn behind another screen's own content. */
  as?: "main" | "div";
  onProvider?: (provider: SocialProvider) => void;
  onEmail?: () => void;
  busyProvider?: SocialProvider | null;
  /** Holds every button (while signing an old session out, or leaving). */
  disabled?: boolean;
  message?: FrontMessage | null;
  /** Overlays: the consent sheet. */
  children?: ReactNode;
}

export function FrontLayout({
  as = "main",
  onProvider,
  onEmail,
  busyProvider = null,
  disabled = false,
  message = null,
  children,
}: FrontLayoutProps) {
  const Root = as;
  return (
    <Root className={cn(inter.className, s.root)} data-message={message ? "" : undefined}>
      <header className={s.header}>
        <span className={s.lockupPhone}>
          <SigninLockup height={33} />
        </span>
        <span className={s.lockupWeb}>
          <SigninLockup height={40} />
        </span>
      </header>

      <div className={s.topSpace} aria-hidden="true" />

      <div className={s.hero}>
        {/* Plain <picture>s: the phone and web boards use different crops
            (art direction), and next/image refuses SVG. */}
        <picture>
          <source media={WEB} srcSet="/signin/ripple-w.svg" />
          <img
            src="/signin/ripple-m.svg"
            alt=""
            aria-hidden="true"
            draggable={false}
            className={s.ripple}
          />
        </picture>
        <picture>
          <source media={WEB} srcSet="/signin/hero-w.webp" width={1476} height={901} />
          <img
            src="/signin/hero-m.webp"
            width={1008}
            height={800}
            alt="An astronaut lying on a cloud, typing on a laptop that shows the Sigma mark"
            fetchPriority="high"
            draggable={false}
            className={s.heroImg}
          />
        </picture>
      </div>

      <h1 className={s.tagline}>
        Tokenized thesis
        <br />
        markets built
        <br />
        around every trade
      </h1>

      <div className={s.actions}>
        <SocialButtons onSelect={onProvider} busy={busyProvider} disabled={disabled} />
        <button type="button" onClick={onEmail} disabled={disabled} className={s.pill}>
          Continue with email
        </button>
      </div>

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={cn(s.message, message.tone === "error" ? s.messageError : s.messageNotice)}
        >
          {message.text}
        </p>
      )}

      <nav aria-label="Legal" className={s.links}>
        <Link href="/privacy" className={s.link}>
          Privacy Policy
        </Link>
        <Link href="/terms" className={s.link}>
          Terms of Service
        </Link>
      </nav>

      <div className={s.bottomSpace} aria-hidden="true" />

      {children}
    </Root>
  );
}
