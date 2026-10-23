// External communities (founder 2026-10-23, beta item 21): the open room for
// a token Sigma did not launch.
//
// ONE IDENTITY PER TOKEN. The row is keyed on the screener's "chain:address"
// whichever form the client used — a bare "0x…" and its chain-scoped form
// reach the same row, the same room and the same ban scope, never a second
// room with a second moderator a banned user could walk into (review
// 2026-10-23). A Sigma launch is never an external community: the create
// route checks the bare address under a chain prefix too.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";
import type { RoomRef } from "@/lib/rooms/roomKey";

const SELECT = {
  id: true,
  mint: true,
  chain: true,
  name: true,
  ticker: true,
  imageUrl: true,
  createdById: true,
  createdBy: { select: { username: true, avatarUrl: true } },
} satisfies Prisma.ExternalCommunitySelect;

export type ExternalCommunityRow = Prisma.ExternalCommunityGetPayload<{ select: typeof SELECT }>;

const TOKEN_SELECT = {
  chain: true,
  tokenAddress: true,
  name: true,
  symbol: true,
  imageUrl: true,
} satisfies Prisma.MarketTokenSelect;
export type ExternalTokenPick = Prisma.MarketTokenGetPayload<{ select: typeof TOKEN_SELECT }>;

/** "chain:address" → its two halves; a bare address has no chain. */
export function splitMint(mint: string): { chain: string | null; address: string } {
  const colon = mint.indexOf(":");
  return colon > 0
    ? { chain: mint.slice(0, colon), address: mint.slice(colon + 1) }
    : { chain: null, address: mint };
}

/** Resolve a mint ("chain:address" or a bare address) to the indexed token
 *  and the canonical key an external community is stored under. A bare
 *  address deployed on several chains takes the deepest pool. Null when
 *  nothing indexed matches. */
export async function resolveExternalToken(
  mint: string
): Promise<{ key: string; token: ExternalTokenPick } | null> {
  const { chain, address } = splitMint(mint);
  if (!address) return null;
  if (chain && !(CHAINS as readonly string[]).includes(chain)) return null;
  const token = chain
    ? await prisma.marketToken.findUnique({
        where: { chain_tokenAddress: { chain: chain as Chain, tokenAddress: address } },
        select: TOKEN_SELECT,
      })
    : await prisma.marketToken.findFirst({
        where: { tokenAddress: address },
        orderBy: { liquidityUsd: "desc" },
        select: TOKEN_SELECT,
      });
  if (!token) return null;
  return { key: `${token.chain}:${token.tokenAddress}`, token };
}

/** The external community for a mint in either form. The direct key first;
 *  a bare address then resolves through the indexed token to its canonical
 *  key. Null when there is none. */
export async function findExternalCommunity(mint: string): Promise<ExternalCommunityRow | null> {
  const direct = await prisma.externalCommunity.findUnique({ where: { mint }, select: SELECT });
  if (direct) return direct;
  if (mint.includes(":")) return null;
  const resolved = await resolveExternalToken(mint);
  if (!resolved || resolved.key === mint) return null;
  return prisma.externalCommunity.findUnique({ where: { mint: resolved.key }, select: SELECT });
}

/** A community room key names its row by whatever form the client used;
 *  this returns the ref on the row's own key, so the ban scope and the
 *  admin check are the same whichever key opened the room. A Sigma launch's
 *  room (one unique read) and an unknown mint are left alone. */
/** The string RoomMessage rows are keyed by. A community room stores under
 *  its ref's own key — so an external room reached by its bare-address
 *  alias reads and writes the same history as its canonical key — and
 *  every other kind under the key the client sent (decoded). */
export function storageRoomKey(ref: RoomRef, decodedKey: string): string {
  return ref.kind === "community" ? `c-${ref.mint}` : decodedKey;
}

export async function canonicalRoomRef(ref: RoomRef): Promise<RoomRef> {
  if (ref.kind !== "community") return ref;
  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint: ref.mint },
    select: { id: true },
  });
  if (launch) return ref;
  const external = await findExternalCommunity(ref.mint);
  return external && external.mint !== ref.mint
    ? { kind: "community", mint: external.mint }
    : ref;
}
