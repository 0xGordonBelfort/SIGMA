"use client";

// What the host linked to the room: its own page (a token's, token/phone/PhoneTokenPage,
// or a perp's) under the video, with its chart, its tabs and its Buy bar.

import { useEffect, useState, type ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { boardTokenFor } from "@/components/feed/home/LaunchRows";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { foundLaunch, foundThesis } from "@/components/token/phone/linkable";
import { ReadAgain } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import type { KeptChart } from "@/lib/streams/chart";
import { lastBoard } from "@/lib/terminal/useTerminalColumns";
import s from "./phoneRoom.module.css";
import type { Linked } from "./roomDesk";

type At = Exclude<Linked["page"], { kept: KeptChart }>;
const nowhere = () => {};

export function RoomChart({ linked: { page } }: { linked: Linked }) {
  return "kept" in page ? <Kept key={`${page.kept.chain}:${page.kept.address}`} chart={page.kept} /> : <Page at={page} />;
}

/** One that came with the room: a launch of Sigma's as its own address has it (the lists hold no
 *  more than the busiest), any other token as the reader's lists do, or else from what the room
 *  keeps of it, and its page reads the rest. Once: it is not drawn again with every read of those
 *  lists. */
function Kept({ chart }: { chart: KeptChart }) {
  const demo = useDemoMode();
  const { every, loaded, failed } = useWorkspaceTokens();
  const own = useRead<{ launch?: FakeSigmaLaunch }>(chart.launch ? `/api/launchpad/${encodeURIComponent(chart.address)}` : null);
  const ours = own.data?.launch ?? null;
  const there = ours !== null || (!own.loading && (loaded || failed));
  const launch = chart.launch && own.status !== 404;
  const [at, setAt] = useState<At | null>(null);
  useEffect(() => {
    if (at || !there) return;
    if (ours) {
      setAt({ launch: ours, opts: {} });
      return;
    }
    const { ticker, name, imageUrl, chain, address } = chart;
    const board = lastBoard("trending", demo);
    const launches = board ? [...board.graduated, ...board.mid, ...board.new].map((e) => foundLaunch(boardTokenFor(e), e.launch)) : [];
    const token = { marketMint: launch ? address : `${chain}:${address}`, assetClass: "MEME" as const, ticker, name, imageUrl, chain: chain as DexChain };
    const found = foundThesis(token, launches, every, { priceUsd: chart.priceUsd || null, capUsd: chart.marketCapUsd || null });
    if (found) setAt(found.open());
  }, [at, there, ours, launch, chart, demo, every]);
  return at ? <Page at={at} /> : null;
}

function Page({ at }: { at: At }) {
  const demo = useDemoMode();
  const [page, setPage] = useState<{ of: At; shown: ReactNode } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    const show = (shown: ReactNode) => {
      if (on) setPage({ of: at, shown });
    };
    const lost = () =>
      show(
        <div className={s.chartLost}>
          <ReadAgain onAgain={() => setTries((n) => n + 1)} />
        </div>
      );
    if ("coin" in at) {
      Promise.all([import("@/features/perps/phone/PhonePerpPage"), import("@/features/perps/hooks").then((m) => m.warmPerpMarkets())]).then(([p, markets]) => {
        const market = markets.find((m) => m.coin === at.coin);
        if (market) show(<p.PhonePerpPage key={at.coin} market={market} inRoom onClose={nowhere} />);
        else lost();
      }, lost);
    } else {
      // As a row of the lists opens it (token/phone/usePhonePages).
      Promise.all([import("@/components/token/phone/PhoneTokenPage"), import("@/components/launchpad/entryToTv2Token"), import("@/components/launchpad/terminalData")]).then(([p, convert, terminal]) => {
        const token = convert.entryToTv2Token({
          ...terminal.terminalEntryFromLaunch(at.launch, demo),
          ...(at.opts?.aggregated != null ? { isSigma: !at.opts.aggregated } : {}),
        });
        show(<p.PhoneTokenPage key={at.launch.mint} token={token} favoriteKey={at.opts?.favoriteKey} inRoom onClose={nowhere} />);
      }, lost);
    }
    return () => {
      on = false;
    };
  }, [at, demo, tries]);
  return page?.of === at ? page.shown : null;
}
