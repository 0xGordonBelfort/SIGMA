import "server-only";

// Every dollar that came into an account's balance, and every one that was sent
// out of it: the cash of the profile's History drawer. What was bought and sold
// with it is on the book (./book).
//
// ⚠️ THE READER'S OWN MONEY. Never call this for anybody but the one who asks.

import { getAddress } from "viem";
import { depositNetworks } from "@/components/profile/phone/deposit";
import type { CashMove } from "@/components/profile/phone/history";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { orderSide } from "@/lib/execution/orderSide";
import { prisma } from "@/lib/prisma";

/** The newest of each. */
const MOST = 200;
/** How far back they are looked for among the dollars that sales brought in. */
const MOST_PAGES = 10;

/** A network by its plain name, whichever of its networks the app is pointed at. */
const NETWORKS = new Map<string, string>(depositNetworks(true).map((n) => [n.chain, n.name.replace(/ Sepolia$/, "")]));

const evm = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);
const keyOf = (a: string) => (evm(a) ? a.toLowerCase() : a);

/** The @handle an address belongs to, by the wallets Sigma gave somebody or saw
 *  them prove. One typed into a profile proves nothing, and would put a
 *  stranger's name on somebody's money. */
async function handlesOf(addresses: readonly string[], notUserId: string): Promise<Map<string, string>> {
  const asked = [...new Set(addresses.flatMap((a) => (evm(a) ? [a, a.toLowerCase(), getAddress(a)] : [a])))];
  if (asked.length === 0) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { not: notUserId }, OR: [{ embeddedWalletAddress: { in: asked } }, { wallets: { some: { address: { in: asked } } } }] },
    select: { username: true, embeddedWalletAddress: true, wallets: { where: { address: { in: asked } }, select: { address: true } } },
  });
  return new Map(users.flatMap((u) => [u.embeddedWalletAddress, ...u.wallets.map((w) => w.address)].flatMap((a): [string, string][] => (a ? [[keyOf(a), u.username]] : []))));
}

const said = (meta: unknown, what: "chain" | "messageHash"): string | null => {
  const value = meta && typeof meta === "object" ? (meta as Record<string, unknown>)[what] : null;
  return typeof value === "string" ? value : null;
};

/** What came in. A deposit counts from when it was first seen; one taken back
 *  again is not POSTED any more. The dollars of a sale come in the same way, by
 *  the transaction of its order: they are on the book, with the sale. */
async function deposits(userId: string) {
  const page = (after: string | undefined) =>
    prisma.ledgerEntry.findMany({
      where: {
        direction: "DEBIT",
        account: { ownerType: "USER", ownerId: userId, kind: "USER_PENDING" },
        transfer: { kind: "DEPOSIT_PENDING", status: "POSTED" },
      },
      select: { id: true, amountMicroUsd: true, createdAt: true, transfer: { select: { metadata: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MOST,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
  const out: Awaited<ReturnType<typeof page>> = [];
  let last: string | undefined;
  for (let pages = 0; pages < MOST_PAGES && out.length < MOST; pages += 1) {
    const read = await page(last);
    const hashes = read.flatMap((e) => said(e.transfer.metadata, "messageHash") ?? []);
    const orders =
      hashes.length > 0
        ? await prisma.crossChainIntent.findMany({
            where: { userId, builtMessageHash: { in: hashes } },
            select: { builtMessageHash: true, sellCaip2: true, sellToken: true, buyCaip2: true, buyToken: true },
          })
        : [];
    const sales = new Set(orders.flatMap((o) => (orderSide(o) === "sell" ? [o.builtMessageHash] : [])));
    out.push(...read.filter((e) => !sales.has(said(e.transfer.metadata, "messageHash"))));
    if (read.length < MOST) break;
    last = read[read.length - 1].id;
  }
  return out.slice(0, MOST);
}

export async function cashMoves(userId: string): Promise<CashMove[]> {
  const ins = await deposits(userId);
  // One that was never sent, or came back, moved nothing.
  const outs = await prisma.withdrawal.findMany({
    where: { userId, state: { in: ["SUBMITTED", "CONFIRMED"] } },
    select: { id: true, amountMicroUsd: true, createdAt: true, destination: true },
    orderBy: { createdAt: "desc" },
    take: MOST,
  });
  const handles = await handlesOf(outs.map((w) => w.destination), userId);
  const networkOf = (meta: unknown) => NETWORKS.get(said(meta, "chain") ?? "") ?? "";
  return [
    ...ins.map((e): CashMove => ({ kind: "in", key: e.id, at: e.createdAt.getTime(), usd: Number(e.amountMicroUsd) / 1e6, who: networkOf(e.transfer.metadata) })),
    ...outs.map((w): CashMove => {
      const handle = handles.get(keyOf(w.destination));
      return { kind: "out", key: w.id, at: w.createdAt.getTime(), usd: Number(w.amountMicroUsd) / 1e6, who: handle ? `@${handle}` : shortWallet(w.destination) };
    }),
  ].sort((a, b) => b.at - a.at);
}
