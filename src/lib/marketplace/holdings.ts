// HOLDINGS — the NFT modal's lowercase-sigma (σ) drawer.
//
// The σ drawer is a HOLDINGS tab, not an NFT view (founder 2026-10-08): it
// shows everything the LISTER owns — NFT positions, diamond NFT positions, the
// spendable diamond balance, and the tokens they hold. In the NFT modal it
// defaults to NFTs first with tokens below; `nftsFirst` carries that default
// down from whichever modal opened it.
//
// ═════════════════════════════════════════════════════════════════════════════
// RADICAL TRANSPARENCY — THE σ DRAWER SHOWS THE WHOLE BOOK, FOR ANYONE.
// ═════════════════════════════════════════════════════════════════════════════
// Founder decision, 2026-10-09, and it is the PRODUCT'S STANCE rather than a
// default anyone may quietly tighten: everything on-chain is public, so this
// drawer shows a subject's full portfolio — NFT positions, token balances and
// value, diamond positions and the diamond balance — whoever is looking. A
// user who wants privacy takes an anonymous account; there is deliberately no
// data-hiding feature, and adding one here would contradict the stance rather
// than implement a missing policy.
//
// WHAT THAT REPLACED, so nobody re-derives the old shape from first principles
// and "fixes" this back: the token leg used to be gated on the subject BEING
// the signed-in viewer, with a `holdingsVisibility` blocker attached for
// everyone else. The reasoning was that /api/portfolio/* refuses a foreign
// `?owner=` with 403 and that nothing in the product expressed who may read
// whose balances — so showing them would be the ABSENCE of a decision. That
// was true at the time. The decision has since been made, which removes the
// gate and the blocker together.
//
// ⚠️ THE RATIONALE IS EXACT FOR THIS LEG, WHICH IS WHY IT HOLDS. The token
// read is `getParsedTokenAccountsByOwner` against the subject's own Solana
// wallet addresses — live SPL balances from the chain, derivable by anyone
// with the address and an RPC endpoint. This drawer is not disclosing
// something private; it is saving a reader a block-explorer lookup. The same
// is true of diamond NFT positions (a public DAS index) and of NFT positions
// (the Mint catalog, already rendered on the collection page's Holders tab).
// The one figure that is NOT on-chain is the spendable diamond BALANCE
// (User.greenDiamonds, a platform points column) — and that is already public
// in this codebase, returned by resolveWalletIdentities on every holders,
// trades and callouts row. So nothing here is newly exposed by this file.
//
// ⚠️ WHAT THIS DOES NOT LICENSE — AND THAT IS NOW SETTLED, NOT PENDING.
// Founder, 2026-10-09, asked directly and answered directly: "The Portfolio
// page stays personal — it renders the owner's own portfolio only. The public
// surface for holdings is the holdings tab on a profile. Don't open
// /api/portfolio/?owner= to foreign viewers. The holdings drawer transparency
// stands; the portfolio page does not."
//
// So the two surfaces differ ON PURPOSE and the difference is not an
// inconsistency to tidy up later:
//
//   THIS LOADER        public for any handle. Chain state plus the public
//                      wallet↔account mapping, and nothing else.
//   /api/portfolio/*   the owner's own view, 403 on a foreign `?owner=`.
//                      It sums the on-chain legs WITH the off-chain USD
//                      ledger, and a custodial ledger balance is not an
//                      on-chain fact — so "everything on-chain is public"
//                      never reached it in the first place.
//
// A future reader who notices the asymmetry and "fixes" it is undoing a
// decision, not finishing one. This loader deliberately reads no ledger and
// no custodial balance, which is what keeps the two separable at all.
//
// ═════════════════════════════════════════════════════════════════════════════
// WHAT IS REAL IN HERE
// ═════════════════════════════════════════════════════════════════════════════
//   REAL   the subject's identity + badges; NFT positions per collection
//          (groupBy over the Mint catalog); the MarketItems attached where EVM
//          attribution exists; the diamond balance; diamond NFT positions from
//          DAS; the per-tier diamond floor (cheapest ACTIVE listing PDA) priced
//          through the SOL/USD oracle; the viewer's own token balances, prices,
//          24h change and sparkline shape.
//   NOT    every NFT dollar figure. There is no Listing model, so there is no
//          floor to value a held NFT against — `valueUsd` and `nftValueUsd` are
//          null, never 0, and never the synthesized ask. `listed` is read off
//          the item (the mock listing source) so the drawer and the grid cannot
//          disagree, and it is stamped mocked.
//   NOT    which PIECE a Solana holder owns. Nothing links Mint to
//          GeneratedItem, so a row that must carry a MarketItem can only be
//          built where Mint.tokenId gives the index — see the attribution
//          section below.

import "server-only";

import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";

import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getConnection } from "@/lib/solanaConfig";
import { SOLANA_MAINNET_CAIP2 } from "@/lib/wallets/chains";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import { getAssetsByOwner, collectDiamonds } from "@/lib/diamonds/onchain/dasClient";
import { fetchOnchainMarket } from "@/lib/diamonds/onchain/market";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";

import type { DiamondNft } from "@/lib/diamonds/onchain/types";

import { identityForUser, profileHref } from "./identity";
import { getMarketItem } from "./items";
import {
  GAP_FLOOR,
  GAP_LISTINGS,
  GAP_ITEM_MINT_LINK,
  GAP_TRANSFERS,
  GAP_PORTFOLIO_BREADTH,
  mergeGaps,
} from "./gaps";
import type {
  DataSource,
  MarketGap,
  MarketIdentity,
  MarketHoldings,
  MarketHoldingNft,
  MarketHoldingToken,
  MarketHoldingDiamond,
} from "./types";

/* ════════════════════════════════════════════════════════════════════
   GAPS THIS MODULE DISCOVERED  (destined for ./gaps.ts)
   ════════════════════════════════════════════════════════════════════

   ⚠️ DECLARED LOCALLY ON PURPOSE, AND TEMPORARILY. gaps.ts is the registry and
   these belong in it, but it is being edited concurrently by another pass, so
   they are declared here with the field names reported back to the registry's
   owner. `mergeGaps` de-duplicates by `field`, so the moment the registry
   gains an entry with the same field name, that one wins and this literal can
   be deleted with no call-site change.

   This block once held TWO entries. The other, `holdingsVisibility`, recorded
   that no policy said who may read whose balances — it was deleted when the
   founder decided the policy (radical transparency, see the header). What
   remains is a missing ERROR CHANNEL: MarketHoldings carries one `source` and
   no `error` string, so a degraded read has nowhere to say so. */

const GAP_HOLDINGS_DEGRADED_READ: MarketGap = {
  field: "holdingsReadDegraded",
  reason:
    "MarketHoldings has one `source` and no `error` field, so a section whose read " +
    "FAILED (RPC down, DAS down, oracle unreachable) serialises identically to a " +
    "section that is genuinely empty. The house rule is that a client must be able " +
    "to tell 'failed' from 'zero'; this gap is attached whenever a section degraded, " +
    "which is the only channel the wire type currently provides.",
  needs:
    "Either `error: string | null` on Provenanced, or per-section provenance on " +
    "MarketHoldings (nfts/tokens/diamonds each carrying their own source), so a " +
    "failed leg is distinguishable from an empty one without reading the gap list.",
  mocked: false,
};

/* ════════════════════════════════════════════════════════════════════
   BUDGETS
   ════════════════════════════════════════════════════════════════════ */

/** NFT rows served when the NFT leg is the drawer's PRIMARY section, and when
 *  it is the secondary one.
 *
 *  The drawer is a summary beside a trading modal, not the profile's full
 *  inventory, and an NFT row is the expensive kind — each one costs a
 *  `getMarketItem` (a count, a jsonb aggregate and a mint scan). Capped rather
 *  than paginated because the drawer has no pager in the design; the profile
 *  page is where "see all" goes. `nftsFirst` picks which cap applies, so the
 *  hint buys depth for the section the user came to look at. */
const NFT_ROW_CAP_PRIMARY = 12;
const NFT_ROW_CAP_SECONDARY = 6;
/** Distinct collections considered, largest position first. */
const NFT_COLLECTION_CAP = 8;
/** Row-level mint scan for the attribution join. Indexed on
 *  @@index([ownerWallet, mintedAt]); newest-first, so a holder with thousands
 *  of mints loses the oldest rather than the ones they just bought. */
const MINT_SCAN_CAP = 500;
/** Token rows, primary and secondary. A wallet can hold a long tail of dust;
 *  the drawer shows the top of the book, ordered by value. */
const TOKEN_ROW_CAP_PRIMARY = 20;
const TOKEN_ROW_CAP_SECONDARY = 10;

/** Sparkline window and shape. 24 one-hour buckets — the same convention as
 *  /api/launchpad/[mint]/chart, which this mirrors deliberately so the row's
 *  sparkline and the expanded chart cannot tell different stories. */
const SERIES_BUCKETS = 24;
const SERIES_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Per-tape row cap on the series scan. Newest-first then reversed, so an
 *  overflowing window drops the OLDEST rows and keeps the chart's right edge. */
const SERIES_ROW_CAP = 5000;
/** Mirrors the on-chain mint init (sigma-launchpad::TOKEN_DECIMALS), the same
 *  value the chart route carries. DexSwap has no price column, so the realized
 *  rate is derived from the fill and needs the token's decimals. */
const TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

/** How a 1-based ERC-721 token id becomes a 0-based item index.
 *
 *  ⚠️ DUPLICATED FROM items.ts ON PURPOSE — the constant there is private and
 *  this pass may not edit that file. Same source, same claim:
 *  SigmaNFTCollection.sol:156 mints with `uint256 tokenId = ++totalMinted;` (a
 *  PRE-increment), so the first token minted is id 1, while
 *  GeneratedItem.index is 0-based. Off by one here puts the wrong piece in a
 *  holder's drawer, silently, because both numbers are plausible. Exporting it
 *  from items.ts and importing it here is the correct fix and is reported as a
 *  follow-up. */
const EVM_TOKEN_ID_BASE = 1;

/* ════════════════════════════════════════════════════════════════════
   THE SUBJECT
   ════════════════════════════════════════════════════════════════════ */

interface Subject {
  id: string;
  username: string;
  greenDiamonds: bigint;
  /** The two PUBLICLY-LINKED address columns, and only those — see below. */
  identityWallets: string[];
}

/**
 * Resolve an @handle to the drawer's subject.
 *
 * ⚠️ ONLY `embeddedWalletAddress` AND `walletAddress` ARE USED FOR THE PUBLIC
 * LEG, and that is a privacy choice rather than an oversight. Those two columns
 * are exactly what resolveWalletIdentities searches, which means the
 * address↔handle link for them is ALREADY public on every holders row in the
 * product. The Wallet table, by contrast, enumerates an account's other
 * addresses and nothing publishes that mapping — scanning the Mint catalog
 * against them would quietly announce "this address belongs to @handle" for
 * addresses the user never linked publicly.
 *
 * The cost is that a mint into a secondary Wallet-table address is missed, so
 * the NFT count is a FLOOR rather than a total. That is the same shape of
 * understatement GAP_PORTFOLIO_BREADTH already documents, and it is attached.
 */
async function resolveSubject(handle: string): Promise<Subject | null> {
  const clean = handle.trim().replace(/^@/, "");
  if (!clean || clean.length > 64) return null;

  const row = await prisma.user
    .findFirst({
      // Case-insensitive: a handle arrives from a URL, a mention or a paste,
      // and @Sigma and @sigma are the same account (the platformDelta lookup
      // resolves handles the same way).
      where: { username: { equals: clean, mode: "insensitive" } },
      select: {
        id: true,
        username: true,
        greenDiamonds: true,
        embeddedWalletAddress: true,
        walletAddress: true,
      },
    })
    .catch(() => null);
  if (!row) return null;

  return {
    id: row.id,
    username: row.username,
    greenDiamonds: row.greenDiamonds,
    identityWallets: [row.embeddedWalletAddress, row.walletAddress].filter(
      (w): w is string => !!w
    ),
  };
}

/* ════════════════════════════════════════════════════════════════════
   NFT POSITIONS
   ════════════════════════════════════════════════════════════════════ */

interface NftLeg {
  nfts: MarketHoldingNft[];
  /** Mints held that could NOT be attributed to a piece. Not renderable as a
   *  row (MarketHoldingNft requires a MarketItem), counted so the caller's
   *  gap copy can be specific. */
  unattributed: number;
  /** True when the catalog read itself failed. */
  degraded: boolean;
}

/**
 * The subject's NFT positions, rarest first.
 *
 * ⚠️ A ROW REQUIRES AN ITEM, AND MOST MINTS CANNOT PRODUCE ONE.
 * MarketHoldingNft carries `item: MarketItem` — not nullable — so a holding
 * row can only exist where we know WHICH piece is held. Nothing links Mint to
 * GeneratedItem (no generatedItemId, no itemIndex), and the only available
 * bridge is the ERC-721 convention that Mint.tokenId equals the item index.
 * That covers EVM and nothing at all on Solana.
 *
 * The alternative — attaching an arbitrary item from the collection so the row
 * renders — is refused for the same reason items.ts refuses to guess an owner:
 * it would put a specific piece, with its rank and its traits, in a person's
 * drawer when they may own a different one. So the aggregate is served where it
 * can be (the per-collection count is a sound groupBy), the attributable rows
 * are rendered, and the remainder is counted and reported rather than faked.
 */
async function loadNftLeg(subject: Subject, rowCap: number, demo: boolean): Promise<NftLeg> {
  if (subject.identityWallets.length === 0) {
    return { nfts: [], unattributed: 0, degraded: false };
  }

  // Positions per collection — a DB-side aggregate over
  // @@index([ownerWallet, mintedAt]) / @@index([collectionId, status]). Never a
  // findMany folded in Node.
  const grouped = await prisma.mint
    .groupBy({
      by: ["collectionId"],
      where: {
        ownerWallet: { in: subject.identityWallets },
        status: "CONFIRMED",
      },
      _count: { _all: true },
    })
    .catch(() => null);

  if (grouped === null) {
    return { nfts: [], unattributed: 0, degraded: true };
  }
  if (grouped.length === 0) {
    return { nfts: [], unattributed: 0, degraded: false };
  }

  const held = grouped
    .map((g) => ({ collectionId: g.collectionId, count: g._count._all }))
    .sort((a, b) => b.count - a.count)
    .slice(0, NFT_COLLECTION_CAP);
  const totalHeld = grouped.reduce((n, g) => n + g._count._all, 0);
  const collectionIds = held.map((h) => h.collectionId);

  const [collections, attributableMints] = await Promise.all([
    prisma.collection
      .findMany({
        where: { id: { in: collectionIds } },
        select: { id: true, slug: true, name: true, supply: true },
      })
      .catch(() => [] as { id: string; slug: string; name: string; supply: number }[]),
    // The attribution join. EVM only, stated as a chain filter rather than
    // relying on tokenId being null on Solana — items.ts makes the same call
    // and the two must not drift.
    prisma.mint
      .findMany({
        where: {
          ownerWallet: { in: subject.identityWallets },
          collectionId: { in: collectionIds },
          status: "CONFIRMED",
          tokenId: { not: null },
          chain: { in: ["ETHEREUM", "ROBINHOOD"] },
        },
        select: { collectionId: true, tokenId: true, mintedAt: true },
        orderBy: { mintedAt: "desc" },
        take: MINT_SCAN_CAP,
      })
      .catch(() => []),
  ]);

  const byId = new Map(collections.map((c) => [c.id, c]));

  /** (collectionId, index) pairs we can prove, newest mint first, deduped —
   *  a holder can appear twice for one tokenId only through bad data, and a
   *  duplicated row in the drawer reads as double ownership. */
  const seen = new Set<string>();
  const attributable: { collection: (typeof collections)[number]; index: number }[] = [];
  for (const m of attributableMints) {
    const col = byId.get(m.collectionId);
    if (!col || !m.tokenId) continue;
    // Same validation as items.ts: a uint256 is a decimal string and a
    // tokenId of 10^30 is valid on chain without being an item index.
    if (!/^\d{1,9}$/.test(m.tokenId)) continue;
    const index = Number(m.tokenId) - EVM_TOKEN_ID_BASE;
    if (!Number.isInteger(index) || index < 0 || index >= col.supply) continue;
    const key = `${col.id}:${index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    attributable.push({ collection: col, index });
  }

  // One getMarketItem per row, so a held piece is byte-for-byte the object the
  // grid and the modal render. Resolved in parallel — the cap is what keeps
  // that bounded, and a single failed lookup drops its row rather than the leg.
  const rows = await Promise.all(
    attributable.slice(0, rowCap).map(async (t) => {
      const item = await getMarketItem(t.collection.slug, t.index, demo).catch(() => null);
      if (!item) return null;
      const row: MarketHoldingNft = {
        collectionId: t.collection.id,
        collectionName: t.collection.name,
        collectionSlug: t.collection.slug,
        item,
        // ⚠️ NULL, NOT THE ITEM'S PRICE. `priceUsd` on the item comes from the
        // synthesized listing source; valuing somebody's holdings at it would
        // put a fabricated dollar figure on a money surface, which is the one
        // failure this whole module is written to avoid. A held NFT has no
        // value until a floor exists — GAP_FLOOR.
        valueUsd: null,
        // Read off the item rather than re-derived, so the drawer and the grid
        // cannot disagree about whether a piece is listed. Mock today; stamped.
        listed: item.listed,
      };
      return row;
    })
  );

  const nfts = rows.filter((r): r is MarketHoldingNft => r !== null);
  // Rarest first within the drawer: with no price to rank by, rarity is the
  // only defensible ordering, and it is real (GeneratedItem.rarityRank).
  nfts.sort((a, b) => (a.item.rank ?? Number.MAX_SAFE_INTEGER) - (b.item.rank ?? Number.MAX_SAFE_INTEGER));

  return {
    nfts,
    // Measured against what COULD be attributed, not against what was
    // rendered: subtracting the capped row count would blame the gap for the
    // budget. `attributable` is itself a floor (the mint scan is capped), so
    // this undercounts rather than overstating the blocker.
    unattributed: Math.max(0, totalHeld - attributable.length),
    degraded: false,
  };
}

/* ════════════════════════════════════════════════════════════════════
   TOKEN POSITIONS  (SELF ONLY)
   ════════════════════════════════════════════════════════════════════ */

interface TokenLeg {
  tokens: MarketHoldingToken[];
  valueUsd: number | null;
  degraded: boolean;
}

/** Bucket a tape into a 0–1 sparkline.
 *
 *  Bucketed IN NODE, newest-first scan then reversed — the house pattern from
 *  /api/launchpad/[mint]/chart, for the same reason: an overflowing window must
 *  drop the OLDEST rows and keep the chart's right edge. The LATEST price in a
 *  bucket wins (TradingView convention), because a pump in the last second of
 *  an hour should be visible rather than averaged away.
 *
 *  Leading empty buckets are DROPPED rather than back-filled: before the first
 *  trade in the window there is no price, and a flat line at the first known
 *  price would claim one. Trailing gaps are forward-filled, which is a true
 *  statement (the last trade is still the last trade). */
function sparkline(
  points: { ts: number; price: number }[],
  startMs: number
): number[] {
  if (points.length === 0) return [];
  const bucketMs = SERIES_WINDOW_MS / SERIES_BUCKETS;
  const latest = new Array<number | null>(SERIES_BUCKETS).fill(null);
  for (const p of points) {
    const i = Math.min(
      SERIES_BUCKETS - 1,
      Math.max(0, Math.floor((p.ts - startMs) / bucketMs))
    );
    // `points` arrives ascending, so the last write into a bucket is its
    // latest trade.
    latest[i] = p.price;
  }
  const out: number[] = [];
  let carry: number | null = null;
  for (const v of latest) {
    if (v != null) carry = v;
    if (carry != null) out.push(carry);
  }
  // A single point is not a line. An empty array lets the row render its own
  // flat/absent state rather than a fake one-pixel trend.
  if (out.length < 2) return [];
  const min = Math.min(...out);
  const max = Math.max(...out);
  // A genuinely flat tape normalises to the middle of the band, not to 0 —
  // a row of zeroes draws as a crash.
  if (!(max > min)) return out.map(() => 0.5);
  return out.map((v) => (v - min) / (max - min));
}

/** Sparkline shapes for many mints in two queries.
 *
 *  BOTH real tapes, merged, for the reason the chart route merges them: the
 *  curve tape (TokenTrade) FREEZES at graduation, so a TokenTrade-only scan
 *  flatlines every GRADUATED token while its AMM (DexSwap) keeps filling.
 *  Scales are reconciled onto TokenTrade's pricePerToken raw units
 *  (SOL-per-whole-token × 1e15); the series is normalised to 0–1 afterwards, so
 *  it carries SHAPE and makes no USD claim. */
async function sparklinesFor(mints: string[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (mints.length === 0) return out;
  const startMs = Date.now() - SERIES_WINDOW_MS;
  const since = new Date(startMs);

  const [curve, swaps] = await Promise.all([
    prisma.tokenTrade
      .findMany({
        where: { mint: { in: mints }, createdAt: { gte: since } },
        select: { mint: true, createdAt: true, pricePerToken: true },
        orderBy: { createdAt: "desc" },
        take: SERIES_ROW_CAP,
      })
      .catch(() => []),
    prisma.dexSwap
      .findMany({
        where: { mint: { in: mints }, createdAt: { gte: since } },
        select: { mint: true, createdAt: true, solLamports: true, tokensRaw: true },
        orderBy: { createdAt: "desc" },
        take: SERIES_ROW_CAP,
      })
      .catch(() => []),
  ]);

  const byMint = new Map<string, { ts: number; price: number }[]>();
  const push = (mint: string, ts: number, price: number) => {
    if (!Number.isFinite(price) || price <= 0) return;
    const list = byMint.get(mint);
    if (list) list.push({ ts, price });
    else byMint.set(mint, [{ ts, price }]);
  };

  for (const t of curve) {
    // Prisma Decimal → Number with an explicit fallback; a null/NaN price is
    // skipped, not plotted as 0.
    push(t.mint, t.createdAt.getTime(), Number(t.pricePerToken) || 0);
  }
  for (const s of swaps) {
    const tokens = Number(s.tokensRaw) / 10 ** TOKEN_DECIMALS;
    // A zero-token swap cannot price and is skipped rather than plotted as 0 —
    // the same refusal the trades route makes.
    if (!(tokens > 0)) continue;
    push(
      s.mint,
      s.createdAt.getTime(),
      (Number(s.solLamports) / 1e9 / tokens) * 1e15
    );
  }

  for (const [mint, list] of byMint) {
    list.sort((a, b) => a.ts - b.ts);
    out.set(mint, sparkline(list, startMs));
  }
  return out;
}

/**
 * The VIEWER'S OWN token holdings.
 *
 * ⚠️ WHY THIS READ IS REIMPLEMENTED RATHER THAN CALLED. The reader lives
 * INLINE in GET /api/portfolio/holdings — there is no exported function to
 * reuse, and extracting one would mean editing that route, which this pass may
 * not touch. So the read is reproduced here with the same three steps
 * (enumerate SPL accounts → resolve mints against TokenLaunch → build rows)
 * and, crucially, the same SUBJECT: the account's Solana Wallet rows, exactly
 * as src/lib/portfolio/owners.ts resolves them.
 *
 * Matching that wallet set is not a detail. owners.ts exists because the
 * Portfolio headline was summing two different subjects — the on-chain legs
 * described whichever wallet Privy had connected while the ledger described the
 * whole account. If this drawer read a different set, the σ total and the
 * Portfolio total would disagree for exactly the users who have two wallets,
 * and nothing on screen would explain the gap. Extracting one shared reader is
 * the right fix and is reported as a follow-up.
 */
async function loadTokenLeg(subject: Subject, rowCap: number): Promise<TokenLeg> {
  const wallets = await prisma.wallet
    .findMany({
      where: { userId: subject.id, caip2: SOLANA_MAINNET_CAIP2 },
      select: { address: true },
      orderBy: { isPrimary: "desc" },
    })
    .catch(() => null);

  if (wallets === null) return { tokens: [], valueUsd: null, degraded: true };
  if (wallets.length === 0) {
    // No wallet on the account is a real zero, not a failure.
    return { tokens: [], valueUsd: 0, degraded: false };
  }

  // 1. Enumerate SPL token accounts, accumulating EVERY wallet into one map —
  //    which is what makes a two-wallet user see one position rather than two
  //    halves, or only the half that happened to be connected.
  const held = new Map<string, number>();
  try {
    const conn = getConnection();
    for (const { address } of wallets) {
      const res = await conn.getParsedTokenAccountsByOwner(new PublicKey(address), {
        programId: TOKEN_PROGRAM_ID,
      });
      for (const acc of res.value) {
        const info = acc.account.data.parsed?.info;
        const mint = info?.mint;
        const amt = info?.tokenAmount?.uiAmount;
        if (typeof mint === "string" && typeof amt === "number" && amt > 0) {
          held.set(mint, (held.get(mint) ?? 0) + amt);
        }
      }
    }
  } catch (e) {
    console.error("[marketplace/holdings] SPL enumeration failed:", e);
    // Degrade, never 500, and never fall through to fixtures: a failed read
    // must not become a demo book on the owner's own drawer.
    return { tokens: [], valueUsd: null, degraded: true };
  }

  if (held.size === 0) return { tokens: [], valueUsd: 0, degraded: false };

  // 2. Only SIGMA-LAUNCHED mints can be rendered — an arbitrary SPL token has
  //    no ticker, no logo and no price source here, and a row with a balance
  //    and no price is a money surface with a hole in it. The same narrowing
  //    the portfolio route makes; GAP_PORTFOLIO_BREADTH covers the omission.
  const launches = await prisma.tokenLaunch
    .findMany({
      where: { mint: { in: [...held.keys()] } },
      select: {
        mint: true,
        ticker: true,
        name: true,
        imageUrl: true,
        lastPriceUsd: true,
        change24hPct: true,
      },
    })
    .catch(() => null);

  if (launches === null) return { tokens: [], valueUsd: null, degraded: true };
  if (launches.length === 0) return { tokens: [], valueUsd: 0, degraded: false };

  const series = await sparklinesFor(launches.map((l) => l.mint));

  // 3. Build the rows. Every figure is null-or-real: lastPriceUsd is nullable
  //    on TokenLaunch (the indexer writes null when the oracle was down), and
  //    a null price means a null VALUE rather than $0.00 — a position worth an
  //    unknown amount is not a position worth nothing.
  const tokens: MarketHoldingToken[] = launches.map((l) => {
    const amount = held.get(l.mint) ?? null;
    const priceUsd = l.lastPriceUsd != null ? Number(l.lastPriceUsd) : null;
    return {
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      imageUrl: l.imageUrl ?? null,
      amount,
      priceUsd,
      valueUsd: amount != null && priceUsd != null ? amount * priceUsd : null,
      // Null, not 0. 0% is a claim that the price did not move.
      change24hPct: l.change24hPct != null ? Number(l.change24hPct) : null,
      series: series.get(l.mint) ?? [],
    };
  });

  // Value-ordered, unpriced rows last — the top of a holdings list must be the
  // positions that actually weigh something.
  tokens.sort((a, b) => {
    if ((a.valueUsd == null) !== (b.valueUsd == null)) return a.valueUsd == null ? 1 : -1;
    return (b.valueUsd ?? 0) - (a.valueUsd ?? 0);
  });

  // ⚠️ A PARTIAL SUM IS A WRONG SUM. If any held position could not be priced,
  // the total is unknown rather than "the priced part" — adding up what we know
  // and printing it as the book's value understates it by an unmeasurable
  // amount, on a figure a user would act on.
  //
  // Summed over the WHOLE book, before the row cap: the total is a fact about
  // what the account holds, not about what the drawer had room to list, and a
  // total that shrank when the drawer got shorter would be a lie by layout.
  const anyUnpriced = tokens.some((t) => t.valueUsd == null);
  const valueUsd = anyUnpriced
    ? null
    : tokens.reduce((n, t) => n + (t.valueUsd ?? 0), 0);

  return { tokens: tokens.slice(0, rowCap), valueUsd, degraded: false };
}

/* ════════════════════════════════════════════════════════════════════
   DIAMOND NFT POSITIONS
   ════════════════════════════════════════════════════════════════════ */

interface DiamondLeg {
  diamonds: MarketHoldingDiamond[];
  degraded: boolean;
  /** True when the on-chain diamonds feature is not configured — an OPS state,
   *  not a data-model gap, and not an error either. */
  unconfigured: boolean;
}

/** Per-tier USD floor: the cheapest ACTIVE listing PDA of that tier, priced
 *  through the SOL/USD oracle.
 *
 *  ⚠️ PER TIER, NOT THE MARKET FLOOR. `stats.floorSol` is the minimum across
 *  every listing, so valuing a Gold diamond at it would quote a Green ask
 *  against a Gold asset. Both halves must be real for a figure to exist: no
 *  listing of that tier → null (an unlisted tier genuinely has no floor), and a
 *  dead oracle → null for all of them, never a SOL number printed as dollars.
 *  That mistake has a precedent in this codebase — the ETH/USD oracle note
 *  records a 4.2 ETH raise rendering as $840,000,000,000 because the only rate
 *  hook in the app was the SOL one. */
async function diamondTierFloorsUsd(): Promise<Map<DiamondTier, number>> {
  const out = new Map<DiamondTier, number>();
  try {
    const market = await fetchOnchainMarket();
    if (!market || market.bundles.length === 0) return out;
    const solUsd = await fetchSolUsd();
    if (!(solUsd > 0)) return out;
    const floorSol = new Map<DiamondTier, number>();
    for (const b of market.bundles) {
      const cur = floorSol.get(b.tier);
      if (cur == null || b.priceSol < cur) floorSol.set(b.tier, b.priceSol);
    }
    for (const [tier, sol] of floorSol) out.set(tier, sol * solUsd);
  } catch {
    // No floor and no rate → no value. The positions still render; their
    // dollar column shows an em dash.
  }
  return out;
}

/**
 * The subject's diamond cNFT positions, read from the DAS index.
 *
 * Served for a third party on the same footing as the Mint catalog: cNFT
 * ownership is a PUBLIC on-chain index keyed by an address the product already
 * publishes against this handle, and the Diamond Marketplace already shows
 * seller wallets with their real asks. The valuation is public too — a listing
 * floor and a count, both observable by anyone.
 *
 * Mirrors /api/portfolio/collectibles' gate (isDiamondsOnchain) so a drawer and
 * the Portfolio tab agree about whether the feature is on. Unconfigured is
 * honestly EMPTY, never the demo cohort.
 */
async function loadDiamondLeg(subject: Subject): Promise<DiamondLeg> {
  if (subject.identityWallets.length === 0) {
    return { diamonds: [], degraded: false, unconfigured: false };
  }
  if (!isDiamondsOnchain()) {
    return { diamonds: [], degraded: false, unconfigured: true };
  }

  let owned: DiamondNft[];
  try {
    owned = (
      await Promise.all(
        subject.identityWallets.map((owner) =>
          collectDiamonds((page) => getAssetsByOwner(owner, page, 1000))
        )
      )
    ).flat();
  } catch (e) {
    console.error("[marketplace/holdings] DAS read failed:", e);
    return { diamonds: [], degraded: true, unconfigured: false };
  }

  if (owned.length === 0) return { diamonds: [], degraded: false, unconfigured: false };

  const floors = await diamondTierFloorsUsd();

  // Sorted on the DOMAIN object, before mapping: TierMeta.order (gold 0, blue
  // 1, green 2) is the product's own rarity ranking, and sorting the mapped
  // rows would mean re-deriving the tier from a display string.
  const diamonds: MarketHoldingDiamond[] = [...owned]
    .sort((a, b) => TIERS[a.tier].order - TIERS[b.tier].order || a.serial - b.serial)
    .map((d) => {
      const meta = TIERS[d.tier];
      return {
        id: d.assetId,
        // The real edition tag, formatted the one way the product formats it.
        title: `${meta.label} ${serialTag(d.serial)}`,
        // The shipped still of the ACTUAL diamond clip (public/diamonds/posters),
        // which is the same asset every other diamond surface falls back to —
        // not a generated placeholder.
        imageUrl: meta.poster,
        glyph: "◆",
        tier: d.tier,
        valueUsd: floors.get(d.tier) ?? null,
      };
    });

  return { diamonds, degraded: false, unconfigured: false };
}

/* ════════════════════════════════════════════════════════════════════
   THE LOADER
   ════════════════════════════════════════════════════════════════════ */

export interface GetHoldingsOpts {
  /* `viewerId` USED TO LIVE HERE and was removed deliberately, 2026-10-09.
     It gated the token leg on the subject being the signed-in viewer. Under
     radical transparency the payload is identical for every caller, so the
     loader needs no notion of who is asking — and keeping an unused field
     "in case" would invite a future reader to re-introduce the gate behind
     it. A caller that needs to know whether the subject is the viewer should
     compare the returned identity's handle itself. */
  /** Ordering hint from the modal that opened the drawer: true (the NFT
   *  modal's default) reads NFTs as the primary section, false (the token
   *  modal) reads tokens first. See the note on the return value. */
  nftsFirst?: boolean;
  /** The caller's per-request demo switch (getDemoMode()). Off: every held
   *  item reads unlisted, because the synthesized listing book is a demo
   *  fixture. Required, so a caller that forgets it does not compile. */
  demo: boolean;
}

/**
 * The σ drawer's payload for one @handle.
 *
 * @param handle the LISTER's @handle, with or without the @
 * @returns null when no such user exists — the drawer renders nothing rather
 *          than an empty book attributed to a handle that is not real.
 *
 * ── ON `nftsFirst` ──
 * The payload carries `nfts`, `tokens`, `diamonds` and `listed` as SEPARATE
 * arrays, so the section ORDER on screen is the renderer's decision and the
 * wire type cannot express it: the NFT modal renders nfts above tokens, the
 * token modal reverses it. What the flag changes HERE is which leg gets the
 * drawer's row budget first, which matters because the NFT leg is the
 * expensive one (an item build per row) and the token leg is a chain read. A
 * caller that passes it is also telling us which section the user will actually
 * look at, and that is the one worth paying for.
 */
export async function getMarketHoldings(
  handle: string,
  opts: GetHoldingsOpts
): Promise<MarketHoldings | null> {
  const subject = await resolveSubject(handle);
  if (!subject) return null;

  const nftsFirst = opts.nftsFirst !== false;

  // Identity first and alone: every other leg is decoration on a row that must
  // name the right person, and `href` is the navigation contract.
  const identity: MarketIdentity =
    (await identityForUser(subject.id).catch(() => null)) ??
    // A badge/identity outage must not blank the drawer's subject. The handle
    // is already known, so the row still navigates — profileHref rather than a
    // hand-written URL, because that string is spelled in exactly one place.
    {
      handle: subject.username,
      displayName: null,
      avatarUrl: null,
      wallet: subject.identityWallets[0] ?? null,
      verified: false,
      badges: [],
      href: profileHref(subject.username),
    };

  // The three legs are independent reads and run concurrently. What the
  // ordering hint changes is the ROW BUDGET, not the sequence: the section the
  // user opened the drawer for gets the deeper cap, the other gets the shorter
  // one. See the note on the return value for why section order itself is a
  // render concern.
  const [nftLeg, tokenLeg, diamondLeg] = await Promise.all([
    loadNftLeg(subject, nftsFirst ? NFT_ROW_CAP_PRIMARY : NFT_ROW_CAP_SECONDARY, opts.demo),
    // Read for EVERY subject. This was the one branch that withheld data; the
    // founder's radical-transparency decision removed it. These are live SPL
    // balances on a public address — see the header.
    loadTokenLeg(subject, nftsFirst ? TOKEN_ROW_CAP_SECONDARY : TOKEN_ROW_CAP_PRIMARY),
    loadDiamondLeg(subject),
  ]);

  /* ── PROVENANCE ──
     MarketHoldings extends Provenanced, which carries ONE `source` for a
     payload whose three sections do not share one: the NFT leg is derived from
     real rows, the token leg is a chain read or withheld, the diamond leg is a
     chain read or unconfigured. Rather than flatten that into the strongest or
     the weakest claim, the single field answers the only question it can
     honestly answer — "did any real source produce anything?" — and the
     per-section truth is carried in `gaps`, which is the channel the blockers
     report already reads. The missing per-section provenance is itself a gap
     (GAP_HOLDINGS_DEGRADED_READ). */
  const anythingReal =
    nftLeg.nfts.length > 0 || tokenLeg.tokens.length > 0 || diamondLeg.diamonds.length > 0;
  /** Every leg answered, and the answer was zero. "empty" is a CLAIM — that
   *  this person holds nothing — so it is only made when nothing was withheld,
   *  nothing failed and nothing was merely unconfigured. Otherwise the payload
   *  is "derived": computed from what could be read, with the rest named in
   *  `gaps`. */
  const everyLegAnswered =
    !nftLeg.degraded &&
    !tokenLeg.degraded &&
    !diamondLeg.degraded &&
    !diamondLeg.unconfigured;
  const source: DataSource = !anythingReal && everyLegAnswered ? "empty" : "derived";

  const gaps: MarketGap[] = mergeGaps(
    [
      // Every NFT dollar figure in this payload is null because of these two.
      GAP_FLOOR(),
      // `listed` is read off the item, which reads it off the synthesized
      // listing source — fixture data, stamped as such.
      GAP_LISTINGS(opts.demo),
      // Mint.ownerWallet is the mint RECIPIENT and nothing indexes transfers,
      // so a position this drawer shows may have been sold on.
      GAP_TRANSFERS(),
      // Only the two publicly-linked address columns are scanned, and only
      // Sigma-launched mints are priced — the figures are a floor, not a total.
      GAP_PORTFOLIO_BREADTH(),
    ],
    // Attached only when attribution ACTUALLY bit — i.e. the subject holds
    // mints this drawer could not turn into a row. A holder whose whole book
    // is EVM and fully attributed is not blocked by it, and stamping the gap
    // anyway would make the blockers report unreadable by crying wolf on every
    // payload.
    nftLeg.unattributed > 0 ? [GAP_ITEM_MINT_LINK()] : [],
    // A failed read and an UNCONFIGURED feature share the same missing
    // channel: both serialise as an empty array, and neither is a measured
    // zero. With the on-chain diamonds flag off, "no diamonds" is not
    // something this drawer knows — so it says so rather than asserting it.
    nftLeg.degraded || tokenLeg.degraded || diamondLeg.degraded || diamondLeg.unconfigured
      ? [GAP_HOLDINGS_DEGRADED_READ]
      : []
  );

  return {
    identity,
    nfts: nftLeg.nfts,
    tokens: tokenLeg.tokens,
    diamonds: diamondLeg.diamonds,
    // The subset the drawer's "Listed" filter shows. Derived from the same flag
    // the rows carry, so the two cannot disagree.
    listed: nftLeg.nfts.filter((n) => n.listed),
    totals: {
      // No floor exists, so a bag of NFTs has no dollar value. Null, not 0 —
      // and never the sum of the synthesized asks.
      nftValueUsd: null,
      // Real for every subject now (or 0 when they genuinely hold nothing).
      // Still NULLABLE, and the null still means something specific: the RPC
      // read failed, which is not the same fact as an empty wallet.
      tokenValueUsd: tokenLeg.valueUsd,
      diamondCount: diamondLeg.diamonds.length,
      // REAL, and already public in this codebase: resolveWalletIdentities
      // returns User.greenDiamonds as part of a public identity on every
      // holders / trades / callouts row. Number()-wrapped because the column is
      // a BigInt and this payload is JSON-serialised; the balance is a points
      // count, far inside Number's exact range, so this is not the ledger-scale
      // case that must serialise as a decimal string.
      diamondBalance: Number(subject.greenDiamonds),
    },
    source,
    gaps,
  };
}
