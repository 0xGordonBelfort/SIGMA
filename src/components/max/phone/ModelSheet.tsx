"use client";

// One model: the money in it, the rules it trades by, what it holds, and the way in and out. The
// money in it is the most it can lose, and the rules are the most it can do with that. Drawn as the
// bot's wallet was (wallets/phone/Wallets, BotWallet). What is saved or moved is one slide.

import { useState } from "react";
import { Check, History, X } from "lucide-react";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import c from "@/components/rewards/phone/controls.module.css";
import { ActsFoot, Amount, Lead, type Act, type Said, type Slide } from "@/components/rewards/phone/DrawerParts";
import { Money, SheetRow } from "@/components/rewards/phone/parts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import w from "@/components/wallets/phone/wallets.module.css";
import { APP_LABEL } from "@/lib/connected-apps/providers";
import { ASSET_LABEL, FIRST_RULES, type AssetKind, type Held, type ModelCard } from "@/lib/max/agent/types";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Holding, Waiting } from "./CoinRow";
import { ModelMark } from "./ModelMark";
import m from "./max.module.css";
import { changedFrom, draftOf, rulesOf, toggled, wrongIn, type Draft } from "./rules";
import { shortUsd } from "./turn";
import { addMoney, changeCard, movePerps, setUp, takeOut } from "./useMax";

const ADD = [50, 100, 250] as const;
const TAKE = [50, 100] as const;
/** As many of what it holds as are shown before "Show all". */
const FEW = 3;
/** Less than this is not worth what it takes to send it (the server's own line, agent/act). */
const LEAST_BACK = 0.5;
const keyOf = (h: Held) => `${h.chain}:${h.address}`;

function Limit({ name, value, onType }: { name: string; value: string; onType: (v: string) => void }) {
  return (
    <label className={cn(c.pane, w.limit)}>
      <span className={cn(c.paneName, "block")}>{name}</span>
      <span className={w.limitLine}>
        $
        <input type="text" inputMode="numeric" autoComplete="off" aria-label={name} value={value} onChange={(e) => onType(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      </span>
    </label>
  );
}

export function ModelSheet({
  card,
  kinds,
  draft: typed,
  onDraft,
  onChart,
  onActivity,
  onConnect,
  onBack,
  onClose,
}: {
  card: ModelCard;
  /** What can be traded here at all. */
  kinds: readonly AssetKind[];
  /** Rules that were changed and not saved yet. */
  draft: Draft | null;
  onDraft: (draft: Draft | null) => void;
  onChart: (on: ChartOf) => void;
  onActivity: () => void;
  onConnect: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { model, connected, wallet, rules, paused } = card;
  const [amount, setAmount] = useState("");
  const [all, setAll] = useState(false);
  const [selling, setSelling] = useState<string | null>(null);
  /** The order whose X was tapped. */
  const [ending, setEnding] = useState<string | null>(null);
  /** Money goes to its perps account, or comes from there. */
  const [forPerps, setForPerps] = useState(false);
  const [every, setEvery] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<(Said & { of: string }) | null>(null);
  const [sent, setSent] = useState(0);
  const keyboard = useKeyboardRoom();
  const run = async (what: string, go: () => Promise<string>) => {
    setBusy(what);
    setSaid(null);
    try {
      const words = await go();
      setSaid({ kind: "ok", text: words, of: what });
      setSent((n) => n + 1);
      setAmount("");
      setAll(false);
      setSelling(null);
      setEnding(null);
    } catch (e) {
      setSaid({ kind: "err", text: e instanceof Error && e.message ? e.message : "Can't do that right now.", of: what });
    } finally {
      setBusy(null);
    }
  };

  const draft = typed ?? draftOf(rules ?? FIRST_RULES);
  const changed = rules !== null && typed !== null && changedFrom(rules, typed, kinds);
  const wrong = wrongIn(draft, kinds);
  const n = Number(amount) || 0;
  const held = wallet?.held ?? [];
  const waits = wallet?.waits ?? [];
  // Perps have an account of their own, with its own way in and out.
  const account = wallet?.perps ?? null;
  const two = account !== null || (kinds.includes("perps") && rules?.can.includes("perps") === true);
  const perps = two && forPerps;
  const inWallet = wallet?.cashUsd ?? null;
  const onPerps = account ? account.freeUsd : 0;
  const free = perps ? onPerps : inWallet;
  const type = (v: string) => {
    setAmount(v);
    setAll(false);
  };
  const where = two ? (
    <div className={c.takes} role="radiogroup" aria-label="Which money">
      {[
        { name: "Coins and stocks", usd: inWallet, on: !perps },
        { name: "Perps", usd: onPerps, on: perps },
      ].map((t) => (
        <button key={t.name} type="button" role="radio" aria-checked={t.on} disabled={busy !== null} className={cn(c.take, t.on && c.choiceOn)} onClick={() => setForPerps(t.name === "Perps")}>
          {t.name}
          <b>{t.usd === null ? "—" : money(t.usd)}</b>
        </button>
      ))}
    </div>
  ) : null;

  const add: Slide = {
    id: perps ? "add perps" : "add",
    label: busy === "add" ? "Adding…" : n > 0 ? `Slide to add ${shortUsd(n)}` : "Pick an amount",
    tone: "green",
    ready: n > 0 && !busy,
    busy: busy === "add",
    go: () => void run("add", () => (perps ? movePerps(model, "in", n) : addMoney(model, n)).then(() => "Added")),
  };
  // With nothing left to sell, what it paid the network with is all there is, and goes home too.
  const last = !perps && free !== null && free <= 0 && (wallet?.usd ?? 0) >= LEAST_BACK && held.every((h) => h.perp || h.usd === 0) && waits.every((x) => x.coin.chain === "perp");
  const none = free !== null && free <= 0 && !last;
  const over = !all && !last && free !== null && n > free;
  const out: Slide = {
    id: perps ? "out perps" : "out",
    label: busy === "out" ? "Withdrawing…" : last ? `Slide to withdraw the last ${shortUsd(wallet?.usd ?? 0)}` : none ? "Nothing to withdraw" : over ? `Only ${shortUsd(free)} free` : all ? `Slide to withdraw ${free === null ? "all of it" : shortUsd(free)}` : n > 0 ? `Slide to withdraw ${shortUsd(n)}` : "Pick an amount",
    tone: "green",
    ready: !none && !over && (all || last || n > 0) && !busy,
    busy: busy === "out",
    go: () => void run("out", () => (perps ? movePerps(model, "out", all ? null : n).then(() => true) : takeOut(model, all || last ? { all: true } : { usd: n })).then((there) => (there ? "Withdrawn" : "On its way"))),
  };
  // One it holds is the one that is meant.
  const sells = held.length === 1 ? held[0] : (held.find((h) => keyOf(h) === selling) ?? null);
  const closes = sells?.perp !== undefined;
  const sell: Slide = {
    id: closes ? "close" : "sell",
    label: busy === "sell" ? (closes ? "Closing…" : "Selling…") : sells ? `Slide to ${closes ? "close" : "sell all"} ${sells.symbol || sells.name}` : "Pick one",
    tone: "rose",
    ready: sells !== null && !busy,
    busy: busy === "sell",
    go: () => void (sells && run("sell", () => takeOut(model, closes ? { close: keyOf(sells) } : { sell: sells.address }).then((there) => (there ? (closes ? "Closed" : "Sold") : "On its way")))),
  };
  /** What came of an X stands where it was tapped. An order that had just gone through has no row any more. */
  const row = waits.some((x) => x.id === ending);
  const offSaid =
    said?.of === "cancel" ? (
      <p role="status" className={cn(c.said, said.kind === "ok" ? c.good : c.bad, m.offSaid)}>
        {said.kind === "ok" ? <Check size={15} strokeWidth={2.8} aria-hidden="true" /> : null}
        {said.text}
      </p>
    ) : null;
  const cancel = (id: string) => void run("cancel", () => takeOut(model, { cancel: id }).then((there) => (there ? "Cancelled" : "On its way")));
  const acts: Act[] = [
    {
      name: "Add money",
      ask: (
        <>
          {where}
          <Amount typed={amount} onType={type} quick={ADD} />
        </>
      ),
      slide: add,
    },
    {
      name: "Withdraw",
      ask: (
        <>
          {where}
          {last ? null : (
            <div className={m.take}>
              <Amount typed={amount} onType={type} quick={TAKE} />
              <button type="button" aria-pressed={all} className={cn(c.quiet, all && c.choiceOn)} onClick={() => (setAmount(""), setAll(!all))}>
                All
              </button>
            </div>
          )}
        </>
      ),
      slide: out,
    },
    ...(held.length > 0
      ? [
          {
            name: held.every((h) => h.perp) ? "Close" : "Sell",
            ask:
              held.length > 1 ? (
                <div className={m.sells}>
                  {held.map((h) => (
                    <button key={keyOf(h)} type="button" aria-pressed={h === sells} className={cn(c.choiceItem, h === sells && c.choiceOn)} onClick={() => setSelling(keyOf(h))}>
                      {h.symbol || h.name}
                      {h.perp ? ` ${h.perp.leverage}x` : null}
                    </button>
                  ))}
                </div>
              ) : undefined,
            slide: sell,
          },
        ]
      : []),
    {
      name: paused ? "Start" : "Pause",
      slide: {
        id: "pause",
        label: busy === "pause" ? (paused ? "Starting…" : "Pausing…") : paused ? "Slide to start it" : "Slide to pause it",
        tone: paused ? "green" : "rose",
        ready: !busy,
        busy: busy === "pause",
        go: () => void run("pause", () => changeCard(model, { paused: !paused }).then(() => (paused ? "Trading again" : "Paused"))),
      },
    },
  ];
  // Nothing in it yet: money is the one thing it needs, so that is what the drawer asks for.
  const bare = wallet !== null && rules !== null && wallet.usd === 0 && held.length === 0 && waits.length === 0 && (account === null || account.usd === 0) && !paused;
  const save: Slide | null =
    wallet === null || rules === null
      ? {
          id: "make",
          label: busy === "make" ? "Setting up…" : (wrong ?? "Slide to set up"),
          tone: "green",
          ready: wrong === null && !busy,
          busy: busy === "make",
          go: () => void run("make", () => setUp(model, rulesOf(draft, kinds)).then(() => (onDraft(null), "Ready"))),
        }
      : changed
        ? {
            id: "save",
            label: busy === "save" ? "Saving…" : (wrong ?? "Slide to save"),
            tone: "green",
            ready: wrong === null && !busy,
            busy: busy === "save",
            go: () => void run("save", () => changeCard(model, { rules: rulesOf(draft, kinds) }).then(() => (onDraft(null), "Saved"))),
          }
        : null;

  const lost = wallet?.lostTodayUsd ?? null;
  const change = (next: Draft) => {
    onDraft(next);
    setSaid(null);
  };
  return (
    <ChartSheet title={`${APP_LABEL[model]} wallet`} onBack={onBack} onClose={onClose} wide>
      {wallet ? (
        <Lead name="Money in it" note={<span className={paused || !connected ? c.offWord : c.good}>{!connected ? "Not connected" : paused ? "Paused" : "Trading"}</span>} figure={wallet.usd === null ? "—" : <Money usd={wallet.usd} />}>
          {rules && lost !== null ? (
            <>
              <div className={cn(c.fill, w.used, lost >= rules.dayLossUsd && m.lostAll)} aria-hidden="true">
                <i style={{ width: `${Math.min(100, (lost / rules.dayLossUsd) * 100)}%` }} />
              </div>
              <p className={c.sub}>
                {shortUsd(lost)} of {shortUsd(rules.dayLossUsd)} lost today
              </p>
            </>
          ) : null}
        </Lead>
      ) : null}
      <div className={cn(c.panes, m.limits)}>
        <Limit name="Most in one position" value={draft.position} onType={(position) => change({ ...draft, position })} />
        <Limit name="Most lost in a day" value={draft.day} onType={(day) => change({ ...draft, day })} />
      </div>
      <div className={w.last}>
        <p className={w.label}>Can trade</p>
        <div className={w.three} style={{ gridTemplateColumns: `repeat(${Math.max(1, kinds.length)}, minmax(0, 1fr))` }}>
          {kinds.map((k) => {
            const on = draft.can.includes(k);
            return (
              <button key={k} type="button" aria-pressed={on} className={cn(c.choiceItem, on && c.choiceOn)} onClick={() => change(toggled(draft, k))}>
                {ASSET_LABEL[k]}
              </button>
            );
          })}
        </div>
      </div>
      {bare && !save ? (
        <div className={w.last}>
          <p className={w.label}>Add money</p>
          {where}
          <Amount typed={amount} onType={type} quick={ADD} />
        </div>
      ) : null}
      <ActsFoot acts={wallet === null || rules === null || bare ? [] : acts} sent={sent} said={offSaid ? null : said} slide={save ?? (bare ? add : null)} other={changed ? { label: "Undo", ready: !busy, go: () => onDraft(null) } : null} />
      {held.length > 0 ? (
        <div>
          <p className={w.label}>Holds</p>
          {(every ? held : held.slice(0, FEW)).map((h) => (
            <Holding key={keyOf(h)} held={h} onChart={onChart} />
          ))}
          {held.length > FEW && !every ? (
            <button type="button" className={m.showAll} onClick={() => setEvery(true)}>
              Show all {held.length}
            </button>
          ) : null}
        </div>
      ) : null}
      {waits.length > 0 || offSaid ? (
        <div>
          <p className={w.label}>Waiting</p>
          {waits.map((x) => (
            <div key={x.id}>
              <div className={m.waits}>
                <Waiting waits={x} onChart={onChart} />
                <button type="button" className={m.off} aria-label={`Cancel: ${x.coin.name}, ${x.what}`} aria-expanded={ending === x.id} disabled={busy !== null} onClick={() => (setSaid(null), setEnding(ending === x.id ? null : x.id))}>
                  <X size={18} strokeWidth={2.4} aria-hidden="true" />
                </button>
              </div>
              {ending === x.id ? (
                <>
                  <SlideToConfirm label={busy === "cancel" ? "Cancelling…" : "Slide to cancel"} side="sell" ready={!busy} busy={busy === "cancel"} onConfirm={() => cancel(x.id)} />
                  {offSaid}
                </>
              ) : null}
            </div>
          ))}
          {row ? null : offSaid}
        </div>
      ) : null}
      {connected ? null : <SheetRow mark={<ModelMark model={model} />} name={`Connect ${APP_LABEL[model]}`} onClick={onConnect} />}
      {wallet && !bare ? <SheetRow mark={<History size={20} strokeWidth={2} />} name="Activity" onClick={onActivity} /> : null}
      {keyboard > 0 ? <div style={{ height: keyboard, flex: "none" }} aria-hidden="true" /> : null}
    </ChartSheet>
  );
}
