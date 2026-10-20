"use client";

// MaxStageChatDrawer — the shared multi-party chat with Max for
// every stage member (host + cohosts + speakers).
//
// Distinct from `MaxCoPilotDrawer`, which is the private 1:1
// listener path. This drawer is opened by stage members from the
// MaxCoHostTile tap (the mobile/desktop audience-grid avatar) or
// from any "Open Max" affordance the stage path provides; it
// reflects a SHARED conversation that every stage member sees
// at the same time.
//
// Sources of messages, in priority order:
//   1. Server broadcasts on `stream:{streamId}:max-stage` — every
//      user message AND every Max reply is fanned out by the
//      `/api/streams/{id}/max-stage-chat` endpoint, so each stage
//      member's drawer is auto-synced.
//   2. Local optimistic adds — when the local user sends a
//      message (text or mic), it's appended immediately for
//      snappy UX; the realtime echo deduplicates by id.
//
// Sender identity is server-resolved from `requireUser()` on every
// POST. Max's reply system prompt receives the speaker's `{userId,
// username, displayName, role}` so he can address them by name.
// Both typing and dictation flow through the same endpoint, so the
// LLM-side context is identical regardless of input modality.
//
// Layout:
//   • Bottom-anchored sheet, full modal width on desktop, full
//     viewport on mobile (same pattern as MaxAILoreModal — portals
//     to document.body, high z-index, no containment conflicts).
//   • Two height modes via a minimize toggle:
//       - default : 50vh  (chat + video both visible from the start)
//       - minimized : 25vh (chat shrunk, video gets the lion's share)
//     The drawer opens at 50vh so the host sees both surfaces
//     immediately — no full-screen takeover that requires a tap
//     to drop. The minimize toggle shrinks further to 25vh when
//     they want the video to dominate.
//   • Top-right action cluster: minimize toggle, mic toggle, X.
//
// V1 scope: no message history persistence — late joiners see only
// messages broadcast after they subscribe. If we want history,
// drop a `MaxStageMessage` table in `/api/streams/{id}/max-stage-
// chat/route.ts` and load on mount.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronUp,
  Layers,
  Maximize2,
  Mic,
  Minimize2,
  Pin,
  Send,
  Volume2,
  X,
} from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { MaxOrb } from "@/components/max/MaxOrb";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { Input } from "@/components/ui/Input";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { useStageVoice } from "@/lib/max/useStageVoice";
import {
  cancelSpeech,
  prewarmSpeech,
  speakText,
  setVoiceGate,
} from "@/components/max/maxVoice";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/* ── Message shape ──────────────────────────────────────────────── */
/** Single message in the shared stage chat. Mirrors the payload
 *  shape the server broadcasts so a `RealtimeChannel.on("broadcast",
 *  { event: "message" })` callback can drop it straight into state. */
export interface StageMessage {
  id: string;
  kind: "user" | "max";
  body: string;
  timestamp: number;
  /** User-message fields (undefined on Max replies). */
  senderId?: string;
  senderUsername?: string;
  senderDisplayName?: string | null;
  senderAvatarUrl?: string | null;
  role?: "host" | "cohost" | "speaker" | "listener";
  viaSTT?: boolean;
  /** Private-mode flag — when true, the sender was in private
   *  mode at send time. Recipients render the body text in blue
   *  so the room knows this is a back-channel message Max won't
   *  respond to. Server skips the LLM call entirely for private
   *  messages. */
  private?: boolean;
  /** Max-message fields (undefined on user messages). */
  replyToSenderId?: string;
  replyToSenderUsername?: string;
  /** Echo of the user message id this Max reply is answering.
   *  Used to dismiss the matching composing indicator. */
  replyToMessageId?: string;
}

/** Seat a host can grant — a guest "speaker" or a higher-trust
 *  "cohost". Mirrors `StageRole` in MobileLiveLayout (kept as a local
 *  literal union so this drawer doesn't import the huge live-room
 *  module just for a type). */
export type StageJoinRole = "speaker" | "cohost";

/** A pending audience request to join the video stage. Surfaced as a
 *  bubble at the top of the chat (host only) with Accept / Decline.
 *  Structurally compatible with the live-room SpeakRequest so callers
 *  can pass that straight through. */
export interface StageJoinRequest {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** Epoch ms the request was created — drives the FIFO ordering of
   *  the single visible bubble. */
  requestedAt: number;
}

interface MaxStageChatDrawerProps {
  open: boolean;
  onClose: () => void;
  streamId: string;
  /** True when the signed-in viewer hosts this room. Gates the
   *  host-only affordances: the request bubbles at the top of the
   *  chat and the per-message "Invite to speak / co-host" menu. */
  isHost?: boolean;
  /** True when this drawer is the STAGE surface. Gates the
   *  `stream:{id}:max-stage:private` subscription, so private-mode
   *  back-channel messages never reach the audience-facing mount.
   *
   *  DO NOT collapse this into `isHost`. They are not the same flag
   *  and using `isHost` here inverts the feature: StreamRoom.tsx:312
   *  does NOT pass `isHost` (it defaults false and only gates the
   *  MOUNT on the server-derived on-stage flag), while
   *  LaunchDetailModal.tsx:1688 passes `isHost={isCreator}` where
   *  `isCreator` is a Privy TOKEN-creator wallet match, not the
   *  stream host. Gating on `isHost` would hide the back-channel
   *  from every real stage member and show it to a token creator who
   *  is not on stage. Only StreamRoom passes `stageMember`.
   *
   *  KNOWN GAP, and it is the receive half only. The route's own gate is
   *  role-based (creator OR a host row with leftAt === null), not
   *  surface-based, so a genuine cohost or speaker who opened the room from
   *  the LaunchDetailModal mount can SEND private-mode messages — handleSend
   *  renders their own row from the route's `{ private: true, userMessage }`
   *  echo — but subscribes to no private topic, so OTHER stage members'
   *  back-channel messages never reach them there. Fail-closed by design: the
   *  cost is a stage member seeing a partial conversation on the audience
   *  surface, never the audience seeing a private one.
   *
   *  Closing it means passing a SERVER-DERIVED on-stage flag from that mount,
   *  which it cannot produce today: `isCreator` there is a Privy wallet match,
   *  `joinRequests` is DEMO_MODE seed data, the modal fetches no stream
   *  membership, and its streamId falls back to a synthesized
   *  `sigma-live-<mint>` with no Stream row. Do NOT approximate it with
   *  `isHost` — that is the inversion described above. */
  stageMember?: boolean;
  /** Pending join requests, newest first. Rendered as bubbles pinned
   *  to the top of the message list (host only). Empty / omitted hides
   *  the section. */
  joinRequests?: StageJoinRequest[];
  /** Accept a pending request with the chosen seat. */
  onAcceptRequest?: (userId: string, role: StageJoinRole) => void;
  /** Decline (drop) a pending request. */
  onDeclineRequest?: (userId: string) => void;
  currentUser: {
    id: string;
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
  /** Lookup map for sender avatars — keys are user IDs. The server
   *  doesn't include avatar URLs in the broadcast payload (keeps
   *  the wire format tight), so each viewer pulls avatars from the
   *  existing room host roster they already have in memory. Falls
   *  back to a default avatar in the renderer when missing. */
  hostAvatarLookup?: Map<string, string | null>;
  /** Lookup map for sender org-affiliate badges — keys are user
   *  IDs, values are the user's full badge array (founder gold
   *  check + paid org affiliations). Same wire-format reasoning as
   *  `hostAvatarLookup`: the room already has every stage member's
   *  badges hydrated from the server, so we pivot the host roster
   *  into a map and look up at render time. Ensures the Δ chip + any
   *  paid org logos appear next to a user's @handle in stage chat
   *  exactly the way they do everywhere else their identity is
   *  rendered (audience grid tiles, host info dropdown, chat rows). */
  hostBadgeLookup?: Map<string, UserBadge[]>;
  /** Optional secondary view. When provided, the drawer shows a
   *  "Stage Chat / {label}" segmented control directly under the header
   *  and swaps the body to `node` when that tab is active (the chat-only
   *  header controls — mic + the Max settings menu — hide on it). The
   *  launchpad's live Trading View passes its Sigma DEX here. When
   *  omitted (the live rooms) the drawer is unchanged: no segmented
   *  control, chat-only. */
  altView?: { label: string; node: ReactNode };
  /** Launchpad only: render the current user's own messages with a mock
   *  gold verified check + Σ Δ badge (their avatar comes from
   *  hostAvatarLookup) — under the viewer's demo switch only. Off in live
   *  rooms. */
  selfBadge?: boolean;
  /** Controlled segmented view ("chat" | the altView). When provided the
   *  drawer reflects this + reports changes via onViewChange instead of
   *  owning the tab internally — lets the modal open the drawer straight
   *  onto the DEX tab when a bubble is clicked. */
  view?: "chat" | "alt";
  onViewChange?: (view: "chat" | "alt") => void;
  /** Launchpad only: when set, each Max AI reply gets a ⋯ menu with
   *  Pin / Overlay that hands the resolved {question, answer} back up so
   *  the modal can pin/overlay it as a bubble. */
  onPinAnswer?: (answer: { id: string; question: string; answer: string }) => void;
  onOverlayAnswer?: (answer: {
    id: string;
    question: string;
    answer: string;
  }) => void;
}

// Two height modes for the stage drawer. `DEFAULT` is what the
// drawer opens at — half-screen so chat + video share the view
// from the moment it appears. `MINIMIZED` is the further-shrunk
// state when the user taps the chevron to give the video more
// room.
const DEFAULT_HEIGHT_VH = 50;
const MINIMIZED_HEIGHT_VH = 25;

export function MaxStageChatDrawer({
  open,
  onClose,
  streamId,
  isHost = false,
  stageMember = false,
  joinRequests,
  onAcceptRequest,
  onDeclineRequest,
  currentUser,
  hostAvatarLookup,
  hostBadgeLookup,
  altView,
  selfBadge = false,
  view: controlledView,
  onViewChange,
  onPinAnswer,
  onOverlayAnswer,
}: MaxStageChatDrawerProps) {
  // The launchpad's self badge is an invented verified check + Δ chip, so it
  // renders only under the viewer's demo switch.
  const demo = useDemoMode();
  const [messages, setMessages] = useState<StageMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [minimized, setMinimized] = useState(false);
  // Which view the drawer body shows. Only meaningful when `altView`
  // is provided; defaults to (and resets to) the Stage Chat. Controlled
  // by the parent when `view`/`onViewChange` are passed (so the modal
  // can open the drawer straight onto the DEX tab); otherwise internal.
  const [internalView, setInternalView] = useState<"chat" | "alt">("chat");
  const view = controlledView ?? internalView;
  const setView = onViewChange ?? setInternalView;
  // The single pending request shown at the top of the chat. We surface
  // the oldest still-waiting request (FIFO) so the host works through the
  // queue in order; the rest stay in the title-bar "Requests" panel.
  const sortedRequests = useMemo(
    () =>
      [...(joinRequests ?? [])].sort((a, b) => a.requestedAt - b.requestedAt),
    [joinRequests]
  );
  const nextJoinRequest = sortedRequests[0] ?? null;
  const [mounted, setMounted] = useState(false);
  // Voice toggle — when ON, Max's text replies are also spoken
  // aloud via the ElevenLabs `speakText` pipeline. Persisted to
  // localStorage so the host's preference survives drawer
  // open/close cycles within a session. Default ON so hosts hear
  // Max's reply by default; explicit "0" in storage flips it off.
  const [voiceOn, setVoiceOn] = useState<boolean>(true);
  // Private chat mode — when ON, the next messages sent by THIS
  // client are flagged `private: true`. The server skips the Max
  // LLM call for private messages (so Max doesn't respond) but
  // STILL broadcasts the message to every stage member so the
  // room sees the back-channel chatter, rendered in blue so it's
  // clear at a glance that those messages bypass Max. Default
  // OFF (green) — Max responds normally; flipping ON (blue)
  // gives hosts + cohosts a private back-channel inside the
  // shared stage chat without triggering Max.
  const [privateMode, setPrivateMode] = useState<boolean>(false);

  // ⚠️ THIS DRAWER IS THE SUPER-CHAT READ-ALOUD PATH (see the speakText call
  // below). Both of its switches are authoritative for "may Max talk?", and
  // NEITHER reached the voice layer: `voiceOn` only decided whether this
  // component chose to call speakText for a NEW reply, and `privateMode` only
  // told the SERVER to skip the LLM. So an utterance already in flight kept
  // playing, and any other entry point into speakText ignored both. That is the
  // shape of the "Max would not shut up" incident.
  //
  // Pushing them into the gate makes flipping either one cut him off mid-word
  // (setVoiceGate cancels on the transition into silence).
  useEffect(() => {
    setVoiceGate({ muted: !voiceOn, privateMode });
  }, [voiceOn, privateMode]);
  // Clear OUR axes on unmount so closing this drawer cannot leave Max
  // permanently silent everywhere else.
  useEffect(() => {
    return () => setVoiceGate({ muted: false, privateMode: false });
  }, []);
  // Pin keeps the drawer open against user-driven dismiss gestures
  // (backdrop click + Escape). The parent's own forced-close path
  // (parent setMaxChatOpen(false)) is NOT gated — pin is about
  // sticky UX inside this drawer, not a hard lock against the
  // owning component. Reset on every open → false so a fresh
  // session never inherits stale pin state from before.
  const [pinned, setPinned] = useState<boolean>(false);
  useEffect(() => {
    if (!open) setPinned(false);
  }, [open]);
  // Top-right dropdown menu — anchors below the caret button.
  // Houses the private-chat toggle, MAX-voice toggle, and the
  // minimize/expand button. Pulled out of the header bar so the
  // top-right cluster is just two tap targets (mic + caret) on
  // mobile — feels less like a control panel and more like an iOS
  // sheet.
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  // Swipe-down-to-close — translates the drawer downward in real
  // time as the user drags from the handle area. On release we
  // either snap back (delta < threshold) or trigger onClose
  // (delta > threshold). `dragOffsetY` is the LIVE offset during
  // drag; `dragging` short-circuits the transition so the panel
  // tracks the finger 1:1 instead of easing.
  const [dragOffsetY, setDragOffsetY] = useState<number>(0);
  const [dragging, setDragging] = useState<boolean>(false);
  // Refs for menu (click-outside detection) + drag tracking. Refs
  // here instead of state because we only need them mid-gesture —
  // no render dependency on intermediate values.
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const draggingRef = useRef<boolean>(false);
  // Composing indicators — keyed by `replyToMessageId` so we can
  // attach the animated dots inline directly after the user's
  // message that triggered them. Cleared when the matching Max
  // reply arrives (or on `composing_done` for failures).
  interface ComposingEntry {
    replyToMessageId: string;
    replyToSenderId: string;
    replyToSenderUsername: string;
    replyToSenderDisplayName: string | null;
    timestamp: number;
  }
  const [composing, setComposing] = useState<Map<string, ComposingEntry>>(
    () => new Map()
  );
  // Local "you are speaking" indicator — fires the moment the
  // user starts dictating (stageVoice.listening flips true) and
  // persists through the STT → POST → broadcast roundtrip so the
  // dots roll continuously until the final transcript lands as a
  // real message bubble. Cleared either when our own STT message
  // arrives in the realtime stream or after a safety timeout.
  const [localSpeaking, setLocalSpeaking] = useState<boolean>(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const supabase = useMemo(() => createSupabaseClient(), []);
  // Portal target — prefer the live-room phone-frame element when
  // provided (desktop modal), otherwise fall back to `document.body`
  // (mobile / regular live-room). The frame uses `transform:
  // translateZ(0)` + `contain: layout style paint`, which turns it
  // into a containing block for `position: fixed` descendants — so
  // a drawer portalled here with `fixed inset-x-0 bottom-0` anchors
  // to the FRAME, not the viewport. Same trick MaxCoPilotDrawer +
  // ChatDrawer use for in-modal containment.
  const portalRoot = usePortalRoot();

  // Hydrate the voice preference from localStorage on mount + sync
  // on every flip. Same key-namespace pattern the existing Max
  // co-pilot drawer uses for its voice toggle.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem("max-stage-voice-on");
      // Default is ON. Only flip off if the user explicitly opted
      // out in a prior session (stored "0").
      if (raw === "0") setVoiceOn(false);
      else if (raw === "1") setVoiceOn(true);
      // No stored value → keep the React default (ON).
    } catch {
      /* ignore — preference defaults on */
    }
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        "max-stage-voice-on",
        voiceOn ? "1" : "0"
      );
    } catch {
      /* ignore */
    }
  }, [voiceOn]);

  // Cancel any in-flight Max speech when the drawer closes — the
  // host shouldn't hear a stale reply finish playing in the
  // background after they dismissed the chat.
  useEffect(() => {
    if (!open) cancelSpeech();
  }, [open]);

  // Pre-warm the TTS pipeline when voice is flipped ON so the
  // first audible reply doesn't stutter on its initial fetch.
  // Short benign prompt — ElevenLabs caches the synthesized
  // audio + the player's element warm-up persists across calls.
  useEffect(() => {
    if (voiceOn) prewarmSpeech("Hi.");
  }, [voiceOn]);

  // SSR-safe portal mount gate. document.body doesn't exist on the
  // server, so we defer the portal call to the first client tick.
  useEffect(() => {
    setMounted(true);
  }, []);

  // Lock body scroll while open + ESC-to-close — same hygiene the
  // other live-room drawers use.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      // Pin gate — ESC is ignored while pinned (same policy as
      // the backdrop click). Reading the latest pinned value via
      // closure on every keypress is fine; the listener is
      // re-installed whenever `pinned` changes via the dep array
      // below.
      if (e.key === "Escape" && !pinned) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, pinned]);

  // Focus the text input when the drawer opens — most stage
  // members will start typing within a beat of tapping the
  // MaxCoHostTile so we save them the tap on the field.
  // `preventScroll: true` is important: a default focus() scrolls the
  // input into view, and doing that while the panel is mid-slide yanks
  // the layout (the "page jumps" on reopen). preventScroll keeps the
  // slide clean.
  useEffect(() => {
    if (open) {
      queueMicrotask(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }, [open]);

  // Close the dropdown menu whenever the drawer itself closes,
  // and reset any in-progress drag offset so the next open
  // doesn't paint a half-dismissed panel. Cheap idempotent reset
  // — costs nothing on the normal open → use → close cycle.
  useEffect(() => {
    if (!open) {
      setMenuOpen(false);
      setDragOffsetY(0);
      setDragging(false);
      draggingRef.current = false;
      dragStartYRef.current = null;
      // Reopen always lands on Stage Chat, not a stale alt (DEX) tab.
      setView("chat");
    }
  }, [open]);

  // Click-outside-to-dismiss for the dropdown menu. Listens on
  // the document; if the click lands outside the menu's wrapper
  // (anchor button + popover panel), close it. NOT wired to
  // backdrop dismissal — the backdrop already closes the whole
  // drawer via its own onClick.
  useEffect(() => {
    if (!menuOpen) return;
    const onDocPointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDocPointer);
    return () => document.removeEventListener("pointerdown", onDocPointer);
  }, [menuOpen]);

  // ── Swipe-down-to-close ──────────────────────────────────────
  // Pointer events on the drag-handle pill (+ the title strip)
  // translate the drawer downward in real time. On release, a
  // delta above SWIPE_CLOSE_THRESHOLD triggers onClose; anything
  // less snaps back via the standard transition.
  //
  // `setPointerCapture` is critical here — without it, dragging
  // a finger off the handle area mid-gesture would stop emitting
  // move events and the drawer would freeze in a half-dismissed
  // state. Capture forces the original element to keep receiving
  // events until pointer release no matter where the pointer
  // travels.
  const SWIPE_CLOSE_THRESHOLD_PX = 90;
  const onDragStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Ignore secondary buttons (right-click on desktop should
      // not initiate a drag). Primary tap / touch only.
      if (e.button !== 0 && e.pointerType === "mouse") return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* not all UAs support pointer capture — fall through */
      }
      dragStartYRef.current = e.clientY;
      draggingRef.current = true;
      setDragging(true);
      // Close the dropdown menu when a drag begins so it doesn't
      // float over the dismissing panel.
      setMenuOpen(false);
    },
    []
  );
  const onDragMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current || dragStartYRef.current == null) return;
      const delta = e.clientY - dragStartYRef.current;
      // Only translate DOWN. Upward motion is clamped so the
      // panel doesn't lift off its anchor (no overshoot effect).
      setDragOffsetY(Math.max(0, delta));
    },
    []
  );
  const onDragEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* best-effort */
      }
      const startY = dragStartYRef.current;
      draggingRef.current = false;
      dragStartYRef.current = null;
      setDragging(false);
      if (startY != null) {
        const delta = e.clientY - startY;
        if (delta > SWIPE_CLOSE_THRESHOLD_PX) {
          // Crossed the dismiss threshold — slide the rest of
          // the way down by reusing the closed transform (the
          // `open=false` path translates 100%). Reset the
          // explicit offset on the next tick so the closed
          // animation lands cleanly.
          setDragOffsetY(0);
          onClose();
          return;
        }
      }
      // Below threshold — snap back. The transition re-engages
      // because `dragging` flipped to false, so the offset → 0
      // animates smoothly.
      setDragOffsetY(0);
    },
    [onClose]
  );

  // ── Realtime subscription ─────────────────────────────────────
  // Every stage member subscribes to the same channel; every user
  // message + every Max reply broadcast by the server endpoint
  // appears in this list. Dedup by id so an optimistic local add
  // doesn't render twice when the broadcast echoes back.
  // Refs to bridge across the realtime channel callbacks without
  // re-subscribing on every render — `voiceOn` and the current
  // composing setter are both read by the message handler. Using
  // refs (instead of including them in the dep array) keeps the
  // channel subscription stable for the lifetime of `open`.
  const voiceOnRef = useRef(voiceOn);
  useEffect(() => {
    voiceOnRef.current = voiceOn;
  }, [voiceOn]);

  // Subscribe as soon as the component is MOUNTED (not just while
  // `open`). Closing the drawer only translates the panel off-
  // screen — the component stays mounted, so we keep the channel
  // alive and continue to buffer broadcasts into the `messages`
  // array. When the host reopens the drawer (X → tap Max AI tile
  // again), all messages from BOTH the previous session AND any
  // sent by other stage members while the drawer was closed are
  // already in state, no fetch / replay needed.
  //
  // Without this, broadcasts arriving during a closed window
  // would be lost: the subscription was gated on `open`, so the
  // host would miss messages a co-host sent in their absence.
  useEffect(() => {
    const channel = supabase.channel(`stream:${streamId}:max-stage`);
    channel
      .on("broadcast", { event: "message" }, (msg) => {
        const payload = msg.payload as StageMessage | null;
        if (!payload || typeof payload.id !== "string") return;
        setMessages((prev) => {
          if (prev.some((m) => m.id === payload.id)) return prev;
          return [...prev, payload];
        });
        // Clear the composing indicator paired to this user
        // message (if any) — the matching Max reply just landed.
        if (payload.kind === "max" && payload.replyToMessageId) {
          setComposing((prev) => {
            if (!prev.has(payload.replyToMessageId!)) return prev;
            const next = new Map(prev);
            next.delete(payload.replyToMessageId!);
            return next;
          });
          // Play Max's reply aloud if voice is currently ON.
          // `speakText` is internally guarded against missing env
          // config — safely no-ops in that case.
          if (voiceOnRef.current) {
            void speakText(payload.body);
          }
        }
      })
      .on("broadcast", { event: "composing" }, (msg) => {
        const payload = msg.payload as ComposingEntry | null;
        if (!payload || typeof payload.replyToMessageId !== "string") return;
        setComposing((prev) => {
          const next = new Map(prev);
          next.set(payload.replyToMessageId, payload);
          return next;
        });
      })
      .on("broadcast", { event: "composing_done" }, (msg) => {
        const payload = msg.payload as { replyToMessageId?: string } | null;
        if (!payload?.replyToMessageId) return;
        setComposing((prev) => {
          if (!prev.has(payload.replyToMessageId!)) return prev;
          const next = new Map(prev);
          next.delete(payload.replyToMessageId!);
          return next;
        });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [streamId, supabase]);

  // Private back-channel subscription — STAGE SURFACE ONLY.
  //
  // The server puts private-mode user messages on a separate topic
  // (PRIVATE_CHANNEL in the max-stage-chat route) precisely so the
  // audience-facing mount of this same drawer — LaunchDetailModal,
  // which renders for every signed-in viewer using the room's REAL
  // stream id — never receives them. Gated on `stageMember`, NOT on
  // `isHost`; see the prop docblock for why those differ.
  //
  // Only `message` is handled here: the route returns before the
  // `composing` and Max-reply broadcasts for private sends, so there
  // is no indicator to set/clear and no TTS leg to mirror. A separate
  // topic means a separate RealtimeChannel instance, so this does not
  // interfere with the subscription above.
  useEffect(() => {
    if (!stageMember) return;
    const channel = supabase.channel(
      `stream:${streamId}:max-stage:private`
    );
    channel
      .on("broadcast", { event: "message" }, (msg) => {
        const payload = msg.payload as StageMessage | null;
        if (!payload || typeof payload.id !== "string") return;
        setMessages((prev) => {
          if (prev.some((m) => m.id === payload.id)) return prev;
          return [...prev, payload];
        });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [streamId, supabase, stageMember]);

  // Auto-scroll the message list to the bottom whenever a new
  // message OR composing-indicator arrives. The user can scroll up
  // to read earlier messages; we don't fight them — only jump to
  // bottom when the list grows.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, composing.size]);

  // ── Speech-to-text ────────────────────────────────────────────
  // The hook POSTs final transcripts directly to the stage-chat
  // endpoint. `onSent` here just clears the local input draft if
  // the user happened to be typing AND switched to dictation —
  // not strictly necessary but feels cleaner.
  // Ref-tied getter for `privateMode` so the hook always reads
  // the LATEST value at POST time (without re-subscribing the
  // recognizer every flip). Snapshot semantics: each final STT
  // transcript carries the privateMode value at THAT moment, so a
  // mid-utterance flip doesn't reclassify already-spoken text.
  const privateModeRef = useRef(privateMode);
  useEffect(() => {
    privateModeRef.current = privateMode;
  }, [privateMode]);
  const stageVoice = useStageVoice({
    streamId,
    onSent: () => {
      // The broadcast will echo back; no local optimistic add
      // needed because the realtime subscription handles it. We
      // do nothing here — let the channel be the source of truth
      // for the dictation path.
    },
    onError: (reason) => {
      console.warn(`[stage chat mic] ${reason}`);
    },
    getPrivate: () => privateModeRef.current,
  });

  // ── Local "you are speaking" indicator lifecycle ─────────────
  // Flips on the moment STT starts listening so the dots animate
  // immediately. Keeps the indicator alive after listening stops
  // for a brief tail period — the recognizer settles + the POST
  // + broadcast round-trip needs ~500-1500ms typically. A safety
  // timeout clears the indicator if the broadcast never lands.
  useEffect(() => {
    if (stageVoice.listening) {
      setLocalSpeaking(true);
      return;
    }
    // Listening stopped — start the tail timer. Cleared when our
    // own STT message arrives (effect below) or after 4s.
    if (!localSpeaking) return;
    const t = window.setTimeout(() => setLocalSpeaking(false), 4000);
    return () => window.clearTimeout(t);
  }, [stageVoice.listening, localSpeaking]);

  // Clear the speaking indicator when our own STT message lands
  // in the realtime stream — that's the "snaps into place"
  // moment where the dots morph into the final transcript bubble.
  useEffect(() => {
    if (!localSpeaking) return;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (
        m.kind === "user" &&
        m.senderId === currentUser.id &&
        m.viaSTT
      ) {
        setLocalSpeaking(false);
        return;
      }
    }
  }, [messages, localSpeaking, currentUser.id]);

  // Inline send-error state. Surfaced as a small red strip below
  // the composer so the host knows when a rate-limit / network
  // hiccup ate their message. Cleared on the next send attempt.
  const [sendError, setSendError] = useState<string | null>(null);

  // ── Manual send (text path) ───────────────────────────────────
  const handleSend = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setSendError(null);
    setDraft("");
    try {
      const res = await fetch(
        `/api/streams/${streamId}/max-stage-chat`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            body,
            viaSTT: false,
            // Snapshot the private-mode flag at send time so a
            // mid-flight toggle doesn't flip the meaning of an
            // in-flight message.
            private: privateMode,
          }),
        }
      );
      if (res.status === 429) {
        // Rate limited — surface the server's friendly message
        // and restore the draft so the user can retry once the
        // window opens up.
        const data = (await res.json().catch(() => null)) as
          | { message?: string }
          | null;
        setSendError(
          data?.message ??
            "Slow down — Max can't keep up. Try again in a moment."
        );
        setDraft(body);
        return;
      }
      if (!res.ok) {
        console.warn(
          `[stage chat] send failed status=${res.status}`
        );
        setSendError("Couldn't send. Try again.");
        setDraft(body);
        return;
      }
      // OK path — server either accepted (full flow) or
      // dedupeSkipped (silent no-op). Either way, no error.
      const data = (await res.json().catch(() => null)) as
        | {
            dedupeSkipped?: boolean;
            private?: boolean;
            userMessage?: StageMessage;
          }
        | null;
      if (data?.dedupeSkipped) {
        // Quiet skip — user typed the same thing again within
        // the dedupe window. Don't restore the draft; treat
        // this as a successful no-op.
      }
      // Local echo for PRIVATE sends only.
      //
      // Private messages now go out on `stream:{id}:max-stage:private`,
      // which only the stage surface subscribes to. A sender on the
      // audience-shaped mount — e.g. a host who opened their OWN room
      // from a /streams card rather than /streams/[id] — can still POST
      // (the route's gate is server-side and passes for them) but would
      // otherwise watch their message vanish, because this handler does
      // no optimistic add and the private path sends no Max reply.
      // The route returns `{ private: true, userMessage }` on that path.
      // Deduped by id against the same guard the realtime handlers use,
      // so a stage-surface sender who ALSO gets the broadcast still
      // renders exactly one row regardless of which arrives first.
      const echoed = data?.private ? data.userMessage : null;
      if (echoed?.id) {
        const echoedMsg = echoed;
        setMessages((prev) =>
          prev.some((m) => m.id === echoedMsg.id)
            ? prev
            : [...prev, echoedMsg]
        );
      }
    } catch (err) {
      console.warn("[stage chat] send threw:", err);
      setSendError("Network error. Try again.");
      setDraft(body);
    } finally {
      setSending(false);
    }
  }, [draft, sending, streamId, privateMode]);

  if (!mounted) return null;

  return createPortal(
    <>
      {/* Backdrop — opacity-fade in lockstep with the slide. z-300
          covers everything in the room while the drawer is up. */}
      <div
        className={cn(
          "fixed inset-0 z-[300] transition-opacity",
          // Launchpad (altView): a much lighter scrim so the video above
          // the lower-anchored drawer stays clearly visible, and a slower
          // fade so the dim arrives in step with the slowed slide. Live
          // rooms keep the standard dim + timing.
          altView ? "bg-black/25 duration-700" : "bg-black/55 duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        // Pin gate — when pinned, backdrop taps are ignored. The
        // backdrop still receives the event (so the click doesn't
        // fall through to whatever is behind it), it just doesn't
        // close the drawer.
        onClick={() => {
          if (!pinned) onClose();
        }}
        aria-hidden
      />

      {/* Drawer panel — bottom-anchored bottom sheet. `fixed
          inset-x-0 bottom-0` anchors to the modal frame when
          portalled there (the frame's `transform: translateZ(0)`
          establishes a new containing block); otherwise anchors
          to the viewport. The frame already enforces a 520px
          max-width, so we don't add our own `max-w-[520px]
          mx-auto` here — that would have produced empty bars on
          either side inside the modal. Width is delegated to
          whatever the portal target is. */}
      <div
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310]",
          "rounded-t-3xl border-t border-ink-600 shadow-2xl",
          // Surface background splits by mount target:
          //   • Launchpad modal (altView) — heavily transparent
          //     `bg-black/40` + `backdrop-blur-md` so the video /
          //     voice grid behind the modal reads through the
          //     drawer's empty zones MUCH more strongly than the
          //     previous 75% scrim. Header strip + every cue card
          //     still carry their own opaque fill, so the
          //     transparent layer here only ever shows through
          //     gaps — content stays readable, video peeks
          //     through the chrome.
          //   • Live rooms (standalone) — fully opaque `bg-black`,
          //     same as before. No video reads through there; the
          //     opaque layer keeps the slide GPU-cheap.
          altView ? "bg-black/40 backdrop-blur-md" : "bg-ink-800",
          "flex flex-col"
        )}
        style={{
          // In the launchpad modal (altView) the drawer is anchored by a
          // frame-relative TOP percent + bottom:0 so it stops below the
          // video preview (covering the ATH line + chart) rather than
          // covering the video. Everywhere else it keeps the viewport-vh
          // height the live rooms use. Both shrink in the minimized state.
          ...(altView
            ? { top: minimized ? "68%" : "54%" }
            : {
                height: minimized
                  ? `${MINIMIZED_HEIGHT_VH}vh`
                  : `${DEFAULT_HEIGHT_VH}vh`,
              }),
          paddingBottom: "env(safe-area-inset-bottom)",
          // Visibility / motion. altView (launchpad): NO opacity fade —
          // the panel slides straight up from the bottom (translateY) and
          // is always fully opaque, so it reads as an instant sheet. Live
          // rooms keep the original slow opacity fade-in.
          ...(altView
            ? {
                opacity: 1,
                pointerEvents: open ? ("auto" as const) : ("none" as const),
                // translate3d (not translateY) promotes the panel to its
                // own GPU layer for the slide — composited, not repainted.
                transform: open
                  ? `translate3d(0, ${dragOffsetY}px, 0)`
                  : "translate3d(0, 100%, 0)",
                // NO permanent `will-change: transform`. Leaving it on a
                // large, content-heavy element (the chat / DEX subtree)
                // makes the browser keep re-uploading the layer texture,
                // which is the classic cause of "smooth the first time,
                // janky on every reopen." translate3d alone keeps the
                // layer promoted during the slide; backface-visibility
                // keeps it stable without the reuse penalty.
                backfaceVisibility: "hidden",
                // Smooth, gently-eased glide (720ms). cubic-bezier
                // (0.25, 0.8, 0.25, 1) is soft at BOTH ends — it eases in
                // without an abrupt "spring," cruises, then settles softly,
                // so the sheet reads as fluid rather than snapping into
                // place. Paired with the opaque layer above, the slide
                // composites cleanly with no frame drops.
                transition: dragging
                  ? "none"
                  : "transform 720ms cubic-bezier(0.25, 0.8, 0.25, 1), top 720ms cubic-bezier(0.25, 0.8, 0.25, 1)",
              }
            : {
                opacity: open ? 1 : 0,
                pointerEvents: open ? ("auto" as const) : ("none" as const),
                transform: `translateY(${open ? dragOffsetY : 0}px)`,
                transition: dragging
                  ? "none"
                  : open
                    ? "opacity 2500ms ease-out, transform 300ms ease-out, height 300ms ease-out, top 300ms ease-out"
                    : "opacity 300ms ease-out, transform 300ms ease-out, height 300ms ease-out, top 300ms ease-out",
              }),
          // Launchpad (altView): a single lightweight shadow — the heavy
          // multi-layer + inset glow was expensive to rasterize on the
          // moving layer and contributed to the janky slide. Live rooms
          // keep the full glow (they don't slide a launchpad-style panel).
          boxShadow: altView
            ? "0 -8px 24px rgba(0, 0, 0, 0.5)"
            : "0 -12px 32px rgba(0, 0, 0, 0.55), 0 0 18px rgba(74, 222, 128, 0.22), inset 0 0 14px rgba(74, 222, 128, 0.06)",
          touchAction: "pan-y",
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Stage chat with MAX AI"
      >
        {/* Swipe zone — the drag-handle pill + the title strip
            below it. On mobile, dragging anywhere in this region
            translates the drawer downward; release > 90px triggers
            close. `touch-none` (set on the inner zone) prevents
            the browser's native scroll from competing with our
            pointer-capture flow. Pointer events fire on desktop
            mouse too, so a click-and-drag on the handle from a
            trackpad will work the same way.
            Background is intentionally transparent here so the
            wrapper inherits the panel's solid `bg-black`. An
            earlier attempt to give this wrapper its own
            elevated bg (`bg-ink-700` + `rounded-t-3xl`) was
            removed — the wrapper is too short (~8px) to host
            its own rounded corners without CSS clamping the
            radius into a capsule shape, which visually broke
            the chrome. The header strip below gets the chrome
            tint on its own. */}
        <div
          className="shrink-0 select-none cursor-grab active:cursor-grabbing touch-none"
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <div className="flex items-center justify-center pt-0 pb-[3px]">
            <div className="h-1 w-10 rounded-full bg-ink-600" />
          </div>
        </div>

        {/* Header — orb + branded title on the left; mic +
            dropdown caret on the right. The title strip itself
            is a continuation of the swipe zone (same pointer
            handlers) so users can grab the orb / title area to
            dismiss as well; the action buttons are siblings of
            the swipe zone so taps on them never start a drag.
            Explicit `bg-black` keeps the header opaque even when
            the outer drawer shell goes semi-transparent in the
            launchpad modal — the spec says header / cards /
            dropdowns stay solid; only the background gaps fade
            through to the video. */}
        <div className="shrink-0 flex items-center gap-2 px-3 pt-1 pb-[9px] border-b border-green-500/25 bg-ink-800">
          <div
            className={cn(
              "min-w-0 flex items-center gap-2 select-none cursor-grab active:cursor-grabbing touch-none",
              // Launchpad: shrink to the logo so the mic sits right next to
              // it (the spacer below pushes the right cluster away). Live
              // rooms keep flex-1 so the title fills the row.
              altView ? "shrink-0" : "flex-1"
            )}
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
          >
            {altView && view === "alt" ? (
              // DEX tab — the proper Sigma brand mark (rounded-square
              // frame + centered Σ), green-accented to match SIGMA DEX.
              <span
                className="inline-flex items-center justify-center shrink-0"
                aria-hidden
                style={{
                  filter: "drop-shadow(0 0 6px rgba(74,222,128,0.6))",
                }}
              >
                <SigmaMark
                  size={32}
                  fill="#000"
                  stroke="rgba(74,222,128,0.85)"
                  glyphFill="rgb(134,239,172)"
                  title="Sigma DEX"
                />
              </span>
            ) : (
              <span
                className="inline-flex items-center justify-center shrink-0"
                aria-hidden
                style={{
                  filter:
                    "brightness(1.25) saturate(2.4) contrast(1.25)",
                }}
              >
                <MaxOrb size={altView ? 34 : 40} glow breathing />
              </span>
            )}
            {altView ? (
              // Compact, logo-like title — "MAX AI" on the chat tab,
              // "SIGMA DEX" on the DEX tab. Both white + green, all caps.
              <div className="text-[26px] font-extrabold leading-none tracking-tight shrink-0">
                {view === "alt" ? (
                  <>
                    <span className="text-white">SIGMA </span>
                    <span
                      className="text-green-300"
                      style={{
                        textShadow:
                          "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)",
                      }}
                    >
                      DEX
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-white">MAX </span>
                    <span
                      className="text-green-300"
                      style={{
                        textShadow:
                          "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)",
                      }}
                    >
                      AI
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-extrabold text-white leading-none">
                  Stage chat with MAX{" "}
                  <span
                    className="text-green-300"
                    style={{
                      textShadow:
                        "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)",
                    }}
                  >
                    AI
                  </span>
                </div>
                <div className="text-[10px] text-ink-400 leading-none mt-1">
                  Shared with every stage member.
                </div>
              </div>
            )}
          </div>

          {/* Flex spacer — pushes the dropdown + view switch to the
              top-right, leaving the logo + mic clustered on the left.
              Outside the chat-only gate so it persists on the DEX tab. */}
          {altView && <div className="order-2 flex-1" aria-hidden />}

          {/* View switch — Stage Chat / DEX dropdown. Replaces the
              prior two-pill tablist with the same dropdown chrome
              the right drawer uses for Presale / Predictions, so
              the two surfaces feel like one system. Stays visible
              on BOTH options. Only renders when an altView exists.
              `mr-2` gives the dropdown explicit clearance from the
              X close button on its right — so the dropdown sits
              slightly off the edge rather than hugging it. */}
          {altView && (
            <div className="order-4 shrink-0 mr-2">
              <DrawerViewDropdown
                view={view}
                altLabel={altView.label}
                onChange={setView}
              />
            </div>
          )}

          {/* Drawer close — X button anchored to the far right of
              the header, always present (every view of every mode).
              Same h-8 round chrome the modal's own top-right
              cluster uses so the affordance reads as system
              furniture, not a one-off. Tapping it triggers the
              drawer's `onClose` callback (matches Esc + the swipe-
              dismiss gesture). */}
          {altView && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              title="Close"
              className="order-5 shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-white/85 hover:bg-white/10 hover:text-white transition"
            >
              <X size={14} />
            </button>
          )}

          {/* Chat-only header controls — the Max settings menu (private
              chat / MAX voice / pin / minimize), the pin quick-toggle,
              and the mic. Hidden on the alt (DEX) tab since they only
              apply to the Stage Chat. */}
          {view === "chat" && (
            <>
          {/* Dropdown menu — caret button on the LEFT of the action
              cluster (was previously on the right). Toggles a
              popover panel anchored below with three settings
              rows: private chat toggle, MAX voice toggle, and
              minimize/expand. Click-outside dismissal is wired
              via a document pointerdown listener gated on
              `menuOpen` (see effect above). Anchoring stays
              `right-0 top-full` so the popover extends leftward
              from the trigger and can't collide with the larger
              mic button on its right. */}
          <div ref={menuRef} className={cn("relative", altView && "order-3")}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="More controls"
              title="More controls"
              className={cn(
                "h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border-2 border-white/15 hover:bg-white/10 hover:border-white/25 text-white/80 hover:text-white transition"
              )}
            >
              <ChevronDown
                size={14}
                className={cn(
                  "transition-transform duration-200",
                  menuOpen && "rotate-180"
                )}
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-ink-800 border-2 border-green-500/40 shadow-2xl p-1 z-[20]"
                style={{
                  boxShadow:
                    "0 8px 24px rgba(0,0,0,0.55), 0 0 12px rgba(74, 222, 128, 0.18)",
                }}
              >
                {/* Private-chat toggle row — same green/blue slider
                    semantics as before, just with an inline label
                    now that we're in a vertical menu. Wider tap
                    target (py-2.5) than the header chip. */}
                <label
                  className="flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-lg cursor-pointer select-none hover:bg-white/5"
                  title={
                    privateMode
                      ? "Private mode — Max won't respond. Tap to go public."
                      : "Public — Max responds. Tap to go private."
                  }
                >
                  <span className="flex flex-col">
                    <span className="text-[13px] font-semibold text-white leading-tight">
                      Private chat
                    </span>
                    <span className="text-[10px] text-ink-400 leading-tight">
                      {privateMode
                        ? "Max won't respond"
                        : "Max responds"}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={privateMode}
                    onChange={(e) => setPrivateMode(e.target.checked)}
                    aria-label={
                      privateMode
                        ? "Switch to public mode"
                        : "Switch to private mode — Max won't respond"
                    }
                    className="sr-only"
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors duration-200",
                      privateMode
                        ? "bg-blue-500/35 border-blue-400"
                        : "bg-green-500/35 border-green-400"
                    )}
                    style={{
                      boxShadow: privateMode
                        ? "0 0 8px rgba(96, 165, 250, 0.65), inset 0 0 6px rgba(96, 165, 250, 0.25)"
                        : "0 0 8px rgba(74, 222, 128, 0.55), inset 0 0 6px rgba(74, 222, 128, 0.20)",
                    }}
                  >
                    <span
                      className={cn(
                        "absolute top-1/2 -translate-y-1/2 left-0.5 inline-block h-4 w-4 rounded-full shadow-md transition-transform duration-200 bg-white",
                        privateMode ? "translate-x-0" : "translate-x-4"
                      )}
                    />
                  </span>
                </label>

                {/* MAX voice toggle row — flips ElevenLabs TTS
                    on/off for Max's replies in this client.
                    Green = speak aloud (default), blue = text-only. */}
                <label
                  className="flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-lg cursor-pointer select-none hover:bg-white/5"
                  title={
                    voiceOn
                      ? "Max speaking aloud — tap to mute"
                      : "Voice off — tap for audio replies"
                  }
                >
                  <span className="flex items-center gap-2">
                    <Volume2
                      size={14}
                      className={cn(
                        voiceOn ? "text-green-300" : "text-blue-300"
                      )}
                    />
                    <span className="flex flex-col">
                      <span className="text-[13px] font-semibold text-white leading-tight">
                        MAX voice
                      </span>
                      <span className="text-[10px] text-ink-400 leading-tight">
                        {voiceOn ? "Speaking replies aloud" : "Text only"}
                      </span>
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={voiceOn}
                    onChange={(e) => setVoiceOn(e.target.checked)}
                    aria-label={
                      voiceOn ? "Mute Max's voice" : "Enable Max's voice"
                    }
                    className="sr-only"
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors duration-200",
                      voiceOn
                        ? "bg-green-500/35 border-green-400"
                        : "bg-blue-500/35 border-blue-400"
                    )}
                    style={{
                      boxShadow: voiceOn
                        ? "0 0 8px rgba(74, 222, 128, 0.55), inset 0 0 6px rgba(74, 222, 128, 0.20)"
                        : "0 0 8px rgba(96, 165, 250, 0.65), inset 0 0 6px rgba(96, 165, 250, 0.25)",
                    }}
                  >
                    <span
                      className={cn(
                        "absolute top-1/2 -translate-y-1/2 left-0.5 inline-block h-4 w-4 rounded-full shadow-md transition-transform duration-200 bg-white",
                        voiceOn ? "translate-x-4" : "translate-x-0"
                      )}
                    />
                  </span>
                </label>

                {/* Pin chat row — when ON, backdrop taps and Esc
                    are ignored so the drawer stays open while the
                    user navigates around the rest of the room.
                    Same toggle-switch chrome as the rows above
                    for consistency; the icon flips between
                    outline (unpinned) and filled (pinned) so the
                    state reads at a glance in the menu too. */}
                <label
                  className="flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-lg cursor-pointer select-none hover:bg-white/5"
                  title={
                    pinned
                      ? "Pinned — outside clicks won't close it. Tap to unpin."
                      : "Pin to keep the drawer open on outside clicks."
                  }
                >
                  <span className="flex items-center gap-2">
                    <Pin
                      size={14}
                      className={cn(
                        pinned
                          ? "text-amber-300 fill-current"
                          : "text-ink-400"
                      )}
                    />
                    <span className="flex flex-col">
                      <span className="text-[13px] font-semibold text-white leading-tight">
                        Pin chat
                      </span>
                      <span className="text-[10px] text-ink-400 leading-tight">
                        {pinned
                          ? "Stays open on outside clicks"
                          : "Closes on outside click"}
                      </span>
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={pinned}
                    onChange={(e) => setPinned(e.target.checked)}
                    aria-label={
                      pinned ? "Unpin drawer" : "Pin drawer"
                    }
                    className="sr-only"
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors duration-200",
                      pinned
                        ? "bg-amber-500/35 border-amber-400"
                        : "bg-ink-700 border-ink-600"
                    )}
                    style={{
                      boxShadow: pinned
                        ? "0 0 8px rgba(251, 191, 36, 0.55), inset 0 0 6px rgba(251, 191, 36, 0.20)"
                        : undefined,
                    }}
                  >
                    <span
                      className={cn(
                        "absolute top-1/2 -translate-y-1/2 left-0.5 inline-block h-4 w-4 rounded-full shadow-md transition-transform duration-200 bg-white",
                        pinned ? "translate-x-4" : "translate-x-0"
                      )}
                    />
                  </span>
                </label>

                {/* Minimize / expand row — collapses the drawer
                    to 25vh so the audience grid takes the screen,
                    or restores it to 50vh. Closes the menu on
                    click so the user immediately sees the result. */}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMinimized((v) => !v);
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-lg select-none hover:bg-white/5 transition text-left"
                >
                  <span className="flex items-center gap-2">
                    {minimized ? (
                      <Maximize2 size={14} className="text-white/80" />
                    ) : (
                      <Minimize2 size={14} className="text-white/80" />
                    )}
                    <span className="flex flex-col">
                      <span className="text-[13px] font-semibold text-white leading-tight">
                        {minimized ? "Expand" : "Minimize"}
                      </span>
                      <span className="text-[10px] text-ink-400 leading-tight">
                        {minimized
                          ? "Restore to 50% height"
                          : "Collapse to 25% height"}
                      </span>
                    </span>
                  </span>
                  {minimized ? (
                    <ChevronUp size={14} className="text-white/60" />
                  ) : (
                    <ChevronDown size={14} className="text-white/60" />
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Pin indicator + quick-toggle — sits between the menu
              chevron and the mic button. Always rendered so the
              user can see at a glance whether the drawer is
              pinned (filled amber icon) or not (outline). Tap to
              toggle without opening the menu; the menu still has
              the full row with copy explaining what pin does. */}
          <button
            type="button"
            onClick={() => setPinned((v) => !v)}
            aria-pressed={pinned}
            aria-label={
              pinned
                ? "Unpin drawer — outside clicks will close it again"
                : "Pin drawer — keep it open on outside clicks"
            }
            title={
              pinned
                ? "Pinned — tap to unpin"
                : "Pin drawer to keep it open"
            }
            className={cn(
              "ml-2 h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center border-2 transition",
              // The standalone pin quick-toggle is dropped from the compact
              // launchpad header (pin still lives in the dropdown menu).
              altView && "hidden",
              pinned
                ? "bg-amber-500/25 border-amber-400 text-amber-300"
                : "bg-white/5 border-white/15 text-white/70 hover:bg-white/10 hover:border-white/25 hover:text-white"
            )}
            style={
              pinned
                ? {
                    boxShadow:
                      "0 0 10px rgba(251, 191, 36, 0.55), inset 0 0 6px rgba(251, 191, 36, 0.18)",
                  }
                : undefined
            }
          >
            <Pin
              size={13}
              className={cn(pinned && "fill-current")}
            />
          </button>

          {/* Mic toggle — far-right anchor. 1.4× the original
              header-button size (44px vs 32px). The smoother
              bump keeps the header visually proportional with
              the orb + title strip while still making the mic
              the obvious primary CTA of the drawer — every
              other control is now in the menu, so the mic owes
              the speaker a generous tap target.
              `ml-3` adds explicit cushion to the LEFT
              (separating it from the menu caret); the parent
              header's `px-4` provides cushion to the RIGHT.
              Mic icon scales to 20px (proportional to the 1.4×
              button) so it fills the bigger frame without
              dominating it.
              Glows Sigma-green when actively dictating so the
              other stage members can see this client is the one
              speaking. Hidden when SpeechRecognition isn't
              supported (Firefox / older Safari). */}
          {stageVoice.supported && (
            <button
              type="button"
              onClick={() => stageVoice.toggle()}
              aria-pressed={stageVoice.listening}
              aria-label={
                stageVoice.listening ? "Stop dictating" : "Talk to Max"
              }
              title={
                stageVoice.listening
                  ? "Listening — tap to stop"
                  : "Talk to Max"
              }
              className={cn(
                // Compact (order-1, smaller) in the launchpad header where
                // the mic sits between "Max AI" and the view switch; the
                // larger far-right anchor everywhere else.
                altView
                  ? "order-1 h-9 w-9 shrink-0 rounded-full inline-flex items-center justify-center border-2 transition"
                  : "ml-3 h-11 w-11 shrink-0 rounded-full inline-flex items-center justify-center border-2 transition",
                stageVoice.listening
                  ? "bg-green-500/25 border-green-400 text-green-300"
                  : "bg-white/5 border-white/20 text-white/85 hover:text-white hover:bg-white/10"
              )}
              style={
                stageVoice.listening
                  ? {
                      boxShadow:
                        "0 0 12px rgba(74, 222, 128, 0.85), 0 0 24px rgba(74, 222, 128, 0.55), inset 0 0 8px rgba(74, 222, 128, 0.18)",
                    }
                  : {
                      boxShadow:
                        "0 0 8px rgba(74, 222, 128, 0.22), inset 0 0 5px rgba(74, 222, 128, 0.08)",
                    }
              }
            >
              <Mic
                size={altView ? 16 : 20}
                className={cn(stageVoice.listening && "animate-pulse")}
              />
            </button>
          )}
            </>
          )}
        </div>

        {view === "alt" && altView ? (
          // No overflow here — the alt view (DEX list) owns its own single
          // scroll area + fixed header, so a wrapper scrollbar would double
          // up and make scrolling janky. Fades in on tab switch so it
          // doesn't pop.
          <div className="flex-1 min-h-0 animate-dex-view-in">
            {altView.node}
          </div>
        ) : (
          <>
        {/* Live transcript preview — shows what the engine is
            interpreting while the local user dictates. Cleared as
            soon as a final result fires. Subtle so it doesn't
            compete with the rendered message list above. */}
        {stageVoice.interimTranscript && (
          <div className="shrink-0 px-4 py-1 text-[11px] text-green-300/70 italic truncate border-b border-green-500/15">
            <span aria-hidden>🎙 </span>
            {stageVoice.interimTranscript}
          </div>
        )}

        {/* Mic permission / recognition error — surfaced inline
            with a small dismiss X so the host can read what went
            wrong (typically "permission blocked" the first time
            they tap the mic and decline the prompt). Red accent
            so it reads as an actionable error, not chrome. */}
        {stageVoice.error && (
          <div className="shrink-0 flex items-start gap-2 px-4 py-2 text-[11px] text-red-200 bg-red-500/10 border-b border-red-500/30">
            <span className="flex-1 leading-snug">{stageVoice.error}</span>
            <button
              type="button"
              onClick={stageVoice.clearError}
              aria-label="Dismiss"
              className="shrink-0 h-5 w-5 rounded-full inline-flex items-center justify-center text-red-200 hover:bg-red-500/20 transition"
            >
              <X size={11} />
            </button>
          </div>
        )}

        {/* Message list — scrollable. Each row shows
              [avatar / orb] · [name + role chip] · [body]
            User rows are tinted neutral; Max rows get the green
            accent + orb. Composing indicators are appended to
            the END of the list (chronological tail) so they
            appear EXACTLY where Max's incoming reply will land —
            the same slot users instinctively watch for new
            messages. Inline placement after the user message
            felt wrong because new messages from OTHER stage
            members would push the indicator into the middle of
            the scroll. Tail placement matches every chat app the
            user already knows. */}
        {/* Pending join request — ONE at a time, pinned ABOVE the
            scrolling message list (host only) so it stays put while the
            chat scrolls. Compact single-row bubble: PFP + name + "wants to
            join video" + Accept (→ Speaker / Co-host) / Decline. Keyed on
            the requester id so accepting/declining the current one remounts
            the bubble → the next pending request slides in left-to-right.
            The full queue lives in the title-bar 3-dot "Requests" panel. */}
        {isHost && nextJoinRequest && (
          <div className="shrink-0 px-3 pt-3">
            <JoinRequestBubble
              key={nextJoinRequest.userId}
              request={nextJoinRequest}
              pendingCount={joinRequests!.length}
              onAccept={(role) =>
                onAcceptRequest?.(nextJoinRequest.userId, role)
              }
              onDecline={() => onDeclineRequest?.(nextJoinRequest.userId)}
            />
          </div>
        )}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto px-3 pt-4 pb-2 space-y-3"
        >
          {messages.length === 0 &&
          composing.size === 0 &&
          !localSpeaking ? (
            <div className="text-center text-ink-400 text-[12px] py-6 px-2">
              Nothing yet. Tap the mic or type below — every stage
              member will see what you ask MAX.
            </div>
          ) : (
            <>
              {messages.map((m) => {
                // For a Max reply, resolve the user question it answered
                // (by replyToMessageId) so a Pin/Overlay carries the full
                // thread. Falls back to the most recent prior user message.
                const answerActions =
                  m.kind === "max" && (onPinAnswer || onOverlayAnswer)
                    ? (() => {
                        const q =
                          messages.find(
                            (x) => x.id === m.replyToMessageId
                          )?.body ??
                          [...messages]
                            .filter(
                              (x) =>
                                x.kind === "user" && x.timestamp <= m.timestamp
                            )
                            .pop()?.body ??
                          "";
                        const payload = {
                          id: m.id,
                          question: q,
                          answer: m.body,
                        };
                        return {
                          onPin: onPinAnswer
                            ? () => onPinAnswer(payload)
                            : undefined,
                          onOverlay: onOverlayAnswer
                            ? () => onOverlayAnswer(payload)
                            : undefined,
                        };
                      })()
                    : undefined;
                return (
                  <MessageRow
                    key={m.id}
                    message={m}
                    currentUserId={currentUser.id}
                    hostAvatarLookup={hostAvatarLookup}
                    hostBadgeLookup={hostBadgeLookup}
                    showSelfBadges={selfBadge && demo}
                    selfAvatarUrl={currentUser.avatarUrl ?? null}
                    onPinAnswer={answerActions?.onPin}
                    onOverlayAnswer={answerActions?.onOverlay}
                  />
                );
              })}
              {/* Composing indicators — sorted by timestamp so
                  the oldest pending Max reply lands first. In
                  practice there's usually only one at a time
                  (Max replies in a few hundred ms), but a fast-
                  fire from multiple stage members can stack here. */}
              {Array.from(composing.values())
                .sort((a, b) => a.timestamp - b.timestamp)
                .map((entry) => (
                  <ComposingRow
                    key={`pending-${entry.replyToMessageId}`}
                    entry={entry}
                  />
                ))}
              {/* Local "you are speaking" indicator — appears the
                  moment STT starts listening and stays until our
                  own STT broadcast lands (or the 4s safety tail
                  expires). The dots roll continuously through
                  the speaking → transcribing → snap-into-place
                  cycle so the experience reads as one fluid
                  gesture instead of three disconnected states.
                  Live interim transcript shows below the dots
                  when available — gives the speaker confirmation
                  the recognizer is hearing them. */}
              {localSpeaking && (
                <SpeakingRow
                  displayName={
                    currentUser.displayName?.trim() ||
                    currentUser.username
                  }
                  avatarUrl={currentUser.avatarUrl ?? null}
                  interim={stageVoice.interimTranscript}
                />
              )}
            </>
          )}
        </div>

        {/* Inline send-error — server rate limit / network /
            generic POST failure. Self-clears on the next
            successful send; the user can also tap X to dismiss. */}
        {sendError && (
          <div className="shrink-0 flex items-start gap-2 px-4 py-2 text-[11px] text-red-200 bg-red-500/10 border-t border-red-500/30">
            <span className="flex-1 leading-snug">{sendError}</span>
            <button
              type="button"
              onClick={() => setSendError(null)}
              aria-label="Dismiss"
              className="shrink-0 h-5 w-5 rounded-full inline-flex items-center justify-center text-red-200 hover:bg-red-500/20 transition"
            >
              <X size={11} />
            </button>
          </div>
        )}

        {/* Composer — text-first path. Mic lives in the header,
            not here, because hosts often want to dictate without
            the keyboard popping up. Enter sends; Shift-Enter
            inserts a newline (Input is single-line so this just
            documents intent). */}
        <form
          className="shrink-0 flex items-center gap-2 px-2 py-2 border-t border-white/10"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
        >
          <Input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask Max…"
            disabled={sending}
            aria-label="Message to Max"
            className="flex-1 h-9 rounded-full bg-white/10 border border-white/15 px-3 text-[13px] text-white placeholder-white/40 focus:outline-none focus:border-green-400/60 focus:bg-white/15 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            aria-label="Send"
            className="h-9 w-9 rounded-full bg-green-500/20 hover:bg-green-500/30 border border-green-500/55 text-green-200 inline-flex items-center justify-center transition disabled:opacity-50"
          >
            <Send size={14} />
          </button>
        </form>
          </>
        )}
      </div>
    </>,
    portalRoot ?? document.body
  );
}

/* ── Stage-view segmented control tab ──────────────────────────── */

/** One tab in the "Stage Chat / {alt}" segmented control. Green-CTA
 *  pill when active, ghost otherwise — matches the modal's other
 *  segmented toggles. */
function StageViewTab({
  active,
  onClick,
  label,
  compact = false,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  /** Compact = the small pill used in the launchpad header (auto width,
   *  shorter). Default = the wider full-width tab. */
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "rounded-full font-extrabold uppercase tracking-wider transition inline-flex items-center justify-center",
        compact
          ? "px-2.5 h-6 text-[9px]"
          : "flex-1 h-8 rounded-xl text-[11px]",
        active ? "bg-green-500 text-black" : "text-ink-300 hover:text-white"
      )}
      style={
        active
          ? { boxShadow: "0 6px 18px -8px rgba(74, 222, 128, 0.65)" }
          : undefined
      }
    >
      {label}
    </button>
  );
}

/** Stage Chat / altView (DEX) dropdown — replaces the prior two-pill
 *  tablist with a single dropdown that matches the right drawer's
 *  section selector grammar (no border on the trigger, subtle bg
 *  hover, green-tinted active row in the menu). Keeps the drawers
 *  feeling like part of one system. */
function DrawerViewDropdown({
  view,
  altLabel,
  onChange,
}: {
  view: "chat" | "alt";
  altLabel: string;
  onChange: (next: "chat" | "alt") => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const opts: Array<{ id: "chat" | "alt"; label: string }> = [
    { id: "chat", label: "Stage Chat" },
    { id: "alt", label: altLabel },
  ];
  const activeLabel =
    opts.find((o) => o.id === view)?.label ?? opts[0].label;
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Drawer view — ${activeLabel}`}
        className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-transparent text-[12px] font-extrabold uppercase tracking-wider text-white hover:bg-white/5 transition"
      >
        {activeLabel}
        <ChevronDown
          className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Drawer view"
          className="absolute right-0 top-full mt-1 z-30 p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[160px]"
        >
          {opts.map((opt) => {
            const selected = opt.id === view;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-2.5 h-8 rounded-lg text-[11px] font-extrabold uppercase tracking-wider transition",
                  selected
                    ? "bg-green-500/20 text-green-200"
                    : "text-ink-300 hover:text-white hover:bg-ink-800"
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Single message row ────────────────────────────────────────── */

/* Renders one row in the stage chat message list. Styling
 * matches the retail `MaxCoPilotDrawer` chat row 1:1:
 *   • 32px PFP / MaxOrb on the left
 *   • Name row: 11px font-bold, gap-1.5, identity-aware badges
 *       - Max → two-tone "MAX AI" + gold VerifiedCheck + Σ Delta
 *         chip + lowercase @maxai handle
 *       - Host  → display name + gold VerifiedCheck + @handle
 *       - Cohost → display name + Σ Delta chip (UPPERCASE green
 *         letters per spec) + @handle
 *       - Speaker → display name + @handle (no badge)
 *   • Body: 14px text-ink-100 leading-snug
 *   • `animate-max-message-in` fade-up on mount.
 * The eslint-disable below is for the `currentUserId` /
 * `hostAvatarLookup` props — keeping them in the public signature
 * for forward-compat (caller wiring stays unchanged) even though
 * they're not strictly used for the retail styling pass. */
function MessageRow({
  message,
  currentUserId,
  hostAvatarLookup,
  hostBadgeLookup,
  showSelfBadges = false,
  selfAvatarUrl = null,
  onPinAnswer,
  onOverlayAnswer,
}: {
  message: StageMessage;
  currentUserId: string;
  hostAvatarLookup?: Map<string, string | null>;
  hostBadgeLookup?: Map<string, UserBadge[]>;
  /** Launchpad: when true AND this row is the current user's own
   *  message, render a mock gold verified check + Σ Δ chip after
   *  their name (the same identity treatment @bonkdao gets on the
   *  video handle). Off in live rooms. */
  showSelfBadges?: boolean;
  /** Avatar for the current user's own messages — used when the host
   *  roster lookup doesn't carry their id (the launchpad passes the
   *  signed-in user's avatar here so their PFP shows on send). */
  selfAvatarUrl?: string | null;
  /** Launchpad (Max rows only): when set, render a ⋯ menu with these
   *  Pin / Overlay actions, each already bound to this answer's full
   *  {question, answer} thread by the caller. */
  onPinAnswer?: () => void;
  onOverlayAnswer?: () => void;
}) {
  if (message.kind === "max") {
    return (
      <div className="relative flex items-start gap-2 pr-2 animate-max-message-in">
        <span
          className="shrink-0 inline-flex items-center justify-center"
          aria-hidden
          style={{
            filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
          }}
        >
          <MaxOrb size={32} glow breathing />
        </span>
        <div className="flex-1 min-w-0">
          {/* Max identity row — two-tone "MAX AI" name + gold
              verified check + Σ Delta chip + @maxai handle.
              Identical to the retail drawer's Max row. */}
          <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
            <MaxIdentityName className="text-[11px] font-extrabold leading-tight" />
            <VerifiedCheck size={16} title="Sigma — verified Co-Pilot" />
            <span
              aria-label="Sigma Co-Pilot"
              title="Sigma — Co-Pilot"
              className="shrink-0 inline-flex items-center justify-center bg-black ring-1 ring-green-400 text-green-300 leading-none"
              style={{
                width: 16,
                height: 16,
                borderRadius: 3,
                boxShadow:
                  "0 0 5px rgba(74, 222, 128, 0.5), inset 0 0 3px rgba(74, 222, 128, 0.2)",
              }}
            >
              <SigmaMark
                size={12}
                fill="transparent"
                stroke="transparent"
                glyphFill="currentColor"
                title="Sigma"
              />
            </span>
            <span className="text-[11px] font-normal text-white/55 ml-1.5">
              @maxai
            </span>
          </div>
          {/* Body — 14px to match the retail row exactly. */}
          <div className="text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
            {message.body}
          </div>
        </div>
        {/* ⋯ menu — Pin / Overlay this specific Max answer. Only on the
            launchpad (when the caller wires onPinAnswer/onOverlayAnswer);
            the live rooms render Max rows without it. The actions are
            pre-bound to the resolved {question, answer} thread upstream. */}
        {(onPinAnswer || onOverlayAnswer) && (
          <div className="shrink-0 -mr-1 mt-0.5">
            <ItemActionsMenu
              label="Max answer"
              actions={[
                ...(onPinAnswer
                  ? [{ label: "Pin", icon: Pin, onClick: onPinAnswer }]
                  : []),
                ...(onOverlayAnswer
                  ? [{ label: "Overlay", icon: Layers, onClick: onOverlayAnswer }]
                  : []),
              ]}
            />
          </div>
        )}
      </div>
    );
  }
  // ── User message (host / cohost / speaker) ───────────────
  const displayName =
    message.senderDisplayName?.trim() || message.senderUsername || "?";
  // Is this the signed-in user's own message? The launchpad doesn't
  // hydrate a full host roster, so the current user's id won't be in
  // hostAvatarLookup — fall back to the avatar the modal passes via
  // selfAvatarUrl so the user's own PFP shows on the messages they send.
  const isSelf = !!message.senderId && message.senderId === currentUserId;
  const avatarUrl = message.senderId
    ? hostAvatarLookup?.get(message.senderId) ?? (isSelf ? selfAvatarUrl : null)
    : null;
  // Pull the sender's org-affiliate badges out of the host roster
  // lookup. Stage chat is stage-only, so every sender is in the
  // host roster and their badges are already hydrated. Empty array
  // when missing (defensive — should never fire in practice).
  const senderBadges: UserBadge[] = message.senderId
    ? hostBadgeLookup?.get(message.senderId) ?? []
    : [];
  const isHostRole = message.role === "host";
  const isCohostRole = message.role === "cohost";
  // Dedupe — when the sender is both a host AND a founder, the
  // BadgeRow below already renders a gold VerifiedCheck for the
  // founder badge (BadgeIcon.tsx renders a VerifiedCheck for any
  // badge with goldCheck=true). Without this guard the row would
  // show two identical gold shields side-by-side. Founder badge
  // wins — it carries the same "verified" signal AND the org
  // attribution tooltip.
  const hasFounderGoldCheck = senderBadges.some((b) => b.goldCheck);
  return (
    <div className="relative flex items-start gap-2 pr-2 animate-max-message-in">
      <Avatar
        src={avatarUrl ?? undefined}
        alt={displayName}
        size={32}
        className="shrink-0"
      />
      <div className="flex-1 min-w-0">
        {/* Identity row — display name + role-specific badge +
            @handle. Same 11px / gap-1.5 / leading-tight cadence
            as Max's identity row above for visual parity. */}
        <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
          <span className="truncate text-white font-extrabold">
            {displayName}
          </span>
          {/* Host gets the gold VerifiedCheck (same shield Max
              uses, just placed on a human row). Cohost gets the
              Σ Delta chip — green-on-black ring, capital Σ glyph
              in matrix-green. Speakers and listeners get no
              badge.
              Suppressed when the sender already has a founder
              goldCheck badge — the BadgeRow below renders the
              same gold shield and we don't want two side by
              side. */}
          {showSelfBadges && isSelf ? (
            // Launchpad self-identity — mock gold verified check + Σ Δ
            // chip, the same treatment @bonkdao gets on the video handle,
            // so the signed-in user reads as a verified Δ creator on the
            // messages they send. Replaces the role-based badges below
            // (which the launchpad doesn't hydrate) so there's no dupe.
            <>
              <VerifiedCheck size={16} title="Verified creator" />
              <span
                aria-label="Sigma Δ creator"
                title="Sigma Δ creator"
                className="shrink-0 inline-flex items-center justify-center text-black font-black leading-none"
                style={{
                  height: 13,
                  minWidth: 13,
                  paddingLeft: 2,
                  paddingRight: 2,
                  borderRadius: 3,
                  fontSize: 9,
                  background: "linear-gradient(135deg, #86efac, #22c55e)",
                  boxShadow: "0 0 6px rgba(74, 222, 128, 0.5)",
                }}
              >
                Δ
              </span>
            </>
          ) : (
            <>
          {isHostRole && !hasFounderGoldCheck && (
            <VerifiedCheck size={16} title="Host" />
          )}
          {isCohostRole && (
            <span
              aria-label="Co-host"
              title="Co-host"
              className="shrink-0 inline-flex items-center justify-center bg-black ring-1 ring-green-400 text-green-300 leading-none uppercase tracking-wider"
              style={{
                width: 16,
                height: 16,
                borderRadius: 3,
                boxShadow:
                  "0 0 5px rgba(74, 222, 128, 0.5), inset 0 0 3px rgba(74, 222, 128, 0.2)",
              }}
            >
              <SigmaMark
                size={12}
                fill="transparent"
                stroke="transparent"
                glyphFill="currentColor"
                title="Co-host"
              />
            </span>
          )}
          {/* Org-affiliate badges — paid org logos + founder gold
              check. Renders right after the role chip (host/cohost
              SigmaMark) and before the @handle, mirroring the
              identity-row pattern used everywhere else in the app
              (MobileLiveLayout host tiles, audience grid, chat
              rows). `size={14}` matches the 11px-font-bold cadence
              of the rest of the row; `max={2}` keeps a long badge
              list from pushing the @handle off-screen on narrow
              viewports. Hidden entirely when the sender has zero
              affiliations so we don't leave empty space. */}
          {senderBadges.length > 0 && (
            <BadgeRow badges={senderBadges} size={14} max={2} />
          )}
            </>
          )}
          {message.senderUsername && (
            <span className="text-[11px] font-normal text-white/55 ml-1.5 truncate">
              @{message.senderUsername}
            </span>
          )}
          {message.viaSTT && (
            <span
              aria-label="Sent via voice"
              title="Sent via voice"
              className="inline-flex items-center text-green-300/70 shrink-0"
            >
              <Mic size={10} />
            </span>
          )}
          {message.private && (
            <span
              aria-label="Private message — Max didn't respond"
              title="Private — Max didn't respond"
              className="inline-flex items-center text-[9px] uppercase tracking-widest font-extrabold text-blue-300 ml-1"
              style={{
                textShadow:
                  "0 0 4px rgba(96, 165, 250, 0.65)",
              }}
            >
              Private
            </span>
          )}
        </div>
        {/* Body — 14px. Color flips to blue-300 for private-mode
            messages so the whole room knows at a glance these
            bypassed Max. Public messages stay text-ink-100 to
            match Max's bubbles for visual parity. */}
        <div
          className={cn(
            "text-[14px] leading-snug whitespace-pre-wrap break-words",
            message.private ? "text-blue-300" : "text-ink-100"
          )}
          style={
            message.private
              ? {
                  textShadow:
                    "0 0 6px rgba(96, 165, 250, 0.35)",
                }
              : undefined
          }
        >
          {message.body}
        </div>
      </div>
    </div>
  );
}

/* ── Join-request bubble ───────────────────────────────────────
 * Host-only, compact single-row card pinned at the top of the stage
 * chat for the next pending "request to join video". Matches the
 * old live/audio-space request banner: PFP + name + "wants to join
 * video" on the left, action buttons on the right. Tapping Accept
 * flips the two buttons in place to a Speaker / Co-host choice;
 * Decline drops the request. Only one shows at a time — the parent
 * keys this on the requester id so the next request slides in. */
function JoinRequestBubble({
  request,
  pendingCount,
  onAccept,
  onDecline,
}: {
  request: StageJoinRequest;
  /** Total pending requests — drives the "+N more" hint. */
  pendingCount: number;
  onAccept: (role: StageJoinRole) => void;
  onDecline: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const name = request.displayName?.trim() || request.username || "Someone";
  const extra = Math.max(0, pendingCount - 1);
  return (
    <div
      className="animate-request-bubble-in rounded-2xl border-2 border-white/25 bg-ink-950/95 backdrop-blur-md px-3 py-2"
      style={{
        boxShadow:
          "0 12px 28px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
      }}
      role="alert"
    >
      <div className="flex items-center gap-2.5">
        <Avatar
          src={request.avatarUrl ?? undefined}
          alt={name}
          size={32}
          className="shrink-0 ring-1 ring-white/20"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-bold text-white truncate">
            {name}
          </div>
          <div className="text-[11px] text-ink-300 truncate">
            wants to join video
            {extra > 0 && (
              <span className="text-green-300/80"> · +{extra} more</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {picking ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setPicking(false);
                  onAccept("speaker");
                }}
                className="h-8 px-2.5 rounded-md border border-green-400/60 bg-green-500/15 text-green-200 text-[11px] font-extrabold uppercase tracking-wider hover:bg-green-500/25 transition"
              >
                Speaker
              </button>
              <button
                type="button"
                onClick={() => {
                  setPicking(false);
                  onAccept("cohost");
                }}
                className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider transition"
              >
                Co-host
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onDecline}
                className="h-8 px-2.5 rounded-md border border-ink-600 text-ink-200 text-[11px] font-bold uppercase tracking-wider hover:bg-ink-800 transition"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider transition"
                style={{
                  boxShadow:
                    "0 0 10px rgba(74, 222, 128, 0.45), 0 0 20px rgba(74, 222, 128, 0.25)",
                }}
              >
                Accept
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Composing indicator ───────────────────────────────────────
 * Rendered INLINE right after the user message that's being
 * replied to, so the host sees "Max is composing…" exactly where
 * the reply will land in the chat flow. Includes the speaker's
 * name + the orb PFP (so it's clear this is Max responding to
 * THEIR message in a multi-party room) and an animated three-dot
 * pulse to telegraph activity.
 *
 * Uses standalone keyframes via `animationDelay` so the three
 * dots stagger their fades — same effect as the typing indicator
 * in MaxCoPilotDrawer but inlined here to avoid pulling in that
 * component's whole drawer chrome. */
function ComposingRow({ entry }: { entry: ComposingEntryDisplay }) {
  const senderName =
    entry.replyToSenderDisplayName?.trim() ||
    entry.replyToSenderUsername ||
    "?";
  return (
    // `pt-2` adds one-line breathing room above the indicator so
    // it doesn't sit cramped against the message above (or
    // against the title bar when it's the first row). Combined
    // with the parent's `space-y-3` and the message area's
    // `pt-4`, this lets the dots feel "present" rather than
    // pinned to a chrome edge.
    <div className="flex items-start gap-2 pt-2 animate-max-message-in">
      <span
        className="inline-flex items-center justify-center shrink-0 mt-0.5"
        aria-hidden
        style={{
          filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
        }}
      >
        <MaxOrb size={24} glow breathing />
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[10px] uppercase tracking-widest font-extrabold leading-none mb-0.5">
          <span className="text-white">MAX </span>
          <span
            className="text-green-300"
            style={{ textShadow: "0 0 4px rgba(74, 222, 128, 0.6)" }}
          >
            AI
          </span>
          <span className="text-ink-500 normal-case tracking-normal font-semibold ml-1.5">
            → {senderName}
          </span>
        </div>
        {/* Three dots — pulsing scale + opacity via the
            `animate-max-stage-dot` keyframe in globals.css.
            Compositor-friendly properties (transform + opacity)
            so the GPU drives them — no layout thrash, no jank
            when the message list re-renders around them. Each
            dot's `animationDelay` staggers the pulse by ~180ms
            so they read as a wave. */}
        <div
          className="inline-flex items-center gap-1 mt-1"
          aria-label="Max is composing a reply"
          role="status"
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 rounded-full bg-green-300 animate-max-stage-dot"
              style={{
                animationDelay: `${i * 180}ms`,
                boxShadow: "0 0 8px rgba(74, 222, 128, 0.75)",
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Speaking indicator (local STT) ─────────────────────────────
 * The mirror-image of `ComposingRow` for the local-user side:
 * fires from the moment the user taps the mic + the recognizer
 * starts listening, and rolls continuously through the speak →
 * transcribe → broadcast → snap-into-place lifecycle. Visually
 * matches ComposingRow's chrome (animated dots, identity row)
 * so the transition from "speaking" → "Max composing" feels
 * like one continuous gesture rather than three jumps.
 *
 * Shows the user's own avatar (instead of Max's orb) + a "Mic"
 * label so it reads as "this is YOUR turn" rather than "Max is
 * working." Optional interim transcript renders beneath the
 * dots as the recognizer streams partials — gives the speaker
 * live confirmation the engine is hearing them. */
function SpeakingRow({
  displayName,
  avatarUrl,
  interim,
}: {
  displayName: string;
  avatarUrl: string | null;
  interim?: string;
}) {
  return (
    <div className="flex items-start gap-2 pt-2 animate-max-message-in">
      <Avatar
        src={avatarUrl ?? undefined}
        alt={displayName}
        size={32}
        className="shrink-0"
      />
      <div className="flex-1 min-w-0">
        <div className="text-[10px] uppercase tracking-widest font-extrabold leading-none mb-0.5 flex items-center gap-1.5">
          <Mic
            size={10}
            className="text-green-300 animate-pulse"
          />
          <span
            className="text-green-300"
            style={{ textShadow: "0 0 4px rgba(74, 222, 128, 0.6)" }}
          >
            LISTENING
          </span>
          <span className="text-ink-500 normal-case tracking-normal font-semibold">
            · {displayName}
          </span>
        </div>
        {/* Animated dots — identical to ComposingRow so the
            visual continuity reads as one gesture across the
            user-speaking → max-composing handoff. Same
            keyframe, same stagger, same glow. */}
        <div
          className="inline-flex items-center gap-1 mt-1"
          aria-label="Transcribing your speech"
          role="status"
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 rounded-full bg-green-300 animate-max-stage-dot"
              style={{
                animationDelay: `${i * 180}ms`,
                boxShadow: "0 0 8px rgba(74, 222, 128, 0.75)",
              }}
            />
          ))}
        </div>
        {/* Interim transcript — live partials from the
            recognizer. Rendered at message-body size + italic
            green tint so it reads as a "draft" version of what
            will become the final message. Disappears as soon
            as listening stops (interim gets cleared by
            useStageVoice). */}
        {interim && interim.trim().length > 0 && (
          <div
            className="text-[13px] italic text-green-300/85 leading-snug mt-1 break-words"
            style={{
              textShadow: "0 0 4px rgba(74, 222, 128, 0.25)",
            }}
          >
            {interim}
          </div>
        )}
      </div>
    </div>
  );
}

/** Mirror of the inner ComposingEntry interface for the row
 *  component's prop. Kept distinct so a future refactor can move
 *  it without touching every consumer. */
interface ComposingEntryDisplay {
  replyToMessageId: string;
  replyToSenderId: string;
  replyToSenderUsername: string;
  replyToSenderDisplayName: string | null;
  timestamp: number;
}
