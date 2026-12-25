"use client";

// Create Thesis with no trade behind it, as the "+" opens it: ThesisDrawer over
// the dimmed page, the search in its corner (LinkToken), and the chart its
// target is set on. Two places draw it:
//   PhoneCreateThesis   over whatever page the "+" was tapped on, until a token
//                       is linked, and for a perp or an NFT collection, which
//                       have no page of their own on the phone
//   TokenTabs           over the page of the token that was linked: its chart,
//                       its price and its market cap are what a target is set by

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { thesisMarketMint } from "@/lib/thesis/market";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import { thesisSubjectId } from "@/lib/thesis/types";
import { cn } from "@/lib/utils";
import { glide } from "./glide";
import { LinkTokenSheet } from "./LinkToken";
import type { FoundToken } from "./linkable";
import type { LinkedAs, SeedMade, SeedPad } from "./SeedMarket";
import { dropKeyboard, type TargetPad } from "./TargetField";
import { readTarget, type TargetUnit } from "./targetPick";
import { ThesisDrawer, type ThesisMade, type ThesisStart } from "./ThesisDrawer";
import type { Seeded } from "./TradeDone";
import x from "./tokenTabs.module.css";

/** Somebody is typing: a tap beside the drawer then puts the keyboard away, and
 *  what is written stays. */
const inTextBox = () => document.activeElement?.matches("textarea, input") ?? false;

export function CreateThesisSheet({
  asset,
  linked,
  start,
  still,
  priceNow,
  capNow,
  practice,
  sample = false,
  thesesFrom,
  seedPad,
  targetPad,
  onToken,
  onAsset,
  onPosted,
  onAlone,
  onSeeded,
  onClose,
}: {
  /** What it is linked to, and how its chip shows it. Null: nothing yet. */
  asset: PromptAsset | null;
  linked: LinkedAs | null;
  /** What was written before this was linked. */
  start: ThesisStart;
  /** It was up already, on what was linked before: it does not rise again. */
  still: boolean;
  priceNow: number | null;
  capNow: number | null;
  practice: boolean;
  /** One of the app's sample tokens. */
  sample?: boolean;
  /** The token's theses, where one whose answer was lost is looked for. */
  thesesFrom: string | null;
  seedPad: SeedPad;
  /** Left out where there is no chart: the target is typed. */
  targetPad?: TargetPad;
  /** Another token was picked in the search, with what is written so far. */
  onToken: (found: FoundToken, start: ThesisStart) => void;
  /** A perp or an NFT collection was. */
  onAsset: (asset: PromptAsset, start: ThesisStart) => void;
  onPosted: (made: ThesisMade) => void;
  /** It is posted, and the market that was to go with it did not open. */
  onAlone: () => void;
  onSeeded: (made: Seeded & SeedMade & { text: string }) => void;
  onClose: () => void;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const typing = useRef(false);
  const [target, setTarget] = useState<number | null>(null);
  // A token's target is its market cap, a stock's or a perp's its price, as
  // after a trade (TradeDone).
  const [unit, setUnit] = useState<TargetUnit>(asset?.assetClass === "MEME" ? "mc" : "usd");
  const [picking, setPicking] = useState<{ up: boolean; label: string } | null>(null);
  // The search is open: what was written as it opened.
  const [asking, setAsking] = useState<ThesisStart | null>(null);
  const chartable = targetPad !== undefined && priceNow !== null && priceNow > 0;

  return (
    <>
      <div
        className={cn(x.seedScrim, still && x.seedStill)}
        aria-hidden="true"
        onPointerDown={() => {
          typing.current = inTextBox();
        }}
        onClick={() => (typing.current ? dropKeyboard() : onClose())}
      />
      <div ref={sheet} className={cn(x.seedSheet, still && x.seedStill)} role="dialog" aria-modal="true" aria-label="Create Thesis">
        <ThesisDrawer
          asset={asset}
          own={{
            start,
            linked,
            // Drawn inside the tap, so that the box it opens on takes the
            // phone's keyboard with it.
            onSearch: (now) => flushSync(() => setAsking(now)),
            onPosted,
            onAlone,
            covered: asking !== null || picking !== null,
            sample,
          }}
          marketMint={asset && thesisMarketMint(thesisSubjectId(asset.assetClass, asset.key))}
          thesesFrom={thesesFrom}
          seedPad={seedPad}
          priceNow={priceNow}
          capNow={capNow}
          target={target}
          unit={unit}
          onUnit={setUnit}
          chartable={chartable}
          onTarget={setTarget}
          onPickTarget={(up, label) => setPicking({ up, label })}
          practice={practice}
          turn={(change) => glide(sheet.current, change)}
          onSeeded={onSeeded}
          onClose={onClose}
        />
      </div>
      {asking ? (
        <LinkTokenSheet
          linked={linked}
          onPick={(found) => onToken(found, asking)}
          onAsset={(next) => onAsset(next, asking)}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {picking && targetPad && chartable
        ? targetPad({
            label: picking.label,
            unit: readTarget({ set: target, unit, priceNow, capNow }).inCap ? "mc" : "usd",
            priceNow,
            capNow,
            up: picking.up,
            target,
            entry: null,
            onSet: (price) => {
              setTarget(price);
              setPicking(null);
            },
            onClear: () => {
              setTarget(null);
              setPicking(null);
            },
            onClose: () => setPicking(null),
          })
        : null}
    </>
  );
}
