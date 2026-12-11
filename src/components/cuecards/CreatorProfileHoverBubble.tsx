"use client";

// CreatorProfileHoverBubble — wraps a cue card's creator @handle so hovering it
// reveals the PLATFORM-STANDARD X-style creator profile card (the exact
// Tv2ProfileHoverCard used on the Sigma Terminal / trade-view token rows):
// banner, framed avatar, name + blue @handle + badges, follower/following
// counts, wallet chip, a Diamond Points row, and the green Follow toggle.
//
// ── REAL METRICS ONLY ────────────────────────────────────────────────────────
// This bubble used to build the whole profile from a seeded hash of the handle
// (followers = 400 + hash%48000, following = 40 + hash%900, and a fabricated
// base58 "dev wallet"). Hovering a REAL Sigma creator therefore showed invented
// follower counts and an invented wallet address next to their real name — the
// wallet in particular is something a viewer could act on.
//
// The card now reads the platform's own public profile endpoints, lazily, on
// hover intent:
//   GET /api/users/<handle>/profile  → displayName, avatarUrl, bannerUrl,
//                                      followersCount, followingCount, points
//   GET /api/users/<handle>/badges   → the REAL gold-check / Δ org badges
// Both are read-only, already used elsewhere in the app (the live-room
// UserProfileSheet fetches the same profile route), and both are treated
// defensively — any non-200 (including the P2021/P2022 500s this repo hits on
// drifted tables) degrades to "no metric", never to a made-up one.
//
// Rules this file follows:
//   • Nothing is fetched until the pointer has rested on the handle
//     (HOVER_INTENT_MS) — a timeline can hold dozens of these, and a fast
//     scrub across the feed must not fire a burst of requests.
//   • Results are cached per handle for the session, and concurrent hovers
//     of the same handle share one in-flight request.
//   • While the fetch is in flight the card shows a LOADING state (indeterminate
//     bar + aria-busy, counts render "—"), never a plausible number that later
//     changes.
//   • A metric that isn't available is OMITTED ("—"), never rendered as 0.
//     Diamond Points are dropped at 0 specifically because the profile route
//     swallows a points-engine failure into `points: 0`, so 0 there cannot be
//     told apart from "unknown".
//   • No wallet is fabricated. The public profile read exposes no wallet
//     address, so the chip renders "—" unless a caller passes a REAL one.
//   • The seeded generators survive ONLY behind the viewer's demo switch so
//     demo surfaces keep reading as populated profiles. With it off they
//     never run.
//   • Follow is the real follow API (D10, 2026-12-11) — it used to be a
//     local toggle that followed nobody. See Tv2ProfileHoverCard.
//
// The card is portalled to <body> with fixed positioning so the cue-card frame
// / feed row can't clip it.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import {
  Tv2ProfileHoverCard,
  type Tv2Profile,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { seedFrom } from "@/lib/cuecards/seeds";
import type { CueCreator } from "@/lib/cuecards/types";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/** Pointer must rest this long on the handle before we hit the network. */
const HOVER_INTENT_MS = 180;

/** Value the shared profile card renders when nothing backs a field. Matches
 *  the convention TradeViewV2's holder modal already uses ("— where nothing
 *  backs a value"). */
const NO_VALUE = "—";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** DEMO ONLY. Deterministic short base58-ish wallet ("Bx7q…9kF2") from the
 *  handle. Never called unless DEMO_MODE is on — a fabricated address next to
 *  a real creator is actionable misinformation. */
function seededWallet(handle: string): string {
  const chunk = (salt: string) => {
    let x = seedFrom(handle + salt);
    let out = "";
    for (let i = 0; i < 4; i++) {
      out += B58[x % 58];
      x = Math.floor(x / 58) + 101;
    }
    return out;
  };
  return `${chunk("-w1")}…${chunk("-w2")}`;
}

/** DEMO ONLY. Handle → display name. Only runs behind DEMO_MODE; against real
 *  data an absent displayName falls back to the handle itself rather than a
 *  title-cased invention. */
function titleCase(h: string): string {
  return h ? h.charAt(0).toUpperCase() + h.slice(1) : h;
}

/* ── Real profile read ────────────────────────────────────────────────────── */

/** The slice of the public profile read this card renders. `null` on any field
 *  the endpoint didn't give us — never 0-as-unknown. */
type RealCreatorProfile = {
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  followers: number | null;
  following: number | null;
  /** Diamond Points (profile route's `points`, same number the leaderboard and
   *  the live-room sheet's Sigma Points pill show). null when 0 — see header. */
  diamondPoints: number | null;
  badges: UserBadge[];
};

/** Session cache: handle → resolved profile (null = no such profile). Only
 *  DEFINITIVE answers land here (200 / 404); a transient failure stays out so a
 *  later hover can retry. */
const profileCache = new Map<string, RealCreatorProfile | null>();
/** Handle → in-flight request, so N cards for one creator make ONE call. */
const profileInflight = new Map<string, Promise<RealCreatorProfile | null>>();

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

async function fetchRealProfile(key: string): Promise<RealCreatorProfile | null> {
  const enc = encodeURIComponent(key);
  const [pRes, bRes] = await Promise.all([
    fetch(`/api/users/${enc}/profile`, { cache: "no-store" }).catch(() => null),
    fetch(`/api/users/${enc}/badges`, { cache: "no-store" }).catch(() => null),
  ]);

  // No profile row (404) is a definitive "this handle has no metrics".
  if (pRes && pRes.status === 404) {
    profileCache.set(key, null);
    return null;
  }
  // Anything else that isn't a clean 200 (network error, 500 from a drifted
  // table) is NOT cached — degrade to "unknown" and allow a later retry.
  if (!pRes || !pRes.ok) return null;

  let profile: Record<string, unknown> | null = null;
  try {
    const body = (await pRes.json()) as { profile?: Record<string, unknown> };
    profile = body?.profile ?? null;
  } catch {
    return null;
  }
  if (!profile) return null;

  let badges: UserBadge[] = [];
  if (bRes && bRes.ok) {
    try {
      const body = (await bRes.json()) as { badges?: UserBadge[] };
      badges = Array.isArray(body?.badges) ? body.badges : [];
    } catch {
      badges = [];
    }
  }

  // `points` is 0 both for a genuinely 0-point account AND when the profile
  // route's points engine threw (it catches into 0). Unknowable apart, so 0
  // omits the row rather than claiming a balance.
  const points = num(profile.points);

  const resolved: RealCreatorProfile = {
    displayName: str(profile.displayName),
    avatarUrl: str(profile.avatarUrl),
    bannerUrl: str(profile.bannerUrl),
    followers: num(profile.followersCount),
    following: num(profile.followingCount),
    diamondPoints: points != null && points > 0 ? points : null,
    badges,
  };
  profileCache.set(key, resolved);
  return resolved;
}

/** Cached, de-duplicated public profile read. */
function loadRealProfile(handle: string): Promise<RealCreatorProfile | null> {
  const key = handle.trim().toLowerCase();
  if (profileCache.has(key)) {
    return Promise.resolve(profileCache.get(key) ?? null);
  }
  const existing = profileInflight.get(key);
  if (existing) return existing;
  const p = fetchRealProfile(key).finally(() => {
    profileInflight.delete(key);
  });
  profileInflight.set(key, p);
  return p;
}

/* ── Component ────────────────────────────────────────────────────────────── */

export function CreatorProfileHoverBubble({
  creator,
  diamonds,
  wallet,
  className,
  onActivate,
  handleIsResolved,
  children,
}: {
  creator: CueCreator;
  /** DEMO ONLY. The CARD's seeded diamond baseline (TokenCueCardVM.diamonds is
   *  documented as a demo baseline, and it's a per-card number, not the
   *  creator's balance). With DEMO_MODE off it is ignored and the Diamond
   *  Points row shows the creator's REAL points from the profile read, or
   *  nothing. Kept in the signature so existing call sites don't break. */
  diamonds?: number;
  /** A REAL on-chain address for this creator, if the host surface has one.
   *  Never pass a derived/seeded value — the chip renders "—" without it. */
  wallet?: string | null;
  className?: string;
  /* ── OPT-IN CLICK (founder 2026-08-16) ────────────────────────────────────
     Omitted, this component behaves EXACTLY as it always has: no onClick, no
     role, no tabIndex, and — critically — no stopPropagation.

     ⚠️ THE OMISSION IS THE WHOLE SAFETY MECHANISM. Three shipped surfaces
     wrap this bubble in their own clickable region and RELY on the click
     falling through to it: PostCard.tsx:743 (For You / Discover cue cards),
     FeedTabs.tsx:938, and CreatorTokenTimelineList.tsx:801. An unconditional
     stopPropagation here would silently kill "tap the creator area → open the
     token ticket" on all three. So the swallow is scoped to call sites that
     actually asked for it. */
  onActivate?: (e: ReactMouseEvent | ReactKeyboardEvent) => void;
  /** Pass false when `creator.handle` is NOT a real username (a ticker, say).
   *  The shared hover card renders a `/profile/<handle>` anchor otherwise
   *  (TradeViewV2.tsx:371), and for a non-username that anchor is a link to a
   *  guaranteed 404. */
  handleIsResolved?: boolean;
  children: ReactNode;
}) {
  const demo = useDemoMode();
  const triggerRef = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<number | null>(null);
  const fetchTimer = useRef<number | null>(null);
  const mounted = useRef(true);
  /** Bumped whenever the handle changes; a response tagged with an older id is
   *  dropped so a recycled card can't paint the previous creator's counts. */
  const reqId = useRef(0);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [real, setReal] = useState<RealCreatorProfile | null>(null);
  const [loading, setLoading] = useState(false);

  const handle = creator.handle;
  // The read is attempted for ANY non-empty handle rather than gating on
  // `creator.isReal`. That flag is set by the cue-card VM builders, and a host
  // surface that assembles a CueCreator by hand (the timeline callout header)
  // can easily leave it false for a genuinely real user — which would silently
  // strand that creator with no metrics forever. A handle with no profile row
  // just 404s once and is cached as "no profile", so the cost is one request
  // per unknown handle per session, only on deliberate hover.
  const canFetch = handle.trim().length > 0;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      if (fetchTimer.current) window.clearTimeout(fetchTimer.current);
    };
  }, []);

  // A different creator (card recycled in a virtualised feed) drops the old
  // result so the previous creator's counts can never show under a new handle.
  useEffect(() => {
    reqId.current += 1;
    setReal(profileCache.get(handle.trim().toLowerCase()) ?? null);
    setLoading(false);
    if (fetchTimer.current) {
      window.clearTimeout(fetchTimer.current);
      fetchTimer.current = null;
    }
  }, [handle]);

  const startFetch = useCallback(() => {
    if (!canFetch) return;
    const key = handle.trim().toLowerCase();
    if (profileCache.has(key)) {
      setReal(profileCache.get(key) ?? null);
      setLoading(false);
      return;
    }
    const id = reqId.current;
    setLoading(true);
    void loadRealProfile(handle)
      .then((r) => {
        // Late response for a handle this card has since moved off — drop it.
        if (!mounted.current || reqId.current !== id) return;
        setReal(r);
      })
      .finally(() => {
        if (mounted.current && reqId.current === id) setLoading(false);
      });
  }, [canFetch, handle]);

  const openNow = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) {
      const PW = 300; // card width (Tv2ProfileHoverCard)
      const PH = 300; // approx card height (with the diamond row)
      const GAP = 8;
      const M = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(M, r.left), vw - PW - M);
      const below = r.bottom + GAP;
      const top = below + PH <= vh ? below : Math.max(M, r.top - PH - GAP);
      setPos({ left, top });
    }
    setOpen(true);
    // Hover INTENT, not hover: scrubbing the cursor across a feed of cards
    // cancels before this fires, so no burst of requests.
    if (fetchTimer.current) window.clearTimeout(fetchTimer.current);
    fetchTimer.current = window.setTimeout(() => {
      fetchTimer.current = null;
      startFetch();
    }, HOVER_INTENT_MS);
  };

  const scheduleClose = () => {
    if (fetchTimer.current) {
      window.clearTimeout(fetchTimer.current);
      fetchTimer.current = null;
    }
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };

  // ── Build the card's profile ──────────────────────────────────────────────
  // Real read first; the viewer's demo switch fills the gaps on demo
  // surfaces; otherwise the field is omitted (null → the shared card renders
  // "—").
  const demoBadges = demo ? creator.badges : undefined;
  const profile: Tv2Profile = {
    name:
      real?.displayName ??
      (demo && !real ? titleCase(handle) : handle),
    handle,
    avatarUrl: real?.avatarUrl ?? creator.avatarUrl ?? null,
    // Tv2Img paints its own seeded gradient placeholder when this is null —
    // that's decorative art, not a claimed metric.
    bannerUrl: real?.bannerUrl ?? null,
    followers:
      real?.followers ??
      (demo && !real ? 400 + (seedFrom(handle + "-followers") % 48000) : null),
    following:
      real?.following ??
      (demo && !real ? 40 + (seedFrom(handle + "-following") % 900) : null),
    // No public read exposes a creator's wallet, so unless the host surface
    // hands us a real one the chip shows "—". NEVER a seeded address.
    wallet:
      str(wallet)?.trim() ||
      (demo && !real ? seededWallet(handle) : NO_VALUE),
    badges: real ? (real.badges.length > 0 ? real.badges : undefined) : demoBadges,
    handleIsResolved,
  };

  // Diamond Points row: real points when the profile read has them, the card's
  // seeded baseline only on demo surfaces, otherwise the row is dropped.
  const diamondPoints =
    real?.diamondPoints ?? (demo && !real ? diamonds : undefined);

  /* The trigger swallows the click BEFORE running the caller's handler, so a
     host card's onClick never also fires. Both are gated on `onActivate` —
     see the prop's note about the three surfaces that need fall-through. */
  const activate = onActivate
    ? (e: ReactMouseEvent | ReactKeyboardEvent) => {
        e.stopPropagation();
        onActivate(e);
      }
    : undefined;

  return (
    <span
      ref={triggerRef}
      className={className}
      onMouseEnter={openNow}
      onMouseLeave={scheduleClose}
      onClick={activate}
      onKeyDown={
        activate
          ? (e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              // Only when the trigger ITSELF is focused — never swallow a key
              // meant for something focusable inside it.
              if (e.target !== e.currentTarget) return;
              e.preventDefault();
              activate(e);
            }
          : undefined
      }
      role={onActivate ? "link" : undefined}
      tabIndex={onActivate ? 0 : undefined}
    >
      {children}
      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-label={`@${handle} profile`}
            aria-busy={loading || undefined}
            className="fixed z-[200]"
            style={{ left: pos.left, top: pos.top }}
            onMouseEnter={openNow}
            onMouseLeave={scheduleClose}
            /* ⚠️ THE PORTAL DOES NOT ESCAPE REACT'S EVENT SYSTEM. This node is
               mounted on document.body, but it is rendered as a React CHILD of
               the trigger above, so a click on the card's Follow button or its
               @handle link still propagates along the REACT tree into whatever
               wraps the trigger. Without this, tapping Follow inside the bubble
               would also fire the host card's click. Belt-and-braces with the
               host's own contains() guard: this stops it at the source, that
               one catches anything routed differently. */
            onClick={onActivate ? (e) => e.stopPropagation() : undefined}
          >
            <div className="relative">
              {/* Follow is REAL (D10): the shared card follows the handle
                  through the follow API once it is a resolved username. Only
                  a demo persona (switch on, no real profile behind the
                  handle) keeps a local flip — a fixture handle may belong to
                  a real stranger, so it never reaches the network. */}
              <Tv2ProfileHoverCard
                p={profile}
                diamonds={diamondPoints}
                followFixture={demo && !real}
              />
              {loading && (
                <>
                  {/* Indeterminate loading bar across the top of the card. The
                      counts stay "—" until the real numbers land — no
                      placeholder number that silently changes. */}
                  <span
                    aria-hidden
                    data-testid="creator-bubble-loading"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px] animate-pulse rounded-t-2xl bg-green-400/80"
                  />
                  <span className="sr-only">Loading profile…</span>
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </span>
  );
}
