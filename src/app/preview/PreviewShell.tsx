"use client";

// PreviewShell — the view switcher for the consolidated DEV-ONLY /preview
// route. Replaces the four separate replicas (/rail-preview,
// /communities-preview, /userprofile-preview, /foryou-preview).
//
// TWO RULES drive the structure here:
//
//  1. EXACTLY ONE view mounts at a time. Profile and For You each mount their
//     OWN AppShell (fixed left nav, sticky shell bar, the Docking Station
//     column); two shells alive at once fight over fixed positioning and the
//     dock slot registration. So this is a switch, never four hidden panes.
//
//  2. The switcher is a FIXED overlay rendered as a SIBLING of the view, not
//     inside it. AppShell's <main> carries `@container`, and a container
//     becomes the containing block for fixed descendants — a control mounted
//     inside would be positioned against the middle column instead of the
//     viewport. z-[400] clears everything the shell paints: the sticky shell
//     bar is z-50 and the dock's tallest layer (its card menu) is z-[210].

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Mic, Plus, RotateCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import { CommunitiesView } from "@/components/communities/CommunitiesView";
import { PREVIEW_SYNDICATES } from "@/lib/syndicates/demo";
import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import {
  LiveSpacesDrawer,
  type LiveSpaceBubbleData,
} from "@/components/launchpad/LiveSpacesDrawer";
import type { LiveSpaceRoom } from "@/components/launchpad/liveSpaces";
import { LiveSpacesBubbleList } from "@/components/dock/modules/LiveSpacesModule";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { ProfilePreviewClient } from "./ProfilePreviewClient";
import { ForYouPreviewClient } from "./ForYouPreviewClient";
import { MarketplacePreviewClient } from "./MarketplacePreviewClient";
import { CollectionPreviewClient } from "./CollectionPreviewClient";
import { NftDetailPreviewClient } from "./NftDetailPreviewClient";
import { CreateConsole } from "@/components/create/CreateConsole";
import { GrindLeaderboard } from "@/components/grind/GrindLeaderboard";
// PREVIEW-ONLY demo data. Never import this from a real page — the real
// leaderboard stays empty until credits are purchased (spec §1.0a).
import {
  PREVIEW_GRIND_BOARD,
  PREVIEW_GRIND_PROJECTS,
  PREVIEW_GRIND_TAG,
} from "@/lib/grind/demo";

const VIEWS = [
  { key: "communities", label: "Communities" },
  { key: "profile", label: "Profile" },
  { key: "foryou", label: "For You" },
  { key: "spaces", label: "Spaces" },
  { key: "marketplace", label: "Marketplace" },
  { key: "collection", label: "Collection" },
  { key: "nft", label: "NFT" },
  // The merged creation console — Coins / Pre-sale / NFTs / Hybrid "404".
  // It also stands alone at /create-console-preview; this entry is so it is
  // reachable from the one switcher rather than only by typing the URL.
  { key: "create", label: "Create" },
  // The grind leaderboard, on sample data. The real surface renders whatever
  // GrindScore holds, which is nothing until credits land.
  { key: "grind", label: "Grind" },
] as const;

export type PreviewView = (typeof VIEWS)[number]["key"];

const DEFAULT_VIEW: PreviewView = "communities";

function parseView(raw: string | null): PreviewView {
  return VIEWS.some((v) => v.key === raw) ? (raw as PreviewView) : DEFAULT_VIEW;
}

/* ── Go Live surface override (dev only, and dev only by construction) ──
 *
 * Go Live follows the platform rule: populate the Docking Station when the
 * orb is there, fall back to its OWN MODAL when it is not. Reviewing the
 * second half used to mean dragging the window under the dock breakpoint (now 1200px) — at which point
 * the dock, the carousel and the fixed-pane layout all change too, so you
 * were never comparing like with like.
 *
 * `?goLive=dock` / `?goLive=modal` forces the branch at any width. The reader
 * lives in TopBarContext (readForcedGoLiveSurface) behind a
 * `NODE_ENV !== "development"` guard that folds to `return null` in a
 * production build; these buttons only write the query string. Production
 * behaviour stays exactly "dock if available, else modal".
 *
 * ⚠️ SO THESE THREE BUTTONS ARE INERT ON BETA, and the second half of this
 * note used to explain that away with "the route that hosts them 404s outside
 * `next dev` anyway". IT NO LONGER DOES — the founder removed /preview's
 * production gate on 2026-10-09 so the marketplace is reachable for testers.
 * The TopBarContext guard was left in place on purpose (it is app-wide, and
 * stops any query string from changing the shipped dock-vs-modal rule), which
 * means this is a known dead control in production rather than a hidden one.
 * Ungating it would have to be scoped to this route, not done in that reader.
 */
const GO_LIVE_FORCES = [
  { key: "", label: "Auto" },
  { key: "dock", label: "Dock" },
  { key: "modal", label: "Modal" },
] as const;

type GoLiveForce = (typeof GO_LIVE_FORCES)[number]["key"];

function parseGoLiveForce(raw: string | null): GoLiveForce {
  return raw === "dock" || raw === "modal" ? raw : "";
}

/** DEV affordance — dashed amber, the same grammar as the Spaces bench's
 *  ReviewBar, so it can never be mistaken for production chrome. */
function GoLiveForceSwitch({
  value,
  onSelect,
}: {
  value: GoLiveForce;
  onSelect: (v: GoLiveForce) => void;
}) {
  return (
    <div
      // Parked directly under the view switcher (which ends at y=48) rather
      // than beside it: that seat was measured to clear the search field on
      // the left and the Σ / Live Spaces / GO LIVE cluster on the right, and
      // covering the Go Live button is the one thing this control must not
      // do — it is the button the reviewer has to click.
      className="fixed top-[52px] left-[calc(50%+2.5rem)] z-[400] inline-flex -translate-x-1/2 items-center gap-1 rounded-lg border border-dashed border-amber-400/45 bg-ink-900/95 p-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] backdrop-blur-sm"
    >
      <span className="px-1.5 text-[9px] font-extrabold uppercase tracking-[0.16em] text-amber-300/80">
        Go Live
      </span>
      {GO_LIVE_FORCES.map((f) => {
        const active = f.key === value;
        return (
          <button
            key={f.key || "auto"}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(f.key)}
            className={cn(
              "h-6 rounded-md px-2 text-[10px] font-extrabold uppercase tracking-wide transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300",
              active
                ? "bg-amber-400/15 text-amber-300"
                : "text-ink-400 hover:bg-white/[0.06] hover:text-white"
            )}
          >
            {f.label}
          </button>
        );
      })}
    </div>
  );
}

// Fixture columns for the rail — supplied DIRECTLY (see page.tsx), never via
// the global NEXT_PUBLIC_DEMO_MODE flag. Deterministic, so SSR and hydration
// produce the identical rail.
const PREVIEW_COLUMNS = getMockTerminalColumns("trending");

/** The floating view switcher. Modelled on DiamondMarketTabs (ink track,
 *  raised active pill) with the green accent + uppercase label grammar the
 *  rest of the dev chrome uses. */
function PreviewSwitcher({
  view,
  onSelect,
}: {
  view: PreviewView;
  onSelect: (v: PreviewView) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Preview view"
      // Seated in the shell top bar's empty middle gap. Dead centre clipped
      // the search field's right edge (search ends x=677, a centred 350px
      // control starts at x=665) and bottom-centre buried the stat tiles, so
      // it is nudged right into the run of empty bar between the search and
      // the Σ / Live Spaces / Go Live cluster — the one band of this layout
      // that carries no controls in any of the views.
      //
      // FOUR tabs, and the original metrics with them. A fifth tab (Rail)
      // had forced two compensations — tighter buttons (px-2.5 / 11px) and a
      // bigger nudge (3.75rem) — purely to stop the widened, centre-anchored
      // control from creeping left over the search input. With the fifth tab
      // gone both compensations are unnecessary, so the seat returns to
      // 2.5rem / px-3 / 12px: the control starts at 589 at a 1440 viewport,
      // clear of the search field and short of the Σ boosts button (973).
      className="fixed top-2 left-[calc(50%+2.5rem)] z-[400] inline-flex -translate-x-1/2 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900/95 p-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] backdrop-blur-sm"
    >
      {VIEWS.map((v) => {
        const active = v.key === view;
        return (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(v.key)}
            className={cn(
              "h-8 rounded-lg px-3 text-[12px] font-bold uppercase tracking-wide transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400",
              active
                ? "bg-ink-800 text-green-400 shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                : "text-ink-400 hover:bg-ink-800/60 hover:text-white"
            )}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}

/** Communities view — the REAL CommunitiesView inside the REAL AppShell.
 *
 *  ⚠️ IT USED TO HAND-ROLL THE CHROME, AND THAT IS WHY THE LEFT NAV WAS
 *  MISSING (founder 2026-10-16). This mounted DiamondRewardsProvider +
 *  TopBarProvider + TwoToneTheme + ShellTopBar directly — a partial copy of
 *  what AppShell provides, assembled back when this lived at its own
 *  /communities-preview route. The copy reproduced the rewards bus, the top
 *  bar and the palette, but not LeftSidebar, so the page was reviewed
 *  without the one piece of chrome every real (app) route carries, and the
 *  grid was judged at a width it never actually gets.
 *
 *  Mounting the shell also hands CommunitiesView a REAL Docking Station
 *  instead of its no-provider fallback (`providerPresent`), which is what
 *  the dock-open branch of its grid is written against.
 *
 *  Safe despite rule 1 at the top of this file: EXACTLY ONE view mounts at a
 *  time, so this shell never coexists with Profile's or For You's. Same
 *  pattern as ForYouPreviewClient, fixture viewer props included. */
function CommunitiesPreview({
  communities,
}: {
  communities: CommunityCardVM[];
}) {
  return (
    <TerminalModeProvider>
      <AppShell
        username="degen"
        userId="preview-user"
        displayName="Degen"
        avatarUrl={null}
        points={12480}
        viewerBadges={[]}
        linkedAccounts={[]}
        /* Stand in for the REAL route: /communities is in the full-width
           dock set, /preview is not, and without this the hub renders inside
           the 680px feed column at ~50px a card. */
        pathnameOverride="/communities"
      >
        <CommunitiesView
          communities={communities}
          grindProjects={PREVIEW_GRIND_PROJECTS}
          railColumns={PREVIEW_COLUMNS}
          syndicates={PREVIEW_SYNDICATES}
        />
      </AppShell>
    </TerminalModeProvider>
  );
}

/* ════════════════════════════════════════════════════════════════════
 *  SPACES view — the Live Spaces bubble design bench (round 38, item 13)
 * ════════════════════════════════════════════════════════════════════
 *
 * Shows the ONE redesigned bubble in BOTH of its production
 * presentations, side by side:
 *
 *   • the top-bar dropdown — the REAL <LiveSpacesDrawer/>, pinned open,
 *     anchored off a stand-in button (400px, density "drawer"), and
 *   • the Docking Station module — the REAL <LiveSpacesBubbleList/> in a
 *     520px dock-panel frame (density "dock").
 *
 * Both are fed FIXTURES supplied directly as props. That is safe here and
 * ONLY here: /preview hard-404s outside `next dev` (see page.tsx). The
 * production drawer and dock module keep their honest empty states — the
 * beta database has no live spaces, and neither surface invents any.
 *
 * The approve / iterate / add controls below live in this view only.
 */

const PREVIEW_BADGES: Record<string, UserBadge[]> = {
  gold: [
    { kind: "ORG", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null, goldCheck: true },
  ],
  matrix: [
    { kind: "GREEN_MATRIX", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null },
  ],
  delta: [
    { kind: "PLATFORM_DELTA", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null },
  ],
};

/** Drawer fixtures — the global (all-tokens) listing the header opens. */
const PREVIEW_ROOMS: LiveSpaceRoom[] = [
  {
    streamId: "prev-room-1",
    handle: "sigmafounder",
    displayName: "Sigma",
    avatarUrl: "https://i.pravatar.cc/96?img=12",
    listeners: 1284,
    media: "audio",
    isCreator: true,
    title: "Launch talk: the Social Σxchange",
    ticker: "SIGMA",
  },
  {
    streamId: "prev-room-2",
    handle: "chartwizard",
    displayName: "Chart Wizard",
    avatarUrl: "https://i.pravatar.cc/96?img=33",
    listeners: 412,
    media: "video",
    isCreator: false,
    title: "Deep dive: bonding curve mechanics",
    ticker: "PUMP",
  },
  {
    streamId: "prev-room-3",
    handle: "moonfarmer",
    displayName: null,
    avatarUrl: null,
    listeners: 96,
    media: "audio",
    isCreator: false,
    title: "Alpha hour: mints nobody is watching",
    ticker: "MOON",
  },
  {
    // No title — the bubble prints the honest media label instead of
    // inventing one. Worth keeping in the bench.
    streamId: "prev-room-4",
    handle: "a_really_long_degen_handle",
    displayName: "Very Long Display Name For Truncation",
    avatarUrl: "https://i.pravatar.cc/96?img=5",
    listeners: 9,
    media: "audio",
    isCreator: false,
    title: null,
    ticker: "WAGMI",
  },
];

/** Dock fixtures — same rooms, plus the host badges the dock payload
 *  WOULD carry once /api/streams/live returns them (it does not yet, so
 *  the production module leaves `badges` unset and BadgeRow renders
 *  nothing). Shown here so the badge grammar can be reviewed. */
const PREVIEW_DOCK_BUBBLES: LiveSpaceBubbleData[] = [
  {
    id: "prev-room-1",
    title: "Launch talk: the Social Σxchange",
    hostHandle: "sigmafounder",
    hostName: "Sigma",
    avatarUrl: "https://i.pravatar.cc/96?img=12",
    badges: PREVIEW_BADGES.gold,
    listeners: 1284,
    media: "audio",
    featured: true,
    ticker: "SIGMA",
  },
  {
    id: "prev-room-2",
    title: "Deep dive: bonding curve mechanics",
    hostHandle: "chartwizard",
    hostName: "Chart Wizard",
    avatarUrl: "https://i.pravatar.cc/96?img=33",
    badges: PREVIEW_BADGES.matrix,
    listeners: 412,
    media: "video",
  },
  {
    id: "prev-room-3",
    title: "Alpha hour: mints nobody is watching",
    hostHandle: "moonfarmer",
    avatarUrl: null,
    badges: PREVIEW_BADGES.delta,
    listeners: 96,
    media: "audio",
  },
  {
    id: "prev-room-4",
    title: null,
    hostHandle: "a_really_long_degen_handle",
    hostName: "Very Long Display Name For Truncation",
    avatarUrl: "https://i.pravatar.cc/96?img=5",
    listeners: 9,
    media: "audio",
  },
];

type ReviewStatus = "open" | "approved" | "iterate";

interface ReviewEntry {
  status: ReviewStatus;
  notes: string[];
}

const REVIEW_KEY = "sigma:spaces-bubble-review";
const REVIEW_TARGETS = ["drawer", "dock"] as const;
type ReviewTarget = (typeof REVIEW_TARGETS)[number];

const EMPTY_REVIEW: Record<ReviewTarget, ReviewEntry> = {
  drawer: { status: "open", notes: [] },
  dock: { status: "open", notes: [] },
};

/** DEV-ONLY review affordance. Deliberately dashed + amber so it can never
 *  be mistaken for production chrome. Never rendered by the drawer or the
 *  dock module — only by this bench. */
function ReviewBar({
  entry,
  onStatus,
  onAddNote,
  onRemoveNote,
}: {
  entry: ReviewEntry;
  onStatus: (s: ReviewStatus) => void;
  onAddNote: (note: string) => void;
  onRemoveNote: (i: number) => void;
}) {
  const [draft, setDraft] = useState("");
  const submit = () => {
    const v = draft.trim();
    if (!v) return;
    onAddNote(v);
    setDraft("");
  };
  return (
    <div className="mt-3 rounded-xl border border-dashed border-amber-400/40 bg-amber-400/[0.04] p-2.5">
      <div className="flex items-center gap-1.5">
        <span className="mr-1 text-[9px] font-extrabold uppercase tracking-[0.16em] text-amber-300/80">
          Review
        </span>
        <button
          type="button"
          onClick={() => onStatus(entry.status === "approved" ? "open" : "approved")}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-extrabold uppercase tracking-wide transition",
            entry.status === "approved"
              ? "border-green-400/60 bg-green-400/15 text-green-300"
              : "border-white/12 bg-white/[0.04] text-ink-300 hover:border-green-400/40 hover:text-green-300"
          )}
        >
          <Check size={11} />
          Approve
        </button>
        <button
          type="button"
          onClick={() => onStatus(entry.status === "iterate" ? "open" : "iterate")}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-extrabold uppercase tracking-wide transition",
            entry.status === "iterate"
              ? "border-amber-400/60 bg-amber-400/15 text-amber-300"
              : "border-white/12 bg-white/[0.04] text-ink-300 hover:border-amber-400/40 hover:text-amber-300"
          )}
        >
          <RotateCw size={11} />
          Iterate
        </button>
        <span className="ml-auto text-[10px] font-bold uppercase tracking-wide text-ink-500">
          {entry.status === "open" ? "Undecided" : entry.status}
        </span>
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="Add a change request…"
          className="h-7 w-full rounded-lg border border-white/12 bg-ink-950/80 px-2 text-[11px] text-white placeholder:text-ink-500 focus:border-green-400/45 focus:outline-none"
        />
        <button
          type="button"
          onClick={submit}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/12 bg-white/[0.04] px-2 text-[10px] font-extrabold uppercase tracking-wide text-ink-300 transition hover:border-green-400/50 hover:text-green-300"
        >
          <Plus size={11} />
          Add
        </button>
      </div>

      {entry.notes.length > 0 && (
        <ul className="mt-2 space-y-1">
          {entry.notes.map((n, i) => (
            <li
              key={`${n}-${i}`}
              className="flex items-start gap-1.5 rounded-lg bg-white/[0.04] px-2 py-1 text-[11px] text-ink-200"
            >
              <span className="min-w-0 flex-1 break-words">{n}</span>
              <button
                type="button"
                onClick={() => onRemoveNote(i)}
                aria-label={`Remove note ${i + 1}`}
                className="shrink-0 text-ink-500 transition hover:text-white"
              >
                <X size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BenchPanel({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <section className="min-w-0">
      <h2 className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-green-300/80">
        {title}
      </h2>
      <p className="mt-1 max-w-[46ch] text-[11.5px] leading-snug text-ink-400">
        {subtitle}
      </p>
      <div className="mt-3">{children}</div>
      {footer}
    </section>
  );
}

function SpacesPreview() {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [showEmpty, setShowEmpty] = useState(false);
  const [lastJoin, setLastJoin] = useState<string | null>(null);
  const [review, setReview] =
    useState<Record<ReviewTarget, ReviewEntry>>(EMPTY_REVIEW);

  // Hydrate the saved review AFTER mount — reading localStorage in the
  // useState initializer would diverge between SSR and the client.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(REVIEW_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<
        Record<ReviewTarget, ReviewEntry>
      >;
      setReview({
        drawer: parsed.drawer ?? EMPTY_REVIEW.drawer,
        dock: parsed.dock ?? EMPTY_REVIEW.dock,
      });
    } catch {
      /* corrupt/absent — the bench just starts undecided. */
    }
  }, []);

  const patch = useCallback(
    (target: ReviewTarget, next: (e: ReviewEntry) => ReviewEntry) => {
      setReview((prev) => {
        const merged = { ...prev, [target]: next(prev[target]) };
        try {
          window.localStorage.setItem(REVIEW_KEY, JSON.stringify(merged));
        } catch {
          /* private mode — in-memory review is still fine. */
        }
        return merged;
      });
    },
    []
  );

  const reviewBar = (target: ReviewTarget) => (
    <ReviewBar
      entry={review[target]}
      onStatus={(status) => patch(target, (e) => ({ ...e, status }))}
      onAddNote={(note) =>
        patch(target, (e) => ({ ...e, notes: [...e.notes, note] }))
      }
      onRemoveNote={(i) =>
        patch(target, (e) => ({
          ...e,
          notes: e.notes.filter((_, j) => j !== i),
        }))
      }
    />
  );

  const rooms = showEmpty ? [] : PREVIEW_ROOMS;
  const bubbles = showEmpty ? [] : PREVIEW_DOCK_BUBBLES;

  return (
    <div className="min-h-screen bg-ink-900 px-8 pb-24 pt-16">
      <div className="mx-auto max-w-[1180px]">
        <div className="text-xs font-bold uppercase tracking-wider text-ink-500">
          Live Spaces bubbles — one grammar, two surfaces
        </div>
        <p className="mt-2 max-w-[80ch] text-[12.5px] leading-relaxed text-ink-400">
          The same <span className="font-bold text-white">LiveSpaceBubble</span>{" "}
          renders in the top-bar dropdown and in the Docking Station module,
          at two densities. Fixtures below are supplied directly as props and
          exist only on this dev route — the production drawer and dock module
          keep their honest empty states while the database has no live rooms.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEmpty((v) => !v)}
            className={cn(
              "rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold uppercase tracking-wide transition",
              showEmpty
                ? "border-green-400/60 bg-green-400/15 text-green-300"
                : "border-white/12 bg-white/[0.04] text-ink-300 hover:text-white"
            )}
          >
            {showEmpty ? "Showing empty state" : "Show honest empty state"}
          </button>
          <span className="text-[11px] text-ink-500">
            {lastJoin
              ? `Last join → ${lastJoin}`
              : "Click any bubble to check the join target (nothing opens here)."}
          </span>
        </div>

        <div className="mt-8 flex flex-wrap items-start gap-10">
          <BenchPanel
            title="A · Top-bar dropdown — 400px, density “drawer”"
            subtitle="The REAL LiveSpacesDrawer in global mode, pinned open and anchored off the stand-in button below. Host badges are absent by design: LiveSpaceRoom carries none, so BadgeRow renders nothing rather than inventing marks."
            footer={reviewBar("drawer")}
          >
            <div className="w-[400px]">
              <button
                ref={anchorRef}
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-green-400/40 bg-green-400/10 px-3 py-1.5 text-[12px] font-extrabold text-green-300 transition hover:bg-green-400/20"
              >
                <Mic size={13} />
                Live Spaces · {rooms.length}
              </button>
              {/* The drawer is a fixed-position portal, so it floats over
                  this reserved block rather than sitting inside it. 560px
                  is deliberately taller than the drawer's own
                  min(62vh, 540px) cap, so the review bar underneath can
                  never end up behind it. */}
              <div
                aria-hidden
                className="mt-2 h-[560px] rounded-2xl border border-dashed border-white/10"
              />
              <LiveSpacesDrawer
                open={drawerOpen}
                // Pinned open: the real drawer dismisses on any outside
                // pointerdown, which would close it on every review click.
                // The stand-in button above toggles it instead.
                onClose={() => {}}
                ticker="SIGMA"
                spaces={{ creator: null, community: [], totalListeners: 0 }}
                globalRooms={rooms}
                anchorRef={anchorRef}
                onJoin={(room) =>
                  setLastJoin(
                    `drawer · ${room.streamId ?? `space-${room.handle}`} (surface: dock)`
                  )
                }
                onCreate={() => setLastJoin("drawer · start a space")}
              />
            </div>
          </BenchPanel>

          <BenchPanel
            title="B · Docking Station module — 520px, density “dock”"
            subtitle="The REAL LiveSpacesBubbleList inside the dock's panel chrome (the column only mounts at ≥1200px). Six rooms fit where the old two-up card grid showed two. Badges here show the grammar for when /api/streams/live starts returning them."
            footer={reviewBar("dock")}
          >
            <div className="w-[520px] overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
              <header className="flex h-10 items-center gap-2 border-b border-ink-700/60 px-4">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-400">
                  <Mic size={12} />
                </span>
                <h3 className="truncate text-[10px] font-extrabold uppercase tracking-wider text-white/85">
                  Live Spaces
                </h3>
              </header>
              <LiveSpacesBubbleList
                spaces={bubbles}
                onJoin={(b) => setLastJoin(`dock · ${b.id} (surface: dock)`)}
              />
            </div>
          </BenchPanel>
        </div>
      </div>
    </div>
  );
}

export function PreviewShell({
  communities,
}: {
  communities: CommunityCardVM[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const view = parseView(params.get("view"));
  const goLiveForce = parseGoLiveForce(params.get("goLive"));

  /** One place that builds the route, so switching views can never drop the
   *  Go Live override (and vice versa).
   *
   *  ⚠️ IT MUST ALSO NEVER DROP `collection`. That param is the SEAM the
   *  marketplace wiring agreed on: the dock's Collections list links to
   *  /preview?view=collection&collection=<slug>, and CollectionPreviewClient
   *  reads the param itself rather than taking a prop (so the shell stays out
   *  of the collection page's data path). This function is additive — it
   *  copies the live query string and sets only the two keys it owns — so
   *  `collection`, and anything a view mirrors into the URL, survive a switch
   *  for free. Anything that REPLACES the query string here, rather than
   *  editing it, breaks that seam silently: the page would quietly fall back
   *  to its default collection and look like a loader bug. */
  const go = useCallback(
    (nextView: PreviewView, nextForce: GoLiveForce) => {
      // Start from the live URL, not the useSearchParams snapshot — views
      // mirror their own state into the URL via history.replaceState, and a
      // call that passes Next's own history state (DashboardView's does) is
      // never observed by the router hook. (CommunitiesView passes null since
      // 2026-11-23, so its ?tab= does reach the router; the live URL is right
      // either way.)
      const sp = new URLSearchParams(window.location.search);
      sp.set("view", nextView);
      if (nextForce) {
        sp.set("goLive", nextForce);
      } else {
        sp.delete("goLive");
      }
      // scroll:false — swapping views must not yank the page to the top (the
      // fixed-pane shells own their own scroll regions).
      router.push(`/preview?${sp.toString()}`, { scroll: false });
    },
    [router]
  );

  const select = useCallback(
    (next: PreviewView) => {
      if (next === view) return;
      go(next, goLiveForce);
    },
    [go, view, goLiveForce]
  );

  const selectForce = useCallback(
    (next: GoLiveForce) => {
      if (next === goLiveForce) return;
      go(view, next);
    },
    [go, view, goLiveForce]
  );

  return (
    <>
      <PreviewSwitcher view={view} onSelect={select} />
      {/* Only where a top bar (and therefore a Go Live button) exists — the
          Spaces bench is a bare fixture page with no shell chrome. */}
      {view !== "spaces" && (
        <GoLiveForceSwitch value={goLiveForce} onSelect={selectForce} />
      )}
      {/* key= forces a clean unmount/remount between views so no two AppShell
          trees ever overlap during the transition. */}
      {view === "profile" ? (
        <ProfilePreviewClient key="profile" />
      ) : view === "foryou" ? (
        <ForYouPreviewClient key="foryou" />
      ) : view === "spaces" ? (
        <SpacesPreview key="spaces" />
      ) : view === "marketplace" ? (
        <MarketplacePreviewClient key="marketplace" />
      ) : view === "collection" ? (
        // NO PROPS, DELIBERATELY. The collection page resolves its own
        // identity from the `collection` search param (id or slug — the
        // loader's resolveCollectionKey accepts either) and falls back to the
        // first collection in the catalog when the param is absent. Passing it
        // down from here would give one subject two sources of truth, which is
        // the mistake that gave the NFT chat room two keys.
        <CollectionPreviewClient key="collection" />
      ) : view === "nft" ? (
        <NftDetailPreviewClient key="nft" />
      ) : view === "create" ? (
        /* NO SHELL AROUND IT. Every other view here mounts AppShell because
           it is reviewing a page inside the app chrome; the console is a
           middle-column surface and brings its own column, so wrapping it
           would nest two. `embedded` suppresses only its page ground — the
           switcher paints this one. */
        <div key="create" className="min-h-dvh bg-[#0e100e] px-4 py-6">
          <CreateConsole embedded />
        </div>) : view === "grind" ? (
        /* SAMPLE DATA, AND SAID SO ON THE CARD. Every score here is computed
           by the real scorer in lib/grind/scoring — aggregate() ranks it and
           breakdown() drives the distribution bar — so what this shows is
           what the pipeline would produce, not a mockup of it. That is what
           makes it usable for judging whether 50/30/5/1 distributes the way
           spec §2 argues it does. */
        /* pt-24 clears BOTH fixed overlays, not just the switcher: the view
           switcher sits at top-2 and the dock-mode toggle at top-[52px], so
           the first ~88px of the viewport is spoken for. py-6 put the card
           header underneath them.

           A PLAIN BLOCK COMMENT, not {/* … *​/}: a ternary branch takes ONE
           expression, and a JSX comment container next to the element makes
           two siblings — which is a parse error, not a lint warning. */
        <div key="grind" className="min-h-dvh bg-[#0e100e] px-4 pt-24 pb-6">
          <div className="mx-auto w-full max-w-[560px]">
            <GrindLeaderboard
              tag={PREVIEW_GRIND_TAG}
              rows={PREVIEW_GRIND_BOARD}
              preview
            />
            <div className="mt-3 rounded-2xl border border-[#232723] bg-[#151815] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
                What each row is probing
              </div>
              <ul className="mt-2 grid gap-1.5">
                {PREVIEW_GRIND_BOARD.map((r) => (
                  <li key={r.handle} className="text-[11.5px] leading-snug text-[#6f776f]">
                    <span className="font-bold text-[#c7cec7]">@{r.handle}</span>{" "}
                    — {r.note}
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-3 rounded-2xl border border-[#232723] bg-[#151815] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
                The empty state the real page shows today
              </div>
              <div className="mt-2">
                <GrindLeaderboard tag="yourticker" rows={[]} />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <CommunitiesPreview key="communities" communities={communities} />
      )}
    </>
  );
}
