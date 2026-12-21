"use client";

// The optional Sigma tour (founder, 2026-12-20; boards Tour-01…12 and
// Web-Tour, then Complete and Web-Complete). Loaded only when the Home toast is
// tapped (TourEntry). Full screen and above everything: twelve slides, each a
// real product visual in a Punch frame on Morfi's dotted grid, over (phones) or
// beside (web) a Punch text card whose notch points at it. Back and Next, a
// horizontal swipe on touch, the arrow keys; × or Esc leaves the tour (the toast
// stays). The last slide's "Claim 1,000 Diamonds" opens the finish card, which
// asks TourEntry to record the grant.
//
// While open, the page behind is inert and does not scroll, focus stays inside
// (Tab wraps), and the slide changes are announced politely.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type TouchEvent,
} from "react";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import s from "./tour.module.css";
import { SLIDES, slideStill } from "./tourSlides";
import { TourVisual } from "./TourVisual";
import { MaxxBenefits } from "./MaxxBenefits";
import { TourFinish } from "./TourFinish";
import { CloseIcon, TourDots, useMediaQuery, useReducedMotion } from "./TourBits";
import {
  TOUR_GRANT_LABEL,
  TOUR_LAYER_Z,
  type ClaimState,
  type TourStage,
} from "./tour-shared";

export interface TourOverlayProps {
  /** The slide to open on: 0, or the one after MAXX AI when coming back
   *  from Subscribe. */
  initialIndex: number;
  /** The tour grant's claim, owned by TourEntry. */
  claim: ClaimState;
  /** Record the tour grant (the finish card opening, or Try again). */
  onClaim: () => void;
  /** Leave: × or Esc on a slide ("tour"), or Done, × or Esc on the finish
   *  card ("finish"). */
  onClose: (stage: TourStage) => void;
  /** Subscribe was tapped on MAXX AI: remember where to pick up. */
  onSubscribe: (resumeAt: number) => void;
}

const LAST = SLIDES.length - 1;
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const SWIPE_MIN_PX = 50;
const SWIPE_MAX_MS = 800;

const clampIndex = (i: number) => Math.min(LAST, Math.max(0, Math.floor(i) || 0));

export function TourOverlay({ initialIndex, claim, onClaim, onClose, onSubscribe }: TourOverlayProps) {
  const [index, setIndex] = useState(() => clampIndex(initialIndex));
  const [stage, setStage] = useState<TourStage>("tour");
  const [announcement, setAnnouncement] = useState("");
  // The canvas's web boards from 600px (charts drawn at the web size, larger
  // frames); the two-column web layout itself starts at 1061px (CSS).
  const wide = useMediaQuery("(min-width: 600px)");
  const reducedMotion = useReducedMotion();
  const headingId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const touchRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const shownIndexRef = useRef(index);
  // The latest values, for the document-level key handler.
  const live = useRef({ index, stage, onClose });
  useLayoutEffect(() => {
    live.current = { index, stage, onClose };
  });

  const slide = SLIDES[index];
  const isMaxx = slide.key === "maxx";
  const isLast = index === LAST;

  const goNext = useCallback(() => setIndex((i) => Math.min(LAST, i + 1)), []);
  const goBack = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const claimNow = useCallback(() => {
    setStage("finish");
    onClaim();
  }, [onClaim]);
  const close = useCallback(() => onClose(stage), [onClose, stage]);

  // A modal: the page behind is inert and holds still while the tour is open.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const html = document.documentElement;
    const overflowBefore = html.style.overflow;
    html.style.overflow = "hidden";
    const madeInert: HTMLElement[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el.contains(root) || !(el instanceof HTMLElement) || el.inert) continue;
      el.inert = true;
      madeInert.push(el);
    }
    headingRef.current?.focus({ preventScroll: true });
    return () => {
      html.style.overflow = overflowBefore;
      for (const el of madeInert) el.inert = false;
    };
  }, []);

  // Esc leaves, Tab wraps inside, ← and → page through the slides.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      if (e.key === "Escape") {
        e.preventDefault();
        live.current.onClose(live.current.stage);
        return;
      }
      if (e.key === "Tab") {
        trapTab(e, root);
        return;
      }
      if (live.current.stage !== "tour" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "ArrowRight" && live.current.index < LAST) {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft" && live.current.index > 0) {
        e.preventDefault();
        goBack();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [goNext, goBack]);

  // A new slide: back to its top, say which one it is, and keep focus inside
  // (Back disappears on the first slide).
  useLayoutEffect(() => {
    if (shownIndexRef.current === index) return;
    shownIndexRef.current = index;
    scrollerRef.current?.scrollTo({ top: 0 });
    setAnnouncement(`Step ${index + 1} of ${SLIDES.length}: ${SLIDES[index].title}`);
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement)) {
      nextRef.current?.focus({ preventScroll: true });
    }
  }, [index]);

  // Fetch the next slide's picture while this one is read.
  useEffect(() => {
    const following = SLIDES[index + 1];
    const src = following ? slideStill(following.key) : null;
    if (!src) return;
    const img = new window.Image();
    img.src = src;
  }, [index]);

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      touchRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchRef.current = { x: t.clientX, y: t.clientY, t: e.timeStamp };
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchRef.current;
    touchRef.current = null;
    const t = e.changedTouches[0];
    if (!start || !t || e.timeStamp - start.t > SWIPE_MAX_MS) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    // A swipe pages through; it never claims (that stays a button).
    if (dx < 0) {
      if (index < LAST) goNext();
    } else if (index > 0) {
      goBack();
    }
  };
  const onTouchCancel = () => {
    touchRef.current = null;
  };

  return (
    <div
      ref={rootRef}
      className={cn(inter.className, s.root, stage === "finish" && s.rootFinish)}
      style={{ zIndex: TOUR_LAYER_Z }}
    >
      {stage === "tour" ? (
        <>
          <div className={s.grid} aria-hidden="true" />
          <div className={s.glow} aria-hidden="true" />
          <div ref={scrollerRef} className={s.scroller}>
            <div
              className={s.stage}
              role="dialog"
              aria-modal="true"
              aria-label="Sigma tour"
              onTouchStart={onTouchStart}
              onTouchEnd={onTouchEnd}
              onTouchCancel={onTouchCancel}
            >
              <div className={s.visualCol}>
                <div className={s.visualBox}>
                  <TourVisual key={slide.key} slideKey={slide.key} wide={wide} reducedMotion={reducedMotion} />
                </div>
              </div>
              <div className={s.cardCol}>
                <section className={cn(s.card, isMaxx && s.cardMaxx)} aria-labelledby={headingId}>
                  <span className={s.notch} aria-hidden="true" />
                  <div className={s.cardTop}>
                    <TourDots index={index} />
                    <button type="button" className={s.close} aria-label="Skip the tour" onClick={close}>
                      <CloseIcon />
                    </button>
                  </div>
                  {isMaxx ? (
                    <MaxxBenefits
                      headingId={headingId}
                      headingRef={headingRef}
                      onSubscribe={() => onSubscribe(index + 1)}
                    />
                  ) : (
                    <>
                      <h2 id={headingId} ref={headingRef} tabIndex={-1} className={s.h2}>
                        {slide.title}
                      </h2>
                      <p className={s.body}>{slide.body}</p>
                    </>
                  )}
                  <div className={s.actions}>
                    {index > 0 ? (
                      <button type="button" className={s.textBtn} onClick={goBack}>
                        Back
                      </button>
                    ) : (
                      <span />
                    )}
                    {/* One button throughout, so focus stays on it from slide
                        to slide: the green pill; on MAXX AI (whose green action
                        is Subscribe) a small text Skip, bottom right under
                        Subscribe (founder, 2026-12-20); the claim on the last. */}
                    <button
                      ref={nextRef}
                      type="button"
                      className={isMaxx ? cn(s.textBtn, s.textBtnEnd, s.skipBtn) : s.pill}
                      onClick={isLast ? claimNow : goNext}
                    >
                      {isLast ? `Claim ${TOUR_GRANT_LABEL} Diamonds` : isMaxx ? "Skip" : "Next"}
                    </button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </>
      ) : (
        <TourFinish claim={claim} reducedMotion={reducedMotion} onDone={close} onRetry={onClaim} />
      )}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
    </div>
  );
}

/** Keep Tab and Shift+Tab inside the overlay. */
function trapTab(e: KeyboardEvent, root: HTMLElement) {
  const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0
  );
  if (items.length === 0) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }
  // From anything else inside (the slide's heading, say) the browser's own
  // order already stays inside.
  if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
