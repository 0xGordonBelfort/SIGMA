// The public legal pages the sign-in screens link to (/privacy, /venues),
// readable signed out, in the sign-in design's style: a black page, the
// lockup, a 30px heading, and the text on one hairlined card. Placeholders
// for now (founder, 2026-12-20), worded like the /terms placeholder: a short
// plain-English summary until the full document has been reviewed.
import type { ReactNode } from "react";
import Link from "next/link";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import { CIRCLE_CLASS } from "./tokens";
import { ChevronLeftGlyph } from "./icons";
import { SigninLockup } from "./SigninLockup";

export interface LegalSection {
  title?: string;
  body: ReactNode;
}

interface LegalPageProps {
  title: string;
  intro: ReactNode;
  sections: LegalSection[];
  /** The address in "Questions? Email …". */
  contact: string;
}

export function LegalPage({ title, intro, sections, contact }: LegalPageProps) {
  return (
    <main className={cn(inter.className, "min-h-[100dvh] bg-black text-white antialiased")}>
      <header className="flex items-center justify-between px-5 pt-4 min-[480px]:px-[26px] min-[480px]:pt-[18px]">
        <Link href="/" aria-label="Back" className={CIRCLE_CLASS}>
          <ChevronLeftGlyph />
        </Link>
        <SigninLockup height={33} className="min-[480px]:hidden" />
        <SigninLockup height={40} className="hidden min-[480px]:flex" />
      </header>

      <div className="mx-auto w-full max-w-[608px] px-6 pb-12 pt-7 min-[480px]:pt-10">
        <h1 className="text-[30px] font-bold leading-[1.15] tracking-[-0.02em]">{title}</h1>
        <p className="mt-2.5 text-[16px] font-normal leading-[23px] text-[#a1a1aa]">{intro}</p>

        <div className="mt-7 overflow-hidden rounded-[22px] border border-[#2c2c31] bg-[#141416]">
          {sections.map((section, i) => (
            <section
              key={i}
              className={cn("flex flex-col gap-1 px-5 py-4", i > 0 && "border-t border-[#2c2c31]")}
            >
              {section.title && <h2 className="text-[16px] font-semibold">{section.title}</h2>}
              <p className="text-[14px] font-normal leading-5 text-[#d4d4d8]">{section.body}</p>
            </section>
          ))}
        </div>

        <p className="mt-6 text-[13px] font-normal leading-5 text-[#a1a1aa]">
          Questions? Email{" "}
          <a
            href={`mailto:${contact}`}
            className="rounded-[2px] text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {contact}
          </a>
          .
        </p>
      </div>
    </main>
  );
}
