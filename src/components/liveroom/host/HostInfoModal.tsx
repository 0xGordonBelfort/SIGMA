"use client";

// HostInfoModal — the Host Info panel (opened from the ⋯ menu's "Host Info")
// with the host HAND-OFF flow, replicated from the old AudioSpaceLayout
// HostInfoPanel + MobileLiveLayout TransferHostPicker.
//
// Two hand-off modes (old semantics):
//   • Transfer Host    — the co-host becomes host; YOU stay as a co-host.
//   • Hand Off & Leave — the co-host becomes host; YOU leave the space.
// Two-step picker: pick a co-host → confirm. The whole thing is client-only
// (no server route ever existed); the parent flips the current-host state.
//
// Rendered inside the phone frame, so `absolute inset-0` scopes the overlay to
// the frame (not the whole viewport).

import { useState } from "react";
import { X, UserCog, LogOut, ChevronLeft } from "lucide-react";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";

export function HostInfoModal({
  open,
  onClose,
  host,
  isCurrentHost,
  coHosts,
  onTransfer,
  onHandOffLeave,
  onLeave,
}: {
  open: boolean;
  onClose: () => void;
  /** The current room host (display identity). */
  host: MobileHost;
  /** True when the viewer is the current host → the hand-off controls show. */
  isCurrentHost: boolean;
  /** Current co-hosts — the hand-off targets. */
  coHosts: MobileHost[];
  /** Transfer host, staying as a co-host. */
  onTransfer: (userId: string) => void;
  /** Hand off host AND leave the space. */
  onHandOffLeave: (userId: string) => void;
  /** Leave the space (offered once you've handed off). */
  onLeave: () => void;
}) {
  const [picker, setPicker] = useState<null | "transfer" | "handoff">(null);
  const [selected, setSelected] = useState<MobileHost | null>(null);

  if (!open) return null;

  const closeAll = () => {
    setPicker(null);
    setSelected(null);
    onClose();
  };

  const title = picker === "transfer" ? "Transfer Host" : "Hand Off & Leave";
  const verbLine =
    picker === "transfer"
      ? "Make this co-host the new host. You'll stay in the space as a co-host."
      : "Make this co-host the new host. You'll leave the space immediately.";

  const confirm = () => {
    if (!selected) return;
    const mode = picker;
    setPicker(null);
    setSelected(null);
    if (mode === "transfer") onTransfer(selected.userId);
    else onHandOffLeave(selected.userId);
  };

  return (
    <div
      className="absolute inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="presentation"
      onClick={closeAll}
    >
      <div
        role="dialog"
        aria-label="Host info"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[320px] rounded-2xl border-2 border-white/15 bg-ink-800 shadow-2xl overflow-hidden"
      >
        {picker ? (
          /* ── Hand-off picker (two-step) ── */
          <>
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-white/10">
              <button
                type="button"
                onClick={() => (selected ? setSelected(null) : setPicker(null))}
                aria-label="Back"
                className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-700 transition"
              >
                <ChevronLeft size={18} />
              </button>
              <span className="flex-1 text-[14px] font-extrabold text-white">
                {title}
              </span>
              <button
                type="button"
                onClick={closeAll}
                aria-label="Close"
                className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-700 transition"
              >
                <X size={18} />
              </button>
            </div>

            {selected ? (
              // Confirm step
              <div className="p-4 flex flex-col items-center text-center gap-3">
                <Avatar
                  src={selected.avatarUrl}
                  alt={selected.username}
                  size={56}
                  className="ring-1 ring-white/20"
                />
                <div>
                  <div className="text-[15px] font-extrabold text-white">
                    @{selected.username}
                  </div>
                  <div className="text-[12px] text-ink-400 mt-1 leading-snug">
                    {verbLine}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={confirm}
                  className="w-full h-11 rounded-xl bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold transition"
                >
                  {title}
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="text-[12px] text-ink-400 hover:text-white transition"
                >
                  Pick someone else
                </button>
              </div>
            ) : coHosts.length === 0 ? (
              <div className="p-6 text-center text-[12px] text-ink-400">
                No co-hosts available. Promote a speaker to co-host first.
              </div>
            ) : (
              // List step
              <ul className="py-1 max-h-[280px] overflow-y-auto">
                {coHosts.map((h) => (
                  <li key={h.userId}>
                    <button
                      type="button"
                      onClick={() => setSelected(h)}
                      className="w-full flex items-center gap-3 px-3 py-2 hover:bg-ink-700/70 transition text-left"
                    >
                      <Avatar
                        src={h.avatarUrl}
                        alt={h.username}
                        size={40}
                        className="ring-1 ring-white/15"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-extrabold text-white truncate">
                            @{h.username}
                          </span>
                          {h.badges && h.badges.length > 0 && (
                            <BadgeRow badges={h.badges} size={12} max={2} />
                          )}
                        </div>
                        <div className="text-[10px] uppercase tracking-widest text-ink-500 font-extrabold">
                          Co-Host
                        </div>
                      </div>
                      <span className="text-[11px] uppercase tracking-widest text-green-400 font-extrabold">
                        Select
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          /* ── Host Info ── */
          <>
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-white/10">
              <span className="flex-1 text-[14px] font-extrabold text-white">
                Host Info
              </span>
              <button
                type="button"
                onClick={closeAll}
                aria-label="Close"
                className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-700 transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* Identity */}
            <div className="flex items-center gap-3 px-4 py-4">
              <Avatar
                src={host.avatarUrl}
                alt={host.username}
                size={52}
                className="ring-1 ring-white/20"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[16px] font-extrabold text-white truncate">
                    @{host.username}
                  </span>
                  {host.badges && host.badges.length > 0 && (
                    <BadgeRow badges={host.badges} size={16} max={3} />
                  )}
                </div>
                <div className="text-[11px] uppercase tracking-widest text-green-300 font-extrabold mt-0.5">
                  Host
                </div>
              </div>
            </div>

            {/* Host controls (or leave, once handed off) */}
            <div className="px-4 pb-4">
              {isCurrentHost ? (
                <div className="rounded-xl border border-ink-600 bg-black/40 px-3 py-3 flex flex-col gap-2">
                  <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold">
                    Host controls
                  </div>
                  <button
                    type="button"
                    onClick={() => setPicker("transfer")}
                    className="w-full h-10 rounded-xl border border-ink-500 hover:border-white hover:bg-ink-700/60 text-white text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition"
                  >
                    <UserCog size={15} /> Transfer Host
                  </button>
                  <button
                    type="button"
                    onClick={() => setPicker("handoff")}
                    className="w-full h-10 rounded-xl border border-ink-500 hover:border-white hover:bg-ink-700/60 text-white text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition"
                  >
                    <LogOut size={15} /> Hand Off &amp; Leave
                  </button>
                  <p className="text-[10px] text-ink-400 leading-snug">
                    Handing off makes a co-host the new host. The original
                    creator stays credited — only the live-room host role moves.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-ink-600 bg-black/40 px-3 py-3 flex flex-col gap-2">
                  <p className="text-[12px] text-ink-300 leading-snug">
                    You handed off host and are now a co-host.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onLeave();
                    }}
                    className="w-full h-10 rounded-xl bg-red-500/90 hover:bg-red-500 text-white text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition"
                  >
                    <LogOut size={15} /> Leave Space
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
