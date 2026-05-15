"use client";

// Desktop right sidebar (xl+ only). Contextual content based on the
// current pathname. The headline behaviour: ANY surface that lists
// live spaces in this rail (Profile rail's Live Spaces card, Live
// tab, Trending compact strip) lets you click a space and have it
// open as a MiniLivePlayer in the SAME column — no navigation.
//
//   /feed                  → compact Trending + compact Who-to-Follow
//                            + small Live Spaces strip. (If a mini
//                            player is active, it pins to the top.)
//   /streams               → 60/40 split: Top Creators leaderboard
//                            (Points Parlor) on top, vertical
//                            snap-scrolling Clips reel below. See
//                            LiveTabRailSplit.
//   /streams/[id]          → MiniLivePlayer for that exact room +
//                            small "More live now" strip below.
//   /clips                 → empty (returns null).
//   /profile/[username]    →
//        • OWN profile (currentUsername === url username): the
//          same 60/40 PumpMaxRailSplit used on /pump-max — Live
//          Creators on top, Clips reel below. No "People you may
//          know" — your own profile shouldn't suggest accounts to
//          follow.
//        • OTHERS' profiles: People you may know + Live Spaces (3
//          cards, click → mini player in this same rail).
//   /pump-max              → 60/40 split: vertically scrolling
//                            stack of large Live Creator cards
//                            (top), then a vertical snap-scrolling
//                            Clips video reel below. See
//                            PumpMaxRailSplit.
//   default                → Who to Follow + Live Spaces.

import Link from "next/link";
import { memo, useEffect, useRef, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import { Film, Headphones, Play, TrendingUp, Volume2, VolumeX } from "lucide-react";
import {
  PERSONAS,
  MOCK_TRENDING_POSTS,
  MOCK_LIVE_SPACES,
  MOCK_CLIPS,
  formatViewCount,
  formatClipDuration,
  truncateLiveTitle,
  type MockClip,
  type MockPersona,
} from "@/lib/mock-content";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import { LiveBadge } from "@/components/ui/LiveBadge";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatPoints } from "@/lib/points";
import { cn } from "@/lib/utils";
import { useMiniLive } from "./MiniLiveContext";
import { MiniLivePlayer } from "./MiniLivePlayer";
import { ClipViewerModal } from "@/components/post/ClipViewerModal";

function RightSidebarImpl({
  currentUsername,
}: {
  /** Active session's @handle. Used to detect "viewing your own
   *  profile" so the rail can swap the People-you-may-know +
   *  Live Spaces stack for the same 60/40 PumpMaxRailSplit used
   *  on /pump-max (Live Creators on top, Clips reel below). */
  currentUsername?: string;
} = {}) {
  const pathname = usePathname();
  const variant = pickVariant(pathname, currentUsername);

  // Clips → render nothing per spec; lets the main column own the
  // grid without a competing rail. (Still keeps `xl:flex` removed
  // so layout doesn't shift.)
  if (variant === "clips") return null;

  return (
    <aside
      className="hidden xl:flex flex-col w-[340px] shrink-0 sticky top-0 h-screen border-l border-ink-600 px-4 py-4 gap-4 overflow-y-auto"
      aria-label="Suggestions"
    >
      {/* Keyed by variant — forces a full remount whenever the
          rail's layout flavor changes (e.g. navigating from
          /streams to /pump-max). Stale state from the previous
          variant — leftover MiniLivePlayer placement, in-flight
          IntersectionObservers on the Clips reel, etc. — gets
          torn down cleanly instead of bleeding into the new
          layout. Cheap insurance against the rail "snapping back"
          to a previous shape after hydration. */}
      <RightSidebarBody key={variant} variant={variant} pathname={pathname} />

      {/* Footer — small affiliate-style links so the rail isn't
          bare-scroll on tall viewports. */}
      <div className="mt-auto pt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-400">
        <Link href="/parlor" className="hover:underline">
          Points Parlor
        </Link>
        <Link href="/merch" className="hover:underline">
          Merch
        </Link>
        <Link href="/orgs" className="hover:underline">
          Organizations
        </Link>
        <Link href="/settings" className="hover:underline">
          Settings
        </Link>
        <span className="text-ink-500">© Sigma</span>
      </div>
    </aside>
  );
}

type Variant =
  | "feed"
  | "live"
  | "liveRoom"
  | "clips"
  | "profile"
  | "profileSelf"
  | "pumpMax"
  | "default";

function pickVariant(
  pathname: string,
  currentUsername?: string
): Variant {
  if (pathname === "/feed" || pathname === "/") return "feed";
  if (pathname === "/clips" || pathname.startsWith("/clips/")) return "clips";
  if (pathname.startsWith("/streams/")) return "liveRoom";
  if (pathname === "/streams") return "live";
  if (pathname.startsWith("/profile/")) {
    // Pull the segment immediately after `/profile/` and compare to
    // the active session's username. Strip a leading "@" if the URL
    // ever carries one (the canonical href is /profile/<username>
    // without the @, but defensive against either form). Trailing
    // sub-routes like /profile/<u>/followers fall through to the
    // generic "profile" variant since they're not the user's own
    // profile landing.
    const rest = pathname.slice("/profile/".length);
    const slashIdx = rest.indexOf("/");
    const segment = (slashIdx === -1 ? rest : rest.slice(0, slashIdx))
      .replace(/^@/, "")
      .toLowerCase();
    if (
      currentUsername &&
      segment === currentUsername.replace(/^@/, "").toLowerCase()
    ) {
      return "profileSelf";
    }
    return "profile";
  }
  if (pathname === "/pump-max" || pathname.startsWith("/pump-max/"))
    return "pumpMax";
  return "default";
}

function RightSidebarBody({
  variant,
  pathname,
}: {
  variant: Variant;
  pathname: string;
}) {
  const { activeSpaceId, setActiveSpaceId } = useMiniLive();
  const params = useParams();

  // Auto-set the active space to whatever the URL says when we're
  // INSIDE a room route. Lets the rail mirror the URL on first
  // paint.
  //
  // Note: the Live tab (variant === "live") used to auto-pick
  // MOCK_LIVE_SPACES[0] so the rail wasn't empty on landing. That
  // behaviour was removed once the Live tab rail switched to the
  // Top Creators leaderboard + Clips reel layout — the auto-pick
  // would otherwise prepend a MiniLivePlayer above the new layout
  // right after hydration, compressing the column and making the
  // sidebar look like it was reverting to the old "Live Audio
  // Spaces" surface. Same reason we hard-suppress the player on
  // the live variant in the render below.
  useEffect(() => {
    if (variant === "liveRoom") {
      // Next router params for [id] segment under /streams/[id].
      const idFromUrl = (params?.id as string | undefined) ?? null;
      if (idFromUrl && activeSpaceId !== idFromUrl) {
        setActiveSpaceId(idFromUrl);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, pathname]);

  // The Live tab variant owns a fixed 60/40 layout (Top Creators +
  // Clips reel) — we never want a MiniLivePlayer prepended on top
  // of it, even if the user has an active space elsewhere. Skipping
  // the player for variant === "live" keeps the column locked to
  // the new layout.
  const activeSpaceExists =
    variant !== "live" &&
    !!activeSpaceId &&
    MOCK_LIVE_SPACES.some((s) => s.id === activeSpaceId);

  return (
    <>
      {/* When a mini player is active, it always sits at the very top
          of the rail — feels like the persistent listening surface
          regardless of where the user is in the app. (Excluded on
          the Live tab — see `activeSpaceExists` above.) */}
      {activeSpaceExists && (
        <MiniLivePlayer
          spaceId={activeSpaceId!}
          // Don't let users dismiss the player from inside a live
          // room route — the URL says they're there. Other routes
          // get the closable variant.
          closable={variant !== "liveRoom"}
        />
      )}

      {variant === "feed" && (
        <>
          <CompactTrendingCard />
          <CompactWhoToFollowCard />
          <LiveSpacesPickerCard
            heading="Live now"
            count={3}
            compact
          />
        </>
      )}

      {variant === "live" && (
        // 60/40 split — Top Creators leaderboard on top (the
        // Points Parlor surface, surfaced inline so viewers can
        // see who's earning while a space is unfolding); Clips
        // reel on the bottom (same component the Pump.Max +
        // self-profile rails use). Same rhythm as PumpMaxRailSplit
        // so the desktop rails feel like one design system.
        <LiveTabRailSplit />
      )}

      {variant === "liveRoom" && (
        <LiveSpacesPickerCard
          heading="More live right now"
          count={4}
          // Filter out the current room so the picker only shows
          // OTHER rooms to switch to.
          excludeId={activeSpaceId ?? undefined}
          compact
        />
      )}

      {variant === "profile" && (
        <>
          <SuggestedAccountsCard heading="People you may know" />
          <ProfileLiveSpacesStack count={3} />
        </>
      )}

      {variant === "profileSelf" && (
        // Viewing your own profile — same rail as /pump-max:
        // 60% Live Creators stack on top, 40% Clips reel below.
        // No "People you may know" since suggesting accounts to
        // follow back to yourself doesn't make sense.
        <PumpMaxRailSplit />
      )}

      {variant === "pumpMax" && (
        // Pump.Max rail splits the visible column 60% / 40%:
        //   • Top 60% — Live Creators: a vertically scrollable
        //     list of large 16:10 cards (the same shape as the
        //     profile rail's ProfileRailLiveCard). About 2-2.5
        //     cards land in view on a typical 1080p viewport;
        //     scrolling reveals the rest of the live set.
        //   • Bottom 40% — Clips: a vertical snap-scrolling reel
        //     where exactly one full-bleed video clip fills the
        //     panel at a time. Wheel/swipe up or down snaps to
        //     the next/previous clip, autoplay kicks in as the
        //     clip becomes active, and the PFP + caption overlay
        //     fades after 5s while the video keeps playing.
        // Both panels own their own internal `overflow-y-auto` so
        // the outer rail doesn't double-scroll the content.
        <PumpMaxRailSplit />
      )}

      {variant === "default" && (
        <>
          <SuggestedAccountsCard heading="Who to follow" />
          <LiveSpacesPickerCard heading="Live now" count={3} />
        </>
      )}
    </>
  );
}

/* ─── Compact Trending card (lighter than the full version) ──────── */

function CompactTrendingCard() {
  const items = MOCK_TRENDING_POSTS.slice(0, 3);
  return (
    <CardShell title="Trending now" icon={<TrendingUp size={14} />}>
      <ul className="divide-y divide-ink-700/60">
        {items.map((p, i) => (
          <li key={p.id} className="py-2 first:pt-0 last:pb-0">
            <Link href={`/posts/${p.id}`} className="block group">
              <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold">
                Trending · #{i + 1}
              </div>
              <p className="text-[12px] text-white font-bold leading-snug line-clamp-2 mt-0.5 group-hover:underline">
                {p.body}
              </p>
              <div className="text-[10px] text-ink-400 mt-0.5 tabular-nums">
                {(p.counts?.likes ?? 0).toLocaleString()} likes
              </div>
            </Link>
          </li>
        ))}
      </ul>
      <CardFooterLink href="/feed">Show more</CardFooterLink>
    </CardShell>
  );
}

/* ─── Compact Who to Follow ──────────────────────────────────────── */

function CompactWhoToFollowCard() {
  const items = PERSONAS.slice(1, 4);
  return (
    <CardShell title="Who to follow">
      <ul className="divide-y divide-ink-700/60">
        {items.map((p) => (
          <PersonaRow key={p.id} persona={p} />
        ))}
      </ul>
      <CardFooterLink href="/search">Show more</CardFooterLink>
    </CardShell>
  );
}

/* ─── Suggested Accounts (full size) ─────────────────────────────── */

function SuggestedAccountsCard({ heading }: { heading: string }) {
  const items = PERSONAS.slice(1, 5);
  return (
    <CardShell title={heading}>
      <ul className="divide-y divide-ink-700/60">
        {items.map((p) => (
          <PersonaRow key={p.id} persona={p} />
        ))}
      </ul>
      <CardFooterLink href="/search">Show more</CardFooterLink>
    </CardShell>
  );
}

function PersonaRow({ persona }: { persona: MockPersona }) {
  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <Link
          href={`/profile/${persona.username}`}
          className="shrink-0"
          aria-label={`Open ${persona.displayName}'s profile`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={persona.avatarUrl}
            alt={persona.displayName}
            className="h-10 w-10 rounded-full object-cover bg-ink-700"
          />
        </Link>
        <Link
          href={`/profile/${persona.username}`}
          className="flex-1 min-w-0 group"
        >
          <div className="flex items-center gap-1 text-[13px] font-extrabold text-white truncate group-hover:underline">
            {persona.displayName}
            {persona.badges.length > 0 && (
              <BadgeRow badges={persona.badges} size={12} max={2} />
            )}
          </div>
          <div className="text-[12px] text-ink-400 truncate">
            @{persona.username}
          </div>
        </Link>
        <button
          type="button"
          className="shrink-0 px-3 h-8 rounded-full bg-white text-black text-[12px] font-extrabold hover:bg-ink-200 transition"
        >
          Follow
        </button>
      </div>
    </li>
  );
}

/* ─── Profile-rail full-size live cards — click → modal ─────────── */

function ProfileLiveSpacesStack({
  count,
  heading = "Live Spaces",
}: {
  count: number;
  /** Section title rendered above the stack. Defaults to "Live Spaces"
   *  so the /profile rail reads as before; Pump.Max overrides this to
   *  "Live Creators" because that surface frames the rooms around the
   *  people running them. */
  heading?: string;
}) {
  const items = MOCK_LIVE_SPACES.slice(0, count);
  return (
    <section aria-label={heading}>
      <div className="flex items-center gap-2 mb-2 px-1">
        <LiveDot />
        <h3 className="text-[14px] font-extrabold text-white tracking-tight">
          {heading}
        </h3>
      </div>
      <div className="flex flex-col gap-3">
        {items.map((s) => (
          <ProfileRailLiveCard key={s.id} space={s} />
        ))}
      </div>
    </section>
  );
}

function ProfileRailLiveCard({ space }: { space: LiveSpaceCardData }) {
  const { setModalSpaceId } = useMiniLive();
  const host = space.creator;
  return (
    <button
      type="button"
      onClick={() => setModalSpaceId(space.id)}
      aria-label={`Open ${space.title}`}
      className="relative rounded-2xl overflow-hidden border border-ink-600 hover:border-white transition aspect-[16/10] block w-full text-left group"
      style={
        space.backgroundUrl
          ? {
              backgroundImage: `url(${space.backgroundUrl})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }
          : undefined
      }
    >
      <div
        className={
          space.backgroundUrl
            ? "absolute inset-0 bg-gradient-to-t from-black via-black/55 to-black/15"
            : "absolute inset-0 bg-gradient-to-br from-ink-700 to-ink-900"
        }
      />
      <div className="relative h-full p-3.5 flex flex-col justify-between">
        <div className="flex items-center gap-2">
          <LiveBadge />
          <span className="text-[10px] uppercase text-ink-200 font-extrabold tracking-wider">
            {space.mode === "AUDIO" ? "Audio space" : "Video room"}
          </span>
          <span className="ml-auto text-[11px] text-white bg-black/65 border border-white/30 px-2 py-0.5 rounded-full inline-flex items-center gap-1 font-extrabold tabular-nums">
            <Headphones size={11} />
            {space.listenerEstimate.toLocaleString()}
          </span>
        </div>

        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <Avatar
              src={host.avatarUrl}
              alt={host.username}
              size={28}
              className="ring-2 ring-black"
            />
            <div className="min-w-0">
              <div className="text-[12px] font-extrabold text-white truncate leading-tight">
                {host.displayName ?? host.username}
              </div>
              <div className="text-[10px] text-ink-300 truncate">
                @{host.username}
              </div>
            </div>
            {space.hosts.length > 1 && (
              <div className="ml-auto flex -space-x-2">
                {space.hosts.slice(1, 4).map((h) => (
                  <Avatar
                    key={h.id}
                    src={h.avatarUrl}
                    alt={h.username}
                    size={20}
                    className="ring-2 ring-black"
                  />
                ))}
              </div>
            )}
          </div>
          <h4
            className="text-[14px] font-extrabold text-white drop-shadow whitespace-nowrap overflow-hidden text-ellipsis leading-snug"
            title={space.title}
          >
            {truncateLiveTitle(space.title)}
          </h4>
        </div>
      </div>
    </button>
  );
}

/* ─── Live Spaces picker — click → set active space (no nav) ─────── */

function LiveSpacesPickerCard({
  heading,
  count,
  compact,
  excludeId,
}: {
  heading: string;
  count: number;
  /** When true, render an even denser row (smaller avatar + tighter
   *  padding) so the card fits comfortably alongside others. */
  compact?: boolean;
  excludeId?: string;
}) {
  const { activeSpaceId, setActiveSpaceId } = useMiniLive();
  const items = MOCK_LIVE_SPACES.filter((s) => s.id !== excludeId).slice(
    0,
    count
  );
  return (
    <CardShell title={heading} icon={<LiveDot />}>
      <ul className="divide-y divide-ink-700/60">
        {items.map((s) => {
          const active = s.id === activeSpaceId;
          return (
            <li key={s.id} className={compact ? "py-2 first:pt-0 last:pb-0" : "py-2.5 first:pt-0 last:pb-0"}>
              <button
                type="button"
                onClick={() => setActiveSpaceId(s.id)}
                aria-pressed={active}
                className={`w-full flex items-center gap-3 group text-left rounded-lg -mx-1 px-1 py-1 transition ${
                  active ? "bg-green-400/10" : "hover:bg-ink-800/40"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={s.creator.avatarUrl ?? ""}
                  alt={s.creator.displayName ?? s.creator.username}
                  className={`${compact ? "h-9 w-9" : "h-10 w-10"} rounded-xl object-cover bg-ink-700 shrink-0 ring-1 ${active ? "ring-green-400" : "ring-green-500/40"}`}
                />
                <div className="flex-1 min-w-0">
                  <div
                    className={`${compact ? "text-[12px]" : "text-[13px]"} font-bold text-white leading-snug whitespace-nowrap overflow-hidden text-ellipsis group-hover:underline`}
                    title={s.title}
                  >
                    {truncateLiveTitle(s.title)}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-ink-300 mt-0.5">
                    <span className="text-ink-400 truncate">
                      @{s.creator.username}
                    </span>
                    <span className="text-ink-500">·</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Headphones size={10} />
                      {s.listenerEstimate.toLocaleString()}
                    </span>
                  </div>
                </div>
                {active && (
                  <span className="shrink-0 text-[9px] uppercase tracking-widest font-extrabold text-green-300">
                    Listening
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <CardFooterLink href="/streams">Browse all live rooms</CardFooterLink>
    </CardShell>
  );
}

/* ─── Sidebar Clips mini-feed ─────────────────────────────────────────
 *
 * Vertical scrollable list of recent clips, used in the Pump.Max rail
 * (and trivial to drop into any other variant later). Each row is a
 * compact horizontal layout — square thumbnail on the left, then a
 * single-column content area with display name + @handle, a 2-line
 * caption, and a footer line of view count + relative post time.
 *
 * Why rows (not the main /clips page's portrait grid)?
 * The rail is ~340px wide. Stacking full-bleed portrait cards there
 * would only fit one clip per ~600px of vertical scroll, which buries
 * the rest of the feed. Compact rows preserve the same visual
 * vocabulary (thumbnail + author + caption + view count) but at 4x
 * the density, so the section reads as a real mini-feed instead of a
 * placeholder. Tapping any row deep-links to /posts/{id}, the same
 * destination as the main grid's cards.
 */
function SidebarClipsCard({ count }: { count: number }) {
  const items = MOCK_CLIPS.slice(0, count);
  return (
    <CardShell title="Clips" icon={<Film size={13} />}>
      <ul className="divide-y divide-ink-700/60">
        {items.map((c) => (
          <li key={c.id} className="py-2.5 first:pt-0 last:pb-0">
            <Link
              href={`/posts/${c.id}`}
              className="flex gap-3 -mx-1 px-1 py-1 rounded-lg hover:bg-ink-800/40 transition group"
            >
              {/* Square thumbnail with duration pill bottom-right —
                  shrinks the portrait /clips feel into a 64px tile
                  that still reads as "video" thanks to the play
                  glyph + duration chip. */}
              <div className="relative shrink-0 h-16 w-16 rounded-xl overflow-hidden bg-ink-900 ring-1 ring-ink-600 group-hover:ring-white transition">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={c.thumbnailUrl}
                  alt={c.title}
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/65 to-transparent" />
                <span className="absolute top-1 right-1 inline-flex items-center bg-black/75 backdrop-blur rounded-md px-1 py-0.5 text-[9px] font-extrabold text-white tabular-nums">
                  {formatClipDuration(c.durationSec)}
                </span>
                <span className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-0 group-hover:opacity-100 transition">
                  <Play size={14} className="text-white drop-shadow" fill="currentColor" />
                </span>
              </div>

              {/* Right column — author + caption + meta */}
              <div className="flex-1 min-w-0 flex flex-col">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-[12px] font-extrabold text-white truncate">
                    {c.authorDisplayName}
                  </span>
                  <span className="text-[11px] text-ink-400 truncate">
                    @{c.authorUsername}
                  </span>
                </div>
                <p className="text-[12px] text-ink-100 leading-snug line-clamp-2 mt-0.5 group-hover:underline decoration-ink-400">
                  {c.title}
                </p>
                <div className="mt-1 flex items-center gap-1.5 text-[10px] text-ink-400 font-semibold tabular-nums">
                  <span className="inline-flex items-center gap-0.5">
                    <Play size={9} fill="currentColor" />
                    {formatViewCount(c.views)}
                  </span>
                  <span className="text-ink-500">·</span>
                  <span>{c.postedRel}</span>
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      <CardFooterLink href="/clips">See all clips</CardFooterLink>
    </CardShell>
  );
}

/* ─── Pump.Max-only: 60/40 split rail ────────────────────────────────
 *
 * The whole pumpMax variant body in one component so we can flex-1
 * the wrapper inside the aside (which is `flex flex-col h-screen`).
 * The outer wrapper takes all available height between the aside's
 * top padding and the footer; the two inner sections then split that
 * height 60/40 via flex-[3] / flex-[2].
 *
 * Top 60% — Live Creators
 *   Vertically scrollable list of full-rail-width 16:10 cards using
 *   the existing ProfileRailLiveCard. Roughly 2-2.5 cards fit at
 *   once on a typical 1080p viewport; scrolling reveals the rest.
 *   `scroll-smooth` gives the parallax-y feel; a soft top/bottom
 *   fade mask hints there's more content beyond each edge.
 *
 * Bottom 40% — Clips
 *   Vertical snap-scrolling reel that lives inside the rail's
 *   px-4 padding and shares the same `rounded-2xl border-ink-600`
 *   frame as the Live Creator cards above — so the two sections
 *   read as siblings instead of one breaking-out surface. Each
 *   clip fills the panel exactly via `h-full`, snaps via
 *   `snap-start snap-always`, autoplays as it becomes active
 *   (per ReelClip's IntersectionObserver), and the PFP + caption
 *   overlay fades 5s after activation. */
function PumpMaxRailSplit() {
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Top 60% — Live Creators */}
      <section className="flex-[3] min-h-0 flex flex-col">
        <div className="flex items-center gap-2 mb-2 px-1">
          <LiveDot />
          <h3 className="text-[14px] font-extrabold text-white tracking-tight">
            Live Creators
          </h3>
        </div>
        <div
          className="
            relative flex-1 min-h-0
            overflow-y-auto scroll-smooth
            pr-1 -mr-1
          "
          style={
            {
              scrollbarWidth: "none",
              msOverflowStyle: "none",
              overscrollBehavior: "contain",
              // Soft fade at the top + bottom so the scrollable
              // surface doesn't read as a hard-edged container —
              // it tells the eye there's more content to scroll
              // toward and gives the section that "parallax-y"
              // depth without needing scroll-driven JS animations.
              maskImage:
                "linear-gradient(to bottom, transparent 0, #000 16px, #000 calc(100% - 16px), transparent 100%)",
              WebkitMaskImage:
                "linear-gradient(to bottom, transparent 0, #000 16px, #000 calc(100% - 16px), transparent 100%)",
            } as React.CSSProperties
          }
        >
          <div className="flex flex-col gap-3">
            {MOCK_LIVE_SPACES.map((s) => (
              <ProfileRailLiveCard key={s.id} space={s} />
            ))}
          </div>
        </div>
      </section>

      {/* Bottom 40% — Clips */}
      <section className="flex-[2] min-h-0 flex flex-col">
        <div className="flex items-center gap-2 mb-2 px-1">
          <Film size={13} className="text-ink-200" />
          <h3 className="text-[14px] font-extrabold text-white tracking-tight">
            Clips
          </h3>
        </div>
        {/* Clips reel viewport. Sits inside the rail's px-4 padding
            (no -mx breakout) and gets a `rounded-2xl` frame +
            `border-ink-600` so the corners + outline match the
            Live Creator cards above — the section now reads as a
            sibling block, not a different surface. The rounded
            corners on the parent clip via `overflow-hidden`. */}
        <div
          className="
            relative flex-1 min-h-0
            overflow-y-auto
            snap-y snap-mandatory
            bg-black
            rounded-2xl border border-ink-600
          "
          style={
            {
              scrollbarWidth: "none",
              msOverflowStyle: "none",
              overscrollBehavior: "contain",
            } as React.CSSProperties
          }
        >
          {MOCK_CLIPS.map((c) => (
            <ReelClip key={c.id} clip={c} />
          ))}
        </div>
      </section>
    </div>
  );
}

/* ─── Live-tab-only: 60/40 Top Creators + Clips reel split ────────────
 *
 * Mirrors the structure of PumpMaxRailSplit so the desktop rails
 * across Pump.Max, the self-profile, and the Live tab all read as
 * one design system. The top section is a Points-Parlor leaderboard
 * (sourced from the existing PERSONAS mock so the rail doesn't have
 * to round-trip the database from a client component); the bottom is
 * the same vertical snap-scrolling Clips reel that ships everywhere
 * else, complete with autoplay, 5s overlay fade, mandatory Sigma
 * watermark on each preview frame. */
function LiveTabRailSplit() {
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Top 60% — Top Creators leaderboard */}
      <section className="flex-[3] min-h-0 flex flex-col">
        <div className="px-1 mb-2">
          <h3 className="text-[14px] font-extrabold text-white tracking-tight">
            Top Creators
          </h3>
          <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-green-300 uppercase tracking-widest">
            <DiamondGlyph size={11} className="text-green-300" />
            Points
          </div>
        </div>
        <div
          className="
            relative flex-1 min-h-0
            overflow-y-auto scroll-smooth
            pr-1 -mr-1
            rounded-2xl border border-ink-600 bg-ink-800/40
          "
          style={
            {
              scrollbarWidth: "none",
              msOverflowStyle: "none",
              overscrollBehavior: "contain",
            } as React.CSSProperties
          }
        >
          <TopCreatorsLeaderboard />
        </div>
        <Link
          href="/parlor"
          className="block mt-2 text-[12px] font-bold text-green-300 hover:underline px-1"
        >
          See full leaderboard
        </Link>
      </section>

      {/* Bottom 40% — Clips reel (same as Pump.Max + self-profile) */}
      <section className="flex-[2] min-h-0 flex flex-col">
        <div className="flex items-center gap-2 mb-2 px-1">
          <Film size={13} className="text-ink-200" />
          <h3 className="text-[14px] font-extrabold text-white tracking-tight">
            Clips
          </h3>
        </div>
        <div
          className="
            relative flex-1 min-h-0
            overflow-y-auto
            snap-y snap-mandatory
            bg-black
            rounded-2xl border border-ink-600
          "
          style={
            {
              scrollbarWidth: "none",
              msOverflowStyle: "none",
              overscrollBehavior: "contain",
            } as React.CSSProperties
          }
        >
          {MOCK_CLIPS.map((c) => (
            <ReelClip key={c.id} clip={c} />
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * Compact leaderboard rendered inside the Live-tab rail's top
 * section. Sources from PERSONAS (which already carries `points`
 * per persona) so the rail stays a pure client component — no DB
 * fetch in the sidebar. Clicking a row deep-links to the user's
 * profile.
 */
function TopCreatorsLeaderboard() {
  const ranked = [...PERSONAS]
    .sort((a, b) => b.points - a.points)
    .slice(0, 12);
  return (
    <ol className="divide-y divide-ink-700/60">
      {ranked.map((p, i) => {
        const rank = i + 1;
        const isPodium = rank <= 3;
        return (
          <li key={p.id}>
            <Link
              href={`/profile/${p.username}`}
              className="flex items-center gap-2.5 px-3 py-2 hover:bg-ink-800/50 transition"
            >
              <span
                className={cn(
                  "shrink-0 inline-flex items-center justify-center w-5 text-[11px] font-extrabold tabular-nums",
                  isPodium ? "text-green-300" : "text-ink-400"
                )}
                style={
                  isPodium
                    ? {
                        textShadow:
                          "0 0 6px rgba(74, 222, 128, 0.55)",
                      }
                    : undefined
                }
              >
                {rank}
              </span>
              <Avatar
                src={p.avatarUrl}
                alt={p.username}
                size={28}
                className="shrink-0 ring-2 ring-black"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[12px] font-extrabold text-white truncate">
                    {p.displayName}
                  </span>
                  {p.badges.length > 0 && (
                    <BadgeRow badges={p.badges} size={11} max={1} />
                  )}
                </div>
                <div className="text-[10px] text-ink-400 truncate">
                  @{p.username}
                </div>
              </div>
              <span
                className="shrink-0 inline-flex items-center gap-1 text-[12px] font-extrabold text-green-300 tabular-nums"
                style={{
                  textShadow: "0 0 4px rgba(74, 222, 128, 0.4)",
                }}
              >
                <DiamondGlyph size={11} className="text-green-300" />
                {formatPoints(p.points)}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

function ReelClip({ clip }: { clip: MockClip }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Overlay starts visible — the 5-second auto-fade only fires once
  // the clip becomes the active (in-view) one. If the user scrolls
  // back to a previous clip, the overlay re-shows + the timer resets.
  const [overlayVisible, setOverlayVisible] = useState(true);
  // Per-clip mute state. Starts muted (every browser requires it for
  // autoplay), and the bottom-right Volume button toggles it. Each
  // ReelClip owns its own state — toggling one doesn't unmute the
  // others, so the user can pick a single clip to listen to.
  const [muted, setMuted] = useState(true);
  // Tap target on the reel surface opens a compact ClipViewerModal
  // (a clean video viewer with author overlay + a hollow-blue Σ
  // "Create Clip" CTA at the bottom). The CreateClipModal — the
  // actual editor — only opens if the user taps that CTA from
  // inside the viewer. Both modals portal to document.body and
  // lock body scroll, so the underlying reel never parallaxes.
  const [viewerOpen, setViewerOpen] = useState(false);

  // Keep the actual <video>'s `muted` property in sync with state so
  // toggling unmutes the live element (not just on next render).
  useEffect(() => {
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let fadeTimer: number | null = null;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            // Active — show overlay, autoplay, schedule 5s fade.
            // The video keeps playing after the fade; only the
            // PFP/caption overlay disappears.
            setOverlayVisible(true);
            if (fadeTimer) window.clearTimeout(fadeTimer);
            fadeTimer = window.setTimeout(
              () => setOverlayVisible(false),
              5000
            );
            // Best-effort autoplay. We respect the per-clip mute
            // state so a previously-unmuted clip stays audible
            // when scrolled back into view (and the chrome icon
            // matches what the user actually toggled).
            const v = videoRef.current;
            if (v) {
              v.muted = muted;
              v.play().catch(() => {
                /* autoplay blocked — poster still renders */
              });
            }
          } else {
            // Not active — pause to save bandwidth + clear pending fade.
            const v = videoRef.current;
            if (v && !v.paused) v.pause();
            if (fadeTimer) {
              window.clearTimeout(fadeTimer);
              fadeTimer = null;
            }
          }
        }
      },
      { threshold: [0, 0.6, 1] }
    );
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (fadeTimer) window.clearTimeout(fadeTimer);
    };
    // `muted` intentionally omitted — the IO callback reads the
    // current value via closure, no need to re-observe on toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      // `h-full` so each clip fills the parent reel panel exactly —
      // the panel's height is dynamic (40% of available rail height)
      // so a fixed pixel height would mismatch on different
      // viewports. `snap-start snap-always` ensures wheel/swipe
      // ALWAYS lands on a clip boundary, never in between.
      // Hover treatment: a 2px white inset ring (so it doesn't
      // shift layout) — same cue-card-hover language used on every
      // other space card surface. `group` lets descendant overlays
      // react to hover too.
      className="
        snap-start snap-always relative h-full w-full bg-black overflow-hidden
        group transition
        ring-2 ring-inset ring-transparent
        hover:ring-white
      "
    >
      {/* The actual video — looped + playsInline for inline desktop
          autoplay. `muted` driven by component state so the volume
          toggle (bottom-right) actually works. `poster` falls back
          to the thumbnail if the network can't reach the sample
          bucket. */}
      <video
        ref={videoRef}
        src={clip.videoUrl}
        poster={clip.thumbnailUrl}
        loop
        playsInline
        preload="metadata"
        className="absolute inset-0 w-full h-full object-cover"
      />

      {/* Tap target — the entire surface. Opens the compact
          ClipViewerModal (clean video player + Σ Create Clip CTA);
          the editor only opens from inside that viewer. */}
      <button
        type="button"
        onClick={() => setViewerOpen(true)}
        aria-label={`Open ${clip.title}`}
        className="absolute inset-0 z-10 cursor-pointer"
      />

      {/* Viewer modal — portaled to document.body, so it can't be
          trapped inside the reel's overflow/snap container. The
          modal hosts the entire MOCK_CLIPS reel; opening it from
          the right sidebar starts on whichever clip the user
          tapped, but they can keep snap-scrolling through the
          rest without leaving. */}
      <ClipViewerModal
        open={viewerOpen}
        onClose={() => setViewerOpen(false)}
        clips={MOCK_CLIPS}
        initialClipId={clip.id}
      />

      {/* Overlay: PFP + caption at the bottom. Fades to 0 opacity
          ~700ms after the 4-second timer fires. The gradient stays
          underneath so the video doesn't read as pure black at the
          bottom even when the text is gone. */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-20 p-3 pointer-events-none",
          "bg-gradient-to-t from-black/85 via-black/45 to-transparent",
          "transition-opacity duration-700 ease-out",
          overlayVisible ? "opacity-100" : "opacity-0"
        )}
      >
        <div className="flex items-center gap-2 mb-1.5">
          <Avatar
            src={clip.authorAvatarUrl}
            alt={clip.authorUsername}
            size={28}
            className="ring-2 ring-black shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[12px] font-extrabold text-white truncate">
                {clip.authorDisplayName}
              </span>
              {clip.authorBadges && clip.authorBadges.length > 0 && (
                <BadgeRow badges={clip.authorBadges} size={11} max={1} />
              )}
            </div>
            <div className="text-[10px] text-ink-300 truncate">
              @{clip.authorUsername}
            </div>
          </div>
        </div>
        <p className="text-[12px] text-white leading-snug line-clamp-2 drop-shadow font-semibold">
          {clip.title}
        </p>
        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-ink-200 font-semibold tabular-nums">
          <span className="inline-flex items-center gap-0.5">
            <Play size={9} fill="currentColor" />
            {formatViewCount(clip.views)}
          </span>
          <span className="text-ink-400">·</span>
          <span>{clip.postedRel}</span>
        </div>
      </div>

      {/* Top-right chrome stack — duration pill + per-clip volume
          toggle. The duration pill is just a label (no pointer
          events); the volume button stops propagation so taps
          don't bubble into the wrapping Link to /posts/{id}. */}
      <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5">
        <span
          className="
            inline-flex items-center
            px-1.5 py-0.5 rounded-md
            bg-black/65 backdrop-blur
            text-white text-[10px] font-extrabold tabular-nums
            pointer-events-none
          "
        >
          {formatClipDuration(clip.durationSec)}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMuted((m) => !m);
          }}
          aria-label={muted ? "Unmute clip" : "Mute clip"}
          aria-pressed={!muted}
          title={muted ? "Unmute" : "Mute"}
          className="
            inline-flex items-center justify-center
            h-7 w-7 rounded-full
            bg-black/65 backdrop-blur
            border border-white/30 hover:border-white
            text-white hover:bg-black/80
            transition
          "
        >
          {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
        </button>
      </div>
    </div>
  );
}

function LiveDot() {
  return (
    <span
      aria-hidden
      className="inline-block h-2 w-2 rounded-full bg-green-400 animate-pulse"
      style={{
        boxShadow:
          "0 0 6px rgba(74, 222, 128, 0.95), 0 0 12px rgba(74, 222, 128, 0.55)",
      }}
    />
  );
}

/* ─── Card primitives ────────────────────────────────────────────── */

function CardShell({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-ink-600 bg-ink-800/40 backdrop-blur-sm">
      <div className="px-4 py-3 flex items-center gap-2 border-b border-ink-700/60">
        {icon && (
          <span className="text-ink-200 inline-flex items-center">{icon}</span>
        )}
        <h3 className="text-[14px] font-extrabold text-white tracking-tight">
          {title}
        </h3>
      </div>
      <div className="px-4 py-2">{children}</div>
    </section>
  );
}

function CardFooterLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="block mt-1 -mx-4 -mb-2 px-4 py-2.5 text-[12px] font-bold text-green-300 hover:bg-green-400/5 rounded-b-2xl border-t border-ink-700/60 transition"
    >
      {children}
    </Link>
  );
}

// MOCK_CLIPS / formatViewCount / formatClipDuration / Play / Film are
// now actually used by SidebarClipsCard above — the dead-code stubs
// previously kept them in the bundle have been removed.

// React.memo wrap — RightSidebar is always mounted in AppShell and
// re-rendered any time AppShell's state changes (compose modal,
// drawer toggle, etc.). Memoizing it (the only prop is the stable
// `currentUsername` string) means the 1.2k-line sidebar only re-
// runs when its inputs actually change, not when the parent ticks
// state for unrelated reasons. Internal hooks (usePathname,
// useMiniLive) still trigger re-renders when their values change —
// which is the desired behavior — but stop firing on unrelated
// AppShell churn.
export const RightSidebar = memo(RightSidebarImpl);
