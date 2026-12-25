"use client";

// useOpenTokenSemi — THE creator-token click for every surface (founder
// 2026-08-10: "clicks must open the semi-expanded view first, then expand
// to the full trading view — from every entry point").
//
// One hook, both branches of the platform rule:
//   • dock column available → the in-dock semi-expanded ticket
//     (DockTakeoverFrame + DockTokenSemiView — the Terminal/feed-grid flow)
//   • no dock (below 1200px, off-dock routes) → the SAME ticket inside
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
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { Tv2TokenData } from "@/components/launchpad/tradeViewV2/tokenContext";
import type { PhoneTokenPageProps } from "@/components/token/phone/PhoneTokenPage";
import type { PageOpen } from "@/components/token/phone/TokenTabs";

type SemiViewProps = {
  token: Tv2TokenData;
  presale?: boolean;
  onExpand: () => void;
  onClose?: () => void;
  favoriteKey?: string;
  aggregated?: boolean;
};

/** Identity a host knows and the launch shape cannot carry.
 *
 *  ⚠️ BOTH BRANCHES NEED THIS, which is the whole reason it lives on the
 *  opener rather than at one call site. The dock branch and the sub-1200px
 *  MODAL branch render the same ticket; wiring only the dock one left the
 *  watchlist star writing an unreadable key on every laptop under 1200px —
 *  the exact width where the modal branch exists. */
export interface OpenTokenSemiOpts {
  /** The `sigma:dex-favorites` key, when it differs from the mint. An
   *  aggregated pair is keyed `chain:address` by the DEX screener and the For
   *  You board, while its `mint` here is the bare address. */
  favoriteKey?: string;
  /** Authoritative aggregation, rather than the semi's mint-shape guess. */
  aggregated?: boolean;
  /** The phone's page alone: the drawer it opens with, already up. A token
   *  linked in one page's drawer comes with that drawer over its own page. */
  open?: PageOpen;
}

export function useOpenTokenSemi(): {
  openTokenSemi: (launch: FakeSigmaLaunch, opts?: OpenTokenSemiOpts) => void;
  /** Render once in the caller's tree — hosts the no-dock modal branch. */
  portal: ReactNode;
} {
  const router = useRouter();
  // The viewer's demo switch: with it off the ticket's entry carries only the
  // launch's own fields (terminalEntryFromLaunch's unindexed branch).
  const demo = useDemoMode();
  const { dockAvailable, openInDock, close, modalOpen, openModal } =
    useDockOrModal();
  const [modalTicket, setModalTicket] = useState<{
    token: Tv2TokenData;
    presale: boolean;
    mint: string;
    opts?: OpenTokenSemiOpts;
  } | null>(null);
  // The dynamically-loaded ticket component — kept in a ref-backed state so
  // the modal branch can render it after the async click resolves.
  const [SemiView, setSemiView] = useState<ComponentType<SemiViewProps> | null>(
    null
  );
  const openSeq = useRef(0);

  // ── A PHONE GETS THE TOKEN PAGE, NOT THE TICKET IN A BOX ──
  // Founder 2026-12-22, with two reference screenshots: "what it should look
  // like as we click on a token row or graphic/banner … Follow these
  // screenshots exactly" (token/phone/PhoneTokenPage has the rest). Under
  // 1024px the modal branch below was a 560px ticket centred on a 390px
  // screen. The page takes its place there, from every entry point, which is
  // this hook's own rule ("clicks must open the [same] view … from every
  // entry point"). 1024–1199px keeps the modal, and the dock is untouched.
  //
  // A pre-sale keeps the ticket: its buy is a different flow (commit, not
  // swap) that the page's Buy bar does not carry yet.
  const phone = usePhoneLayout();
  // The page on screen is the last of these. There is a second only while a
  // token has been linked in the first one's drawer (`opts.open`): back is then
  // the first again.
  const [phonePages, setPhonePages] = useState<readonly { id: number; token: Tv2TokenData; opts?: OpenTokenSemiOpts }[]>([]);
  const [PhonePage, setPhonePage] = useState<ComponentType<PhoneTokenPageProps> | null>(null);

  const dismiss = useCallback(() => {
    setModalTicket(null);
    setPhonePages([]);
    close();
  }, [close]);
  const leavePhonePage = useCallback(() => {
    if (phonePages.length > 1) setPhonePages(phonePages.slice(0, -1));
    else dismiss();
  }, [phonePages, dismiss]);

  const openTokenSemi = useCallback(
    (launch: FakeSigmaLaunch, opts?: OpenTokenSemiOpts) => {
      const seq = ++openSeq.current;
      if (phone === true && launch.phase !== "presale") {
        void (async () => {
          const [pageMod, convMod, termMod] = await Promise.all([
            import("@/components/token/phone/PhoneTokenPage"),
            import("@/components/launchpad/entryToTv2Token"),
            import("@/components/launchpad/terminalData"),
          ]);
          if (seq !== openSeq.current) return; // a newer tap superseded us
          setPhonePage(() => pageMod.PhoneTokenPage);
          const page = {
            id: seq,
            token: convMod.entryToTv2Token({
              ...termMod.terminalEntryFromLaunch(launch, demo),
              ...(opts?.aggregated != null ? { isSigma: !opts.aggregated } : {}),
            }),
            opts,
          };
          setPhonePages((was) => (opts?.open ? [...was.filter((p) => !p.opts?.open), page] : [page]));
        })();
        return;
      }
      void (async () => {
        const [semiMod, convMod, termMod] = await Promise.all([
          import("@/components/dock/DockSemiExpanded"),
          import("@/components/launchpad/entryToTv2Token"),
          import("@/components/launchpad/terminalData"),
        ]);
        if (seq !== openSeq.current) return; // a newer click superseded us
        const Semi = semiMod.DockTokenSemiView as ComponentType<SemiViewProps>;
        setSemiView(() => Semi);
        const token = convMod.entryToTv2Token({
          ...termMod.terminalEntryFromLaunch(launch, demo),
          // The caller's verdict rides on the entry (beta items 21–25).
          ...(opts?.aggregated != null ? { isSigma: !opts.aggregated } : {}),
        });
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
                favoriteKey={opts?.favoriteKey}
                aggregated={opts?.aggregated}
              />
            </DockTakeoverFrame>
          );
        } else {
          setModalTicket({ token, presale, mint: launch.mint, opts });
          openModal();
        }
      })();
    },
    [dockAvailable, openInDock, openModal, close, dismiss, router, demo, phone]
  );

  // ⚠️ THE MODAL BRANCH TAKES THE SAME TWO IDENTITIES THE DOCK BRANCH DOES
  // (see OpenTokenSemiOpts). Without them the sub-1200px ticket fell back to
  // the semi's mint-shape guess and its ★ wrote the BARE mint, so an external
  // row or a registry stock starred here never reached the watchlist that
  // reads `chain:address`. An aggregated subject is titled "Token", the DEX
  // screener's external-pair modal's wording (LaunchpadPageLayout); a Sigma
  // launch keeps "Creator token".
  const phonePage = phonePages.at(-1);
  const portal =
    phonePage && PhonePage ? (
      <PhonePage
        // A fresh page for each token.
        key={phonePage.id}
        token={phonePage.token}
        favoriteKey={phonePage.opts?.favoriteKey}
        open={phonePage.opts?.open}
        onLink={openTokenSemi}
        onClose={leavePhonePage}
        onLeave={dismiss}
      />
    ) : modalOpen && modalTicket && SemiView ? (
      <TakeoverModalShell
        icon={<Coins size={14} />}
        title={modalTicket.opts?.aggregated ? "Token" : "Creator token"}
        ariaLabel={
          modalTicket.opts?.aggregated ? "Token ticket" : "Creator token ticket"
        }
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
          favoriteKey={modalTicket.opts?.favoriteKey}
          aggregated={modalTicket.opts?.aggregated}
        />
      </TakeoverModalShell>
    ) : null;

  return { openTokenSemi, portal };
}
