"use client";

// Visual "WHERE IT APPEARS" preview for the Cue Card Review tool.
//
// Instead of a text-only description, each variant is rendered CRISP inside a
// faint, low-opacity wireframe of its REAL surrounding surface — the For You
// timeline column, the Sigma Terminal board, the Diamond Marketplace grid, the
// 520px Docking Station column, or the Live Room shell (video board + speaker
// row + content drawer + chat). The live card keeps full fidelity; only the
// surrounding chrome is faint skeleton, so the reviewer instantly sees exactly
// where the card lives without losing any detail of the card itself.
//
// Surface selection is a per-id map with a category fallback (below). All
// chrome is pure decoration (pointer-events-none) — the only interactive node
// is the live card passed as `children`.

import type { CSSProperties, ReactNode } from "react";

import { NewLiveRoomPreview } from "@/components/liveroom/NewLiveRoomPreview";
import type { ReviewCategory } from "@/lib/cuecards/reviewCardBaseSpecs";

type Surface =
  | "feed"
  | "clips"
  | "grid"
  | "rail"
  | "board"
  | "market"
  | "dock"
  | "streams"
  | "portfolio"
  | "neutral"
  | "liveroom";

// ── per-variant surface map (grep-verified real mount sites) ──────────────
const SURFACE_BY_ID: Record<string, Surface> = {
  // Timeline — For You / profile feed column
  "presale-timeline-embed": "grid",
  "live-space-card": "feed",
  "post-embed-token": "feed",
  "post-embed-market": "feed",
  "discovery-token-bubble": "feed",
  "discovery-market-bubble": "feed",
  "gated-content-wall": "feed",
  "live-space-overlay-ended": "feed",
  "live-space-overlay-scheduled": "feed",
  "live-card-wrapper": "feed",
  "liquidity-repost-card": "feed",
  "mobile-feed-card": "feed",
  "postcard-base": "feed",
  "postcard-quoted-embed": "feed",
  "postcard-presale-qcard": "feed",
  "clip-thumb-card": "clips",
  // Timeline — cue-card grids
  "creator-token-cue-card": "grid",
  "presale-cue-card": "grid",
  "prediction-market-cue-card": "grid",
  // Timeline — trending rail
  "trending-rail-card": "rail",
  // Timeline — Terminal board / pools list
  "terminal-token-row-board": "board",
  "pool-engagement-row": "board",
  // Timeline — dock
  "terminal-token-row-dense": "dock",

  // Marketplace
  "diamond-bundle-card": "market",
  "trending-diamond-card": "rail",
  "diamond-profile-card": "neutral",
  "auction-card": "market",
  "loot-box-card": "market",
  "collection-card": "market",
  "minting-cue-card": "market",
  "trending-cue-card": "rail",

  // Launchpad — grids / lists
  "creator-token-card": "grid",
  "creator-token-card-dense": "grid",
  "live-prediction-card-dense": "grid",
  "launch-cue-card": "grid",
  "live-prediction-card": "grid",
  "tv2-profile-hover-card": "neutral",
  "dock-token-semi-view": "dock",

  // Streams
  "live-card": "streams",
  "clip-card": "streams",
  "replay-card": "streams",

  // Portfolio
  "collectible-card": "portfolio",

  // Other
  "bounty-card": "neutral",
  "kpi-cue-card": "neutral",

  // Live Room — all 29 variants route to the real-room backdrop; the exact
  // per-variant slot (region + %coords) lives in LIVEROOM_SLOTS below.
  "content-slot-chart": "liveroom",
  "content-slot-streamer": "liveroom",
  "ad-player-overlay": "liveroom",
  "pinned-overlay-bubble": "liveroom",
  "agent-pinned-bubble": "liveroom",
  "superchat-slide-in": "liveroom",
  "superchat-celebration": "liveroom",
  "reactions-overlay": "liveroom",
  "topbar-reward-fx": "liveroom",
  "minimized-bubble": "liveroom",
  "clip-rec-bubble": "liveroom",
  "pinned-token-card": "liveroom",
  "decks-token-card": "liveroom",
  "pinned-bubble-presale": "liveroom",
  "pinned-bubble-pool": "liveroom",
  "pinned-bubble-market": "liveroom",
  "pinned-bubble-post": "liveroom",
  "superchat-card": "liveroom",
  "chart-pin-card": "liveroom",
  "decks-dex-row": "liveroom",
  "decks-prediction-card": "liveroom",
  "decks-pool-card": "liveroom",
  "decks-nft-card": "liveroom",
  "token-intel-callouts": "liveroom",
  "speaker-tile": "liveroom",
  "max-cohost-tile": "liveroom",
  "live-chat-row": "liveroom",
  "stage-max-chat": "liveroom",
  "requests-tab": "liveroom",
};

const CATEGORY_FALLBACK: Record<ReviewCategory, Surface> = {
  Timeline: "feed",
  Marketplace: "market",
  Launchpad: "grid",
  Streams: "streams",
  LiveRoom: "liveroom",
  Portfolio: "portfolio",
  Other: "neutral",
};

function surfaceFor(id: string, category: ReviewCategory): Surface {
  return SURFACE_BY_ID[id] ?? CATEGORY_FALLBACK[category];
}

// ── faint skeleton atoms (pure decoration) ────────────────────────────────
const SK = "bg-white/[0.07]";

function Line({ w = "w-full", h = "h-2.5" }: { w?: string; h?: string }) {
  return <div className={`${SK} ${w} ${h} rounded-full`} />;
}
function Dot({ s = "h-8 w-8" }: { s?: string }) {
  return <div className={`${SK} ${s} rounded-full`} />;
}
function Block({ className = "" }: { className?: string }) {
  return <div className={`${SK} rounded-lg ${className}`} />;
}
function Faint({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`pointer-events-none select-none opacity-80 ${className}`}>{children}</div>
  );
}

function SkPost({ media = false }: { media?: boolean }) {
  return (
    <div className="w-full rounded-2xl border border-white/10 p-3">
      <div className="flex items-center gap-2">
        <Dot />
        <div className="flex-1 space-y-1.5">
          <Line w="w-24" h="h-2" />
          <Line w="w-16" h="h-1.5" />
        </div>
      </div>
      <div className="mt-2 space-y-1.5">
        <Line />
        <Line w="w-4/5" />
      </div>
      {media ? <Block className="mt-2 h-24 w-full" /> : null}
    </div>
  );
}
function SkTile() {
  return (
    <div className="w-[180px]">
      <Block className="aspect-square w-full" />
      <div className="mt-2 space-y-1.5">
        <Line w="w-3/4" />
        <Line w="w-1/2" />
      </div>
    </div>
  );
}
function SkWide() {
  return (
    <div className="w-full max-w-[260px]">
      <Block className="aspect-video w-full" />
      <div className="mt-2 space-y-1.5">
        <Line w="w-3/4" />
        <Line w="w-1/2" />
      </div>
    </div>
  );
}
function SkRailTile() {
  return (
    <div className="w-[180px] shrink-0">
      <Block className="h-28 w-full" />
      <div className="mt-1.5 space-y-1">
        <Line w="w-2/3" />
      </div>
    </div>
  );
}
function SkRow() {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-white/10 p-2">
      <Block className="h-11 w-11 shrink-0" />
      <div className="flex-1 space-y-1.5">
        <Line w="w-2/3" />
        <Line w="w-1/2" />
      </div>
    </div>
  );
}
// ── the live-card slot: crisp card + emerald highlight + "appears here" tag ─
function Slot({
  children,
  tag,
  className = "",
}: {
  children: ReactNode;
  tag: string;
  className?: string;
}) {
  return (
    <div className={`relative z-10 ${className}`}>
      <div className="pointer-events-none absolute -inset-1.5 z-0 rounded-2xl ring-2 ring-emerald-400/60" />
      <span className="pointer-events-none absolute -top-2.5 left-2 z-20 rounded-full bg-emerald-400 px-2 py-[3px] text-[9px] font-black uppercase leading-none tracking-wider text-black shadow-lg">
        ▸ {tag}
      </span>
      <div className="relative z-10">{children}</div>
    </div>
  );
}

// ── surface renderers ─────────────────────────────────────────────────────
function FeedSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full justify-center gap-3 overflow-hidden px-3 py-3">
      <Faint className="hidden w-11 shrink-0 flex-col items-center gap-2.5 pt-2 lg:flex">
        {Array.from({ length: 6 }).map((_, i) => (
          <Dot key={i} s="h-6 w-6" />
        ))}
      </Faint>
      <div className="flex w-full max-w-[600px] flex-col justify-center gap-3 overflow-hidden">
        <Faint>
          <SkPost media />
        </Faint>
        <Slot tag="in the timeline feed" className="flex justify-center">
          {children}
        </Slot>
        <Faint>
          <SkPost />
        </Faint>
      </div>
      <Faint className="hidden w-40 shrink-0 flex-col gap-2 pt-2 xl:flex">
        <Block className="h-28 w-full" />
        <Block className="h-16 w-full" />
      </Faint>
    </div>
  );
}

function ClipsSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-4">
      <Faint className="mb-3 flex items-center gap-2">
        <Line w="w-16" h="h-3" />
        <Line w="w-14" h="h-3" />
        <Line w="w-12" h="h-3" />
      </Faint>
      <div className="grid flex-1 grid-cols-3 place-items-center content-center gap-3">
        <Faint>
          <div className="w-[150px]">
            <Block className="aspect-[3/4] w-full" />
          </div>
        </Faint>
        <Slot tag="a tile in the Clips grid">{children}</Slot>
        <Faint>
          <div className="w-[150px]">
            <Block className="aspect-[3/4] w-full" />
          </div>
        </Faint>
      </div>
    </div>
  );
}

function GridSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-4">
      <Faint className="mb-3 flex items-center gap-3">
        <Line w="w-20" h="h-3" />
        <Line w="w-16" h="h-3" />
        <Line w="w-16" h="h-3" />
        <div className="ml-auto">
          <Line w="w-24" h="h-6" />
        </div>
      </Faint>
      <div className="grid flex-1 grid-cols-3 place-items-center content-center gap-3">
        <Faint>
          <SkTile />
        </Faint>
        <Slot tag="one tile in the grid" className="flex justify-center">
          {children}
        </Slot>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
      </div>
    </div>
  );
}

function RailSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col justify-center overflow-hidden p-4">
      <Faint className="mb-2 flex items-center gap-2 px-1">
        <div className="h-3 w-3 rounded-full bg-amber-400/40" />
        <Line w="w-28" h="h-3" />
      </Faint>
      <div className="flex items-center gap-3 overflow-hidden">
        <Faint>
          <SkRailTile />
        </Faint>
        <Slot tag="a tile in the trending rail">{children}</Slot>
        <Faint>
          <SkRailTile />
        </Faint>
        <Faint className="hidden md:block">
          <SkRailTile />
        </Faint>
      </div>
    </div>
  );
}

function BoardSurface({ children, slotWidth }: { children: ReactNode; slotWidth: number }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-4">
      <Faint className="mb-3 flex items-center gap-2">
        <Line w="w-24" h="h-4" />
        <div className="ml-auto flex gap-2">
          <Line w="w-16" h="h-6" />
          <Line w="w-16" h="h-6" />
        </div>
      </Faint>
      <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
        <div className="flex shrink-0 flex-col gap-2" style={{ width: slotWidth + 24 }}>
          <Slot tag="a row in the DEX board" className="w-full">
            {children}
          </Slot>
          <Faint className="space-y-2">
            <SkRow />
            <SkRow />
          </Faint>
        </div>
        <Faint className="hidden flex-1 flex-col gap-2 sm:flex">
          <SkRow />
          <SkRow />
          <SkRow />
          <SkRow />
        </Faint>
      </div>
    </div>
  );
}

function MarketSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-4">
      <Faint className="mb-3 flex items-center gap-2">
        <div className="rounded-full bg-white/[0.08] px-4 py-1.5">
          <Line w="w-14" h="h-2" />
        </div>
        <div className="rounded-full bg-white/[0.04] px-4 py-1.5">
          <Line w="w-12" h="h-2" />
        </div>
        <div className="rounded-full bg-white/[0.04] px-4 py-1.5">
          <Line w="w-12" h="h-2" />
        </div>
        <div className="rounded-full bg-white/[0.04] px-4 py-1.5">
          <Line w="w-12" h="h-2" />
        </div>
      </Faint>
      <div className="grid flex-1 grid-cols-3 place-items-center content-center gap-3">
        <Faint>
          <SkTile />
        </Faint>
        <Slot tag="a tile in the marketplace grid" className="flex justify-center">
          {children}
        </Slot>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
      </div>
    </div>
  );
}

function DockSurface({ children, slotWidth }: { children: ReactNode; slotWidth: number }) {
  const dockW = Math.min(Math.max(slotWidth + 28, 260), 380);
  return (
    <div className="flex h-full w-full gap-3 overflow-hidden p-4">
      <Faint className="flex min-w-0 flex-1 flex-col gap-3">
        <SkPost media />
        <SkPost />
      </Faint>
      <div
        className="flex shrink-0 flex-col rounded-2xl border border-white/10 bg-white/[0.02] p-2"
        style={{ width: dockW }}
      >
        <Faint className="mb-2 flex items-center gap-2 px-1">
          <div className="h-4 w-4 rounded bg-white/10" />
          <Line w="w-20" h="h-2.5" />
          <div className="ml-auto h-4 w-4 rounded bg-white/10" />
        </Faint>
        <Slot tag="a module in the 520px dock" className="w-full">
          {children}
        </Slot>
        <Faint className="mt-3 space-y-2">
          <SkRow />
          <SkRow />
        </Faint>
      </div>
    </div>
  );
}

function StreamsSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-4">
      <Faint className="mb-3 flex items-center gap-2">
        <Line w="w-24" h="h-4" />
        <div className="ml-auto">
          <Line w="w-20" h="h-6" />
        </div>
      </Faint>
      <div className="grid flex-1 grid-cols-2 place-items-center content-center gap-4">
        <Slot tag="a card on the /streams grid">{children}</Slot>
        <Faint>
          <SkWide />
        </Faint>
        <Faint>
          <SkWide />
        </Faint>
        <Faint>
          <SkWide />
        </Faint>
      </div>
    </div>
  );
}

function PortfolioSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-4">
      <Faint>
        <Block className="h-16 w-full" />
      </Faint>
      <Faint className="my-3 grid grid-cols-4 gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Block key={i} className="h-11 w-full" />
        ))}
      </Faint>
      <Faint className="mb-2 flex gap-2">
        <Line w="w-16" h="h-3" />
        <Line w="w-16" h="h-3" />
      </Faint>
      <div className="grid flex-1 grid-cols-3 place-items-center content-center gap-3">
        <Slot tag="a holding in the portfolio grid">{children}</Slot>
        <Faint>
          <SkTile />
        </Faint>
        <Faint>
          <SkTile />
        </Faint>
      </div>
    </div>
  );
}

function NeutralSurface({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden p-6">
      <div className="pointer-events-none absolute inset-4 rounded-2xl border border-dashed border-white/10" />
      <span className="pointer-events-none absolute left-4 top-3 text-[10px] uppercase tracking-widest text-white/25">
        standalone · floating overlay
      </span>
      <Slot tag="shown standalone">{children}</Slot>
    </div>
  );
}

// ── Live Room v2 — the REAL room as the backdrop ───────────────────────────
// The Live Room preview is NOT a hand-drawn skeleton (the old one had the wrong
// orientation entirely). It MOUNTS the real production room — NewLiveRoomPreview
// (embedded + paused) — faded behind the stage, and overlays the crisp reviewed
// bubble at its exact production slot. The real room is a PORTRAIT 520x880 phone
// frame (top bar -> video board -> speaker grid -> bottom action bar; drawers
// pull DOWN over the board or slide UP over the speakers — there is no right
// drawer). Scaled to the 560px stage it lands at a 331x560 footprint. Every slot
// coordinate below is a % of that room rectangle (scale-invariant), sourced from
// a full layout audit of the room source.

const ROOM_W = 520;
const ROOM_H = 880;
const STAGE_H = 560;
const ROOM_SCALE = STAGE_H / ROOM_H; // 0.636 — height is the binding constraint
const FOOT_W = Math.round(ROOM_W * ROOM_SCALE); // 331

type LrRegion =
  | "top-bar"
  | "stage-board"
  | "over-board"
  | "speaker-grid"
  | "content-drawer"
  | "dex-drawer"
  | "chat"
  | "requests"
  | "whole-room"
  | "app-corner";

type LrSlot = {
  region: LrRegion;
  anchor: "centroid" | "top-left" | "right";
  /** position as % of the room rectangle (0,0 = frame top-left) */
  L?: number;
  T: number;
  R?: number;
  /** width as % of the room rect — enables fit-scaling of wide cards */
  W?: number;
  /** paint the charcoal drawer scrim so it reads as "inside a drawer" */
  scrim?: "board" | "bottom";
  /** rendered OUTSIDE the room frame (controller-level app chrome) */
  offRoom?: boolean;
  note?: string;
};

// Every one of the 29 Live Room variants -> its exact production slot.
const LIVEROOM_SLOTS: Record<string, LrSlot> = {
  "content-slot-chart": { region: "stage-board", anchor: "top-left", L: 3, T: 13, W: 94 },
  "content-slot-streamer": { region: "stage-board", anchor: "top-left", L: 3, T: 13, W: 94 },
  "speaker-tile": { region: "speaker-grid", anchor: "centroid", L: 15, T: 53 },
  "max-cohost-tile": { region: "speaker-grid", anchor: "centroid", L: 38, T: 53 },
  "pinned-token-card": {
    region: "stage-board",
    anchor: "top-left",
    L: 6,
    T: 15,
    note: "trade-modal pinned bar, not a native v2-room child; v2 analog = a content-drawer pin",
  },
  "pinned-bubble-presale": { region: "content-drawer", anchor: "centroid", L: 50, T: 34, scrim: "board" },
  "pinned-bubble-pool": { region: "content-drawer", anchor: "centroid", L: 50, T: 34, scrim: "board" },
  "pinned-bubble-market": { region: "content-drawer", anchor: "centroid", L: 50, T: 34, scrim: "board" },
  "pinned-bubble-post": { region: "content-drawer", anchor: "centroid", L: 50, T: 34, scrim: "board" },
  "agent-pinned-bubble": {
    region: "stage-board",
    anchor: "top-left",
    L: 6,
    T: 15,
    note: "trade-modal pinned bar, not a native v2-room child; v2 analog = a content-drawer pin",
  },
  "pinned-overlay-bubble": { region: "over-board", anchor: "right", R: 5, T: 16 },
  "superchat-card": { region: "content-drawer", anchor: "centroid", L: 50, T: 24, scrim: "board" },
  "chart-pin-card": { region: "content-drawer", anchor: "centroid", L: 50, T: 31, scrim: "board" },
  "superchat-slide-in": { region: "over-board", anchor: "top-left", L: 5, T: 14.5, W: 90 },
  "superchat-celebration": { region: "whole-room", anchor: "centroid", L: 50, T: 40 },
  "ad-player-overlay": { region: "over-board", anchor: "top-left", L: 3, T: 13, W: 94 },
  "reactions-overlay": { region: "speaker-grid", anchor: "centroid", L: 50, T: 68 },
  "topbar-reward-fx": { region: "top-bar", anchor: "top-left", L: 3, T: 1, W: 94 },
  "minimized-bubble": {
    region: "app-corner",
    anchor: "right",
    R: 0,
    T: 0,
    offRoom: true,
    note: "rendered by LiveRoomController, fixed to the viewport top-right — outside the room frame",
  },
  "clip-rec-bubble": { region: "over-board", anchor: "right", R: 5, T: 43 },
  "decks-token-card": { region: "dex-drawer", anchor: "top-left", L: 6, T: 52, W: 88, scrim: "bottom" },
  "decks-dex-row": { region: "dex-drawer", anchor: "top-left", L: 3, T: 50, W: 94, scrim: "bottom" },
  "decks-prediction-card": { region: "dex-drawer", anchor: "top-left", L: 6, T: 52, W: 60, scrim: "bottom" },
  "decks-pool-card": { region: "dex-drawer", anchor: "top-left", L: 6, T: 52, W: 88, scrim: "bottom" },
  "decks-nft-card": { region: "dex-drawer", anchor: "top-left", L: 6, T: 52, W: 60, scrim: "bottom" },
  "token-intel-callouts": { region: "content-drawer", anchor: "top-left", L: 3, T: 16, W: 94, scrim: "board" },
  "live-chat-row": { region: "chat", anchor: "top-left", L: 6, T: 52, W: 88, scrim: "bottom" },
  "stage-max-chat": { region: "chat", anchor: "top-left", L: 6, T: 52, W: 88, scrim: "bottom" },
  "requests-tab": { region: "requests", anchor: "top-left", L: 6, T: 52, W: 88, scrim: "bottom" },
};

const DEFAULT_LR_SLOT: LrSlot = {
  region: "content-drawer",
  anchor: "centroid",
  L: 50,
  T: 40,
};

const REGION_TAG: Record<LrRegion, string> = {
  "top-bar": "top bar",
  "stage-board": "stage board (video)",
  "over-board": "over the video",
  "speaker-grid": "speaker grid",
  "content-drawer": "content drawer (pulls down)",
  "dex-drawer": "Decks / DEX drawer (slides up)",
  chat: "chat drawer (slides up)",
  requests: "requests tab (in chat drawer)",
  "whole-room": "over the whole room",
  "app-corner": "parked-room app pill",
};

const REGION_CAPTION: Record<LrRegion, string> = {
  "top-bar":
    "Top bar — the LIVE identity + listener/heart/diamond counters across the top of the room frame.",
  "stage-board":
    "Stage board — the video/chart panel directly under the top bar (upper third of the room).",
  "over-board":
    "Over the video — floats on the stage board (a corner or edge of the video panel).",
  "speaker-grid":
    "Speaker grid — the 4-across participant tiles filling the middle of the room (Host is top-left, Max next to it).",
  "content-drawer":
    "Content drawer — the panel that pulls DOWN over the video (Super Chats up top, Pinned below).",
  "dex-drawer":
    "Decks (DEX) drawer — the panel that slides UP over the speakers from the far-right action button.",
  chat: "Chat drawer — the panel that slides UP over the speakers from the chat button.",
  requests: "Requests tab — inside the chat drawer (host / co-host only).",
  "whole-room": "Floats over the entire room frame.",
  "app-corner":
    "Floating app pill — pinned to the viewport top-right, outside the room (parked-room state).",
};

export function isLiveRoomVariant(id: string, category: ReviewCategory): boolean {
  return id in LIVEROOM_SLOTS || category === "LiveRoom";
}

/** Precise one-line position caption for a Live Room variant (for the tool's
 *  "Where it appears" line). Returns null for non-Live-Room variants. */
export function liveRoomPositionCaption(id: string): string | null {
  const slot = LIVEROOM_SLOTS[id];
  if (!slot) return null;
  const base = REGION_CAPTION[slot.region];
  return slot.note ? `${base} (${slot.note})` : base;
}

/** The REAL production Live Room, mounted ONCE, faded + scaled to the 331x560
 *  footprint behind the review stage. `active` toggles visibility (kept mounted
 *  either way so navigating between Live Room variants never remounts the
 *  ~1400-line tree). Non-interactive: paused (timers off + heavy iframe
 *  detached), pointer-events-none, aria-hidden. */
export function LiveRoomBackdrop({ active }: { active: boolean }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute left-1/2 top-0 z-0 h-full -translate-x-1/2 overflow-hidden"
      style={{ width: FOOT_W, visibility: active ? "visible" : "hidden" }}
    >
      <div
        style={{
          width: ROOM_W,
          height: ROOM_H,
          transform: `scale(${ROOM_SCALE})`,
          transformOrigin: "top left",
          opacity: 0.34,
          filter: "saturate(0.9)",
        }}
      >
        {/* viewerIsHost keeps the backdrop on the HOST-side chrome (embedded
            rooms otherwise default to the audience role now) so the reviewed
            host-only slots — Requests tab, ad dot, ⋯ host section — still
            have their production backdrop. */}
        <NewLiveRoomPreview
          currentUser={null}
          embedded
          roomMeta={{ viewerIsHost: true }}
          paused
        />
      </div>
    </div>
  );
}

// The charcoal drawer scrim — makes a drawer-region bubble read as "inside a
// drawer" that pulls down over the board (board) or slides up over the
// speakers (bottom). Coords are % of the 331px footprint.
function DrawerScrim({ kind }: { kind: "board" | "bottom" }) {
  const box =
    kind === "board"
      ? { left: "3%", top: "9%", width: "94%", height: "38%" }
      : { left: "3%", top: "48%", width: "94%", height: "41%" };
  return (
    <div
      className="pointer-events-none absolute rounded-2xl border border-white/10"
      style={{
        ...box,
        background:
          "linear-gradient(0deg, rgba(24,24,27,0.94) 0%, rgba(24,24,27,0.62) 100%)",
        backdropFilter: "blur(3px)",
      }}
    >
      <div className="mx-auto mt-1.5 h-1 w-10 rounded-full bg-white/20" />
    </div>
  );
}

/** Transparent overlay that positions the crisp reviewed bubble on the real
 *  faded room (mounted separately as LiveRoomBackdrop). Aligns to the SAME
 *  centered 331px footprint so every % coord lands on the real feature. */
function LiveRoomOverlay({
  variantId,
  slotWidth,
  children,
}: {
  variantId: string;
  slotWidth: number;
  children: ReactNode;
}) {
  const slot = LIVEROOM_SLOTS[variantId] ?? DEFAULT_LR_SLOT;

  // Off-room pill (minimized-bubble): sit at the stage top-right, off the frame.
  if (slot.offRoom) {
    return (
      <div className="absolute inset-0 z-10">
        <span className="pointer-events-none absolute left-3 top-3 text-[10px] uppercase tracking-widest text-white/25">
          app viewport
        </span>
        <div className="pointer-events-auto absolute right-4 top-4">
          <Slot tag={REGION_TAG[slot.region]}>{children}</Slot>
        </div>
      </div>
    );
  }

  // fit-scale wide cards so a full-width board/drawer card doesn't overflow the
  // 331px footprint; point-anchored bubbles render at natural size.
  const targetW = slot.W ? (slot.W / 100) * FOOT_W : null;
  const sc = targetW ? Math.min(1, targetW / slotWidth) : 1;

  const pos: CSSProperties = {};
  if (slot.anchor === "centroid") {
    pos.left = `${slot.L}%`;
    pos.top = `${slot.T}%`;
    pos.transform = `translate(-50%, -50%) scale(${sc})`;
    pos.transformOrigin = "center";
  } else if (slot.anchor === "right") {
    pos.right = `${slot.R}%`;
    pos.top = `${slot.T}%`;
    pos.transform = `scale(${sc})`;
    pos.transformOrigin = "top right";
  } else {
    pos.left = `${slot.L}%`;
    pos.top = `${slot.T}%`;
    pos.transform = `scale(${sc})`;
    pos.transformOrigin = "top left";
  }

  return (
    <div className="absolute inset-0 z-10">
      {/* centered footprint frame — same box as LiveRoomBackdrop, so % coords
          land on the real room feature underneath. */}
      <div
        className="absolute left-1/2 top-0 h-full -translate-x-1/2"
        style={{ width: FOOT_W }}
      >
        {slot.scrim ? <DrawerScrim kind={slot.scrim} /> : null}
        <div className="pointer-events-auto absolute" style={pos}>
          <Slot tag={REGION_TAG[slot.region]}>{children}</Slot>
        </div>
      </div>
    </div>
  );
}

// ── public entry ──────────────────────────────────────────────────────────
export function SurfaceMockup({
  variantId,
  category,
  slotWidth,
  children,
}: {
  variantId: string;
  category: ReviewCategory;
  slotWidth: number;
  children: ReactNode;
}) {
  const s = surfaceFor(variantId, category);
  let body: ReactNode;
  switch (s) {
    case "feed":
      body = <FeedSurface>{children}</FeedSurface>;
      break;
    case "clips":
      body = <ClipsSurface>{children}</ClipsSurface>;
      break;
    case "grid":
      body = <GridSurface>{children}</GridSurface>;
      break;
    case "rail":
      body = <RailSurface>{children}</RailSurface>;
      break;
    case "board":
      body = <BoardSurface slotWidth={slotWidth}>{children}</BoardSurface>;
      break;
    case "market":
      body = <MarketSurface>{children}</MarketSurface>;
      break;
    case "dock":
      body = <DockSurface slotWidth={slotWidth}>{children}</DockSurface>;
      break;
    case "streams":
      body = <StreamsSurface>{children}</StreamsSurface>;
      break;
    case "portfolio":
      body = <PortfolioSurface>{children}</PortfolioSurface>;
      break;
    case "neutral":
      body = <NeutralSurface>{children}</NeutralSurface>;
      break;
    case "liveroom":
      // Transparent overlay positioned over the real faded room, which is
      // mounted once as <LiveRoomBackdrop/> behind the stage (in the client).
      body = (
        <LiveRoomOverlay variantId={variantId} slotWidth={slotWidth}>
          {children}
        </LiveRoomOverlay>
      );
      break;
    default:
      body = <NeutralSurface>{children}</NeutralSurface>;
  }
  return <div className="h-full w-full">{body}</div>;
}
