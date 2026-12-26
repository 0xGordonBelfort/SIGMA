"use client";

// The trade that is open in this market, first under the tabs: the thesis card
// (components/thesis/ThesisBubble) drawn at the phone's size, with what it
// stands on in the volume's place. Screen 5 of the drawings the founder approved
// on 2026-12-24, its margin line kept by their own word the same night
// ("Reverse that call about the margin").
//
// THE MARGIN AND THE LIQUIDATION PRICE ARE THE READER'S OWN. Founder,
// 2026-12-26: "When I see my own perp positions displayed I don't mind seeing
// the margin. What I don't want is for others to see ppls margin metrics." This
// card is drawn from the reader's account and nowhere else.
//
// THE MONEY SIGN stands at its right end ("ppl should be able to see the empty
// market button symbol even on perps trades", the same day). On the reader's own
// thesis about the trade it opens the way to seed a market, or the market that
// is open on it; with no thesis yet, the drawer that posts one on this coin.

import { FitWidth, ThesisAssetBubble, ThesisMetricsCard } from "@/components/thesis/ThesisBubble";
import { MarketSign, SIGN_GLOW } from "@/components/token/phone/MarketSign";
import { PHONE_CARD_BASE } from "@/components/token/phone/ThesisTab";
import type { TabBodies } from "@/components/token/phone/TokenTabs";
import { pctAbs, usdFull } from "@/components/token/phone/phoneTokenMath";
import { perpUsdText } from "@/components/token/phone/targetPick";
import x from "@/components/token/phone/tokenTabs.module.css";
import type { PhonePerpPosition } from "./usePhonePerp";

const price = (n: number | null) => (n === null ? "—" : perpUsdText(n));

export function PerpTradeCard({
  title,
  name,
  picture,
  position,
  tools: { theses, on, onMarket },
}: {
  title: string;
  name: string;
  picture: string | null;
  position: PhonePerpPosition;
  tools: Pick<TabBodies, "theses" | "on" | "onMarket">;
}) {
  const up = position.gainPct >= 0;
  const stance = position.side === "long" ? "LONG" : "SHORT";
  // Their latest thesis on this side of it, unless the trade it was about is over.
  const said = theses.theses.find((t) => t.mine && t.stance === stance && !(t.perp !== null && "exitUsd" in t.perp)) ?? null;
  const market = said?.market ?? null;
  return (
    <section aria-label={`Your ${position.side} on ${title}`} style={{ margin: "16px 16px 0" }}>
      <FitWidth base={PHONE_CARD_BASE} bleed={SIGN_GLOW}>
        <div className={x.pair}>
          <ThesisAssetBubble
            name={name}
            ticker={title}
            imageUrl={picture}
            chain="hyperevm"
            assetClass="PERP"
            positionUsd={position.valueUsd}
            profitUsd={Math.round(position.profitUsd * 100) / 100}
            under={
              <>
                Margin {usdFull(position.marginUsd)}{" "}
                <b className="font-bold" style={{ color: up ? "#4ade80" : "#fb7185" }}>
                  {up ? "▲" : "▼"} {pctAbs(position.gainPct)}
                </b>
              </>
            }
            narrow
          />
          <div className={x.under}>
            <ThesisMetricsCard
              entryUsd={position.entryUsd}
              targetUsd={position.liqUsd}
              targetLabel="Liq."
              assetClass="PERP"
              stance={stance}
              leverage={position.leverage}
              say={price}
              narrow
            />
            <MarketSign
              live={market !== null}
              label={market !== null ? `Open the market: ${market.question}` : "Post a thesis market"}
              onOpen={() => (said === null ? onMarket() : market !== null ? on.onMarket(said) : on.onSeed(said))}
            />
          </div>
        </div>
      </FitWidth>
    </section>
  );
}
