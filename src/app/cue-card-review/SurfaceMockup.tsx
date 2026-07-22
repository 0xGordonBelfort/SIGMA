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

import type { ReactNode } from "react";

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
  | "lr-board-fill"
  | "lr-board-corner"
  | "lr-board-center"
  | "lr-topbar"
  | "lr-float-bl"
  | "lr-float-br"
  | "lr-drawer"
  | "lr-speakers"
  | "lr-chat";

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

  // Live Room — board (video panel)
  "content-slot-chart": "lr-board-fill",
  "content-slot-streamer": "lr-board-fill",
  "ad-player-overlay": "lr-board-fill",
  "pinned-overlay-bubble": "lr-board-corner",
  "agent-pinned-bubble": "lr-board-corner",
  "superchat-slide-in": "lr-board-center",
  "superchat-celebration": "lr-board-center",
  "reactions-overlay": "lr-board-center",
  "topbar-reward-fx": "lr-topbar",
  "minimized-bubble": "lr-float-bl",
  "clip-rec-bubble": "lr-float-br",
  // Live Room — content / DEX drawer
  "pinned-token-card": "lr-drawer",
  "decks-token-card": "lr-drawer",
  "pinned-bubble-presale": "lr-drawer",
  "pinned-bubble-pool": "lr-drawer",
  "pinned-bubble-market": "lr-drawer",
  "pinned-bubble-post": "lr-drawer",
  "superchat-card": "lr-drawer",
  "chart-pin-card": "lr-drawer",
  "decks-dex-row": "lr-drawer",
  "decks-prediction-card": "lr-drawer",
  "decks-pool-card": "lr-drawer",
  "decks-nft-card": "lr-drawer",
  "token-intel-callouts": "lr-drawer",
  // Live Room — speaker grid
  "speaker-tile": "lr-speakers",
  "max-cohost-tile": "lr-speakers",
  // Live Room — chat / requests
  "live-chat-row": "lr-chat",
  "stage-max-chat": "lr-chat",
  "requests-tab": "lr-chat",
};

const CATEGORY_FALLBACK: Record<ReviewCategory, Surface> = {
  Timeline: "feed",
  Marketplace: "market",
  Launchpad: "grid",
  Streams: "streams",
  LiveRoom: "lr-drawer",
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
function SkSpeaker() {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`h-12 w-12 rounded-full ${SK}`} />
      <Line w="w-10" h="h-1.5" />
    </div>
  );
}
function SkChat() {
  return (
    <div className="flex items-start gap-1.5">
      <div className={`h-5 w-5 shrink-0 rounded-full ${SK}`} />
      <div className="flex-1 space-y-1">
        <Line w="w-2/3" h="h-1.5" />
        <Line w="w-1/2" h="h-1.5" />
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

function LiveRoomShell({
  slot,
  children,
  slotWidth,
}: {
  slot: Surface;
  children: ReactNode;
  slotWidth: number;
}) {
  const drawerW = Math.min(Math.max(slotWidth + 24, 210), 340);
  const boardFill = slot === "lr-board-fill";
  return (
    <div className="flex h-full w-full flex-col overflow-hidden p-3">
      {/* top bar */}
      <div className="mb-2 flex items-center gap-2">
        {slot === "lr-topbar" ? (
          <>
            <Faint className="flex items-center gap-2">
              <Dot s="h-6 w-6" />
              <Line w="w-24" h="h-2.5" />
            </Faint>
            <div className="ml-auto">
              <Slot tag="in the top bar">{children}</Slot>
            </div>
          </>
        ) : (
          <Faint className="flex w-full items-center gap-2">
            <Dot s="h-6 w-6" />
            <Line w="w-28" h="h-2.5" />
            <div className="ml-auto flex gap-2">
              <Line w="w-14" h="h-5" />
              <Line w="w-10" h="h-5" />
            </div>
          </Faint>
        )}
      </div>

      {/* body: stage + drawer */}
      <div className="flex min-h-0 flex-1 gap-3">
        {/* stage column */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {/* video board */}
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
            {boardFill ? (
              <div className="absolute inset-2 flex items-center justify-center">
                <Slot tag="fills the video board" className="max-h-full">
                  {children}
                </Slot>
              </div>
            ) : (
              <Faint className="absolute inset-3 flex items-center justify-center">
                <div className="text-center">
                  <div className={`mx-auto mb-2 h-10 w-10 rounded-full ${SK}`} />
                  <Line w="w-24" h="h-2" />
                </div>
              </Faint>
            )}
            {slot === "lr-board-corner" ? (
              <div className="absolute right-3 top-6">
                <Slot tag="pinned to the board corner">{children}</Slot>
              </div>
            ) : null}
            {slot === "lr-board-center" ? (
              <div className="absolute bottom-5 left-1/2 -translate-x-1/2">
                <Slot tag="over the video board">{children}</Slot>
              </div>
            ) : null}
            {slot === "lr-float-bl" ? (
              <div className="absolute bottom-3 left-3">
                <Slot tag="floating bubble">{children}</Slot>
              </div>
            ) : null}
            {slot === "lr-float-br" ? (
              <div className="absolute bottom-3 right-3">
                <Slot tag="floating bubble">{children}</Slot>
              </div>
            ) : null}
          </div>

          {/* speaker row */}
          {slot === "lr-speakers" ? (
            <div className="flex items-center gap-3">
              <Slot tag="a tile in the speaker row">{children}</Slot>
              <Faint className="flex gap-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <SkSpeaker key={i} />
                ))}
              </Faint>
            </div>
          ) : (
            <Faint className="flex gap-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <SkSpeaker key={i} />
              ))}
            </Faint>
          )}
        </div>

        {/* drawer / chat column */}
        <div
          className="flex shrink-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02] p-2"
          style={{ width: drawerW }}
        >
          {slot === "lr-drawer" ? (
            <>
              <Faint className="mb-2 flex gap-2">
                <Line w="w-14" h="h-3" />
                <Line w="w-14" h="h-3" />
              </Faint>
              <Slot tag="in the content drawer" className="w-full">
                {children}
              </Slot>
            </>
          ) : slot === "lr-chat" ? (
            <>
              <Faint className="mb-2">
                <Line w="w-16" h="h-3" />
              </Faint>
              <Faint className="space-y-2">
                <SkChat />
                <SkChat />
              </Faint>
              <div className="my-2">
                <Slot tag="a row in the chat / requests panel" className="w-full">
                  {children}
                </Slot>
              </div>
              <Faint className="space-y-2">
                <SkChat />
              </Faint>
            </>
          ) : (
            <Faint className="space-y-2">
              <Line w="w-16" h="h-3" />
              <SkChat />
              <SkChat />
              <SkChat />
              <SkChat />
            </Faint>
          )}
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
    default:
      // all lr-* slots share the Live Room shell
      body = (
        <LiveRoomShell slot={s} slotWidth={slotWidth}>
          {children}
        </LiveRoomShell>
      );
  }
  return <div className="h-full w-full">{body}</div>;
}
