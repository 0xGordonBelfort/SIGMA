"use client";

// The "+" on a phone's bottom bar, "Create a thesis": the phone's own Create
// Thesis drawer in place of the desktop's pop-up (thesis/ThesisComposeContext
// decides which as it opens). Founder, 2026-12-24: "Make the create thesis modal
// from the creat[e] flow a drawer like everything else. Let's stay on brand."
//
// It comes up over whatever page the "+" was tapped on. Once a token is linked
// in it, that token's page takes the page's place with the drawer up on it, and
// Back goes to where the "+" was tapped. With a perp or an NFT collection the
// drawer stays where it is, a perp at the venue's own price.

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import { CashSeedPad } from "./CashSeedPad";
import { CreateThesisSheet } from "./CreateThesisSheet";
import type { FoundToken } from "./linkable";
import { PERPS_URL, type PerpsAnswer } from "./LinkToken";
import { practiceOn } from "./practice";
import { ScrollLock } from "./ScrollLock";
import type { SeedPad } from "./SeedMarket";
import { subjectThesesUrl } from "./tabToken";
import type { ThesisStart } from "./ThesisDrawer";
import { TradeDone, type Seeded } from "./TradeDone";
import { useRead } from "./useRead";

/** A perp's price is read again this often while one is linked. */
const PERPS_MS = 20_000;

export function PhoneCreateThesis({
  asset,
  onClose,
}: {
  /** What it is about already: what was just bought. */
  asset: PromptAsset | null;
  onClose: () => void;
}) {
  const [on, setOn] = useState<{ asset: PromptAsset | null; start: ThesisStart; turn: number }>({
    asset,
    start: { text: "", stance: null },
    turn: 0,
  });
  const onAsset = useCallback((next: PromptAsset, start: ThesisStart) => setOn((was) => ({ asset: next, start, turn: was.turn + 1 })), []);

  // It belongs to the page it was opened on.
  const path = usePathname();
  const [openedOn] = useState(path);
  useEffect(() => {
    if (path !== openedOn) onClose();
  }, [path, openedOn, onClose]);

  // The page of whichever token is linked is ready when it is.
  useEffect(() => void import("./PhoneTokenPage"), []);

  return (
    <>
      <Linking key={on.turn} asset={on.asset} start={on.start} still={on.turn > 0} onAsset={onAsset} onClose={onClose} />
      <ScrollLock />
    </>
  );
}

interface LinkingProps {
  asset: PromptAsset | null;
  start: ThesisStart;
  still: boolean;
  onAsset: (asset: PromptAsset, start: ThesisStart) => void;
  onClose: () => void;
}

/** The drawer by itself; once a token is linked in it, that token's page. */
function Linking({ onAsset, onClose, ...alone }: LinkingProps) {
  const { openTokenSemi, portal } = useOpenTokenSemi();
  const [paged, setPaged] = useState(false);
  if (portal && !paged) setPaged(true);
  const left = paged && !portal;
  useEffect(() => {
    if (left) onClose();
  }, [left, onClose]);
  if (portal || left) return portal;
  return (
    <Alone
      {...alone}
      onToken={(found, start) => {
        const { launch, opts } = found.open();
        openTokenSemi(launch, { ...opts, open: { kind: "thesis", onAsset, ...start } });
      }}
      onAsset={onAsset}
      onClose={onClose}
    />
  );
}

function Alone({ asset, start, still, onToken, onAsset, onClose }: LinkingProps & { onToken: (found: FoundToken, start: ThesisStart) => void }) {
  const [practice] = useState(practiceOn);
  const [seeded, setSeeded] = useState<Seeded | null>(null);
  const perps = useRead<PerpsAnswer>(asset?.assetClass === "PERP" ? PERPS_URL : null, PERPS_MS);
  const perp = perps.data?.markets?.find((m) => m.coin === asset?.key) ?? null;
  const priceNow = perp && perp.markPx > 0 ? perp.markPx : null;
  const capNow = perp?.marketCap ?? null;
  const { balance } = useLedgerBalance({ enabled: asset !== null });
  const cash = balance ? microUsdToDisplay(balance.available) : null;

  const seedPad: SeedPad = (seed) =>
    asset ? <CashSeedPad asset={asset} cash={cash} capNow={capNow} priceNow={priceNow} move={perp?.change24h ?? null} {...seed} /> : null;

  return createPortal(
    <div className="tabular-nums text-white">
      {seeded ? (
        <TradeDone
          done={{ side: "buy", usd: seeded.usd, id: "", sample: false, diamonds: null }}
          title=""
          asset={null}
          imageUrl={null}
          marketMint={null}
          seededAs={seeded}
          onClose={onClose}
        />
      ) : (
        <CreateThesisSheet
          asset={asset}
          linked={asset && { chain: asset.chain ?? "", address: asset.key, ticker: asset.ticker, imageUrl: asset.imageUrl }}
          start={start}
          still={still}
          priceNow={priceNow}
          capNow={capNow}
          practice={practice}
          thesesFrom={asset && subjectThesesUrl(asset)}
          seedPad={seedPad}
          onToken={onToken}
          onAsset={onAsset}
          onPosted={onClose}
          onAlone={() => {}}
          onSeeded={setSeeded}
          onClose={onClose}
        />
      )}
    </div>,
    document.body
  );
}
