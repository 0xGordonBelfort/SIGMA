"use client";

// The post-trade prompt (founder 2026-12-07, design 15's refinements, and
// 2026-12-11): "When a user executes a trade, a toast appears — top of screen
// on mobile, corner on desktop, fades after about six seconds. Clicking it
// opens the Create Thesis flow pre-filled from that trade."
//
// A trade path calls promptThesisFromTrade(prefill) once its trade has filled
// (src/lib/thesis/prefill.ts). This host shows the prompt, a wider, shorter
// card than design 15 drew: a small X at its top-left, the trade's bubble
// (the thesis row's own, scaled as one block) and the green market square to
// the right of Profit. It slides in from the top on a phone and from the
// right edge on a desktop, and fades out after PROMPT_MS, held while the
// pointer or focus is on it. A click opens Create Thesis pre-filled from the
// trade, with the market on when the asset can carry one.
//
// A spot or stock trade's figures are the server's (GET /api/theses/trade):
// the prompt asks for them as it appears, and again while they are pending
// (a buy the indexer has not recorded yet, a stock not delivered yet), and
// hands each answer to the modal, so its read-only Entry fills in. A trade
// the server says is not the user's is dropped. A perp's figures are the
// venue's, already in the prefill.
//
// Mounted once in the shell (LeftSidebar, which is inside the shell's
// providers, so a post's diamond burst plays). Its cards and the modal are
// portalled to <body>, so the rail being hidden on a phone hides nothing.
//
// The card is z-[295]: under the diamond rewards layer (z-[300], pointer-
// events-none), so a fill's burst, which rises into this corner of the Perps
// page, plays over the card while the card stays clickable; above the
// trading modal (z-[200]) and the dock; under Create Thesis (z-[310]). The
// founder, 2026-12-07: the prompt fires "independent of the diamond
// animation".

import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import { FitWidth, ThesisAssetBubble } from "@/components/thesis/ThesisBubble";
import { describeCoin, tickerOf, venueIconUrl } from "@/features/perps/marketNames";
import { sanitizeTradePrefill, THESIS_PROMPT_EVENT, type ThesisTradePrefill } from "@/lib/thesis/prefill";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";

const createThesis = warmableLazy(
  () => import("@/components/thesis/CreateThesisModal"),
  (m) => m.CreateThesisModal
);
const CreateThesisModal = createThesis.Component;

/** "fades after about six seconds". */
const PROMPT_MS = 6_000;
const FADE_MS = 300;
/** The server's read of a spot or stock trade: this many asks… */
const READ_TRIES = 8;
/** …this far apart, while it answers "pending". */
const READ_EVERY_MS = 2_500;
/** The bubble's design width (the modal's column): scaled as one block. */
const BUBBLE_BASE = 598;

/** One host owns the event, however many are mounted. */
let owner: symbol | null = null;

class ModalBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

interface Shown {
  id: number;
  prefill: ThesisTradePrefill;
}

/** The asset as the bubble draws it before (or without) the server's read. */
function displayAsset(p: ThesisTradePrefill) {
  const a = p.asset;
  if (p.source === "perp") {
    const coin = a.key;
    return {
      name: describeCoin(coin, null).name ?? tickerOf(coin),
      ticker: `${tickerOf(coin)}-PERP`,
      imageUrl: venueIconUrl(coin),
      chain: "hyperevm" as const,
    };
  }
  const short = a.key.slice(a.key.indexOf(":") + 1, a.key.indexOf(":") + 5);
  const ticker = a.ticker ?? `${short}…`;
  return { name: a.name ?? ticker, ticker, imageUrl: a.imageUrl ?? null, chain: a.chain ?? null };
}

/** GET /api/theses/trade for a spot or stock prefill. */
async function readTrade(p: ThesisTradePrefill): Promise<
  | { kind: "ok"; prefill: ThesisTradePrefill; pending: boolean }
  | { kind: "gone" }
  | { kind: "error" }
> {
  const t = p.trade;
  const qs =
    "signature" in t
      ? `source=spot&mint=${encodeURIComponent(p.asset.key)}&signature=${encodeURIComponent(t.signature)}`
      : "intentId" in t
        ? `source=stock&key=${encodeURIComponent(p.asset.key)}&intentId=${encodeURIComponent(t.intentId)}`
        : null;
  if (!qs) return { kind: "error" };
  try {
    const res = await fetch(`/api/theses/trade?${qs}`, { cache: "no-store", credentials: "same-origin" });
    if (res.status === 401 || res.status === 404) return { kind: "gone" };
    if (!res.ok) return { kind: "error" };
    const j = (await res.json()) as {
      entryUsd?: number | null;
      sizeUsd?: number | null;
      pending?: boolean;
      asset?: { name?: string; ticker?: string; imageUrl?: string | null; chain?: string | null };
    };
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
    return {
      kind: "ok",
      pending: j.pending === true,
      prefill: {
        ...p,
        entryUsd: num(j.entryUsd) ?? p.entryUsd ?? null,
        sizeUsd: num(j.sizeUsd) ?? p.sizeUsd ?? null,
        asset: {
          ...p.asset,
          name: j.asset?.name ?? p.asset.name ?? null,
          ticker: j.asset?.ticker ?? p.asset.ticker ?? null,
          imageUrl: j.asset?.imageUrl ?? p.asset.imageUrl ?? null,
          chain: (j.asset?.chain as ThesisTradePrefill["asset"]["chain"]) ?? p.asset.chain ?? null,
        },
      },
    };
  } catch {
    return { kind: "error" };
  }
}

export function ThesisPromptHost() {
  const me = useRef(Symbol("thesis-prompt"));
  const [mounted, setMounted] = useState(false);
  // The prompt on screen, and whether it is sliding in (false) or fading out.
  const [shown, setShown] = useState<Shown | null>(null);
  const [entered, setEntered] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // The modal opened from a prompt, with the latest read of its trade.
  const [modal, setModal] = useState<Shown | null>(null);
  const seq = useRef(0);
  const held = useRef(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Which session is on screen, for the reads that answer late.
  const live = useRef<{ shown: number | null; modal: number | null }>({ shown: null, modal: null });
  useEffect(() => {
    live.current = { shown: shown?.id ?? null, modal: modal?.id ?? null };
  });

  const clearTimer = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const dismiss = useCallback(() => {
    clearTimer();
    setLeaving(true);
    window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
      setEntered(false);
    }, FADE_MS);
  }, []);

  const startTimer = useCallback(() => {
    clearTimer();
    timer.current = window.setTimeout(() => {
      if (!held.current) dismiss();
    }, PROMPT_MS);
  }, [dismiss]);

  // A read of a spot or stock trade, repeated while it is pending; every
  // answer goes to the prompt and to the modal opened from it.
  const follow = useCallback((id: number, first: ThesisTradePrefill) => {
    let p = first;
    let tries = 0;
    const step = async () => {
      tries += 1;
      const r = await readTrade(p);
      const { shown: s, modal: m } = live.current;
      if (s !== id && m !== id) return;
      if (r.kind === "gone") {
        if (s === id) dismiss();
        return;
      }
      if (r.kind === "ok") {
        p = r.prefill;
        setShown((cur) => (cur?.id === id ? { id, prefill: p } : cur));
        setModal((cur) => (cur?.id === id ? { id, prefill: p } : cur));
        if (!r.pending) return;
      }
      if (tries < READ_TRIES) window.setTimeout(() => void step(), READ_EVERY_MS);
    };
    void step();
  }, [dismiss]);

  useEffect(() => {
    const mine = me.current;
    if (owner) return;
    owner = mine;
    const onPrompt = (e: Event) => {
      const prefill = sanitizeTradePrefill((e as CustomEvent<unknown>).detail);
      if (!prefill) return;
      seq.current += 1;
      const id = seq.current;
      held.current = false;
      setLeaving(false);
      setEntered(false);
      setShown({ id, prefill });
      // The modal's chunk, so the click opens it at once.
      void createThesis.warm();
      if (prefill.source !== "perp") follow(id, prefill);
    };
    window.addEventListener(THESIS_PROMPT_EVENT, onPrompt);
    return () => {
      window.removeEventListener(THESIS_PROMPT_EVENT, onPrompt);
      if (owner === mine) owner = null;
    };
  }, [follow]);

  // Slide in on the frame after mounting, then start the clock.
  useEffect(() => {
    if (!shown) return;
    const raf = window.requestAnimationFrame(() => setEntered(true));
    startTimer();
    return () => {
      window.cancelAnimationFrame(raf);
      clearTimer();
    };
    // A new prompt (a new id) restarts the clock; a read's update does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id]);

  const hold = (on: boolean) => {
    held.current = on;
    if (on) clearTimer();
    else if (shown && !leaving) startTimer();
  };

  const open = () => {
    if (!shown) return;
    clearTimer();
    setModal(shown);
    setShown(null);
    setEntered(false);
    setLeaving(false);
  };

  if (!mounted) return null;
  const a = shown ? displayAsset(shown.prefill) : null;

  return (
    <>
      {shown &&
        a &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "fixed inset-x-3 top-3 z-[295] font-sans text-white antialiased sm:inset-x-auto sm:right-4 sm:top-[72px] sm:w-[440px]",
              "transition-[transform,opacity] duration-300 ease-out",
              entered && !leaving
                ? "translate-x-0 translate-y-0 opacity-100"
                : leaving
                  ? "opacity-0"
                  : "-translate-y-[120%] opacity-0 sm:translate-x-[120%] sm:translate-y-0"
            )}
            onMouseEnter={() => hold(true)}
            onMouseLeave={() => hold(false)}
            onFocus={() => hold(true)}
            onBlur={() => hold(false)}
            data-testid="thesis-prompt"
          >
            <div
              onClick={open}
              className="relative box-border flex cursor-pointer items-center gap-3 rounded-[10px] border border-[#2c322c] bg-[#151815] p-3 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
            >
              <button
                type="button"
                aria-label="Dismiss"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss();
                }}
                className="absolute -left-2 -top-2 box-border inline-flex h-6 w-6 items-center justify-center rounded-[6px] border border-[#2c322c] bg-[#151815] p-0 text-[#c9d1c9] transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4ade80]"
              >
                <X size={12} strokeWidth={2.5} aria-hidden />
              </button>
              <div className="min-w-0 flex-1">
                <FitWidth base={BUBBLE_BASE}>
                  <ThesisAssetBubble
                    name={a.name}
                    ticker={a.ticker}
                    imageUrl={a.imageUrl}
                    chain={a.chain}
                    positionUsd={shown.prefill.sizeUsd ?? null}
                    profitUsd={shown.prefill.sizeUsd != null ? 0 : null}
                  />
                </FitWidth>
              </div>
              <button
                type="button"
                aria-label={`Add a thesis to your ${a.ticker} trade`}
                onClick={(e) => {
                  e.stopPropagation();
                  open();
                }}
                className="box-border inline-flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-[8px] border border-[#328550] bg-[#1a2c20] p-0 text-[#4ade80] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4ade80]"
              >
                <HollowDollarIcon size={30} />
              </button>
            </div>
          </div>,
          document.body
        )}
      {modal && (
        <ModalBoundary
          key={modal.id}
          onError={() => {
            setModal(null);
            toast("Couldn't open Create Thesis. Reload the page and try again.");
          }}
        >
          <CreateThesisModal fill={null} prefill={modal.prefill} onClose={() => setModal(null)} />
        </ModalBoundary>
      )}
    </>
  );
}
