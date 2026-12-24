import "server-only";

// Which Sigma members hold a token, read from the chain.
//
// Two lists on the phone token page come from here (founder, 2026-12-24, of
// the Holders tab's switches: "Those are supposed to display certain info
// based on how you toggle those switches. Let's pipe these in correctly"):
//
//   FOLLOWING   the people the viewer follows, on any token: what they hold
//               now, and on a Sigma launch what they made on what they sold.
//               It is NOT the top holders filtered: a friend with a small bag
//               is not among the top twenty and still belongs here.
//   HOLDERS     on a token that did not launch on Sigma. The holders route
//               reads a launch's top wallets; this lists the members holding
//               the token, which is what his reference's own list is (its
//               About page counts "holders" and "External holders" apart).
//
// WHAT A HOLDING IS READ FROM. The balance is the chain's own, over every
// wallet Sigma has given or verified for that person (the Wallet table and
// their embedded wallet). `User.walletAddress` is NOT used: it is typed in by
// its owner and proves nothing, and one pasted address would put a stranger's
// fortune under somebody's name. The average entry is from Sigma's own
// records where there are any: a Solana launch's ledger, a stock's filled
// buys. Nothing records a Robinhood launch's trades by person yet, so there a
// holder has a balance and no entry, and nobody is said to have sold out.
//
// WHO IS LISTED. Never somebody the viewer has blocked or who blocked them.
// A private account is on nobody's list but its followers'.

import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createPublicClient, erc20Abi, http } from "viem";
import { averageEntry, type EntryFill } from "@/lib/portfolio/averageEntry";
import { readLedgerRecords } from "@/lib/portfolio/positionEntry";
import { blockedAuthorIdsFor } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { getConnection } from "@/lib/solanaConfig";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import type { StockToken } from "@/lib/stocks/spotEquities";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import type { SigmaChain } from "@/lib/wallets/chains";
import type { ClosedHolder, MembersAnswer, OpenHolder } from "./types";

/** The token whose holders are asked for. `launch` is one of Sigma's own (on
 *  the network the app is pointed at); a stock and an outside token are on
 *  mainnet. */
export type HeldToken =
  | { kind: "launch"; chain: "solana" | "robinhood"; address: string }
  | { kind: "stock"; chain: string; address: string; stock: StockToken }
  | { kind: "outside"; chain: string; address: string };

const MAX_PEOPLE = 2_000;
const READ_TIMEOUT_MS = 6_000;
/** multicall3, at one address on every EVM chain it is deployed on. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HEX = /^0x[0-9a-fA-F]{40}$/;

interface Person {
  id: string;
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  isPrivate: boolean;
  wallets: string[];
}

const EVM_CHAIN: Record<string, SigmaChain> = {
  base: "base",
  bsc: "bsc",
  bnb: "bsc",
  ethereum: "ethereum",
  robinhood: "robinhood",
  hyperevm: "hyperevm",
};

async function people(ids: string[] | null, solana: boolean): Promise<Person[]> {
  const rows = await prisma.user.findMany({
    where: ids ? { id: { in: ids } } : { isPrivate: false },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      isPrivate: true,
      embeddedWalletAddress: true,
      wallets: { where: { chainType: solana ? "SOLANA" : "EVM" }, select: { address: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_PEOPLE,
  });
  return rows.map((u) => {
    const all = [...u.wallets.map((w) => w.address), u.embeddedWalletAddress ?? ""];
    const own = solana ? all.filter((a) => BASE58.test(a)) : all.filter((a) => HEX.test(a)).map((a) => a.toLowerCase());
    return {
      id: u.id,
      handle: u.username,
      name: u.displayName,
      avatarUrl: u.avatarUrl,
      isPrivate: u.isPrivate,
      wallets: [...new Set(own)],
    };
  });
}

/** Whole tokens in each wallet, for the wallets that hold any. */
async function solanaBalances(conn: Connection, mint: string, wallets: string[]): Promise<Map<string, number>> {
  const key = new PublicKey(mint);
  const info = (await conn.getParsedAccountInfo(key)).value;
  const parsed = info && "parsed" in info.data ? (info.data.parsed as { info?: { decimals?: number } }) : null;
  const decimals = parsed?.info?.decimals;
  if (!info || typeof decimals !== "number") throw new Error("not a token mint");
  const out = new Map<string, number>();
  const chunks: string[][] = [];
  for (let i = 0; i < wallets.length; i += 100) chunks.push(wallets.slice(i, i + 100));
  await Promise.all(
    chunks.map(async (chunk) => {
      const accounts = chunk.map((w) => getAssociatedTokenAddressSync(key, new PublicKey(w), true, info.owner));
      // A token account's balance is the eight bytes at 64, under both token
      // programs.
      const rows = await conn.getMultipleAccountsInfo(accounts, { dataSlice: { offset: 64, length: 8 } });
      rows.forEach((row, i) => {
        if (!row || row.data.length < 8) return;
        const amount = Number(Buffer.from(row.data).readBigUInt64LE(0)) / 10 ** decimals;
        if (amount > 0) out.set(chunk[i], amount);
      });
    })
  );
  return out;
}

async function evmBalances(chain: SigmaChain, token: string, wallets: string[]): Promise<Map<string, number>> {
  const client = createPublicClient({ transport: http(evmRpcUrl(chain), { timeout: READ_TIMEOUT_MS, retryCount: 1 }) });
  const address = token as `0x${string}`;
  const [decimals, answers] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
    client.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: true,
      contracts: wallets.map((w) => ({ address, abi: erc20Abi, functionName: "balanceOf" as const, args: [w as `0x${string}`] as const })),
    }),
  ]);
  const out = new Map<string, number>();
  wallets.forEach((w, i) => {
    const a = answers[i];
    if (a?.status !== "success") return;
    const amount = Number(a.result) / 10 ** decimals;
    if (amount > 0) out.set(w, amount);
  });
  return out;
}

const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error("timed out")), ms))]);

/** Each member's average entry in a stock, in dollars a share, from their
 *  filled buys (positionEntry.readPositionEntry's own reading of one). */
async function stockEntries(stock: StockToken, ids: string[], per: number): Promise<Map<string, number>> {
  const rows = await prisma.crossChainIntent.findMany({
    where: {
      userId: { in: ids },
      state: "FILLED",
      buyFilledRaw: { not: null },
      buyToken: stock.chain === "solana" ? stock.address : { equals: stock.address, mode: "insensitive" },
    },
    select: { userId: true, notionalMicroUsd: true, feeMicroUsd: true, buyFilledRaw: true, buyDecimals: true, createdAt: true },
    orderBy: { createdAt: "asc" },
    take: 5_000,
  });
  const by = new Map<string, EntryFill[]>();
  for (const r of rows) {
    const fill: EntryFill = {
      side: "buy",
      quote: Number(r.notionalMicroUsd + r.feeMicroUsd) / 1e6,
      tokens: (Number(r.buyFilledRaw ?? 0n) / 10 ** r.buyDecimals) * per,
      at: r.createdAt.getTime(),
    };
    const list = by.get(r.userId);
    if (list) list.push(fill);
    else by.set(r.userId, [fill]);
  }
  const out = new Map<string, number>();
  for (const [id, fills] of by) {
    const avg = averageEntry(fills).avg;
    if (avg !== null && avg > 0) out.set(id, avg);
  }
  return out;
}

/** The members among `ids` (everybody with a public account when null) who
 *  hold `token`, and on a launch those who have closed a trade in it. Throws
 *  when the chain could not be read and nothing else is known. */
async function read(token: HeldToken, ids: string[] | null): Promise<{ answer: MembersAnswer; idOf: Map<string, string> }> {
  const solana = token.chain === "solana";
  const list = (await people(ids, solana)).filter((p) => p.wallets.length > 0);
  const idOf = new Map(list.map((p) => [p.handle, p.id]));
  if (list.length === 0) return { answer: { open: [], closed: [] }, idOf };
  const wallets = [...new Set(list.flatMap((p) => p.wallets))];
  const chainRead = solana
    ? solanaBalances(
        token.kind === "launch" ? getConnection() : new Connection(mainnetRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true }),
        token.address,
        wallets
      )
    : EVM_CHAIN[token.chain]
      ? evmBalances(EVM_CHAIN[token.chain], token.address, wallets)
      : Promise.reject(new Error("no reader for this chain"));
  const [balances, records, per] = await Promise.all([
    within(chainRead, READ_TIMEOUT_MS).catch(() => null),
    token.kind === "launch" && solana ? readLedgerRecords(token.address, new Map(list.map((p) => [p.id, p.wallets]))) : Promise.resolve(null),
    token.kind === "stock" ? sharesPerToken(token.stock.chain).then((of) => of(token.stock.address)) : Promise.resolve(1),
  ]);
  // With no answer from the chain only a launch's own ledger is left to go by.
  if (!balances && !records) throw new Error("balances unavailable");
  const entries = token.kind === "stock" ? await stockEntries(token.stock, list.map((p) => p.id), per).catch(() => null) : null;

  const open: OpenHolder[] = [];
  const closed: ClosedHolder[] = [];
  for (const p of list) {
    const who = { key: p.id, owner: null, handle: p.handle, name: p.name, avatarUrl: p.avatarUrl };
    const record = records?.get(p.id) ?? null;
    const tokens = balances ? p.wallets.reduce((n, w) => n + (balances.get(w) ?? 0), 0) * per : (record?.open?.tokens ?? 0);
    if (tokens > 0) open.push({ ...who, tokens, entryRatio: record?.open?.entryRatio ?? null, entryUsd: entries?.get(p.id) ?? null });
    if (record?.closed) closed.push({ ...who, ...record.closed });
  }
  open.sort((a, b) => b.tokens - a.tokens);
  const gain = (c: ClosedHolder) => c.tokens * (c.exitRatio - c.entryRatio);
  closed.sort((a, b) => gain(b) - gain(a) || b.closedAt - a.closedAt);
  return { answer: { open, closed }, idOf };
}

/** The people `viewerId` follows. Read afresh each time: it is asked for when
 *  the switch is turned on, and after somebody is followed from the page. */
export async function followedHolders(token: HeldToken, viewerId: string): Promise<MembersAnswer> {
  const [follows, blocked] = await Promise.all([
    prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true }, take: MAX_PEOPLE }),
    blockedAuthorIdsFor(viewerId),
  ]);
  const hidden = new Set(blocked);
  const ids = follows.map((f) => f.followingId).filter((id) => id !== viewerId && !hidden.has(id));
  return ids.length === 0 ? { open: [], closed: [] } : (await read(token, ids)).answer;
}

const EVERYONE_TTL_MS = 60_000;
const EVERYONE_MAX = 300;
const everyone = new Map<string, { at: number; value: ReturnType<typeof read> }>();

/** Every member with a public account who holds `token`. One read a minute
 *  per token, whoever is looking; the viewer's blocks are taken out after. */
export async function memberHolders(token: HeldToken, viewerId: string): Promise<MembersAnswer> {
  const key = `${token.chain}:${token.chain === "solana" ? token.address : token.address.toLowerCase()}`;
  let hit = everyone.get(key);
  if (!hit || Date.now() - hit.at > EVERYONE_TTL_MS) {
    if (everyone.size >= EVERYONE_MAX) everyone.clear();
    const value = read(token, null);
    hit = { at: Date.now(), value };
    everyone.set(key, hit);
    value.catch(() => everyone.delete(key));
  }
  const [{ answer, idOf }, blocked] = await Promise.all([hit.value, blockedAuthorIdsFor(viewerId)]);
  if (blocked.length === 0) return answer;
  const hidden = new Set(blocked);
  const seen = (h: { handle: string | null }) => !hidden.has((h.handle && idOf.get(h.handle)) || "");
  return { open: answer.open.filter(seen), closed: answer.closed.filter(seen) };
}
