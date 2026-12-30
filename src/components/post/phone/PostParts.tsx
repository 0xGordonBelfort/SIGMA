"use client";

// What Create Post (PostDrawer) has in it besides words and pictures: one of the reader's own
// positions, and the charts a "$" offers. Founder, 2026-12-30: "they should be able to reference
// their positions and or tag a chart like X cash tags work."

import { useDeferredValue, useState } from "react";
import { X } from "lucide-react";
import { TokenRow } from "@/components/feed/creators/TokenRow";
import n from "@/components/messages/phone/newMessage.module.css";
import { listed, type Book, type Position, type Trade } from "@/components/profile/phone/book";
import { openedBy, thesisOn } from "@/components/profile/phone/chartOf";
import { Find } from "@/components/profile/phone/Find";
import { PositionLine } from "@/components/profile/phone/Positions";
import { theReader } from "@/components/profile/phone/reader";
import { WaitRows } from "@/components/profile/phone/Row";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { TheirBook } from "@/components/profile/phone/TheirBook";
import type { Listed } from "@/components/profile/phone/useLists";
import { usePerson } from "@/components/profile/phone/usePerson";
import { FitWidth, ThesisAssetBubble } from "@/components/thesis/ThesisBubble";
import t from "@/components/token/phone/phoneTrade.module.css";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { useTags } from "@/components/token/phone/useTags";
import { SideChip } from "@/features/perps/phone/PerpParts";
import s from "./postDrawer.module.css";
import type { HeldPick } from "./sendHeld";

/** What the reader holds now, the largest first, with a search over it. */
export function PickPosition({ onPick, onClose }: { onPick: (held: HeldPick) => void; onClose: () => void }) {
  const { person, missing, failed, again } = usePerson(theReader()?.username ?? "");
  const [typed, setTyped] = useState("");
  const keyboard = useKeyboardRoom();
  return (
    <TallSheet
      label="Your positions"
      room={keyboard}
      onClose={onClose}
      over={
        <>
          <div className={n.head}>
            <h2>Your positions</h2>
          </div>
          <Find value={typed} onChange={setTyped} of="your positions" />
        </>
      }
    >
      <div className={s.held}>
        {person ? (
          <TheirBook person={person}>{(book, trades) => <Rows book={book} trades={trades} typed={typed} onPick={onPick} />}</TheirBook>
        ) : failed || missing ? (
          <ReadAgain onAgain={again} />
        ) : (
          <WaitRows />
        )}
      </div>
    </TallSheet>
  );
}

function Rows({ book, trades, typed, onPick }: { book: Listed<Book>; trades: readonly Trade[]; typed: string; onPick: (held: HeldPick) => void }) {
  if (!book.data) return book.failed ? <ReadAgain onAgain={book.again} /> : <WaitRows />;
  const rows = listed(
    book.data.open.filter((p) => thesisOn(p.on) !== null),
    { kind: "all", order: "value", query: typed }
  );
  if (rows.length === 0) return <EmptyList words={typed.trim() ? "Nothing here by that name." : "No open positions"} />;
  return rows.map((p) => <PositionLine key={p.key} position={p} open onOpen={() => onPick({ position: p, order: openedBy(p, trades) })} />);
}

/** The position in the post, as the timeline will show it. */
export function PositionIn({ position: { on, perp, valueUsd, gainUsd }, onOut }: { position: Position; onOut: () => void }) {
  return (
    <div className={s.position}>
      <div className={s.positionHead}>
        Your position
        {perp ? <SideChip side={perp.side} leverage={perp.leverage} /> : null}
        <button type="button" aria-label="Take the position out" onClick={onOut}>
          <X size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
      <div className={t.glassBubble}>
        <FitWidth base={598}>
          <ThesisAssetBubble name={on.name} ticker={on.ticker} imageUrl={on.imageUrl} chain={on.chain} assetClass={on.assetClass} positionUsd={valueUsd} profitUsd={gainUsd} />
        </FitWidth>
      </div>
    </div>
  );
}

/** The charts that go by what is typed behind a "$". */
export function TagList({ typed, onPick }: { typed: string; onPick: (ticker: string) => void }) {
  const { offer, settled } = useTags();
  const rows = offer(useDeferredValue(typed));
  if (rows.length === 0) return settled ? null : <WaitRows rows={2} />;
  return (
    // The box keeps the focus while a row is tapped, and the keyboard stays up.
    <div className={s.tags} role="group" aria-label="Charts" onMouseDown={(e) => e.preventDefault()}>
      {rows.map(({ ticker, to }) => (
        <TokenRow key={ticker} token={{ ...to.row, symbol: ticker }} selected={false} figure={to.figure} onOpen={() => onPick(ticker)} />
      ))}
    </div>
  );
}
