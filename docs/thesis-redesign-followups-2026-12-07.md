# Thesis redesign — follow-up pass (flagged 2026-12-07)

The founder reviewed all sixteen designs in review mode (https://claude.ai/artifact/EYVqDkALux7DGQR8YmH8mV; verdicts and notes live in that page's store under `reviews/<board>`).

Shipped to beta in this pass: the accepted designs only. Nothing below is built now. Founder, 2026-12-07: "Flag every refinement discussed in the review notes for a follow-up pass … Do not rebuild or re-litigate any of it now." The aim is to refine from live behaviour in beta instead of static previews.

## Verdicts

| # | Design | Verdict |
|---|---|---|
| 1 | Create Thesis — made from scratch | Refine |
| 2 | Create Thesis — just opened | Refine |
| 3 | Create Thesis — one search across every asset | **Accept** |
| 4 | Create Thesis — opened from the toast | Decline |
| 5 | Create Thesis — a perp, leverage to pick | Refine |
| 6 | Create Thesis — market attached | Refine |
| 7 | Create Thesis — words and stance disagree | Refine |
| 8 | For You — trades and theses | **Accept** (the note says "Accept it"; the stored verdict was left empty) |
| 9 | A published thesis — the full row | **Accept** |
| 10 | The repost — quote a thesis, then add your own | Refine |
| 11 | On the chart — a thesis pinned at its posting price | Refine |
| 12 | Dock closed — the feed, a market icon hovered | Refine |
| 13 | Thesis market dock — as live in beta | **Accept**, flagged incomplete |
| 14 | Thesis market dock — bet ticket open | Refine |
| 15 | Post-trade toast | Refine |
| 16 | On a phone — timeline, bottom sheet, toast | **Accept**; mobile gets its own pass |

## Follow-up items (the founder's list, with the review notes they come from)

1. **Market icon states** (designs 1, 2, 6). The icon right of Post Thesis starts blue, with a small "add market" tooltip on hover. Clicking it turns it green. Anyone can click a blue add-market icon on any thesis later to attach a market the same way.
2. **Post-trade prompt layout** (design 15). Small X close button top left; a wider, shorter card; the market icon to the right of the profit figure; on mobile it slides in from the top, on desktop from the right edge toward the left. Rename "post-trade toast" to "post-trade prompt" everywhere.
3. **Quote-tweet vertical column** (designs 10, 12). Rook clicks the green icon on Mono's thesis, the semi-expanded dock opens docked to the side with Mono's entry, target and market, Rook takes the opposite side and executes; that fill triggers the Create Thesis prompt pre-filled with the pair, the opposite direction and Rook's trade numbers as read-only context. Rook's thesis and card render on top, Mono's original nests directly below as the quoted reference: one vertical column. Rook's card matches Sable's and Dexter's layout exactly; leverage (3×) sits next to LONG; Mono's quoted text goes above Rook's card as a nested quote.
4. **Leverage removal** (design 5). No leverage field on a thesis. A thesis spawned from a completed trade shows the trade's leverage as read-only text; a standalone thesis shows none. The direction buttons follow the spawning trade: a short greys out LONG, a long greys out SHORT.
5. **Greyed-out market icon beside LONG and SHORT** (designs 1, 2). It stays greyed in the modal, a preview of the market state, with a gap between it and the metric bubble.
6. **Resolution section with expiry presets and seed amount** (designs 1, 2, 6). Clicking the add-market icon grows the same modal downward (one modal, two heights): presets 24 hours, 7 days, 30 days; a custom date picker; a one-line resolution condition ("price above entry by close"); the button becomes "Create Market Thesis"; a seed amount field at $100 USD that the author puts into the escrow contract to open the market. Entry auto-fills from the search pick; Target and Exit inputs sit below the LONG / SHORT row.
7. **Mobile bottom sheet** (design 16). Mobile gets its own dedicated pass.

## Other notes from the review

- **No default stance** (design 7): LONG and SHORT both start greyed with no default; the trader picks one. The mismatch warning fires only after a pick when the text contradicts it.
- **Chart** (design 11): reuse the existing meme callout bubble used for trade callouts, green for long and red for short, pinned at the posting price; inside, the avatar initial, a thesis text snippet, entry and target; a click expands the full thesis card; Pump.fun's callout style.
- **Market dock** (designs 13, 14): accepted for now, flagged incomplete. It needs a full pass: position rows, the YES / NO buttons, the chart treatment, and how the dock opens from the green icon on the timeline. Designs 13 and 14 are one screen; the bet ticket drawer is an interaction on it, not a separate state.
- **Declined** (design 4): Create Thesis opened from the toast, as drawn.

## What this pass shipped, and what it did not

Shipped (designs 3, 8 and 9; 13 stays as it is live; 16 only by scaling):

- **Create Thesis** (design 3): one search across perps, stocks, Sigma memes and NFT collections with category tags; Long / Short with no default; an optional Target; the chart square and the market square are indicators only. It opens by itself after a filled perps order on the test network that opens or adds to a position. (It also opened from the rail's Create menu as "Create Thesis", the renamed "Create Callout", until the founder retired that item the same day; see the last section.)
- **The thesis row** (designs 8 and 9): the post's text, the 136 px bubble (Position and Profit), the metrics card (Entry, Target, Exit, the stance and a perp's leverage) and the blue market icon; ◆ takes the 📣 slot in the action row on thesis posts.
- **Storage**: a thesis is a Callout row (the callout store, renamed Thesis in the product) linked to its Post; ten nullable columns in `prisma/sql/2026-12-07-thesis-posts.sql`.

Not in this pass (known gaps, each a later decision):

- **Diamonds at posting.** R2: a thesis pays diamonds only when it hits a multiple. The burst after Post Thesis carries the Diamond Points every top-level post earns (CREATE_POST 3, ×2 for subscribers), not a thesis reward. Payouts at multiples are not wired: thesis rows are stored RESOLVED, so the resolve cron never tracks them yet.
- **Position and Profit** come from the author's live perps position on the test network, on the thesis's side. Memes, stocks and NFTs show "—" (no holdings read yet), and so does a closed position. Test-network dollars carry no marker on the row.
- **Entry** for a stock is "—": the only venue mark is per raw token, and xStocks carry a scaled-UI multiplier, so it is not a share price. NFT entry is "—" (no reliable floor). A perp posted without a fill takes mainnet's mid; one posted from a fill takes the test network's fill price.
- **Search rows**: stocks show "—" for price (design 3 drew a price and a 24h change; no client price route exists), NFTs show "—" over Floor.
- **The other Call surfaces** (the token header's Call, the dock's Call $TICKER, the dashboard tile, the profile's Call Outs tab, chart bubbles, the calls leaderboard) still run today's call flow (+100 at posting, the 6-hour cooldown). Folding them into Thesis is the consolidation, not done here.
- **Trades without a thesis are not posted.** Closing the popup after a fill posts nothing; posting every trade as a plain bubble belongs to the post-trade prompt pass (item 2).
- **Phone**: the row scales down as one block (about 0.43× in a 375 px window); the popup and the rail entry are desktop-only, like the perps ticket.

## Create menu (founder, 2026-12-07, later the same day)

"Remove Create Callout — callouts are retired, everything is a thesis market now. Rename Create Coin to Create Token. Keep Create Thesis Market as is. Apply this globally, not just in perps."

- The rail's Create menu (one list, mounted on the perps rail and on the main rail) is now Create Post, Create Token and Create Thesis Market. The item that was "Create Callout", renamed "Create Thesis" earlier that day, is removed.
- The dashboard's Creator tools lose their Callouts tile. "Create a new coin" reads "Create a new token" on the tools tile and on the token form's title. The /create-preview page no longer lists Create Callout.
- Pinned by `scripts/verify-thesis-feed.ts` §J.
- **Consequence:** Create Thesis now opens only from a perps fill. Its from-scratch search (design 3) has no menu entry until thesis and thesis market are folded together.
- **Callouts still exist outside the Create menu.** The token header's Call button, the dock's Call $TICKER, the post action row's 📣, the profile's Call Outs tab, the callout leaderboard and the old callout composer are not part of this change; retiring them is the consolidation.

### 2026-12-08: one Create Thesis item

The founder, sent three times: "combine Create Thesis and Create Thesis Market into a single Create Thesis menu item — same existing flow. … rename Create Coin to Create Token — same existing flow, label only … labels and rendering only, no flow changes."

- The rail's Create menu is now Create Post, Create Token and **Create Thesis**. Create Thesis opens the Create Thesis modal in place, so the item removed on 2026-12-07 is back as the one thesis entry. The separate Create Thesis Market entry is gone.
- The reading behind it: the combined item keeps the modal's own name. An earlier insert the same hour, later narrowed, said "The market attachment becomes a toggle inside that creation flow rather than a separate menu entry", and that toggle is the modal's market icon (follow-up items 1 and 6). The toggle itself is not built ("no flow changes").
- Thesis markets are still made from the Thesis Markets tab and the dashboard.
- The icon is the thesis market's TrendingUp, not the callout megaphone.
- Gates: verify-thesis-feed §J and the Create menu entry in verify-thesis-pass's scrub check.
- Also said in an insert later narrowed to "labels and rendering only": "when you enter the creation flow, add toggles to switch between Create Token, Create NFT, and Create Hybrid 404". Not built (the /create console already has Coins, NFTs, Hybrid 404 and Pre-sale tabs).

