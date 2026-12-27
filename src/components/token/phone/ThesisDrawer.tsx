"use client";

// The phone's Create Thesis: a drawer of black glass at the foot of the screen.
// Two places put it up:
//   after a trade   TradeDone, which fills it from the trade
//   from the "+"    CreateThesisSheet, with nothing filled in (`own`)
//
// It is the desktop's Create Thesis (thesis/CreateThesisModal.tsx), part for
// part and in its order, in a plain sheet. Founder, on the first composer built
// here: "No that is way off. Go and see / reference how we do it on the desktop.
// I need it to be simple and look like the rest of the flow for the mobile
// app." and "Simple, black gradient glass blur and dark".
//   the text      the trader's own words. No default: until there are some,
//                 an example stands there greyed out (founder, 2026-12-24:
//                 "Maybe you could put some greyed out text of an example in
//                 the text area so they get that is where you type").
//   the bubble    the token's bubble (thesis/ThesisBubble.tsx), as the modal
//                 draws it and as the timeline will.
//   Long / Short  neither is picked until the trader picks one (the modal's
//                 own rule).
//   Avg. entry    greyed, above the bubble's top left: the entry price and
//                 the market cap it stands for. A perp's too.
//   Target        optional (a perp's "Exit", a sale's "Re-entry"). It is typed
//                 in its box, or slid to on the token's chart, which the
//                 button beside the box opens (TargetField has the founder's
//                 words). It is read in dollars or as a market cap: the small
//                 arrows beside the unit switch it (2026-12-23: "I should be able to
//                 choose market cap or USD with a tiny little arrow toggle
//                 type thing"; the arrows are the token page's own, beside
//                 its market cap). A thesis keeps one price, so a market cap
//                 is posted as the price it stands for. EVERY asset has the
//                 switch, a perp included (founder, the same day: "Every
//                 token has a known market cap even perps. We have access to
//                 all the needed info." Measured: all 323 board tokens carry
//                 one, a stock's comes from the same sweep, and CoinGecko's
//                 markets feed, which the board already reads, carries a perp
//                 coin's). The caller hands in today's price and market cap.
//                 An asset with no price today is typed in dollars alone, and
//                 has no button: there is no chart to open.
//   Post Thesis   POST /api/theses, the route the modal posts to: the thesis
//                 lands on the home feed with its bubble, the feed is handed
//                 the post, and the diamonds the server recorded for it burst
//                 from the button.
//   the $ square  "Add a market", the modal's own square. On the desktop it
//                 is inert and "Add market" lives on the after-trade toast,
//                 which opens the token page's thesis-market composer; a
//                 phone has no such page, so here the square turns the sheet
//                 to that same composer: the question (written as the toast
//                 writes it, and editable), Your side, the seed, and "Open
//                 market". It posts to the composer's own route
//                 (/api/launchpad/[mint]/thesis-markets): the PAPER ledger,
//                 play money. (The house's PAPER badge stood beside the
//                 drawer's title until the founder took it off, 2026-12-23:
//                 "get rid of the paper trade badge"; the seeded screen's
//                 own line still says a seed was paper.) The thesis written
//                 here is posted with it or, with nothing written, the
//                 market's question is (SeedMarket.tsx says why). EVERY thesis has
//                 the square, a stock's and a perp's too (founder,
//                 2026-12-23: "You should always be able to add a market to
//                 any thesis"; the 2026-12-07 list, item 1: "Anyone can
//                 click a blue add-market icon on any thesis"). It is DARK
//                 with a low blue glow, as every money sign on the phone is
//                 until a market is live (founder, 2026-12-26; MarketSign).
//   Closes        in the market: a sliding bar from 24 hours to 30 days, a
//                 day at a time (founder, 2026-12-23: "you should have a
//                 sliding bar to pick between 24 hours and 30 days. As it
//                 sits we only have a few basic options"; the three presets
//                 of his 2026-12-07 list, item 6, stood here before). The
//                 bar is drawn as the desktop perps ticket's margin slider
//                 is, with the time frame in the box beside it (SlideBar.tsx
//                 has his words). The question's own words follow it.
//
// A PERP'S THESIS is drawn as that list settles it (item 4: "No leverage
// field on a thesis. A thesis spawned from a completed trade shows the
// trade's leverage as read-only text ... The direction buttons follow the
// spawning trade: a short greys out LONG, a long greys out SHORT", and item
// 3: "leverage (3×) sits next to LONG"). So: LONG and SHORT, the trade's own
// side lit and the other greyed out, the leverage as text beside the side's
// word, the entry on the grey line above the bubble, and the Exit to fill in
// (founder, 2026-12-23: "you get to fill in your exit along with your
// thesis"). An order that went out with a take profit has it filled in already
// (2026-12-24: "that's when they would have the exit set if they set their
// TP/SL"). An earlier draft of this sheet drew three tiles (Entry, Leverage,
// Side) in their place; he sent it back: "check and see how the perps thesis
// looked. And get those correct".
//   Skip          closes the screen. Nothing is posted.
// A market seeded here after its thesis is posted names that thesis
// (lib/thesis/market.ts), which turns the thesis's money sign green. The drawer
// itself is SeedMarket.tsx's, the one the sign opens on any thesis.
//
// A PLAIN SELL'S THESIS (founder, 2026-12-23: "Obviously if you just sold
// you don't have a position. So on a plain spot sell, the position metric
// should read exit. The user will still see what they took for profits and
// the target bubble becomes a 're-entry' bubble. If it's shorting then it's
// still an entry just as a short and everything remains the same"). So after
// a spot sell the bubble reads Exit (the dollars sold) and Profit (what the
// sale took over the position's average entry: phoneTradeMath.saleProfit, a
// dash where no entry is on record), and the price to fill in is "Re-entry".
// A perp short is a position like any other and changes nothing.
// ⚠️ The post itself carries none of that yet: a thesis stores a stance and
// one price, so on the timeline a sale's thesis still draws the thesis row's
// own Position and Profit. Told to him.
//
// FROM THE "+" (founder, 2026-12-24: "Make the create thesis modal from the
// creat[e] flow a drawer like everything else. Let's stay on brand", and "the
// user needs to link a token to their thesis if they are creating one from the
// create thesis button"). The same drawer with no trade behind it:
//   Link a token  the small search in the top right corner (LinkToken), where
//                 Skip stands after a trade. The bubble and the Target come
//                 with what is linked, and nothing is posted without it.
//   the sides     neither is picked until the trader picks one, as on the
//                 desktop.
//   the $ square  grey until something is linked that can have a market, then
//                 blue. An NFT collection has no price to settle one on, so
//                 there is no square then.

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft } from "lucide-react";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { FitWidth, ThesisAssetBubble } from "@/components/thesis/ThesisBubble";
import { fmtUsd } from "@/lib/thesis/math";
import type { PromptAsset, PromptFill } from "@/lib/thesis/postTradePrompt";
import type { ThesisStance } from "@/lib/thesis/types";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { LinkChip } from "./LinkToken";
import { floorNamed, marketQuestion } from "./marketQuestion";
import { usdCompact } from "./phoneTokenMath";
import { priceTargetToCap, saleProfit } from "./phoneTradeMath";
import { CHIP, SeedMarketPane, seedThesisMarket, useMarketDraft, type SeedMade, type SeedPad } from "./SeedMarket";
import { handToFeed, sendThesis, type SentThesis } from "./sendThesis";
import { SlideToConfirm } from "./SlideToConfirm";
import { PANE, TargetField } from "./TargetField";
import { readTarget, targetWanted, type TargetUnit } from "./targetPick";
import type { Seeded } from "./TradeDone";
import { WordsField } from "./WordsField";
import t from "./phoneTrade.module.css";
import x from "./tokenTabs.module.css";

const MAX_TEXT = 280;
const SQUARE = "box-border inline-flex h-11 w-11 flex-none items-center justify-center rounded-[10px] border p-0";

/** What has been written, as it goes with the search to the next drawer. */
export interface ThesisStart {
  text: string;
  stance: ThesisStance | null;
}

/** A thesis as it was posted. */
export interface ThesisMade {
  text: string;
  stance: ThesisStance;
  targetUsd: number | null;
}

/** A thesis with no trade behind it. */
export interface OwnThesis {
  /** What was written before this was linked. */
  start: ThesisStart;
  /** What it is linked to, as the corner's chip shows it. */
  linked: { ticker: string; imageUrl: string | null } | null;
  onSearch: (now: ThesisStart) => void;
  onPosted: (made: ThesisMade) => void;
  /** It is posted, and the market that was to go with it did not open. */
  onAlone: () => void;
  /** Something stands over the drawer: the Escape key is that one's. */
  covered: boolean;
  /** One of the app's sample tokens: nothing is sent, and the reader is told. */
  sample: boolean;
}

/** What stands greyed out where the thesis is typed. An opinion, never a fact
 *  about the token, and no word of a position: a sale's thesis has none. */
const exampleThesis = (name: string, stance: ThesisStance) =>
  stance === "LONG"
    ? `Example: ${name} is still early. I see a lot more room to run.`
    : `Example: ${name} ran too far too fast. I see it coming back down.`;

export function ThesisDrawer({
  asset,
  own,
  bought = true,
  usd = 0,
  perp = null,
  imageUrl = null,
  marketMint,
  thesesFrom,
  seedPad,
  priceNow,
  capNow,
  entryPrice = null,
  target,
  autoSold = false,
  unit,
  onUnit,
  chartable,
  onTarget,
  onPickTarget,
  practice,
  turn,
  onSeeded,
  onClose,
}: {
  /** What it is about. Null, from the "+", until something is linked. */
  asset: PromptAsset | null;
  /** From the "+": no trade is behind it, and what one would fill in is left
   *  out. */
  own?: OwnThesis;
  bought?: boolean;
  /** The trade's dollars, for the bubble's Position (a sale's Exit). */
  usd?: number;
  perp?: PromptFill | null;
  imageUrl?: string | null;
  marketMint: string | null;
  thesesFrom: string | null;
  seedPad?: SeedPad;
  priceNow: number | null;
  capNow: number | null;
  entryPrice?: number | null;
  /** The target as it stands (a price): the screen's own, set on the chart
   *  by either door. */
  target: number | null;
  /** "Auto sell" is on for it. */
  autoSold?: boolean;
  unit: TargetUnit;
  onUnit: (unit: TargetUnit) => void;
  /** There is a chart to set the target on. */
  chartable: boolean;
  /** The target as it is typed: the price it comes to, or none. */
  onTarget: (priceUsd: number | null) => void;
  /** Open that chart. `up` says the thesis points up; `label` is what the
   *  level is called where it was opened from. */
  onPickTarget: (up: boolean, label: string) => void;
  practice: boolean;
  /** Turns the drawer to its market, or back, as one movement. */
  turn: (change: () => void) => void;
  /** A market was seeded: what the screen after it says, the market as it was
   *  made, and the words of the thesis it stands on. */
  onSeeded: (seeded: Seeded & SeedMade & { text: string }) => void;
  onClose: () => void;
}) {
  const rewards = useDiamondRewards();
  const [view, setView] = useState<"thesis" | "market">("thesis");
  const [text, setText] = useState(own?.start.text ?? "");
  // THE TRADE FILLS THE SHEET (founder, 2026-12-23: "these are supposed to
  // auto populate based on what your trade was"). A perp's side is its
  // fill's and is not a choice here; a buy is Bullish and a sell Bearish,
  // and the trader may still turn that round. From the "+" neither is picked
  // until they pick one.
  const [stance, setStance] = useState<ThesisStance | null>(own ? own.start.stance : perp ? perp.side : bought ? "LONG" : "SHORT");
  const [busy, setBusy] = useState(false);
  const targetBox = useRef<HTMLInputElement>(null);
  const wordsBox = useRef<HTMLTextAreaElement>(null);
  // A practice run and a sample token send nothing: the screens only.
  const pretends = practice || own?.sample === true;
  // The thesis that went out, and its words: a retry after a failed market
  // opens only the market, and the market names it.
  const posted = useRef<(Pick<SentThesis, "id" | "post"> & { words: string }) | null>(null);
  const postRef = useRef<HTMLDivElement | null>(null);

  const [seedOpen, setSeedOpen] = useState(false);
  // The market was opened on a thesis with no target, so it is asked for
  // there.
  const [asks, setAsks] = useState(false);
  // The target a thesis went out with, when its market did not open: the next
  // try is decided on that one, whatever has been set here since.
  const [said, setSaid] = useState<number | null>(null);

  // A PLAIN SPOT SELL (founder, 2026-12-23: "Obviously if you just sold you
  // don't have a position. So on a plain spot sell, the position metric
  // should read exit. The user will still see what they took for profits and
  // the target bubble becomes a 're-entry' bubble. If it's shorting then it's
  // still an entry just as a short and everything remains the same"). So the
  // bubble's first figure is the dollars sold, under "Exit"; its Profit is
  // what the sale took; and the price to fill in is where they would buy
  // back. A perp short is a position like any other and changes nothing.
  const sold = perp === null && !bought;
  const targetLabel = perp ? "Exit" : sold ? "Re-entry" : "Target";

  const body = text.trim();
  const aim = readTarget({ set: target, unit, priceNow, capNow });
  const goal = said === null ? aim : readTarget({ set: said, unit, priceNow, capNow });
  const thesisReady = body.length > 0 && body.length <= MAX_TEXT && asset !== null && stance !== null;
  // A market can be opened before a side is picked: the thesis then leans as
  // its target does (SeedMarket.tsx).
  const lean: ThesisStance = stance ?? (goal.priceUsd !== null && priceNow !== null && goal.priceUsd < priceNow ? "SHORT" : "LONG");
  const leveraged = perp !== null || asset?.assetClass === "PERP";
  // As the question and the example name it. From the "+" it is written as the
  // chart's own market drawer writes it, with no "$".
  const named = asset === null ? "This token" : asset.ticker.replace(own ? /^\$|-PERP$/g : /-PERP$/, "").trim() || asset.name.trim();

  // The position's average entry, and the market cap that price stands for
  // (today's cap, in the entry's ratio to today's price). A spot position's
  // comes from the page: the account's recorded trades with this one counted
  // (lib/portfolio/positionEntry; a launch's is in today's dollars, see
  // there). A perp's is its fill's price: the venue keeps a perp position's
  // own average, and nothing on the phone reads that yet.
  const entryUsd = perp ? perp.entryUsd : entryPrice;
  const entryCap = entryUsd != null && entryUsd > 0 ? priceTargetToCap(entryUsd, priceNow, capNow) : null;
  const entryLine =
    entryUsd != null && entryUsd > 0
      ? `Avg. entry: ${fmtUsd(entryUsd)}${entryCap != null ? ` · ${usdCompact(entryCap, 1)} MC` : ""}`
      : null;
  // The market's own fields. Its question is written from the thesis until the
  // trader rewrites it. A meme's target is a market cap in it, as on its card.
  const draft = useMarketDraft(
    (days) =>
      marketQuestion({
        name: asset?.assetClass === "NFT" ? floorNamed(asset.name) : named,
        stance: lean,
        days,
        targetUsd: goal.priceUsd,
        targetCap: goal.inCap || asset?.assetClass === "MEME" ? goal.capUsd : null,
      }),
    goal.priceUsd
  );

  // The Escape key steps back out of what this drawer has open. After a trade
  // the screen it stands on has the key.
  const covered = own?.covered ?? true;
  useEffect(() => {
    if (covered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (seedOpen) setSeedOpen(false);
      else if (view === "market") turn(() => setView("thesis"));
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [covered, seedOpen, view, turn, onClose]);

  /** The search. What is written so far goes with it, to the drawer that comes
   *  up on what is linked there. */
  const search = () => own?.onSearch({ text, stance });
  /** A tap on the slide while it waits goes to what it is waiting for. */
  function nudge() {
    if (asset === null) search();
    else if (body.length === 0) wordsBox.current?.focus();
    else if (stance === null) toast(leveraged ? "Pick Long or Short." : "Pick Bullish or Bearish.");
  }

  /** Posts `words` as the thesis. True when they are posted. */
  async function postThesis(words: string): Promise<boolean> {
    if (asset === null) return false;
    if (posted.current?.words === words) return true;
    const sent = pretends
      ? ({ ok: true, id: null, post: null, diamonds: 0 } as const)
      : await sendThesis(
          {
            text: words,
            asset: { assetClass: asset.assetClass, key: asset.key },
            stance: lean,
            // The route keeps one price for a thesis (its "Target"); a perp's
            // Exit and a sale's Re-entry are that price.
            targetPriceUsd: aim.priceUsd,
            fill: perp ? { venue: perp.venue, oid: perp.oid } : null,
          },
          thesesFrom
        );
    if (!sent.ok) {
      toast(sent.message);
      return false;
    }
    posted.current = { id: sent.id, post: sent.post, words };
    const from = postRef.current?.getBoundingClientRect() ?? null;
    // The server's own figure for the post: recorded points, so the counter
    // may move for it (D10).
    if (from && sent.diamonds > 0) rewards?.rewardFromHeart({ heartRect: from, amount: sent.diamonds, glyph: "none" });
    // A market's question that went out as its thesis is told by the market.
    if (words === body) toast(own?.sample ? "This is a sample token. Nothing was posted." : "Posted");
    return true;
  }

  /** The thesis's card to the feed, once, with the market opened on it. */
  function showOnFeed(seededUsd: number | null) {
    if (!posted.current?.post) return;
    handToFeed(posted.current.post, seededUsd);
    posted.current = { ...posted.current, post: null };
  }

  async function send() {
    if (busy || !thesisReady) return;
    setBusy(true);
    const ok = await postThesis(body);
    setBusy(false);
    if (!ok) return;
    showOnFeed(null);
    if (own) own.onPosted({ text: body, stance: lean, targetUsd: aim.priceUsd });
    else onClose();
  }

  function openMarket() {
    if (!marketMint) return;
    turn(() => {
      setAsks(goal.priceUsd === null);
      setView("market");
    });
  }

  /** Seed the market with `usd` dollars (the seed screen's slide). True when
   *  it is open. */
  async function seed(usd: number): Promise<boolean> {
    const targetUsd = goal.priceUsd;
    if (busy || !draft.ok || !marketMint || targetUsd === null) return false;
    const question = draft.question.trim();
    const made: SeedMade = { usd, side: draft.side, question, days: draft.days, targetUsd, stance: lean };
    setBusy(true);
    try {
      // The thesis goes out with its market: the one written here or, with
      // nothing written, the market's own question.
      if (!posted.current && !(await postThesis(body || draft.question.trim()))) return false;
      setSaid(targetUsd);
      const stands = { ...made, text: posted.current?.words ?? question };
      if (pretends) {
        // A practice run shows the seed as a real-money one reads: the dollars
        // and the diamonds they come to.
        onSeeded({ ...stands, paper: !practice, sample: !practice });
        return true;
      }
      const out = await seedThesisMarket({ mint: marketMint, thesis: posted.current?.id ?? null, draft, targetUsd, usd });
      showOnFeed(out.ok ? usd : null);
      if (!out.ok) {
        own?.onAlone();
        toast(out.message);
        return false;
      }
      // The route is the paper ledger's (see the header): the screen says so.
      onSeeded({ ...stands, paper: true });
      return true;
    } finally {
      setBusy(false);
    }
  }

  if (view === "market") {
    return (
      <>
      <SeedMarketPane
        draft={draft}
        busy={busy}
        backLabel="Back to the thesis"
        target={
          asks && said === null
            ? {
                // The thesis's own target, set from here: a market calls it
                // "Target" whatever the trade does.
                field: (
                  <TargetField
                    label="Target"
                    read={aim}
                    priceNow={priceNow}
                    capNow={capNow}
                    box={targetBox}
                    onTarget={onTarget}
                    onChart={chartable ? () => onPickTarget(lean === "LONG", "Target") : undefined}
                    onUnit={onUnit}
                  />
                ),
                wants: targetWanted(aim),
                focus: () => targetBox.current?.focus(),
              }
            : undefined
        }
        onBack={() => turn(() => setView("thesis"))}
        onSeed={() => setSeedOpen(true)}
      />
      {/* The seed screen stands outside the glass: the glass's blur would
          otherwise hold a full-screen sheet inside the drawer. */}
      {seedOpen && seedPad ? seedPad({ onClose: () => setSeedOpen(false), confirm: seed }) : null}
      </>
    );
  }

  return (
    <section className={t.glass} data-part="drawer" aria-label="Create Thesis">
      <div className={t.glassHandle} aria-hidden="true" />
      {own ? (
        <div className="flex h-12 items-center gap-2">
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-ml-1.5 inline-flex h-8 w-8 flex-none items-center justify-center rounded-[5px] text-[#c9d1c9]"
          >
            <ChevronLeft size={20} strokeWidth={2.4} aria-hidden />
          </button>
          <h2 className="m-0 flex-none text-[15px] font-extrabold leading-5 tracking-[-0.025em] text-white">Create Thesis</h2>
          <LinkChip linked={own.linked} onOpen={search} />
        </div>
      ) : (
        <div className="flex h-12 items-center justify-between">
          <h2 className="m-0 text-[15px] font-extrabold leading-5 tracking-[-0.025em] text-white">Create Thesis</h2>
          <button type="button" onClick={onClose} className="-mr-1.5 inline-flex h-8 items-center px-2 text-[14px] font-semibold text-[#8b938b]">
            Skip
          </button>
        </div>
      )}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <WordsField
            label="Thesis"
            suggestion={exampleThesis(named, lean)}
            value={text}
            maxLength={MAX_TEXT}
            rows={3}
            box={wordsBox}
            onChange={setText}
          />
          <div className="flex items-center justify-between gap-3">
            {/* The entry, greyed, above the bubble's top left (founder,
                2026-12-23: "Maybe avg entry metrics just stay greyed out
                above the top left of the top bubble?"). Written as a
                holder's row writes it. */}
            <span className="min-w-0 truncate text-[11px] font-semibold leading-4 tabular-nums text-[#8b938b]">
              {entryLine ?? ""}
            </span>
            <span className="flex-none text-[11px] font-semibold leading-4 tabular-nums text-[#8b938b]">
              {text.length}/{MAX_TEXT}
            </span>
          </div>
        </div>

        {/* The bubble, filled from the trade as the desktop fills it from a
            fill: what was just bought as Position, $0.00 as Profit. After a
            plain sell nothing is held: the dollars sold stand under "Exit",
            and Profit is what the sale took over the position's average
            entry (a dash where no entry is on record: it is never guessed).
            From the "+" it comes with what is linked, both figures a dash, as
            the desktop draws a pick with no trade behind it. */}
        {asset ? (
          <div className={t.glassBubble}>
            <FitWidth base={598}>
              <ThesisAssetBubble
                name={asset.name}
                ticker={asset.ticker}
                imageUrl={imageUrl ?? asset.imageUrl}
                chain={asset.chain as DexChain | null}
                assetClass={asset.assetClass}
                positionLabel={sold ? "Exit" : undefined}
                positionUsd={perp ? perp.sizeUsd : usd > 0 ? usd : null}
                profitUsd={perp ? 0 : sold ? saleProfit(usd, entryUsd, priceNow) : usd > 0 ? 0 : null}
              />
            </FitWidth>
          </div>
        ) : null}

        {/* The direction. From a perp trade it is the trade's own: LONG or
            SHORT, the other greyed out, the leverage as read-only text before
            the side's word. A buy or a sell is Bullish or Bearish, never Long
            or Short, and may be turned round. A perp linked from the "+" is
            Long or Short too, and either can be picked. */}
        <div role="radiogroup" aria-label="Stance" className="grid grid-cols-2 gap-3">
          {(["LONG", "SHORT"] as const).map((st) => {
            const on = stance === st;
            const locked = perp !== null && !on;
            const Icon = st === "LONG" ? ArrowUp : ArrowDown;
            return (
              <button
                key={st}
                type="button"
                role="radio"
                aria-checked={on}
                aria-disabled={locked || undefined}
                tabIndex={locked ? -1 : undefined}
                onClick={() => {
                  if (!perp) setStance(st);
                }}
                className={cn(
                  CHIP,
                  on
                    ? st === "LONG"
                      ? "border-0 bg-[#4ade80] text-[#052e16]"
                      : "border-0 bg-[#fb7185] text-[#4c0519]"
                    : locked
                      ? cn(PANE, "cursor-not-allowed text-[#4b524b]")
                      : cn(PANE, "text-[#8b938b]")
                )}
              >
                <Icon size={13} strokeWidth={2} aria-hidden />
                {/* "x5 LONG", as the thesis's card says it (founder,
                    2026-12-24: "the long or short needs the multiplier next
                    to it like x10 LONG"). */}
                {perp && on && perp.leverage != null ? <span className="tabular-nums normal-case">{`x${perp.leverage}`}</span> : null}
                {leveraged ? (st === "LONG" ? "Long" : "Short") : st === "LONG" ? "Bullish" : "Bearish"}
              </button>
            );
          })}
        </div>

        {/* The target (a perp's Exit, a sale's Re-entry): typed, or slid to on
            the token's chart. */}
        {asset ? (
          <div className="flex items-center gap-3">
            <TargetField
              label={targetLabel}
              read={aim}
              priceNow={priceNow}
              capNow={capNow}
              autoSold={autoSold}
              onTarget={onTarget}
              onChart={chartable ? () => onPickTarget(lean === "LONG", targetLabel) : undefined}
              onUnit={onUnit}
            />
          </div>
        ) : null}
      </div>

      {/* The footer: the slide that posts, and the market square. The slide is
          the buy screen's own (founder, 2026-12-23: "make the post thesis
          button a normal slide to post button just like the slide to buy"):
          it waits, grey, until there is a thesis to post, as the buy bar
          waits for an amount, and says "Post Thesis" while it does (founder,
          2026-12-24: "It shouldn't say write your thesis it should say Post
          Thesis"). A tap on it then goes to what it waits for. */}
      <div className="flex items-center gap-3 pt-4">
        <div ref={postRef} className="min-w-0 flex-1" onClick={thesisReady || busy ? undefined : nudge}>
          <SlideToConfirm
            label={busy ? "Posting…" : thesisReady ? "Slide to post" : "Post Thesis"}
            side="buy"
            ready={thesisReady}
            busy={busy}
            onConfirm={() => void send()}
          />
        </div>
        {marketMint ? (
          <button
            type="button"
            aria-label="Add a market"
            aria-haspopup="dialog"
            onClick={openMarket}
            // As tall as the slide beside it, with the slide's corners. Dark:
            // no market is attached yet (MarketSign).
            className={cn("box-border inline-flex h-14 w-14 flex-none items-center justify-center rounded-[14px] p-0", x.signIdle)}
          >
            <HollowDollarIcon size={30} />
          </button>
        ) : asset === null ? (
          // Grey: there is nothing to open a market on until something is
          // linked, which is what a tap on it does.
          <button
            type="button"
            aria-label="Add a market"
            aria-haspopup="dialog"
            onClick={search}
            className={cn(SQUARE, PANE, "h-14 w-14 rounded-[14px] text-[#8b938b]")}
          >
            <HollowDollarIcon size={30} />
          </button>
        ) : null}
      </div>
    </section>
  );
}
