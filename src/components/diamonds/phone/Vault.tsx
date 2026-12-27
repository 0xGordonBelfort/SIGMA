"use client";

// The Vault, laid out as Swap is: what is spent and what it could turn into, the three
// diamonds where the amount stands, each over its own odds, and the slide.

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { DASH, Facts } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { DotRipple, type RippleSpec } from "@/components/rewards/DotRipple";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { TIERS } from "@/lib/diamonds/tiers";
import { VAULT_PRIZES } from "@/lib/diamonds/vault";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import type { MarketDesk, ScanEnd } from "./desk";
import { rarityText } from "./Diamonds";
import m from "./market.module.css";
import { AnyGemTile, GemClip, GemTile, NoRows, agoText, nameOf } from "./parts";
import { ScanScreen, endWords } from "./ScanScreen";

/** Of a scan finding any of the three. */
const CHANCE = VAULT_PRIZES.reduce((sum, one) => sum + (one.key === "nothing" ? 0 : one.prob), 0);

/** The celebration's ripple, in the strip the three stand in. */
const RIPPLE: RippleSpec = { w: 390, h: 172, cx: 195, cy: 84, R: 150, lam: 90, squash: 1.22, edge: 70, fadeTop: [0, 34], fadeBottom: [132, 172] };

export function Vault({ desk, now, onSell }: { desk: MarketDesk; now: number; onSell: () => void }) {
  const [scan, setScan] = useState<{ n: number; end: Promise<ScanEnd> } | null>(null);
  const { scanCost, greens, finds } = desk;
  const ready = greens !== null && greens >= scanCost;
  const count = (n: number) => n.toLocaleString("en-US");
  const start = () => {
    const end = desk.scan();
    setScan((was) => ({ n: (was?.n ?? 0) + 1, end }));
  };
  const available = (
    <div className={t.padAvail} style={{ marginTop: 14 }}>
      <span>{greens === null ? DASH : count(greens)} Green Diamonds available</span>
    </div>
  );
  const slide = (label: string) => <SlideToConfirm label={ready ? label : "Not enough diamonds"} side="buy" ready={ready} busy={false} onConfirm={start} />;
  return (
    <div className={m.vault} role="tabpanel" aria-label="Vault">
      <div className={cn(p.duo, m.spend)}>
        <div className={p.side}>
          <span className={p.sideSays}>
            <span>You spend</span>
          </span>
          <span className={cn(p.sideCoin, m.spendCoin)}>
            <span className={cn(m.glyphTile, m.spendTile)}>
              <DiamondGlyph size={22} glow={false} />
            </span>
            <span className={p.sideWords}>
              <span className={cn(p.sideName, m.spendName)}>{count(scanCost)}</span>
              <span className={cn(p.sideUnder, m.spendUnder)}>Per scan</span>
            </span>
          </span>
        </div>
        <div className={p.side}>
          <span className={p.sideSays}>
            <span>You could get</span>
          </span>
          <span className={cn(p.sideCoin, m.spendCoin)}>
            <AnyGemTile className={m.spendTile} />
            <span className={p.sideWords}>
              <span className={cn(p.sideName, m.spendName)}>Any diamond</span>
              <span className={cn(p.sideUnder, m.spendUnder)}>{Math.round(CHANCE * 100)}% overall</span>
            </span>
          </span>
        </div>
        <span className={p.join} aria-hidden="true">
          <ArrowRight size={19} strokeWidth={2.6} />
        </span>
      </div>
      <div className={m.trio} aria-hidden="true">
        <span className={m.trioDots}>
          <DotRipple spec={RIPPLE} tint="green" animate />
        </span>
        <span className={m.trioRow}>
          <GemClip tier="blue" size="calc(var(--tall) * 0.72)" className={m.trioSide} />
          <GemClip tier="gold" size="calc(var(--tall) * 1.08)" className={m.trioTop} />
          <GemClip tier="green" size="calc(var(--tall) * 0.72)" className={m.trioSide} />
        </span>
      </div>
      <Facts
        className={m.odds}
        facts={(["blue", "gold", "green"] as const).map((tier) => ({ name: TIERS[tier].short, value: <span style={{ color: `rgb(${TIERS[tier].rgb})` }}>{rarityText(tier)}</span> }))}
      />
      {available}
      <div className={p.foot}>{slide("Slide to scan")}</div>
      <section className={m.finds} aria-label="Recent finds">
        <p className={m.label}>Recent finds</p>
        {finds.rows.length === 0 ? (
          <NoRows list={finds} words="No finds yet" />
        ) : (
          <div className={p.rows} style={{ marginTop: 4 }}>
            {finds.rows.map((one) => (
              <div key={one.id} className={p.row}>
                <GemTile tier={one.tier} size={44} />
                <span className={p.rowWords}>
                  <span className={p.rowName}>{TIERS[one.tier].label}</span>
                  <span className={p.rowUnder}>{nameOf(one.by)}</span>
                </span>
                <span className={cn(p.rowRight, p.rowUnder)}>{agoText(one.at, now)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      {scan ? (
        <ScanScreen
          key={scan.n}
          end={scan.end}
          again={
            <>
              {available}
              <div className={t.padFoot}>{slide("Slide to scan again")}</div>
            </>
          }
          onSell={() => {
            setScan(null);
            onSell();
          }}
          onClose={(seen) => {
            setScan(null);
            // Left before it was known: it is said when it is.
            if (!seen) void scan.end.then((end) => toast(endWords(end)));
          }}
        />
      ) : null}
    </div>
  );
}
