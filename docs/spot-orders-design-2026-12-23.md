# Spot orders: limit orders and take profit / stop loss

2026-12-23, brought up to date 2026-12-30. Status: **built, not switched on.** With its two first switches on, an order tells its owner and one slide fills it. With the third on as well, it fills by itself (section 8). No database change has been applied, no signing key exists, nothing is deployed, and no screen offers an order on a real token yet.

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

The server watches the asset's price. When the level is reached, the order becomes **ready**, and it is filled by a market trade for the order's size. Who makes that trade depends on the order:

1. **Sigma, by itself**, where orders fill by themselves on this deployment, the owner has agreed to it once, and the order is on the list that the owner's own browser signed (section 8). Nobody has to be there.
2. **Its owner, with one slide**, everywhere else: the owner is told in the bell, and the trade goes through the same engine the ticket uses, with Sigma's slippage limit, signed in the owner's browser by the owner's wallet (section 7).

Two things follow for the screens' words:

- **It is a watched price that makes a trade, not a resting order at an exact price.** A bonding curve and a pool have no order book to rest an order in. The fill is at the market once the level is reached.
- **Whether an order fills by itself is said for each order** (`fillsItself`), and whether any does on this deployment with every list, placement and look (`system.fillsWhileAway`). Where it is false, no screen may say that Sigma trades for the owner.

Keeping the orders, watching the price, deciding when a level is really reached, making sure one order is never two trades and proving a fill are the same whoever makes the trade.

What of the 2026-12-24 words is here and what is not:

| Asked for | Here |
|---|---|
| The system makes the trade by itself | Yes, behind a switch of its own that is off: section 8 |
| The trade is held | Yes, by count. An order is taken only where the wallet has the money for it and for the network fee, beside what its other orders wait to spend (section 5) |
| Everything is bought and sold in dollars (2026-12-29) | Yes. An order is placed, shown and paid in dollars. Where a launch's market takes SOL or ETH, that is made of the owner's dollars as the order is placed, and what the order leaves is made dollars again (section 5). The two swaps are the app's own and are handed to this folder. Until they are, and on the test networks, an order is paid with the coin that lies in the wallet |
| Gas and slippage are set for the owner | Yes. Both are Sigma's to set, and no request can name either (section 8 for a trade Sigma makes) |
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

**One limit order, one take profit and one stop loss per account per asset.** A new take profit or stop takes the old one's place. A second limit order is turned down, unless it names the one that stands and takes its place. That place is one for a buy and a sell together, and it is taken until the order is cancelled or ends, or, where a limit buy of a launch has filled, until what it bought is sold. (A stock's buy gives its place back as it fills: no order sells a stock.)

A take profit and a stop loss on the same asset are a **pair**: when one fills, the other is cancelled, and the two are never slid on at once. They are for the position, so both also end when any other order of the account sells the last of it, if they stood there before that sale was made. (A limit order stands: it is for a price.) But a sale is out of one wallet and of one moment. Where the account has a limit buy there that this sale has not taken, held in another of its wallets, made after the sale or being filled just then, the pair stands: it is still for that one. (Whether a buy that is being filled brings anything in is not known yet. So as that slide ends, the sales written meanwhile are asked about once more, and the pair ends then if there is nothing after all.)

### The take profit and the stop a limit buy carries

A limit buy of a launch can carry a take profit, a stop loss or both, each set as a gain in percent on the price the buy waits for. (A stock's cannot: no order sells a stock, and a stop that cannot sell must not be shown.)

- **While the buy waits they are two figures on it.** Nothing watches them; there is nothing to sell.
- **When the buy's fill is written they become two orders**, in that same database transaction. There is no moment in which the buy has filled and its stop does not exist. A buy that ends without a fill starts neither. (Of one that ended over a slide nobody could prove, the bell says that they were not set: a stop that is not there must not be counted on.)
- **They sell what that buy brought in**, a number of tokens, and not a share of whatever is held. An owner who already had some keeps it. Where no more than that is held, all of it is sold, so nothing is left over.
- **They sell from the wallet that bought**, as every order on a launch trades only from the wallet it was placed for. A slide from another wallet is turned down and says so: from there it would sell whatever that wallet holds, end the pair, and leave what it was for with no stop.
- **They stand beside the asset's own take profit and stop.** Neither pair takes the other's place, and clearing one leaves the other.
- **No other order sells what is theirs.** Each plan sells its own tokens. So a limit sell, or the asset's own take profit or stop, sells its share of the rest: what the wallet holds less what limit buys brought in whose exits still stand. Where nothing is left over it sells nothing and says so, and a new limit sell, take profit or stop set where everything has a plan already is turned down as it is placed. A buy that carried no exits, or whose exits its owner has taken down, sets nothing aside: what it bought is part of the position, and the position's own stop covers it.
- **The rest is counted as that slide begins, once it is known what has traded.** The wallet is read, with its chain's own time on the reading. Then every slide on a buy that carries its own, or on an exit of one, is looked at: one that is under way, and one that was let go before anybody learned what became of it. Where its trade is proved it is counted with. Where its trade has gone out and is not proved yet, the sell waits for that, half an hour at the most. Where the chain cannot be asked, or shows a buy of another size while the slide's own browser has said nothing, it waits until that slide's trade can no longer turn up, eight and a half minutes after the slide. Where nothing has gone out, as far as the chain shows, the sell goes on: nobody is held up by such a slide that was left lying. (A slide on another sell of the same rest is waited for as well, gone out or not: it was given its own share of that rest.) Where one of the owner's orders traded at the reading's own moment or later, the wallet is not as it was read, and the slide is told to come again.
- **It is told a number of tokens** wherever such a buy waits or stands, and not a share, so that what one brings in a moment later is not sold with the rest. The other way round, a buy that carries its own waits for a sell that was handed a share of everything before there was such a buy. (Where the wallet cannot be read nothing is sold, but for a sell beside a buy that only waits: there the order's own size says it. A wallet read before the last look for a slide that nobody can explain is not counted either: the slide may have sold since.)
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
- **Stock sell, take profit, stop loss.** An owner can sell a stock on Solana by hand. An order cannot: what a wallet holds of a stock is not read here, and nothing here proves such a sale. An armed stop that cannot sell is the worst thing this feature could show, so it is refused by name.
- **Robinhood stock on the test network.** Sigma moves no money there, so the buy could not be made. It is the buying route's own switch, asked again when an order is placed.
- **Outside token.** By hand Sigma trades those on Solana. An order on one would need a price of its own, a proof of its trade, and a place on the list that an owner signs (section 8).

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
   | back     |  the owner slides, or Sigma takes it up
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
- `triggered`: the level was reached and confirmed. The owner has been told, unless the order fills by itself (section 8). If the price goes back past the level by 1% before the owner acts (and the order has been ready at least a minute), the order is `open` again and can become ready on the next crossing. Where its owner is to fill it, the bell rings every time an order becomes ready: with nobody signing for them, the bell is the stop.
- `filling`: the owner slid, or Sigma took it up. One at a time: a second tab or a double tap is told a fill is in progress. A slide in flight cannot be cancelled, because the trade may already be on its way. Sigma's own can be, until its trade has a name.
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

### Dollars

**An order is in dollars, whatever its market takes.** A stock is bought with the account's dollars as they are. A launch's market takes its chain's own coin. So for a launch that coin is made of the owner's dollars as the order is placed, in the owner's own browser, and waits in their own wallet:

1. The page asks for the order as ever. Where the wallet has enough of the coin, that is all.
2. Where it has too little, nothing is placed, and the answer names a swap (`swap`, beside `NOT_ENOUGH_FUNDS`): as much of the coin as the order lacks with its network fee, beside what other orders are to pay with and what their trades cost. The server has written that swap down before it answers. The page has it made of its owner's dollars, waits until it is in the wallet, and asks for the same order once more, saying how much came in.
3. The server counts the order's dollars out in the coin and keeps that number with the order (`payMostRaw`), and beside it how much of that came of dollars (`swappedRaw`).

A sell whose wallet cannot pay its network fee gets that much in the same way.

**The server keeps the book** (`src/lib/orders/book.ts`). The chain says how much of the coin is in a wallet. What it is for is kept on the server, a small book to each wallet:

- what each limit buy that waits there is to pay at the most, and beside that what its own trade usually costs, so that the trades of the others do not use up the last one's network fee;
- the rest: what was made of dollars, or brought in by a sale that Sigma made, and no order has;
- each swap that a page was asked for, from before it begins until it is known what came of it.

Whatever else is in the wallet is its owner's own, and is not swapped. A page keeps nothing but what it has not said yet. So whichever of their devices the owner opens next is told of the same swaps, and asks the app what came of them.

**The swap comes first and the order second.** So none stands without its money (but for a few rare cases: section 14), and one that is changed stands as it did until the money for the new one is there. An order takes what is there first: the rest, whichever order that was swapped for; then the owner's own coin; and only what is still missing is swapped. One that takes another's place has what was that one's.

**Why as it is placed, and not at the fill.** Sigma may trade for an owner who is away only as they have allowed, and what they allow holds no swap (section 8): a permission that did would be a much wider door. It is also the usual way: [Jupiter](https://developers.jup.ag/docs/trigger), for one, take the money for a limit order as it is placed.

**What that means for the size.** The money waits as SOL or ETH, and moves as those do. At its price an order pays its dollars at that moment's rate, and never more of the coin than was set aside for it. Has the coin risen meanwhile, an order for $100 buys for $100, and what is left goes back into dollars. Has it fallen by a tenth, it buys for $90.

**What goes back into dollars**, once an order is over:

| What is over | What it leaves |
|---|---|
| A limit buy that was cancelled, changed or ran out | What had been swapped for it |
| A limit buy that filled | What it did not need of that |
| A sale that Sigma made with its owner away | What it brought in |
| A swap that got no order: it was refused after all, or its page was closed in between | What came of it |

Only what is free of it. What the orders that still stand in that wallet are to pay with stays there, with what each of their trades costs. So does what one network fee is counted at (section 11), for whichever trade comes next; where the owner's own coin covers that, all of the rest goes back. And so does what is worth less than two dollars, the least that any trade in the app may be. What has just come in waits two minutes for an order, because its owner may be about to try once more. Then the server names one swap at a time (`POST /api/orders/back`), and the page makes it and says what came of it. One that came to nothing is asked for again after two minutes, three times at the most until something else happens there. A sale that its owner slides is the page's own to bring back, as any other sale on it is.

**What its owner has spent of it is gone from the book too.** The wallet is theirs, and so is what waits in it. The first look that can tell writes that down. An order that is over and may have traded without anybody knowing it yet has so much less, because its trade has most likely paid with it; then the rest has; and then the orders that wait, the one that was placed last first. (A look can tell where nothing is on its way there, no trade of an order that waits is being looked for and nothing has just moved. Otherwise it is looked at once more.) So what they send there later stays their own, and is not made dollars in place of what they spent. Everything of the app's that takes some of the coin and is no order is done inside `byHand` (section 13), and the server looks as soon as it is over: also while the next trade by hand is under way already, or an order is being placed. Beside those it only looks. Nothing goes back before both are done.

**While its owner is away nothing is swapped**, either way. What a stop has sold, or an order that ran out had set aside, is in their wallet as SOL or ETH until they next open Sigma on any page.

**No swap is lost sight of.** It is on the server before it begins, and is asked about until somebody can say what came of it. While nobody can, that is found out first, before another is asked for, for two minutes at the most: it may have been for this very order, before its page was loaded again. One that came in for an order that never was is the next order's, or goes back.

**No coin is counted on twice.** A book has a number that goes up with everything that is written in it. What was worked out from an older one is not written, but worked out anew: so two devices, or two orders in the same instant, never have the same coin. What is on its way back into dollars is there for nobody, and what is on its way in for one order is not another's, for the five minutes in which it can still move. An order that is placed on coin of which nobody can say yet whether a swap brought it is taken to have been paid for by that swap. And what has traded or been swapped since a wallet was read is known, and taken off.

**A moment's trouble turns nothing round.** Where the money is there and the order could not be looked at just then, it is asked for again for some seconds. After that its owner is told to try again, and the next try has what had come in.

### The money for it

**What is asked, as an order is placed.** The server reads the wallet itself, at the same moment as the price:

| Order | It is taken where |
|---|---|
| A limit buy of a launch | the wallet has the order's dollars in its chain's coin, and what is kept back for the network fee, and what its other waiting limit buys on that chain are to spend, each with what its trade costs |
| A limit buy of a stock | the account's balance covers the order's dollars, which are all that its buy takes, Sigma's fee among them, and those of its other waiting stock buys |
| Any sell | the wallet holds some of the token that no other plan is to sell, and a part of that fee. A sell in dollars needs that many dollars' worth at its level |

An order that changes another does not count the one whose place it takes. A buy's refusal gives the figures: what is needed, what is there, and what other orders wait to spend. So does that of a sell in dollars: what there is to sell would be worth at its price. The wallet's coin is counted at the rate every price here is worked out with, from two sources (section 6). The page works its dollars out at the coin's rate as it read it and the server at its own, so a launch's order is taken where the wallet is short of it by two percent of its own dollars or less. It is then for what there is. (An order for all there is can pass by that with the network fee missing. The page has the one figure its ticket goes by, and is the one to say so.) A swap takes a while, and the rate moves on: where some was just swapped for it, as much of the coin as it needed then is enough, unless that has lost more than a tenth of its worth since. Where the wallet cannot be read, nothing is placed. And where all that stands in the way is an order of theirs that may have traded without anybody knowing it yet, they are not told that nothing is there: they are asked to try again in a moment. (A page that can swap need not wait where the money of that one is all there as well: what the new order lacks is swapped for it at once.)

**Held is a count, not a lock.** The money stays in the owner's wallet, where it is theirs to spend or to send, and no order can stop that without moving it into a contract (section 8, C). What the count does is that a new order is refused where the waiting ones already need the same dollars. (Two orders on stocks that are placed in the same instant can both pass: section 14.) (A stock is paid for from the account's balance, which is Sigma's own ledger. There an amount could be locked for real. That is a posting in the ledger and is not built.)

**A trade by hand can leave it alone.** One that is paid with the coin in the wallet first, and swaps only what is missing, would spend what an order waits with, and that order would find nothing there at its price. So the app can ask how much of a wallet's coin waits for limit buys, or is on its way in or out for one (`coinInOrders` in `client.ts`): the page's engine leaves that much, and the ticket's MAX does not offer it. It holds for what their trades cost as well. And the other way round, an order leaves alone what a trade by hand has just swapped for itself: it waits until that trade is over.

**How it is shown.** Every waiting buy is in the account's list with its dollars, so a screen can add them up by chain and say so in one figure ("In orders $50"). No screen does today. The figure is drawn for the founder before it is added anywhere.

**When it is checked again.** At the fill, and not in between.

- *With the owner's slide.* The page's engine reads the wallet as it does for any market trade, and pays from dollars where the coin is gone, as that does. Where neither is there nothing is signed, and the order is ready again until its owner changes it, cancels it or its date comes. Where a sell finds none of the token that is its own to sell, the slide is turned down and says so.
- *By itself* (section 8). The server reads the wallet before each trade. A buy that is short by next to nothing spends what is there; one that is short by more is its owner's to fill, and the bell says that it is ready and that the money set aside for it is not enough any more. The exits of a buy whose tokens are gone end with it.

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

**A stock's price has a second word.** Before a stock's order becomes ready by the price of its pools, others that know what the stock costs are asked whether it is right, once in a look for all of its orders on one side (`server/witness.ts`). They are asked by the app's own check of a stock's price, the one that every purchase of a stock is held to (`src/lib/stocks/stockCheck.ts`): sources that are not those pools have to agree, and the price may be a little worse than theirs, by five percent at the most and by three where only one of them answers. It may be no more than three percent better: an order's trade is made at the market a moment later, and by a price that only one pool has it would land past what its owner asked for. Anything but a yes leaves the order as it is, and it is asked about again at the next look, for as long as its price stays past the level. The owner is not told of it meanwhile: a purchase by hand would be turned down by the same check. They are asked beside the rest of the look and have three seconds, so nobody's order on anything else waits for what others say of a stock. Nor does the next look: a look asks for nine seconds at the most, and whoever was left out by then comes first in the one after it.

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

A job runs every minute and looks every 15 seconds while it runs, give or take three by chance, so an order is looked at about four times a minute and the looks keep no fixed beat. Every live order is looked at in every look, a page at a time, for as long as a look may last. A look that runs out of time says so loudly in the job's log and writes down where it stopped, and the next one goes on from there: when there are that many, orders are looked at less often, and never the same ones left out. A page that is open on the asset asks the server to look every 10 seconds, so an owner watching the chart sees an order become ready within seconds. A run that finds the one before it still finishing waits for it inside its own minute.

Every order is judged before any slide's proof is looked for, and proofs get a fixed share of each look, a few to an account, the longest-waiting first: one owner's slides never make another owner's stop late. A run in which not one price could be read answers as a failure, not as "nothing to do".

What it can carry has been simulated and not measured on the real thing. A watcher that falls behind says so in its log, and a screen shows the orders that it does not get to as not being watched. When very many orders cross at the same moment their bells go out beside the look, twenty at a time, and each is given up after two seconds: its row is written with the order, and the bell finds it by itself a little later. Somebody who asks for something meanwhile waits for their own bell, and for nobody else's. The first thing to change, when there are that many, is writing a page's "looked at" stamps in one statement instead of one for each token.

In the worst case with nobody watching a launch: the level is crossed just after a look, seen 15 seconds later, confirmed 15 seconds after that. About 30 to 45 seconds from crossing to the bell. A stock takes one to two minutes, for its two sightings are a minute apart, and longer where others do not bear out its price.

Every order carries when it was last judged against a fresh price, and every list says whether the watcher is really running: not whether it is switched on, but whether it has finished a look in the last three minutes. A screen must draw an order as **not being watched** when either is not so; `watched` in the browser module answers that, and of a buy that is held it answers for the exits drawn on it. (An open page's own looks keep an order's price fresh, so the price alone would show an armed stop with nothing watching it once the page is closed.)

### What two sightings are enough for

- A price that only touches a level makes nothing ready. That is deliberate.
- A price past the level at two looks does. With the owner filling by hand that is the right answer: they see the chart and decide.
- A fill with the owner away stands on the same, and on a worst price written into the trade itself (section 8).

### What else an owner's fill meets

These are the venue's own rules, the same for a market trade from the ticket. An order changes none of them, and a screen may want to say them:

- **The level is a price, not a payout.** The fill also pays the venue's fee and moves the price by its own size. The order's slippage limit is what bounds it: the app's usual one, which Sigma sets and no order can change.
- **Some sales of a WHOLE position the venue turns down**, and a take profit and a stop sell all of it unless less is asked. (a) On Solana, for the seven days after a wallet claims a launch's airdrop, the early-sale tax is taken in tokens from the same balance, so about a fifth to a quarter has to stay behind to pay it. (b) A Bagwork token lets a large bag sell a fifth of itself in 24 hours. Such an order becomes ready, the slide is turned down as the same sale from the ticket would be, and it is ready again. A smaller share goes through.
- **While a venue is paused it takes no trade at all.** A stop can be ready then and has to wait for the venue.

## 7. Filling

The owner slides on a ready order. (Where Sigma makes the trade by itself, section 8 says what is different. The claim, the proof and everything under "One order is never two trades" are the same.)

1. `POST /api/orders/{id}/fill`. The browser says which wallet it will trade from; one that is not on the account's record is refused here, because its trade could prove nothing, and so is any other than the one the order is for: the one it was placed for, or, for an exit that a buy carried, the one that bought. (A stock's order is for none: the account's balance pays.) For any other sell the server counts out what is its own to sell, where a buy with a plan of its own waits or stands beside it (section 2). The server reads the price again, afresh; the level must still be reached. If it is not, nothing is traded: the order goes back to waiting if it has been ready a minute and the price is 1% back, and otherwise stays ready. If it is, the order becomes `filling`, held by one random claim, and the answer is the **plan**: side, size (dollars, a share of the position, or so many tokens, for a buy's own exit and for a sell that had its own counted out), slippage.
2. The browser hands the plan to the same engine a market trade uses: the curve or pool for a Solana launch, the Robinhood engine, the stock rail.
3. `POST /api/orders/{id}/fill/report`: what happened. The trade's id is said as soon as the network has it, and again with the outcome. This is a **claim**, kept so the proof can be looked for.
4. The server looks for **proof**: a trade that succeeded, by one of the owner's wallets, of this asset, on this side, made by this slide.

| Asset | The proof |
|---|---|
| Solana launch | The transaction itself, read from the chain: it succeeded, the owner signed it, the owner's balance of this token moved the right way, and Sigma's launchpad or pool program itself recorded a buy or a sell of this token by the owner in it. Calling the program is not enough: a claim, a liquidity move and a token's own tax all call it and move a balance |
| Robinhood launch | The transaction's receipt and logs, read from the chain: a trade event for this token, or a swap by the market's own recorded pool, by the owner, on the right side |
| Stock buy | The buy's own record on the rail, for this account and this stock, settled as filled |

The rail settles a buy when it is asked to. The page that made it asks for some minutes, and every look at the order asks as well, right before that record is read, about the owner's five oldest buys of that stock since the slide that are still open. So somebody who closes the app right after the slide has their order settled all the same, by the orders' own watcher. A look waits four seconds for it. What takes longer goes on to its end by itself, and the next look reads what came of it. After one that did, nobody waits for half a minute: they are asked about all the same. Otherwise one node that does not answer would use up the time that everybody's slides have.

One trade proves one order (a unique index holds that). What a browser reports is kept as a claim and holds nothing: only the fill itself writes the name that no other order may hold.

### A slide is about now

A phone can fall asleep between the slide and the signature, and by the time it wakes the server may have let that slide go and its owner have slid again. So a slide older than 45 seconds never reaches the engine, and the engine asks once more whether it still may sign: until two minutes after the slide, or, where an engine shows a stock's total first, 45 seconds after the owner's yes to it. **That is the last thing it asks before the wallet, with the blockhash or the deadline it signs with already set, and it asks for every signature.** Asked any earlier, a phone that stood still in the read that came after would put a deadline of now on a slide of an hour ago. What is signed at the last moment still lands while the server is holding the order for it. An engine that does not promise to ask is handed no order.

A trade the engine never asked about is not taken for this slide's either. An engine may be busy with a trade its owner is making by hand and give the slide that trade's answer. The server is then told no name, and looks for the slide's own trade by the rules below.

And a slide is one wallet's. Where it changed between a total that was shown and the owner's yes to it, nothing is bought.

A slide is dated by the clock its trade will be dated by. Where a chain's clock runs behind the server's, that is the chain's.

### The server looks for the trade by itself

About twice a minute it searches for the trade of a slide that nobody has named one for (the app's own trade records, with the chain's list for the owner's account of the token on Solana and the chain's own log of trades on Robinhood, or the rail's record for a stock), so a slide whose report never arrives is still settled. A trade the browser NAMED needs no more than the proof above, and that a sale did not sell less than half of the tokens, or of the share, that its order is for while some was left. (A sale that is sized in dollars alone is not held to that. That another wallet than the slide's was emptied says nothing of what is left.) One the server finds by itself has to pass these rules too, because the owner also trades by hand:

- **Its wallet.** The one the slide said it trades from, where it said one.
- **Its time.** From 15 seconds before the slide (two clocks differ) to the last moment that slide's own trade can have landed: two and a half minutes after the slide was over for a launch, and 15 seconds for a stock buy, whose record is written before its owner signs.
- **Its size.** A buy spent between 0.8 and 1.25 of what it was to pay: the order's dollars, or what was set aside for it, where that was worth less by then. A dollar-sized sale brought in between a half and one and a half times them. A share of a position is within a quarter of the order's own share, and never more than fifteen points off. A buy's own exit, and any sell that was handed a number of tokens, sold as many, give or take a tenth: its slide was told how many, and what its owner sells by hand a minute after a slide that they declined is another trade. A sale sized in dollars or tokens that left nothing fits too, where there was less to sell. A trade of another size is passed over: it does not fill a take profit, does not cancel its stop, and does not hide the slide's own trade. Where nobody can read how large a trade was, nothing is concluded; that is not "no trade".
- **Whose it is.** Where a trade fits more than one of the owner's orders, nobody takes it while one of their browsers may still name its own. Then it goes to the order it fits best, by its size first and then by its time. (An order whose tokens the server counted out sells just as many, so two stops of about one size are told apart. A few tokens keep a cut of every transfer: of those it is what left the wallet that counts, and not the little less that reached the venue.) An order takes one trade and a trade fills one order, so two equal slides that both traded end with one each. An order that is being cancelled or replaced takes a trade only where no other fits it better: what its owner is ending must not use up the trade of what they are keeping.
- **The oldest first.** An older trade that may be this order's and cannot be judged yet is waited for, not passed over for a newer one.

**"No such trade" has to be from the present.** One address is many nodes, and one that has stopped following the chain goes on answering, as of its own last block. What such a node lists is there. That it lists nothing is no answer about a trade made since. So every search also asks what time it is on the chain it reads. On Robinhood everything is then asked as of that one block, and on Solana no list is taken from a node that has not got as far. More than a minute behind counts as a chain that cannot be read. (It is the same minute that these rules give a trade that landed to be shown.)

### One order is never two trades

**Before a new slide, one more look.** When the last slide on an order began in the last six hours and left no proved trade, the server searches for that trade again before it accepts another. (One that a browser has named is looked for as far back as it would be checked, whichever slide of the order made it.) Found: the order is filled by it and there is no second slide. There and not to be judged yet, or not to be looked for while the last slide is not settled: the new slide waits ("Still finishing your last slide. Try again in a moment."). A sell waits up to half an hour, because it can sell nothing that is not there any more and a stop must not be held up for hours; a buy, which would be paid for twice, for as long as there is anything to search.

**A pair sells once.** A take profit and its stop sell the same position. A slide on either waits for one in flight on the other, and looks for the trade of the other's last slide as it does for its own. For half an hour, as for its own: where the source of the proof has said nothing in that time, one last look is made for the one in flight and the other can be slid. (The same half hour goes for the five slides an account can have in flight at once: one that has had no answer for longer has no place among them.)

**No order ends over a slide nobody has settled.** Before such an order is cancelled, is replaced or reaches its end date, the server looks once more for that slide's trade. Found, the order is filled by it, even if it was ended or slid on again by another request while that look was being made. (Unless that slide has named its own trade by then: the one that was only found may be the owner's own, made by hand.) (One that a sale of everything ends, or the end of its buy, stands over nothing. It ends at once and is looked for right after: a trade that is found fills it as it is, and the bell tells its owner.) There, but on its way still, or possibly the trade of another of the owner's slides, or listed by a chain that cannot show it yet: the order is kept until that is known, which takes minutes, and its owner is told to try again in a moment. (Half an hour from the slide at most, however long the trade takes: an owner's own cancel is not held up for hours.) The same for the rest of a minute in which the account has used up its searches. Where the chain itself cannot be read, an end date waits for a look that can be made; a cancel and a change do not wait. While the order stands, waiting or ready, the watcher looks again at one, two, four, eight and sixteen minutes after the slide was over and every half hour from then on, for six hours, the last time two minutes before those are over: a trade is found within half an hour of its chain answering again. (Where that last look says that there is no such trade, the slide is settled, and nothing is held against the order any more.) A look that was put off because others had the time is still due, and goes first in the next. One that met a trade which another slide's browser may still name is still due as well, and goes last: that slide has to be settled before it.

### What each failure leaves behind

"Unsettled" is a mark on the server's own record and on no screen: it brings the extra looks above.

| What happened | What the order does |
|---|---|
| The engine refused and says that nothing went out (no funds, the owner declined in the wallet) | Ready again. The server first looks once for a landed trade, in case the engine was wrong; if it finds one the order is filled by it. If that look could not be made, or met a trade that nobody could judge: ready again, unsettled |
| The engine refused and cannot say that nothing went out | Counted as sent, with no id: see that row below |
| The slide's answer is lost on the way back to the browser | The browser asks again with the same token and is given the same slide. Never a second one. If no answer comes for half a minute it takes the slide back and trades nothing |
| The trade failed on chain | Ready again. On Robinhood after one look, since a wallet's own screen can send a second time for one slide and gives back the last one's name: if the other went through, the order is filled by it. That look has to get as far as the block in which the named one failed: a node that is not there yet is asked again, for a minute. If it still is not there then, or the look could not be made, or it met a trade that nobody could judge: ready again, unsettled |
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

## 8. Who fills an order when its owner is away

An order can fill in two ways, and both are built. In the first its owner is told and slides. In the second Sigma makes the trade by itself. The founder asked for the second on 2026-12-28, by the industry's standard. It is behind a switch of its own that is off, and turning it on takes a signing key, two small tables and a setting, each of which is the founder's to give (section 15).

How others do it, as read on their pages that week: one confirmation as the order is placed, a keeper that makes the trade, no second confirmation, an end date on a limit order, a take profit and a stop that cancel each other and that begin when the limit order they came with has filled, and a stop that sells at the price there is, within a wide limit. That is what follows.

### A. Nobody signs for them. The owner is told and fills it with one slide. *(built)*

- What it is: section 7. Every order works like this while B is off, and it is what an order goes back to wherever B cannot be sure.
- Risk: none in custody. Its limit: with the owner away, a stop loss does not sell. If its price has gone back by the time they come, it waits for the next crossing.

### B. The wallet's keeper signs, on the owner's permission. *(built, switched off)*

**In plain words.** The slide that places an order also lets Sigma make that one trade. This token, a buy or a sell, a buy for no more than a set amount and for no fewer tokens than its price brings, until the order's end date. The owner's money stays in the owner's own wallet until the moment it trades. Privy, who run that wallet, hold Sigma to that: another token, another market or a transfer out they do not sign, whoever asks. The right moment, and that it is made only once, are Sigma's to keep. Cancel the order and the permission is gone with it.

So there is one slide, when the order is placed, and none at the fill.

It rests on something Privy offer for this purpose. A wallet can have a second [signer](https://docs.privy.io/wallets/using-wallets/signers/overview) beside its owner, with a list of rules ([a policy](https://docs.privy.io/controls/policies/overview)) saying what that signer may sign, and limit orders are one of the uses they [describe](https://docs.privy.io/recipes/wallets/session-signer-use-cases/limit-orders).

The code: `src/lib/orders/permit` (the permission), `src/lib/orders/hand` (what is done with it), `server/signer.ts` (the one file that asks Privy for a signature), `server/tradeSolana.ts` and `server/tradeEvm.ts` (a trade built, signed, sent and followed).

#### The list, and who writes it

There is one list to a wallet and network, and Sigma's key is put on that wallet once, held to that list. The list belongs to the wallet's owner. Sigma can read it and use it. It cannot change it: [an owned list is changed with its owner's signature](https://docs.privy.io/controls/policies/update-a-policy), which is made in the owner's own browser.

It is always written whole, so it holds what the orders that stand now need and nothing else:

1. A page asks the server what there is to sign. The server answers with figures and addresses: this order, this token, this side, so much, until then.
2. The page turns those into rules, signs the whole list and hands the signature back. Rules are made by one file that both sides have, so nothing can be put on a list but the few shapes in it.
3. The server makes the same rules from what it kept, sends them on, and then **looks**: does the list say this now, and is the key on the wallet, held to this list?
4. Only then do the orders on it fill by themselves. Until then, and whenever that look has not succeeded, they are their owner's to fill.

An order is placed first and its permission follows within seconds. An order whose page was closed in between tells its owner, as in A, until they next open the app.

| Allowed, for each order that stands | Forbidden, always |
|---|---|
| A buy or a sell of that order's token, on Sigma's own launch market or its pool | Sending coins or tokens to anyone |
| The few small steps such a trade needs: opening the wallet's own account for the token, setting the network fee, and on Robinhood letting Sigma's own market take the tokens that are being sold | Any other program or contract, any other token |
| | Signing a message, showing the wallet's key, or changing this list |

There is no rule for the second column. [What no rule allows is refused](https://docs.privy.io/controls/policies/overview).

#### Its limits, and who holds Sigma to each

| Limit | Held by |
|---|---|
| This token, this side, Sigma's own markets only | Privy |
| A buy: at most so many coins | Privy. What was set aside for it as it was placed, and not a unit more (section 5) |
| A buy: at least so many tokens | Privy. That money buys fewer once the coin has fallen, so the rule leaves room: as many as two thirds of the order's dollars bring at its own price, or at one five percent worse. Has the coin fallen so far that it brings fewer (by more than a third, with the token at its price), the order is its owner's to fill |
| A sell: at most so many tokens. For one sized as a share of the position, for a stop in dollars and for the exits of a buy that has not filled yet, nobody knows the number: only this token | Privy |
| Until the order's end date | Privy |
| The order's own dollars, and the worst price of a sell | Sigma, who write both into the trade; the market then holds to them |
| The price has really been reached | Sigma. No wallet provider knows a price |
| Once | Sigma. One claim to an order, and the trade written down by name before it is sent |

A list has room for many orders, each on another coin: for eight limit buys that carry a take profit and a stop on Solana's launch market, for thirteen in its pool, for twenty-four and twenty-eight on Robinhood, and for more of anything smaller (twenty-nine stops alone on Solana's launch market). Where an owner has more than fits, what gets out comes first: stops, then take profits, then limit sells, then limit buys, and the older before the newer. The rest tell their owner.

#### When it ends

With the order. An owner who cancels one, or changes it, takes it off the list in the same visit. One that filled, or that ended because its partner did, comes off at its owner's next visit, or at its end date: the list is the owner's to change and nobody else's. In between, what stops a second trade is Sigma's own record that the order is over.

A limit order that is given no end date has thirty days. A take profit and a stop loss have none of their own, and a permission without one is not wanted. So theirs runs for ninety days and is renewed, without a word, as their owner opens the app. After ninety days away it is over, and the stop does what every order does in A: it rings the bell and waits for its owner's slide. (The bell is in the app and the only word Sigma can send. There is no phone push.)

#### How an owner takes it back

- **Cancel the order.** Sigma's server stops at once, by its own record, up to the moment the trade has its name. The page then takes it off the list.
- **Turn it off altogether** (`permission.turnOff()`, section 13). Sigma stops at once, whatever becomes of the key, and the owner's browser then takes Sigma's key off the wallet. Only the wallet's owner can add a signer or remove one. The orders stay, and go back to telling their owner.
- Sigma can stop all of it for everyone, by its own setting within minutes, and at Privy without waiting for a deployment. No order is lost by that.

Privy's pages speak of no question of their own to the owner when a signer is added, and the kit that is installed here opens no window for it. So the words are Sigma's to write, and are drawn for the founder first. The first slide says once what it allows. Nothing is asked of Privy and no key is put on any wallet before that yes.

#### Where the key lives

Sigma has one key for this. It is not a wallet's key: it opens no wallet and holds no money. It proves to Privy that a request comes from Sigma, and Privy then hold it to each owner's list.

It is kept apart from everything else, read in one file (`server/signer.ts`), and never given out: a log names the setting and never what is in it. Privy are asked once whether it is the key that its name stands for. Where it is another one nothing fills, every order tells its owner, and the watcher's log says why. All signatures are asked for through that one file, so where the key itself is kept can change without the rest noticing.

#### The worst price a fill may have, with nobody watching

**A limit buy, a limit sell and a take profit are only ever made at their own price**, or better, within three percent: for the market's fee and for what the trade itself moves the price. It is counted on the whole trade and written into it, so the market refuses anything worse. Where the whole order cannot be had at that, it waits, and after five minutes of that its owner is told once that the price was reached. (A sell of what other plans have left is priced on its own size, and not on everything the wallet holds.) (An order that is large for its market waits for a price a little past its own. Filling one in parts is not planned: an order is one trade.)

**A stop loss gets out.** It sells for what the market gives at that moment, within a limit that widens from try to try up to a fixed one. In a crash it sells well under the stop, and that is what a stop loss is for.

Both begin at the same sightings of the price as an order that its owner fills (section 6).

#### One fill, from start to end

1. The price is reached. No bell rings: there is nothing for the owner to do.
2. The market is asked what the whole order would get now. A limit order or a take profit that cannot be had at its own price goes no further, and nothing is written.
3. The server takes the order up with the same claim a slide takes, for the wallet the order was placed for. Everything a slide has to pass, this has to pass too: its pair, its own tokens and what else is under way there, and one more look for the trade of an earlier slide that nobody can explain (sections 2 and 7). One order of an account at a time, on each chain.
4. It reads the wallet and the market again and builds the trade with its worst price in it, and a short life: about a minute on either chain. A trade that has not landed by then never will. It is tried out on a node first.
5. Privy check it against the owner's list, and sign it. What comes back is compared with what was asked.
6. **The trade is written down before it is sent**: its bytes, and then its name on the order, only if the order is still held by this claim. So a cancel that comes before that stops it, and no lost answer can leave a trade that nobody can find.
7. It is sent, the very same one again and again while it can still land. A second trade is never made while the first one can land. What became of the last one is asked for by that trade's own name, so a sale that its owner makes by hand is never taken for it. And where a slide of its owner's may have traded for the order and nobody can say, the next one is theirs too, however many slides ago that was: Sigma does not trade on top of it. (But for an order that can sell only what the last one left: one that sells everything, and a buy's own exit whose wallet has held none but what that buy brought in. It does not wait for a record that is out either: a stop must not be held up by that.) A slide of theirs that is known to have made nothing, declined in the wallet or failed on its chain, is in the way of nothing, and what they sell by hand after it is not taken for it.
8. The same proof settles it as settles a slide. Made: the order has filled, its take profit and stop begin in the same write, and the bell says that the order has filled. Not made: the order is ready again and is tried again, at once the first time and then at growing distances, a minute at the most.

**What its owner hears.** Of a fill, that it has filled. Of tries that came to nothing, nothing. After five of them, or after five minutes in which nothing could be made, or in which its price was there and then could not be read any more, one bell: it is ready, and a slide fills it. (None of a price that has left its level while the trade was under way: that one rings when the price is back.) Sigma goes on beside them, and whichever is first fills it. After twenty, or where another try would end the same (the money is not there, the chain turns this trade down, a slide of their own may have traded already), it is left to them. (If the price leaves its level and comes back, Sigma is at it again.)

**The money.** A buy turns its dollars into coins at the rate of that moment, and spends no more of them than were set aside for it. Where the wallet is short of that by two percent or less it spends what is there, less the network fee. Where more is missing, somebody has spent it (or it is one of the rare cases of section 14): the owner is told that the order is ready and that the money set aside for it is not enough any more, and it is theirs to fill. What a sale brings in waits in the wallet, and goes back into dollars as its owner next opens Sigma (section 5).

**What an owner sells by hand has to be known first.** The exits of a limit buy sell what that buy brought in. So before each trade of theirs the wallet's own history since the buy is read, from the chain: they sell no more than the least it has held since then. (Where that history cannot be read in time, or is very long, they go by what the buy brought in, and by what is there. Where a slide of its owner's is not explained as well, nothing is sold before the history has been read: it is asked for again at every look, and after five minutes of that its owner is told. Where it is too long ever to be read, the order is its owner's.) Where there is none left, the plan is over and both end. Where there was none and there is some again, only its owner can say whether that is for the plan: they are told, and nothing is sold for them.

**When very many are reached at once** several accounts are served at a time. What gets its owner out comes first in each account, and nobody's many orders stand in front of somebody else's one. An order that was not reached in one look is seen to in the next, seconds later.

#### What the data needs

Two small tables beside the four of section 12: the permission (which wallet, Privy's names for the list and the key, what was seen to be on it, whether it was turned off) and the tries (one row to an order: how many, when the next may be, and the bytes of the trade that is out). The SQL is a file of its own, additive and not applied. While the switch is off they are read for three things only: a trade that was already out; what became of the last trade that Sigma made for an order, before anything is made on top of it; and an owner who takes Sigma's key off their wallet.

#### What it does not cover

These tell their owner, as in A:

- **A wallet from outside** (a linked Phantom signs its own trades).
- **A stock.** What the owner's wallet signs there is a route through somebody else's bridge. It needs a list and a proof of its own.
- **A wallet that Privy keep on the owner's own device.** Signers work only where Privy run the wallet's key in [their TEE mode](https://docs.privy.io/recipes/tee-wallet-migration-guide). Moving there cannot be undone, and a wallet moves when its owner next signs in.
- **A sale that owes a launch's own early-sale tax.** The tax is paid by its owner's hand.
- **A buy on a launch that sells to a list of buyers**, while it does: the launch asks each buyer for a proof. Its sells are covered.
- **A coin whose token calls a program that is not one of Sigma's own hooks for it**, and a market paired against another token.
- **A Robinhood coin that left its launch market after the order was placed**, until its owner next opens the app. It gets its pool's address only then, and the list cannot name what does not exist yet.
- **A trade that would be too long for one Solana transaction.** No coin of today's makes one.

If Sigma one day pays the network fee on Robinhood, a wallet with no ETH at all still tells its owner until this is taught that way of paying.

#### What was proved, and what only a test network can show

On local chains, with the committed programs and contracts, throwaway wallets and an imitation of Privy's service that holds each request to its list as their pages describe it (`scripts/prove-orders-solana.ts`, `scripts/prove-orders-robinhood.ts`): a limit buy with a take profit and a stop, placed once and never touched again, on the launch market and in the pool; one whose coin graduates before its take profit is reached (on Robinhood its owner opens the app once in between); orders of people who have dollars and none of the chain's coin, with that coin worth less, or more, by the time that they buy, one whose money was spent meanwhile, and what each of them leaves to go back; that trades outside the list are refused, nearly all of which the chain was shown to take otherwise; one trade only with two servers at it in the same moment; lost answers of Privy's and of the node's; a permission that is over, and one that was turned off; a cancel at the last moment; and a sale by hand before the stop.

What is left is what an imitation cannot say. `scripts/spot-orders-privy-check.ts` asks Privy's own service, with throwaway keys and empty wallets and without sending anything to a chain: which mode a wallet is in, that each trade the app makes is signed, and that everything else is refused: a trade that is wrong in one thing, for each condition of each rule, the other ways to sign or to send that their kit offers, and what the app's own secret could ask for without the key. Its head says how to read what it prints. Its owner is a key and nobody with an account, so how a page signs is seen after it, in the first real orders on the test networks, Robinhood's before Solana's.

What a signature costs is on [their pricing page](https://www.privy.io/pricing): fifty thousand a month are free, and past that it is a cent each and a base fee of $2,000 (as read on 2026-12-29).

### C. The order is held on chain: the funds or tokens sit in a program with the order's rule, and anyone may fill it when the rule is met.

Not built. It is the only way to a fill with nobody there in which Sigma holds no key at all. It takes new program work on both chains with its audits, and an on-chain price for SOL and ETH. The funds are locked while the order rests, and tokens held in escrow are not in their owner's wallet, where holder shares and the paper-hands rule would see them gone.

### D. Sigma keeps a key for the user's wallet.

That is custody. Not built and not planned.

## 9. Fees and diamonds

A fill is a market trade through the venue's own engine, so **it pays exactly the fee that trade pays and earns exactly the diamonds that trade earns.** This folder adds no fee, no reward, no fee code and no points code; there is nothing here that could charge or credit differently.

One thing a reader should know, which this work does not change: the points engine today records diamonds from bonding-curve trades and perps fills. A fill on a graduated pool, on Robinhood or of a stock records none, exactly as a market trade there records none. That is points-engine work.

## 10. Gas

The fill's network fee is whatever a market trade's is today (the owner's wallet pays; sponsorship, where it is on, is an operations switch). Nothing new. A trade that Sigma makes by itself is paid for by the owner's wallet on both chains.

An order on a launch is taken only where that fee is there beside its own money, and where the coin for an order is made of dollars, its fee is made with it (section 5). How much is kept back for it is an amount Sigma sets for each chain (section 11), to be set to `0` where Sigma pays. Many orders can wait in one wallet, and each has its own trade to pay for: so each limit buy that waits has what one trade costs set aside beside its dollars (`EACH_TRADE`, about what a first buy takes on Solana, where it opens two accounts, and more than enough on Robinhood). Nothing is, where Sigma pays and orders do not fill by themselves.

Who pays the fee of a trade that Sigma makes is an operations matter that follows the margin. It must never be an argument of a contract.

## 11. Switches, caps and limits

Three switches, each **off unless set to `1`**:

| Setting | On means |
|---|---|
| `SPOT_ORDERS_ENABLED` | Ready orders can be filled, and new ones placed where the second is on too |
| `SPOT_ORDERS_WATCH_ENABLED` | The watcher evaluates orders, and new ones are taken (needs the first one on too: an order is only kept where it can be watched) |
| `SPOT_ORDERS_AUTOFILL_ENABLED` | Orders fill by themselves (section 8). It needs both of the above, the two settings below and the third SQL file; without all of them nothing changes. It counts on the live deployment, and never on a preview |

The key Sigma asks Privy for signatures with, which counts only with the third switch:

| Setting | What it is |
|---|---|
| `SPOT_ORDERS_SIGNER_ID` | Privy's name for the key (their "key quorum" id). Not a secret |
| `SPOT_ORDERS_SIGNER_KEY` | The key itself. A secret |

Two amounts, both of which can be left out:

| Setting | What it is |
|---|---|
| `SPOT_ORDERS_FEE_SOL` | What a wallet must keep on Solana for the network fee, in SOL, beside what an order costs |
| `SPOT_ORDERS_FEE_ETH` | The same on Robinhood, in ETH |

`0` where Sigma pays the fee. Left out, or not an amount from 0 to 1, it is what the ticket's own MAX leaves behind, and nothing on Robinhood while the app has its fees paid there. (On Solana it is kept until the setting says `0`.) A trade that Sigma makes by itself is paid for by the wallet in every case, so what the ticket's own MAX leaves behind is kept back for it where Sigma pays for slides, and a limit order waits while Robinhood's fee is higher than that (or than the setting, where that says more). A stop does not wait for a cheaper moment.

One more is the app's own: `SOLANA_RPC_URL`, the Solana node that the server asks. Without it the app's public one is asked, which will not do for a watcher on mainnet. It is asked once which network it is of, and one of another network is not used. (On Robinhood the app reads `ROBINHOOD_RPC_URL` already.)

All seven are a deployment's settings, so a change takes effect with the next deployment: a few minutes, not an instant.

**A pause keeps every waiting and ready order exactly as it is and stops judging it.** Nothing is cancelled by a pause and nothing becomes ready during one. Cancelling always works. Listing always works: every live order and every buy that is held is always in the list, with the 200 that ended last, and every list says whether orders can be placed and whether they are really being watched. When the watcher comes back, each order is judged against the price then. The one thing a pause does not stop: a slide the owner already made, or a trade Sigma has already sent, is still proved or let go, so no pause leaves an order filling for ever. With only the third switch off again, every order goes back to telling its owner.

With both unset (the default), nothing can be placed or filled, every list says so, and the browser module reports the asset as not available, so no screen offers an order. Before the SQL is applied the routes answer "not available yet" instead.

Caps: $15,000 per dollar-sized order (the ticket's own ceiling), $2 smallest, as for any trade in the app, 50 live orders per account, one limit order per asset (`MAX_LIMIT_ORDERS_PER_ASSET`, the one number to change if a desktop is to show more; the one thing to settle before that is written beside it), five slides in flight at once. Slippage is one figure of Sigma's for every order (`ORDER_SLIPPAGE_BPS`, the app's usual one). A sell sized as a share has no dollar cap: it sells that share of what is its own to sell in that wallet (section 2). A share is a whole percent, because that is what the engines sell. Rate limits per account on every route.

## 12. The database

Four new tables and three new enum types, plus one new value on the bell's type. **Not applied. Needs the founder's yes.** Additive only.

- `prisma/sql/2026-12-23-spot-orders.sql`: `SpotOrder` (63 columns), `SpotOrderEvent` (7), and for the book of section 5 `SpotOrderCoin` (8, one row to a wallet) and `SpotOrderSwap` (12, one row to a swap), their indexes and foreign keys, and by hand: one live take profit and one live stop loss per account per asset (the ones a limit buy carried are not counted); only a limit buy carries a gain and a loss, and only one that filled is put away; one trade proves one order; an order is `FILLED` only with its proof; an order is `FILLING` only while a slide holds it; the size fits the kind; a stock's order says how many shares its token stood for, and a launch's does not; a launch's limit buy, and nothing else, says how much of its chain's coin was set aside for it; a swap is over exactly where it is known how much of it moved; the level and the placed price are over zero. And all four have row-level security and no policy: nobody but the app's own logins reads or writes them.
- `prisma/sql/2026-12-23-spot-orders-notification-type.sql`: one statement, `SPOT_ORDER` on the bell's type, run after the first file.

Orders that fill by themselves (section 8) need no further column here. They have a third file, `prisma/sql/2026-12-29-spot-order-permits.sql`: `SpotOrderPermit` and `SpotOrderTry`, one unique index, four checks and two foreign keys, closed in the same way. It is run after the other two, and only that part of the system waits for it.

None of the files has run on a real PostgreSQL yet. What was checked is the SQL against the app's own schema, column by column (the gate does that on every run), and the store over a model of the database's locking.

The `Notification` table gains no column: a bell row is tied to its order through the order's history line. So every existing read of the bell is untouched whether or not the SQL has been applied.

Until **both** of the first files are applied the feature stays dark: the routes answer "not available", the watcher's job says it has nothing to do, and the bell works as before. (Both, because with the tables and without the bell's type an order could be placed and could never ring.)

One caution for later. Once an order has written a bell row of the new type, an older build reading the same database does not know the type, and its database client is expected to refuse that owner's whole bell. So this build, or a later one, has to be running before the switches go on, and after that a roll-back goes no further back than this build.

## 13. What the screens get

`src/lib/orders` is the browser's side. A screen calls two hooks and never a route. The full contract is at the top of each file; this is the part a screen has to respect.

### One asset: `useSpotOrders({ chain, address })`

`chain` is `solana`, `robinhood` or `base`, and `address` the bare mint or contract. Pass `null` for a demo token or one Sigma does not trade.

| It gives | What a screen does with it |
|---|---|
| `available` | Hides everything about orders while this is false. It is true only after the server's list has answered, and then only if a new order could be placed here or one that stands is there to be seen and taken down |
| `canPlace(kind)` | Offers a kind's control only where this is true. A stock takes a limit buy and nothing else, because no order sells a stock |
| `chart` | Draws these, in the chart's own shape: the orders that can still act, and the buys that are held, with how many tokens each brought in, for how many dollars and at what price (`held.tokens`, `held.usd`, `held.entryUsd`). A buy and the two exits it carries are ONE order there, before it fills and after. There can be two limit orders in it for a while: a trade that is found late fills an order that had ended, and what it bought then stands beside the order set since |
| `justFilled`, `sawFill(id)` | Says once that an order has filled: what it bought or sold (`fill.tokens`), for how many dollars (`fill.usd`), at what price (`fill.priceUsd`) and when (`fill.filledAt`). An order is in `justFilled` for an hour after its fill, or longer where this browser had last seen it standing, until `sawFill` is called for it |
| `orders` | Reads an order's state here: `status`, `trigger`, `fill`, `closed`. On a stock every price is dollars for one share and `fill.tokens` is shares; after a split the order's own level has changed by itself |
| `watched(order)` | Shows it wherever an order is drawn as armed. It turns false by itself when nothing has priced the order for three minutes, or when the watcher has stopped |
| `place(draft)`, `cancel(id)`, `clear(kind)` | Each waits for the server and can refuse, with a sentence to show. A draft on a launch names the `wallet` the page trades with, and one whose money is not there is refused (`NOT_ENOUGH_FUNDS`, with the figures unless only the network fee is short, or `NOTHING_TO_SELL`), as is a second limit order (`TOO_MANY_ON_ASSET`). Once one is answered the next `place` is a new order, so its button is disabled until the answer is back, and what it answers with is read for its `status`: it can have ended meanwhile. To CHANGE an order, `place` the new one whole with `replaces` set to the old one's id, and never cancel first: refused, it leaves the old one standing. For a limit order that is the id of whichever one stands there, a buy or a sell. (For a take profit or a stop the hook names what it shows by itself.) On a stock the draft carries what the chart showed as the level was set (`seenUsd`). `cancel` takes down an order that waits and never touches a buy that has filled, nor what has taken an order's place since (`CHANGED_SINCE`: show what stands now). `clear` never touches a buy's own exits |
| `putAway(id)` | For a buy that has filled: it is held no longer, and its take profit and stop end with it. After a sale by hand of what it brought in, and for one that was still filling at that moment, once it has filled. It is asked until it is answered: a buy that nobody puts away keeps its place on the chart, until its owner sets another limit order there and its wallet is found empty (section 2). So where a new limit order is refused because a buy that filled is still open there, the screen offers to put that one away: its owner may have sold it by hand already |
| `fill(id, trade)` | The one slide, through the page's own trade engine. The engine must be the one for this asset |
| `system.fillsWhileAway` | Whether orders fill by themselves on this deployment at all. While it is false, no screen may say that Sigma trades for the owner |
| `fillsItself`, on every order and on each exit of a held buy | Whether THIS order will. True: nothing is asked of its owner, and a ready one shows "Buying…" or "Selling…" and no slide. False on a ready order: the slide is offered. It is false in the first seconds after an order was placed; while nobody knows what came of a slide on it, or on the other one of its pair (one that has been in flight for more than five minutes counts as such), but for one that sells everything; and on a ready order whose owner has been told, though Sigma goes on beside them: whichever is first fills it |
| `permission` | The owner's yes to all this: `of(wallet)`, `allow()`, `turnOff()`, `busy`. See below |

**The permission.** `permission.of(wallet)`, for the wallet the page trades with, is one of these, and `null` until the server has answered:

| It is | What a screen does |
|---|---|
| `"none"` | Says nothing of it. Orders do not fill by themselves here, or not from this wallet |
| `"new"` | Their owner has never been asked. Before the first order is placed the screen says once what the slide allows, and the slide that agrees calls `permission.allow()` and `place(draft)` together. An order is placed whatever becomes of `allow()`: until its permission has been seen it is its owner's to fill |
| `"on"` | Nothing. Orders are placed as ever, and the rest happens behind the page |
| `"off"` | They have turned it off. It may be offered again somewhere, and is not asked at every slide |

`allow()` and `turnOff()` each wait for the server, and `busy` says that one is at work. The page's own side of the work (putting the key on the wallet, signing the list) is done by the hook: as the account signs in, after every order placed, changed or taken down, and once an hour on a page that stays open. As a page is opened it also looks whether the key is still where it was put. Where the screens with orders are not opened for days, the app sees to it once a day from whatever page its owner is on.

**While nobody answers, they go on asking**: `place`, `cancel`, `putAway` and `clear` for two minutes, and the control goes on saying what it is doing. After that the result is `UNANSWERED` with `unsure` set, for the code and not for the owner to read. Trying again is safe: the same order placed again within ten minutes of being told so is the same request, and the server answers with the one it already made, if it did. A page that slept through all of that asks for nothing when it wakes: what was tapped this morning is not done this afternoon.

A try that was lost on the way may still be at work on the server, and may place the order after the next try was refused. So after a lost try a refusal is told to the owner only once that first one can no longer be running, a minute after it was given up on, and until then `place` goes on asking. (What is wrong with the order itself, such as its size, was wrong with every try, and is told at once. So is that the position has been sold already, or that its owner has asked for something else since.) After two taps for two different orders a screen goes by the answer to the last one: the older can be refused (`CHANGED_SINCE`) when the newer has been placed. A second tap on the same order waits for the call that is at it already, and is told the same, unless its owner has taken that one down or moved it in between: then it is a new one. If it asks for another end date, the order is then changed to that, in one step and once, however many taps ask for it; of several that ask for different ones, the last has its way. An end date that a draft leaves out is the usual one, and not whichever was asked for before.

What `fill` resolves with. Only the first means that the order filled:

| Result | Meaning |
|---|---|
| `filled` | The server has proof of the trade |
| `working` | The server is looking for the trade. The control goes on saying "Buying…" or "Selling…" until the order moves, and it moves by itself |
| `ready-again` | The slide came to nothing and the order is live again |
| `confirm` | A stock's all-in total, from an engine that shows it before it is spent. The screen calls `confirm()` or `abandon()`. (The phone's shows none: its one slide buys what the order says) |
| `refused` | Nothing was traded, and the engine was never called. Its `code` says why: the server's own refusals (`WALLET_NOT_LINKED` and `OTHER_WALLET` among them), `NETWORK` where nobody answered, or `OTHER_ASSET`, `PRACTICE`, `NO_ENGINE` (it does not promise to ask before it signs), `UNTOLD` (what became of the last slide could not be told to the server yet) and `UNANSWERED` (the wallet has not answered the last slide yet) |
| `closed` | An order that ended some other way meanwhile |

**What the page's engine owes:**

1. **`mayHaveSent` on every refusal.** `false` is a promise that nothing went out (it was refused before anything was signed, or declined in the wallet), and the order is offered for another slide on that word. Anything else counts as sent: the control says "Buying…" and the server holds the order for some minutes while it looks.
2. **`mayStillSign()`, the last thing it asks before the wallet**: after its last read and its last question to the owner, with the blockhash or the deadline already set, and once more for each signature. On false it signs nothing. `asksBeforeSigning: true` is its promise to do so.
3. **`onSent(id)`**, called with the trade's signature or hash as soon as the network has it or may have it, before it is waited for, and not where the node turned it down. The one exception is Robinhood, where a second one may be out for the same slide (`another` in `evmTradeCore.ts`): then only once it is known which of them went through.
4. **`wallet`**, the address it signs with. On a launch it has to be the one the order is for (section 7). It has to be on the account's record, where the app puts it in the background after sign-in. Until it is there no slide from it is accepted.
5. **A sale of so many tokens** (`{ tokens }`), for a buy's own exits, and for any other sell in that wallet while a limit buy that carries its own waits, is ready or is being filled there, or an exit of one stands. It is counted against what is held as it trades: that many, or all there is (`tokensToSell` in `fill.ts`). Where the answer is all there is, it sells its raw balance, never that number turned back into base units, which can come out a hair over.
6. **A trade of its own for each slide.** The phone's engine makes one trade a side at a time, and gives whoever comes meanwhile the answer to the one that is running. That is right for its own button. An order's slide has to be refused instead (`mayHaveSent: false`), and told that the last trade is still going through.
7. **An order's dollars are all that its buy takes.** A stock's have Sigma's fee in them (`amountIsTotal` in `useStockBuy.ts`). With the fee on top, a buy would ask for more than the order says, and than its owner's balance was found to have.

The phone's engine does the first of these, and the last. The other five are what its code needs before `fill` is wired.

A report the server has not answered is kept in the tab and sent again from whichever orders screen is open.

**When the page asks.** Every 10 seconds while the asset has a live order and the tab is on screen; once a minute otherwise, and every five minutes at the slowest where orders are not on offer, so that a page comes right by itself. "Not on offer" has to be heard three times, seconds apart, before live orders leave the screen.

### Dollars: `useSpotOrders(asset, { dollars })`

`dollars` is the app's own two swaps (`DollarSwaps` in `dollars.ts`), which this folder calls and does not build:

| The app gives | What it does |
|---|---|
| `before({ key, chain, wallet, units, by })` | At least so many units of the chain's coin, made of the owner's dollars. It answers once they are in the wallet, with how many came in: `{ ok: true, units }`. Or it says why not, in the words that the owner reads: `{ ok: false, message }` |
| `after({ key, chain, wallet, units, by })` | So many units made dollars again, and no more. What the swap itself costs comes out of them. It answers as soon as they have left the wallet, wherever the dollars are by then: `{ ok: true, units }` with how many went, or `{ ok: false }` |
| `movedBy(key)` | What has come of the swap with this key, `before` or `after`, on whichever of its owner's devices it is asked: how many units came in, or went. Zero where none did and none ever will. Null while that cannot be said yet. `"never"` where nobody has heard of the key |

- **One key is one swap, for good.** It is asked for once, and never again under that key. A new try has a new one. (The key is the server's own name for the swap, in a form that the app's engine takes.)
- **`movedBy` knows of a swap before anything of it is signed, and nothing of it is signed later than `by`**: thirty seconds after it was asked for, by the page's own clock. That is looked at right before the signature, because a phone may have slept in between. One that is too late by then is never made. After a minute a key that nobody has heard of counts as a swap that never was.
- **How many moved is the swap's own figure**, and never a difference between what was in the wallet and what is: something else may have moved there. It is never less than nothing.
- **What a swap back takes out of a wallet has left it five minutes after it was asked for, or never does.** Another order is counted on it by then.
- **`before` may be asked for a few cents**, a network fee, and then brings as much as the smallest swap does.
- **One may be asked for while another is under way**, on another page or for another order. It waits for that one, and `movedBy` knows of it while it waits.
- **An answer can be lost with the swap made all the same.** So while `before` or `after` says nothing, `movedBy` is asked every quarter of a minute, and the first word counts.
- `place` takes as long as the swap does, and that is minutes at the worst. The control goes on saying what it is doing, and only the answer says that an order stands. One whose turn comes later than five minutes after its owner's tap is not placed, and says so.
- What goes back needs nothing from a screen. The hooks see to it as something ends, and `useBringBack(dollars)` (`useDollars.ts`), a hook that the app's shell has once for whoever is signed in, does the same on every other page. Without it, what a stop has sold waits until its owner opens a page with orders on it.

**The page's own trades are done in `byHand(run)`** (`useDollars.ts`), every one that pays with a chain's own coin, and every payment out of the wallet: a buy, a sale, a send. It calls `run` at once and hands back what that answers. The server looks at the wallet as soon as that is over, and again after three seconds and after twelve, for a node that is behind; and some seconds after a swap back has ended, because nobody can tell what else is gone while one is on its way. Until those three seconds have passed nothing goes back, and a limit buy that its owner asks for waits, for two minutes at the most. A sell waits for twelve seconds at the most: a stop is to stand, and takes no more of the coin than a fee. (That is for all of the tries that one order takes, together.) What is swapped for such a trade is swapped in there with it. (An order is placed after it and not in it: it would wait for its end.) Where the page's engine does this itself, around its own buy and sell, the slide on a ready order has it as well.

**And they have to know what is taken.** `coinInOrders(chain, wallet)` (`client.ts`) answers with the coin in that wallet that waits for limit buys and what their trades cost, in base units, and with what is on its way in or out, or has just come in for one. It is asked right before the trade is signed. The engine leaves that much alone before it swaps for a trade by hand. On an order's own slide it names that order (`{ but: id }`), whose money that trade is to be paid with. Where nobody answers it counts as nothing: at its price that order is its owner's to slide, and is paid from dollars then.

Without `dollars` an order is paid with the coin that lies in the wallet, and nothing is swapped.

### The whole account: `useAccountOrders()`

Every live order of the account, every buy that is held and the 200 orders that ended last, on any asset, with `cancel` and `putAway`. It takes `{ dollars }` as the other does. No screen uses it yet.

### The bell

A launch's row leads to its own page with `?order=<id>`. A stock has no page of its own, so its row leads home, with the same `?order=<id>`. **No page reads `?order=` yet.** On the phone's alerts page an order has a row as everything else has (`components/alerts/phone/alerts.ts`): one that has filled says "Limit order filled", with its dollars and its price below, and a stock's opens its chart.

Every row is worded from the order as it is when the row is read, but only the newest of an order's rows speaks of how it stands. One that was ready three times and filled once has one row that it filled, and two that its level was reached. On the phone's page, whose rows stand by their time, the first of them has the time of the fill, or the time at which the fill was found where that was later: the bell rang for it then.

### What the phone page has to change

The phone's `useTokenOrders` is the one place to connect. The order's shape there needs nothing new: what a screen drafts and what the chart draws are the shapes it has today, a buy's two gains and its fill included. The page passes its chain, its bare address and the wallet its engine trades with, and placing and cancelling become answers from a server, which can refuse and take a moment. A new limit order names the one that stands as the one it replaces, whichever kind that is. Selling by hand what a held buy brought in is a sale of that many tokens (`held.tokens`) and not of so many dollars. The page then puts that buy away, and does the same for one that was still filling, once it has filled. Where that sale left nothing at all, it also clears the asset's own take profit and stop.

## 14. What was audited, and what is open

The system was audited, area by area, by agents who had not written it: the core rules, the routes and the watcher, the browser's side, the prices, the store and its SQL, and the proof of a fill. What was rebuilt afterwards was audited again, and what that round found was mended and run through its own scripts once more. The part that fills orders by itself had an audit of its own, by five who had not written it: what an owner signs, the key and its one door, what decides on a trade, what makes it on each chain, and how it is all wired and switched. What was mended after that was read once more by three others, and what was mended then by a fourth. Orders in dollars were built twice: what a reader found in the first design, which kept its notes in the browser, is why the server keeps the book. The second one was read by two others who were new to it, one after the other, and the second of them looked once more at what was mended after that. The last changes, among them the second word on a stock's price, had a reader of their own, who read what was mended after that too. What came of all this is in the rules above and in the self-checks: twenty-eight of them, run by the gate, among them one that runs the server's own files as they are against stand-ins for the chains, the feeds and the database, and one that tells thousands of random stories of an owner, a price and a trade, and counts what was bought and sold in each.

What is open, and why:

- **Orders that fill by themselves have not met Privy's own service yet** (section 8). They were proved against an imitation of it. What only the real one can say is listed there, with the script that asks it.
- **No real database, wallet, chain trade or phone has been through it.** Everything ran against stand-ins, and against real trades read back from the public chains. The first run on the test networks is the next step once the SQL is applied: through the address the app really uses, which is many nodes and some of them a little behind, and with a phone that loses its connection on the way.
- **What an owner buys by hand the server does not know of.** A sale of everything out of one wallet ends the asset's own take profit and stop unless a limit buy is held in another. Tokens bought by hand into a second wallet do not count. The app trades each chain from one Sigma wallet, so this does not come up today.
- **What an owner sells by hand it does not see either.** A limit buy whose tokens were sold that way is over once a page says so, or once the wallet is found to hold none of the token. Sold beside others of the same token and never told, it stays open until a page puts it away, and its two exits with it. (Before Sigma sells for such an exit by itself, it reads the wallet's own history: section 8.)
- **A fill is not held to the order's level.** It meets the market with the usual slippage, as a market trade does. That is right for a slide the owner makes looking at the price. A trade that nobody is watching has a tighter rule (section 8).
- **The two swaps have not been met yet** (section 5). Orders in dollars were proved against an imitation of them: on both chains, run on one machine, and in thousands of random stories of swaps that fail, come hours late or are never answered, of nodes that are behind, and of pages that are closed in between. The first real one is on mainnet, because the dollars are.
- **An order can stand without all of its money**, in a few cases that are rare, and no money is lost by any of them. What its owner had spent by hand a moment before was not shown yet by a node that was behind; or they traded by hand in the very second of the slide, or a trade of theirs took longer than the two minutes that an order waits for it. Or a swap took longer than two minutes with nobody able to say what came of it, and what it brought in was counted for another order of theirs meanwhile. Or some cents are missing, a network fee: of a trade that nobody has looked into yet, or of the last of several small orders on a day when the network asks for many times its usual price. The one that finds too little there at its price is its owner's to fill.
- **What was swapped can stay as coin**, in two cases that are rare too. A swap is not heard of for a while, the owner's own coin pays for the order meanwhile, and then the swap comes in: as much of it as that order had stays in the wallet as SOL or ETH. Or an order has ended because its trade could never be proved, and it had not traded. (It could be swapped back only by a rule that might swap their own coin another time.)
- **Some of an owner's own coin can be made dollars**, where what had been swapped was spent, and some of their own came to that wallet before any look could tell. Nobody can tell the two apart then. It takes a payment made somewhere outside Sigma; or one made while a swap or a fill of theirs was still on its way in that wallet, or had just come in for an order that is being placed, which is over in some seconds; or an order that Sigma filled with what waited there for another, its own having been spent; or one that its owner took down after its slide had traded, where the wallet had said that nothing was sent and the chain could never be read. What it brings is in their balance.
- **The money is counted and not locked** (section 5). Two orders on stocks that are placed in the same instant, from two devices, can each be told that the same dollars are there. The fill looks again, so nothing is spent that is not there. On a launch the second one is judged anew.
- **A wallet can be ahead of its chain's list of trades.** A limit buy lands, its browser is closed before it could name the trade, and for some seconds the wallet shows the tokens while the list does not show the buy. A sell of the rest that is slid in those seconds counts them with the rest and sells them with it. It lasts for as long as that list is behind, a minute at the most: one that is further behind is not believed. A trade that Sigma makes by itself has its name before it is sent, so it cannot come up there.
- **A stock's order can stand at its level and not become ready**, for as long as other sources do not bear its price out, or none of them can be read (section 6). Some stocks have only one source beside their own pools.
- **A Solana trade whose log the network cut short cannot be proved.** Its order ends without a fill after an hour, though the trade was made, and the bell says that it ended. Trades of the size the app makes are not known to run into it.
- **One look is one write after another.** The more orders are reached in the same moment, the longer the last of them takes to ring. The first thing to improve, when there are many, is to stamp a page of orders in one statement.

## 15. What waits on the founder

1. **Orders that tell their owner:** the two SQL files of 2026-12-23 (section 12), applied by hand after a yes, and the first two switches (section 11).
2. **Orders that fill by themselves**, on top of that:
   - a look at Privy's dashboard: do the app's wallets run in the mode that signers need, and if not, a yes to moving them there, which cannot be undone;
   - a signing key, made in that dashboard, and its two settings;
   - the third SQL file, applied by hand after a yes;
   - the words of the one moment in which an owner is told what their slide allows;
   - one run of `scripts/spot-orders-privy-check.ts`, then the first orders on the test networks;
   - the third switch.
3. Whether the watcher's default pace (four looks a minute while orders are open) is the right spend.
4. How long a limit order lasts when its owner sets no end date. Built as thirty days; the number is one line. A screen can send any date from a minute to a year ahead.
