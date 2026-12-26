"use client";

// The phone's launch drawer: what is about to be launched, the creator's own
// first buy, and the slide that launches it.
//
// Founder, 2026-12-25: "We should be using the slide buttons more. That way no
// one accidentally saves changes they don't want and they don't launch a token
// they weren't ready to". So the button at the end of the phone's create page
// (create/phone/PhoneCreate) opens this and launches nothing; only the slide
// does.
//
// The first buy is FirstBuyModal's question in the phone's own terms: typed in
// dollars, sent in the coin the chain takes, in the launch's own transaction. The
// figures are the fill the program settles (lib/launchpad/firstBuy).
//
// A launch that did not go through says why over the slide, and the slide is
// still there: every check runs again with it.

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Amount, Foot, Pane, untilWords, type Other, type Slide } from "@/components/rewards/phone/DrawerParts";
import c from "@/components/rewards/phone/controls.module.css";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { countCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { ChainCorner } from "@/components/ui/ChainCorner";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { tradeFeeLabelFor } from "@/lib/launchpad/fees";
import { createReserveLamports, executionFeeLamports, lamportsToSol, previewFirstBuy } from "@/lib/launchpad/firstBuy";
import { resolveSniperPlan } from "@/lib/launchpad/sniperMode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { ATOMIC_CREATE_BUY_COMPUTE_UNITS } from "@/lib/solana/atomicLaunch";
import type { LaunchPipelineStep } from "@/lib/solana/launchPipeline";
import { inUsd, launchAsk, shareWords, spendable, type BuyRead } from "./launchAsk";
import s from "./launch.module.css";

const ART = 52;
const QUICK = [25, 50, 100] as const;

/** The pipeline's steps as the slide says them, while it does them. */
const STEP_WORDS: Record<LaunchPipelineStep, string> = {
  "claiming-mint": "Getting it ready…",
  "uploading-image": "Uploading…",
  "uploading-banner": "Uploading…",
  "building-whitelist": "Building your list…",
  "checking-marketing": "Checking your hashtag…",
  "signing-tx": "Launching…",
  "writing-metadata": "Saving it…",
  "configuring-big-red": "Setting up Big Red…",
  "publishing-slices": "Publishing your list…",
  complete: "Launched",
};
export const stepWords = (step: LaunchPipelineStep | null): string | null => (step ? STEP_WORDS[step] : null);

/** "Gold Standard", "Gold Standard · opens in 6h". */
export const opensWords = (what: string, hours: number): string => (hours > 0 ? `${what} · opens in ${untilWords(hours * 3_600_000)}` : what);

export interface FirstBuyAsk {
  /** The chain's own terms and what the wallet holds. */
  load: () => Promise<BuyRead>;
  /** Pre-launch marketing mints more on top, which the share is out of. */
  marketingBps: number;
}

export function LaunchDrawer({
  title,
  name,
  ticker,
  art,
  artIsVideo = false,
  chain,
  under,
  panes = [],
  buy,
  slide,
  busy,
  step,
  error,
  info = null,
  instead = null,
  onLaunch,
  onClose,
}: {
  title: string;
  name: string;
  ticker: string;
  art: string | null;
  artIsVideo?: boolean;
  chain: DexChain;
  under: string;
  /** A collection's supply, price and royalty. */
  panes?: readonly { name: string; figure: string }[];
  /** Null where the launch carries none. */
  buy: FirstBuyAsk | null;
  /** The slide's words with no buy in it. */
  slide: string;
  busy: boolean;
  /** What it is doing, while it does it. */
  step: string | null;
  error: string | null;
  /** What it waited on, which is no failure. */
  info?: string | null;
  /** Nothing is left to slide: what can still be done in its place. */
  instead?: Other | null;
  onLaunch: (firstBuySol: number) => void;
  onClose: () => void;
}) {
  const { price: solUsd } = useSolUsd();
  const [typed, setTyped] = useState("");
  const [read, setRead] = useState<BuyRead | null>(null);
  const [tries, setTries] = useState(0);
  const again = useCallback(() => setTries((n) => n + 1), []);

  // A practice run (a development build only) has no wallet and launches
  // nothing: the slide goes through and that is all.
  const practice = practiceOn();
  const [pretend, setPretend] = useState<"no" | "going" | "done">("no");
  useEffect(() => {
    if (pretend === "no") return;
    const id = window.setTimeout(pretend === "going" ? () => setPretend("done") : onClose, pretend === "going" ? 1_400 : 1_600);
    return () => window.clearTimeout(id);
  }, [pretend, onClose]);

  const load = buy?.load;
  useEffect(() => {
    if (!load) return;
    let live = true;
    setRead(null);
    load()
      .catch((): BuyRead => ({ config: null, balanceLamports: null }))
      .then((r) => {
        if (live) setRead(practice ? { ...r, balanceLamports: 2_000_000_000n } : r);
      });
    return () => {
      live = false;
    };
  }, [load, practice, tries]);

  // What the one launch transaction costs to send, from the plan it is sent with.
  const reserve = useMemo(
    () => createReserveLamports(executionFeeLamports(resolveSniperPlan(getActivePreset(), undefined, ATOMIC_CREATE_BUY_COMPUTE_UNITS), ATOMIC_CREATE_BUY_COMPUTE_UNITS)),
    []
  );
  const ask = launchAsk({ typed: buy ? typed : "", solUsd, read, reserve, plain: slide });
  const fill = buy && read?.config && ask.lamports > 0n ? previewFirstBuy(read.config, ask.lamports, buy.marketingBps) : null;
  const left = spendable(read, reserve);

  const going = busy || pretend === "going";
  const go = () => (practice ? setPretend("going") : onLaunch(lamportsToSol(ask.lamports)));
  const foot: Slide | null =
    instead || pretend === "done" ? null : { id: ask.lamports > 0n ? "buy" : "launch", label: going ? (step ?? "Launching…") : ask.label, ready: ask.ready, busy: going, go };

  return createPortal(
    <>
      <ChartSheet title={title} onClose={onClose} wide>
        <div className={s.what}>
          {artIsVideo && art ? (
            <span className={s.film}>
              <video src={art} muted loop autoPlay playsInline />
              <ChainCorner chain={chain} size={20} />
            </span>
          ) : (
            <ThesisAssetArt name={name} ticker={ticker} imageUrl={art} chain={chain} assetClass="MEME" size={ART} plate={20} radius={12} />
          )}
          <span className={s.words}>
            <span className={s.name}>{name}</span>
            <span className={s.under}>{under}</span>
          </span>
        </div>
        {panes.length > 0 ? (
          <div className={s.trio}>
            {panes.map((p) => (
              <div key={p.name} className={s.third} style={{ "--letters": p.figure.length } as CSSProperties}>
                <Pane name={p.name} figure={p.figure} />
              </div>
            ))}
          </div>
        ) : null}
        {buy ? (
          <fieldset className={s.buy} disabled={going}>
            <p className={s.ask}>
              <span>Your first buy</span>
              {left === null || solUsd === null ? null : <span>You can spend {usdFull(inUsd(left, solUsd))}</span>}
            </p>
            <Amount typed={typed} onType={setTyped} quick={QUICK} label="Your first buy in dollars" />
            <div className={c.panes}>
              <Pane name="You get" figure={fill ? countCompact(Number(fill.tokensOut) / 1e6) : "0"} under={`${shareWords(fill?.pctOfSupply ?? 0)} of supply`} />
              <Pane name="Trade fee" figure={fill && solUsd !== null ? usdFull(inUsd(fill.fee, solUsd)) : "$0"} under={tradeFeeLabelFor("solana")} />
            </div>
          </fieldset>
        ) : null}
        <Foot
          said={error ? { kind: "err", text: error } : info ? { kind: "info", text: info } : pretend === "done" ? { kind: "ok", text: "Launched" } : null}
          slide={foot}
          other={instead ?? (ask.again && !going ? { label: "Try again", ready: true, go: again } : null)}
        />
      </ChartSheet>
      <ScrollLock />
    </>,
    document.body
  );
}
