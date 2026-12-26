"use client";

// The wallets of one account: the main one, MAXX AI's own, and one only its
// owner's subscribers can follow.
//
// A DRAWING. Founder, 2026-12-25: "just like pump fun we let them manage
// multiple privy wallets from the one social account. Two things I want to
// consider." Every figure below is a sample's, nothing is read or sent, and
// nothing in the app opens this: only /wallets-preview, in development.
//
// The founder's two thoughts, and what each drawer holds of them:
//
//   MAXX AI    "carries its own agentic wallet so when they harness in the
//              larger premier models like Claude, OpenAI and Grok they can
//              manage how much that bot account has access to". So it has the
//              money moved into it and no more, the most it may spend on a
//              trade and in a day, what it may trade, and a pause.
//   private    "a wallet that's not their public wallet that only subscribers
//              would be able to see what trades that wallet is taking". "The
//              wallet would have to be masked". So its address is shown to
//              nobody, and what a subscriber is shown of a trade is
//              PrivateTrade.tsx's.

import Image from "next/image";
import { useRef, useState, type ReactNode } from "react";
import { ChevronRight, Copy, Eye, EyeOff, Lock, Plus, QrCode, Users, Wallet } from "lucide-react";
import { MaxOrb } from "@/components/max/MaxOrb";
import { ActsFoot, Amount, Foot, Lead, type Act, type Said, type Slide } from "@/components/rewards/phone/DrawerParts";
import { Money, SheetRow } from "@/components/rewards/phone/parts";
import c from "@/components/rewards/phone/controls.module.css";
import s from "@/components/rewards/phone/rewards.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { APP_LABEL, APP_LOGO } from "@/lib/connected-apps/providers";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import w from "./wallets.module.css";

type Kind = "public" | "private" | "bot";

interface Purse {
  id: string;
  name: string;
  kind: Kind;
  usd: number;
  /** What it made in the last day. */
  day: number;
  address: string;
}

const PURSES: readonly Purse[] = [
  { id: "main", name: "Main", kind: "public", usd: 8214.5, day: 98.04, address: "7xKX…9fQ2" },
  { id: "bot", name: "MAXX AI", kind: "bot", usd: 500, day: 42.18, address: "3nVb…kT81" },
  { id: "private", name: "Private", kind: "private", usd: 3765.72, day: 212.05, address: "Hq5d…2WmE" },
];

const SUBSCRIBERS = 128;
const PRICE = 5;
const QUICK = [50, 100, 250] as const;
/** The sample's own wait, as the dashboard's. */
const WAIT = 900;

const plus = (n: number) => `${n < 0 ? "-" : "+"}${money(Math.abs(n))}`;
/** "$100", "$62.50": an amount somebody typed. */
const typedUsd = (n: number) => money(n).replace(/\.00$/, "");

const MARK: Record<Kind, ReactNode> = {
  public: <Wallet size={20} strokeWidth={2} />,
  private: <EyeOff size={20} strokeWidth={2} />,
  bot: <MaxOrb size={28} frozen />,
};

/** The sample's save: it waits as a real one would, and sends nothing. */
function useSample() {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [sent, setSent] = useState(0);
  const run = (what: string, words: string, then?: () => void) => {
    setBusy(what);
    setSaid(null);
    window.setTimeout(() => {
      setBusy(null);
      setSaid({ kind: "ok", text: words });
      setSent((n) => n + 1);
      then?.();
    }, WAIT);
  };
  return { busy, said, sent, run };
}

function PurseCard({ purse, using, limits, onOpen }: { purse: Purse; using: boolean; limits: { trade: string; day: string }; onOpen: () => void }) {
  // Its second part is left out on a narrow phone: the first says enough.
  const [under, more] = purse.kind === "public" ? ["Public"] : purse.kind === "private" ? ["Subscribers", " only"] : [`$${limits.day} a day`, ` · $${limits.trade} a trade`];
  return (
    <button type="button" className={cn(w.wallet, using && w.using)} aria-haspopup="dialog" onClick={onOpen}>
      <span className={w.mark} aria-hidden="true">
        {MARK[purse.kind]}
      </span>
      <span className={w.words}>
        <span className={w.name}>
          {purse.name}
          {using ? <span className={cn(w.tag, w.roomy)}>In use</span> : null}
        </span>
        <span className={w.under}>
          {under}
          {more ? <span className={w.roomy}>{more}</span> : null}
        </span>
      </span>
      <span className={w.usd}>{money(purse.usd)}</span>
      <ChevronRight className={w.arrow} size={18} aria-hidden="true" />
    </button>
  );
}

function List({
  purses,
  using,
  limits,
  onOpen,
  onNew,
  onClose,
}: {
  purses: readonly Purse[];
  using: string;
  limits: { trade: string; day: string };
  onOpen: (p: Purse) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  const usd = purses.reduce((n, p) => n + p.usd, 0);
  const day = purses.reduce((n, p) => n + p.day, 0);
  return (
    <ChartSheet title="Wallets" onClose={onClose} wide>
      <Lead name="All wallets" figure={<Money usd={usd} />}>
        <p className={c.sub}>
          <span className={day < 0 ? c.bad : c.good}>{plus(day)}</span> 24h
        </p>
      </Lead>
      <div className={w.list}>
        {purses.map((p) => (
          <PurseCard key={p.id} purse={p} using={p.id === using} limits={limits} onOpen={() => onOpen(p)} />
        ))}
        <button type="button" className={w.wallet} aria-haspopup="dialog" onClick={onNew}>
          <span className={w.mark} aria-hidden="true">
            <Plus size={20} strokeWidth={2.2} />
          </span>
          <span className={w.words}>
            <span className={w.name}>New wallet</span>
          </span>
          <ChevronRight className={w.arrow} size={18} aria-hidden="true" />
        </button>
      </div>
    </ChartSheet>
  );
}

function NewWallet({ onMade, onClose }: { onMade: (name: string, kind: "public" | "private") => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"public" | "private">("private");
  const { busy, said, run } = useSample();
  const named = name.trim();
  return (
    <ChartSheet title="New wallet" onClose={onClose} wide>
      <div>
        <p className={w.label}>Name</p>
        <label className={cn(c.box, w.nameBox)}>
          <input type="text" autoComplete="off" maxLength={24} placeholder="Swing trades" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <div>
        <p className={w.label}>Who sees its trades</p>
        <div className={c.choice} role="radiogroup" aria-label="Who sees its trades">
          <button type="button" role="radio" aria-checked={kind === "public"} className={cn(c.choiceItem, kind === "public" && c.choiceOn)} onClick={() => setKind("public")}>
            Everyone
          </button>
          <button type="button" role="radio" aria-checked={kind === "private"} className={cn(c.choiceItem, kind === "private" && c.choiceOn)} onClick={() => setKind("private")}>
            Subscribers
          </button>
        </div>
      </div>
      <Foot
        said={said}
        slide={{
          id: "make",
          label: busy ? "Creating…" : named ? "Slide to create" : "Name it first",
          ready: named.length > 0 && !busy,
          busy: busy !== null,
          go: () => run("make", "Created", () => onMade(named, kind)),
        }}
      />
    </ChartSheet>
  );
}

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

const KINDS = ["Tokens", "Stocks", "Perps"] as const;
/** The models that can run it: the welcome tour's connected apps, with the marks
 *  it shows them by. */
const MODELS = ["claude", "chatgpt", "grok"] as const;
type Model = (typeof MODELS)[number];

export interface BotRules {
  trade: string;
  day: string;
  can: readonly string[];
  model: Model;
}

/** A bot's wallet: the money in it is the most it can lose, and the limits are
 *  the most it can do with that. */
function BotWallet({ purse, rules, usedUsd, onRules, onClose }: { purse: Purse; rules: BotRules; usedUsd: number; onRules: (r: BotRules) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(rules);
  const [paused, setPaused] = useState(false);
  const [typed, setTyped] = useState("");
  const { busy, said, sent, run } = useSample();
  const changed = draft.trade !== rules.trade || draft.day !== rules.day || draft.model !== rules.model || KINDS.some((k) => draft.can.includes(k) !== rules.can.includes(k));
  const wrong = !Number(draft.trade) || !Number(draft.day) ? "Set both limits" : Number(draft.trade) > Number(draft.day) ? "A trade is over the day" : draft.can.length === 0 ? "Pick what it can trade" : null;
  const n = Number(typed);
  const amount = (id: string, verb: string, doing: string, done: string): Slide => ({
    id,
    label: busy === id ? doing : n > 0 ? `Slide to ${verb} ${typedUsd(n)}` : "Pick an amount",
    tone: "green",
    ready: n > 0 && !busy,
    busy: busy === id,
    go: () => run(id, done, () => setTyped("")),
  });
  const ask = <Amount typed={typed} onType={setTyped} quick={QUICK} />;
  const acts: Act[] = [
    { name: "Add money", ask, slide: amount("add", "add", "Adding…", "Added") },
    { name: "Withdraw", ask, slide: amount("out", "withdraw", "Withdrawing…", "Withdrawn") },
    {
      name: paused ? "Start" : "Pause",
      slide: {
        id: "pause",
        label: busy === "pause" ? (paused ? "Starting…" : "Pausing…") : paused ? "Slide to start it" : "Slide to pause it",
        tone: paused ? "green" : "rose",
        ready: !busy,
        busy: busy === "pause",
        go: () => run("pause", paused ? "Trading again" : "Paused", () => setPaused(!paused)),
      },
    },
  ];
  return (
    <ChartSheet title="MAXX AI wallet" onClose={onClose} wide>
      <Lead name="Money in it" note={<span className={paused ? c.offWord : c.good}>{paused ? "Paused" : "Trading"}</span>} figure={<Money usd={purse.usd} />}>
        <div className={cn(c.fill, w.used)} aria-hidden="true">
          <i style={{ width: `${Math.min(100, (usedUsd / Math.max(1, Number(rules.day))) * 100)}%` }} />
        </div>
        <p className={c.sub}>
          ${usedUsd} of ${rules.day} used today
        </p>
      </Lead>
      <div className={c.panes}>
        <Limit name="Most per trade" value={draft.trade} onType={(trade) => setDraft({ ...draft, trade })} />
        <Limit name="Most per day" value={draft.day} onType={(day) => setDraft({ ...draft, day })} />
      </div>
      <div>
        <p className={w.label}>Can trade</p>
        <div className={w.three}>
          {KINDS.map((k) => {
            const on = draft.can.includes(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                className={cn(c.choiceItem, on && c.choiceOn)}
                onClick={() => setDraft({ ...draft, can: on ? draft.can.filter((x) => x !== k) : [...draft.can, k] })}
              >
                {k}
              </button>
            );
          })}
        </div>
      </div>
      <div className={w.last}>
        <p className={w.label}>Run by</p>
        <div className={w.three} role="radiogroup" aria-label="Run by">
          {MODELS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={draft.model === m} className={cn(c.choiceItem, w.model, draft.model === m && c.choiceOn)} onClick={() => setDraft({ ...draft, model: m })}>
              <Image src={APP_LOGO[m].src} alt="" width={APP_LOGO[m].w} height={APP_LOGO[m].h} unoptimized />
              {APP_LABEL[m]}
            </button>
          ))}
        </div>
      </div>
      <ActsFoot
        acts={acts}
        sent={sent}
        said={said}
        slide={
          changed
            ? {
                id: "save",
                label: busy === "save" ? "Saving…" : (wrong ?? "Slide to save"),
                ready: wrong === null && !busy,
                busy: busy === "save",
                go: () => run("save", "Saved", () => onRules(draft)),
              }
            : null
        }
        other={changed ? { label: "Undo", ready: !busy, go: () => setDraft(rules) } : null}
      />
    </ChartSheet>
  );
}

/** A wallet its owner trades with, public or for subscribers. */
function OwnWallet({ purse, using, onUse, onClose }: { purse: Purse; using: boolean; onUse: () => void; onClose: () => void }) {
  const hidden = purse.kind === "private";
  const [shown, setShown] = useState(false);
  const [typed, setTyped] = useState("");
  const { busy, said, sent, run } = useSample();
  const n = Number(typed);
  const ask = <Amount typed={typed} onType={setTyped} quick={QUICK} />;
  const acts: Act[] = [
    {
      name: "Add money",
      ask,
      slide: {
        id: "add",
        // Money sent from the main wallet would show whose it is, on a chain
        // anybody can read. So a private wallet is filled from outside.
        label: busy === "add" ? "Adding…" : n > 0 ? `Slide to add ${typedUsd(n)}${hidden ? " by card" : ""}` : "Pick an amount",
        ready: n > 0 && !busy,
        busy: busy === "add",
        go: () => run("add", "Added", () => setTyped("")),
      },
    },
    {
      name: "Withdraw",
      ask,
      slide: {
        id: "out",
        label: busy === "out" ? "Withdrawing…" : n > 0 ? `Slide to withdraw ${typedUsd(n)}` : "Pick an amount",
        ready: n > 0 && !busy,
        busy: busy === "out",
        go: () => run("out", "Withdrawn", () => setTyped("")),
      },
    },
  ];
  return (
    <ChartSheet title={`${purse.name} wallet`} onClose={onClose} wide>
      <Lead
        name="Balance"
        note={
          <span className={hidden ? undefined : c.offWord}>
            {hidden ? <Lock size={12} strokeWidth={2.4} className="mr-1.5 inline-block align-[-1px]" aria-hidden="true" /> : null}
            {hidden ? "Subscribers only" : "Public"}
            {using ? " · In use" : ""}
          </span>
        }
        figure={<Money usd={purse.usd} />}
      >
        <p className={c.sub}>
          <span className={purse.day < 0 ? c.bad : c.good}>{plus(purse.day)}</span> 24h
        </p>
      </Lead>
      <div>
        {hidden ? <SheetRow mark={<Users size={20} />} name={`${SUBSCRIBERS} subscribers`} under="See every trade it makes" right={<span className={s.sheetRight}>${PRICE}/mo</span>} /> : null}
        <SheetRow
          mark={<QrCode size={20} />}
          name="Address"
          under={hidden && !shown ? "Hidden from everyone" : purse.address}
          right={
            hidden ? (
              <button type="button" className={c.icon} aria-label={shown ? "Hide the address" : "Show me the address"} aria-pressed={shown} onClick={() => setShown(!shown)}>
                {shown ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            ) : (
              <button type="button" className={c.icon} aria-label="Copy the address">
                <Copy size={16} />
              </button>
            )
          }
        />
      </div>
      <ActsFoot acts={acts} sent={sent} said={said} slide={using ? null : { id: "use", label: busy === "use" ? "Switching…" : "Slide to trade with it", ready: !busy, busy: busy === "use", go: () => run("use", "In use", onUse) }} />
    </ChartSheet>
  );
}

export type WalletView = "list" | "new" | "main" | "bot" | "private";

/** The whole drawing: the list, and the drawer of whichever is opened. */
export function WalletsDrawing({ first = "list", onClose }: { first?: WalletView; onClose: () => void }) {
  const [purses, setPurses] = useState<readonly Purse[]>(PURSES);
  const [at, setAt] = useState<string>(first);
  const [using, setUsing] = useState("main");
  const [rules, setRules] = useState<BotRules>({ trade: "50", day: "250", can: ["Tokens", "Stocks"], model: "claude" });
  const made = useRef(0);
  const back = () => setAt("list");
  if (at === "new") {
    return (
      <NewWallet
        onClose={back}
        onMade={(name, kind) => {
          made.current += 1;
          setPurses((all) => [...all, { id: `new-${made.current}`, name, kind, usd: 0, day: 0, address: "9pLe…dR47" }]);
          setAt("list");
        }}
      />
    );
  }
  const open = purses.find((p) => p.id === at);
  if (open?.kind === "bot") return <BotWallet purse={open} rules={rules} usedUsd={120} onRules={setRules} onClose={back} />;
  if (open) {
    return (
      <OwnWallet
        key={open.id}
        purse={open}
        using={using === open.id}
        onUse={() => {
          setUsing(open.id);
          setAt("list");
        }}
        onClose={back}
      />
    );
  }
  return <List purses={purses} using={using} limits={rules} onOpen={(p) => setAt(p.id)} onNew={() => setAt("new")} onClose={onClose} />;
}
