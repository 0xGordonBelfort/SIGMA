# Sigma E2E bot (Playwright, against beta)

Drives the deployed beta (`https://sigma-beta-sigmasocial.vercel.app`) as a real signed-in user. It records every action and loops until the surface map is green or the failing set stops changing. Each remaining failure is then documented with a severity and a one-line fix.

```bash
cd e2e && npm install && npx playwright install chromium
OUT_DIR=$PWD/out/shipped npx tsx --env-file=../.env bot/run.ts --passes 6
OUT_DIR=$PWD/out/shipped npx tsx bot/report.ts      # → out/shipped/REPORT.md
```

Type-check the bot with `npx tsc -p .` from `e2e/`. The app's root type check excludes `e2e/`, because Playwright is an e2e-only dependency.

Flags:
- `--passes N` caps the loop. It also stops early once the failing set is unchanged for 2 passes.
- `--only a,b` runs only the named surfaces.
- `--headed` shows the browser.
- `--shim-walletlist` rewrites `walletList:[]` to `walletList:["phantom"]` in the served JS. This is client-only, in Playwright's `page.route`. It is the one-line fix for the Solana-wallet blocker, so it lets the run exercise the devnet signing flows behind it. With the flag set, signing flows actually sign (Solana devnet only).

## Account and keys (never in git)
- `~/.sigma-keys/e2e/bot-account.json` holds the test account. `bot/account.ts` created it once through Supabase signup with the public publishable key; beta auto-confirms email.
- `~/.sigma-keys/e2e/bot-storage.json` holds the Playwright storage state after login and onboarding.
- Funding comes from `bot/fund.ts`:
  - Devnet SOL is drawn from `~/.sigma-keys/deploy-wallet-id.json` and the `e2e/*-devnet.json` keypairs, keeping 3 SOL in each source.
  - Robinhood testnet ETH comes from `EVM_DEPLOYER_PRIVATE_KEY`, keeping 0.005 ETH in reserve.
  - Before moving anything, every RPC is checked: the devnet genesis hash and chain id 46630. A wrong URL therefore cannot spend real funds.

## Money rules (enforced in code)
- The bot signs only on Solana devnet and Robinhood testnet 46630.
- It never signs on Robinhood mainnet 4663, where beta currently points.
- It never signs on Base, BNB or Hyperliquid. Those have no ticket, and quick buy would route real USDC.
- Privy prompts are approved only inside signing flows. The "Add Solana" button is a funding on-ramp and is never approved.
- The crawler (`bot/crawl.ts`) clicks only safe controls. Anything that writes, spends, follows or deletes is on the `DANGER` list and is driven only by the per-surface flows.
- Spend checks read the bot's own signed transactions from the chain (`botSpendSince`), not balance deltas.

## Files
| file | role |
|---|---|
| `bot/run.ts` | Loop runner, top-ups, shim |
| `bot/recorder.ts` | Per-action record: modal delta, requests (bodies of 4xx/5xx), UI change, console and page errors, screenshot on failure |
| `bot/surfaces.ts` | The surface map: one flow per founder-listed surface plus a route sweep |
| `bot/crawl.ts` | Click-every-safe-control crawler |
| `bot/triage.ts` | Failing step → severity and one-line fix. Every app-bug rule survived 2 independent refutation attempts |
| `bot/report.ts` | `results.jsonl` → `REPORT.md`, using the latest result per step across passes |
