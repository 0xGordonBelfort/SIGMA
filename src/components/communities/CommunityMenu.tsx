"use client";

// CommunityMenu — the ⋮ overflow menu on every community card/row (locked
// v9 options: Post / Quote Post / Send via DM / Pin to Live Room, plus
// View profile — the /c/[mint]/profile entry point, founder 2026-08-27:
// every launch gets a Community Profile page). Reuses
// the shared portal dropdown (ItemActionsMenu — position:fixed, portaled to
// document.body, viewport-clamped + flip-up, closes on scroll/resize/Escape/
// outside) so it can never re-anchor under the cards' hover transforms.
//
// Real wiring:
//   • Post         → CreatePostModal (plain composer)
//   • Quote Post   → CreatePostModal with quotedLaunch (token Q-card embed →
//                    POST /api/posts { quotedLaunchMint })
//   • Send via DM  → useShareDM() → recipient picker → conversations API
//   • Pin to Live Room → toast placeholder
//     TODO: wire to the Live Room pin flow once a launcher exists outside
//     the room (the pin action currently lives inside the room's drawer).
//
// Lazy-armed like LiveCardMenu: a grid can render 200 communities, so until
// the user opens a menu we render only the cheap ⋮ trigger.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { MoreVertical, Pencil, Pin, Quote, Send, User } from "lucide-react";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { CreatePostModal } from "@/components/post/CreatePostModal";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import type { CommunityCardVM } from "@/lib/communities/discovery";

// v9 trigger chrome: 24px square chip with an inset hairline ring.
// before:-inset-2 is an INVISIBLE hit area — the painted chip stays exactly
// 24px, but a bare 24px target beside the community card's title link is too
// small to hit reliably on a phone.
const TRIGGER_CLASS =
  // Borderless ghost (founder 2026-08-17: no box/ring around the ⋮ —
  // the icon alone, hover gives it a soft fill). Keeps the -inset-2
  // expanded hit area.
  "relative before:absolute before:-inset-2 before:content-[''] grid h-6 w-6 shrink-0 place-items-center rounded-[5px] text-ink-400 transition hover:-translate-y-px hover:bg-white/10 hover:text-white active:scale-90";

/** Minimal LaunchCardData for the Q-card quote embed, built from the
 *  discovery VM (honest nulls where the VM has no real value). */
function toQuotedLaunch(c: CommunityCardVM): LaunchCardData {
  return {
    mint: c.mint,
    ticker: c.ticker,
    name: c.name,
    emoji: c.ticker.slice(0, 1) || "🪙",
    imageUrl: c.imageUrl,
    bannerUrl: null,
    tagline: "",
    creator: c.creator.handle,
    kind: "fair",
    phase: "live",
    priceUsd: 0,
    change24h: c.change24hPct,
    marketCapUsd: c.marketCapUsd ?? 0,
    volumeUsd24h: 0,
    athUsd: null,
    diamondReward: null,
    heartCount: null,
    holders: c.holderCount,
    raisedSol: null,
    // Solana GRADUATION_SOL_THRESHOLD; 116 was never either chain's figure.
    // A Robinhood row gets serializeForCard's own 0 (its curve graduates in
    // ETH, not on this figure), now that the VM carries the chain.
    graduationSol: c.chain === "robinhood" ? 0 : 85,
    chartSeries: [],
    launchedAt: new Date(Date.now() - c.ageDays * 86_400_000).toISOString(),
    degen: false,
    degenUntil: null,
    presaleEndsAt: null,
    // The card's real chain (discovery reads TokenLaunch.chain). It was a
    // hardcoded "solana", so quoting a Robinhood community embedded a Solana
    // Q-card. Absent on the fixture builders only, which are Solana.
    chain: c.chain ?? "solana",
    // The discovery VM records no fee split, pair or Big Red — all false /
    // absent reads as a legacy PLAIN row, no contract glyph (T4); the nulls
    // are "not recorded".
    features: { gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false },
    quoteAssetKey: null,
    bigRedBuybackBps: null,
    goldHourUtc: null,
  };
}

export function CommunityMenu({
  community,
  onToast,
}: {
  community: CommunityCardVM;
  onToast: (msg: React.ReactNode) => void;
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
        aria-label={`More options for ${community.name}`}
        title="More options"
        className={TRIGGER_CLASS}
      >
        <MoreVertical size={14} />
      </button>
    );
  }
  return <CommunityMenuActive community={community} onToast={onToast} />;
}

function CommunityMenuActive({
  community,
  onToast,
}: {
  community: CommunityCardVM;
  onToast: (msg: React.ReactNode) => void;
}) {
  const { shareViaDM, dmModal } = useShareDM();
  const router = useRouter();
  const [composer, setComposer] = useState<"post" | "quote" | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);

  // Auto-open on mount so the click that armed us also opens the dropdown
  // (same forwarding trick as LiveCardMenu — ItemActionsMenu has no
  // defaultOpen).
  useEffect(() => {
    wrapRef.current?.querySelector("button")?.click();
  }, []);

  function sendDM() {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/c/${community.mint}`
        : `/c/${community.mint}`;
    shareViaDM({
      title: community.name,
      subtitle: `$${community.ticker} community`,
      avatarUrl: community.imageUrl ?? undefined,
      message: `Check out the ${community.name} community — $${community.ticker}\n${url}`,
    });
  }

  const actions = [
    {
      label: "View profile",
      icon: User,
      onClick: () => router.push(`/c/${community.mint}/profile`),
    },
    { label: "Post", icon: Pencil, onClick: () => setComposer("post") },
    { label: "Quote Post", icon: Quote, onClick: () => setComposer("quote") },
    { label: "Send via DM", icon: Send, onClick: sendDM },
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
              Pinning <b>${community.ticker}</b> to Live Rooms is coming soon
            </span>
          </>
        ),
    },
  ];

  return (
    <>
      <span ref={wrapRef} className="contents">
        <ItemActionsMenu
          label={community.name}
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
            quotedLaunch={
              composer === "quote" ? toQuotedLaunch(community) : null
            }
          />,
          document.body
        )}
      {dmModal}
    </>
  );
}
