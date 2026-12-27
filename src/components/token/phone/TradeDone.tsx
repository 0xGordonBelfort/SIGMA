"use client";

// The screen a phone shows after a buy or a sell. Founder, 2026-12-23:
//   "once they buy they should see a confetti screen with the sigma logo and
//    soft glowing grid behind it with a 'add thesis / thesis market' to the
//    end of their buy and post it to the timeline / home feed."
//   "... should show the amount of diamonds they earned during that buy or
//    sell. ... Honor our new current design as you construct this."
// and, on seeing the first build:
//   "the confetti / thesis sequence should happen a tiny slower and the user
//    should have the option to make their thesis via text and then at the end
//    press send or hit the Add Market button. A little more like making a
//    timeline post. With the ability to add a market or skip / done. Make
//    sure it looks premier and has that gradient glass blur look with subtle
//    blue glow. We have the bubbles and designs already done for the way the
//    thesis / thesis markets look when they hit the timeline."
//   "The grid in that confetti sequence behind the sigma symbol could have
//    some type of ripple effect."
//
// THE CELEBRATION is the signup award's (components/rewards/SignupAward.tsx,
// the founder's "Reward" board), its parts imported: the four-block mark bare
// with its cyan halo and glow, the dot ripple behind it (green, and here
// travelling outward), the sparks, the confetti, the green amount counting up
// over "DIAMONDS". Everything plays a little slower than on that board
// (SLOWER), and the composer rises after it. Reduced motion shows the
// finished picture.
//
// THE DIAMONDS are the trade's own (usePhoneTrade, by the founder's rule D9).
// The screen states them and does not move the counter (his D10). A trade
// that comes to none shows no amount rather than "+0".
//
// THE THESIS STEP is the Create Thesis drawer (ThesisDrawer.tsx, which has the
// founder's words for each part of it), filled from the trade: what was bought
// or sold, its side, its entry. "Skip" closes the screen; nothing is posted.
//
// TWO DOORS TO THE TARGET (founder, 2026-12-23: "A user should be able to
// add the auto sell and target feature without adding a thesis as well. So
// maybe when we [see the] create thesis button we see a take profits / target
// button there as well. So there would be two ways to get to that set target
// and take auto profits chart."). So the celebration carries a second button
// under Create Thesis, "Set target" (a sale's "Set re-entry"), that opens the
// same chart the drawer's Target opens. The target is therefore this
// screen's, not the drawer's: whichever door set it, the other shows it. It
// is handed to the page to keep (useTokenTargets: this browser, by token), so
// a target set with no thesis is still there on the token's chart afterwards.
//
// THE SEQUENCE (founder, later the same day): "the confetti success screen
// they see after purchasing the token should only show a create thesis
// button at the bottom, when pressed it extends the create thesis drawer and
// then at the end they have the option to extend a binary market around
// their said thesis." So the screen opens as the celebration alone with one
// button, Create Thesis; the drawer rises on that press; and the drawer's $
// square turns it to the market. Each of those is one movement (2026-12-24:
// "The transition needs to be seamless"): the drawer comes up from the foot of
// the screen over the buttons, and the celebration goes up ahead of it, growing
// smaller as it does (glide.ts).
//
// SEEDING THE MARKET (founder: "it is 100 dollars minimum to seed a market
// ... they can click seed market. And then it should be just like the buy
// screen with the sliding bar at the bottom to confirm. The users should get
// diamonds based on money they spend seeding a market just as if they were
// buying a token or stock."). The market's question is written from the
// thesis (its side and its target; a thesis with no target is asked for one
// there, since a market has to say what it is decided on: SeedMarket.tsx has
// his words), "Seed market" opens the buy screen in its
// seed mode (BuyKeypad: a $100 floor, "Slide to seed"), and a seed that goes
// through shows the diamonds it comes to (phoneTradeMath.seedDiamonds).
// ⚠️ Where the seed goes today: the thesis-market route that exists
// (/api/launchpad/[mint]/thesis-markets) runs on the PAPER ledger, so a seed
// is play money and the points engine records nothing for it. The founder's
// rules for the real thing are in the decisions register (the $100 seed is the
// first YES order on the book; the rake is 5%: Sigma 3%, author 1%, market
// creator 1%). The paper ledger takes that 5% from every buy already
// (lib/thesis/fee), and the order-book contracts carry it, but no route in the
// app places a real order yet. This screen is built to his flow;
// the seed is still marked PAPER because that is what happens. Told to him.
//
// ANY TOKEN takes a thesis and a market, wherever it launched (founder,
// 2026-12-24: "You can put a thesis market on any trade or any token on any
// chain we service"). Only a demo token's sample fill gets no composer: a
// sample is said to be a sample, in words.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { DotRipple, type RippleSpec } from "@/components/rewards/DotRipple";
import {
  AWARD_CSS,
  Confetti,
  PHONE_MARK,
  PHONE_RIPPLE,
  SPARKS,
  SPARK_PATH,
  reducedNow,
  reducedOnServer,
  subscribeReduced,
} from "@/components/rewards/SignupAward";
import { PRIMARY_CLASS } from "@/components/signin/tokens";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { inter } from "@/lib/fonts/inter";
import type { PromptAsset, PromptFill } from "@/lib/thesis/postTradePrompt";
import { cn } from "@/lib/utils";
import { glide } from "./glide";
import { usdFull } from "./phoneTokenMath";
import type { SeedPad } from "./SeedMarket";
import type { TargetPad } from "./TargetField";
import { ThesisDrawer } from "./ThesisDrawer";
import type { TokenTarget } from "./useTokenTarget";
import { targetCapText, targetUsdText, type TargetUnit } from "./targetPick";
import { priceTargetToCap, seedDiamonds } from "./phoneTradeMath";
import type { TradeDone as Done } from "./usePhoneTrade";
import t from "./phoneTrade.module.css";

/** The dotted grid behind the mark. The sign-up board sets its grid's centre
 *  below the mark; here the centre is the mark's own (founder, 2026-12-23:
 *  "make sure the dotted grid behind the sigma symbol is centered with the
 *  symbol itself"), and the grid fades the same distance above the mark as
 *  below it, so it reaches as far up as down (and, while the celebration
 *  stands alone, ends before the top of the screen). */
const GRID_REACH = 190;
const GRID_FADE = 70;
export const TRADE_RIPPLE: RippleSpec = {
  ...PHONE_RIPPLE,
  h: PHONE_RIPPLE.cy * 2,
  fadeTop: [PHONE_RIPPLE.cy - GRID_REACH, PHONE_RIPPLE.cy - GRID_REACH + GRID_FADE],
  fadeBottom: [PHONE_RIPPLE.cy + GRID_REACH - GRID_FADE, PHONE_RIPPLE.cy + GRID_REACH],
};

/** "A tiny slower": every animation of the celebration at this rate. */
export const SLOWER = 0.78;
const COUNT_MS = 2000;

export interface TradeDoneProps {
  done: Done;
  /** The token's name as the page titles it ("Monkey"). */
  title: string;
  /** The asset a thesis is posted about; null where there is none to post
   *  about (a demo token). */
  asset: PromptAsset | null;
  /** The token's art, for the bubble. */
  imageUrl: string | null;
  /** The key a market on it is filed under; null where it can have none. */
  marketMint: string | null;
  /** A perps fill, when the trade was one: its side, entry, size and leverage
   *  fill the sheet, and its take profit is the Exit. (The server re-reads all
   *  but the last by its order id; these only draw it before posting.) */
  perp?: PromptFill | null;
  /** A close on Perps: which way it was, whether all of it went, and what came
   *  back to the balance. A trade that is over takes no thesis, so `asset` is
   *  null with it and the screen has its one button. */
  closed?: { side: "long" | "short"; whole: boolean; backUsd: number } | null;
  /** The seed screen (the page's buy screen in its seed mode): given how to
   *  close it and what a slide does, it draws itself over this one. */
  seedPad?: SeedPad;
  /** Open as if this market had just been seeded: it was, on a thesis in the
   *  page's list (TokenTabs). In development, the page's `?tradeDone=seeded`
   *  too. */
  seededAs?: Seeded;
  /** The token's theses, as the page reads them: where a thesis whose answer
   *  was lost is looked for. */
  thesesFrom?: string | null;
  /** The token's price and market cap now: the chart a target is set on is
   *  drawn round them. No market cap: the target is read in dollars only. No
   *  price: there is no chart, and the target is typed. */
  priceNow?: number | null;
  capNow?: number | null;
  /** The target chart: the page's own chart screen with a line to slide.
   *  Given what the drawer asks, it draws itself over this screen (as the
   *  seed screen does). Left out, the target is typed. */
  targetPad?: TargetPad;
  /** Offer the target chart's "Auto sell" switch on a spot buy's target.
   *  Nothing is behind the switch yet (TargetChart.tsx's head), so the page
   *  gives this in development builds only. */
  autoSellPreview?: boolean;
  /** The levels the page keeps for this token (one of a kind), and where a
   *  new one of this trade's kind, or none, is handed to be kept
   *  (useTokenTargets). */
  savedTargets?: readonly TokenTarget[];
  onTarget?: (target: TokenTarget | null, kind: TokenTarget["kind"]) => void;
  /** Given for a perps trade, whose exit set on the chart is sent to stand on
   *  the trade itself: true once it does. Null takes it off. */
  onExit?: (priceUsd: number | null) => Promise<boolean>;
  /** The position's average entry after this trade, as a dollar price at
   *  today's price (the page works it out from the account's recorded trades
   *  and the trade just made: phoneTradeMath.entryAfterTrade). Null prints
   *  no "Avg. entry" line. A perp's entry is its fill's. */
  entryUsd?: number | null;
  /** Development only (the page's practice run): the trade was a practice
   *  one, so the thesis and the seed are too. Nothing is sent. */
  practice?: boolean;
  /** What it says of something that is no token, an NFT (diamonds/phone/
   *  Bought.tsx), and its buttons where that one takes no thesis. */
  words?: { heading: string; line: string };
  actions?: ReactNode;
  onClose: () => void;
}

/** A market that was just seeded. `paper` says the seed went to the paper
 *  ledger (play money): no money was spent, so it earns no diamonds. A
 *  real-money seed earns at the buy rate (founder, 2026-12-23: "The users
 *  should get diamonds based on money they spend seeding a market just as if
 *  they were buying a token or stock. If there is a transaction it gains
 *  diamonds"). */
export interface Seeded {
  usd: number;
  side: "YES" | "NO";
  paper: boolean;
  /** On a sample thesis: no market was opened at all. */
  sample?: boolean;
}

/** "+0" up to the amount, ease-out cubic. Reduced motion: at once. */
function Count({ to, reduced }: { to: number; reduced: boolean }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.max(0, Math.min(1, (now - t0) / COUNT_MS));
      setN(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{`+${(reduced ? to : n).toLocaleString("en-US")}`}</>;
}

export function TradeDone({
  done,
  title,
  asset,
  imageUrl,
  marketMint,
  perp = null,
  closed = null,
  seedPad,
  seededAs,
  thesesFrom = null,
  priceNow = null,
  capNow = null,
  targetPad,
  autoSellPreview = false,
  savedTargets,
  onTarget,
  onExit,
  entryUsd = null,
  practice = false,
  words,
  actions,
  onClose,
}: TradeDoneProps) {
  const reduced = useSyncExternalStore(
    subscribeReduced,
    reducedNow,
    reducedOnServer,
  );
  const root = useRef<HTMLDivElement | null>(null);

  const bought = done.side === "buy";
  const diamonds =
    !done.sample && done.diamonds != null && done.diamonds > 0
      ? done.diamonds
      : null;
  // The celebration first, with one button; the drawer on its press; and,
  // once a market is seeded, the celebration again for the seed.
  const [drawer, setDrawer] = useState(false);
  const [seeded, setSeeded] = useState<Seeded | null>(seededAs ?? null);
  // The celebration's animations, a little slower than the award's own; and
  // again when the seed's confetti starts.
  const celebrated = seeded !== null;
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || typeof node.getAnimations !== "function") return;
    for (const a of node.getAnimations({ subtree: true }))
      a.playbackRate = SLOWER;
  }, [celebrated]);
  const canThesis = !done.sample && asset !== null;
  const composing = canThesis && drawer && seeded === null;

  // THE TARGET is this screen's: set on the chart from either door (the
  // button under Create Thesis, or the drawer's own field), and kept by the
  // page. A level kept for another kind of trade is not this one's (a buy's
  // target is not where a seller would buy back).
  const kind: TokenTarget["kind"] = perp ? "exit" : bought ? "target" : "re-entry";
  const targetLabel = kind === "exit" ? "Exit" : kind === "target" ? "Target" : "Re-entry";
  const kept = savedTargets?.find((t) => t.kind === kind) ?? null;
  const [target, setTarget] = useState<number | null>(perp?.takeProfitUsd ?? kept?.priceUsd ?? null);
  // "Auto sell" as the chart's switch left it (a spot buy's target only:
  // there is something held to sell). Nothing acts on it yet.
  const [autoSell, setAutoSell] = useState(kept ? kept.autoSell : false);
  // The unit the target is typed and read in. A token's is its market cap
  // (founder, 2026-12-24: "the user can just type the market cap"), as on its
  // card; a stock's or a perp's is its price.
  const [unit, setUnit] = useState<TargetUnit>(asset?.assetClass === "MEME" ? "mc" : "usd");
  // The chart is open: which way the thesis points on it, and what it calls
  // the level.
  const [picking, setPicking] = useState<{ up: boolean; label: string } | null>(null);
  const chartable = targetPad !== undefined && priceNow != null && priceNow > 0;
  const inCap = chartable && capNow != null && capNow > 0 && unit === "mc";
  const offersAutoSell = autoSellPreview && kind === "target";
  const autoSold = offersAutoSell && autoSell && target != null;
  const targetCap = target != null ? priceTargetToCap(target, priceNow, capNow) : null;
  const targetText = target == null ? "" : inCap && targetCap != null ? targetCapText(targetCap) : targetUsdText(target);
  const keep = (price: number | null, auto: boolean) => {
    setTarget(price);
    setAutoSell(auto);
    onTarget?.(price != null ? { priceUsd: price, kind, autoSell: auto } : null, kind);
  };
  // Set on the chart: kept, or for a perps trade sent, and the chart stays up
  // until it stands.
  const [sendingExit, setSendingExit] = useState(false);
  const setOnChart = (price: number | null, auto: boolean) => {
    if (!onExit) {
      keep(price, auto);
      setPicking(null);
      return;
    }
    if (sendingExit) return;
    setSendingExit(true);
    void onExit(price).then((stands) => {
      setSendingExit(false);
      if (!stands) return;
      setTarget(price);
      setPicking(null);
    });
  };
  const seedGems = seeded !== null && !seeded.paper && !seeded.sample ? seedDiamonds(seeded.usd) : 0;
  const shown = seeded !== null ? (seedGems > 0 ? seedGems : null) : diamonds;

  const heading = words ? words.heading : seeded !== null
    ? seeded.sample
      ? "Sample market"
      : "Market seeded"
    : done.sample
    ? bought
      ? "Sample buy"
      : "Sample sell"
    : closed
      ? `You closed ${closed.whole ? "your" : "some of your"} ${title} ${closed.side}`
    : perp
      ? `You're ${perp.side === "LONG" ? "long" : "short"} ${title}`
      : `You ${bought ? "bought" : "sold"} ${title}`;
  const line = words ? words.line : seeded !== null
    ? seeded.sample
      ? "This is a sample thesis. No market was opened and nothing was charged."
      : seeded.paper
      ? `You seeded ${seeded.side} with ${usdFull(seeded.usd)} in paper (play money).`
      : `You seeded ${seeded.side} with ${usdFull(seeded.usd)}.`
    : done.sample
    ? `${title} is a demo token. Nothing was ${bought ? "bought" : "sold"} and nothing was charged.`
    : closed
      ? `${usdFull(closed.backUsd)} is back in your balance.`
    : perp
      ? `${usdFull(perp.sizeUsd)}${perp.leverage != null ? ` at ${perp.leverage}\u00d7` : ""}.`
      : done.usd > 0
      ? bought
        ? `${usdFull(done.usd)} of ${title} is in your wallet.`
        : `${usdFull(done.usd)} of ${title} sold.`
      : null;

  // With a composer under it the celebration stands smaller, so both fit.
  const heroW = composing ? 150 : 220;
  const heroH = composing ? 98 : 190;
  const mark = composing ? PHONE_MARK * 0.54 : PHONE_MARK;

  return (
    <div
      ref={root}
      className={cn(
        inter.className,
        "fixed inset-0 z-[160] isolate flex flex-col overflow-y-auto overflow-x-hidden bg-black text-white antialiased",
      )}
      role="dialog"
      aria-modal="true"
      aria-label={heading}
    >
      <style>{AWARD_CSS}</style>
      {(canThesis || actions) && seeded === null ? (
        <button
          type="button"
          aria-label="Close"
          inert={composing}
          onClick={onClose}
          className={cn(
            "absolute right-3 top-3 z-20 inline-flex h-10 w-10 items-center justify-center rounded-[12px] text-[#8b8b94]",
            composing && t.gone,
          )}
        >
          <X size={22} strokeWidth={2.2} aria-hidden />
        </button>
      ) : null}
      <main
        className={cn(
          "relative flex min-h-full flex-1 flex-col items-center",
          composing ? "" : "px-6 pt-[clamp(28px,12dvh,120px)]",
        )}
      >
        <div className="flex w-full max-w-[440px] flex-1 flex-col">
          <div
            className={cn(
              "flex flex-col items-center text-center",
              // Centred in what is left above the drawer: never pressed
              // against the top of the screen.
              composing && "flex-1 justify-center py-5",
            )}
          >
            <div
              className="relative flex flex-none items-center justify-center"
              style={{ width: heroW, height: heroH }}
            >
              <div
                aria-hidden="true"
                data-part="grid"
                className="pointer-events-none absolute left-1/2 -z-10"
                style={{
                  // The grid's centre on the mark's centre.
                  top: heroH / 2 - TRADE_RIPPLE.cy,
                  marginLeft: -TRADE_RIPPLE.w / 2,
                }}
              >
                <DotRipple
                  spec={TRADE_RIPPLE}
                  tint="green"
                  animate
                  className="aw-ripple"
                />
              </div>
              <span
                aria-hidden="true"
                data-part="halo"
                data-size={heroH + 80}
                className="absolute -inset-10"
                style={{
                  background:
                    "radial-gradient(closest-side, rgba(0,212,243,0.14), rgba(0,212,243,0) 72%)",
                }}
              />
              <span aria-hidden="true" className="absolute inset-0">
                {SPARKS.map(([dx, dy], k) => (
                  <span
                    key={k}
                    className="aw-pt absolute left-1/2 top-1/2 -ml-[7px] -mt-[7px] opacity-0"
                    style={{
                      transform: `translate(${dx}px, ${dy}px) scale(1)`,
                    }}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      className="block"
                    >
                      <path d={SPARK_PATH} fill="#ffffff" fillOpacity="0.92" />
                    </svg>
                  </span>
                ))}
              </span>
              <span
                role="img"
                aria-label="Sigma"
                data-part="mark"
                data-size={mark}
                className="aw-gem relative flex items-center justify-center"
                style={{ filter: "drop-shadow(0 0 16px rgba(0,212,243,0.32))" }}
              >
                <SigmaMark size={mark} title="" />
              </span>
            </div>

            <div className="aw-fade flex flex-col items-center">
              {shown !== null ? (
                <>
                  <div
                    aria-hidden="true"
                    data-part="amount"
                    data-size={composing ? 40 : 56}
                    className={cn(
                      "aw-amt flex items-center justify-center gap-[0.16em] font-extrabold leading-none tracking-[-0.02em] tabular-nums text-[#4ade80]",
                      composing
                        ? "mt-[6px] text-[40px]"
                        : "mt-[14px] text-[56px]",
                    )}
                    style={{
                      textShadow:
                        "0 0 18px rgba(74,222,128,0.55), 0 0 38px rgba(74,222,128,0.32), 0 0 70px rgba(74,222,128,0.18)",
                    }}
                  >
                    <Count key={seeded ? "seed" : "trade"} to={shown} reduced={reduced} />
                    {/* The app's green diamond after the number, in the
                        number's own green and glow, as tall as its digits
                        (founder, 2026-12-23: "add a green diamond icon after
                        the number of diamonds.. same look and font"). */}
                    <span
                      className="inline-flex flex-none"
                      style={{
                        filter:
                          "drop-shadow(0 0 9px rgba(74,222,128,0.55)) drop-shadow(0 0 22px rgba(74,222,128,0.32))",
                      }}
                    >
                      <DiamondGlyph size={composing ? 33 : 46} glow={false} />
                    </span>
                  </div>
                  <span className="sr-only">{`Plus ${shown.toLocaleString("en-US")} diamond points`}</span>
                  <div
                    data-part="points"
                    data-size={composing ? 11 : 13}
                    className={cn(
                      "font-bold uppercase leading-[normal] tracking-[0.14em] text-[#c4c4cc]",
                      composing
                        ? "mt-[4px] text-[11px]"
                        : "mt-[10px] text-[13px]",
                    )}
                  >
                    Diamond pts
                  </div>
                </>
              ) : null}
              <h1
                data-part="heading"
                data-size={composing ? 20 : 26}
                className={cn(
                  "text-balance font-bold leading-[1.2] tracking-[-0.015em] text-white",
                  composing ? "mt-[9px] text-[20px]" : "mt-[26px] text-[26px]",
                )}
              >
                {heading}
              </h1>
              {line ? (
                <p
                  data-part="line"
                  data-size={composing ? 14 : 16}
                  className={cn(
                    "max-w-[320px] text-balance font-normal text-[#c4c4cc]",
                    composing
                      ? "mt-[4px] text-[14px] leading-5"
                      : "mt-[10px] text-[16px] leading-6",
                  )}
                >
                  {line}
                </p>
              ) : null}
            </div>
          </div>

          <div
            className={cn(
              "relative z-10 mt-auto",
              composing
                ? ""
                : "pb-[calc(12px+env(safe-area-inset-bottom))] pt-3",
            )}
          >
            {canThesis && seeded === null ? (
              // The celebration's two buttons. The drawer rises on the first,
              // over them both; the second is the other door to the target
              // chart, for a target (and its auto sell) with no thesis written.
              <div
                inert={composing}
                className={cn(
                  "flex flex-col gap-3 px-3 pb-5",
                  composing &&
                    cn(t.gone, "absolute bottom-[calc(12px+env(safe-area-inset-bottom))] left-1/2 w-[min(440px,calc(100vw-48px))] -translate-x-1/2"),
                )}
              >
                <button
                  type="button"
                  className={PRIMARY_CLASS}
                  onClick={() => glide(root.current, () => setDrawer(true))}
                >
                  Create Thesis
                </button>
                {chartable ? (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={target != null ? `${targetLabel}: ${targetText}${inCap ? " market cap" : ""}. Change it on the chart.` : `Set the ${targetLabel.toLowerCase()} on the chart`}
                    className={SECOND_CLASS}
                    onClick={() => setPicking({ up: perp ? perp.side === "LONG" : bought, label: targetLabel })}
                  >
                    {target != null ? (
                      <>
                        <span className="font-semibold text-[#8b938b]">{targetLabel}</span>
                        <span className="tabular-nums">{targetText}</span>
                        {autoSold ? <span className="text-[12px] font-bold uppercase tracking-[0.04em] text-[#4ade80]">Auto sell</span> : null}
                      </>
                    ) : (
                      `Set ${targetLabel.toLowerCase()}`
                    )}
                  </button>
                ) : null}
              </div>
            ) : (
              <div className={cn("px-3 pb-5", actions && "flex flex-col gap-3")}>
                {actions ?? (
                  <button
                    type="button"
                    className={PRIMARY_CLASS}
                    onClick={onClose}
                  >
                    Done
                  </button>
                )}
              </div>
            )}
            {composing && asset ? (
              <ThesisDrawer
                asset={asset}
                bought={bought}
                usd={done.usd}
                perp={perp}
                imageUrl={imageUrl}
                marketMint={marketMint}
                thesesFrom={thesesFrom}
                seedPad={seedPad}
                priceNow={priceNow}
                capNow={capNow}
                target={target}
                autoSold={autoSold}
                unit={unit}
                onUnit={setUnit}
                chartable={chartable}
                onTarget={(price) => keep(price, autoSell)}
                onPickTarget={(up, label) => setPicking({ up, label })}
                entryPrice={entryUsd}
                practice={practice}
                turn={(change) => glide(root.current, change)}
                onSeeded={setSeeded}
                onClose={onClose}
              />
            ) : null}
          </div>
        </div>
      </main>

      {/* Again for the seed: a market opened is its own win. */}
      {!done.sample && !seeded?.sample ? <Confetti key={seeded ? "seed" : "trade"} /> : null}

      {/* The target chart, over everything here: opened from either door. */}
      {picking && targetPad && priceNow != null && priceNow > 0
        ? targetPad({
            label: picking.label,
            unit: inCap ? "mc" : "usd",
            priceNow,
            capNow,
            up: picking.up,
            target,
            entry: perp ? perp.entryUsd : entryUsd,
            autoSell: offersAutoSell ? autoSell : undefined,
            blocked: sendingExit ? "Setting\u2026" : null,
            onSet: setOnChart,
            onClear: () => setOnChart(null, false),
            onClose: () => setPicking(null),
          })
        : null}
    </div>
  );
}

/** The celebration's second button: the first one's size, at rest. */
export const SECOND_CLASS =
  "flex h-14 w-full items-center justify-center gap-2 rounded-[18px] border border-white/[0.12] bg-white/[0.06] text-[17px] font-bold text-white transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";
