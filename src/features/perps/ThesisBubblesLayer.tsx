"use client";
// THESIS BUBBLES on the perps chart (founder, 2026-11-29): the "Thesis bubbles"
// entry of the chart's overlays menu (confidence/overlayTypes.ts, off by
// default). When it is on, the theses posted about this market
// (GET /api/perps/theses) are drawn as the meme chart's callout bubbles: the
// same 26px avatar in a green ring (violet while hovered), above the candle
// it was posted in, same-candle bubbles stacked upward, and the same hover
// card (tradeViewV2/Tv2Chart.tsx). The meme chart's code is not touched; its
// bubble is matched here. What the card says is what a thesis on a market
// carries — who, when, the side and its price at the call, their words and
// the market — not the token figures (market cap, multiple, holdings) of a
// token call. A click pins the card, with a link to the market.
//
// Laid in the chart's price pane (ChartStage `analysisOverlay`), a direct
// child of the pane; the layer itself takes no pointer events, only the
// bubbles do. It reads nothing while the entry is off.
//
// This file must never: post or change a thesis, word anything as a call to
// trade, or draw a fixture as if it were a real thesis.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Megaphone } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { useChartOverlayChoices } from "@/features/max-ai/confidence/store";
import { isOverlayOn } from "@/features/max-ai/confidence/overlayTypes";
import type { Bar, ChartAdapter } from "@/features/max-ai/types";
import {
  BUBBLE_AVATAR,
  BUBBLE_STACK_GAP,
  placeTheses,
  postedAgo,
  type PerpThesis,
  type PlacedThesis,
} from "./thesisBubbles";

const POLL_MS = 60_000;
/** The hover card (Tv2Chart's): its width, and the room it needs above. */
const CARD_W = 240;
const CARD_ROOM_ABOVE = 190;
const NO_THESES: PerpThesis[] = [];

const isThesis = (v: unknown): v is PerpThesis => {
  if (typeof v !== "object" || v === null) return false;
  const t = v as Partial<PerpThesis>;
  return (
    typeof t.id === "string" &&
    (t.kind === "market" || t.kind === "callout") &&
    typeof t.at === "string" &&
    typeof t.handle === "string" &&
    typeof t.market === "object" &&
    t.market !== null &&
    typeof t.market.slug === "string" &&
    typeof t.market.question === "string"
  );
};

/** The theses for `coin` (null: read nothing), refreshed once a minute; the
 *  last good list is kept through a failed refresh. */
function useTheses(coin: string | null): PerpThesis[] {
  const [held, setHeld] = useState<{ coin: string; items: PerpThesis[] } | null>(null);
  useEffect(() => {
    if (!coin) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const res = await fetch(`/api/perps/theses?coin=${encodeURIComponent(coin)}`, { signal: ctl.signal, cache: "no-store" });
        if (res.ok) {
          const body: unknown = await res.json();
          const items = (body as { items?: unknown }).items;
          if (!ctl.signal.aborted && Array.isArray(items)) setHeld({ coin, items: items.filter(isThesis) });
        }
      } catch {
        /* kept: the last good list stays until the next refresh */
      }
      if (!ctl.signal.aborted) timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [coin]);
  return held && held.coin === coin ? held.items : NO_THESES;
}

export function ThesisBubblesLayer({ adapter, coin, bars }: { adapter: ChartAdapter | null; coin: string | null; bars: Bar[] }) {
  const { enabled } = useMaxAi();
  const choices = useChartOverlayChoices();
  const on = enabled && coin != null && isOverlayOn(choices, "theses");
  const items = useTheses(on ? coin : null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [placed, setPlaced] = useState<PlacedThesis[]>([]);
  const [width, setWidth] = useState(0);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  // Placed on the chart's own candles, again on every pan / zoom / resize and
  // whenever the candles change; state changes only when a bubble moved.
  useLayoutEffect(() => {
    if (!on || !adapter || items.length === 0 || bars.length === 0) {
      setPlaced((prev) => (prev.length ? [] : prev));
      return;
    }
    let raf = 0;
    let sig = "";
    const measure = () => {
      raf = 0;
      const next = placeTheses(items, bars, (t) => adapter.timeToX(t), (p) => adapter.priceToY(p));
      const key = next.map((p) => `${p.item.id}:${Math.round(p.x)}:${Math.round(p.y)}:${p.stack}`).join("|");
      if (key !== sig) {
        sig = key;
        setPlaced(next);
      }
      setWidth(adapter.plotWidth?.() ?? layerRef.current?.clientWidth ?? 0);
    };
    measure();
    const off = adapter.subscribe(() => {
      if (!raf) raf = requestAnimationFrame(measure);
    });
    return () => {
      off();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [on, adapter, items, bars]);

  // A pinned card closes on Escape or a press anywhere outside a bubble.
  useEffect(() => {
    if (!pinnedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPinnedId(null);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("[data-thesis-bubble]")) return;
      setPinnedId(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [pinnedId]);

  if (!on || placed.length === 0) return null;
  const now = Date.now();
  return (
    <div ref={layerRef} data-thesis-bubbles className="pointer-events-none absolute inset-0 z-[6] overflow-hidden">
      {placed.map((p) => {
        const { item } = p;
        const pinned = pinnedId === item.id;
        const active = pinned || hoverId === item.id;
        // Kept inside the pane: a bubble that would rise past its top sits
        // just under it.
        const y = Math.max(p.y, BUBBLE_AVATAR + p.stack * BUBBLE_STACK_GAP + 2);
        const below = y - BUBBLE_AVATAR - p.stack * BUBBLE_STACK_GAP < CARD_ROOM_ABOVE;
        const align = p.x < CARD_W / 2 + 4 ? "left" : width > 0 && p.x > width - CARD_W / 2 - 4 ? "right" : "center";
        const thesis = item.quote?.trim() || item.market.question;
        return (
          <div
            key={item.id}
            data-thesis-bubble
            className="pointer-events-auto absolute"
            style={{
              left: p.x,
              top: y,
              transform: `translate(-50%, calc(-100% - ${p.stack * BUBBLE_STACK_GAP}px))`,
              zIndex: active ? 9 : Math.min(9, 6 + p.stack),
            }}
          >
            <button
              type="button"
              aria-label={`${item.kind === "market" ? "Thesis market" : "Callout"} by @${item.handle}`}
              aria-expanded={pinned}
              onMouseEnter={() => setHoverId(item.id)}
              onMouseLeave={() => setHoverId((prev) => (prev === item.id ? null : prev))}
              onFocus={() => setHoverId(item.id)}
              onBlur={() => setHoverId((prev) => (prev === item.id ? null : prev))}
              onClick={() => setPinnedId((prev) => (prev === item.id ? null : item.id))}
              className="block rounded-lg transition hover:scale-110"
              style={{
                width: BUBBLE_AVATAR,
                height: BUBBLE_AVATAR,
                boxShadow: `0 0 0 2px ${active ? "#a78bfa" : "#4ade80"}, 0 2px 8px rgba(0,0,0,0.65)`,
              }}
            >
              {item.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.avatarUrl} alt="" aria-hidden className="h-full w-full rounded-lg object-cover" />
              ) : (
                <span
                  aria-hidden
                  className="flex h-full w-full items-center justify-center rounded-lg bg-[#1e221e] text-[13px] font-bold uppercase text-white/80"
                >
                  {(item.name || item.handle || "?").slice(0, 1)}
                </span>
              )}
            </button>
            {active && (
              <div
                className={cn(
                  "absolute z-[9] overflow-hidden rounded-xl border border-violet-400/25 bg-ink-900/95 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.92)] backdrop-blur-xl animate-sigma-pop-in",
                  below ? "top-full mt-2" : "bottom-full mb-2",
                  align === "center" ? "left-1/2 -translate-x-1/2" : align === "left" ? "left-0" : "right-0",
                  pinned ? "pointer-events-auto" : "pointer-events-none"
                )}
                style={{ width: CARD_W }}
              >
                <div className="relative h-12 w-full overflow-hidden bg-gradient-to-br from-[#1b2a20] to-[#141814]">
                  <div className="absolute inset-0 bg-gradient-to-t from-ink-900 via-ink-900/40 to-transparent" />
                  <div className="absolute left-2 top-1.5 flex items-center gap-1 text-[8.5px] font-extrabold uppercase tracking-wide text-violet-200">
                    <Megaphone size={9} /> {item.kind === "market" ? "Thesis market" : "Callout"}
                  </div>
                </div>
                <div className="px-3 pb-2.5">
                  <div className="-mt-5 flex items-end justify-between">
                    {item.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.avatarUrl} alt="" className="relative z-10 h-11 w-11 rounded-lg object-cover ring-2 ring-ink-900" />
                    ) : (
                      <span
                        aria-hidden
                        className="relative z-10 flex h-11 w-11 items-center justify-center rounded-lg bg-[#1e221e] text-[16px] font-bold uppercase text-white/80 ring-2 ring-ink-900"
                      >
                        {(item.name || item.handle || "?").slice(0, 1)}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 truncate text-[12px] font-extrabold text-white">{item.name}</div>
                  <div className="truncate text-[11px] font-semibold text-[#4d9fff]">@{item.handle}</div>
                  <div className="mt-2 flex items-center justify-between gap-2 whitespace-nowrap text-[10px]">
                    <span className="text-ink-400">
                      {item.kind === "market" ? "Posted" : "Called"} {postedAgo(item.at, now)}
                    </span>
                    {item.side && (
                      <span className={cn("font-extrabold tabular-nums", item.side === "YES" ? "text-[#4ade80]" : "text-[#fb7185]")}>
                        {item.side}
                        {item.priceCents != null ? ` · ${item.priceCents}¢` : ""}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 line-clamp-3 border-t border-white/10 pt-1.5 text-[11px] leading-snug text-[#c9d1c9]">{thesis}</p>
                  {item.kind === "callout" && item.quote?.trim() && (
                    <p className="mt-1 truncate text-[10px] text-ink-400">on “{item.market.question}”</p>
                  )}
                  {pinned && (
                    <a
                      href={`/launchpad?tab=thesis&market=${encodeURIComponent(item.market.slug)}`}
                      className="mt-2 inline-flex text-[10px] font-bold text-[#4ade80] hover:underline"
                    >
                      Open market
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
