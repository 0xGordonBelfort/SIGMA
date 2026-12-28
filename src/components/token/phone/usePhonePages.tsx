"use client";

// The full-screen pages a phone opens: a token's, and a perps market's. From any
// row that names one, on the first tap; the last one asked for is on screen.
//
// There is one under it only while something else has been linked in its drawer
// (`open`): back is then the first again. The search is in that drawer whatever
// it is on, a token or a perp, and finds both, so both kinds stand in one list.

import { useCallback, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { OpenTokenSemiOpts } from "@/components/dock/useOpenTokenSemi";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { Tv2TokenData } from "@/components/launchpad/tradeViewV2/tokenContext";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import type { PhonePerpPageProps } from "@/features/perps/phone/PhonePerpPage";
import type { LinkTo } from "./linkable";
import type { PhoneTokenPageProps } from "./PhoneTokenPage";
import type { PageOpen } from "./TokenTabs";

interface PhonePage {
  id: number;
  on: { token: Tv2TokenData; favoriteKey?: string } | { coin: string };
  open?: PageOpen;
}

const NONE: readonly UniverseMarket[] = [];

export interface PhonePages {
  openToken: (launch: FakeSigmaLaunch, opts?: OpenTokenSemiOpts) => void;
  openPerp: (coin: string, open?: PageOpen) => void;
  /** The page on screen, for the caller to draw. Null while there is none. */
  portal: ReactNode;
}

/** `markets`: the caller's own list of perps, whose figures move. Without one, a
 *  perp's page has the list as it was last read.
 *  `away`: back from the first page, where that is all there is at its address
 *  (TokenLinkPage). Leaving it for somewhere else in the app is that move alone. */
export function usePhonePages(markets: readonly UniverseMarket[] = NONE, away?: () => void): PhonePages {
  // With the Demo switch off a token's page carries only the launch's own
  // fields.
  const demo = useDemoMode();
  const asked = useRef(0);
  const [pages, setPages] = useState<readonly PhonePage[]>([]);
  const [TokenPage, setTokenPage] = useState<ComponentType<PhoneTokenPageProps> | null>(null);
  const [PerpPage, setPerpPage] = useState<ComponentType<PhonePerpPageProps> | null>(null);
  const [listed, setListed] = useState(NONE);

  const show = useCallback((page: PhonePage) => {
    // A newer tap came after it.
    if (page.id !== asked.current) return;
    setPages((was) => (page.open ? [...was.filter((p) => !p.open), page] : [page]));
  }, []);
  const openToken = useCallback(
    (launch: FakeSigmaLaunch, opts?: OpenTokenSemiOpts) => {
      const id = ++asked.current;
      void Promise.all([import("./PhoneTokenPage"), import("@/components/launchpad/entryToTv2Token"), import("@/components/launchpad/terminalData")]).then(
        ([page, convert, terminal]) => {
          setTokenPage(() => page.PhoneTokenPage);
          const token = convert.entryToTv2Token({
            ...terminal.terminalEntryFromLaunch(launch, demo),
            ...(opts?.aggregated != null ? { isSigma: !opts.aggregated } : {}),
          });
          show({ id, on: { token, favoriteKey: opts?.favoriteKey }, open: opts?.open });
        }
      );
    },
    [demo, show]
  );
  const openPerp = useCallback(
    (coin: string, open?: PageOpen) => {
      const id = ++asked.current;
      void import("@/features/perps/hooks").then((m) => m.warmPerpMarkets()).then(setListed);
      void import("@/features/perps/phone/PhonePerpPage").then((m) => {
        setPerpPage(() => m.PhonePerpPage);
        show({ id, on: { coin }, open });
      });
    },
    [show]
  );
  const onLink = useCallback(
    (to: LinkTo, open: PageOpen) => {
      if ("coin" in to) openPerp(to.coin, open);
      else {
        const { launch, opts } = to.open();
        openToken(launch, { ...opts, open });
      }
    },
    [openPerp, openToken]
  );
  const first = pages.length === 1;
  const back = useCallback(() => (away && first ? away() : setPages((was) => was.slice(0, -1))), [away, first]);
  const leave = useCallback(() => (away ? undefined : setPages([])), [away]);

  // A perp's page waits for its market, and what is under it stays until then.
  let portal: ReactNode = null;
  for (const { id, on, open } of pages) {
    const does = { open, onLink, onClose: back, onLeave: leave };
    if ("token" in on) {
      if (TokenPage) portal = <TokenPage key={id} token={on.token} favoriteKey={on.favoriteKey} {...does} />;
      continue;
    }
    // One missing from an answer of the caller's list keeps its page.
    const market = markets.find((m) => m.coin === on.coin) ?? listed.find((m) => m.coin === on.coin);
    if (PerpPage && market) portal = <PerpPage key={id} market={market} {...does} />;
  }
  return { openToken, openPerp, portal };
}
