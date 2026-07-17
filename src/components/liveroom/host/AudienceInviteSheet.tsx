"use client";

// AudienceInviteSheet — the quick-invite popup shown when the host taps an
// audience member's avatar in the speaker grid (X-Spaces style): invite them
// straight to Speak or Co-Host. Renders as a bottom sheet scoped to the phone
// frame (absolute inset-0).

import { X, Mic, Star } from "lucide-react";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";

export function AudienceInviteSheet({
  target,
  onClose,
  onInviteSpeaker,
  onInviteCohost,
  speakersFull,
  cohostsFull,
}: {
  target: MobileHost | null;
  onClose: () => void;
  onInviteSpeaker: (userId: string) => void;
  onInviteCohost: (userId: string) => void;
  speakersFull: boolean;
  cohostsFull: boolean;
}) {
  if (!target) return null;
  return (
    <div
      className="absolute inset-0 z-[118] flex items-end justify-center p-3 bg-black/60 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={`Invite @${target.username}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] overflow-hidden rounded-2xl border-2 border-white/15 bg-ink-800 shadow-2xl"
      >
        {/* Identity header */}
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <Avatar
            src={target.avatarUrl}
            alt={target.username}
            size={44}
            className="ring-1 ring-white/20"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[15px] font-extrabold text-white truncate">
                @{target.username}
              </span>
              {target.badges && target.badges.length > 0 && (
                <BadgeRow badges={target.badges} size={14} max={2} />
              )}
            </div>
            <div className="text-[11px] text-ink-400">In the audience</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-700 transition"
          >
            <X size={18} />
          </button>
        </div>
        {/* Invite actions */}
        <div className="px-4 pb-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={speakersFull}
            onClick={() => onInviteSpeaker(target.userId)}
            className="w-full h-11 rounded-xl bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Mic size={15} /> Invite to Speak
          </button>
          <button
            type="button"
            disabled={cohostsFull || speakersFull}
            onClick={() => onInviteCohost(target.userId)}
            className="w-full h-11 rounded-xl border border-green-400/60 bg-green-500/10 hover:bg-green-500/20 text-green-200 text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Star size={15} /> Invite to Co-Host
          </button>
        </div>
      </div>
    </div>
  );
}
