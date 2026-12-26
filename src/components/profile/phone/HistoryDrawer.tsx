"use client";

// The clock at the top of a profile, by the day. On the reader's own it is every
// dollar in and out. On anybody else's it is what they bought and sold, which the
// chain shows everybody, and nothing of their cash (founder, 2026-10-09).

import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { SideChip } from "@/features/perps/phone/PerpParts";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { cn } from "@/lib/utils";
import type { Held, Trade } from "./book";
import { byDay, cashOf, sampleMoves, tradeMoves, type Move, type MoveKind } from "./history";
import t from "./lists.module.css";
import p from "./people.module.css";
import { Row, WaitRows } from "./Row";
import { TallSheet } from "./TallSheet";
import type { ProfilePerson } from "./types";
import { SampleLists } from "./useLists";

const KINDS: readonly { key: MoveKind; label: string }[] = [
  { key: "all", label: "All" },
  { key: "cash", label: "Cash" },
  { key: "trades", label: "Trades" },
];

const clock = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const signed = (usd: number) => `${usd < 0 ? "-" : "+"}${usdFull(Math.abs(usd))}`;

function MoveRow({ move, own, onOpen }: { move: Move; own: boolean; onOpen: (on: Held) => void }) {
  const usd = cashOf(move);
  if (move.kind === "trade") {
    const { trade } = move;
    const buy = trade.side === "buy";
    return (
      <Row
        on={trade.on}
        name={`${trade.perp ? (buy ? "Opened" : "Closed") : buy ? "Bought" : "Sold"} ${trade.on.ticker}`}
        beside={trade.perp ? <SideChip side={trade.perp.side} leverage={trade.perp.leverage} /> : undefined}
        under={clock(move.at)}
        value={own ? signed(usd) : usdFull(trade.usd)}
        tone={own && usd > 0 ? "up" : undefined}
        onOpen={() => onOpen(trade.on)}
      />
    );
  }
  const into = move.kind === "in";
  const person = move.who.startsWith("@");
  return (
    <div className={t.row}>
      <span className={cn(p.moveMark, into && p.moveIn)} aria-hidden="true">
        {into ? <ArrowDownLeft size={22} strokeWidth={2.4} /> : <ArrowUpRight size={22} strokeWidth={2.4} />}
      </span>
      <span className={t.rowWords}>
        <span className={t.rowTop}>
          <span className={t.rowName}>{person ? `${into ? "From" : "Sent to"} ${move.who}` : into ? "Added cash" : "Withdrew"}</span>
        </span>
        <span className={t.rowSub}>
          {clock(move.at)}
          {person ? null : ` · ${move.who}`}
        </span>
      </span>
      <span className={t.rowRight}>
        <span className={cn(t.rowValue, into && t.up)}>{signed(usd)}</span>
      </span>
    </div>
  );
}

interface MovesProps {
  /** Null while they are read. */
  moves: readonly Move[] | null;
  own: boolean;
  failed?: boolean;
  onAgain?: () => void;
  onOpen: (on: Held) => void;
  onClose: () => void;
}

function Moves({ moves, own, failed, onAgain, onOpen, onClose }: MovesProps) {
  const [kind, setKind] = useState<MoveKind>("all");
  const days = useMemo(() => moves && byDay(moves, kind, Date.now(), new Date().getTimezoneOffset()), [moves, kind]);
  return (
    <TallSheet
      label="History"
      onClose={onClose}
      over={
        <>
          <h2 className={p.title}>History</h2>
          {own ? (
            <div className={p.pills}>
              {KINDS.map((k) => (
                <button key={k.key} type="button" aria-pressed={k.key === kind} className={cn(p.pill, k.key === kind && p.pillOn)} onClick={() => setKind(k.key)}>
                  {k.label}
                </button>
              ))}
            </div>
          ) : null}
        </>
      }
    >
      <div className={p.days}>
        {days === null ? (
          failed && onAgain ? (
            <ReadAgain onAgain={onAgain} />
          ) : (
            <WaitRows rows={6} />
          )
        ) : days.length === 0 ? (
          <EmptyList words="Nothing here yet" />
        ) : (
          days.map((d) => (
            <section key={d.day} aria-label={d.words}>
              <h3 className={p.day}>{d.words}</h3>
              {d.moves.map((m) => (
                <MoveRow key={m.key} move={m} own={own} onOpen={onOpen} />
              ))}
            </section>
          ))
        )}
      </div>
    </TallSheet>
  );
}

interface HistoryProps {
  person: ProfilePerson;
  /** The reader's own: their cash is in it. */
  own: boolean;
  onOpen: (on: Held) => void;
  onClose: () => void;
}

/** The sample book's trades, and on the reader's own page the cash that paid for
 *  them. */
function SampleHistory(props: HistoryProps) {
  return (
    <SampleLists person={props.person}>
      {(lists) => {
        const trades = lists.acts.data?.flatMap((a): Trade[] => (a.kind === "trade" ? [a.trade] : [])) ?? null;
        return <SampleMoves {...props} trades={trades} />;
      }}
    </SampleLists>
  );
}

function SampleMoves({ person, own, trades, onOpen, onClose }: HistoryProps & { trades: readonly Trade[] | null }) {
  const [now] = useState(() => Date.now());
  const moves = trades && (own ? sampleMoves(person.username, trades, person.portfolio?.cashUsd ?? 0, now) : tradeMoves(trades));
  return <Moves moves={moves} own={own} onOpen={onOpen} onClose={onClose} />;
}

export function HistoryDrawer({ demo, ...props }: HistoryProps & { demo: boolean }) {
  return demo ? <SampleHistory {...props} /> : <Moves moves={[]} own={props.own} onOpen={props.onOpen} onClose={props.onClose} />;
}
