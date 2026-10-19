// The Live Room v2 gating matrix.
//
// Every row is a control that the room gates, transcribed from the room's OWN
// source — the `predicate` string is the literal expression in the file/line
// named, and `grants` is what that expression evaluates to for each viewer
// role AS THE CODE STANDS. Nothing here is aspirational: where the founder
// rule and the implementation disagree, `intent` records the rule and
// `grants` records the behaviour, and the bench renders both.
//
// Read alongside the room's single source of viewer role:
//   NewLiveRoomPreview.tsx:829  →  const isHost = role === "host";
//   NewLiveRoomPreview.tsx:407  →  useState<"host" | "audience">(…)
// There is no co-host or speaker VIEWER role in the component, so a co-host
// and a speaker resolve to exactly the audience column.

export type BenchRole = "host" | "cohost" | "speaker" | "audience";

export const ROLE_LABEL: Record<BenchRole, string> = {
  host: "Host",
  cohost: "Co-host",
  speaker: "Speaker",
  audience: "Audience",
};

export interface GateRow {
  /** What the reviewer sees / clicks. */
  control: string;
  /** Where it renders. */
  surface: string;
  /** The literal gating expression, plus where it lives. */
  predicate: string;
  source: string;
  /** What the code actually grants, per role. */
  grants: Record<BenchRole, boolean>;
  /** Roles the founder rule / the source comment says SHOULD have it. */
  intent: BenchRole[];
  note?: string;
}

/** Host-only is the shape of nearly every gate: `isHost` / `isCreator` are
 *  both false for co-host, speaker and audience today. */
const HOST_ONLY: Record<BenchRole, boolean> = {
  host: true,
  cohost: false,
  speaker: false,
  audience: false,
};
const ALL_ROLES: Record<BenchRole, boolean> = {
  host: true,
  cohost: true,
  speaker: true,
  audience: true,
};

export const GATE_ROWS: GateRow[] = [
  // ── the five controls the founder rule names explicitly ──────────────
  {
    control: "Pin content (broadcast)",
    surface: "Video panel · content drawer",
    predicate: "canPin={isHost}  →  canBroadcast={canPin}",
    source: "NewLiveRoomPreview.tsx:1521 · ContentSlot.tsx:424, 557, 594",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
    note: "Pinning changes what EVERY viewer sees — the room's own comment calls it a broadcast control and says host/co-host.",
  },
  {
    control: "Fast Chat toggle (fullscreen video)",
    surface: "Fullscreen video overlay",
    predicate: "canToggleFastChat={isHost}",
    source: "NewLiveRoomPreview.tsx:1518 · ContentSlot.tsx:512",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Fast Chat toggle (chat drawer header)",
    surface: "Chat drawer",
    predicate: "{isHost && ( … )}",
    source: "ChatDrawer.tsx:262",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Link Token",
    surface: "Decks drawer → + menu",
    predicate:
      "canLinkToken={isHost}  ·  onLinkToken={isHost ? … : undefined}",
    source: "DecksDrawer.tsx:529, 1073 · NewLiveRoomPreview.tsx:1595",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
    note: "The item is REMOVED from the + menu (not disabled) when canLinkToken is false — Create Token / Pre-Sale / Prediction stay for everyone.",
  },
  {
    control: "⋯ → Advanced (content-mode layouts)",
    surface: "Top bar ⋯ menu",
    predicate: "{isHost && ( Advanced · Overlays )}",
    source: "LiveTopBar.tsx:1101",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
    note: 'Source comment: "broadcast controls … so HOST / CO-HOST ONLY. Audience members only ever see Host Info · Share Space · Leave Space."',
  },
  {
    control: "⋯ → Overlays (pick a branded Preset)",
    surface: "Top bar ⋯ menu",
    predicate: "{isHost && ( Advanced · Overlays )}",
    source: "LiveTopBar.tsx:1101",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
    note: "The four Preset slots read the SHARED localStorage store (useCustomOverlays) that a space's Advanced → Custom Overlays writes. The bench's Overlay Presets editor fills that same store — it never sets the active overlay itself, so this menu stays the only way to apply one.",
  },
  {
    control: "Branded overlay VISIBLE over the video",
    surface: "Video panel (Video mode only)",
    predicate: "{videoOverlayUrl && mode === 'video' && ( <img/> )}",
    source: "ContentSlot.tsx:435 · NewLiveRoomPreview.tsx:1473",
    grants: HOST_ONLY,
    intent: ["host", "cohost", "speaker", "audience"],
    note: "ContentSlot renders it for ANY role — but activeOverlayUrl is per-mount state set only from the host-gated ⋯ → Overlays, and there is no broadcast channel for it yet. So today a host's branded overlay is visible to the host alone. Under-shared, not over-granted: the rule is not violated, the feature is unfinished.",
  },
  {
    control: "⋯ → Max AI → Show Super Chats as Overlay",
    surface: "Top bar ⋯ menu → Max AI",
    predicate: "showMaxAiSection = isCreator && ( … )",
    source: "LiveTopBar.tsx:843, 1247 · NewLiveRoomPreview.tsx:1440",
    grants: HOST_ONLY,
    intent: ["host"],
    note: "The TOGGLE is host-only, but its value lives in localStorage ('sigma:showSuperChatsOverlay') and every mount hydrates from it — so once a host turns it on in this browser, the banner row below is on for every role too.",
  },
  {
    control: "Super Chat overlay banner typing over the video",
    surface: "Video panel",
    predicate: "showOverlayEnabled → setOverlaySuperChat(sc) → <SuperChatOverlay/>",
    source: "NewLiveRoomPreview.tsx:562 · ContentSlot.tsx:585",
    grants: ALL_ROLES,
    intent: ["host", "cohost", "speaker", "audience"],
    note: "Not role-gated at all: it fires off INCOMING content, so whoever has the localStorage toggle on sees it. Audience-facing by design, like Super Chats themselves.",
  },
  {
    control: "Card ⋯ → Overlay (put a card bubble on the video)",
    surface: "Content drawer → a pinned card's ⋯ sheet",
    predicate: "{canBroadcast && ( Overlay · Unpin )}  ←  canBroadcast={canPin}={isHost}",
    source: "ContentSlot.tsx:1070, 594 · NewLiveRoomPreview.tsx:1521",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
    note: "Send via DM stays for everyone, so the sheet never renders empty. The bubbles themselves (drag / minimize / close) are ungated once placed — but only a host can place one.",
  },
  {
    control: "Reactions overlay (floating hearts / emoji)",
    surface: "Video panel",
    predicate: "ungated — <ReactionsOverlay reactions={floatingEmojis} />",
    source: "NewLiveRoomPreview.tsx:1606",
    grants: ALL_ROLES,
    intent: ["host", "cohost", "speaker", "audience"],
  },

  // ── the rest of the room's gated surface ─────────────────────────────
  {
    control: "⋯ → Mute / Unmute all speakers",
    surface: "Top bar ⋯ menu",
    predicate: 'showMuteControls = isCreator && viewMode === "AUDIO"',
    source: "LiveTopBar.tsx:800",
    grants: HOST_ONLY,
    intent: ["host"],
    note: "isCreator = isHost && isCurrentHost — a handed-off ex-host loses it.",
  },
  {
    control: "⋯ → Max AI (Read Aloud · Overlay · Co-Pilot · Edit Lore)",
    surface: "Top bar ⋯ menu",
    predicate: "showMaxAiSection = isCreator && ( … )",
    source: "LiveTopBar.tsx:843, 1277, 1307",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "⋯ → Advertisements",
    surface: "Top bar ⋯ menu",
    predicate: "{isCreator && onManageAds && ( … )}",
    source: "LiveTopBar.tsx:1158 · NewLiveRoomPreview.tsx:1461",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "⋯ → Remove Token",
    surface: "Top bar ⋯ menu",
    predicate: "{isCreator && hasToken && onRemoveToken && ( … )}",
    source: "LiveTopBar.tsx:1071 · NewLiveRoomPreview.tsx:1455",
    grants: HOST_ONLY,
    intent: ["host"],
    note: "Only renders when a token is actually linked — invisible in the not-linked view for every role.",
  },
  {
    control: "End (top-right button)  /  ⋯ → Leave Space",
    surface: "Top bar, row 1 right edge / ⋯ menu",
    predicate: 'isCreator && endSpace ? <EndSpaceButton/> (two taps: charcoal → green → end) : "Leave Space"',
    source: "LiveTopBar.tsx EndSpaceButton",
    grants: ALL_ROLES,
    intent: ["host", "cohost", "speaker", "audience"],
    note: "Everyone has a way out, but only the host gets the destructive End: its own button at the top-right edge (founder 2026-10-19), armed by the first tap and fired by the second. Everyone else keeps Leave in the ⋯ menu.",
  },
  {
    control: "⋯ → Host Info · Share Space",
    surface: "Top bar ⋯ menu",
    predicate: "ungated",
    source: "LiveTopBar.tsx:1039 (menu body)",
    grants: ALL_ROLES,
    intent: ["host", "cohost", "speaker", "audience"],
  },
  {
    control: "Chat drawer → Requests tab",
    surface: "Chat drawer tab strip",
    predicate: '{ id: "requests", show: isHost }',
    source: "ChatDrawer.tsx:206 (+199 forces the tab back to Live)",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "Chat drawer → Stage Chat tab",
    surface: "Chat drawer tab strip",
    predicate: "show: canSeeStage  ←  canSeeStage={isHost}",
    source: "ChatDrawer.tsx:205 · NewLiveRoomPreview.tsx:1570",
    grants: HOST_ONLY,
    intent: ["host", "cohost", "speaker"],
    note: "Stage chat is the on-stage back-channel, so speakers arguably belong here — today only the host sees the tab.",
  },
  {
    control: "Stage chat — post a message",
    surface: "Chat drawer → Stage Chat",
    predicate: "canPost={isHost}",
    source: "ChatDrawer.tsx:379",
    grants: HOST_ONLY,
    intent: ["host", "cohost", "speaker"],
  },
  {
    control: "Decks moderation",
    surface: "Decks drawer",
    predicate: "canModerate={isHost}",
    source: "DecksDrawer.tsx:666",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Mic button = Mute / Unmute",
    surface: "Bottom action bar",
    predicate: "micOnClick = isHost ? toggleMic : toggleSpeakRequest",
    source: "LiveActionBar.tsx:156, 170, 253, 270",
    grants: HOST_ONLY,
    intent: ["host", "cohost", "speaker"],
    note: 'Non-hosts get "Request to Speak" instead — an on-stage speaker should be muting themselves, not requesting.',
  },
  {
    control: "Plus menu → hand-raise control",
    surface: "Bottom action bar → +",
    predicate: "showHandRaise={isHost}",
    source: "LiveActionBar.tsx:335",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "Invite a listener to the stage",
    surface: "Speaker grid — tap an audience avatar",
    predicate: "if (!isHost) return;",
    source: "NewLiveRoomPreview.tsx:1552",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Change content mode (host video-lock)",
    surface: "⋯ → Advanced → Video / Chart / …",
    predicate: 'if (!isHost && contentMode === "video") return;',
    source: "NewLiveRoomPreview.tsx:1201",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Host Info → Transfer Host / Hand Off & Leave",
    surface: "Host Info modal",
    predicate: "isCurrentHost={isHost && isCurrentHost}",
    source: "NewLiveRoomPreview.tsx:1741",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "Max AI chat → Pin",
    surface: "Max AI chat modal",
    predicate: "canPin={isHost || speakerIds.has(currentUserId)}",
    source: "NewLiveRoomPreview.tsx:1767",
    grants: HOST_ONLY,
    intent: ["host", "cohost", "speaker"],
    note: "The ONLY predicate in the room that admits a non-host — it keys off being ON STAGE (speakerIds), not off a viewer role. On this bench the viewer is never on stage (the seeded stage is DEMO_MODE-gated), so it evaluates host-only here.",
  },
  {
    control: "Super Chat (Σ) · emoji · heart · Chat · Decks · Create Clip",
    surface: "Bottom action bar",
    predicate: "ungated",
    source: "LiveActionBar.tsx:296, 325, 345",
    grants: ALL_ROLES,
    intent: ["host", "cohost", "speaker", "audience"],
    note: "Money + reactions are audience-facing by design — every role gets these.",
  },
];

/** Rows where the founder rule / source comment grants a role something the
 *  implementation withholds. Drives the bench's finding panel. */
export function unmetIntent(role: BenchRole): GateRow[] {
  return GATE_ROWS.filter((r) => r.intent.includes(role) && !r.grants[role]);
}
