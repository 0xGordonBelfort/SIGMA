"use client";

// Desktop-only centered live-room modal. Pure wrapper — does NOT
// recreate any UI. The frame is just a backdrop + centered phone-
// shaped container that hosts the real `MobileLiveLayout` so the
// desktop modal is byte-for-byte identical to the mobile experience.
//
// How the contained-fixed trick works:
//   MobileLiveLayout's outer container is `position: fixed`, anchored
//   to the viewport. By wrapping it in an element with a CSS
//   `transform` (or `filter` / `contain: paint`), that element
//   becomes the containing block for any descendant `position:
//   fixed` element. So `transform: translateZ(0)` on the modal
//   frame is enough to make MobileLiveLayout's `fixed inset-x-0
//   bottom-0` resolve relative to the FRAME, not the viewport.
//   No changes needed to MobileLiveLayout itself.

import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
// Type-only imports — these are erased at compile time so they
// don't pull MobileLiveLayout's runtime bundle into this file.
import type {
  MobileHost,
  MobileLiveLayoutProps,
  SpoofMode,
  SpoofPinnedPost,
  SpoofSuperChat,
} from "@/components/stream/MobileLiveLayout";

// Lazy-load MobileLiveLayout — the file is ~10k lines and is the
// single biggest reason this modal lags on first open. By dynamic-
// importing it, the chunk is fetched + parsed only when the user
// actually opens a live room (clicks a card from the list view),
// not on initial app load. The Suspense fallback below paints a
// lightweight skeleton during the fetch so the modal still appears
// instantly with chrome + close button.
const MobileLiveLayout = lazy(() =>
  import("@/components/stream/MobileLiveLayout").then((m) => ({
    default: m.MobileLiveLayout,
  }))
);
import type { ViewMode } from "@/components/stream/ViewModeSelector";
import type { FakePumpFunToken } from "@/lib/fake-pumpfun-tokens";
import type { MagicEdenCollection } from "@/lib/magiceden";
import {
  MOCK_LIVE_SPACES,
  PERSONAS,
  EXTRA_AUDIENCE,
  type MockPersona,
  type MockAudiencePersona,
} from "@/lib/mock-content";
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { useMiniLive } from "./MiniLiveContext";
import { PortalRootProvider } from "./PortalRootContext";
// In-room cohost tap → drawer (was fullscreen MaxAIModal). The
// fullscreen modal stays as the sidebar entry; inside a live room
// we now use the slide-up drawer so the audience grid stays
// visible above the conversation surface.
import { MaxCoPilotDrawer } from "@/components/max/MaxCoPilotDrawer";
import { MaxAwakeningPrewarm } from "@/components/max/MaxAwakeningPrewarm";
import type { PinnedMaxResponse } from "@/lib/pinned-state";

// Unified pool used to look up a space by its ID. The /streams page
// injects FAKE_LIVE_SPACES (IDs like __fake_camera_on__) alongside
// real DB streams, so without merging them in here, clicking one of
// those big LIVE cards would call setModalSpaceId() with an ID this
// modal can't resolve — and silently render nothing. Mapping the
// shape (listenerCount → listenerEstimate; mode VIDEO → STAGE) keeps
// buildBaseProps happy without it caring where the data came from.
const FAKE_AS_MOCK: LiveSpaceCardData[] = FAKE_LIVE_SPACES.map((f) => ({
  id: f.id,
  title: f.title,
  mode: f.mode,
  backgroundUrl: f.backgroundUrl,
  startedAt: f.startedAt,
  creator: {
    id: f.creator.id,
    username: f.creator.username,
    displayName: f.creator.displayName,
    avatarUrl: f.creator.avatarUrl,
  },
  hosts: f.hosts.map((h) => ({
    id: h.id,
    username: h.username,
    displayName: h.displayName,
    avatarUrl: h.avatarUrl,
  })),
  listenerEstimate: f.listenerCount,
  // Forward Max AI Co-Pilot flags so the in-modal MobileLiveLayout
  // knows to render the special <MaxCoHostTile /> for spaces whose
  // creator opted in. Defaults to false / null when the source space
  // didn't set them.
  coPilotEnabled: f.coPilotEnabled ?? false,
  coPilotContext: f.coPilotContext ?? null,
}));

function findLiveSpace(id: string): LiveSpaceCardData | undefined {
  return (
    MOCK_LIVE_SPACES.find((s) => s.id === id) ??
    FAKE_AS_MOCK.find((s) => s.id === id)
  );
}

/** True when `id` belongs to the mock/fake space pools this modal can
 *  render. Real DB streams aren't in those pools — cards for them must
 *  navigate to /streams/[id] instead of opening this modal. */
export function isKnownDemoSpaceId(id: string): boolean {
  return findLiveSpace(id) !== undefined;
}

// Outer gate — does ONLY the context read + early return.
// Memoized so AppShell re-renders that don't touch MiniLiveContext
// (compose toggle, drawer toggle, etc.) skip this component entirely.
// When modalSpaceId is null nothing below mounts, so the ~10 hooks
// inside DesktopLiveRoomModalInner are never run on an idle session.
// Unresolvable ids (real DB streams) also bail here — otherwise the
// Inner's scroll-lock effect would run before its no-space guard and
// invisibly lock page scroll behind a modal that renders nothing.
function DesktopLiveRoomModalGate() {
  const { modalSpaceId, setModalSpaceId } = useMiniLive();
  if (!modalSpaceId) return null;
  if (!findLiveSpace(modalSpaceId)) return null;
  return (
    <DesktopLiveRoomModalInner
      modalSpaceId={modalSpaceId}
      setModalSpaceId={setModalSpaceId}
    />
  );
}

export const DesktopLiveRoomModal = memo(DesktopLiveRoomModalGate);

// Inner — runs ONLY when there's a space to render. All the heavy
// hooks (useRef, useEffect for Esc + scroll-lock, useState chunks
// further down, useMemo prop-builders) live here so they only
// execute while the modal is actually visible.
function DesktopLiveRoomModalInner({
  modalSpaceId,
  setModalSpaceId,
}: {
  modalSpaceId: string;
  setModalSpaceId: (id: string | null) => void;
}) {
  // Ref to the phone-frame element. We hand it to PortalRootProvider
  // so MobileLiveLayout's chat drawer (and any other overlay that
  // uses `usePortalRoot`) renders INSIDE the frame instead of
  // escaping to document.body.
  const frameRef = useRef<HTMLDivElement | null>(null);

  // Esc to close + body scroll lock — same affordances the mobile
  // drawer uses while open. modalSpaceId is guaranteed non-null
  // here (the Gate above wouldn't have mounted us otherwise).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setModalSpaceId(null);
      }
    }
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [setModalSpaceId]);

  const space = findLiveSpace(modalSpaceId);
  if (!space) return null;

  return (
    <ModalShell
      onClose={() => setModalSpaceId(null)}
      frameRef={frameRef}
    >
      <LiveRoomInModal
        spaceId={modalSpaceId}
        onClose={() => setModalSpaceId(null)}
        // key forces a fresh state tree when the user opens a
        // different space — pinned tickers / pinned posts /
        // viewMode all reset to the new room's defaults.
        key={modalSpaceId}
      />
    </ModalShell>
  );
}

/* ─── Modal frame chrome ───────────────────────────────────────── */

function ModalShell({
  onClose,
  frameRef,
  children,
}: {
  onClose: () => void;
  frameRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[120] hidden lg:flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Live room"
    >
      {/* Backdrop — 70% black, click-to-close. */}
      <button
        type="button"
        aria-label="Close live room"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      {/* Frame — phone-shaped (max-w 520, min(960px, 96vh)). Three CSS
          properties keep this a hard-wall sandbox for `position:
          fixed` descendants:
            • `transform: translateZ(0)` — new containing block
            • `contain: layout style paint` — formal containment
            • `isolation: isolate` — new stacking context
          So MobileLiveLayout's fixed children (chat drawer, ticker
          overlay, profile sheet, invite modal) stay scoped to the
          frame and don't escape to document.body. */}
      <div
        ref={frameRef}
        className="relative w-full max-w-[520px] rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden"
        style={{
          // Inline maxWidth as a safety net in case Tailwind's
          // arbitrary-value class `max-w-[520px]` didn't get compiled
          // for this file (JIT purge can miss things if the file was
          // added late or the dev server is in a stale state).
          maxWidth: 520,
          height: "min(960px, 96vh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Close button — floats above MobileLiveLayout's chrome. */}
        <button
          type="button"
          aria-label="Close live room"
          onClick={onClose}
          className="absolute top-2 right-2 z-[140] h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X size={14} />
        </button>

        {/* Provide the frame as the portal root so MobileLiveLayout's
            chat drawer renders INSIDE the modal instead of escaping
            to document.body. */}
        <PortalRootProvider rootRef={frameRef}>{children}</PortalRootProvider>
      </div>
    </div>
  );
}

/* ─── Stateful live-room wrapper ─────────────────────────────────── */

// Holds React state for the props that need real setters (viewMode,
// pinnedTickers, pinnedPosts, overlayTicker, etc.) so host actions
// like "Pin this ticker" actually persist inside the modal. Reset
// happens automatically thanks to `key={modalSpaceId}` on the parent.
function LiveRoomInModal({
  spaceId,
  onClose,
}: {
  spaceId: string;
  /** Closes the desktop modal entirely — used by Hand Off & Leave so
   *  the local viewer exits the room after handing host control to
   *  a co-host. */
  onClose: () => void;
}) {
  const space = findLiveSpace(spaceId)!;
  const baseProps = useMemo(() => buildBaseProps(spaceId), [spaceId]);

  // In-room Max AI chat overlay — opens when the user taps the Max
  // co-host tile in the speakers row. The modal portals to <body>
  // and the live-room frame uses `transform: translateZ(0)` as a new
  // containing block, so the chat overlay still resolves above the
  // live-room chrome on desktop. Mounted unconditionally; the modal
  // itself short-circuits to null when `open` is false.
  const [maxChatOpen, setMaxChatOpen] = useState(false);

  // Live state for everything the host can change in-room.
  const [title, setTitle] = useState(space.title);
  const [viewMode, setViewMode] = useState<ViewMode>(
    space.mode === "AUDIO" ? "AUDIO" : "STAGE"
  );
  const [pinnedTickers, setPinnedTickers] = useState<FakePumpFunToken[]>([]);
  // Subset of pinnedTickers that has the strong "pinned" styling.
  // Tokens stay in pinnedTickers after unpin; only their address
  // leaves this set. See the comments on MobileLiveLayoutProps.
  const [pinnedTickerAddresses, setPinnedTickerAddresses] = useState<
    Set<string>
  >(() => new Set());
  const [overlayTicker, setOverlayTicker] = useState<FakePumpFunToken | null>(
    null
  );
  const [pinnedCollections, setPinnedCollections] = useState<
    MagicEdenCollection[]
  >([]);
  const [overlayCollection, setOverlayCollection] =
    useState<MagicEdenCollection | null>(null);
  const [pinnedPosts, setPinnedPosts] = useState<SpoofPinnedPost[]>(
    baseProps.spoof?.pinnedPosts ?? []
  );
  // Pinned super chats — promoted to state (same owner-state pattern as
  // pinnedPosts) so the bubble menu's Unpin actually removes the card.
  const [pinnedSuperChats, setPinnedSuperChats] = useState<SpoofSuperChat[]>(
    baseProps.spoof?.pinnedSuperChats ?? []
  );
  // Pump.Max presale state — drives Pin / Overlay buttons inside the
  // PresalePanel drawer. Without these slots wired into MobileLiveLayout
  // the PresalePanel would receive `setPinnedPresales`/`setOverlayPresale`
  // as undefined and the host's Pin/Overlay taps would no-op (the
  // diagnostic logs in PresalePanel.togglePin / toggleOverlay flag this
  // explicitly). Same shape used by TestAudioSpaceRoom + AudioSpaceLayout
  // — placeholder `any[]` / `any | null` until the real card type ships.
  const [pinnedPresales, setPinnedPresales] = useState<any[]>([]);
  const [overlayPresale, setOverlayPresale] = useState<any | null>(null);
  // Pinned Max-AI responses — local state in the design-review modal
  // (no AudioSpaceLayout broadcaster wraps this surface). The
  // MaxCoPilotDrawer's onPinMaxResponse prepends to this list and
  // MobileLiveLayout renders the cards in its pinned carousel.
  const [pinnedMaxResponses, setPinnedMaxResponses] = useState<
    PinnedMaxResponse[]
  >([]);

  // Heart-spam state — mirrors the test fixture so the desktop modal
  // has the same one-tap-one-heart behavior as the production mobile
  // page. tapHeart pushes a floating ❤ into `roomHearts` (which
  // FloatingReactionsOverlay animates upward across the room with the
  // sigma-room-heart keyframe) and increments the room counter shown
  // in the top bar. Cleanup runs after 2800ms — the same duration as
  // the CSS animation, so the array stays bounded.
  const [heartTotal, setHeartTotal] = useState(12_400);
  const [roomHearts, setRoomHearts] = useState<
    { id: string; left: number }[]
  >([]);
  const tapHeart = () => {
    const id = `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const left = 35 + Math.random() * 30; // 35–65% across the room
    setRoomHearts((prev) => [...prev, { id, left }]);
    window.setTimeout(() => {
      setRoomHearts((prev) => prev.filter((h) => h.id !== id));
    }, 2800);
    setHeartTotal((prev) => prev + 1);
  };

  // Current host's userId — runtime-only role, distinct from the
  // original creator's identity (which lives on Stream.creatorId in
  // the DB and never changes). Starts at the creator and flips when
  // the host taps Transfer Host or Hand Off & Leave from the 3-dot
  // menu. The local viewer in the design-review modal is always the
  // creator (we set isCreator + isHost true in buildBaseProps), so
  // `isCurrentHost` boils down to "did the local viewer transfer
  // control yet?" — true while currentHostUserId === creator.userId.
  const [currentHostUserId, setCurrentHostUserId] = useState<string>(
    () => baseProps.creator?.userId ?? ""
  );
  const localIsCurrentHost =
    currentHostUserId === (baseProps.creator?.userId ?? "");

  // Compose the final props bag — base data + the stateful slots.
  // `onTitleChange` is the critical wire here: FixedTitleRow's
  // showEdit gate is `canEdit && !!onTitleChange`, so without it
  // the "Edit Title" menu item never surfaces. Pointing at our
  // local setTitle keeps the title editable inside the modal.
  const liveProps: MobileLiveLayoutProps = {
    ...baseProps,
    title,
    onTitleChange: (next: string) => setTitle(next),
    viewMode,
    setViewMode,
    pinnedTickers,
    setPinnedTickers,
    pinnedTickerAddresses,
    setPinnedTickerAddresses,
    overlayTicker,
    setOverlayTicker,
    pinnedCollections,
    setPinnedCollections,
    overlayCollection,
    setOverlayCollection,
    pinnedPresales,
    setPinnedPresales,
    overlayPresale,
    setOverlayPresale,
    setPinnedPosts,
    setPinnedSuperChats,
    spoof: baseProps.spoof
      ? { ...baseProps.spoof, pinnedPosts, pinnedSuperChats }
      : undefined,
    forceMobileChrome: true,
    // Heart-spam wiring. baseProps had `tapHeart: noop` + an empty
    // roomHearts array — overriding both here turns the heart button
    // into a real one-tap-one-heart action, with the floating ❤
    // overlay drifting up across the room.
    heartTotal,
    roomHearts,
    tapHeart,
    // Local viewer's identity — points the audience-grid `isMe`
    // check at the creator's userId so the audio-mode emoji
    // reaction lights up over the creator's tile (the local
    // viewer in the design-review modal IS the creator).
    // baseProps had `currentUser.id = "viewer_self"` which doesn't
    // match any host in the grid, so the emoji never landed
    // anywhere.
    currentUser: {
      id: baseProps.creator?.userId ?? "viewer_self",
      username: baseProps.creator?.username ?? "you",
      displayName: baseProps.creator?.displayName ?? "You",
    },
    // Host-transfer wiring. Production publishes a realtime event
    // scoped to every participant; the design-review modal flips
    // local state instead. The Stream.creatorId / profile post /
    // recording attribution all stay on the original creator —
    // this is purely a runtime role flag.
    isCurrentHost: localIsCurrentHost,
    onTransferHost: (targetUserId: string) => {
      setCurrentHostUserId(targetUserId);
    },
    onHandOffAndLeave: (targetUserId: string) => {
      setCurrentHostUserId(targetUserId);
      // Close the modal immediately — "leave" semantic.
      onClose();
    },
    // Max AI Co-Pilot — sourced from the LiveSpaceCardData / fake
    // space record so spaces whose creator opted in render the
    // <MaxCoHostTile /> at the top of the audience grid. The tap
    // handler opens the in-room MaxAIModal overlay below.
    coPilotEnabled: space.coPilotEnabled ?? false,
    coPilotContext: space.coPilotContext ?? null,
    onOpenMaxCoPilotChat: () => setMaxChatOpen(true),
    // Pinned Max responses — local state in this design-review
    // modal (AudioSpaceLayout isn't in the tree here). The drawer's
    // onPinMaxResponse handler below prepends into this state.
    pinnedMaxResponses,
  };

  return (
    <>
      <Suspense fallback={<LiveRoomSkeleton title={title} />}>
        <MobileLiveLayout {...liveProps} />
      </Suspense>
      {/* Hidden awakening-orb prewarm — runs invisibly for 12s on
          live-room entry so the V8 JIT + GPU filter pipeline are
          warm by the time the user opens the MaxCoPilotDrawer.
          Eliminates the ~2-second stutter that otherwise lands
          when the visible orb first hits its peak draw load. */}
      <MaxAwakeningPrewarm />
      {/* In-room Max AI Co-Pilot drawer — slides up from the
          bottom of the live-room modal frame. PortalRootProvider
          (supplied by the outer DesktopLiveRoomModal's ModalShell)
          scopes the drawer to the phone-frame container so it
          doesn't escape the modal. The MaxCoPilotDrawer file is
          shared with the real /streams/[id] StreamRoom, so the
          two surfaces render the same drawer chrome + chat. */}
      <MaxCoPilotDrawer
        open={maxChatOpen}
        onClose={() => setMaxChatOpen(false)}
        spaceContext={
          (space as { coPilotContext?: string | null }).coPilotContext ?? null
        }
        // Surface the design-review viewer's identity (which is
        // the space's creator in this modal) so their PFP shows
        // on user-side chat bubbles.
        currentUserAvatarUrl={baseProps.creator?.avatarUrl ?? null}
        currentUserDisplayName={baseProps.creator?.displayName ?? null}
        currentUserUsername={baseProps.creator?.username ?? null}
        // Local-state pinning for the design-review modal. The
        // production StreamRoom path routes through AudioSpaceLayout
        // via a ref; here we just prepend into our useState above.
        onPinMaxResponse={(msg) => {
          setPinnedMaxResponses((prev) => [
            {
              id: `pin-max-${Date.now()}-${Math.random()
                .toString(36)
                .slice(2, 8)}`,
              question: msg.question,
              response: msg.body,
              timestamp: Date.now(),
            },
            ...prev,
          ]);
        }}
      />
    </>
  );
}

/* ─── Loading skeleton ──────────────────────────────────────────── */

// Lightweight placeholder painted while MobileLiveLayout's lazy
// chunk loads. Mirrors the room's chrome at a high level — title
// row at the top, dim grid below — so the modal opens INSTANTLY
// instead of flashing blank for a beat. No data dependencies so
// this paints on the very first frame of the modal.
function LiveRoomSkeleton({ title }: { title: string }) {
  return (
    <div className="h-full w-full flex flex-col bg-ink-900 animate-pulse">
      {/* Title row stub */}
      <div className="px-4 pt-12 pb-3 border-b border-ink-800">
        <div className="h-5 w-2/3 rounded bg-ink-800" />
        <div className="mt-2 h-3 w-1/3 rounded bg-ink-900" />
        {/* invisible — we're using `title` at the alt text level so
            screen readers still announce the room title before the
            full UI swaps in. */}
        <span className="sr-only">{title}</span>
      </div>
      {/* Pinned strip stub */}
      <div className="px-3 py-2">
        <div className="h-16 w-full rounded-2xl bg-ink-900" />
      </div>
      {/* Grid stub — 8 PFP placeholders */}
      <div className="flex-1 px-4 pt-3 pb-2 grid grid-cols-4 gap-3 overflow-hidden">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex flex-col items-center gap-1.5">
            <div className="h-12 w-12 rounded-2xl bg-ink-900" />
            <div className="h-2 w-10 rounded bg-ink-900" />
          </div>
        ))}
      </div>
      {/* Bottom action bar stub */}
      <div className="px-3 pb-3 pt-2 flex items-center justify-between gap-2 border-t border-ink-800">
        <div className="h-9 flex-1 rounded-full bg-ink-900" />
        <div className="h-9 w-9 rounded-full bg-ink-900" />
        <div className="h-9 w-9 rounded-full bg-ink-900" />
      </div>
    </div>
  );
}

/* ─── Base prop synthesis (the static parts) ─────────────────────── */

// Maps a mock-content live space + persona pool into the static
// portion of MobileLiveLayoutProps. The stateful slots (viewMode,
// pinnedTickers, etc.) get layered on top in LiveRoomInModal.
function buildBaseProps(spaceId: string): MobileLiveLayoutProps {
  const space = findLiveSpace(spaceId);
  if (!space) {
    // Should never happen — caller guards on space existence — but
    // satisfy TS by throwing instead of returning null here.
    throw new Error(`Unknown mock live space: ${spaceId}`);
  }

  // Creator + co-hosts shaped as MobileHost[]. Pull display name +
  // badges from the persona registry when available so badges render
  // correctly inside the live room.
  const creator: MobileHost = mobileHostFor(
    space.creator.username,
    space.creator.displayName,
    space.creator.avatarUrl,
    /* isCreator */ true
  );
  const coHosts: MobileHost[] = space.hosts
    .filter((h) => h.username !== space.creator.username)
    .map((h) =>
      mobileHostFor(h.username, h.displayName, h.avatarUrl, false)
    );

  // Audience pool — every hero persona + the extra audience-only
  // pool (~22 entries) that isn't already on stage. Combined yields
  // roughly 25-30 audience tiles which fills the live-room grid out
  // to 4-5 visible rows on the desktop modal frame (~520px wide).
  const stageHandles = new Set([
    creator.username,
    ...coHosts.map((c) => c.username),
  ]);
  const heroAudience: MobileHost[] = PERSONAS.filter(
    (p) => !stageHandles.has(p.username)
  ).map((p) => personaToMobileHost(p, false));
  const extraAudience: MobileHost[] = EXTRA_AUDIENCE.filter(
    (p) => !stageHandles.has(p.username)
  ).map((p) => audiencePersonaToMobileHost(p));
  const audience: MobileHost[] = [...heroAudience, ...extraAudience];

  // Mock SuperChats + chat messages so the live room feels lived-in.
  const founderBadge: UserBadge = {
    kind: "FOUNDER",
    orgSlug: "founder",
    orgName: "Sigma Founder",
    badgeUrl: null,
    goldCheck: true,
  };
  const spoof: SpoofMode = {
    pinnedSuperChats: [
      {
        id: `${spaceId}-sc-1`,
        username: PERSONAS[1].username,
        avatarUrl: PERSONAS[1].avatarUrl,
        amountUsd: 10,
        message: "Welcome everyone — let's talk launch math.",
        badges: PERSONAS[1].badges,
      },
      {
        id: `${spaceId}-sc-2`,
        username: PERSONAS[3].username,
        avatarUrl: PERSONAS[3].avatarUrl,
        amountUsd: 5,
        message:
          "Question: how does the haircut cap interact with the bonding curve?",
      },
      {
        id: `${spaceId}-sc-3`,
        username: PERSONAS[6].username,
        avatarUrl: PERSONAS[6].avatarUrl,
        amountUsd: 25,
        message: "Mint's tonight 🚀",
        badges: PERSONAS[6].badges,
      },
    ],
    pinnedPosts: [
      {
        id: `${spaceId}-pp-1`,
        username: creator.username,
        displayName: creator.displayName,
        avatarUrl: creator.avatarUrl,
        body: `🎙️ ${space.title} — drop into the room and bring questions.`,
        createdAtRel: "12m",
        badges: creator.badges ?? [founderBadge],
      },
    ],
    chatMessages: [
      {
        id: "cm1",
        username: PERSONAS[4].username,
        avatarUrl: PERSONAS[4].avatarUrl,
        body: "tuning in 🎧",
      },
      {
        id: "cm2",
        username: PERSONAS[5].username,
        avatarUrl: PERSONAS[5].avatarUrl,
        body: "the new layout is so clean",
      },
      {
        id: "cm3",
        username: PERSONAS[1].username,
        avatarUrl: PERSONAS[1].avatarUrl,
        body: "host check — can you hear me?",
        badges: PERSONAS[1].badges,
      },
      {
        id: "cm4",
        username: PERSONAS[3].username,
        avatarUrl: PERSONAS[3].avatarUrl,
        body: "loud and clear",
      },
      {
        id: "cm5",
        username: PERSONAS[6].username,
        avatarUrl: PERSONAS[6].avatarUrl,
        body: "any plans for a token-gated subroom?",
        badges: PERSONAS[6].badges,
      },
      {
        id: "cm6",
        username: PERSONAS[2].username,
        avatarUrl: PERSONAS[2].avatarUrl,
        body: "first time on Sigma — way more polished than I expected",
        badges: PERSONAS[2].badges,
      },
      {
        id: "cm7",
        username: PERSONAS[7].username,
        avatarUrl: PERSONAS[7].avatarUrl,
        body: "🔥🔥🔥",
        badges: PERSONAS[7].badges,
      },
    ],
  };

  // Mic state map — first co-host muted, others on, so the audience
  // grid renders both states.
  const hostMicByIdentity = new Map<string, boolean>();
  hostMicByIdentity.set(creator.username, true);
  coHosts.forEach((c, i) => hostMicByIdentity.set(c.username, i !== 1));

  const noop = () => {};
  const noopAsync = async () => {};

  return {
    streamId: spaceId,
    title: space.title,
    viewMode: space.mode === "AUDIO" ? "AUDIO" : "STAGE",
    setViewMode: noop,
    // Render as host so the full chrome surfaces — Audio/Video
    // toggle, Σ read-aloud button, edit-title pencil, host-side
    // menu items (Mute All, Requests, End Space). With these
    // flags off the toggle would be hidden entirely
    // (`{isCreator && <AudioVideoToggle/>}`). For design review
    // we want every control visible at a glance.
    isCreator: true,
    isHost: true,
    currentUser: {
      id: "viewer_self",
      username: "you",
      displayName: "You",
    },
    creator,
    coHosts,
    hosts: [creator, ...coHosts, ...audience],
    cameraTrackByIdentity: new Map(),
    hostMicByIdentity,
    raisedHandUserIds: new Set(),
    listenerCount: space.listenerEstimate,
    heartTotal: 12_400,
    laughTotal: 84,
    thumbsDownTotal: 3,
    roomHearts: [],
    tapHeart: noop,
    tapLaugh: noop,
    tapThumbsDown: noop,
    micOn: false,
    toggleMic: noopAsync,
    camOn: false,
    toggleCam: noopAsync,
    myRequestPending: false,
    toggleSpeakRequest: noopAsync,
    speakRequests: [],
    acceptSpeakRequest: noopAsync,
    declineSpeakRequest: noopAsync,
    myHandRaised: false,
    toggleHandRaise: noopAsync,
    endSpace: noopAsync,
    busy: false,
    tradeToken: null,
    setTradeToken: noop,
    pinnedTickers: [],
    setPinnedTickers: noop,
    overlayTicker: null,
    setOverlayTicker: noop,
    pinnedCollections: [],
    setPinnedCollections: noop,
    overlayCollection: null,
    setOverlayCollection: noop,
    setPinnedPosts: noop,
    hostUsername: creator.username,
    hostReferralCode: `SIGMA-${creator.username.toUpperCase()}`,
    hostWalletAddress: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    hostEthereumAddress: "0x742d35Cc6634C0532925a3b8D7389C8e9b2fA1F4",
    charityWalletAddress: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    hostIsVerified: true,
    hostBadges: [],
    hostPoints: getPersonaPoints(creator.username),
    incomingSuperChat: null,
    onPinSuperChat: noop,
    onSuperChatCelebration: noop,
    incomingSpeakInvite: null,
    onSendSpeakInvite: noop,
    onSendCohostInvite: noop,
    onAcceptSpeakInvite: noop,
    onDeclineSpeakInvite: noop,
    spoof,
  };
}

function mobileHostFor(
  username: string,
  displayName: string | null,
  avatarUrl: string | null,
  isCreator: boolean
): MobileHost {
  // Prefer registry data when the persona is one we know — gives us
  // badges + a stable display name for the live-room chrome.
  const persona = PERSONAS.find((p) => p.username === username);
  return {
    userId: persona?.id ?? `host_${username}`,
    username,
    displayName: persona?.displayName ?? displayName,
    avatarUrl: persona?.avatarUrl ?? avatarUrl,
    isCreator,
    badges: persona?.badges ?? [],
  };
}

function personaToMobileHost(
  p: MockPersona,
  isCreator: boolean
): MobileHost {
  return {
    userId: p.id,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    isCreator,
    badges: p.badges,
  };
}

function audiencePersonaToMobileHost(
  p: MockAudiencePersona
): MobileHost {
  return {
    userId: p.id,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    isCreator: false,
    badges: p.badges,
  };
}

function getPersonaPoints(username: string): number {
  return PERSONAS.find((p) => p.username === username)?.points ?? 12_500;
}
