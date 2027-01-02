// Spot orders: every figure the system is tuned by, in one place. Pure.
// scripts/verify-orders.ts pins the ones that are money or safety.

import { DEFAULT_SLIPPAGE_BPS } from "@/lib/trading/slippage";

// ── Size ──

/** The most one order may be, in dollars. The trade ticket's own ceiling
 *  (phoneTradeMath.ts MAX_ORDER_USD); the gate pins that the two agree. */
export const MAX_ORDER_USD = 15_000;

/** The least an order in dollars may be, and any trade in the app (founder,
 *  2026-12-29). All of what is held can be sold however little it is worth: such an
 *  order is a share, and not so many dollars. */
export const MIN_ORDER_USD = 2;

/** The largest level the order's column can keep: twelve whole digits. */
export const MAX_LEVEL_USD = 1e11;

/** The smallest level worth keeping: under this a float cannot tell two
 *  levels apart from the price. */
export const MIN_LEVEL_USD = 1e-12;

// ── How long ──

/** A limit order that is given no end date ends by itself after this long
 *  (founder, 2026-12-24: limit orders end after a while; the number is theirs
 *  to change). A take profit and a stop loss are given none: a stop that ended
 *  quietly would leave a position open that its owner believes is looked
 *  after. */
export const LIMIT_ORDER_LASTS_MS = 30 * 24 * 60 * 60_000;

// ── The take profit and the stop a limit buy carries ──

/** Gains in percent on the buy's own level, kept to the hundredth. A take
 *  profit is a gain, however small; the largest is ten thousand times over. */
export const MIN_TAKE_PROFIT_PCT = 0.01;
export const MAX_TAKE_PROFIT_PCT = 1_000_000;
/** A stop is a loss, and never all of it: at -100% there is no price. */
export const MIN_STOP_LOSS_PCT = -99.99;
export const MAX_STOP_LOSS_PCT = -0.01;

// ── Slippage ──

/** What every order may slip by: the app's one default, never a second copy.
 *  Sigma sets it, and no request may name another (founder, 2026-12-24). It is
 *  written on each order as it is placed, so a change here is for the orders
 *  placed after it. */
export const ORDER_SLIPPAGE_BPS = DEFAULT_SLIPPAGE_BPS;

// ── The network fee that is kept back ──

/** What a wallet must hold beside a limit buy's own dollars, in its chain's
 *  coin, where the operator has not said otherwise (server/switches.ts reads
 *  the two settings, and a deployment that pays its users' fees sets them to 0).
 *  What the ticket's own MAX leaves behind; the gate pins that the two agree. */
export const FEE_KEPT_BACK = { solana: 0.01, robinhood: 0.001 } as const;
/** ... and beside a sell, which spends none of the coin but the fee itself: this
 *  part of it. */
export const SELL_FEE_PART = 0.1;
/** What the trade of one limit buy may cost its owner's wallet beside what it pays: the
 *  network fee, and on Solana what the two accounts must hold that a first buy of a coin
 *  opens (0.0036), and what a wallet has to keep (0.0009). So much is set aside for each of
 *  them as it is placed, or the trades of the first would leave the last without. (On a day
 *  when the network asks for many times its usual price they still may.) */
export const EACH_TRADE = { solana: 0.005, robinhood: 0.0001 } as const;
/** How far a wallet may fall short of what an order needs, as a part of it,
 *  and still be taken to have it. The page works its dollars out at the coin's
 *  rate as it read it, and the server at its own. */
export const MONEY_SLACK = 0.02;

// ── Dollars, and the chain's own coin ──

/** An order is in dollars, and a launch is paid for in its chain's coin. Where the
 *  wallet has too little of that, it is made of its owner's dollars as the order is
 *  placed (dollars.ts). That takes a while, in which the coin's rate moves: such an
 *  order is taken though its coin has lost this much of its worth by then. (It pays
 *  what is there for it.) */
export const SWAPPED_SLACK = 0.1;
/** ... with no more than so many swaps. (One, nearly always.) */
export const SWAPS_PER_ORDER = 3;
/** ... and it is placed no later than this after its owner asked for it. No swap is on
 *  its way for longer either: what one takes out of a wallet has left it by then. */
export const SWAP_FOR_MS = 5 * 60_000;
/** What has just come in may not be shown yet by a node that is a little behind: it
 *  is asked again this often, for this long. */
export const SWAP_SHOWN_WITHIN_MS = 12_000;
export const SWAP_LOOK_EVERY_MS = 2_000;
/** A wallet may have been read this long before the time that its chain gives the
 *  reading: what has moved there since may not be in it. */
export const SHOWN_AFTER_MS = 3_000;
/** A page begins a swap this soon after it was told of it, or not at all. So one that
 *  the app has never heard of by then never was, and never will be. */
export const SWAP_BEGINS_WITHIN_MS = 30_000;
export const SWAP_NEVER_AFTER_MS = 60_000;
/** What came of a swap: the app says so by then, or nobody can tell yet. */
export const SWAP_TOLD_WITHIN_MS = 15_000;
/** An order that needs what another brings waits for it this long: longer than it takes
 *  until one that nobody has heard of never was. */
export const SWAP_WAITED_FOR_MS = 2 * 60_000;
/** What was swapped for an order that was not placed after all waits this long for its
 *  owner to try once more. Then it goes back into dollars, as what an order leaves does
 *  (book.ts). */
export const SWAPPED_WAITS_MS = 2 * 60_000;
/** ... where it is worth this much: that is a trade like any other. */
export const BACK_FROM_USD = MIN_ORDER_USD;
/** What cannot go back just now is looked at again after this long, so many times; then
 *  the next page, or the next change, sets it off. */
export const BACK_AGAIN_MS = 2 * 60_000;
export const BACK_AGAINS = 3;
/** Of the orders that are over, so many are booked at a time. */
export const BOOKED_AT_ONCE = 50;
/** ... and a page tells of so many swaps. */
export const SWAPS_AT_ONCE = 20;

// ── How many ──

/** Live orders one account may hold: a working set, not an archive. What is
 *  counted is what is live: a limit buy counts once while it waits, and the
 *  exits it carries count from when it has filled. (They are written with its
 *  fill whatever the count is then: a cap never costs anybody their stop.) */
export const MAX_LIVE_ORDERS_PER_USER = 50;
/** Limit orders one account may have on one asset: one to a chart (founder,
 *  2026-12-24). THE ONE NUMBER TO RAISE where a screen has room for more. A
 *  limit buy and a limit sell share it. One counts from when it is placed until
 *  it has ended, and a limit buy that has filled until what it bought is sold
 *  or it is put away (exits.ts `isHeld`). The asset's own take profit and stop
 *  are not counted here: there is one of each (types.ts `ONE_PER_ASSET`).
 *  BEFORE IT IS RAISED, one thing is to be settled: a limit sell and the asset's
 *  own take profit, slid on in the same instant beside a limit buy that has a
 *  plan of its own, are each handed their count of the same rest (service.ts
 *  `beginFill`). So they are where one follows the other by seconds, the first
 *  one's sale is not known of, and the wallet is read from a node that does not
 *  show it yet. While there is one, no limit sell can stand beside such a buy. */
export const MAX_LIMIT_ORDERS_PER_ASSET: number = 1;
/** A filled buy that is found to have been sold (a page sold it by hand and never
 *  said so) gives its place up, but not before this long after its fill: a node
 *  that is a little behind does not show what has just been bought. */
export const SOLD_BY_HAND_AFTER_MS = 2 * 60_000;

// ── Placing ──

/** How long the app waits for the answer to a placement (client.ts). The server
 *  writes none later than this after it was sent, however long it was on its
 *  way: its owner has been told that nobody answered, and may have set another
 *  since, which this one would take the place of. */
export const PLACE_ANSWER_WITHIN_MS = 30_000;

// ── Watching ──

/** A price read longer ago than this is not a price: the order is not
 *  judged against it. */
export const MAX_PRICE_AGE_MS = 90_000;
/** A reading stamped this far ahead of the clock is taken as now; further
 *  ahead than this it is refused. */
export const MAX_CLOCK_SKEW_MS = 5_000;

/** A level must be seen reached TWICE before an order is ready: the second
 *  sighting at least this long after the first ... */
export const CONFIRM_AFTER_MS = 10_000;
/** ... and for a STOCK at least this long: its price is one market feed's, each
 *  answer of which is kept a minute, so two sightings a minute apart are two
 *  separate answers whichever processes asked for them. The same for a launch
 *  whose dollar rate only one source has given so far, and once. */
export const STOCK_CONFIRM_AFTER_MS = 60_000;
/** ... and no longer after it than this. An older first sighting is too old
 *  to confirm anything and the count starts again. */
export const CONFIRM_WITHIN_MS = 180_000;

/** How far a stock's count of shares to the token must have moved since its
 *  order was placed for that to be a SPLIT: by a fifth, either way. The
 *  smallest split there is in practice, five for four, moves it by a quarter.
 *  A dividend that the token keeps moves it by a percent or so, and an order
 *  stands for a year at most. */
export const SPLIT_FROM = 1.2;

/** How far back past its level the price must go before a ready order goes
 *  back to waiting, as a share of the level. Without a band a price sitting
 *  on the level would flip the order on every look. */
export const REARM_BAND_FRACTION = 0.01;

/** A ready order stays ready at least this long before it can go back to
 *  waiting, and only on a reading taken after that. So a price crossing a
 *  level back and forth makes an order ready about once a minute at the most,
 *  not on every look. */
export const REARM_AFTER_MS = 60_000;

/** How many times one order may become ready. A backstop against an order's
 *  history growing without end: with the minute above this is most of a day
 *  of a price crossing one level without its owner acting. After it the order
 *  stays ready until its owner fills or cancels it. */
export const MAX_TRIGGERS_PER_ORDER = 1_000;

/** The bell rings every time an order becomes ready, except inside this long
 *  of its last ring. With this executor the bell IS the stop: a second, real
 *  fall four minutes after a first touch must ring too. */
export const RENOTIFY_AFTER_MS = 60_000;

/** How often the watcher looks, inside one run of its minute job. */
export const SWEEP_EVERY_MS = 15_000;
/** ... give or take this much, by chance: the looks keep no fixed beat. */
export const SWEEP_JITTER_MS = 3_000;
/** How long one run of the minute job keeps looking before it ends. */
export const SWEEP_RUN_MS = 50_000;
/** Room kept at the end of the minute job's time limit: enough to give the
 *  lease back and answer before the platform ends the function, and some for
 *  a look that runs longer than the ones before it. */
export const SWEEP_MARGIN_MS = 5_000;
/** How many orders a look reads at a time. */
export const SWEEP_PAGE = 1_000;
/** The most orders ONE look goes through, and the longest it goes on judging
 *  them. A look that reaches either says so (`capped`), and the next one goes
 *  on from where it stopped: past them orders are looked at less often, and
 *  never the same ones left out. */
export const SWEEP_MAX_ORDERS = 20_000;
export const JUDGE_BUDGET_MS = 30_000;
/** ... and the least time it has for judging once a page's prices are read. */
export const JUDGE_LEAST_MS = 3_000;
/** Of how many stocks others are asked at the same time (ports.ts `StockWitness`), and
 *  how long they have to say. */
export const STOCKS_ASKED_AT_ONCE = 8;
export const STOCK_ASKED_FOR_MS = 3_000;
/** ... and for how long a look begins to ask, once it has read the prices: nobody's next
 *  look waits for them. */
export const STOCKS_ASKED_FOR_MS = 9_000;

/** What a screen may tell the owner about how often an order is looked at. */
export const CHECK_EVERY_SECONDS = SWEEP_EVERY_MS / 1000;

/** An order whose last fresh price is older than this is not being watched
 *  right now, whatever its status says. A screen says so. (It is sent the
 *  price's time to the minute, so it says so up to a minute sooner.) */
export const WATCH_STALE_AFTER_MS = 3 * 60_000;

/** The watcher counts as running only while it has finished a look this
 *  recently. The switch says that it may run; this says that it does. */
export const WATCHER_SILENT_AFTER_MS = 3 * 60_000;

// ── Filling ──

/** How long the browser has to report a slide's outcome before the server
 *  stops waiting for it and goes looking for the trade itself. */
export const FILL_CLAIM_TTL_MS = 5 * 60_000;
/** A trade that is there and that nobody can judge (of a size nobody could
 *  read, or a list too long to be gone through) ends its order as unconfirmed
 *  after this long: another look says nothing more. */
export const FILL_UNKNOWN_CAP_MS = 60 * 60_000;
/** ... but a stock buy that is on its way settles by itself, and is waited for:
 *  "not bought", said of one that lands an hour later, would be untrue. */
export const FILL_SETTLING_CAP_MS = 24 * 60 * 60_000;
/** A REPORTED trade this much older than the slide that claims it is not that
 *  slide's trade. Generous, because the slide is stamped by the app's clock
 *  and the trade by its chain's, and a test cluster's clock can trail by many
 *  seconds; a real fill thrown out as "too old" would put its order up for a
 *  second slide. */
export const FILL_EVIDENCE_SKEW_MS = 120_000;
/** A trade the server FINDS BY ITSELF (nothing reported) must be this close
 *  to the slide or after it. Tight, because here nobody named the trade: a
 *  trade the owner made by hand a minute before sliding must not be taken for
 *  the slide's. */
export const FILL_DISCOVER_SKEW_MS = 15_000;
/** A slide that has sent twice names the later one. Robinhood's chain takes what it
 *  is sent within 12 seconds or not at all, so the one before is there by then, or
 *  this soon after. What its owner trades by hand later than that is none of the
 *  slide's. */
export const FILL_OTHER_WITHIN_MS = 15_000;

/** How often the server searches for the trade of a slide nobody has named
 *  one for. Each search reads the owner's recent trades from the chain. */
export const FILL_DISCOVER_EVERY_MS = 30_000;
/** How often a trade the browser NAMED is looked up again. One look-up is
 *  cheap, but every open page and every look may ask for it. */
export const FILL_CHECK_EVERY_MS = 10_000;
/** Searches one account may cause in a minute, per process. Past it a search
 *  answers "could not be read", which concludes nothing; a slide that needs
 *  one waits for the next minute. This is room for a stop that the chain turns
 *  down every five seconds in a fall, and is slid again each time. Its slide
 *  costs two (one when it says that it sent nothing, one before the next), a
 *  third where its partner was slid on as well, and two more at the most beside
 *  a limit buy that has a plan of its own: for the buy, or for its two exits. */
export const SEARCHES_PER_MINUTE = 60;
/** Slides one account may have in flight at once. Counted, not locked: slides
 *  made in the same instant can pass it together. It bounds what an account
 *  can make the server look up, and so do the two figures around it. */
export const MAX_SLIDES_IN_FLIGHT = 5;
/** How long one look may go on looking for proofs once every order has been
 *  judged. What is left waits for the next look, the longest-waiting first:
 *  nobody's stop is judged late because of somebody else's slides. */
export const SETTLE_BUDGET_MS = 8_000;
/** Room kept at the end of a look for a proof already being looked for. */
export const SETTLE_ROOM_MS = 10_000;
/** Proofs one account may have looked for in one look. */
export const SETTLES_PER_ACCOUNT = 3;
/** The longest any other slide is waited for, from when it began, whatever is
 *  said of it meanwhile. It is this long for one whose source does not answer
 *  at all: nothing has been learned yet, and the first look after it is back
 *  has the answer. */
export const FILL_LONGEST_MS = 6 * 60 * 60_000;
/** For how long after a slide that left no proved trade the NEXT slide is
 *  preceded by one more search for that earlier one's trade. Well within what
 *  the search on Robinhood reaches back (evidenceEvm.ts). */
export const PRIOR_SLIDE_SEARCH_MS = 6 * 60 * 60_000;
/** ... and for how long the next slide also WAITS when that search cannot
 *  tell. Past this it goes ahead, with any warning still on the order. */
export const PRIOR_SLIDE_WAIT_MS = 30 * 60_000;
/** Within those six hours the watcher looks for that trade by itself, the longer
 *  after the slide the less often, and never less often than this: so it is
 *  found within half an hour of the chain answering again. */
export const LOOK_AGAIN_MOST_MS = 30 * 60_000;
/** The last of those looks is due this long before the six hours are over: room
 *  for the watcher to come round to it. */
export const LAST_LOOK_BEFORE_MS = 2 * 60_000;
/** How long after a slide was over its own trade can still be seen to be
 *  made. A launch's trade is handed to the chain and lands when it lands: on
 *  Robinhood the app gives it two minutes, and one on Solana lives for less. A
 *  stock buy is written down before its owner is asked to sign, so its record
 *  is from before the slide's end, or two clocks disagree by a little. What an
 *  owner trades by hand after that is not taken for the slide's. */
export const FILL_LANDING_MS = { launch: 150_000, stock: 15_000 } as const;
/** ... and how much later than that one that did land may still turn up: a
 *  node can be behind. When a trade "may have been sent" and has no name, this
 *  is when its order is let go. Longer would find nothing: a trade made later
 *  is not the slide's. */
export const FILL_SHOWN_WITHIN_MS = 60_000;
/** A trade the browser NAMED did not land when its source, which answers, has
 *  still not shown it this long after it was named. A launch's is on its way to
 *  its chain as it is named, so it is waited for as one without a name is: ten
 *  minutes of it kept a stop whose sale a busy chain had dropped from a second
 *  try, while the price went on falling. A stock buy's own record may hear of
 *  its transaction well after its browser does. */
export const FILL_EVIDENCE_WINDOW_MS = { launch: FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS, stock: 10 * 60_000 } as const;
/** A buy the server found by itself fits an order when it spent between these
 *  shares of the order's dollars. A buy spends what it is told to: only the
 *  coin's rate can have moved since. */
export const FOUND_BUY_MIN_RATIO = 0.8;
export const FOUND_BUY_MAX_RATIO = 1.25;
/** ... a dollar-sized sell, when it brought in between these: the price slips
 *  under a sale, and a long way on a small curve ... */
export const FOUND_TRADE_MIN_RATIO = 0.5;
export const FOUND_TRADE_MAX_RATIO = 1.5;
/** ... and a share-sized sell when the share sold is within this part of the
 *  order's own share, and never further off than this many percentage points:
 *  for an order to sell a tenth, between 7.5% and 12.5%. (Fifteen points
 *  alone let a sale of a thousandth pass for a tenth.) */
export const FOUND_TRADE_SHARE_PART = 0.25;
export const FOUND_TRADE_SHARE_POINTS = 15;
/** ... and a sell of so many TOKENS (what one buy brought in) when it sold as many,
 *  give or take this part of them ... */
export const FOUND_COUNT_WITHIN = 0.1;
/** ... or when it sold everything that was held and that was less. This part of a
 *  holding is all of it. */
export const FOUND_TRADE_ALL_OF_IT = 0.995;
/** Two orders fit a trade equally well when how far off they are, as a part
 *  of their size, comes to the same number of these steps. Wide enough that an
 *  order's own trade is at no step at all, whatever the coin's rate has moved
 *  by since: then no other order can ever look the better owner of it. */
export const SAME_FIT_STEP = 0.1;
/** ... and of these smaller ones for an order whose tokens the server counted
 *  out. Its own trade sold just as many, or all there were where that is as good
 *  as the same (`FOUND_TRADE_ALL_OF_IT`): at no step either. (All there were, and
 *  that was less: at one.) Two stops of about one size, slid on in the same fall,
 *  are told apart by it: a sale of 0.28 is not the one that was to sell 0.27. */
export const SAME_COUNT_STEP = 0.02;
/** Two counts of a token that are no further apart than this, as a part of them, are
 *  one and the same: only how a number is kept can lie between them. */
export const SAME_TOKENS = 1e-6;
/** What a launch's token may keep of a transfer at the most, as a part of it:
 *  the contracts' own cap, which evidenceMatch.check.ts holds against this, and
 *  a hair for rounding. Of such a token less reaches the venue than was sold. */
export const TRANSFER_CUT_MOST = 0.0301;
/** ... and how many of them a slide that was over BEFORE the trade was made
 *  has to fit it better by, to be given it before one that was not. Such a
 *  slide's own trade may still land after it (`FILL_LANDING_MS`), and that is
 *  the less likely of the two. */
export const OVER_FIT_STEPS = 2;

// ── Rate limits (per account) ──

export const ORDER_LIMITS = {
  /** One order may be asked for several times: again once its money has been swapped,
   *  and until a node shows that (dollars.ts). */
  place: { max: 60, windowMs: 10 * 60_000 },
  cancel: { max: 120, windowMs: 60_000 },
  /** Asking the watcher to look now, from an open page. */
  check: { max: 30, windowMs: 60_000 },
  /** A slide. Generous, because a slide refused with the price a hair off its
   *  level counts too, and the one that matters may be the seventh. What a
   *  slide costs is bounded elsewhere (SEARCHES_PER_MINUTE,
   *  MAX_SLIDES_IN_FLIGHT). */
  fill: { max: 30, windowMs: 60_000 },
  /** Saying what became of a slide. Counted apart from the slides, and
   *  roomier: a report carries the one thing that lets the trade be found, and
   *  the browser sends it again when the first send fails. */
  report: { max: 60, windowMs: 60_000 },
  list: { max: 240, windowMs: 60_000 },
  /** What a page asks, and hands in, for orders that fill by themselves. A list
   *  that is signed takes two for each wallet, and a page that is not answered
   *  leaves it after a few minutes (permit/browser.ts). */
  permission: { max: 45, windowMs: 60_000 },
  /** What of the chain's coin goes back into dollars, and that it has: two for each
   *  swap. And what is set aside of it, and what is gone: four for each trade by hand. */
  back: { max: 120, windowMs: 60_000 },
} as const;

/** The longest a request may run (`maxDuration` of the routes). What it writes
 *  is dated from when it BEGAN, and may be written as much as this later. */
export const REQUEST_RUNS_MS = 60_000;

/** How often a run that finds another holding the lease asks again, for as
 *  long as its own minute allows. (A run started a little early or late would
 *  otherwise throw its whole minute away.) */
export const SWEEP_LEASE_RETRY_MS = 2_000;
/** ... and for no longer than this, so that a look still has its time after
 *  the wait. The run before ends within seconds of this one's start, and one
 *  that was cut off holding the lease is past its end within fifteen. */
export const SWEEP_LEASE_WAIT_MS = 30_000;
/** Live nudges of the bell sent at the same time, and how long one may take. */
export const NUDGES_AT_ONCE = 20;
export const NUDGE_FOR_MS = 2_000;

/** The lease the sweep holds so that two runs never overlap. */
export const SWEEP_LEASE_NAME = "spot-orders-sweep";
export const SWEEP_LEASE_TTL_MS = 75_000;
/** The row that says when the watcher last FINISHED a look. */
export const SWEEP_LOOKED_NAME = "spot-orders-looked";

// ── Filling by itself (off unless its own switch says so) ──

/** A limit order and a take profit trade at their own price, or worse by this
 *  at the most, on the WHOLE trade: Sigma's fee and what the trade itself moves
 *  the price by are inside it. One that cannot be had at that waits. */
export const OWN_PRICE_WITHIN_BPS = 300;
/** ... and the fewest tokens that a buy's list at Privy lets it take are those that
 *  its dollars buy at this: a little looser, so that no trade is lost to a rounding.
 *  (And with room for its chain's coin to fall: `PERMIT_COIN_FALL`.) */
export const PERMIT_PRICE_WITHIN_BPS = 500;
/** A stop sells at the price there is: it takes what the market gives at that
 *  moment less this, and more on each next try, so that it gets out. */
export const STOP_STEPS_BPS = [500, 1000, 1500, 2000] as const;
/** After this many trades of one readiness that were sent and did not go
 *  through, the owner is told ... */
export const TELL_AFTER_TRIES = 5;
/** ... and after this many it is theirs to slide: a trade that the chain has
 *  turned down so often is not one more try away. */
export const HAND_BACK_AFTER_TRIES = 20;
/** How long until the next try after one that did not go through: at once at
 *  first, and never longer apart than this. */
export const NEXT_TRY_MOST_MS = 60_000;
/** ... and after one that could not be made because something did not answer: this
 *  long, and longer the longer that goes on, up to the second. */
export const LATER_MS = 25_000;
export const LATER_MOST_MS = 5 * 60_000;
/** An order whose price is there and that cannot be had at it (it is too large
 *  for what is on offer) goes on waiting for that; its owner is told that the
 *  price was reached, once, after this long. */
export const TELL_AFTER_MS = 5 * 60_000;

/** How long a permission lasts that has no end date of its own: a take
 *  profit's and a stop's. It is renewed as its owner comes by, with nothing
 *  asked of them ... */
export const PERMIT_LASTS_MS = 90 * 24 * 60 * 60_000;
/** ... once it is this much shorter than it could be. */
export const PERMIT_RENEW_AFTER_MS = 15 * 24 * 60 * 60_000;
/** A buy may spend what was set aside for it in its chain's coin, and that buys fewer
 *  tokens once the coin has fallen. Its list lets it take as few as it gets when the
 *  coin is down to one part in this many of what it was: from there on it is its
 *  owner's to slide. That room is also what the list itself leaves open on the price:
 *  Sigma's own trades keep to the order's, and the list alone would let half as much
 *  again be paid for the same tokens. */
export const PERMIT_COIN_FALL = 1.5;
/** The longest a list may be, as it is sent. Privy take 128 KB of program
 *  descriptions on one, beside whatever else it says; here all of it together stays
 *  under that. */
export const PERMIT_MOST_BYTES = 125_000;
/** Nothing is begun on a permission that ends within this. */
export const PERMIT_ENDS_MARGIN_MS = 3 * 60_000;
/** How long a list that its owner's browser is asked to sign can be sent on. An
 *  answer of Privy's that was lost holds up the next one for as long. */
export const PERMIT_ASK_MS = 2 * 60_000;

/** The most Sigma's own trade may take to be made, on Robinhood: its deadline.
 *  (On Solana a transaction keeps for about a minute by itself.) */
export const HAND_DEADLINE_S = 60;
/** How many wallets' orders are traded at the same time, and how long one look goes
 *  on with them. */
export const HANDS_AT_ONCE = 24;
export const HAND_BUDGET_MS = 25_000;
/** ... and the least time one needs, before the end of that: to price it, try it
 *  out, have it signed, write its name down and send it. None is begun with less. */
export const HAND_ONE_NEEDS_MS = 12_000;
/** How long a trade that was sent is watched for, where nothing else waits. What is
 *  not seen by then is found by the look after. */
export const HAND_WATCH_MS = 6_000;
/** Of two orders that are of different kinds (`COMES`, hand/decide.ts), the one that
 *  comes first does so ahead of this many that its account has before the other. */
export const HAND_KIND_COMES_BY = 4;
