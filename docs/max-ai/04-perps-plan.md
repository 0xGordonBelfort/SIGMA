# Max AI — 04 · Perps on Hyperliquid, and automated orders

Status at this commit: **A and B are built. C (trading) is parked** until a testnet builder
address and a funded test wallet exist. Nothing here places an order, connects a wallet or
holds a key. Mainnet is refused in code.

## 1. What is built

### B — Perps tab, read-only, Hyperliquid testnet

- **Where:** the Sigma Terminal's Perps tab (`/launchpad?tab=perps`), behind
  `NEXT_PUBLIC_SIGMA_PERPS=1`. Flag off, the tab is the "coming soon" placeholder with its
  strike-through and note, unchanged. Dev preview without sign-in: `/perps-preview`.
- **Data:** Hyperliquid's public `info` endpoint and WebSocket, called from the browser.
  Markets, mark and oracle price, 24h change and volume, open interest and hourly funding
  poll every 5 s; candles and the order book load once and then stream.
- **Layout:** market list · chart with the Max AI overlay · order book, signals rail, order
  ticket with the pre-trade check, automated orders. A yellow "Testnet · read only" chip is
  always visible.
- **Ticket:** computes the order Hyperliquid would accept (price to 5 significant figures and
  at most `6 − szDecimals` decimals; size to `szDecimals`, rounded down), runs the seven
  checks against the real candles, shows the review step — and stops. The last button is
  disabled and reads "Trading not enabled yet". It never reports a fake success.
- **Checks 6 and 7** (news, revenge trade) report "Not checked" on this surface: there is no
  events feed or trade history yet, and inventing either on a live-data page would be a lie.
  Unchecked items never fail the ticket and never earn their weight in the confidence figure.
- **Detections** on live candles come from the placeholder matcher (`max-ai/core/detect.ts`),
  and the rail says so. They read closed candles only.

Files: `src/features/perps/` — `config.ts`, `hl/client.ts`, `hl/ws.ts`, `hl/rounding.ts`,
`hooks.ts`, `PerpsTab.tsx`, `MarketList.tsx`, `OrderBook.tsx`, `PerpsTicket.tsx`.

### Config

| Variable | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_SIGMA_PERPS` | unset | `1` fills the Perps tab |
| `NEXT_PUBLIC_SIGMA_PERPS_NETWORK` | `testnet` | `mainnet` is **refused**: endpoints stay testnet and the chip says so |
| `NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE` | `blocked` | `open` lifts the trading block for all regions; a per-country list is a production item |
| `NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS` | unset | builder wallet, lowercased on read |
| `NEXT_PUBLIC_SIGMA_PERPS_BUILDER_FEE_TENTHS_BP` | `50` | fee charged per order (5 bp) |
| `NEXT_PUBLIC_SIGMA_PERPS_BUILDER_MAX_TENTHS_BP` | `50` | ceiling the user approves once (0.05%) |

Both fee values are clamped to Hyperliquid's perps cap. **Confirmed against the docs
(Trading → Builder codes, read 2026-11-18):** builder fees are at most 0.1% on perps and 1%
on spot; the builder needs at least 100 USDC of perps account value; `f` is in tenths of a
basis point; `ApproveBuilderFee` must be signed by the user's main wallet, not an agent; a
user can hold at most 10 active builder approvals; the approved ceiling is read with
`{"type":"maxBuilderFee","user":…,"builder":…}`.

Not added: Hyperliquid's hosts in the Content-Security-Policy `connect-src` list
(`next.config.ts`). The policy is report-only today, so nothing is blocked, but it will log
reports. That file is deploy config and was left alone; add the two hosts before the policy
is enforced.

## 2. C — trading on testnet (parked)

Flow, unchanged from the brief:

1. `maxBuilderFee(user, builder)` — if 0, the user signs `approveBuilderFee` from their main
   wallet for the configured ceiling.
2. The app generates an agent key; the user signs `approveAgent` once. The agent can trade
   and cancel and cannot withdraw.
3. Fetch `meta` (asset index, `szDecimals`), round price and size, agent signs the order with
   `builder: { b, f }`, `POST /exchange`, follow fills on the WebSocket.
4. Kill switch from day one: cancel-all, revoke the agent, `scheduleCancel`.

Rules carried into the code: one agent per process with an atomic millisecond nonce; a
retired agent key is never reused; addresses are lowercased before signing; every order
needs the user's confirm.

**Needed to start:** a testnet builder address, a test wallet with testnet USDC, and your
go-ahead to run signatures in the browser. As I recall the testnet faucet only serves
addresses that have used mainnet, which is why the wallet has to be yours.

**The SDK.** `@nktkas/hyperliquid` is approved but not installed yet. B needs no SDK (plain
`fetch` and one WebSocket), and this worktree shares `node_modules` with the main checkout
and every other worktree — `npm install` here would rewrite that shared folder against this
branch's lockfile. It goes in with C, installed from a checkout with its own `node_modules`.

## 3. Where agent keys live — tradeoffs for the production decision

| Option | How it works | For | Against |
|---|---|---|---|
| **A. Browser memory only** (the prototype) | Key generated in the tab, never stored; re-approve after reload | Nothing to steal at rest; no server custody; simplest | Dies on reload; no orders while the tab is closed, so no real automation |
| **B. Browser storage, encrypted** | Key in IndexedDB, wrapped by a WebCrypto key (non-extractable) or a passkey | Survives reloads; still no server custody | Any script on the page (XSS) can use it; one device only; automation still needs the tab open |
| **C. Server-held, encrypted** | Key encrypted with a KMS key, decrypted only inside the order signer | Works while the user is away — the only option that supports automated orders; caps and the kill switch are enforced server-side | Sigma holds a key that can trade (not withdraw) for the user: a breach can churn accounts into losses and fees. Needs KMS, audit logs, per-user caps, monitoring |
| **D. Wallet-provider delegated signer** (e.g. Privy server wallets / session signers) | The provider holds the agent in a TEE; Sigma requests signatures under a policy | Custody and policy outsourced; the app already uses Privy | Provider dependency and cost; policies must be able to express Hyperliquid actions — unverified |

What makes the choice: automation that runs while the user is away needs **C or D**. Manual
trading only is fine on **A or B**. In every option the agent cannot withdraw, expires (set
`validUntil` on approval), and is revoked by the kill switch.

## 4. Automated limit orders (all asset classes)

Requested 2026-11-18. Built as a venue-agnostic rules layer in `src/features/automation/`;
**every class is dry-run only** in this pass.

- **Opt-in.** Off by default. Nothing evaluates until the user turns it on.
- **Rules are the user's.** Side, limit price, size, and a trigger: a price level, or a
  detected chart pattern at 70% or more. One shot — a rule disarms when it fires.
- **Size caps.** Per order (default $100), rolling 24h (default $500), rule count (10). The
  inputs cannot exceed hard ceilings ($1,000 / $5,000 / 25). A rule over the per-order cap
  cannot be created; one that would break the daily cap is logged as blocked.
- **Kill switch.** One red button, always first in the panel: stops evaluation and disarms
  every rule. Resuming does not re-arm anything. With a venue wired it will also cancel
  resting orders and revoke the agent.
- **Dry run.** A rule that fires writes "Dry run — would place on Hyperliquid testnet: … Nothing
  was sent." There is no code path that sends.
- **Where it shows.** Perps tab (live testnet prices for every perp market, so rules on
  markets off-screen still evaluate) and `/max-ai` for memes, stocks and NFTs (mock prices).

| Class | Venue | What a limit order is there | Blocked on |
|---|---|---|---|
| Perps | Hyperliquid testnet | resting limit, agent-signed, builder code | C (builder wallet, test wallet) |
| Memes | Sigma launchpad + DEX, Solana devnet | no order book — a watched price that sends a swap | a keeper and a delegated signer; not designed |
| Stocks | Robinhood Chain testnet | watched price, swap on the stock-token pool | the same keeper, EVM side |
| NFTs | Sigma marketplace, devnet | buy = collection bid, sell = listing | collection bids do not exist in the program |

Limits to know: rules evaluate only while a page with the panel is open (this is option A
above — real automation needs a server evaluator and option C or D); pattern triggers read
the chart on screen; rules and the log live in `localStorage`.

**This changes the original brief**, which said nothing auto-executes. It is now opt-in
automation of the user's own rules. Pattern-triggered orders are the closest the product
comes to acting on a signal, so the copy says "Your rules, your limits. Max AI runs them; it
does not choose them." Whether that framing is enough is a compliance call.

## 5. Open questions

1. Builder wallet and test wallet for C (or keep C parked).
2. Agent key storage for production: C or D if automation ships; A or B otherwise.
3. Region list. The gate exists and is blocked for everyone.
4. Who is "Mitchell" for go-aheads on real trades — the same person as the founder, or a
   second approver? The code has no notion of an approver; it is a process rule today.
5. Memes / stocks limit orders need a keeper design (who watches, who signs, who pays gas —
   gas policy must stay out of contracts).
6. Is a pattern-triggered automated order acceptable under "detection, not advice"?
7. Events feed and trade history for checks 6 and 7.

## 6. Verified / not verified

Verified in the browser on `/perps-preview` at 1440×900: live testnet markets (194 listed),
candles, a streaming order book, detections on the chart, the ticket's rounding and disabled
submit; automation stays inert before opt-in, records a dry run, blocks on the daily cap,
and the kill switch disarms every rule. `tsc` and `eslint` clean for the new files.

Not verified: the real mount inside `/launchpad?tab=perps` (behind sign-in; the flagged
branch renders the same component), the flag-off Terminal by eye, reconnect after a dropped
socket, phone sizes, the repo's gates and test suites.
