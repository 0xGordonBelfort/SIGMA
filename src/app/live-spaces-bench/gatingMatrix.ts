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
//   NewLiveRoomPreview.tsx:746  →  const isHost = role === "host";
//   NewLiveRoomPreview.tsx:347  →  useState<"host" | "audience">(…)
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
    source: "NewLiveRoomPreview.tsx:1438 · ContentSlot.tsx:424, 557, 594",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
    note: "Pinning changes what EVERY viewer sees — the room's own comment calls it a broadcast control and says host/co-host.",
  },
  {
    control: "Fast Chat toggle (fullscreen video)",
    surface: "Fullscreen video overlay",
    predicate: "canToggleFastChat={isHost}",
    source: "NewLiveRoomPreview.tsx:1435 · ContentSlot.tsx:512",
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
    source: "DecksDrawer.tsx:529, 1073 · NewLiveRoomPreview.tsx:1509",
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
    control: "⋯ → Overlays",
    surface: "Top bar ⋯ menu",
    predicate: "{isHost && ( Advanced · Overlays )}",
    source: "LiveTopBar.tsx:1101",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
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
    source: "LiveTopBar.tsx:1158 · NewLiveRoomPreview.tsx:1379",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "⋯ → Remove Token",
    surface: "Top bar ⋯ menu",
    predicate: "{isCreator && hasToken && onRemoveToken && ( … )}",
    source: "LiveTopBar.tsx:1071 · NewLiveRoomPreview.tsx:1372",
    grants: HOST_ONLY,
    intent: ["host"],
    note: "Only renders when a token is actually linked — invisible in the not-linked view for every role.",
  },
  {
    control: "⋯ → End Space  /  Leave Space",
    surface: "Top bar ⋯ menu",
    predicate: 'isCreator ? "End Space" : "Leave Space"',
    source: "LiveTopBar.tsx:1428",
    grants: ALL_ROLES,
    intent: ["host", "cohost", "speaker", "audience"],
    note: "Present for everyone, but only the host gets the destructive End Space; everyone else gets Leave.",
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
    source: "ChatDrawer.tsx:205 · NewLiveRoomPreview.tsx:1487",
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
    source: "NewLiveRoomPreview.tsx:1469",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Change content mode (host video-lock)",
    surface: "⋯ → Advanced → Video / Chart / …",
    predicate: 'if (!isHost && contentMode === "video") return;',
    source: "NewLiveRoomPreview.tsx:1118",
    grants: HOST_ONLY,
    intent: ["host", "cohost"],
  },
  {
    control: "Host Info → Transfer Host / Hand Off & Leave",
    surface: "Host Info modal",
    predicate: "isCurrentHost={isHost && isCurrentHost}",
    source: "NewLiveRoomPreview.tsx:1658",
    grants: HOST_ONLY,
    intent: ["host"],
  },
  {
    control: "Max AI chat → Pin",
    surface: "Max AI chat modal",
    predicate: "canPin={isHost || speakerIds.has(currentUserId)}",
    source: "NewLiveRoomPreview.tsx:1684",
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
