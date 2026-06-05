# Sigma Liquidity v2 — Fee Tiers + Concentrated Liquidity

**Goal:** make Sigma's own AMM competitive with Raydium in every way — multiple
fee tiers and concentrated liquidity (CLMM) — while keeping the Add-Liquidity
flow friendly for retail.

**Status:** Phase 1 (UI w/ mock data) shipped. This spec defines Phase 2. It is
a plan only — no on-chain code or fund movement until explicitly approved. All
swaps/adds/removes are signed by the user in their own wallet; Sigma never
custodies or moves funds.

---

## 0. How Raydium does it (the bar we're matching)

Raydium actually runs **two separate on-chain programs**, and routes trades
across both:

| | Standard AMM (CPMM) | CLMM (Concentrated) |
|---|---|---|
| Curve | constant product `x·y=k`, full range | Uniswap-v3 style ticks |
| LP token | fungible SPL token | **per-position NFT** |
| Fee tiers | one per pool | **0.01 / 0.05 / 0.25 / 1%** selectable |
| Capital efficiency | low | high (10–4000×) |
| Management | set & forget | range can go out-of-range |
| Who uses it | passive retail, new tokens | active LPs, market makers |

The key insight: **fee tier and pool type are properties of the pool, fixed at
creation.** A pair like SOL-USDC can have several pools (different tiers/types)
living side by side; Raydium's UI groups them and its router splits the trade.

We mirror this: Sigma ships **two pool engines** (Standard + Concentrated) and
**three fee tiers**, with retail-friendly defaults layered on top.

---

## 1. Fee Tiers

Three tiers, stored as basis points:

| Tier | bps | Use case | Auto-assigned at graduation when… |
|---|---|---|---|
| **0.04%** | 4 | Stable / correlated pairs (USDC-USDT, SOL-USDC) | quote is USDC **and** token is a stable/bluechip class |
| **0.25%** | 25 | Standard tokens | default for "normal" graduated tokens |
| **1.00%** | 100 | Volatile / meme tokens | token classified meme/high-vol (most launchpad grads) |

### When is the tier chosen?

**At pool creation — not on every add.** This is the Raydium/Uniswap model and
the right one:

- **At graduation**, Sigma auto-creates the *canonical* pool for the pair and
  auto-selects the tier from the token's volatility class (table above). The
  creator can override the suggested tier in the graduation/create flow.
- **When a user clicks "Add Liquidity" on a row**, the tier is already fixed by
  that pool — the user just *sees* it, they don't pick it. No extra friction.
- **Power users** can spin up an alternate-tier pool for the same pair via an
  advanced "Create Pool" entry. This is the only place a tier is *selectable*.

### Avoiding liquidity fragmentation (important for a young launchpad)

Three tiers × two types = up to 6 pools per pair. For a new venue that *kills*
retail UX. Mitigations:

1. **One canonical pool per pair in the main table.** The Liquidity Pools table
   shows the deepest pool per pair by default, with an expandable "other tiers"
   disclosure (exactly like Uniswap's pool grouping). A `FeeTierBadge` shows the
   active tier on each row.
2. **Smart-default routing.** The swap router aggregates across all of a pair's
   pools so depth isn't visibly split to a trader.
3. **Discourage redundant pools.** "Create Pool" warns if a healthy pool already
   exists at a nearby tier.

### Table display

- Add a **`FeeTierBadge`** to every pool row — `0.04% / 0.25% / 1%`, blue chip,
  matching the existing droplet+quote chip styling we just built.
- Add a **`PoolTypeBadge`** — a small "Standard" vs "Concentrated" pill (icon +
  label) so the type is legible at a glance, as Raydium does.
- New optional **Fee Tier** sort/filter chip in the tab bar.

---

## 2. Standard vs Concentrated — the UX recommendation

This is the part that makes or breaks retail adoption. Recommendation:

### Default to a **"Recommended" range**, never hide "Full Range"

When the user clicks **Add Liquidity**, the drawer opens on the pool that was
clicked (token, quote, tier already fixed). At the top is a **3-way segmented
strategy toggle**:

```
┌─────────────────────────────────────────────────────┐
│   ●  Recommended      ○  Full Range      ○  Custom    │
└─────────────────────────────────────────────────────┘
```

- **Recommended** (default, selected): a *concentrated* position with a smart
  auto-range Sigma picks from the token's volatility class
  (e.g. ±15% for stables, ±40% standard, ±60–80% for memes). Retail gets the
  capital-efficiency upside of CLMM **without ever seeing a tick.** One tap, done.
- **Full Range**: a single tap that sets the range to the whole curve — behaves
  exactly like the old constant-product pool. The "I just want it simple and
  safe" button.
- **Custom**: reveals the price-range editor (min/max price inputs, a price
  chart with draggable bounds, and Wide / Balanced / Narrow presets). For pros.

> **Why this over "ask Standard-or-Concentrated first"?** Forcing a cold
> Standard-vs-Concentrated decision makes 90% of users bounce — they don't know
> the difference. Leading with a great *default range* (concentrated under the
> hood) gives them Raydium-grade efficiency by default, while "Full Range" stays
> one tap away for the cautious. We win on APR **and** on simplicity.

### Plain-language framing (shown inline, not in a doc nobody reads)

Under the toggle, a single sentence updates per choice:

- **Recommended:** *"Earn more by focusing your liquidity near today's price.
  Sigma picks a smart range for you. If the price moves far, you'll earn less
  until it comes back."*
- **Full Range:** *"Set and forget. Your liquidity works at every price — lower
  maintenance, but earns less per dollar. Best for hands-off LPs."*
- **Custom:** *"Pick your own price range. Tighter = more fees but more
  babysitting."*

Plus three live signals so they feel the tradeoff without jargon:
- **Est. APR** (updates with the range — tighter shows higher),
- a **Risk meter** (Low → High),
- an **"In range" indicator** showing where current price sits inside the chosen
  band.

### "Out of range" is the one concept we *must* teach

The single failure mode that surprises retail is a concentrated position going
out of range (stops earning). We surface it relentlessly:
- preview warns if the chosen range is very tight,
- a **My Positions** row shows a green **In range** / amber **Out of range**
  pill with a one-tap "Rebalance" action,
- optional notification when a position drifts out of range.

### Recommended flow (end to end)

```
Add Liquidity (from a pool row — token/quote/tier fixed)
  │
  ├─ Step 1  Strategy:  [Recommended ▸] · Full Range · Custom
  │            └─ Custom → range editor (chart + min/max + presets)
  │
  ├─ Step 2  Amounts:  dual-token input, auto-balanced to the range
  │            (full-range = any ratio; concentrated = ratio implied by range)
  │
  └─ Step 3  Preview:  price range · est. fees/APR · pool share ·
               out-of-range warning · slippage  →  [Add Liquidity]
                 (user signs in their own wallet)
```

A separate **Create Pool** entry (advanced, behind a "＋ New Pool" affordance)
is the *only* place fee tier + pool type are chosen from scratch:

```
Create Pool → pick quote (SOL/USDC) · fee tier (0.04/0.25/1%) ·
              type (Standard/Concentrated) · initial price · first deposit
```

---

## 3. On-chain architecture

Two programs, mirroring Raydium, so each stays simple and auditable:

1. **Sigma CPMM** (Standard) — `x·y=k`, fungible LP mint, full-range only.
   Instructions: `init_pool`, `add_liquidity`, `remove_liquidity`, `swap`.
2. **Sigma CLMM** (Concentrated) — tick-based, per-position NFT.
   Instructions: `init_pool`, `open_position`, `add_liquidity`,
   `remove_liquidity`, `collect_fees`, `swap`. Tick math, a price oracle, and
   tick-bitmap accounts.

**Graduation** creates the canonical pool (default tier, Standard for the
simplest path; a CLMM canonical pool is a later option). Fees auto-compound into
reserves / are claimable per position. Protocol-seeded initial liquidity is
locked/burned as today.

### Rollout (de-risked, ships value early)

- **Phase 2a — Fee tiers on the existing Standard AMM.** Low complexity,
  immediate Raydium parity on fees. Add the `feeBps` tier selection + table
  badges + canonical-pool graduation. *Ship this first.*
- **Phase 2b — CLMM.** The big lift (tick math, NFT positions, oracle, indexer,
  range UI). Layer the "Recommended/Full Range/Custom" flow on top.
- **Phase 2c — Router + pool grouping** so multiple tiers/types per pair don't
  fragment UX or depth.

---

## 4. Prisma models

Replaces the single implicit "1% pool" assumption with explicit tier + type.

```prisma
enum AmmPoolType {
  STANDARD      // constant-product, full-range, fungible LP token
  CONCENTRATED  // CLMM: tick ranges, per-position NFT
}

enum PositionStatus {
  OPEN
  OUT_OF_RANGE  // concentrated position currently outside its band
  CLOSED
}

model LiquidityPool {
  id           String      @id @default(cuid())

  // identity — a pool is unique per (pair, tier, type)
  launchId     String?     // graduated Launch this pool came from (null = manual pair)
  launch       Launch?     @relation(fields: [launchId], references: [id])
  baseMint     String      // the token mint
  quoteMint    String      // SOL or USDC mint
  quoteSymbol  String      // "SOL" | "USDC" — denormalized for display

  // economics
  poolType     AmmPoolType
  feeBps       Int         // 4 | 25 | 100
  tickSpacing  Int?        // CONCENTRATED only (derived from feeBps)

  // on-chain handles
  poolAddress  String      @unique  // pool PDA
  lpMint       String?     // STANDARD: fungible LP mint; CONCENTRATED: null
  baseVault    String
  quoteVault   String

  // live state (refreshed by indexer; u64/u128 stored as decimal strings)
  baseReserve  String      @default("0")
  quoteReserve String      @default("0")
  sqrtPriceX64 String?     // CONCENTRATED current price
  currentTick  Int?        // CONCENTRATED current tick

  // denormalized metrics snapshot (what the table reads — matches SigmaPool)
  tvlUsd       Float       @default(0)
  volume24hUsd Float       @default(0)
  fees24hUsd   Float       @default(0)
  aprPct       Float       @default(0)

  isCanonical  Boolean     @default(false) // the headline pool for this pair
  createdAt    DateTime    @default(now())
  positions    LiquidityPosition[]

  @@unique([baseMint, quoteMint, feeBps, poolType])
  @@index([launchId])
  @@index([baseMint, quoteMint])
}

model LiquidityPosition {
  id            String         @id @default(cuid())
  poolId        String
  pool          LiquidityPool  @relation(fields: [poolId], references: [id])
  ownerId       String         // Sigma user
  owner         User           @relation(fields: [ownerId], references: [id])
  walletAddress String         // wallet holding the LP token / position NFT

  // STANDARD
  lpTokenAmount String?        // u64 as string

  // CONCENTRATED
  positionMint  String?        // position NFT mint
  tickLower     Int?
  tickUpper     Int?
  liquidity     String?        // L (u128 as string)

  // accounting (denormalized for PnL display — matches SigmaPosition)
  depositedUsd  Float          @default(0)
  feesEarnedUsd Float          @default(0)
  status        PositionStatus @default(OPEN)

  createdAt     DateTime       @default(now())
  closedAt      DateTime?

  @@index([ownerId])
  @@index([poolId])
}
```

### Matching TS shapes (`liquidityMock.ts` → real)

Extend the existing mock/display types so Phase 1 UI keeps working and Phase 2
swaps mock → API with no table changes:

```ts
export type AmmPoolType = "STANDARD" | "CONCENTRATED";
export type FeeTier = 4 | 25 | 100;            // bps

export interface SigmaPool {
  // …existing fields…
  feeBps: FeeTier;          // was a fixed 100; now 4 | 25 | 100
  poolType: AmmPoolType;    // NEW
  isCanonical: boolean;     // NEW — drives table grouping
}

export interface SigmaPosition {
  // …existing fields…
  // concentrated extras (null/undefined for standard):
  rangeLowerPrice?: number;
  rangeUpperPrice?: number;
  inRange?: boolean;        // drives the In-range / Out-of-range pill
}
```

---

## 5. Component structure

```
LiquiditySection.tsx
├─ PoolsTable
│   ├─ PoolCell  (avatar + name)               ← exists
│   ├─ FeeTierBadge   0.04% / 0.25% / 1%        ← exists as fee chip; tier-ize
│   ├─ PoolTypeBadge  Standard / Concentrated   ← NEW
│   └─ row "other fee tiers" disclosure          ← NEW (pool grouping)
│
├─ AddLiquidityDrawer  (wizard — replaces preview-only drawer)
│   ├─ StrategyToggle   Recommended · Full Range · Custom   ← NEW
│   ├─ RangeEditor      chart + min/max + Wide/Balanced/Narrow ← NEW (Custom)
│   ├─ AmountsStep      dual-token input, auto-balance to range
│   ├─ APRMeter + RiskMeter + InRangeIndicator              ← NEW
│   └─ PreviewStep      range · est APR · share · warnings
│
├─ CreatePoolDrawer   (advanced)                ← NEW
│   ├─ QuoteSelect (SOL/USDC)
│   ├─ FeeTierSelect (0.04 / 0.25 / 1%)         ← only place tier is chosen
│   ├─ PoolTypeSelect (Standard / Concentrated)
│   └─ InitialPrice + first deposit
│
└─ PositionsTable
    └─ PositionCard
        ├─ RangeBar (concentrated)              ← NEW
        └─ InRange / OutOfRange pill + Rebalance ← NEW
```

API/lib seams (Phase 2): `getSigmaPools()` / `getSigmaPositions()` swap from the
deterministic mock to indexer-backed queries with the same return shapes; add
`createPool`, `addLiquidity`, `removeLiquidity`, `collectFees` lib functions that
build unsigned transactions for the user to sign.

---

## 6. Open decisions to confirm

1. **Graduation default pool type** — ✅ **DECIDED: graduate into a Standard
   (full-range) canonical pool.** No price history at graduation = any
   concentrated band would immediately go out of range; full-range guarantees
   continuous depth during price discovery and is simplest to seed/lock.
   Concentrated (CLMM) pools are opened by LPs *after* price stabilizes and are
   additive. Data models, pool types, and components are built CLMM-aware from
   the start so 2b is additive, not a rewrite.
2. **Stable tier (0.04%) eligibility** — auto-detect from a curated
   stable/bluechip quote list, or only offer it in the advanced Create flow?
3. **Position model for concentrated** — NFT-per-position (Raydium/Uni parity,
   composable) vs a simpler account model (less composable, easier indexer).
4. **Notifications** — do we want out-of-range push alerts in 2b or 2c?
```

