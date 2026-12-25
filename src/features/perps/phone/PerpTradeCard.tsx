"use client";

// The trade that is open in this market, first under the tabs: the thesis card
// (components/thesis/ThesisBubble) drawn at the phone's size, with what it
// stands on in the volume's place. Screen 5 of the drawings the founder approved
// on 2026-12-24, its margin line kept by their own word the same night
// ("Reverse that call about the margin").

import { FitWidth, ThesisAssetBubble, ThesisMetricsCard } from "@/components/thesis/ThesisBubble";
import { PHONE_CARD_BASE } from "@/components/token/phone/ThesisTab";
import { pctAbs, usdFull } from "@/components/token/phone/phoneTokenMath";
import { perpUsdText } from "@/components/token/phone/targetPick";
import x from "@/components/token/phone/tokenTabs.module.css";
import type { PhonePerpPosition } from "./usePhonePerp";

const price = (n: number | null) => (n === null ? "—" : perpUsdText(n));

export function PerpTradeCard({ title, name, picture, position }: { title: string; name: string; picture: string | null; position: PhonePerpPosition }) {
  const up = position.gainPct >= 0;
  return (
    <section aria-label={`Your ${position.side} on ${title}`} style={{ margin: "16px 16px 0" }}>
      <FitWidth base={PHONE_CARD_BASE}>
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
          <div className="flex">
            <ThesisMetricsCard
              entryUsd={position.entryUsd}
              targetUsd={position.liqUsd}
              targetLabel="Liq."
              assetClass="PERP"
              stance={position.side === "long" ? "LONG" : "SHORT"}
              leverage={position.leverage}
              say={price}
              narrow
            />
          </div>
        </div>
      </FitWidth>
    </section>
  );
}
