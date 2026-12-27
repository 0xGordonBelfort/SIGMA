"use client";

// AdManagerModal — the in-room "⋯ → Advertisements" sheet. Lists the host's
// ads, lets them enable/disable each (enabled ads show the green "Play
// Advertisement" dot in the top bar), play one instantly on the video board, or
// remove it. Uploading new ads happens in the space's Advanced → Advertisements
// settings; this sheet is for managing + playing them in the room. Frame-scoped
// bottom sheet (mirrors CreateTokenModal / LinkTokenSheet).

import { Megaphone, Play, Trash2, Film, X } from "lucide-react";
import type { LiveAd } from "@/lib/liveroom/useLiveAds";

export function AdManagerModal({
  open,
  onClose,
  ads,
  onSetEnabled,
  onPlay,
  onPlayAll,
  onRemove,
  onAddSample,
}: {
  open: boolean;
  onClose: () => void;
  ads: LiveAd[];
  onSetEnabled: (id: string, enabled: boolean) => void;
  onPlay: (ad: LiveAd) => void;
  /** Play every ENABLED ad back-to-back as one queue. */
  onPlayAll?: () => void;
  onRemove: (id: string) => void;
  /** Preview-only: seed a sample ad so the flow is demoable in-room. */
  onAddSample?: () => void;
}) {
  const enabledCount = ads.filter((a) => a.enabled).length;
  return (
    <div
      className="absolute inset-0 z-[60] overflow-hidden"
      aria-hidden={!open}
      // inert (React 19) — same recipe as DecksDrawer:452. aria-hidden hides
      // the closed sheet from the a11y tree and pointer-events:none blocks the
      // MOUSE, but neither takes its controls out of the tab order: the sheet
      // stays mounted, so an AUDIENCE member could Tab to "Disable ad" / "Play
      // advertisement" / "Remove ad" and activate them with Enter — verified
      // flipping a host's ad off that way. That breaks the standing rule that
      // the audience never reaches a broadcast control. `inert` removes the
      // whole subtree from focus, hit-testing and the a11y tree at once, so
      // the gate no longer depends on the trigger alone being host-only.
      inert={!open}
      style={{ pointerEvents: open ? "auto" : "none" }}
    >
      {/* Scrim. */}
      <div
        className="absolute inset-0 bg-black/60 transition-opacity duration-300"
        style={{ opacity: open ? 1 : 0 }}
        onClick={onClose}
        aria-hidden
      />
      {/* Bottom sheet. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Advertisements"
        className="absolute inset-x-0 bottom-0 flex flex-col rounded-t-3xl border-t border-white/10 bg-ink-900"
        style={{
          maxHeight: "82%",
          transform: open ? "translateY(0)" : "translateY(100%)",
          transition: "transform 300ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
      >
        <div className="shrink-0 px-4 pt-2 pb-2">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 shrink-0 rounded-xl inline-flex items-center justify-center bg-green-500/15 text-green-300">
              <Megaphone size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-extrabold text-white leading-tight">
                Advertisements
              </div>
              <div className="text-[11px] text-ink-400 leading-tight">
                Play an ad on the video board. Enabled ads show the green dot.
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {onPlayAll && enabledCount >= 2 && (
          <div className="shrink-0 px-3 pb-2">
            <button
              type="button"
              onClick={onPlayAll}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-green-500 px-3 py-2 text-[12px] font-bold text-black transition hover:bg-green-400"
            >
              <Play size={13} /> Play all {enabledCount} back-to-back
            </button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 space-y-2">
          {ads.length === 0 ? (
            <div className="pt-6 pb-4 text-center">
              <div className="text-[13px] font-semibold text-ink-300">
                No advertisements yet
              </div>
              <div className="mt-1 px-4 text-[11px] leading-snug text-ink-500">
                Upload video or image ads in your space&apos;s{" "}
                <span className="text-ink-300">Advanced → Advertisements</span>{" "}
                settings.
              </div>
              {onAddSample && (
                <button
                  type="button"
                  onClick={onAddSample}
                  className="mt-3 rounded-full bg-green-500 px-4 py-2 text-[12px] font-bold text-black transition hover:bg-green-400 max-lg:hidden"
                >
                  Add a sample ad
                </button>
              )}
            </div>
          ) : (
            ads.map((ad, i) => (
              <div
                key={ad.id}
                className="flex items-center gap-2.5 rounded-2xl border border-white/[0.07] bg-ink-800 p-2"
              >
                <span className="relative h-11 w-16 shrink-0 overflow-hidden rounded-lg bg-ink-900 ring-1 ring-white/10">
                  {ad.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={ad.url}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-ink-300">
                      <Film size={16} />
                    </span>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-bold text-white">
                    {ad.name || `Advertisement ${i + 1}`}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-400">
                    <span className="font-bold uppercase tracking-wider">
                      {ad.kind}
                    </span>
                    {ad.enabled && (
                      <span className="inline-flex items-center gap-1 text-green-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
                        dot on
                      </span>
                    )}
                  </div>
                </div>
                {/* Enable / disable — drives the top-bar green dot. */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={ad.enabled}
                  onClick={() => onSetEnabled(ad.id, !ad.enabled)}
                  aria-label={ad.enabled ? "Disable ad" : "Enable ad"}
                  className={
                    "h-7 shrink-0 rounded-full px-2.5 text-[10px] font-extrabold uppercase tracking-wider transition " +
                    (ad.enabled
                      ? "border border-green-500/40 bg-green-500/20 text-green-300"
                      : "border border-ink-700 bg-ink-800 text-ink-400 hover:text-ink-200")
                  }
                >
                  {ad.enabled ? "On" : "Off"}
                </button>
                {/* Play now — plays this ad on the board immediately. */}
                <button
                  type="button"
                  onClick={() => onPlay(ad)}
                  aria-label={`Play ${ad.name || "advertisement"}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-green-500 px-2.5 text-[11px] font-bold text-black transition hover:bg-green-400"
                >
                  <Play size={12} /> Play
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(ad.id)}
                  aria-label="Remove ad"
                  className="shrink-0 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-700 hover:text-red-300"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
