# Sigma — the social exchange

Sigma is a social trading platform: TikTok + X + Instagram + pump.fun + Pons + Photon + BullX + Polymarket + OpenSea + Telegram, smashed into one product. A social launchpad competing with the larger launchpads, but as a social launchpad.

## Chains
Multi-faceted DEX trading: Hyperliquid, Mainnet Ethereum, Robinhood, Solana, Base, BNB. Five EVM tokens plus Solana.

## Launchpad
Meme token launchpad on Solana and Ethereum/Robinhood. We own the liquidity pools — core product, not an afterthought. Tiered fees: different rates depending on whether a token launched with us or didn't. Custom pairs are the flagship mechanic: a meme token paired against a stock token (e.g. DOGE/STRCX), buyers pay the paired asset, creator fees accrue in the paired asset. Big Red is the flagship smart contract — the creator's fee stream routed to a buyback or liquidity diversion. It must work on every pool, including stock-paired pools.

## Smart contracts
Big Red is the flagship, not the only contract. The contract layer also includes:
- **Golden Hour** — timed launch mechanic
- **Fee split** — the creator leg (50 bps Solana, 70 EVM) is divided at creation across team wallet / dev wallet / holders by three whole-bps sliders summing to the leg, locked forever (no setter, no admin key); applied on every venue as a ratio of that venue's creator leg; Sigma's leg and the LP leg untouched, total stays 1.3%. Gold = the holders share + the Golden Hour (waives the holders share only; 255 = no hour) + the composite hook that also enforces the marketing paper-hands rule; Big Red = the dev share's redirect; Pre-launch marketing (code: `marketing`) = the bolt-on on the launchpad (airdrop allocation, window, threshold, burn, tax by the same split). A hooked mint that trades without its split is refused (`SplitMissing`), never routed around. `docs/fee-split-pivot-2026-10-11.md` §6 is the locked contract. The former Cashback kind was scrapped the same day; nothing of it was deployed and no code names it.
- More contracts incoming as the backend is built out

When scoping any diff, check whether it touches or conflicts with these before assuming Big Red is the only thing in play. One contract's design must not silently break another's assumptions.

## Social layer
- For You page — social trading feed
- @ handle system — our own social identity
- Live rooms with mini DEXs inside, their own predictions markets, live chats
- Backend Telegram chats
- Leaderboards across different categories
- Organizational badges, delta badges, verification badges (gated by subscription amount)
- Referrals, creator subscriptions, creator portfolio tracking, wallet/account tracking

## Rewards
Diamonds points system. Earn diamonds, then scan or roll with certain odds in the vault to win diamond NFTs that correlate to a future airdrop.

## NFT markets
Buy, sell, list, and create your own NFT projects on Solana or Robinhood. Listings support **auctions**, not just fixed-price sales.

## Predictions
Binary prediction markets — standalone and inside live rooms.

## Bag Work
A Web3 hiring platform inside Sigma. Jobs are denominated in USD but payable in any SPL token.

## Competitors and the display fiction
FOMO is a direct competitor. We mimic their front-end USD display and aim to outgun them everywhere else.

**That display is a fiction.** The real asset is USDC. Whatever the user holds is silently swapped and bridged in the backend before the on-chain instruction fires — the user never holds the intermediate asset.

Gas coverage is **margin-driven**: we absorb it at some times and not at others. That is a business decision, not a protocol one — **never hardcode gas policy into a contract.** An immutable constructor argument cannot be repriced when the margin changes.

## Status
Design is 98% done. We are refining and fleshing out the backend. Scope was brought in deliberately to compete with larger launchpads as a social launchpad.

## Working rules
- 0XG refines prompts with Grok first, then hands them to Claude. The back-and-forth is intentional — assume intent survived scrutiny before it arrives.
- Keep scope in mind: Big Red is one flagship mechanic, not the whole company. Don't let one feature swallow the project.
- Before changing a contract, check the other contracts and the gates that encode their assumptions. `scripts/verify-fee-invariants.ts` §4c pins the fee split on every venue — the launchpad's `find_launch_split` / `split_cuts` / `find_team_destination` and its four trade sites, the DEX's `find_launch_split` / `apply_split` / `resolve_split_team`, `LEG_BPS == SPLIT_LEG_BPS == 50`, both EVM contracts' three-cut `_routeFee` with the gross 70 and no `REFERRAL_FEE_BPS`, fees.ts's `splitCutsForTier` executed over every tier (team + dev + holders == the tier's leg, Sigma and LP unmoved, dust to the dev), the error rosters (launchpad 6062–6102, DEX 6026–6028), the write routes' sum check, the `split | bigRed` badge vocabulary — and that no file under `programs/`, `contracts/evm/` or `src/` says "cashback" any more. A split-shaped change that moves any of those makes that gate fail by design and needs updating deliberately rather than being read as a break.
- No Secrets, no migrations, no Phase B unless explicitly asked. Commit it. From now on every session starts knowing the whole product, not just the file it's editing.
