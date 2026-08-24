"use client";

// useOpenTokenSemi — THE creator-token click for every surface (founder
// 2026-08-10: "clicks must open the semi-expanded view first, then expand
// to the full trading view — from every entry point").
//
// One hook, both branches of the platform rule:
//   • dock column available → the in-dock semi-expanded ticket
//     (DockTakeoverFrame + DockTokenSemiView — the Terminal/feed-grid flow)
//   • no dock (below 1440px, off-dock routes) → the SAME ticket inside
//     TakeoverModalShell, portalled to <body>
// Expand from either branch routes to /trade-view-v2/[mint], which since
// the 2026-08-10 resolver change never 404s a plausible mint.
//
// The ticket + converters are dynamic-imported at click time (they pull the
// Tv2/Solana graph — the TokensModule precedent) so feed/profile bundles
// stay clean. Callers must render `{portal}` once alongside their tree for
// the modal branch to paint.

import {
  useCallback,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Coins } from "lucide-react";
import {
  useDockOrModal,
  DockTakeoverFrame,
  TakeoverModalShell,
} from "@/components/dock/useDockOrModal";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { Tv2TokenData } from "@/components/launchpad/tradeViewV2/tokenContext";

type SemiViewProps = {
  token: Tv2TokenData;
  presale?: boolean;
  onExpand: () => void;
  onClose?: () => void;
};

export function useOpenTokenSemi(): {
  openTokenSemi: (launch: FakeSigmaLaunch) => void;
  /** Render once in the caller's tree — hosts the no-dock modal branch. */
  portal: ReactNode;
} {
  const router = useRouter();
  const { dockAvailable, openInDock, close, modalOpen, openModal } =
    useDockOrModal();
  const [modalTicket, setModalTicket] = useState<{
    token: Tv2TokenData;
    presale: boolean;
    mint: string;
  } | null>(null);
  // The dynamically-loaded ticket component — kept in a ref-backed state so
  // the modal branch can render it after the async click resolves.
  const [SemiView, setSemiView] = useState<ComponentType<SemiViewProps> | null>(
    null
  );
  const openSeq = useRef(0);

  const dismiss = useCallback(() => {
    setModalTicket(null);
    close();
  }, [close]);

  const openTokenSemi = useCallback(
    (launch: FakeSigmaLaunch) => {
      const seq = ++openSeq.current;
      void (async () => {
        const [semiMod, convMod, termMod] = await Promise.all([
          import("@/components/dock/DockSemiExpanded"),
          import("@/components/launchpad/entryToTv2Token"),
          import("@/components/launchpad/terminalData"),
        ]);
        if (seq !== openSeq.current) return; // a newer click superseded us
        const Semi = semiMod.DockTokenSemiView as ComponentType<SemiViewProps>;
        setSemiView(() => Semi);
        const token = convMod.entryToTv2Token(
          termMod.terminalEntryFromLaunch(launch)
        );
        const presale = launch.phase === "presale";
        const expand = () => {
          dismiss();
          router.push(tokenHref(launch.mint), { scroll: false });
        };
        if (dockAvailable) {
          setModalTicket(null);
          // Release first: openInDock no-ops while the override is already
          // ours, so card B's tap would otherwise keep card A's ticket.
          close();
          // Always seamless now — pre-sales flipped to the redesigned
          // full-bleed variant 2026-08-24, same frame recipe as tokens.
          openInDock(
            <DockTakeoverFrame label="Creator token" bare seamless onClose={dismiss}>
              <Semi
                token={token}
                presale={presale}
                onClose={dismiss}
                onExpand={expand}
              />
            </DockTakeoverFrame>
          );
        } else {
          setModalTicket({ token, presale, mint: launch.mint });
          openModal();
        }
      })();
    },
    [dockAvailable, openInDock, openModal, close, dismiss, router]
  );

  const portal =
    modalOpen && modalTicket && SemiView ? (
      <TakeoverModalShell
        icon={<Coins size={14} />}
        title="Creator token"
        ariaLabel="Creator token ticket"
        onClose={dismiss}
      >
        <SemiView
          token={modalTicket.token}
          presale={modalTicket.presale}
          onClose={dismiss}
          onExpand={() => {
            dismiss();
            router.push(tokenHref(modalTicket.mint), { scroll: false });
          }}
        />
      </TakeoverModalShell>
    ) : null;

  return { openTokenSemi, portal };
}
