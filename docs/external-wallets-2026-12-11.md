# External wallets: linking, the money fence, and what each wallet may sign (2026-12-11)

D10 (founder, 2026-12-11): "Wallet connect modal supports Phantom, MetaMask, and Backpack, plus switching between Privy wallets, without changing the account."

## What is built

**Linking.** A signed-in account links Phantom or Backpack (Solana) or MetaMask (EVM):

1. The browser connects the wallet: Wallet Standard for Phantom and Backpack, EIP-6963 (`io.metamask`) for MetaMask.
2. `POST /api/wallets/link/challenge` returns an EIP-4361 message (its Solana twin for Phantom and Backpack) naming this domain, the account's @handle and user id, a nonce and a ten-minute window. Nothing is stored.
3. The wallet signs it. Phantom, Backpack and MetaMask check the domain against the site, so a lookalike site gets a warning.
4. `POST /api/wallets/link` with `{ external }` rebuilds the message from its own session, origin and clock, never from the body. It verifies the ed25519 signature (Solana) or the EIP-191 signature (EVM), then writes `Wallet` rows with `provider EXTERNAL` and `isPrimary false`: one row for Solana, one per EVM chain for MetaMask. No key is imported.

It refuses:
- an address another account already holds, in a Wallet row or in a legacy column (`WALLET_TAKEN`);
- more than ten linked addresses (`LINK_LIMIT`);
- any request while an unfenced deposit watcher is live (`LINKING_PAUSED`, see below).

The proof is in `src/lib/wallets/externalLink.ts`, and `scripts/verify-wallet-link.ts` pins it (`npm run verify:wallet-link`).

**The modal.** `WalletConnectModal` lists the account's wallets: its Sigma (Privy embedded) wallets and the wallets it has linked. The wallet trades are built for is marked Active. Any other wallet that can sign right now offers Switch: a Privy wallet Privy lists, or a linked wallet whose app is known in this browser. Switching never changes the account. Below the list it offers Phantom, Backpack and MetaMask to connect. Each option reads Connect, or Install / Open when the wallet is missing; on a phone, Open sends the person to the wallet's in-app browser. It reuses the footer picker's card, rows, logos and error box. Its helper line and disclaimer box are left out, per the founder's rule against helper or disclaimer text under controls. Backpack's logo is new.

**Entry points.**
- Settings → Wallet "Connect" opens the modal.
- Change wallet address → "Connect a wallet" opens it for Solana only. The wallet picked or linked there returns as the candidate payout address, which the person reads back and confirms.
- Every trade panel's `connect()` (in `useSigma` and `useSigmaDex`) opens it, then rejects unless a signer is published when it closes. "Wallet connected — tap Buy again" can no longer follow a connect that connected nothing.

**Not touched.** The footer's wallet picker is in `AccountSwitcherFooter.tsx`, which the diamonds branch owns. It still saves a browser-only `sigma:wallet`. After that branch merges, the footer's Wallet button should call `openWalletConnect()` instead of opening `FooterWalletPickerModal`.

## The money fence

Every money path read every `Wallet` row whatever its provider. The deposit watcher credited inbound USDC to all of them. So a linked Phantom would have turned transfers into it into USD balance that nothing debits, because the watcher sees inflows only. `LEDGER_WALLET_WHERE` (`src/lib/wallets/custody.ts`) keeps `EXTERNAL` rows out of these paths:

| Money path | File |
|---|---|
| Deposit watcher, EVM and Solana | `scripts/usdc-deposit-watcher.ts` |
| Custody in reconcile | `src/lib/ledger/reconcile.ts` |
| Withdraw picker custody | `src/app/api/ledger/custody/route.ts` |
| Withdrawal source, intent sender and recipient, referral wallet; the legacy fallback skips a column that names a linked wallet | `src/lib/wallets/resolve.ts` `resolveWallet()` |
| Positions owner | `src/app/api/positions/route.ts` |
| The signer check when a ledger intent or withdrawal is submitted | `src/app/api/intents/[id]/submit/route.ts`, `src/app/api/withdrawals/[id]/submit/route.ts` |

These keep reading every row on purpose, because a proven wallet is the user's for identity:
- token gates;
- the EVM launch record;
- collectibles;
- the royalty creator check;
- `/api/me` payout attestation;
- the referral self-check;
- marketing payout lists.

These are left alone, and why:
- **The intent watcher's sender sets.** A wider set only waits longer or finds the same transaction.
- **"Withdraw to your own linked wallet" is still refused.** Lift that only after the fenced watcher has run in production.

**Deploy order.** A fenced deposit watcher marks its lease holder `xf1-`. The link route refuses with `LINKING_PAUSED` while an unmarked watcher holds a live lease. Restart both watchers from the merged main.

**Pre-existing.** `prisma/sql/002-wallet-backfill.sql` inserts `EXTERNAL` rows from the legacy `User.walletAddress`, an address that was never proven. The fence also stops crediting those rows. To check whether any exist (read-only): `SELECT provider, "isPrimary", count(*) FROM "Wallet" GROUP BY 1,2;`

## What each wallet may sign (founder, 2026-12-11)

> "D4 wallet connect signing — option A, only its own token trades: launchpad and DEX buys and sells, EVM token trades, stock and cross-chain buys and withdrawals. Perps and launches stay on the Sigma wallet. D5 wallet connect switching — option A, switch among the Privy wallets that already exist. No creating extra Sigma wallets from the modal."

"Sigma wallet" is the account's Privy embedded wallet. The **active** wallet is the one picked in the modal: another of the account's Privy wallets, or a linked Phantom, Backpack or MetaMask. It is stored per browser under `sigma:`, so sign-out and account switch reset it (`clearUserLocalState`). It is set only from wallets the server recorded for the account.

| Flow | Signed by | Status |
|---|---|---|
| Solana launchpad buys and sells, including a presale's contribute, claim and refund | the active Solana wallet | built (`useSigma` trade calls, `SigmaWalletBridge`) |
| DEX swaps, and adding and removing liquidity | the active Solana wallet | built (`useSigmaDex`). Liquidity is not named in the decision; it follows the active wallet as a DEX action |
| EVM token trades (Robinhood launchpad tokens) | the active EVM wallet; MetaMask pays its own gas | built (`useEvmTrade`) |
| Stock buys, cross-chain buys | the active linked wallet, from its own USDC and gas, with Sigma's fee on chain in the same transaction | **decided, not built.** Waits for the fee collection module (`src/lib/execution/feeLeg.ts`). Until then they run from the USD balance and the Sigma wallet, as before |
| Withdrawals | the active linked wallet, sending its own funds | **decided, not built** (with the buy route). Until then a withdrawal moves the USD balance out of the Sigma wallet, as before |
| Token launches (creator fee stream fixed forever) | the Sigma wallet | unchanged; `walletAddress` stays the launch creator |
| Perps | the Sigma EVM wallet | unchanged; nothing under perps reads the active wallet |
| Fee vaults, Big Red, fee sharing, marketing writes, EVM creator-fee claims | the Sigma wallet | unchanged |
| Payments and identity: subscriptions, badges, super chats, escrow, Bag Work, diamonds settlement | the Sigma wallet | unchanged (they read `useSigmaWallet()` and the bridge's `.address`, both still the Sigma wallet) |
| USD balance: deposits credited | the Sigma wallet only | the fence above; a linked wallet is never credited |

**How it is enforced.**
- One signer, `SigmaWalletBridge`, signs only for the transaction's fee payer:
  - the active linked wallet signs in its own extension (Wallet Standard `solana:signTransaction`);
  - every Privy wallet signs through Privy;
  - any other payer is refused.
- Each linked-wallet signature re-checks that the extension is on the picked account.
- MetaMask switches to, or adds, Robinhood Chain before it sends.
- `npm run verify:wallet-link` pins:
  - which `useSigma` calls use the trading wallet and which stay on the Sigma wallet;
  - that launches, claims, Big Red and perps never reach the active wallet;
  - that the USD-ledger rail does not read the active wallet yet.

**Diamonds.** Trading diamonds count `embeddedWalletAddress` and `walletAddress` only (`src/lib/points.ts`, not touched here). A trade signed by a linked wallet earns diamonds only when that wallet is paired as the payout address.

## Decided: a linked wallet's stock buys, cross-chain buys and withdrawals use its own funds (founder, 2026-12-11)

> "own funds, external wallet pays its own USDC and gas, fee collected on-chain in the same transaction. Build the fee collection module first, then the external-wallet buy route."

What that means:
- **Outside the USD balance.** A linked wallet's stock buy, cross-chain buy or withdrawal never touches the ledger: nothing is locked, debited or booked.
- **Own funds.** The wallet pays with its own USDC and its own gas, and the stock or token lands in that wallet.
- **Fee on chain.** Sigma's fee is collected inside the same transaction, using the fee collection module `src/lib/execution/feeLeg.ts`. The stock-buy session is building that module, for the ledger rail first.

**Order of work.**
1. The fee module lands (another session).
2. Then a linked-wallet quote-and-build route, beside the intents rail rather than inside it. It builds the buy with the linked wallet as sender, appends the fee leg with the linked wallet as payer, and is signed in that wallet's own extension (`signSolanaWithLinkedWallet`, `sendEvmWithLinkedWallet`).
3. Until then, these flows keep running from the USD balance and the Sigma wallet.

**Withdrawals** carry no Sigma fee today: a ledger withdrawal charges only the network fee. A linked-wallet withdrawal is therefore planned as a plain send of that wallet's own funds, with no fee leg, unless the founder sets one.

The options as put to him, for the record:
- (a) own funds, the fee on chain: chosen;
- (b) top up the USD balance first;
- (c) count a linked wallet's USDC as USD balance.
