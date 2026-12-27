"use client";

// Posting a thesis market: the question, the poster's side, how long it stays
// open, and "Seed market", which opens the buy screen in its seed mode ("Slide
// to seed", a hundred dollars at the least). Three places open it:
//   on a new thesis    the $ square of Create Thesis (ThesisDrawer), after a
//                      trade or from the "+", with the thesis just written
//   on any thesis      the dark money sign, or "Seed a market" in its "..."
//                      (TokenTabs). Founder, 2026-12-07: "Anyone can click a
//                      blue add-market icon on any thesis later".
//   on the token       the grey money sign beside Open / Closed (HoldersParts),
//                      while its chart is on screen (2026-12-24: "create a
//                      market straight from looking at said chart").
// It is the one drawer, by the founder's design of 2026-12-23: ThesisDrawer.tsx
// has the founder's words for each part of it.
//
// EVERY MARKET STANDS ON A THESIS: that is what puts it on the timeline and in
// the token's Thesis tab, and what its 5% pays an author for. Opened from the
// token there is none yet, so the market's question is posted as one, by
// whoever is opening it, and the market opens on that. They are its author and
// its opener, so both of those shares are theirs (the founder's rule of
// 2026-12-11: lib/thesis/fee). Such a market leans the way its target does:
// over today's price it is a bullish thesis, under it a bearish one.
//
// ITS TARGET (founder, 2026-12-24, of an open market whose card read "Target
// —": "Users have to see the target market cap so they understand when the
// market concludes"). A market is decided on the thesis's target. A thesis
// posted without one is asked for it here: the drawer then has one more row,
// "Target", typed or set on the token's chart as it is everywhere else
// (TargetField), and seeds nothing until it is set. A thesis with one has it in the
// question already, and its drawer is the one it always was.
//
// ANOTHER TOKEN can be linked from the drawer's top right corner (LinkToken):
// its page opens with this drawer up on it, the side and the days as they were
// picked here. The market is then on that token, and on a thesis of the
// reader's own.
//
// ⚠️ The route it posts to (/api/launchpad/[mint]/thesis-markets) runs on the
// PAPER ledger: no money moves yet, and the screen that follows a seed says so.
// The 5% is counted there as it will be on a real seed (lib/thesis/fee). A
// market seeded on a thesis names it, which is what turns that thesis's money
// sign green.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { thesisMarketsEndpoint } from "@/components/thesis/useThesisMarkets";
import { baseSymbol } from "@/features/perps/marketNames";
import { thesisMarketMint } from "@/lib/thesis/market";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { thesisSubjectId, type ThesisStance } from "@/lib/thesis/types";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { LinkChip, LinkTokenSheet } from "./LinkToken";
import type { LinkTo } from "./linkable";
import { NO_CONNECTION, lookUp } from "./lookUp";
import { QUESTION_MAX, QUESTION_MIN, floorNamed, marketQuestion } from "./marketQuestion";
import { CLOSES_DEFAULT_DAYS, CLOSES_MAX_DAYS, CLOSES_MIN_DAYS, CLOSES_WEEKS, closesWords } from "./phoneTradeMath";
import { handToFeed, sendThesis, type SentThesis } from "./sendThesis";
import { SlideBar } from "./SlideBar";
import { PANE, TargetField, dropKeyboard, type TargetPad } from "./TargetField";
import { readTarget, targetWanted, type TargetNow, type TargetUnit } from "./targetPick";
import { WordsField } from "./WordsField";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";

/** The drawer's parts, with the desktop modal's sizes and type, on black glass:
 *  each field is a pane of the same glass (a faint white wash and a hairline)
 *  where the modal's are solid (TargetField has the pane and the label). As
 *  tall as the page's Buy (founder, 2026-12-24: "make sure all the set target
 *  or see[d] market or any of those bottom action buttons i[n] the drawer
 *  matches the height of the buy button to the left of the quick buy lightning
 *  bolt"). The slide bars keep their own 56px, whose block is Buy's height. */
export const GO =
  "box-border inline-flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-[10px] border-0 px-4 text-[15px] font-extrabold leading-5 tracking-[-0.025em]";
export const CHIP =
  "box-border inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] px-3 text-[13px] font-extrabold uppercase leading-4 tracking-[0.025em]";

/** The seed screen: the page's buy screen, given how to close it and what a
 *  slide does. */
export type SeedPad = (p: { onClose: () => void; confirm: (usd: number) => Promise<boolean> }) => ReactNode;

/** What a drawer hands the next one when another token is linked in it. */
export interface MarketStart {
  side: "YES" | "NO";
  days: number;
}

export interface MarketDraft {
  /** What the market will ask: the poster's own words, or the suggestion. */
  question: string;
  /** The question as the thesis puts it. */
  suggested: string;
  /** What the poster has written over it. */
  written: string;
  side: "YES" | "NO";
  days: number;
  /** The route takes a question of this length. */
  ok: boolean;
  rewrite: (question: string) => void;
  pickSide: (side: "YES" | "NO") => void;
  pickDays: (days: number) => void;
}

/** What the drawer holds. `write` is the question for so many days: it is asked
 *  until the poster writes their own. `target` is the price it is about: words
 *  written about one target are not asked about another. */
export function useMarketDraft(write: (days: number) => string, target: number | null, start?: MarketStart): MarketDraft {
  const [days, setDays] = useState<number>(start?.days ?? CLOSES_DEFAULT_DAYS);
  const [side, setSide] = useState<"YES" | "NO">(start?.side ?? "YES");
  // The poster's own words, and the target there was as they wrote them (null:
  // none yet, so they are about whichever is set next).
  const [own, setOwn] = useState<{ words: string; about: number | null }>({ words: "", about: null });
  const written = own.about === null || own.about === target ? own.words : "";
  const suggested = write(days);
  const question = written.trim() ? written : suggested;
  return {
    question,
    suggested,
    written,
    side,
    days,
    ok: question.trim().length >= QUESTION_MIN,
    rewrite: (words) => setOwn({ words, about: target }),
    pickSide: setSide,
    pickDays: setDays,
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
  /** What the market still waits for; null once there is a target to decide it
   *  on. */
  wants: string | null;
  /** Puts the reader in the box. */
  focus: () => void;
}

/** The drawer itself. */
export function SeedMarketPane({
  draft,
  busy,
  backLabel,
  corner,
  target,
  onBack,
  onSeed,
}: {
  draft: MarketDraft;
  busy: boolean;
  backLabel: string;
  /** The top right corner. */
  corner?: ReactNode;
  /** Only where the thesis has no target of its own. */
  target?: TargetRow;
  onBack: () => void;
  /** "Seed market": the seed screen. */
  onSeed: () => void;
}) {
  const [count, unit] = closesWords(draft.days).split(" ");
  const wants = target?.wants ?? null;
  const ready = draft.ok && !busy && wants === null;
  return (
    <section className={t.glass} data-part="drawer" aria-label="Post a thesis market">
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
        {corner}
      </div>
      <WordsField
        label="The yes or no question"
        suggestion={draft.suggested}
        value={draft.written}
        maxLength={QUESTION_MAX}
        rows={2}
        onChange={draft.rewrite}
      />
      {/* No words stand beside the rows, and the target's name is inside its
          own box (founder, 2026-12-24: "Get rid of the your side text, put the
          text target semi greyed out inside the target box", "and get ride of
          the closed text"). */}
      <div className="mt-3 grid grid-cols-2 gap-3" role="group" aria-label="Your side">
        {(["YES", "NO"] as const).map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={draft.side === side}
            onClick={() => draft.pickSide(side)}
            // Blue and red, the very look they have on the market's buy screen
            // (the same day: "the correct color look on the yes and no
            // button"). The side not picked is its own colour still, faint.
            className={cn(CHIP, "border", side === "YES" ? t.padSideYes : t.padSideNo, draft.side === side ? null : "opacity-40")}
          >
            {side}
          </button>
        ))}
      </div>
      {target ? <div className="mt-3 flex">{target.field}</div> : null}
      {/* How long the market stays open: a bar, from 24 hours to 30 days
          (founder, 2026-12-23: "you should have a sliding bar to pick between
          24 hours and 30 days"), drawn as the desktop perps ticket's margin
          slider is, with the time frame in the box beside it where that slider
          has its percent (his word: "Bring that look to this mobile layout").
          The marks stand at one, two and three weeks. The question's words
          follow it. */}
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_88px] gap-2">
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
      <div className="flex items-center gap-3 pt-4">
        {/* It is "Seed market" from the start (founder, 2026-12-24: "And then
            the button at the bottom is seed market that takes them to the next
            step"), grey until there is a target. A tap on it then goes to the
            box that wants one. */}
        <button
          type="button"
          aria-label={wants === null ? undefined : `Seed market. ${wants} first.`}
          aria-disabled={(!ready && wants === null) || undefined}
          aria-haspopup="dialog"
          onClick={() => {
            if (ready) {
              dropKeyboard();
              onSeed();
            } else if (wants !== null && !busy) target?.focus();
          }}
          // The page's Buy's own green (founder, 2026-12-24: "should be the
          // same shade of green that the buy button is").
          className={cn(GO, ready ? "bg-[#4ade80] text-[#052e16]" : "bg-white/[0.08] text-[#8b938b]")}
        >
          Seed market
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
  stance: ThesisStance;
}

/** What a market is opened on: a thesis somebody has posted (a row of the
 *  token page's list) or, while there is none, the asset alone. */
export interface SeedOn extends Pick<TokenThesis, "assetClass" | "name" | "ticker" | "targetUsd" | "marketMint"> {
  /** Null: no thesis yet. The question is posted as one. */
  id: string | null;
  /** Null: the way the target leans. */
  stance: ThesisStance | null;
  /** What POST /api/theses knows the asset by, for the thesis still to post. */
  key?: string;
  /** Its token was linked in another drawer: this one is up as the page
   *  opens, with what was picked there. */
  start?: MarketStart;
}

/** What a drawer is on, as its corner shows it. */
export interface LinkedAs {
  chain: string;
  address: string;
  ticker: string;
  imageUrl: string | null;
}

/** That, and what opens another's page in its place. */
export interface LinkedToken extends LinkedAs {
  onLink: (to: LinkTo, start: MarketStart) => void;
}

export const seedOnAsset = (asset: PromptAsset, start?: MarketStart): SeedOn => ({
  start,
  id: null,
  key: asset.key,
  assetClass: asset.assetClass,
  name: asset.name,
  ticker: asset.ticker,
  stance: null,
  targetUsd: null,
  marketMint: thesisMarketMint(thesisSubjectId(asset.assetClass, asset.key)),
});

/** The drawer over the token's page: for a thesis somebody has already posted,
 *  or for the token itself. */
export function SeedMarketSheet({
  thesis,
  priceUsd,
  capUsd,
  pretends,
  thesesFrom,
  linked,
  seedPad,
  targetPad,
  onSeeded,
  onPosted,
  onTaken,
  onClose,
}: {
  thesis: SeedOn;
  priceUsd: number | null;
  capUsd: number | null;
  /** A sample, or a practice run: nothing is sent. */
  pretends: boolean;
  /** The token's theses, as the page reads them: where one whose answer was
   *  lost is looked for. */
  thesesFrom: string | null;
  /** The search in its corner. */
  linked?: LinkedToken;
  seedPad: SeedPad;
  targetPad: TargetPad;
  onSeeded: (made: SeedMade) => void;
  /** The question went out as a thesis, and its market did not open: the
   *  thesis is on the list without one. */
  onPosted: () => void;
  /** Somebody seeded one first. */
  onTaken: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [padOpen, setPadOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  // The thesis posted here, and the target it went out with: when its market
  // does not open, the next try opens the market alone, on that target.
  const posted = useRef<SentThesis | null>(null);
  const [said, setSaid] = useState<number | null>(null);

  // What it is decided on: the thesis's own target or, where it has none, the
  // one picked here by whoever is seeding it.
  const own = thesis.targetUsd ?? said;
  const asks = own === null;
  const [picking, setPicking] = useState(false);
  // `under`: it was under the price as it stood then.
  const [picked, setPicked] = useState<{ priceUsd: number; under: boolean } | null>(null);
  const stance: ThesisStance = thesis.stance ?? (picked?.under ? "SHORT" : "LONG");
  const [unit, setUnit] = useState<TargetUnit>("mc");
  const box = useRef<HTMLInputElement>(null);
  const chartable = priceUsd !== null && priceUsd > 0;
  // A perp quoted in thousands of its coin (kBONK) costs a thousand times what
  // the token on this page does.
  const per = thesis.assetClass === "PERP" ? baseSymbol((thesis.marketMint ?? "").slice(5)).unit : 1;
  const today: TargetNow = {
    priceNow: priceUsd !== null ? priceUsd * per : null,
    // In what the thesis's own card reads in: a market cap for a meme, dollars
    // for everything else.
    capNow: thesis.assetClass === "MEME" ? capUsd : null,
  };
  const target = readTarget({ set: own ?? picked?.priceUsd ?? null, unit, ...today });
  const pick = (price: number | null) =>
    setPicked(price === null ? null : { priceUsd: price, under: today.priceNow !== null && price < today.priceNow });
  const draft = useMarketDraft(
    (days) =>
      marketQuestion({
        name: thesis.assetClass === "NFT" ? floorNamed(thesis.name) : thesis.ticker.replace(/^\$|-PERP$/g, "").trim() || thesis.name.trim(),
        stance,
        days,
        targetUsd: target.priceUsd,
        targetCap: target.capUsd,
      }),
    target.priceUsd,
    thesis.start
  );

  const link = (to: LinkTo) => linked?.onLink(to, { side: draft.side, days: draft.days });

  useEffect(() => {
    // The search listens for itself.
    if (searching) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (picking) setPicking(false);
      else if (padOpen) setPadOpen(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [searching, picking, padOpen, onClose]);

  const seed = async (usd: number): Promise<boolean> => {
    const targetUsd = target.priceUsd;
    if (busy || !draft.ok || !thesis.marketMint || targetUsd === null) return false;
    const made: SeedMade = { usd, side: draft.side, question: draft.question.trim(), days: draft.days, targetUsd, stance };
    if (pretends) {
      onSeeded(made);
      return true;
    }
    setBusy(true);
    try {
      if (thesis.id === null && posted.current === null) {
        const asset = { assetClass: thesis.assetClass, key: thesis.key ?? thesis.marketMint };
        const sent = await sendThesis({ text: made.question, asset, stance, targetPriceUsd: targetUsd, fill: null }, thesesFrom);
        if (!sent.ok) {
          toast(sent.message);
          return false;
        }
        posted.current = sent;
        setSaid(targetUsd);
      }
      const out = await seedThesisMarket({ mint: thesis.marketMint, thesis: thesis.id ?? posted.current?.id ?? null, draft, targetUsd, usd });
      // The thesis's card goes to the feed once, with its market when it opened.
      if (posted.current?.post) {
        handToFeed(posted.current.post, out.ok ? usd : null);
        posted.current = { ...posted.current, post: null };
      }
      if (out.ok) {
        onSeeded(made);
        return true;
      }
      if (posted.current) onPosted();
      toast(out.message);
      if (!out.taken) return false;
      onTaken();
      return true;
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className={cn(x.seedScrim, thesis.start && x.seedStill)} onClick={onClose} aria-hidden="true" />
      <div className={cn(x.seedSheet, thesis.start && x.seedStill)} role="dialog" aria-modal="true" aria-label="Post a thesis market">
        <SeedMarketPane
          draft={draft}
          busy={busy}
          backLabel={thesis.id === null ? "Close" : "Back to the theses"}
          corner={
            linked ? (
              // Drawn inside the tap, so that the box it opens on takes the
              // phone's keyboard with it.
              <LinkChip linked={linked} onOpen={() => flushSync(() => setSearching(true))} />
            ) : undefined
          }
          target={
            asks
              ? {
                  field: (
                    <TargetField
                      label="Target"
                      read={target}
                      {...today}
                      box={box}
                      onTarget={pick}
                      onChart={chartable ? () => setPicking(true) : undefined}
                      onUnit={setUnit}
                    />
                  ),
                  wants: targetWanted(target),
                  focus: () => box.current?.focus(),
                }
              : undefined
          }
          onBack={onClose}
          onSeed={() => setPadOpen(true)}
        />
      </div>
      {searching && linked ? (
        <LinkTokenSheet linked={linked} market onPick={link} onAsset={(perp) => link({ coin: perp.key })} onClose={() => setSearching(false)} />
      ) : null}
      {/* The seed screen and the chart stand outside the glass: the glass's
          blur would otherwise hold a full-screen sheet inside the drawer. */}
      {padOpen ? seedPad({ onClose: () => setPadOpen(false), confirm: seed }) : null}
      {picking && priceUsd !== null
        ? targetPad({
            label: "Target",
            unit: target.inCap ? "mc" : "usd",
            priceNow: priceUsd,
            capNow: capUsd,
            up: stance === "LONG",
            target: picked !== null ? picked.priceUsd / per : null,
            entry: null,
            onSet: (price) => {
              pick(price * per);
              setPicking(false);
            },
            onClear: () => {
              pick(null);
              setPicking(false);
            },
            onClose: () => setPicking(false),
          })
        : null}
    </>
  );
}
