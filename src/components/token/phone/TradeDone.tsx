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
// THE THESIS STEP is the desktop's Create Thesis (thesis/CreateThesisModal.tsx),
// part for part and in its order, in a plain sheet of black glass at the foot
// of the screen. Founder, on the first composer built here: "No that is way
// off. Go and see / reference how we do it on the desktop. I need it to be
// simple and look like the rest of the flow for the mobile app." and
// "Simple, black gradient glass blur and dark".
//   the text      the trader's own words. No default, no placeholder.
//   the bubble    the token's bubble (thesis/ThesisBubble.tsx), as the modal
//                 draws it and as the timeline will.
//   Long / Short  neither is picked until the trader picks one (the modal's
//                 own rule).
//   Avg. entry    greyed, above the bubble's top left: the entry price and
//                 the market cap it stands for. A perp's too.
//   Target        optional (a perp's "Exit", a sale's "Re-entry"). It is NOT
//                 typed: a tap on it opens the token's chart and the target
//                 is slid to on it (TargetChart.tsx has the founder's words:
//                 a typed 3 for three billion "is a problem"). It is read in
//                 dollars or as a market cap: the small arrows beside the
//                 unit switch it (founder, 2026-12-23: "I should be able to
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
//                 Only an asset with no price today has its target typed, in
//                 dollars: there is no chart to set it on.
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
//                 own line still says a seed was paper.) A thesis already
//                 written and ready is posted with it. EVERY thesis has
//                 the square, a stock's and a perp's too (founder,
//                 2026-12-23: "You should always be able to add a market to
//                 any thesis"; his 2026-12-07 list, item 1: "Anyone can
//                 click a blue add-market icon on any thesis"). It is BLUE
//                 here, as that list draws it and as the timeline's own icon
//                 is until a market is live (ThesisBubble's ThesisMarketIcon).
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
// thesis"). An earlier draft of this sheet drew three tiles (Entry, Leverage,
// Side) in their place; he sent it back: "check and see how the perps thesis
// looked. And get those correct".
//   Skip          closes the screen. Nothing is posted.
// ⚠️ A thesis and a market are two records with no link between them today
// (lib/thesis/types.ts: "Attaching a market is a later pass"). Told to him.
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
// THE SEQUENCE (founder, later the same day): "the confetti success screen
// they see after purchasing the token should only show a create thesis
// button at the bottom, when pressed it extends the create thesis drawer and
// then at the end they have the option to extend a binary market around
// their said thesis." So the screen opens as the celebration alone with one
// button, Create Thesis; the drawer rises on that press; and the drawer's $
// square turns it to the market.
//
// SEEDING THE MARKET (founder: "it is 100 dollars minimum to seed a market
// ... they can click seed market. And then it should be just like the buy
// screen with the sliding bar at the bottom to confirm. The users should get
// diamonds based on money they spend seeding a market just as if they were
// buying a token or stock."). The market's question is written from the
// thesis (its side and its target), "Seed market" opens the buy screen in its
// seed mode (BuyKeypad: a $100 floor, "Slide to seed"), and a seed that goes
// through shows the diamonds it comes to (phoneTradeMath.seedDiamonds).
// ⚠️ Where the seed goes today: the thesis-market route that exists
// (/api/launchpad/[mint]/thesis-markets) runs on the PAPER ledger, so a seed
// is play money, no rake is taken and the points engine records nothing for
// it. His rules for the real thing are in the decisions register (the $100
// seed is the first YES order on the book; the rake is 5%: Sigma 3%, author
// 1%, market creator 1%), and the order-book contracts carry them, but no
// route in the app places that order yet. This screen is built to his flow;
// the seed is still marked PAPER because that is what happens. Told to him.
//
// A token Create Thesis cannot find (one that did not launch on Sigma and is
// not a stock) gets no composer, and a demo token's sample fill gets none: a
// sample is said to be a sample, in words.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, ChartSpline, ChevronLeft, ChevronsUpDown, X } from "lucide-react";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { PostCardData } from "@/components/post/PostCard";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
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
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import { FitWidth, ThesisAssetBubble } from "@/components/thesis/ThesisBubble";
import { thesisMarketsEndpoint } from "@/components/thesis/useThesisMarkets";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { inter } from "@/lib/fonts/inter";
import { MAX_TARGET_USD, fmtUsd, parseUsdInput } from "@/lib/thesis/math";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import type { CreateThesisBody, ThesisFill, ThesisStance } from "@/lib/thesis/types";
import { apiErrorMessage, toast, type ApiErrorBody } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { usdCompact, usdFull } from "./phoneTokenMath";
import { SlideBar } from "./SlideBar";
import { SlideToConfirm } from "./SlideToConfirm";
import type { TargetAsk } from "./TargetChart";
import type { TokenTarget } from "./useTokenTarget";
import { targetCapText, targetUsdText } from "./targetPick";
import {
  CLOSES_DEFAULT_DAYS,
  CLOSES_MAX_DAYS,
  CLOSES_MIN_DAYS,
  CLOSES_WEEKS,
  closesWords,
  priceTargetToCap,
  saleProfit,
  seedDiamonds,
} from "./phoneTradeMath";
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
const TRADE_RIPPLE: RippleSpec = {
  ...PHONE_RIPPLE,
  h: PHONE_RIPPLE.cy * 2,
  fadeTop: [PHONE_RIPPLE.cy - GRID_REACH, PHONE_RIPPLE.cy - GRID_REACH + GRID_FADE],
  fadeBottom: [PHONE_RIPPLE.cy + GRID_REACH - GRID_FADE, PHONE_RIPPLE.cy + GRID_REACH],
};

/** "A tiny slower": every animation of the celebration at this rate. */
const SLOWER = 0.78;
const COUNT_MS = 2000;
const MAX_TEXT = 280;
/** The codes of POST /api/theses that come without a sentence of their own
 *  (Create Thesis's own table). */
const ERROR_COPY: Record<string, string> = {
  UNAUTHORIZED: "Sign in to post a thesis.",
  RATE_LIMITED: "You're posting quickly. Try again in a moment.",
};
const POST_FAILED = "The thesis was not posted. Try again.";

export interface TradeDoneProps {
  done: Done;
  /** The token's name as the page titles it ("Monkey"). */
  title: string;
  /** The asset a thesis is posted about; null where there is none to post
   *  about (a token that did not launch on Sigma and is not a stock). */
  asset: PromptAsset | null;
  /** The token's art, for the bubble. */
  imageUrl: string | null;
  /** The mint whose market composer "Add market" posts to; null where the
   *  token has none (anything but a Sigma launch). */
  marketMint: string | null;
  /** A perps fill, when the trade was one: its side, entry and size fill the
   *  sheet, with the position's leverage. */
  perp?: PerpTrade | null;
  /** The seed screen (the page's buy screen in its seed mode): given how to
   *  close it and what a slide does, it draws itself over this one. */
  seedPad?: (p: { onClose: () => void; confirm: (usd: number) => Promise<boolean> }) => ReactNode;
  /** Development only (the page's `?tradeDone=seeded`): open as if this
   *  market had just been seeded. */
  seededPreview?: Seeded;
  /** The token's price and market cap now: the chart a target is set on is
   *  drawn round them. No market cap: the target is read in dollars only. No
   *  price: there is no chart, and the target is typed. */
  priceNow?: number | null;
  capNow?: number | null;
  /** The target chart: the page's own chart screen with a line to slide.
   *  Given what the drawer asks, it draws itself over this screen (as the
   *  seed screen does). Left out, the target is typed. */
  targetPad?: (ask: TargetAsk) => ReactNode;
  /** Offer the target chart's "Auto sell" switch on a spot buy's target.
   *  Nothing is behind the switch yet (TargetChart.tsx's head), so the page
   *  gives this in development builds only. */
  autoSellPreview?: boolean;
  /** The levels the page keeps for this token (one of a kind), and where a
   *  new one of this trade's kind, or none, is handed to be kept
   *  (useTokenTargets). */
  savedTargets?: readonly TokenTarget[];
  onTarget?: (target: TokenTarget | null, kind: TokenTarget["kind"]) => void;
  /** The position's average entry after this trade, as a dollar price at
   *  today's price (the page works it out from the account's recorded trades
   *  and the trade just made: phoneTradeMath.entryAfterTrade). Null prints
   *  no "Avg. entry" line. A perp's entry is its fill's. */
  entryUsd?: number | null;
  /** Development only (the page's practice run): the trade was a practice
   *  one, so the thesis and the seed are too. Nothing is sent. */
  practice?: boolean;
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
}

/** A perps trade as the sheet draws it. The fill is the shape Create Thesis
 *  takes from the perps ticket (the server re-reads price, size, side and
 *  leverage by order id; these only draw the sheet before posting). */
export interface PerpTrade {
  fill: ThesisFill;
  leverage: number | null;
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

/** The created post as the feed's "sigma:post-created" listener takes it,
 *  with the list fields defaulted the way Create Thesis defaults them. */
function toFeedPost(raw: PostCardData): PostCardData {
  return {
    ...raw,
    media: raw.media ?? [],
    counts: raw.counts ?? { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
    viewer: raw.viewer ?? {
      liked: false,
      bookmarked: false,
      reposted: false,
      reactionEmoji: null,
    },
    reactions: raw.reactions ?? [],
  };
}

export function TradeDone({
  done,
  title,
  asset,
  imageUrl,
  marketMint,
  perp = null,
  seedPad,
  seededPreview,
  priceNow = null,
  capNow = null,
  targetPad,
  autoSellPreview = false,
  savedTargets,
  onTarget,
  entryUsd = null,
  practice = false,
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
  const [seeded, setSeeded] = useState<Seeded | null>(seededPreview ?? null);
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
  const [target, setTarget] = useState<number | null>(kept ? kept.priceUsd : null);
  // "Auto sell" as the chart's switch left it (a spot buy's target only:
  // there is something held to sell). Nothing acts on it yet.
  const [autoSell, setAutoSell] = useState(kept ? kept.autoSell : false);
  // The unit the target is read in: dollars, or the token's market cap.
  const [unit, setUnit] = useState<"usd" | "mc">("usd");
  // The chart is open, and which way the thesis points on it.
  const [picking, setPicking] = useState<{ up: boolean } | null>(null);
  const chartable = targetPad !== undefined && priceNow != null && priceNow > 0;
  const inCap = chartable && capNow != null && capNow > 0 && unit === "mc";
  const offersAutoSell = autoSellPreview && kind === "target";
  const autoSold = offersAutoSell && autoSell && target != null;
  const targetCap = target != null ? priceTargetToCap(target, priceNow, capNow) : null;
  const targetText = target == null ? "" : inCap && targetCap != null ? targetCapText(targetCap) : targetUsdText(target);
  const keep = (price: number | null, auto: boolean) => {
    setTarget(price);
    setAutoSell(price != null && auto);
    onTarget?.(price != null ? { priceUsd: price, kind, autoSell: auto } : null, kind);
  };
  const seedGems = seeded !== null && !seeded.paper ? seedDiamonds(seeded.usd) : 0;
  const shown = seeded !== null ? (seedGems > 0 ? seedGems : null) : diamonds;

  const heading = seeded !== null
    ? "Market seeded"
    : done.sample
    ? bought
      ? "Sample buy"
      : "Sample sell"
    : perp
      ? `You're ${perp.fill.side === "LONG" ? "long" : "short"} ${title}`
      : `You ${bought ? "bought" : "sold"} ${title}`;
  const line = seeded !== null
    ? seeded.paper
      ? `You seeded ${seeded.side} with ${usdFull(seeded.usd)} in paper (play money).`
      : `You seeded ${seeded.side} with ${usdFull(seeded.usd)}.`
    : done.sample
    ? `${title} is a demo token. Nothing was ${bought ? "bought" : "sold"} and nothing was charged.`
    : perp
      ? `${usdFull(perp.fill.sizeUsd)}${perp.leverage != null ? ` at ${perp.leverage}\u00d7` : ""}.`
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
      {canThesis && !composing && seeded === null ? (
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute right-3 top-3 z-20 inline-flex h-10 w-10 items-center justify-center rounded-[12px] text-[#8b8b94]"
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
                className={cn(
                  "text-balance font-bold leading-[1.2] tracking-[-0.015em] text-white",
                  composing ? "mt-[9px] text-[20px]" : "mt-[26px] text-[26px]",
                )}
              >
                {heading}
              </h1>
              {line ? (
                <p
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
            {composing && asset ? (
              <ThesisSheet
                asset={asset}
                bought={bought}
                usd={done.usd}
                perp={perp}
                imageUrl={imageUrl}
                marketMint={marketMint}
                seedPad={seedPad}
                priceNow={priceNow}
                capNow={capNow}
                target={target}
                autoSold={autoSold}
                unit={unit}
                onUnit={setUnit}
                chartable={chartable}
                onPickTarget={(up) => setPicking({ up })}
                entryPrice={entryUsd}
                practice={practice}
                onSeeded={setSeeded}
                onClose={onClose}
              />
            ) : canThesis && seeded === null ? (
              // The celebration's two buttons. The drawer rises on the first;
              // the second is the other door to the target chart, for a
              // target (and its auto sell) with no thesis written.
              <div className="flex flex-col gap-3 px-3 pb-5">
                <button
                  type="button"
                  className={PRIMARY_CLASS}
                  onClick={() => setDrawer(true)}
                >
                  Create Thesis
                </button>
                {chartable ? (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={target != null ? `${targetLabel}: ${targetText}${inCap ? " market cap" : ""}. Change it on the chart.` : `Set the ${targetLabel.toLowerCase()} on the chart`}
                    className={SECOND_CLASS}
                    onClick={() => setPicking({ up: perp ? perp.fill.side === "LONG" : bought })}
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
              <div className="px-3 pb-5">
                <button
                  type="button"
                  className={PRIMARY_CLASS}
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Again for the seed: a market opened is its own win. */}
      {!done.sample ? <Confetti key={seeded ? "seed" : "trade"} /> : null}

      {/* The target chart, over everything here: opened from either door. */}
      {picking && targetPad && priceNow != null && priceNow > 0
        ? targetPad({
            label: targetLabel,
            unit: inCap ? "mc" : "usd",
            priceNow,
            capNow,
            up: picking.up,
            target,
            entry: perp ? perp.fill.entryUsd : entryUsd,
            autoSell: offersAutoSell ? autoSell : undefined,
            onSet: (price, auto) => {
              keep(price, auto);
              setPicking(null);
            },
            onClear: () => {
              keep(null, false);
              setPicking(null);
            },
            onClose: () => setPicking(null),
          })
        : null}
    </div>
  );
}

/** The desktop modal's parts, with its sizes and type, on black glass: each
 *  field is a pane of the same glass (a faint white wash and a hairline)
 *  where the modal's are solid. */
const PANE = "border border-white/[0.09] bg-white/[0.045]";
/** The celebration's second button: the first one's size, at rest. */
const SECOND_CLASS =
  "flex h-14 w-full items-center justify-center gap-2 rounded-[18px] border border-white/[0.12] bg-white/[0.06] text-[17px] font-bold text-white transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";
const FIELD = `box-border flex h-11 min-w-0 flex-1 items-center gap-[10px] rounded-[10px] px-3 ${PANE}`;
const SQUARE = "box-border inline-flex h-11 w-11 flex-none items-center justify-center rounded-[10px] border p-0";
const GO =
  "box-border inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-[10px] border-0 px-4 text-[15px] font-extrabold leading-5 tracking-[-0.025em]";
const CHIP =
  "box-border inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] px-3 text-[13px] font-extrabold uppercase leading-4 tracking-[0.025em]";
const LABEL = "flex-none text-[13px] font-semibold leading-[18px] text-[#8b938b]";
function ThesisSheet({
  asset,
  bought,
  usd,
  perp,
  imageUrl,
  marketMint,
  seedPad,
  priceNow,
  capNow,
  entryPrice,
  target,
  autoSold,
  unit,
  onUnit,
  chartable,
  onPickTarget,
  practice,
  onSeeded,
  onClose,
}: {
  asset: PromptAsset;
  bought: boolean;
  /** The trade's dollars, for the bubble's Position (a sale's Exit). */
  usd: number;
  perp: PerpTrade | null;
  imageUrl: string | null;
  marketMint: string | null;
  seedPad?: (p: { onClose: () => void; confirm: (usd: number) => Promise<boolean> }) => ReactNode;
  priceNow: number | null;
  capNow: number | null;
  entryPrice: number | null;
  /** The target as it stands (a price): the screen's own, set on the chart
   *  by either door. */
  target: number | null;
  /** "Auto sell" is on for it. */
  autoSold: boolean;
  unit: "usd" | "mc";
  onUnit: (unit: "usd" | "mc") => void;
  /** There is a chart to set the target on. Otherwise it is typed here. */
  chartable: boolean;
  /** Open that chart. `up` says the thesis points up. */
  onPickTarget: (up: boolean) => void;
  practice: boolean;
  /** A market was seeded. */
  onSeeded: (seeded: Seeded) => void;
  onClose: () => void;
}) {
  const rewards = useDiamondRewards();
  const [view, setView] = useState<"thesis" | "market">("thesis");
  const [text, setText] = useState("");
  // THE TRADE FILLS THE SHEET (founder, 2026-12-23: "these are supposed to
  // auto populate based on what your trade was"). A perp's side is its
  // fill's and is not a choice here; a buy is Bullish and a sell Bearish,
  // and the trader may still turn that round.
  const [stance, setStance] = useState<ThesisStance>(perp ? perp.fill.side : bought ? "LONG" : "SHORT");
  // The target is the screen's, set on the token's chart (TargetChart). Only
  // an asset with no chart to set it on has it typed here, in dollars.
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  // The thesis went out: a retry after a failed market opens only the market.
  const posted = useRef(false);
  const postRef = useRef<HTMLDivElement | null>(null);

  // The market's own fields (the token page's composer).
  const [question, setQuestion] = useState("");
  const [side, setSide] = useState<"YES" | "NO">("YES");
  // The question is written from the thesis until the trader rewrites it.
  const [rewritten, setRewritten] = useState(false);
  const [days, setDays] = useState<number>(CLOSES_DEFAULT_DAYS);
  const [seedOpen, setSeedOpen] = useState(false);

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
  // A market cap is read against today's price and market cap (the two
  // targets stand in that ratio). Every asset has both, a perp included.
  const canCap = chartable && capNow != null && capNow > 0;
  const inCap = canCap && unit === "mc";
  const typedText = typed.trim();
  const typedUsd = !chartable && typedText !== "" ? parseUsdInput(typedText) : null;
  const typedBad = !chartable && typedText !== "" && (typedUsd == null || typedUsd > MAX_TARGET_USD);
  const priceUsd = chartable ? target : typedUsd != null && typedUsd <= MAX_TARGET_USD ? typedUsd : null;
  /** The market cap the target stands for. */
  const targetCap = priceUsd != null ? priceTargetToCap(priceUsd, priceNow, capNow) : null;
  const targetText = priceUsd == null ? "" : inCap && targetCap != null ? targetCapText(targetCap) : targetUsdText(priceUsd);
  const thesisReady = body.length > 0 && body.length <= MAX_TEXT && !typedBad;

  // The position's average entry, and the market cap that price stands for
  // (today's cap, in the entry's ratio to today's price). A spot position's
  // comes from the page: the account's recorded trades with this one counted
  // (lib/portfolio/positionEntry; a launch's is in today's dollars, see
  // there). A perp's is its fill's price: the venue keeps a perp position's
  // own average, and nothing on the phone reads that yet.
  const entryUsd = perp ? perp.fill.entryUsd : entryPrice;
  const entryCap = entryUsd != null && entryUsd > 0 ? priceTargetToCap(entryUsd, priceNow, capNow) : null;
  const entryLine =
    entryUsd != null && entryUsd > 0
      ? `Avg. entry: ${fmtUsd(entryUsd)}${entryCap != null ? ` · ${usdCompact(entryCap, 1)} MC` : ""}`
      : null;
  const questionOk = question.trim().length >= 15;

  /** POST /api/theses. True when the thesis is on the feed. */
  async function postThesis(): Promise<boolean> {
    if (posted.current) return true;
    if (practice) {
      // A practice run sends nothing: the screens only.
      posted.current = true;
      toast("Posted");
      return true;
    }
    const payload: CreateThesisBody = {
      text: body,
      asset: { assetClass: asset.assetClass, key: asset.key },
      stance,
      // The route keeps one price for a thesis (its "Target"); a perp's Exit
      // and a sale's Re-entry are that price.
      targetPriceUsd: priceUsd,
      fill: perp ? { venue: perp.fill.venue, oid: perp.fill.oid } : null,
    };
    let res: Response;
    try {
      res = await fetch("/api/theses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // No answer either way: saying "not posted" would be a guess.
      toast("No reply from Sigma, so it is not known whether the thesis was posted.");
      return false;
    }
    const data = (await res.json().catch(() => null)) as
      | (ApiErrorBody & { post?: PostCardData | null; diamonds?: unknown })
      | null;
    if (!res.ok) {
      toast(apiErrorMessage(data, ERROR_COPY, POST_FAILED));
      return false;
    }
    posted.current = true;
    const post = data?.post?.id ? toFeedPost(data.post) : null;
    const earned = typeof data?.diamonds === "number" && Number.isFinite(data.diamonds) ? data.diamonds : 0;
    const from = postRef.current?.getBoundingClientRect() ?? null;
    // The server's own figure for the post: recorded points, so the counter
    // may move for it (D10).
    if (from && earned > 0) rewards?.rewardFromHeart({ heartRect: from, amount: earned, glyph: "none" });
    if (post) window.dispatchEvent(new CustomEvent<PostCardData>("sigma:post-created", { detail: post }));
    toast("Posted");
    return true;
  }

  async function send() {
    if (busy || !thesisReady) return;
    setBusy(true);
    const ok = await postThesis();
    setBusy(false);
    if (ok) onClose();
  }

  /** A binary market around the thesis, in the app's own words for one:
   *  with a target, whether the asset gets there by the close; without one,
   *  whether it trades the thesis's way. */
  function writtenQuestion(closesIn: number): string {
    const name = asset.ticker.trim() || asset.name.trim();
    const words = closesWords(closesIn);
    if (priceUsd == null) return `Will ${name} trade ${stance === "SHORT" ? "lower" : "higher"} in ${words}?`;
    // The side of today's price the target is on says "above" or "below";
    // with no price today, the stance does.
    const below = priceNow != null && priceNow > 0 ? priceUsd < priceNow : stance === "SHORT";
    return inCap && targetCap != null
      ? `Will ${name} trade ${below ? "below" : "above"} a ${targetCapText(targetCap)} market cap in ${words}?`
      : `Will ${name} trade ${below ? "below" : "above"} ${targetUsdText(priceUsd)} in ${words}?`;
  }

  function openMarket() {
    if (!marketMint) return;
    if (!rewritten) setQuestion(writtenQuestion(days));
    setView("market");
  }

  function pickDays(next: number) {
    setDays(next);
    if (!rewritten) setQuestion(writtenQuestion(next));
  }

  /** Seed the market with `usd` dollars (the seed screen's slide). True when
   *  it is open. */
  async function seed(usd: number): Promise<boolean> {
    if (busy || !questionOk || !marketMint) return false;
    setBusy(true);
    try {
      // A thesis already written goes out with its market.
      if (thesisReady && !(await postThesis())) return false;
      if (practice) {
        // A practice run sends nothing, and shows the seed as a real-money
        // one reads: the dollars and the diamonds they come to.
        onSeeded({ usd, side, paper: false });
        return true;
      }
      let res: Response;
      try {
        res = await fetch(thesisMarketsEndpoint(marketMint), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ question: question.trim(), side, stakeUsdc: usd, closesInHours: days * 24 }),
        });
      } catch {
        toast("Couldn't reach Sigma. Try again.");
        return false;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        toast(
          res.status === 401
            ? "Sign in to post a thesis market."
            : res.status === 429
              ? "Slow down. Try again in a moment."
              : err.error === "VALIDATION"
                ? "A question needs 15 to 200 characters."
                : "Couldn't open the market. Try again."
        );
        return false;
      }
      // The route is the paper ledger's (see the header): the screen says so.
      onSeeded({ usd, side, paper: true });
      return true;
    } finally {
      setBusy(false);
    }
  }

  if (view === "market") {
    return (
      <>
      <section className={t.glass} style={{ animation: "none" }} aria-label="Post a thesis market">
        <div className={t.glassHandle} aria-hidden="true" />
        <div className="flex h-12 items-center gap-2">
          <button
            type="button"
            aria-label="Back to the thesis"
            onClick={() => setView("thesis")}
            className="-ml-1.5 inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#c9d1c9]"
          >
            <ChevronLeft size={20} strokeWidth={2.4} aria-hidden />
          </button>
          <h2 className="m-0 text-[15px] font-extrabold leading-5 tracking-[-0.025em] text-white">Post a thesis market</h2>
        </div>
        <textarea
          value={question}
          onChange={(e) => {
            setQuestion(e.target.value);
            setRewritten(true);
          }}
          maxLength={200}
          rows={2}
          aria-label="The yes or no question"
          className={cn(
            "box-border block w-full resize-none rounded-[10px] px-3 py-2 text-[16px] font-medium leading-[22px] text-white outline-none",
            PANE
          )}
        />
        <div className="mt-3 flex items-center gap-3">
          <span className={cn(LABEL, "w-[68px]")}>Your side</span>
          <div className="grid flex-1 grid-cols-2 gap-3">
            {(["YES", "NO"] as const).map((sd) => (
              <button
                key={sd}
                type="button"
                aria-pressed={side === sd}
                onClick={() => setSide(sd)}
                className={cn(
                  CHIP,
                  side === sd
                    ? sd === "YES"
                      ? "border-0 bg-[#4ade80] text-[#052e16]"
                      : "border-0 bg-[#fb7185] text-[#4c0519]"
                    : cn(PANE, "text-[#8b938b]")
                )}
              >
                {sd}
              </button>
            ))}
          </div>
        </div>
        {/* How long the market stays open: a bar, from 24 hours to 30 days
            (founder, 2026-12-23: "you should have a sliding bar to pick
            between 24 hours and 30 days"), drawn as the desktop perps
            ticket's margin slider is, with the time frame in the box beside
            it where that slider has its percent (his word: "Bring that look
            to this mobile layout"). The marks stand at one, two and three
            weeks. The question's words follow it. */}
        <div className="mt-3 flex items-center gap-3">
          <span className={cn(LABEL, "w-[68px]")}>Closes</span>
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_88px] gap-2">
            <SlideBar
              label="Closes in"
              count={CLOSES_MAX_DAYS - CLOSES_MIN_DAYS + 1}
              index={days - CLOSES_MIN_DAYS}
              onChange={(i) => pickDays(i + CLOSES_MIN_DAYS)}
              valueText={closesWords(days)}
              ticks={CLOSES_WEEKS.map((week) => week - CLOSES_MIN_DAYS)}
            />
            <div className={cn(PANE, "box-border flex h-11 min-w-0 items-center justify-end gap-1 rounded-[10px] px-3")} aria-hidden="true">
              <span className="text-[15px] font-bold leading-5 tabular-nums text-white">{closesWords(days).split(" ")[0]}</span>
              <span className="text-[13px] font-bold leading-5 text-[#8b938b]">{closesWords(days).split(" ")[1]}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 pt-4">
          <button
            type="button"
            aria-disabled={!questionOk || busy || undefined}
            aria-haspopup="dialog"
            onClick={() => {
              if (questionOk && !busy) setSeedOpen(true);
            }}
            className={cn(GO, questionOk && !busy ? "bg-[#22c55e] text-black" : "bg-white/[0.08] text-[#8b938b]")}
          >
            Seed market
          </button>
        </div>
      </section>
      {/* The seed screen stands outside the glass: the glass's blur would
          otherwise hold a full-screen sheet inside the drawer. */}
      {seedOpen && seedPad ? seedPad({ onClose: () => setSeedOpen(false), confirm: seed }) : null}
      </>
    );
  }

  return (
    <>
    <section className={t.glass} style={{ animationDelay: "0s" }} aria-label="Create Thesis">
      <div className={t.glassHandle} aria-hidden="true" />
      <div className="flex h-12 items-center justify-between">
        <h2 className="m-0 text-[15px] font-extrabold leading-5 tracking-[-0.025em] text-white">Create Thesis</h2>
        <button type="button" onClick={onClose} className="-mr-1.5 inline-flex h-8 items-center px-2 text-[14px] font-semibold text-[#8b938b]">
          Skip
        </button>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <textarea
            aria-label="Thesis"
            rows={3}
            maxLength={MAX_TEXT}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="box-border block min-h-[76px] w-full resize-none break-words border-0 bg-transparent p-0 text-[17px] font-medium leading-[25.5px] text-white outline-none"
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
            entry (a dash where no entry is on record: it is never guessed). */}
        <div className={t.glassBubble}>
          <FitWidth base={598}>
            <ThesisAssetBubble
              name={asset.name}
              ticker={asset.ticker}
              imageUrl={imageUrl ?? asset.imageUrl}
              chain={asset.chain as DexChain | null}
              positionLabel={sold ? "Exit" : undefined}
              positionUsd={perp ? perp.fill.sizeUsd : usd > 0 ? usd : null}
              profitUsd={perp ? 0 : sold ? saleProfit(usd, entryUsd, priceNow) : usd > 0 ? 0 : null}
            />
          </FitWidth>
        </div>

        {/* The direction. From a perp trade it is the trade's own: LONG or
            SHORT, the other greyed out, the leverage as read-only text beside
            the side's word. A buy or a sell is Bullish or Bearish, never Long
            or Short, and may be turned round. */}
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
                {perp ? (st === "LONG" ? "Long" : "Short") : st === "LONG" ? "Bullish" : "Bearish"}
                {perp && on && perp.leverage != null ? (
                  <span className="font-bold tabular-nums tracking-normal">{`${perp.leverage}\u00d7`}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* The target (a perp's Exit, a sale's Re-entry). It is not typed: a
            tap opens the token's chart and the target is slid to on it
            (founder, 2026-12-23: "click on the target bubble and a modal with
            a chart pops up and you slide your thumb ... because if someone
            misspells the market cap and puts 3$ instead of 3 billion that is
            a problem"). The small arrows still switch the unit it is read
            in. */}
        <div className="flex items-center gap-3">
          <div className={FIELD}>
            {chartable ? (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={
                  priceUsd != null
                    ? `${targetLabel}: ${targetText}${inCap ? " market cap" : ""}. Change it on the chart.`
                    : `Set the ${targetLabel.toLowerCase()} on the chart`
                }
                onClick={() => onPickTarget(stance === "LONG")}
                className="flex h-full min-w-0 flex-1 items-center gap-[10px] border-0 bg-transparent p-0 text-left [-webkit-tap-highlight-color:transparent]"
              >
                <span className={LABEL}>{targetLabel}</span>
                {autoSold && priceUsd != null ? (
                  <span className="flex-none text-[11px] font-bold uppercase leading-4 tracking-[0.04em] text-[#4ade80]">Auto sell</span>
                ) : null}
                {priceUsd != null ? (
                  <span className="min-w-0 flex-1 truncate text-right text-[16px] font-bold leading-5 tabular-nums text-white">{targetText}</span>
                ) : (
                  <span className="flex min-w-0 flex-1 justify-end text-[#8b938b]">
                    <ChartSpline size={17} strokeWidth={2.2} aria-hidden />
                  </span>
                )}
              </button>
            ) : (
              // No price today, so no chart to set it on: typed, in dollars.
              <label className="flex h-full min-w-0 flex-1 items-center gap-[10px]">
                <span className={LABEL}>{targetLabel}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={targetLabel}
                  aria-invalid={typedBad}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value.replace(/[^0-9.,]/g, ""))}
                  className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[16px] font-bold leading-5 tabular-nums text-white outline-none"
                />
              </label>
            )}
            {canCap ? (
              // The token page's own small arrows (beside its market cap).
              <button
                type="button"
                onClick={() => onUnit(inCap ? "usd" : "mc")}
                aria-label={`${targetLabel} ${inCap ? "as market cap. Switch to dollars." : "in dollars. Switch to market cap."}`}
                className="-mr-1.5 inline-flex h-9 flex-none items-center gap-[3px] rounded-[6px] border-0 bg-transparent px-1.5 text-[#8b938b] [-webkit-tap-highlight-color:transparent]"
              >
                <span className={LABEL}>{inCap ? "MC" : "USD"}</span>
                <ChevronsUpDown size={13} strokeWidth={2.4} aria-hidden />
              </button>
            ) : (
              <span className={LABEL}>USD</span>
            )}
          </div>
        </div>
      </div>

      {/* The footer: the slide that posts, and the market square. The slide is
          the buy screen's own (founder, 2026-12-23: "make the post thesis
          button a normal slide to post button just like the slide to buy"):
          it waits, grey, until there is a thesis to post, as the buy bar
          waits for an amount. */}
      <div className="flex items-center gap-3 pt-4">
        <div ref={postRef} className="min-w-0 flex-1">
          <SlideToConfirm
            label={busy ? "Posting…" : body.length === 0 ? "Write your thesis" : typedBad ? "Check the target" : "Slide to post"}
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
            // As tall as the slide beside it, with the slide's corners. Blue:
            // no market is attached yet (ThesisMarketIcon's own blue).
            className={cn(SQUARE, "h-14 w-14 rounded-[14px] border-[#3e6693] bg-[#1c262c] text-[#60a5fa]")}
          >
            <HollowDollarIcon size={30} />
          </button>
        ) : null}
      </div>
    </section>
    </>
  );
}
