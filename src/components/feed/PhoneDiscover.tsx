"use client";

// A token the feed puts in the phone's timeline by itself: "Discover". It is
// nobody's post, so it has no words, no position and nothing to like or reply
// to: the card the posts have (token/phone/ThesisTab ThesisCard), with what the
// token is worth and its day in the place of somebody's position. A tap opens
// its chart, as on every other.

import { Compass } from "lucide-react";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { FitWidth, ThesisAssetBubble } from "@/components/thesis/ThesisBubble";
import { pctAbs, usdCompact } from "@/components/token/phone/phoneTokenMath";
import { PHONE_CARD_BASE } from "@/components/token/phone/ThesisTab";
import x from "@/components/token/phone/tokenTabs.module.css";

export function PhoneDiscover({ launch, onOpen }: { launch: FakeSigmaLaunch; onOpen: () => void }) {
  const { marketCapUsd: cap, change24h: day } = launch;
  const moved = Number.isFinite(day) && cap > 0;
  return (
    <div className={x.post}>
      <span className={x.postPic} aria-hidden="true" />
      <div className={x.postBody}>
        <p className={x.again2}>
          <Compass size={13} strokeWidth={2.2} aria-hidden="true" />
          Discover
        </p>
        <FitWidth base={PHONE_CARD_BASE}>
          <button type="button" className={x.toChart} aria-label={`Open ${launch.ticker}`} onClick={onOpen}>
            <ThesisAssetBubble
              name={launch.name}
              ticker={`$${launch.ticker}`}
              imageUrl={launch.logoUrl ?? null}
              chain={launch.chain ?? "solana"}
              assetClass="MEME"
              positionUsd={null}
              profitUsd={null}
              figures={[
                { label: "Market cap", text: cap > 0 ? usdCompact(cap) : "—" },
                { label: "24h", text: moved ? `${day < 0 ? "-" : "+"}${pctAbs(day)}` : "—", colour: !moved || day === 0 ? undefined : day < 0 ? "#fb7185" : "#4ade80" },
              ]}
              narrow
            />
          </button>
        </FitWidth>
      </div>
    </div>
  );
}
