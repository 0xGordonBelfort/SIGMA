"use client";

// Linking a token: the small search in a drawer's top right corner.
//
// Founder, 2026-12-24, of "Post a thesis market": "There could be a small
// search in the top right of this drawer that lets [you] search then link a
// token to your market."
//
// So: a chip in the corner (the token the market is on, and a magnifier), and
// the sheet it opens over the drawer: a box to type in and the tokens under
// it. A target is set on the token's own chart, so a pick opens that token's
// page with the same drawer already up on it.
//
// WHAT IT FINDS (linkable.ts has the order)
//   Sigma launches   the launch board, as the homepage's lists read it. A
//                    pre-sale is left out: it has no chart yet
//   stocks           the registry at its venues' prices, as the Stocks list
//   every other      the market feed's tokens, on all six chains
// Each is the app's own row (TokenRow), with no chain on it: the founder's
// decision, written there.

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ChevronLeft, Loader2, RotateCw, Search, X } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { PanelEmpty } from "@/components/feed/creators/panels/PanelShared";
import { dockTokenFor, stockBoardToken } from "@/components/feed/creators/panels/TokensPanel";
import { TokenRow } from "@/components/feed/creators/TokenRow";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { boardTokenFor } from "@/components/feed/home/LaunchRows";
import { ArtImg } from "@/components/ui/ArtImg";
import { equityBoardRows } from "@/lib/stocks/equityFixture";
import { useStockMarks } from "@/lib/stocks/useStockMarks";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { useTerminalColumns } from "@/lib/terminal/useTerminalColumns";
import { cn } from "@/lib/utils";
import { evmStocks, foundLaunch, foundRow, linkable, tokenId, type Found } from "./linkable";
import { PANE } from "./TargetField";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";

/** The chip: what is linked, and the way to link another. */
export function LinkChip({ ticker, imageUrl, onOpen }: { ticker: string; imageUrl: string | null; onOpen: () => void }) {
  return (
    <button type="button" className={x.linkChip} aria-haspopup="dialog" aria-label={`Link a token. Linked: ${ticker}`} onClick={onOpen}>
      <span className={x.linkArt} aria-hidden="true">
        {imageUrl ? <ArtImg src={imageUrl} /> : ticker.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 truncate">{ticker}</span>
      <Search size={14} strokeWidth={2.4} className="flex-none text-[#8b938b]" aria-hidden="true" />
    </button>
  );
}

/** How much of the screen's foot the phone's keyboard stands on. */
function useKeyboardRoom(): number {
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const read = () => setRoom(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)));
    read();
    view.addEventListener("resize", read);
    view.addEventListener("scroll", read);
    return () => {
      view.removeEventListener("resize", read);
      view.removeEventListener("scroll", read);
    };
  }, []);
  return room;
}

function useFound(query: string) {
  const demo = useDemoMode();
  const board = useWorkspaceTokens();
  const live = useTerminalColumns("trending", { seedFromLastGood: true });
  const mock = useMemo(() => (demo ? getMockTerminalColumns("trending") : undefined), [demo]);
  const marks = useStockMarks();
  const columns = mock ?? live.columns;
  const launches = useMemo(
    () =>
      [...columns.graduated, ...columns.mid, ...columns.new]
        .filter((e) => e.launch.phase !== "presale")
        .map((e) => foundLaunch(boardTokenFor(e), e.launch)),
    [columns]
  );
  const stocks = useMemo(
    () => equityBoardRows(demo, marks).map((r) => foundRow(stockBoardToken(r), dockTokenFor(r))),
    [demo, marks]
  );
  const rows = useMemo(() => [...board.rows.map((r) => foundRow(r)), ...evmStocks(marks)], [board.rows, marks]);
  const every = useMemo(() => board.every.map((r) => foundRow(r)), [board.every]);
  const found = useMemo(() => linkable(query, { launches, stocks, board: rows, every }), [query, launches, stocks, rows, every]);
  return { found, waiting: !board.loaded, failed: board.failed && board.rows.length === 0, reload: board.reload };
}

export function LinkTokenSheet({
  linked,
  onPick,
  onClose,
}: {
  /** The token linked now: picking it again changes nothing. */
  linked: { chain: string; address: string } | null;
  onPick: (found: Found) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const asked = useDeferredValue(query);
  const { found, waiting, failed, reload } = useFound(asked);
  const keyboard = useKeyboardRoom();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const pick = (f: Found) => {
    if (linked && tokenId(linked) === tokenId({ chain: f.row.chain, address: f.row.tokenAddress })) onClose();
    else onPick(f);
  };

  return (
    <>
      <div className={x.linkScrim} onClick={onClose} aria-hidden="true" />
      <div className={x.linkSheet} role="dialog" aria-modal="true" aria-label="Link a token">
        <section className={cn(t.glass, x.linkGlass)} style={{ animation: "none" }}>
          <div className={t.glassHandle} aria-hidden="true" />
          <div className="flex flex-none items-center gap-2 pb-2 pt-3">
            <button
              type="button"
              aria-label="Back"
              onClick={onClose}
              className="-ml-1.5 inline-flex h-8 w-8 flex-none items-center justify-center rounded-[5px] text-[#c9d1c9]"
            >
              <ChevronLeft size={20} strokeWidth={2.4} aria-hidden />
            </button>
            <div className={cn("box-border flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] pl-3 pr-1", PANE)}>
              <Search size={16} strokeWidth={2.4} className="flex-none text-[#8b938b]" aria-hidden="true" />
              <input
                // The chip's own tap puts the reader in the box, keyboard up
                // (the sheet is drawn inside that tap: see its openers).
                autoFocus
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                placeholder="Search a token"
                aria-label="Search a token"
                className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[16px] font-medium text-white outline-none placeholder:text-[#8b938b]"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear the search"
                  onClick={() => setQuery("")}
                  className="inline-flex h-9 w-9 flex-none items-center justify-center text-[#8b938b]"
                >
                  <X size={16} strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
          <div className={x.linkList} style={{ paddingBottom: keyboard > 0 ? keyboard + 12 : undefined }}>
            {found.length > 0 ? (
              found.map((f) => <TokenRow key={f.row.key} token={f.row} selected={false} figure={f.figure} onOpen={() => pick(f)} />)
            ) : waiting ? (
              <div className="flex justify-center py-10 text-[#8b938b]">
                <Loader2 size={16} className="animate-spin" aria-label="Loading" />
              </div>
            ) : failed ? (
              <PanelEmpty title="Couldn't load the tokens" action={{ label: "Retry", icon: <RotateCw size={13} />, onClick: reload }} />
            ) : (
              <PanelEmpty title="No token by that name" />
            )}
          </div>
        </section>
      </div>
    </>
  );
}
