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
import { MonitorPlay, MoreVertical, Pin } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { standardItemActions } from "@/components/launchpad/standardItemActions";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { useTokenQuote } from "@/components/launchpad/useTokenQuote";
import { CreatePostModal } from "@/components/post/CreatePostModal";
import { usePinnedItems } from "@/components/launchpad/pinnedItems";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";

// Locked trigger chrome: 24px square chip with an inset hairline ring.
// before:-inset-2 is an INVISIBLE hit area — the painted chip stays exactly
// 24px, but a bare 24px target sitting beside the card title link is too
// small to hit reliably on a phone.
const TRIGGER_CLASS =
  "relative before:absolute before:-inset-2 before:content-[''] grid h-6 w-6 shrink-0 place-items-center rounded-[5px] bg-white/[0.03] text-ink-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] transition hover:-translate-y-px hover:bg-white/10 hover:text-white hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25)] active:scale-90";

/** The same trigger with NO inset ring (founder 2026-08-24: the
 *  prediction cue card's ⋮ drops its border; token/presale cards keep
 *  the ringed face). */
const TRIGGER_CLASS_BORDERLESS =
  "relative before:absolute before:-inset-2 before:content-[''] grid h-6 w-6 shrink-0 place-items-center rounded-[5px] bg-white/[0.03] text-ink-400 transition hover:-translate-y-px hover:bg-white/10 hover:text-white active:scale-90";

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
  borderless = false,
}: {
  label: string;
  displayName: string;
  /** Launch payload for the Quote-Post Q-card embed; null hides the
   *  Quote Post action (markets aren't launches). */
  quotedLaunch: LaunchCardData | null;
  share: CueCardShare;
  onToast: (msg: ReactNode) => void;
  /** Drop the trigger's inset ring (founder 2026-08-24 — the prediction
   *  cue card). Default false keeps every other card byte-identical. */
  borderless?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const triggerClass = borderless ? TRIGGER_CLASS_BORDERLESS : TRIGGER_CLASS;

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
        className={triggerClass}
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
      triggerClass={triggerClass}
    />
  );
}

function CueCardMenuActive({
  label,
  displayName,
  quotedLaunch,
  share,
  onToast,
  triggerClass = TRIGGER_CLASS,
}: {
  label: string;
  displayName: string;
  quotedLaunch: LaunchCardData | null;
  share: CueCardShare;
  onToast: (msg: ReactNode) => void;
  triggerClass?: string;
}) {
  const { shareViaDM, dmModal } = useShareDM();
  // Pin target — present only inside a pinned area (e.g. the token modal).
  const pinned = usePinnedItems();
  // React with Video — the shared ReactStudioLauncher via useTokenQuote.
  // This component is a PERSISTENT host (stays armed after the dropdown
  // closes), so mounting the launcher here honors the hoisting lesson:
  // never mount ReactStudioLauncher inside an outside-click-closing host.
  const { openReact, composer: reactStudio } = useTokenQuote();
  const [composer, setComposer] = useState<"post" | "quote" | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);

  // Auto-open on mount so the click that armed us also opens the dropdown
  // (ItemActionsMenu has no defaultOpen).
  useEffect(() => {
    wrapRef.current?.querySelector("button")?.click();
  }, []);

  // Reaction source: real launches feed openReact directly; markets (no
  // quotable launch) synthesize the minimal launch-shaped fields the
  // reaction-source adapter reads (id/title/thumb/text/author).
  const reactSubject = (quotedLaunch ??
    ({
      mint: `asset:${label}`,
      ticker: displayName.replace(/^\$/, ""),
      name: share.title,
      bannerUrl: null,
      imageUrl: share.avatarUrl ?? null,
      tagline: share.subtitle,
      creator: "sigma",
    } as unknown as LaunchCardData)) as unknown as FakeSigmaLaunch;

  // Round 24 — THE standard six, exact order (standardItemActions).
  // NOTE: markets carry no quotable launch — their "Quote Post" opens the
  // composer prefilled with the share text (never an empty composer, and
  // never a fabricated LaunchCardData).
  const actions = standardItemActions({
    onPost: () => setComposer("post"),
    onQuotePost: () => setComposer("quote"),
    onSendDM: () =>
      shareViaDM({
        title: share.title,
        subtitle: share.subtitle,
        avatarUrl: share.avatarUrl,
        message: share.message,
      }),
    // Real pin where a pinned area exists (the same rule the board /
    // screener row menus follow); the honest message elsewhere — a
    // host-side launcher outside the room shell still doesn't exist.
    onPinLiveRoom: () =>
      pinned.available && quotedLaunch
        ? pinned.pin({
            id: `token:${quotedLaunch.mint}`,
            kind: "token",
            label: displayName,
            sublabel: share.title,
            data: quotedLaunch,
          })
        : onToast(
            <>
              <Pin size={13} className="text-green-300" />
              <span>
                Pin to Live Room — coming soon for <b>{displayName}</b>
              </span>
            </>
          ),
    // No overlay launcher exists outside the live-room stack yet.
    onVideoOverlay: () =>
      onToast(
        <>
          <MonitorPlay size={13} className="text-green-300" />
          <span>Video Overlay — coming to Live Rooms</span>
        </>
      ),
    soon: pinned.available && quotedLaunch ? ["onVideoOverlay"] : ["onPinLiveRoom", "onVideoOverlay"],
    onReactVideo: () => openReact(reactSubject),
  });

  return (
    <>
      <span ref={wrapRef} className="contents">
        <ItemActionsMenu
          label={label}
          actions={actions}
          dense
          triggerClassName={triggerClass}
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
            // Markets carry no quotable launch (documented decision: never
            // fabricate a LaunchCardData) — their Quote Post prefills the
            // share text instead of silently opening an empty composer.
            initialBody={
              composer === "quote" && !quotedLaunch ? share.message : null
            }
          />,
          document.body
        )}
      {dmModal}
      {reactStudio}
    </>
  );
}
