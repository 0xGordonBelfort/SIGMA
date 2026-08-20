# Sigma Multi-Chain Upgrade — Technical Architecture

**Scope:** two additive changes to the existing Solana-native Sigma app.

1. Upgrade Privy from Solana-only embedded wallets to **multi-chain embedded wallets** (Solana + Base + BNB Chain).
2. Add **multi-chain trading on top of the existing Solana DEX** — a user spends their Solana USDC to buy a token on Base or BNB Chain, behind a unified **USD Balance**.

**Baseline, verified at `main@a477865`:** Next.js 15.5.23 App Router · React 19 · Prisma 5.22 / Postgres (Supabase) · `@privy-io/react-auth` **3.25.0** · `@solana/web3.js` **v1** · Supabase Auth, with Privy on `customAuth` against the Supabase JWT. No EVM dependency is installed today — `viem`, `permissionless`, `@privy-io/node` all need adding.

## 0.1 What is *not* changing

The launchpad, bonding curves, prediction markets, Solana DEX, live rooms, bounties and auctions are untouched. Concretely, none of this work edits the trade logic in `useSigma()` ([useSigma.ts:367](src/lib/solana/useSigma.ts:367)), `useSigmaDex()` ([useSigmaDex.ts:208](src/lib/solana/useSigmaDex.ts:208)), `useTokenTrade.ts` or `quickSell.ts`.

**A buy of a Solana token must never enter the cross-chain path.** The new code sits beside the old one and shares only the wallet and ledger layers:

```mermaid
graph LR
  U["Buy button<br/>(existing UI)"] --> D{"target token<br/>chain?"}
  D -->|Solana| S["<b>EXISTING PATH — UNCHANGED</b><br/>useSigmaDex / useSigma<br/>bonding curve or Sigma DEX"]
  D -->|Base / BNB| X["<b>NEW</b> §3 intent router<br/>deBridge DLN + destination hook"]
  W["§1 Wallet table<br/>one user → many chains"] --- S
  W --- X
  L["§2 USD Balance ledger<br/>funded by Solana USDC"] --- X
  G["§4 Gas abstraction<br/>Solana fee payer · EVM paymaster"] --- S
  G --- X
```

Solana stays the home chain. **Solana USDC is the funding base and the unit of account** — this is a one-directional design (Solana USDC → token on Base/BNB, and back), not a symmetric any-chain-to-any-chain aggregator. That asymmetry is what keeps it small.

## 0.2 Read this before designing anything: BNB Chain is the hard part

Base is routine. BNB is not, and four facts drive most of the design decisions in this document:

| | Base (8453) | BNB Chain (56) |
|---|---|---|
| **Native USDC via CCTP** | ✅ domain 6 | ❌ **Not supported at all.** BNB is a CCTP domain for USYC only |
| **The "USDC" token** | Circle-native, **6 decimals** | **Binance-Peg** `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d`, **18 decimals** |
| **Gasless sweep (EIP-3009)** | ✅ present | ❌ `authorizationState` and `DOMAIN_SEPARATOR` both revert |
| **Paymaster coverage** | Pimlico, Alchemy, Coinbase CDP, Circle | **Pimlico or Alchemy only** |
| **Privy card on-ramp** | ✅ native + USDC | ❌ unsupported — silently defaults to **Ethereum mainnet** |

Three consequences worth internalising now:

1. **A "CCTP rail + destination DEX aggregator" architecture is structurally disqualified**, because it cannot serve the BNB leg at all. That is why §3 picks a single intent rail that covers both chains rather than a clever per-chain split.
2. **The 18-decimal difference is a `10¹²` error waiting to happen.** Every amount crossing the BNB boundary converts explicitly; the token registry asserts `decimals()` at boot rather than trusting a constant.
3. **Binance-Peg USDC is a claim on Binance's reserves, not Circle's**, and can depeg independently. That is real counterparty risk landing on your USD ledger, and it is a business decision — not something the code can fix. If it is unacceptable, the honest answer is to ship Base first and treat BNB as a separate decision.

## 0.3 Build order, and why

The dependency that surprises people is **§4 → §1**: if the EVM strategy is ERC-4337 with a counterfactual smart account, the address the user deposits to is the *smart account*, not the Privy EOA — so the gas decision silently determines what the wallet table stores. Decide it before writing the first `Wallet` row, or you will migrate every user's deposit address later. EIP-7702 avoids this by keeping the EOA, which is why §4 recommends it where available.

| Order | Work | Ships value on its own? |
|---|---|---|
| 1 | §1 wallet table + backfill, **dual-write, no reads switched** | No — invisible, and safely revertible |
| 2 | §4 EVM account-model decision (7702 vs 4337) | No — but it unblocks §1's reads |
| 3 | §1 flip readers to the resolver; EVM wallets provisioned | Yes — users have Base/BNB addresses |
| 4 | §2 ledger + Solana USDC deposit watcher | Yes — the USD Balance becomes real |
| 5 | §4 Solana fee payer + `assertSponsorable` | Yes — gasless Solana trading |
| 6 | §3 cross-chain buy, **Base only** | Yes — the headline feature |
| 7 | §3 + §4 BNB leg | Yes — completes the brief |

Steps 1–2 are reversible and worth doing even if the rest slips.

## 0.4 Provenance and what is unverified

Every section here was drafted, attacked by an independent adversarial reviewer, and repaired — a process that found 19 critical defects in the first draft, including a fee payer that blind-signed third-party instructions and a reorg path that silently destroyed deposits. Those fixes are carried into this version.

**⚠︎ callouts mark claims not confirmed against a primary source**, each with the command that settles it. Treat them as blocking. The largest is that **`@privy-io/node` is not installed**, so the server-side identity check in §1.5 is written but unverified.

None of this code has been typechecked as an integrated whole — `viem`, `permissionless` and `@privy-io/node` are not installed. Budget a real `npx tsc --noEmit` pass as the first implementation step.


## Contents

- [0.1 What is not changing](#01-what-is-not-changing)
- [0.2 Read this before designing anything: BNB Chain is the hard part](#02-read-this-before-designing-anything-bnb-chain-is-the-hard-part)
- [0.3 Build order, and why](#03-build-order-and-why)
- [0.4 Provenance and what is unverified](#04-provenance-and-what-is-unverified)
- [1. WALLET LAYER — MULTI-CHAIN PRIVY EMBEDDED WALLETS](#1-wallet-layer-multi-chain-privy-embedded-wallets)
  - [1.1 The corrected Privy config](#11-the-corrected-privy-config)
  - [1.2 The Wallet model](#12-the-wallet-model)
  - [1.3 Migrating 127 references across 58 files](#13-migrating-127-references-across-58-files)
  - [1.4 The chain-aware hook](#14-the-chain-aware-hook)
  - [1.5 The link route](#15-the-link-route)
- [2. BALANCE LAYER — THE UNIFIED USD BALANCE](#2-balance-layer-the-unified-usd-balance)
  - [2.1 Schema](#21-schema)
  - [2.2 Concurrency](#22-concurrency)
  - [2.3 Exactly-once posting](#23-exactly-once-posting)
  - [2.4 Deposit ingestion — Solana USDC only](#24-deposit-ingestion-solana-usdc-only)
  - [2.5 Reconciliation and the kill switch](#25-reconciliation-and-the-kill-switch)
- [3. EXECUTION LAYER — SOLANA USDC → TOKENS ON BASE & BNB](#3-execution-layer-solana-usdc-tokens-on-base-bnb)
  - [3.1 The rail](#31-the-rail)
  - [3.2 The seam: Solana targets never enter this path](#32-the-seam-solana-targets-never-enter-this-path)
  - [3.3 Intent vocabulary](#33-intent-vocabulary)
  - [3.4 State machine](#34-state-machine)
  - [3.5 Persistence](#35-persistence)
  - [3.6 The path](#36-the-path)
  - [3.7 Slippage, expiry, MEV](#37-slippage-expiry-mev)
  - [3.8 Selling back](#38-selling-back)
- [4. GAS ABSTRACTION — NO GAS TOKEN, EVER](#4-gas-abstraction-no-gas-token-ever)
  - [PART A — SOLANA (the home chain, where every trade starts)](#part-a-solana-the-home-chain-where-every-trade-starts)
  - [PART B — EVM (Base + BNB, the destination side)](#part-b-evm-base-bnb-the-destination-side)
- [5. OPERATIONAL CHECKLIST](#5-operational-checklist)
  - [5.1 Dependencies to add](#51-dependencies-to-add)
  - [5.2 Environment variables](#52-environment-variables)
  - [5.3 Migrations](#53-migrations)
  - [5.4 Verification gate](#54-verification-gate)
  - [5.5 Blocking unknowns](#55-blocking-unknowns)
  - [5.6 Sidecars](#56-sidecars)
  - [5.7 What to watch in production](#57-what-to-watch-in-production)


---

## 1. WALLET LAYER — MULTI-CHAIN PRIVY EMBEDDED WALLETS

Solana stays the home chain. This layer adds an EVM address per user (Base + BNB) beside the existing Solana embedded wallet and replaces `User.embeddedWalletAddress` with a per-chain `Wallet` table. No trade-path file changes.

### 1.1 The corrected Privy config

`embeddedWallets.solana` is nested correctly today; `ethereum` is simply absent. Typing the config as `PrivyClientConfig` catches a *mis-nested* `solana` (TS2353 — the top-level `solana?:` key is the @solana/kit RPC config) but **not** an omitted `ethereum`, since every key is optional. So: an intersection type *and* a runtime assertion.

```tsx
// src/lib/privy/PrivySdkHost.tsx — replaces PRIVY_CONFIG (lines 37-104)
import type { PrivyClientConfig } from "@privy-io/react-auth";
import { base, bsc } from "viem/chains"; // npm i viem@2.47.12 — transitive only today; `npm ls viem` must show ONE deduped copy

type CreateOnLogin = "users-without-wallets" | "all-users" | "off"; // not exported from the root
// PrivyClientConfig makes every key optional, so omitting `ethereum` compiles
// clean — that is the live bug. Requiring both makes it TS2322.
type SigmaPrivyConfig = PrivyClientConfig & {
  embeddedWallets: {
    ethereum: { createOnLogin: CreateOnLogin };
    solana: { createOnLogin: CreateOnLogin };
  };
};

const PRIVY_CONFIG: SigmaPrivyConfig = {
  loginMethods: ["email"],
  appearance: { theme: "dark", accentColor: "#FFFFFF", walletList: [],
    logo: process.env.NEXT_PUBLIC_PRIVY_LOGO_URL ?? undefined },
  // TOP-LEVEL keys, not children of embeddedWallets. viem/chains, not
  // @privy-io/chains: every downstream EVM path takes a viem `Chain`.
  supportedChains: [base, bsc],
  defaultChain: base,
  // "all-users", not "users-without-wallets": the SDK's gate counts ANY linked
  // wallet of that chainType, so a user who connected Phantom would never get
  // an embedded Solana wallet — and we need an address per chain we can watch
  // for deposits. Intended change: users with an external wallet gain one.
  embeddedWallets: {
    ethereum: { createOnLogin: "all-users" },
    solana: { createOnLogin: "all-users" },
  },
};
```

`customAuth` (`PrivySdkHost.tsx:229-244`) stays as-is — the Supabase JWT bridge is the only reason `authenticated` flips, hence the only reason `createOnLogin` fires. Drop `requireUserPasswordOnCreate`/`noPromptOnSignature` (v1 keys, ignored in v3). The comment at `:83` describing a top-level `solana` key behind an `as unknown as object` cast is stale — that bug is fixed; delete it.

```tsx
// src/lib/privy/PrivyProvisioningAssert.tsx — mounted inside the real PrivyProvider
"use client";
import { useEffect, useRef } from "react";
type Acct = { type?: string; chainType?: string; walletClientType?: string; connectorType?: string };

/** The resolved createOnLogin is on no public API — linked accounts after login
 *  are the only observable. Dev-only. */
export function PrivyProvisioningAssert({ ready, authenticated, linkedAccounts }:
  { ready: boolean; authenticated: boolean; linkedAccounts: Acct[] }) {
  const checked = useRef(false);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || !ready || !authenticated || checked.current) return;
    checked.current = true;
    // Same predicate as the SDK's getEmbeddedConnectedWallet, on the only
    // chain-agnostic list.
    const emb = linkedAccounts.filter((a) => a.type === "wallet"
      && a.walletClientType === "privy" && a.connectorType === "embedded");
    for (const want of ["ethereum", "solana"] as const)
      if (!emb.some((a) => a.chainType === want))
        console.error(`[sigma-wallet] NO embedded ${want} wallet after login — `
          + `embeddedWallets.${want}.createOnLogin did not take effect.`);
  }, [ready, authenticated, linkedAccounts]);
  return null;
}
```

### 1.2 The `Wallet` model

```prisma
// prisma/schema.prisma
enum WalletChainType {
  SOLANA
  EVM
}

// Order is NOT load-bearing: Postgres sorts enums by declaration order, so
// ranking happens in app code (PROVIDER_RANK), never `orderBy:{provider}`.
enum WalletProvider {
  PRIVY_EMBEDDED
  EXTERNAL
  SMART_ACCOUNT
}

model Wallet {
  id     String @id @default(cuid())
  userId String
  user   User   @relation("UserWallets", fields: [userId], references: [id], onDelete: Cascade)
  chainType WalletChainType
  // CAIP-2 STORAGE id ("solana:5eykt4Us…", "eip155:8453", "eip155:56"). Never a
  // Privy argument — Privy's are "solana:mainnet|devnet|testnet".
  caip2   String
  // EVM stored LOWERCASE (CHECK below); checksum casing is a render concern and
  // storing it lets (caip2,address) admit the same EOA twice.
  address String
  provider  WalletProvider @default(PRIVY_EMBEDDED)
  isPrimary Boolean        @default(false)
  privyWalletId String?  // null unless delegated — a fresh wallet has none
  createdAt     DateTime @default(now())

  // THE idempotency key, same idiom as DexSwap's @@unique([txSig,eventIndex]).
  // Address alone is wrong: the identical EVM EOA is a legitimate row on BOTH
  // Base and BNB, because isPrimary and provider are per-chain facts.
  @@unique([caip2, address]) // also serves the chain-scoped reverse lookup
  @@index([userId, caip2])
  @@index([privyWalletId])
}
```

`User` gains only `wallets Wallet[] @relation("UserWallets")`.

```sql
-- prisma/sql/2026-08-20-wallet-constraints.sql
-- npx prisma db execute --file <this> --schema prisma/schema.prisma
-- No _prisma_migrations table: db push + db execute only, never migrate dev/deploy.

-- One primary per (user,chain). Prisma has no partial-index syntax, and
-- @@unique([userId,caip2,isPrimary]) would instead cap the user at one
-- NON-primary wallet per chain. The linker matches this NAME in its P2002 branch.
CREATE UNIQUE INDEX IF NOT EXISTS "Wallet_one_primary_per_user_chain"
  ON "Wallet" ("userId","caip2") WHERE "isPrimary";

ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS "Wallet_evm_lowercase_ck";
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_evm_lowercase_ck"
  CHECK ("chainType" <> 'EVM'::"WalletChainType" OR "address" = lower("address"));

```

### 1.3 Migrating 127 references across 58 files

Strangler fig, one phase per deploy. **P1** add the table. **P2** dual-write from the three address writers (`PATCH /api/me:210`, `POST /api/me/bootstrap:321`, the linker). **P3** backfill. **P4** move readers behind `resolve.ts`, one subsystem per deploy. **P5a** remove every direct writer of `embeddedWalletAddress`, shipped alone. **P5b** install the mirror trigger. **P6** column read-only, deprecated.

P5a strictly before P5b: with dual-write and trigger both live you get last-writer-wins on a payout column plus a lock-ordering deadlock (API takes `User`→`Wallet`, trigger takes `Wallet`→`User`).

Two rules for the P2 dual-write, both of which caused fund-losing bugs in the earlier draft: an interactive `$transaction` rolls back **only when the callback throws** — a plain `return` COMMITS the partial work — and a write conflict is `err.code === "P2034"`, not a SQLSTATE in `meta.code`. Request-path writes use the pooled `DATABASE_URL`; `DIRECT_URL` is AAAA-only and Vercel has no IPv6 egress, so it is migration/sidecar only.

```sql
-- prisma/sql/2026-08-20-wallet-backfill.sql — idempotent, re-runnable.
BEGIN;
-- gen_random_uuid()::text, not cuid: @default(cuid()) is generated client-side.
INSERT INTO "Wallet" ("id","userId","chainType","caip2","address","provider","isPrimary","privyWalletId","createdAt")
SELECT gen_random_uuid()::text, u."id", 'SOLANA'::"WalletChainType",
       'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', u."embeddedWalletAddress",
       'PRIVY_EMBEDDED'::"WalletProvider", TRUE, NULL, COALESCE(u."createdAt", now())
FROM "User" u WHERE u."embeddedWalletAddress" IS NOT NULL
ON CONFLICT ("caip2","address") DO NOTHING;

-- Legacy external wallet. isPrimary = (embedded IS NULL) so the partial index
-- holds and a legacy-only account still gets a primary — today's hook falls back
-- to walletAddress and that must survive. Where both columns hold the same
-- address the row is absorbed, keeping the PRIVY_EMBEDDED classification above.
INSERT INTO "Wallet" ("id","userId","chainType","caip2","address","provider","isPrimary","privyWalletId","createdAt")
SELECT gen_random_uuid()::text, u."id", 'SOLANA'::"WalletChainType",
       'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', u."walletAddress",
       'EXTERNAL'::"WalletProvider", (u."embeddedWalletAddress" IS NULL), NULL,
       COALESCE(u."createdAt", now())
FROM "User" u WHERE u."walletAddress" IS NOT NULL
ON CONFLICT ("caip2","address") DO NOTHING;
COMMIT;

-- Reconcile; must return 0 rows before P4 (repeat for "walletAddress").
SELECT u."id" FROM "User" u WHERE u."embeddedWalletAddress" IS NOT NULL AND NOT EXISTS
  (SELECT 1 FROM "Wallet" w WHERE w."userId"=u."id" AND w."address"=u."embeddedWalletAddress");
```

`User.ethereumAddress` is deliberately **not** backfilled — self-declared, unverified, chain-less; promoting it would let an unattested string claim a primary slot on a chain we are about to route deposits through.

```ts
// src/lib/wallets/caip2.ts — isomorphic; no prisma, no next/server.
import bs58 from "bs58";                       // already a dependency
import { getAddress, isAddress } from "viem";

export const CAIP2 = {
  // ⚠︎ UNVERIFIED literal. Settle with `solana genesis-hash --url
  // https://api.mainnet-beta.solana.com`, first 32 chars. Wrong = silent: rows
  // land under a caip2 nothing queries and every resolver returns null.
  solana: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  base: "eip155:8453", bnb: "eip155:56",
} as const;
export type SigmaChainKey = keyof typeof CAIP2;
// Annotated, NOT `as const`: a const assertion on a conditional is TS1355, and
// without the annotation the return widens to `string`.
export const chainTypeFor = (c: SigmaChainKey): "SOLANA" | "EVM" =>
  c === "solana" ? "SOLANA" : "EVM";

// Privy takes `chain: ${string}:${string}`, so the genesis-hash form above
// COMPILES and fails at runtime. toPrivyChain(caip2) maps CAIP2.solana ->
// "solana:mainnet" and THROWS otherwise; never default, or you sign on the
// wrong cluster.

/** Stricter than isValidSolana() in src/lib/wallets.ts, which regexes without
 *  decoding and admits sub-32-byte strings that explode inside an RPC call.
 *  On-curve NOT required — PDAs are legitimate addresses. */
export function isValidSolanaAddress(a: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return false;
  try { return bs58.decode(a).length === 32; } catch { return false; }
}

/** viem's getAddress() SILENTLY CORRECTS a bad checksum; isAddress(x,{strict})
 *  is the real check. Mixed case asserts its own checksum and must match;
 *  uniform case asserts nothing and is accepted. */
export function isValidEvmAddress(a: string) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return false;
  const b = a.slice(2);
  if (!(/[A-F]/.test(b) && /[a-f]/.test(b))) return true;
  return isAddress(a, { strict: true });
}

export const isValidAddressFor = (c: SigmaChainKey, a: string) =>
  chainTypeFor(c) === "SOLANA" ? isValidSolanaAddress(a) : isValidEvmAddress(a);
export const canonicalizeAddress = (c: SigmaChainKey, a: string) =>  // storage form
  chainTypeFor(c) === "EVM" ? a.toLowerCase() : a;
export const displayEvmAddress = (a: string) => getAddress(a);       // render form only
```

```ts
// src/lib/wallets/resolve.ts — SERVER ONLY. The seam every reader migrates onto.
import { prisma } from "@/lib/prisma";
import { CAIP2, canonicalizeAddress, type SigmaChainKey } from "@/lib/wallets/caip2";

// Ranked here, not in SQL. SMART_ACCOUNT outranks the EOA: on a 4337 chain the
// smart account holds the funds and the EOA is only its signer (§4).
const PROVIDER_RANK = { SMART_ACCOUNT: 0, PRIVY_EMBEDDED: 1, EXTERNAL: 2 } as const;

export async function resolvePrimaryAddress(userId: string, chain: SigmaChainKey = "solana") {
  const rows = await prisma.wallet.findMany({ where: { userId, caip2: CAIP2[chain] },
    select: { address: true, provider: true, isPrimary: true, createdAt: true } });
  rows.sort((a, b) => a.isPrimary !== b.isPrimary ? (a.isPrimary ? -1 : 1)
    : PROVIDER_RANK[a.provider] - PROVIDER_RANK[b.provider]
      || a.createdAt.getTime() - b.createdAt.getTime());
  return rows[0]?.address ?? null;
}

/** Replaces `[u.embeddedWalletAddress, u.walletAddress].filter(Boolean)`, repeated
 *  ~15x (points.ts:461, referral.ts, auctions/bid, predictions/escrow…). UNIONS THE
 *  LEGACY COLUMNS ON PURPOSE through P4-P5: missing Wallet rows must not silently
 *  zero a user's diamonds (usePrivyWallet.ts:161). Union removed in P6, owned by
 *  whoever ships P5b, gated on three clean reconcile runs — date it in the PR. */
export async function resolveTradeWallets(userId: string): Promise<string[]> {
  const [rows, legacy] = await Promise.all([
    prisma.wallet.findMany({ where: { userId, caip2: CAIP2.solana }, select: { address: true } }),
    prisma.user.findUnique({ where: { id: userId },
      select: { embeddedWalletAddress: true, walletAddress: true } })]);
  const out = new Set(rows.map((r) => r.address));
  if (legacy?.embeddedWalletAddress) out.add(legacy.embeddedWalletAddress);
  if (legacy?.walletAddress) out.add(legacy.walletAddress);
  return [...out];
}

/** Reverse lookup (successor to resolveWallets.ts:51). Chain-scoped AND
 *  canonicalized, both mandatory: a bare-address map gives last-row-wins
 *  attribution on a payout path, and the checksummed display form matches
 *  nothing. NO .catch() — failing open returns {}, which reads as "unowned". */
export async function resolveUserIdsByAddress(addrs: string[], chain: SigmaChainKey) {
  const canonical = [...new Set(addrs.filter(Boolean)
    .map((a) => canonicalizeAddress(chain, a)))].slice(0, 200);
  const out = new Map<string, string>();
  if (!canonical.length) return out;
  const rows = await prisma.wallet.findMany({
    where: { caip2: CAIP2[chain], address: { in: canonical } },
    select: { address: true, userId: true } });
  for (const r of rows) out.set(r.address, r.userId); // unique per chain: cannot clobber
  return out;
}
```

**P5b — the trigger.** `AFTER INSERT OR DELETE OR UPDATE OF ("address","isPrimary","provider","caip2","userId") ON "Wallet"`, recomputing `User.embeddedWalletAddress` as that user's primary `PRIVY_EMBEDDED` Solana address and first clearing any stale holder of it — the column is `@unique`, so a stale row raises 23505 and aborts the wallet write. Recompute for **both** `NEW."userId"` and `OLD."userId"`, or a re-parented row leaves the old user pointing at a wallet it no longer owns. A trigger, not a write path, because after P4 no single write path is left to trust.

**Never dropped**, for two reasons. `getCurrentUser()` (`src/lib/auth.ts:65`) does `findUnique` with **no `select`**, which Prisma compiles to an explicit column list — drop the column while any lambda holds the old client and *every authenticated request* fails `P2022`, including the pages you would roll back from. And with no `_prisma_migrations` table there is no down-migration machinery.

### 1.4 The chain-aware hook

`useSigmaWallet()` keeps its name, `SigmaWallet` return type and behaviour, gaining an optional first argument defaulting to `"solana"` — all ~20 call sites compile untouched and only its `useMemo` at `usePrivyWallet.ts:99-111` changes. Balances stay Solana-only (`null` elsewhere); the unified USD balance is a server-computed micro-USD `BigInt` owned by the balance layer. The two embedded discriminators differ in shape, so tagging happens once in `SnapshotPublisher`:

```tsx
// src/lib/privy/PrivySdkHost.tsx — inside SnapshotPublisher
import { useWallets, getEmbeddedConnectedWallet } from "@privy-io/react-auth";
// npm i @solana-program/memo — HARD BLOCKER, verified on disk: dist/esm/solana.mjs
// statically imports it and node_modules/@solana-program/ has only compute-budget,
// system, token, token-2022. The subpath type-checks, then throws at module resolution.
import { useWallets as useSolanaWallets } from "@privy-io/react-auth/solana";

const { wallets: evmWallets } = useWallets();
const { wallets: solWallets } = useSolanaWallets();
// walletClientType === "privy" && connectorType === "embedded" && !imported
const evmEmbedded = getEmbeddedConnectedWallet(evmWallets);

const merged = [
  ...evmWallets.map((w) => ({ ...w, chainType: "ethereum" as const,
    isEmbedded: w.address === evmEmbedded?.address })),
  ...solWallets.map((w) => ({ ...w, chainType: "solana" as const,
    // FEATURE-KEY check. NOT standardWallet.isPrivyWallet — declared only on the
    // concrete PrivyStandardWallet class, so it is TS2339 here.
    isEmbedded: "privy:" in w.standardWallet.features })),
];
```

```ts
// src/lib/privy/useSigmaWallets.ts
"use client";
import { CAIP2, chainTypeFor, isValidAddressFor, type SigmaChainKey } from "@/lib/wallets/caip2";

function pickPrivyWallet(wallets: PrivyWalletEntry[], chain: SigmaChainKey) {
  const want = chainTypeFor(chain) === "SOLANA" ? "solana" : "ethereum";
  const of = wallets.filter((w) => w.chainType === want);
  return of.find((w) => w.isEmbedded)
      ?? of.find((w) => typeof w.signTransaction === "function") ?? of[0] ?? null;
}

export function useSigmaChainWallet(chain: SigmaChainKey = "solana"): SigmaChainWallet {
  const mounted = usePrivyMounted();
  const { ready, wallets } = usePrivySnapshot();
  const session = useSigmaSessionWallet();
  return useMemo(() => {
    const live = mounted && ready ? pickPrivyWallet(wallets, chain) : null;
    // Multi-chain heir to the "refuses any non-Solana address" guard at
    // usePrivyWallet.ts:190: an address failing its OWN chain's format check is
    // dropped, not surfaced — on any chain.
    const addr = live?.address && isValidAddressFor(chain, live.address) ? live.address : null;
    if (addr) return { chain, caip2: CAIP2[chain], address: addr, source: "privy",
      canSign: typeof live?.signTransaction === "function" };
    // Display-only fallback preserved exactly: /api/me resolves
    // embeddedWalletAddress ?? walletAddress, both Solana. Attaching it to Base
    // would render base58 as an EVM deposit address.
    if (chain === "solana" && session.address)
      return { chain, caip2: CAIP2.solana, address: session.address, source: "profile", canSign: false };
    return { chain, caip2: CAIP2[chain], address: null, source: null, canSign: false };
  }, [mounted, ready, wallets, session.address, chain]);
}
```

`canSign` — never `address` alone — stays the gate on every sign CTA. The backfill effect at `usePrivyWallet.ts:175-235` is **deleted**, not ported; §1.5 replaces it.

### 1.5 The link route

`PATCH /api/me` today writes whatever address the browser hands it behind a regex — any authenticated user can `curl` a well-formed address into their own row. Fine when it only decided diamonds; not once it is a deposit and payout destination on three chains. **Addresses come from the server's own Privy lookup; the client's `asserted[]` is a no-op fingerprint.** Both checks are required: verify the Privy token (proves *a* session), then look the Privy user up by the Supabase subject and assert `privyUser.id === claims.userId` (proves *which*) — otherwise a token minted for another Privy account links that account's wallets here.

> ⚠︎ UNVERIFIED — the whole `@privy-io/node` surface (not installed; supersedes the deprecated `@privy-io/server-auth@1.32.5`). Settle in one pass: `npm i @privy-io/node@0.29.0 && grep -rn "verifyAccessToken\|getByCustomAuthID\|custom_user_id" node_modules/@privy-io/node/dist/**/*.d.ts`. Quarantine every identifier in `src/lib/privy/server.ts` so the correction is one file — read both snake_case and camelCase on `linked_accounts`, and map an outage to `PrivyTransportError` → **503, never 404**, or the client records a retryable failure as permanent.

> ⚠︎ UNVERIFIED — whether `DATABASE_URL` carries `?pgbouncer=true`. It must, before any interactive `$transaction` ships on the request path.

```ts
// src/app/api/wallets/link/route.ts
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, WalletChainType, WalletProvider } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CAIP2, canonicalizeAddress, chainTypeFor, isValidAddressFor,
  type SigmaChainKey } from "@/lib/wallets/caip2";
import { isEmbeddedWallet, privyUserForSupabaseId, PrivyTransportError,
  verifyPrivyToken } from "@/lib/privy/server"; // npm i @privy-io/node@0.29.0

export const runtime = "nodejs";

const BodySchema = z.object({
  // The PRIVY-issued JWT from getAccessToken(), NOT the Supabase token — under
  // customAuth these are different tokens with different issuers.
  privyAccessToken: z.string().min(16).max(4096),
  asserted: z.array(z.object({ caip2: z.string().max(64), address: z.string().max(128) }))
    .max(16).optional(),
});

/** One EVM wallet → one row PER CHAIN (§1.2's @@unique rationale). */
const chainsFor = (t: "solana" | "ethereum"): SigmaChainKey[] =>
  t === "solana" ? ["solana"] : ["base", "bnb"];

// Set when the app provisions 4337 smart accounts — the EOA is then only a
// signer and must never be promoted (§4). Same var the provisioning path reads.
const EVM_SMART_ACCOUNTS = process.env.SIGMA_EVM_SMART_ACCOUNTS === "1";

// The partial index from §1.2. Step 2 must catch ONLY this one.
const PRIMARY_INDEX = "Wallet_one_primary_per_user_chain";
/** P2002 carries the violated index NAME in meta.target on Postgres — string on
 *  some driver versions, string[] on others, and Prisma types meta as
 *  Record<string, unknown>, so narrow it before use. */
function violatedIndexIncludes(err: unknown, name: string) {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const t: unknown = err.meta?.target;
  return (Array.isArray(t) ? t.join(",") : typeof t === "string" ? t : "").includes(name);
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!user.supabaseId) return NextResponse.json({ error: "NO_SUPABASE_ID" }, { status: 409 });
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });

  let claimedUserId: string | null;
  let privyUser: Awaited<ReturnType<typeof privyUserForSupabaseId>>;
  try {
    claimedUserId = await verifyPrivyToken(parsed.data.privyAccessToken);
    if (!claimedUserId) return NextResponse.json({ error: "INVALID_PRIVY_TOKEN" }, { status: 401 });
    privyUser = await privyUserForSupabaseId(user.supabaseId);
  } catch (err) {
    // Transport ≠ identity failure: a 404 here reads as "permanently refused"
    // and the account stays walletless.
    if (err instanceof PrivyTransportError)
      return NextResponse.json({ error: "PRIVY_UNAVAILABLE" }, { status: 503 });
    throw err;
  }
  if (!privyUser) return NextResponse.json({ error: "PRIVY_USER_NOT_FOUND" }, { status: 404 });
  if (privyUser.id !== claimedUserId)
    return NextResponse.json({ error: "IDENTITY_MISMATCH" }, { status: 403 });

  // Per-address outcomes: a bare 200 cannot distinguish "linked" from "silently
  // dropped" — the failure this route exists to eliminate.
  type Outcome = "created" | "updated" | "conflict" | "invalid";
  const results: Array<{ caip2: string; address: string; outcome: Outcome }> = [];

  for (const acct of privyUser.linkedAccounts) {
    if (!isEmbeddedWallet(acct) || !acct.address || !acct.chainType) continue;
    for (const chain of chainsFor(acct.chainType)) {
      const caip2 = CAIP2[chain];
      if (!isValidAddressFor(chain, acct.address)) {
        results.push({ caip2, address: acct.address, outcome: "invalid" }); continue;
      }
      const address = canonicalizeAddress(chain, acct.address);

      // NEVER an unqualified upsert on (caip2,address): that key may be owned by
      // ANOTHER user and upsert's update branch has no userId predicate; a
      // findUnique check first is not atomic. isPrimary untouched — a background
      // linker must not override a wallet the user promoted.
      const updated = await prisma.wallet.updateMany({
        where: { caip2, address, userId: user.id },
        data: { privyWalletId: acct.walletId ?? null } });

      if (updated.count > 0) {
        results.push({ caip2, address, outcome: "updated" });
        // NO `continue` — step 2 must run on this path too.
      } else {
        try {
          await prisma.wallet.create({ data: {
            userId: user.id, chainType: chainTypeFor(chain) as WalletChainType,
            caip2, address, provider: WalletProvider.PRIVY_EMBEDDED,
            // ALWAYS false: claiming primary in the same statement races the
            // partial index, and that P2002 rolls back the ROW — reporting a
            // wallet as linked when nothing was written.
            isPrimary: false, privyWalletId: acct.walletId ?? null } });
          results.push({ caip2, address, outcome: "created" });
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            // Taken, and updateMany proved it is not ours. Never steal it —
            // re-pointing a wallet redirects another account's payouts. The only
            // outcome that skips step 2: no row of ours to promote.
            results.push({ caip2, address, outcome: "conflict" }); continue;
          }
          throw err;
        }
      }

      // Step 2 — claim primary only if the slot is free. Runs on BOTH paths:
      // gating it behind `created` made the repair unreachable, so a row whose
      // promotion was interrupted (timeout, reset) never got a primary again.
      if (EVM_SMART_ACCOUNTS && chainTypeFor(chain) === "EVM") continue;
      try {
        // Raw SQL because the emptiness test and the write must be ONE statement.
        // The second NOT EXISTS covers the opposite ordering (a SMART_ACCOUNT row
        // already owns the slot); neither guard is redundant with PROVIDER_RANK,
        // which sorts isPrimary FIRST.
        await prisma.$executeRaw`
          UPDATE "Wallet" w SET "isPrimary" = TRUE
           WHERE w."userId"=${user.id} AND w."caip2"=${caip2} AND w."address"=${address}
             AND NOT EXISTS (SELECT 1 FROM "Wallet" p
                   WHERE p."userId"=${user.id} AND p."caip2"=${caip2} AND p."isPrimary")
             AND NOT EXISTS (SELECT 1 FROM "Wallet" s
                   WHERE s."userId"=${user.id} AND s."caip2"=${caip2}
                     AND s."provider"='SMART_ACCOUNT'::"WalletProvider")`;
      } catch (err) {
        // Losing THIS index's race is benign: both wanted a primary, one exists,
        // and the row is already committed. Any OTHER P2002 must escape as a 500
        // with its constraint name logged — after P5b the mirror trigger writes
        // the @unique User.embeddedWalletAddress from this very UPDATE, and a
        // stale holder surfaces here as 23505. Swallowing it reports a corrupted
        // mirror as `outcome: "updated"` with nothing in any log.
        if (!violatedIndexIncludes(err, PRIMARY_INDEX)) throw err;
      }
    }
  }
  return NextResponse.json({ results });
}
```

No interactive `$transaction` anywhere in the route — each address is one atomic `updateMany`-or-`create` plus one conditional `UPDATE`, which is what makes it safe on the pooled connection.

The client half, `EmbeddedWalletLinker`, fires once per wallet-set fingerprint per page load. Retries must be **React state, not a ref**: nulling a ref schedules no render, so the predecessor's `if (res.status >= 500) backfilledRef.current = null` (`usePrivyWallet.ts:222`) never actually retried. Non-OK responses are logged, never swallowed — swallowing them is why accounts sat walletless with nothing in any log. Retry 5xx with backoff; treat 4xx and any `conflict`/`invalid` outcome as permanent.

Smart-account address forking — the EOA signs, the counterfactual 4337 account holds the funds — is §4; the two guards in step 2 are its wallet-layer mitigation.


---

## 2. BALANCE LAYER — THE UNIFIED USD BALANCE

Unit of account, once: **micro-USD, `BIGINT`/`bigint`, `1_000_000n == $1.00`**. No floats, no `Number()` at the API boundary — serialize as decimal strings.

**Custody posture.** Funds stay in the user's own Privy wallets. The "USD Balance" is a *projection*: Solana USDC observed in wallets the user controls, less what is locked against an in-flight cross-chain buy, plus fee accruals. It is not an IOU — we hold no claim against ourselves that the user must trust us to honour — so a book-vs-chain divergence is a bug in our projection, never a treasury shortfall. Solana USDC is the funding base and the unit of account; deposits are Solana-only.

**What the ledger does not track:** tokens bought on Base or BNB. They land in the user's own EVM wallet and are read from chain on demand. The ledger tracks USD in, USD locked, USD spent, fees.

### 2.1 Schema

`DEBIT` is `+amount`, `CREDIT` is `−amount`; `amount` is always a positive magnitude. `USER_*`, `PLATFORM_*` and `CHAIN_SETTLEMENT` are debit-normal, hard-floored at `0n`. `EXTERNAL_WORLD` is the contra side of every deposit and spend, negative by construction, floored `null` — flooring it at zero rejects the first deposit ever posted. Reversal legs pass `null` regardless of kind (§2.4).

```prisma
// prisma/schema.prisma — appended after DexSwap, whose @@unique([txSig, eventIndex])
// (line 2817) is the idempotency idiom reused below.
// ⚠️ One enum value per line: Prisma 5.22's enum parser is line-oriented.
enum LedgerOwnerType {
  USER
  PLATFORM
  EXTERNAL
}
enum LedgerDirection {
  DEBIT
  CREDIT
}
enum LedgerTransferStatus {
  POSTED
  REVERSED
}
```

```prisma
enum LedgerAccountKind {
  USER_AVAILABLE     // spendable now
  USER_PENDING       // seen at `confirmed`, not final
  USER_LOCKED        // reserved against an in-flight cross-chain buy
  CHAIN_SETTLEMENT   // custody mirror: USDC that has LEFT a wallet, not yet re-observed
  PLATFORM_FEE       // sharded — §2.2
  PLATFORM_GAS
  EXTERNAL_WORLD     // contra
}
enum LedgerTransferKind {
  DEPOSIT_PENDING
  DEPOSIT_FINALIZE
  WITHDRAWAL
  TRADE_LOCK
  TRADE_SETTLE
  TRADE_RELEASE
  FEE_ACCRUAL
  FEE_ROLLUP
  GAS_SPONSORSHIP
  REVERSAL
  ADJUSTMENT
}

model LedgerAccount {
  id        String            @id @default(cuid())
  ownerType LedgerOwnerType
  ownerId   String            // User.id | "fee:7" | "gas:base" | "settle:eip155:8453" | "world"
  kind      LedgerAccountKind
  currency  String            @default("USD")
  // CAIP-2 or "*". USER_AVAILABLE is chain-agnostic ON PURPOSE — that is what makes
  // one unified balance possible; USER_PENDING is per-chain, since confirmation
  // depth is a per-chain property.
  caip2     String            @default("*")
  entries   LedgerEntry[]
  balance   LedgerAccountBalance?
  @@unique([ownerType, ownerId, kind, currency, caip2])
  @@unique([id, currency])    // target of LedgerEntry's composite FK
}

model LedgerTransfer {
  id             String               @id @default(cuid())
  kind           LedgerTransferKind
  idempotencyKey String               @unique   // THE exactly-once key (§2.3)
  externalRef    String?                        // real-world event id; NOT unique
  status         LedgerTransferStatus @default(POSTED)
  // Written at create time by the compensation; @unique makes "one transfer, at
  // most one reversal" a database fact.
  reversalOfId   String?          @unique
  reversalOf     LedgerTransfer?  @relation("Rev", fields: [reversalOfId], references: [id], onDelete: Restrict)
  reversedBy     LedgerTransfer?  @relation("Rev")
  // Dependency edge for TRANSITIVE reversal: FINALIZE→PENDING, SETTLE→LOCK.
  derivedFromId  String?
  derivedFrom    LedgerTransfer?  @relation("Der", fields: [derivedFromId], references: [id], onDelete: Restrict)
  derivedBy      LedgerTransfer[] @relation("Der")
  metadata       Json     @default("{}")
  createdAt      DateTime @default(now())
  entries        LedgerEntry[]
  @@index([externalRef, kind])
  @@index([derivedFromId])
}

model LedgerEntry {
  // BIGSERIAL. ⚠️ orders INSERTS, not COMMITS — a bisect aid, never a watermark.
  seq        BigInt         @unique @default(autoincrement())
  id         String         @id @default(cuid())
  transferId String
  transfer   LedgerTransfer @relation(fields: [transferId], references: [id], onDelete: Restrict)
  accountId  String
  account    LedgerAccount  @relation(fields: [accountId], references: [id], onDelete: Restrict)
  // Denormalized, pinned to the account by a composite FK. Every invariant
  // partitions on it, or a 1-SOL debit nets a 1-microUSD credit to zero.
  currency   String
  direction  LedgerDirection
  amount     BigInt         // micro-USD, ALWAYS > 0 — the sign lives in `direction`
  createdAt  DateTime       @default(now())
  @@index([accountId, seq])
  @@index([transferId])
}

// Derived cache, rebuildable from entries; its own table so the hot UPDATE never
// contends with metadata reads. INVARIANT: exactly one row per account, created in
// the SAME transaction as the account — a missing row is a bug, not a zero balance.
model LedgerAccountBalance {
  accountId String        @id
  account   LedgerAccount @relation(fields: [accountId], references: [id], onDelete: Cascade)
  balance   BigInt        @default(0)
  version   BigInt        @default(0)
  updatedAt DateTime      @updatedAt
}

```

Three trivial tables ship alongside, and omitting any of them fails `npx tsc --noEmit` (the only working gate here): **`LedgerHealth`** (`id @id @default("singleton")`, `withdrawalsHalted`, `haltReason String?`, `lastCheckedAt DateTime @updatedAt`), seeded by the migration; **`ChainCustodySnapshot`** (`generationId`, `caip2`, `address`, `microUsd BigInt`, `takenAt`, `@@unique([generationId, caip2, address])`), one `generationId` per sweep; **`ChainCursor`** (`caip2 @id`, `cursor BigInt` = slot, `lastSig String?`).

```sql
-- prisma/sql/2026-08-20_ledger_constraints.sql
-- ⚠️ Apply with `npx prisma db execute --file … --schema prisma/schema.prisma`.
-- NEVER migrate dev/deploy (no _prisma_migrations table). `db push` offers to DROP
-- these — re-run this file after any push.
ALTER TABLE "LedgerEntry" DROP CONSTRAINT IF EXISTS "LedgerEntry_amount_positive";
ALTER TABLE "LedgerEntry" ADD  CONSTRAINT "LedgerEntry_amount_positive" CHECK ("amount" > 0);

-- An entry's currency always equals its account's; Prisma cannot express this.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='LedgerEntry_account_currency_fkey') THEN
    ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_account_currency_fkey"
      FOREIGN KEY ("accountId","currency") REFERENCES "LedgerAccount"("id","currency") ON DELETE RESTRICT;
  END IF; END $$;

-- Append-only: an UPDATE/DELETE on a posted entry is evidence destruction.
CREATE OR REPLACE FUNCTION ledger_entry_immutable() RETURNS TRIGGER AS $$
BEGIN RAISE EXCEPTION 'ledger: append-only (% on %)', TG_OP, COALESCE(OLD."id", NEW."id"); END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ledger_entry_no_mutate ON "LedgerEntry";
CREATE TRIGGER ledger_entry_no_mutate BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION ledger_entry_immutable();

-- >=2 legs, EXACTLY ONE currency, debits == credits. DEFERRABLE INITIALLY DEFERRED
-- so it runs at COMMIT: a non-deferred trigger fires after the first INSERT and
-- rejects every transfer that has ever existed.
CREATE OR REPLACE FUNCTION ledger_assert_transfer_balanced() RETURNS TRIGGER AS $$
DECLARE v_sum BIGINT; v_count INT; v_cur INT;
BEGIN
  SELECT COALESCE(SUM(CASE WHEN "direction"='DEBIT' THEN "amount" ELSE -"amount" END),0),
         COUNT(*), COUNT(DISTINCT "currency") INTO v_sum, v_count, v_cur
    FROM "LedgerEntry" WHERE "transferId" = NEW."transferId";
  IF v_count < 2 THEN RAISE EXCEPTION 'ledger: transfer % has % leg(s)', NEW."transferId", v_count; END IF;
  IF v_cur  <> 1 THEN RAISE EXCEPTION 'ledger: transfer % spans % currencies', NEW."transferId", v_cur; END IF;
  IF v_sum  <> 0 THEN RAISE EXCEPTION 'ledger: transfer % unbalanced by %', NEW."transferId", v_sum; END IF;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ledger_entry_balanced ON "LedgerEntry";
CREATE CONSTRAINT TRIGGER ledger_entry_balanced AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_assert_transfer_balanced();
```

Per-transfer balance implies the global per-currency `SUM = 0` by induction, so there is no global trigger — it would serialize every write. The reconciler asserts it instead.

**A cross-chain buy, in transfers.** `TRADE_LOCK`: DEBIT `USER_LOCKED` N / CREDIT `USER_AVAILABLE` N. On fill, `TRADE_SETTLE` (`derivedFromId` = the lock): DEBIT `EXTERNAL_WORLD` N−f + DEBIT `PLATFORM_FEE:<shard>` f / CREDIT `USER_LOCKED` N. On failure, `TRADE_RELEASE` mirrors the lock. The claim stays inside the user's own total while the route is in flight, which is what makes "$40 of your balance is mid-flight" expressible.

**The custody mirror.** When the USDC physically leaves the wallet, a second balanced transfer — key `lockmir:<intentId>`, so a retry after a crash between the two is a no-op — records DEBIT `CHAIN_SETTLEMENT` N / CREDIT `EXTERNAL_WORLD` N; `TRADE_SETTLE`/`TRADE_RELEASE` unwind it with DEBIT `EXTERNAL_WORLD` N / CREDIT `CHAIN_SETTLEMENT` N. It records *where the coins are*, not a second claim on them — the claim never leaves `USER_LOCKED`. Hence the sign in check (4): departed coins are already gone from `chain_total` while their claim still sits in `ledger_user_total`, and `CHAIN_SETTLEMENT` is debit-normal and therefore **positive** in transit, so it is **subtracted**. Decimals are the routing layer's problem: micro-USD → 6dp USDC on Solana and Base, but **18dp Binance-Peg USDC on BNB** (`0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d`) — 10^12 off if assumed, so assert `decimals()` at sidecar boot.

### 2.2 Concurrency

`SELECT balance; UPDATE balance` is a lost update: two requests read 1000, both write 400, $12 of goods sold for $6. The repo already has the right primitive at `src/app/api/diamonds/vault/scan/route.ts:180` (`updateMany` with `greenDiamonds: { gte: cost }`, `count === 0` as the decline). Entries stay append-only and authoritative; spendability is one locked-row statement.

```ts
// src/lib/ledger/applyDelta.ts
import type { Prisma } from "@prisma/client";

/** "floored" = a legitimate decline. "missing" = no balance row, a provisioning bug
 *  that must page. Collapsing both into "0 rows updated" turns a recovery procedure
 *  into "every new user's first deposit says insufficient". */
export type ApplyDeltaResult = "applied" | "floored" | "missing";

/** One statement: READ COMMITTED re-checks `balance + delta >= floor` against the row
 *  it just locked, not a value we read earlier. ::bigint pins both sides to integers. */
export async function applyDelta(
  tx: Prisma.TransactionClient, accountId: string, delta: bigint, floor: bigint | null
): Promise<ApplyDeltaResult> {
  const updated = floor === null
    ? await tx.$executeRaw`UPDATE "LedgerAccountBalance"
         SET "balance"="balance"+${delta}::bigint, "version"="version"+1, "updatedAt"=NOW()
         WHERE "accountId"=${accountId}`
    : await tx.$executeRaw`UPDATE "LedgerAccountBalance"
         SET "balance"="balance"+${delta}::bigint, "version"="version"+1, "updatedAt"=NOW()
         WHERE "accountId"=${accountId} AND "balance"+${delta}::bigint >= ${floor}::bigint`;
  if (updated === 1) return "applied";
  const exists = await tx.$queryRaw<Array<{ one: number }>>`
    SELECT 1 AS one FROM "LedgerAccountBalance" WHERE "accountId"=${accountId}`;
  return exists.length > 0 ? "floored" : "missing";
}
```

`ReadCommitted` (Prisma's default) is correct here; `SERIALIZABLE` buys nothing and costs `40001` aborts plus a retry loop on a money path. Reserve it for decisions over an aggregate another transaction can insert into (a per-user cap across open locks), and in that loop match **`e.code === "P2034"`** on `PrismaClientKnownRequestError` — the SQLSTATE reaches `meta.code` only on P2010-class errors out of `$queryRaw`, so branching on `meta.code === "40001"` never fires and silently degrades to one attempt. Full-jitter backoff; the closure runs more than once, so it must be pure.

**Deadlocks:** every transfer applies its legs sorted by `accountId`. Do not optimize this away — the deadlock it prevents is load-dependent and will not appear in staging.

**Hot rows:** every trade credits the same `PLATFORM_FEE` row and the platform serializes on one lock. Shard it — `fee:${sha256(idempotencyKey) % 16}`, derived from the key so a replay lands on the same shard — and drain into `fee:main` with an ordinary `FEE_ROLLUP` transfer whose credit leg is floored at `0n`; the floor, not the key, prevents over-draining when two rollups race. Enumerate shards **from the database**, never the constant, or lowering the count strands balances in orphaned shards. Reporting sums `fee:main` plus shards, so rollup lag is cosmetic.

**Connection routing (verified; the obvious answer is wrong).** `DIRECT_URL`'s host `db.<ref>.supabase.co` has no A record — IPv6-only — and Vercel has no IPv6 egress, so a request-path client on it cannot connect in production; fail-closed, that error then masquerades as a tripped invariant and halts withdrawals forever. **Request path (API routes, cron, kill switch) uses the pooled `DATABASE_URL`; `DIRECT_URL` is for tsx sidecars and migrations only.** Give the ledger its own `PrismaClient` with a small explicit `connection_limit` (an interactive `$transaction` pins a connection across every `await`) that throws at construction on a `db.*.supabase.co` hostname, and keep transactions short: no `fetch`, no RPC, no Privy call inside the closure.

### 2.3 Exactly-once posting

```ts
// src/lib/ledger/postTransfer.ts
import { Prisma } from "@prisma/client";
import type { LedgerDirection, LedgerTransferKind } from "@prisma/client";
import { ledgerDb } from "./client";
import { applyDelta } from "./applyDelta";

export interface TransferLeg {
  accountId: string;
  currency: string;   // must equal the account's; the composite FK enforces it
  amount: bigint;     // positive magnitude, micro-USD
  direction: LedgerDirection;
  /** 0n for USER_*, PLATFORM_* and CHAIN_SETTLEMENT; null for EXTERNAL_WORLD and ALL reversal legs. */
  floor: bigint | null;
}

export type PostResult =
  | { status: "posted"; transferId: string }
  | { status: "duplicate"; transferId: string }
  /** Posted AND REVERSED — the credit is gone. A caller treating this like "duplicate"
   *  silently drops real money, so it is a separate variant every call site must handle. */
  | { status: "duplicate-reversed"; transferId: string }
  | { status: "floored"; accountId: string }
  /** No balance row: a bug. Page; never surface as "insufficient balance". */
  | { status: "missing-balance-row"; accountId: string };

class LegRejected extends Error {
  constructor(readonly accountId: string, readonly why: "floored" | "missing") { super(accountId); }
}

export async function postTransfer(p: {
  kind: LedgerTransferKind; idempotencyKey: string; externalRef?: string;
  derivedFromId?: string;
  /** This transfer IS the compensating mirror of <id>; <id> flips to REVERSED in THIS
   *  transaction, or the original reads POSTED while its value is already mirrored away. */
  reversalOf?: string;
  metadata?: Prisma.InputJsonValue; legs: TransferLeg[];
}): Promise<PostResult> {
  // Throw early on: <2 legs, any amount <= 0n, >1 distinct currency, a non-zero signed
  // net, and — since idempotencyKey and reversalOfId are both unique — any reversal whose
  // key is not exactly `rev:${p.reversalOf}`, so the P2002 handler can always find the
  // winner by key whichever index fired.
  const { legs } = p;
  const ordered = [...legs].sort((a, b) => (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0));

  try {
    const transferId = await ledgerDb.$transaction(async (tx) => {
      const t = await tx.ledgerTransfer.create({
        data: { kind: p.kind, idempotencyKey: p.idempotencyKey, externalRef: p.externalRef ?? null,
                derivedFromId: p.derivedFromId ?? null, reversalOfId: p.reversalOf ?? null,
                metadata: p.metadata ?? {} },
        select: { id: true },
      });
      // updateMany + status guard so two racing detectors don't P2025 the loser.
      if (p.reversalOf) {
        await tx.ledgerTransfer.updateMany({
          where: { id: p.reversalOf, status: "POSTED" }, data: { status: "REVERSED" } });
      }
      for (const leg of ordered) {
        const delta = leg.direction === "DEBIT" ? leg.amount : -leg.amount;
        const outcome = await applyDelta(tx, leg.accountId, delta, leg.floor);
        // THROW, never return: an interactive $transaction rolls back only on a throw
        // — a plain `return` COMMITS the partial work.
        if (outcome !== "applied") throw new LegRejected(leg.accountId, outcome);
      }
      await tx.ledgerEntry.createMany({
        data: ordered.map((l) => ({ transferId: t.id, accountId: l.accountId,
          currency: l.currency, direction: l.direction, amount: l.amount })),
      });
      return t.id;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 2_000, timeout: 5_000 });
    return { status: "posted", transferId };
  } catch (e) {
    if (e instanceof LegRejected) {
      return e.why === "floored" ? { status: "floored", accountId: e.accountId }
                                 : { status: "missing-balance-row", accountId: e.accountId };
    }
    // The unique index — not an app-level read-then-write, which two concurrent
    // replays both pass — is what stops a double credit.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const prior = await ledgerDb.ledgerTransfer.findUnique({
        where: { idempotencyKey: p.idempotencyKey }, select: { id: true, status: true } });
      if (prior) {
        return prior.status === "REVERSED" ? { status: "duplicate-reversed", transferId: prior.id }
                                           : { status: "duplicate", transferId: prior.id };
      }
    }
    throw e;
  }
}
```

**Keys are built in one file** (`src/lib/ledger/depositKey.ts`); a hand-rolled variant elsewhere double-credits and is invisible until an audit.

| Source | `externalRef` | `idempotencyKey` |
| --- | --- | --- |
| Solana deposit | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:<sig>:<accountIndex>` | `dep:<ref>:<attempt>` |
| Finalize | the deposit's ref | `fin:<pendingTransferId>` |
| Reversal | the reversed transfer's id | `rev:<originalTransferId>` |
| Trade lock / mirror / fee | `<intentId>` | `lock:` / `lockmir:` / `fee:` + `<intentId>` |
| Withdrawal | `<withdrawalRequestId>` | `wd:<withdrawalRequestId>` |

The **attempt** component is the third part a two-part key lacks, and it is not optional: a reorg reverses `dep:<ref>:0`, the transaction is *reordered rather than dropped* (the common case), it is re-observed, it hits `P2002` on a reversed transfer, and no key is left to credit under — a real deposit lost permanently. Attempt is **derived, not stored** (a count of prior `DEPOSIT_PENDING` for that ref), which is race-safe without a lock: two watchers compute the same attempt, one wins the unique index, the other no-ops. It must be **per-deposit, never a chain-wide reorg epoch** — an epoch makes the periodic sweep re-credit every unaffected deposit it re-scans. `DEPOSIT_FINALIZE` keys off the PENDING transfer's id, so the pair cannot cross generations.

```ts
// src/lib/ledger/creditDeposit.ts
import { ledgerDb } from "./client";
import { postTransfer, type PostResult } from "./postTransfer";

export class DepositAttemptRaceExhausted extends Error {}

/** The bounded recount lives HERE: a caller that reimplements it returns the collision
 *  as success and destroys a deposit. */
export async function creditDepositPending(args: {
  externalRef: string;
  legs: Parameters<typeof postTransfer>[0]["legs"];
  metadata?: Record<string, string>;
}): Promise<PostResult | { status: "already-credited"; transferId: string }> {
  for (let i = 0; i < 3; i++) {
    const prior = await ledgerDb.ledgerTransfer.findMany({
      where: { externalRef: args.externalRef, kind: "DEPOSIT_PENDING" },
      select: { id: true, status: true } });
    const live = prior.find((t) => t.status === "POSTED");
    if (live) return { status: "already-credited", transferId: live.id };

    const res = await postTransfer({
      kind: "DEPOSIT_PENDING",
      idempotencyKey: `dep:${args.externalRef}:${prior.length}`,
      externalRef: args.externalRef,
      metadata: { ...(args.metadata ?? {}), attempt: String(prior.length) },
      legs: args.legs,
    });
    if (res.status !== "duplicate-reversed") return res;  // "duplicate" = a live credit
  }
  // Exhaustion means a deposit is UNCREDITED and needs a human — never a
  // success-shaped return value.
  throw new DepositAttemptRaceExhausted(args.externalRef);
}
```

### 2.4 Deposit ingestion — Solana USDC only

Shape follows `scripts/sigma-indexer.ts`: a long-running `tsx` sidecar (Next routes are request-scoped and cannot hold a WebSocket), supervised in `scripts/ops/run-sidecars.sh`, on `DIRECT_URL`. `onLogs` on the deposit ATA is the latency path only; the authoritative loop is a 15-second `getSignaturesForAddress(ata, { until: lastSig })` sweep, because the socket reconnects but never replays. `onAccountChange` is unusable as truth: a delta with no signature is a credit with no idempotency key.

Parse `meta.preTokenBalances`/`postTokenBalances`, **not** `meta.logMessages`: SPL transfers arrive as inner instructions of a CPI, and truncated logs stay truncated on replay. Those arrays carry `accountIndex`/`mint`/`owner` and a *net* delta per account — hence the deposit index is an `accountIndex`, and two transfers into one ATA in one transaction collapse into one credit. That is correct for a projection; do not "fix" it with a sub-index the parser cannot produce. Mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, classic SPL Token program, 6 decimals.

The cursor moves to Postgres. The indexer caches its slot in `/tmp` and swallows write errors ("an optimization, not a correctness store") — true for tokens, where the `getProgramAccounts` sweep repairs it, fatal for money: on a lost file, `if (lastProcessedSlot > 0)` skips the boot replay and every deposit in the outage window is dropped silently. Advance `ChainCursor` only after every transfer at that slot has posted; idempotency makes the overlap free.

**Two-phase credit.** `DEPOSIT_PENDING` at commitment `confirmed` (EXTERNAL_WORLD → USER_PENDING; shown greyed, not spendable), then `DEPOSIT_FINALIZE` at `finalized` (USER_PENDING → USER_AVAILABLE) with `derivedFromId` = the PENDING transfer.

**Reorg: reverse, never delete — transitively, newest-first.** Entries are trigger-protected, so an invalidated deposit is undone by a compensating transfer with mirrored legs. Reversing only the PENDING while its FINALIZE stands drives `USER_PENDING` to −X and leaves phantom spendable money in `USER_AVAILABLE`; reversing FINALIZE first lands the deficit in `USER_AVAILABLE`, where check (3) finds it and where we can see which user is now an unsecured debtor.

```ts
// src/lib/ledger/reorg.ts
import { ledgerDb } from "./client";
import { postTransfer } from "./postTransfer";

export async function reverseTransfer(id: string, reason: string, depth = 0): Promise<void> {
  if (depth > 8) throw new Error(`ledger: derivation chain too deep at ${id}`);
  const orig = await ledgerDb.ledgerTransfer.findUnique({
    where: { id },
    select: { id: true, status: true,
      entries: { select: { accountId: true, currency: true, direction: true, amount: true } },
      derivedBy: { select: { id: true }, orderBy: { createdAt: "desc" } } },
  });
  if (!orig || orig.status === "REVERSED") return;
  for (const c of orig.derivedBy) await reverseTransfer(c.id, reason, depth + 1);  // newest-first

  const res = await postTransfer({
    kind: "REVERSAL", idempotencyKey: `rev:${orig.id}`, externalRef: orig.id,
    reversalOf: orig.id,             // mirrored legs + status flip commit together
    metadata: { reason },
    legs: orig.entries.map((e) => ({
      accountId: e.accountId, currency: e.currency, amount: e.amount,
      direction: e.direction === "DEBIT" ? ("CREDIT" as const) : ("DEBIT" as const),
      // NO FLOOR: if the user already spent a reorged deposit, flooring at zero fails
      // the reversal and unbalances the book forever. A negative USER_AVAILABLE we can
      // see and collect is the honest answer.
      floor: null,
    })),
  });
  // Either duplicate variant means a concurrent detector already compensated; the flip
  // is atomic, so nothing is half-done.
  if (res.status === "duplicate" || res.status === "duplicate-reversed") return;
  if (res.status !== "posted") throw new Error(`ledger: reversal of ${orig.id}: ${res.status}`);
}
```

A deposit that survives the reorg is re-credited under `dep:<ref>:1` — a genuinely new transfer, not a swallowed duplicate.

### 2.5 Reconciliation and the kill switch

One cron at `src/app/api/ledger/cron/reconcile/route.ts`, guarded by `isCronAuthorized` (`src/lib/cronAuth.ts:38`), every 5 minutes; every row any check returns is a defect. Two checks are one-liners not worth printing: **(2)** cache coherence — `LedgerAccount LEFT JOIN LedgerAccountBalance LEFT JOIN` the per-account entry sum, flagging a differing cached balance *or a missing balance row* (missing is not "zero" — it is what makes `applyDelta` return `"missing"`); **(5)** transfers with no entries older than a minute, since the balanced trigger fires on entry INSERT and a zero-entry transfer escapes it.

```sql
-- prisma/sql/2026-08-20_ledger_invariants.sql — read-only.

-- (1) TRIAL BALANCE, PER CURRENCY. An un-partitioned SUM nets a non-USD entry
--     against a USD one and reports zero while the book is broken.
SELECT "currency", SUM(CASE WHEN "direction"='DEBIT' THEN "amount" ELSE -"amount" END) AS trial
FROM "LedgerEntry" GROUP BY "currency"
HAVING SUM(CASE WHEN "direction"='DEBIT' THEN "amount" ELSE -"amount" END) <> 0;

-- (3) NO NEGATIVE HARD-FLOORED ACCOUNT (EXTERNAL_WORLD is contra, excluded).
SELECT a."id", a."kind", a."ownerId", b."balance"
FROM "LedgerAccount" a JOIN "LedgerAccountBalance" b ON b."accountId"=a."id"
WHERE b."balance" < 0
  AND a."kind" IN ('USER_AVAILABLE','USER_PENDING','USER_LOCKED','CHAIN_SETTLEMENT',
                   'PLATFORM_FEE','PLATFORM_GAS');

-- (4) CUSTODY COVERAGE. DISTINCT ON is load-bearing: a 10-minute window at a
--     5-minute cadence holds TWO generations and reports ~2x custody. snapshot_rows
--     separates an EMPTY window (dead watcher — reads as "100% of funds missing")
--     from a real shortfall.
WITH latest AS (
  SELECT DISTINCT ON ("caip2","address") "caip2","address","microUsd"
  FROM "ChainCustodySnapshot" WHERE "takenAt" > NOW() - INTERVAL '10 minutes'
  ORDER BY "caip2","address","takenAt" DESC )
SELECT
  (SELECT COALESCE(SUM(b."balance"),0) FROM "LedgerAccount" a
     JOIN "LedgerAccountBalance" b ON b."accountId"=a."id"
    WHERE a."kind" IN ('USER_AVAILABLE','USER_PENDING','USER_LOCKED')
      AND a."currency"='USD')                    AS ledger_user_total,
  (SELECT COALESCE(SUM(b."balance"),0) FROM "LedgerAccount" a
     JOIN "LedgerAccountBalance" b ON b."accountId"=a."id"
    WHERE a."kind"='CHAIN_SETTLEMENT'
      AND a."currency"='USD')                    AS in_flight,
  (SELECT COALESCE(SUM("microUsd"),0) FROM latest) AS chain_total,
  (SELECT COUNT(*) FROM latest)                    AS snapshot_rows;

```

Check (4) is never exactly equal — deposits seen but not yet at PENDING depth, withdrawals broadcast but unmined, snapshot skew, truncation dust:

```
snapshot_rows == 0                                       -> STALE (page the watcher owner; do NOT halt)
|ledger_user_total − chain_total − in_flight| <= eps      -> OK
                                              <= 10 * eps -> ALERT
                                              >  10 * eps -> HALT
```

`in_flight` is an *enumerable* set by construction — it is the `CHAIN_SETTLEMENT` balance, i.e. the open custody mirrors, one per route leg whose USDC has left a user wallet — never a fudge factor.

> ⚠︎ UNVERIFIED: `in_flight` is structurally zero until the routing layer posts the custody mirror, so (4) degenerates to `|ledger_user_total − chain_total|`. Post the mirror in the same unit of work as the departure, or (4) alerts on correct data.

> ⚠︎ UNVERIFIED: epsilon. `max($1.00, 1 bps)` is a guess. Run report-only for two weeks, set eps from the observed p99.9, then arm the halt.

> ⚠︎ UNVERIFIED: `P2034` is read off the engine's error table, not a live collision. Prove it with two SERIALIZABLE transactions doing `SELECT pg_sleep(0.2)` between a read and a write of the same row; keep it as a test, so a Prisma upgrade breaks the test and not the retry loop.

**Kill switch.** `assertLedgerHealthy()` reads the singleton `LedgerHealth` row **uncached** on every withdrawal and every intent creation — one indexed lookup, and the point is that it takes effect within one request of being tripped. It fails **closed**: a false halt costs an hour of withdrawals, a false open costs the difference. Three failures, three distinct errors — flag set, row missing (seed not applied), `LedgerUnreachable` (row unreadable); collapsing the last into the first is how a connectivity outage gets diagnosed for a day as an invariant breach, which is exactly what the IPv6 trap produces. Staleness is its own halt: `lastCheckedAt` older than 30 minutes means the reconciler stopped, and a stopped reconciler is indistinguishable from a passing one.

**When it does not balance:** halt withdrawals (deposits and trades continue); if (1) or (5) returns anything a trigger is gone, so re-apply the constraints file; rebuild the cache from the journal — the journal is always right — driving `INSERT … SELECT` **from `LedgerAccount`** with a `LEFT JOIN` onto the entry aggregate, never from the aggregate alone, which drops the row for every account with zero entries and makes the repair "every new user's first deposit fails". If (4) still diverges, bisect on `LedgerEntry.seq`, widening the window because `seq` orders inserts, not commits. Correct with an `ADJUSTMENT` transfer justified in `metadata`, never by editing entries: an adjustment is auditable, a hand-patched balance is a cover-up.


---

## 3. EXECUTION LAYER — SOLANA USDC → TOKENS ON BASE & BNB

One direction: the user spends Solana USDC and receives an arbitrary token on Base or BNB. All money here is **integer micro-USD (1e6) as BigInt**; token amounts are minor units and every asset carries its own decimals (Binance-Peg USDC on BNB is **18**, not 6).

### 3.1 The rail

| Rail | Base | BNB | Verdict |
|---|---|---|---|
| CCTP v2 + dest swap | ✅ | ❌ **impossible** | Disqualified as primary |
| deBridge DLN | ✅ | ✅ | **Primary, both legs** |
| LI.FI (REST) | ✅ | ✅ | Built, **gated OFF** until `LIFI_SOLANA_PROGRAM_IDS` is pinned |
| Wormhole/Portal | ⚠️ wrapped | ⚠️ wrapped | Rejected |

Circle supports USDC on every CCTP domain **except** BNB Smart Chain (BNB is a CCTP domain for USYC only). A "CCTP rail + destination DEX" design therefore structurally cannot serve half the product, and building two unrelated rails doubles the state machine, the watcher and the failure surface for no gain. CCTP Fast stays on the list as a Base-only cost optimisation to revisit **after** v1.

deBridge DLN is one integration covering both, Solana-native on the source side, and it delivers the *target token* rather than USDC-plus-a-swap: set `dstChainTokenOut` to the arbitrary ERC-20 and an off-chain solver performs the destination swap from its own inventory before filling. A solver that cannot source the token simply does not fill and the order refunds cleanly — which is why "bridged but the swap reverted" is structurally rare on this rail. LI.FI runs on different rails (Mayan/Relay), so it is genuine diversification, not a retry — but it ships **gated off**: its `supports()` returns `false` until `LIFI_SOLANA_PROGRAM_IDS` is pinned from a real Solana quote, because relayerSafety takes a per-provider allowlist with no default and an empty one throws. Until that pin lands there is **one live provider and no cross-chain fallback**. Pinning it is the highest-value small task in this section. Wormhole/Portal is out in one sentence: it delivers wrapped assets, and a wrapped claim on a bridge is not the token the user asked for.

### 3.2 The seam: Solana targets never enter this path

`useSigma()`, `useSigmaDex()`, `useTokenTrade.ts` and `quickSell.ts` keep their current logic; nothing below edits them. The dispatch is one explicit branch at the call site:

```tsx
// src/components/trade/BuyButton.tsx (excerpt)
const dex = useSigmaDex();            // existing Solana path, unmodified
const xchain = useCrossChainTrade();  // new, §3.6

async function onBuy() {
  // THE SCOPE BOUNDARY. A Solana-target buy must never touch a bridge.
  if (target.caip2 === CAIP2.SOLANA) {
    return dex.swap(new PublicKey(target.mint), amountIn, /* solToToken */ true);
  }
  return xchain.execute({ /* …§3.6 body… */ });
}
```

The two paths share only the wallet layer (§1) and the ledger (§2).

### 3.3 Intent vocabulary

```ts
// src/lib/crosschain/types.ts
export const CAIP2 = { SOLANA: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  BASE: "eip155:8453", BNB: "eip155:56" } as const;
export type Caip2 = (typeof CAIP2)[keyof typeof CAIP2];

export interface TradeIntent {
  userId: string;
  /** MUST be an allowlisted stablecoin — that is what makes notionalUsd exact
   *  with no oracle. Enforced at the API boundary. */
  sell: { caip2: Caip2; token: string; decimals: number; amount: bigint };
  /** Privy embedded Solana wallet = the DLN order MAKER; pays ~0.039 SOL of
   *  flat fee + rent regardless of who pays the tx fee. */
  sourceOwner: string;
  /** minReceive is minor units of buy.token, computed SERVER-SIDE (§3.7). */
  buy: { caip2: Caip2; token: string; decimals: number; minReceive: bigint };
  /** From the §1 Wallet table, NOT User.embeddedWalletAddress (Solana-base58
   *  validated; correctly rejects 0x). EVM addresses stored and compared
   *  LOWERCASE always — isValidEthereum (wallets.ts:27) does no EIP-55 check,
   *  so a mixed-case unique index admits the same wallet twice. */
  recipient: string;
  deadline: number; slippageBps: number;
  /** One key per USER DECISION: mint a UUID when the confirm sheet OPENS, hold
   *  it in a ref, reuse on every retry. A UUID per render makes each retry a new
   *  order; a hash of (user,token,amount) blocks a second identical buy. */
  idempotencyKey: string;
}

export type ProviderId = "debridge-dln" | "lifi";

export interface RouteQuote {
  provider: ProviderId;
  /** Minor units of buy.token, net of everything the provider takes. THE ranking
   *  key — same dollars in, more tokens out wins, no oracle. Do NOT subtract
   *  `fees` again when scoring; they are already inside this number. */
  estimatedOut: bigint;
  /** MUST equal intent.sell.amount exactly — an AUTHORIZATION rule before a
   *  comparability one: a quote consuming more spends money the user never
   *  approved and notionalUsd never locked. */
  amountIn: bigint;
  /** Itemised and asset-tagged: deBridge's cost entries are in DIFFERENT assets
   *  (protocol fee in lamports, opex in the dest token), and one shared
   *  (amount, decimals) helper reads 0.015 SOL as $15.00. */
  fees: FeeLine[];
  recommendedSlippageBps: number; estLatencyMs: number;
  expiry: number;           // deBridge ~30s; hard gate on client AND server
  providerPayload: unknown; // persisted verbatim in the quote snapshot
}

export type BuiltTransaction = {
  chainKind: "svm";
  serialized: string;       // base64 VersionedTransaction, unsigned
  /** "relayer" = our key is account[0] and the handler may sign. "user" =
   *  signing throws `Cannot sign with non signer key` (web3.js:2111) and
   *  expectedSourceTxSig is unknowable, breaking the §3.5 proof. */
  feePayer: "relayer" | "user";
  blockhash: string;        // non-empty always; half of the unlandable proof
};

export interface RouteProvider {
  readonly id: ProviderId;
  /** Before quote(), so an impossible corridor never burns a rate-limited call.
   *  Scope lives here as data, not as an if in the router. */
  supports(i: TradeIntent): boolean;
  quote(i: TradeIntent, signal: AbortSignal): Promise<RouteQuote | null>;
  build(i: TradeIntent, q: RouteQuote): Promise<BuiltTransaction>;
  submit(signedBase64: string): Promise<string>;
  status(sourceTxHash: string): Promise<IntentStatus>;
}

/** Kebab ProviderId → SCREAMING_SNAKE Prisma enum. Hardcoding "DEBRIDGE_DLN"
 *  when LI.FI won mislabels the row, defeats @@unique([provider,
 *  providerOrderId]) and leaves the watcher polling the wrong API forever. */
export const PROVIDER_ENUM: Record<ProviderId, string> = {
  "debridge-dln": "DEBRIDGE_DLN", lifi: "LIFI" };
```

### 3.4 State machine

```mermaid
stateDiagram-v2
  [*] --> QUOTED
  QUOTED --> SIGNING: user confirms, balance LOCKED
  QUOTED --> EXPIRED: quote stale, nothing locked
  SIGNING --> SOURCE_SUBMITTED: signed + broadcast
  SIGNING --> EXPIRED: abandoned, proven unlandable, lock released
  SIGNING --> FAILED: wallet rejected
  SOURCE_SUBMITTED --> SOURCE_CONFIRMED: finalized on Solana
  SOURCE_CONFIRMED --> BRIDGE_PENDING: orderId resolved
  BRIDGE_PENDING --> DEST_PENDING: solver fulfilling
  BRIDGE_PENDING --> REFUNDING: no fill inside SLA
  DEST_PENDING --> FILLED: dest tx finalized AND balance delta observed
  DEST_PENDING --> PARTIAL: bridged, destination swap failed
  PARTIAL --> FILLED: remediated, or credited-as-stable
  FILLED --> REVERSED: credited block reorged out
  REFUNDING --> REFUNDED: source funds returned
  REFUNDING --> FAILED: cancel failed, manual ops
```

- **FILLED** — the journal is posted, not "the provider said so": we independently read the recipient's `buy.token` balance at the destination `finalized` tag and require the delta ≥ `buyMinReceive`. No `safe`-tag fast credit.
- **REFUNDED** — funds return **in the reserve asset** (`estimation.srcChainTokenOut`), not necessarily what was deposited. Credit the *actual* amount; book the difference to `PROTOCOL_SLIPPAGE`.
- **EXPIRED / FAILED** — nothing landed. The lock releases only under the §3.5 proof, never on a timer.
- **REVERSED** — money moved and moved back. **Reversal, never deletion**, and *both* legs in one DB transaction: the token unwind (`USER_TOKEN → VENUE_RECEIVABLE`) and the USD make-whole (`PROTOCOL_REORG_LOSS → USER_AVAILABLE`). The token leg alone takes the user's tokens and never returns their dollars.

**PARTIAL.** The USDC bridged but the swap into the target token did not happen, so the user holds stablecoin on the wrong chain. Remediation, in order: (1) retry the destination swap from the delivered balance — same chain, same recipient, `minReceive` recomputed at *current* price with the user's original `slippageBps`, our relayer paying gas, exponential backoff, 5 attempts over ~10 minutes; (2) if it keeps failing (no liquidity, transfer tax, rugged mid-flight), stop, credit the delivered stablecoin at its real value, mark `FILLED` with `outcome: "credited-as-stable"`, and say so plainly: *"Your $250 arrived on Base but we couldn't buy TOKEN — the pool moved. Your $250 is in your balance."* The unforgivable outcome is money that left `USER_LOCKED` and landed nowhere.

### 3.5 Persistence

```prisma
// prisma/schema.prisma (append)
// PSL has NO statement separator and NO /* */ comments: one field per line, one
// enum value per line, `//` only. Semicolon-joining fails `prisma validate` P1012.
enum IntentState {
  QUOTED
  SIGNING
  SOURCE_SUBMITTED
  SOURCE_CONFIRMED
  BRIDGE_PENDING
  DEST_PENDING
  FILLED
  REVERSED
  PARTIAL
  REMEDIATING
  REFUNDING
  REFUNDED
  EXPIRED
  FAILED
}

enum IntentProvider {
  DEBRIDGE_DLN
  LIFI
}

model CrossChainIntent {
  id             String         @id @default(cuid())
  userId         String
  idempotencyKey String
  state          IntentState    @default(QUOTED)
  provider       IntentProvider

  sellCaip2     String
  sellToken     String
  sellDecimals  Int
  sellAmount    BigInt
  buyCaip2      String
  buyToken      String
  buyDecimals   Int
  buyMinReceive BigInt
  recipient     String // lowercase for EVM
  slippageBps   Int
  deadline      DateTime

  // MICRO-USD, from the SELL leg (an allowlisted stable) — never from a quote's
  // opinion of the destination token, which is how a provider reporting no USD
  // valuation locks $0 of a $10,000 trade.
  notionalUsd    BigInt
  quotedFeesUsd  BigInt
  realizedOutRaw BigInt?
  quoteSnapshot  Json // winner + rivals + rejection reasons
  unpricedFees   Json? // disclosed but unvaluable fee lines

  sourceTxHash String?
  // bs58 fee-payer signature written at BUILD time. Relayer is account[0], so
  // this IS the eventual tx signature — known before the user signs.
  expectedSourceTxSig   String?
  sourceBlockhash       String?
  providerOrderId       String?
  destTxHash            String?
  destCreditBlockNumber BigInt? // reorg anchor
  destCreditBlockHash   String?
  strandedCaip2         String?
  strandedToken         String?
  strandedAmount        BigInt?
  remediationAttempts   Int     @default(0)

  // Anchors ONLY — several transitions are >1 transfer. The authoritative set
  // is every transfer whose key starts `intent:<id>:`.
  lockTransferId    String?
  settleTransferId  String?
  deliverTransferId String?
  refundTransferId  String?
  reverseTransferId String?

  lastError    String?
  lastPolledAt DateTime?
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt
  terminalAt   DateTime?

  @@unique([userId, idempotencyKey])
  @@unique([provider, providerOrderId])
  @@index([state, lastPolledAt])
  // The sweep needs its own index: lastPolledAt is NULL on a fresh SIGNING row.
  @@index([state, deadline])
  @@index([expectedSourceTxSig])
}
```

Ship with `npx prisma db execute --file prisma/sql/…_crosschain.sql --schema prisma/schema.prisma`, then `prisma generate` and `npx tsc --noEmit`. **Never `migrate dev`/`migrate deploy`** — this database has no `_prisma_migrations` table. Request-path DB work runs over the pooled `DATABASE_URL` with `?pgbouncer=true`; `DIRECT_URL` is IPv6-only and Vercel has no IPv6 egress, so it is sidecar/migration only.

**Ledger keys are composite and server-derived**: `intent:<id>:lock`, `:settle`, `:deliver`, `:receivable`, `:refund`, `:reverse-token`, `:reverse-usd`, `:remediate:<attempt>`. A retried watcher tick posts nothing new — same idiom as `DexSwap @@unique([txSig, eventIndex])`.

**Abandonment release is proven, not timed.** A user can sign at second 119 of a 120-second deadline and land at 121; releasing on the clock double-spends their balance.

```ts
// scripts/sigma-intent-watcher.ts — rows with state=SIGNING, sourceTxHash=null, deadline<now
for (const row of abandoned) {
  if (!row.expectedSourceTxSig || !row.sourceBlockhash) { await pageOps("unprovable", row.id); continue; }
  const [{ value: st }, bh] = await Promise.all([
    connection.getSignatureStatuses([row.expectedSourceTxSig], { searchTransactionHistory: true }),
    connection.isBlockhashValid(row.sourceBlockhash, { commitment: "finalized" }),
  ]);
  if (st[0] !== null) continue;   // it landed — let the normal path run
  if (bh.value) continue;         // it can still land — not safe to release
  await withWriteConflictRetry(() => prisma.$transaction(async (tx) => {
    await releaseLock(tx, { intentId: row.id, transferId: row.lockTransferId });
    await tx.crossChainIntent.update({ where: { id: row.id },
      data: { state: "EXPIRED", terminalAt: new Date() } });
  }));
}
```

Two Prisma 5.22 rules that cost real money in review: **an interactive `$transaction` rolls back only when the callback THROWS — a plain `return` COMMITS**, so every abort path must throw; and a write conflict surfaces as **`P2034`** on `PrismaClientKnownRequestError.code`, not as a SQLSTATE in `meta`. `withWriteConflictRetry` retries `P2034` with jittered backoff and rethrows everything else.

### 3.6 The path

**The fee-payer guard comes first.** Our relayer signs a transaction fetched over HTTPS from a third party. Its pubkey is public — account[0] of everything we broadcast — so anyone who could influence a DLN response would otherwise obtain our hot key's signature on arbitrary instructions.

```ts
// src/lib/crosschain/relayerSafety.ts
import { ComputeBudgetProgram, PublicKey, SystemInstruction, SystemProgram,
  TransactionInstruction, TransactionMessage, VersionedTransaction, type Connection } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";

/** Caught in ONE place: the build-and-degrade loop below. Uncaught, an ALT
 *  rejection is a 500 instead of a reroute. */
export class UnsafeTransactionError extends Error {
  constructor(readonly reason: string) { super(`unsafe provider transaction: ${reason}`); }
}
export const programIdsFromEnv = (n: string) =>
  (process.env[n] ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export async function rebuildWithRelayerFeePayer(a: {
  connection: Connection; providerTx: VersionedTransaction;
  feePayer: PublicKey; maker: PublicKey;
  /** Per-provider, required, no default: a union of every provider's programs
   *  is weaker than any one. Empty throws rather than allow-all. */
  allowedProgramIds: readonly string[];
  maxRelayerLamports: bigint;
}): Promise<{ transaction: VersionedTransaction; blockhash: string }> {
  // 1. RESOLVE-OR-REJECT BEFORE VALIDATING: decompile() throws 'address table
  //    lookups were not resolved' with no resolver (web3.js:951), and validating
  //    a message whose account keys you cannot see is not validation. A routing
  //    outcome, not a crash — deBridge adopting ALTs is their HOOK_TOO_LONG fix.
  let m: TransactionMessage;
  try { m = TransactionMessage.decompile(a.providerTx.message); }
  catch (e) { throw new UnsafeTransactionError(`alt-present-or-undecodable: ${String(e)}`); }

  if (a.allowedProgramIds.length === 0) throw new UnsafeTransactionError("allowlist-empty");
  const allow = new Set([...a.allowedProgramIds, SystemProgram.programId.toBase58(),
    TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58(),
    ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()]);  // ComputeBudget is STRIPPED, not allowed

  // 2. Durable nonce, detected BEFORE touching the blockhash: if ix[0] is
  //    AdvanceNonceAccount, recentBlockhash is a NONCE and overwriting it
  //    destroys the tx. deBridge allocates a "nonceMaster" account.
  const first = m.instructions[0];
  let durableNonce = false;
  if (first?.programId.equals(SystemProgram.programId)) {
    try { durableNonce = SystemInstruction.decodeInstructionType(first) === "AdvanceNonceAccount"; }
    catch { durableNonce = false; }
  }

  // 3. Instruction validation.
  const body: TransactionInstruction[] = [];
  let makerSigns = false;
  for (const ix of m.instructions) {
    const pid = ix.programId.toBase58();
    // ComputeBudget takes NO ACCOUNTS, so an account check cannot see it, and
    // fee = base + units × price with price a provider-chosen u64. Strip and
    // re-price below, or a hostile response drains the fee payer via fees alone.
    if (pid === ComputeBudgetProgram.programId.toBase58()) continue;
    if (!allow.has(pid)) throw new UnsafeTransactionError(`program-not-allowlisted:${pid}`);
    for (const k of ix.keys) {
      // The relayer funds fees and nothing else; named as an account anywhere,
      // some program can debit it.
      if (k.pubkey.equals(a.feePayer)) throw new UnsafeTransactionError("fee-payer-referenced");
      if (k.isSigner && k.pubkey.equals(a.maker)) makerSigns = true;
    }
    if (ix.programId.equals(SystemProgram.programId)) {
      const t = SystemInstruction.decodeInstructionType(ix);
      if (t === "Assign" || t === "AssignWithSeed") throw new UnsafeTransactionError(`system-${t}`);
    }
    body.push(ix);
  }
  // A transaction the maker does not sign is not the user's order.
  if (!makerSigns) throw new UnsafeTransactionError("maker-is-not-a-signer");

  const blockhash = durableNonce ? m.recentBlockhash!
    : (await a.connection.getLatestBlockhash("confirmed")).blockhash;

  // 4. ORDERING RULE, before anything is prepended: Solana recognises a nonced
  //    transaction ONLY when AdvanceNonceAccount sits at instruction index 0
  //    (NONCED_TX_MARKER_IX_INDEX). Prepend ComputeBudget and it slides to index
  //    2, the nonce in recentBlockhash is read as an ordinary blockhash, and the
  //    tx dies BlockhashNotFound — silently breaking the one path the nonce
  //    detection exists to protect. So the budget ixs go AFTER body[0] there.
  const withBudget = (units: number, price: bigint) => {
    const cb = [ComputeBudgetProgram.setComputeUnitLimit({ units }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price })];
    return durableNonce ? [body[0], ...cb, ...body.slice(1)] : [...cb, ...body];
  };

  // 5. Re-price compute from a real simulation: the provider's fixed 200k CU /
  //    50k microlamport pair will not land under congestion. (priorityFee.ts is
  //    CLIENT state — read() returns DEFAULT when window is undefined.)
  //    The probe carries `body` unchanged, so body[0] is still the nonce advance.
  const probe = new VersionedTransaction(new TransactionMessage(
    { payerKey: a.feePayer, recentBlockhash: blockhash, instructions: body }).compileToV0Message());
  const sim = await a.connection.simulateTransaction(probe,
    { sigVerify: false, replaceRecentBlockhash: !durableNonce, commitment: "confirmed" });
  if (sim.value.err) throw new UnsafeTransactionError(`sim-failed:${JSON.stringify(sim.value.err)}`);

  const units = Math.min(1_400_000, Math.ceil((sim.value.unitsConsumed ?? 200_000) * 1.15));
  const f = (await a.connection.getRecentPrioritizationFees())
    .map((x) => x.prioritizationFee).sort((x, y) => x - y);
  const p75 = f.length ? f[Math.floor(f.length * 0.75)] : 10_000;
  const budget = a.maxRelayerLamports - 5_000n;              // less the base fee
  if (budget <= 0n) throw new UnsafeTransactionError("budget-below-base-fee");
  const maxPrice = (budget * 1_000_000n) / BigInt(units);    // the CAP is the contract
  const price = maxPrice < BigInt(p75) ? maxPrice : BigInt(p75);

  const transaction = new VersionedTransaction(new TransactionMessage({
    payerKey: a.feePayer, recentBlockhash: blockhash, instructions: withBudget(units, price),
  }).compileToV0Message());
  return { transaction, blockhash };
}
```

**What this does *not* protect.** It bounds *our* loss, not the *user's*. The allowlist says nothing about whether the `create_order` instruction's *arguments* match the quote: a well-formed order paying `dstChainTokenOutRecipient = attacker` passes every check above, because we do not decode deBridge's instruction data. Closing it needs deBridge's Anchor IDL (not installed) plus assertions on `recipient`, `takeAmount` and `giveAmount`. **⚠︎ Open and unmitigated — close before real money flows.** §4's gas-grant path signs through this same validator and inherits the same gap.

**The provider.**

```ts
// src/lib/crosschain/providers/debridge.ts
const DLN = "https://dln.debridge.finance";
/** deBridge INTERNAL ids. Base/BNB happen to equal their EVM ids; Solana does
 *  not, and newer chains use 1000000xx ids. Resolve additions through
 *  /v1.0/supported-chains-info — never assume id === EVM id. */
const DLN_CHAIN: Record<string, number> = {
  [CAIP2.SOLANA]: 7565164, [CAIP2.BASE]: 8453, [CAIP2.BNB]: 56 };

export class DeBridgeDlnProvider implements RouteProvider {
  readonly id = "debridge-dln" as const;
  constructor(private readonly connection: Connection) {}

  supports(i: TradeIntent) {   // v1 scope as data: Solana source, non-Solana target
    return i.sell.caip2 === CAIP2.SOLANA && i.buy.caip2 !== CAIP2.SOLANA
      && DLN_CHAIN[i.buy.caip2] !== undefined;
  }

  async quote(i: TradeIntent, signal: AbortSignal): Promise<RouteQuote | null> {
    requireStable(i.sell.caip2, i.sell.token);   // fail-closed: no oracle, no guess
    const u = new URL("/v1.0/dln/order/create-tx", DLN), q = u.searchParams;
    q.set("srcChainId", String(DLN_CHAIN[i.sell.caip2]));
    q.set("srcChainTokenIn", i.sell.token);
    q.set("srcChainTokenInAmount", i.sell.amount.toString());
    q.set("dstChainId", String(DLN_CHAIN[i.buy.caip2]));
    // THE TRICK: the ARBITRARY target ERC-20, not USDC. The solver does the
    // destination swap pre-fill from its own inventory — no hook, and no
    // "bridged but the swap reverted" hole.
    q.set("dstChainTokenOut", i.buy.token);
    q.set("dstChainTokenOutAmount", "auto");            // market order
    q.set("dstChainTokenOutRecipient", i.recipient);    // §1 Wallet row, lowercase
    q.set("senderAddress", i.sourceOwner);
    q.set("srcChainOrderAuthorityAddress", i.sourceOwner);
    // Cancel is initiated ON THE DESTINATION CHAIN, which a Solana-only user
    // cannot do — WE hold this authority on our EVM ops key.
    q.set("dstChainOrderAuthorityAddress", process.env.SIGMA_EVM_ORDER_AUTHORITY!);
    // Refund beneficiary is the USER: if deBridge auto-cancellation is ever
    // whitelisted it overrides dstChainOrderAuthorityAddress to a deBridge
    // address, and this field is all that stands between refund and loss.
    q.set("srcAllowedCancelBeneficiary", i.sourceOwner);
    // FALSE: prepending makes the consumed input LARGER than sell.amount — more
    // than the user authorised and more than notionalUsd locked, with no journal
    // line for it. With false the opex comes out of the OUTPUT, stays itemised
    // in costsDetails, and estimatedOut is already net of it.
    q.set("prependOperatingExpenses", "false");
    if (process.env.DEBRIDGE_API_KEY) q.set("accesstoken", process.env.DEBRIDGE_API_KEY);

    const res = await fetch(u, { signal, cache: "no-store" });
    if (!res.ok) return null;
    const b = await res.json();
    if (b.errorId || !b.tx?.data) return null;

    const amountIn = BigInt(b.estimation.srcChainTokenIn.amount);
    // Decline rather than compete on a different trade size: a quote spending an
    // unauthorised amount must not be rankable.
    if (amountIn !== i.sell.amount) return null;

    // resolveCostAsset maps DlnProtocolFee→lamports, AffiliateFee→input token,
    // EstimatedOperatingExpenses/AfterSwap*→dest token, TakerMargin→
    // srcChainTokenOut, and THROWS on an unknown type.
    const fees: FeeLine[] = b.estimation.costsDetails
      .filter((c: any) => c.payload?.feeAmount)
      .map((c: any) => { const t = resolveCostAsset(c, i, b);
        return feeLine(c.type, BigInt(c.payload.feeAmount), t.caip2, t.token, t.decimals, t.symbol); });
    // fixFee is TOP-LEVEL and in lamports on a Solana source — not in costsDetails.
    if (b.fixFee && b.fixFee !== "0") fees.push(feeLine("fixFee", BigInt(b.fixFee), CAIP2.SOLANA, "native", 9, "SOL"));
    // Maker-paid rent: giveOrderState + giveOrderWallet + nonceMaster.
    fees.push(feeLine("accountRent", 24_200_000n, CAIP2.SOLANA, "native", 9, "SOL"));

    return { provider: this.id, amountIn, fees,
      estimatedOut: BigInt(b.estimation.dstChainTokenOut.amount),
      recommendedSlippageBps: Math.round((b.recommendedSlippage ?? 0.3) * 100),
      estLatencyMs: (b.order?.approximateFulfillmentDelay ?? 30) * 1000,
      expiry: Date.now() + 25_000, providerPayload: b };
  }

  async build(i: TradeIntent, quote: RouteQuote): Promise<BuiltTransaction> {
    const b = quote.providerPayload as any;
    // tx.data is 0x-prefixed HEX on the Solana source leg, NOT base64 (LI.FI's
    // is base64 — cross-wiring the decoders yields a useless deserialize error).
    const providerTx = VersionedTransaction.deserialize(Buffer.from(b.tx.data.slice(2), "hex"));
    // Moving the fee payer shifts only the ~5000-lamport base + priority fee.
    // The 0.015 SOL flat fee and ~0.0242 SOL of rent hit the MAKER inside the
    // instruction, so the user's wallet still needs ~0.04 SOL — §4's gas grant
    // funds that, booked to PROTOCOL_GAS_SUBSIDY in lamports, NOT into
    // notionalUsd. UnsafeTransactionError propagates by design: the handler's
    // degrade loop catches it, and a provider that swallows its own safety
    // rejection is the whole failure relayerSafety exists to prevent.
    const { transaction, blockhash } = await rebuildWithRelayerFeePayer({
      connection: this.connection, providerTx,
      feePayer: new PublicKey(process.env.SIGMA_SOLANA_FEE_PAYER_PUBKEY!),
      maker: new PublicKey(i.sourceOwner),
      allowedProgramIds: programIdsFromEnv("DEBRIDGE_DLN_PROGRAM_IDS"),
      maxRelayerLamports: BigInt(process.env.SIGMA_MAX_RELAYER_LAMPORTS ?? "2000000") });
    return { chainKind: "svm", feePayer: "relayer", blockhash,
      serialized: Buffer.from(transaction.serialize()).toString("base64") };
  }

  async submit(signedBase64: string): Promise<string> {
    const bytes = Buffer.from(signedBase64, "base64");
    let last: unknown = null;
    for (let n = 0; n < 4; n++) {
      try { return await this.connection.sendRawTransaction(bytes, { skipPreflight: false, maxRetries: 3 }); }
      catch (e) { last = e; await new Promise((r) => setTimeout(r, 400 * 2 ** n)); }
    }
    throw new Error(`deBridge submit failed after 4 attempts: ${String(last)}`);
  }

  async status(sourceTxHash: string): Promise<IntentStatus> {
    // One source tx CAN create multiple orders, and /api/Orders/creationTxHash/
    // {hash} returns only the first. Always resolve through order-ids.
    const ids = await (await fetch(`${DLN}/v1.0/dln/tx/${sourceTxHash}/order-ids`, { cache: "no-store" })).json();
    const orderId = ids.orderIds?.[0];
    if (!orderId) return { state: "SOURCE_CONFIRMED", rawStatus: "no-order-yet" };
    const st = await (await fetch(`${DLN}/v1.0/dln/order/${orderId}/status`, { cache: "no-store" })).json();
    const raw = st.status ?? st.errorId ?? "UNKNOWN";
    // Fulfilled/SentUnlock/ClaimedUnlock all mean the user HAS their tokens, but
    // none maps to FILLED — FILLED means the ledger is posted, which waits on our
    // own finalized-tag check. Docs disagree on SentOrderCancel vs
    // SentOrderCancelled; match both.
    const MAP: Record<string, IntentState> = { Created: "BRIDGE_PENDING",
      Fulfilled: "DEST_PENDING", SentUnlock: "DEST_PENDING", ClaimedUnlock: "DEST_PENDING",
      OrderCancelled: "REFUNDING", SentOrderCancel: "REFUNDING",
      SentOrderCancelled: "REFUNDING", ClaimedOrderCancel: "REFUNDED" };
    return { state: MAP[raw] ?? "BRIDGE_PENDING", rawStatus: raw, providerOrderId: orderId };
  }
}
```

**The destination-swap hook — encoded, and switched off.** A Solana-source order carrying `dlnHook` returns `{"errorCode":91,"errorId":"HOOK_TOO_LONG"}`: the order tx is already 883–923 bytes against Solana's 1232-byte cap with zero ALTs. Hookless above is the shipping design; this is for the day the packet-size blocker lifts.

```ts
// src/lib/crosschain/providers/debridgeHook.ts — DO NOT ENABLE FROM A SOLANA SOURCE
import { encodeAbiParameters, parseAbiParameters, encodeFunctionData, parseAbi } from "viem"; // npm i viem@^2.47

type DestSwap = { router: `0x${string}`; tokenIn: `0x${string}`; amountIn: bigint;
  tokenOut: `0x${string}`; minOut: bigint; recipient: `0x${string}`;
  fallbackAddress: `0x${string}`; gas: number };

export function buildDestinationSwapHook(p: DestSwap): string {
  const calldata = encodeFunctionData({
    abi: parseAbi(["function swapExactIn(address,uint256,address,uint256,address) returns (uint256)"]),
    functionName: "swapExactIn", args: [p.tokenIn, p.amountIn, p.tokenOut, p.minOut, p.recipient] });
  // The OUTER payload is a TUPLE, not a call: encodeFunctionData against a fake
  // function prepends a 4-byte selector that an (address,uint32,bytes) decoder
  // reads into the first word — reverting, or mis-decoding into an
  // attacker-chosen address. Use the PARAMETER encoder.
  const targetPayload = encodeAbiParameters(
    parseAbiParameters("address to, uint32 txGas, bytes callData"), [p.router, p.gas, calldata]);
  return JSON.stringify({ type: "evm_hook_data_v1", data: {
    fallbackAddress: p.fallbackAddress, reward: "0", isNonAtomic: false, targetPayload,
    // The `evm_transaction_call` shortcut desugars to isSuccessRequired:true,
    // which fails CLOSED — a revert means the order is NEVER filled and the USDC
    // stays locked on Solana. false degrades to our PARTIAL state instead.
    isSuccessRequired: false,
    target: process.env.DEBRIDGE_UNIVERSAL_HOOK_ADDRESS! } });
}
```

⚠︎ UNVERIFIED: the Universal Hook's expected tuple layout — read the verified contract on the destination explorer before enabling. It **approves** rather than transfers, so the router must pull via `transferFrom`.

**The route handler: build-and-degrade, then lock.**

```ts
// src/app/api/crosschain/intent/route.ts
export const runtime = "nodejs";
const MIN_ORDER_MICRO_USD = 25_000_000n;   // the ~$1 flat opex is 10% of a $10 order
const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const serializeFeeLine = (f: FeeLine) => ({ type: f.type, amount: f.amount.toString(),
  symbol: f.symbol, decimals: f.decimals, usd: f.usd?.toString() ?? null });

export async function POST(req: Request) {
  const user = await getCurrentUser();   // verified export, src/lib/auth.ts:65
  if (!user) return err("UNAUTHENTICATED", 401);
  const b = await parseBody(req);        // zod; sellAmount is a decimal string
  // Scope boundary → typed 501, not a 500 from deep inside a provider.
  if (b.sellCaip2 !== CAIP2.SOLANA) return err("EVM_SOURCE_NOT_IMPLEMENTED", 501);
  // The sell leg must be priceable: notionalUsd — what we LOCK — derives from
  // it. Mismatched client decimals is the 10^12 BNB bug by another door.
  const stable = requireStable(b.sellCaip2 as Caip2, b.sellToken);
  if (stable.decimals !== b.sellDecimals) return err("SELL_DECIMALS_MISMATCH", 400);
  const sellAmount = BigInt(b.sellAmount);
  const notionalUsd = stableToMicroUsd(sellAmount, stable, "up");  // round AGAINST the user
  if (notionalUsd < MIN_ORDER_MICRO_USD) return err("BELOW_MINIMUM", 400);

  // Courtesy fast path; the real GUARD is the P2002 catch below, since checking
  // here and creating later is a TOCTOU window.
  const key = { userId_idempotencyKey: { userId: user.id, idempotencyKey: b.idempotencyKey } };
  const existing = await prisma.crossChainIntent.findUnique({ where: key });
  if (existing) return replayResponse(existing);

  const [dest, src] = await Promise.all([
    prisma.wallet.findUnique({ where: { userId_caip2: { userId: user.id, caip2: b.buyCaip2 } } }),
    prisma.wallet.findUnique({ where: { userId_caip2: { userId: user.id, caip2: CAIP2.SOLANA } } })]);
  if (!dest || !src) return err("NO_WALLET", 409);

  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const intent: TradeIntent = { userId: user.id, sourceOwner: src.address, recipient: dest.address,
    sell: { caip2: b.sellCaip2 as Caip2, token: b.sellToken, decimals: b.sellDecimals, amount: sellAmount },
    buy: { caip2: b.buyCaip2 as Caip2, token: b.buyToken.toLowerCase(), decimals: b.buyDecimals, minReceive: 0n },
    deadline: Date.now() + 120_000, slippageBps: b.slippageBps, idempotencyKey: b.idempotencyKey };
  const decision = await routeIntent(intent, buildProviders(connection));

  // BUILD-AND-DEGRADE. build() runs relayerSafety and can legitimately reject the
  // winner (an ALT, an unlisted program, a failed simulation). Walking
  // `considered` best-first is what turns "the day deBridge adopts ALTs" into a
  // degradation rather than an outage — ONCE A SECOND PROVIDER IS ENABLED. With
  // LI.FI still gated off there is no rival to fall through to, so that day
  // yields a typed 502 NO_BUILDABLE_ROUTE: honest, nothing locked, still an
  // outage for cross-chain trades. minReceive is recomputed per candidate
  // because it derives from THAT quote's numbers.
  const attempted: { provider: string; reason: string }[] = [];
  let chosen: { q: RouteQuote; serialized: string; blockhash: string; bps: number } | null = null;

  for (const { quote: cq } of decision.considered) {
    // Never narrowed by the user: take the WIDER of their tolerance and the
    // provider's own recommendation.
    const bps = Math.max(b.slippageBps, cq.recommendedSlippageBps);
    const minReceive = (cq.estimatedOut * BigInt(10_000 - bps)) / 10_000n;
    // Mirrors the guard already in useSigmaDex.swap: never submit unprotected
    // because a derived floor rounded to zero.
    if (minReceive <= 0n) { attempted.push({ provider: cq.provider, reason: "min-receive-zero" }); continue; }
    intent.buy.minReceive = minReceive;
    try {
      const built = await providerFor(cq.provider, connection).build(intent, cq);
      // Only a relayer-fee-payer tx is signable by us; an empty blockhash would
      // strand the sweeper while holding the user's lock.
      if (built.feePayer !== "relayer") { attempted.push({ provider: cq.provider, reason: "user-fee-payer" }); continue; }
      if (!built.blockhash) { attempted.push({ provider: cq.provider, reason: "empty-blockhash" }); continue; }
      chosen = { q: cq, serialized: built.serialized, blockhash: built.blockhash, bps };
      break;
    } catch (e) {
      if (e instanceof UnsafeTransactionError) { attempted.push({ provider: cq.provider, reason: e.reason }); continue; }
      throw e;
    }
  }
  // Quotable but unbuildable is a clean upstream failure, not a 500 — nothing
  // locked, nothing broadcast, `attempted` names which guard fired.
  if (!chosen) return NextResponse.json({ error: "NO_BUILDABLE_ROUTE", attempted }, { status: 502 });

  // Safe ONLY because relayerSafety rebuilt this tx and the loop established
  // feePayer === "relayer", so our key is account[0] and sign() cannot assert.
  const tx = VersionedTransaction.deserialize(Buffer.from(chosen.serialized, "base64"));
  tx.sign([Keypair.fromSecretKey(bs58.decode(process.env.SIGMA_SOLANA_FEE_PAYER_SECRET!))]);
  const expectedSourceTxSig = bs58.encode(tx.signatures[0]);   // known BEFORE the user signs
  const { usd: quotedFeesUsd, unpriced } = totalPricedFees(chosen.q.fees);

  let row;
  try {
    row = await withWriteConflictRetry(() => prisma.$transaction(async (db) => {
      const created = await db.crossChainIntent.create({ data: {
        userId: user.id, idempotencyKey: b.idempotencyKey, state: "SIGNING",
        provider: PROVIDER_ENUM[chosen!.q.provider] as never,   // THE WINNER, mapped
        sellCaip2: b.sellCaip2, sellToken: b.sellToken, sellDecimals: b.sellDecimals, sellAmount,
        buyCaip2: b.buyCaip2, buyToken: intent.buy.token, buyDecimals: b.buyDecimals,
        buyMinReceive: intent.buy.minReceive, recipient: dest.address, slippageBps: chosen!.bps,
        deadline: new Date(intent.deadline), notionalUsd, quotedFeesUsd,
        quoteSnapshot: jsonSafe(decision), unpricedFees: unpriced.length ? jsonSafe(unpriced) : undefined,
        expectedSourceTxSig, sourceBlockhash: chosen!.blockhash } });
      // Locks what the user actually spends, from the SELL leg — never
      // `estimatedOutUsd + fees`, which locks $3 of a $10,000 trade when a
      // provider reports no USD valuation. lockForIntent THROWS on insufficient
      // balance: a `return` here would COMMIT the row with no lock behind it.
      const transferId = await lockForIntent(db, { userId: user.id, amountMicroUsd: notionalUsd,
        intentId: created.id, idempotencyKey: `intent:${created.id}:lock` });
      return db.crossChainIntent.update({ where: { id: created.id }, data: { lockTransferId: transferId } });
    }));
  } catch (e) {
    // THE RACE, closed: two concurrent requests, same key — the loser replays.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const dup = await prisma.crossChainIntent.findUnique({ where: key });
      if (dup) return replayResponse(dup);
    }
    throw e;
  }

  return NextResponse.json({ intentId: row.id, replayed: false, provider: chosen.q.provider,
    transaction: Buffer.from(tx.serialize()).toString("base64"),   // fee-payer-signed only
    estimatedOut: chosen.q.estimatedOut.toString(), minReceive: intent.buy.minReceive.toString(),
    // Itemised, asset-tagged, usd:null when unpriceable — so the UI shows price
    // impact apart from bridge fee (§3.7) instead of one blended number.
    fees: chosen.q.fees.map(serializeFeeLine),
    recommendedSlippageBps: chosen.q.recommendedSlippageBps, expiresAt: chosen.q.expiry });
}

/** Replay must return something ACTIONABLE: `{ intentId, replayed }` alone makes
 *  the client throw a TypeError on atob(undefined), on the exact double-tap the
 *  guard exists for. `transaction: null` is explicit and the client branches. */
function replayResponse(r: { id: string; state: string; buyMinReceive: bigint; deadline: Date }) {
  return NextResponse.json({ intentId: r.id, replayed: true, state: r.state,
    minReceive: r.buyMinReceive.toString(), expiresAt: r.deadline.getTime(), transaction: null });
}
```

The client signs through the same window-scoped bridge `useSigmaDex` already uses (`globalThis.__sigmaWalletSignerV0__`, with its own `declare global` block — a new global name without one is a guaranteed `tsc` failure), branches on `transaction === null` **before** touching `atob`, and POSTs the base64 to `/api/crosschain/intent/submit`, which calls `provider.submit()` and flips `SIGNING → SOURCE_SUBMITTED`.

**The watcher** (`scripts/sigma-intent-watcher.ts`, a `tsx` sidecar under `scripts/ops/run-sidecars.sh` — no provider offers webhooks) runs four loops: fast poll on `[state, lastPolledAt]` with jittered 2s→30s backoff; **finality confirm**, reading the recipient's `buy.token` balance at the destination `finalized` tag, requiring the delta ≥ `buyMinReceive`, posting the settle/deliver/receivable transfers and recording `destCreditBlockNumber`/`Hash`; **reorg watch**, re-reading that block *by number* and comparing hashes, posting both reversal legs on mismatch; and the abandonment sweep above. Its cursor lives in Postgres, not `/tmp` — this is a money path.

### 3.7 Slippage, expiry, MEV

`minReceive` is computed server-side and never accepted from the client; a client-supplied floor is a free sandwich. Two clocks gate expiry: the deBridge quote goes stale in ~30s and the embedded Solana transaction's blockhash dies in 60–90s, so re-fetch on a 25s timer while the sheet is open, again immediately before signing, and reject past `expiry` on both sides. The structurally new risk is not MEV but **price drift**: the destination price keeps moving for the 11–35 seconds you are bridging. Too tight a floor means no fill, a cancel and a refund minus the flat fee; too loose means it always fills, sometimes materially worse, with no user recourse. So the default is the *provider's* recommendation widened by the user's tolerance, never narrowed by it — deBridge returned 30 bps on Base AERO where Mayan's auto-slippage returned 200 bps. Surface it as **price impact**, not "bridge fee". One genuine advantage of intents: the fill comes from solver inventory and never hits a public mempool, so the solver eats the sandwich risk and prices it into `TakerMargin`.

⚠︎ UNVERIFIED: with `dstChainTokenOutAmount=auto` the order is a *market* order, so `buyMinReceive` may be an expectation checked after the fact rather than an on-chain constraint. Decode `takeAmount` from a real create-tx response before claiming on-chain min-out in the UI.

### 3.8 Selling back

Token on Base/BNB → Solana USDC is the same rail reversed: `srcChainId` becomes 8453/56, `dstChainId` becomes 7565164, `dstChainTokenOut` is the Solana USDC mint, recipient is the user's Solana wallet. Four things differ. **The source leg is EVM**, so the artifact is an approve-then-call pair, not a `VersionedTransaction` — a `chainKind: "evm"` arm needing §4's EVM signing and sponsorship before it can ship. **The sell asset is not on the stablecoin allowlist**, so `notionalUsd` cannot be derived from the input: lock nothing on the way out and credit `stableToMicroUsd(observed_delta, solanaUsdc, "down")` on arrival instead. **BNB's approve costs gas in BNB**, and neither EIP-3009 gasless sweeping nor Privy's card on-ramp reaches chain 56, so a BNB sell needs a native-gas drip or a CREATE2 forwarder (§4). **The finality anchor moves to Solana**, so the reorg watch keys on slot confirmation rather than an EVM block hash. Everything else — the intent row, the state machine, the composite ledger keys, the degrade loop — is unchanged.


---

## 4. GAS ABSTRACTION — NO GAS TOKEN, EVER

A user holds one USD balance and presses Buy. They never hold SOL, ETH, or BNB — the platform pays every on-chain write and expenses it to `PLATFORM_GAS`. That makes `/api/gas/*` a money faucet pointed at the open internet, so most of this section is about not being drained through it.

**Money unit: integer micro-USD (`1 USD = 1_000_000`) as `BigInt` everywhere.** Native amounts stay in their own minor unit (`lamports` 9dp, `wei` 18dp) beside an explicit `nativeDecimals Int` column — Base USDC is 6dp, BNB's Binance-Peg USDC is **18dp**. No floats, no shared `parseUnits(x, 6)`.

Nothing here edits the existing Solana trade path (`useSigma.ts`, `useSigmaDex.ts`, `useTokenTrade.ts`, `quickSell.ts`) — Part A sponsors those same instructions; Part B is a new, parallel path.

---

### PART A — SOLANA (the home chain, where every trade starts)

#### 4.1 Order of operations

1. Client POSTs a typed **intent** (`{kind:"SIGMA_BUY", mint, lamports, minTokensOut}`) — not a transaction.
2. Server writes the `GasSponsorship` row, leases a durable nonce, and **builds the message itself** from the intent. `ix[0]` = `nonceAdvance`, `feePayer` = platform.
3. Server runs `assertSponsorable()` on the bytes it authored, caches `sha256(message.serialize())`, returns the **unsigned** tx.
4. Client signs with `useSignTransaction()` from `@privy-io/react-auth/solana` (the subpath hook — the root `useSignTransaction` is the EVM one) and POSTs the signed tx back.
5. Server memcmps the returned message against the cached hash — **any** delta is a rejection — re-runs `assertSponsorable`, simulates, adds its signature with `tx.addSignature(payer, sig)`, and submits.

The server must validate the exact final message it signs — a validator inspecting bytes the client can still mutate is validating a different transaction. Because the server authored the message, the hash comparison makes mutation structurally impossible rather than hopefully caught. Signing last also puts the ledger debit, nonce release and settlement row inside the call that produces the signature.

**Never `tx.sign()` on the server** — legacy `Transaction.sign()` reassigns `this.signatures` and destroys the user's signature. Use `addSignature`, which also never needs a `Keypair` in the Node heap.

#### 4.2 `assertSponsorable()` — the validator

This is where an attacker drains you. Allowlist, never denylist: an instruction we cannot decode is a rejection.

```ts
// src/lib/gas/solana/assertSponsorable.ts
import {
  ComputeBudgetProgram, PublicKey, SystemProgram, PACKET_DATA_SIZE,
  type AddressLookupTableAccount, type Connection,
  type MessageAccountKeys, type VersionedMessage, type VersionedTransaction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SIGMA_PROGRAM_ID, instructionDiscriminator } from "@/lib/solana/programs";
import { DEX_PROGRAM_ID } from "@/lib/solana/dexPrograms";

/** Every failure must carry a stable low-cardinality `code`. A raw TypeError
 *  becomes a 500 with no code and is invisible to the probing alarm. */
export class NotSponsorableError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = "NotSponsorableError"; }
}
const reject = (code: string, msg: string): never => { throw new NotSponsorableError(code, msg); };

const ALLOWED_PROGRAMS = new Set([
  SystemProgram.programId, ComputeBudgetProgram.programId, TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, SIGMA_PROGRAM_ID, DEX_PROGRAM_ID,
].map((p) => p.toBase58()));

// Program allowlisting alone is not enough: one program exposes both `buy` and
// `update_config`. Derive from the IDL so an instruction rename cannot desync this.
const hex = (u: Uint8Array) => Buffer.from(u).toString("hex");
const ANCHOR_ALLOWLIST: Record<string, ReadonlySet<string>> = {
  [SIGMA_PROGRAM_ID.toBase58()]: new Set(["buy", "sell", "claim_presale"].map((n) => hex(instructionDiscriminator(n)))),
  [DEX_PROGRAM_ID.toBase58()]: new Set([hex(instructionDiscriminator("swap"))]),
};

const MAX_INSTRUCTIONS = 12;
const MAX_CU_LIMIT = 600_000;                 // fee = limit × price — cap BOTH factors
const MAX_CU_PRICE_MICRO_LAMPORTS = 50_000n;
const MAX_ATA_CREATIONS = 2;
const ATA_RENT_LAMPORTS = 2_039_280n;         // rent-exempt minimum, 165-byte token account
// Two separate ceilings: fee is attacker-steerable (tight), rent is bounded by
// MAX_ATA_CREATIONS and is 20× larger. Budget against the SUM (~$0.86 at $200/SOL).
const MAX_FEE_LAMPORTS = 200_000n;
const MAX_RENT_LAMPORTS = BigInt(MAX_ATA_CREATIONS) * ATA_RENT_LAMPORTS;
const ALT_ACTIVE_DEACTIVATION_SLOT = 18_446_744_073_709_551_615n; // u64::MAX = table is active

const SYS_ADVANCE_NONCE = 4;  // the ONLY sponsorable SystemProgram instruction — see (7)
const TOK = { InitializeAccount:1, Transfer:3, Approve:4, SetAuthority:6, MintTo:7, Burn:8,
  CloseAccount:9, TransferChecked:12, ApproveChecked:13, BurnChecked:15,
  InitializeAccount2:16, InitializeAccount3:18 } as const;
const CB = { SetComputeUnitLimit: 2, SetComputeUnitPrice: 3 } as const;
const ATA_IX = { Create: 0, CreateIdempotent: 1 } as const;

// EXACT single-signer arity. The old "authority is the last account" heuristic is
// FALSE under an SPL multisig (extra signers append after the authority), so the
// payer-as-authority check silently passes. Requiring exact arity rejects every
// multisig form — a sponsored user trade has no business carrying one.
const TOKEN_ARITY: Record<number, number> = {
  [TOK.Transfer]:3, [TOK.TransferChecked]:4, [TOK.Approve]:3, [TOK.ApproveChecked]:4,
  [TOK.Burn]:3, [TOK.BurnChecked]:3, [TOK.MintTo]:3, [TOK.CloseAccount]:3,
};

export interface SponsorContext {
  payer: PublicKey;                        // platform fee payer, always index 0
  user: PublicKey;                         // the ONLY other permitted signer
  poolNoncePubkeys: ReadonlySet<string>;   // ix[0] must advance one of ours
  expectedWritable: ReadonlySet<string>;   // from the intent builder; ALT-hidden accounts die here
  connection: Connection;
}
export interface SponsorAssessment { maxLamportsOut: bigint; ataCreations: number; effectiveCuLimit: number; }

export async function assertSponsorable(
  message: VersionedMessage, rawTxBytes: Uint8Array, ctx: SponsorContext,
): Promise<SponsorAssessment> {
  /* (1) SIZE + SHAPE. Stops a 3KB tx that dies at the network after we already
     burned a nonce lease, and bounds the work every check below does. */
  if (rawTxBytes.length > PACKET_DATA_SIZE) reject("TX_TOO_LARGE", `${rawTxBytes.length} bytes`);
  const ixs = message.compiledInstructions;
  if (ixs.length === 0 || ixs.length > MAX_INSTRUCTIONS) reject("IX_COUNT", `${ixs.length} instructions`);

  /* (2) RESOLVE ADDRESS LOOKUP TABLES *BEFORE* INSPECTING ANY ACCOUNT.
     THE CRITICAL CHECK. A v0 message's staticAccountKeys silently OMITS every
     ALT-derived account, so validating an unresolved message lets an attacker hide
     our treasury ATA behind a lookup table and check (5) sees nothing at all.
     web3.js throws on the no-arg getAccountKeys() for a v0 message with lookups —
     NEVER catch that and fall through to the static list. An ALT can hide a
     WRITABLE account but never a SIGNER (static keys precede ALT keys, signers are
     always indices 0..numRequiredSignatures-1). */
  let keys: MessageAccountKeys;
  if (message.version === "legacy") {
    keys = message.getAccountKeys();
  } else {
    const tables: AddressLookupTableAccount[] = [];
    for (const lookup of message.addressTableLookups) {
      const res = await ctx.connection.getAddressLookupTable(lookup.accountKey);
      if (!res.value) reject("ALT_UNRESOLVED", `${lookup.accountKey.toBase58()}`);
      // A deactivating table still dereferences during cooldown but can be closed
      // underneath us — refuse rather than sign against a moving target.
      if (res.value!.state.deactivationSlot !== ALT_ACTIVE_DEACTIVATION_SLOT) {
        reject("ALT_DEACTIVATED", `${lookup.accountKey.toBase58()}`);
      }
      tables.push(res.value!);
    }
    keys = message.getAccountKeys({ addressLookupTableAccounts: tables });
  }
  const keyAt = (i: number): PublicKey => { const k = keys.get(i); if (!k) reject("KEY_INDEX", `${i}`); return k!; };

  /* (3) PAYER AT INDEX 0. Otherwise every "is this the payer?" comparison below
     silently compares the wrong key. */
  if (!keyAt(0).equals(ctx.payer)) reject("PAYER_INDEX", "fee payer must be index 0");

  /* (4) SIGNER SET. Stops a third party smuggled in as a required signer so our tx
     doubles as authorization for something else, and ephemeral keypairs opening
     accounts we then pay rent for. */
  for (let i = 1; i < message.header.numRequiredSignatures; i++) {
    if (!keyAt(i).equals(ctx.user)) reject("UNEXPECTED_SIGNER", keyAt(i).toBase58());
  }

  /* (5) WRITABLE SET. Kills the ALT-hidden-account attack from (2) and anything
     else the intent builder did not plan to mutate. The payer is unavoidably
     writable (index 0 is signer+writable — that IS the fee debit). */
  for (let i = 0; i < keys.length; i++) {
    if (!message.isAccountWritable(i)) continue;
    const k = keyAt(i);
    if (k.equals(ctx.payer)) continue;
    if (!ctx.expectedWritable.has(k.toBase58())) reject("UNEXPECTED_WRITABLE", k.toBase58());
  }

  /* (6) IX[0] MUST ADVANCE ONE OF OUR NONCES. Dropping it makes the tx ride a plain
     blockhash while our leased nonce never advances — the reaper then sees an
     unchanged on-chain nonce, concludes it never landed, and re-leases while the tx
     is still live. Accounts: [nonce, recentBlockhashes, authority]. */
  {
    const ix0 = ixs[0];
    if (!keyAt(ix0.programIdIndex).equals(SystemProgram.programId)) reject("NONCE_MISSING", "ix0 not System");
    if (ix0.accountKeyIndexes.length < 3) reject("NONCE_SHAPE", "nonceAdvance needs 3 accounts");
    if (readU32LE(ix0.data, 0) !== SYS_ADVANCE_NONCE) reject("NONCE_MISSING", "ix0 not nonceAdvance");
    if (!ctx.poolNoncePubkeys.has(keyAt(ix0.accountKeyIndexes[0]).toBase58())) reject("NONCE_FOREIGN", "not our nonce");
    if (!keyAt(ix0.accountKeyIndexes[2]).equals(ctx.payer)) reject("NONCE_AUTHORITY", "authority must be payer");
  }

  /* (7) PER-INSTRUCTION DECODE. */
  let cuLimit = 0, cuPrice = 0n, sawCuLimit = false, sawCuPrice = false, ataCreations = 0;

  for (let i = 0; i < ixs.length; i++) {
    const ix = ixs[i];
    const programId = keyAt(ix.programIdIndex);
    const pid = programId.toBase58();
    if (!ALLOWED_PROGRAMS.has(pid)) reject("PROGRAM_NOT_ALLOWED", pid);
    const accounts = ix.accountKeyIndexes.map(keyAt);
    const data = ix.data;
    // Undecodable everywhere EXCEPT the ATA program — guarding it globally rejects
    // every first-time-buyer tx as IX_DATA_EMPTY. See the ATA branch.
    if (data.length === 0 && !programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) reject("IX_DATA_EMPTY", `ix ${i}`);

    if (programId.equals(ComputeBudgetProgram.programId)) {
      /* An unbounded SetComputeUnitPrice looks legitimate and is a PURE DRAIN —
         fee is limit × price, both attacker-chosen. Clamp both; reject duplicates
         so a second instruction cannot override the first. */
      const kind = data[0];
      if (kind === CB.SetComputeUnitLimit) {
        if (sawCuLimit) reject("CB_DUPLICATE", "duplicate cu limit");
        sawCuLimit = true; cuLimit = readU32LE(data, 1);
        if (cuLimit > MAX_CU_LIMIT) reject("CU_LIMIT_TOO_HIGH", `${cuLimit}`);
      } else if (kind === CB.SetComputeUnitPrice) {
        if (sawCuPrice) reject("CB_DUPLICATE", "duplicate cu price");
        sawCuPrice = true; cuPrice = readU64LE(data, 1);
        if (cuPrice > MAX_CU_PRICE_MICRO_LAMPORTS) reject("CU_PRICE_TOO_HIGH", `${cuPrice}`);
      } else {
        reject("CB_INSTRUCTION", `ComputeBudget ${kind} not sponsorable`); // incl. RequestHeapFrame
      }
      continue;
    }

    if (programId.equals(SystemProgram.programId)) {
      const disc = readU32LE(data, 0);
      if (disc === SYS_ADVANCE_NONCE) {
        if (i !== 0) reject("NONCE_POSITION", "nonceAdvance only at ix0");
        continue;
      }
      /* The payer is NEVER a source of funds, so Transfer — the simplest drain
         there is — is rejected outright. (No Jito-tip exception in v1; if bundles
         are added, allowlist and cap the tip destination, don't relax this.) The
         rest, in order: Assign reassigns the payer to a program that can spend it;
         Allocate/CreateAccount open rent-funded accounts on our dime;
         Withdraw/AuthorizeNonce steal the nonce rent or its authority. */
      reject("SYS_INSTRUCTION", `SystemProgram instruction ${disc} not sponsorable`);  // never returns
    }

    if (programId.equals(TOKEN_PROGRAM_ID) || programId.equals(TOKEN_2022_PROGRAM_ID)) {
      // Token-2022 gets the SAME rules under a SEPARATE program id — allowlisting one
      // and forgetting the other is a common miss, and transfer hooks make 2022 worse.
      const disc = data[0];
      const arity = TOKEN_ARITY[disc];
      if (arity !== undefined && accounts.length !== arity) reject("TOKEN_ARITY", `ix ${disc}`);

      switch (disc) {
        case TOK.Transfer: case TOK.TransferChecked: case TOK.Approve:
        case TOK.ApproveChecked: case TOK.Burn: case TOK.BurnChecked: case TOK.MintTo: {
          // Moves tokens from an account the payer controls (it owns sweep ATAs).
          // Approve is worse than Transfer: a standing authority outliving this tx.
          // The arity gate makes "authority is last" true, not assumed.
          if (accounts[accounts.length - 1].equals(ctx.payer)) reject("PAYER_TOKEN_AUTHORITY", `ix ${disc}`);
          break;
        }
        case TOK.SetAuthority:
          // Hands mint/freeze/close authority to a third party using our signature.
          reject("SET_AUTHORITY", "never sponsorable");
          break;
        case TOK.CloseAccount: {
          // Rent extraction: CloseAccount credits lamports to an ARBITRARY
          // destination (accounts[1]). Screening only Transfer misses it entirely.
          if (accounts[2].equals(ctx.payer)) reject("PAYER_CLOSE", "payer may not authorize a close");
          if (!accounts[1].equals(ctx.payer) && !accounts[1].equals(ctx.user)) {
            reject("CLOSE_DESTINATION", accounts[1].toBase58());
          }
          break;
        }
        case TOK.InitializeAccount: {
          // v1 takes the owner as an ACCOUNT: [account, mint, owner, rentSysvar].
          if (accounts.length < 3) reject("TOKEN_SHORT", "initializeAccount");
          if (accounts[2].equals(ctx.payer)) reject("PAYER_AS_OWNER", "payer may not own a token account");
          break;
        }
        case TOK.InitializeAccount2: case TOK.InitializeAccount3: {
          // THE VARIANT THAT MATTERS: 2/3 pass the owner as 32 BYTES OF DATA, not an
          // account (v2 = [account, mint, rentSysvar], v3 = [account, mint]). Reading
          // accounts[2] compares against a rent sysvar (always passes) or undefined
          // (raw TypeError → uncoded 500). v3 is what modern clients emit, so getting
          // this wrong leaves the rule unenforced on the common path.
          if (data.length < 33) reject("TOKEN_SHORT", "initializeAccount2/3");
          if (new PublicKey(data.slice(1, 33)).equals(ctx.payer)) reject("PAYER_AS_OWNER", "payer as owner");
          break;
        }
        default: reject("TOKEN_UNKNOWN", `token ix ${disc}`);
      }
      continue;
    }

    if (programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      /* ATA creation is legitimate and is the REAL cost here: 2,039,280 lamports
         (~$0.41) each, two orders of magnitude above the fee. Attack: spam ATAs for
         worthless mints to bleed the payer. RecoverNested MOVES FUNDS — never sponsor.
         Accounts: [funder, ata, owner, mint, sys, tokenProgram]. Legacy `Create` is
         built with `Buffer.alloc(0)` (spl-token `associatedTokenAccount.js`) and
         idempotent with `Buffer.from([1])` — hence the empty-data exemption above. */
      const d = data.length === 0 ? ATA_IX.Create : data[0];
      if (d !== ATA_IX.Create && d !== ATA_IX.CreateIdempotent) reject("ATA_INSTRUCTION", `${d}`);
      if (accounts.length < 4) reject("ATA_SHAPE", "needs 4+ accounts");
      if (!accounts[0].equals(ctx.payer)) reject("ATA_FUNDER", "funder must be payer");
      if (!accounts[2].equals(ctx.user)) reject("ATA_OWNER", "owner must be the authenticated user");
      if (++ataCreations > MAX_ATA_CREATIONS) reject("ATA_COUNT", "too many ATAs");
      continue;
    }

    // Anchor programs: 8-byte discriminator, allowlisted per program.
    const allowed = ANCHOR_ALLOWLIST[pid];
    if (!allowed) reject("NO_DISCRIMINATOR_POLICY", pid);
    if (data.length < 8) reject("ANCHOR_SHORT", pid);
    if (!allowed.has(hex(data.slice(0, 8)))) reject("DISCRIMINATOR_NOT_ALLOWED", pid);
  }

  /* (8) WORST-CASE COST. The runtime's implicit CU limit is NOT 200,000 — it is
     min(200_000 × instruction_count, 1_400_000). The 200,000 default is PER
     INSTRUCTION. Estimating flat 200,000 under-charges by up to 7×. */
  if (sawCuPrice && !sawCuLimit) reject("CU_LIMIT_REQUIRED", "price without explicit limit");
  const effectiveCuLimit = sawCuLimit ? cuLimit : Math.min(200_000 * ixs.length, 1_400_000);
  const baseFee = 5_000n * BigInt(message.header.numRequiredSignatures);
  const priorityFee = (BigInt(effectiveCuLimit) * cuPrice + 999_999n) / 1_000_000n;
  const fee = baseFee + priorityFee;
  const rent = BigInt(ataCreations) * ATA_RENT_LAMPORTS;
  // Compare like with like — a single combined ceiling with rent on both sides
  // cancels itself out and bounds nothing.
  if (fee > MAX_FEE_LAMPORTS) reject("FEE_TOO_HIGH", `${fee}`);
  if (rent > MAX_RENT_LAMPORTS) reject("RENT_TOO_HIGH", `${rent}`);
  return { maxLamportsOut: fee + rent, ataCreations, effectiveCuLimit };
}

/** THE BACKSTOP. The allowlist bounds TOP-LEVEL instructions only — it cannot see a
 *  CPI. A post-simulation balance delta is behavioural, so it stays true when the
 *  instruction-level model is wrong. Run on the submit leg, on the real signed bytes.
 *  sigVerify/replaceRecentBlockhash false: the tx rides a durable nonce. */
export async function assertPayerDeltaWithinBudget(
  connection: Connection, signedTx: VersionedTransaction, payer: PublicKey, maxLamportsOut: bigint,
): Promise<void> {
  const before = BigInt(await connection.getBalance(payer, "processed"));
  const sim = await connection.simulateTransaction(signedTx, {
    sigVerify: false, replaceRecentBlockhash: false, commitment: "processed",
    accounts: { encoding: "base64", addresses: [payer.toBase58()] },
  });
  // Sponsoring an op we know reverts is pure loss: we pay, the user gets nothing.
  if (sim.value.err) reject("SIMULATION_FAILED", JSON.stringify(sim.value.err));
  const post = sim.value.accounts?.[0];
  if (!post) reject("SIMULATION_NO_ACCOUNT", "no payer account returned");
  if (before - BigInt(post!.lamports) > maxLamportsOut) reject("PAYER_DELTA_TOO_LARGE", "delta exceeds assessment");
}

/* Bounds-checked readers: Buffer.readUInt32LE throws RangeError on short input,
 * producing an uncoded 500 instead of a rejection. */
function readU32LE(d: Uint8Array, off: number): number {
  if (d.length < off + 4) reject("IX_DATA_SHORT", `${off}`);
  return Buffer.from(d.slice(off, off + 4)).readUInt32LE(0);
}
function readU64LE(d: Uint8Array, off: number): bigint {
  if (d.length < off + 8) reject("IX_DATA_SHORT", `${off}`);
  return Buffer.from(d.slice(off, off + 8)).readBigUInt64LE(0);
}
```

Cache resolved lookup tables in a 60s module map, or a four-table message costs four RPC round-trips per validation. The route handler maps `NotSponsorableError` → `400 {code}` (a spike in one code is probing) and everything else → `500`, stack never leaked.

**Aggregator routes are out of scope for v1**: `expectedWritable` is what *our* builder planned to touch, so for a route blob we did not author, check (5) degrades to rejecting everything or rubber-stamping everything. Adding any third-party program to `ALLOWED_PROGRAMS` promotes the simulation backstop from second line of defence to only line of defence.

#### 4.3 Durable nonces and the lease pool

A `recentBlockhash` lives ~60–90s, and the flow above spends that on intent build, a round-trip to the client, **human signing time**, the return trip, ALT resolution, the signer round-trip and submission. When it expires the failure is unrecoverable: the dead-blockhash message is exactly the message the user signed.

Durable nonces fix it — `nonceAdvance` as instruction 0, the nonce value in `recentBlockhash`, valid indefinitely, platform as nonce authority. The cost is concurrency: **one nonce account serves exactly one in-flight transaction**, so you need a leased pool. The lease must be taken *before* the bytes exist (the nonce IS the blockhash field) and held through confirmation; there is no way to shorten it. Size `peak_ops_per_sec × p99_hold_seconds × 2`: at 5/s and a 20s hold, 200 accounts at ~0.00145 SOL rent each.

Ship the model via `prisma db execute` — there is no `_prisma_migrations` table, so `migrate dev`/`deploy` are permanently unsafe here.

```prisma
model SponsorNonce {
  id                  String    @id @default(cuid())
  pubkey              String    @unique
  authority           String
  currentNonce        String
  leasedBy            String?
  leasedUntil         DateTime?
  consecutiveFailures Int       @default(0)
  disabled            Boolean   @default(false)
  updatedAt           DateTime  @updatedAt   // the lease UPDATE below sets this explicitly

  @@index([disabled, leasedBy, leasedUntil])
}
```

```sql
-- The lease. `leasedBy IS NULL` is load-bearing and must NOT be relaxed to
-- "the lease expired": an expired lease does not mean the tx failed — a tx
-- signed 130s ago can still land. Re-leasing on expiry hands the next caller a
-- nonce that is about to be consumed, and every tx built on it dies with
-- TransactionExpiredNonceInvalidError. The reaper is the ONLY path back to free.
-- FOR UPDATE SKIP LOCKED: N app instances lease N different rows, no coordination.
-- make_interval(secs => $1), not $1 || ' seconds' — Postgres cannot resolve the
-- operator for a bound param of unknown type there.
UPDATE "SponsorNonce" AS n
   SET "leasedBy" = $1, "leasedUntil" = now() + make_interval(secs => 120), "updatedAt" = now()
 WHERE n."id" = (
   SELECT s."id" FROM "SponsorNonce" s
    WHERE s."disabled" = false AND s."leasedBy" IS NULL
    ORDER BY s."leasedUntil" NULLS FIRST
      FOR UPDATE SKIP LOCKED LIMIT 1)
RETURNING n."id", n."pubkey", n."currentNonce";
```

`null` means exhaustion → **503, never fall back to a blockhash**; alarm on free-pool depth. The reaper (30s sidecar tick, the `scripts/sigma-indexer.ts` shape but with its cursor in Postgres, not `/tmp`) reads each stuck row's account **outside any Prisma transaction** and compares the on-chain nonce to `currentNonce`: unchanged → never landed, free it; changed → landed late, store the new value *then* free. Three consecutive no-advance leases → `disabled`. Reorg corrections are reversals, never deletes.

Three traps that have each already caused a real bug: a Prisma interactive `$transaction` rolls back **only when the callback throws** — a plain `return` **commits**, so signal breaches with a thrown sentinel; a write conflict surfaces as **`P2034`**, not a SQLSTATE in `meta.code`; and `DIRECT_URL` is IPv6-only while Vercel has no IPv6 egress, so request-path queries use the pooled `DATABASE_URL` (`?pgbouncer=true`) and never `await` an RPC inside an interactive transaction.

#### 4.4 Fee-payer key handling

The fee-payer key must never exist as plaintext in the Next.js process — this repo leaked a hot-wallet key into git once (`.env.bak-orgs-badges`, since rotated), and `referralPayouts.ts` still does `Keypair.fromSecretKey` off `process.env`. Use KMS Ed25519 (`Sign(messageBytes)` → 64 bytes → `addSignature`), or a signer sidecar on a unix socket that **re-runs `assertSponsorable` itself** so a web-tier compromise cannot mint signatures. Keep the fee payer separate from the treasury/referral/dispenser keys, holding only a working float, with a low-balance alert; per-user rate limits live in Postgres, not in `src/lib/rateLimit.ts` (per-process, a burst guard only).

⚠︎ UNVERIFIED: KMS Ed25519 in your region — check `aws kms describe-key`'s `KeySpec` enum / GCP's `EC_SIGN_ED25519`. If absent, the sidecar is mandatory and on the launch critical path.

#### 4.5 Do not build a budget reserve/hold state machine in v1

**Recommendation: delete it.** The reserve → hold → settle → release machine produced a fund-losing critical in three consecutive review rounds, each with the same end state: reserved budget ratchets up on some unreleased path (a `return` inside a transaction, a hold written before its row, a reaped lease with no hand-off) until sponsorship halts platform-wide — silently, with no automatic recovery. It is more dangerous than what it protects, given a Solana op costs fractions of a cent.

For v1: post the **actual** cost to `PLATFORM_GAS` at confirmation, idempotent on a composite `externalRef` (`gas:${chain}:${txSig}:${eventIndex}` — the `DexSwap @@unique([txSig, eventIndex])` idiom); enforce per-user **rate** limits instead of dollar holds; alert on global daily spend behind a kill switch. Revisit holds when EVM sponsorship on BNB goes live, where one op costs real money and a per-user dollar cap starts to earn its complexity.

---

### PART B — EVM (Base + BNB, the destination side)

#### 4.6 EIP-7702 over ERC-4337

4337 puts funds at a `CREATE2` address that is **not** the user's EOA, forking `Wallet` into two addresses per chain. 7702 writes a `0xef0100 ‖ impl` delegation indicator into the EOA's own code slot, so deposit, signing and execution are one address. Both chains support it (Base Isthmus, BNB Pascal/BEP-441) and Privy ships the signer natively. **Recommend 7702, with 4337 + EntryPoint v0.7 (`toSimpleSmartAccount`) as fallback.** An `address` override does *not* make an account 7702 — it only pins the address the SDK talks to; without a 7702 account helper *and* a signed authorization on the first op, every op fails AA20/AA23.

> ⚠︎ UNVERIFIED — decides the architecture. Whether Pimlico's **sponsorship paymaster** (not just its bundler) covers EntryPoint **v0.8** on 8453 and 56; research read both ways. Settle it: `curl -s "https://api.pimlico.io/v2/8453/rpc?apikey=$PIMLICO_KEY" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"pm_getPaymasterStubData","params":[{…minimal userOp…},"0x<entryPointV08>","0x2105",{}]}'` — repeat for `/v2/56/`. A non-error settles it. Do not build on any "v0.9".

Privy config fix first: `embeddedWallets.ethereum` is **absent** today and `createOnLogin` defaults to `'off'`, so nobody has an EVM wallet. Typing the object as `PrivyClientConfig` catches a *mis-nested* `solana` (TS2353 — the top-level `solana?:` key is the @solana/kit RPC config) but **not** an omitted `ethereum`. Do both: type it, and assert post-login that both wallets exist.

```tsx
// src/components/privy/PrivySdkHost.tsx  (config fragment)
embeddedWallets: {
  ethereum: { createOnLogin: "users-without-wallets" },
  solana:   { createOnLogin: "users-without-wallets" },
},
```

`User.embeddedWalletAddress` is referenced **127 times across 58 files**, so a rename is impossible. Strangler-fig it: keep the column as a deprecated Solana mirror, add a per-chain `Wallet` table, dual-write, convert call sites behind a `resolveWallet(userId, chain)` accessor. **Store EVM addresses lowercased** — `wallets.ts`'s `isValidEthereum` is a bare hex regex with no EIP-55 check, so mixed casing admits the same wallet twice past `@@unique`.

#### 4.7 The working code

```ts
// src/lib/gas/evm/smartAccount.ts
// npm i permissionless@^0.4.0 && npm i viem@2.47.12  (pin to Privy's resolved viem;
// a duplicate viem in the tree breaks toViemAccount interop)
import { createPublicClient, http, type Chain } from "viem";
import { entryPoint08Address, createPaymasterClient } from "viem/account-abstraction";
import { createSmartAccountClient } from "permissionless";
import { to7702SimpleSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { toViemAccount } from "@privy-io/react-auth";

/** The paymaster transport points at OUR proxy, never a vendor URL — a vendor URL
 *  in the browser is a raw sponsorship faucet. The proxy authenticates the session,
 *  runs policy, then calls the vendor, so failover is a server config change. */
export async function buildSmartAccountClient(opts: {
  privyWallet: Parameters<typeof toViemAccount>[0]["wallet"]; chain: Chain; rpcUrl: string;
}) {
  const bundler = http(`${process.env.NEXT_PUBLIC_BUNDLER_BASE_URL}/${opts.chain.id}/rpc`);
  const publicClient = createPublicClient({ chain: opts.chain, transport: http(opts.rpcUrl) });
  const owner = toViemAccount({ wallet: opts.privyWallet });   // verified root export
  const account = await to7702SimpleSmartAccount({ owner, client: publicClient });
  const pimlico = createPimlicoClient({
    transport: bundler, entryPoint: { address: entryPoint08Address, version: "0.8" },
  });
  return createSmartAccountClient({
    account, chain: opts.chain, bundlerTransport: bundler,
    paymaster: createPaymasterClient({ transport: http("/api/gas/evm/paymaster") }),
    userOperation: { estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast },
  });
}
```

```ts
// src/lib/gas/evm/useDelegate7702.ts
"use client";
// The export is useSign7702Authorization — `useSignAuthorization` DOES NOT EXIST.
// It takes no args and RETURNS the signer. Privy holds the key, so viem's
// signAuthorization cannot reach it.
import { useSign7702Authorization } from "@privy-io/react-auth";

export function useDelegate7702() {
  const { signAuthorization } = useSign7702Authorization();
  // `implementation` is the per-chain Simple7702Account address — from config,
  // never one constant shared across chains. Leave `nonce` undefined: a valid
  // authorization bumps the authority's nonce BEFORE execution, so a cached value
  // is stale if the EOA is also the sender.
  return (implementation: `0x${string}`, chainId: number) =>
    signAuthorization({ contractAddress: implementation, chainId });
}
```

```ts
// src/lib/gas/evm/sendSponsoredSwap.ts
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from "viem";
import type { buildSmartAccountClient } from "./smartAccount";

const ROUTER_ABI = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
]);

/** THE BATCHING WIN: a plain EOA needs two transactions, two gas payments, two
 *  confirmations and leaves a live approval in between. A 7702 account does
 *  approve+swap in ONE atomic UserOperation.
 *  amountIn/minAmountOut are BigInt in the TOKEN's own minor unit — BNB USDC is
 *  18dp, Base USDC is 6dp; decimals come from the per-(chain, token) registry. */
export async function sendSponsoredSwap(a: {
  client: Awaited<ReturnType<typeof buildSmartAccountClient>>;
  authorization?: Parameters<Awaited<ReturnType<typeof buildSmartAccountClient>>["sendUserOperation"]>[0]["authorization"];
  router: Address; tokenIn: Address; tokenOut: Address;
  amountIn: bigint; minAmountOut: bigint; recipient: Address; poolFee: number;
}): Promise<{ userOpHash: Hex; txHash: Hex }> {
  const userOpHash = await a.client.sendUserOperation({
    // Required on the FIRST op an EOA ever sends (before its code slot carries
    // 0xef0100); pass undefined once getCode({address}) shows the delegation, or
    // you waste gas and move the nonce on every op.
    authorization: a.authorization,
    calls: [
      { to: a.tokenIn, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [a.router, a.amountIn] }) },
      { to: a.router,  data: encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{
          tokenIn: a.tokenIn, tokenOut: a.tokenOut, fee: a.poolFee, recipient: a.recipient,
          amountIn: a.amountIn, amountOutMinimum: a.minAmountOut, sqrtPriceLimitX96: 0n }] }) },
    ],
  });
  const receipt = await a.client.waitForUserOperationReceipt({ hash: userOpHash });
  return { userOpHash, txHash: receipt.receipt.transactionHash };
}
```

⚠︎ UNVERIFIED: `permissionless` is not installed, so no symbol above is checked against a real `.d.ts`. After install: `grep -rn "to7702SimpleSmartAccount" node_modules/permissionless/**/*.d.ts && npx tsc --noEmit` (the only working gate in this repo). If absent, the 4337 fallback applies.

#### 4.8 BNB reality — the practical differentiator

BNB is where every convenient assumption from Base breaks:

- **Coinbase CDP Paymaster is Base-only; Circle Paymaster has no BNB.** Only **Pimlico and Alchemy** cover 8453 *and* 56 with one integration. Production shape: CDP on Base (cheapest), Pimlico on BNB, Alchemy as hot standby — three vendors behind one internal ERC-7677 interface, which is why the client points at `/api/gas/evm/paymaster`.
- **No Circle-native USDC on BSC.** The token called USDC there is Binance-Peg `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d`, **18 decimals**, a claim on Binance's custodied reserves — not Circle-redeemable and able to depeg independently: real counterparty risk on the USD ledger. Assert `decimals()` at sidecar boot.
- **CCTP cannot deliver native USDC to BNB at all** (BNB is a CCTP domain for USYC only), so a "CCTP rail + destination DEX" design structurally cannot serve this leg. deBridge DLN is the rail: resolve chain ids through `/v1.0/supported-chains-info` (Solana is `7565164`), and if you string-compare order state match both `SentOrderCancel` and `SentOrderCancelled` — the docs disagree with themselves.
- **EIP-3009 gasless sweeping works on Base but is impossible on BNB** — `authorizationState` and `DOMAIN_SEPARATOR` both revert on Binance-Peg USDC. BNB needs CREATE2 forwarders or a native-gas drip: a separate, more expensive sweeper codepath.
- **Privy's card on-ramp does not support chain 56.** `isSupportedChainIdForMoonpay(56)` and `isSupportedChainIdForCoinbaseOnramp(56)` both return false, and `chainToMoonpayCurrency(56)` logs *"defaulting to Ethereum mainnet"* — `fundWallet({chain: bsc})` can silently on-ramp to the **wrong chain**. Never expose it for BNB; on-ramp to Base (8453, fully supported) or Solana.

**Fallback when sponsorship is unavailable** (budget blown, kill switch on, vendor down): Pimlico's **ERC-20 paymaster**, where the user pays gas in USDC they already hold — the only ERC-20-gas option on BNB, since Circle's is Base-only. Read the paymaster address off the vendor's docs at integration time; a wrong one loses whatever the op carried, unrecoverably.

#### 4.9 Cost model

At SOL $200 / BNB $600, order of magnitude:

| Chain | Typical sponsored op | Per 1,000 trades |
|---|---|---|
| Solana | 2 sigs + 200k CU @ 10k µlamports (~12,000 lamports) | **~$2.40** |
| Solana | + one ATA creation (rent, first-time buyer) | **+$408** |
| Base | approve+swap UserOp, ~350k gas + L1 data | **$10–50** |
| BNB | approve+swap UserOp, ~350k gas @ ~0.1 gwei | **$20–60** |

Solana is effectively free **except ATA rent**, which dominates its line by two orders of magnitude — cap `MAX_ATA_CREATIONS` and reclaim rent by closing dust ATAs on sweep. At 25 bps of notional, break-even is ~$1 on Solana, ~$12 on Base, ~$16 on BNB. The rule that falls out: **sponsor every Solana trade; require ~$25 minimum notional to sponsor on Base and BNB**, and route smaller EVM intents to the ERC-20 paymaster so the user still never touches a gas token.


---

## 5. OPERATIONAL CHECKLIST

### 5.1 Dependencies to add

```bash
npm i @solana-program/memo    # ← DAY-ONE BLOCKER, see below
npm i viem @privy-io/node
npm i permissionless          # only if §4 lands on ERC-4337 rather than EIP-7702
```

> **`@solana-program/memo` is a hard blocker on the very first import, and it fails in a confusing way.**
> `@privy-io/react-auth/dist/esm/solana.mjs` **statically imports** `@solana-program/memo`, and it is
> not installed. Verified just now:
> ```
> $ ls node_modules/@solana-program/
> compute-budget  system  token  token-2022
> $ grep -o "@solana-program/[a-z0-9-]*" node_modules/@privy-io/react-auth/dist/esm/solana.mjs
> @solana-program/memo
> ```
> So `import { useWallets } from "@privy-io/react-auth/solana"` — which §1.4 needs to read the Solana
> embedded wallet — **type-checks cleanly and then throws at runtime on module resolution.** `tsc`
> will not warn you. Install it before writing a line of §1.

`@privy-io/server-auth` is **deprecated** — npm points at `@privy-io/node` (0.29.0). Do not install the old one.

### 5.2 Environment variables

| Var | Purpose |
|---|---|
| `PRIVY_APP_SECRET` | Server-side Privy auth (§1.5). Read in exactly one server-only module |
| `BASE_RPC_URL`, `BSC_RPC_URL` | EVM reads + paymaster calls |
| `SIGMA_SOLANA_FEE_PAYER_*` | Fee-payer key handle — **KMS or signer service, never a raw key in the app process** |
| `PIMLICO_API_KEY` | Bundler + paymaster, Base and BNB |
| `DEBRIDGE_REFERRAL_CODE` | Affiliate attribution on DLN orders |
| `USDC_MINT_SOLANA`, `USDC_BASE`, `USDC_BSC` | Per-chain token registry. **`USDC_BSC` is 18 decimals** |

`NEXT_PUBLIC_USDC_MINT` already exists but currently points at **devnet**; mainnet is `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.

### 5.3 Migrations

This repo has **no `_prisma_migrations` table**. `prisma migrate dev` and `migrate deploy` are unsafe forever. Ship every schema change with:

```bash
npx prisma db execute --file ./prisma/sql/00X-name.sql --schema ./prisma/schema.prisma
```

Then `npx prisma generate`. Order: `Wallet` → `Ledger*` → `CrossChainIntent` → gas tables. Each is additive; none drops a column.

### 5.4 Verification gate

`npx tsc --noEmit` is the only working check — `next lint` is an interactive trap in this repo. Run it after each dependency install, since adding `viem` will surface type friction in the EVM code paths.

### 5.5 Blocking unknowns

Resolve these before the code that depends on them ships:

| # | Unknown | How to settle it |
|---|---|---|
| 1 | `@privy-io/node` API surface — verifier export name, `client.users` vs `client.users()`, `getByCustomAuthID`, snake_case vs camelCase | `npm i @privy-io/node` then `grep -rn "verifyAccessToken\|getByCustomAuthID" node_modules/@privy-io/node/**/*.d.ts` |
| 2 | Does Pimlico's **sponsorship paymaster** (not just the bundler) cover EntryPoint v0.8 on 8453 and 56? Read both ways across fetches | `pm_getPaymasterStubData` against the v0.8 EntryPoint on both chains |
| 3 | Binance-Peg USDC decimals | `cast call 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d "decimals()"` — and assert at sidecar boot regardless |
| 4 | Whether `DATABASE_URL` carries `?pgbouncer=true` | `grep DATABASE_URL .env` — required for Prisma against transaction-pooled Supabase |
| 5 | deBridge chain-id resolution | `GET /v1.0/supported-chains-info` — do not hardcode; Solana is `7565164`, but newer chains use `1000000xx` internal ids |

### 5.6 Sidecars

Two new long-running workers, following the proven shape of [scripts/sigma-indexer.ts](scripts/sigma-indexer.ts) (WS subscribe + periodic reconcile sweep + persisted cursor), registered in `scripts/ops/run-sidecars.sh`:

- **`usdc-deposit-watcher`** — Solana USDC deposits → ledger credits (§2.4)
- **`intent-watcher`** — cross-chain intent status polling → ledger settlement (§3.5)

**Persist both cursors in Postgres, not `/tmp`.** The existing indexer's `/tmp/sigma-indexer.slot` is acceptable for chart data and is a latent bug for a money path — this machine's temp cleaner has wiped working state overnight before.

### 5.7 What to watch in production

| Alarm | Why |
|---|---|
| Ledger trial balance ≠ 0 | Double-entry invariant broken — halt withdrawals (§2.5) |
| Ledger total vs on-chain custody drift > ε | Missed or double-counted deposit |
| Fee-payer SOL balance below N days of burn | Sponsorship stops silently otherwise |
| `assertSponsorable` rejection rate spike | Either a client bug or someone probing the validator |
| Intents in `PARTIAL` | User holds USDC on the wrong chain — needs remediation (§3.4) |
| Intents in `BRIDGE_PENDING` beyond p99 | Taker liquidity dried up on that route |
| USDC depeg, **Binance-Peg independently of Circle** | The BNB leg's counterparty risk materialising |
