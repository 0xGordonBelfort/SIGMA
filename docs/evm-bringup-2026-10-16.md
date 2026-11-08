# Robinhood Chain bring-up — the fee-split launchpad on the EVM side

Written 2026-10-16, after the Solana redeploy (gold → launchpad → DEX, byte-verified, parity §A–§D green). This is the order of operations for standing up the EVM launchpad, what each step binds forever, and the settlement rule the founder set for money that crosses from the EVM treasury to Solana.

## 0. Read this first: which chain

The only Robinhood entry in the chain registry (`src/lib/wallets/chains.ts`) is **mainnet**: id 4663 and the mainnet explorer. The chain id is what pins the network. The RPC is NOT in the registry: `robinhoodChain` (`src/lib/wallets/robinhoodChain.ts`) takes it from `evmRpcUrl("robinhood")`, which returns `ROBINHOOD_RPC_URL` when that is set in the shell and `https://rpc.mainnet.chain.robinhood.com` otherwise (`src/lib/wallets/evmRpc.ts`). Every deploy script therefore asks the node its chain id first and stops on a mismatch, and prints the `rpc` line it used — read it before trusting a probe. The app's registry has no Robinhood testnet and must not: the product reads money off mainnet only. For REHEARSAL, every deploy script takes `--testnet`, which targets the Robinhood Chain Testnet — chain id 46630, `https://rpc.testnet.chain.robinhood.com`, explorer `https://explorer.testnet.chain.robinhood.com`, gas in faucet ETH — defined only in `scripts/evm/robinhoodTarget.ts`, so nothing in `src/` can route a user there. Without the flag a script targets **mainnet, spends real ETH and deploys irreversible contracts.** The chain-id probe refuses a node that is not the selected target either way.

Rehearsal cost, measured 2026-10-16 by `eth_estimateGas` on the testnet: the three factories plus the curve plus `setGoldFactory` come to about nine and a half million gas; at the testnet's gas price that is roughly one ten-thousandth of an ETH, so a single faucet claim covers the whole sequence many times over. The ETH must sit in the DEPLOYER wallet (the key exported as `EVM_DEPLOYER_PRIVATE_KEY`), not in the treasury — the treasury receives fees, it never pays gas.

Every script is dry by default: an invocation without `--execute` prints the plan and probes the chain read-only; only `--execute` signs. The three factory scripts take no arguments and no env on the dry path; `deploy-launchpad.ts` needs `--eth-usd`, `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` and `NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM` (with code on the chain, or `--no-pool-factory`) in the shell before it prints anything. `EVM_DEPLOYER_PRIVATE_KEY` is read only on the execute path and only from the shell that runs it. It is never written to a file.

## 1. The order, and why it is not interchangeable

| step | script | binds | why this order |
|---|---|---|---|
| 1 | `scripts/evm/deploy-pool-factory.ts` | `poolFactory` — **immutable** on the curve | with it zero, `migrateStalled` reverts and the authority-only `migrate()` is the only way a raise can ever leave the curve |
| 2 | `scripts/evm/deploy-bigred-factory.ts` | `bigRedFactory` — **immutable** on the curve | with it zero, every launch that arms Big Red reverts `ZeroAddress` |
| 3 | `scripts/evm/deploy-gold-factory.ts` | `setGoldFactory` — **one-shot** on the curve | with it unset, every launch with a holders share reverts `ZeroAddress`; the curve's deploy binds it in the same run when the env is set |
| 4 | export the three addresses in the shell that will run step 5 | `NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM`, `NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM`, `NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM` | deploy-time inputs to `deploy-launchpad.ts` only — the app never reads them. It probes each for code on the chain and refuses an address without it: an EOA or a wrong-chain address passes every shape check and still bricks the curve |
| 5 | `scripts/evm/deploy-launchpad.ts --eth-usd <rate>` with `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` set | the curve: authority = deployer, treasury, quote scale, min buy, both immutable factories; then `setGoldFactory` | the pool factory must already have code (or `--no-pool-factory`); Big Red and Gold are optional — unset means that launch kind is unavailable, as the banner prints — but any of the three is refused when set without code. The ETH/USD rate sets the on-chain **minimum buy** only — graduation is native (4.2 ETH, mirroring Pons) |
| 6 | app env | `NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM`, in Vercel for sigma-beta | the ONE variable the app reads (`src/lib/evm/launchpadConfig.ts`). Server-side, `/api/launchpad/chains` reports Robinhood unavailable and the record route refuses `LAUNCHPAD_NOT_CONFIGURED` until it is set; client-side `useEvmLaunch` refuses `LAUNCHPAD_NOT_DEPLOYED` before signing. On chain the three factories are the curve's `poolFactory()` / `bigRedFactory()` / `goldFactory()` getters |
| 7 | verify | `npm run verify:curve-parity`, `verify:attestation`, then a split launch from the form on Robinhood | the first real `createLaunchSplit` on chain is the proof; nothing before it is |

Each factory script refuses to run when its env already names a contract with code on the chain (`--replace` overrides, deliberately spelled out), reads the deployed code back before printing an address, and prints the exact env line to set.

Artifacts are **attested**: each script binds `attestedArtifact("<its factory>")` and hands `deployContract` that binding's bytecode, which `scripts/verify-usd-surfaces.mjs` §9 pins per script. A swapped or stale artifact is refused before anything is signed.

## 1a. Testnet rehearsal — done 2026-10-17 (chain 46630)

The full sequence ran against the Robinhood Chain Testnet from deployer 0x84A5549d5456625Ff9B1281BC39C48423bf630D4 (also the treasury for the rehearsal), each step verified by the founder on the explorer before the next. Every address below is TESTNET: none of them goes into the app's env, whose registry is mainnet 4663 — a testnet address there would read as "no code" and close the Robinhood path with `LAUNCHPAD_NOT_DEPLOYED`.

| contract | testnet address | tx |
|---|---|---|
| SigmaPoolFactory | `0x9382e4cc2bf4384381641378e981f88fe5f830d2` | `0xb4315ea603195fcc3a8f575dcbb7368e922e4a760e2b761398968e8eec07e7b5` |
| SigmaBigRedFactory | `0x63f7591a15751f2cb251a9f57adccbedc39722c3` | `0x2ff6f0a3252d5981e33aa4012dd290ea69d0594ac0a4a13fc3a49a7ee631f922` |
| SigmaGoldFactory | `0x2620493dd674d81574f115cbea632efd56bc76e5` | `0xc1ef334075d96e6c5b16978f8168b2f4b81f2fe9d6aa8040cc90b9c8de38bd4f` |
| SigmaBondingCurve | `0xf8845aa03e4fc0cbcd95ea739e0b094a2b8e2ee1` | `0x2369df111c25e2cd32883f6d6bebcaed7dd7860cce361493eb3afaa0c99c3981` |
| setGoldFactory (one-shot) | bound to the Gold factory above | `0x3ce3ec0cbc140c0137f89826211674248857bf672f4eb9305cb83a7f8a08518b` |

Curve parameters as deployed: treasury = authority = the deployer, ETH/USD reference 2,440 (minimum buy only), graduation 4.2 ETH native, graduation fee 0 bps, snipe tax to the LP reserve, split 70 / 20 / 40. The whole rehearsal cost well under a thousandth of an ETH.

The mainnet bring-up is the same sequence without `--testnet`, from a mainnet-funded deployer, with the real treasury address.

### 1b. Pointing an environment at the testnet (founder, 2026-10-17)

The `robinhood` slug in the chain registry is network-selectable: `NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet` moves the whole entry — chain id, caip2, label, explorer, the RPC default, the viem chain Privy signs with, `EVM_LAUNCHPAD_CHAIN_ID` — to 46630; unset or anything else is mainnet 4663. On the testnet both money gates are OFF (no deposit is credited, no withdrawal or bridge is offered); the create path does not touch the ledger and stays open. `scripts/verify-robinhood-network.ts` pins the default, the testnet flip and the single copy of the id.

| environment | `NEXT_PUBLIC_ROBINHOOD_NETWORK` | `ROBINHOOD_RPC_URL` | `NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM` |
|---|---|---|---|
| local (`.env.local`, git-ignored) | `testnet` | `https://rpc.testnet.chain.robinhood.com/rpc` | `0x8a6286c6a1eea7564f38287537b940cfd5a786d7` (the §1c curve, since 2026-11-06; was the 1a rehearsal's `0xf884…2ee1`) |
| beta — Vercel **Preview**, branch `feat/marketing-allocation` ONLY (as found 2026-11-06) | `testnet` (same branch scope) | set (sensitive) | `0x8a6286c6a1eea7564f38287537b940cfd5a786d7` (updated 2026-11-06) |
| beta — Vercel Preview, every other branch · Development | unset (mainnet) | Preview: set (sensitive) · Development: unset | unset — these targets never carried the testnet trio; adding it is a founder decision (see §1c) |
| production — Vercel **Production** target | unset (mainnet) | unset (mainnet default) | unset until a mainnet curve exists |

All three are public values; none is a secret. The browser and the server must see the same `NEXT_PUBLIC_ROBINHOOD_NETWORK`, which Vercel guarantees per target.

**One database, two networks — handled (2026-10-17).** Beta and production share `TokenLaunch`, so a Robinhood row now says which network its addresses live on: the additive column `evmChainId` (`prisma/sql/2026-10-17-evm-chain-id.sql`, applied by hand with the founder's approval of the exact statement; nothing dropped) is stamped by the record route from the registry's active network, and every reader that can return a Robinhood row keeps only rows of its own network through `src/lib/launchpad/evmNetwork.ts` — 21 list readers carry the mixed filter, 5 were proven Solana-only and say so. `scripts/verify-robinhood-network.ts` §4 pins the stamp and scans every `tokenLaunch.findMany` under `src/`, so a new reader cannot slip. A direct link to a testnet mint on production still resolves its detail page (lookups by mint are not filtered); it cannot trade there, since production has no curve.

### 1c. Testnet redeploy from main 6b0457ce, and the cycles that proved it (2026-11-06)

Founder items 1–3 of the pre-mainnet list (docs/pre-mainnet-decisions-2026-11-06.md). The 1a rehearsal curve (`0xf884…2ee1`, build 95cd1af1) never launched a token and predates the fee-split, Gold and parity work now on main, so the whole sequence was rerun from a checkout of origin/main `6b0457ce` (artifacts compiled and attested there; `verify-attestation` green). The ETH/USD reference for the minimum buy was again 2,440; graduation is 4.2 ETH native.

**Fork rehearsal (item 1).** An Anvil fork of the testnet (chain 46630, forked at block ~149.39M) with Anvil's own funded accounts: the same four deploy scripts with `ROBINHOOD_TESTNET_RPC_URL` pointed at the fork, then launch (`launchAndBuySplit`, 10/30/30 with a team wallet, creator buy 0.01 ETH) → buy 0.5 ETH → sell half → six 1-ETH buys to sellout (real reserves 4.20026 ETH, 0 tokens) → `graduate` (lpQuote 6.14379 ETH = raised + the LP fee reserve, which holds the snipe tax; grad fee 0 bps). Graduation is proven there, not on the testnet, because it needs ~4.2 ETH.

Seen on the fork: a sellout buy sent with exactly the node's gas estimate ran out of gas inside the Gold token's transfer (its `sync`/reflection path is timestamp-dependent, so an estimate taken a block earlier can be short). With a 1.5× margin every step passed. **The EVM buy/sell client (item 5) must send with a gas margin**, as wallets do.

**Testnet (items 2–3)**, deployer = authority = treasury `0x84A5549d5456625Ff9B1281BC39C48423bf630D4`, about 0.00011 ETH for the four deploys plus `setGoldFactory`. The three factories' runtime bytecode is byte-identical to main's artifacts; the curve's matches in length (22,580 B) and differs only in its immutables.

| contract | testnet address | tx |
|---|---|---|
| SigmaPoolFactory | `0xb4d08a34cf649a5c6dc18cc80f446e218ad33304` | `0xa6eaab6e84946fcc826065e3971153d41c306d43cf0f3fbfb1da8b0eee73d00a` |
| SigmaBigRedFactory | `0x599ea10fcda19e3d3f1495f6c4f4ff85dcc3e2fa` | `0xa31f5d933c19ad54ebfc37be78f441d3493b226f02a22834b2b6a2f60ea3e2a3` |
| SigmaGoldFactory | `0x675aba2ba33276f25b312e4958a606a2bbf2d515` | `0x4b9c864068aa12447094dafaaa95ef1515ae983b6d51c1ee523dd28ab1218f54` |
| SigmaBondingCurve | `0x8a6286c6a1eea7564f38287537b940cfd5a786d7` | `0xd05b4102ffe9ed832605e88a6a88bb9f5fdabcbf38d45470071d6f25fb8bf79f` |
| setGoldFactory (one-shot) | bound to the Gold factory above | `0x79fedb267e3d322f4d74a85d3e3761eb67de97585ed2d0e7d8f6f6ede3f1b1de` |

Launch → buy → sell on that curve (no graduation on the testnet, by decision): `launchAndBuySplit` 0/35/35 with a 0.001 ETH creator buy, token `0x5Ac7f8109f56d3C0CB0aD132e7b4032E6166bC9E` (block 149392255, tx `0xd8abfd0a…00edd5`); buy 0.002 ETH (block 149392269, tx `0x63827240…3d6d`); sell half (block 149392300, tx `0xa9558844…f60a`), 0.000975 ETH back net. All three succeeded.

Repointed 2026-11-06 on the founder's go: `.env.local` and the one Vercel entry that named the old curve (Preview, scoped to branch `feat/marketing-allocation`) now carry `0x8a6286c6a1eea7564f38287537b940cfd5a786d7`. The 1b table had described that entry as covering all Preview and Development; it never did. Setting only the curve on the other targets would be wrong on its own — without `NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet` beside it the registry stays on mainnet 4663, where a testnet address has no code and the Robinhood path closes with `LAUNCHPAD_NOT_DEPLOYED`.

## 2. What is still dark after step 5

- Nothing on the EVM side is wired to the marketing bolt-on (it reaches the EVM through the 404 contract, by design — pivot §6.6).
- Graduated pools are deployed per token by `scripts/evm/deploy-pool.ts` (operator action, one per graduation); the pool factory makes `migrateStalled` possible, it does not run graduations.
- No keeper runs on 4663. `SigmaBondingCurve.graduate(token)` is permissionless and nothing calls it — not the buy path (it clamps the fill, never graduates), not a cron (`/api/launchpad/cron/graduate` is the Solana whitelist stub; `evm/cron/sync` only reads), not a script. A Robinhood curve that crosses 4.2 ETH waits for someone to call `graduate()` by hand, and only then can the operator's `deploy-pool.ts` migrate it. Big Red's EVM auto-fire now has a keeper: `scripts/evm/bigred-keeper.ts` (2026-11-07, `docs/evm-bigred-keeper.md`) polls every vault on the shared curve and the per-token factory and sends `fire(true, 0)` when the vault's own `canAutoFire()` is true; the dashboard's "Fire auto trigger" button is the fallback. The creator must still connect the pool (`setPool`, creator-only, now a dashboard button) — nothing calls it at graduation. EVM graduation itself is still unkeepered: `graduation-keeper.ts` is Solana-only.
- Bagwork launches on Robinhood: the curve's `bagworkFactory` is unbound after step 5, so `createBagworkLaunch` reverts `ZeroAddress` until a `SigmaBagworkFactory` is deployed and the authority calls the re-pointable `setBagworkConfig`. There is no deploy script or env name for it yet; the app does not expose this path today (it calls only `createLaunchSplit`).

## 3. Money crossing chains: bridge first, credit second (founder, 2026-10-16)

The EVM curve and pool route Sigma's leg to `NEXT_PUBLIC_PLATFORM_TREASURY_EVM`. The product's USD display is a fiction over USDC on Solana; a user never sees the chain hop. When value accrued on Robinhood Chain is moved to the Solana treasury, the backend bridges it — deBridge DLN, the one rail integrated in this tree (`src/lib/execution/debridge.ts`; chain 4663 is a supported DLN chain, verified live in both directions; see `src/lib/ledger/deposits.ts`), with Arbitrum's 7-day canonical bridge as the fallback when no taker fills (`src/lib/ledger/assets.ts`). Wormhole was named as the alternative; it is not integrated, and `docs/multichain-architecture.md` §3.1 rejects Portal because it delivers wrapped assets — adding it is a separate decision. Either way **the USD credit posts only after the bridge has confirmed on the destination**. No unsettled balance is ever visible.

Sequencing, in the ledger's own terms (`src/lib/ledger/deposits.ts`: observe → credit `USER_PENDING` → promote to `USER_AVAILABLE` at finality):

1. The EVM-side event (fee accrual, withdrawal from the treasury contract) is observed and recorded with its tx hash. Nothing is credited yet.
2. The bridge transfer is submitted. Its order id and both tx hashes are recorded against the same idempotency key. Still nothing credited.
3. Only when the destination-side fill is confirmed on Solana does the credit post — and it posts as `USER_PENDING`, promoted to `USER_AVAILABLE` by the same finality rule every deposit already follows. A bridge that has not confirmed produces no row a user can see.
4. A bridge failure or refund reverses nothing, because nothing was credited; the recorded order is retried or escalated.
5. A tail-case canonical-bridge exit credits only after the 7-day challenge window closes, under the same bridge-first rule.

The circuit breaker already in the code (`isFastWithdraw()` per chain) is the one to flip if DLN fills start failing on 4663.

## 4. Open founder inputs

- The chain (mainnet 4663 as registered, or a testnet to be added first).
- `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` — which wallet receives Sigma's EVM leg.
- `EVM_DEPLOYER_PRIVATE_KEY`, funded, exported in the shell that runs `--execute`.
- The ETH/USD rate for the minimum buy (a recent exchange mid; it is echoed in the deploy log).
