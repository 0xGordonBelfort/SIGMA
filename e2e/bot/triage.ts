// Triage table: failing-step key ("surface › step — outcome") → severity + fix.
// Every app-bug rule below survived two independent refutation attempts
// (workflow wf_093877f0-aac, out/triage/triage.json). Claims the skeptics
// refuted were removed; severities are the skeptics' corrected ones.
import type { Severity } from "./recorder.ts";

export type Rule = { id: string; match: RegExp; severity: Severity; fix: string };

const W1 = "PrivySdkHost.tsx:174 `walletList: []` leaves Privy with zero connectors, so Solana useWallets never turns ready → change to `walletList: [\"phantom\"]`";
const W5 = "set PRIVY_APP_SECRET on sigma-beta Production (absent → privyServer() null → /api/wallets/link 401 INVALID_IDENTITY_TOKEN for every user, no Wallet row, /api/me address stays null)";

export const TRIAGE: Rule[] = [
  // ── wallet (root causes) ──
  { id: "W1", match: /wallet-readiness › Privy Solana wallet \+ signer reach the client/, severity: "blocker", fix: W1 },
  { id: "W5", match: /wallet-readiness › Server has the embedded address/, severity: "blocker", fix: W5 },
  { id: "W2", match: /wallet-readiness › Dashboard Deposit enabled/, severity: "blocker", fix: `downstream of W1 (no client address) — ${W1}` },
  { id: "W3", match: /trade-solana › (CTA ready to buy|click 'Add Solana')/, severity: "blocker", fix: `downstream of W1; also 'Add Solana' is a silent no-op with no address (TradeViewV2.tsx:3157) → show 'Setting up your wallet…' instead` },
  { id: "W6", match: /trade-solana › Buy \$1/, severity: "high", fix: "see outcome: Solana devnet buy through the shimmed wallet — investigate the signing/route error shown" },
  { id: "C1", match: /create-solana › Create token/, severity: "blocker", fix: `blocked by W1 (no Solana signer)` },
  { id: "C2", match: /create-collection › (Create collection|confirm)/, severity: "high", fix: `on-chain leg needs a signer (W1) and /confirm needs a Wallet row (W5, CREATOR_MISMATCH)` },
  { id: "C3", match: /create-collection › .*receipt/i, severity: "medium", fix: "CreateCollectionModal.tsx:716-722 says 'no transaction is signed' even for Solana, which DOES request a signature → make the copy conditional on chain" },
  { id: "M5", match: /mint-pages › (own collection: Mint #1|sold out \(bot.s own)/, severity: "high", fix: "sold-out state unreachable: the bot's on-chain collection signs fine but /confirm 409 CREATOR_MISMATCH (W5, no Wallet row) so it never gets a mintDelegate/Mint button — fix W5, then this mints out and flips to SOLD OUT" },
  { id: "C4", match: /create-collection › .*DIAMONDS_NOT_ON_CHAIN/, severity: "low", fix: "CreateCollectionModal lets Diamonds pricing + Solana chain reach an enabled submit, then POST /api/collections 400 DIAMONDS_NOT_ON_CHAIN → disable Diamonds (or force SOL) when a chain is picked" },
  { id: "F1", match: /fund-withdraw › (fund modal shows a Solana address|Review withdrawal|Confirm withdrawal|token SOL|fill recipient|withdraw CTA explains block)/, severity: "high", fix: `blocked by W1: modal shows 'Your Sigma Wallet is not ready yet' and Withdraw CTA stays 'Wallet not connected'` },
  { id: "F2", match: /fund-withdraw › .*Deposit tile/, severity: "high", fix: "SigmaTopBar.tsx:417 / PortfolioView.tsx:732 / PrimaryWalletCard.tsx:204 Deposit+Fund throw 'Wallet funding is not enabled' (uncaught, silent): Privy funding is off in the dashboard AND PrivySdkHost.tsx:427 calls the EVM useFundWallet with a bare string → use @privy-io/react-auth/solana useFundWallet({address, options}), catch + toast, fall back to FundWalletModal" },
  { id: "F4", match: /route-sweep › click "(Deposit|Fund)"/, severity: "high", fix: "same as F2: 'Error: Wallet funding is not enabled' thrown uncaught on click (Privy dashboard funding off + wrong hook/signature in PrivySdkHost.tsx:427)" },
  { id: "F5", match: /route-sweep › click "Import"/, severity: "medium", fix: "PrimaryWalletCard.tsx:211 Import calls Privy importWallet() with no args → TypeError 'privateKey' (dead button); hide it or build a private-key form on the Solana useImportWallet" },
  { id: "F6", match: /route-sweep › load \/streams/, severity: "medium", fix: "usePrivyWallet.ts:221-280 PATCH /api/me backfill 400s WALLET_NOT_ATTESTED on every hook instance/route (request storm, downstream of W5) → module-level once-per-address guard, wait for /api/wallets/link 2xx; /streams also logs React #418 (hydration mismatch)" },
  { id: "F3", match: /fund-withdraw › .*(Escape|dialog semantics)/, severity: "low", fix: "FundWalletModal.tsx:71 has no role=dialog and ignores Escape → add role/aria-modal and an Escape listener like WithdrawModal" },
  { id: "M3", match: /mint-pages › .*mint (button|click)/, severity: "high", fix: "blocked by W1 (NO_WALLET on click)" },

  { id: "B1", match: /fund-withdraw › USDC tab .*(threw|not rendered)/, severity: "info", fix: "bot artifact (fixed in the bot): the step ran on the post-send success screen where asset tabs don't render; the tab is correctly disabled with title 'No USDC in this wallet yet' on the form step" },

  // ── Robinhood ──
  { id: "R1", match: /(trade-robinhood|robinhood-token-page) › find (a )?Robinhood/, severity: "high", fix: "two missing beta settings: NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM is unset (the actual available:false gate, launchpadConfig.ts:45) and NEXT_PUBLIC_ROBINHOOD_NETWORK is not 'testnet' (rows filtered to 4663, testnet rows hidden) → set both to the testnet launchpad on beta" },
  { id: "R2", match: /create-robinhood › (Robinhood launch available|Robinhood chip|Create coin)/, severity: "high", fix: "same as R1: available=false comes from NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM being unset; set it (testnet address) + NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet on beta. Bot never signs on 4663" },

  // ── settings ──
  { id: "S1", match: /settings-slippage › slippage 99 clamps to 50/, severity: "medium", fix: "Quick Buy store/input allow up to 100 (quickbuy.ts:103, TradeSettingsPanel.tsx:411) → clamp to MAX_SLIPPAGE_PCT=50 in the store, input max and writes" },
  { id: "S2", match: /settings-slippage › out-of-range 150/, severity: "low", fix: "TradeSettingsPanel.tsx:416 field keeps a rejected value → clamp on blur and re-seed the field from the store" },

  // ── screeners ──
  { id: "L1", match: /screener-links › .*[Ss]olscan/, severity: "low", fix: "src/lib/terminal/source.ts:70-72 never append ?cluster=devnet → append EXPLORER_CLUSTER_PARAM" },

  // ── not built / blocked by data ──
  { id: "X1", match: /trade-base-bnb-hyperliquid › .*in-app trade ticket/, severity: "medium", fix: "not built: no ticket for external EVM pairs; useQuickBuyTrade only mounts on dev-only /xchain-test → mount a quote-first ticket for Base/BNB/HyperEVM rows" },
  { id: "A1", match: /auctions › auction cards \/ detail \/ bid/, severity: "medium", fix: "0 auctions on beta and only admins can list → seed one LIVE + one LOOT_BOX (mystery) auction so cards, detail and bid are testable" },
  { id: "A2", match: /auctions › (settle \/ refund in UI|cancel a LIVE auction|unwind path)/, severity: "low", fix: "not built in the app (settle/refund are cron-only, unwind on-chain only) → auction PR B/C" },
  { id: "T1", match: /transfer-rule-warning/, severity: "low", fix: "not built: needs prisma/sql/2026-11-15-auction-escrow.sql applied + the §4.1 banner on AuctionDetailView" },
  { id: "O1", match: /collection-offers › (offer listed after reload|Sign offer|offer placed)/, severity: "info", fix: "not built: offers live in a module-level Map (src/lib/marketplace/offers.ts:132), no Offer model → persist offers before calling it real" },
  { id: "M2", match: /mint-pages › not yet started/, severity: "info", fix: "NOT an app bug (refuted): the only 'not started' rows are harness fixtures with no start date (derive LIVE); /api/collections lists them publicly → share the marketplace fixture filter in getCollections.ts:201, and seed a real future-dated drop" },
  { id: "M4", match: /mint-pages › undeployed fixture: quote/, severity: "low", fix: "see outcome — undeployed rows should refuse quotes with 409 NOT_ON_CHAIN" },
];
