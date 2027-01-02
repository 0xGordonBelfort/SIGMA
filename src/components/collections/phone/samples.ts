// A practice run's own collection (?practice=1, development only): the one at the address, as
// `&as=` asks for it, with pieces and people made up. Loaded only then (OneCollection).
//
//   as=live    being minted (the default)      as=draft   not put on its network yet
//   as=mine    the same, with some of hers     as=owner   the same, and the reader's own
//   as=soon    opens in some hours             as=seller  the reader's own, being minted
//   as=out     all of it minted                as=over    closed with some left
//   as=lost    the server could not read it

import type { Layer } from "@/components/collections/CollectionTraitsPanel";
import type { CollectionVM } from "@/lib/collections/types";
import { cohortSeller } from "@/lib/diamonds/demoCohort";
import type { Minter } from "./MintedBy";
import type { PieceRow } from "./pieces";

export const LOOKS = ["live", "mine", "soon", "out", "over", "draft", "owner", "seller", "lost"] as const;
export type Look = (typeof LOOKS)[number];
export const lookOf = (asked: string | null): Look => LOOKS.find((one) => one === asked) ?? "live";

const HOUR = 3_600_000;

export function practiceRow(row: CollectionVM, as: Look, now: number): CollectionVM {
  const own = as === "owner" || as === "seller";
  const there = as !== "draft" && as !== "owner";
  const supply = as === "owner" ? 300 : 3_333;
  const minted = as === "out" ? supply : as === "soon" || !there ? 0 : 1_284;
  return {
    ...row,
    demo: false,
    supply,
    minted,
    chain: row.chain ?? "ROBINHOOD",
    mintPriceUsd: row.mintPriceUsd || 25,
    royaltyBps: row.royaltyBps || 250,
    description: "3,333 night owls. Holders get the first hour of every drop.",
    status: as === "soon" ? "UPCOMING" : as === "out" || as === "over" ? "SOLD_OUT" : "LIVE",
    clockIso: as === "soon" ? new Date(now + 5.4 * HOUR).toISOString() : as === "live" || as === "mine" || as === "seller" ? new Date(now + 51.2 * HOUR).toISOString() : null,
    viewerIsCreator: own,
    onChain: there,
    publicMint: there,
    collectionMint: there ? row.collectionMint ?? row.id : null,
    contractAddress: there ? row.contractAddress ?? "0x" : null,
  };
}

const CAST = [
  ["kirawave", "Kira"],
  ["leofounder", "Leo Ferrant"],
  ["ariascout", "Aria"],
  ["tobimakes", "Tobi Makes"],
  ["junodelta", "Juno"],
  ["miradev", "Mira K"],
  ["ronanmint", "Ronan"],
  ["ashbuilds", "Ash"],
  ["shippingdaily", "Shipping Daily"],
] as const;
const WALLETS = ["7Hd2vAF7Kq2mZ4b", "Fq9sLw31xTnR8ce", "Gw3kPz8uYhD5mQa", "3uLmXb7NcVf2RtE"];
const HELD = [64, 41, 38, 22, 17, 12, 9, 6, 4, 3, 2, 1, 1];

export function practiceMinters(minted: number): { holders: Minter[]; total: number } {
  const holders = HELD.map((owned, i): Minter => {
    const [handle, displayName = null] = CAST[i] ?? [];
    const who = handle ? cohortSeller(handle, true) : null;
    return {
      identity: {
        handle: who?.username ?? null,
        displayName,
        avatarUrl: who?.avatarUrl ?? null,
        wallet: who ? null : WALLETS[i % WALLETS.length],
        badges: who?.badges ?? [],
        href: null,
      },
      owned,
      ownedPct: (owned / minted) * 100,
    };
  });
  return { holders: minted > 0 ? holders : [], total: minted > 0 ? holders.length : 0 };
}

/** The newest first, or before any is minted, what there will be. */
export function practicePieces(row: CollectionVM, generated: boolean, skip: number, take: number): { total: number; items: PieceRow[] } {
  const pool = row.minted === 0;
  const total = pool ? (row.viewerIsCreator && generated ? row.supply : 0) : row.minted;
  const items = Array.from({ length: Math.max(0, Math.min(take, total - skip)) }, (_, i): PieceRow => {
    const at = pool ? skip + i : total - 1 - skip - i;
    return pool ? { index: at, imageUrl: null } : { id: `made ${at}`, itemIndex: at, imageUrl: null };
  });
  return { total, items };
}

const drawn = (inside: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inside}</svg>`)}`;
const layer = (name: string, required: boolean, draw: (colour: string) => string, values: readonly (readonly [name: string, colour: string, weight: number])[]): Layer => ({
  name,
  required,
  values: values.map(([value, colour, weight]) => ({ name: value, weight, imageUrl: drawn(draw(colour)) })),
});

export const practiceLayers = (): Layer[] => [
  layer("Background", true, (c) => `<rect width="24" height="24" fill="${c}"/>`, [
    ["Midnight", "#0b0f16", 40],
    ["Pine", "#122a22", 30],
    ["Plum", "#2a1130", 20],
    ["Gold", "#8a5a12", 5],
  ]),
  layer("Coat", true, (c) => `<path d="M5 24V15h14v9z" fill="${c}"/><path d="M11 15h2v9h-2z" fill="#e2e8f0"/>`, [
    ["Navy", "#1e3a8a", 30],
    ["Black", "#1c1c26", 30],
    ["Green", "#14532d", 25],
    ["Red", "#7f1d1d", 10],
    ["White", "#e5e7eb", 5],
  ]),
  layer("Hat", false, (c) => `<path d="M6 11V6h9v3h4v2z" fill="${c}"/>`, [
    ["Mint", "#4ade80", 30],
    ["Sky", "#38bdf8", 25],
    ["Rose", "#fb7185", 15],
  ]),
  layer("Eyes", true, (c) => `<path d="M6 11h5v3H6zM13 11h5v3h-5z" fill="${c}"/>`, [
    ["Dark", "#15131f", 50],
    ["Lit", "#facc15", 20],
    ["Ice", "#7dd3fc", 20],
    ["Laser", "#ef4444", 10],
  ]),
];
