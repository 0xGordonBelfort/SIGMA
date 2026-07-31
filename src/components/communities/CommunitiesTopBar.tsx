"use client";

// CommunitiesTopBar — the token-page top bar mounted on /communities:
// back chevron · global-search pill (⌘K) · clipboard button · Live Spaces
// cluster (pulsing listener badge + drawer + "+" start).
//
// Provenance: the layout matches the trade-view top bar the user approved.
// The Live Spaces cluster is the REAL committed composition from
// TokenTradingView (/token-trade-full): useLiveRooms + buildLiveSpaces +
// LiveSpacesDrawer + the "+" → /streams/new pre-fill — mounted, not forked.
// ADAPTER: that cluster is token-scoped (mint + creator), so this bar
// anchors it on the #1 trending community's launch (deterministic, real).
// The search pill routes to the app's real global search (/search — the
// only committed app-wide search surface; there is no committed ⌘K
// palette), and ⌘K does the same. The clipboard button routes to the real
// /bookmarks page (the committed equivalent of the mock watchlist).
// The communities grid FILTER lives in the controls row, not here.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ClipboardList, Mic, Plus, Search } from "lucide-react";
import { buildLiveSpaces } from "@/components/launchpad/liveSpaces";
import { LiveSpacesDrawer } from "@/components/launchpad/LiveSpacesDrawer";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { CommunityCardVM } from "@/lib/communities/discovery";

const SQUARE_BTN =
  "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-ink-400 transition hover:border-white/20 hover:text-white active:scale-95";

export function CommunitiesTopBar({
  anchor,
}: {
  /** The community whose launch anchors the Live Spaces cluster —
   *  callers pass the #1 trending community (null → cluster hidden). */
  anchor: CommunityCardVM | null;
}) {
  const router = useRouter();

  // ⌘K / Ctrl+K → the app's real global search page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        router.push("/search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <div className="mb-4 flex h-[60px] items-center gap-3">
      {/* Back — standard history back. */}
      <button
        type="button"
        aria-label="Back"
        onClick={() => router.back()}
        className={SQUARE_BTN}
      >
        <ChevronLeft size={18} />
      </button>

      {/* Global search pill → /search (autofocused UserSearch). Rendered as
          a button (not an input): the real search UI lives on /search. */}
      <button
        type="button"
        onClick={() => router.push("/search")}
        aria-label="Search for coins and users"
        className="flex h-10 w-full max-w-[430px] items-center gap-2.5 rounded-lg border border-ink-700 bg-ink-800 px-3 text-left transition hover:border-white/20"
      >
        <Search size={15} className="shrink-0 text-ink-400" />
        <span className="flex-1 truncate text-[13.5px] text-ink-400">
          Search for coins and users...
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <kbd className="rounded border border-ink-600 px-1 text-[11px] text-ink-400">
            ⌘
          </kbd>
          <kbd className="rounded border border-ink-600 px-1.5 text-[11px] text-ink-400">
            K
          </kbd>
        </span>
      </button>

      {/* Clipboard → the real /bookmarks page (the committed equivalent of
          the trade-view mock's watchlist dropdown). */}
      <Link
        href="/bookmarks"
        aria-label="Bookmarks"
        title="Bookmarks"
        className={SQUARE_BTN}
      >
        <ClipboardList size={16} />
      </Link>

      {/* Live Spaces cluster — far right, same eye line. */}
      {anchor && (
        <div className="ml-auto shrink-0">
          <CommunitiesLiveSpaces anchor={anchor} />
        </div>
      )}
    </div>
  );
}

/** The REAL /token-trade-full Live Spaces cluster (button + pulsing badge +
 *  drawer + "+" start), anchored on a community's launch. Identical wiring
 *  to TokenTradingView; only the anchor selection is communities-specific. */
function CommunitiesLiveSpaces({ anchor }: { anchor: CommunityCardVM }) {
  const router = useRouter();
  // Same minimal-launch cast the existing call sites use — buildLiveSpaces
  // only reads mint / creator / imageUrl / liveMode (+ optional mock hosts).
  const launch = useMemo(
    () =>
      ({
        mint: anchor.mint,
        creator: anchor.creator.handle,
        ticker: anchor.ticker,
        imageUrl: anchor.imageUrl,
        liveMode: "audio",
      }) as unknown as FakeSigmaLaunch,
    [anchor]
  );
  const live = useLiveRooms(anchor.mint, anchor.creator.handle);
  const spaces = useMemo(() => buildLiveSpaces(launch, live), [launch, live]);
  const [spacesOpen, setSpacesOpen] = useState(false);
  const liveSpacesBtnRef = useRef<HTMLButtonElement>(null);
  const totalListeners = spaces.totalListeners;
  const hasLiveSpaces = !!spaces.creator || spaces.community.length > 0;

  // "+" → the Create Live Space form pre-filled for the anchor community's
  // token (same URLSearchParams recipe as TokenTradingView).
  const startLiveSpace = () => {
    const params = new URLSearchParams({
      tagMint: anchor.mint,
      tagHandle: anchor.creator.handle,
      tagTicker: anchor.ticker,
    });
    router.push(`/streams/new?${params.toString()}`);
  };

  if (!hasLiveSpaces) return null;

  return (
    <>
      <div className="flex h-10 items-stretch gap-2">
        <div className="relative">
          <button
            ref={liveSpacesBtnRef}
            type="button"
            onClick={() => setSpacesOpen((v) => !v)}
            // "listeners", matching the drawer this opens (round 39's one
            // word for everyone in a room) — not the older wording.
            aria-label={`Live Spaces — ${totalListeners} ${
              totalListeners === 1 ? "listener" : "listeners"
            } for $${anchor.ticker}`}
            title={`${totalListeners} ${
              totalListeners === 1 ? "listener" : "listeners"
            } in live spaces for $${anchor.ticker}`}
            className="relative inline-flex h-full items-center gap-2 whitespace-nowrap rounded-lg border border-ink-700 bg-ink-800 px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={17} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          {totalListeners > 0 && (
            <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
              <span
                className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-60 motion-safe:animate-ping"
                aria-hidden
              />
              <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
                {totalListeners > 999 ? "999+" : totalListeners}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={startLiveSpace}
          aria-label={`Start a Live Space for $${anchor.ticker}`}
          title={`Start a Live Space for $${anchor.ticker}`}
          className="inline-flex aspect-square h-full shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Plus size={18} />
        </button>
      </div>
      <LiveSpacesDrawer
        open={spacesOpen}
        onClose={() => setSpacesOpen(false)}
        ticker={anchor.ticker}
        spaces={spaces}
        anchorRef={liveSpacesBtnRef}
        onJoin={(room) => {
          setSpacesOpen(false);
          router.push(room.streamId ? `/streams/${room.streamId}` : "/streams");
        }}
        onCreate={() => {
          setSpacesOpen(false);
          startLiveSpace();
        }}
      />
    </>
  );
}
