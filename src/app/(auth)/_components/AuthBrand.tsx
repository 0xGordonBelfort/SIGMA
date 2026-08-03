// Brand furniture shared by the two (auth) screens — /login and /signup.
//
// WHY THIS FILE EXISTS
// --------------------
// The sign-in and sign-up screens used to be unbranded: a flat `bg-ink-900`
// shell, a black SigmaMark, a plain bold heading and stock <Input>/<Button>.
// Coming off the landing page ("The Social Σxchange" — charcoal + green grid +
// bracketed vault panel) that read as a different product.
//
// Everything here is the LANDING's own vocabulary, not a new look:
//   · the shell (dark base + green grid + radial) is not re-implemented at all
//     — both screens render <LandingShell>, the component `/` and the landing
//     already share, so the grid keeps coming from landing.module.css.
//   · the hollow logo lockup, the bracketed panel, the mono section label, the
//     green CTA and the ghost button are the landing's exact values.
//
// It lives under `(auth)/_components/` — the leading underscore makes it a
// Next.js PRIVATE folder, so it can never be mistaken for a route segment —
// and it is shared rather than pasted twice so /login and /signup cannot drift.
//
// No "use client" directive: this module has no state and no browser APIs, so
// it composes into either a server or a client tree. Both auth pages are
// client components today, exactly like their <LandingShell> import.

import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/* ── Class recipes ──────────────────────────────────────────────────────
   Exported as constants (not wrapper components) so the pages keep using the
   REAL <Input>/<PasswordInput>/<Button> primitives and just repaint them —
   `cn()` is tailwind-merge, so these win over the primitives' own defaults
   while every behaviour the primitives carry (disabled handling, the password
   reveal toggle, forwarded refs) stays untouched. */

/** Landing's primary CTA: solid green, 46px, ink-green label. */
export const AUTH_CTA_CLASS = cn(
  "flex h-[46px] w-full items-center justify-center gap-2 rounded-[12px]",
  "border border-[#22c55e] bg-[#22c55e] text-[14px] font-extrabold text-[#06210f]",
  "transition will-change-transform hover:-translate-y-px hover:bg-[#2ecf6d]",
  // A white-ish ring reads on BOTH the green button and the near-black panel,
  // which a green ring would not.
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/90 focus-visible:ring-offset-2 focus-visible:ring-offset-[#141418]",
  "disabled:opacity-60 disabled:pointer-events-none"
);

/** Landing's secondary/ghost button: hairline border, transparent, mint text. */
export const AUTH_GHOST_CLASS = cn(
  "flex h-[42px] w-full items-center justify-center rounded-[11px]",
  "border border-[#43434B] bg-transparent text-[13px] font-bold text-[#86efac]",
  "transition hover:-translate-y-px hover:bg-white/[0.04] hover:text-[#bbf7d0]",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#86efac] focus-visible:ring-offset-2 focus-visible:ring-offset-[#141418]",
  "disabled:opacity-50 disabled:pointer-events-none"
);

/** Form field inside the bracketed panel: recessed well, green focus. */
export const AUTH_FIELD_CLASS = cn(
  "h-11 w-full rounded-[12px] border border-[#2E2E36] bg-[#0E0E12] text-[14px] text-white",
  // #7d8996 keeps placeholder text legible on #0E0E12 (~5.2:1) — the founder's
  // complaint was washed-out gray, so this is the floor, not a starting point.
  "placeholder:text-[#7d8996]",
  "transition focus:border-[#4ade80]/70",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ade80]/60 focus-visible:ring-offset-0"
);

/** Muted body copy — the landing's own #9aa6b2 (7.5:1 on the panel). */
export const AUTH_MUTED_CLASS = "text-[#9aa6b2]";

/* ── Pieces ─────────────────────────────────────────────────────────── */

/** The landing's hollow logo lockup: "Sigma" + a transparent 40px square with
 *  a big Σ, so the grid shows through it. Wrapped in the link home that both
 *  auth screens already had on their logo. */
export function AuthLockup({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      className={cn(
        "flex w-fit items-center gap-2.5 rounded-[12px] transition hover:opacity-90",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#86efac] focus-visible:ring-offset-4 focus-visible:ring-offset-[#161618]",
        className
      )}
    >
      <span className="text-[20px] font-bold tracking-[-0.02em]">Sigma</span>
      <span
        aria-hidden="true"
        className="flex h-10 w-10 items-center justify-center rounded-[11px] border-[2.5px] border-white bg-transparent text-[22px] font-extrabold leading-none shadow-[0_0_9px_rgba(74,222,128,0.5)]"
      >
        Σ
      </span>
    </Link>
  );
}

/** The landing's display headline treatment — black weight, uppercase, with a
 *  green terminal dot. `children` stays the plain sentence-case string so the
 *  accessible name is unchanged; the uppercase is presentational only. */
export function AuthHeading({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <h1
      className={cn(
        "text-[30px] font-black uppercase leading-none tracking-[0.01em] text-white",
        className
      )}
    >
      {children}
      <span aria-hidden="true" className="text-[#4ade80]">
        .
      </span>
    </h1>
  );
}

/** The landing's Vault-style panel: hairline green border, translucent charcoal
 *  fill, four corner brackets, and a mono section label. */
export function AuthPanel({
  label,
  children,
  className,
}: {
  /** Mono section label, e.g. "SIGN IN" (the landing card uses "JOIN TODAY"). */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative w-full rounded-[18px] border border-[#4ade80]/[0.18] bg-[#141418]/[0.78] p-[20px]",
        className
      )}
    >
      <span className="pointer-events-none absolute left-2 top-2 h-[13px] w-[13px] border-l-2 border-t-2 border-[#4ade80]/[0.55]" />
      <span className="pointer-events-none absolute right-2 top-2 h-[13px] w-[13px] border-r-2 border-t-2 border-[#4ade80]/[0.55]" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-[13px] w-[13px] border-b-2 border-l-2 border-[#4ade80]/[0.55]" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-[13px] w-[13px] border-b-2 border-r-2 border-[#4ade80]/[0.55]" />

      <div className="mb-[13px] font-mono text-[11px] font-bold tracking-[0.18em] text-[#4ade80]">
        {label}
      </div>
      {children}
    </div>
  );
}

/** A real <label> for a panel field. The old screens had placeholder-only
 *  inputs (no programmatic name at all); these are visible AND associated. */
export function AuthLabel({
  htmlFor,
  children,
  className,
}: {
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn(
        "mb-1.5 block font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#9aa6b2]",
        className
      )}
    >
      {children}
    </label>
  );
}

/** Inline form error. Salmon rather than pure red so it stays ~6:1 on the
 *  panel; `role="alert"` announces it the moment auth rejects a submit. */
export function AuthError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="mt-3 rounded-[10px] border border-[#f87171]/30 bg-[#f87171]/[0.08] px-3 py-2 text-center text-[13px] font-medium leading-snug text-[#fca5a5]"
    >
      {children}
    </p>
  );
}

/** Inline success / neutral notice (e.g. "Check your email for the magic
 *  link."). Kept visually distinct from the error slot, as before. */
export function AuthNotice({ children }: { children: ReactNode }) {
  return (
    <p
      aria-live="polite"
      className="mt-3 rounded-[10px] border border-[#4ade80]/30 bg-[#4ade80]/[0.08] px-3 py-2 text-center text-[13px] font-medium leading-snug text-[#86efac]"
    >
      {children}
    </p>
  );
}
