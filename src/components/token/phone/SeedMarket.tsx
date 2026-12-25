"use client";

// Posting a thesis market: the question, the poster's side, how long it stays
// open, and "Seed market", which opens the buy screen in its seed mode ("Slide
// to seed", a hundred dollars at the least). Two places open it:
//   after a trade      the drawer's $ square (TradeDone), with the thesis just
//                      written
//   on any thesis      the blue money sign, or "Seed a market" in its "..."
//                      (TokenTabs). Founder, 2026-12-07: "Anyone can click a
//                      blue add-market icon on any thesis later".
// It is the one drawer, by his design of 2026-12-23; TradeDone.tsx has his
// words for each part of it.
//
// ITS TARGET (founder, 2026-12-24, of an open market whose card read "Target
// —": "Users have to see the target market cap so they understand when the
// market concludes"). A market is decided on the thesis's target. A thesis
// posted without one is asked for it here: the drawer then has one more row,
// "Target", set on the token's chart as it is everywhere else (TargetField),
// and seeds nothing until it is set. A thesis with a target has it in the
// question already, and its drawer is the one it always was.
//
// ⚠️ The route it posts to (/api/launchpad/[mint]/thesis-markets) runs on the
// PAPER ledger: no money moves yet, and the screen that follows a seed says so.
// The 5% is counted there as it will be on a real seed (lib/thesis/fee). A
// market seeded on a thesis names it, which is what turns that thesis's money
// sign green.

import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { thesisMarketsEndpoint } from "@/components/thesis/useThesisMarkets";
import { baseSymbol } from "@/features/perps/marketNames";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { NO_CONNECTION, lookUp } from "./lookUp";
import { QUESTION_MAX, QUESTION_MIN, marketQuestion } from "./marketQuestion";
import { CLOSES_DEFAULT_DAYS, CLOSES_MAX_DAYS, CLOSES_MIN_DAYS, CLOSES_WEEKS, closesWords } from "./phoneTradeMath";
import { SlideBar } from "./SlideBar";
import { LABEL, PANE, TargetField, type TargetPad } from "./TargetField";
import { readTarget, targetWanted, type TargetUnit } from "./targetPick";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";

/** The drawer's parts, with the desktop modal's sizes and type, on black glass:
 *  each field is a pane of the same glass (a faint white wash and a hairline)
 *  where the modal's are solid (TargetField has the pane and the label). */
export const GO =
  "box-border inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-[10px] border-0 px-4 text-[15px] font-extrabold leading-5 tracking-[-0.025em]";
export const CHIP =
  "box-border inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] px-3 text-[13px] font-extrabold uppercase leading-4 tracking-[0.025em]";

/** The seed screen: the page's buy screen, given how to close it and what a
 *  slide does. */
export type SeedPad = (p: { onClose: () => void; confirm: (usd: number) => Promise<boolean> }) => ReactNode;

export interface MarketDraft {
  question: string;
  side: "YES" | "NO";
  days: number;
  /** The route takes a question of this length. */
  ok: boolean;
  /** The question as the thesis would put it, unless it has been rewritten. */
  open: () => void;
  rewrite: (question: string) => void;
  pickSide: (side: "YES" | "NO") => void;
  pickDays: (days: number) => void;
}

/** What the drawer holds. `write` is the question for so many days: it stands
 *  until the poster writes their own. `target` is the price it is about: a new
 *  one is a new question, and takes the place of whatever was written about the
 *  old one. */
export function useMarketDraft(write: (days: number) => string, target: number | null, opened = false): MarketDraft {
  const [days, setDays] = useState<number>(CLOSES_DEFAULT_DAYS);
  const [question, setQuestion] = useState(() => (opened ? write(CLOSES_DEFAULT_DAYS) : ""));
  const [side, setSide] = useState<"YES" | "NO">("YES");
  const [rewritten, setRewritten] = useState(false);
  const [about, setAbout] = useState(target);
  if (about !== target) {
    setAbout(target);
    setRewritten(false);
    setQuestion(write(days));
  }
  return {
    question,
    side,
    days,
    ok: question.trim().length >= QUESTION_MIN,
    open: () => {
      if (!rewritten) setQuestion(write(days));
    },
    rewrite: (next) => {
      setQuestion(next);
      setRewritten(true);
    },
    pickSide: setSide,
    pickDays: (next) => {
      setDays(next);
      if (!rewritten) setQuestion(write(next));
    },
  };
}

type Seeding = { ok: true } | { ok: false; taken: boolean; message: string };

/** Opens the market with its seed. `thesis` is the thesis it stands on, by its
 *  own id or its post's, and `targetUsd` the price it is decided on. */
export async function seedThesisMarket({
  mint,
  thesis,
  draft,
  targetUsd,
  usd,
}: {
  mint: string;
  thesis: string | null;
  draft: Pick<MarketDraft, "question" | "side" | "days">;
  targetUsd: number;
  usd: number;
}): Promise<Seeding> {
  const url = thesisMarketsEndpoint(mint);
  const question = draft.question.trim();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, side: draft.side, stakeUsdc: usd, closesInHours: draft.days * 24, ...(thesis ? { thesis, targetUsd } : {}) }),
  }).catch(() => null);
  if (res?.ok) return { ok: true };
  // No answer, or one from in front of the app: the market is looked for.
  if (!res || res.status >= 500) {
    const there = await lookUp<{ markets?: { question?: string }[] }>(url, (answer) => (answer.markets ?? []).some((m) => m.question === question));
    if (there) return { ok: true };
    return { ok: false, taken: false, message: there === null ? NO_CONNECTION : "Couldn't open the market. Try again." };
  }
  const code = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
  if (code === "THESIS_HAS_MARKET") return { ok: false, taken: true, message: "This thesis has a market already." };
  return {
    ok: false,
    taken: false,
    message:
      res.status === 401
        ? "Sign in to post a thesis market."
        : res.status === 429
          ? "Slow down. Try again in a moment."
          : code === "VALIDATION"
            ? `A question needs ${QUESTION_MIN} to ${QUESTION_MAX} characters.`
            : code === "TARGET_NEEDED"
              ? "Set a target first."
              : "Couldn't open the market. Try again.",
  };
}

/** The Target row of a drawer whose thesis has none. */
export interface TargetRow {
  field: ReactNode;
  /** What the button says while there is no target to decide it on; null once
   *  there is. */
  wants: string | null;
  /** Open the chart it is set on, where there is one. */
  onPick?: () => void;
}

/** The drawer itself. */
export function SeedMarketPane({
  draft,
  busy,
  backLabel,
  target,
  onBack,
  onSeed,
}: {
  draft: MarketDraft;
  busy: boolean;
  backLabel: string;
  /** Only where the thesis has no target of its own. */
  target?: TargetRow;
  onBack: () => void;
  /** "Seed market": the seed screen. */
  onSeed: () => void;
}) {
  const [count, unit] = closesWords(draft.days).split(" ");
  const wants = target?.wants ?? null;
  const ready = draft.ok && !busy && wants === null;
  // The button that says what is missing also goes and gets it.
  const pick = wants !== null && !busy ? target?.onPick : undefined;
  return (
    <section className={t.glass} style={{ animation: "none" }} aria-label="Post a thesis market">
      <div className={t.glassHandle} aria-hidden="true" />
      <div className="flex h-12 items-center gap-2">
        <button
          type="button"
          aria-label={backLabel}
          onClick={onBack}
          className="-ml-1.5 inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#c9d1c9]"
        >
          <ChevronLeft size={20} strokeWidth={2.4} aria-hidden />
        </button>
        <h2 className="m-0 text-[15px] font-extrabold leading-5 tracking-[-0.025em] text-white">Post a thesis market</h2>
      </div>
      <textarea
        value={draft.question}
        onChange={(e) => draft.rewrite(e.target.value)}
        maxLength={QUESTION_MAX}
        rows={2}
        aria-label="The yes or no question"
        className={cn("box-border block w-full resize-none rounded-[10px] px-3 py-2 text-[16px] font-medium leading-[22px] text-white outline-none", PANE)}
      />
      <div className="mt-3 flex items-center gap-3">
        <span className={cn(LABEL, "w-[68px]")}>Your side</span>
        <div className="grid flex-1 grid-cols-2 gap-3">
          {(["YES", "NO"] as const).map((side) => (
            <button
              key={side}
              type="button"
              aria-pressed={draft.side === side}
              onClick={() => draft.pickSide(side)}
              className={cn(
                CHIP,
                draft.side === side
                  ? side === "YES"
                    ? "border-0 bg-[#4ade80] text-[#052e16]"
                    : "border-0 bg-[#fb7185] text-[#4c0519]"
                  : cn(PANE, "text-[#8b938b]")
              )}
            >
              {side}
            </button>
          ))}
        </div>
      </div>
      {target ? (
        <div className="mt-3 flex items-center gap-3">
          <span className={cn(LABEL, "w-[68px]")}>Target</span>
          {target.field}
        </div>
      ) : null}
      {/* How long the market stays open: a bar, from 24 hours to 30 days
          (founder, 2026-12-23: "you should have a sliding bar to pick between
          24 hours and 30 days"), drawn as the desktop perps ticket's margin
          slider is, with the time frame in the box beside it where that slider
          has its percent (his word: "Bring that look to this mobile layout").
          The marks stand at one, two and three weeks. The question's words
          follow it. */}
      <div className="mt-3 flex items-center gap-3">
        <span className={cn(LABEL, "w-[68px]")}>Closes</span>
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_88px] gap-2">
          <SlideBar
            label="Closes in"
            count={CLOSES_MAX_DAYS - CLOSES_MIN_DAYS + 1}
            index={draft.days - CLOSES_MIN_DAYS}
            onChange={(i) => draft.pickDays(i + CLOSES_MIN_DAYS)}
            valueText={closesWords(draft.days)}
            ticks={CLOSES_WEEKS.map((week) => week - CLOSES_MIN_DAYS)}
          />
          <div className={cn(PANE, "box-border flex h-11 min-w-0 items-center justify-end gap-1 rounded-[10px] px-3")} aria-hidden="true">
            <span className="text-[15px] font-bold leading-5 tabular-nums text-white">{count}</span>
            <span className="text-[13px] font-bold leading-5 text-[#8b938b]">{unit}</span>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 pt-4">
        <button
          type="button"
          aria-disabled={(!ready && !pick) || undefined}
          aria-haspopup="dialog"
          onClick={() => {
            if (ready) onSeed();
            else pick?.();
          }}
          className={cn(GO, ready ? "bg-[#22c55e] text-black" : "bg-white/[0.08] text-[#8b938b]")}
        >
          {wants ?? "Seed market"}
        </button>
      </div>
    </section>
  );
}

/** What was seeded, as the screen after it says it. */
export interface SeedMade {
  usd: number;
  side: "YES" | "NO";
  question: string;
  days: number;
  targetUsd: number;
}

/** The drawer over the thesis list, for a thesis somebody has already posted. */
export function SeedMarketSheet({
  thesis,
  priceUsd,
  capUsd,
  pretends,
  seedPad,
  targetPad,
  onSeeded,
  onTaken,
  onClose,
}: {
  thesis: TokenThesis;
  priceUsd: number | null;
  capUsd: number | null;
  /** A sample thesis, or a practice run: nothing is sent. */
  pretends: boolean;
  seedPad: SeedPad;
  targetPad: TargetPad;
  onSeeded: (made: SeedMade) => void;
  /** Somebody seeded one first. */
  onTaken: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [padOpen, setPadOpen] = useState(false);

  // What it is decided on: the thesis's own target or, where it has none, the
  // one picked here by whoever is seeding it.
  const asks = thesis.targetUsd === null;
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [unit, setUnit] = useState<TargetUnit>("mc");
  const chartable = priceUsd !== null && priceUsd > 0;
  // A perp quoted in thousands of its coin (kBONK) costs a thousand times what
  // the token on this page does.
  const per = thesis.assetClass === "PERP" ? baseSymbol((thesis.marketMint ?? "").slice(5)).unit : 1;
  const target = readTarget({
    set: asks ? picked : thesis.targetUsd,
    typed,
    chartable: chartable || !asks,
    unit,
    priceNow: priceUsd !== null ? priceUsd * per : null,
    // In what the thesis's own card reads in: a market cap for a meme, dollars
    // for everything else.
    capNow: thesis.assetClass === "MEME" ? capUsd : null,
  });
  const draft = useMarketDraft(
    (days) =>
      marketQuestion({
        name: thesis.ticker.replace(/^\$|-PERP$/g, "").trim() || thesis.name.trim(),
        stance: thesis.stance,
        days,
        targetUsd: target.priceUsd,
        targetCap: target.capUsd,
      }),
    target.priceUsd,
    true
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (picking) setPicking(false);
      else if (padOpen) setPadOpen(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [picking, padOpen, onClose]);

  const seed = async (usd: number): Promise<boolean> => {
    const targetUsd = target.priceUsd;
    if (busy || !draft.ok || !thesis.marketMint || targetUsd === null) return false;
    const made: SeedMade = { usd, side: draft.side, question: draft.question.trim(), days: draft.days, targetUsd };
    if (pretends) {
      onSeeded(made);
      return true;
    }
    setBusy(true);
    const out = await seedThesisMarket({ mint: thesis.marketMint, thesis: thesis.id, draft, targetUsd, usd });
    setBusy(false);
    if (out.ok) {
      onSeeded(made);
      return true;
    }
    toast(out.message);
    if (!out.taken) return false;
    onTaken();
    return true;
  };

  return (
    <>
      <div className={x.seedScrim} onClick={onClose} aria-hidden="true" />
      <div className={x.seedSheet} role="dialog" aria-modal="true" aria-label="Post a thesis market">
        <SeedMarketPane
          draft={draft}
          busy={busy}
          backLabel="Back to the theses"
          target={
            asks
              ? {
                  field: (
                    <TargetField
                      label="Target"
                      named={false}
                      read={target}
                      chartable={chartable}
                      typed={typed}
                      onTyped={setTyped}
                      onPick={() => setPicking(true)}
                      onUnit={setUnit}
                    />
                  ),
                  wants: targetWanted(target),
                  onPick: chartable ? () => setPicking(true) : undefined,
                }
              : undefined
          }
          onBack={onClose}
          onSeed={() => setPadOpen(true)}
        />
      </div>
      {/* The seed screen and the chart stand outside the glass: the glass's
          blur would otherwise hold a full-screen sheet inside the drawer. */}
      {padOpen ? seedPad({ onClose: () => setPadOpen(false), confirm: seed }) : null}
      {picking && priceUsd !== null
        ? targetPad({
            label: "Target",
            unit: target.inCap ? "mc" : "usd",
            priceNow: priceUsd,
            capNow: capUsd,
            up: thesis.stance === "LONG",
            target: picked !== null ? picked / per : null,
            entry: null,
            onSet: (price) => {
              setPicked(price * per);
              setPicking(false);
            },
            onClear: () => {
              setPicked(null);
              setPicking(false);
            },
            onClose: () => setPicking(false),
          })
        : null}
    </>
  );
}
