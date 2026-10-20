"use client";

// HostInfoModal — the Host Info panel (opened from the ⋯ menu's "Host Info").
//
// Restores the FULL old-room host profile (the AudioSpaceLayout HostInfoPanel):
// identity + badges, the host's diamond-points (PTS) total, referral code, and
// the Solana / Ethereum / charity wallets — each with a copy button — plus the
// host HAND-OFF flow, plus a Follow button so a viewer can follow the host
// straight from here.
//
// Permission model:
//   • Host controls — Transfer Host · Hand Off & Leave · Leave Space — render
//     ONLY for the current host (`isCurrentHost`). Regular audience never see
//     them.
//   • The Follow button renders for everyone EXCEPT the current host (you don't
//     follow yourself), and ONLY when the parent passes `onToggleFollow`. The
//     room passes one when there is something real to follow (useHostFollow:
//     the follow API in a real space, a local flip in demo furniture), so a
//     handler-less button that taps into nothing can't render.
//
// Hand-off has two modes (old semantics):
//   • Transfer Host    — the co-host becomes host; YOU stay as a co-host.
//   • Hand Off & Leave — the co-host becomes host; YOU leave the space.
// Two-step picker: pick a co-host → confirm. Client-only; the parent flips the
// current-host state. Rendered inside the phone frame, so `absolute inset-0`
// scopes the overlay to the frame (not the whole viewport).

import { useEffect, useState } from "react";
import {
  X,
  UserCog,
  LogOut,
  ChevronLeft,
  Copy,
  Check,
  UserPlus,
  UserCheck,
  Loader2,
} from "lucide-react";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatPoints } from "@/lib/points";
import { cn } from "@/lib/utils";

// A labelled value row with a copy button — used for the referral code + each
// wallet (Solana / Ethereum / charity). `display` shortens what's shown while
// the full `value` is what gets copied.
function CopyField({
  label,
  value,
  display,
}: {
  label: string;
  value: string;
  display?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="min-w-0 flex-1">
      {label && (
        <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-ink-400">
          {label}
        </div>
      )}
      <div className="mt-0.5 flex items-center gap-2">
        <code className="flex-1 truncate rounded-md border border-ink-700 bg-ink-900 px-2 py-1 font-mono text-[12px] text-white">
          {display ?? value}
        </code>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${label}`}
          title={copied ? "Copied!" : "Copy"}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-ink-600 text-ink-200 transition hover:bg-ink-700"
        >
          {copied ? (
            <Check size={11} className="text-green-400" />
          ) : (
            <Copy size={11} />
          )}
        </button>
      </div>
    </div>
  );
}

export function HostInfoModal({
  open,
  onClose,
  host,
  isCurrentHost,
  isCreator = false,
  coHosts,
  canHandOff = true,
  onTransfer,
  onHandOffLeave,
  onLeave,
  points,
  referralCode,
  walletAddress,
  charityWalletAddress,
  isFollowing = false,
  onToggleFollow,
  followBusy = false,
  followError = null,
}: {
  open: boolean;
  onClose: () => void;
  /** The current room host (display identity). */
  host: MobileHost;
  /** True when the viewer is the current host → the hand-off + Leave controls
   *  show and the Follow button is hidden. Audience members get the opposite. */
  isCurrentHost: boolean;
  /** True → the charity-wallet Add / Edit / Save. Its Save is LOCAL ONLY
   *  (nothing persists or reaches the audience), so the room passes it only
   *  in demo furniture; a real space gets the read-only line until a
   *  per-space field and a persist route exist. */
  isCreator?: boolean;
  /** Current co-hosts — the hand-off targets. */
  coHosts: MobileHost[];
  /** False hides Transfer Host / Hand Off & Leave. A real space has no
   *  server route that moves host authority, so a transfer there would be a
   *  local fiction that the next refetch contradicts. Leave stays. */
  canHandOff?: boolean;
  /** Transfer host, staying as a co-host. */
  onTransfer: (userId: string) => void;
  /** Hand off host AND leave the space. */
  onHandOffLeave: (userId: string) => void;
  /** Leave the space (current host only). */
  onLeave: () => void;
  /** Host's diamond-points total — shown as the PTS pill. */
  points?: number;
  /** Host's referral code — copyable. */
  referralCode?: string;
  /** Host's Solana receive wallet — copyable. null/omitted = not read: the
   *  row is hidden, never a "no wallet" claim. */
  walletAddress?: string | null;
  /** Per-space charity wallet — copyable; the creator can edit it (optional). */
  charityWalletAddress?: string | null;
  /** Whether the viewer already follows the host. null = the server has not
   *  answered yet: the button renders disabled with a spinner, never a guess. */
  isFollowing?: boolean | null;
  /** Toggle following the host. No handler, no Follow button. */
  onToggleFollow?: () => void;
  /** A follow / unfollow is in flight (the button is disabled). */
  followBusy?: boolean;
  /** Why the last tap did not save. Shown inline: a flashItemToast paints
   *  outside the phone frame. */
  followError?: string | null;
}) {
  const [picker, setPicker] = useState<null | "transfer" | "handoff">(null);
  const [selected, setSelected] = useState<MobileHost | null>(null);
  // Charity wallet — local (preview) state so the creator's edits show without
  // a server round-trip. Demo furniture only: the room never sets `isCreator`
  // in a real space, where a local Save would read as saved but persist
  // nothing and reach no listener.
  const [charity, setCharity] = useState<string | null>(
    charityWalletAddress ?? null
  );
  const [editingCharity, setEditingCharity] = useState(false);
  const [charityDraft, setCharityDraft] = useState(charityWalletAddress ?? "");
  useEffect(() => {
    setCharity(charityWalletAddress ?? null);
  }, [charityWalletAddress]);

  if (!open) return null;

  const closeAll = () => {
    setPicker(null);
    setSelected(null);
    setEditingCharity(false);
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

  const trunc = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;

  return (
    <div
      className="absolute inset-0 z-[120] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={closeAll}
    >
      <div
        role="dialog"
        aria-label="Host info"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100%-2rem)] w-full max-w-[320px] flex-col overflow-hidden rounded-2xl border-2 border-white/15 bg-ink-800 shadow-2xl"
      >
        {picker ? (
          /* ── Hand-off picker (two-step) ── */
          <>
            <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2.5">
              <button
                type="button"
                onClick={() => (selected ? setSelected(null) : setPicker(null))}
                aria-label="Back"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-300 transition hover:bg-ink-700 hover:text-white"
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
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-300 transition hover:bg-ink-700 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            {selected ? (
              <div className="flex flex-col items-center gap-3 p-4 text-center">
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
                  <div className="mt-1 text-[12px] leading-snug text-ink-400">
                    {verbLine}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={confirm}
                  className="h-11 w-full rounded-xl bg-green-500 text-[13px] font-extrabold text-black transition hover:bg-green-400"
                >
                  {title}
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="text-[12px] text-ink-400 transition hover:text-white"
                >
                  Pick someone else
                </button>
              </div>
            ) : coHosts.length === 0 ? (
              <div className="p-6 text-center text-[12px] text-ink-400">
                No co-hosts available. Promote a speaker to co-host first.
              </div>
            ) : (
              <ul className="max-h-[280px] overflow-y-auto py-1">
                {coHosts.map((h) => (
                  <li key={h.userId}>
                    <button
                      type="button"
                      onClick={() => setSelected(h)}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-ink-700/70"
                    >
                      <Avatar
                        src={h.avatarUrl}
                        alt={h.username}
                        size={40}
                        className="ring-1 ring-white/15"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-extrabold text-white">
                            @{h.username}
                          </span>
                          {h.badges && h.badges.length > 0 && (
                            <BadgeRow badges={h.badges} size={12} max={2} />
                          )}
                        </div>
                        <div className="text-[10px] font-extrabold uppercase tracking-widest text-ink-500">
                          Co-Host
                        </div>
                      </div>
                      <span className="text-[11px] font-extrabold uppercase tracking-widest text-green-400">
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
            <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-2.5">
              <span className="flex-1 text-[14px] font-extrabold text-white">
                Host Info
              </span>
              <button
                type="button"
                onClick={closeAll}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-300 transition hover:bg-ink-700 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4">
              {/* Identity — with the diamond-points (PTS) pill inline on the
                  right so it no longer needs its own row. */}
              <div className="flex items-center gap-3">
                <Avatar
                  src={host.avatarUrl}
                  alt={host.username}
                  size={48}
                  className="shrink-0 ring-1 ring-white/20"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[16px] font-extrabold text-white">
                      {host.displayName ?? `@${host.username}`}
                    </span>
                    {host.badges && host.badges.length > 0 && (
                      <BadgeRow badges={host.badges} size={15} max={3} />
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="truncate text-[12px] font-semibold text-ink-300">
                      @{host.username}
                    </span>
                    <span className="text-[10px] font-extrabold uppercase tracking-widest text-green-300">
                      · Host
                    </span>
                  </div>
                </div>
                {typeof points === "number" && (
                  <span
                    className="shrink-0 inline-flex items-center gap-1 rounded-full border border-green-400/60 bg-green-400/10 px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-green-300"
                    style={{
                      textShadow:
                        "0 0 4px rgba(74, 222, 128, 0.85), 0 0 8px rgba(74, 222, 128, 0.4)",
                    }}
                  >
                    <DiamondGlyph size={11} glow={false} />
                    {formatPoints(points)}
                    <span className="ml-0.5 text-[9px] font-bold uppercase tracking-wider text-green-300/70">
                      PTS
                    </span>
                  </span>
                )}
              </div>

              {/* Follow — shown to everyone EXCEPT the current host (you don't
                  follow yourself), and only with a handler: the room passes
                  one only when there is a real account (or demo furniture) to
                  follow. Prominent green CTA so it can't be missed. Until the
                  server says whether the viewer already follows, it is a
                  disabled spinner, not a guessed "Follow". A tap never flips
                  it: while the write is in flight the button keeps its TRUE
                  label with a spinner, and only the server's answer moves it. */}
              {!isCurrentHost && onToggleFollow && (
                <>
                  {isFollowing === null ? (
                    <button
                      type="button"
                      disabled
                      aria-busy
                      aria-label="Loading follow status"
                      className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-ink-600 text-[13px] font-extrabold text-ink-400"
                    >
                      <Loader2 size={15} className="animate-spin" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onToggleFollow}
                      disabled={followBusy}
                      aria-busy={followBusy || undefined}
                      aria-pressed={isFollowing}
                      className={cn(
                        "mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-[13px] font-extrabold transition disabled:opacity-70",
                        isFollowing
                          ? "border border-ink-500 text-white hover:bg-ink-700/60"
                          : "bg-green-500 text-black hover:bg-green-400 shadow-[0_0_14px_rgba(74,222,128,0.4)]"
                      )}
                    >
                      {followBusy ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : isFollowing ? (
                        <UserCheck size={15} />
                      ) : (
                        <UserPlus size={15} />
                      )}
                      {isFollowing ? "Following" : "Follow"}
                    </button>
                  )}
                  {followError && (
                    <p
                      role="alert"
                      className="mt-1.5 text-[11px] leading-snug text-rose-300"
                    >
                      {followError}
                    </p>
                  )}
                </>
              )}

              <div className="mt-3 flex flex-col gap-2">
                {/* Referral code */}
                {referralCode && (
                  <CopyField label="Referral code" value={referralCode} />
                )}

                {/* Solana wallet — rendered only when the room has a real
                    address to show. A null here means the room never read the
                    host's wallet (every real user has one from signup), so a
                    "No wallet on file." line would be a claim nobody checked;
                    the row is hidden, like the PTS pill and referral code. */}
                {walletAddress && (
                  <div>
                    <CopyField
                      label="Solana wallet"
                      value={walletAddress}
                      display={trunc(walletAddress)}
                    />
                  </div>
                )}

                {/* Charity wallet */}
                <div>
                  <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-ink-400">
                    Charity wallet
                    <span className="rounded-full border border-pink-400/60 bg-pink-400/10 px-1 py-px text-[8px] font-extrabold uppercase leading-none tracking-wider text-pink-300">
                      Cause
                    </span>
                  </div>
                  {isCreator && editingCharity ? (
                    <div className="mt-0.5 space-y-1.5">
                      <input
                        value={charityDraft}
                        onChange={(e) => setCharityDraft(e.target.value)}
                        placeholder="Solana wallet address"
                        className="w-full rounded-md border border-ink-600 bg-ink-900 px-2 py-1 font-mono text-[12px] text-white focus:border-white focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCharity(charityDraft.trim() || null);
                            setEditingCharity(false);
                          }}
                          className="h-6 rounded-md bg-white px-2 text-[10px] font-bold text-black transition hover:bg-ink-200"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCharity(false);
                            setCharityDraft(charity ?? "");
                          }}
                          className="h-6 rounded-md border border-ink-500 px-2 text-[10px] font-bold text-ink-200 transition hover:bg-ink-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : charity ? (
                    <div className="mt-0.5 flex items-center gap-2">
                      <CopyField
                        label=""
                        value={charity}
                        display={trunc(charity)}
                      />
                      {isCreator && (
                        <button
                          type="button"
                          onClick={() => {
                            setCharityDraft(charity ?? "");
                            setEditingCharity(true);
                          }}
                          className="h-7 rounded-md border border-ink-500 px-2 text-[10px] font-bold text-ink-200 transition hover:bg-ink-700"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  ) : isCreator ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCharityDraft("");
                        setEditingCharity(true);
                      }}
                      className="mt-0.5 w-full rounded-md border border-dashed border-ink-600 px-2 py-1.5 text-left text-[11px] text-ink-300 transition hover:border-white hover:text-white"
                    >
                      + Add charity wallet
                    </button>
                  ) : (
                    <div className="mt-0.5 text-[11px] italic text-ink-400">
                      Host hasn&apos;t set a charity wallet for this space.
                    </div>
                  )}
                </div>
              </div>

              {/* Host controls — CURRENT HOST ONLY. Audience never sees these. */}
              {isCurrentHost && (
                <div className="mt-3 flex flex-col gap-2 rounded-xl border border-ink-600 bg-black/40 px-3 py-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-400">
                    Host controls
                  </div>
                  {canHandOff && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPicker("transfer")}
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-ink-500 text-[13px] font-extrabold text-white transition hover:border-white hover:bg-ink-700/60"
                      >
                        <UserCog size={15} /> Transfer Host
                      </button>
                      <button
                        type="button"
                        onClick={() => setPicker("handoff")}
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-ink-500 text-[13px] font-extrabold text-white transition hover:border-white hover:bg-ink-700/60"
                      >
                        <LogOut size={15} /> Hand Off &amp; Leave
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onLeave();
                    }}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-red-500/90 text-[13px] font-extrabold text-white transition hover:bg-red-500"
                  >
                    <LogOut size={15} /> Leave Space
                  </button>
                  <p className="text-[10px] leading-snug text-ink-400">
                    Handing off makes a co-host the new host. The original
                    creator stays credited — only the live-room host role moves.
                  </p>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
