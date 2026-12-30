"use client";

// Linking a token: the small search in a drawer's top right corner.
//
// Founder, 2026-12-24, of "Post a thesis market": "There could be a small
// search in the top right of this drawer that lets [you] search then link a
// token to your market." And of Create Thesis from the "+", the same day: "the
// user needs to link a token to their thesis".
//
// So: a chip in the corner (what the drawer is on, and a magnifier; "Link a
// token" while it is on nothing), and the sheet it opens over the drawer: a box
// to type in and the tokens under it. A target is set on the token's own chart,
// so a pick opens that token's page with the same drawer already up on it.
//
// WHAT IT FINDS (linkable.ts has the order)
//   Sigma launches   the launch board, as the homepage's lists read it. A
//                    pre-sale is left out: it has no chart yet
//   stocks           the registry at its venues' prices, as the Stocks list
//   every other      the market feed's tokens, on all six chains
//   perps            each opens its own page, as a token does. In Create Thesis
//                    from the "+" the drawer stays where it is
//   NFTs             for a thesis alone, as the desktop's Create Thesis finds
//                    them: a collection takes no market, and has no page here
// Each is the app's own row (TokenRow), its chain on the picture's corner.

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ChevronLeft, Loader2, RotateCw, Search, X } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { PanelEmpty } from "@/components/feed/creators/panels/PanelShared";
import { stockBoardToken } from "@/components/feed/creators/panels/TokensPanel";
import { TokenRow } from "@/components/feed/creators/TokenRow";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { boardTokenFor } from "@/components/feed/home/LaunchRows";
import { getTerminalEntryByMint } from "@/components/launchpad/terminalData";
import { ArtImg } from "@/components/ui/ArtImg";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { equityBoardRows } from "@/lib/stocks/equityFixture";
import { useStockMarks } from "@/lib/stocks/useStockMarks";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { useTerminalColumns } from "@/lib/terminal/useTerminalColumns";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import { NFT_TAKE, serverQuery } from "@/lib/thesis/searchAssets";
import { cn } from "@/lib/utils";
import { evmStocks, foundLaunch, foundNfts, foundPerps, foundRow, linkable, tokenId, type Found, type FoundToken, type Lists } from "./linkable";
import { PANE } from "./TargetField";
import { useKeyboardRoom } from "./useKeyboardRoom";
import { useRead } from "./useRead";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";

/** Every perp, with its price and its coin's market cap. */
export const PERPS_URL = "/api/perps/universe";
export interface PerpsAnswer {
  markets?: UniverseMarket[];
}

/** The chip: what is linked, and the way to link another. */
export function LinkChip({ linked, onOpen }: { linked: { ticker: string; imageUrl: string | null } | null; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={x.linkChip}
      aria-haspopup="dialog"
      aria-label={linked ? `Link a token. Linked: ${linked.ticker}` : undefined}
      onClick={onOpen}
    >
      {linked ? (
        <>
          <span className={x.linkArt} aria-hidden="true">
            {linked.imageUrl ? <ArtImg src={linked.imageUrl} /> : linked.ticker.replace(/^\$/, "").slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 truncate">{linked.ticker}</span>
        </>
      ) : (
        <span className="pl-1">Link a token</span>
      )}
      <Search size={14} strokeWidth={2.4} className="flex-none text-[#8b938b]" aria-hidden="true" />
    </button>
  );
}

/** How long the box rests before the server is asked. */
const REST_MS = 200;

/** The perps and, where `nft` asks for them, the NFT collections by that name. */
function useOthers(query: string, nft: boolean) {
  const q = nft ? serverQuery(query) : "";
  const [rested, setRested] = useState(q);
  useEffect(() => {
    const id = window.setTimeout(() => setRested(q), REST_MS);
    return () => window.clearTimeout(id);
  }, [q]);
  const perps = useRead<PerpsAnswer>(PERPS_URL);
  const nfts = useRead<{ error?: unknown }>(rested ? `/api/marketplace/collections?q=${encodeURIComponent(rested)}&take=${NFT_TAKE}` : null);
  const found = useMemo(() => [...foundPerps(perps.data?.markets ?? []), ...foundNfts(nfts.data)], [perps.data, nfts.data]);
  return {
    found,
    waiting: perps.loading || nfts.loading || rested !== q,
    // The collections route says a read that failed inside a 200.
    failed: perps.failed || nfts.failed || typeof nfts.data?.error === "string",
    reload: () => {
      perps.reload();
      nfts.reload();
    },
  };
}

/** `nft`: NFT collections too, by `query`. `real`: no samples, which the Demo switch has among them. */
export function useLists(query: string, nft: boolean, real = false) {
  const demo = useDemoMode();
  const board = useWorkspaceTokens();
  const live = useTerminalColumns("trending", { seedFromLastGood: true });
  const mock = useMemo(() => (demo && !real ? getMockTerminalColumns("trending") : undefined), [demo, real]);
  const marks = useStockMarks();
  const columns = mock ?? live.columns;
  const launches = useMemo(
    () =>
      [...columns.graduated, ...columns.mid, ...columns.new]
        .filter((e) => e.launch.phase !== "presale" && !(real && getTerminalEntryByMint(e.launch.mint)))
        .map((e) => foundLaunch(boardTokenFor(e), e.launch)),
    [columns, real]
  );
  const stocks = useMemo(() => equityBoardRows(marks).map((r) => foundRow(stockBoardToken(r))), [marks]);
  const rows = useMemo(() => [...board.rows.filter((r) => !(real && r.sample)).map((r) => foundRow(r)), ...evmStocks(marks)], [board.rows, marks, real]);
  const every = useMemo(() => board.every.filter((r) => !(real && r.sample)).map((r) => foundRow(r)), [board.every, real]);
  const others = useOthers(query, nft);
  const lists = useMemo<Lists>(() => ({ launches, stocks, board: rows, every, others: others.found }), [launches, stocks, rows, every, others.found]);
  const waiting = !board.loaded || others.waiting;
  return {
    lists,
    waiting,
    /** The launches are in as well. */
    settled: !waiting && (mock !== undefined || !live.loading),
    failed: (board.failed && board.rows.length === 0) || others.failed,
    reload: () => {
      board.reload();
      others.reload();
    },
  };
}

export function useFound(query: string, nft: boolean, real = false) {
  const { lists, waiting, failed, reload } = useLists(query, nft, real);
  const found = useMemo(() => linkable(query, lists), [query, lists]);
  return { found, waiting, failed, reload };
}

export function LinkTokenSheet({
  linked,
  market = false,
  real,
  onPick,
  onAsset,
  onClose,
}: {
  /** What is linked now: picking it again changes nothing. */
  linked: { chain: string; address: string } | null;
  /** For a market: NFT collections take none, and are not searched for. */
  market?: boolean;
  /** Everybody in a real live room sees what is linked: no samples. */
  real?: boolean;
  onPick: (found: FoundToken) => void;
  /** A perp or an NFT collection. */
  onAsset: (asset: PromptAsset) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const asked = useDeferredValue(query);
  const { found, waiting, failed, reload } = useFound(asked, !market, real);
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
    else if ("asset" in f) onAsset(f.asset);
    else onPick(f);
  };

  return (
    <>
      <div className={x.linkScrim} onClick={onClose} aria-hidden="true" />
      <div className={x.linkSheet} role="dialog" aria-modal="true" aria-label="Link a token">
        <section className={cn(t.glass, x.linkGlass)}>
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
