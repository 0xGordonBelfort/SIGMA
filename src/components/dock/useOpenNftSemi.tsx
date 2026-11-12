"use client";

// useOpenNftSemi — THE NFT click for every marketplace surface: the collection
// page's grid, its Explore rails, its tables and the sweep's thumbnails all
// open the SEMI-EXPANDED NFT modal first, and the modal's own ⤢ is the second
// click that lands on the full item view. Same rule the founder wrote for
// creator tokens (2026-08-10, "clicks must open the semi-expanded view first,
// then expand to the full trading view — from every entry point"), and this is
// a line-for-line analogue of useOpenTokenSemi so the two cannot drift.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS FILE EXISTS — FOUR CONFIRMED BUGS IN THE RAW PATH IT REPLACES
// ─────────────────────────────────────────────────────────────────────────────
// Before this hook, CollectionPreviewClient's `openNft` called
// `setDockExtended(true)` + `setDockOverride(<DockNftSemiView …/>)` directly
// (that file, ~line 3575). Every guard below is a bug that path actually had:
//
//  1. NO NODE-IDENTITY GUARD. `dockOverride` is ONE shell-level slot shared by
//     every takeover (Go Live, Max AI, the token ticket, the docked live room,
//     and this modal). A raw `setDockOverride(null)` on close or on unmount
//     clears whatever is in the slot — including a panel another surface docked
//     afterwards. useDockOrModal keeps a ref to the exact node it handed over
//     and guards every clear on `ourNode === theCurrentOverride`.
//
//  2. NO SUB-1200px FALLBACK — THE WORST OF THE FOUR. DOCK_MIN_WIDTH_PX is
//     1200 and AppShell renders the dock column `hidden min-[1200px]:block`,
//     so below that width the override is written into a column that is not
//     rendered: the click did nothing, silently, with no error. The founder's
//     rule is that every NFT graphic and every Buy Now opens this modal — on a
//     laptop, none of them did. `dockAvailable` is AppShell's own expression,
//     and the no-dock branch opens TakeoverModalShell instead.
//
//  3. A CONFIRMED COLLISION WITH THE INSIGHTS PANEL. The Insights effect in
//     that same file writes the SAME single slot, and its dependency array
//     includes `currency` with a `return () => setDockOverride(null)` cleanup
//     (CollectionPreviewClient ~line 3644). So flipping the footer's USD /
//     Crypto toggle ran that cleanup and BLANKED an open NFT modal. The
//     identity guard in (1) is what makes the two surfaces coexist.
//
//     ⚠️ This is also why `currency` is NOT in OpenNftSemiArgs and is not
//     threaded into the docked node. `openInDock` deliberately no-ops while
//     the slot is already ours — re-setting would throw away the live panel's
//     scroll position, its open drawer and its half-typed offer — so a
//     currency that changed after open could not reach the node anyway. The
//     modal renders USD (which needs no oracle rate) and takes `currency` as a
//     prop for callers that know it up front.
//
//  4. NO PATHNAME / UNMOUNT RELEASE. The override is shell state, not page
//     state, so a modal opened on /preview was still sitting in the column
//     after a navigation, over content it had nothing to do with.
//
// A fifth, inherited free: a DOCKED LIVE ROOM CSS-hides the whole dock shell,
// so docking into it mounts the modal invisibly. useDockOrModal reports
// `dockAvailable: false` while the room owns the column, and this falls back to
// the modal branch.
//
// The view is dynamic-imported at click time (the TokensModule precedent): it
// pulls the marketplace client layer, the leaderboard panel and the chat body,
// and the feed/profile bundles that carry an NFT card must not.
//
// Callers must render `{portal}` once alongside their tree, or the sub-1200px
// branch paints nothing — which is bug (2) again, one level up.

import {
  useCallback,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { Images } from "lucide-react";
import {
  useDockOrModal,
  DockTakeoverFrame,
  TakeoverModalShell,
} from "@/components/dock/useDockOrModal";
// TYPE-ONLY: erased at compile time, so it does not pull the view into this
// hook's bundle and defeat the dynamic import below.
import type { DockNftSemiViewProps } from "@/components/dock/DockNftSemiView";

export interface OpenNftSemiArgs {
  /** Collection id OR slug — resolveCollectionKey accepts either. */
  collectionKey: string;
  itemIndex: number;
  lister?: string | null;
  sigmaLaunched?: boolean;
}

/** The full item view the modal's ⤢ expands to.
 *
 *  ⚠️ NftDetailPreviewClient reads `?id=<fixture item id>` TODAY and falls
 *  back to index 0 when it is absent, so this navigates to the right SURFACE
 *  with parameters it does not parse yet. The params are spelled here, once,
 *  in the shape the rest of this pass uses (`collection` + `index`) so that
 *  page has one place to read them from when it is rewired — and so the
 *  expand control is never a link that goes nowhere. */
/** Whether the ⤢ expand control is offered. The only full item view today is
 *  /preview?view=nft — the dev preview shell with a FIXTURE item — so it is
 *  offered on /preview only. Anywhere else (the production collection page,
 *  the mint surface) it would drop a signed-in viewer into the "Degen"
 *  preview shell on the wrong item (founder 2026-11-12), so the semi shows
 *  no expand control until a real (app) item page exists. */
function expandOffered(pathname: string | null): boolean {
  return pathname === "/preview";
}

export function nftDetailHref(collectionKey: string, itemIndex: number): string {
  return `/preview?view=nft&collection=${encodeURIComponent(
    collectionKey
  )}&index=${itemIndex}`;
}

export function useOpenNftSemi(): {
  openNftSemi: (args: OpenNftSemiArgs) => void;
  /** Render once in the caller's tree — hosts the sub-1200px modal branch. */
  portal: ReactNode;
} {
  const router = useRouter();
  const canExpand = expandOffered(usePathname());
  const { dockAvailable, openInDock, close, modalOpen, openModal } =
    useDockOrModal();
  const [modalTicket, setModalTicket] = useState<OpenNftSemiArgs | null>(null);
  // The dynamically-loaded view, kept in state so the modal branch can render
  // it after the async click resolves.
  const [SemiView, setSemiView] =
    useState<ComponentType<DockNftSemiViewProps> | null>(null);
  const openSeq = useRef(0);

  const dismiss = useCallback(() => {
    setModalTicket(null);
    close();
  }, [close]);

  const openNftSemi = useCallback(
    (args: OpenNftSemiArgs) => {
      const seq = ++openSeq.current;
      void (async () => {
        const mod = await import("@/components/dock/DockNftSemiView");
        // A newer click superseded us while the chunk was in flight. Without
        // this, a fast double-click on two different cards resolves in network
        // order and the SECOND card can lose to the first.
        if (seq !== openSeq.current) return;
        const Semi = mod.DockNftSemiView as ComponentType<DockNftSemiViewProps>;
        setSemiView(() => Semi);

        const expand = () => {
          dismiss();
          router.push(nftDetailHref(args.collectionKey, args.itemIndex), {
            scroll: false,
          });
        };

        if (dockAvailable) {
          setModalTicket(null);
          // RELEASE FIRST. `openInDock` no-ops while the override is already
          // ours (it protects the live panel's internal state), so card B's
          // tap would otherwise keep card A's modal on screen.
          close();
          // `bare` + `seamless`: this view carries its own eye-line ✕ and is
          // sized to the frame, exactly like the creator-token ticket. The
          // frame's own header strip would put a second close control in a
          // black bar above one that already exists, and its overflow-y-auto
          // would re-introduce the scrolling the modal is sized to avoid.
          //
          // `setDockExtended(true)` runs INSIDE openInDock, before
          // setDockOverride — the user's retract choice is remembered for the
          // session, so an override set behind a collapsed aside reads as a
          // dead click (item 12's lesson).
          openInDock(
            <DockTakeoverFrame label="NFT" bare seamless onClose={dismiss}>
              <Semi
                collectionKey={args.collectionKey}
                itemIndex={args.itemIndex}
                lister={args.lister}
                sigmaLaunched={args.sigmaLaunched}
                onClose={dismiss}
                onExpand={canExpand ? expand : undefined}
              />
            </DockTakeoverFrame>
          );
        } else {
          setModalTicket(args);
          openModal();
        }
      })();
    },
    [dockAvailable, openInDock, openModal, close, dismiss, router, canExpand]
  );

  const portal =
    modalOpen && modalTicket && SemiView ? (
      <TakeoverModalShell
        icon={<Images size={14} />}
        title="NFT"
        ariaLabel="NFT trading modal"
        onClose={dismiss}
      >
        <SemiView
          collectionKey={modalTicket.collectionKey}
          itemIndex={modalTicket.itemIndex}
          lister={modalTicket.lister}
          sigmaLaunched={modalTicket.sigmaLaunched}
          onClose={dismiss}
          onExpand={
            canExpand
              ? () => {
                  dismiss();
                  router.push(
                    nftDetailHref(modalTicket.collectionKey, modalTicket.itemIndex),
                    { scroll: false }
                  );
                }
              : undefined
          }
        />
      </TakeoverModalShell>
    ) : null;

  return { openNftSemi, portal };
}
