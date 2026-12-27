"use client";

// Slide 3, MAXX AI: the one subscription, built complete (founder,
// 2026-12-20): "Build the forty-nine dollar MAX AI slide complete, not teased.
// Full benefits list above the subscribe button ... Price reads forty-nine a
// month. Wire the button to the subscribe route with a Stripe coming-soon state
// and waitlist capture so intent gets tracked now and checkout flips live later
// when the backend migration lands."
//
// The five rows follow his list, in the canvas's row style (gen.py MAXX_ROWS,
// GOLD_CHECK, DELTA_GLYPH): the ChatGPT or Grok harness; MAXX AI signals on
// perpetuals with proprietary confidence scores from real-time market data (no
// data source is ever named); the live room copilot; a checkmark (the gold one
// then, the plan's own black one since 2026-12-25: lib/maxx-plan.ts); three free
// Delta badges for team members, more at $20 a month each from the dashboard.
// Subscribe opens /subscribe?plan=maxx&from=tour, whose coming-soon state takes
// the waitlist until Stripe checkout goes live.
//
// BACKEND CONSOLIDATION NOTE (founder, 2026-12-20, attached to this slide;
// recorded in docs/maxx-ai-one-subscription.md):
//   - the old $99 organization tier is replaced by this $49 plan;
//   - the $18 Matrix plan, retired that day, is back since 2026-12-25 with the
//     green checkmark and a creator's own subscription;
//   - the vault scan discount is this plan's (founder, 2026-12-27): 1,000 a scan,
//     1,500 with Matrix, 2,000 for everyone else (lib/diamonds/vault.ts);
//   - 482 surfaces are flagged for the migration pass.
// Checkout flips live on /subscribe when that migration lands; nothing on this
// slide changes then.
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { SigmaMark } from "@/components/ui/SigmaMark";
import s from "./tour.module.css";
import { MAXX_BENEFITS, MAXX_PRICE } from "@/lib/maxx-plan";

export { MAXX_PRICE };
export const MAXX_CTA = `Subscribe \u00b7 ${MAXX_PRICE}`;
export const MAXX_SUBSCRIBE_HREF = "/subscribe?plan=maxx&from=tour";

/** The canvas's 18px line icons: white, stroke 1.6, round. */
function LineIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="#ffffff"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "block" }}
    >
      {children}
    </svg>
  );
}

const ROWS: ReadonlyArray<{ icon: ReactNode; title: string; body: string }> = [
  {
    // A plug: bring your own AI.
    icon: (
      <LineIcon>
        <path d="M9 7V3M15 7V3" />
        <path d="M6 7h12v4a6 6 0 0 1-12 0z" />
        <path d="M12 17v4" />
      </LineIcon>
    ),
    ...MAXX_BENEFITS.harness,
  },
  {
    // A gauge: the confidence score.
    icon: (
      <LineIcon>
        <path d="M4 16a8 8 0 0 1 16 0" />
        <path d="M12 16l4-5" />
        <circle cx="12" cy="16" r="1.2" />
      </LineIcon>
    ),
    ...MAXX_BENEFITS.signals,
  },
  {
    // A microphone: the live room.
    icon: (
      <LineIcon>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
        <path d="M12 17.5V21" />
      </LineIcon>
    ),
    ...MAXX_BENEFITS.copilot,
  },
  {
    // The plan's own badge, at 20px.
    icon: <BlackCheck size={20} title="" />,
    ...MAXX_BENEFITS.blackCheck,
  },
  {
    // The Sigma mark for the Delta badges (founder, 2026-12-20), 18px tall
    // like the line icons (SigmaMark draws its image at 0.84 × 296/290).
    icon: <SigmaMark size={18 / ((0.84 * 296) / 290)} title="" />,
    ...MAXX_BENEFITS.delta,
  },
];

export function MaxxBenefits({
  headingId,
  headingRef,
  onSubscribe,
  subscribeHref = MAXX_SUBSCRIBE_HREF,
}: {
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  onSubscribe: () => void;
  /** Where Subscribe goes. The slide's own link unless a host gives another:
   *  the phone homepage's Max AI orb draws this same offer in a drawer
   *  (feed/home/MaxSubscribeDrawer) and opens the plan page with its own
   *  `from`, so a join is recorded as coming from the orb, not the tour. */
  subscribeHref?: string;
}) {
  return (
    <>
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className={s.maxxTitle}>
        MAXX <span className={s.green}>AI</span>
      </h2>
      <ul className={s.maxxRows}>
        {ROWS.map((row) => (
          <li key={row.title} className={s.maxxRow}>
            <span className={s.tile} aria-hidden="true">
              {row.icon}
            </span>
            <div className={s.maxxText}>
              <div className={s.maxxRowTitle}>{row.title}</div>
              <div className={s.maxxRowBody}>{row.body}</div>
            </div>
          </li>
        ))}
      </ul>
      {/* onNavigate, not onClick: it runs only when this tab really goes to the
          plan (never for a Cmd or Ctrl click into a new tab), so the resume
          point is written only for a trip that will come back. */}
      <Link href={subscribeHref} className={`${s.primary} ${s.subscribe}`} onNavigate={onSubscribe}>
        {MAXX_CTA}
      </Link>
    </>
  );
}
