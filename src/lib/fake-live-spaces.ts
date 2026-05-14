// DEV-ONLY: Placeholder live-space data shared between the /streams
// page and the /api/streams/live endpoint, so the Live drawer link,
// the bottom-nav Live tab, and the /feed Live tab all show the same
// content while we preview cue-card layouts on mobile.
//
// Remove this entire file (and its imports + the picsum.photos entry
// in next.config.ts) before shipping. Search for "FAKE_LIVE_SPACES".

export interface FakeLiveSpace {
  id: string;
  title: string;
  mode: "AUDIO" | "VIDEO";
  backgroundUrl: string | null;
  startedAt: string;
  creator: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
  };
  hosts: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
  }[];
  listenerCount: number;
  audienceSample: {
    id: string;
    username: string;
    avatarUrl: string;
  }[];
  /** Set when the host enabled "Enable Co-Pilot (Max AI)" at create
   *  time. When true, Max joins as a co-host (see <MaxCoHostTile />). */
  coPilotEnabled?: boolean;
  /** Free-form context blurb the host seeded for Max in this space. */
  coPilotContext?: string | null;
}

export const FAKE_LIVE_SPACES: FakeLiveSpace[] = [
  {
    id: "__fake_custom_graphic__",
    title: "$SIGMA Token Launch — live commentary + Q&A",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/sigma-launch-graphic/1200/675",
    startedAt: "2026-04-30T04:30:00.000Z",
    creator: {
      id: "__fake_user_founder__",
      username: "0xfounder",
      displayName: "Founder",
      avatarUrl: "https://picsum.photos/seed/founder-avatar/200/200",
    },
    hosts: [],
    listenerCount: 1247,
    audienceSample: [
      { id: "f1", username: "alice", avatarUrl: "https://picsum.photos/seed/aud-alice/100/100" },
      { id: "f2", username: "bob",   avatarUrl: "https://picsum.photos/seed/aud-bob/100/100" },
      { id: "f3", username: "carla", avatarUrl: "https://picsum.photos/seed/aud-carla/100/100" },
      { id: "f4", username: "dan",   avatarUrl: "https://picsum.photos/seed/aud-dan/100/100" },
      { id: "f5", username: "eve",   avatarUrl: "https://picsum.photos/seed/aud-eve/100/100" },
    ],
    // Demo: this space ships with Max AI Co-Pilot turned on so design
    // review (and the desktop modal) renders the special <MaxCoHostTile />
    // at the top of the audience grid. Other fake spaces stay off so we
    // can A/B compare the with/without states from /streams.
    coPilotEnabled: true,
    coPilotContext:
      "We're walking the audience through the $SIGMA token launch — focus on tokenomics, the bonding curve mechanics, and listener Q&A. Avoid giving direct price predictions.",
  },
  {
    id: "__fake_camera_on__",
    title: "Building in public — live coding session",
    mode: "VIDEO",
    backgroundUrl: "https://picsum.photos/seed/sigma-coder-cam/1200/675",
    startedAt: "2026-04-30T05:10:00.000Z",
    creator: {
      id: "__fake_user_maya__",
      username: "shippingdaily",
      displayName: "Maya",
      avatarUrl: "https://picsum.photos/seed/maya-avatar/200/200",
    },
    hosts: [],
    listenerCount: 312,
    audienceSample: [
      { id: "g1", username: "mira",   avatarUrl: "https://picsum.photos/seed/aud-mira/100/100" },
      { id: "g2", username: "jasper", avatarUrl: "https://picsum.photos/seed/aud-jasper/100/100" },
      { id: "g3", username: "rune",   avatarUrl: "https://picsum.photos/seed/aud-rune/100/100" },
      { id: "g4", username: "ines",   avatarUrl: "https://picsum.photos/seed/aud-ines/100/100" },
    ],
  },
  {
    id: "__fake_audio_only__",
    title: "Late night founder therapy — vibes only",
    mode: "AUDIO",
    backgroundUrl: null,
    startedAt: "2026-04-30T03:45:00.000Z",
    creator: {
      id: "__fake_user_sam__",
      username: "nightcap",
      displayName: "Sam",
      avatarUrl: "https://picsum.photos/seed/sam-avatar/200/200",
    },
    hosts: [],
    listenerCount: 47,
    audienceSample: [
      { id: "h1", username: "leo",  avatarUrl: "https://picsum.photos/seed/aud-leo/100/100" },
      { id: "h2", username: "tina", avatarUrl: "https://picsum.photos/seed/aud-tina/100/100" },
    ],
  },
  {
    id: "__fake_alpha_chat__",
    title: "Memecoin alpha + on-chain flows — real-time chat",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/alpha-charts/1200/675",
    startedAt: "2026-04-30T04:55:00.000Z",
    creator: {
      id: "__fake_user_juno__",
      username: "junodelta",
      displayName: "Juno",
      avatarUrl: "https://picsum.photos/seed/juno-avatar/200/200",
    },
    hosts: [],
    listenerCount: 893,
    audienceSample: [
      { id: "i1", username: "hex",    avatarUrl: "https://picsum.photos/seed/aud-hex/100/100" },
      { id: "i2", username: "ronan",  avatarUrl: "https://picsum.photos/seed/aud-ronan/100/100" },
      { id: "i3", username: "vee",    avatarUrl: "https://picsum.photos/seed/aud-vee/100/100" },
      { id: "i4", username: "sora",   avatarUrl: "https://picsum.photos/seed/aud-sora/100/100" },
      { id: "i5", username: "kyo",    avatarUrl: "https://picsum.photos/seed/aud-kyo/100/100" },
    ],
  },
  {
    id: "__fake_pitch_practice__",
    title: "Pitch practice w/ a16z scout — open mic",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/pitch-practice/1200/675",
    startedAt: "2026-04-30T05:25:00.000Z",
    creator: {
      id: "__fake_user_aria__",
      username: "ariascout",
      displayName: "Aria",
      avatarUrl: "https://picsum.photos/seed/aria-avatar/200/200",
    },
    hosts: [],
    listenerCount: 156,
    audienceSample: [
      { id: "j1", username: "milo",   avatarUrl: "https://picsum.photos/seed/aud-milo/100/100" },
      { id: "j2", username: "ellis",  avatarUrl: "https://picsum.photos/seed/aud-ellis/100/100" },
      { id: "j3", username: "noor",   avatarUrl: "https://picsum.photos/seed/aud-noor/100/100" },
      { id: "j4", username: "kade",   avatarUrl: "https://picsum.photos/seed/aud-kade/100/100" },
    ],
  },
  {
    id: "__fake_music_vibes__",
    title: "Lo-fi DJ set — coding background music",
    mode: "AUDIO",
    backgroundUrl: "https://picsum.photos/seed/lofi-dj-set/1200/675",
    startedAt: "2026-04-30T01:15:00.000Z",
    creator: {
      id: "__fake_user_kira__",
      username: "kirawave",
      displayName: "Kira",
      avatarUrl: "https://picsum.photos/seed/kira-avatar/200/200",
    },
    hosts: [],
    listenerCount: 624,
    audienceSample: [
      { id: "k1", username: "remy",  avatarUrl: "https://picsum.photos/seed/aud-remy/100/100" },
      { id: "k2", username: "echo",  avatarUrl: "https://picsum.photos/seed/aud-echo/100/100" },
      { id: "k3", username: "lior",  avatarUrl: "https://picsum.photos/seed/aud-lior/100/100" },
      { id: "k4", username: "wren",  avatarUrl: "https://picsum.photos/seed/aud-wren/100/100" },
      { id: "k5", username: "tobi",  avatarUrl: "https://picsum.photos/seed/aud-tobi/100/100" },
    ],
  },
  {
    id: "__fake_dev_panel__",
    title: "Solana dev panel — devnet → mainnet checklist",
    mode: "VIDEO",
    backgroundUrl: "https://picsum.photos/seed/solana-dev-panel/1200/675",
    startedAt: "2026-04-30T05:40:00.000Z",
    creator: {
      id: "__fake_user_ash__",
      username: "ashbuilds",
      displayName: "Ash",
      avatarUrl: "https://picsum.photos/seed/ash-avatar/200/200",
    },
    hosts: [],
    listenerCount: 408,
    audienceSample: [
      { id: "l1", username: "ana",   avatarUrl: "https://picsum.photos/seed/aud-ana/100/100" },
      { id: "l2", username: "luca",  avatarUrl: "https://picsum.photos/seed/aud-luca/100/100" },
      { id: "l3", username: "saki",  avatarUrl: "https://picsum.photos/seed/aud-saki/100/100" },
    ],
  },
];
