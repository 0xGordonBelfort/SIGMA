"use client";

// Auctions, for real: the ones paid in Green Diamonds, which are the ones that can be bid
// on, and what the reader has won and not claimed yet.

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { once } from "@/components/pools/phone/oneAtATime";
import { useRead } from "@/components/token/phone/useRead";
import type { WonAuctionVM } from "@/lib/auctions/getAuctions";
import type { AuctionVM, BidRowVM } from "@/lib/auctions/types";
import { toast } from "@/lib/ui/toast";
import type { Listed, MarketDesk } from "./desk";
import { faceOf } from "./realCollections";
import type { Auction, Bid } from "./types";

const BOARD_MS = 25_000;
const BIDS_MS = 10_000;
const LOOK_MS = 2_500;
/** As long as the server can still be busy with a bid nobody heard back from. */
const LOOKS = 6;

const auctionOf = (vm: AuctionVM, me: string | null): Auction => ({
  id: vm.id,
  name: vm.title,
  by: { username: vm.seller.username, avatarUrl: vm.seller.avatarUrl, badges: vm.seller.badges },
  chain: null,
  // Its `tier` is the colour of its card, not a diamond.
  tier: null,
  box: vm.kind === "LOOT_BOX",
  face: faceOf(vm.id),
  imageUrl: vm.imageUrl,
  inDiamonds: true,
  opened: vm.startPrice ?? vm.currentBid,
  step: vm.minIncrement,
  top: vm.bids > 0 ? vm.currentBid : null,
  yours: me !== null && vm.topBidder === me,
  bids: [],
  count: vm.bids,
  ends: Date.parse(vm.endsAt),
  real: { own: vm.viewerIsSeller, claim: null },
});

const wonOf = (vm: WonAuctionVM): Auction => ({
  id: vm.id,
  name: vm.title,
  by: null,
  chain: null,
  tier: null,
  box: vm.kind === "LOOT_BOX",
  face: faceOf(vm.id),
  imageUrl: vm.imageUrl,
  inDiamonds: true,
  opened: vm.winningBid ?? 0,
  step: 0,
  top: vm.winningBid,
  yours: true,
  bids: [],
  count: 0,
  ends: 0,
  real: { own: false, claim: { until: vm.claimExpiresAt ? Date.parse(vm.claimExpiresAt) : null } },
});

const unclaimed = (vm: WonAuctionVM) => vm.currency === "DIAMONDS" && !vm.claimedAt && (!vm.claimExpiresAt || Date.parse(vm.claimExpiresAt) > Date.now());

type Said = { ok: boolean; status: number; error: string | null; minNext: number | null };

/** Null when no answer came. */
async function ask(url: string, body?: unknown): Promise<Said | null> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { error?: string; minNext?: number } | null;
    return data === null ? null : { ok: res.ok, status: res.status, error: data.error ?? null, minNext: data.minNext ?? null };
  } catch {
    return null;
  }
}

/** One the server broke over settles nothing: it can have done it first. */
const settles = (said: Said | null): said is Said => said !== null && said.status < 500;

/** Whether a bid that was not settled was placed: the auction's own list has it, or it
 *  was not. An amount is bid once, so it can't be mistaken for another. */
async function wasPlaced(id: string, me: string | null, amount: number, most: number): Promise<boolean> {
  for (let looks = 0; looks < most; ) {
    await new Promise((done) => setTimeout(done, LOOK_MS));
    const read = await fetch(`/api/auctions/${id}/bids`)
      .then((res) => (res.ok ? (res.json() as Promise<{ bids: BidRowVM[] }>) : null))
      .catch(() => null);
    if (!read) continue;
    if (read.bids.some((one) => one.bidder === me && one.amount === amount)) return true;
    looks += 1;
  }
  return false;
}

const count = (n: number) => n.toLocaleString("en-US");

function whyNoBid(said: Said | null): string {
  if (said?.minNext != null) return `Somebody bid more. The next bid is ${count(said.minNext)}.`;
  if (said?.status === 429) return "Give it a minute.";
  switch (said?.error) {
    case "ENDED":
      return "It's over.";
    case "OWN_AUCTION":
      return "It's your own auction.";
    case "INSUFFICIENT_DIAMONDS":
      return "There aren't enough Green Diamonds.";
    case "UNAUTHORIZED":
      return "Sign in again first.";
  }
  return "Try again in a moment.";
}

export function useRealAuctions(on: boolean, me: string | null, greens: number | null, setGreens: (next: number | null) => void): { auctions: Listed<Auction>; bid: MarketDesk["bid"]; claim: MarketDesk["claim"] } {
  const router = useRouter();
  const board = useRead<{ auctions: AuctionVM[]; won: WonAuctionVM[]; error?: string }>(on ? "/api/auctions" : null, BOARD_MS);
  const rows = useMemo(() => {
    const { auctions = [], won = [] } = board.data ?? {};
    return [...won.filter(unclaimed).map(wonOf), ...auctions.filter((vm) => !vm.demo && vm.currency === "DIAMONDS").map((vm) => auctionOf(vm, me))];
  }, [board.data, me]);
  const failed = board.failed || (board.data?.error !== undefined && rows.length === 0);
  return {
    auctions: { rows, waiting: board.loading, failed, again: board.reload },
    bid: (one, amount) =>
      once(`auction ${one.id}`, async () => {
        const said = await ask(`/api/auctions/${one.id}/bid`, { amount });
        const placed = settles(said) ? said.ok : await wasPlaced(one.id, me, amount, said ? 1 : LOOKS);
        board.reload();
        // What the server has: a bid holds its diamonds, and hands an earlier one's back.
        router.refresh();
        if (!placed) {
          toast(`No bid was placed. ${whyNoBid(said)}`);
          return false;
        }
        if (greens !== null) setGreens(greens - amount + (one.yours ? (one.top ?? 0) : 0));
        toast("You have the highest bid");
        return true;
      }),
    claim: (one) =>
      once(`auction ${one.id}`, async () => {
        // Claiming twice is claiming once, so one that was not settled is asked for again.
        let said = await ask(`/api/auctions/${one.id}/claim`);
        for (let i = 0; !settles(said) && i < 3; i++) {
          await new Promise((done) => setTimeout(done, LOOK_MS));
          said = await ask(`/api/auctions/${one.id}/claim`);
        }
        board.reload();
        if (!said?.ok) {
          toast(said?.error === "CLAIM_EXPIRED" ? "The time to claim it is over." : "It wasn't claimed. Try again in a moment.");
          return false;
        }
        toast(`${one.name} is claimed`);
        return true;
      }),
  };
}

/** An auction's bids, the newest first: a real one's are read while its page is open. */
export function useBids(one: Auction): { bids: readonly Bid[]; again: () => void } {
  const read = useRead<{ bids: BidRowVM[] }>(one.real ? `/api/auctions/${one.id}/bids` : null, BIDS_MS);
  const bids = useMemo(() => (read.data?.bids ?? []).map((bid) => ({ id: bid.id, by: { username: bid.bidder, avatarUrl: bid.avatarUrl ?? null }, amount: bid.amount, at: Date.parse(bid.at) })), [read.data]);
  return one.real ? { bids, again: read.reload } : { bids: one.bids, again: () => {} };
}
