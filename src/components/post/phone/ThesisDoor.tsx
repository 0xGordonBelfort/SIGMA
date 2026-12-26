"use client";

// Where a tap on a card in the phone's timeline leads. Founder, 2026-12-25: "if
// they click on the token graphic or thesis market it's supposed to take them
// direct to the chart with that token or that market tee'd up and ready to
// trade instantly."
//
//   chart    the token's own page, with its Buy bar
//   market   the market's page, over the token's
//   seed     the blue sign: the drawer that seeds a market, and nothing under it
//
// Mounted by a tap and gone with what it opened. Loaded on its own (door.ts), so
// a timeline does not carry the token pages.

import { useEffect, useRef } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { boardTokenFor } from "@/components/feed/home/LaunchRows";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { foundLaunch, foundThesis } from "@/components/token/phone/linkable";
import type { PageOpen } from "@/components/token/phone/TokenTabs";
import { usePerpUniverse } from "@/features/perps/hooks";
import { lastBoard } from "@/lib/terminal/useTerminalColumns";
import type { PostThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { useOnTop } from "./onTop";

export interface DoorAsk {
  to: "chart" | "market" | "seed";
  card: PostThesis;
  /** The token itself, where the post came with it. */
  launch?: FakeSigmaLaunch;
}

export function ThesisDoor({ ask, onGone }: { ask: DoorAsk; onGone: () => void }) {
  const demo = useDemoMode();
  const { every } = useWorkspaceTokens();
  const { markets, state } = usePerpUniverse();
  const { openTokenSemi, openPerp, portal } = useOpenTokenSemi(markets);
  useOnTop();

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const { to, card, launch } = ask;
    const t = card.thesis;
    const open: PageOpen | undefined = to === "chart" ? undefined : { kind: to === "market" ? "page" : "seed", thesis: t };
    if (t.assetClass === "PERP") {
      openPerp((t.marketMint ?? "").replace(/^perp:/, ""), open);
      return;
    }
    if (launch) {
      openTokenSemi(launch, open && { open });
      return;
    }
    const columns = lastBoard("trending", demo);
    const launches = columns ? [...columns.graduated, ...columns.mid, ...columns.new].map((e) => foundLaunch(boardTokenFor(e), e.launch)) : [];
    const found = foundThesis(t, launches, every, card)?.open();
    if (found) openTokenSemi(found.launch, { ...found.opts, open });
    else onGone();
  }, [ask, demo, every, onGone, openPerp, openTokenSemi]);

  const on = portal !== null;
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !on) onGone();
    was.current = on;
  }, [on, onGone]);

  // A perps page waits for its market's figures. With none to be had there is
  // no page to wait for.
  const stuck = ask.card.thesis.assetClass === "PERP" && state === "error" && !on;
  useEffect(() => {
    if (!stuck) return;
    toast("Couldn't open the chart. Try again.");
    onGone();
  }, [stuck, onGone]);

  return portal;
}
