"use client";

// LiveTopBar — the top chrome band + title row for the new Live Room.
//
// COPIED VERBATIM from src/components/stream/MobileLiveLayout.tsx:
//   • TopBar band wrapper      (~2541–2595)
//   • LivePill                 (~2775–2793)
//   • ListenerCount            (~2862–2872)
//   • HeartCount               (~2875–2888)
//   • FixedTitleRow's title h1 (~8178–8183)
//   • FixedTitleRowMenu        (~8332–9045)  → copied + extended
//   • formatCount              (~16390–16394)
//   • truncateLiveTitleInline  (~16385–16388)
//
// NEW in this file (the only additions):
//   • DiamondCount — mirrors HeartCount exactly but with a lucide
//     <Gem/> + green textShadow.
//   • A "Show in room" group at the TOP of the ⋯ menu (Video / Chart /
//     Video + Chart with a Check on the active one), styled with the
//     SAME itemBase/itemEnabled classes as the real menu items.
//
// The AudioVideoToggle is intentionally DROPPED from the band — the
// ContentSlot below the bar replaces its role.

import { forwardRef, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Gem,
  Headphones,
  Heart,
  Megaphone,
  MonitorPlay,
  MoreVertical,
  Tag,
  Pencil,
  Trash2,
  Unlink,
  Video,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { bondingPctOf } from "@/lib/clip-studio";
// House bottom-centre toast chip — the SAME helper every other unwired action
// in the app uses. The scene items below are a SCAFFOLD and say so on click.
import { flashItemToast } from "@/components/launchpad/standardItemActions";
// Canonical org badges — the SAME gold VerifiedCheck + amber Δ shown on
// profiles / feeds / speaker tiles (BadgeRow drives them off a badges array).
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { CamAvatar } from "../stage/CamAvatar";
import type { ViewMode } from "@/components/stream/ViewModeSelector";
import type { ContentMode } from "../content/ContentSlot";
// Hover/focus schematic preview for the Advanced camera-layout rows.
import {
  ContentModePreviewCard,
  CONTENT_MODE_PREVIEW_ID,
} from "./ContentModePreview";
// Real old-room bonding-curve bubble (glowing green pill + shimmer +
// "69K" target pulse + milestone diamond bursts). Reused verbatim.
import { BondingCurveBar } from "@/components/launchpad/BondingCurveBar";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { TopBarRewardFx } from "./TopBarRewardFx";
// The voice layer's silence gate. This menu owns the MUTED axis via the
// "Read Super Chats Aloud" switch — see the effect below for why it is pushed.
import { setVoiceGate } from "@/components/max/maxVoice";
// Host's preloaded overlay Presets (localStorage — the SAME store the
// create-a-space Advanced → Custom Overlays section writes to).
import {
  useCustomOverlays,
  MAX_OVERLAYS,
} from "@/lib/liveroom/useCustomOverlays";
// Host's saved OBS browser-source scenes (localStorage — see the module header
// for exactly which half of "pipe OBS into the room" is real).
import {
  useObsScenes,
  MAX_OBS_SCENES,
  MAX_OBS_NAME_LEN,
} from "@/lib/liveroom/useObsScenes";
// The four Sigma overlay channels' colours — the SAME array the chat drawer's
// OCV 1..4 buttons use, so the two surfaces cannot drift.
import { ocvChannelForPreset } from "@/lib/liveroom/ocvChannels";
// The host's "Sigma overlays" switch — set here, read by the chat drawer's
// Broadcast section to decide whether the OCV 1..4 buttons exist at all.
import { useSigmaOverlaysEnabled } from "@/lib/liveroom/useSigmaOverlays";
// The two room-render switches this menu owns. Same store recipe as above
// (lazy init + ref-backed synchronous mutators + two-channel sync), both ON by
// default because ON is the room's existing behaviour in each case.
import { useSpeakerBubbles } from "@/lib/liveroom/useSpeakerBubbles";
import { useSuperChatSlides } from "@/lib/liveroom/useSuperChatSlides";

// ── Sizing constants (mirror MobileLiveLayout ~701–706) ──────────────
const TOP_BAR_CHROME_PX = 56;
const TOP_BAR_BREATHING_PX = 56;
const TOP_BAR_MIN_INSET_PX = 20;
const TOP_BAR_PX = TOP_BAR_CHROME_PX + TOP_BAR_BREATHING_PX; // 112

/* ── Public component ─────────────────────────────────────────────── */

export function LiveTopBar({
  title,
  token,
  floating = true,
  listenerCount,
  heartTotal,
  diamondTotal,
  diamondAwardKey = 0,
  isHost,
  isCreator,
  coPilotEnabled,
  readAloudEnabled,
  showOverlayEnabled,
  pendingRequestsCount,
  contentMode,
  onPickContentMode,
  onPickOverlay,
  activeOverlayUrl,
  // no-op-friendly handlers for the copied real menu items
  onTapHostInfo,
  toggleReadAloud,
  toggleShowOverlay,
  onToggleCoPilot,
  onOpenMaxLoreEditor,
  onOpenRequests,
  muteAllSpeakers,
  unmuteAllSpeakers,
  endSpace,
  onLeave,
  onEditTitle,
  onRemoveToken,
  drawerOpen,
  onToggleDrawer,
  onOpenTicker,
  hasAd,
  onOpenAds,
  onManageAds,
  host,
  taggedBy,
  roomId,
}: {
  title: string;
  /** When set, the room has a token attached → the title becomes the
   *  glowing green bonding-curve bubble with diamond bursts. */
  token?: FakeSigmaLaunch | null;
  /** When false, the bar renders in normal document flow (top of a
   *  flex column) instead of absolutely overlaying the frame — used by
   *  the new content-slot layout so the whole top cluster sits at the
   *  top and moves up together as the video grows. */
  floating?: boolean;
  listenerCount: number;
  heartTotal: number;
  diamondTotal: number;
  /** Bumps each time 25 hearts award a diamond → fires the green explosion +
   *  the diamond that flutters to the counter. */
  diamondAwardKey?: number;
  isHost: boolean;
  isCreator: boolean;
  coPilotEnabled?: boolean;
  readAloudEnabled?: boolean;
  /** Max AI → "Show Super Chats as Overlay" toggle state + handler. When on,
   *  each incoming Super Chat types out as a banner over the video. */
  showOverlayEnabled?: boolean;
  pendingRequestsCount?: number;
  /** Which content the ContentSlot is showing. Drives the Check in
   *  the "Show in room" menu group. */
  contentMode: ContentMode;
  /** Host picks what shows in the room's content slot. */
  onPickContentMode: (mode: ContentMode) => void;
  /** Host activates a saved overlay Preset (or null to clear) from the
   *  ⋯ → Overlays sub-menu. */
  onPickOverlay?: (url: string | null) => void;
  /** The currently-active overlay URL, so the menu can check the live Preset. */
  activeOverlayUrl?: string | null;
  onTapHostInfo?: () => void;
  toggleReadAloud?: () => void;
  toggleShowOverlay?: () => void;
  onToggleCoPilot?: (next: boolean) => void | Promise<void>;
  onOpenMaxLoreEditor?: () => void;
  onOpenRequests?: () => void;
  muteAllSpeakers?: () => void | Promise<void>;
  unmuteAllSpeakers?: () => void | Promise<void>;
  endSpace?: () => void | Promise<void>;
  /** Non-creator ⋯ → Leave Space. Embedded rooms wire this to the
   *  controller's close() so leaving actually dismisses the room surface;
   *  when absent the menu falls back to navigating to /streams. */
  onLeave?: () => void;
  onEditTitle?: () => void;
  /** Host: detach the current token (⋯ → Remove Token). Linking a token now
   *  lives inside the DEX/Decks drawer's + menu, not this menu. */
  onRemoveToken?: () => void;
  /** Content-drawer (over the video) open state + toggle. Renders the
   *  circular down-arrow button to the right of the ⋯ menu. */
  drawerOpen?: boolean;
  onToggleDrawer?: () => void;
  /** Tapping the token ticker (left, next to LIVE) — wires to the Decks
   *  trading drawer later. */
  onOpenTicker?: () => void;
  /** A host advertisement is enabled → show the green ad dot at the far left of
   *  the metrics cluster (left of the listeners count). HOST-ONLY. */
  hasAd?: boolean;
  /** Tapping the green dot opens the Advertisements manager window (from which
   *  the host plays an ad onto the board). */
  onOpenAds?: () => void;
  /** Open the ⋯ → Advertisements manager (host-only). */
  onManageAds?: () => void;
  /** The host identity — shown in the top-left (avatar + @handle + org
   *  badges) when NO token is attached. */
  host?: {
    username: string;
    displayName?: string;
    avatarUrl?: string | null;
    badges?: UserBadge[];
  };
  /** Who tagged the attached token — drives the small badge next to the
   *  ticker (Creator / Team / Community). */
  taggedBy?: "creator" | "team" | "community";
  /** The opened room's id — ⋯ → Share Space copies the room's real
   *  /streams/[id] link (falls back to the current page URL when absent). */
  roomId?: string | null;
}) {
  // Milestone diamonds accumulate onto the top-right counter — each bonding
  // milestone (and every 25-heart reward) flies a diamond to the counter,
  // then ticks it up.
  const [bonusDiamonds, setBonusDiamonds] = useState(0);
  // Refs for the heart-spam FX layer: the top-bar root (positioning origin)
  // plus the two counters (so the "+N" and the flying diamond can target them).
  const rootRef = useRef<HTMLDivElement>(null);
  const heartCountRef = useRef<HTMLSpanElement>(null);
  const diamondCountRef = useRef<HTMLSpanElement>(null);
  // Post-graduation: swap the bonding curve for an ATH progress bar.
  const graduated = token?.phase === "graduated";
  return (
    <div
      ref={rootRef}
      className={cn(
        // z-40: the top bar (and its ⋯ dropdown) must sit ABOVE the
        // ContentSlot's pull-down drawer (z-30) — the phone frame is the
        // stacking context, so a lower value let the drawer's grabber line
        // paint over the open menu. 40 keeps it under the card action
        // sheet (z-50) while clearing the drawer.
        "z-40 px-3 flex items-end gap-1.5 pb-2",
        // floating: absolutely overlays the top of the frame with a big
        // safe-area breathing band (the real room's behavior, kept for
        // when this mounts over full-bleed video).
        // in-flow: sits at the top of the flex column with a small pad,
        // so the whole cluster rides up as the video grows.
        floating
          ? "absolute top-0 inset-x-0 pointer-events-none"
          : "relative w-full shrink-0"
      )}
      style={
        floating
          ? {
              height: `calc(${TOP_BAR_PX}px + max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px))`,
              paddingTop: `calc(max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px) + ${TOP_BAR_BREATHING_PX}px)`,
            }
          : { paddingTop: 18 }
      }
    >
      {/* Inner row re-enables pointer events for the chrome buttons —
          the outer band is `pointer-events-none` so taps on the
          breathing area pass through to the room body underneath.
          Order: [LIVE] ←spacer→ [👁 N] [♥ N] [◆ N]. The A/V toggle
          used to sit at the right end; it's been dropped because the
          ContentSlot below the bar now owns the audio/video choice. */}
      <div className="flex-1 min-w-0">
        {/* Row 1 — clean, spacious status chrome. LIVE + viewers pinned
            top-left; hearts + diamonds top-right. No token data here. */}
        <div className="flex items-center justify-between gap-2 w-full pointer-events-auto">
          {/* Dynamic identity — TOKEN attached → token avatar + $ticker + a
              small who-tagged-it badge; NO token → the host's avatar + @handle.
              Nudged right 15px. overflow-x-clip (not overflow-hidden, which
              would clip the avatar's -my-[6px] overhang): when the creator's
              End widens the right cluster on a phone-width modal, the
              identity truncates instead of running under the counts. */}
          <div className="flex items-center gap-2 min-w-0 ml-[15px] overflow-x-clip">
            {token ? (
              <>
                {/* Avatar → the token's community page (/c/[mint]); the $ticker
                    chip beside it still opens trading. */}
                <TokenAvatar token={token} href={`/c/${token.mint}`} />
                <TokenTicker ticker={token.ticker} onClick={onOpenTicker} />
                {taggedBy && <TagBadge type={taggedBy} />}
              </>
            ) : host ? (
              // No token → the host's avatar links to their profile.
              <HostIdentity host={host} />
            ) : null}
          </div>
          {/* Listener • Hearts • Diamonds — grouped top-right, then the
              creator's End button at the very top-right edge (founder
              2026-10-19). Without End, mr-2 indents the cluster 8px inward
              from the right edge as before; with it, the whole cluster —
              diamonds included — shifts left to clear End plus a 12px gap.
              Horizontal-only. */}
          <div className="flex items-center shrink-0">
          <div
            className={cn(
              "flex items-center gap-2 shrink-0",
              // On phone widths End is a 26px square, so the gap to it
              // tightens to 8px as well.
              isCreator && endSpace ? "mr-3 max-[480px]:mr-2" : "mr-2"
            )}
          >
            {/* Green ad dot — shown ONLY to the host when an ad is enabled, at
                the FAR LEFT of the metrics cluster (left of the listeners icon).
                Tap = open the Advertisements manager window. */}
            {hasAd && onOpenAds && <AdDot onClick={onOpenAds} />}
            <ListenerCount n={listenerCount} />
            {/* PHONE WIDTHS (≤480px, founder 2026-10-19): no heart counter.
                Diamonds already stand for accumulated hearts at 25:1, so on a
                small screen the raw heart count is redundant; the diamond
                counter stays. The dot that separated hearts goes with it, so
                the row reads listeners · diamonds. The "+N" heart burst is
                skipped while this one is hidden (TopBarRewardFx). */}
            <MetricDot className="max-[480px]:hidden" />
            <HeartCount ref={heartCountRef} n={heartTotal} />
            <MetricDot />
            <DiamondCount
              ref={diamondCountRef}
              n={diamondTotal + bonusDiamonds}
            />
          </div>
          {isCreator && endSpace && <EndSpaceButton onEnd={endSpace} />}
          </div>
        </div>

        {/* Row 2 — the space BETWEEN the metrics row and the video box.
            A normal-sized room title with the ⋯ menu on the far right of
            its line; below it (when a token is attached) a DEX-style
            bonding-curve progress bar — green sparkler shimmer, milestone
            diamond bursts, and the live % pinned to the end + the 69K
            graduation target. Kept compact (short bar + trimmed cushions)
            so the video box below stays exactly where it is. */}
        <div className="mt-2 pointer-events-auto">
          <div className="flex items-center gap-2">
            <h1
              // ml-[5px]: title indented 5px inward from the left edge.
              // Horizontal-only — no vertical change.
              className="flex-1 min-w-0 ml-[5px] text-xl font-extrabold text-white leading-tight tracking-tight truncate"
              title={title}
            >
              {truncateLiveTitleInline(title, 28)}
            </h1>
            <LiveTitleRowMenu
              isCreator={isCreator}
              isHost={isHost}
              contentMode={contentMode}
              onPickContentMode={onPickContentMode}
              onPickOverlay={onPickOverlay}
              activeOverlayUrl={activeOverlayUrl}
              onManageAds={onManageAds}
              coPilotEnabled={coPilotEnabled}
              readAloudEnabled={readAloudEnabled}
              showOverlayEnabled={showOverlayEnabled}
              pendingRequestsCount={pendingRequestsCount}
              onTapHostInfo={onTapHostInfo}
              toggleReadAloud={toggleReadAloud}
              toggleShowOverlay={toggleShowOverlay}
              onToggleCoPilot={onToggleCoPilot}
              onOpenMaxLoreEditor={onOpenMaxLoreEditor}
              onOpenRequests={onOpenRequests}
              muteAllSpeakers={muteAllSpeakers}
              unmuteAllSpeakers={unmuteAllSpeakers}
              endSpace={endSpace}
              onLeave={onLeave}
              onEditTitle={onEditTitle}
              onRemoveToken={onRemoveToken}
              hasToken={!!token}
              roomId={roomId}
            />
            {/* Content-drawer toggle — small circular down-arrow to the
                right of the ⋯ menu; rotates up when the drawer is open. */}
            {onToggleDrawer && (
              <button
                type="button"
                onClick={onToggleDrawer}
                aria-label={
                  drawerOpen ? "Close content drawer" : "Open content drawer"
                }
                aria-expanded={drawerOpen}
                className="shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 text-ink-200 hover:bg-ink-700 transition"
              >
                <ChevronDown
                  size={17}
                  aria-hidden
                  className={cn(
                    "transition-transform duration-200",
                    drawerOpen && "rotate-180"
                  )}
                />
              </button>
            )}
          </div>

          {token && (
            // w-[90%] mx-auto: the bar row is 10% narrower than the content
            // width AND centered (equal padding on both sides).
            <div className="mt-3 flex items-center gap-3 w-[90%] mx-auto">
              {/* Market Cap + 24h change on the LEFT of the bar, like the
                  reference market-cap header. font-black for a bit more
                  weight. */}
              <div className="flex items-baseline gap-1.5 shrink-0">
                <span className="text-[13px] font-black text-white tabular-nums leading-none">
                  {formatCompactUsd(token.marketCapUsd)}
                </span>
                <span
                  className={cn(
                    "text-[11px] font-black tabular-nums leading-none",
                    token.change24h >= 0 ? "text-green-300" : "text-rose-300"
                  )}
                >
                  {token.change24h >= 0 ? "+" : ""}
                  {token.change24h.toFixed(1)}%
                </span>
              </div>
              {/* Thin, sleek progress bar — pill, gray track, green gradient
                  fill, sparkler shimmer + (compact) milestone diamonds, live
                  % on the right. h-2.5 = a touch thicker; compactBurst keeps
                  the diamonds + "Graduated" chip from flying off-screen. */}
              {/* Fixed-height + vertically-centered container so the bonding
                  bar and the ATH bar occupy the EXACT same box — the row
                  height (and the page) can't shift when switching between
                  them, whatever each bar's intrinsic height is. */}
              <div className="flex-1 min-w-0 flex flex-col justify-center h-5">
                {graduated ? (
                  // Graduated: ATH progress bar (progress toward a new ATH,
                  // with the ATH value + "ATH" on the right).
                  <LiveAthBar token={token} />
                ) : (
                  <BondingCurveBar
                    seed={token.mint}
                    showPercent
                    compactBurst
                    sparkler
                    // CONTROLLED at the token's real curve position (house
                    // bonding formula) — the old uncontrolled `loop` climbed
                    // 0→100 and "graduated" forever, ticking bonus diamonds
                    // for a move the token never made (audit finding). A
                    // linked token now shows where its curve actually is.
                    progress={bondingPctOf(token)}
                    // Diamonds fly UP-AND-RIGHT toward the diamond counter, and
                    // each milestone ticks that counter up by its payout.
                    driftTopRight
                    onMilestone={(_m, d) => setBonusDiamonds((b) => b + d)}
                    // Fixed, LEFT-aligned right readout (matches the ATH bar's
                    // width + alignment) so it hugs the bar (no big gap) and
                    // the bar length doesn't shift on graduation. The wider
                    // w-20 shortens the bonding bar the extra ~5%.
                    percentClassName="w-20 text-left"
                    metrics={null}
                    barClassName="rounded-full h-2.5 border-transparent bg-[#363a42]"
                    fillStyle={{
                      background:
                        "linear-gradient(90deg, #255a3b 0%, #46c179 60%, #86efac 100%)",
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Heart-spam feedback: "+N" burst, green diamond explosion, and the
          diamond that flutters to the counter every 25 hearts. */}
      <TopBarRewardFx
        heartTotal={heartTotal}
        diamondAwardKey={diamondAwardKey}
        heartRef={heartCountRef}
        diamondRef={diamondCountRef}
        rootRef={rootRef}
        onDiamondLanded={() => setBonusDiamonds((b) => b + 1)}
      />
    </div>
  );
}

/* ── LivePill (MobileLiveLayout ~2775–2793) ───────────────────────── */

function LivePill() {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-800/85 backdrop-blur border border-white/30 text-white text-[11px] font-extrabold tracking-widest shrink-0"
      style={{
        boxShadow:
          "0 0 6px rgba(74, 222, 128, 0.55), 0 0 12px rgba(74, 222, 128, 0.3)",
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
        style={{
          boxShadow:
            "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
        }}
      />
      LIVE
    </span>
  );
}

/* ── TokenAvatar — square rounded token profile picture (far left) ──── */

function TokenAvatar({
  token,
  href,
}: {
  token: FakeSigmaLaunch;
  /** Tapping the avatar navigates here — the token's community page. */
  href: string;
}) {
  const src = token.logoUrl ?? token.imageUrl;
  // -my-[6px]: the 32px avatar is taller than the metrics row, so let it
  // overflow the row (centered) rather than inflating the row height — that
  // keeps the title + video below it at their original position.
  return (
    <Link
      href={href}
      aria-label={`${token.name} — open community`}
      title={`${token.name} community`}
      className="shrink-0 -my-[6px] overflow-hidden bg-ink-800 border border-white/15 inline-flex items-center justify-center hover:border-white/40 transition"
      style={{ width: 32, height: 32, borderRadius: 9 }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={token.name}
          className="w-full h-full object-cover"
        />
      ) : token.emoji ? (
        <span style={{ fontSize: 18, lineHeight: 1 }}>{token.emoji}</span>
      ) : (
        <span className="text-white font-bold" style={{ fontSize: 15 }}>
          {token.ticker.slice(0, 1)}
        </span>
      )}
    </Link>
  );
}

/* ── TokenTicker — $ticker chip next to the token avatar ────────────── */

function TokenTicker({
  ticker,
  onClick,
}: {
  ticker: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Trade $${ticker}`}
      aria-label={`Open trading for $${ticker}`}
      // min-w-0 + truncate: the last thing to give way on a narrow row (the
      // tag goes first), clipped with an ellipsis rather than spilling.
      className="min-w-0 truncate font-extrabold tracking-wide leading-none text-[14px] text-green-300/60 hover:text-green-300 transition"
      style={{
        fontFamily: "var(--font-ticker), ui-sans-serif, system-ui, sans-serif",
      }}
    >
      {/* Orbitron draws `$` at cap-height, so it matches SIGMA naturally —
          no manual per-glyph sizing. Wide + thick by the font's design. */}
      ${ticker}
    </button>
  );
}

/* ── HostIdentity — host avatar + @handle (shown when NO token attached) ── */

function HostIdentity({
  host,
}: {
  host: {
    username: string;
    displayName?: string;
    avatarUrl?: string | null;
    badges?: UserBadge[];
  };
}) {
  return (
    <>
      {/* Square rounded avatar — IDENTICAL style + size to TokenAvatar (32px,
          borderRadius 9, ink-800 / white-15, -my-[6px]) so there's zero visual
          jump when a token is attached vs detached. Tapping it opens the host's
          profile (/profile/[username]). */}
      <Link
        href={`/profile/${host.username}`}
        aria-label={`@${host.username} — view profile`}
        title={`@${host.username}`}
        className="relative shrink-0 -my-[6px] overflow-hidden bg-ink-800 border border-white/15 inline-flex items-center justify-center hover:border-white/40 transition"
        style={{ width: 32, height: 32, borderRadius: 9 }}
      >
        {/* Same fallback contract as the face-cam slots: the initial layer is
            always mounted underneath, so a null / blank / dead avatarUrl shows
            the letter instead of a broken-image glyph. */}
        <CamAvatar
          src={host.avatarUrl}
          name={host.displayName ?? host.username}
          fallbackClassName="bg-transparent"
          initialStyle={{ fontSize: 15 }}
        />
      </Link>
      {/* @handle + the CANONICAL org badges (gold VerifiedCheck + amber Δ),
          driven off the host's badges array via BadgeRow — exactly the same
          component + data the profile uses. */}
      <span className="flex items-center min-w-0">
        <span className="min-w-0 truncate font-bold text-[14px] leading-none text-white/85">
          @{host.username}
        </span>
        {host.badges && host.badges.length > 0 && (
          <BadgeRow badges={host.badges} size={15} />
        )}
      </span>
    </>
  );
}

/* ── TagBadge — small, low-opacity "who tagged the token" chip ──────────
 * Creator / Team = green (official), Community = orange (community-tagged).
 * Very low-opacity text so it stays subtle next to the ticker. */

const TAG_CONFIG: Record<
  "creator" | "team" | "community",
  { label: string; color: string }
> = {
  creator: { label: "Creator", color: "#4ade80" }, // green
  team: { label: "Team", color: "#4ade80" }, // green
  community: { label: "Community", color: "#fb923c" }, // orange
};

function TagBadge({ type }: { type: "creator" | "team" | "community" }) {
  const c = TAG_CONFIG[type];
  return (
    <span
      // Gives up its width first on a narrow row (shrink-[4]), so the $ticker
      // stays readable longer.
      className="min-w-0 shrink-[4] truncate rounded px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider leading-none"
      style={{
        color: c.color,
        opacity: 0.5, // very low-opacity, almost-subtle text
        background: `${c.color}12`, // ~7% tint so it reads as a chip
      }}
    >
      {c.label}
    </span>
  );
}

/* ── END — the creator's own button (founder 2026-10-19) ────────────────
 * Pulled out of the ⋯ menu and placed at the very top-right edge of the
 * room. A charcoal rounded rectangle with a hairline border, labelled just
 * "End", in the same resting treatment as the bar's other charcoal controls
 * (the content-drawer toggle's ink-800 body and ink-700 border).
 *
 * TWO TAPS, NO MODAL. Tap 1 arms it: the face fills SOLID brand green
 * (founder 2026-10-19: "solid green end button in second state, stay on
 * brand") — green-400 (#4ade80) with black text, the same fill-and-ink pair
 * the app's solid green buttons and live badges use, plus a soft green glow.
 * Tap 2 on the green face ends the space. There is no confirmation copy —
 * the colour change IS the warning, by design.
 *
 * PHONE WIDTHS (founder 2026-10-19): at 480px and below — every phone held
 * upright, the 440px Pro Max models included, where the room is a full-width modal and a linked token's $ticker
 * would otherwise shrink away beside the counts — the "End" label becomes an
 * X and the button a 26px square with the same rounded corners. Same
 * charcoal / solid green faces, same two taps and the same timers. It is a
 * viewport rule, not a token rule, so the button never changes shape when a
 * token is linked or unlinked mid-space; the desktop dock and modal render
 * the authored 520px frame and always show the label.
 *
 * What the spec leaves implicit, and this keeps safe:
 *   · an armed button falls back to charcoal after END_ARM_MS, so a stray
 *     tap minutes later cannot end a space nobody meant to end;
 *   · a second tap within END_GRACE_MS of arming is the tail of a
 *     double-tap, never a decision made after seeing green — it is ignored.
 *     The guard is TIME-based only: a click-count (event.detail) check
 *     would also refuse a deliberate second click from someone with a slow
 *     OS double-click setting, so End could never fire for them;
 *   · a HELD Enter / Space auto-repeats clicks; repeats are dropped, so a
 *     keyboard user needs two separate presses, like everyone else;
 *   · while the end request is in flight the button is busy, and if the
 *     server refuses (the room says so in its notice) it drops back to
 *     charcoal so the host can try again. */
const END_ARM_MS = 4000;
const END_GRACE_MS = 400;

function EndSpaceButton({ onEnd }: { onEnd: () => void | Promise<void> }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const armedAt = useRef(0);

  useEffect(() => {
    if (!armed || busy) return;
    const t = window.setTimeout(() => setArmed(false), END_ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed, busy]);

  return (
    <button
      type="button"
      aria-label={armed ? "End space — tap again to end it" : "End space"}
      aria-pressed={armed}
      aria-busy={busy || undefined}
      disabled={busy}
      data-testid="liveroom-end"
      data-armed={armed ? "true" : "false"}
      onKeyDown={(e) => {
        // A held key's auto-repeat would arm and then end in one press.
        if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      }}
      onClick={() => {
        if (busy) return;
        if (!armed) {
          armedAt.current = performance.now();
          setArmed(true);
          return;
        }
        if (performance.now() - armedAt.current < END_GRACE_MS) return;
        setBusy(true);
        void Promise.resolve(onEnd()).finally(() => {
          setBusy(false);
          setArmed(false);
        });
      }}
      className={cn(
        // -my-[3px]: a 26px face in a 20px margin box, the same overhang the
        // 32px avatar uses, so row 1 (and the title + video below it) stays
        // exactly where it is for the creator.
        "shrink-0 -my-[3px] h-[26px] px-3 max-[480px]:w-[26px] max-[480px]:px-0 rounded-md border text-[12px] font-extrabold tracking-wide inline-flex items-center justify-center transition active:scale-95 disabled:opacity-60",
        armed
          ? "bg-green-400 text-black border-green-400 shadow-[0_0_10px_rgba(74,222,128,0.45)]"
          : "bg-ink-800 text-ink-200 border-ink-700 hover:bg-ink-700"
      )}
    >
      <span className="max-[480px]:hidden">End</span>
      <X
        size={14}
        strokeWidth={3}
        aria-hidden
        className="hidden max-[480px]:block"
      />
    </button>
  );
}

/* Small muted dot separating the right-side metrics. */
function MetricDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("text-ink-500 text-[12px] leading-none", className)}
    >
      ·
    </span>
  );
}

/* ── AdDot — the green advertisements dot ─────────────────────────────
 * Shown (HOST-ONLY) at the far left of the metrics cluster (left of the
 * listeners count) when a host ad is enabled. Pulsing green with a glow;
 * native tooltip "Advertisements" on hover; tapping opens the Advertisements
 * manager window. */
function AdDot({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Advertisements"
      aria-label="Advertisements"
      className="shrink-0 inline-flex h-4 w-4 items-center justify-center rounded-full transition hover:scale-110"
    >
      <span
        className="h-2.5 w-2.5 rounded-full bg-green-400 animate-pulse"
        style={{
          boxShadow:
            "0 0 6px rgba(74, 222, 128, 0.95), 0 0 10px rgba(74, 222, 128, 0.6)",
        }}
      />
    </button>
  );
}

/* ── ListenerCount (MobileLiveLayout ~2862–2872) ──────────────────── */

function ListenerCount({ n }: { n: number }) {
  // Plain icon + number — no chrome plate, no border. Sits freely
  // on the chrome row alongside the LIVE pill / Σ button / A/V
  // toggle. The earlier plated treatment made the row feel busy
  // with three competing rectangles fighting for attention.
  return (
    <span className="inline-flex items-center gap-1 text-[13px] font-bold text-ink-300 shrink-0 tabular-nums">
      <Headphones size={13} />
      {formatCount(n)}
    </span>
  );
}

/* ── HeartCount (MobileLiveLayout ~2875–2888) ─────────────────────── */

const HeartCount = forwardRef<HTMLSpanElement, { n: number }>(
  function HeartCount({ n }, ref) {
    // Exact count (comma-separated) so every spammed heart is visible, with a
    // scale bump on each tick (keyed remount replays the bump).
    return (
      <span
        ref={ref}
        // Hidden on phone widths (≤480px): see the metrics cluster note.
        className="inline-flex items-center gap-1 text-[13px] font-bold text-pink-300 shrink-0 tabular-nums max-[480px]:hidden"
        title={`${n.toLocaleString()} hearts`}
        style={{ textShadow: "0 0 6px rgba(244, 114, 182, 0.4)" }}
      >
        <Heart size={13} fill="currentColor" />
        <span key={n} className="inline-block animate-sigma-count-bump">
          {n.toLocaleString()}
        </span>
      </span>
    );
  }
);

/* ── DiamondCount (NEW — mirrors HeartCount exactly) ──────────────────
 * Green sibling of HeartCount: lucide <Gem size={12}/>, text-green-300,
 * and a green textShadow. The room's Diamonds engagement signal. */

const DiamondCount = forwardRef<HTMLSpanElement, { n: number }>(
  function DiamondCount({ n }, ref) {
    return (
      <span
        ref={ref}
        className="inline-flex items-center gap-1 text-[13px] font-bold text-green-300 shrink-0 tabular-nums"
        title={`${n.toLocaleString()} diamonds`}
        style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.4)" }}
      >
        <Gem size={13} />
        <span key={n} className="inline-block animate-sigma-count-bump">
          {formatCount(n)}
        </span>
      </span>
    );
  }
);

/* ── LiveTitleRowMenu ─────────────────────────────────────────────────
 * The ⋯ overflow menu — COPIED from FixedTitleRowMenu
 * (MobileLiveLayout ~8332–9045). The dropdown shell + itemBase /
 * itemEnabled / itemDisabled classes + every real item's markup is
 * verbatim. Two changes:
 *   1. A NEW "Show in room" group is prepended at the top (Video /
 *      Chart / Pinned / Super Chat, Check on the active one), then a
 *      divider, then the real items.
 *   2. Handlers that need a live backend in the real room (Share Space
 *      composer, router-based Leave) are simplified to preview-safe
 *      versions; every className string is unchanged. */

// Pinned / Super Chat now live in the pull-down drawer, so the "Show in
// room" group is the video/chart layouts plus the Streamer Mode layouts
// (1 = PiP corner cam, 2 = bottom cam strip, 3 = split cams|share, 4 = three
// mid-shot cam frames in a centred row over a glowing world map — the same
// <MidShotCamRow/> the Four Mid-Shot Grid uses), Camera + Screen Share (small mid-shot
// cam left, hero share right, pixel world-swirl underlay), Four Mid-Shot Grid
// (four equal green-ringed cam boxes in a centred row over a ripple pattern),
// Plain Screen Share (full share, no cams), and Sigma (screen-share the live
// app itself). Every facecam area supports up to 4 speakers and is fed the one
// `videoParticipants` array, so they all populate together.
const CONTENT_MODE_ITEMS: { mode: ContentMode; label: string }[] = [
  { mode: "video", label: "Video" },
  { mode: "chart", label: "Chart" },
  { mode: "videochart", label: "Video + Chart" },
  { mode: "streamer", label: "Streamer Mode" },
  { mode: "streamer2", label: "Streamer Mode 2" },
  { mode: "streamer3", label: "Streamer Mode 3" },
  { mode: "streamer4", label: "Streamer Mode 4" },
  { mode: "camshare", label: "Camera + Screen Share" },
  // Deliberately NOT a near-name of the entry above: same two surfaces, opposite
  // treatment (edge-to-edge, no rings/frames), so the label leads with
  // "Full-Bleed" and states the split.
  { mode: "camsharefull", label: "Full-Bleed Cam + Share (30/70)" },
  // The three-way sibling of the entry above — same full-bleed treatment, a
  // host on BOTH sides of the share. The label states the split, same grammar.
  { mode: "camsharedual", label: "Dual Host + Screen Share (25/50/25)" },
  { mode: "quadcam", label: "Four Mid-Shot Grid" },
  { mode: "screenshare", label: "Screen Share" },
  { mode: "sigma", label: "Sigma" },
];

/* ── The three "Soon" scene-dressing entries (Lower Third / Brand Frame /
 * Guest Layout) were REMOVED here — array and render block both — and replaced
 * by the single OBS Capture page below. The reasoning: a host who wants
 * branded dressing already builds it in OBS, so one real "bring your OBS scene
 * in" entry beats three placeholders that each promised a separate editor. */

function LiveTitleRowMenu({
  isCreator,
  isHost,
  contentMode,
  onPickContentMode,
  onPickOverlay,
  activeOverlayUrl,
  onManageAds,
  coPilotEnabled,
  readAloudEnabled,
  showOverlayEnabled,
  pendingRequestsCount,
  onTapHostInfo,
  toggleReadAloud,
  toggleShowOverlay,
  onToggleCoPilot,
  onOpenMaxLoreEditor,
  onOpenRequests,
  muteAllSpeakers,
  unmuteAllSpeakers,
  endSpace,
  onLeave,
  onEditTitle,
  onRemoveToken,
  hasToken,
  roomId,
}: {
  isCreator: boolean;
  isHost: boolean;
  contentMode: ContentMode;
  onPickContentMode: (mode: ContentMode) => void;
  onPickOverlay?: (url: string | null) => void;
  activeOverlayUrl?: string | null;
  onManageAds?: () => void;
  onRemoveToken?: () => void;
  hasToken?: boolean;
  coPilotEnabled?: boolean;
  readAloudEnabled?: boolean;
  showOverlayEnabled?: boolean;
  pendingRequestsCount?: number;
  onTapHostInfo?: () => void;
  toggleReadAloud?: () => void;
  toggleShowOverlay?: () => void;
  onToggleCoPilot?: (next: boolean) => void | Promise<void>;
  onOpenMaxLoreEditor?: () => void;
  onOpenRequests?: () => void;
  muteAllSpeakers?: () => void | Promise<void>;
  unmuteAllSpeakers?: () => void | Promise<void>;
  endSpace?: () => void | Promise<void>;
  onLeave?: () => void;
  onEditTitle?: () => void;
  roomId?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Which "page" the menu shows. "advanced" REPLACES the main list with the
  // content-mode options in place (same box + position) instead of expanding
  // inline — navigating a page, not adding height.
  const [view, setView] = useState<"main" | "advanced" | "overlays" | "obs">(
    "main"
  );
  // The host's saved overlay Presets (localStorage store shared with the
  // create-a-space Advanced → Custom Overlays section).
  const { overlays } = useCustomOverlays();
  // The Sigma-overlays master switch (localStorage, shared with the chat
  // drawer's Broadcast section). OFF by default.
  const sigmaOverlays = useSigmaOverlaysEnabled();
  // "Show Speaker Bubbles" — the @handle + affiliate-badge bubbles on the camera
  // tiles (localStorage, read directly by VideoStageGrid). ON by default: ON is
  // the room's existing behaviour, so OFF has to be the deliberate act.
  const speakerBubbles = useSpeakerBubbles();
  // "Super Chat Screen Slides" — the slide-across notification only, NOT Super
  // Chats (localStorage, read directly by ContentSlot). ON by default.
  const superChatSlides = useSuperChatSlides();
  // The host's saved OBS browser-source scenes + which one is selected
  // (localStorage, same discipline). See useObsScenes' header for the honest
  // account of what selecting one does and does not do.
  const obs = useObsScenes();
  // OBS page form state — the pasted URL, its optional name, and the last
  // validation error. Local to the menu; nothing here touches room state.
  const [obsUrl, setObsUrl] = useState("");
  const [obsName, setObsName] = useState("");
  const [obsError, setObsError] = useState<string | null>(null);
  // Inline rename of a saved scene (one row at a time).
  const [obsRenamingId, setObsRenamingId] = useState<string | null>(null);
  const [obsRenameDraft, setObsRenameDraft] = useState("");

  const saveObsScene = () => {
    const result = obs.add(obsUrl, obsName);
    if ("error" in result) {
      setObsError(result.error);
      return;
    }
    setObsError(null);
    setObsUrl("");
    setObsName("");
    flashItemToast(
      `Saved “${result.scene.name}”. The URL is stored and selectable — the room's video feed is NOT switched to it yet.`
    );
  };
  // ⚠️ AUDIENCE GATING. Advanced / Overlays / OBS are host-only pages: their
  // entry rows live inside the `isHost &&` block and `view` resets to "main"
  // every time the menu opens. This closes the one remaining seam — losing
  // host while a page is already open — by snapping back to the main list, so
  // a demoted user cannot be left holding broadcast controls.
  useEffect(() => {
    if (!isHost) setView("main");
  }, [isHost]);

  // ── Advanced camera-layout hover preview ──────────────────────────────
  // Which layout row is hovered/focused, plus the row's viewport rect for the
  // portalled card to anchor against. NOT CSS :hover — React handlers, so the
  // same state drives pointer hover AND keyboard focus with one code path.
  // Rendering it as state (rather than an always-mounted opacity-0 tooltip) is
  // what keeps its layout contribution at exactly zero.
  const [modePreview, setModePreview] = useState<{
    mode: ContentMode;
    label: string;
    rect: DOMRect;
  } | null>(null);
  // Drop the card whenever the menu closes or leaves the Advanced page — the
  // rows unmount without firing mouseleave/blur in those transitions.
  useEffect(() => {
    setModePreview(null);
  }, [view, open]);

  // Max AI stays an inline accordion on the main page.
  const [maxAiOpen, setMaxAiOpen] = useState(false);

  // ⚠️ PUSH "READ SUPER CHATS ALOUD" INTO THE VOICE LAYER.
  // This switch is the authoritative answer to "may Max read super chats out
  // loud?", but it only ever gated whether the READ-ALOUD FEATURE fired — the
  // voice module itself had no idea it existed. So turning it off did not stop
  // an utterance already in flight, and any other path into speakText ignored
  // it entirely. That is how Max ended up reading super chats for 45 minutes
  // with no way to shut him up.
  //
  // `setVoiceGate` cancels in-flight speech on the transition into silence, so
  // flipping this OFF now cuts him off mid-sentence instead of at the end of
  // the queue.
  //
  // Guarded on `typeof === "boolean"`: a room that does not own this switch
  // (toggleReadAloud undefined) must not be forced into either state.
  const ownsVoiceGateRef = useRef(false);
  useEffect(() => {
    if (typeof readAloudEnabled !== "boolean") return;
    ownsVoiceGateRef.current = true;
    setVoiceGate({ muted: !readAloudEnabled });
  }, [readAloudEnabled]);
  // Clear OUR axis on unmount, the way the sibling gate writers do
  // (MaxStageChatDrawer, ChatDrawer). The gate is module-global and this toggle
  // defaults OFF, so without this, merely OPENING a live room mutes Max on
  // every other voice surface (MaxAIModal, the co-pilot drawer) for the rest of
  // the session — leaving the room never gave the mute back. Only a room that
  // actually owns the switch resets it, mirroring the guard above.
  useEffect(() => {
    return () => {
      if (ownsVoiceGateRef.current) setVoiceGate({ muted: false });
    };
  }, []);

  const [shareCopied, setShareCopied] = useState(false);
  // Local mute-all state — flips between "Mute" and "Unmute" so a
  // single menu item replaces the previous pair.
  const [allMuted, setAllMuted] = useState(false);
  // Leave (non-creator). Embedded rooms must CLOSE the controller surface —
  // otherwise the room modal stays mounted over whatever page loads next — so
  // the wired onLeave (LiveRoomController.close) wins; the standalone preview
  // falls back to navigating to the /streams directory.
  const leaveSpace = () => {
    if (onLeave) onLeave();
    else router.push("/streams");
  };

  // In the real room this is Video / STAGE only; the preview keeps it
  // simple and always allows the Super Chat Ticker toggle state. We
  // reuse the same viewMode gating shape so the item markup is
  // identical, defaulting to AUDIO (item hidden) unless the host is on.
  const viewMode: ViewMode = "AUDIO";

  // Mute / Unmute item gating — a HOST-ONLY control (the acting host, via
  // isCreator), only in Audio mode. A handed-off ex-host (co-host) loses it.
  const showMuteControls = isCreator && viewMode === "AUDIO";
  const canToggleMute = !!muteAllSpeakers || !!unmuteAllSpeakers;
  const onToggleMuteAll = () => {
    if (allMuted) {
      if (unmuteAllSpeakers) void unmuteAllSpeakers();
      setAllMuted(false);
    } else {
      if (muteAllSpeakers) void muteAllSpeakers();
      setAllMuted(true);
    }
  };

  // Share — copies the room's REAL link: the /streams/[id] deep link when the
  // controller opened a room, else the current page URL (standalone preview).
  // Never a placeholder string — the "Link copied!" confirmation must be true.
  // The confirmation is a TOAST, not the menu item's own label: picking the
  // item closes the panel in the same commit, so the `shareCopied` label below
  // could never render (the panel is gone 1800ms before it settles). A blocked
  // or missing clipboard now says so instead of failing silently.
  const onShare = async () => {
    try {
      if (!navigator?.clipboard?.writeText) {
        flashItemToast("Couldn't copy the link");
        return;
      }
      const url = roomId
        ? `${window.location.origin}/streams/${roomId}`
        : window.location.href;
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      flashItemToast("Link copied");
      window.setTimeout(() => setShareCopied(false), 1800);
    } catch {
      flashItemToast("Couldn't copy the link");
    }
  };

  // Shared classes for a regular menuitem button (non-destructive).
  const itemBase =
    "w-full text-left px-3 py-2 text-[13px] font-semibold transition";
  // Nested (submenu) item — deeper left indent + tighter height so it reads
  // as a child of the Advanced / Max AI parent row.
  const subItemBase =
    "w-full text-left pl-9 pr-3 py-1.5 text-[13px] font-semibold transition";
  const itemEnabled = "text-ink-100 hover:bg-ink-800";
  const itemDisabled = "text-ink-500 cursor-not-allowed";

  // Max AI section — HOST-ONLY (acting host via isCreator); a handed-off
  // ex-host (co-host) no longer manages Max. It used to also require that at
  // least one child would render, since every child was prop-driven and the
  // section would otherwise be an empty accordion. "Super Chat Screen Slides"
  // is backed by a localStorage store rather than a prop, so it ALWAYS renders
  // — the section now has a child unconditionally, and the extra clause would
  // only serve to hide the founder's new switch in a room that happens not to
  // pass the Read Aloud / Overlay / Co-Pilot callbacks. `isCreator` alone is
  // the honest gate.
  const showMaxAiSection = isCreator;

  return (
    <div className="relative shrink-0 mt-0.5">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          // Always (re)open on the main page with Max AI collapsed.
          setView("main");
          setMaxAiOpen(false);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Room options"
        title="Options"
        className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
      >
        <MoreVertical size={18} strokeWidth={2.5} aria-hidden />
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div
            role="menu"
            // Stronger border so the panel reads clearly against any
            // background — 2px ring at white/25 plus a subtle inset
            // highlight to lift it off the page.
            className={cn(
              "absolute right-0 top-full mt-1 z-50 rounded-xl border-2 border-white/25 bg-ink-800 backdrop-blur-md shadow-2xl py-1",
              // The OBS page carries a URL field, so it needs a fixed, wider
              // box than the label-only pages. Same shell recipe otherwise.
              view === "obs" ? "w-[288px]" : "min-w-[200px]"
            )}
            style={{
              boxShadow:
                "0 12px 28px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
            }}
          >
            {view === "advanced" ? (
              /* ADVANCED PAGE — replaces the main list in place (same box +
                 position). The back header returns to the main page; the
                 content-mode options sit below it. This SWAPS the page — it
                 never grows the menu's height. */
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setView("main")}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <ChevronLeft size={15} className="text-ink-300 shrink-0" />
                  <span className="flex-1 font-bold">Advanced</span>
                </button>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                {CONTENT_MODE_ITEMS.map(({ mode, label }) => {
                  const active = contentMode === mode;
                  const previewed = modePreview?.mode === mode;
                  // Hover AND focus open the schematic preview (these rows are
                  // Tab-reachable), and both close it the same way. Nothing new
                  // is focusable: the handlers hang off the EXISTING buttons,
                  // and this whole page is inside the `isHost &&` block, so
                  // audience gating is still satisfied by construction.
                  const show = (el: HTMLButtonElement) =>
                    setModePreview({
                      mode,
                      label,
                      rect: el.getBoundingClientRect(),
                    });
                  const hide = () =>
                    setModePreview((p) => (p?.mode === mode ? null : p));
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      aria-describedby={
                        previewed ? CONTENT_MODE_PREVIEW_ID : undefined
                      }
                      onClick={() => {
                        setOpen(false);
                        onPickContentMode(mode);
                      }}
                      onMouseEnter={(e) => show(e.currentTarget)}
                      onMouseLeave={hide}
                      onFocus={(e) => show(e.currentTarget)}
                      onBlur={hide}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2",
                        // Keyboard focus gets the SAME tint the mouse already
                        // gets from itemEnabled's hover: — no new value.
                        previewed && "bg-ink-800"
                      )}
                    >
                      <span className="flex-1">{label}</span>
                      {active && (
                        <Check size={14} className="text-green-300 shrink-0" />
                      )}
                    </button>
                  );
                })}
                {/* The preview card — portalled to <body>, position:fixed,
                    mounted ONLY while a row is hovered/focused, so it adds
                    nothing to this menu's layout or scrollWidth. */}
                {modePreview && (
                  <ContentModePreviewCard
                    key={modePreview.mode}
                    mode={modePreview.mode}
                    label={modePreview.label}
                    anchor={modePreview.rect}
                  />
                )}
              </>
            ) : view === "overlays" ? (
              /* OVERLAYS PAGE — same in-place page swap as Advanced. Back
                 header, the Sigma-overlays master switch, then FOUR Preset
                 slots filled from the host's saved custom overlays (preloaded
                 in a space's Advanced → Custom Overlays). Picking a Preset
                 activates that branded image over the video; "No overlay"
                 clears it. */
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setView("main")}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <ChevronLeft size={15} className="text-ink-300 shrink-0" />
                  <span className="flex-1 font-bold">Overlays</span>
                </button>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                {/* ── Sigma overlays — the master switch ────────────────────
                    Turning this ON is what makes the OCV 1..4 buttons exist in
                    the chat drawer's Requests → BROADCAST section; OFF, they
                    are not rendered at all. It is FIRST on the page and uses
                    the room's existing menu-toggle recipe (menuitemcheckbox +
                    the On/Off pill from the Max AI toggles), so it is the
                    first thing a host meets here and needs no new grammar.

                    HOST-ONLY, twice over: this whole page is only reachable
                    from the `isHost` block on the main page, and the row
                    itself is gated again below — belt and braces, since it
                    controls what the audience-facing broadcast can show. */}
                {isHost && (
                  <>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={sigmaOverlays.enabled}
                      onClick={() => {
                        const next = sigmaOverlays.toggle();
                        flashItemToast(
                          next
                            ? "Sigma overlays on — OCV 1–4 now show in the chat drawer's Broadcast section. The channels are placeholders; no overlay is switched yet."
                            : "Sigma overlays off — the OCV 1–4 buttons are hidden."
                        );
                      }}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <span className="flex-1">Sigma overlays</span>
                      <span
                        aria-hidden
                        className={cn(
                          "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                          sigmaOverlays.enabled
                            ? "bg-green-500/20 text-green-300 border border-green-500/40"
                            : "bg-ink-800 text-ink-400 border border-ink-700"
                        )}
                      >
                        {sigmaOverlays.enabled ? "On" : "Off"}
                      </span>
                    </button>
                    <p className="px-3 pb-1.5 text-[11px] leading-snug text-ink-500">
                      Shows the OCV 1–4 channel buttons in the chat
                      drawer&apos;s Broadcast section.{" "}
                      <span className="text-amber-300">
                        The channels are placeholders — switching one does not
                        change the video yet.
                      </span>
                    </p>
                    <div
                      className="my-1 mx-2 h-px bg-white/10"
                      role="separator"
                      aria-hidden
                    />
                  </>
                )}
                {/* No overlay — clears the active Preset. */}
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!activeOverlayUrl}
                  onClick={() => {
                    onPickOverlay?.(null);
                    setOpen(false);
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2.5"
                  )}
                >
                  <span className="h-7 w-10 shrink-0 rounded-md bg-ink-800/60 ring-1 ring-white/5 flex items-center justify-center text-[10px] text-ink-500">
                    Off
                  </span>
                  <span className="flex-1">No overlay</span>
                  {!activeOverlayUrl && (
                    <Check size={15} className="text-green-400 shrink-0" />
                  )}
                </button>
                {/* FOUR Preset slots — a saved overlay fills each in order;
                    empty slots read "empty" (add them in space settings).

                    COLOUR PAIRING: every Preset carries the colour of the OCV
                    channel with the same number (yellow / green / orange /
                    blue) — a dot + an "OCV n" tag + a matching thumbnail ring,
                    so a host can eyeball which Overlays row a drawer button
                    belongs to. The colours come from the SAME OCV_CHANNELS
                    array the drawer buttons use, so they cannot drift. Four
                    slots, four channels, no leftover: the old unpaired Preset 5
                    is gone. An overlay saved under that old cap is NOT deleted
                    — it simply has no row here; see useCustomOverlays. */}
                {Array.from({ length: MAX_OVERLAYS }).map((_, i) => {
                  const ov = overlays[i];
                  const ch = ocvChannelForPreset(i);
                  // The shared visual anchor — identical dot + label on both
                  // surfaces. Rendered on filled AND empty rows, because the
                  // pairing has to be readable before any overlay is loaded.
                  const ocvTag = ch && (
                    <span
                      title={ch.title}
                      className={cn(
                        "ml-1.5 inline-flex shrink-0 items-center gap-1 align-middle text-[9px] font-bold uppercase tracking-wide",
                        ch.text
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn("h-1.5 w-1.5 rounded-full", ch.dot)}
                      />
                      {ch.label}
                    </span>
                  );
                  if (!ov) {
                    return (
                      <div
                        key={`preset-empty-${i}`}
                        className={cn(
                          itemBase,
                          itemDisabled,
                          "flex items-center gap-2.5"
                        )}
                      >
                        <span
                          className={cn(
                            "h-7 w-10 shrink-0 rounded-md bg-ink-800/50 ring-1",
                            ch ? ch.ring : "ring-white/5"
                          )}
                        />
                        <span className="flex-1">
                          Preset {i + 1}
                          {ocvTag}
                        </span>
                        <span className="text-[10px] text-ink-600">empty</span>
                      </div>
                    );
                  }
                  const active = activeOverlayUrl === ov.url;
                  return (
                    <button
                      key={ov.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        onPickOverlay?.(ov.url);
                        setOpen(false);
                      }}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2.5"
                      )}
                    >
                      <span
                        className={cn(
                          "h-7 w-10 shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1",
                          ch ? ch.ring : "ring-white/10"
                        )}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={ov.url}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      </span>
                      <span className="flex-1 truncate">
                        Preset {i + 1}
                        {ocvTag}
                        {ov.name && (
                          <span className="text-ink-500"> · {ov.name}</span>
                        )}
                      </span>
                      {active && (
                        <Check size={15} className="text-green-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
                {overlays.length === 0 && (
                  <div className="px-3 pt-1.5 pb-1 text-[11px] leading-snug text-ink-500">
                    Preload branded overlays in a space&apos;s{" "}
                    <span className="text-ink-300">
                      Advanced → Custom Overlays
                    </span>{" "}
                    settings — they show up here as Presets.
                  </div>
                )}
              </>
            ) : view === "obs" ? (
              /* OBS CAPTURE PAGE — the same in-place page swap as Advanced and
                 Overlays (back header, then the page's own body). A host who
                 already runs OBS pastes their scene's browser source URL here,
                 names it, keeps several, and selects which one is armed.

                 ⚠️ HONEST SCOPE — the on-screen note says the same thing.
                 Validate / save / name / list / select / remove are all REAL
                 and persist across reloads (localStorage, see useObsScenes).
                 The media-ingest step — actually pulling that URL and
                 publishing it as the room's video track — does not exist in
                 this repo, so selecting a scene records the host's intent and
                 the video panel is unchanged. */
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setView("main")}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <ChevronLeft size={15} className="text-ink-300 shrink-0" />
                  <span className="flex-1 font-bold">OBS Capture</span>
                </button>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <p className="px-3 pb-1.5 text-[11px] leading-snug text-ink-500">
                  Pipe a pre-built OBS scene — cameras, cuts, your own overlays
                  — in as the room&apos;s primary feed.{" "}
                  <span className="text-amber-300">
                    Scenes save and select here, but the ingest that swaps the
                    room&apos;s video is not connected yet.
                  </span>
                </p>

                {/* Not capturing — clears the selection. Mirrors the Overlays
                    page's "No overlay" row exactly. */}
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!obs.activeId}
                  onClick={() => {
                    obs.select(null);
                    flashItemToast(
                      "OBS Capture off — the room keeps its current video source."
                    );
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2.5"
                  )}
                >
                  <span className="h-7 w-10 shrink-0 rounded-md bg-ink-800/60 ring-1 ring-white/5 flex items-center justify-center text-[10px] text-ink-500">
                    Off
                  </span>
                  <span className="flex-1">Not capturing</span>
                  {!obs.activeId && (
                    <Check size={15} className="text-green-400 shrink-0" />
                  )}
                </button>

                {/* Saved scenes — select / rename / remove. A row is a DIV with
                    sibling buttons, never a button inside a button (that pair
                    is a hydration error). */}
                {obs.scenes.map((scene) => {
                  const active = obs.activeId === scene.id;
                  const renaming = obsRenamingId === scene.id;
                  let sceneHost = scene.url;
                  try {
                    sceneHost = new URL(scene.url).host;
                  } catch {
                    /* stored URLs are validated on write and on read — this is
                       belt and braces so a row can never throw */
                  }
                  return (
                    <div
                      key={scene.id}
                      className="flex items-center gap-0.5 pr-1.5"
                    >
                      {renaming ? (
                        <input
                          autoFocus
                          value={obsRenameDraft}
                          onChange={(e) => setObsRenameDraft(e.target.value)}
                          onBlur={() => {
                            obs.rename(scene.id, obsRenameDraft);
                            setObsRenamingId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "Escape") {
                              e.preventDefault();
                              if (e.key === "Enter") {
                                obs.rename(scene.id, obsRenameDraft);
                              }
                              setObsRenamingId(null);
                            }
                          }}
                          aria-label={`Rename ${scene.name}`}
                          maxLength={MAX_OBS_NAME_LEN}
                          className="mx-3 my-1 h-8 flex-1 min-w-0 rounded-lg border border-ink-700 bg-ink-950 px-2 text-[13px] text-white placeholder:text-ink-500 transition focus:border-green-400/60 focus:outline-none"
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            title={scene.url}
                            onClick={() => {
                              obs.select(scene.id);
                              flashItemToast(
                                `“${scene.name}” selected as the OBS source. Saved and remembered — the room's video feed is NOT switched to it yet.`
                              );
                            }}
                            className={cn(
                              itemBase,
                              itemEnabled,
                              "flex min-w-0 flex-1 items-center gap-2.5"
                            )}
                          >
                            <span
                              className={cn(
                                "flex h-7 w-10 shrink-0 items-center justify-center rounded-md bg-ink-950 ring-1",
                                active
                                  ? "ring-green-400/50 text-green-300"
                                  : "ring-white/10 text-ink-400"
                              )}
                            >
                              <MonitorPlay size={14} aria-hidden />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate">
                                {scene.name}
                              </span>
                              <span className="block truncate text-[10px] font-medium text-ink-500">
                                {sceneHost}
                              </span>
                            </span>
                            {active && (
                              <Check
                                size={15}
                                className="text-green-400 shrink-0"
                              />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setObsRenameDraft(scene.name);
                              setObsRenamingId(scene.id);
                            }}
                            aria-label={`Rename ${scene.name}`}
                            title="Rename"
                            className="shrink-0 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-700 hover:text-white"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => obs.remove(scene.id)}
                            aria-label={`Remove ${scene.name}`}
                            title="Remove"
                            className="shrink-0 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-700 hover:text-red-300"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}

                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />

                {/* Add a scene — paste, optionally name, save. */}
                <div className="px-3 pt-0.5 pb-1">
                  <input
                    value={obsUrl}
                    onChange={(e) => {
                      setObsUrl(e.target.value);
                      if (obsError) setObsError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        saveObsScene();
                      }
                    }}
                    type="url"
                    inputMode="url"
                    placeholder="Browser source URL — https://…"
                    aria-label="OBS browser source URL"
                    aria-invalid={!!obsError}
                    disabled={obs.isFull}
                    className="h-9 w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 text-[13px] text-white placeholder:text-ink-500 transition focus:border-green-400/60 focus:outline-none disabled:opacity-50"
                  />
                  <input
                    value={obsName}
                    onChange={(e) => setObsName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        saveObsScene();
                      }
                    }}
                    placeholder="Scene name (optional)"
                    aria-label="OBS scene name"
                    maxLength={MAX_OBS_NAME_LEN}
                    disabled={obs.isFull}
                    className="mt-1.5 h-9 w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 text-[13px] text-white placeholder:text-ink-500 transition focus:border-green-400/60 focus:outline-none disabled:opacity-50"
                  />
                  {obsError && (
                    <p
                      role="alert"
                      className="mt-1.5 text-[11px] leading-snug text-rose-300"
                    >
                      {obsError}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={saveObsScene}
                    disabled={obs.isFull}
                    className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-ink-600 px-3 py-2 text-[13px] font-semibold text-ink-200 transition hover:border-green-400/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {obs.isFull ? (
                      <>All {MAX_OBS_SCENES} scene slots used</>
                    ) : (
                      <>
                        <MonitorPlay size={15} /> Save scene
                      </>
                    )}
                  </button>
                  <p className="mt-1.5 text-[11px] leading-snug text-ink-500">
                    In OBS: right-click your scene →{" "}
                    <span className="text-ink-300">
                      Copy browser source URL
                    </span>
                    , or paste any hosted overlay page. Keep up to{" "}
                    {MAX_OBS_SCENES} and switch between them here.
                  </p>
                </div>
              </>
            ) : (
              <>
                {/* 1. Host Info — at the very top of the menu. */}
                {onTapHostInfo && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      onTapHostInfo();
                    }}
                    className={cn(itemBase, itemEnabled)}
                  >
                    Host Info
                  </button>
                )}

                {/* Remove Token — HOST-ONLY, only when a token is attached.
                    Detaches the current token. Linking / changing a token now
                    lives inside the DEX/Decks drawer's + menu, so it's no longer
                    duplicated here. */}
                {isCreator && hasToken && onRemoveToken && (
                  <>
                    {onTapHostInfo && (
                      <div
                        className="my-1 mx-2 h-px bg-white/10"
                        role="separator"
                        aria-hidden
                      />
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpen(false);
                        onRemoveToken();
                      }}
                      className={cn(
                        itemBase,
                        "flex items-center gap-2 text-rose-300 hover:bg-rose-500/10"
                      )}
                    >
                      <Unlink size={15} className="shrink-0" />
                      <span className="flex-1">Remove Token</span>
                    </button>
                  </>
                )}

                {/* 2. Advanced + 3. Overlays — broadcast controls (content-mode
                layouts + video overlays), so HOST / CO-HOST ONLY. Audience
                members only ever see Host Info · Share Space · Leave Space. */}
                {isHost && (
                  <>
                    {onTapHostInfo && (
                      <div
                        className="my-1 mx-2 h-px bg-white/10"
                        role="separator"
                        aria-hidden
                      />
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      aria-haspopup="menu"
                      onClick={() => setView("advanced")}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <Video size={15} className="text-ink-300 shrink-0" />
                      <span className="flex-1">Advanced</span>
                      <ChevronRight
                        size={14}
                        className="text-ink-400 shrink-0"
                        aria-hidden
                      />
                    </button>

                    {/* Overlays — navigates to the Overlays PAGE (the Sigma
                    overlays switch + four Preset slots) with the same in-place
                    page swap as Advanced. Uses
                    the same Video icon as the Advanced Video menu. */}
                    <button
                      type="button"
                      role="menuitem"
                      aria-haspopup="menu"
                      onClick={() => setView("overlays")}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <Video size={15} className="text-ink-300 shrink-0" />
                      <span className="flex-1">Overlays</span>
                      <ChevronRight
                        size={14}
                        className="text-ink-400 shrink-0"
                        aria-hidden
                      />
                    </button>

                    {/* OBS Capture — navigates to the OBS PAGE (paste / name /
                    keep / select a browser-source URL) with the same in-place
                    page swap as Advanced and Overlays. Same isHost gate, so an
                    audience member never gets the URL field in the DOM. The
                    selected scene's name rides on the row so the host can see
                    what is armed without opening the page. */}
                    <button
                      type="button"
                      role="menuitem"
                      aria-haspopup="menu"
                      onClick={() => setView("obs")}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <MonitorPlay
                        size={15}
                        className="text-ink-300 shrink-0"
                      />
                      <span className="flex-1">OBS Capture</span>
                      {obs.activeScene && (
                        <span className="max-w-[84px] truncate text-[11px] text-ink-500">
                          {obs.activeScene.name}
                        </span>
                      )}
                      <ChevronRight
                        size={14}
                        className="text-ink-400 shrink-0"
                        aria-hidden
                      />
                    </button>

                    {/* ── Show Speaker Bubbles ──────────────────────────────
                        The @handle + affiliate-badge bubbles on the camera
                        tiles. OFF hides them COMPLETELY — VideoStageGrid stops
                        rendering the chip and its lower-third scrim, in every
                        cam layout (video, videochart, Streamer 1–4, camshare,
                        camsharefull, camsharedual, quadcam), because that one
                        tile is the only place they are drawn. ON restores
                        today's behaviour exactly: reveal on speech, fade 4s
                        after silence — the fade logic itself is never touched.

                        HOST-ONLY, and inside the SAME `isHost` block as
                        Advanced / Overlays / OBS: what is burned over the video
                        feed is a production choice, not a viewer preference, so
                        it follows its neighbours. An audience member never gets
                        the row in the DOM — nothing to `inert`.

                        A direct toggle among page-navigation rows, so it sits
                        after them behind a separator rather than being mistaken
                        for a fourth sub-page. Uses the room's standard
                        menuitemcheckbox + On/Off pill recipe (the same one as
                        Sigma overlays and the Max AI toggles) and keeps the menu
                        OPEN, so a host can flip it and watch the tiles change. */}
                    <div
                      className="my-1 mx-2 h-px bg-white/10"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={speakerBubbles.enabled}
                      onClick={() => {
                        const next = speakerBubbles.toggle();
                        flashItemToast(
                          next
                            ? "Speaker bubbles on — the @handle and badge bubble shows while someone is speaking, then fades."
                            : "Speaker bubbles off — no @handle or badge bubbles on any camera tile."
                        );
                      }}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <Tag size={15} className="text-ink-300 shrink-0" />
                      <span className="flex-1">Show Speaker Bubbles</span>
                      <span
                        aria-hidden
                        className={cn(
                          "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                          speakerBubbles.enabled
                            ? "bg-green-500/20 text-green-300 border border-green-500/40"
                            : "bg-ink-800 text-ink-400 border border-ink-700"
                        )}
                      >
                        {speakerBubbles.enabled ? "On" : "Off"}
                      </span>
                    </button>
                  </>
                )}

                {/* Advertisements — HOST-ONLY. Opens the ad manager (play /
                    enable / remove). Uploading ads happens in the space's
                    Advanced → Advertisements settings. */}
                {isCreator && onManageAds && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      onManageAds();
                    }}
                    className={cn(
                      itemBase,
                      itemEnabled,
                      "flex items-center gap-2"
                    )}
                  >
                    <Megaphone size={15} className="text-ink-300 shrink-0" />
                    <span className="flex-1">Advertisements</span>
                  </button>
                )}

                {/* 4. Max AI — nested co-host controls (Read Aloud / Co-Pilot /
                Edit Lore). Same accordion. The two toggles keep the menu open
                so flipping Co-Pilot reveals "Edit Max AI Lore" inline. */}
                {showMaxAiSection && (
                  <>
                    <div
                      className="my-1 mx-2 h-px bg-white/10"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={maxAiOpen}
                      onClick={() => setMaxAiOpen((v) => !v)}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <Bot size={15} className="text-ink-300 shrink-0" />
                      <span className="flex-1">Maxx AI</span>
                      <ChevronDown
                        size={14}
                        className="text-ink-400 shrink-0 transition-transform duration-200"
                        style={{
                          transform: maxAiOpen
                            ? "rotate(0deg)"
                            : "rotate(-90deg)",
                        }}
                        aria-hidden
                      />
                    </button>

                    {maxAiOpen && (
                      <>
                        {/* Read Super Chats Aloud — toggle (keeps menu open). */}
                        {toggleReadAloud && (
                          <button
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={!!readAloudEnabled}
                            onClick={() => toggleReadAloud()}
                            className={cn(
                              subItemBase,
                              itemEnabled,
                              "flex items-center gap-2"
                            )}
                          >
                            <span className="flex-1">
                              Read Super Chats Aloud
                            </span>
                            <span
                              aria-hidden
                              className={cn(
                                "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                                readAloudEnabled
                                  ? "bg-green-500/20 text-green-300 border border-green-500/40"
                                  : "bg-ink-800 text-ink-400 border border-ink-700"
                              )}
                            >
                              {readAloudEnabled ? "On" : "Off"}
                            </span>
                          </button>
                        )}

                        {/* Show Super Chats as Overlay — toggle (keeps menu
                            open). When on, each incoming Super Chat types out as
                            a banner over the video. */}
                        {toggleShowOverlay && (
                          <button
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={!!showOverlayEnabled}
                            onClick={() => toggleShowOverlay()}
                            className={cn(
                              subItemBase,
                              itemEnabled,
                              "flex items-center gap-2"
                            )}
                          >
                            <span className="flex-1">
                              Show Super Chats as Overlay
                            </span>
                            <span
                              aria-hidden
                              className={cn(
                                "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                                showOverlayEnabled
                                  ? "bg-green-500/20 text-green-300 border border-green-500/40"
                                  : "bg-ink-800 text-ink-400 border border-ink-700"
                              )}
                            >
                              {showOverlayEnabled ? "On" : "Off"}
                            </span>
                          </button>
                        )}

                        {/* ── Super Chat Screen Slides ──────────────────────
                            ⚠️ THIS DOES NOT DISABLE SUPER CHATS. OFF suppresses
                            ONE thing: SuperChatSlideIn, the 52px green bar that
                            slides across the top of the video. The Super Chat
                            still arrives, still awards, still files into the
                            content drawer's Super Chats pager, still reads
                            aloud, and still types out if "Show Super Chats as
                            Overlay" (the row above) is on — that is a separate
                            switch and this one must not touch it. The composer,
                            the sender's diamond celebration and the expanded
                            modal are all untouched too.

                            Sits inside the Max AI section per the ask, which is
                            already gated on `isCreator`, so it inherits that
                            host-only gate. Keeps the menu open like its two
                            siblings, so a host can flip it and watch the next
                            Super Chat land. */}
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={superChatSlides.enabled}
                          onClick={() => {
                            const next = superChatSlides.toggle();
                            flashItemToast(
                              next
                                ? "Super Chat screen slides on — incoming Super Chats slide across the video again."
                                : "Super Chat screen slides off — Super Chats still arrive and file into the drawer; only the on-screen slide is hidden."
                            );
                          }}
                          className={cn(
                            subItemBase,
                            itemEnabled,
                            "flex items-center gap-2"
                          )}
                        >
                          <span className="flex-1">
                            Super Chat Screen Slides
                          </span>
                          <span
                            aria-hidden
                            className={cn(
                              "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                              superChatSlides.enabled
                                ? "bg-green-500/20 text-green-300 border border-green-500/40"
                                : "bg-ink-800 text-ink-400 border border-ink-700"
                            )}
                          >
                            {superChatSlides.enabled ? "On" : "Off"}
                          </span>
                        </button>

                        {/* Max AI Co-Pilot — host-only toggle (keeps menu open). */}
                        {onToggleCoPilot && isCreator && (
                          <button
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={!!coPilotEnabled}
                            onClick={() =>
                              void onToggleCoPilot(!coPilotEnabled)
                            }
                            className={cn(
                              subItemBase,
                              itemEnabled,
                              "flex items-center gap-2"
                            )}
                          >
                            <span className="flex-1">Maxx AI Co-Pilot</span>
                            <span
                              aria-hidden
                              className={cn(
                                "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                                coPilotEnabled
                                  ? "bg-green-500/20 text-green-300 border border-green-500/40"
                                  : "bg-ink-800 text-ink-400 border border-ink-700"
                              )}
                            >
                              {coPilotEnabled ? "On" : "Off"}
                            </span>
                          </button>
                        )}

                        {/* Edit Max AI Lore — only when Co-Pilot is ON. */}
                        {onOpenMaxLoreEditor && isCreator && coPilotEnabled && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpen(false);
                              onOpenMaxLoreEditor();
                            }}
                            className={cn(
                              subItemBase,
                              itemEnabled,
                              "flex items-center gap-2"
                            )}
                          >
                            <span className="flex-1">Edit Maxx AI Lore</span>
                            <span
                              aria-hidden
                              className="text-[10px] uppercase tracking-wider text-green-300/70 font-bold"
                            >
                              Edit
                            </span>
                          </button>
                        )}
                      </>
                    )}
                  </>
                )}

                {/* Mute All Speakers — Audio + on-stage only. */}
                {showMuteControls && (
                  <>
                    <div
                      className="my-1 mx-2 h-px bg-white/10"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpen(false);
                        onToggleMuteAll();
                      }}
                      disabled={!canToggleMute}
                      className={cn(
                        itemBase,
                        canToggleMute ? itemEnabled : itemDisabled
                      )}
                    >
                      {allMuted ? "Unmute All Speakers" : "Mute All Speakers"}
                    </button>
                  </>
                )}

                {/* 5. Share Space — always available. */}
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    // Copy FIRST, close after it settles — and the toast inside
                    // onShare carries the confirmation, since this panel is
                    // unmounted long before `shareCopied` would flip back.
                    void onShare().finally(() => setOpen(false));
                  }}
                  className={cn(itemBase, itemEnabled)}
                >
                  {shareCopied ? "Link copied!" : "Share Space"}
                </button>

                {/* 6. Edit Title — creator only. */}
                {onEditTitle && (
                  <>
                    <div
                      className="my-1 mx-2 h-px bg-white/10"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpen(false);
                        onEditTitle();
                      }}
                      className={cn(
                        itemBase,
                        itemEnabled,
                        "flex items-center gap-2"
                      )}
                    >
                      <Pencil size={13} className="text-ink-300" />
                      <span className="flex-1">Edit Title</span>
                    </button>
                  </>
                )}

                {/* 7. Leave Space — everyone but the creator. The creator's
                    End moved out of this menu to its own two-tap button at
                    the top-right edge of the room (EndSpaceButton, founder
                    2026-10-19). A creator whose room passes no end handler
                    still gets Leave here, so nobody is left without a way
                    out. */}
                {!(isCreator && endSpace) && (
                  <>
                    <div
                      className="my-1 mx-2 h-px bg-white/10"
                      role="separator"
                      aria-hidden
                    />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpen(false);
                        leaveSpace();
                      }}
                      className={cn(itemBase, itemEnabled)}
                    >
                      Leave Space
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ── formatCount (MobileLiveLayout ~16390–16394) ──────────────────── */

function formatCount(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/* ── formatCompactUsd — MC readout on the bonding bar ($495K / $1.8B) ── */

function formatCompactUsd(n: number) {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${Math.round(n)}`;
}

/* ── ATH bar (post-graduation) ────────────────────────────────────────
 * resolveAth() derives the all-time-high (explicit athUsd, else a
 * deterministic fallback), the fill shows progress toward it, and the right
 * readout is the ATH value + "ATH".
 *
 * ⚠️ ITS STYLING HAS EXACTLY ONE SOURCE: the NEW trade room's BondingBar in
 * mode="ath" (components/launchpad/tradeViewV2/BondingBar.tsx). The founder
 * retired the old expanded trading page — TokenTradingView and its
 * `sigma-ath-spark` / `sigma-ath-tip` CSS are bypassed and must NOT be
 * treated as a reference for anything here, however similar they look.
 *
 * Which is why this renders the SAME <BondingCurveBar/> the bonding state
 * two hundred lines up already renders, with the new room's ATH fill
 * gradient, rather than a hand-rolled div. The sparkler, shimmer, leading
 * edge and emitter all come from that shared component, so the live room and
 * the trade room cannot drift apart — and the swap on graduation is now a
 * change of colour and readout, not a change of component. */

function resolveAth(token: FakeSigmaLaunch): number | null {
  // A REAL row's null is hidden, never derived — see SharedLaunchRightRail's
  // resolveAth for the fabricated-ATH defect this closed.
  if (token.athUsd === null) return null;
  // Floor an explicit ATH at the current price — an all-time high can never
  // be below the live price (guards against stale athUsd showing an "ATH"
  // market cap smaller than the current MC beside it).
  if (token.athUsd && token.athUsd > 0)
    return Math.max(token.priceUsd, token.athUsd);
  if (token.priceUsd <= 0) return 0;
  if (token.change24h >= 0) return token.priceUsd * 1.05;
  const yesterday = token.priceUsd / (1 + token.change24h / 100);
  return Math.max(token.priceUsd, yesterday * 1.15);
}

function LiveAthBar({ token }: { token: FakeSigmaLaunch }) {
  const ath = resolveAth(token);
  // Progress toward the ATH (price ÷ ATH). marketCap moves with price, so this
  // equals marketCap ÷ athMcap.
  const athPct =
    ath !== null && ath > 0 && token.priceUsd > 0
      ? Math.min(100, Math.max(0, (token.priceUsd / ath) * 100))
      : null;
  // ATH shown in market-cap terms (consistent with the MC on the left) — or not
  // at all, when there is no ATH on record.
  const athMcap =
    ath !== null && ath > 0 && token.priceUsd > 0
      ? token.marketCapUsd * (ath / token.priceUsd)
      : null;
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative flex-1 min-w-0">
        <BondingCurveBar
          seed={token.mint}
          metrics={null}
          // CONTROLLED at the real % of ATH. The trade room's ATH bar pins
          // itself to 100 because a graduated token has finished the CURVE —
          // its bar answers a different question. This one answers "how close
          // to the all-time high are we", which is live information, so it
          // keeps tracking rather than sitting full.
          progress={athPct}
          sparkler
          // BOTH of these, and the pair is load-bearing — the trade room's ATH
          // mode passes exactly the same pair. `showPercent` swaps the bar's
          // right-hand marker from the bonding-curve "69K" GRADUATION TARGET to
          // a percentage, and `hidden` then collapses that percentage because
          // the ATH value below is the readout. Passing only the class (as the
          // first cut did) leaves showPercent false, so the marker stays the
          // 69K target — and a graduated token's ATH bar sat there advertising
          // a graduation goal it had already passed.
          showPercent
          percentClassName="hidden"
          // No "+N 💎" chips here. The controlled reveal ramps 0 → the real %
          // and fires every milestone on the way; on the bonding bar those are
          // real payouts credited to the counter, but this bar has no payout
          // wired and never did, so they would have been reward chips that pay
          // nothing. See the prop's doc in BondingCurveBar.
          milestoneBursts={false}
          // Geometry deliberately unchanged from the green bar this replaces:
          // the bonding and ATH bars must occupy the identical box or the top
          // row jumps on graduation (see the h-5 container above).
          barClassName="rounded-full h-2.5 border-transparent bg-[#363a42]"
          // The one value copied from the new trade room's ATH mode.
          fillStyle={{
            background:
              "linear-gradient(90deg, #a16207 0%, #eab308 55%, #fde047 100%)",
          }}
        />
      </div>
      <span
        className="shrink-0 w-20 text-left text-[13px] leading-none tabular-nums text-yellow-200"
        style={{ textShadow: "0 0 6px rgba(234,179,8,0.55)" }}
        title={athMcap === null ? "All-time high — none on record" : `All-time high — ${formatCompactUsd(athMcap)}`}
      >
        {/* Pump.fun style: "ATH" first (taller + bolder), then the value. */}
        <span className="text-[13px] font-black tracking-wide">ATH</span>
        <span className="ml-1 text-[12px] font-bold">
          {athMcap === null ? "—" : formatCompactUsd(athMcap)}
        </span>
      </span>
    </div>
  );
}

/* ── truncateLiveTitleInline (MobileLiveLayout ~16385–16388) ──────── */

function truncateLiveTitleInline(title: string, max = 25): string {
  if (title.length <= max) return title;
  return `${title.slice(0, max).trimEnd()}…`;
}
