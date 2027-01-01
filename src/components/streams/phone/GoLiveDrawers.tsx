"use client";

// The drawers of the phone's Go Live page: when it starts, and Advanced options.
//
// Advanced options has what the desktop's form has there and a room opened from a phone has a
// use for. Its overlays and ads are kept on the computer they were made on and only a room open
// there shows them (founder, 2026-12-27: they "stay on the desktop").
//
// Nothing in them is sent: a tap picks, and the page's slide sends (founder, 2026-12-25).

import { createPortal } from "react-dom";
import { ChartCandlestick, Share2 } from "lucide-react";
import { MaxxOrb } from "@/components/liveroom/phone/maxx";
import people from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import c from "@/components/rewards/phone/controls.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { WordsField } from "@/components/token/phone/WordsField";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { ScheduleWheel } from "../ScheduleWheel";
import { Choices, Field, Line } from "./GoLiveParts";
import { MOST, WHO, tagOf, type Setup } from "./goLiveRules";
import s from "./goLive.module.css";

interface Drawer {
  form: Setup;
  set: (next: Partial<Setup>) => void;
  /** The slide waits for something in here, and sent the host in. */
  want: string | null;
  onClose: () => void;
}

const Done = ({ want, onClose }: Pick<Drawer, "want" | "onClose">) => (
  <>
    {want ? (
      <p role="status" className={c.said}>
        {want}
      </p>
    ) : null}
    <button type="button" className={s.done} onClick={onClose}>
      Done
    </button>
  </>
);

const WHEN = [
  { key: "now", name: "Right away" },
  { key: "later", name: "Pick a time" },
] as const;

export function StartsDrawer({ form, set, want, onClose }: Drawer) {
  return createPortal(
    <>
      <ChartSheet title="Starts" onClose={onClose} wide>
        <Choices label="Starts" of={WHEN} value={form.later ? "later" : "now"} onPick={(when) => set({ later: when === "later" })} />
        {form.later ? <ScheduleWheel className={s.wheel} value={form.slot} onChange={(slot) => set({ slot })} /> : null}
        <Done want={want} onClose={onClose} />
      </ChartSheet>
      <ScrollLock />
    </>,
    document.body
  );
}

const HELD = [
  { key: "SOLANA_NFT", name: "An NFT" },
  { key: "SOLANA_SPL", name: "A token" },
] as const;

const PAID_TO = [
  { key: "MINE", name: "You" },
  { key: "CHARITY", name: "A charity" },
] as const;

/** An address of Solana's is no longer than this. */
const ADDRESS = 44;

export function MoreDrawer({ form, set, subscribers, want, onClose }: Drawer & { /** The account takes subscribers. */ subscribers: boolean }) {
  const keyboard = useKeyboardRoom();
  const nft = form.gate === "SOLANA_NFT";
  return (
    <TallSheet
      label="Advanced options"
      over={<h2 className={people.title}>Advanced options</h2>}
      room={keyboard}
      foot={
        <div className={s.sheetFoot}>
          <Done want={want} onClose={onClose} />
        </div>
      }
      onClose={onClose}
    >
      <div className={s.more}>
        <section className={s.part}>
          <h3 className={s.label}>Who can come in</h3>
          <Choices label="Who can come in" of={WHO.filter((w) => subscribers || w.key !== "SUBSCRIBERS")} value={form.who} onPick={(who) => set({ who })} />
          {form.who === "TOKEN_GATE" ? (
            <>
              <h3 className={s.label}>They hold</h3>
              <Choices label="They hold" of={HELD} value={form.gate} onPick={(gate) => set({ gate })} />
              <Field label={nft ? "The NFT's address on Solana" : "The token's address on Solana"} value={form.gateMint} maxLength={ADDRESS} onChange={(gateMint) => set({ gateMint })} />
              {nft ? null : <Field label="How many, at least" number value={form.gateLeast} maxLength={20} onChange={(gateLeast) => set({ gateLeast })} />}
            </>
          ) : null}
        </section>

        <section className={s.part}>
          <Line glass mark={<DiamondGlyph size={21} glow={false} />} name="Super Chats" on={form.superChats} onClick={() => set({ superChats: !form.superChats })} />
          {form.superChats ? (
            <>
              <h3 className={s.label}>Paid to</h3>
              <Choices label="Super Chats are paid to" of={PAID_TO} value={form.paidTo} onPick={(paidTo) => set({ paidTo })} />
              {form.paidTo === "CHARITY" ? <Field label="The charity's address on Solana" value={form.charity} maxLength={ADDRESS} onChange={(charity) => set({ charity })} /> : null}
            </>
          ) : null}
        </section>

        <section className={s.part}>
          <Line glass mark={<MaxxOrb size={27} />} name="MAXX AI co-pilot" on={form.pilot} onClick={() => set({ pilot: !form.pilot })} />
          {form.pilot ? (
            <>
              <h3 className={s.label}>What it should know</h3>
              <div className={s.knows}>
                <WordsField label="What MAXX AI should know" suggestion="Tonight is the buyback and WIF. Keep it short, no price calls." value={form.knows} maxLength={MOST.knows} rows={3} onChange={(knows) => set({ knows })} />
              </div>
            </>
          ) : null}
        </section>

        {tagOf(form.coin) ? (
          <section className={s.part}>
            <Line glass mark={<ChartCandlestick size={20} strokeWidth={2} />} name="Open on the chart" on={form.openOnChart} onClick={() => set({ openOnChart: !form.openOnChart })} />
          </section>
        ) : null}

        {/* One that starts with the slide is on the timeline by itself. */}
        {form.later ? (
          <section className={s.part}>
            <Line glass mark={<Share2 size={19} strokeWidth={2} />} name="Share to your timeline" on={form.share} onClick={() => set({ share: !form.share })} />
          </section>
        ) : null}
      </div>
    </TallSheet>
  );
}
