"use client";

// CueCardMenu — the ⋮ overflow menu on every cue card (locked options:
// Post / Quote Post / Send via DM / Pin to Live Room; ⋮ never renders in
// quoted bubbles). Reuses the shared portal dropdown (ItemActionsMenu —
// position:fixed, portaled to document.body, viewport-clamped + flip-up,
// closes on scroll/resize/Escape/outside) so it can never re-anchor under
// the cards' hover transforms. Same recipe as the communities redesign's
// CommunityMenu.
//
// Real wiring:
//   • Post         → CreatePostModal (plain composer)
//   • Quote Post   → CreatePostModal with quotedLaunch (token Q-card embed)
//                    — only offered when the asset IS a launch; prediction
//                    markets skip it rather than fabricate a LaunchCardData.
//   • Send via DM  → useShareDM() → recipient picker → conversations API
//   • Pin to Live Room → toast placeholder
//     TODO: wire to the Live Room pin flow once a launcher exists outside
//     the room (the pin action currently lives inside the room's drawer).
//
// Lazy-armed like LiveCardMenu: a grid can render 100 cards, so until the
// user opens a menu we render only the cheap ⋮ trigger.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, Pencil, Pin, Quote, Send } from "lucide-react";
import { ItemActionsMenu, type ItemAction } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { CreatePostModal } from "@/components/post/CreatePostModal";
import type { LaunchCardData } from "@/lib/launchpad/serialize";

// Locked trigger chrome: 24px square chip with an inset hairline ring.
const TRIGGER_CLASS =
  "grid h-6 w-6 shrink-0 place-items-center rounded-[7px] bg-white/[0.03] text-ink-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] transition hover:-translate-y-px hover:bg-white/10 hover:text-white hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25)] active:scale-90";

export interface CueCardShare {
  title: string;
  subtitle: string;
  avatarUrl?: string;
  message: string;
}

export function CueCardMenu({
  label,
  /** Short display name for toasts, e.g. "$GRIND" or "this market". */
  displayName,
  quotedLaunch,
  share,
  onToast,
}: {
  label: string;
  displayName: string;
  /** Launch payload for the Quote-Post Q-card embed; null hides the
   *  Quote Post action (markets aren't launches). */
  quotedLaunch: LaunchCardData | null;
  share: CueCardShare;
  onToast: (msg: ReactNode) => void;
}) {
  const [armed, setArmed] = useState(false);

  if (!armed) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setArmed(true);
        }}
        aria-label={`More options for ${label}`}
        title="More options"
        className={TRIGGER_CLASS}
      >
        <MoreVertical size={14} />
      </button>
    );
  }
  return (
    <CueCardMenuActive
      label={label}
      displayName={displayName}
      quotedLaunch={quotedLaunch}
      share={share}
      onToast={onToast}
    />
  );
}

function CueCardMenuActive({
  label,
  displayName,
  quotedLaunch,
  share,
  onToast,
}: {
  label: string;
  displayName: string;
  quotedLaunch: LaunchCardData | null;
  share: CueCardShare;
  onToast: (msg: ReactNode) => void;
}) {
  const { shareViaDM, dmModal } = useShareDM();
  const [composer, setComposer] = useState<"post" | "quote" | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);

  // Auto-open on mount so the click that armed us also opens the dropdown
  // (ItemActionsMenu has no defaultOpen).
  useEffect(() => {
    wrapRef.current?.querySelector("button")?.click();
  }, []);

  const actions: ItemAction[] = [
    { label: "Post", icon: Pencil, onClick: () => setComposer("post") },
    ...(quotedLaunch
      ? [
          {
            label: "Quote Post",
            icon: Quote,
            onClick: () => setComposer("quote"),
          },
        ]
      : []),
    {
      label: "Send via DM",
      icon: Send,
      onClick: () =>
        shareViaDM({
          title: share.title,
          subtitle: share.subtitle,
          avatarUrl: share.avatarUrl,
          message: share.message,
        }),
    },
    {
      label: "Pin to Live Room",
      icon: Pin,
      // TODO: wire to the Live Room pinned-bubbles flow when a host-side
      // launcher exists outside the room shell.
      onClick: () =>
        onToast(
          <>
            <Pin size={13} className="text-green-300" />
            <span>
              Pinning <b>{displayName}</b> to Live Rooms is coming soon
            </span>
          </>
        ),
    },
  ];

  return (
    <>
      <span ref={wrapRef} className="contents">
        <ItemActionsMenu
          label={label}
          actions={actions}
          dense
          triggerClassName={TRIGGER_CLASS}
          triggerIconSize={14}
        />
      </span>
      {/* Portal the composer to <body>: this menu lives inside a card whose
          hover state applies a transform, and a transformed ancestor would
          re-anchor the modal's fixed overlay to the card box. */}
      {composer !== null &&
        createPortal(
          <CreatePostModal
            open
            onClose={() => setComposer(null)}
            quotedLaunch={composer === "quote" ? quotedLaunch : null}
          />,
          document.body
        )}
      {dmModal}
    </>
  );
}
