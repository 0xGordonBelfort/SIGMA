"use client";

// A trade made from the wallet only its owner's subscribers can follow, as it
// stands on the timeline.
//
// A DRAWING (see Wallets.tsx). A subscriber is shown the coin, where it was
// bought, the target, how it is doing and what part of the wallet it is. Not
// the dollars and not the second it was bought at: on a chain anybody can read,
// the two together would be enough to find the wallet. Anybody else is shown
// that there was a trade, and how it did.

import { Heart, Lock, MessageCircle, MoreHorizontal, Repeat2 } from "lucide-react";
import { PhonePost } from "@/components/post/phone/PhonePost";
import type { PostCardData } from "@/components/post/PostCard";
import { FitWidth, ThesisAssetBubble, ThesisMetricsCard } from "@/components/thesis/ThesisBubble";
import { PHONE_CARD_BASE } from "@/components/token/phone/ThesisTab";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import x from "@/components/token/phone/tokenTabs.module.css";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import w from "./wallets.module.css";

const GREEN = "#4ade80";
const MUTED = "#8b938b";

const AUTHOR: PostCardData["author"] = {
  id: "drawing-author",
  username: "nightcap",
  displayName: "Sam",
  avatarUrl: "https://picsum.photos/seed/sigma-aud-nightcap/120/120",
  badges: [{ kind: "GREEN_MATRIX", orgSlug: "matrix", orgName: "Matrix subscriber", badgeUrl: null }],
};

const post = (body: string | null, minutes: number): PostCardData => ({
  id: "drawing-private-trade",
  body,
  type: "TEXT",
  createdAt: new Date(Date.now() - minutes * 60_000).toISOString(),
  author: AUTHOR,
  media: [],
});

const GAIN = "+34.2%";

function Acts({ hearts, replies, again, gems }: { hearts: number; replies: number; again: number; gems: number }) {
  return (
    <div className={x.acts} aria-hidden="true">
      <span className={x.act}>
        <Heart size={16} strokeWidth={2} />
        <span className="tabular-nums">{hearts}</span>
      </span>
      <span className={x.act}>
        <MessageCircle size={16} strokeWidth={2} />
        <span className="tabular-nums">{replies}</span>
      </span>
      <span className={x.act}>
        <Repeat2 size={17} strokeWidth={2} />
        <span className="tabular-nums">{again}</span>
      </span>
      <span className={x.gems}>
        <DiamondGlyph size={13} />
        <span className="tabular-nums">{gems}</span>
      </span>
      <span className={x.dots}>
        <MoreHorizontal size={17} />
      </span>
    </div>
  );
}

const pill = (
  <span className={w.pill}>
    <Lock size={11} strokeWidth={2.6} aria-hidden="true" />
    Private wallet
  </span>
);

/** What a subscriber sees. */
export function SeenByASubscriber() {
  return (
    <PhonePost post={post("Loaded the dip on Fwog before the next leg up. Holding to the target.", 180)} pills={pill} acts={<Acts hearts={41} replies={12} again={6} gems={41} />}>
      <div className={x.postCard}>
        <FitWidth base={PHONE_CARD_BASE}>
          <div className={x.pair}>
            <ThesisAssetBubble
              name="Fwog"
              ticker="$FWOG"
              imageUrl="https://dd.dexscreener.com/ds-data/tokens/solana/A8C3xuqscfmyLrte3VmTqrAq8kgMASius9AFNANwpump.png"
              chain="solana"
              assetClass="MEME"
              positionUsd={null}
              profitUsd={null}
              figures={[
                { label: "Of wallet", text: "12%" },
                { label: "Profit", text: GAIN, colour: GREEN },
              ]}
              narrow
            />
            <div className={x.under}>
              <ThesisMetricsCard entryUsd={61_800_000} targetUsd={140_000_000} assetClass="MEME" stance="LONG" leverage={null} say={(n) => (n === null ? "—" : usdCompact(n))} narrow />
            </div>
          </div>
        </FitWidth>
      </div>
    </PhonePost>
  );
}

/** What anybody else sees. */
export function SeenByAnybody() {
  return (
    <PhonePost post={post(null, 180)} pills={pill} acts={<Acts hearts={41} replies={12} again={6} gems={41} />}>
      <div className={x.postCard}>
        <FitWidth base={PHONE_CARD_BASE}>
          <div className={w.locked}>
            <span className={w.lockTile} aria-hidden="true">
              <Lock size={34} strokeWidth={2} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[20px] font-bold leading-[28px] text-white">Private trade</span>
              <span className="truncate text-[18px] font-medium leading-[24px]" style={{ color: MUTED }}>
                Subscribers only
              </span>
            </span>
            <span className="flex flex-none flex-col items-end">
              <span className="text-[18px] font-medium leading-[24px]" style={{ color: MUTED }}>
                Profit
              </span>
              <span className="text-[20px] font-bold leading-[28px] tabular-nums" style={{ color: GREEN }}>
                {GAIN}
              </span>
            </span>
          </div>
        </FitWidth>
        <button type="button" className={w.subscribe}>
          Subscribe · $5 a month
        </button>
      </div>
    </PhonePost>
  );
}
