# Sigma — the social exchange

Sigma is a social trading platform: TikTok + X + Instagram + pump.fun + Pons + Photon + BullX + Polymarket + OpenSea + Telegram, smashed into one product. A social launchpad competing with the larger launchpads, but as a social launchpad.

## Chains
Multi-faceted DEX trading: Hyperliquid, Mainnet Ethereum, Robinhood, Solana, Base, BNB. Five EVM tokens plus Solana.

## Launchpad
Meme token launchpad on Solana and Ethereum/Robinhood. We own the liquidity pools — core product, not an afterthought. Tiered fees: different rates depending on whether a token launched with us or didn't. Custom pairs are the flagship mechanic: a meme token paired against a stock token (e.g. DOGE/STRCX), buyers pay the paired asset, creator fees accrue in the paired asset. Big Red is the flagship smart contract — the creator's fee stream routed to a buyback or liquidity diversion. It must work on every pool, including stock-paired pools.

## Smart contracts
Big Red is the flagship, not the only contract. The contract layer also includes:
- **Golden Hour** — timed launch mechanic
- **Cashback** — fee rebate to holders
- **Bagwork** — a creator-set 0–3% reflection tax on every token movement (sells, buys and transfers alike, on the bonding curve and on the AMM alike), immutable at creation, reflected to holders in the launch token through an accumulator, with a two-gate throttle on every movement **out** of a wallet — a sale on either venue or a transfer, no venue check: a 20% hard wall per window that reverts, the window running 24 h from the wallet's last outflow, lifted (and only the wall) while a wallet's current holdings are worth under $1,000, valued live from the venue's own pools; and a 5% line — moving out more than that in a window permanently ends future reflections for that wallet, rebuys included, while everything already earned stays claimable. The rules follow the wallet, not the pool: no AMM-only path around them. Zero tax switches off the reflections only; the throttle stays on. Separate from the platform fee (1.30% on every swap, fixed; the creator's cut comes out of it): no shared state, no interaction. Both chains ship together, same rules: enforced in the token's transfer function on EVM and by Sigma's own transfer hook and transfer-fee config on the mint on Solana, the fee rate fixed at creation with its authority burned (decided: the DEX guard admits Sigma's own extensions and keeps refusing unknown ones; the venue's reserves and the accumulator are counterparties, not holders). Spec: `BAGWORK_CONTRACT_SPEC.md` (last revised 2026-09-30). **Not** the Bag Work bounty board below — same word, different thing. Implemented on both chains, nothing deployed: `contracts/evm/SigmaBagworkToken.sol` (created by `SigmaBondingCurve.createBagworkLaunch`) and `programs/sigma-bagwork` (the mint's transfer hook, created by `sigma-launchpad::create_launch_bagwork`); where each rule lives and what it costs is `docs/bagwork-architecture.md`.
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
- Before changing a contract, check the other contracts and the gates that encode their assumptions. `scripts/verify-fee-invariants.ts` asserts no program implements cashback and treats that as the premise of every check below it — so shipping Cashback makes that gate fail by design, and it needs updating deliberately rather than being read as a break.
- No Secrets, no migrations, no Phase B unless explicitly asked. Commit it. From now on every session starts knowing the whole product, not just the file it's editing.
