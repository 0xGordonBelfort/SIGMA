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

**The modal.** `WalletConnectModal` lists the account's wallets: its Sigma (Privy embedded) wallets, marked Active, and the wallets it has linked, marked Linked. Below them it offers Phantom, Backpack and MetaMask to connect. Each option reads Connect, or Install / Open when the wallet is missing; on a phone, Open sends the person to the wallet's in-app browser. It reuses the footer picker's card, rows, logos and error box. Its helper line and disclaimer box are left out, per the founder's rule against helper or disclaimer text under controls. Backpack's logo is new.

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

These keep reading every row on purpose, because a proven wallet is the user's for identity:
- token gates;
- the EVM launch record;
- collectibles;
- the royalty creator check;
- `/api/me` payout attestation;
- the referral self-check;
- marketing payout lists.

These are left alone, and why:
- **The intent and withdrawal submit signer checks.** The server-built message hash already pins the signer, and `resolveWallet` never names a linked wallet as sender.
- **The intent watcher's sender sets.** A wider set only waits longer or finds the same transaction.
- **"Withdraw to your own linked wallet" is still refused.** Lift that only after the fenced watcher has run in production.

**Deploy order.** A fenced deposit watcher marks its lease holder `xf1-`. The link route refuses with `LINKING_PAUSED` while an unmarked watcher holds a live lease. Restart both watchers from the merged main.

**Pre-existing.** `prisma/sql/002-wallet-backfill.sql` inserts `EXTERNAL` rows from the legacy `User.walletAddress`, an address that was never proven. The fence also stops crediting those rows. To check whether any exist (read-only): `SELECT provider, "isPrimary", count(*) FROM "Wallet" GROUP BY 1,2;`

## What each wallet may sign: founder decision pending

"Sigma wallet" is the Privy embedded wallet. A linked wallet signs nothing today: the modal lists it as Linked and offers no switch.

| Flow | Signs today | Option (a), recommended | Option (b) | Option (c) |
|---|---|---|---|---|
| USD balance: deposits credited | Sigma wallet only | never a linked wallet | never | never |
| Stock buys, cross-chain buys (intents) | Sigma wallet | never | never | never |
| USDC withdrawals | Sigma wallet | never | never | never |
| SOL withdrawals | Sigma wallet | never | never | never |
| Perps | Sigma EVM wallet only | never | never | never |
| Solana launchpad and DEX buys and sells | Sigma wallet | the active Phantom or Backpack | never | the active wallet |
| EVM token trades (Robinhood, Base) | Sigma EVM wallet | the active MetaMask | never | the active wallet |
| Token launches (creator fee stream fixed forever) | Sigma wallet | never | never | the active wallet |
| NFT mints | Sigma wallet | never | never | the active wallet |
| Super chats | Sigma wallet, or Phantom directly (pre-existing) | unchanged | unchanged | the active wallet |
| Payout address | Change wallet address may pair any of the account's proven Solana wallets | same | same | same |

Two things are worth knowing under every option:
- **Diamonds.** Trading diamonds count `embeddedWalletAddress` and `walletAddress` only (`src/lib/points.ts`, not touched here). A trade signed by a linked wallet earns diamonds only when that wallet is paired.
- **Pairing a linked wallet as the payout address** writes it into `embeddedWalletAddress`, which is the existing behaviour of Change wallet address. Payouts then go there, and the Sigma wallet's own trades stop counting toward diamonds unless `walletAddress` holds it.

What "switching between Privy wallets" means is also open:
- **(a) Recommended:** switch among the wallets the account already has, its Sigma wallets plus the linked ones.
- **(b)** Also let an account create extra Sigma (Privy) wallets. That overlaps the two multi-wallet designs (`docs/multi-wallet-trading-design-2026-10-25.md`, `-10-26.md`), which the founder has not chosen between.
