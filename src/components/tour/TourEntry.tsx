"use client";

// The optional Sigma tour's entry on Home (founder, 2026-12-20; boards Home and
// Web-Home): a toast with the four-block mark, "Take the Sigma tour" and, in
// green, "+1,000 diamonds when you finish". Tapping it opens the tour, whose
// code loads only then; the × hides it for the browser session.
//
// The award builder mounts <TourEntry /> on /feed for accounts that can earn
// the tour grant and have not been paid it. This component also owns that
// grant's claim, so it outlives the overlay: the finish card asks for it, the
// POST is retried once, and the nav total is refreshed (router.refresh) only
// once the card is closed, so a refresh never pulls the card away mid-count.
// After a recorded claim the toast does not come back.
//
// Connected apps (founder, 2026-12-21): the page hands in the slide's state
// as the server decided it (`connect`), and this reads the X round trip's
// result on the way back (?x= and ?x_reason=, which /api/x/callback appends
// to /feed), keeps it for the slide and takes it out of the address bar. The
// resume point the slide wrote on its way out reopens the tour on it.
import {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { parseXResult, type XResult } from "@/components/onboarding/steps/steps";
import type { ConnectedAppsState } from "@/lib/connected-apps/providers";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import styles from "./tourToast.module.css";
import { CloseIcon } from "./TourBits";
import {
  TOAST_DISMISSED_KEY,
  TOUR_GRANT_LABEL,
  TOUR_LAYER_Z,
  TOUR_RESUME_KEY,
  TOUR_RESUME_TTL_MS,
  TOUR_SLIDE_COUNT,
  type ClaimState,
  type TourStage,
} from "./tour-shared";

// The tour itself (slides, charts, captures, the finish card) is its own
// chunk: /feed ships only this toast until the tour is opened.
const TourOverlay = dynamic(() => import("./TourOverlay").then((m) => m.TourOverlay), {
  ssr: false,
  loading: () => <div className={styles.loading} style={{ zIndex: TOUR_LAYER_Z }} aria-hidden="true" />,
});

/** Warm the tour's chunk when a pointer or focus reaches the toast. */
function preloadTour() {
  void import("./TourOverlay").catch(() => {});
}

// The canvas draws the toast's mark 28px tall; SigmaMark draws it at
// 0.84 × 296/290 of its box (HEIGHT_RATIO in src/components/ui/SigmaMark.tsx).
const TOAST_MARK_SIZE = 28 / ((0.84 * 296) / 290);

/** POST /api/me/grants/tour (the award builder's route; payGrant underneath). */
const TOUR_GRANT_URL = "/api/me/grants/tour";
const RETRY_DELAY_MS = 900;

type GrantOutcome = "recorded" | "ineligible" | "error";

/** One attempt. "recorded" covers paid now and paid before ("already"):
 *  either way the 1,000 are in the account. */
async function postTourGrant(): Promise<GrantOutcome> {
  let res: Response;
  try {
    res = await fetch(TOUR_GRANT_URL, {
      method: "POST",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  } catch {
    return "error";
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const word = outcomeWord(body);
  if (word === "paid" || word === "already") return "recorded";
  if (word === "ineligible") return "ineligible";
  if (!res.ok) return "error";
  if (word === "error" || word === "failed" || (isRecord(body) && body.ok === false)) return "error";
  return "recorded";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** payGrant's answer, wherever the route puts it. */
function outcomeWord(body: unknown): string | null {
  if (!isRecord(body)) return null;
  for (const key of ["result", "outcome", "status"]) {
    const v = body[key];
    if (typeof v === "string") return v;
  }
  return null;
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode): the toast then just returns.
  }
}

function removeSession(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // As above.
  }
}

/** The X round trip's result in this page's address (?x=, with ?x_reason=
 *  on errors), taken once: the two parameters are removed with
 *  replaceState(null, …), not history.state, so Next's router keeps step. */
function takeXReturn(): XResult | null {
  const url = new URL(window.location.href);
  const { searchParams } = url;
  if (!searchParams.has("x") && !searchParams.has("x_reason")) return null;
  const result = parseXResult(searchParams.get("x"), searchParams.get("x_reason"));
  searchParams.delete("x");
  searchParams.delete("x_reason");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  return result;
}

/** A fresh resume point left by a trip away (Subscribe, Unlock, Connect X),
 *  taken once: the slide to open on. */
function takeResume(): number | null {
  const raw = readSession(TOUR_RESUME_KEY);
  if (raw === null) return null;
  removeSession(TOUR_RESUME_KEY);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const { i, at } = parsed;
    if (typeof i !== "number" || typeof at !== "number") return null;
    if (Date.now() - at > TOUR_RESUME_TTL_MS || i < 0 || i >= TOUR_SLIDE_COUNT) return null;
    return Math.floor(i);
  } catch {
    return null;
  }
}

/** If the tour's chunk fails to load or the tour throws, close it quietly and
 *  leave Home as it was (the toast comes back). */
class TourGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function TourEntry({
  connect = null,
}: {
  /** Connected apps as the server decided it (src/lib/connected-apps/
   *  state.ts); null or absent: everything gated stays locked. */
  connect?: ConnectedAppsState | null;
}): JSX.Element | null {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  // Hidden until sessionStorage has been read, so a dismissed toast never flashes.
  const [dismissed, setDismissed] = useState(true);
  const [finished, setFinished] = useState(false);
  const [open, setOpen] = useState(false);
  const [startAt, setStartAt] = useState(0);
  const [claim, setClaim] = useState<ClaimState>("idle");
  // The X round trip's result, for Connected apps; dropped when the tour
  // closes, so a later tour does not show an old result.
  const [xReturn, setXReturn] = useState<XResult | null>(null);
  const claimRef = useRef<ClaimState>("idle");
  const refreshWhenClaimedRef = useRef(false);
  const refocusToastRef = useRef(false);
  const toastButtonRef = useRef<HTMLButtonElement>(null);

  const updateClaim = useCallback((next: ClaimState) => {
    claimRef.current = next;
    setClaim(next);
  }, []);

  useEffect(() => {
    setMounted(true);
    setDismissed(readSession(TOAST_DISMISSED_KEY) === "1");
    // Only a found result is kept: a second run of this effect (React's
    // development double mount) finds the address already clean. And only
    // when the tour reopens on it: a result whose resume point is gone (× on
    // the way out, a trip older than the resume window) would otherwise
    // surface later, out of context, the next time the slide is shown.
    const xResult = takeXReturn();
    // Back from the MAXX AI plan (Subscribe, Unlock) or from X: the tour
    // carries on where it was.
    const resumeAt = takeResume();
    if (xResult && resumeAt !== null) setXReturn(xResult);
    if (resumeAt !== null) {
      setStartAt(resumeAt);
      setOpen(true);
    }
  }, []);

  // Not while a claim is still landing either: it is about to retire the toast.
  const showToast = mounted && !dismissed && !finished && !open && claim !== "pending";

  // Leaving the tour returns focus to the toast that opened it.
  useEffect(() => {
    if (showToast && refocusToastRef.current) {
      refocusToastRef.current = false;
      toastButtonRef.current?.focus({ preventScroll: true });
    }
  }, [showToast]);

  const openTour = useCallback(() => {
    setStartAt(0);
    setOpen(true);
  }, []);

  const dismiss = useCallback(() => {
    setDismissed(true);
    writeSession(TOAST_DISMISSED_KEY, "1");
  }, []);

  // Record the tour grant: once at a time, retried once. The finish card
  // counts the +1,000 up only after this says it is recorded (D10).
  const startClaim = useCallback(() => {
    if (claimRef.current === "pending" || claimRef.current === "done") return;
    updateClaim("pending");
    void (async () => {
      let outcome = await postTourGrant();
      if (outcome === "error") {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        outcome = await postTourGrant();
      }
      if (outcome === "recorded") {
        updateClaim("done");
        setFinished(true);
        writeSession(TOAST_DISMISSED_KEY, "1");
        removeSession(TOUR_RESUME_KEY);
        if (refreshWhenClaimedRef.current) {
          refreshWhenClaimedRef.current = false;
          router.refresh();
        }
        return;
      }
      refreshWhenClaimedRef.current = false;
      if (outcome === "ineligible") {
        // This account cannot earn the tour grant: stop offering it.
        updateClaim("ineligible");
        setDismissed(true);
        writeSession(TOAST_DISMISSED_KEY, "1");
      } else {
        updateClaim("failed");
      }
    })();
  }, [router, updateClaim]);

  const closeTour = useCallback(
    (stage: TourStage) => {
      setOpen(false);
      setXReturn(null);
      // Leaving drops any resume point: a Subscribe tap that opened the plan
      // in another tab (Cmd or Ctrl click) wrote one but left this tab here.
      // A real trip to the plan unmounts this and never reaches closeTour.
      removeSession(TOUR_RESUME_KEY);
      // The toast comes straight back unless a claim is landing or landed;
      // focus returns to it then, and only then.
      refocusToastRef.current = claimRef.current === "idle" || claimRef.current === "failed";
      if (stage !== "finish") return;
      // Done: refresh the shell so the nav's Diamond total takes the grant in.
      // Still recording? Refresh as soon as it lands.
      if (claimRef.current === "done") router.refresh();
      else if (claimRef.current === "pending") refreshWhenClaimedRef.current = true;
    },
    [router]
  );

  const onTourFailed = useCallback(() => {
    closeTour(claimRef.current === "idle" ? "tour" : "finish");
  }, [closeTour]);

  const rememberResume = useCallback((resumeAt: number) => {
    writeSession(TOUR_RESUME_KEY, JSON.stringify({ i: resumeAt, at: Date.now() }));
  }, []);

  if (!mounted) return null;

  return (
    <>
      {showToast
        ? createPortal(
            <div className={cn(inter.className, styles.toast)} role="status">
              <button
                ref={toastButtonRef}
                type="button"
                className={styles.open}
                onClick={openTour}
                onPointerEnter={preloadTour}
                onFocus={preloadTour}
              >
                <span className={styles.mark} aria-hidden="true">
                  <SigmaMark size={TOAST_MARK_SIZE} title="" />
                </span>
                <span className={styles.text}>
                  <span className={styles.title}>Take the Sigma tour</span>
                  <span className={styles.sub}>{`+${TOUR_GRANT_LABEL} diamonds when you finish`}</span>
                </span>
              </button>
              <button type="button" className={styles.dismiss} onClick={dismiss} aria-label="Dismiss the tour">
                <CloseIcon />
              </button>
            </div>,
            document.body
          )
        : null}
      {open
        ? createPortal(
            <TourGuard onFail={onTourFailed}>
              <TourOverlay
                initialIndex={startAt}
                claim={claim}
                onClaim={startClaim}
                onClose={closeTour}
                onSubscribe={rememberResume}
                connect={connect}
                xReturn={xReturn}
              />
            </TourGuard>,
            document.body
          )
        : null}
    </>
  );
}
