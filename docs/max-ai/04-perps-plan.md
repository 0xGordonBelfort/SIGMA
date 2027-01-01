# Max AI — 04 · Perps on Hyperliquid, and automated orders

Status at this commit: **A, B and C are built. C is unproven past the venue's door**: orders
reach Hyperliquid testnet correctly signed, and are refused because the test wallet has no
testnet USDC yet (§2a). Mainnet is refused in code. Automation is dry-run only.

"DevNet" in the founder's go-ahead is read as **Hyperliquid testnet** — Hyperliquid's public
networks are mainnet and testnet.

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
- **Detections are off on live candles** (founder 2026-11-18). The placeholder matcher drew a
  bull flag inside a downtrend; until the real matcher lands, live markets carry no overlay,
  no rail rows and no pattern triggers, and the "clear level" check reads "Not checked". On
  mock charts the placeholder's detections wear a "Demo" tag. The same rule applies to the
  Sigma embed: a series built from real trades gets none.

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

## 2. C — trading on testnet (design)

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

## 2a. C — what is built (2026-11-18)

**Keys.** `node scripts/perps-testnet-setup.mjs keys` created three fresh testnet-only keys
in `.env.local` (git-ignored). The script prints public addresses only; no private key is
printed, logged or committed.

| Role | Public address | Private key is read by |
|---|---|---|
| Sigma builder (builder only) | `0xf555182d37956999a890b5f095a2bc3aaacedaf6` | nothing in the app |
| Test wallet (main) | `0xb4045eda43facbb4a635fda0242cc3904e2dc84a` | the setup script only, to sign the two approvals |
| Agent / API wallet | `0x53a041d4875c2440213760110d70c3f9cc8e2bd8` | the app's server routes |

The main key never touches the app. The app holds only the agent key, which can place and
cancel and cannot withdraw. Note: this worktree's `.env.local` is a link to the main
checkout's file, so the five new lines (three keys, two public addresses) are in that file.

**Script.** `keys` · `status` · `approve` (test wallet signs `approveBuilderFee` up to 0.05%
and `approveAgent`) · `revoke-agent` (approves a throwaway address under the same agent
name, which retires the real one, then blanks the stored key — a retired key is never
reused). The transport is hard-wired to testnet.

**Server.** `src/features/perps/server/testnet.ts` and four routes under
`/api/perps/testnet/`: `state`, `order`, `cancel`, `kill`. One agent client per process, on
`globalThis`; the SDK keeps the atomic millisecond nonce. Orders carry
`builder: { b, f }` from config. A market order is sent as an immediate-or-cancel limit 5%
through the mid. Prices and sizes are formatted by the SDK's `formatPrice` / `formatSize`.

**Switches — all must be on, and the second flag is off by default:**

| Switch | Value needed |
|---|---|
| `NEXT_PUBLIC_SIGMA_PERPS` | `1` |
| `NEXT_PUBLIC_SIGMA_PERPS_TESTNET_EXECUTION` (the second flag) | `1` |
| `NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE` | `open` |
| build | development — the routes refuse in a production build, because it is one shared test wallet |
| `HL_TESTNET_AGENT_PRIVATE_KEY`, `HL_TESTNET_USER_ADDRESS` | set |

Who may use them (`server/testnetAccess.ts`): a signed-in account reads the state and the
leverage; an admin sends (order, cancel, close, TP/SL, leverage, halt and resume).

Further refusals in the route: the request must carry `confirmed: true` (sent only by the
Confirm order button); an order's size must be finite and above $0; nothing is sent while
halted. There is no per-order maximum (founder, 2026-11-22; the former $1,000 cap,
`MAX_ORDER_USD`, is removed): the venue's own margin, minimum and open-interest limits bound
an order.

**Kill switch.** "Cancel all and halt" halts order placement in the server process, cancels
every resting order, and requests `scheduleCancel`. Hyperliquid only allows `scheduleCancel`
for accounts with enough traded volume, so a refusal is reported in the panel, not hidden.
Revoking the agent needs the main wallet's signature, so it is the script's `revoke-agent`.
The halt is held in memory: a server restart clears it.

**UI.** With the second flag on, the ticket's last button becomes "Confirm order" and a
"Testnet account" panel shows account value, approvals, positions, open orders (with
Cancel), recent fills and the kill switch. The result line repeats what the venue returned.
Stop and target are used by the pre-trade check only; TP/SL orders are a production item.

**Automation stays dry-run** with the second flag on. No venue adapter is wired.

**Proven:** both signature paths recover to the right address. The script's `approve` came
back "Must deposit before performing actions. User: 0xb404…c84a" (the test wallet), and an
order from the ticket came back "User or API Wallet 0x53a0…2bd8 does not exist" (the agent).
The refusals for an unconfirmed order, an order over $1,000 (the cap was removed on
2026-11-22) and an order while halted all fired; halt and resume work.

**Not proven — blocked on funding:** a resting order, a fill, a cancel of a real order, the
builder fee appearing on a fill, `scheduleCancel`. To unblock:

1. Send testnet USDC to the test wallet and at least 100 to the builder (addresses above).
   The testnet faucet is a wallet-connect page, and as I recall it only serves addresses
   that have used mainnet — a fresh key cannot use it, so the transfer has to come from an
   account of yours that already holds testnet USDC.
2. `node scripts/perps-testnet-setup.mjs approve`, then `status`.
3. Place a small limit order from the ticket.

**The SDK** is `@nktkas/hyperliquid` **0.32.2**, pinned. 0.33 needs Node 22.12 or later; the
repo and CI are on Node 20, and 0.32.2 is the newest that supports it (it asks for 20.19;
this machine has 20.18 and ran it with an engine warning only). The worktree now has its own
`node_modules` instead of the link to the main checkout's.

## 2b. Funding model (founder, 2026-11-22)

**Beta (now, test network).** Testers are funded by Sigma's faucet and auto-airdrop of test
dollars. On top of that they can top up themselves:

- **The venue's faucet** `https://app.hyperliquid-testnet.xyz/drip` (`config.ts`
  `PERPS_TESTNET_FAUCET_URL`, null off the test network). It credits mock dollars straight to
  the perps account. Per the venue's docs it only serves addresses that have **deposited on
  mainnet with the same address**, so a fresh Sigma embedded wallet is refused there (and the
  embedded wallet cannot be connected on that site). Admin tab only, with that caveat. The
  amount per claim is unclear (docs say 1,000 on one page, 100 on another); no official
  rate limit is published.
- **Circle's faucet** `https://faucet.circle.com/` (`CIRCLE_TESTNET_FAUCET_URL`), network
  *Arbitrum Sepolia*: 20 test dollars per request, one request per 2 hours per address, any
  address. Sent to the tester's Sigma EVM address, the sheet's Deposit (CCTP,
  `hl/deposit.ts`) moves it in. The tester also needs Arbitrum Sepolia gas unless
  `NEXT_PUBLIC_SIGMA_PERPS_DEPOSIT_SPONSORED=1`; the $5-credited floor applies.

Where testers see it: the Perps funding sheet's Deposit side shows a plain **Get test funds**
link to Circle's faucet (test network only; the address and "Send test dollars on Arbitrum
Sepolia" sit right above it, then Deposit moves them in, new tab, `rel="noopener noreferrer"`). The
admin **Beta Whitelist** tab shows both faucet URLs with Copy and one line each on who can
use them, for the pinned tester message.

**Mainnet (built, unreachable until `PERPS_NETWORK` flips).** Testers bring their own funds:

1. **Crypto in.** The Deposit side's *From a wallet* source shows the tester's own embedded
   EVM address with Copy and the source network (`CCTP_ROUTES[PERPS_NETWORK].chainName`:
   Arbitrum on mainnet, Arbitrum Sepolia on test). They send dollars (USDC) there from any
   external wallet or exchange, then press Deposit.
2. **Apple Pay / card.** The *Apple Pay / Card* source opens Privy's EVM `fundWallet` for
   USDC on Arbitrum One (42161) into the same embedded wallet, card first (Apple Pay shows on
   Safari). Bridge: `PrivySdkHost` `fundPerpsWallet`, request built by `hl/onramp.ts`
   `buildOnrampRequest`, which refuses the test network, any chain but 42161, and any
   destination that is not the user's own embedded wallet (resolved inside the bridge; the
   caller's address is only cross-checked). What arrives waits in the wallet; Deposit moves
   it in with its safety checks unchanged. On the test network the option is shown disabled:
   Privy offers no card or Apple Pay method for any testnet chain, Arbitrum Sepolia included.
   `arbitrum` joins Privy's `supportedChains` only when `PERPS_NETWORK === "mainnet"`.
   Checks: `hl/onramp.check.ts` (24 cases).

**Founder steps before mainnet funding works (Privy dashboard, not code):**

- Enable wallet funding for the app (without it the SDK throws "Wallet funding is not
  enabled"; the sheet shows "Card payments aren't switched on yet.").
- Turn on the card methods: MoonPay and/or Coinbase Onramp (Coinbase needs its own
  enablement), and allow USDC on Arbitrum One. Apple Pay rides on the card provider; check it
  is not switched off there.
- Leave "external wallet / receive" on, so the funding screen can also show the address.
- Then the code steps already listed for mainnet: lift `PERPS_NETWORK`, re-check the
  `CCTP_ROUTES.mainnet` row, and let `cctpRoute()` return it.

Privy's docs mark `useFundWallet` as legacy in favour of their newer on-ramp modal; it is the
one in the installed SDK (3.25.0) and works, but the newer one is worth a look before launch.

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
  inputs cannot exceed hard ceilings ($1,000 / $5,000 / 25; automation's own `CAP_CEILING`,
  separate from the ticket, which has no per-order maximum). A rule over the per-order cap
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

1. Testnet USDC for the test wallet and the builder (§2a).
2. Agent key storage for production: C or D if automation ships; A or B otherwise.
3. Region list. The gate exists and is blocked for everyone.
4. Mitchell is the only approver for real trades (founder 2026-11-18). The code has no notion
   of an approver; it is a process rule, and mainnet stays refused in code.
5. Memes / stocks limit orders need a keeper design (who watches, who signs, who pays gas —
   gas policy must stay out of contracts).
6. **Compliance review before anything beyond testnet:** automated execution of rules sits
   against "Detection, not advice." Nothing past dry-run should be enabled until that review.
7. Events feed and trade history for checks 6 and 7.

## 6. Verified / not verified

Verified in the browser on `/perps-preview` at 1440×900: live testnet markets (194 listed),
candles, a streaming order book, detections on the chart, the ticket's rounding and disabled
submit; automation stays inert before opt-in, records a dry run, blocks on the daily cap,
and the kill switch disarms every rule. `tsc` and `eslint` clean for the new files.

Not verified: the real mount inside `/launchpad?tab=perps` (behind sign-in; the flagged
branch renders the same component), the flag-off Terminal by eye, reconnect after a dropped
socket, phone sizes, the repo's gates and test suites.
