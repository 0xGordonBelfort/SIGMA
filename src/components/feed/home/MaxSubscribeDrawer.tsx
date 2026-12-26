"use client";

// MaxSubscribeDrawer — what the homepage's Max AI orb opens for someone who is
// not subscribed, and what the phone's dashboard opens for the plan.
//
// Founder 2026-12-22: "If the user isn't subscribed, the orb instead opens the
// bottom-up subscribe drawer with the forty-nine dollar a month offer, same
// content as the sign-in flow."
//
// ── THE SAME CONTENT, NOT A COPY OF IT ──
// The sign-in flow's offer is the welcome tour's MAXX AI slide, and this draws
// that slide's own component (tour/MaxxBenefits): its title, its five benefits
// and its "Subscribe · $49 a month" button, whose words and price come from
// lib/maxx-plan. A change to the plan changes both at once.
//
// ── WHAT SUBSCRIBE DOES ──
// What it does on the slide: it opens the plan page (/subscribe?plan=maxx).
// There is no MAXX AI checkout yet — that page takes the waitlist until Stripe
// goes live (docs/maxx-ai-one-subscription.md) — so nothing is charged from
// here, and nothing here says otherwise. `from=orb` (or `from=dashboard`) is
// the plan page's record of where a join came from, as the slide's is
// `from=tour`.
//
// ── THE CHROME ──
// The sign-in pass's own bottom sheet (signin/consent.module.css): full width,
// 28px top corners, a 40 x 5 grab handle, over a 62% dim, in the black glass
// every phone drawer is (globals.css, the --drawer set). A tap on the dim, or
// Escape, closes it. Rendered through a portal, above the bottom bar.

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { MaxxBenefits } from "@/components/tour/MaxxBenefits";
import s from "./home.module.css";

export function MaxSubscribeDrawer({ from = "orb", onClose }: { from?: "orb" | "dashboard"; onClose: () => void }) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The page behind does not scroll while the drawer is up; the offer's title
  // takes focus, as it does on the slide.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    headingRef.current?.focus();
    return () => {
      root.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <>
      <div className={s.offerScrim} aria-hidden="true" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby={headingId} className={s.offer}>
        <span aria-hidden="true" className={s.offerHandle} />
        <MaxxBenefits
          headingId={headingId}
          headingRef={headingRef}
          subscribeHref={`/subscribe?plan=maxx&from=${from}`}
          // The drawer goes as the plan page opens, so coming Back lands on the
          // page it was opened from and not on a drawer over it.
          onSubscribe={onClose}
        />
      </div>
    </>,
    document.body
  );
}
