"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useSigma } from "@/lib/solana/useSigma";
import {
  describeGraduationError,
  formatGraduationCostSol,
  syncGraduationToServer,
  type GraduationProgress,
  type GraduationState,
  type GraduationStep,
} from "@/lib/solana/graduation";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";

/**
 * The "open the pool" prompt on a sold-out Solana token — the twin of
 * EvmOpenPoolPrompt, in the same visual grammar.
 *
 * A bonding curve that sells out is locked by the program (buy and sell
 * refuse) until three permissionless instructions land: the launchpad's
 * graduate, the DEX's init_pool, and the launchpad's migrate. Founder decision
 * 2026-11-15: no Sigma keeper sends them. The wallet whose buy sold the curve
 * out sends them as a follow-up (useSigma.buy), and this prompt gives every
 * other visitor the same button, because otherwise a token whose last buyer
 * closed the tab — or whose follow-up failed — would sit locked with nobody
 * able to tell why.
 *
 * It renders ONLY while the chain says the market is sold out and not yet
 * migrated (plus one line after this visitor opened the pool, until the page
 * reloads the launch). On a curve that is still selling, on a graduated
 * token, on a Robinhood token, while the first read is in flight and when the
 * read fails, it renders nothing — so the ticket can mount it unconditionally.
 *
 * It reads the chain itself rather than trusting the launch row's phase: the
 * row lags the chain (that lag is the reason the prompt exists), and the one
 * thing it must never do is offer a button for a step the chain does not need.
 */

type Props = {
  /** The launch's mint. Anything that is not a Solana mint renders nothing. */
  mint: string;
  /** The launch row's phase ("presale" | "live" | "graduated"). Once it says
   *  "graduated" the page already routes to the pool, so the prompt stops
   *  reading the chain and renders nothing. Optional: omitted, it keeps
   *  reading until the chain itself says migrated. */
  phase?: string | null;
  /** Called once per mint, as soon as the chain shows this market migrated
   *  while `phase` does not yet say so — after this visitor opened the pool,
   *  or after someone else did. The chain read is the authority, so the ticket
   *  should start trading the pool here without waiting for the launch row
   *  (which a client-held copy of the launch may never refresh). */
  onOpened?: () => void;
  /** Called once per mint when the server confirmed the launch row now says
   *  graduated. A page whose launch comes from the server should reload it
   *  here; before this, a reload would only fetch the same live row again. */
  onRowSynced?: () => void;
  /** Any value that changes when the chain may have moved under the prompt (a
   *  trade from this ticket, the end of a buy's follow-up). A change forces an
   *  immediate re-read instead of waiting out the poll interval, during which
   *  the ticket would show a normal form on a locked curve. */
  refreshKey?: number | string;
  className?: string;
};

const NOTICE =
  "rounded-lg border border-[#2c312c] bg-[#161916] px-2.5 py-1.5 text-[10px] font-bold text-[#c9d1c9]";
const ERROR = "rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] font-bold text-rose-200";

/** How often the chain is re-read while the prompt could still appear. A
 *  sold-out curve is a rare, one-time state, so this is a slow background
 *  poll: one batched account read, skipped while the tab is hidden. */
const POLL_MS = 20_000;

/** How many times the server is asked to mirror a migration before the prompt
 *  leaves it to the indexer's sweep. The route can answer "not yet" while its
 *  own RPC node trails the one this page read from, which a later attempt
 *  fixes; a signed-out visitor is refused every time, which no attempt fixes,
 *  so the retries are bounded rather than left to run for the life of the tab. */
const SYNC_MAX_ATTEMPTS = 6;

const STEP_LABEL: Record<GraduationStep, string> = {
  graduate: "graduating the curve",
  init_pool: "creating the pool",
  migrate: "moving the liquidity in",
};

type Run =
  | { phase: "idle" }
  | { phase: "busy"; progress: GraduationProgress | null }
  | { phase: "done" }
  | { phase: "error"; message: string };

export function SolanaOpenPoolPrompt({ mint, phase, onOpened, onRowSynced, refreshKey, className }: Props) {
  const sigma = useSigma();
  const { readGraduationState, graduateAndMigrate } = sigma;
  const [state, setState] = useState<GraduationState | null>(null);
  const [run, setRun] = useState<Run>({ phase: "idle" });

  // Chain first, by name: a Robinhood market's 0x address is not a mint this
  // prompt can say anything about, and a base58 parser's throw is not the way
  // to find that out (see tradeChainGuard.ts).
  const mintKey = useMemo(() => {
    if (solanaTradeBlock(mint, null)) return null;
    try {
      return new PublicKey(mint);
    } catch {
      return null;
    }
  }, [mint]);

  const rowGraduated = phase === "graduated";
  const active = mintKey !== null && sigma.configured && !rowGraduated;
  // The mint a read said has no Sigma market at all (an external pair this
  // ticket also serves). No later read can change that into "sold out", so
  // the poll stands down for it instead of spending an RPC read every tick on
  // a prompt that can never appear.
  const [noMarketFor, setNoMarketFor] = useState<string | null>(null);
  const polling = active && noMarketFor !== mint;

  // The latest callbacks without re-running the effects that call them.
  const onOpenedRef = useRef(onOpened);
  onOpenedRef.current = onOpened;
  const onRowSyncedRef = useRef(onRowSynced);
  onRowSyncedRef.current = onRowSynced;
  // The mint on screen NOW, for dropping a read that was started for another.
  const mintRef = useRef(mint);
  mintRef.current = mint;
  // Two one-shot guards per mint. `openedFor`: the ticket has been told the
  // chain reads migrated. `syncedFor`: the SERVER has confirmed the row, and
  // it is set only then, so a refusal is retried rather than remembered as
  // done.
  const openedFor = useRef<string | null>(null);
  const syncedFor = useRef<string | null>(null);

  const refresh = useCallback(async (): Promise<GraduationState | null> => {
    if (!mintKey) return null;
    try {
      const next = await readGraduationState(mintKey);
      // The ticket stays mounted while the dock switches tokens, so a read
      // started for the previous mint can resolve after the switch. Its answer
      // describes a different token and is dropped.
      if (next.mint !== mintRef.current) return null;
      setState(next);
      if (!next.marketExists) setNoMarketFor(next.mint);
      return next;
    } catch {
      // An unanswered or undecodable read is not "sold out". Keep whatever was
      // last known and try again on the next tick.
      return null;
    }
  }, [mintKey, readGraduationState]);

  useEffect(() => {
    setState(null);
    setRun({ phase: "idle" });
  }, [mint]);

  // `refreshKey` is a dependency on purpose: a change restarts this effect,
  // whose first act is a read, so a trade is followed by a fresh answer at
  // once rather than up to POLL_MS later.
  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    void refresh();
    const id = setInterval(() => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      void refresh();
    }, POLL_MS);
    // Hidden tabs skip their ticks, so a tab that comes back may be showing a
    // state up to POLL_MS (or hours) old. Read as soon as it is visible again.
    const onVisible = () => {
      if (!cancelled && !document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [polling, refresh, refreshKey]);

  // The chain says migrated and the row did not: whoever opened the pool,
  // tell the ticket at once (the chain is the authority on where to trade),
  // then ask the server to look (it re-reads the chain; this request carries
  // no claim). Deliberately NOT gated on `phase`: the ticket answers
  // onOpened by treating the launch as graduated, and the server still has to
  // be asked until it agrees. A refusal (its RPC node is behind, it is busy,
  // the caller is rate limited) is retried every POLL_MS, a bounded number of
  // times.
  const migrated = state?.migrated === true && state.mint === mint;
  useEffect(() => {
    if (!mintKey || !migrated) return;
    if (openedFor.current !== mint) {
      openedFor.current = mint;
      onOpenedRef.current?.();
    }
    if (syncedFor.current === mint) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = async () => {
      attempts += 1;
      const ok = await syncGraduationToServer(mint);
      if (cancelled) return;
      if (ok) {
        syncedFor.current = mint;
        onRowSyncedRef.current?.();
      } else if (attempts < SYNC_MAX_ATTEMPTS) {
        timer = setTimeout(() => void attempt(), POLL_MS);
      }
    };
    void attempt();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [mintKey, migrated, mint]);

  const open = useCallback(async () => {
    if (!mintKey) return;
    setRun({ phase: "busy", progress: null });
    try {
      const result = await graduateAndMigrate(mintKey, {
        onProgress: (progress) => setRun({ phase: "busy", progress }),
      });
      setState(result.state);
      setRun({ phase: "done" });
    } catch (e) {
      setRun({ phase: "error", message: describeGraduationError(e) });
      // Another visitor may have opened it while this attempt failed; the
      // read decides whether the button is still needed.
      void refresh();
    }
  }, [mintKey, graduateAndMigrate, refresh]);

  if (!active || !state || !state.marketExists || state.mint !== mint) return null;
  const done = run.phase === "done";
  // Nothing to offer: the curve is still selling, or the pool is open and
  // this visitor was not the one who opened it.
  if (!done && (!state.soldOut || state.migrated)) return null;

  const busy = run.phase === "busy";
  const failed = run.phase === "error";
  const cost = formatGraduationCostSol(state.estimatedCostLamports);
  const soldOutLine = state.graduated
    ? "This token has graduated from its bonding curve, but its pool is not open yet."
    : state.presaleFixed
      ? "This raise reached its target."
      : "This token sold out its bonding curve.";
  const line = done
    ? "The pool is open. Loading it…"
    : `${soldOutLine} It can't trade until its pool is opened, and anyone can open it. ` +
      `It costs about ${cost} SOL in pool rent and network fees, paid from your wallet.`;

  const busyText = !busy
    ? null
    : run.progress
      ? `Sending transaction ${run.progress.transaction} of ${run.progress.of}: ${run.progress.steps
          .map((s) => STEP_LABEL[s])
          .join(", then ")}…`
      : "Checking the market on chain…";

  const noWallet = !sigma.ready;
  const label = busy ? "Opening the pool…" : noWallet ? "Connect wallet to open the pool" : failed ? "Try again" : "Open the pool";

  return (
    <div
      data-testid="tv2-sol-open-pool"
      data-phase={run.phase}
      data-steps={state.stepsNeeded.join(",")}
      className={className ?? "mt-2"}
    >
      <div className={NOTICE}>
        <div data-testid="tv2-sol-open-pool-line">{line}</div>
        {busyText && (
          <div data-testid="tv2-sol-open-pool-step" className="mt-1 text-[#8b938b]">
            {busyText}
          </div>
        )}
        {!done && (
          <button
            type="button"
            data-testid="tv2-sol-open-pool-button"
            disabled={busy}
            onClick={() => {
              if (noWallet) {
                // The same affordance the ticket's own CTA uses when no wallet
                // is connected; a refusal to connect is not this prompt's error.
                sigma.connect().catch(() => {});
                return;
              }
              void open();
            }}
            className={`mt-1.5 h-8 w-full rounded-lg text-[11px] font-bold transition ${
              busy ? "cursor-wait bg-[#232723] text-[#8b938b]" : "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
            }`}
          >
            {label}
          </button>
        )}
      </div>
      {failed && (
        <div data-testid="tv2-sol-open-pool-error" className={`mt-2 ${ERROR}`}>
          {run.message}
        </div>
      )}
    </div>
  );
}

export default SolanaOpenPoolPrompt;
