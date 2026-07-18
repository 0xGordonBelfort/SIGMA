"use client";

// LiveSpacesButton — the /token-trade-full "Live Spaces" cluster ported for
// TradeViewV2 (CHANGE #4):
//   • the "Live Spaces" bubble (mic icon + green pulsing listener badge) that
//     opens the REAL LiveSpacesDrawer dropdown (creator-led + community-led
//     rooms) — buildLiveSpaces + useLiveRooms + LiveSpacesDrawer are the live
//     app components/data (they fall back to deterministic demo rooms with no
//     backend, so the cluster always renders).
//   • a green "+" button that opens a Create Space modal, pre-populated with the
//     token ticker.
//
// Note vs the original: the original "+" navigates to the auth-gated /streams/new
// route (pre-filled via URL params). This no-auth preview instead opens a
// self-contained modal so nothing navigates away; the ticker pre-fill matches.

import { useMemo, useRef, useState } from "react";
import { Mic, Plus, Radio, Video, X } from "lucide-react";
import { buildLiveSpaces } from "@/components/launchpad/liveSpaces";
import { LiveSpacesDrawer } from "@/components/launchpad/LiveSpacesDrawer";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";

export function LiveSpacesButton({
  mint,
  creator,
  ticker,
  imageUrl,
}: {
  mint: string;
  creator: string;
  ticker: string;
  imageUrl: string | null;
}) {
  const launch = useMemo(
    () =>
      ({
        mint,
        creator,
        ticker,
        imageUrl,
        liveMode: "audio",
      }) as unknown as FakeSigmaLaunch,
    [mint, creator, ticker, imageUrl]
  );
  const live = useLiveRooms(mint, creator);
  const spaces = useMemo(() => buildLiveSpaces(launch, live), [launch, live]);
  const [spacesOpen, setSpacesOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const liveSpacesBtnRef = useRef<HTMLDivElement>(null);
  const totalListeners = spaces.totalListeners;
  const hasLiveSpaces = !!spaces.creator || spaces.community.length > 0;

  if (!hasLiveSpaces) return null;

  return (
    <>
      <div className="flex h-10 items-stretch gap-2">
        {/* Live Spaces bubble — exact styling from /token-trade-full (charcoal
            ink surface, recolored to the page palette; green pulsing badge).
            The dropdown centers on THIS wrapper (its anchor), so we extend the
            wrapper's box 48px to the left with pl-12 and cancel the visual shift
            with -ml-12: the button stays put, but the drawer's center moves ~24px
            left — giving the menu breathing room from the screen's right edge
            without moving the button. (Wrapper still contains the button, so the
            drawer's outside-click/toggle logic is unaffected.) */}
        <div ref={liveSpacesBtnRef} className="relative -ml-12 pl-12">
          <button
            type="button"
            onClick={() => setSpacesOpen((v) => !v)}
            aria-label={`Live Spaces — ${totalListeners} listening for $${ticker}`}
            title={`${totalListeners} listening in live spaces for $${ticker}`}
            className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          {totalListeners > 0 && (
            <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
              <span
                className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60"
                aria-hidden
              />
              <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
                {totalListeners > 999 ? "999+" : totalListeners}
              </span>
            </span>
          )}
        </div>

        {/* Green "+" — opens the Create Space modal pre-filled with the ticker. */}
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          aria-label={`Start a Live Space for $${ticker}`}
          title={`Start a Live Space for $${ticker}`}
          className="inline-flex aspect-square h-full shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Plus size={20} />
        </button>
      </div>

      <LiveSpacesDrawer
        open={spacesOpen}
        onClose={() => setSpacesOpen(false)}
        ticker={ticker}
        spaces={spaces}
        anchorRef={liveSpacesBtnRef}
        onJoin={() => setSpacesOpen(false)}
        onCreate={() => {
          setSpacesOpen(false);
          setCreateOpen(true);
        }}
      />

      {createOpen && (
        <CreateSpaceModal ticker={ticker} onClose={() => setCreateOpen(false)} />
      )}
    </>
  );
}

// Create Space modal — a self-contained preview stand-in for the /streams/new
// create form, pre-populated with the token ticker.
function CreateSpaceModal({
  ticker,
  onClose,
}: {
  ticker: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(`$${ticker} Live Space`);
  const [media, setMedia] = useState<"audio" | "video">("audio");
  return (
    <div className="fixed inset-0 z-[400] flex items-center justify-center p-4">
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
      />
      <div className="relative w-full max-w-[420px] overflow-hidden rounded-2xl border border-[#232723] bg-[#151815] shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]">
        <div className="flex items-center justify-between border-b border-[#232723] px-4 py-3">
          <div className="flex items-center gap-2 text-[15px] font-bold text-white">
            <Radio size={16} className="text-[#4ade80]" /> Create a Live Space
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="text-[#8b938b] transition hover:text-white"
          >
            <X size={18} />
          </button>
        </div>
        <div className="space-y-4 p-4">
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-[#8b938b]">
              Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-[#232723] bg-[#0e100e] px-3 py-2.5 text-[14px] text-white outline-none transition focus:border-[#4ade80]/50"
            />
          </div>
          <div>
            <div className="mb-1.5 text-[12px] font-semibold text-[#8b938b]">
              Tagged token
            </div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-[#232723] bg-[#0e100e] px-3 py-2 text-[13px] font-bold text-[#c9d1c9]">
              ${ticker}
            </span>
          </div>
          <div>
            <div className="mb-1.5 text-[12px] font-semibold text-[#8b938b]">
              Broadcast
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(["audio", "video"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMedia(m)}
                  className={
                    "flex h-10 items-center justify-center gap-2 rounded-lg text-[13px] font-bold capitalize transition " +
                    (media === m
                      ? "bg-[#4ade80] text-[#052e16]"
                      : "border border-[#232723] bg-[#0e100e] text-[#8b938b] hover:text-white")
                  }
                >
                  {m === "audio" ? <Mic size={14} /> : <Video size={14} />} {m}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#4ade80] text-[14px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
          >
            <Radio size={15} /> Go Live
          </button>
        </div>
      </div>
    </div>
  );
}
