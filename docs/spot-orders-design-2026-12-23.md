# Spot orders: limit orders and take profit / stop loss

2026-12-23, brought up to date 2026-12-25. Status: **built, not switched on, and one step short of what was asked: an order here tells its owner, it does not yet fill by itself** (sections 2 and 8). No database change has been applied, nothing is deployed, and no screen offers an order on a real token yet.

This note is the design of everything behind the two new buttons on the phone's chart (a clock for a limit order, TP/SL for take profit and stop loss). The screens themselves belong to the phone token page; this is the server, the watcher, and the browser module the screens call.

The code is `src/lib/orders` and `src/app/api/orders`. The gate that pins its rules is `npm run verify:orders`.

## 1. What was asked

The founder, 2026-12-23: two small buttons on the phone's chart. A clock, for a limit order set straight from the chart by someone who holds the asset or does not: to buy more of it, or to sell a little as it rises. And a target, for a take profit and a stop loss. On everything in the app that has a chart: a stock, a meme, another coin, an NFT's token.

And on 2026-12-24, of a limit order that still wanted a slide when its price was reached: it is to be automatic, set once and then left alone. One slide, when the order is placed; from then on the system holds it and makes the trade if the price gets there. With it, the same day:

- the network fee and the slippage are set for the owner, and a limit order ends by itself after a while;
- a limit order can carry its own take profit and stop loss, so that once it fills the trade goes on as it was planned;
- each plan sells only its own tokens. What a limit order bought is for its own take profit and stop, the chart's own pair is for the open trade, and both can stand at once;
- one limit order per chart on the phone (more on a desktop, perhaps);
- a confirmation when an order fills;
- and, of every trade in the app, no text that leaves its owner wondering whether it was made. It was made or it was not.

Before this work, nothing in the app could keep or fill such an order for a spot asset: no table, no route, no watcher, and no way for Sigma to trade for a user who is not there.

## 2. What an order is here

An order is **a level in dollars, kept on the account, for one asset named by its chain and its address.** Never by ticker: two tokens can share one.

The server watches the asset's price. When the level is reached, the order becomes **ready**, the owner is told in the bell, and **one slide fills it**: a market trade through the same engine the ticket uses, for the order's size, with Sigma's slippage limit, signed in the owner's browser by the owner's wallet.

Two things follow. The second is sent as a field with every list, placement and look (`system.fillsWhileAway`), so that a screen can say it; the first is for the screens' own words:

1. **It is a watched price that prepares a trade, not a resting order at an exact price.** A bonding curve and a pool have no order book to rest an order in. The fill is at the market when the owner slides.
2. **Nothing trades while the owner is away.** Nothing in this work holds a key that can sign for a user. Who signs when the owner is away is the founder's decision (section 8). Until it is made, a stop loss here tells the owner; it does not sell for a sleeping owner.

**So this is everything but the last step of what was asked.** Keeping the orders, watching the price, deciding when a level is really reached, telling the owner, making sure one order is never two trades and proving a fill are the same whoever signs, and they are what is built. The step that is missing is the signature, and it is missing because it is a decision about custody, not a piece of code left out.

What of the 2026-12-24 words is here and what is not:

| Asked for | Here |
|---|---|
| The system makes the trade by itself | Not yet: section 8 |
| The trade is held | Yes, by count. An order is taken only where the wallet has the money for it and for the network fee, beside what its other orders wait to spend (section 5) |
| Gas and slippage are set for the owner | Yes. Both are Sigma's to set, and no request can name either |
| A take profit and a stop loss inside a limit order | Yes. They begin the moment the buy's fill is written: see below |
| An end date | Yes. A limit order that is given none lasts thirty days. A take profit and a stop loss last until they are cancelled |
| One limit order per chart | Yes, a buy or a sell. It is one number on the server, to be raised if a desktop is to show more |
| An order can be changed | Yes, in one step: the old one stands until the new one is in. A limit buy can become a limit sell the same way (section 5) |
| A filled limit buy is a small trade of its own | Yes. It keeps what it bought, for how much and at what price, sells only that, and gives its place on the chart back once that is sold |
| A confirmation when it fills | The browser module tells a screen, once, of every order that has just filled, with the size and the price it filled at (section 13) |
| A trade is made or it is not, and nothing says "maybe" | Yes. While the server is finding out, the screen says "Buying…" or "Selling…"; then the order has filled, is ready again, or has ended. What the server is not sure of stays on its own record |

There are four kinds, spelled as the phone chart spells them:

| Kind | Side | Waits | Size |
|---|---|---|---|
| `limit-buy` | buy | under today's price | dollars to spend |
| `limit-sell` | sell | over today's price | dollars' worth, or a share of the position |
| `take-profit` | sell | over today's price | a share of the position (all of it unless less is asked) |
| `stop-loss` | sell | under today's price | a share of the position (all of it unless less is asked) |

**One limit order, one take profit and one stop loss per account per asset.** A new take profit or stop takes the old one's place. A second limit order is turned down, unless it names the one that stands and takes its place. That place is one for a buy and a sell together, and it is taken until the order is cancelled or ends, or, where a limit buy of a launch has filled, until what it bought is sold. (A stock's buy gives its place back as it fills: Sigma cannot sell a stock.)

A take profit and a stop loss on the same asset are a **pair**: when one fills, the other is cancelled, and the two are never slid on at once. They are for the position, so both also end when any other order of the account sells the last of it, if they stood there before that sale was made. (A limit order stands: it is for a price.) But a sale is out of one wallet and of one moment. Where the account has a limit buy there that this sale has not taken, held in another of its wallets, made after the sale or being filled just then, the pair stands: it is still for that one. (Whether a buy that is being filled brings anything in is not known yet. So as that slide ends, the sales written meanwhile are asked about once more, and the pair ends then if there is nothing after all.)

### The take profit and the stop a limit buy carries

A limit buy of a launch can carry a take profit, a stop loss or both, each set as a gain in percent on the price the buy waits for. (A stock's cannot: Sigma has no way to sell a stock, and a stop that cannot sell must not be shown.)

- **While the buy waits they are two figures on it.** Nothing watches them; there is nothing to sell.
- **When the buy's fill is written they become two orders**, in that same database transaction. There is no moment in which the buy has filled and its stop does not exist. A buy that ends without a fill starts neither. (Of one that ended over a slide nobody could prove, the bell says that they were not set: a stop that is not there must not be counted on.)
- **They sell what that buy brought in**, a number of tokens, and not a share of whatever is held. An owner who already had some keeps it. Where no more than that is held, all of it is sold, so nothing is left over.
- **They sell from the wallet that bought**, as every order on a launch trades only from the wallet it was placed for. A slide from another wallet is turned down and says so: from there it would sell whatever that wallet holds, end the pair, and leave what it was for with no stop.
- **They stand beside the asset's own take profit and stop.** Neither pair takes the other's place, and clearing one leaves the other.
- **No other order sells what is theirs.** Each plan sells its own tokens. So a limit sell, or the asset's own take profit or stop, sells its share of the rest: what the wallet holds less what limit buys brought in whose exits still stand. Where nothing is left over it sells nothing and says so, and a new limit sell, take profit or stop set where everything has a plan already is turned down as it is placed. A buy that carried no exits, or whose exits its owner has taken down, sets nothing aside: what it bought is part of the position, and the position's own stop covers it.
- **The rest is counted as that slide begins, once it is known what has traded.** The wallet is read, with its chain's own time on the reading. Then every slide on a buy that carries its own, or on an exit of one, is looked at: one that is under way, and one that was let go before anybody learned what became of it. Where its trade is proved it is counted with. Where its trade has gone out and is not proved yet, the sell waits for that, half an hour at the most. Where the chain cannot be asked, or shows a buy of another size while the slide's own browser has said nothing, it waits until that slide's trade can no longer turn up, eight and a half minutes after the slide. Where nothing has gone out, as far as the chain shows, the sell goes on: nobody is held up by such a slide that was left lying. (A slide on another sell of the same rest is waited for as well, gone out or not: it was given its own share of that rest.) Where one of the owner's orders traded at the reading's own moment or later, the wallet is not as it was read, and the slide is told to come again.
- **It is told a number of tokens** wherever such a buy waits or stands, and not a share, so that what one brings in a moment later is not sold with the rest. The other way round, a buy that carries its own waits for a sell that was handed a share of everything before there was such a buy. (Where the wallet cannot be read nothing is sold, but for a sell beside a buy that only waits: there the order's own size says it.)
- **They have no end date**, whatever date the buy had. If the price is already past one when it begins, it is simply reached, at the watcher's next two sightings.

**A buy that has filled is held** until it is put away, and its two exits end with it. It is over when:

- one of its exits has sold it; or
- **a sale has left nothing of the token in the wallet the buy went to.** The trade's own proof says what was left, whatever the order asked for: a stop on one buy's tokens sells everything when the rest was sold by hand before it, and a sale of "everything" in one wallet says nothing of what is in another. (Half a percent left counts as nothing.) A buy made after that sale is not touched. A buy made before it but proved only later is over as it fills, and starts no exits: a stop on tokens that are gone would become ready on whatever its owner buys next; or
- its owner puts it away. What an owner sells by hand the server does not see, so the page that sold it does that; and where the buy was still being proved at that moment, it does it once the buy has filled; or
- its owner sets another limit order there, two minutes or more after the buy filled, and the wallet that bought holds none of the token any more. (A page can be closed between a sale by hand and its word to the server. The buy would keep its place for ever.) A wallet that cannot be read says neither: the owner is asked to try again in a moment.

An exit that is in the middle of a slide at that moment is not pulled out from under it: it is given an end date of now, and closes if that slide comes to nothing.

## 3. What works, for each kind of asset

"Ready" means: the order can be placed, it is watched, and one slide fills it when its level is reached.

| Asset | Limit buy | Limit sell | Take profit | Stop loss |
|---|---|---|---|---|
| A Sigma launch on Solana (curve or pool) | ready | ready | ready | ready |
| A Sigma launch on Robinhood (curve or pool) | ready | ready | ready | ready |
| A Sigma launch on Solana that sells only to a list of buyers, while it does | ready for an account on the list, refused for any other | ready | ready | ready |
| A launch paired against another token | refused | refused | refused | refused |
| A launch that is not open (never went live, failed, presale) | refused | refused | refused | refused |
| A registry stock on a chain Sigma buys on (Solana, Base, and Robinhood when the app is on its main network) | ready | refused | refused | refused |
| A registry stock on Robinhood while the app is on Robinhood's test network | refused | refused | refused | refused |
| A token launched outside Sigma | refused | refused | refused | refused |

Why each refusal:

- **Paired launch.** Its reserves are in the other token's units and the server has no dollar price for that side yet. Build work: a dollar price for the pair asset.
- **Not open.** There is no price and no venue.
- **Not on the buyers list.** The curve itself would turn the buy down. Once the launch has its pool, anyone may buy, and anyone may place one.
- **Stock sell, take profit, stop loss.** Sigma cannot sell a stock yet (there is no sell rail). An armed stop that cannot sell is the worst thing this feature could show, so it is refused by name.
- **Robinhood stock on the test network.** Sigma moves no money there, so the buy could not be made. It is the buying route's own switch, asked again when an order is placed.
- **Outside token.** Nothing trades one from Sigma, either way.

Refused means the route answers with a sentence saying so and keeps nothing. Each of these becomes "ready" by changing `src/lib/orders/capability.ts` and the gate together, when the thing it waits on exists.

An "NFT token" is whatever kind its market is: a launch with a chart is a launch.

A limit buy carries a take profit and a stop loss of its own exactly where this table says "ready" for both.

## 4. The life of an order

```
            place
              |
              v
   +------> open  ---------------------+
   |          |  level reached, twice   |
   | price    v                         | cancel / end date
   | went   triggered ("ready") --------+-------> cancelled / expired
   | back     |  the owner slides
   +----------+
              v
           filling  -- proof found ----------------> filled
              |     -- nothing sent / trade failed -> triggered again
              |     -- not settled in time ---------> failed

   A slide's trade that turns up late:
   open, triggered              -> filling again -> filled
   failed, cancelled, expired   -----------------> filled
```

Every arrow is one **guarded move** (`src/lib/orders/machine.ts`): it happens only if the order is still where the move starts from. When two things race (a cancel and a slide, two runs of the watcher, two taps), one wins and the other is told the order moved. No route writes a status of its own; the gate pins that.

- `open`: waiting; the watcher is looking at it.
- `triggered`: the level was reached and confirmed. The owner has been told. If the price goes back past the level by 1% before the owner acts (and the order has been ready at least a minute), the order is `open` again and can become ready on the next crossing. The bell rings every time an order becomes ready: with nobody signing for the owner, the bell is the stop.
- `filling`: the owner slid. One slide at a time: a second tab or a double tap is told a fill is in progress. A fill in flight cannot be cancelled, because the trade may already be on its way.
- `filled`: the server found proof of the trade. Never the browser's word alone.
- `failed`: the owner slid, and no trade could be proved for as long as it was worth waiting (section 7). The server looks one last time before it says so. The bell tells the owner that the order has ended; its partner is not cancelled.
- `cancelled`: by the owner, by a replacement, or because its partner filled.
- `expired`: its own end date passed, and the bell says so. A limit order that was given no date has one of thirty days; a take profit and a stop loss have none unless one is asked for, because a stop that ended quietly would leave a position its owner believes is looked after.

**A trade that happened always wins.** An order whose trade is proved after it had ended says that it filled, dated when the trade was made, and the bell tells its owner.

Each move writes a line of history (`SpotOrderEvent`) in the same transaction.

## 5. Placing an order

`POST /api/orders`. In order:

1. Signed in. The account comes from the session and nowhere else.
2. The asset is put in its stored form and looked up in the server's own records: a registry stock, a Sigma launch, or neither. The ticker kept on the order is the server's, never the request's.
3. Section 3's table is applied.
4. The figures are checked: the level, the size for the kind, the end date, and the take profit and stop a limit buy carries (a gain over nothing; a loss of less than all of it). An order on a launch names the wallet it is for, which has to be one of its account's own. Slippage is not asked for: every order is kept with Sigma's.
5. **The server reads the price itself, for this order**, from the venue, and the level must stand strictly on its waiting side of that price. The order is never judged against a price that a browser sent. If the screen allowed a level the server's reading does not, the answer carries the server's price so the screen can say which way to move it.
6. The one whose place it takes, if there is one: the take profit or stop that stands there, or the limit order that the request names. With it any other order that a take profit or a stop names (below): that one keeps its place, but it may be what sold the position. If the last slide on one of them is not settled, its trade is looked for once more first. Where that finds that it bought, or that it sold the whole position, nothing new is placed and the owner is told so. (Asked for again by its owner, a take profit or stop is placed: they may hold some in another wallet. The same request arriving twice is answered the same both times.)
7. The money for it, or what it is to sell, is held against what the wallet has: see below.
8. One transaction under one lock per account: a repeated request with the same key returns the same order; the caps are counted (50 live orders per account; one limit order per asset, a filled buy that is still held among them; the exits a buy carries count from when they begin, and a cap never stands in the way of a fill); the one whose place it takes ends; the pair is linked; the order is written.

**An order is changed by placing the new one with the old one named in it** (`replaces`). Both happen in that one transaction or neither does: there is no moment with two of them and none with neither, and where the new one is refused the old one stands as it did. Only an order of the same account gives up its place, on the same asset and network, and never an exit that a buy carried: a take profit for a take profit, a stop for a stop, and a limit order for a limit order, whether it buys or sells. One that has traded in the meantime is not replaced, and its owner is told. A limit order that names one which ended without a trade is placed all the same, unless its owner has changed or taken down that one since they asked for this (below).

**A take profit or a stop is not placed over a position that is gone**, as far as the server can tell. The page names, by itself, an order that it still shows for sale there: the one of that kind; else the asset's other exit or one that a buy carried, whichever has stood longest; else a limit sell of everything, the one with the lowest level. If that one has ended, and any order of the account has sold everything since it was placed, with no limit buy of theirs that the sale did not take (section 2), nothing new is placed and the owner is told what sold it. What the server cannot tell is a sale made by hand, or one that a page showed its owner before they asked: then the new one is placed, because they may hold some elsewhere.

**A request that comes too late is not carried out.** A page waits thirty seconds for an answer and says in its request when it was sent. After that the server writes nothing for it.

**What an owner asked for last is what stands.** A placement and a cancel say when their owner tapped, by the server's clock, and say the same with every try; the order keeps it (`askedAt`). Both wait behind the account's one lock, so neither comes between what the other reads and what it writes. A take profit or a stop is not placed where its owner has placed, changed or taken down one of that kind there since they asked for this one. Nor is a limit order where the one it names has been changed, or taken down after the tap. The answer is "Your order has changed since you set this. Check it and set it again." (A request can be held up on a bad line, or be sent again by a page nobody is looking at any more, and must not bring back what its owner has changed on another device.) The taps of one page stand in the order they were made, however close (unless the device's own clock is set just then). Two devices each know the server's time only as well as its answers can tell it, which is to about a second, and on a slow line to a few: of two taps closer together than that, one on each, the later can be told that the order has changed since. The same order asked for again, after its owner has taken it down or moved it, is a wish of its own, even while the first request is still out: it is placed, and takes the place of whatever is left there.

The same goes for a cancel. A page that still shows an order as it was does not cancel what its owner has put in its place elsewhere: what they changed it for, or a take profit or a stop that they took down and set anew. The answer is "Your order has changed. Check it and cancel it again.", and the one that stands there is left alone. If what it was changed for has filled by then, the answer is "This order already filled."

A repeated request is the same request: the same key with another asset, kind, level, size, wallet, take profit or stop in it is refused, not answered with the first order. Its end date may differ. The answer is still the first order, and the browser's module then has one with the end date its owner asked for last take its place.

If the price cannot be read, nothing is placed. An order is only kept where it can be watched, so nothing is placed either while the watcher is switched off, or while it has not finished a look in the last three minutes.

### The money for it

**What is asked, as an order is placed.** The server reads the wallet itself, at the same moment as the price:

| Order | It is taken where |
|---|---|
| A limit buy of a launch | the wallet has the order's dollars in its chain's coin, and what is kept back for the network fee, and what its other waiting limit buys on that chain are to spend |
| A limit buy of a stock | the account's balance covers the order with Sigma's fee, and its other waiting stock buys with theirs |
| Any sell | the wallet holds some of the token that no other plan is to sell, and a part of that fee. A sell in dollars needs that many dollars' worth at its level |

An order that changes another does not count the one whose place it takes. A buy's refusal gives the figures: what is needed, what is there, and what other orders wait to spend. So does that of a sell in dollars: what there is to sell would be worth at its price. The wallet's coin is counted at the rate every price here is worked out with, from two sources (section 6). The page works its dollars out at the coin's rate as it read it and the server at its own, so a launch's order is taken where the wallet is short of it by two percent of its own dollars or less. (An order for all there is can pass by that with the network fee missing. The page has the one figure its ticket goes by, and is the one to say so.) Where the wallet cannot be read, nothing is placed. And where all that stands in the way is an order of theirs that may have traded without anybody knowing it yet, they are not told that nothing is there: they are asked to try again in a moment.

**Held is a count, not a lock.** The money stays in the owner's wallet, where it is theirs to spend or to send, and no order can stop that without moving it into a contract (section 8, C). What the count does is that a new order is refused where the waiting ones already need the same dollars. Two placed in the same instant can both pass (section 14). (A stock is paid for from the account's balance, which is Sigma's own ledger. There an amount could be locked for real. That is a posting in the ledger and is not built.)

**How it is shown.** Every waiting buy is in the account's list with its dollars, so a screen can add them up by chain and say so in one figure ("In orders $50"), and the ticket's MAX can leave that much out. No screen does either today. The figure is drawn for the founder before it is added anywhere.

**When it is checked again.** At the fill, and not in between.

- *With the owner's slide, today.* The page's engine reads the wallet as it does for any market trade. Where the money is gone nothing is signed, and the order is ready again until its owner changes it, cancels it or its date comes. Where a sell finds none of the token that is its own to sell, the slide is turned down and says so.
- *By itself, once section 8 is built.* The server reads the wallet before it signs, and turns the order's dollars into coins at the rate of that moment. Where the coin has lost value since, and the wallet is short by no more than that, it spends what is there, less the network fee where the wallet pays it. A buy that is short by more **ends**, and the bell says why in one line: it reached its price, and the wallet no longer had the money. It does not wait to try again: an order that rings each time the price passes and buys nothing is worse than none. A sell whose tokens are gone ends the same way.

**What is kept back for the network fee** is an operations setting, one for each chain (section 11), because who pays that fee follows the margin. Where it is not set it is what the ticket's own MAX leaves behind, and nothing on Robinhood while the app has its fees paid there.

## 6. Watching

### Where the price comes from

| Asset | What is read | How fresh | What moves it |
|---|---|---|---|
| Solana launch on its curve | The curve account's own reserves, from the chain | Live, at each look | Every trade: the curve's price is its reserves |
| Solana launch, graduated | Its Sigma pool's reserves, from the chain | Live | Every trade, in proportion to the pool's depth |
| Robinhood launch | The curve's or the pool's reserves, from the chain | Live | The same |
| Registry stock | What one share trades at in the stock's deepest pool, as the first market feed reports it, or the second where the first has no pool worth counting | Up to about a minute old, plus the feed's own lag. For a new order and at a slide it is asked again | Trades in that pool. Only limit buys exist on a stock |

**One reading is one moment.** Everything one price is made of is read from the same state of the chain: on Solana in one call, on Robinhood at one named block. Two halves of a pool read a block apart make a price that never was.

**A reading has the chain's own time**, not the time it reached the server. Whoever reads the same state gets the same time, so two sightings are ten seconds apart only if the chain moved ten seconds between them. A node that has stopped following the chain says one time for ever and confirms nothing, and once it is a minute behind its answers are refused.

**Dollars are the reserves' price times the SOL or ETH rate**, and that rate is one figure under every launch at once, so it is asked of two sources: the app's own oracle, and what the coin trades at in its deepest dollar pool. An answer close to the last rate used is used. Any other answer, the first one a process gets, and one every five minutes however close it is, is held against the second source.

| The two sources | The rate |
|---|---|
| One has said the very same figure for five minutes, and the other has not | That one has stopped and does not count, however close to the other it still is. The other is asked at every look until it moves again |
| Agree | The oracle's, at once. In a real crash both have moved, and nobody waits |
| Disagree, and a rate was used lately | The one nearer to it |
| Disagree, and none was | None: no price, and nothing moves |
| Only one answers | It is used if it is close to the last one. A jump has to be said twice, a minute apart. A process with nothing to compare it with uses it, and for that first minute two sightings must be a minute apart too |
| Only one answers, and it has said the very same figure for five minutes | None. It says what the coin cost minutes ago |

**A stock's pool counts only when what it is priced in has a price of its own**: a dollar coin, SOL, ETH or another registry stock. A pool against anything else can report whatever it likes.

**A stock's figures are dollars for one share**, as on its chart. A pool trades tokens, and one token can stand for several shares, or for a little more than one as dividends are added to it. The token itself says how many, and the pool's price is divided by that before an order sees it.

A market is read as paired only when its pair account holds data, the program's own test. A Robinhood launch that turns out to be paired on the chain has no price here and is refused when an order is placed.

Never used: the cached price columns the boards read (they are refreshed every five minutes), the last trade's price, and a curve's frozen reserves after graduation.

### The rules (`src/lib/orders/evaluate.ts`)

1. **No price is not a price.** A reading that is missing, older than 90 seconds, or not a positive number decides nothing. A watcher that has gone blind does not fire stops off the last thing it saw.
2. **A level must be seen reached twice**, on two separate readings at least 10 seconds and at most 3 minutes apart. At least a full minute apart for a stock, whose price is one feed's, and for a launch while its dollar rate rests on one answer. One thin trade, one bad tick of the dollar rate or one stale answer from a node cannot set an order off by itself. And time only runs forward: a reading older than one the order was already judged against decides nothing.
3. Reaching is inclusive (at the level counts); waiting is strict.
4. A ready order goes back to waiting only once it has been ready a minute and a reading taken after that shows the price 1% back past its level. So a price resting on a level does not flip an order on every look, and a price crossing a level back and forth makes it ready about once a minute at most. After becoming ready 1,000 times an order stays ready until its owner fills or cancels it (a backstop: that is most of a day of crossings with nobody acting).

### A stock that splits

When a stock splits, the price of one share falls and nobody is any poorer. Every buy that waits under that price would look reached in the same minute.

What does not move is the price of a token: only the number of shares that it stands for does. So an order on a stock keeps that number as it was when the order was placed, and is judged in its own shares, whatever number the server that read the price goes by. (Each server keeps one of its own for ten minutes, and goes by the one the app was built with where it cannot ask.) A server with an old number makes no level look reached, and keeps none that was reached from being seen.

When the two numbers differ by a fifth or more, the token itself is asked. If it says that it has split, the order is put into the new shares: its level, the price it was placed at and the price it became ready at, in one guarded write, with a line in its history. A level of $150 on a stock whose token goes from one share to ten becomes $15, as a broker does with an open order on that day. Where the token does not answer, the order stays as it is and is judged as before. A dividend moves the number by a percent or less and leaves the level where its owner set it.

**A level is in the shares of the chart it was set on**, and the server that drew the chart need not be the one that takes the order. So a page says with the order what its chart showed as the level was set. Where that is a fifth or more away from the price the server reads, the token is asked. If it was the server that did not know of a split, the order is kept in the chart's shares. If it was the chart, or the price has really moved that far since the chart was drawn, nothing is placed: the owner is told that the price has moved and what it is now, and sets the level again. (Where a page does not say, the level itself is compared, and taken to be in the shares that put it nearer to the price. After a small split that can be the wrong ones.)

Two things follow, and are accepted:

- The number holds the dividends too, so after a split the level has moved by those since the order was placed as well: under one percent on an order of thirty days.
- A placement that is sent again because its first answer was lost, with the stock split in between, no longer has the level the order has. It is known again by that: on a stock, a level a fifth or more away under the same request key is taken for the same order.

### How often

A job runs every minute and looks every 15 seconds while it runs, give or take three by chance, so an order is looked at about four times a minute and the looks keep no fixed beat. Every live order is looked at in every look, a page at a time, for as long as a look may last. A look that runs out of time or reaches 20,000 orders says so loudly in the job's log and writes down where it stopped, and the next one goes on from there: past that size orders are looked at less often, and never the same ones left out. A page that is open on the asset asks the server to look every 10 seconds, so an owner watching the chart sees an order become ready within seconds. A run that finds the one before it still finishing waits for it inside its own minute.

Every order is judged before any slide's proof is looked for, and proofs get a fixed share of each look, a few to an account, the longest-waiting first: one owner's slides never make another owner's stop late. A run in which not one price could be read answers as a failure, not as "nothing to do".

What it can carry has been simulated and not measured on the real thing. A watcher that falls behind says so in its log, and a screen shows the orders that it does not get to as not being watched. When very many orders cross at the same moment their bells go out one after another. The first thing to change, when there are that many, is writing a page's "looked at" stamps in one statement instead of one for each token.

In the worst case with nobody watching a launch: the level is crossed just after a look, seen 15 seconds later, confirmed 15 seconds after that. About 30 to 45 seconds from crossing to the bell. A stock takes one to two minutes: its two sightings are a minute apart.

Every order carries when it was last judged against a fresh price, and every list says whether the watcher is really running: not whether it is switched on, but whether it has finished a look in the last three minutes. A screen must draw an order as **not being watched** when either is not so; `watched` in the browser module answers that, and of a buy that is held it answers for the exits drawn on it. (An open page's own looks keep an order's price fresh, so the price alone would show an armed stop with nothing watching it once the page is closed.)

### What two sightings are enough for

- A price that touches a level and is back within 10 seconds makes nothing ready. That is deliberate.
- A price past the level at two looks does. With the owner filling by hand that is the right answer: they see the chart and decide.
- **A fill with the owner away needs more than that**: a worst price written into the trade itself and, for a stop loss, a longer look at the level first. Both are in section 8, to be built with that executor and not after it.

### What else an owner's fill meets

These are the venue's own rules, the same for a market trade from the ticket. An order changes none of them, and a screen may want to say them:

- **The level is a price, not a payout.** The fill also pays the venue's fee and moves the price by its own size. The order's slippage limit is what bounds it: the app's usual one, which Sigma sets and no order can change.
- **Some sales of a WHOLE position the venue turns down**, and a take profit and a stop sell all of it unless less is asked. (a) On Solana, for the seven days after a wallet claims a launch's airdrop, the early-sale tax is taken in tokens from the same balance, so about a fifth to a quarter has to stay behind to pay it. (b) A Bagwork token lets a large bag sell a fifth of itself in 24 hours. Such an order becomes ready, the slide is turned down as the same sale from the ticket would be, and it is ready again. A smaller share goes through.
- **While a venue is paused it takes no trade at all.** A stop can be ready then and has to wait for the venue.

## 7. Filling

The owner slides on a ready order.

1. `POST /api/orders/{id}/fill`. The browser says which wallet it will trade from; one that is not on the account's record is refused here, because its trade could prove nothing, and so is any other than the one the order is for: the one it was placed for, or, for an exit that a buy carried, the one that bought. (A stock's order is for none: the account's balance pays.) For any other sell the server counts out what is its own to sell, where a buy with a plan of its own waits or stands beside it (section 2). The server reads the price again, afresh; the level must still be reached. If it is not, nothing is traded: the order goes back to waiting if it has been ready a minute and the price is 1% back, and otherwise stays ready. If it is, the order becomes `filling`, held by one random claim, and the answer is the **plan**: side, size (dollars, a share of the position, or so many tokens, for a buy's own exit and for a sell that had its own counted out), slippage.
2. The browser hands the plan to the same engine a market trade uses: the curve or pool for a Solana launch, the Robinhood engine, the stock rail.
3. `POST /api/orders/{id}/fill/report`: what happened. The trade's id is said as soon as the network has it, and again with the outcome. This is a **claim**, kept so the proof can be looked for.
4. The server looks for **proof**: a trade that succeeded, by one of the owner's wallets, of this asset, on this side, made by this slide.

| Asset | The proof |
|---|---|
| Solana launch | The transaction itself, read from the chain: it succeeded, the owner signed it, the owner's balance of this token moved the right way, and Sigma's launchpad or pool program itself recorded a buy or a sell of this token by the owner in it. Calling the program is not enough: a claim, a liquidity move and a token's own tax all call it and move a balance |
| Robinhood launch | The transaction's receipt and logs, read from the chain: a trade event for this token, or a swap by the market's own recorded pool, by the owner, on the right side |
| Stock buy | The buy's own record on the rail, for this account and this stock, settled as filled |

One trade proves one order (a unique index holds that). What a browser reports is kept as a claim and holds nothing: only the fill itself writes the name that no other order may hold.

### A slide is about now

A phone can fall asleep between the slide and the signature, and by the time it wakes the server may have let that slide go and its owner have slid again. So a slide older than 45 seconds never reaches the engine, and the engine asks once more whether it still may sign: until two minutes after the slide, or 45 seconds after the owner's yes to a stock's total. **That is the last thing it asks before the wallet, with the blockhash or the deadline it signs with already set, and it asks for every signature.** Asked any earlier, a phone that stood still in the read that came after would put a deadline of now on a slide of an hour ago. What is signed at the last moment still lands while the server is holding the order for it. An engine that does not promise to ask is handed no order.

A trade the engine never asked about is not taken for this slide's either. An engine may be busy with a trade its owner is making by hand and give the slide that trade's answer. The server is then told no name, and looks for the slide's own trade by the rules below.

And a slide is one wallet's. One that changed between a stock's total and the owner's yes to it buys nothing.

A slide is dated by the clock its trade will be dated by. Where a chain's clock runs behind the server's, that is the chain's.

### The server looks for the trade by itself

About twice a minute it searches for the trade of a slide that nobody has named one for (the app's own trade records and the chain's list for the owner's account of the token, or the rail's record for a stock), so a slide whose report never arrives is still settled. A trade the browser NAMED needs no more than the proof above, and that a sale did not sell less than half of the tokens, or of the share, that its order is for while some was left. (A sale that is sized in dollars alone is not held to that. That another wallet than the slide's was emptied says nothing of what is left.) One the server finds by itself has to pass these rules too, because the owner also trades by hand:

- **Its wallet.** The one the slide said it trades from, where it said one.
- **Its time.** From 15 seconds before the slide (two clocks differ) to the last moment that slide's own trade can have landed: two and a half minutes after the slide was over for a launch, and 15 seconds for a stock buy, whose record is written before its owner signs.
- **Its size.** A buy spent between 0.8 and 1.25 of the order's dollars. A dollar-sized sale brought in between a half and one and a half times them. A share of a position is within a quarter of the order's own share, and never more than fifteen points off. A buy's own exit, and any sell that was handed a number of tokens, sold between a half and one and a half times them. A sale sized in dollars or tokens that left nothing fits too, where there was less to sell. A trade of another size is passed over: it does not fill a take profit, does not cancel its stop, and does not hide the slide's own trade. Where nobody can read how large a trade was, nothing is concluded; that is not "no trade".
- **Whose it is.** Where a trade fits more than one of the owner's orders, nobody takes it while one of their browsers may still name its own. Then it goes to the order it fits best, by its size first and then by its time. (An order whose tokens the server counted out sells just as many, so two stops of about one size are told apart. A few tokens keep a cut of every transfer: of those it is what left the wallet that counts, and not the little less that reached the venue.) An order takes one trade and a trade fills one order, so two equal slides that both traded end with one each. An order that is being cancelled or replaced takes a trade only where no other fits it better: what its owner is ending must not use up the trade of what they are keeping.
- **The oldest first.** An older trade that may be this order's and cannot be judged yet is waited for, not passed over for a newer one.

**"No such trade" has to be from the present.** One address is many nodes, and one that has stopped following the chain goes on answering, as of its own last block. What such a node lists is there. That it lists nothing is no answer about a trade made since. So every search also asks what time it is on the chain it reads. On Robinhood everything is then asked as of that one block, and on Solana no list is taken from a node that has not got as far. More than a minute behind counts as a chain that cannot be read. (It is the same minute that these rules give a trade that landed to be shown.)

### One order is never two trades

**Before a new slide, one more look.** When the last slide on an order began in the last six hours and left no proved trade, the server searches for that trade again before it accepts another. (One that a browser has named is looked for as far back as it would be checked, whichever slide of the order made it.) Found: the order is filled by it and there is no second slide. There and not to be judged yet, or not to be looked for while the last slide is not settled: the new slide waits ("Still finishing your last slide. Try again in a moment."). A sell waits up to half an hour, because it can sell nothing that is not there any more and a stop must not be held up for hours; a buy, which would be paid for twice, for as long as there is anything to search.

**A pair sells once.** A take profit and its stop sell the same position. A slide on either waits for one in flight on the other, and looks for the trade of the other's last slide as it does for its own. For half an hour, as for its own: where the source of the proof has said nothing in that time, one last look is made for the one in flight and the other can be slid. (The same half hour goes for the five slides an account can have in flight at once: one that has had no answer for longer has no place among them.)

**No order ends over a slide nobody has settled.** Before such an order is cancelled, is replaced or reaches its end date, the server looks once more for that slide's trade. Found, the order is filled by it, even if it was ended or slid on again by another request while that look was being made. (Unless that slide has named its own trade by then: the one that was only found may be the owner's own, made by hand.) (One that a sale of everything ends, or the end of its buy, stands over nothing. It ends at once and is looked for right after: a trade that is found fills it as it is, and the bell tells its owner.) There, but on its way still, or possibly the trade of another of the owner's slides, or listed by a chain that cannot show it yet: the order is kept until that is known, which takes minutes, and its owner is told to try again in a moment. (Half an hour from the slide at most, however long the trade takes: an owner's own cancel is not held up for hours.) The same for the rest of a minute in which the account has used up its searches. Where the chain itself cannot be read, an end date waits for a look that can be made; a cancel and a change do not wait. While the order stands, waiting or ready, the watcher looks again at one, two, four, eight and sixteen minutes after the slide was over and every half hour from then on, for six hours, the last time two minutes before those are over: a trade is found within half an hour of its chain answering again. A look that was put off because others had the time is still due, and goes first in the next. One that met a trade which another slide's browser may still name is still due as well, and goes last: that slide has to be settled before it.

### What each failure leaves behind

"Unsettled" is a mark on the server's own record and on no screen: it brings the extra looks above.

| What happened | What the order does |
|---|---|
| The engine refused and says that nothing went out (no funds, the owner declined in the wallet) | Ready again. The server first looks once for a landed trade, in case the engine was wrong; if it finds one the order is filled by it. If that look could not be made, or met a trade that nobody could judge: ready again, unsettled |
| The engine refused and cannot say that nothing went out | Counted as sent, with no id: see that row below |
| The slide's answer is lost on the way back to the browser | The browser asks again with the same token and is given the same slide. Never a second one. If no answer comes for half a minute it takes the slide back and trades nothing |
| The trade failed on chain | Ready again |
| The reported trade is real but is not this order's (another token, the other side, older than the slide), or is a sale of less than half of the tokens, or of the share, that the order is for, with some left | Ready again |
| The trade went through from a wallet that is not on the owner's record | Ready again, unsettled. (The wallet is asked about before the slide is accepted, so this takes a wallet that was changed in between) |
| A trade is reported against an order it does not belong to | That claim is thrown out when it is checked. The order it does belong to is proved by it as usual |
| The trade is reported and the chain cannot show it yet | Stays `filling`; the watcher keeps looking. After three and a half minutes of a launch's chain answering "no such trade", or ten of a stock's own record, it also searches for that one trade, whatever its size and past anything else that is there, since the first answer may have come from a node that is behind. If it is not found either: ready again, unsettled, **and the bell rings** |
| The proof's source cannot be read or is more than a minute behind, or a trade is there and cannot be judged | Stays `filling`: a slide is never let go on "cannot tell". An hour for a trade nobody can judge, six hours for a source that does not answer, a day for a stock buy that is on its way. Then one last look, in which a trade that fits is taken even if an older one was never read; with none, `failed`, and the bell says that the order has ended |
| A Robinhood launch has left its curve and nobody has moved it to its pool yet | Nothing can trade it in between, and the server can tell that from a node that is behind: ready again |
| The browser cannot say that nothing went out, and gives no id | The server searches. Found: filled. With an answer of "no such trade", the order is ready again, unsettled, once that trade can no longer turn up: three and a half minutes after the report for a launch, a little over one for a stock |
| The browser closes after the slide and reports nothing | The server searches about twice a minute. A trade that fits: filled. Still nothing: ready again, unsettled, and the bell rings, eight and a half minutes after the slide for a launch and a little over six for a stock. (That is the longest a wallet's question can still be open, and then the time its trade has to land and be shown) |
| The report arrives after the server stopped waiting, and names a trade | The trade is checked, whichever of the order's slides made it. Proved: the order is filled by it, whatever has become of the order since, and the bell rings. Not shown yet, on an order that is ready: the server takes the slide back and settles it by the usual rules, so nobody can slide again on top of it. Not shown yet, on any other: the order is left alone, and the browser is asked to say it again until there is an answer |
| The same report is sent again | Nothing is written: it is not news. (A name said again is looked up again.) Nothing said of a slide keeps it waiting for more than six hours from when it began, but for a stock buy that is on its way |
| A report arrives while the server is deciding to let the slide go | The report wins: the decision is refused by the write itself |
| No answer to the report reaches the browser | It is kept in the tab and said again, 10 seconds later and then ever less often, for six hours |
| A take profit fills while its stop's own slide is in flight (two slides in the same instant), and that slide ends with no trade | The stop is cancelled (its partner filled), not offered again |
| The owner cancels while a fill is in flight | Refused: a fill is in progress |
| The owner cancels just before sliding in another tab | The cancel wins; the slide is told the order is closed and prepares no trade |

No path here can leave an order `filled` without a trade, or cancel a linked order off an unproved fill.

## 8. Who signs when the owner is away (the founder's decision)

This decides whether an order can ever fill by itself, which is what was asked for. What is built stays as it is, whatever the answer. Added to it would be an `OrderExecutor` that can fill (today's, in `src/lib/orders/ports.ts`, can only tell the owner), the small service that asks for the signature, one small table, the price rules below, and word to the server of every sale by hand.

What is built is option A. The gate fails if the orders code ever names a keypair, a signing call or a secret, reads any setting but its two switches and its two network-fee amounts, wires its service to anything but the short list of modules it is wired to now, or registers an executor that fills while the owner is away.

### A. Nobody. The owner is told and fills it with one slide. *(built)*

- Cost: none. No key, no custody, no new trust.
- Risk: it only works if the owner sees it. The only channel today is the in-app bell; there is no phone push. A stop loss here is a fast alert with the trade prepared, not protection while asleep.
- It is not what was asked for. It is what stands in until one of the others is chosen, and it stays for whatever that one does not cover.

### B. The wallet provider signs, on the owner's permission. *(recommended; designed here, nothing of it built)*

**In plain words.** The slide that places an order also lets Sigma make that one trade. This token, a buy or a sell, a buy for no more than a set amount, until the order's end date. The owner's money stays in the owner's own wallet until the moment it trades. Privy, who run that wallet, hold Sigma to that: another token, another market or a transfer out they do not sign, whoever asks. The right price, and that it is made only once, are Sigma's to keep. Cancel the order and the permission is gone with it.

So there is one slide, when the order is placed, and none at the fill.

It rests on something Privy offer for this purpose. A wallet can have a second [signer](https://docs.privy.io/wallets/using-wallets/signers/overview) beside its owner, with a list of rules ([a policy](https://docs.privy.io/controls/policies/overview)) saying what that signer may sign, and limit orders are one of the uses they [describe](https://docs.privy.io/recipes/wallets/session-signer-use-cases/limit-orders). What follows is read from their public pages and from the version of their kit that is installed here. **None of it has been tried yet.** What has to be proved is listed below.

#### What it allows, and what it forbids

The list belongs to the owner. Sigma can read it and use it. The key Sigma trades with cannot add to it: each rule is put there by the owner's own browser as they slide, and [an owned list is changed with its owner's signature](https://docs.privy.io/controls/policies/update-a-policy).

| Allowed, for each order that stands | Forbidden, always |
|---|---|
| A buy or a sell of that order's token, on Sigma's own launch market or its pool | Sending coins or tokens to anyone |
| The few small steps such a trade needs: opening the wallet's account for the token, setting the network fee, letting Sigma's own market take the tokens that are being sold, paying a launch's own early-sale tax where it has one | Any other program or contract, any other token |
| | Signing a message, showing the wallet's key, or changing this list |

There is no rule for the second column. [What no rule allows is refused](https://docs.privy.io/controls/policies/overview).

#### Its limits, and who holds Sigma to each

| Limit | Held by |
|---|---|
| This token, this side, Sigma's own markets only | Privy |
| A buy: at most so many coins | Privy. A rule counts coins and not dollars, and the coin's own rate moves while an order waits. So the amount in the rule leaves room for that: it is more than the order is for |
| A sell: at most so many tokens. For one sized as a share of the position, and for the exits of a buy that has not filled yet, nobody knows the number: only this token | Privy |
| Until the order's end date | Privy |
| The order's own dollars, and the worst price it may have | Sigma, who write both into the trade; the market then holds to them |
| The price has really been reached | Sigma. No wallet provider knows a price |
| Once | Sigma. A rule cannot count. One claim to an order, and the trade's name written down before it is sent |
| So much a day for one account, over all its orders | Sigma. On Robinhood Privy can count [a running total](https://docs.privy.io/controls/policies/stateful-policies) too. Their page does not say that it can be one wallet's, and requests at the same moment can all pass it: a second net at most |

On Solana a rule can read the figures inside the trade by the program's own description, which Privy [now allow](https://docs.privy.io/controls/policies/example-policies/solana-idls). The version of their kit that is installed here (0.29.0) does not know that rule yet, so a newer one is needed, or a plain request to their service.

#### When it ends

With the order. An owner who cancels one, or changes it, takes its rule off in the same tap. One that has filled, or that ended because its partner did, leaves its rule on the list until its owner next opens the app, which then takes it off, or until its end date: the list is the owner's to change and nobody else's. In between, what stops a second trade is Sigma's own record that the order is over.

A limit order that is given no end date has thirty days. A take profit and a stop loss have none of their own, and a permission without one is not wanted. So theirs runs for ninety days and is renewed, without a word, each time their owner opens the app. After ninety days away it is over, and the stop does what every order does today: it rings the bell and waits for its owner's slide. (The bell is in the app and the only word Sigma can send. There is no phone push.)

#### How an owner takes it back

- **Cancel the order.** Sigma's server stops at once, by its own record. The same tap takes the rule off the list.
- **Turn it off altogether**, with one switch in the app ("Fill my orders by themselves"). Sigma stops at once, and the owner's browser then takes Sigma off the wallet. Only the wallet's owner can add a signer or remove one; the key Sigma trades with cannot. The orders stay, and go back to telling their owner.
- Sigma can stop all of it for everyone: within minutes by its own setting, and at once by shutting the key. No order is lost by that.

Privy's pages speak of no question of their own to the owner when a signer is added. So the words are Sigma's to write, and are drawn for the founder first. The first slide says once what it allows.

#### Where the key lives

Sigma has one key for this. It is not a wallet's key: it opens no wallet and holds no money. It proves to Privy that a request comes from Sigma.

- Its secret half is made inside a key-management service and cannot be taken out of it. It is never in the app, in the app's settings, in this repository, or on anybody's machine.
- One small service, apart from the app, may ask for it to be used. That service signs nothing it is handed. It reads the order for itself, checks that it stands, is ready and is claimed, builds the trade for itself from the order, and only then asks.
- Every use is written to a log which that service cannot change.

#### The worst price a fill may have, with nobody watching

A slide is made by somebody looking at the price, and has the app's usual slippage. A fill with nobody there needs a tighter rule. It is a figure Sigma sets, never the order.

**A limit buy, a limit sell and a take profit are only ever made at their own price**, or better, within a small allowance: a few percent, for the market's fee and for what the trade itself moves the price. It is counted on the whole trade and written into it, so the market refuses anything worse. Where the whole order cannot be had at that, it waits. It follows that these three need no second look at the price. One that was there for a second is as good as any. (An order that is large for its market waits for a price a little past its own. Filling one in parts is not planned: an order is one trade.)

**A stop loss is the other way round.** It sells at a bad price on purpose. So it has to be sure, and the price must be past its level at every look for a set time: one large sale that is bought back at once should sell nobody out. Then it sells for what the market gives for the whole of it at that moment, less a few percent and no more. What it does when the price has fallen far past the stop between two looks is a choice, which is the founder's:

| When the price has fallen far past the stop between two looks | In one line |
|---|---|
| **Sell at the price there is** *(suggested)*, counted as above | In a crash it sells well under the stop |
| Hold out for a price near the stop, and tell the owner meanwhile | In a crash it does not sell |

The first is what most people mean by a stop loss, and what was asked for.

#### One fill, from start to end

1. The price is reached, as above. No bell rings: there is nothing for the owner to do.
2. The server takes the order with the same claim a slide takes, for the wallet the order was placed for. Everything a slide has to pass, this has to pass too: its pair, its own tokens and what else is under way there, one more look for an earlier trade (sections 2 and 7). And one at a time for an account and a token, so that no two are counted off one wallet at once.
3. It asks the market what the whole order would get now, and reads the wallet again. The money: see section 5.
4. It builds the trade with its worst price in it, and a short life: about a minute on Solana, two on Robinhood. A trade that has not landed by then never will.
5. Privy check it against the owner's list, and sign it. **The trade's own name is written down before it is sent**, so no lost answer can leave a trade that nobody can find.
6. It is sent, again and again while it can still land.
7. The same proof settles it as settles a slide. Made: the order has filled, its take profit and stop begin in the same write, and the bell says what was bought or sold and at what price. Not made: the order is ready again, and the next look tries again while the price allows it. After a few tries that came to nothing the order goes back to telling its owner, who can still slide. (So does one whose venue turns down the sale of a whole position: section 6.)

The network fee of such a fill is paid by the wallet, or by Sigma where Sigma has its fees paid. That is the operations setting of section 10.

**What an owner sells by hand has to be known first.** The server does not see a sale from the ticket today; a page is to tell it when what a limit buy brought in was sold (section 13). With an owner at the slide that is enough. With nobody there it is not: an order whose tokens were sold by hand would find others of the same token, bought since, and sell those. So before the first order fills by itself, the server has to learn of every sale by hand, from the page or from the account's own trades.

#### What the data needs

Nothing more in the two tables that wait for a yes (section 12). An order says whose wallet it is for, who fills it, its level, its size and its end date, and what its fill brought in or sold and for how much. Its worst price is worked out as it trades: from the level and Sigma's own figure, and a stop's from what the market gives at that moment. A server's own fill uses the same claim fields as a slide's.

The permission's own record is one small table beside them: which wallet, which order, Privy's names for the rule, until when, taken back when. It is left out of that SQL on purpose. Its columns follow from what the test networks show, and a table that nothing uses would be a guess.

The order is written first and its rule second. An order without a rule (its page was closed in between, or Privy did not answer) tells its owner, as every order does today, until the rule is there.

#### The wider form

If a rule for each order turns out not to work, the same permission can be given once, for everything an account trades on Sigma, with one screen that says so. It is simpler to build and less to run. It is also a standing power over the wallet and not over one trade, so its limits have to do more: a cap on each trade and on each day, and an end date of its own. The narrow form is the one to try first.

#### What has to be proved first, on the test networks

Robinhood's before Solana's, with test money and a wallet made for it:

1. That the app's wallets run where signers work. Privy call this [their TEE mode](https://docs.privy.io/recipes/tee-wallet-migration-guide). Which one this app is on can be seen in their dashboard. Moving to it cannot be undone, and a wallet moves when its owner next signs in: until then its orders keep the slide.
2. That Privy sign, without sending, for Robinhood's own network, and whether they can pay the network fee of a trade that they sign and Sigma sends.
3. That a trade inside its rule is signed, and that each of these is refused: another token, a larger amount, after the end date, a transfer, a trade with a second step hidden in it.
4. That a list can belong to the wallet's owner, that the owner's own browser can add a rule and take one off, that Sigma's own credentials cannot, how soon a rule that was taken off stops counting, and what the owner is shown of all this.
5. That a take profit and a stop placed with a limit buy sell what it brought in with nobody there, from start to end.
6. How many orders one list can hold. On Solana each condition carries its own copy of the program's description, [32 KB at most, and 128 KB for a list](https://docs.privy.io/controls/policies/example-policies/solana-idls). An account can have fifty live orders here, and a list may hold fewer.
7. How many signatures a minute Privy give when many orders are reached at once. What one costs is on [their pricing page](https://www.privy.io/pricing): fifty thousand a month are free, and past that it is a cent each and a base fee of $2,000 (as read on 2026-12-25).

One thing is known already. A Robinhood launch gets its pool's address only when it leaves its curve, so an order placed before that names the curve alone. The owner's next visit adds the pool. Until then, such an order goes back to telling its owner.

#### What it does not cover

- **A wallet from outside** (a linked Phantom signs its own trades). Its orders keep the slide.
- **A stock.** The owner's wallet signs that too, but what it signs is a route through somebody else's bridge, in which the place the shares go to is one of the figures. It needs a list and a proof of its own, after launches work.

### C. The order is held on chain: the funds or tokens sit in a program with the order's rule, and anyone may fill it when the rule is met.

- Cost: new program work on Solana and a contract on Robinhood, their audits, and the gates that pin the fee split, Big Red and Gold. A dollar level needs an on-chain price for SOL and ETH.
- Risk: lowest of the three for custody: no key of Sigma's can move a user's funds, and a filler can only fill at the owner's own rule. But the funds are locked while the order rests, tokens held in escrow are not in the owner's wallet (holder shares, the paper-hands rule and anything else that reads the wallet would see them gone), and it is the largest build.
- Precedent in house: the thesis order book rests funded orders on chain with no new key.

### D. Sigma keeps a key for the user's wallet.

That is custody. Not recommended and not designed here.

### Recommendation

**B, a rule for each order, proved on the test networks first; A until then, and for what B does not cover.** B is the only way to what was asked without new contracts and without a key of Sigma's to the whole wallet. It leaves the funds in the owner's own wallet, the slide the owner makes anyway is the permission, and it reaches little further than the order: the table above says where. It is still a key of Sigma's that can make a trade for somebody else, so it needs the founder's explicit yes. If Sigma is to hold no such key at all, C is the only way to a fill with nobody there, and should be scoped as its own contract project.

## 9. Fees and diamonds

A fill is a market trade through the venue's own engine, so **it pays exactly the fee that trade pays and earns exactly the diamonds that trade earns.** This folder adds no fee, no reward, no fee code and no points code; there is nothing here that could charge or credit differently.

One thing a reader should know, which this work does not change: the points engine today records diamonds from bonding-curve trades and perps fills. A fill on a graduated pool, on Robinhood or of a stock records none, exactly as a market trade there records none. That is points-engine work.

## 10. Gas

With the owner filling by hand, the fill's network fee is whatever a market trade's is today (the owner's wallet pays; sponsorship, where it is on, is an operations switch). Nothing new.

An order on a launch is taken only where that fee is there beside its own money (section 5). How much is kept back for it is an amount Sigma sets for each chain (section 11), to be set to `0` where Sigma pays.

If fills ever happen unattended, who pays the fee is an operations setting that follows the margin. It must never be an argument of a contract.

## 11. Switches, caps and limits

Two switches, both **off unless set to `1`**:

| Setting | On means |
|---|---|
| `SPOT_ORDERS_ENABLED` | Ready orders can be filled, and new ones placed where the second is on too |
| `SPOT_ORDERS_WATCH_ENABLED` | The watcher evaluates orders, and new ones are taken (needs the first one on too: an order is only kept where it can be watched) |

Two amounts, both of which can be left out:

| Setting | What it is |
|---|---|
| `SPOT_ORDERS_FEE_SOL` | What a wallet must keep on Solana for the network fee, in SOL, beside what an order costs |
| `SPOT_ORDERS_FEE_ETH` | The same on Robinhood, in ETH |

`0` where Sigma pays the fee. Left out, or not an amount from 0 to 1, it is what the ticket's own MAX leaves behind, and nothing on Robinhood while the app has its fees paid there. (On Solana it is kept until the setting says `0`.)

All four are a deployment's settings, so a change takes effect with the next deployment: a few minutes, not an instant.

**A pause keeps every waiting and ready order exactly as it is and stops judging it.** Nothing is cancelled by a pause and nothing becomes ready during one. Cancelling always works. Listing always works: every live order and every buy that is held is always in the list, with the 200 that ended last, and every list says whether orders can be placed and whether they are really being watched. When the watcher comes back, each order is judged against the price then. The one thing a pause does not stop: a slide the owner already made is still proved or let go, so no pause leaves an order filling for ever.

With both unset (the default), nothing can be placed or filled, every list says so, and the browser module reports the asset as not available, so no screen offers an order. Before the SQL is applied the routes answer "not available yet" instead.

Caps: $15,000 per dollar-sized order (the ticket's own ceiling), $1 smallest ($2 on a stock), 50 live orders per account, one limit order per asset (`MAX_LIMIT_ORDERS_PER_ASSET`, the one number to change if a desktop is to show more; the one thing to settle before that is written beside it), five slides in flight at once. Slippage is one figure of Sigma's for every order (`ORDER_SLIPPAGE_BPS`, the app's usual one). A sell sized as a share has no dollar cap: it sells that share of what is its own to sell in that wallet (section 2). A share is a whole percent, because that is what the engines sell. Rate limits per account on every route.

## 12. The database

Two new tables and three new enum types, plus one new value on the bell's type. **Not applied. Needs the founder's yes.** Additive only.

- `prisma/sql/2026-12-23-spot-orders.sql`: `SpotOrder` (59 columns), `SpotOrderEvent` (7), their indexes and foreign keys, and by hand: one live take profit and one live stop loss per account per asset (the ones a limit buy carried are not counted); only a limit buy carries a gain and a loss, and only one that filled is put away; one trade proves one order; an order is `FILLED` only with its proof; an order is `FILLING` only while a slide holds it; the size fits the kind; a stock's order says how many shares its token stood for, and a launch's does not; the level and the placed price are over zero.
- `prisma/sql/2026-12-23-spot-orders-notification-type.sql`: one statement, `SPOT_ORDER` on the bell's type, run after the first file.

Section 8 needs no further column here, only a small table of its own: the wallet an order is for, how many tokens its fill brought in or sold, and for how many dollars, are among the 59.

Neither file has run on a real PostgreSQL yet. What was checked is the SQL against the app's own schema, column by column (the gate does that on every run), and the store over a model of the database's locking.

The `Notification` table gains no column: a bell row is tied to its order through the order's history line. So every existing read of the bell is untouched whether or not the SQL has been applied.

Until **both** files are applied the feature stays dark: the routes answer "not available", the watcher's job says it has nothing to do, and the bell works as before. (Both, because with the tables and without the bell's type an order could be placed and could never ring.)

One caution for later. Once an order has written a bell row of the new type, an older build reading the same database does not know the type, and its database client is expected to refuse that owner's whole bell. So this build, or a later one, has to be running before the switches go on, and after that a roll-back goes no further back than this build.

## 13. What the screens get

`src/lib/orders` is the browser's side. A screen calls two hooks and never a route. The full contract is at the top of each file; this is the part a screen has to respect.

### One asset: `useSpotOrders({ chain, address })`

`chain` is `solana`, `robinhood` or `base`, and `address` the bare mint or contract. Pass `null` for a demo token or one Sigma does not trade.

| It gives | What a screen does with it |
|---|---|
| `available` | Hides everything about orders while this is false. It is true only after the server's list has answered, and then only if a new order could be placed here or one that stands is there to be seen and taken down |
| `canPlace(kind)` | Offers a kind's control only where this is true. A stock takes a limit buy and nothing else, because Sigma cannot sell a stock yet |
| `chart` | Draws these, in the chart's own shape: the orders that can still act, and the buys that are held, with how many tokens each brought in, for how many dollars and at what price (`held.tokens`, `held.usd`, `held.entryUsd`). A buy and the two exits it carries are ONE order there, before it fills and after. There can be two limit orders in it for a while: a trade that is found late fills an order that had ended, and what it bought then stands beside the order set since |
| `justFilled`, `sawFill(id)` | Says once that an order has filled: what it bought or sold (`fill.tokens`), for how many dollars (`fill.usd`), at what price (`fill.priceUsd`) and when (`fill.filledAt`). An order is in `justFilled` for an hour after its fill, or longer where this browser had last seen it standing, until `sawFill` is called for it |
| `orders` | Reads an order's state here: `status`, `trigger`, `fill`, `closed`. On a stock every price is dollars for one share and `fill.tokens` is shares; after a split the order's own level has changed by itself |
| `watched(order)` | Shows it wherever an order is drawn as armed. It turns false by itself when nothing has priced the order for three minutes, or when the watcher has stopped |
| `place(draft)`, `cancel(id)`, `clear(kind)` | Each waits for the server and can refuse, with a sentence to show. A draft on a launch names the `wallet` the page trades with, and one whose money is not there is refused (`NOT_ENOUGH_FUNDS`, with the figures unless only the network fee is short, or `NOTHING_TO_SELL`), as is a second limit order (`TOO_MANY_ON_ASSET`). Once one is answered the next `place` is a new order, so its button is disabled until the answer is back, and what it answers with is read for its `status`: it can have ended meanwhile. To CHANGE an order, `place` the new one whole with `replaces` set to the old one's id, and never cancel first: refused, it leaves the old one standing. For a limit order that is the id of whichever one stands there, a buy or a sell. (For a take profit or a stop the hook names what it shows by itself.) On a stock the draft carries what the chart showed as the level was set (`seenUsd`). `cancel` takes down an order that waits and never touches a buy that has filled, nor what has taken an order's place since (`CHANGED_SINCE`: show what stands now). `clear` never touches a buy's own exits |
| `putAway(id)` | For a buy that has filled: it is held no longer, and its take profit and stop end with it. After a sale by hand of what it brought in, and for one that was still filling at that moment, once it has filled. It is asked until it is answered: a buy that nobody puts away keeps its place on the chart, until its owner sets another limit order there and its wallet is found empty (section 2). So where a new limit order is refused because a buy that filled is still open there, the screen offers to put that one away: its owner may have sold it by hand already |
| `fill(id, trade)` | The one slide, through the page's own trade engine. The engine must be the one for this asset |
| `system.fillsWhileAway` | Is false. While it is, no screen may say that Sigma trades for the owner |

**While nobody answers, they go on asking**: `place`, `cancel`, `putAway` and `clear` for two minutes, and the control goes on saying what it is doing. After that the result is `UNANSWERED` with `unsure` set, for the code and not for the owner to read. Trying again is safe: the same order placed again within ten minutes of being told so is the same request, and the server answers with the one it already made, if it did. A page that slept through all of that asks for nothing when it wakes: what was tapped this morning is not done this afternoon.

A try that was lost on the way may still be at work on the server, and may place the order after the next try was refused. So after a lost try a refusal is told to the owner only once that first one can no longer be running, a minute after it was given up on, and until then `place` goes on asking. (What is wrong with the order itself, such as its size, was wrong with every try, and is told at once. So is that the position has been sold already, or that its owner has asked for something else since.) After two taps for two different orders a screen goes by the answer to the last one: the older can be refused (`CHANGED_SINCE`) when the newer has been placed. A second tap on the same order waits for the call that is at it already, and is told the same, unless its owner has taken that one down or moved it in between: then it is a new one. If it asks for another end date, the order is then changed to that, in one step and once, however many taps ask for it; of several that ask for different ones, the last has its way. An end date that a draft leaves out is the usual one, and not whichever was asked for before.

What `fill` resolves with. Only the first means that the order filled:

| Result | Meaning |
|---|---|
| `filled` | The server has proof of the trade |
| `working` | The server is looking for the trade. The control goes on saying "Buying…" or "Selling…" until the order moves, and it moves by itself |
| `ready-again` | The slide came to nothing and the order is live again |
| `confirm` | A stock's all-in total, shown before it is spent. The screen calls `confirm()` or `abandon()` |
| `refused` | Nothing was traded, and the engine was never called. Its `code` says why: the server's own refusals (`WALLET_NOT_LINKED` and `OTHER_WALLET` among them), or `OTHER_ASSET`, `PRACTICE`, `NO_ENGINE` (it does not promise to ask before it signs), `UNTOLD` (what became of the last slide could not be told to the server yet) and `UNANSWERED` (the wallet has not answered the last slide yet) |
| `closed` | An order that ended some other way meanwhile |

**What the page's engine owes:**

1. **`mayHaveSent` on every refusal.** `false` is a promise that nothing went out (it was refused before anything was signed, or declined in the wallet), and the order is offered for another slide on that word. Anything else counts as sent: the control says "Buying…" and the server holds the order for some minutes while it looks.
2. **`mayStillSign()`, the last thing it asks before the wallet**: after its last read and its last question to the owner, with the blockhash or the deadline already set, and once more for each signature. On false it signs nothing. `asksBeforeSigning: true` is its promise to do so.
3. **`onSent(id)`**, called with the trade's signature or hash as soon as the network has it or may have it, before it is waited for, and not where the node turned it down.
4. **`wallet`**, the address it signs with. On a launch it has to be the one the order is for (section 7). It has to be on the account's record, where the app puts it in the background after sign-in. Until it is there no slide from it is accepted.
5. **A sale of so many tokens** (`{ tokens }`), for a buy's own exits, and for any other sell in that wallet while a limit buy that carries its own waits, is ready or is being filled there, or an exit of one stands. It is counted against what is held as it trades: that many, or all there is (`tokensToSell` in `fill.ts`). Where the answer is all there is, it sells its raw balance, never that number turned back into base units, which can come out a hair over.
6. **A trade of its own for each slide.** The phone's engine makes one trade a side at a time, and gives whoever comes meanwhile the answer to the one that is running. That is right for its own button. An order's slide has to be refused instead (`mayHaveSent: false`), and told that the last trade is still going through.

The phone's engine does the first of the six. The other five are what its code needs before `fill` is wired.

A report the server has not answered is kept in the tab and sent again from whichever orders screen is open.

**When the page asks.** Every 10 seconds while the asset has a live order and the tab is on screen; once a minute otherwise, and every five minutes at the slowest where orders are not on offer, so that a page comes right by itself. "Not on offer" has to be heard three times, seconds apart, before live orders leave the screen.

### The whole account: `useAccountOrders()`

Every live order of the account, every buy that is held and the 200 orders that ended last, on any asset, with `cancel` and `putAway`. No screen uses it yet.

### The bell

A launch's row leads to its own page with `?order=<id>`. A stock has no page of its own, so its row leads home, with the same `?order=<id>`. **No page reads `?order=` yet.**

### What the phone page has to change

The phone's `useTokenOrders` is the one place to connect. The order's shape there needs nothing new: what a screen drafts and what the chart draws are the shapes it has today, a buy's two gains and its fill included. The page passes its chain, its bare address and the wallet its engine trades with, and placing and cancelling become answers from a server, which can refuse and take a moment. A new limit order names the one that stands as the one it replaces, whichever kind that is. Selling by hand what a held buy brought in is a sale of that many tokens (`held.tokens`) and not of so many dollars. The page then puts that buy away, and does the same for one that was still filling, once it has filled. Where that sale left nothing at all, it also clears the asset's own take profit and stop.

## 14. What was audited, and what is open

The system was audited, area by area, by agents who had not written it: the core rules, the routes and the watcher, the browser's side, the prices, the store and its SQL, and the proof of a fill. What was rebuilt afterwards was audited again, and what that round found was mended and run through its own scripts once more. What came of it is in the rules above and in the self-checks: eighteen of them, run by the gate, among them one that runs the server's own files as they are against stand-ins for the chains, the feeds and the database.

What is open, and why:

- **Fills while the owner is away** (section 8). A decision, not a gap in the code.
- **No real database, wallet, chain trade or phone has been through it.** Everything ran against stand-ins, and against real trades read back from the public chains. The first run on the test networks is the next step once the SQL is applied: through the address the app really uses, which is many nodes and some of them a little behind, and with a phone that loses its connection on the way.
- **What an owner buys by hand the server does not know of.** A sale of everything out of one wallet ends the asset's own take profit and stop unless a limit buy is held in another. Tokens bought by hand into a second wallet do not count. The app trades each chain from one Sigma wallet, so this does not come up today.
- **What an owner sells by hand it does not see either.** A limit buy whose tokens were sold that way is over once a page says so, or once the wallet is found to hold none of the token. Sold beside others of the same token and never told, it stays open until a page puts it away, and its two exits with it.
- **A fill is not held to the order's level.** It meets the market with the usual slippage, as a market trade does. That is right for a slide the owner makes looking at the price. A fill nobody is watching has a tighter rule, which belongs to the work of section 8.
- **The money is counted and not locked** (section 5). Two orders placed in the same instant, from two devices, can each be told that the same dollars are there. The fill looks again, so nothing is spent that is not there.
- **A wallet can be ahead of its chain's list of trades.** A limit buy lands, its browser is closed before it could name the trade, and for some seconds the wallet shows the tokens while the list does not show the buy. A sell of the rest that is slid in those seconds counts them with the rest and sells them with it. It lasts for as long as that list is behind, a minute at the most: one that is further behind is not believed. Section 8 makes one trade at a time for an account and a token, so it cannot come up there.
- **A Solana trade whose log the network cut short cannot be proved.** Its order ends without a fill after an hour, though the trade was made, and the bell says that it ended. Trades of the size the app makes are not known to run into it.
- **One look is one write after another.** The more orders are reached in the same moment, the longer the last of them takes to ring. The first thing to improve, when there are many, is to stamp a page of orders in one statement.

## 15. What waits on the founder

1. **Who signs when the owner is away** (section 8): whether Sigma may make, by itself, the one trade that an owner's slide has asked for. Two smaller choices come with a yes: what a stop does in a crash, and how far from its own price a limit order may fill. Until then: option A.
2. **The two SQL files** (section 12): a yes, then they are applied by hand.
3. **The two switches** (section 11), when it is to go on.
4. Whether the watcher's default pace (four looks a minute while orders are open) is the right spend.
5. How long a limit order lasts when its owner sets no end date. Built as thirty days; the number is one line. A screen can send any date from a minute to a year ahead.
