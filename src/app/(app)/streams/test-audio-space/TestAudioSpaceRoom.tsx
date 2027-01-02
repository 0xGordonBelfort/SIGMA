"use client";

// Test Audio Space — fully populated mockup that mounts MobileLiveLayout
// with hard-coded fake hosts, audience, super chats, pinned post, and
// chat messages. Used to review the X-Spaces layout end-to-end without
// having to spin up a real LiveKit room with real participants.
//
// Notes:
//   - The signed-in user is rendered as the room creator + first host.
//   - View mode is fixed to AUDIO since this page is the audio mockup;
//     the view-mode selector still appears in the top chrome but flipping
//     it has no real effect (state is local + ignored by spoof data).
//   - No-op handlers for mic/heart/end so taps don't crash; they're
//     visual only.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import {
  MobileLiveLayout,
  type MobileHost,
  type SpoofMode,
  type SpoofPinnedPost,
  type SpoofSuperChat,
  type SpeakRequest,
  type InviteToSpeakNotice,
} from "@/components/stream/MobileLiveLayout";
import { PortalRootProvider } from "@/components/nav/PortalRootContext";
import type { ViewMode } from "@/components/stream/ViewModeSelector";
import { FAKE_PUMPFUN_TOKENS, type FakePumpFunToken } from "@/lib/fake-pumpfun-tokens";
import type { MagicEdenCollection } from "@/lib/magiceden";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { playSpeakerJoinedChime } from "@/lib/sounds";
// Max-related imports for the TEMPORARY "Test Max Voice" button +
// the real mic toggle that replaces the previous noopAsync stub.
// Both UI pieces render as fixed-position overlays at the top of
// this component's return so they show up regardless of the rest
// of the layout's structure.
import { MaxAvatar } from "@/components/max/MaxAvatar";
import { speakText, cancelSpeech } from "@/components/max/maxVoice";

interface Props {
  currentUser: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  /** Real badges for the signed-in user, fetched server-side via
   *  getBadgesForUser(). Includes the founder gold check + uploaded
   *  Σ founderBadgeUrl, plus any active org affiliations. */
  currentUserBadges?: UserBadge[];
}

/* ── Hard-coded fake data ────────────────────────────────────────── */

const FAKE_COHOSTS: MobileHost[] = [
  {
    userId: "co_maya",
    username: "shippingdaily",
    displayName: "Maya",
    // Real human headshot via i.pravatar.cc — wraps randomuser.me's
    // curated portrait set with stable ?img= IDs (1-70). Square crops,
    // direct eye contact, hosted on a single allowlisted hostname.
    avatarUrl: "https://i.pravatar.cc/400?img=44",
    isCreator: false,
    // Founder gold check + a fake org affiliate badge so the BadgeRow
    // renders inline next to her @handle on the grid tile.
    badges: [
      {
        kind: "FOUNDER",
        orgSlug: "founder",
        orgName: "Sigma Founder",
        badgeUrl: null,
        goldCheck: true,
      },
    ],
  },
  {
    userId: "co_juno",
    username: "junodelta",
    displayName: "Juno",
    avatarUrl: "https://i.pravatar.cc/400?img=64",
    isCreator: false,
    badges: [
      {
        kind: "ORG",
        orgSlug: "delta-labs",
        orgName: "Delta Labs",
        badgeUrl: null,
        goldCheck: false,
      },
    ],
  },
  {
    userId: "co_ash",
    username: "ashbuilds",
    displayName: "Ash",
    avatarUrl: "https://i.pravatar.cc/400?img=33",
    isCreator: false,
    badges: [],
  },
];

// 18 audience tiles — names that read like real handles, varied avatars.
const FAKE_AUDIENCE: MobileHost[] = [
  ["aria", "ariascout"],
  ["kira", "kirawave"],
  ["sam", "nightcap"],
  ["leo", "leofounder"],
  ["rune", "runelabs"],
  ["mira", "miradev"],
  ["ines", "inescode"],
  ["jasper", "jasperj"],
  ["tobi", "tobimakes"],
  ["wren", "wrenwrites"],
  ["echo", "echofm"],
  ["lior", "liorx"],
  ["remy", "remyhandles"],
  ["sora", "sorashapes"],
  ["kyo", "kyokineticx"],
  ["vee", "veeverse"],
  ["hex", "hexnext"],
  ["ronan", "ronanmint"],
].map(([dn, un]) => ({
  userId: `aud_${un}`,
  username: un,
  displayName: dn.charAt(0).toUpperCase() + dn.slice(1),
  avatarUrl: `https://picsum.photos/seed/test-${un}/120/120`,
  isCreator: false,
}));

// Reusable mock badges — used across super chats, the pinned post, and
// chat messages so the BadgeRow rendering shows up everywhere a handle
// appears (matches the new "badges follow handles" rule).
const FOUNDER_BADGE = {
  kind: "FOUNDER" as const,
  orgSlug: "founder",
  orgName: "Sigma Founder",
  badgeUrl: null,
  goldCheck: true,
};
const DELTA_BADGE = {
  kind: "ORG" as const,
  orgSlug: "delta-labs",
  orgName: "Delta Labs",
  badgeUrl: null,
  goldCheck: false,
};

const INITIAL_PINNED_POST: SpoofPinnedPost = {
  id: "p1",
  username: "shippingdaily",
  displayName: "Maya",
  avatarUrl: "https://picsum.photos/seed/test-maya/100/100",
  body: "Just shipped the new Pump.Max Max Feed — TikTok-style swipe through every live launch. Drop into the room to see it.",
  createdAtRel: "2h",
  badges: [FOUNDER_BADGE],
};

// Extra pinned-post seeds so the drawer carousel has more than one
// page to swipe through. Lets the user verify horizontal scrolling
// + dot pagination + snap-proximity behavior end to end.
const INITIAL_PINNED_POSTS: SpoofPinnedPost[] = [
  INITIAL_PINNED_POST,
  {
    id: "p2",
    username: "ariascout",
    displayName: "Aria",
    avatarUrl: "https://picsum.photos/seed/test-aria/100/100",
    body: "Long-form thoughts on bonding curves vs constant-product AMMs — full thread inside. Would love feedback from anyone shipping AMM-adjacent stuff.",
    createdAtRel: "4h",
    badges: [],
  },
  {
    id: "p3",
    username: "kirawave",
    displayName: "Kira",
    avatarUrl: "https://picsum.photos/seed/test-kira/100/100",
    body: "Hosting a lo-fi listening session in a Sigma room tonight at 9pm PT — drop the link if you want me to play your latest track.",
    createdAtRel: "6h",
    badges: [],
  },
  {
    id: "p4",
    username: "junodelta",
    displayName: "Juno",
    avatarUrl: "https://picsum.photos/seed/test-juno/100/100",
    body: "We're hiring two senior engineers at Delta Labs — full-stack TS + Solana. DM if interested. Remote-first, equity, the works.",
    createdAtRel: "1d",
    badges: [DELTA_BADGE],
  },
];

const SPOOF: SpoofMode = {
  pinnedSuperChats: [
    {
      id: "sc1",
      username: "junodelta",
      avatarUrl: "https://picsum.photos/seed/test-juno/100/100",
      amountUsd: 10,
      message: "Welcome everyone — let's talk Pump.Max launch math.",
      badges: [DELTA_BADGE],
    },
    {
      id: "sc2",
      username: "ariascout",
      avatarUrl: "https://picsum.photos/seed/test-aria/100/100",
      amountUsd: 5,
      message:
        "Question: how does the haircut cap interact with the bonding curve?",
    },
    {
      id: "sc3",
      username: "kirawave",
      avatarUrl: "https://picsum.photos/seed/test-kira/100/100",
      amountUsd: 25,
      message: "Lo-fi DJ here — would love to host the next session.",
    },
  ],
  pinnedPosts: INITIAL_PINNED_POSTS,
  chatMessages: [
    {
      id: "m1",
      username: "ashbuilds",
      avatarUrl: "https://picsum.photos/seed/test-ash/100/100",
      body: "tuning in 🎧",
    },
    {
      id: "m2",
      username: "miradev",
      avatarUrl: "https://picsum.photos/seed/test-mira/100/100",
      body: "the new layout is so clean",
    },
    {
      id: "m3",
      username: "nightcap",
      avatarUrl: "https://picsum.photos/seed/test-sam/100/100",
      body: "love the pinned super chats with the Σ glow",
    },
    {
      id: "m4",
      username: "junodelta",
      avatarUrl: "https://picsum.photos/seed/test-juno/100/100",
      body: "host check — can you hear me?",
      badges: [DELTA_BADGE],
    },
    {
      id: "m5",
      username: "ariascout",
      avatarUrl: "https://picsum.photos/seed/test-aria/100/100",
      body: "loud and clear",
    },
    {
      id: "m6",
      username: "kirawave",
      avatarUrl: "https://picsum.photos/seed/test-kira/100/100",
      body: "any plans for a token-gated subroom?",
    },
    {
      id: "m7",
      username: "tobimakes",
      avatarUrl: "https://picsum.photos/seed/test-tobi/100/100",
      body: "first time on Sigma — this is way more polished than I expected",
    },
    {
      id: "m8",
      username: "shippingdaily",
      avatarUrl: "https://picsum.photos/seed/test-maya/100/100",
      body: "🔥🔥🔥",
      badges: [FOUNDER_BADGE],
    },
    {
      id: "m9",
      username: "ronanmint",
      avatarUrl: "https://picsum.photos/seed/test-ronan/100/100",
      body: "raised hand — would love to ask about the affiliate split",
    },
    {
      id: "m10",
      username: "veeverse",
      avatarUrl: "https://picsum.photos/seed/test-vee/100/100",
      body: "thanks for the super chat earlier!",
    },
  ],
};

/* ── Component ────────────────────────────────────────────────────── */

export function TestAudioSpaceRoom({ currentUser, currentUserBadges }: Props) {
  // Local view-mode state — flipping the selector is presentational only
  // in the test space (no real LiveKit connection to broadcast on).
  const [viewMode, setViewMode] = useState<ViewMode>("AUDIO");
  // Local title state so the pencil-icon edit flow has somewhere to
  // commit. Real live rooms wire onTitleChange to PATCH /api/streams/[id].
  const [title, setTitle] = useState("Test Audio Space");
  // Current host userId — runtime-only role, separate from the
  // permanent Stream.creatorId. Starts as the local viewer (the
  // creator) and flips when they hit Transfer Host or Hand Off &
  // Leave from the 3-dot menu. After the flip the previous host
  // sees "Leave Space" instead of "End Space" and the Transfer /
  // Hand Off menu items disappear. Production publishes a realtime
  // event scoped to all participants; the test page just toggles
  // local state and logs the chosen target.
  const [currentHostUserId, setCurrentHostUserId] = useState<string>(
    currentUser.id
  );
  // Local pinned-tickers array — host taps "Pin this ticker" in the
  // chat drawer's Ticker tab to write here. Real live rooms broadcast
  // this via Supabase so every viewer's drawer auto-loads the same
  // charts on open. Starts empty — tokens are appended to the bar
  // when the user pins them via the Ticker tab. Unpinning keeps the
  // token in this list (just removes its address from
  // `pinnedTickerAddresses` below) so the user can re-check the
  // price or repin without searching for it again.
  const [pinnedTickers, setPinnedTickers] = useState<FakePumpFunToken[]>([]);
  // Subset of `pinnedTickers` that's actually pinned (gets the strong
  // styling + sorts to the front of the carousel). Tokens stay in
  // `pinnedTickers` after unpin; only their address leaves this set.
  const [pinnedTickerAddresses, setPinnedTickerAddresses] = useState<
    Set<string>
  >(() => new Set());

  // In-video translucent overlay (Video / STAGE mode only). Set by
  // tapping "Overlay" in the chat drawer's Ticker tab; cleared by
  // tapping again or via the ✕ on the overlay itself.
  const [overlayTicker, setOverlayTicker] = useState<FakePumpFunToken | null>(
    null
  );

  // Magic Eden NFT collection state — pinned + overlaid. Empty by
  // default; the host pins / overlays via the Ticker tab's NFT
  // section. Carousel + video-overlay rendering for collections is
  // a follow-up; for now state is plumbed through so Pin / Overlay
  // buttons in the ticker drawer work end-to-end.
  const [pinnedCollections, setPinnedCollections] = useState<
    MagicEdenCollection[]
  >([]);
  const [overlayCollection, setOverlayCollection] =
    useState<MagicEdenCollection | null>(null);

  // Pinned Pump.Max presale state. The host pins / overlays cards
  // from the Pump.Max Feed tab inside the Presale drawer; the live
  // room's pinned-presale carousel + on-video overlay (when those
  // surfaces ship) read from this. Loose-typed `any[]` / `any |
  // null` matches the data layer placeholder until the real card
  // type lands. Without these setters the Pin / Overlay buttons
  // stay hidden on every drawer card — that's why the test fixture
  // needs both wired up to exercise the host UI.
  const [pinnedPresales, setPinnedPresales] = useState<any[]>([]);
  const [overlayPresale, setOverlayPresale] = useState<any | null>(null);

  // Local raised-hand state for the signed-in viewer (host of the
  // test room). Toggled via the ✋ emoji in the action bar's reaction
  // popover. Speakers/co-hosts/hosts only — listeners use the
  // mic / Request-to-Speak button instead.
  const [myHandRaised, setMyHandRaised] = useState(false);
  const toggleHandRaise = async () => {
    setMyHandRaised((v) => !v);
  };

  // Pending stage-join requests — Audio: "speak", Video: "video".
  // Pre-populated with FOUR demo entries so we can exercise the green
  // dot + chime against every user role on the audience grid:
  //   • signed-in user (host) — verifies the dot renders on the
  //     creator's own tile and that hosts can request from themselves
  //     in the demo
  //   • FAKE_COHOSTS[0] — verifies the dot renders on a co-host tile
  //   • two FAKE_AUDIENCE entries — the original listener cases
  // In production the host obviously can't request to speak (they're
  // already speaking), but this test fixture deliberately ignores
  // role gating so we can validate the green-dot rendering across
  // every tile type at once.
  const [speakRequests, setSpeakRequests] = useState<SpeakRequest[]>([
    {
      userId: currentUser.id,
      username: currentUser.username,
      displayName: currentUser.displayName,
      avatarUrl: currentUser.avatarUrl,
      kind: "speak",
      requestedAt: Date.now() - 4_000,
    },
    {
      userId: FAKE_COHOSTS[0].userId,
      username: FAKE_COHOSTS[0].username,
      displayName: FAKE_COHOSTS[0].displayName,
      avatarUrl: FAKE_COHOSTS[0].avatarUrl,
      kind: "video",
      requestedAt: Date.now() - 8_000,
    },
    {
      userId: FAKE_AUDIENCE[1]?.userId ?? "demo_req_1",
      username: FAKE_AUDIENCE[1]?.username ?? "demo_user_1",
      displayName: FAKE_AUDIENCE[1]?.displayName ?? "Demo Listener",
      avatarUrl: FAKE_AUDIENCE[1]?.avatarUrl ?? null,
      kind: "speak",
      requestedAt: Date.now() - 12_000,
    },
    {
      userId: FAKE_AUDIENCE[2]?.userId ?? "demo_req_2",
      username: FAKE_AUDIENCE[2]?.username ?? "demo_user_2",
      displayName: FAKE_AUDIENCE[2]?.displayName ?? "Another Listener",
      avatarUrl: FAKE_AUDIENCE[2]?.avatarUrl ?? null,
      kind: "video",
      requestedAt: Date.now() - 35_000,
    },
  ]);
  const acceptSpeakRequest = async (userId: string) => {
    setSpeakRequests((prev) => prev.filter((r) => r.userId !== userId));
    // Subtle "speaker joined the stage" chime — fired only on the
    // accept path, not on decline. The real backend handler should
    // do the same (call `playSpeakerJoinedChime` after the stage
    // promotion succeeds) so hosts get audible feedback that the
    // request went through.
    playSpeakerJoinedChime();
  };
  // Pinned super chats — promoted to state so incoming chats can be
  // appended after the flying readout finishes. Seeded from the
  // static SPOOF list so the test page still loads with real cards
  // already in the pinned strip.
  const [pinnedSuperChats, setPinnedSuperChats] = useState<SpoofSuperChat[]>(
    SPOOF.pinnedSuperChats
  );
  // Currently-flying super chat — null when nothing's in the air.
  // The MobileLiveLayout watches this slot; when it changes to a
  // new id it triggers the flying card + TTS, then calls
  // `onPinSuperChat` to hand it back so we can move it into the
  // pinned list.
  const [incomingSuperChat, setIncomingSuperChat] =
    useState<SpoofSuperChat | null>(null);

  const onPinSuperChat = (sc: SpoofSuperChat) => {
    setPinnedSuperChats((prev) =>
      // Don't double-pin if the same id is somehow handed back twice.
      prev.some((p) => p.id === sc.id) ? prev : [sc, ...prev].slice(0, 12)
    );
    setIncomingSuperChat(null);
  };

  // No-op celebration handler — kept so the prop hookup matches
  // production. Production wiring routes through /api/points; the
  // test fixture just logs.
  const onSuperChatCelebration = (
    _sc: SpoofSuperChat,
    points: number
  ) => {
    console.log(`[sigma] Super Chat celebration → +${points} pts`);
  };

  // ── Invite-to-Speak preview ──
  // Real production: when the host taps "Invite" on someone's profile
  // sheet, we publish a realtime event scoped to THAT user's session
  // and their device pops up the InviteToSpeakToast. Single-device
  // test fixture has no second session to receive the event, so we
  // synthesize the recipient's notice locally — the host taps Invite
  // and immediately sees the same toast their invitee would see. Lets
  // designers / engineers preview both ends in one window.
  const [incomingSpeakInvite, setIncomingSpeakInvite] =
    useState<InviteToSpeakNotice | null>(null);
  const onSendSpeakInvite = (target: MobileHost) => {
    setIncomingSpeakInvite({
      id: `invite-${target.userId}-${Date.now()}`,
      fromHost: {
        // The "from" side mirrors the signed-in user (the host
        // issuing the invite). In production this would be filled in
        // from the inviter's profile on the recipient's session.
        username: currentUser.username,
        displayName: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
      },
      kind: viewMode === "STAGE" ? "video" : "speak",
      spaceTitle: title,
      receivedAt: Date.now(),
    });
  };
  const onSendCohostInvite = (target: MobileHost) => {
    // Co-host invites use the "cohost" kind so the centered modal
    // copy reads "invited you to co-host" instead of the speak/video
    // wording. Marked with a synthetic id prefix so debug logs can
    // tell them apart from a regular speak/video invite.
    setIncomingSpeakInvite({
      id: `cohost-invite-${target.userId}-${Date.now()}`,
      fromHost: {
        username: currentUser.username,
        displayName: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
      },
      kind: "cohost",
      spaceTitle: title,
      receivedAt: Date.now(),
    });
  };
  const onAcceptSpeakInvite = (_notice: InviteToSpeakNotice) => {
    // In production this promotes the invitee to the matching seat
    // (mic for "speak", camera for "video"). Test fixture: clear the
    // notice and play the same chime hosts hear when accepting a
    // request — keeps audible feedback consistent across both flows.
    setIncomingSpeakInvite(null);
    playSpeakerJoinedChime();
  };
  const onDeclineSpeakInvite = (_notice: InviteToSpeakNotice) => {
    setIncomingSpeakInvite(null);
  };

  const declineSpeakRequest = async (userId: string) => {
    setSpeakRequests((prev) => prev.filter((r) => r.userId !== userId));
  };

  // Local pinned posts array — host can pin multiple posts to the
  // live space. Seeded with several so the drawer carousel has more
  // than one page to swipe through and the user can verify
  // horizontal scrolling + dot pagination behavior.
  const [pinnedPosts, setPinnedPosts] = useState<SpoofPinnedPost[]>(
    INITIAL_PINNED_POSTS
  );

  // Heart-spam state. The Action bar's heart button calls `tapHeart`
  // below, which (a) increments the room counter, (b) pushes a new
  // floating ❤️ into `roomHearts` (FloatingReactionsOverlay animates
  // and removes it after the CSS sigma-room-heart animation), and
  // (c) awards Sigma points: +1 base per tap, +25 BONUS every 25th
  // heart (per the points playbook). In production these would be
  // POSTs to /api/streams/[id]/hearts and /api/points; here we just
  // simulate locally so the test fixture mirrors the real UX.
  const [heartTotal, setHeartTotal] = useState(1247);
  const [roomHearts, setRoomHearts] = useState<{ id: string; left: number }[]>(
    []
  );
  const [, setSigmaPoints] = useState(0);
  const tapHeart = () => {
    // Floating heart with random horizontal jitter.
    const id = `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const left = 35 + Math.random() * 30; // 35–65% across the room
    setRoomHearts((prev) => [...prev, { id, left }]);
    // Sigma-room-heart animation runs 2800ms; clean up after that.
    setTimeout(() => {
      setRoomHearts((prev) => prev.filter((h) => h.id !== id));
    }, 2800);
    // Counter + points (functional update so concurrent taps stay accurate).
    setHeartTotal((prev) => {
      const next = prev + 1;
      const award = next % 25 === 0 ? 26 : 1; // 1 base + 25 bonus on every 25th
      setSigmaPoints((p) => p + award);
      return next;
    });
  };

  // Build the host list with the signed-in user as the room creator,
  // then 3 fake co-hosts, then the audience.
  const me: MobileHost = {
    userId: currentUser.id,
    username: currentUser.username,
    displayName: currentUser.displayName,
    avatarUrl: currentUser.avatarUrl,
    isCreator: true,
    // REAL badges fetched server-side via getBadgesForUser() in
    // page.tsx — same source of truth as the rest of the app.
    // Includes the founder gold check + your uploaded Σ
    // founderBadgeUrl, plus any active org affiliations. Falls
    // back to empty array if not provided.
    badges: currentUserBadges ?? [],
  };
  const allHosts: MobileHost[] = [me, ...FAKE_COHOSTS, ...FAKE_AUDIENCE];

  // Raised-hand set drives the amber-glow PFP visual. Includes the
  // first audience member by default for demo purposes, plus the
  // signed-in user when they've toggled their own hand via ✋.
  const raisedHandUserIds = new Set<string>([FAKE_AUDIENCE[0].userId]);
  if (myHandRaised) raisedHandUserIds.add(currentUser.id);

  // Mock mic states — me + first co-host on, others off — so the
  // green/red mic glyph renders a mix of states in the speakers row.
  const hostMicByIdentity = new Map<string, boolean>([
    [me.username, true],
    [FAKE_COHOSTS[0].username, true],
    [FAKE_COHOSTS[1].username, false],
    [FAKE_COHOSTS[2].username, true],
  ]);

  // No-op handlers — taps don't have to do real work in the mockup.
  const noop = () => {};
  const noopAsync = async () => {};

  // ── REAL MIC TOGGLE ──────────────────────────────────────────
  // The test space used to pass `toggleMic={noopAsync}` (literal
  // no-op) because there's no LiveKit room to publish to in this
  // mockup. That meant the mic button visually flipped without
  // actually capturing audio. Replace with a real getUserMedia
  // request so the browser asks for mic permission and the user
  // can validate their hardware end-to-end. The captured
  // MediaStream is held in a ref so the next toggle can release
  // the tracks (mute the mic for real, not just visually).
  const [micOn, setMicOn] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  // Auto-dismiss the error toast after 6s.
  useEffect(() => {
    if (!micError) return;
    const t = setTimeout(() => setMicError(null), 6000);
    return () => clearTimeout(t);
  }, [micError]);
  const toggleMic = async () => {
    if (micOn) {
      // Currently capturing — stop every track and clear the
      // stream so the OS-level mic indicator turns off.
      const s = micStreamRef.current;
      if (s) {
        for (const t of s.getTracks()) t.stop();
        micStreamRef.current = null;
      }
      setMicOn(false);
      setMicError(null);
      return;
    }
    // Currently muted — ask the browser for mic access. This
    // surfaces the standard permission prompt the first time;
    // on subsequent toggles it resolves immediately (or rejects
    // immediately if the user previously denied).
    try {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setMicError(
          "This browser doesn't expose a microphone API. Try Chrome / Safari / Firefox on a device with a mic."
        );
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      micStreamRef.current = stream;
      setMicOn(true);
      setMicError(null);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      // eslint-disable-next-line no-console
      console.error("[test-audio] getUserMedia failed:", err);
      let msg = "Couldn't turn on the microphone.";
      if (e?.name === "NotAllowedError") {
        msg =
          "Microphone permission was blocked. Open the site settings in your browser (the lock icon next to the URL) and allow microphone access, then try again.";
      } else if (e?.name === "NotFoundError") {
        msg =
          "No microphone was found on this device. Plug one in (or grant access to a built-in mic) and try again.";
      } else if (e?.name === "NotReadableError") {
        msg =
          "Your microphone is in use by another app (FaceTime, Zoom, etc.). Close the other app and try again.";
      } else if (e?.message) {
        msg = `Couldn't turn on the microphone: ${e.message}`;
      }
      setMicError(msg);
    }
  };
  // Cleanup — release the mic stream when the page unmounts so we
  // don't leave the OS-level mic indicator on after navigating away.
  useEffect(() => {
    return () => {
      const s = micStreamRef.current;
      if (s) {
        for (const t of s.getTracks()) t.stop();
        micStreamRef.current = null;
      }
    };
  }, []);

  // ── TEMPORARY: Test Max Voice ────────────────────────────────
  // Plays a canned line through `speakText` (ElevenLabs primary,
  // browser-TTS fallback). Visible in the test space as a bright
  // fixed-position FAB so we can validate Max's voice without
  // needing a working mic. Rotating line index so the proxy's
  // in-memory MP3 cache doesn't always replay the same clip.
  const [maxSpeaking, setMaxSpeaking] = useState(false);
  const testLineIndexRef = useRef(0);
  const TEST_LINES = useMemo(
    () => [
      "Hey, this is Maxx. Voice check — coming through clean and clear.",
      "Maxx here. If you can hear me, the audio chain is wired up correctly.",
      "Testing one, two, three. Maxx AI online and on-mic.",
      "Hello from the co-host slot. Maxx, ready when you are.",
    ],
    []
  );
  const handleTestMaxVoice = () => {
    if (maxSpeaking) {
      cancelSpeech();
      setMaxSpeaking(false);
      return;
    }
    const line = TEST_LINES[testLineIndexRef.current % TEST_LINES.length];
    testLineIndexRef.current += 1;
    setMaxSpeaking(true);
    void speakText(line, {
      onStart: () => setMaxSpeaking(true),
      onEnd: () => setMaxSpeaking(false),
      onError: () => setMaxSpeaking(false),
    });
  };

  // Desktop modal mode — when the viewport is ≥ lg (1024px), wrap
  // MobileLiveLayout in the same centered phone-frame chrome that
  // DesktopLiveRoomModal uses (small X close button, dark backdrop,
  // 520x960 frame). Mobile renders MobileLiveLayout full-bleed exactly
  // as before. The hook updates on viewport changes (devtools resize).
  // Crucially, the test fixture's local data (signed-in user as host,
  // FAKE_COHOSTS, custom super chats, custom chat messages) renders
  // identically inside the desktop frame — we're not routing through
  // DesktopLiveRoomModal, just reusing its frame chrome.
  const isDesktop = useIsDesktop();
  // Ref to the desktop phone-frame div. Handed to PortalRootProvider
  // below so MobileLiveLayout's chat drawer (and any other overlay
  // rendered via createPortal + usePortalRoot) renders INSIDE the
  // frame instead of escaping to document.body. Without this, the
  // chat drawer breaks out and goes full-screen across the whole
  // browser window on desktop. Mirrors what DesktopLiveRoomModal
  // does for the /streams index modal.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();

  // Desktop-only affordances — Esc navigates back to /streams (parity
  // with the modal's Esc-to-close), and body scroll is locked so the
  // page behind the backdrop doesn't drift. Both no-op on mobile.
  useEffect(() => {
    if (!isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") router.push("/streams");
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isDesktop, router]);

  return (
    <>
      {/* ── DEBUG OVERLAYS (TEMPORARY) ─────────────────────────────
          These two pieces (Test Max Voice button + mic error toast)
          render as fixed-position overlays so they show up REGARDLESS
          of where the rest of the test-room chrome ends up — z-index
          is set to a deliberately huge value (z-[9999]) so nothing
          in MobileLiveLayout's own action bar can paint over them.
          Both are styled brighter than they would normally be (thick
          red border on the button, red border on the toast) so it's
          immediately obvious whether they painted or not — tone these
          down once the placement is confirmed visible. */}

      {/* Mic error toast — top-center, anchored to the viewport. */}
      {micError && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999] max-w-[92vw] sm:max-w-[480px] rounded-xl border-2 border-red-500 bg-amber-400/95 text-black text-[13px] px-4 py-2.5 leading-snug shadow-2xl font-semibold"
        >
          {micError}
        </div>
      )}

      {/* Test Max Voice button — bottom-right floating FAB.
          Bright red border + green fill + label so it stands out
          against any backdrop the test page renders. Sits clear of
          the bottom action bar and the iOS home indicator via
          env(safe-area-inset-bottom). Visible on every viewport. */}
      <button
        type="button"
        onClick={handleTestMaxVoice}
        aria-label={
          maxSpeaking
            ? "Stop Maxx's test voice line"
            : "Play a test voice line from Maxx"
        }
        title={
          maxSpeaking
            ? "Stop Maxx's test voice line"
            : "Play a test voice line from Maxx"
        }
        className={
          "fixed z-[9999] right-3 inline-flex items-center gap-2 h-11 px-3 rounded-full text-[13px] font-extrabold transition border-2 shadow-2xl backdrop-blur " +
          (maxSpeaking
            ? "border-red-500 bg-green-400/30 text-green-100"
            : "border-red-500 bg-black text-green-200 hover:bg-green-400/15")
        }
        style={{
          // Sit above the bottom ActionBar (~72px) + iOS safe-area.
          bottom: "calc(env(safe-area-inset-bottom, 0px) + 96px)",
          textShadow: "0 0 4px rgba(74, 222, 128, 0.55)",
          // Belt-and-braces: explicit outline so the button reads
          // even if the border somehow gets clipped.
          outline: "2px solid #ef4444",
          outlineOffset: "2px",
        }}
      >
        <MaxAvatar size={20} glow={maxSpeaking} />
        <span>{maxSpeaking ? "Stop Maxx" : "Test Maxx Voice"}</span>
        <span
          aria-hidden
          className="text-[9px] uppercase tracking-widest px-1.5 py-0.5 rounded-full border border-amber-300 text-amber-200 leading-none"
        >
          TEMP
        </span>
      </button>

      {/* Mobile-only: mock home-feed timeline rendered BEHIND the live
          room so the small peek gap above MobileLiveLayout's top bar
          shows real content (just like X Spaces). z-0 keeps it strictly
          below the live layout (z-30). Hidden on desktop because the
          modal backdrop covers the page entirely. */}
      {!isDesktop && <MockHomeTimeline />}

      {/* Desktop-only: dark backdrop covering everything behind the
          phone frame. */}
      {isDesktop && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm"
          aria-hidden
        />
      )}

      {/* Wrapper — flex-centered on desktop, `display: contents` on
          mobile (so this box is removed from layout entirely and
          MobileLiveLayout's `position: fixed` resolves to the viewport
          exactly as before, preserving the original mobile behavior). */}
      <div
        className={
          isDesktop
            ? "fixed inset-0 z-[120] flex items-center justify-center px-4 py-6 pointer-events-none"
            : "contents"
        }
      >
        {/* Phone frame — `display: contents` on mobile so it disappears
            from layout. On desktop, the inline `transform` + `contain`
            create a containing block for MobileLiveLayout's
            `position: fixed` descendants (chat drawer, ticker overlay,
            profile sheet) so they stay scoped inside the frame.
            The `frameRef` is handed to PortalRootProvider below so
            portaled overlays (the chat drawer specifically uses
            `createPortal` + `usePortalRoot`) render INSIDE this div
            instead of escaping to document.body. The CSS
            containing-block trick alone is not enough for portals
            because portals attach to a separate DOM node — they
            ignore CSS containment and render wherever the target
            element lives in the tree. */}
        <div
          ref={frameRef}
          className={
            isDesktop
              ? "relative w-full rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden pointer-events-auto"
              : "contents"
          }
          style={
            isDesktop
              ? {
                  maxWidth: 520,
                  height: "min(960px, 96vh)",
                  transform: "translateZ(0)",
                  contain: "layout style paint",
                  isolation: "isolate",
                  boxShadow:
                    "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
                }
              : undefined
          }
        >
          {/* Desktop close button — navigates to /streams (this is a
              standalone page, so "close" exits to the streams index;
              same destination Esc takes). Hidden on mobile where the
              page IS the live room. */}
          {isDesktop && (
            <Link
              href="/streams"
              aria-label="Close live room"
              className="absolute top-2 right-2 z-[140] h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
            >
              <X size={14} />
            </Link>
          )}

          {/* PortalRootProvider scopes any portaled overlays inside
              MobileLiveLayout (chat drawer, profile sheet, invite
              modal, etc.) to the frame div above. On desktop this
              is what keeps the chat drawer from breaking out of
              the centered phone modal and going full-screen. On
              mobile the frame is `display: contents` so the
              provider's rootRef points to a layout-less wrapper —
              portals still render INTO that DOM node, and since
              the node has no transform/contain, the drawer's
              `position: fixed` resolves to the viewport (correct
              mobile behavior). Same pattern DesktopLiveRoomModal
              uses for the /streams modal. */}
          <PortalRootProvider rootRef={frameRef}>
    <MobileLiveLayout
      // Stable key so the conditional close button being added /
      // removed on viewport change doesn't remount MobileLiveLayout
      // (which would reset all its internal state).
      key="test-audio-live-layout"
      // forceMobileChrome=true on desktop hides the 4-mode
      // ViewModeSelector and forces the icon-only 2-button toggle,
      // giving the modal frame the same chrome as mobile.
      forceMobileChrome={isDesktop}
      streamId="test-audio-space"
      title={title}
      onTitleChange={(next) => setTitle(next)}
      viewMode={viewMode}
      setViewMode={setViewMode}
      isCreator={true}
      // Effective "current host" — flips false after a Transfer
      // Host / Hand Off & Leave fires, hiding the menu items + the
      // End Space option for the original creator. The Stream's
      // permanent creator attribution (post + recording) is
      // unaffected by transfers.
      isCurrentHost={currentHostUserId === currentUser.id}
      isHost={true}
      currentUser={{
        id: currentUser.id,
        username: currentUser.username,
        displayName: currentUser.displayName,
      }}
      creator={me}
      coHosts={FAKE_COHOSTS}
      hosts={allHosts}
      // ── Max AI co-host wiring ──────────────────────────────────
      // The room's Host is the signed-in viewer (the real "Max"
      // account — `currentUser` / `me` above). Max AI is a SEPARATE
      // identity that joins as a co-host: MobileLiveLayout renders
      // a special `<MaxCoHostTile />` (glowing orb avatar, "Max AI"
      // label, gold check + Σ Delta badge inline) in the co-host
      // slot whenever `coPilotEnabled` is true. The tile is purely
      // presentational — Max AI is NOT in the `hosts` array, so
      // there's no risk of him being mistaken for a human host.
      // Tapping the tile fires `onOpenMaxCoPilotChat`; in this test
      // page we point it at the Test Max Voice handler so a tap on
      // Max's tile is yet another way to validate his voice end-
      // to-end (same speakText path as the floating debug button).
      coPilotEnabled={true}
      onOpenMaxCoPilotChat={handleTestMaxVoice}
      cameraTrackByIdentity={new Map()}
      hostMicByIdentity={hostMicByIdentity}
      raisedHandUserIds={raisedHandUserIds}
      listenerCount={FAKE_AUDIENCE.length}
      heartTotal={heartTotal}
      laughTotal={84}
      thumbsDownTotal={3}
      roomHearts={roomHearts}
      tapHeart={tapHeart}
      tapLaugh={noop}
      tapThumbsDown={noop}
      micOn={micOn}
      toggleMic={toggleMic}
      camOn={false}
      toggleCam={noopAsync}
      myRequestPending={false}
      toggleSpeakRequest={noopAsync}
      myHandRaised={myHandRaised}
      toggleHandRaise={toggleHandRaise}
      speakRequests={speakRequests}
      acceptSpeakRequest={acceptSpeakRequest}
      declineSpeakRequest={declineSpeakRequest}
      endSpace={noopAsync}
      busy={false}
      tradeToken={null}
      setTradeToken={noop}
      pinnedTickers={pinnedTickers}
      setPinnedTickers={setPinnedTickers}
      pinnedTickerAddresses={pinnedTickerAddresses}
      setPinnedTickerAddresses={setPinnedTickerAddresses}
      overlayTicker={overlayTicker}
      setOverlayTicker={setOverlayTicker}
      pinnedCollections={pinnedCollections}
      setPinnedCollections={setPinnedCollections}
      overlayCollection={overlayCollection}
      setOverlayCollection={setOverlayCollection}
      pinnedPresales={pinnedPresales}
      setPinnedPresales={setPinnedPresales}
      overlayPresale={overlayPresale}
      setOverlayPresale={setOverlayPresale}
      setPinnedPosts={setPinnedPosts}
      setPinnedSuperChats={setPinnedSuperChats}
      hostUsername={currentUser.username}
      hostReferralCode={`SIGMA-${currentUser.username.toUpperCase()}`}
      hostWalletAddress="DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
      hostEthereumAddress="0x742d35Cc6634C0532925a3b8D7389C8e9b2fA1F4"
      charityWalletAddress="9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
      hostIsVerified={true}
      hostBadges={[]}
      hostPoints={12500}
      incomingSuperChat={incomingSuperChat}
      onPinSuperChat={onPinSuperChat}
      onSuperChatCelebration={onSuperChatCelebration}
      incomingSpeakInvite={incomingSpeakInvite}
      onSendSpeakInvite={onSendSpeakInvite}
      onSendCohostInvite={onSendCohostInvite}
      onAcceptSpeakInvite={onAcceptSpeakInvite}
      onDeclineSpeakInvite={onDeclineSpeakInvite}
      // Transfer-host wiring — production fires a realtime event
      // scoped to every participant; the test fixture flips local
      // state. Both handlers leave Stream.creatorId untouched, so
      // the auto-generated "I went live" timeline post + the
      // recording stay attributed to the original creator forever.
      onTransferHost={(targetUserId) => {
        // eslint-disable-next-line no-console
        console.log(
          `[sigma] Transfer Host → ${targetUserId} (creator stays in room as co-host)`
        );
        setCurrentHostUserId(targetUserId);
      }}
      onHandOffAndLeave={(targetUserId) => {
        // eslint-disable-next-line no-console
        console.log(
          `[sigma] Hand Off & Leave → ${targetUserId} (creator exits room)`
        );
        setCurrentHostUserId(targetUserId);
        // In production this would also `router.push("/streams")` to
        // physically leave the room; the test fixture leaves the
        // page open so the design reviewer can see the new "Leave
        // Space" copy on the previous host's menu.
      }}
      spoof={{ ...SPOOF, pinnedPosts, pinnedSuperChats }}
    />
          </PortalRootProvider>
        </div>
      </div>
    </>
  );
}

/* ── Mock home timeline (renders behind the live room) ─────────────
 *  Static list of fake posts rendered at viewport edges with a
 *  z-index lower than MobileLiveLayout (z-30). The live room's
 *  fixed container starts ~44px below the safe-area, so this
 *  timeline shows in that peek strip — exactly like the X
 *  Spaces drawer that lets the home feed peek above the Space.
 *  Pure visual fixture: no scrolling, no taps wired up. */
function MockHomeTimeline() {
  const posts = MOCK_TIMELINE_POSTS;
  return (
    <div
      className="fixed inset-0 z-0 overflow-hidden bg-ink-900 pointer-events-none"
      aria-hidden
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="flex flex-col">
        {posts.map((p) => (
          <article
            key={p.id}
            className="px-4 py-3 border-b border-ink-600 flex gap-3 bg-ink-800/70"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={p.avatarUrl}
              alt={p.displayName}
              className="h-10 w-10 rounded-avatar object-cover bg-ink-700 shrink-0 ring-1 ring-white/15"
            />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] leading-tight">
                <span className="font-bold text-white truncate">
                  {p.displayName}
                </span>
                <span className="text-ink-200 truncate">@{p.username}</span>
                <span className="text-ink-300">·</span>
                <span className="text-ink-200 shrink-0">{p.relTime}</span>
              </div>
              <p className="mt-0.5 text-[14px] text-white leading-snug">
                {p.body}
              </p>
              <div className="mt-2 flex items-center gap-6 text-[11px] text-ink-200 tabular-nums">
                <span>💬 {p.replies}</span>
                <span>🔁 {p.reposts}</span>
                <span>♥ {p.likes}</span>
                <span>👁 {p.views}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

const MOCK_TIMELINE_POSTS: Array<{
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  relTime: string;
  body: string;
  replies: number;
  reposts: number;
  likes: number;
  views: string;
}> = [
  {
    id: "tl-1",
    username: "shippingdaily",
    displayName: "Maya",
    avatarUrl: "https://picsum.photos/seed/test-maya/120/120",
    relTime: "2m",
    body:
      "Sigma feels like the only place builders + collectors actually hang out 24/7. Spaces all day, hackathons all night.",
    replies: 18,
    reposts: 64,
    likes: 412,
    views: "12.4K",
  },
  {
    id: "tl-2",
    username: "junodelta",
    displayName: "Juno",
    avatarUrl: "https://picsum.photos/seed/test-juno/120/120",
    relTime: "11m",
    body:
      "Every founder I respect is on a Σ space at least once a week. The signal-to-noise here is unreal.",
    replies: 9,
    reposts: 41,
    likes: 287,
    views: "7.1K",
  },
  {
    id: "tl-3",
    username: "tobimakes",
    displayName: "Tobi",
    avatarUrl: "https://picsum.photos/seed/test-tobi/120/120",
    relTime: "34m",
    body:
      "Hot take: live audio + token-gated rooms is going to do for crypto what Discord did for gaming.",
    replies: 22,
    reposts: 73,
    likes: 540,
    views: "18.2K",
  },
  {
    id: "tl-4",
    username: "ariascout",
    displayName: "Aria",
    avatarUrl: "https://picsum.photos/seed/test-aria/120/120",
    relTime: "1h",
    body:
      "Just dropped my deck inside a Σ space and got 6 inbound calls in 20 minutes. Distribution > everything.",
    replies: 14,
    reposts: 52,
    likes: 360,
    views: "9.6K",
  },
  {
    id: "tl-5",
    username: "ashbuilds",
    displayName: "Ash",
    avatarUrl: "https://picsum.photos/seed/test-ash/120/120",
    relTime: "2h",
    body:
      "Going live tonight with a deep dive on the new affiliate split. Show up, ask hard questions, leave with answers.",
    replies: 7,
    reposts: 28,
    likes: 196,
    views: "5.4K",
  },
  {
    id: "tl-6",
    username: "ronanmint",
    displayName: "Ronan",
    avatarUrl: "https://picsum.photos/seed/test-ronan/120/120",
    relTime: "3h",
    body:
      "The longevity-mindset crowd on here is wild — 5am workouts, deep work blocks, cold plunges, all between Spaces.",
    replies: 11,
    reposts: 39,
    likes: 244,
    views: "6.8K",
  },
];

/* ── Viewport detection hook ────────────────────────────────────────
 * Matches Tailwind's `lg` breakpoint (1024px). Initial state is
 * `false` so SSR + initial-mount paint match mobile (no hydration
 * mismatch — the server can't know the viewport). After mount, the
 * effect reads the actual viewport and updates; subsequent resizes
 * are picked up via the `change` listener.
 *
 * One trade-off: on desktop, the very first paint will briefly show
 * the mobile layout before this effect runs and flips to desktop.
 * In practice that's a single frame and not visible. */
function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(min-width: 1024px)");
    setIsDesktop(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}
