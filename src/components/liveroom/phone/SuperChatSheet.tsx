"use client";

// Super Chat on the phone, from a listener's diamond over the chat (ChatTools): a sum
// for the host with words to go with it. The five amounts, and a diamond a dollar for
// both sides, are the desktop's (money/SuperChatModal); the drawer, its chips, its box
// to write in and the slide that sends it are the phone's.
//
// Founder, 2026-12-27: "They should be able to send as much as they want in a super chat
// and or any type of token", and Diamond Points. So a tap on the figure brings the buy
// screen's own keys and shares up in place of the words, and the row under it opens on
// the reader's wallet (wallet/phone).
//
// ⚠️ A REAL ROOM TAKES WHOLE DOLLARS OF CASH, up to its server's own most, and counts no
// diamonds for them (api/streams/[id]/super-chats). There the row says what there is and opens
// on nothing, and what is sent is the room's to send (RealSuperChat).

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Delete, Pencil } from "lucide-react";
import { Foot, KEYS, MOST_USD } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountOf, shareOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { CHIP } from "@/components/token/phone/SeedMarket";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { PANE } from "@/components/token/phone/TargetField";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import { useWalletMoved } from "@/components/token/phone/walletMoved";
import { WordsField } from "@/components/token/phone/WordsField";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { coinsOf, figureOf, hasText, isCounted, payName, refusal, type Counted } from "@/components/wallet/phone/purse";
import ps from "@/components/wallet/phone/purse.module.css";
import { PayArt, PurseRows } from "@/components/wallet/phone/PurseRows";
import { useSamplePurse } from "@/components/wallet/phone/purseSamples";
import { useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { SUPER_CHAT_MAX_USD } from "@/lib/super-chats-shared";
import { cn } from "@/lib/utils";
import s from "./phoneRoom.module.css";
import { engine, useDesk } from "./roomDesk";

const USD = { first: "20", chips: [5, 10, 20, 50, 100] } as const;
const POINTS = { first: "100", chips: [50, 100, 250, 500, 1_000] } as const;
const WORDS_MAX = 200;

/** One that was sent, as the chat has it. */
export interface Paid {
  /** "$20", or how many Diamond Points. */
  figure: string;
  points: boolean;
  /** What it was sent in, where that was not cash. */
  under?: string;
}

/** In a sample room: anything that is counted in the sample wallet. */
export function SampleSuperChat({ reader, ...rest }: { host: string; /** Null until it is known who reads. */ reader: string | null; onSend: (paid: Paid, words: string) => void; onClose: () => void }) {
  return <SuperChatSheet {...rest} purse={useSamplePurse(reader).filter(isCounted)} />;
}

/** In a real one: cash from the reader's own wallet. It stays open until that has gone. */
export function RealSuperChat({ host, onClose }: { host: string; onClose: () => void }) {
  const { address, ready, usdcBalance, refresh } = useSigmaWallet();
  const failed = useSigmaSessionWallet().status === "error";
  useWalletMoved(() => void refresh());
  const paying = useDesk()?.paying ?? false;
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  let gate: TradeGate | null = null;
  if (!address) gate = { label: ready || failed ? "Wallet not connected" : "Setting up your wallet\u2026" };
  else if (usdcBalance === 0) gate = { label: "Add funds", act: () => openFundingSheet({ chain: "solana" }) };
  return (
    <SuperChatSheet
      host={host}
      purse={[{ kind: "cash", key: "cash", has: usdcBalance }]}
      whole={SUPER_CHAT_MAX_USD}
      gate={gate}
      busy={paying}
      onSend={(_, words, usd) => {
        void engine()
          ?.superChat(usd, words)
          .then((sent) => {
            if (sent && here.current) onClose();
          });
      }}
      onClose={onClose}
    />
  );
}

function SuperChatSheet({
  host,
  purse,
  whole,
  gate = null,
  busy = false,
  onSend,
  onClose,
}: {
  host: string;
  purse: readonly Counted[];
  /** Whole dollars, and no more of them than this. */
  whole?: number;
  gate?: TradeGate | null;
  /** One is on its way. */
  busy?: boolean;
  onSend: (paid: Paid, words: string, amount: number) => void;
  onClose: () => void;
}) {
  const [payKey, setPayKey] = useState("cash");
  const pay: Counted = purse.find((one) => one.key === payKey) ?? purse[0];
  const points = pay.kind === "points";
  const most = whole ?? MOST_USD;
  const typing = useTyping(USD.first, { given: true, most });
  const [share, setShare] = useState<number | null>(null);
  const [words, setWords] = useState("");
  // The keys are up, and what to pay with is being picked.
  const [keys, setKeys] = useState(false);
  const [picking, setPicking] = useState(false);
  const keyboard = useKeyboardRoom();
  const write = (text: string, pct: number | null) => {
    typing.write(text);
    setShare(pct);
  };

  if (picking) {
    return (
      <ChartSheet title="Pay with" onBack={() => setPicking(false)} onClose={onClose}>
        <PurseRows
          purse={purse}
          onPick={(one) => {
            // Dollars are not points: another count starts at its own first amount.
            if ((one.kind === "points") !== points) write((one.kind === "points" ? POINTS : USD).first, null);
            setPayKey(one.key);
            setShare(null);
            setPicking(false);
          }}
        />
      </ChartSheet>
    );
  }

  const amount = amountOf(typing.text);
  const figure = figureOf(pay, typing.text);
  const has = pay.has ?? 0;
  const no = refusal(pay, amount);
  const coins = pay.kind === "token" ? coinsOf(amount, pay) : undefined;
  const holds = (
    <>
      <PayArt of={pay} size={36} />
      <span className={p.rowWords}>
        <span className={p.rowName}>{coins ?? payName(pay)}</span>
        <span className={p.rowUnder}>{hasText(pay)} available</span>
      </span>
    </>
  );
  return (
    <ChartSheet title="Super Chat" under={`To @${host}`} onBack={keys ? () => setKeys(false) : undefined} onClose={onClose} wide>
      <div className={cn(ps.figure, s.figure)}>
        {points ? <DiamondGlyph size={30} className={ps.gem} /> : null}
        {keys ? (
          <PadAmount figure={figure} typing={typing} className={typing.text !== "" && t.padAmountOn} />
        ) : (
          <button
            type="button"
            className={cn(t.padAmount, t.padAmountOn, figure.length > 9 && t.padAmountLong, s.figureShut)}
            aria-label={`${figure}, change the amount`}
            onClick={() => {
              // What stands there is picked out: the next key takes its place.
              if (typing.text !== "" && !typing.picked) typing.tap();
              setKeys(true);
            }}
          >
            {figure}
          </button>
        )}
        {keys ? null : <Pencil size={17} strokeWidth={2.2} className={s.pencil} aria-hidden="true" />}
      </div>
      <div className={cn(s.sums, keys && s.shares)} role="group" aria-label={keys ? "Share of what you have" : "Amount"}>
        {keys
          ? SHARES.map((pct) => (
              <button
                key={pct}
                type="button"
                aria-pressed={share === pct}
                className={cn(CHIP, "px-0 text-[15px] tracking-normal text-white", PANE, share === pct && "!bg-white/[0.16]")}
                onClick={() => {
                  const part = shareOf(has, pct) ?? 0;
                  write(points || whole ? String(Math.floor(points ? part : Math.min(part, most))) : textOf(part, most), pct);
                }}
              >
                {pct}%
              </button>
            ))
          : (points ? POINTS : USD).chips.map((v) => (
              <button key={v} type="button" aria-pressed={amount === v} className={cn(CHIP, "px-0 text-[15px] tracking-normal", amount === v ? "bg-[#4ade80] text-[#052e16]" : cn(PANE, "text-white"))} onClick={() => write(String(v), null)}>
                {figureOf(pay, String(v))}
              </button>
            ))}
      </div>
      {purse.length > 1 ? (
        <button type="button" className={cn(s.payWith, PANE)} aria-haspopup="dialog" aria-label={`Pay with ${payName(pay)}, change it`} onClick={() => setPicking(true)}>
          {holds}
          <ChevronDown size={18} strokeWidth={2.4} className={s.payMore} aria-hidden="true" />
        </button>
      ) : (
        <div className={cn(s.payWith, PANE)}>{holds}</div>
      )}
      {keys ? (
        <div className={cn(t.padKeys, s.keys)}>
          {KEYS.map((key) => (
            <button
              key={key}
              type="button"
              className={cn(t.padKey, s.key)}
              aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
              // There is no half a Diamond Point, nor cents in a real room.
              disabled={(points || whole !== undefined) && key === "."}
              onClick={() => {
                typing.press(key);
                setShare(null);
              }}
            >
              {key === "back" ? <Delete size={28} strokeWidth={2} /> : key}
            </button>
          ))}
        </div>
      ) : (
        <>
          <WordsField label="Your message" suggestion="Add a message" value={words} maxLength={WORDS_MAX} rows={2} onChange={setWords} />
          {points || whole ? null : (
            <p className={s.gems}>
              <DiamondGlyph size={15} glow={false} />
              <b>+{Math.floor(amount).toLocaleString("en-US")}</b> for you and @{host}
            </p>
          )}
        </>
      )}
      <Foot gate={busy ? null : gate}>
        <SlideToConfirm label={busy ? "Sending\u2026" : (gate?.label ?? no ?? "Slide to send")} side="buy" ready={!no && !gate} busy={busy} onConfirm={() => onSend({ figure, points, under: points ? "diamond pts" : coins }, words.trim(), amount)} />
      </Foot>
      {keyboard > 0 ? <div style={{ height: keyboard }} aria-hidden="true" /> : null}
    </ChartSheet>
  );
}
