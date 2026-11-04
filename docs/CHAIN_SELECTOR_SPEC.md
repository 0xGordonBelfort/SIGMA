# SIGMA — Chain selector for token creation: UI/UX and frontend spec

Status: **draft spec, nothing implemented.** Written 2026-11-01 against the working tree of `0xGordonBelfort/SIGMA` at `ea096293` (the Oct 30 merge of PR #18), plus the uncommitted Solana program fixes in `programs/`. EVM items use the final ABIs from the EVM fixes (uncommitted working tree; see `/workspace/sigma-review/evm-fixes-summary.md`).

Legend: **[NEW]** means the file or component doesn't exist yet. **[MOD]** means an existing file changes. Line numbers refer to HEAD.

---

## 0. What exists today (research summary)

| Area | Where | What it does today |
|---|---|---|
| Create route | `src/app/(app)/create/page.tsx` → `src/components/create/CreateConsole.tsx` | One console with Coins / Pre-sale / NFTs / Hybrid tabs. Its chain picker (`:499-578`) gates the form, but **Coins can't submit from here**: `submitState` (`:363-378`) sends the user to `/launchpad?create=coin`. Its own `Chain` type is `"SOLANA"\|"ROBINHOOD"\|"ETHEREUM"` (`:55`), and a hardcoded `CHAIN_AVAILABILITY` matrix (`:87-93`) greys out Ethereum for coins. |
| Real coin composer | `src/components/launchpad/LaunchCreateInline.tsx` (5,778 lines), mounted by `LaunchpadPageLayout.tsx` on `?create=coin\|presale` | Has 4 steps. Step 1 "Contract" leads with a chain row of `Create {label} Token` buttons (`~:2650-2700`). `launchChain` is typed `"solana"\|"robinhood"` and defaults to Solana (`:601`). It reads `/api/launchpad/chains` (`:614-625`) and falls back to Solana if the picked chain becomes unavailable (`:631-634`). Labels come from `fees.ts` per chain (`:643-648`), Robinhood capabilities gate Gold and Big Red (`:718-720`), and the referral shape is checked per chain (`:333-340`). Submit forks between `runFairLaunchPipeline` (Solana, `:2353`) and `submitRobinhood()` (`:1891`), and refuses Robinhood-unsupported options (`:2206-2231`). |
| Chain availability API | `src/app/api/launchpad/chains/route.ts:21-71` | Returns two hardcoded rows, `solana` and `robinhood`, with `available`, `reason`, fee labels, and Robinhood `capabilities` read live from the curve. |
| Chain registry | `src/lib/wallets/chains.ts` (`SIGMA_CHAINS`, `CHAINS`) | Already lists `solana, base, bsc, robinhood, ethereum, hyperevm` with caip2, evmChainId, label, nativeSymbol, and explorerTxUrl. Robinhood can switch between mainnet and testnet through `NEXT_PUBLIC_ROBINHOOD_NETWORK`. |
| EVM launchpad config | `src/lib/evm/launchpadConfig.ts` | Holds **one** address (`NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM`, `:22`) and **one** chain (`EVM_LAUNCHPAD_CHAIN_ID = CHAINS.robinhood`, `:43`). It fails closed to null. |
| EVM network filter | `src/lib/launchpad/evmNetwork.ts` | `ROBINHOOD_NETWORK_FILTER` / `ROBINHOOD_ROWS_OF_THIS_NETWORK` key DB reads on `evmChainId`. |
| viem chain | `src/lib/wallets/robinhoodChain.ts`, `scripts/evm/robinhoodTarget.ts` | Robinhood is the only chain without a `viem/chains` export. The testnet is deploy-only. |
| Privy chains | `src/lib/privy/PrivySdkHost.tsx:229-230` | `supportedChains: [base, bsc, mainnet, hyperEvm, robinhoodChain]`, `defaultChain: base`. **No testnets are declared.** |
| RPC | `src/lib/wallets/evmRpc.ts:26-30` | `BASE_RPC_URL`, `BSC_RPC_URL`, `ROBINHOOD_RPC_URL`, `ETHEREUM_RPC_URL`, and `HYPEREVM_RPC_URL`. |
| EVM create | `src/lib/evm/useEvmLaunch.ts` | Literal ABI (pinned by `scripts/evm/verify-curve-parity.mjs` §7). Only the **Privy embedded** EVM wallet can sign; external wallets are refused on purpose because `creator = msg.sender` is immutable (`:203-227`). `sendEvmEoaTransaction({ evmChainId: EVM_LAUNCHPAD_CHAIN_ID })` (`:236-245`). The receipt is read on `robinhoodChain`. |
| EVM capabilities | `src/lib/evm/curveCapabilities.ts:14-15` | Hardwired to `robinhoodChain`. |
| EVM record + index | `src/app/api/launchpad/evm/record/route.ts` (`chain: z.literal("robinhood")` `:127`, `robinhoodChain` `:109`), `src/lib/evm/indexMarkets.ts:167,182`, `src/app/api/launchpad/evm/cron/sync/route.ts` | Robinhood only. |
| **EVM trading** | `src/lib/launchpad/tradeChainGuard.ts:66-78` | **There is no EVM buy, sell, or swap path in the frontend at all.** Every trade surface blocks `0x…` tokens with "Trading … on Robinhood isn't wired up here yet". |
| EVM graduation | `SigmaBondingCurve.sol:1282` (`graduate`, permissionless), `:1313` (`migrate`, authority-only) | **No EVM keeper exists.** `scripts/graduation-keeper.ts` is Solana-only, and `scripts/evm/deploy-pool.ts` is a manual script. |
| Graduation targets | `src/lib/launchpad/bondingProgress.ts:34-37` | `GRADUATION_TARGET_RAW: Record<FeeChain, bigint>` with solana 85e9 lamports and robinhood 4.2e18 wei. Mirrors `scripts/evm/deploy-launchpad.ts:81` `GRADUATION_TARGET_WEI`. **Robinhood's current value is already 4.2 ETH.** |
| Fees | `src/lib/launchpad/fees.ts` (`FeeChain = "solana"\|"robinhood"` `:653`, `*LabelFor` `:802-908`, `creatorLegBpsFor` `:908`) | The single source of truth for fees. The EVM tiers (`bonding_evm`, `dex_evm`) are chain-agnostic in substance. |
| USD display | `src/lib/launchpad/usdDisplay.ts`, `useSolUsd.ts` (`ENDPOINTS` `:30-32`) | **Founder rule from 2026-08-23: USD-first, with no native-coin figures on user surfaces.** Oracles exist only for `sol-usd` and `eth-usd` (`src/app/api/oracle/`). **There is no BNB/USD oracle.** |
| Referral allowlist | `src/app/api/launchpad/referral/check/route.ts:123-126` (used at `:330`) | `LAUNCH_CHAINS = {"solana","robinhood"}`. |
| DB | `prisma/schema.prisma:2817` `chain String @default("solana")`, `:2824` `evmChainId Int?`; `prisma/sql/2026-09-06-launch-chain.sql` | `chain` is **TEXT with a CHECK constraint, not a Prisma enum**: `CHECK ("chain" IN ('solana','robinhood'))`. There's also a contract/chain CHECK. |
| Chain marks | `src/components/launchpad/ChainPill.tsx:33` (`"solana"\|"robinhood"` only); `public/chains/{solana.jpg, robinhood.jpg, base.png, bnb.jpg}` | **There's no Ethereum plate and no Base, BNB, or Ethereum pill SVG.** |
| Solana builders | `src/lib/solana/programs.ts` (`buildBuyInstruction` `:782`, `buildSellInstruction` `:881`, `buildClaimPresaleInstruction` `:947`, `buildCreateLaunchInstruction` `:640`); `dexPrograms.ts` (`buildSwapInstruction` `:201`, add/remove liquidity `:348`/`:376`); `useSigma.ts`, `useSigmaDex.ts` (`:393`), `useTokenTrade.ts` | See §9. |
| Error copy | `src/lib/solana/describeTxError.ts` (`LAUNCHPAD` `:46`, `DEX_APPENDED` `:171`, lookup by program id `:183-200`) | Covers Solana only. There's no EVM revert decoder. |
| Trade presets | `src/lib/launchpad/tradePresets.ts:26-32` | Slippage 10–20% and `priorityFeeSol`. Solana-only. |
| Design system | `tailwind.config.ts` (ink scale, corner scale at 0.65), `src/components/ui/*` | CreateConsole uses literal hex colors on purpose (`:22-27`). The composer uses `ink-*`, plus `FormSection`/`FieldGroup` and the `A` accent (green for fair launch, blue for presale). |

Two consequences shape the whole spec:
1. **The composer to extend is `LaunchCreateInline`.** CreateConsole only gates and redirects for coins. The selector is built once and mounted in both.
2. **No new EVM chain can be "Live" until EVM trading ships.** Today a Base token would launch and then be untradeable everywhere in the app (`tradeChainGuard`). The status logic in §4 enforces this.

---

## 1. Goals, non-goals, assumptions

**Goals**
- One shared token-creation flow with a chain selector offering Solana, Robinhood, Ethereum, Base, and BNB.
- Every per-chain difference comes from **one frontend config** (§4) that mirrors the per-chain config in `scripts/evm`. No `isRobinhood` forks.
- Ethereum, Base, and BNB show a config-driven **Coming soon** state until their contract addresses are set and their trade path is enabled.
- The form adapts per chain: graduation target, fees, slippage and deadline, native unit, explorer, wallet family, and feature availability.
- A complete builder checklist for the new Solana program changes and the EVM changes.

**Non-goals**
- No changes to contracts, programs, fee bps, or partial-fill behavior.
- No cross-chain bridging UX. `src/lib/execution/debridge.ts` stays as the funding rail and isn't part of creation.
- No external-wallet launch. The embedded-wallet-only rule (`useEvmLaunch.ts:203-227`) stays.
- No NFT or Hybrid changes beyond sharing the selector component. NFT chains keep their `MintChain` mapping (`src/lib/mint/chains.ts`).
- Presale stays hidden (`PRESALES_SURFACED = false`, `src/lib/launchpad/presaleSurface.ts:13`). The spec still covers it for when it's surfaced.

**Assumptions**
- The same EVM contracts (`SigmaBondingCurve`, `SigmaPoolFactory`, `SigmaCreate2Factory`, Gold / Big Red / Bagwork factories) get deployed per chain at different addresses.
- Graduation targets are fixed constants, not oracle-derived: Ethereum and Base 4.2 ETH, BNB 12.6 BNB (4.2 ETH at 3:1), Robinhood 4.2 ETH (unchanged). Solana graduates at full curve sellout, **85.005359057 SOL**, and a **0.015000001 SOL** migration fee comes out of the curve SOL before the pool is seeded (fixes-summary L-4, D-3).
- On EVM the user-facing target should be the curve's **derived** graduation amount, which `deploy-launchpad.ts:132` computes from the curve constants. After the EVM "graduate at sellout" fix this becomes the sellout raise. Config stores the exact on-chain value, not the round number.
- Every EVM create path signs with the Privy embedded EOA. Privy signs for any **declared** chain id without a user-facing network switch.

---

## 2. User flow

```mermaid
flowchart TD
  A[Create token entry: /create Coins tab or /launchpad?create=coin] --> B{Default chain}
  B -->|?chain= param, if selectable| C[Chain preselected]
  B -->|last used, if still selectable| C
  B -->|otherwise| S[Solana]
  S --> C
  C --> D[Step 1 Contract: ChainSelector, then contract pick and split]
  D -->|change chain| W{Chain-bound fields dirty?}
  W -->|no| D
  W -->|yes| X[ChainSwitchDialog: lists what resets] -->|confirm| D
  X -->|cancel| D
  D --> E[Step 2 Details and media: shared]
  E --> F[Step 3 Pre-launch marketing: Solana only, locked elsewhere]
  F --> G[Step 4 Liquidity pair: native-only on EVM]
  G --> H[Review and confirm: per-chain costs, deadline, wallet]
  H --> I{Wallet ready for family?}
  I -->|no| J[Connect or provision embedded wallet] --> H
  I -->|yes| K[Sign: Solana pipeline or EVM createLaunchSplit] --> L[Tx states and result with explorer link]
```

**Placement: the chain is the first control in Step 1, inline, not a separate wizard step.** This matches both existing surfaces. CreateConsole uses "the chain pick is the only gate before the form goes active" (`CreateConsole.tsx:5-12`), and the composer puts "CHAIN FIRST" (`LaunchCreateInline.tsx` step 1 comment). The founder rejected extra steps and confirmation screens on 2026-10-13, so selection stays inline. The only new interstitial is the reset warning, and it appears only when something would actually be lost.

**Default chain**, in order:
1. A `?chain=<slug>` URL param, if that chain is selectable.
2. The last successfully **launched-on** chain from `localStorage["sigma.create.lastChain"]` ([NEW] key), if it's still selectable. Write it on success, not on click, so browsing doesn't move the default.
3. Solana.

Never default to a Coming soon, paused, or unavailable chain. In CreateConsole the chain stays null until picked (dimmed form), per the founder's gate. The composer always has a chain.

**Switching chains mid-form**

| Persists on any switch | Resets on a family switch (Solana ↔ EVM) | Resets on any switch |
|---|---|---|
| Name, ticker, tagline, description, image/video, banner, socials, launch timer, community chat toggle, token-gate *mode* (`none/any/min`) and whole-token min-hold (raw value re-derived via `GATE_DECIMALS_BY_CHAIN`, `:307`), Tokenized Agent fields | Team wallet address (shape differs, `:333-340`), handle-resolved team wallet (re-resolve via `/referral/check?chain=`) | Split sliders (already reset by `defaultSplitFor(launchChain)` at `:704`), contract pick if it's unavailable on the target, Big Red mode (`TARGET_MCAP` isn't on EVM, `:801`), quote pair (back to the native key, `:763`), initial-buy amount, slippage/deadline overrides, presale fields, marketing allocation |

- EVM → EVM keeps the team wallet, because an 0x address is valid on every EVM chain. Show a one-line note: "Make sure this wallet can receive on {Chain}."
- **Warn on reset**: if any field in the right two columns differs from its default, open `ChainSwitchDialog` [NEW] listing the exact fields ("Your split (35/15/0), Big Red trigger and $50 initial buy will reset"), with **Switch chain** and **Keep {current}** buttons. If nothing would be lost, switch silently.
- After switching, briefly highlight the reset fields and announce the change through an `aria-live` region.

---

## 3. Chain selector design

### 3.1 Component API

```ts
// src/components/launchpad/chain/LaunchChainSelector.tsx  [NEW]
import type { LaunchChainKey, LaunchChainStatus } from "@/lib/launchpad/launchChains";

export interface LaunchChainOptionView {
  key: LaunchChainKey;                 // "solana" | "robinhood" | "ethereum" | "base" | "bsc"
  label: string;                       // from CHAINS[key].label
  family: "solana" | "evm";
  nativeSymbol: string;                // "SOL" | "ETH" | "BNB"
  status: LaunchChainStatus;           // see 3.3
  statusReason: string | null;         // one specific sentence, never just "Coming soon"
  graduationDisplay: { usd: string | null; native: string };  // "$X" plus "4.2 ETH"
  estCreateCost: { usd: string | null; native: string | null; sponsored: boolean } | null;
  feeTotalLabel: string;               // tradeFeeLabelFor(...)
  capabilities?: { gold: boolean; bigRed: boolean; bagwork: boolean; presale: boolean } | null;
}

export interface LaunchChainSelectorProps {
  options: LaunchChainOptionView[];      // from useLaunchChains()
  value: LaunchChainKey | null;          // null = nothing picked (CreateConsole gate)
  onChange: (next: LaunchChainKey) => void;   // parent runs the reset-warning logic
  variant?: "cards" | "compact";         // cards on md+, compact on mobile or narrow rails
  accent?: { border: string; text: string; ring: string };   // the composer's A
  loading?: boolean;                     // config/API in flight: skeletons, Solana stays usable
  showCoordinates?: boolean;             // testnet/beta builds: show chain id
  className?: string;
}
```

The parent owns the state. CreateConsole maps `LaunchChainKey` to its own `Chain` for NFTs through `toMintChain` (`src/lib/mint/chains.ts`) and uses `LaunchChainKey` directly for Coins.

### 3.2 Visual layout

**Cards on md+, as a radio group in a responsive grid** (`grid-cols-2 lg:grid-cols-5`, gap-2). Each card is a `rounded-xl border` tile in the existing tokens.
- Unselected: `border-ink-700 bg-ink-900 text-ink-400`. Selected: the composer's `A.border A.text bg-white/5`. In CreateConsole use its literal hex charcoal selection (`:536-547`) with the white dot.
- Order: **Solana, Robinhood, Base, BNB, Ethereum**. Live chains come first, then cheapest-to-create. The order is set in config (`displayOrder`), not in the component.

```
┌─────────────────────────────┐
│ [logo 20px]  Base   [Live]  │  logo: public/chains/*.  Badge on the right.
│ Pays in ETH                 │  native symbol (identity, not a money figure)
│ Graduates at  $12.4K        │  USD primary (usdDisplay)
│               4.2 ETH       │  native secondary, muted text-ink-500
│ Create  ~$0.04 · sponsored  │  estimate; "—" if the oracle is down
└─────────────────────────────┘
```

- **Logo**: Solana, Robinhood, Base, and BNB use `public/chains/*`. Ethereum needs a new `public/chains/ethereum.png` asset. Keep the square `rounded-md` tiles (`scripts/verify-square-branding`). Extend `ChainPill.tsx` with Base, BNB, and Ethereum marks (`ChainPillChain` at `:33`) so launched tokens get a corner mark.
- **Badges** (pill, 10px uppercase, matching existing badge styling):
  - `Live`: green-* classes. Keep green as classes, not hex, so liquidity mode can re-skin it (`CreateConsole.tsx:24-27`).
  - `Testnet`: amber.
  - `Coming soon`: ink-600 outline.
  - `Paused`: red outline.
  - `Unavailable`: ink outline, used for config present but unreadable.
- **Compact variant** (below `sm`, or rails narrower than 420px): a horizontally scrollable segmented row of `logo + label + badge dot`. A details strip under the row shows the selected chain's graduation, fee, and create cost, so mobile never loses the numbers.
- Under the grid, render each disabled chain's `statusReason` as visible text, not only a tooltip. CreateConsole already does this because touch has no hover (`:574-578`).
- The existing fee sentence under the chain row (`LaunchCreateInline.tsx:~2687-2697`) stays and reads from config.

### 3.3 Status logic (single function, config-driven)

```ts
type LaunchChainStatus = "live" | "testnet" | "coming_soon" | "paused" | "unavailable";
```

Precedence:
1. `coming_soon`: no curve address for the active network, **or** `flags.launchEnabled === false`, **or** the family's trade path isn't enabled (`flags.tradeEnabled === false`, see §0 consequence 2).
2. `unavailable`: the address is set but the server couldn't read capabilities, or Privy lacks the chain id.
3. `paused`: capabilities report `paused` (`CURVE_CAPABILITY_COPY.paused`).
4. `testnet`: `network === "testnet"`. Selectable only when `NEXT_PUBLIC_LAUNCH_TESTNETS=1` ([NEW]).
5. `live`.

Only `live` and enabled `testnet` are selectable. The server route (§4.3) computes the verdict, and the client never overrides it to enabled. That follows the existing route's "client gets verdicts and reasons, never the config" rule (`chains/route.ts:16-17`). Example reason copy: "Base launches open once the Sigma contracts are deployed on Base. Solana and Robinhood are live now."

### 3.4 Keyboard and a11y
- Render a `role="radiogroup"` with an `aria-label` of "Launch chain". Each card is a `role="radio"` with `aria-checked`. Use a roving tabindex, with arrow keys moving focus and selection and Home/End jumping. Disabled cards stay focusable and use `aria-disabled="true"` plus `aria-describedby` pointing at their reason, so screen readers hear why. Don't use the native `disabled` attribute, because it removes the card from the tab order.
- Use the visible focus ring `focus-visible:ring-2 ring-white` already used in CreateConsole.
- The accessible name includes the label, status, and graduation figure, for example "Base, Live, graduates at 12.4 thousand dollars".
- The reset dialog traps focus, returns focus to the originally selected card on cancel, and closes on Esc as cancel.
- Badges must not rely on color alone. The badge text carries the meaning.

### 3.5 Error and empty states

| State | Behavior |
|---|---|
| `/api/launchpad/chains` loading | Skeleton cards, with Solana selectable from static config so typing isn't blocked |
| API failed | Fail closed: show Solana only, plus "Couldn't check other chains. Retry" with a retry button (today's behavior, `:621-623`, made visible) |
| Price oracle down | Show "—" for USD figures and keep the native secondary. Never show a guessed USD figure (`usdDisplay.ts` rules) |
| Picked chain becomes unavailable mid-form (poll or refetch on focus) | Keep the form values, mark the card, block submit with the reason, and offer "Switch to Solana". Don't auto-switch silently. This replaces the silent fallback at `:631-634` |
| All EVM chains coming soon | The grid still shows them disabled with reasons. This is the expected state at first ship |
| Unknown `?chain=` param | Ignore it and fall back to the default order. Log an analytics event |

---

## 4. Per-chain config: the frontend's single source of truth

### 4.1 Location and layering
- **[NEW] `src/lib/launchpad/launchChains.ts`** holds the static, client-safe registry, `LAUNCH_CHAINS`. It **reads ids, labels, symbols, and explorers from `CHAINS` (`src/lib/wallets/chains.ts`) instead of retyping them**, following the pattern in `robinhoodChain.ts`.
- **[NEW] `src/lib/launchpad/launchChainAddresses.ts`** resolves per-chain contract addresses from env. Next.js only inlines `NEXT_PUBLIC_*` when the access is written literally, so each variable is spelled out (`process.env.NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM_BASE`, and so on). This generalizes `launchpadAddress()` (`src/lib/evm/launchpadConfig.ts`) and keeps its fail-closed regex and zero-address refusal. Robinhood keeps reading `NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM` as a fallback so existing deploys don't break.
- **[NEW] `src/lib/wallets/evmLaunchChains.ts`** maps each key to its viem `Chain`: `mainnet`, `base`, `bsc`, `robinhoodChain`, plus `sepolia`, `baseSepolia`, `bscTestnet`, and `robinhoodTestnetChain` for testnets. Move `robinhoodTestnetChain` out of `scripts/evm/robinhoodTarget.ts` into `src/lib/wallets/` so `src` and `scripts` share one definition.
- **Mirror with `scripts/evm`.** The per-chain deploy config lives in `scripts/evm/chainTargets.ts` (`DEPLOY_TARGETS[chain].graduationTargetWei`, chain ids, RPC env names, explorers). The shared constants (graduation target in wei, `minBuyQuote`, chain ids) should live in **one TS module imported by both**, the same way `robinhoodTarget.ts` already imports `src/lib/wallets/robinhoodChain`. Proposed file: `src/lib/launchpad/launchChainConstants.ts` [NEW]. A [NEW] `scripts/verify-launch-chain-parity.ts` fails the build if the deployed curve's on-chain `graduationQuote()` / `minBuyQuote()` differ from config (`DEPLOY_TARGETS[chain].graduationTargetWei` in `scripts/evm/chainTargets.ts`).

### 4.2 Type sketch

```ts
// src/lib/launchpad/launchChains.ts  [NEW]
import type { SigmaChain } from "@/lib/wallets/chains";

export type LaunchChainKey = Extract<SigmaChain, "solana" | "robinhood" | "ethereum" | "base" | "bsc">;
export type ChainFamily = "solana" | "evm";
export type ChainNetwork = "mainnet" | "testnet";

export interface EvmLaunchContracts {
  curve: `0x${string}` | null;            // SigmaBondingCurve
  poolFactory: `0x${string}` | null;      // SigmaPoolFactory (migrate goes through it after the EVM fix)
  create2Factory: `0x${string}` | null;   // SigmaCreate2Factory
  goldFactory: `0x${string}` | null;
  bigRedFactory: `0x${string}` | null;
  bagworkFactory: `0x${string}` | null;
  timelock: `0x${string}` | null;         // admin timelock (EVM fix 1) is IN the curve (scheduleAdmin/executeAdmin), so this equals `curve`. Read-only display in admin UI
}

export interface SolanaLaunchPrograms {
  launchpadProgramId: string;   // from src/lib/solana/programs.ts SIGMA_PROGRAM_ID
  dexProgramId: string;         // from dexPrograms.ts DEX_PROGRAM_ID
  platformTreasury: string;     // PLATFORM_TREASURY (Migrate treasury account)
}

export interface LaunchChainConfig {
  key: LaunchChainKey;
  family: ChainFamily;
  network: ChainNetwork;                 // resolved from env, like ROBINHOOD_NETWORK
  chainId: number | null;                // EVM id. null on Solana (cluster carried in caip2)
  caip2: string;                         // CHAINS[key].caip2
  label: string;                         // CHAINS[key].label
  displayOrder: number;
  logo: string;                          // "/chains/base.png"
  native: { symbol: "SOL" | "ETH" | "BNB"; decimals: 9 | 18; usdOracle: "sol-usd" | "eth-usd" | "bnb-usd" };
  tokenDecimals: 6 | 18;                 // launch token decimals (programs.ts:731 / OZ ERC20)

  graduation: {
    rule: "sellout" | "threshold";       // Solana: sellout (L-4). EVM: sellout (EVM fix 12)
    targetRaw: bigint;                   // exact on-chain figure in base units
    display: string;                     // "~85 SOL", "4.2 ETH", "12.6 BNB"
    migrationFeeRaw: bigint | null;      // Solana 15_000_001n. EVM: null (graduation fee is bps: `marketGraduationFeeBps(token)`)
  };

  fees: {
    tier: "bonding" | "bonding_evm";     // key into FEE_TIERS (fees.ts). Bps never typed here
    creatorLegBps: number;               // derived via creatorLegBpsFor, cached for display only
    graduationFeeCapBps: number | null;  // EVM fix 2: `MAX_GRADUATION_FEE_BPS()` = 100
  };

  trade: {
    minBuyRaw: bigint;                   // Solana MIN_BUY_LAMPORTS (constants.rs:169). EVM minBuyQuote per chain
    defaultSlippageBps: number;          // create-time initial buy default
    maxSlippageBps: number;
    deadlineDefaultSec: number | null;   // null on Solana (blockhash expiry)
    deadlineMaxSec: number | null;
    gasModel: "solana-priority" | "evm-1559" | "evm-legacy";
  };

  timing: {
    blockTimeMs: number;                 // ~400 Solana, ~100 Robinhood (SigmaPool.sol:283-284), 2000 Base, 12000 Ethereum, BNB TBC
    snipeTax: { applies: boolean; windowSec: number; reachableStepsNote: string } | null;
  };

  explorer: { txUrl: string; addressUrl: string; tokenUrl: string };   // txUrl from CHAINS[key].explorerTxUrl
  rpcEnvVar: "SOLANA_RPC_URL" | "BASE_RPC_URL" | "BSC_RPC_URL" | "ROBINHOOD_RPC_URL" | "ETHEREUM_RPC_URL";
  wallet: { adapter: "privy-solana" | "privy-evm-embedded"; privyChainType: "solana" | "ethereum"; externalAllowedForCreate: false };

  contracts: EvmLaunchContracts | null;  // EVM only
  programs: SolanaLaunchPrograms | null; // Solana only

  features: {
    presale: boolean;                    // Solana only today
    presaleDeadlineDays: { min: 1; max: 30; default: 30 } | null;   // H-2
    gold: boolean;                       // EVM: requires goldFactory, then the live capability read
    bigRed: boolean;
    bigRedTargetMcap: boolean;           // false on EVM (LaunchCreateInline :801)
    bagwork: boolean;
    preLaunchMarketing: boolean;         // Solana only (:1201)
    quotePairs: boolean;                 // EVM: native only (record route :198)
    tokenizedAgent: boolean;             // Solana only (:2206-2231)
  };

  flags: {
    launchEnabled: boolean;              // env kill switch, default true when contracts exist
    tradeEnabled: boolean;               // EVM trade path shipped for this family/chain
  };
}
```

**Proposed values** (EVM graduation targets match `DEPLOY_TARGETS[chain].graduationTargetWei` in `scripts/evm/chainTargets.ts`; other EVM numbers are set per deploy):

| | Solana | Robinhood | Base | BNB | Ethereum |
|---|---|---|---|---|---|
| chainId (main / test) | — (mainnet-beta / devnet) | 4663 / 46630 | 8453 / 84532 | 56 / 97 | 1 / 11155111 |
| Native | SOL, 9 dp | ETH, 18 | ETH, 18 | BNB, 18 | ETH, 18 |
| Graduation | sellout 85.005359057 SOL plus 0.015000001 SOL migration fee | 4.2 ETH (current) | 4.2 ETH | 12.6 BNB | 4.2 ETH |
| Fee tier | `bonding` 1.30% (creator 50 bps) | `bonding_evm` 1.30% (creator 70) | same | same | same |
| Min buy | 0.001 SOL | `minBuyQuote` (deploy arg) | per deploy | ×3 of the ETH value | per deploy |
| Default slippage for the initial buy | 10% (P3 preset floor) | 10% | 10% | 10% | 5% |
| Deadline default / max | n/a (blockhash) | 120 s / 1800 | 120 s / 1800 | 120 s / 1800 | 600 s / 3600 |
| Snipe tax behavior | n/a | 3 s window, ~0.1 s blocks: as designed | 2 s blocks: 99% at t0, 24.75% at t2, then 0 | sub-second blocks (TBC) | 12 s blocks: only same-block buys taxed, at 99% |
| Explorer | explorer.solana.com | explorer.mainnet.chain.robinhood.com | basescan.org | bscscan.com | etherscan.io |
| Presale / marketing / agent | yes / yes / yes | no / no / no | no | no | no |
| Gold / Big Red / Bagwork | yes / yes / yes | per capability read | per capability | per capability | per capability |

### 4.3 How it's consumed

```ts
// Server: [MOD] src/app/api/launchpad/chains/route.ts
//   for each LAUNCH_CHAINS entry: status = resolveLaunchChainStatus(cfg, await readCaps(cfg))
//   returns LaunchChainOptionView-compatible rows (no raw config, per route rule :16-17)

// Client: [NEW] src/lib/launchpad/useLaunchChains.ts
const { options, byKey, loading, error, refetch } = useLaunchChains();
const cfg = launchChainConfig(launchChain);          // static, typed
const target = cfg.graduation.targetRaw;             // replaces GRADUATION_TARGET_RAW[chain]
const fees = computeTradeFeesForTier(FEE_TIERS[cfg.fees.tier], { split });   // fees.ts unchanged
```

- `FeeChain` (`fees.ts:653`) widens to `LaunchChainKey`, with every EVM key mapping to the `*_evm` tiers. The alternative is keeping `FeeChain` and adding `feeChainFor(key)`. **Recommendation: `feeChainFor`, because it's less churn and `verify:fees` stays green.**
- `bondingProgress.ts` takes its target from config (`GRADUATION_TARGET_RAW` becomes derived) and gains `opts.soldOut` for the sellout rule.
- `launchpadConfig.ts` keeps its exports as thin wrappers around the Robinhood entry until callers move over.

---

## 5. Adaptive form fields

| Field | Solana | Robinhood / Base / BNB / Ethereum (EVM) | Validation |
|---|---|---|---|
| Name, ticker, tagline, description | shared | shared | `TICKER_REGEX` `/^[A-Z0-9]{3,6}$/`, `TAGLINE_MAX` 80, `DESCRIPTION_MAX` 400 (`:284-288`) |
| Image/video, banner, socials | shared | shared | `IMAGE_MAX_BYTES` 15 MB, `VIDEO_MAX_BYTES` 30 MB |
| Launch type (Fair launch / Presale) | both (Presale behind `PRESALES_SURFACED`) | Fair launch only, with Presale disabled and the reason "Presales are Solana-only" | Refused at submit today (`:2213`). Disable earlier instead |
| Contract pick (Gold / Big Red / Bagwork) | all, per `CONTRACT_OPTIONS` | per `features` plus the live capability read (`:718-720`) | Unavailable options show the factory-unbound reason |
| Split sliders (team/dev/holders) | must sum to 50 bps | must sum to 70 bps | `splitSumIsValid(split, chain)`. `max` from `creatorLegBpsFor` |
| Team wallet | base58 | 0x (lowercased) | `referralShapeMatchesChain` generalized to family. Server check via `/referral/check?chain=` |
| Golden Hour | when holders > 0 | when holders > 0 (Gold) | UTC 0–23 |
| Big Red trigger | Manual or Target mcap | Manual only | `BIG_RED_BUYBACK_BPS_MIN/MAX` |
| Graduation target | read-only: "Graduates at sellout · ≈$X (~85 SOL)" plus "0.015 SOL migration fee is taken from the curve at graduation" | read-only: "Graduates at ≈$X (4.2 ETH / 12.6 BNB)" | none |
| Fee breakdown | from `FEE_TIERS.bonding`, plus split copy | from `bonding_evm`, plus "paid in {native}, never your token" (`:2693-2697`) | none |
| Initial (dev) buy | amount in USD input, converted to lamports | USD input converted to wei | ≥ `minBuyRaw`. ≤ balance minus est. fees. Hidden if the creator turns it off. Oracle down: switch to native-unit input with an explicit label |
| Slippage (initial buy) | default from config, editable 0.5–50% | same | ≤ `maxSlippageBps`. Warn above 20% |
| Deadline | hidden ("valid ~60 s") | default from config, editable in Advanced | 30 s ≤ d ≤ `deadlineMaxSec` |
| Priority / gas | `priorityFeeSol` (`tradePresets.ts`) | "Network fee ≈ $X" plus a "sponsored" chip when `evmSponsorshipEnabled()` | none |
| Presale raise and deadline | fixed raise, **deadline 1–30 days (default 30)**, encoded in `whitelistRoot[0..4]` as u32 LE seconds, bytes 4..32 zero | hidden | integer days 1–30, otherwise "Pick 1–30 days" |
| Pre-launch marketing | yes (curve token, contract picked) | locked: "Solana-only for now" (`:1801`) | existing |
| Quote pair (PairPicker) | SOL or a supported pair | native only, locked | holders > 0 forces native (O6) |
| Community gate min-hold | raw = whole × 10^6 | raw = whole × 10^18 | ≤ 1B tokens, BigInt (`:298-312`) |
| Tokenized agent, Degen mode | yes | disabled with reason | existing refusal, moved earlier |
| Referral (launch partner) | is the team wallet since the pivot | same | same |

Validation runs in a [NEW] `validateLaunchForm(form, cfg)` (`src/lib/launchpad/validateLaunchForm.ts`), with one rule table keyed by config instead of `isRobinhood` branches. The submit-time refusal at `:2206-2231` stays as a backstop.

---

## 6. Wallet and network handling

- **Solana**: the Privy Solana embedded wallet through the existing `useSigma` / `SigmaWalletBridge.tsx` path. No changes.
- **EVM create**: only the **Privy embedded EOA** (`findEmbeddedWallet(linkedWallets, "ethereum")`, `useEvmLaunch.ts:215`). One embedded address serves every EVM chain (`chainsForPrivyChainType`, `chains.ts`). **No network-switch prompt is needed for create:** `sendEvmEoaTransaction({ evmChainId })` signs for the target chain directly, as long as the chain is in `PrivySdkHost.supportedChains`. The work items:
  - [MOD] `useEvmLaunch` takes `evmChainId` and `curve` from config instead of `EVM_LAUNCHPAD_CHAIN_ID` and `launchpadAddress()`, and reads receipts with the matching viem chain.
  - [MOD] `PrivySdkHost.tsx:229` adds `sepolia, baseSepolia, bscTestnet, robinhoodTestnetChain`, but only when `NEXT_PUBLIC_LAUNCH_TESTNETS=1`.
- **External EVM wallets** stay refused for create, with the existing copy. Network switching (`wallet_switchEthereumChain`, or Privy's `switchChain`) is only needed for **trading** surfaces if external wallets are ever allowed there. If so, the spec is a `NetworkSwitchBanner` [NEW]: "Your wallet is on {X}. Switch to {Y}" with a one-click switch, falling back to `wallet_addEthereumChain` with the config RPC and explorer, and trading blocked until the chain id matches.
- **No embedded EVM wallet yet**: show "Setting up your {Chain} wallet…" and trigger the existing provisioning path (`docs/multichain-architecture.md` §1). Block submit until it's ready.
- **Balance check**: read the native balance on the target chain (`evmRpcUrl(key)`). If it's short, show "You need ≈$X of {native} on {Chain}" with a **Fund** link to the existing cross-chain funding (`CrossChainBuy` / deBridge) and no inline bridging.
- **Unsupported chain**: an EVM key that isn't in Privy `supportedChains`, or is missing an RPC, gets `status: "unavailable"` with the reason "Wallet can't sign on {Chain} in this build". It's never selectable.
- **BNB caveats** from `docs/multichain-architecture.md` §0.2 that touch this flow: Privy on-ramp on BNB silently defaults to Ethereum, so hide on-ramp CTAs on BNB. Paymaster coverage is limited to Pimlico and Alchemy, so treat `sponsored` per chain, not globally.

---

## 7. Review/confirm step and transaction states

The founder removed confirmation screens (2026-10-13). The review is an **inline summary block above the submit button**, not a modal. On xl+ it also appears in the existing read-only right rail.

**Summary rows (per chain):**
- Chain, with badge, logo, and "Signed by your Sigma wallet 0xab…cd / 7Gx…k2".
- Contract and split: the existing `splitFeeCopy`.
- Trading fee: from the tier.
- Graduation: target, plus the migration fee on Solana.
- Initial buy: USD (native), with min received after slippage. On EVM, **min received is post-tax for taxed (Bagwork) tokens, using the net quote functions** (EVM fix 14: `quoteBuy`, `quoteSell`, `quoteSwapQuoteForToken`, `quoteSwapTokenForQuote` now return net amounts).
- Costs: Solana shows rent plus priority fee, and the contribution rent (~0.0012 SOL, reclaimable through `close_contribution`). EVM shows `estimateGas × maxFeePerGas`, or "sponsored".
- Deadline (EVM): "Expires in 2 min, at 14:32 your time". The value sent is `now + deadlineSec` computed **at signing**, not when the form loads.
- Explorer: link appears after submit.

**States**: `idle → preparing (simulate/estimate) → awaiting signature → submitted (hash plus explorer link) → confirming (n/N) → recording (POST record route) → done | failed`. The Solana pipeline keeps its typed `currentStep`. The EVM side keeps `evmStep` strings (`:601-606`), generalized with the chain label ("Deploying your market on Base…").

**Error mapping**
- Solana: `describeTxError` keyed by (program id, code). Add the new rows (§9).
- EVM: [NEW] `src/lib/evm/describeEvmError.ts` uses viem `decodeErrorResult` against the curve, pool, and factory ABIs and maps `errorName` to a sentence, with the same "never a bare code" contract as `describeTxError`. Common cases:
  - `Expired`: "The price moved past your deadline. Nothing was charged except gas."
  - `TradeTooSmall`: shows the minimum in USD.
  - Slippage: "Price moved more than your slippage".
  - `Paused`, `FeeTooHigh`, `PriceOffTwap` (Big Red), unauthorized (`NotAuthority`, `NotTimelock`, `NotPendingAuthority`), timelock (`TimelockNotQueued`, `TimelockNotReady`, `TimelockExpired`, `TimelockOpNotAllowed`).
  - User-rejected, insufficient funds, and wrong chain map to plain sentences.
- [MOD] the `describeTxError(e)` entry point gains an EVM branch, so call sites stay single-entry.

---

## 8. Component structure

```mermaid
graph TD
  P1["/create page.tsx"] --> CC["CreateConsole.tsx [MOD]"]
  P2["/launchpad?create=coin, LaunchpadPageLayout.tsx"] --> LCI["LaunchCreateInline.tsx [MOD]"]
  CC --> SEL["chain/LaunchChainSelector.tsx [NEW]"]
  LCI --> SEL
  SEL --> CARD["chain/LaunchChainCard.tsx [NEW]"]
  SEL --> BADGE["chain/ChainStatusBadge.tsx [NEW]"]
  LCI --> DLG["chain/ChainSwitchDialog.tsx [NEW]"]
  LCI --> REV["chain/LaunchReviewSummary.tsx [NEW]"]
  LCI --> HOOK1["useLaunchChains.ts [NEW]"]
  LCI --> HOOK2["useChainSwitchGuard.ts [NEW]"]
  LCI --> VAL["validateLaunchForm.ts [NEW]"]
  LCI --> EVM["evm/useEvmLaunch.ts [MOD]"]
  LCI --> SOL["solana/launchPipeline.ts runFairLaunchPipeline"]
  HOOK1 --> API["api/launchpad/chains/route.ts [MOD]"]
  HOOK1 --> CFG["launchChains.ts [NEW]"]
  CFG --> REG["wallets/chains.ts CHAINS"]
  CFG --> ADDR["launchChainAddresses.ts [NEW]"]
  CFG --> CONST["launchChainConstants.ts [NEW], shared with scripts/evm"]
  EVM --> VCH["wallets/evmLaunchChains.ts [NEW]"]
  REV --> ERR["solana/describeTxError.ts [MOD] + evm/describeEvmError.ts [NEW]"]
  CARD --> PILL["ChainPill.tsx [MOD]"]
```

Files:
- **[NEW]**:
  - `src/components/launchpad/chain/{LaunchChainSelector,LaunchChainCard,ChainStatusBadge,ChainSwitchDialog,LaunchReviewSummary}.tsx`
  - `src/lib/launchpad/{launchChains,launchChainAddresses,launchChainConstants,useLaunchChains,useChainSwitchGuard,validateLaunchForm}.ts`
  - `src/lib/wallets/evmLaunchChains.ts`
  - `src/lib/evm/{describeEvmError,useEvmTrade,useEvmClaim,useEvmAuthority}.ts`
  - `src/app/api/oracle/bnb-usd/route.ts`
  - `public/chains/ethereum.png`
  - `scripts/verify-launch-chain-parity.ts`
- **[MOD]**:
  - `CreateConsole.tsx` (drop `CHAIN_AVAILABILITY` for coins and use the selector)
  - `LaunchCreateInline.tsx` (replace the chain row, `launchChain` type, `isRobinhood` branches, and `submitRobinhood` into `submitEvm(cfg)`)
  - `chains/route.ts`, `launchpadConfig.ts`, `evmNetwork.ts`, `curveCapabilities.ts`, `useEvmLaunch.ts`, `useEvmBigRed.ts`
  - `bondingProgress.ts`, `fees.ts` (`feeChainFor`), `useSolUsd.ts`, `usdDisplay.ts`
  - `ChainPill.tsx`, `tradeChainGuard.ts`, `PrivySdkHost.tsx`, `referral/check/route.ts`, `evm/record/route.ts`, `indexMarkets.ts`, `evm/cron/sync/route.ts`
  - `prisma/schema.prisma` (comments), plus a new SQL migration

---

## 9. Frontend builder checklist

### 9.1 Solana builders (from `fixes-summary.md`, final)
- [ ] `programs.ts:782` `buildBuyInstruction`: append writable `["fee_vault", market.creator]` (launchpad id) when Big Red is off and the market isn't Gold-routed. Replace the team wallet with `["fee_vault", teamWallet]` in `launchSplitKeys` (SOL branch) and the referral wallet with `["fee_vault", referralWallet]` in `launchReferralKeys` (SOL branch). Leave the v2/quote branches unchanged.
- [ ] `programs.ts:881` `buildSellInstruction`: the same vault accounts. Show "first sell into a new vault pays ≈0.00089 SOL rent from proceeds" in the quote, and compute `min_sol_out` against net proceeds.
- [ ] `dexPrograms.ts:201` `buildSwapInstruction` (DEX program id vaults): always include `["fee_vault", pool.creator]` on Sigma-seeded SOL pools, add `["fee_vault", teamWallet]` on split pools (it may ride in the `referrer` slot), and add `["fee_vault", recordedReferral]` on legacy referral pools. Update the callers `useSigmaDex.ts:393` and `useTokenTrade.ts`.
- [ ] [NEW] `buildClaimFeeVaultInstruction({ program: "launchpad" | "dex", recipient })` with accounts recipient (signer, mut), fee_vault (seeds `["fee_vault", recipient]` under **that** program id), and system_program.
- [ ] [NEW] Fee-vault claim UI that shows **two balances**, curve vault and DEX vault, each with a Claim button. Read vault lamports minus rent and disable when ≤ 0 (`FeeVaultEmpty`). Mount it in the creator dashboard (`src/components/dashboard/DashboardPanels.tsx`) and the team-wallet view.
- [ ] [NEW] `buildRefundPresaleInstruction` (market, contribution `close = user`, user) plus a refund CTA on PresaleFixed markets when `now ≥ deadline && total < target && !claimed`. Read the deadline from `Market.whitelist_root[0..8]` (i64 LE). Legacy markets with 0 fall back to `trading_starts_at + 30d`. Update `marketDecode.ts`.
- [ ] [NEW] `buildCloseContributionInstruction` plus a "Reclaim rent (~0.0012 SOL)" action when `amount == 0 || claimed`.
- [ ] Presale create: encode the duration in seconds into `whitelistRoot[0..4]` (u32 LE, bytes 4..32 zero, 0 means default 30 days) wherever `useSigma.ts:1365` sends `ZERO_WHITELIST_ROOT` today, and add the 1–30 day field.
- [ ] `migrate` callers pass `treasury: PLATFORM_TREASURY`: `scripts/graduation-keeper.ts:558`, `scripts/launchpad-e2e.ts:295`, and `tests/{big-red,bagwork,fee-split,launch-referral}.ts`.
- [ ] Graduation keys on sellout: `graduation-keeper.ts` eligibility uses `realTokenReserves == 0` / `finalized`, and so does the auto-graduate cron in `launchPipeline.ts`. Update the test helper loops (`tests/big-red.ts:~265`, `launch-referral.ts:1903`, `fee-split.ts:1148`, `bagwork.ts:1350`).
- [ ] Rebuild both IDLs (`anchor build`, `target/idl`), then run `scripts/verify-client-ordinals.ts` and `scripts/verify-deployed-idl-parity.ts`.
- [ ] `describeTxError.ts` launchpad rows 6103–6113: 6103 FeeVaultMissing, … 6112, 6113 MigrationFeeExceedsLiquidity. Take names from the rebuilt IDL.
- [ ] `describeTxError.ts` `DEX_APPENDED` rows: 6029 QuoteMintHasAuthority, 6030 FeeVaultMissing, 6031 FeeVaultEmpty, 6032 FeeVaultTopUpExceedsProceeds, 6033 PoolTokenAccountTampered.
- [ ] Indexer and event decoders: `FeeVaultCredited`, `FeeVaultClaimed` (both programs), `PresaleRefunded`, `ContributionClosed`, `CurveSoldOut`, `MigrationFeePaid`. `TradeEvent.sol_amount` on sells now means net received.
- [ ] Tests that assert creator/team/partner wallet deltas should read vaults instead: `tests/big-red.ts:533, 3503-3561`, `launch-referral.ts`, `fee-split.ts` (DexCtx), `gold.ts`, `marketing-bolt-on.ts`.

### 9.2 EVM builders (final ABIs, uncommitted working tree)
- [ ] Re-sync literal ABIs from the final Solidity (`useEvmLaunch.ts` `LAUNCHPAD_ABI`, `useEvmBigRed.ts`, `curveCapabilities.ts`) and extend `scripts/evm/verify-curve-parity.mjs` §7 to the new entries. Alternative: generate `src/lib/evm/abi/*.ts` from `scripts/evm/compile.mjs` artifacts. Pick one and pin it. `createLaunchSplit` and the `markets()` layout are unchanged; `launchAndBuySplit(…, uint256 minTokensOut, uint256 deadline)` gained `deadline`.
- [ ] [NEW] `useEvmTrade(cfg)` covering curve `buy(address token, uint256 minTokensOut, address referrer, uint256 deadline)` (`SigmaBondingCurve.sol:1169`) and `sell(address token, uint256 tokensIn, uint256 minQuoteOut, address referrer, uint256 deadline)` (`:1331`), and pool `swapQuoteForToken(uint256 minTokensOut, address referrer, uint256 deadline)` / `swapTokenForQuote(uint256 tokensIn, uint256 minQuoteOut, address referrer, uint256 deadline)` (`SigmaPool.sol:509/566`). Then lift the `tradeChainGuard.ts` block per chain behind `flags.tradeEnabled`.
- [ ] Add `deadline` to `addLiquidity(uint256 tokensIn, uint256 minShares, uint256 deadline)` / `removeLiquidity(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut, uint256 deadline)` (`SigmaPool.sol:676/779`; quote with `quoteAddLiquidity` `:658`) in the liquidity UI (`LiquiditySection.tsx`), and to Big Red `removeLiquidityToCreator(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut, uint256 deadline)` (`SigmaBigRed.sol:619`; caller `useEvmBigRed.ts:319`).
- [ ] Net quotes: no new function names. `quoteBuy(token, quoteIn) → (tokensOut, fee, snipeTax, refund)` (`SigmaBondingCurve.sol:1845`), `quoteSell(token, tokensIn) → (quoteOut, fee)` (`:1911`), and pool `quoteSwapQuoteForToken` / `quoteSwapTokenForQuote` (`SigmaPool.sol:1016/1027`) now return what the user **receives** after the Bagwork/token tax, and slippage is checked post-tax. Set `minTokensOut`/`minQuoteOut` from these plus slippage. Fees round up, so quotes can differ by 1 wei from before.
- [ ] [NEW] `useEvmClaim`: `claim()` (curve `:1654`, pool `:841`), `claimTokens()` (pool `:874`), and the new **`claimTo(address payable to)`** (curve `:1667`, pool `:852`) and **`claimTokensTo(address to)`** (pool `:863`). The UI lets a recipient that can't receive ETH (a contract or multisig) send to another address, with a typed-address confirm.
- [ ] [NEW] Admin UI `useEvmAuthority`: two-step authority, `transferAuthority(address next)` (`:1773`, timelock-only) then `acceptAuthority()` (`:1780`, called by `pendingAuthority()`). Timelock is in the curve: `scheduleAdmin(bytes data) → bytes32 id` (`:1693`), `executeAdmin(bytes data)` (`:1711`), `cancelAdmin(bytes32 id)` (`:1731`), ETA from `timelockEta(id)`; delay `TIMELOCK_DELAY()` 48h, window `TIMELOCK_GRACE_PERIOD()` 14d. Only `setConfig(address treasury_, uint16 graduationFeeBps_)` (`:1743`), `transferAuthority`, and a re-pointing `setBagworkConfig` can be queued. `setPaused(bool)` (`:1753`) is immediate (authority). Show `MAX_GRADUATION_FEE_BPS()` (100) as read-only, and each market's fee via `marketGraduationFeeBps(token)`. Events: `AdminScheduled`, `AdminExecuted`, `AdminCancelled`, `AuthorityProposed`, `AuthorityTransferred`, `PausedSet`.
- [ ] `migrate(address token) returns (address pool)` (`:1480`, authority-only, once) deploys through `poolFactory` and seeds in one call; there is no pool argument (EVM fix 6). Remove any caller that passes a pool address and read the pool from the return value or event. A [NEW] EVM graduation keeper (`scripts/evm/graduation-keeper.ts`) calls `graduate(token)` (`:1433`, permissionless) and `migrate(token)` per chain; `migrateStalled(token)` (`:1511`) is unchanged.
- [ ] Pause UX: sells bypass pause (no time cap). On paused markets (`paused()`) keep sell, claims, and graduation enabled and show "Buys paused"; buys and launches revert `Paused`.
- [ ] Graduation at sellout on EVM: `graduate` requires `markets(token).realTokenReserves == 0`, and sells revert at sellout. Progress uses that sold-out check, with the target from config (`graduationQuote()` on-chain, `DEPLOY_TARGETS[chain].graduationTargetWei` in `scripts/evm/chainTargets.ts`).
- [ ] [NEW] `describeEvmError.ts`: decode the new custom errors `Expired` (curve, pool, Big Red), `NotTimelock`, `TimelockOpNotAllowed`, `TimelockNotQueued`, `TimelockNotReady`, `TimelockExpired`, `NotPendingAuthority`, `PriceOffTwap` (Big Red), plus `FeeTooHigh`, `Paused`, `NotAuthority`, `TradeTooSmall`, `SlippageExceeded`, `NotGraduatable`, all existing curve errors, and the pool and factory errors.
- [ ] Per-chain address wiring: `useEvmLaunch`, `useEvmBigRed`, `curveCapabilities`, the record route, `indexMarkets`, and the sync cron take `cfg.contracts` and `cfg.chainId`. Remove direct `robinhoodChain` imports from these call sites.
- [ ] Snipe-tax disclosure per chain from `cfg.timing.snipeTax.reachableStepsNote` on the create form and the token page.
- [ ] Bagwork TWAP valuation: the sell-limit exemption and 20%/day wall now value bags at the TWAP (30 min, `TWAP_PERIOD()`), so the "your bag is exempt" hint must read `twapPrice(token)` (curve, `:1936`) before graduation or `twapPrice()` (pool, `SigmaPool.sol:974`) after, not spot. Big Red market-cap displays: `marketCapQuote()` is now TWAP-based (auto-fire trigger, `SigmaBigRed.sol:285`); show live cap with `spotMarketCapQuote()` (`:293`). Auto `fire(bool auto_, uint256 minTokensOut)` (`:467`) can revert `PriceOffTwap` when spot is >2% over TWAP.

### 9.3 Shared
- [ ] [NEW] `launchChains.ts`, `launchChainAddresses.ts`, `launchChainConstants.ts` (shared with `scripts/evm`), and `evmLaunchChains.ts`.
- [ ] [MOD] `api/launchpad/chains/route.ts` returns all five chains with status, reason, capabilities per EVM chain, and fee labels.
- [ ] [NEW] `LaunchChainSelector` and family, mounted in `LaunchCreateInline` (replacing `~:2650-2700`) and `CreateConsole` (Coins/Presale tabs, replacing `CHAIN_AVAILABILITY`/`UNAVAILABLE_REASON` for coins).
- [ ] [MOD] `LaunchCreateInline`: widen the `launchChain` type, swap `isRobinhood` for `cfg.family`/`cfg.features`, replace `submitRobinhood` with `submitEvm(cfg)`, add the reset guard, and persist the last chain.
- [ ] [MOD] `referral/check/route.ts:123-126`: build `LAUNCH_CHAINS` from config (selectable keys), and resolve the handle's wallet per family.
- [ ] [MOD] `evm/record/route.ts:127`: change `z.literal("robinhood")` to an EVM launch key enum. Stamp `evmChainId` from config. Change `quoteAssetKey` from `"robinhood:native"` to `${key}:native`, and add registry rows in `quoteAssets.ts`.
- [ ] DB: [NEW] `prisma/sql/2026-11-xx-launch-chain-evm.sql` widens `TokenLaunch_chain_ck` to `('solana','robinhood','ethereum','base','bsc')` and the contract/chain CHECK to all EVM keys. Update the comments at `schema.prisma:2810-2824`. **No Prisma enum: `chain` is TEXT plus CHECK by design** (`2026-09-06-launch-chain.sql`).
- [ ] [MOD] `evmNetwork.ts`: generalize `ROBINHOOD_NETWORK_FILTER` to `EVM_NETWORK_FILTER` (every EVM row must match its chain's active `evmChainId`) and update `scripts/verify-robinhood-network.ts` §4 to match.
- [ ] [MOD] `bondingProgress.ts`: config target, sold-out handling, `NATIVE_RAW_PER_UNIT` from config. `scripts/verify-indexer.mjs` §6 still forbids `/1e9`.
- [ ] [MOD] `fees.ts`: `feeChainFor(key)`. Run `scripts/verify-fee-invariants.ts`.
- [ ] [NEW] BNB/USD oracle route, plus `useSolUsd.ts` `ENDPOINTS`/`CACHES` per key. Withhold USD when it's down.
- [ ] [MOD] `ChainPill.tsx`, plus a `public/chains/ethereum.png` asset.
- [ ] [MOD] `PrivySdkHost.tsx`: testnets behind a flag.
- [ ] [MOD] `tradePresets.ts`: per-family gas or priority settings, since EVM has no `priorityFeeSol`.
- [ ] Graduation keepers per chain: Solana `graduation-keeper.ts` (sellout), the [NEW] EVM keeper looping config chains, and the ops sidecar entry in `scripts/ops/run-sidecars.sh`.
- [ ] Analytics: `create_chain_viewed`, `create_chain_selected {from,to,reset_fields}`, `create_chain_blocked {key,status}`, `create_submit {key,family}`, and `create_result {key,ok,error_name}`.
- [ ] Tests:
  - unit tests for `resolveLaunchChainStatus`, `validateLaunchForm`, the presale duration encoding, and vault PDA derivation per program id
  - component tests for selector keyboard and a11y, plus the reset dialog
  - `verify-launch-chain-parity.ts` against each deployed curve
  - a Playwright create flow per testnet

**Counts: Solana 15, EVM 13, Shared 17. Total 45.**

---

## 10. Rollout plan

| Phase | Flag and config state | Exit criteria |
|---|---|---|
| 0. Refactor, no visible change | Config plus selector shipped. Only Solana and Robinhood selectable; ETH, Base, and BNB show Coming soon (no addresses) | Robinhood create unchanged on 46630 and 4663, and all verify scripts green |
| 1. Solana builder updates | Rebuilt IDLs, vault accounts, new instructions, and errors, deployed with the program upgrade | devnet create → trade → sellout → graduate → migrate (treasury) → swap → claim both vaults |
| 2. EVM testnets | `NEXT_PUBLIC_LAUNCH_TESTNETS=1` on beta. Base Sepolia (84532), BSC testnet (97), and Sepolia (11155111) addresses set | Create, trade with deadline, sellout, graduate, keeper migrate through factory, claimTo, the two-step authority drill, and timelocked fee change |
| 3. Base mainnet | Address set, `tradeEnabled` on, `launchEnabled` on for an allowlist first, then everyone | EVM trade path live, keeper running, parity script green |
| 4. BNB mainnet | Same, after the BNB/USD oracle and the sponsorship decision | Same |
| 5. Ethereum mainnet | Same, with a gas-cost warning | Same |

Kill switch: `NEXT_PUBLIC_LAUNCH_DISABLED_CHAINS=base,bsc` ([NEW]) forces `coming_soon` with the reason "Temporarily paused", without a redeploy of contracts.

**QA matrix** (each cell runs create, first buy, sell, error copy, explorer link, and progress bar):

| | Solana (devnet) | Robinhood (46630) | Base Sepolia | BSC testnet 97 | Sepolia |
|---|---|---|---|---|---|
| Fair launch, plain split | ✓ | ✓ | ✓ | ✓ | ✓ |
| Gold (holders > 0, hour) | ✓ | ✓ (capability) | ✓ | ✓ | ✓ |
| Big Red manual / target mcap | ✓ / ✓ | ✓ / disabled | ✓ / disabled | ✓ / disabled | ✓ / disabled |
| Presale fixed + 1/30-day deadline + refund | ✓ (flagged) | disabled | disabled | disabled | disabled |
| Team wallet by address and by @handle | ✓ | ✓ | ✓ | ✓ | ✓ |
| Chain switch reset dialog (family and same-family) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Oracle down: USD withheld | ✓ | ✓ | ✓ | ✓ (BNB oracle) | ✓ |
| Coming soon (address unset) | n/a | ✓ | ✓ | ✓ | ✓ |
| Paused curve | n/a | ✓ | ✓ | ✓ | ✓ |
| Deadline expiry (set 30 s, delay sign) | n/a | ✓ | ✓ | ✓ | ✓ |
| Mobile compact selector and keyboard-only | ✓ | ✓ | ✓ | ✓ | ✓ |
| Sellout → graduate → migrate (keeper) | ✓ | ✓ | ✓ | ✓ | ✓ |

---

## 11. Open questions for Mitchell

1. **USD-first vs native symbols.** The 2026-08-23 rule says no native figures on user surfaces (`usdDisplay.ts`, `bondingProgress.ts`). This spec shows USD first, with native as muted secondary text ("4.2 ETH") on the chain card and review only. Is that OK, or should native stay hidden?
2. **Ship order and gating.** Do you agree no EVM chain goes Live until in-app EVM trading exists (there's none today, `tradeChainGuard.ts`)? And is the order Base, then BNB, then Ethereum right?
3. **Robinhood's "current value"** is 4.2 ETH, the same as Ethereum and Base. Can you confirm? Also, on EVM, should the target be shown as the round 4.2 / 12.6 or as the curve's exact derived/sellout raise?
4. **BNB 3:1 is fixed.** If ETH/BNB drifts far from 3, the BNB target's dollar value diverges from ETH chains. Is that acceptable, or should the target be re-set at each deploy?
5. **Ethereum mainnet create gas** could cost a creator tens of dollars. Should Sigma sponsor it, or show the cost and let them pay? Same question for BNB, which has limited paymasters.
6. **Default chain.** Last launched-on chain, falling back to Solana: OK? Or always Solana?
7. **EVM deadline defaults** (120 s on L2s and BNB, 600 s on Ethereum): OK?
8. **Presale, marketing, and the Tokenized Agent stay Solana-only** on new EVM chains: confirm?
9. **Fee-vault claims are split across two programs** (curve and DEX), so creators claim twice. Show two buttons, or one "Claim all" that sends two transactions?
10. **Pause behavior** (sells bypass pause vs a capped pause length) and the **graduation fee cap value**: which did the EVM fix choose? The UI copy depends on it.
11. **Chain order on the selector** (Solana, Robinhood, Base, BNB, Ethereum): OK?
