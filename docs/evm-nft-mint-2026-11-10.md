# EVM NFT mint — Robinhood Chain + Ethereum (2026-11-10)

Founder request: build the EVM NFT mint button for Mainnet Ethereum and Robinhood Chain, wired into the NFT create path and the token creation path, using the 100 bps fee already in the contracts, signing with Privy embedded wallets, proven on testnet (Robinhood first, then Ethereum): collection create, buyer mint, royalty split, 1% platform fee.

Branch `claude/evm-nft-mint` (worktree `buy-creates-ata`), cut from `origin/main` 2d8e01f4. **Nothing committed, pushed or deployed. No DB migration was applied. No env var was changed.**

---

## 1. What was built

| Layer | What |
|---|---|
| Contract | `contracts/evm/SigmaBasicNFT.sol` **as-is** (ERC-721 + ERC-2981). No `.sol` file was changed. There is no factory: each collection is its own contract, deployed by its creator. |
| Artifact | `scripts/evm/export-nft-artifact.mjs` writes `src/lib/evm/nft/sigmaBasicNftArtifact.ts` (ABI `as const`, creation bytecode, source hash, solc version) from an **attested** compile (`scripts/evm/attest.mjs`, the same door every harness and deploy script uses). Renderer shared with the gate: `scripts/evm/nft-artifact-render.mjs`. |
| Parity gate | `npm run verify:evm-nft-artifact` (`scripts/evm/verify-evm-nft-artifact.mjs`, added to `verify:all`): the committed module must be byte-identical to a fresh compile; its source hash must be the `.sol` on disk; the constructor shape, the functions the app calls, the `Minted` event and the three fee constants (100 / 100 / 500) are pinned; the hook's hand-written call ABI is checked entry by entry against the compiled ABI. |
| Chains | `src/lib/wallets/chains.ts`: `NEXT_PUBLIC_ETHEREUM_NETWORK=sepolia` points the `ethereum` slug at Sepolia (11155111, both money gates OFF), mirroring `NEXT_PUBLIC_ROBINHOOD_NETWORK`. Unset = mainnet, byte-for-byte the old entry. `src/lib/wallets/evmRpc.ts`: Sepolia reads `ETHEREUM_SEPOLIA_RPC_URL` (fallback `ethereum-sepolia-rpc.publicnode.com`); a mainnet `ETHEREUM_RPC_URL` is never used for Sepolia. `src/lib/wallets/evmChains.ts` (new): `ethereumChain`, `evmChainForMintChain()`, `mintChainForEvmChainId()`. |
| Privy | `supportedChains` gains the Sepolia chain **only** when switched; mainnet stays declared either way; `defaultChain` unchanged. `EvmEoaSendArgs.to` is now optional; `PrivySdkHost` omits `to` when absent so Privy's `useSendTransaction` sends a contract creation. Every existing caller passes `to` and compiles unchanged. |
| Server | `src/lib/evm/nft/evmNftVerify.ts` (pure, no `server-only`): `verifyEvmCollectionDeploy`, `readEvmMintsFromTx`, `readOnChainCollection`, `splitMintProceeds`, `splitRoyaltyAmount`, constructor-arg (de)serialisers. `src/lib/evm/nft/evmNftReadiness.ts` (`server-only`, no Prisma): `expectedEvmTreasury()`, `evmNftReady()`. `src/lib/evm/nft/evmNftServer.ts` (`server-only`): re-exports both, plus `priceWeiFromMicroUsd` (ETH/USD oracle, rounded **up**, fails closed), `buildDeployArgs`, `buildEvmDeployOffer`, `resolveEvmCreator`, `userEvmAddresses`, `canonicalOriginFor`, `baseUriFor`, `baseUriPatternFor`, `weiWithinTolerance`, `evmNftPublicClient`. |
| Adapter | `src/lib/mint/adapter.ts`: EVM `readiness()` and `capabilities().deploy` = `evmNftReady(chain)` (treasury set + RPC resolvable). Server-side `deployCollection()`/`mint()` stay refusals — the server holds no key. |
| Metadata | `GET /api/collections/[id]/token/[tokenId]` — the EVM `tokenURI` (`baseURI + tokenId`, 1-based). Serves the **same JSON** as `/items/[index]/metadata.json` for `index = tokenId − 1`, through one extracted builder (`src/lib/collections/itemMetadata.ts`; the items route's behaviour is unchanged). Note: the document's `name` is `"<collection> #<index>"` (0-based, as on Solana), so token 1 is named `#0`. |
| Routes | `POST /api/collections` accepts `chain: "ROBINHOOD" \| "ETHEREUM"` (+ optional `creatorAddress`) and answers `onchain: { status: "SIGNATURE_REQUIRED", kind: "evm-deploy", chain, chainId, args, ethUsd, offerToken }` with the constructor arguments computed **server-side**. New: `POST /api/collections/[id]/evm/deploy-args` (fresh offer, for the retry), `POST /api/collections/[id]/evm/confirm { txHash, offerToken? }`, `POST /api/collections/[id]/evm/mints { txHash }` (re-proves the address with `checkDeployedCollection` first). Solana routes untouched. |
| Client | `src/lib/evm/nft/useEvmNftCollection.ts`: `deployCollection` (dynamic-imports the artifact, `encodeDeployData`, sends with no `to`, waits, POSTs `/evm/confirm`, resumable via localStorage), `fetchDeployOffer`, `readMintState`, `mint` (reads `mintPriceWei`, sends `mint(1)` with exactly that value, POSTs `/evm/mints`, resumable), `readProceeds`, `claimProceeds` (splits any received royalty first, then `claim()`). Embedded wallet only (`findEmbeddedWallet`), sponsorship = `evmSponsorshipEnabled()`. |
| UI | Create console NFTs tab: Ethereum selectable beside Robinhood; the chip's deploy note still comes from `/api/mint/chains`; submit sends the chain and the embedded wallet; an `evm-deploy` offer runs `deployCollection` with progress and the Solana-style "saved, finish it from the collection page" error. The price stays USD with a live ETH line (twin of the SOL line). `?tab=nfts&chain=ROBINHOOD` prefills the console. Collection page: `EvmCollectionChainPanel` (creator: contract link, Deploy / Record-the-deploy retry, proceeds, Claim) and `EvmPublicMintButton` (any signed-in viewer once deployed: USD price + the exact ETH the contract takes, `mint(1)`). `CollectionVM` gains `contractAddress`. Solana UI unchanged. Token creation path: the Robinhood coin success pane in `LaunchCreateInline` links "Launch an NFT collection on Robinhood →" to `/create?tab=nfts&chain=ROBINHOOD`. |
| Dashboard copy | `contractFamilies.ts` "NFT Drops": 5% → 1%, "Creator-deployed per collection", Ethereum + Robinhood, the note no longer says the app is read-only. |
| Proof script | `scripts/evm/nft-e2e.ts --target robinhood-testnet \| sepolia \| mainnet-fork [--rpc url] [--dry]` (+ `ethereum` / `robinhood` with `--real-funds`). `npm run proof:evm-nft -- …`. |

### Where the code proved the design wrong (and what was done instead)

1. **`deployStatus: 'PENDING'` does not exist.** `CollectionDeployStatus` is `NOT_DEPLOYED | DEPLOYING | DEPLOYED | FAILED`. An EVM row is created at the default `NOT_DEPLOYED` with `chain` set; that pair *is* "pending". `/evm/confirm` writes `DEPLOYED`.
2. **No column can hold the wei price.** `Collection.mintPrice` is lamports/diamonds keyed by `currency` (`SOL | DIAMONDS`); writing wei there would make every legacy reader show a wei figure as lamports. So the server computes `mintPriceWei` from `mintPriceMicroUsd` at offer time and does **not** store it in the DB. Instead (review 2026-11-11, see §1a) every offer carries an **`offerToken`**: an HMAC over `{collection, chainId, creator, microUsd, ethUsdMicro, wei, issuedAt}`. `/evm/confirm` accepts a deploy whose `mintPriceWei()` equals that **exact** wei for that row/chain/creator, at **any** age; without a valid token it falls back to the live quote within **3%** (`EVM_PRICE_TOLERANCE_BPS = 300`; zero must be zero). Every other constructor argument is checked **exactly**. The key is derived (domain-separated sha256) from the existing server-only `PRIVY_APP_SECRET` — no new secret, the pattern `src/lib/marketing/x/oauth.ts` uses. The additive column that would make the token unnecessary is in §6.
3. **`Mint.txHash` is UNIQUE** ("one transaction mints one catalog row"), so `mint(quantity > 1)` cannot be recorded row-per-token. The app only sends `mint(1)`; `/evm/mints` refuses a multi-token transaction as `MULTI_MINT_UNRECORDABLE` instead of half-recording it (the tokens are still the buyer's on chain; `Collection.minted` is re-read from `totalMinted()`).
   > **Superseded 2026-12-19 (M3).** `/evm/mints` records every token of a transaction: one `Mint` row per token, all in one database transaction, all or none. `Mint.txHash` stays unique, so only the lowest token's row carries the hash and the other rows hold null; the per-collection unique index on `itemIndex` is what keeps a token from being catalogued twice. `MULTI_MINT_UNRECORDABLE` is no longer answered, and no size of transaction is refused. Every token is checked before anything is written (recipient is the caller's wallet, id within the supply). The app's button still sends `mint(1)`.
4. **Wallet lookup by `chainType`, not `caip2`.** On a Sepolia- or testnet-pointed deployment `caip2For("ethereum")` is `eip155:11155111`, which no provisioned `Wallet` row carries. The EVM routes therefore read the user's EVM addresses by `chainType: "EVM"` (an EOA is the same address on every EVM chain); the creator must additionally be `provider: PRIVY_EMBEDDED`.
5. **`evmChainForMintChain` lives in `src/lib/wallets/evmChains.ts`, not `chains.ts`**, because `chains.ts` has no viem dependency and is imported by plain Node sidecars.
6. **Only Robinhood has a coin success state with an EVM chain.** There is no Ethereum coin creation anywhere in the app (the console's Ethereum coin chip is greyed; `LaunchCreateInline` is Solana + Robinhood). So the token-creation path offers the NFT door on Robinhood only; Ethereum collections are reached through the console's NFTs tab directly.
7. **Ethereum chip readiness.** "Respecting adapter readiness signals already used for chips": the console's `CHAIN_AVAILABILITY` matrix now offers Ethereum; whether a deployment can actually deploy is the `/api/mint/chains` deploy note, as for every chip. Where the note names the chain (treasury unset), the console saves the row **DB-only, exactly as before this branch** (no `chain` sent) rather than letting the route answer `CHAIN_NOT_READY` at submit (review 2026-11-11).
   > **Superseded 2026-11-15.** The DB-only fallback described in the sentence above was removed when this branch was rebased onto main: a chainless row saved as a success is the defect audits F031/F039 closed on main. The console now always sends the chain; where a deployment cannot deploy it, the chip carries the deploy note, `submitState` keeps the button off, and a direct POST is refused `CHAIN_NOT_READY` with nothing written. See §1b.
8. **`CreateCollectionModal` does not offer EVM chains.** The modal (DiamondsView) has no EVM leg: no embedded-wallet deploy and no USD price for a diamonds-priced drop (which would have been offered a free, immutable mint). Its ETHEREUM/ROBINHOOD chips stay disabled with a pointer to the console, and its Solana chain leg now also requires `!onchain.kind`, so an `evm-deploy` offer can never trigger an mpl-core create.

### 1a. Review fixes (2026-11-11)

| Finding | Verdict | Fix |
|---|---|---|
| Modal enables EVM chips; runs Solana `createCollectionOnChain` on an `evm-deploy` offer; DIAMONDS EVM row → free mint (two findings, same root) | **Confirmed** | Modal's EVM chips disabled (`MODAL_EVM_CHAINS`), Solana leg guarded on `!onchain.kind` (§1 item 8). |
| Pending deploy/mint in localStorage never cleared on permanent refusal → browser jammed | **Confirmed** | `PERMANENT_DEPLOY_REFUSALS` / `PERMANENT_MINT_REFUSALS` clear the memory; a reverted receipt clears it; a hash the chain has never seen 15 min after sending is forgotten (dropped/replaced). The panel resumes a remembered deploy without a fresh offer and falls back to a fresh offer when the memory was dropped. |
| Confirm judged the price at confirm-time ETH/USD → the server's own deploy orphaned after a >3% move (two findings) | **Confirmed** | Signed `offerToken` (§1 item 2): the exact offered wei is accepted at any age (**bounded 2026-11-15** — see §1b: however late the *confirm* arrives, but only for a deploy made within 15 minutes of the offer). Response reports `priceAcceptedBy: "signed-offer" \| "live-tolerance"`. |
| Hash written to localStorage only after `waitForTransactionReceipt` (180 s timeout / RPC error loses it → double deploy / double pay) | **Confirmed** | The hash is remembered the moment the wallet returns it (`onSent`), before any wait. A failed wait is `TX_PENDING` ("don't sign again"), not a failure. |
| Raw viem error text (with `URL: <rpc url + API key>`) returned in `reasons`/`message` | **Confirmed** (viem 2.47.12 request errors embed the URL) | Every `reasons` entry is a fixed sentence; the raw error goes in `detail`, which `/evm/confirm` and `/evm/mints` **log** and never return. POST `/api/collections` no longer echoes the offer error text either. |
| No network on rows + shared DB → a testnet-confirmed address can be filled with other code on mainnet (same EOA nonce) | **Confirmed** (mitigated; the column is still the real fix, §6) | `checkDeployedCollection` (evmNftVerify.ts): `eth_getCode` at the address must equal SigmaBasicNFT's **runtime** opcode-for-opcode, with only the immutables' zero `PUSH32` slots masked (the artifact module now also exports `SIGMA_BASIC_NFT_RUNTIME`; `verify:evm-nft-artifact` checks the mask covers ≥ one slot per declared immutable — 18 slots for 6), and `treasury()` must be Sigma's treasury on **this** network (+ creator/royalty/supply on the server). The **mint button** runs it before sending any value; **`/evm/mints`** runs it before trusting any `Minted` event. A look-alike at the same address is refused as `NOT_SIGMA_COLLECTION`. Proven on both targets (§4). |
| Console now 409s every Robinhood NFT submit where the treasury env is unset | **Confirmed** | DB-only fallback when the chip's deploy note names the chain (§1 item 7). `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` is unset in every local env file checked; whether it is set on sigma-beta is the founder's to confirm (§5). **Superseded 2026-11-15:** the fallback was removed on the rebase; such a submit is refused, not saved DB-only (§1b). |

### 1b. Changes on and after the rebase (2026-11-15)

The sections above are left as written on 2026-11-10/11; this is what no longer holds.

| What changed | Then | Now |
|---|---|---|
| Deployment cannot deploy the picked EVM chain | Console saved the row DB-only (no `chain` sent) | **Refused.** The chain is always sent; `evmNftReady()` refuses at the chip, at POST `/api/collections` and at `/evm/deploy-args` (which now also logs the reason). No chainless row is written. |
| The metadata root (`baseURI`) | `NEXT_PUBLIC_APP_URL` when usable, else **the request's own origin**; `/evm/confirm` accepted any http(s) host with this row's path | **Never the request.** `evmNftCanonicalOrigin()` (evmNftReadiness.ts) returns the configured public https origin or null; null is a third readiness refusal (`EVM_NFT_ORIGIN_REASON`, logged as naming `NEXT_PUBLIC_APP_URL`). `/evm/confirm` compares `baseURI()` to the **exact** string `baseUriFor(origin, id)`. Reason: the app has no `setBaseURI` surface, so a preview host or `localhost` baked in at deploy was permanent. |
| `offerToken` age | Accepted at any age | Accepted only when the contract's creating block is within `EVM_OFFER_MAX_AGE_MS` (15 min) of the offer's issue time. A late **confirm** of a prompt deploy is still accepted (the 2026-11-11 fix stands); a stale offer deployed later, or an unreadable block time, falls back to the 3% live tolerance. |
| Sponsorship | Deploy and mint followed `NEXT_PUBLIC_EVM_SPONSOR` | Deploy and mint are always sent unsponsored (the verifier only accepts a plain CREATE from the creator). Claim still follows the switch. |
| Remembered (pending) transaction | Forgotten 15 min after sending if **any** read of it threw | Forgotten only on a definite not-found from both reads; a rate-limited or failed read keeps it. |
| Mint card price | The row's USD in bold beside the contract's ETH | The contract's wei at the **live** ETH/USD rate in bold, the exact ETH beside it, and the row's USD labelled as the price listed at deploy. |
| `Collection.minted` on EVM | Overwritten with `totalMinted()` | Only ever raised to it. A multi-token post that is refused (wrong wallet, id beyond supply, token already recorded) or whose write fails raises it first (M3, 2026-12-19; before that, every multi-token post was refused `MULTI_MINT_UNRECORDABLE` and raised it). A duplicate post of the same transaction answers `200 alreadyRecorded`. |
| EVM create without `priceUsd` | Priced at 0 wei (an immutable free mint) | `400 PRICE_REQUIRED`; an explicit `0` is still a free mint. |
| Token metadata name | `<Name> #<index>` (token 1 was "#0") | `<Name> #<tokenId>` on the EVM route; the Solana document is unchanged. |
| Helpers named in §1's Server row | `canonicalOriginFor`, `baseUriPatternFor` | Both removed. `evmNftCanonicalOrigin()` replaces the first; `/evm/confirm` passes the exact `baseUriFor(...)` string instead of a pattern. `buildDeployArgs` / `buildEvmDeployOffer` no longer take an origin argument. |
| Founder step §5.2 (Privy proof on a Preview) | Needed the two network switches and a treasury | Also needs `NEXT_PUBLIC_APP_URL` on that Preview set to a **stable** public https origin (the beta's own address works: the database is shared, so its `/token/<id>` route serves the piece). The Preview's own per-deployment or per-branch URL is refused by design. |
| tokenURI chain-count memory | 15 s cache of the last read, failures included | Remembered only for the positive answer (index below a count already seen); otherwise re-read, at most once per 1.5 s per contract; a failed read is never remembered. |

---

## 2. The fee model — stated plainly, because the two chains differ

| | Solana (mpl-core + `sigma-nft-royalty`) | EVM (SigmaBasicNFT, Robinhood + Ethereum) |
|---|---|---|
| Mint price | Goes **to the creator in full** | Paid **to the contract**; the creator's share is 99% of it |
| Sigma's 1% mint fee | **On top** of the price (buyer pays price + 1%) | **Out of** the price: `claimable[treasury] += price·100/10000`, `claimable[creator] += price − that` (remainder, nothing stranded) |
| Payout | Direct transfers in the mint transaction | Pull: `claim()` by each party |
| Price unit | Lamports at the live SOL rate, quoted per mint | Wei fixed **immutably at deploy** (`mintPriceWei`), exact payment — `mint()` reverts on anything else |

So a $10 drop pays the creator $10 on Solana (buyer pays ~$10.10), and $9.90 on EVM (buyer pays $10, at the ETH rate locked at deploy). Same 1%, different side of the price. The buyer UI says this in words on each chain.

## 3. Royalty mechanics (EVM)

- ERC-2981 is **declared**: `royaltyInfo(tokenId, salePrice)` returns `(the contract, salePrice·(100 + royaltyBps)/10000)`. Creator picks `royaltyBps` 0–500 at creation (immutable).
- Royalty ETH sent to the contract lands in `unsplitRoyalty` (`receive()` does no arithmetic). `splitRoyalty()` (permissionless) books `amount·100/(100+royaltyBps)` to the treasury and the remainder to the creator — the denominator is read per collection (§10.5). `claim()` pays out. The creator panel's **Claim proceeds** runs `splitRoyalty()` first when anything is unsplit.
- **Nothing enforces payment.** ERC-2981 is a signal. Sigma has **no EVM marketplace** contract (`GAP_NFT_SETTLEMENT`), so no Sigma venue pays this royalty yet; external marketplaces pay what they choose to honour.

## 4. Proofs

Final runs 2026-11-11, after the review fixes, with the committed artifact module and the app's own `evmNftVerify` functions. **34/34 assertions on each target, exit 0.** (Earlier runs on 2026-11-10 — 30/30 each — preceded the runtime-check assertions; the contract and fee numbers were identical.)

| Target | Status | Contract | Deploy / mint / split / claims |
|---|---|---|---|
| Robinhood testnet 46630 | **PASS 34/34** | `0xf16971483e368c963bcbb4556e06c6a7c21fe803` | deploy `0x9aeb40e00985665d734498f176c41730a4ae831010ef5c80343227b718dcd7e1` · mint `0xdc4f56bd54a6e0efa872c0c1234e16e6aed12b579c105334f25ebc45d8359f1e` · royalty send `0xef9fce6095aba4ec19586d95c686a22e07c4ae0f52c0ba45087753d7255fdb9d` · splitRoyalty `0x6bc1fe9e1f2d0c91227e019079908bd363c0bff1bedc3e2ad665615d8f789c83` · claim creator `0xfd9b51ea2d0c500ccac43f89eff61930d0656af12d963471c3381f0f5353acf5` · claim treasury `0xcf03b893d885530febb49266855e9cfb361da566ad22a43bda1b17f316cfac2a` |
| Ethereum Sepolia 11155111 | **BLOCKED** — deployer balance 0 wei on Sepolia | — | Not run. No faucet used (task rule). Founder step §5.3. |
| Ethereum mainnet — LOCAL anvil fork (chain id 1, forked from `https://eth.drpc.org`) | **PASS 34/34** | `0x0dc01987e58bdc3581e652d33f43119c67257096` (fork only) | deploy `0xb2d767b6c6fa43008a9498621a77987956cd2618c2b62adc4934426b4ed65e8a` · mint `0x04b214040bbab81e969fc64d428186752a8cfacdd33172556fb4025019d13778` · royalty send `0xa008020be6bdd924b9078d6004c124bb3c9dac9068ead14f34ad35d0cf74933a` · splitRoyalty `0xb7c72e77a1e0181004cf6a9442fa9b125dc11e394878e2e9f5a86ab992763c69` · claim creator `0x8b5055786aa63c1d632dc87376cfab52f4e69a60bfcb4585901777c0e305f698` · claim treasury `0x2a3eaa22d1aa9a9cef05f968211acd8a97222d522014f49a546602f055667889` (fork hashes exist only on that discarded fork) |

Numbers asserted on both targets (price `10000000000000` wei, royalty 250 bps, supply 3, royalty sent R = `7000000000000` wei):

| Check | Value |
|---|---|
| `verifyEvmCollectionDeploy` accepts; refuses a wrong treasury | ok / `MISMATCH` |
| `checkDeployedCollection` (runtime + immutables) accepts; refuses wrong treasury; refuses a code-less address; `runtimeMatchesSigmaBasicNft` refuses a one-byte-different runtime | ok / `MISMATCH` / `NO_CODE` / false |
| `mint(1)` with price − 1 wei | reverts |
| `readEvmMintsFromTx` | one `Minted`, tokenId 1, to = buyer, pricePaid = price; events from another address → `NO_MINTS` |
| `ownerOf(1)`, `tokenURI(1)`, ERC-2981 interface | buyer, `baseURI + "1"`, true |
| **1% platform fee**: `claimable[treasury]` after mint | `100000000000` (= price·100/10000) |
| creator's 99%: `claimable[creator]` after mint | `9900000000000` |
| `royaltyInfo(_, sale)` | receiver = the contract, amount = sale·350/10000 |
| **Royalty split**: Sigma `R·100/350` / creator rest | `2000000000000` / `5000000000000` |
| `claimable` after split: treasury / creator | `2100000000000` / `14900000000000` |
| Robinhood testnet claim deltas (claimed − gas): creator / treasury | `14574680000000` (gas `325320000000`) / `1774680000000` (gas `325320000000`) |
| Fork claim deltas (claimed − gas; mainnet-level gas exceeds the tiny claim): creator / treasury | `−18069923109196` (gas `32969923109196`) / `−30815242087380` (gas `32915242087380`) — each equals claimed − gas exactly |
| Contract balance after both claims; creator + treasury received | 0 / exactly price + R = `17000000000000` |

Accounts — Robinhood testnet: treasury = deployer `0x84A5549d5456625Ff9B1281BC39C48423bf630D4` (derived in-process from `EVM_DEPLOYER_PRIVATE_KEY`, never printed), creator `0xC8Bf0F3c57c59817DF91C6bb85365Bd519899A3E`, buyer `0x061D4fc366Ef3334bD2cb14D70a451b244bABdf2` (throwaway keys generated for the run, never printed; leftovers swept back to the deployer: `0x52d1684824f308ad3dae20e09af50846706d3596573b487c51ff4d22ae2dda9b`, `0xd0a7c0b2cd2ba4df67d96a7137ee7b7eda09c3467b1c291b15aa4fd7a85817e1`). Fork: treasury = anvil dev account 0 `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`, creator `0x31dAACc9892955c93bcc83d0a59A9A0396B5d5fF`, buyer `0x6c5B601fd184688DB88C28dD85073CB4f33371Ef`.

**Fork note.** Anvil dev account 0 carries a real-mainnet EIP-7702 delegation (code `0xef01008a67b5020ee254ef48e3b6a04927f39baf7e408a`, a sweeper) that forwards any ETH it receives — the first fork run on 2026-11-10 failed the treasury-claim delta because of it. `nft-e2e.ts` clears that account's code with `anvil_setCode` on **fork targets only**, and records it in the summary (`forkTreasuryCodeCleared`). `https://ethereum-rpc.publicnode.com` could not be used as a fork source from this sandbox (TLS `InvalidContentType`), so the fork used `https://eth.drpc.org`.

Commands:

```bash
npx tsx scripts/evm/nft-e2e.ts --target robinhood-testnet
npx tsx scripts/evm/nft-e2e.ts --target sepolia               # BLOCKED until the deployer has Sepolia ETH (see §5)
~/.foundry/bin/anvil --fork-url https://eth.drpc.org --port 8547 --chain-id 1 &
npx tsx scripts/evm/nft-e2e.ts --target mainnet-fork --rpc http://127.0.0.1:8547
```

**Not proven by any script:** the Privy prompt itself (the browser signing through `useSendTransaction`, including a contract creation with no `to`). That is founder step §5.2.

## 5. Founder steps

1. **Production treasury.** Set `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` on sigma-beta (Production) to Sigma's EVM treasury — one address for both chains (an EOA, or a multisig at the same address on Robinhood and Ethereum). Until it is set, the EVM chips carry a "not deployable" note, the console saves Robinhood/Ethereum collections DB-only (as before this branch), and the mint button refuses. (**Superseded 2026-11-15:** the console no longer saves them DB-only — the create is refused; §1b. And there is now a second prerequisite: `NEXT_PUBLIC_APP_URL` must be the stable public https origin on that deployment — beta's has been recorded as a development value — or EVM collections stay refused. It is written into every collection's metadata root for good, so set it to the address the app will keep.) It is written **immutably** into every collection, so choose the long-term address. It is unset in every local env file checked; confirm its state on sigma-beta before merging.
2. **A Privy browser proof** (the one thing a script cannot do — Privy's own prompt): a Vercel **Preview** with `NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet`, `NEXT_PUBLIC_ETHEREUM_NETWORK=sepolia`, `NEXT_PUBLIC_PLATFORM_TREASURY_EVM=<deployer or test treasury>`. Sign in, fund the embedded EVM wallet with testnet ETH, create a collection on Robinhood then Ethereum from `/create?tab=nfts`, mint from a second account, claim from the creator panel. (Previews are public; the Sepolia chain is declared in Privy only on that Preview.)
3. **Fund the deployer on Sepolia** (no faucet was used by the agent; balance read 0 wei on 2026-11-10/11 — the Sepolia proof is BLOCKED on this): `0x84A5549d5456625Ff9B1281BC39C48423bf630D4` needs ≈ 0.02 Sepolia ETH for one proof run at typical Sepolia fees (deploy ≈ 1.9M gas, plus funding margins; the leftover is swept back). Then run `npx tsx scripts/evm/nft-e2e.ts --target sepolia`.
4. **Mainnet, when you choose to spend real ETH.** The app path needs nothing more than step 1 (creators pay their own deploy gas). To run the scripted proof on real mainnet (≈ 1.9M gas deploy + ~0.5M for the rest, i.e. ≈ 0.005–0.01 ETH at 2–4 gwei, plus 0.000017 ETH of mint/royalty value that is paid back to the deployer through `claim()`):

   ```bash
   npx tsx scripts/evm/nft-e2e.ts --target ethereum --real-funds     # Ethereum mainnet, EVM_DEPLOYER_PRIVATE_KEY pays
   npx tsx scripts/evm/nft-e2e.ts --target robinhood --real-funds    # Robinhood Chain 4663
   ```

   The script refuses `ethereum` / `robinhood` without `--real-funds`, and checks the RPC's chain id before any transaction.
5. Optional: set `ETHEREUM_SEPOLIA_RPC_URL` (server) for a non-public Sepolia node on the Preview.

## 6. PROPOSED additive SQL (NOT applied)

The beta and production apps share one database. A collection deployed from a testnet-pointed Preview is a `chain = 'ROBINHOOD'` / `'ETHEREUM'` row whose `contractAddress` has no code on mainnet — exactly the problem `TokenLaunch.evmChainId` solved for coins (`prisma/sql/2026-10-17-evm-chain-id.sql`, `src/lib/launchpad/evmNetwork.ts`). Proposed, additive only, for the founder to apply by hand:

```sql
-- PROPOSAL 2026-11-10 — EVM NFT network tagging + the exact wei price.
-- Additive: new nullable columns, no rewrite of existing rows.
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "evmChainId"   INTEGER;
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "mintPriceWei" NUMERIC(78, 0);
ALTER TABLE "Mint"       ADD COLUMN IF NOT EXISTS "evmChainId"   INTEGER;

-- An EVM row says which network its contract is on; Solana rows stay NULL.
ALTER TABLE "Collection" DROP CONSTRAINT IF EXISTS "Collection_evm_chain_id_ck";
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_evm_chain_id_ck"
  CHECK ("evmChainId" IS NULL OR "chain" IN ('ETHEREUM', 'ROBINHOOD'));
ALTER TABLE "Mint" DROP CONSTRAINT IF EXISTS "Mint_evm_chain_id_ck";
ALTER TABLE "Mint" ADD CONSTRAINT "Mint_evm_chain_id_ck"
  CHECK ("evmChainId" IS NULL OR "chain" IN ('ETHEREUM', 'ROBINHOOD'));

CREATE INDEX IF NOT EXISTS "Collection_chain_evmChainId_idx" ON "Collection" ("chain", "evmChainId");
```

Once applied: POST `/api/collections` stamps `evmChainId` (the registry's active id) and `mintPriceWei` (the offer); `/evm/confirm` compares `mintPriceWei()` **exactly** against the column (retiring the `offerToken` and the 3% fallback); `/evm/mints` stamps `Mint.evmChainId`; and the collection readers AND an `evmChainId` filter the way `ROBINHOOD_NETWORK_FILTER` does for launches. None of that code is written yet — it waits for the columns (schema.prisma is untouched).

Until then: **do not create EVM collections from a testnet-pointed deployment against the production database** if testnet rows on the public board would be a problem. The money side of the masquerade is mitigated without the column (§1a): the mainnet app's mint button and `/evm/mints` refuse any address whose code on mainnet is not SigmaBasicNFT's runtime with Sigma's treasury, so a same-nonce look-alike can be **listed** (as a collection whose Mint button refuses) but cannot be paid or catalogued. A genuine-SigmaBasicNFT redeploy at that address would be a real Sigma collection paying Sigma's 1%.

## 7. Gates touched (each changed deliberately, with a comment saying why)

- `scripts/verify-robinhood-nft.ts` §2: "ROBINHOOD deploy is refused (needs a funded operator key)" + "the refusal names `deploy:evm:nft`" → the EVM deploy verdict must **follow** `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` both ways for both EVM chains, the refusal must name it, `readiness()` must agree with the capability, and the adapter source must read `evmNftReady()` while server-side deploy/mint stay refusals. §3's "at least one chain is NOT deployable" now holds unless every prerequisite (EVM treasury + `SOLANA_RPC_URL`) is configured. Green with the treasury unset, set, and set with a Solana RPC.
- `verify:evm-nft-artifact` — new, in `verify:all`. 2026-11-11: the generated module also exports `SIGMA_BASIC_NFT_RUNTIME` (the runtime template the masquerade check compares against), and the gate checks the template carries a zero-`PUSH32` immutable slot for every declared immutable (18 slots, 6 immutables) so the mask is never empty.
- `scripts/verify-usd-surfaces.mjs` — **not changed**: `deploy-nft-collection.ts` (the operator script for `SigmaNFTCollection`) is untouched, so its `EXPECT_CONTRACT` pin still holds. The app's deploy path does not go through that script.
- Run green (final, 2026-11-11, after the review fixes): `tsc --noEmit`, `verify:evm-nft-artifact`, `verify:robinhood-nft`, `verify:usd-surfaces`, `verify:fees` (verify-fee-invariants), `verify:demo-gate`, `verify:wallet-bridge`, `verify:robinhood-network`, `verify:secrets`, `verify:wallet-selection`. (Earlier on 2026-11-10 also: `verify:honest-actions`, `verify:usd-chain`, `verify:transport-claims`, `verify:lock`, `verify:attestation`.)

## 8. Cross-contract check (CLAUDE.md working rules)

The NFT contract is independent of the fee split, Big Red, Golden Hour and pre-launch marketing: no launchpad/DEX/curve file was touched, `SIGMA_TRADE_FEE_BPS = 100` (the NFT-side exception to the 404's 130, decided 2026-10-10) is unchanged, and `verify:fees` stays green. The one shared surface is the chain registry: `NEXT_PUBLIC_ETHEREUM_NETWORK` unset leaves every money path on Ethereum exactly as before; set to `sepolia` it turns Ethereum's money gates off on that deployment (deposits/withdrawals/bridges), by design.
