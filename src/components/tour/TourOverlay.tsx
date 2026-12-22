"use client";

// The optional Sigma tour (founder, 2026-12-20; boards Tour-01…12 and
// Web-Tour, then Complete and Web-Complete; Connected apps added after MAXX AI
// on 2026-12-21). Loaded only when the Home toast is tapped (TourEntry). Full
// screen and above everything: thirteen slides, each a real product visual in
// a Punch frame on Morfi's dotted grid, over (phones) or beside (web) a Punch
// text card whose notch points at it. Back and Next, a horizontal swipe on
// touch, the arrow keys; × or Esc leaves the tour (the toast stays). The last
// slide's "Claim 1,000 Diamonds" opens the finish card, which asks TourEntry
// to record the grant.
//
// While open, the page behind is inert and does not scroll, focus stays inside
// (Tab wraps), and the slide changes are announced politely. While Connected
// apps' API key sheet is open (a modal <dialog> inside the tour), Esc, Tab,
// the arrows and swipes are the sheet's, not the tour's.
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
import { FALLBACK_STATE, type ConnectedAppsState } from "@/lib/connected-apps/providers";
import type { XResult } from "@/components/onboarding/steps/steps";
import s from "./tour.module.css";
import { SLIDES, slideStill } from "./tourSlides";
import { TourVisual } from "./TourVisual";
import { MaxxBenefits } from "./MaxxBenefits";
import { ConnectedApps } from "./ConnectedApps";
import { TourFinish } from "./TourFinish";
import { CloseIcon, TourDots, useMediaQuery, useReducedMotion } from "./TourBits";
import {
  TOUR_GRANT_LABEL,
  TOUR_LAYER_Z,
  type ClaimState,
  type TourStage,
} from "./tour-shared";

export interface TourOverlayProps {
  /** The slide to open on: 0, or where a trip away left off (Connected apps,
   *  after Subscribe on MAXX AI, or after Unlock or Connect X on it). */
  initialIndex: number;
  /** The tour grant's claim, owned by TourEntry. */
  claim: ClaimState;
  /** Record the tour grant (the finish card opening, or Try again). */
  onClaim: () => void;
  /** Leave: × or Esc on a slide ("tour"), or Done, × or Esc on the finish
   *  card ("finish"). */
  onClose: (stage: TourStage) => void;
  /** This tab is leaving for a page that comes back to Home: Subscribe on
   *  MAXX AI (resumeAt: the slide after it), or Unlock with MAXX AI or
   *  Connect X on Connected apps (resumeAt: Connected apps itself).
   *  Remember where to pick up. */
  onSubscribe: (resumeAt: number) => void;
  /** Connected apps as the server decided it for this account; null when
   *  it was not read (everything gated stays locked). */
  connect: ConnectedAppsState | null;
  /** The X round trip's result (?x= on the way back), shown on Connected
   *  apps. */
  xReturn: XResult | null;
}

const LAST = SLIDES.length - 1;
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const SWIPE_MIN_PX = 50;
const SWIPE_MAX_MS = 800;

const clampIndex = (i: number) => Math.min(LAST, Math.max(0, Math.floor(i) || 0));

/** An open modal <dialog> inside the tour (the API key sheet): its keys and
 *  touches are its own. */
const hasOpenDialog = (root: HTMLElement | null) => !!root?.querySelector("dialog[open]");

/** A field the arrow keys move the caret in. */
function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

export function TourOverlay({
  initialIndex,
  claim,
  onClaim,
  onClose,
  onSubscribe,
  connect,
  xReturn,
}: TourOverlayProps) {
  const [index, setIndex] = useState(() => clampIndex(initialIndex));
  const [stage, setStage] = useState<TourStage>("tour");
  const [announcement, setAnnouncement] = useState("");
  // Connected apps' latest state: the slide is unmounted on the others, so
  // coming back to it shows what it last knew (a key just saved, the
  // server's fresher answer), not the page's first answer.
  const [apps, setApps] = useState<ConnectedAppsState | null>(connect);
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
  const isConnect = slide.key === "connect";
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

  // Esc leaves, Tab wraps inside, ← and → page through the slides; none of
  // it while the API key sheet is open (Esc closes the sheet only).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || hasOpenDialog(root)) return;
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
      if (isEditable(e.target)) return;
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
    if (e.touches.length !== 1 || hasOpenDialog(rootRef.current)) {
      touchRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchRef.current = { x: t.clientX, y: t.clientY, t: e.timeStamp };
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchRef.current;
    touchRef.current = null;
    if (hasOpenDialog(rootRef.current)) return;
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
                  ) : isConnect ? (
                    <ConnectedApps
                      headingId={headingId}
                      headingRef={headingRef}
                      state={apps ?? FALLBACK_STATE}
                      xReturn={xReturn}
                      onAway={() => onSubscribe(index)}
                      onStateChange={setApps}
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
